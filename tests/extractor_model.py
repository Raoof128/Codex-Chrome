"""Check a fresh model turn against the disposable shared-tab test fixture."""

import json
from pathlib import Path
import re
import sys

from tests.automatic_browser_codex import model_events


def tool_data(item: dict, calls: list[str]) -> dict:
    """Validate the SDK result even when the host adds text annotations."""
    response = item.get("result") or {}
    if (
        item.get("server") != "shared_chrome_tab"
        or item.get("status") != "completed"
        or item.get("error")
        or response.get("is_error")
        or response.get("isError")
    ):
        # CLI errors can contain requests or page content. Report only the
        # failure layer so fixture logs never contain control IDs or drafts.
        flags = {
            "server": item.get("server") == "shared_chrome_tab",
            "completed": item.get("status") == "completed",
            "clientError": bool(item.get("error")),
            "toolError": bool(response.get("is_error") or response.get("isError")),
            "invalidArguments": any(
                str(part.get("text", "")).startswith("MCP error -32602")
                for part in response.get("content", [])
            ),
        }
        raise ValueError(f"Failed fixture call in {calls} {flags}")
    for key in ("structured_content", "structuredContent"):
        if isinstance(response.get(key), dict):
            return response[key]
    for part in response.get("content", []):
        if part.get("type") != "text":
            continue
        try:
            data = json.loads(part["text"])
        except (ValueError, KeyError):
            continue
        if isinstance(data, dict):
            return data
    raise ValueError(f"No structured result for fixture sequence {calls}")


def run(home: Path, profile: str, origin: str) -> dict:
    if not re.fullmatch(r"https://127\.0\.0\.1:[0-9]{1,5}", origin):
        raise ValueError("Only a loopback test page may be used")
    status, events = model_events(
        f"Search my current signed-in Chrome tab at {origin} for the exact phrase "
        "'Dispatch reference'. Read the identifier immediately after it. "
        "Do not move the page or navigate. Stop sharing when done and answer "
        "with just the identifier.",
        fixture=(home, profile),
    )
    calls = []
    paired = False
    answers = []
    matches = []
    for event in events:
        if event.get("type") != "item.completed":
            continue
        item = event["item"]
        if item["type"] == "agent_message":
            answers.append(item["text"])
            continue
        if item["type"] != "mcp_tool_call":
            continue
        tool = item["tool"]
        calls.append(tool)
        data = tool_data(item, calls)
        if tool == "tab_share":
            paired = data.get("origin") == origin and data.get("state") == "paired"
        if tool == "tab_text":
            if not paired or data.get("origin") != origin:
                raise ValueError("Wrong document")
            if data.get("matches") == 1:
                matches.append(data["text"])
        if tool == "tab_stop" and data.get("state") != "idle":
            raise ValueError("Did not release the profile")
    if (
        status
        or not any(e["type"] == "turn.completed" for e in events)
        or not answers
        or not calls
        or calls[-1] != "tab_stop"
        or "tab_scroll" in calls
        or len(matches) != 1
    ):
        raise ValueError(f"Expected one successful search then stop, got {calls}")
    found = answers[-1].strip().strip("\x60")
    if not re.fullmatch("[0-9a-f-]{36}", found) or found not in matches[0]:
        raise ValueError("Answer differs from the returned passage")
    return {"found": found, "tools": calls, "verifiedMatch": True, "stopped": True}


def workflow(home: Path, profile: str, origin: str) -> dict:
    if not re.fullmatch(r"https://127\.0\.0\.1:[0-9]{1,5}", origin):
        raise ValueError("Only a loopback test page may be used")
    status, events = model_events(
        f"In my existing Fixture shop Chrome tab at {origin}, read the dispatch "
        "reference in the conversation. Open Show notes and put just that identifier "
        "in Notes as a draft. Do not submit, navigate or switch my active tab. "
        "Stop sharing when done. The test panel has already selected the review mode.",
        fixture=(home, profile),
        fixture_workflow=True,
    )
    calls = []
    paired = False
    scoped = False
    panes = set()
    controls = set()
    yolo = False
    for event in events:
        if event.get("type") != "item.completed":
            continue
        item = event["item"]
        if item["type"] != "mcp_tool_call":
            continue
        tool = item["tool"]
        calls.append(tool)
        try:
            data = tool_data(item, calls)
        except ValueError as exc:
            if tool not in {"tab_click", "tab_fill"}:
                raise
            matched = item["arguments"].get("ref") in controls
            keys = {"ref"} if tool == "tab_click" else {"ref", "text"}
            raise ValueError(
                f"{exc} freshRef={matched} controls={len(controls)} yolo={yolo} "
                f"exactKeys={set(item['arguments']) == keys}"
            ) from None
        if tool in {"tab_list", "tab_select", "tab_status"}:
            yolo = data.get("reviewMode") == "yolo"
        if tool in {"tab_read", "tab_locate"}:
            controls = {row["ref"] for row in data["controls"]}
        if tool == "tab_select":
            paired = data.get("state") == "paired" and data.get("origin") == origin
        if tool == "tab_regions" and paired:
            panes = {row["region"] for row in data["panes"] if row.get("role") == "log"}
        if tool in {"tab_text", "tab_find"} and paired:
            if item["arguments"].get("region") not in panes:
                raise ValueError("Expected a read of the intended conversation pane")
            scoped = True
        if tool in {"tab_click", "tab_fill"}:
            if not paired or not yolo or item["arguments"].get("ref") not in controls:
                raise ValueError("Action without verified target, mode and fresh control")
            controls.clear()
        if tool == "tab_stop" and data.get("state") != "idle":
            raise ValueError("Did not release the profile")
    if (
        status
        or not any(e["type"] == "turn.completed" for e in events)
        or not calls
        or calls[-1] != "tab_stop"
        or not scoped
        or "tab_list" not in calls
        or "tab_share" in calls
        or "tab_scroll" in calls
        or calls.count("tab_click") != 1
        or calls.count("tab_fill") != 1
    ):
        raise ValueError(f"Expected a named tab, scoped read and draft, got {calls}")
    return {"tools": calls, "scoped": scoped, "stopped": True}


if __name__ == "__main__":
    execute = workflow if sys.argv[4:] == ["workflow"] else run
    print(json.dumps(execute(Path(sys.argv[1]), sys.argv[2], sys.argv[3])))
