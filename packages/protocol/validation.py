"""Wire validation for protocol 0.1. No methods in this module execute requests."""

from __future__ import annotations

import ipaddress
import json
import re
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from importlib import import_module
from pathlib import Path
from types import ModuleType
from typing import Any, Literal, cast
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource

from .wire_types import Request

CONTRACTS = (
    Path(__file__).resolve().parents[2] / "codex-chrome-agent-pack-v3" / "contracts"
)
WireKind = Literal[
    "request", "result", "observation", "capability", "action", "predicate"
]


class ProtocolError(ValueError):
    """A safe validation rule identifier. Never include caller-supplied text."""

    def __init__(self, rule: str):
        self.rule = rule
        super().__init__(rule)


class ContractError(RuntimeError):
    """Installation or normative contract data is missing or inconsistent."""


_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", re.ASCII)
_URI_CHARS = re.compile(r"[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+", re.ASCII)
_DNS_LABEL = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", re.ASCII)
_WIRE_KINDS = ("request", "result", "observation", "capability", "action", "predicate")


def _identifier(value: Any) -> bool:
    return not isinstance(value, str) or bool(_ID.fullmatch(value))


@lru_cache(maxsize=1)
def _artifact() -> ModuleType:
    # Use the original release's cross-field rules without copying a second policy.
    try:
        return import_module("codex-chrome-agent-pack-v3.validate_contracts")
    except (ImportError, OSError) as exc:
        raise ContractError("Cannot load the protocol 0.1 release validator.") from exc


@lru_cache(maxsize=1)
def _contracts() -> tuple[dict[str, Draft202012Validator], dict, dict]:
    try:
        artifact = _artifact()
        formats = FormatChecker()
        formats.checks("date-time")(artifact.protocol_timestamp)
        formats.checks("uri")(artifact.protocol_uri)
        formats.checks("wire-identifier")(_identifier)
        schemas = {
            p.name: json.loads(p.read_bytes()) for p in CONTRACTS.glob("*.schema.json")
        }
        limits = json.loads((CONTRACTS / "limits.json").read_bytes())
        states = json.loads((CONTRACTS / "operation-states.json").read_bytes())
        artifact.check_schema_design(schemas)
        artifact.check_limit_consistency(limits, schemas)
        artifact.check_state_graph(states, schemas)
        # In Python '$' can match immediately before a final newline. Apply the
        # full identifier grammar to every schema occurrence, including array items.
        pattern = schemas["common.schema.json"]["$defs"]["identifier"]["pattern"]
        for schema in schemas.values():
            for _, node in artifact.walk(schema):
                if isinstance(node, dict) and node.get("pattern") == pattern:
                    node["format"] = "wire-identifier"
        registry = Registry().with_resources(
            (schema["$id"], Resource.from_contents(schema))
            for schema in schemas.values()
        )
        validators = {
            kind: Draft202012Validator(
                schemas[f"{kind}.schema.json"],
                registry=registry,
                format_checker=formats,
            )
            for kind in _WIRE_KINDS
        }
    except Exception as exc:
        raise ContractError("Cannot load the protocol 0.1 release contracts.") from exc
    return validators, limits, states


def frame_limit(kind: WireKind) -> int:
    _, limits, _ = _contracts()
    if kind == "request":
        return limits["ingress"]["maxRequestBytes"]
    if kind == "observation":
        return limits["retainedAndReturned"]["maxObservationUtf8Bytes"]
    if kind not in _WIRE_KINDS:
        raise ProtocolError("unknown_wire_kind")
    # Local reader bound for other envelopes, including large capability manifests.
    # It is independent of the observation, request, and browser artifact limits.
    return 4 * 1024 * 1024


def _pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    value = {}
    for key, item in pairs:
        if key in value:
            raise ProtocolError("duplicate_json_key")
        value[key] = item
    return value


def _number(token: str) -> int:
    # All numeric fields in 0.1 are safe integers. A float parser might round
    # an invalid fractional epoch onto another request's exact integer value.
    try:
        number = Decimal(token)
        if (
            -9007199254740991 <= number <= 9007199254740991
            and number == number.to_integral_value()
        ):
            return int(number)
    except (InvalidOperation, ValueError, OverflowError):
        pass
    raise ProtocolError("number_domain")


def _reject_constant(_: str) -> None:
    raise ProtocolError("json_syntax")


