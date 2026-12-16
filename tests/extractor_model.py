"""Check a fresh model turn against the disposable shared-tab test fixture."""

import json
from pathlib import Path
import re
import sys

from tests.automatic_browser_codex import model_events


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
        response = item.get("result") or {}
        calls.append(tool)
        if (
            item.get("server") != "shared_chrome_tab"
            or item.get("error")
            or response.get("is_error")
            or response.get("isError")
        ):
            raise ValueError(f"Failed call in fixture sequence {calls}")
        data = json.loads(response["content"][0]["text"])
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


if __name__ == "__main__":
    print(json.dumps(run(Path(sys.argv[1]), sys.argv[2], sys.argv[3])))
