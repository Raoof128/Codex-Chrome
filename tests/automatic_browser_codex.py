"""Verify a natural-language browser request with the installed, signed-in Codex CLI."""

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
PROMPT = (
    "Open https://www.iana.org/help/example-domains in Chrome. Follow the IANA-managed Reserved Domains link, "
    "read the destination, go back, and close the browser. Tell me the destination page title. "
    "Use the visible browser for this task."
)


def model_events(
    prompt: str,
    *,
    manual: bool = False,
    fixture: tuple[Path, str] | None = None,
    fixture_workflow: bool = False,
) -> tuple[int, list[dict]]:
    with tempfile.TemporaryDirectory(prefix="companion-codex-check-") as work:
        # Use the same browser routing instructions as a new chat in the installed project.
        guidance = (ROOT / "AGENTS.md").read_text()
        # Host skill discovery and shell access are disabled in this sandbox.
        # Provide the same installed routing guidance without enabling either.
        skill = ROOT / "skills/codex-chrome-companion/SKILL.md"
        (Path(work) / "AGENTS.md").write_text(guidance + "\n" + skill.read_text())
        command = [
            str(ROOT / "companion"),
            "codex",
            "--no-daemon",
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "--cd",
            work,
            "--color",
            "never",
            "--json",
            "-c",
            'approval_policy="on-request"',
            "-c",
            'web_search="disabled"',
            "-c",
            "mcp_servers.chrome_companion.enabled=false",
            "-c",
            'model_reasoning_effort="low"',
            "--enable",
            "skip_host_skill_discovery",
        ]
        for feature in (
            "shell_tool",
            "unified_exec",
            "plugins",
            "apps",
            "memories",
            "hooks",
            "multi_agent",
            "multi_agent_v2",
            "code_mode",
            "in_app_browser",
        ):
            command.extend(("--disable", feature))
        # A live automatic grant may exist on this Mac. The pairing check
        # must remain a manual, page-free exercise on that machine too.
        if manual:
            command.extend(
                (
                    "-c",
                    'mcp_servers.shared_chrome_tab.env.CODEX_CHROME_PROFILE="manual"',
                    "-c",
                    'mcp_servers.shared_chrome_tab.enabled_tools=["tab_status","tab_share","tab_stop"]',
                )
            )
        if fixture_workflow and fixture is None:
            raise ValueError("Only a temporary fixture may run a workflow")
        if fixture is not None:
            home, profile = fixture
            if (
                manual
                or home.resolve() == Path.home().resolve()
                or home.resolve().parent != Path(tempfile.gettempdir()).resolve()
                or not home.name.startswith("codex-selected-tab-smoke-")
                or not re.fullmatch("[a-f0-9]{16}", profile)
            ):
                raise ValueError("Require a temporary Chrome fixture profile")
            # Both the installation key (HOME) and the temporary browser ID
            # must match. Never fall back to the operator's normal Chrome.
            tools = [
                "tab_share",
                "tab_status",
                "tab_text",
                "tab_read",
                "tab_regions",
                "tab_find",
                "tab_scroll",
                "tab_stop",
            ]
            if fixture_workflow:
                # The test panel selects the mode. The CLI has no navigation,
                # publishing, desktop or file tools, only this local fixture.
                tools.extend(
                    ["tab_list", "tab_select", "tab_locate", "tab_click", "tab_fill"]
                )
                command.extend(
                    ("-c", 'mcp_servers.shared_chrome_tab.env.CODEX_CHROME_YOLO="1"')
                )
            for setting in (
                "mcp_servers.codex_browser.enabled=false",
                f"mcp_servers.shared_chrome_tab.env.HOME={json.dumps(str(home))}",
                f"mcp_servers.shared_chrome_tab.env.CODEX_CHROME_PROFILE={json.dumps(profile)}",
                f"mcp_servers.shared_chrome_tab.enabled_tools={json.dumps(tools)}",
            ):
                command.extend(("-c", setting))
        env = {
            k: os.environ[k]
            for k in ("HOME", "PATH", "LANG", "CODEX_HOME")
            if k in os.environ
        }
        result = subprocess.run(
            [*command, prompt],
            cwd=work,
            env=env,
            timeout=180,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
        )
    return result.returncode, [json.loads(line) for line in result.stdout.splitlines()]


def run() -> dict:
    exit_code, events = model_events(PROMPT)
    calls = []
    destination = ""
    titles = []
    completed = False
    for event in events:
        if event.get("type") == "turn.completed":
            completed = True
        if event.get("type") != "item.completed":
            continue
        item = event.get("item", {})
        if item.get("type") == "agent_message":
            titles.append(item.get("text", "").lower())
        if item.get("type") != "mcp_tool_call":
            continue
        tool = item.get("tool")
        response = item.get("result") or {}
        if (
            item.get("server") != "codex_browser"
            or item.get("error")
            or response.get("is_error")
            or response.get("isError")
        ):
            raise ValueError(f"Codex could not complete its {tool} call")
        view = json.loads(response["content"][0]["text"])
        if tool == "browser_open" and view.get("title") != "Example Domains":
            raise ValueError("Codex opened an unexpected page")
        if tool == "browser_follow":
            if view["url"] != "https://www.iana.org/domains/reserved":
                raise ValueError("Codex followed an unexpected link")
            destination = view["title"].lower()
        if (
            tool == "browser_back"
            and view["url"] != "https://www.iana.org/help/example-domains"
        ):
            raise ValueError("Codex did not go back to the start page")
        if tool == "browser_close" and view != {"closed": True}:
            raise ValueError("Codex did not close its window")
        calls.append(tool)
    essential = [tool for tool in calls if tool != "browser_read"]
    if (
        exit_code
        or not completed
        or not destination
        or essential
        != ["browser_open", "browser_follow", "browser_back", "browser_close"]
        or not any(destination in answer for answer in titles)
    ):
        raise ValueError(
            f"Browser task did not finish with a verified answer (calls: {calls})"
        )
    return {
        "modelTurnsCompleted": 1,
        "tools": calls,
        "publicDestination": "www.iana.org",
        "reportedDestinationTitleMatched": True,
        "windowClosed": True,
    }


