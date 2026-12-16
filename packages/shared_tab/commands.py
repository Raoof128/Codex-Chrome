"""Closed schemas for additional extension commands. No CDP method passthrough."""

import re

from .wire import WireError, valid_id, valid_text

REVIEW = (
    "click",
    "fill",
    "select_option",
    "screenshot",
    "computer",
    "upload",
    "download",
    "gif",
    "resize",
    "javascript",
    "shortcut_run",
)
POINTERS = (
    "left_click",
    "right_click",
    "double_click",
    "triple_click",
    "hover",
    "scroll_to",
    "drag",
    "key",
)
KEYS = (
    "Enter",
    "Escape",
    "Tab",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
    "PageUp",
    "PageDown",
    "Space",
)
OPTIONS = {
    "debug": {"action": ("start", "stop")},
    "console": {"query?": 80, "limit?": (1, 100), "clear?": bool, "errors?": bool},
    "network": {"query?": 80, "limit?": (1, 100), "clear?": bool},
    "computer": {
        "action": POINTERS,
        "ref": str,
        "to?": str,
        "key?": KEYS,
        "x?": (0, 10000),
        "y?": (0, 10000),
        "shift?": bool,
        "repeat?": (1, 10),
    },
    "upload": {"ref": str, "imagesOnly?": bool},
    "download": {"ref": str},
    "resize": {"width": (360, 3840), "height": (320, 2160)},
    "gif": {"action": ("start", "stop", "export", "clear")},
    "javascript": {"expression": 1024},
    "shortcuts": {},
    "shortcut_run": {"shortcut": str},
    "group": {},
    "group_read": {"query?": 80},
    "page": {"depth?": (1, 12), "limit?": (10, 300)},
    "text": {
        "offset?": (0, 500000),
        "limit?": (1, 24000),
        "query?": 80,
        "scope?": ("page", "main"),
        "region?": str,
        "snapshot?": str,
    },
    "locate": {"query": 80},
    "screenshot": {
        "x?": (0, 10000),
        "y?": (0, 10000),
        "width?": (1, 10000),
        "height?": (1, 10000),
        "save?": bool,
    },
    "browsers": {},
    "select_browser": {"browser": str},
    "switch_browser": {},
}


def validate(request: dict) -> None:
    op = request["op"]
    keys = set(request) - {"op", "id"}
    for key, rule in OPTIONS[op].items():
        name = key.rstrip("?")
        if key.endswith("?") and name not in request:
            continue
        value = request.get(name)
        if rule is bool:
            ok = type(value) is bool
        elif rule is str:
            ok = valid_id(value)
        elif type(rule) is int:
            ok = valid_text(value, rule) and value.strip()
        elif isinstance(rule[0], int):
            ok = type(value) is int and rule[0] <= value <= rule[1]
        else:
            ok = value in rule
        if not ok:
            raise WireError("Invalid tab operation argument.")
        keys.discard(name)
    if keys:
        raise WireError("Unexpected tab operation arguments.")
    if op == "text":
        if "region" in request and "scope" in request:
            raise WireError("Choose a pane or a page scope.")
        if "snapshot" in request and not re.fullmatch(
            "[a-f0-9]{64}", request["snapshot"]
        ):
            raise WireError("Use the snapshot from the previous text result.")
    if op == "screenshot" and len(set(request) & {"x", "y", "width", "height"}) not in (
        0,
        4,
    ):
        raise WireError("Provide all four screenshot bounds.")
    if op == "computer" and (
        (request["action"] == "drag") != ("to" in request)
        or (request["action"] == "key") != ("key" in request)
        or ("x" in request) != ("y" in request)
        or ("x" in request and request["action"] in ("key", "scroll_to"))
        or ("repeat" in request and request.get("key") not in KEYS[3:-1])
    ):
        raise WireError(
            "Check pointer coordinates, drag destination or navigation key."
        )