def _http_url(value: str, origin: bool) -> None:
    rule = "origin" if origin else "http_url"
    if not _URI_CHARS.fullmatch(value) or re.search(r"%(?![a-fA-F0-9]{2})", value):
        raise ProtocolError(rule)
    try:
        uri = urlsplit(value)
        host, port = uri.hostname, uri.port
    except ValueError:
        raise ProtocolError(rule) from None
    if (
        uri.scheme not in {"http", "https"}
        or not host
        or "@" in uri.netloc
        or port == 0
    ):
        raise ProtocolError(rule)
    # RFC 3986 allows brackets only around a host literal; a fragment can
    # contain '?' but never another raw '#'.
    if any(char in uri.path + uri.query + uri.fragment for char in "[]#"):
        raise ProtocolError(rule)
    if uri.netloc.startswith("["):
        # urlsplit accepts some malformed authorities with garbage after ']'.
        if not re.fullmatch(r"\[[a-fA-F0-9:.]+\](?::[0-9]+)?", uri.netloc):
            raise ProtocolError(rule)
        try:
            canonical_host = f"[{ipaddress.IPv6Address(host).compressed}]"
        except ValueError:
            raise ProtocolError(rule) from None
    else:
        bare = host.removesuffix(".")
        labels = bare.split(".")
        if len(bare) > 253 or not all(_DNS_LABEL.fullmatch(label) for label in labels):
            raise ProtocolError(rule)
        if labels[-1].isdigit() or re.fullmatch(r"0x[0-9a-f]*", labels[-1], re.I):
            try:
                canonical_host = str(ipaddress.IPv4Address(host))
            except ValueError:
                raise ProtocolError(rule) from None
        else:
            canonical_host = host.lower()
    if origin:
        default = 443 if uri.scheme == "https" else 80
        suffix = "" if port is None or port == default else f":{port}"
        if value != f"{uri.scheme}://{canonical_host}{suffix}":
            raise ProtocolError(rule)


def _check_tree(value: Any, depth: int, limits: dict) -> None:
    if depth > limits["maxJsonDepth"]:
        raise ProtocolError("json_depth")
    if isinstance(value, str):
        try:
            length = len(value.encode("utf-8"))
        except UnicodeEncodeError:
            raise ProtocolError("utf8_text") from None
        if length > limits["maxFieldTextUtf8Bytes"]:
            raise ProtocolError("field_utf8_bytes")
    elif isinstance(value, list):
        for child in value:
            _check_tree(child, depth + 1, limits)
    elif isinstance(value, dict):
        for key, child in value.items():
            _check_tree(key, depth, limits)
            if key in {"origin", "url", "lastObservedOrigin"} and isinstance(
                child, str
            ):
                _http_url(child, origin=key != "url")
            if key == "origins" and isinstance(child, list):
                for item in child:
                    if isinstance(item, str):
                        _http_url(item, origin=True)
            if key == "steps" and isinstance(child, list):
                ids = [
                    s["stepId"]
                    for s in child
                    if isinstance(s, dict) and isinstance(s.get("stepId"), str)
                ]
                if len(ids) != len(set(ids)):
                    raise ProtocolError("duplicate_step_id")
            _check_tree(child, depth + 1, limits)


def decode_json(raw: bytes, *, preserve_decimals: bool = False) -> Any:
    """Decode a size-bounded frame supplied by a reader, rejecting duplicate keys."""
    if not isinstance(raw, bytes):
        raise TypeError("raw must be bytes from the wire")
    try:
        return json.loads(
            raw.decode("utf-8"),
            object_pairs_hook=_pairs,
            parse_int=_number,
            parse_float=Decimal if preserve_decimals else _number,
            parse_constant=_reject_constant,
        )
    except (UnicodeDecodeError, json.JSONDecodeError, InvalidOperation):
        raise ProtocolError("json_syntax") from None
    except RecursionError:
        raise ProtocolError("json_depth") from None


def validate(raw: bytes, kind: WireKind) -> dict[str, Any]:
    """Validate one exact UTF-8 frame, including semantic wire invariants."""
    if not isinstance(raw, bytes):
        raise TypeError("raw must be bytes from the wire")
    if len(raw) > frame_limit(kind):
        raise ProtocolError(
            {"request": "request_bytes", "observation": "observation_bytes"}.get(
                kind, "frame_bytes"
            )
        )
    value = decode_json(raw)
    validators, limits, states = _contracts()
    _check_tree(value, 1, limits["ingress"])
    if not isinstance(value, dict) or not validators[kind].is_valid(value):
        raise ProtocolError("schema")
    artifact = _artifact()
    try:
        artifact.semantic_checks(value, f"{kind}.schema.json", limits, states)
    except artifact.ArtifactError as exc:
        raise ProtocolError(exc.rule) from None
    if kind == "result" and "result" in value:
        _check_result(value["method"], value["result"])
    return value


