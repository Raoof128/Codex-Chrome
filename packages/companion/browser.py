"""Reviewed, fixture-confined browser operations backed by real Chrome accessibility snapshots."""

import asyncio
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import stat
import tempfile

from .browser_driver import Driver
from .browser_site import FixtureSite

_REF = r"(?:f[0-9]+)?e[0-9]+"
_NODE = re.compile(
    r"^\s*- (?P<role>heading|link|textbox|combobox|button|status|term|definition|listitem)"
    r'(?: "(?P<name>[^"]*)")?(?P<attrs>(?: \[[^\]]+\])+)(?::(?: (?P<text>.*))?)?$'
)
_OPTION = re.compile(r'^\s*- option "(?P<name>[^"]+)"[^\n]*\[selected\]')
_MARKER = re.compile(r"Fixture document ([a-f0-9]{32})")
_CONTROLS = {"link", "textbox", "combobox", "button"}
_BROWSE, _PREPARE, _COMMIT = "fixture-browse", "fixture-prepare", "fixture-commit"


def _parse(text: str, origin: str, identity) -> tuple[str, str, dict]:
    urls = re.findall(r"^- Page URL: (\S+)$", text, re.MULTILINE)
    trees = re.findall(r"^```yaml\n([^\x60]+)\n```$", text, re.MULTILINE)
    if not identity or urls != [origin + identity[0]] or len(trees) != 1:
        raise ValueError("Document identity changed")
    route, marker = identity
    markers, nodes = [], {}
    current_select, field_name, current_link = None, None, None
    for line in trees[0].splitlines():
        match = _NODE.fullmatch(line)
        if not match:
            option = _OPTION.fullmatch(line)
            if current_select and option:
                label = option["name"]
                current_select["value"] = (
                    {"Needs review": "review", "All cases": "all"}.get(label, label)
                    if current_select["name"] == "Filter"
                    else label
                )
            if current_link and line.strip().startswith("- /url: "):
                current_link["href"] = line.strip()[8:]
            continue
        current_select, current_link = None, None
        role, name, attrs, value = (
            match["role"],
            match["name"] or "",
            match["attrs"],
            match["text"] or "",
        )
        ref = re.search(r"\[ref=(" + _REF + r")\]", attrs)
        if not ref:
            continue
        raw = ref[1]
        if raw in nodes:
            raise ValueError("Duplicate fixture reference")
        marked = _MARKER.fullmatch(name) if role == "heading" else None
        if marked:
            markers.append(marked[1])
            continue
        if value.startswith('"') and value.endswith('"'):
            value = json.loads(value)
        if role == "term":
            field_name = value
        if role == "definition":
            name, field_name = field_name or "", None
        kind = (
            "control" if role in _CONTROLS else "status" if role == "status" else "text"
        )
        node = {"role": role, "name": name if name else value, "kind": kind}
        if value:
            node["text"] = value
        if role in {"textbox", "definition"}:
            node["value"] = value
        if role == "link":
            current_link = node
        if role == "combobox":
            current_select = node
        nodes[raw] = node
    if markers != [marker] or not nodes:
        raise ValueError("Document marker mismatch")
    return route, marker, nodes


