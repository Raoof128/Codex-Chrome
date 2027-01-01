"""Closed schemas for additional extension commands. No CDP method passthrough."""

import re

from .wire import WireError, valid_id, valid_plain, valid_text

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
    "pixel",
    "form",
    "dialog",
    "script",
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
    "console": {
        "query?": 80,
        "pattern?": 80,
        "limit?": (1, 100),
        "clear?": bool,
        "errors?": bool,
    },
    "network": {
        "query?": 80,
        "scope?": ("all",),
        "limit?": (1, 100),
        "clear?": bool,
        "errors?": bool,
    },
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
    "gif": {
        "action": ("start", "stop", "export", "clear"),
        "labels?": bool,
        "clicks?": bool,
        "progress?": bool,
        "caption?": bool,
    },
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
# Commands with nested or conditional arguments, checked by EXTRA below. Keep
# these in step with extension/shared-tab/commands.mjs.
MODIFIERS = ("cmd", "ctrl", "alt", "shift")
CHORD = re.compile(
    r"(?:(?:cmd|ctrl|alt|shift)\+){0,4}(?:Enter|Escape|Tab|Backspace|Delete|Space"
    r"|Home|End|PageUp|PageDown|ArrowUp|ArrowDown|ArrowLeft|ArrowRight"
    r"|F(?:[1-9]|1[0-2])|[\x21-\x7e])",
    re.ASCII,
)
POINTED = (
    "left_click",
    "right_click",
    "double_click",
    "triple_click",
    "hover",
    "drag",
    "scroll",
)


def _within(value: object, low: int, high: int) -> bool:
    return type(value) is int and low <= value <= high


def _pixel(args: dict) -> bool:
    action = args.get("action")
    allowed = {"action"}
    if action in POINTED:
        allowed |= {"x", "y"}
        if not all(_within(args.get(key), 0, 10000) for key in ("x", "y")):
            return False
        if action != "scroll":
            allowed.add("modifiers")
            held = args.get("modifiers", [])
            if (
                not isinstance(held, list)
                or any(key not in MODIFIERS for key in held)
                or len(set(held)) != len(held)
            ):
                return False
        if action == "drag":
            allowed |= {"toX", "toY"}
            if not all(_within(args.get(key), 0, 10000) for key in ("toX", "toY")):
                return False
        if action == "scroll":
            allowed |= {"direction", "amount"}
            if args.get("direction") not in (
                "up",
                "down",
                "left",
                "right",
            ) or not _within(args.get("amount", 1), 1, 20):
                return False
    elif action == "type":
        allowed.add("text")
        if not valid_plain(args.get("text"), 32_000):
            return False
    elif action == "key":
        allowed |= {"keys", "repeat"}
        keys = args.get("keys")
        if (
            not isinstance(keys, str)
            or not CHORD.fullmatch(keys)
            or not _within(args.get("repeat", 1), 1, 100)
        ):
            return False
    else:
        return False
    return set(args) <= allowed


def _form(args: dict) -> bool:
    fields = args.get("fields")
    if set(args) != {"fields"} or not isinstance(fields, list):
        return False
    if not 1 <= len(fields) <= 25:
        return False
    seen = set()
    for field in fields:
        if (
            not isinstance(field, dict)
            or len(field) != 2
            or not valid_id(field.get("ref"))
            or field["ref"] in seen
        ):
            return False
        seen.add(field["ref"])
        if "text" in field:
            ok = valid_plain(field["text"], 8000)
        elif "spin" in field:
            ok = type(field["spin"]) is int and 0 <= field["spin"] <= 59
        elif "option" in field:
            ok = valid_text(field["option"], 140)
        else:
            ok = type(field.get("checked")) is bool
        if not ok:
            return False
    return True


def _frames(args: dict) -> bool:
    if "frame" in args and not valid_id(args["frame"]):
        return False
    if "query" in args and not (
        "frame" in args and valid_text(args["query"], 80) and args["query"].strip()
    ):
        return False
    return set(args) <= {"frame", "query"}


def _dialog(args: dict) -> bool:
    if args.get("action") not in ("status", "accept", "dismiss"):
        return False
    if "text" in args and not (
        args["action"] == "accept" and valid_text(args["text"], 1000)
    ):
        return False
    return set(args) <= {"action", "text"}


def _script(args: dict) -> bool:
    code = args.get("code")
    if set(args) != {"code"} or not isinstance(code, str) or not code.strip():
        return False
    try:
        return len(code.encode("utf-16-le")) <= 32_000
    except UnicodeError:
        return False


EXTRA = {
    "pixel": _pixel,
    "form": _form,
    "frames": _frames,
    "dialog": _dialog,
    "script": _script,
}
OPTIONS.update(dict.fromkeys(EXTRA, {}))


def validate(request: dict) -> None:
    op = request["op"]
    if op in EXTRA:
        args = {key: value for key, value in request.items() if key not in ("op", "id")}
        if not EXTRA[op](args):
            raise WireError("Invalid tab operation argument.")
        return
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
    if (
        op == "gif"
        and request["action"] != "export"
        and set(request) - {"op", "id", "action"}
    ):
        raise WireError("Overlay options apply to export only.")
    # The extension's engine never backtracks. Refuse early what it cannot run.
    if "pattern" in request and re.search(
        r"\\(?![dDwWsS])[A-Za-z0-9]|\(\?(?!:)", request["pattern"].replace("\\\\", "")
    ):
        raise WireError("Use a simple pattern without backreferences or lookarounds.")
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
