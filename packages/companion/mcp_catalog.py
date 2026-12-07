"""Build finite, self-contained MCP tool schemas from the shipped protocol."""

import json
from functools import cache

from packages.protocol.validation import CONTRACTS


DESCRIPTIONS = {
    "task.create": "Create a task record. Browser attachment requires a separate trusted control.",
    "task.continuation": "Read authorized task progress, bindings and unresolved effects.",
    "observe": "Read a bounded semantic observation from the authorized tab.",
    "find": "Resolve semantic matches in the specified observation.",
    "actions": "Submit a bounded plan for a reviewed operation. Inspect approval and effect status.",
    "operation.status": "Read the latest authorized status and recorded effect evidence.",
    "operation.resume": "Request execution of a frozen proposal after trusted approval.",
    "handoff.request": "Request a pause for human handoff.",
    "diagnostics": "Read bounded, filtered health information.",
}
METHODS = {method.replace(".", "_"): method for method in DESCRIPTIONS}


@cache
def catalog() -> list[dict]:
    schemas = {}
    requests = json.loads((CONTRACTS / "request.schema.json").read_bytes())
    for name in ("action", "predicate", "common"):
        schema = json.loads((CONTRACTS / (name + ".schema.json")).read_bytes())
        schemas[schema["$id"]] = schema

    def expand(value):
        if isinstance(value, list):
            return [expand(item) for item in value]
        if not isinstance(value, dict):
            return value
        # The contract references only shipped absolute IDs. No network resolver.
        # Skip unused definitions when inlining a root such as the action union.
        output = {}
        if "$ref" in value:
            uri, _, pointer = value["$ref"].partition("#")
            target = schemas[uri]
            for key in pointer.split("/")[1:]:
                target = target[key]
            output.update(expand(target))
        output.update(
            {
                k: expand(v)
                for k, v in value.items()
                if k not in {"$id", "$schema", "$defs", "$ref"}
            }
        )
        return output

    tools = []
    for variant in requests["oneOf"]:
        props = variant["properties"]
        method = props["method"]["const"]
        tools.append(
            {
                "name": method.replace(".", "_"),
                "description": DESCRIPTIONS[method]
                + " Use a stable requestId for an exact retry.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        key: expand(props[key]) for key in ("requestId", "params")
                    },
                    "required": ["requestId", "params"],
                    "additionalProperties": False,
                },
            }
        )
    if {tool["name"] for tool in tools} != set(METHODS):
        raise RuntimeError("Installed contract and tool catalog differ")
    return tools