class BrowserFixture:
    version = "1.0.0"

    def __init__(self, temp, site, driver):
        self._temp, self._site, self._driver = temp, site, driver
        self._lock = asyncio.Lock()
        self._refs = {}
        self._expected_commit = None
        self.origin = site.origin
        self.family = site.family
        self.case = site.case
        self.desired_owner = site.desired_owner
        self.definitions = (_BROWSE,)
        if self.family == "structured_record_update":
            self.definitions += (_PREPARE, _COMMIT)
        elif self.family == "semantic_ui_regression":
            self.definitions += (_PREPARE,)

    @classmethod
    async def open(
        cls,
        family: str = "dashboard_lookup",
        variant: int = 1,
        *,
        owner_lock_fd=None,
        scratch_parent: Path | None = None,
    ):
        parent = (
            scratch_parent
            if scratch_parent is not None
            else os.getenv("COMPANION_FIXTURE_TMPDIR")
        )
        if parent is not None:
            path = Path(parent)
            details = path.lstat()
            if (
                not path.is_absolute()
                or not stat.S_ISDIR(details.st_mode)
                or details.st_uid != os.getuid()
                or stat.S_IMODE(details.st_mode) != 0o700
            ):
                raise ValueError(
                    "Fixture scratch parent must be a private owned absolute directory"
                )
        temp = tempfile.TemporaryDirectory(prefix="cc-app-", dir=parent or "/tmp")
        site, driver = None, None
        try:
            site = FixtureSite(Path(temp.name), family, variant)
            directory = Path(temp.name) / "browser"
            directory.mkdir(mode=0o700)
            driver = await Driver.open(directory, site.origin, owner_lock_fd)
            fixture = cls(temp, site, driver)
            await driver.call(
                "browser_navigate", {"url": site.origin + site.server.bootstrap}
            )
            route, _, _ = await fixture._snapshot()
            if route != "/":
                raise RuntimeError("Synthetic dashboard did not open")
            return fixture
        except BaseException:
            if driver:
                await driver.close()
            if site:
                await asyncio.to_thread(site.close)
            temp.cleanup()
            raise

    def set_dispatch_guard(self, callback) -> None:
        """Install the engine's synchronous lease/generation/deadline check for each actual driver write."""
        if callback is not None and not callable(callback):
            raise TypeError("Invalid dispatch guard")
        self._driver.dispatch_guard = callback

    @property
    def quiescent(self) -> bool:
        return (
            self._temp is not None
            and not self._lock.locked()
            and not self._driver.active
            and not self._driver.quarantined
            and self._driver.process.returncode is None
        )

    def expect_commit(self, operation_id: str, step_id: str) -> None:
        """Reserve an operation identity in memory. Only the final save dispatch arms its SQLite witness."""
        if (
            self._expected_commit is not None
            or self.family != "structured_record_update"
        ):
            raise ValueError("A commit identity cannot be reserved")
        if not all(
            isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", v)
            for v in (operation_id, step_id)
        ):
            raise ValueError("Invalid commit identity")
        self._expected_commit = (operation_id, step_id)

    def clear_expected_commit(self) -> None:
        self._expected_commit = None

    def committed(self, operation_id: str, step_id: str) -> bool:
        if self._temp is None or not all(
            isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", v)
            for v in (operation_id, step_id)
        ):
            return False
        try:
            return self._site.committed(operation_id, step_id)
        except (OSError, sqlite3.Error):
            return False

    async def _snapshot(self):
        text = await self._driver.call("browser_snapshot", {})
        return _parse(text, self.origin, self._site.document())

    async def observe(self) -> list[dict]:
        async with self._lock:
            route, marker, nodes = await self._snapshot()
            refs, result = {}, []
            for raw, node in nodes.items():
                handle = "dom-" + secrets.token_hex(12)
                refs[handle] = (route, marker, raw, node)
                result.append(
                    {
                        "targetRef": handle,
                        **{k: v for k, v in node.items() if k != "href"},
                    }
                )
            self._refs = refs
            return result

    def _binding(self, handle: str):
        if not isinstance(handle, str) or handle not in self._refs:
            raise ValueError("Unknown fixture reference")
        return self._refs[handle]

    @staticmethod
    def _fresh(binding, snapshot):
        route, marker, raw, old = binding
        fresh = snapshot[2].get(raw)
        if (
            snapshot[:2] != (route, marker)
            or not fresh
            or any(fresh.get(key) != old.get(key) for key in ("role", "name", "href"))
        ):
            raise ValueError("Stale fixture reference")
        return raw, fresh

    def _review(self, action: dict, definition: str):
        kind = action.get("type")
        if kind == "wait" and definition == _BROWSE:
            if not 1 <= action["timeoutMs"] <= 10000:
                raise ValueError("Wait exceeds fixture limit")
            return None
        if (
            kind == "navigate"
            and definition == _BROWSE
            and action.get("url") == self.origin + "/"
        ):
            return None
        binding = self._binding(action.get("targetRef"))
        route, _, _, node = binding
        role, name = node["role"], node["name"]
        detail = "/cases/" + self.case
        if definition == _BROWSE and kind == "click":
            permitted = {}
            if self.family != "semantic_ui_regression":
                permitted[("/", self.case)] = detail
            if self.family == "structured_record_update":
                permitted[(detail, "Edit case")] = detail + "/edit"
                permitted[(detail + "/receipt", "Reopen " + self.case)] = detail
            if self.family == "semantic_ui_regression":
                permitted[("/", "Open review queue")] = "/queue"
                if route == "/queue" and role == "button" and name == "Apply filter":
                    return binding
            if (
                role == "link"
                and (route, name) in permitted
                and permitted[route, name] == node.get("href")
            ):
                return binding
        if (
            definition == _PREPARE
            and route == detail + "/edit"
            and self.family == "structured_record_update"
        ):
            if (
                (kind, role, name) == ("fill", "textbox", "Owner")
                and action.get("value") == self.desired_owner
                or (kind, role, name) == ("select", "combobox", "Status")
                and action.get("values") == ["Ready"]
            ):
                return binding
        if (
            definition == _PREPARE
            and self.family == "semantic_ui_regression"
            and route == "/queue"
            and (kind, role, name) == ("select", "combobox", "Filter")
            and action.get("values") == ["review"]
        ):
            return binding
        if (
            definition == _COMMIT
            and self.family == "structured_record_update"
            and route == detail + "/edit"
            and (kind, role, name) == ("click", "button", "Save case")
        ):
            return binding
        raise ValueError("Action outside reviewed fixture definition")

    def check_plan(self, definition_id: str, version: str, steps: list) -> None:
        if (
            definition_id not in self.definitions
            or version != self.version
            or not 1 <= len(steps) <= 8
        ):
            raise ValueError("Unsupported fixture operation")
        if definition_id == _COMMIT and len(steps) != 1:
            raise ValueError("Save requires a single committed step")
        for step in steps:
            self._review(step["action"], definition_id)

    @staticmethod
    def _values(nodes, role, name):
        return [
            n.get("value")
            for n in nodes.values()
            if n["role"] == role and n["name"] == name
        ]

    def _matches(self, predicate: dict, snapshot, *, nested=False) -> bool:
        kind, nodes = predicate.get("type"), snapshot[2]
        if kind == "all":
            return (
                not nested
                and 1 <= len(predicate["conditions"]) <= 8
                and all(
                    self._matches(p, snapshot, nested=True)
                    for p in predicate["conditions"]
                )
            )
        if kind == "url_equals":
            return predicate["url"] == self.origin + snapshot[0]
        if "targetRef" in predicate:
            _, node = self._fresh(self._binding(predicate["targetRef"]), snapshot)
            selected = [node]
        else:
            selected = nodes.values()
        if kind == "text_present":
            return any(
                predicate["text"] in str(n.get(key, ""))
                for n in selected
                for key in ("name", "text", "value")
            )
        if kind == "field_equals" and "targetRef" in predicate:
            return node.get("value") == predicate["equals"]
        return False

    async def verify(self, predicate: dict) -> bool:
        async with self._lock:
            return self._matches(predicate, await self._snapshot())

    async def execute(self, action: dict, definition_id: str) -> None:
        async with self._lock:
            identity, self._expected_commit = self._expected_commit, None
            if definition_id not in self.definitions:
                raise ValueError("Unsupported fixture definition")
            binding = self._review(action, definition_id)
            kind = action["type"]
            if kind == "wait":
                try:
                    async with asyncio.timeout(action["timeoutMs"] / 1000):
                        while not self._matches(
                            action["predicate"], await self._snapshot()
                        ):
                            await asyncio.sleep(0.05)
                except TimeoutError:
                    if self._driver.quarantined:
                        raise RuntimeError(
                            "Timed-out fixture read requires driver retirement"
                        ) from None
                    raise ValueError("Fixture wait expired") from None
                return
            before = await self._snapshot()
            if binding:
                raw, node = self._fresh(binding, before)
            if definition_id == _PREPARE:
                # Base is the immutable field value bound to the approved observation.
                # An operator edit after that observation must survive the proposed plan.
                desired = action["value"] if kind == "fill" else action["values"][0]
                if "value" not in binding[3] or "value" not in node:
                    raise ValueError("Field value unavailable for comparison")
                if node["value"] == desired:
                    raise ValueError("Field already prepared; observe and replan")
                if node["value"] != binding[3]["value"]:
                    raise ValueError("Field changed since approved observation")
            if kind == "navigate":
                tool, args = "browser_navigate", {"url": self.origin + "/"}
                destination = "/"
            elif kind == "click":
                tool, args = "browser_click", {"target": raw}
                destination = node.get("href")
                if node["name"] == "Apply filter":
                    if self._values(before[2], "combobox", "Filter") != ["review"]:
                        raise ValueError("Required filter selection missing")
                    destination = "/queue?filter=review"
                if definition_id == _COMMIT:
                    if (
                        self._values(before[2], "textbox", "Owner")
                        != [self.desired_owner]
                        or self._values(before[2], "combobox", "Status") != ["Ready"]
                        or self._site.durable()
                        != (0, "Needs review", "Unassigned", 0, 0)
                    ):
                        raise ValueError(
                            "Required preparation or pristine target missing"
                        )
                    destination = "/cases/" + self.case + "/receipt"
            elif kind == "fill":
                tool, args = "browser_type", {"target": raw, "text": self.desired_owner}
                destination = before[0]
            else:
                tool, args = (
                    "browser_select_option",
                    {"target": raw, "values": action["values"]},
                )
                destination = before[0]
            before_write = None
            armed = False
            if definition_id == _COMMIT:
                if identity is None:
                    raise ValueError("The broker must identify this reviewed save")

                def before_write():
                    nonlocal armed
                    self._site.arm(*identity, before[1])
                    armed = True

            # The DOM reference, rendered marker, server-side revision and route belong to one controlled site.
            # From this call onwards an error is ambiguous even when subsequent verification fails.
            try:
                await self._driver.call(tool, args, before_write=before_write)
            except ValueError:
                if armed:
                    self._site.disarm(*identity)
                raise
            try:
                after = await self._snapshot()
                if after[0] != destination:
                    raise RuntimeError("Unexpected reviewed operation destination")
                if kind in {"fill", "select"}:
                    expected = (
                        self.desired_owner
                        if kind == "fill"
                        else (
                            "Ready"
                            if self.family == "structured_record_update"
                            else "review"
                        )
                    )
                    if after[:2] != before[:2] or self._values(
                        after[2], node["role"], node["name"]
                    ) != [expected]:
                        raise RuntimeError("Prepared field verification failed")
                elif after[1] == before[1]:
                    raise RuntimeError("Expected fresh destination document")
                if definition_id == _COMMIT:
                    if (
                        not self.committed(*identity)
                        or self._site.durable()
                        != (1, "Ready", self.desired_owner, 1, 1)
                        or not self._matches(
                            {
                                "type": "text_present",
                                "text": f"Saved {self.case}, revision 1.",
                            },
                            after,
                        )
                    ):
                        raise RuntimeError("Durable save verification failed")
                if after[0] == "/cases/" + self.case:
                    _, status, owner, _, _ = self._site.durable()
                    if self._values(after[2], "definition", "Status") != [
                        status
                    ] or self._values(after[2], "definition", "Owner") != [owner]:
                        raise RuntimeError("Displayed case differs from stored target")
                if after[0] == "/queue?filter=review":
                    ids = [
                        n["text"]
                        for n in after[2].values()
                        if n["role"] == "listitem" and n.get("text")
                    ]
                    if ids != [self.case] or not self._matches(
                        {"type": "text_present", "text": "1 cases shown"}, after
                    ):
                        raise RuntimeError("Filtered queue includes unexpected cases")
            except Exception:
                raise RuntimeError(
                    "Reviewed fixture effect could not be verified"
                ) from None

    def grade(self, answer: dict) -> dict:
        """Independent harness check. The engine never exposes this as an executor method."""
        return self._site.grade(answer)

    async def close(self) -> None:
        async with self._lock:
            if self._temp is not None:
                try:
                    await self._driver.close()
                finally:
                    await asyncio.to_thread(self._site.close)
                    self._temp.cleanup()
                    self._temp = None