def _check_result(method: str, result: dict[str, Any]) -> None:
    if method == "task.continuation":
        unresolved = {item["operationId"] for item in result["unresolvedEffectRefs"]}
        for operation in result["operationRefs"]:
            state, op_id = operation["lifecycle"], operation["operationId"]
            if state == "outcome_unknown" and op_id not in unresolved:
                raise ProtocolError("continuation_missing_effect")
            if op_id in unresolved and state not in {
                "running",
                "outcome_unknown",
                "user_resolved",
            }:
                raise ProtocolError("continuation_effect_lifecycle")
    elif method in {"actions", "operation.resume", "operation.status"}:
        state = result["lifecycle"]
        if state == "user_resolved" and not any(
            s["effect"] == "possible" for s in result["steps"]
        ):
            raise ProtocolError("trusted_resolution_lost_uncertainty")
        if state in {"awaiting_approval", "ready", "queued", "rejected", "expired"}:
            if any(
                s["execution"] not in {"queued", "not_dispatched", "rejected"}
                for s in result["steps"]
            ):
                raise ProtocolError("pre_dispatch_execution")


def read_request(raw: bytes) -> Request:
    return cast(Request, validate(raw, "request"))


def validate_exchange(request: bytes, response: bytes) -> dict[str, Any]:
    """Reject a structurally valid response that disagrees with its request scope."""
    submitted = read_request(request)
    reply = validate(response, "result")
    if any(reply[field] != submitted[field] for field in ("method", "requestId")):
        raise ProtocolError("response_correlation")
    if "error" in reply:
        return reply
    result, params, method = reply["result"], submitted["params"], submitted["method"]
    for key in ("taskId", "tabId", "operationId", "proposalRevision", "observationId"):
        if key in params and key in result and result[key] != params[key]:
            raise ProtocolError("response_scope")
    if method == "observe":
        if (
            len(result["nodes"]) > params["maxNodes"]
            or len(_artifact().compact_bytes(result)) > params["maxBytes"]
        ):
            raise ProtocolError("observation_requested_limit")
    if method == "diagnostics" and len(result["checks"]) > params["maxItems"]:
        raise ProtocolError("diagnostics_requested_limit")
    if method == "actions":
        proposal = [step["stepId"] for step in params["steps"]]
        reported = [step["stepId"] for step in result["steps"]]
        if [step_id for step_id in proposal if step_id in reported] != reported:
            raise ProtocolError("operation_steps")
        if (
            result["lifecycle"] in {"completed", "reconciled_succeeded"}
            and proposal != reported
        ):
            raise ProtocolError("operation_steps")
    return reply


def transition_guards(source: str, event: str, destination: str) -> frozenset[str]:
    """Return the obligations on a legal edge. This function executes no guards."""
    _, _, states = _contracts()
    for row in states["transitions"]:
        if (source, event, destination) == (row["from"], row["event"], row["to"]):
            return frozenset(row["guards"])
    raise ProtocolError("illegal_transition")


def validate_transition(previous: bytes, current: bytes, event: str) -> frozenset[str]:
    """Check two adjacent operation envelopes and return the unevaluated guards."""
    before, after = (validate(raw, "result") for raw in (previous, current))
    for reply in (before, after):
        if (
            reply["method"] not in {"actions", "operation.resume", "operation.status"}
            or "result" not in reply
        ):
            raise ProtocolError("expected_operation")
    old, new = before["result"], after["result"]
    if any(
        old[key] != new[key] for key in ("taskId", "operationId", "proposalRevision")
    ):
        raise ProtocolError("operation_identity")
    guards = transition_guards(old["lifecycle"], event, new["lifecycle"])
    new_effects = {s["stepId"]: s["effect"] for s in new["steps"]}
    for step in old["steps"]:
        effect = step["effect"]
        current_effect = new_effects.get(step["stepId"])
        if effect in {"confirmed_absent", "observed"} and current_effect != effect:
            raise ProtocolError("lost_known_effect")
        if effect == "possible":
            if current_effect in {None, "none_dispatched"}:
                raise ProtocolError("lost_possible_effect")
            if new["lifecycle"] == "user_resolved" and current_effect != "possible":
                raise ProtocolError("trusted_resolution_lost_uncertainty")
    return guards
