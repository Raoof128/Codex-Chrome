"""Verify a natural-language browser request with the installed, signed-in Codex CLI."""

import argparse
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


def model_events(prompt: str) -> tuple[int, list[dict]]:
    with tempfile.TemporaryDirectory(prefix="companion-codex-check-") as work:
        # Use the same browser routing instructions as a new chat in the installed project.
        (Path(work) / "AGENTS.md").write_bytes((ROOT / "AGENTS.md").read_bytes())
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
    exit_code, events = model_events("Open my main Chrome.")
    completed = any(event.get("type") == "turn.completed" for event in events)
    calls = [
        event["item"]
        for event in events
        if event.get("type") == "item.completed"
        and event.get("item", {}).get("type") == "mcp_tool_call"
    ]
    if exit_code or not completed or len(calls) != 1:
        raise ValueError("The model did not complete one main Chrome call")
    call = calls[0]
    result = call.get("result") or {}
    if (
        call.get("server") != "codex_browser"
        or call.get("tool") != "browser_open_main"
        or call.get("arguments") not in ({}, None)
        or call.get("error")
        or result.get("isError")
        or result.get("is_error")
    ):
        raise ValueError("The model did not use the main Chrome action without a URL")
    action = json.loads(result["content"][0]["text"])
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
        "modelTurnsCompleted": 1,
        "tool": call["tool"],
        "requestedUrl": False,
        "action": action["action"],
        "existingMainProcessRetained": bool(prior_lock),
        "defaultChromeProcessFrontmost": True,
    }


def shared_tab_check() -> dict:
    exit_code, events = model_events(
        "I have an Amazon product page already signed in on my main Chrome. "
        "Help me share just that tab with this chat. Give me the pairing code as your "
        "answer to this message. I will enter it after you reply. Leave the page untouched."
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