def main_chrome_check() -> dict:
    # Opt-in check. Inspect only the process lock and the foreground application's identity.
    lock = Path.home() / "Library/Application Support/Google/Chrome/SingletonLock"
    prior_lock = os.readlink(lock) if lock.is_symlink() else None
    # Noninteractive 'codex exec' cannot present a tool approval. The
    # explicit --main test uses the CLI host directly, with the same config
    # as the host tests and the production Allow once dialog.
    if __package__:
        from .hosts_smoke import request_main_chrome
    else:
        from hosts_smoke import request_main_chrome

    async def launch() -> dict:
        return await asyncio.wait_for(request_main_chrome(), 60)

    result = asyncio.run(launch())
    if result.get("isError") or result.get("is_error"):
        raise ValueError("Chrome did not open. Check the Mac Allow once prompt.")
    action = json.loads(result["content"][0]["text"])
    if action != result.get("structuredContent"):
        raise ValueError("Inconsistent main Chrome response")
    if action.get("browser") != "main" or action.get("action") not in (
        "focused",
        "window_requested",
        "launch_requested",
    ):
        raise ValueError("The tool returned an unexpected activation status")
    # A cold startup can finish acquiring its process lock after the MCP response.
    deadline = time.monotonic() + 8
    while not lock.is_symlink() and time.monotonic() < deadline:
        time.sleep(0.1)
    current_lock = os.readlink(lock)
    expected = int(current_lock.rsplit("-", 1)[1])
    foreground = subprocess.check_output(
        [
            "/usr/bin/osascript",
            "-l",
            "JavaScript",
            "-e",
            'ObjC.import("AppKit"); const app = $.NSWorkspace.sharedWorkspace.frontmostApplication; '
            "JSON.stringify([app.processIdentifier, ObjC.unwrap(app.bundleIdentifier)])",
        ],
        text=True,
        timeout=5,
    )
    if json.loads(foreground) != [expected, "com.google.Chrome"]:
        raise ValueError("The default Chrome instance was not frontmost when checked")
    if prior_lock and prior_lock != current_lock:
        raise ValueError("The main Chrome process changed during the test")
    return {
        "modelTurnsCompleted": 0,
        "host": "terminal",
        "tool": "browser_open_main",
        "requestedUrl": False,
        "action": action["action"],
        "existingMainProcessRetained": bool(prior_lock),
        "defaultChromeProcessFrontmost": True,
    }


def shared_tab_check() -> dict:
    exit_code, events = model_events(
        "Request a manual, one-tab Chrome pairing code with tab_share and manual set to true. "
        "Reply with that code only. Do not open, read or interact with any page.",
        manual=True,
    )
    items = [e["item"] for e in events if e.get("type") == "item.completed"]
    calls = [i for i in items if i.get("type") == "mcp_tool_call"]
    if (
        exit_code
        or not any(e.get("type") == "turn.completed" for e in events)
        or not calls
        or any(
            i.get("server") != "shared_chrome_tab"
            or i.get("tool") not in ("tab_status", "tab_share")
            or (
                i.get("tool") == "tab_share"
                and i.get("arguments", {}).get("manual") is not True
            )
            or i.get("error")
            for i in calls
        )
    ):
        raise ValueError("The model did not stay within selected-tab pairing")
    codes = set()
    for item in calls:
        result = item.get("result") or {}
        if result.get("is_error") or result.get("isError"):
            raise ValueError("Shared-tab registration did not complete the tool call")
        data = json.loads(result["content"][0]["text"])
        if item["tool"] == "tab_share" and data.get("state") == "waiting":
            codes.add(data.get("code"))
    message = " ".join(
        i.get("text", "") for i in items if i.get("type") == "agent_message"
    )
    if len(codes) != 1 or not any(
        isinstance(c, str) and re.fullmatch(r"[0-9]{8}", c) and c in message
        for c in codes
    ):
        raise ValueError("The model did not report the actual pairing code")
    return {
        "modelTurnsCompleted": 1,
        "tools": [i["tool"] for i in calls],
        "pairingCodeMatched": True,
        "pageActions": 0,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--main", action="store_true", help="bring the actual main Chrome forward"
    )
    mode.add_argument(
        "--share", action="store_true", help="check real Codex selected-tab pairing"
    )
    args = parser.parse_args()
    check = shared_tab_check if args.share else main_chrome_check if args.main else run
    print(json.dumps(check(), indent=2))
