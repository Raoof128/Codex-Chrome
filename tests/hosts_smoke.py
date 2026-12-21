"""Exercise the real registered Companion from both installed macOS Codex hosts."""

import asyncio
import errno
from contextlib import asynccontextmanager, closing
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
# Allow direct execution from the workspace root as documented.
sys.path.insert(0, str(ROOT))

from packages.companion.mcp_catalog import METHODS  # noqa: E402
from packages.companion.registration import (  # noqa: E402
    SHARED_TAB_TOOLS,
    TERMINAL_HOSTS,
    project_config,
)
from packages.companion.security import setup  # noqa: E402
from packages.protocol import validate_exchange  # noqa: E402

SERVER = "chrome_companion"
DESKTOP = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"
BROWSER = "codex_browser"


async def exercise_shared_tab(rpc, context: dict) -> list[str]:
    name = "shared_chrome_tab"
    status = await rpc(
        "mcpServerStatus/list",
        {**context, "serverName": name, "detail": "toolsAndAuthOnly"},
    )
    catalogs = [row["tools"] for row in status["data"] if row["name"] == name]
    if len(catalogs) != 1 or {t["name"] for t in catalogs[0].values()} != set(
        SHARED_TAB_TOOLS
    ):
        raise ValueError("Selected-tab tools missing from the installed Codex host")
    trace = []
    for tool, expected in (
        ("tab_status", "idle"),
        ("tab_share", "waiting"),
        ("tab_stop", "idle"),
    ):
        result = await rpc(
            "mcpServer/tool/call",
            {
                **context,
                "server": name,
                "tool": tool,
                "arguments": {"manual": True} if tool == "tab_share" else {},
            },
        )
        if (
            result.get("isError")
            or result.get("structuredContent", {}).get("state") != expected
        ):
            raise ValueError(f"Unexpected selected-tab result for {tool}")
        trace.append(tool)
    return trace


async def exercise_browser(rpc, context: dict) -> tuple[list[str], int, list[str]]:
    expected = {
        "browser_open_main",
        "browser_open",
        "browser_read",
        "browser_scroll",
        "browser_follow",
        "browser_click",
        "browser_search",
        "browser_back",
        "browser_close",
    }
    status = await rpc(
        "mcpServerStatus/list",
        {
            **context,
            "serverName": BROWSER,
            "detail": "toolsAndAuthOnly",
        },
    )
    tools = [row["tools"] for row in status["data"] if row["name"] == BROWSER]
    if len(tools) != 1 or {tool["name"] for tool in tools[0].values()} != expected:
        raise ValueError("Automatic browser tools missing from the host")
    trace = []
    successful = set()

    async def call(name, args=None, *, error=False):
        result = await rpc(
            "mcpServer/tool/call",
            {
                **context,
                "server": BROWSER,
                "tool": name,
                "arguments": args or {},
            },
        )
        if bool(result.get("isError")) != error:
            raise ValueError(f"Unexpected automatic browser result for {name}")
        trace.append(name)
        if not error:
            successful.add(name)
            value = json.loads(result["content"][0]["text"])
            if value != result.get("structuredContent"):
                raise ValueError("Host returned inconsistent browser results")
            return value

    def target(page, group, label):
        return next(row["ref"] for row in page[group] if row["label"] == label)

    # Invalid input is rejected at the schema boundary before the main browser can open.
    await call("browser_open_main", {"url": 42}, error=True)
    await call("browser_read", error=True)
    start = await call("browser_open")
    if start["url"] != "https://companion.test/":
        raise ValueError("Unexpected browser start page")
    hit = await call("browser_read", {"extract": "main", "query": "offline library"})
    if hit["matches"] != 1 or "offline library" not in hit["text"]:
        raise ValueError("Host missed the requested article passage")
    chunk = await call("browser_read", {"extract": "page", "limit": 13})
    tail = await call(
        "browser_read",
        {
            "extract": "page",
            "offset": chunk["nextOffset"],
            "snapshot": chunk["snapshot"],
        },
    )
    if len(chunk["text"] + tail["text"]) != chunk["totalUnits"]:
        raise ValueError("Host did not reconstruct the complete fixture")
    await call("browser_scroll", {"direction": "down"})
    read = await call("browser_read")
    guide = await call(
        "browser_follow", {"ref": target(read, "links", "Reading guide")}
    )
    if guide["url"] == start["url"] or "reading guide" not in guide["title"].lower():
        raise ValueError("Automatic browser failed to follow the guide")
    back = await call("browser_back")
    expanded = await call(
        "browser_click", {"ref": target(back, "controls", "Browser controls")}
    )
    if expanded["text"] == back["text"]:
        raise ValueError("Click did not change the visible page text")
    results = await call(
        "browser_search",
        {
            "ref": target(expanded, "searches", "Search the library"),
            "query": "privacy",
        },
    )
    target(results, "links", "Privacy notes")
    await call("browser_close")
    await call("browser_read", error=True)
    return trace, len(tools[0]), sorted(successful)


