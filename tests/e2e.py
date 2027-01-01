"""Exercise all three registered tool catalogs against isolated Chrome profiles."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys

from packages.companion.mcp_catalog import METHODS
from packages.companion.registration import BROWSER_TOOLS, SHARED_TAB_TOOLS
from scripts.panel import running

ROOT = Path(__file__).resolve().parents[1]
LOG = ROOT / ".local" / "e2e"


def run(name: str, *command: str, timeout: int = 180) -> str:
    # Write raw diagnostics to a private local directory. Only tool names,
    # counts and checks on synthetic results go into the release report.
    print(f"Running {name}", flush=True)
    path = LOG / (name + ".log")
    with path.open("w") as output:
        result = subprocess.run(
            command,
            cwd=ROOT,
            timeout=timeout,
            stdout=output,
            stderr=subprocess.STDOUT,
            env={**os.environ, "NO_COLOR": "1"},
        )
    if result.returncode:
        raise RuntimeError(f"{name} failed. See {path.relative_to(ROOT)}")
    return path.read_text()


def exact(catalog, passed, name: str) -> list[str]:
    delta = set(catalog) ^ set(passed)
    if delta:
        raise AssertionError(f"{name} tool coverage mismatch {sorted(delta)}")
    return sorted(set(passed))


def main() -> None:
    LOG.mkdir(parents=True, exist_ok=True, mode=0o700)
    report = LOG / "coverage.json"
    report.unlink(missing_ok=True)
    # All headed exercises share the Mac foreground. Always run serially.
    suite = run("check", "make", "check", timeout=1500)
    if not re.search(r"^✔ browser_open_main focuses and routes", suite, re.M):
        raise AssertionError("Main launcher integration must pass, including on macOS")
    if (
        not re.search(r"^ℹ skipped 0$", suite, re.M)
        or re.search(r"^ℹ (?:skipped|cancelled|todo) [1-9]|skipped=[1-9]", suite, re.M)
    ):
        raise AssertionError("A suite was skipped")
    py = list(map(int, re.findall(r"^Ran (\d+) tests", suite, re.M)))
    node = int(re.search(r"^ℹ pass (\d+)", suite, re.M)[1])
    assert len(py) == 3
    print(f"Passed {sum(py) + node} tests", flush=True)
    run("screens", "make", "ui-audit")
    hosts = json.loads(run("hosts", sys.executable, "-B", "tests/hosts_smoke.py"))[
        "hosts"
    ]
    assert set(hosts) == {"terminal", "desktop"}
    for host in hosts.values():
        # The host test rejects invalid main Chrome input. Only the separate
        # positive two-browser test above counts toward launcher coverage.
        public = exact(
            BROWSER_TOOLS,
            host["successfulBrowserTools"] + ["browser_open_main"],
            "public",
        )
    invoked = set()
    families = {}
    for family in [
        "structured_record_update",
        "dashboard_lookup",
        "semantic_ui_regression",
    ]:
        data = json.loads(
            run(family, "node", "tests/runtime_smoke.mjs", "--family", family)
        )
        assert data["status"] == "passed" and not data["duplicateEffects"]
        invoked.update(data["successfulTools"])
        families[family] = data["mcpCalls"]
    # A previously built bundle may still contain old Python modules or Swift code.
    if list(running()):
        raise RuntimeError("An operator window is in use")
    run("compile", "make", "panel")
    native = json.loads(
        run(
            "swift-panel",
            "node",
            "tests/runtime_smoke.mjs",
            "--panel",
            "--family",
            "dashboard_lookup",
        )
    )
    assert (
        native["status"] == "passed"
        and native["native"]
        and native["verifiedSteps"] > 0
    )
    fixtures = exact(METHODS, invoked, "fixture")
    calls = {}
    background = []
    for mode, flags in [
        ("manual", ["--reconnect"]),
        ("automatic", ["--automatic", "--full"]),
        ("minimized", ["--automatic", "--minimized"]),
    ]:
        log = run(mode, "node", "tests/shared_tab_smoke.mjs", *flags)
        data = json.loads(log.strip().splitlines()[-1])
        assert data["mode"] == ("manual" if mode == "manual" else "automatic")
        exact(SHARED_TAB_TOOLS, data["catalog"], mode)
        if mode != "manual":
            records = (json.loads(line) for line in log.splitlines() if line.startswith("{"))
            checks = [item for item in records if "backgroundWindows" in item]
            assert checks == [
                {
                    "backgroundWindows": 2,
                    "minimized": mode == "minimized",
                    "taskWindowPreserved": True,
                    "editorPreserved": True,
                    "nestedScroll": True,
                    "fields": True,
                }
            ]
            background.extend(checks)
        if mode == "minimized":
            # The main exercises must already cover every registered tool.
            assert set(data["passed"]) <= set(calls["automatic"])
            continue
        calls[mode] = data["passed"]
    # Count MCP requests at the client, including failed calls. Do not count
    # setup, the ambiguity check, the separate baseline, or final cleanup.
    options = run("options", "node", "tests/shared_tab_smoke.mjs", "--options")
    grouped = next(
        item for item in (json.loads(line) for line in options.splitlines() if line.startswith("{"))
        if item.get("groupedOptions")
    )
    assert grouped["separateLookupCalls"] == 3 and grouped["lookupAndFormCalls"] == 2
    assert grouped["ambiguousSkipped"] and grouped["delayedRead"]
    # Playwright reports every tab as visible. This run starts Chrome directly.
    parity = {}
    for mode, flags in [("hidden", []), ("minimized", ["--minimized"])]:
        log = run("parity-" + mode, "node", "tests/parity_smoke.mjs", *flags)
        data = json.loads(log.strip().splitlines()[-1])
        assert data["passed"] and not data["failed"]
        parity[mode] = data["passed"]
        calls["parity"] = data["tools"]
    shared = exact(SHARED_TAB_TOOLS, sum(calls.values(), []), "shared")
    results = {
        "version": json.loads(
            (ROOT / "extension/shared-tab/manifest.json").read_text()
        )["version"],
        "python": py,
        "node": node,
        "shared": shared,
        "byMode": calls,
        "groupedOptions": grouped,
        "background": background,
        "parity": parity,
        "browser": public,
        "fixture": fixtures,
        "fixtureCalls": families,
        "nativePanelCalls": native["mcpCalls"],
        "hosts": sorted(hosts),
        "axe": bool(os.getenv("AXE")),
        "limitations": [
            "Temporary Chrome profiles",
            "Isolated launcher with Chrome YOLO and synthetic file chooser",
            "Synthetic panel CLI responses",
        ],
    }
    report.write_text(json.dumps(results, indent=2) + "\n")
    print(
        f"Passed {len(shared)} shared, {len(public)} browser and {len(fixtures)} fixture tools. See {report.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
