"""Vocabulary and inert rendering shared by the trusted local controls."""

import json

HELP = """status | bind TASK | enable | stop | review TASK OPERATION | approve TASK OPERATION REVISION
transfer TASK terminal|desktop | reconcile TASK OPERATION | dismiss TASK REVIEW_REF
resolve TASK OPERATION stop_task|allow_new_plan | quit"""
FIELDS = {
    "status": (),
    "enable": (),
    "stop": (),
    "heartbeat": (),
    "shutdown": (),
    "bind": ("taskId",),
    "dismiss": ("taskId", "reviewRef"),
    "review": ("taskId", "operationId"),
    "reconcile": ("taskId", "operationId"),
    "approve": ("taskId", "operationId", "proposalRevision"),
    "transfer": ("taskId", "principalId"),
    "resolve": ("taskId", "operationId", "decision"),
}


def control_args(words: list[str]) -> tuple[str, dict]:
    if not words or words[0] not in FIELDS or len(words) != 1 + len(FIELDS[words[0]]):
        raise ValueError("Unknown command or argument count. " + HELP)
    command = words[0]
    params = dict(zip(FIELDS[command], words[1:], strict=True))
    if command == "approve":
        params["proposalRevision"] = int(params["proposalRevision"])
    return command, params


def render(reply: dict) -> None:
    # JSON escaping also renders terminal sequences and bidi controls inert.
    print(
        json.dumps(reply, ensure_ascii=True, indent=2, allow_nan=False).replace(
            "\x7f", "\\u007f"
        ),
        flush=True,
    )