@asynccontextmanager
async def codex_host(executable: str, work: Path, state: Path):
    work.mkdir(mode=0o700)
    config = work / "config"
    config.mkdir(mode=0o700)
    (config / "config.toml").write_text(
        'cli_auth_credentials_store="file"\nmcp_oauth_credentials_store="file"\n'
        "[analytics]\nenabled=false\n" + project_config(ROOT, state),
        encoding="utf-8",
    )
    env = {
        "HOME": str(work),
        "CODEX_HOME": str(config),
        "TMPDIR": str(work),
        "PATH": os.defpath,
    }
    version = (
        subprocess.check_output(
            [executable, "--version"],
            env=env,
            cwd=work,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
        .decode()
        .strip()
    )
    proc = await asyncio.create_subprocess_exec(
        executable,
        "app-server",
        "--stdio",
        env=env,
        cwd=work,
        limit=2 * 1024 * 1024,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    serial = 0

    async def rpc(method: str, params: dict, notify=False):
        nonlocal serial
        msg = {"method": method, "params": params}
        if not notify:
            serial += 1
            msg["id"] = serial
        proc.stdin.write(json.dumps(msg).encode() + b"\n")
        await proc.stdin.drain()
        if notify:
            return
        while line := await proc.stdout.readline():
            response = json.loads(line)
            if "method" in response and "id" in response:
                raise ValueError("Unexpected interactive request")
            if response.get("id") == serial:
                if "error" in response:
                    raise ValueError(
                        f"Host refused {method} ({response['error'].get('code')})"
                    )
                return response["result"]
        raise ValueError(f"Host disconnected during {method}")

    try:
        await rpc(
            "initialize",
            {"clientInfo": {"name": "companion_registered_smoke", "version": "1.0"}},
        )
        await rpc("initialized", {}, True)
        thread = await rpc(
            "thread/start",
            {
                "ephemeral": True,
                "cwd": str(work),
                "sandbox": "read-only",
                "approvalPolicy": "on-request",
            },
        )
        context = {"threadId": thread["thread"]["id"]}
        yield rpc, context, version
    finally:
        proc.stdin.close()
        try:
            await asyncio.wait_for(proc.wait(), 5)
        except TimeoutError:
            proc.kill()
            await proc.wait()


def terminal_executable() -> str:
    # Match the launcher and the broker's executable identity check. Shell
    # wrappers on PATH may require Node, absent from the isolated host PATH.
    for path in TERMINAL_HOSTS:
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    raise ValueError("Cannot find the registered Codex CLI")


async def request_main_chrome() -> dict:
    """Opt-in launcher check. Leave the system confirmation to the operator."""
    cli = terminal_executable()
    with tempfile.TemporaryDirectory(prefix="cc-main-", dir="/tmp") as temp:
        root = Path(temp)
        state = root / "state"
        setup(state)
        async with codex_host(cli, root / "terminal", state) as (rpc, context, _):
            return await rpc(
                "mcpServer/tool/call",
                {
                    **context,
                    "server": BROWSER,
                    "tool": "browser_open_main",
                    "arguments": {},
                },
            )


async def exercise(
    executable: str, work: Path, state: Path, peer_task: str | None
) -> tuple[dict, str]:
    async with codex_host(executable, work, state) as (rpc, context, version):
        status = await rpc(
            "mcpServerStatus/list",
            {**context, "serverName": SERVER, "detail": "toolsAndAuthOnly"},
        )
        rows = [row for row in status["data"] if row["name"] == SERVER]
        if len(rows) != 1 or set(t["name"] for t in rows[0]["tools"].values()) != set(
            METHODS
        ):
            raise ValueError(
                "Registered host catalog differs from the nine executor tools"
            )
        trace = []

        async def call(tool: str, request_id: str, params: dict, *, expect_error=False):
            args = {"requestId": request_id, "params": params}
            raw = await rpc(
                "mcpServer/tool/call",
                {**context, "server": SERVER, "tool": tool, "arguments": args},
            )
            if bool(raw.get("isError")) != expect_error:
                raise ValueError(f"Unexpected tool result for {tool}")
            candidate = json.loads(raw["content"][0]["text"])
            request = {"protocolVersion": "0.1", "method": METHODS[tool], **args}
            verified = validate_exchange(
                json.dumps(request).encode(), json.dumps(candidate).encode()
            )
            if raw.get("structuredContent") != verified:
                raise ValueError("Host text and structured content disagree")
            trace.append(tool)
            return verified

        create = await call(
            "task_create", "create-1", {"goal": "Read a fixture task in this client"}
        )
        task = create["result"]["taskId"]
        repeat = await call(
            "task_create", "create-1", {"goal": "Read a fixture task in this client"}
        )
        if repeat != create:
            raise ValueError("Exact replay changed the created task")
        await call("task_continuation", "read-1", {"taskId": task})
        await call(
            "diagnostics",
            "health-1",
            {"taskId": task, "scope": "connection", "maxItems": 2},
        )
        if peer_task:
            refused = await call(
                "task_continuation", "cross-1", {"taskId": peer_task}, expect_error=True
            )
            if refused["error"]["code"] != "CALLER_SCOPE_MISMATCH":
                raise ValueError("Foreign task was not scope-denied")
        browser_calls, browser_count, successful = await exercise_browser(rpc, context)
        return {
            "version": version,
            "catalogSize": len(METHODS),
            "toolsCalled": trace,
            "exactReplayMatched": True,
            "foreignTaskDenied": True if peer_task else None,
            "automaticBrowserCalls": browser_calls,
            "successfulBrowserTools": successful,
            "automaticBrowserCatalogSize": browser_count,
            "sharedTabCalls": await exercise_shared_tab(rpc, context),
        }, task


async def run() -> dict:
    cli = terminal_executable()
    with tempfile.TemporaryDirectory(prefix="cc-hosts-", dir="/tmp") as temp:
        root = Path(temp)
        state = root / "state"
        setup(state)
        proc = await asyncio.create_subprocess_exec(
            str(ROOT / "companion"),
            "--state-dir",
            str(state),
            "broker",
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            cwd=ROOT,
        )
        try:
            for _ in range(150):
                if (state / "executor.sock").is_socket():
                    break
                if proc.returncode is not None:
                    raise ValueError("Test broker failed to start")
                await asyncio.sleep(0.05)
            else:
                raise ValueError("Test broker startup timed out")
            report = {}
            peer_task = None
            for owner, exe in (("terminal", cli), ("desktop", DESKTOP)):
                result, task = await asyncio.wait_for(
                    exercise(exe, root / owner, state, peer_task), 90
                )
                with closing(
                    sqlite3.connect(
                        (state / "journal.sqlite3").as_uri() + "?mode=ro", uri=True
                    )
                ) as db:
                    actual = db.execute(
                        "SELECT owner FROM tasks WHERE id=?", (task,)
                    ).fetchone()
                if actual != (owner,):
                    raise ValueError(
                        "Kernel-selected credential did not match independently recorded owner"
                    )
                report[owner] = {**result, "journalOwner": actual[0]}
                peer_task = task
            return {
                "hosts": report,
                "modelTurns": 0,
                "automaticBrowserCalls": sum(
                    len(host["automaticBrowserCalls"]) for host in report.values()
                ),
                "desktopGui": "not_exercised",
            }
        finally:
            if proc.returncode is None:
                proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), 7)
            except TimeoutError:
                proc.kill()
                await proc.wait()


if __name__ == "__main__":
    try:
        print(json.dumps(asyncio.run(run()), indent=2))
    except (
        OSError,
        ValueError,
        KeyError,
        subprocess.SubprocessError,
        sqlite3.Error,
    ) as exc:
        # Show which operation failed without dumping process arguments, paths,
        # page bodies or other private diagnostics from a host.
        detail = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
        if isinstance(exc, OSError):
            detail += " " + errno.errorcode.get(exc.errno, "unknown errno")
        trace = exc.__traceback__
        where = []
        while trace:
            if trace.tb_frame.f_globals.get("__name__") == __name__:
                where.append(f"{trace.tb_frame.f_code.co_name}:{trace.tb_lineno}")
            trace = trace.tb_next
        print(f"Host smoke failed: {detail} at {' > '.join(where)}", file=sys.stderr)
        raise SystemExit(1)
