#!/usr/bin/env python3
"""Offline artifact validation for proposed protocol 0.1; no browser or broker.

Dependencies: jsonschema >= 4.26 and referencing >= 0.37.
Run: python validate_contracts.py
This checks JSON shapes, selected artifact invariants, and fixture expectations.
It does not qualify any runtime capability or execute a security guard.
"""

from __future__ import annotations

import ipaddress
import json
import re
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource


ROOT = Path(__file__).resolve().parent
CONTRACTS = ROOT / "contracts"
FIXTURES = ROOT / "fixtures"
BASE = "https://spec.codex-chrome.invalid/contracts/0.1/"
FORMATS = FormatChecker()


@FORMATS.checks("date-time")
def protocol_timestamp(value):
    """Explicit protocol profile: RFC 3339 timestamps, excluding leap seconds.

    jsonschema's optional format extras are not assumed to be installed.
    This profile accepts years 0001..9999, numeric offsets and Z/z.
    """
    if not isinstance(value, str):
        return True
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)", value):
        return False
    try:
        datetime.fromisoformat(value.upper().replace("Z", "+00:00"))
    except ValueError:
        return False
    return True


@FORMATS.checks("uri")
def protocol_uri(value):
    # All wire fields with this format also receive the stricter HTTP(S) checks.
    if not isinstance(value, str):
        return True
    return value.isascii() and bool(re.fullmatch(r"[A-Za-z][A-Za-z0-9+.-]*:[^\x00-\x20\x7f]*", value))


class ArtifactError(ValueError):
    """A stable local validation rule failed; not a broker error response."""

    def __init__(self, rule: str, detail: str):
        self.rule = rule
        self.detail = detail
        super().__init__(f"{rule}: {detail}")


def require(condition: bool, rule: str, detail: str) -> None:
    if not condition:
        raise ArtifactError(rule, detail)


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate_json_key", f"Duplicate object key: {key}")
        result[key] = value
    return result


def reject_non_json_number(value):
    raise ArtifactError("json_syntax", f"Non-JSON number: {value}")


def parse_json(raw: bytes):
    try:
        return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object,
                          parse_constant=reject_non_json_number)
    except RecursionError as exc:
        raise ArtifactError("json_depth", "Parser nesting limit exceeded.") from exc
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ArtifactError("json_syntax", str(exc)) from exc


def read_json(path: Path):
    return parse_json(path.read_bytes())


def compact_bytes(value) -> bytes:
    # Size accounting only. This is NOT RFC 8785 canonicalisation or a digest.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


def walk(value, path=()):
    yield path, value
    if isinstance(value, dict):
        for key, child in value.items():
            yield from walk(child, path + (key,))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from walk(child, path + (index,))


def json_depth(value) -> int:
    # The root is depth 1; each child, including a scalar, adds one level.
    if isinstance(value, dict) and value:
        return 1 + max(json_depth(child) for child in value.values())
    if isinstance(value, list) and value:
        return 1 + max(json_depth(child) for child in value)
    return 1


def check_http(value: str, *, origin: bool = False) -> None:
    rule = "origin" if origin else "http_url"
    require(value.isascii(), rule, "Use an ASCII HTTP(S) URI with encoded characters.")
    require(not any(ord(c) <= 32 or ord(c) == 127 for c in value),
            rule, "URL contains whitespace or control characters.")
    require("\\" not in value, rule, "URL contains a backslash.")
    require(not re.search(r"%(?![0-9A-Fa-f]{2})", value), rule, "Malformed percent encoding.")
    try:
        parsed = urlsplit(value)
        host = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise ArtifactError(rule, str(exc)) from exc
    require(parsed.scheme in ("http", "https") and bool(parsed.netloc) and bool(host),
            rule, "An absolute HTTP(S) URL with a host is required.")
    require(parsed.username is None and parsed.password is None,
            rule, "User information in URLs is excluded.")
    require(port is None or 1 <= port <= 65535, rule, "Port is outside 1..65535.")
    try:
        parsed_ip = ipaddress.ip_address(host)
        canonical_host = parsed_ip.compressed
        if parsed_ip.version == 6:
            canonical_host = f"[{canonical_host}]"
    except ValueError:
        require(len(host) <= 253 and all(
            re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
            for label in host.rstrip(".").split(".")), rule, "Invalid ASCII host syntax.")
        # Exclude noncanonical numeric forms that URL parsers may reinterpret.
        last_label = host.rstrip(".").split(".")[-1].lower()
        require(not last_label.isdigit() and not last_label.startswith("0x"),
                rule, "Use canonical IP literals, not alternate numeric host forms.")
        canonical_host = host.lower()
    if origin:
        require(parsed.path == "" and parsed.query == "" and parsed.fragment == "",
                rule, "An origin has no path, query or fragment.")
        require("?" not in value and "#" not in value,
                rule, "An origin has no empty query or fragment delimiter.")
        default_port = 80 if parsed.scheme == "http" else 443
        suffix = "" if port is None or port == default_port else f":{port}"
        require(value == f"{parsed.scheme}://{canonical_host}{suffix}",
                rule, "Origin must use canonical lower-case host and omit the default port.")


def check_lexical(value, limits) -> None:
    require(json_depth(value) <= limits["ingress"]["maxJsonDepth"],
            "json_depth", "Payload exceeds the declared JSON depth.")
    for path, child in walk(value):
        if isinstance(child, str):
            try:
                length = len(child.encode("utf-8"))
            except UnicodeEncodeError as exc:
                raise ArtifactError("utf8_text", "Unpaired surrogate in a string.") from exc
            require(length <= limits["ingress"]["maxFieldTextUtf8Bytes"],
                    "field_utf8_bytes", f"String at {path} exceeds the UTF-8 field limit.")
        if isinstance(child, dict):
            for key in ("url", "origin"):
                if key in child and isinstance(child[key], str):
                    check_http(child[key], origin=key == "origin")
            if "origins" in child and isinstance(child["origins"], list):
                for item in child["origins"]:
                    if isinstance(item, str):
                        check_http(item, origin=True)
            if isinstance(child.get("steps"), list):
                ids = [step["stepId"] for step in child["steps"]
                       if isinstance(step, dict) and isinstance(step.get("stepId"), str)]
                require(len(ids) == len(set(ids)), "duplicate_step_id",
                        "stepId must be unique within an operation.")


def check_observation(value, limits) -> None:
    require(len(compact_bytes(value)) <= limits["retainedAndReturned"]["maxObservationUtf8Bytes"],
            "observation_bytes", "Observation exceeds its serialized UTF-8 byte limit.")
    refs = [node["targetRef"] for node in value["nodes"]]
    require(len(refs) == len(set(refs)), "duplicate_target_ref", "Observation refs are not unique.")
    for node in value["nodes"]:
        provenance = node["provenance"]
        require(provenance["observationId"] == value["observationId"] and
                provenance["observationEpoch"] == value["observationEpoch"],
                "reference_provenance", "Node reference provenance disagrees with the envelope.")
    if value["completeness"] == "complete_for_requested_scope":
        require(all(item["reason"] == "not_requested" for item in value["omittedRegions"]),
                "observation_completeness", "A limited/unavailable requested region is partial.")


def check_operation(value, states) -> None:
    rules = states["aggregateRules"]
    state = value["lifecycle"]
    steps = value["steps"]
    possible = any(step["effect"] == rules["unresolvedEffectValue"] for step in steps)
    if possible:
        require(state in rules["allowPossibleEffectIn"], "unresolved_effect_precedence",
                "An unresolved possible effect cannot be reported as this lifecycle.")
    if state in rules["requirePossibleEffectIn"]:
        require(possible, "unknown_requires_possible_effect", "Unknown outcome needs an unresolved effect.")
    if state in rules["requireVerifiedStepsIn"]:
        require(bool(steps) and all(step["evidence"] == "verified" for step in steps),
                "success_requires_verification", "Success requires nonempty, verified step outcomes.")
    for step in steps:
        if step["evidence"] in ("verified", "contradicted") or step["effect"] == "confirmed_absent":
            require(bool(step["evidenceRefs"]), "evidence_reference_required",
                    "Verified/contradicted evidence or confirmed absence needs an evidence reference.")
        if step["execution"] in ("not_dispatched", "rejected", "queued"):
            require(step["effect"] == "none_dispatched", "execution_effect_consistency",
                    "A step with no dispatch cannot claim observed or possible effects.")
        if "error" in step and step["error"]["effectDisposition"] != "not_applicable":
            require(step["error"]["effectDisposition"] == step["effect"],
                    "step_error_effect_consistency", "Step error disagrees with its effect record.")
    if state in ("awaiting_approval", "ready", "queued", "rejected", "expired"):
        require(all(step["effect"] == "none_dispatched" for step in steps),
                "pre_dispatch_effect", "This lifecycle cannot contain dispatched effects.")
    if state in rules["requireResolutionIn"]:
        resolution = value["resolution"]
        if state == "user_resolved":
            require(resolution["kind"] == rules["userResolutionKind"] and
                    resolution["decision"] in rules["userResolutionDecisions"],
                    "trusted_resolution_shape", "User resolution stops or permits a new plan; it cannot prove success.")
        else:
            decision = "confirmed_success" if state == "reconciled_succeeded" else "confirmed_failure"
            require(resolution["kind"] == "independent_evidence" and
                    resolution["decision"] == decision and bool(resolution["evidenceRefs"]),
                    "reconciliation_evidence", "Reconciliation needs independent supporting evidence.")
    else:
        require("resolution" not in value, "unexpected_resolution", "Only resolution lifecycles carry a resolution.")


def semantic_checks(value, schema_name, limits, states) -> None:
    if schema_name == "observation.schema.json":
        check_observation(value, limits)
    elif schema_name == "capability.schema.json":
        names = [record["name"] for record in value["capabilities"]]
        require(len(names) == len(set(names)), "duplicate_capability", "Capability names must be unique.")
        if value["assessmentKind"] == "planning":
            require(all(record["status"] == "unverified" and record["evidenceRefs"] == [] and
                        record["versionFingerprint"] is None for record in value["capabilities"]),
                    "planning_capabilities_unverified", "Planning examples cannot claim qualification.")
    elif schema_name == "result.schema.json" and "result" in value:
        if value["method"] == "observe":
            check_observation(value["result"], limits)
        elif value["method"] == "task.continuation":
            continuation = value["result"]
            bindings = [(item["profileId"], item["tabId"]) for item in continuation["authorisedBindings"]]
            require(len(bindings) == len(set(bindings)), "duplicate_binding", "Duplicate profile/tab binding.")
            for binding in continuation["authorisedBindings"]:
                require((binding["lastObservedOrigin"] is None) == (binding["lastObservedAt"] is None),
                        "historical_binding_metadata", "Historical origin and observation time must be paired.")
            operations = [item["operationId"] for item in continuation["operationRefs"]]
            effects = [item["effectRef"] for item in continuation["unresolvedEffectRefs"]]
            require(len(operations) == len(set(operations)) and len(effects) == len(set(effects)),
                    "duplicate_continuation_reference", "Continuation reference IDs must be unique.")
            require(all(item["operationId"] in operations for item in continuation["unresolvedEffectRefs"]),
                    "continuation_effect_reference", "An unresolved effect must identify a listed operation.")
        elif value["method"] in ("actions", "operation.status", "operation.resume"):
            check_operation(value["result"], states)
    elif schema_name == "runtime-scenarios.schema.json":
        known_guards = {guard["id"] for guard in states["guardDefinitions"]}
        ids = [scenario["id"] for scenario in value["scenarios"]]
        require(len(ids) == len(set(ids)), "duplicate_scenario", "Scenario IDs must be unique.")
        for scenario in value["scenarios"]:
            require(set(scenario["requiredGuards"]) <= known_guards, "unknown_guard",
                    "A planned scenario names an undefined guard.")


def validate_payload(raw, schema_name, schemas, registry, limits, states):
    if schema_name == "request.schema.json":
        require(len(raw) <= limits["ingress"]["maxRequestBytes"],
                "request_bytes", "Request exceeds the wire UTF-8 byte limit.")
    if schema_name == "observation.schema.json":
        require(len(raw) <= limits["retainedAndReturned"]["maxObservationUtf8Bytes"],
                "observation_bytes", "Observation file exceeds the wire UTF-8 byte limit.")
    value = parse_json(raw)
    check_lexical(value, limits)
    errors = list(Draft202012Validator(schemas[schema_name], registry=registry,
                                      format_checker=FORMATS).iter_errors(value))
    if errors:
        error = errors[0]
        raise ArtifactError("schema", f"{list(error.absolute_path)}: {error.message[:500]}")
    semantic_checks(value, schema_name, limits, states)
    return value


def check_schema_design(schemas):
    identifiers = [schema["$id"] for schema in schemas.values()]
    require(len(identifiers) == len(set(identifiers)), "schema_id", "Duplicate schema identifier.")
    for name, schema in schemas.items():
        Draft202012Validator.check_schema(schema)
        for path, value in walk(schema):
            if not isinstance(value, dict):
                continue
            if value.get("type") == "object":
                require(value.get("additionalProperties") is False, "open_object", f"Open payload object: {name}:{path}")
            if "$ref" in value:
                document = value["$ref"].split("#", 1)[0]
                require(not document or document in identifiers, "external_reference",
                        f"Reference not in the local artifact registry: {name}:{path}")


def check_state_graph(states, schemas):
    names = [state["name"] for state in states["states"]]
    require(len(names) == len(set(names)), "state_graph", "Duplicate states.")
    known = set(names)
    require(known == set(schemas["common.schema.json"]["$defs"]["lifecycle"]["enum"]),
            "state_graph", "Lifecycle schema and state graph differ.")
    guards = [guard["id"] for guard in states["guardDefinitions"]]
    require(len(guards) == len(set(guards)), "state_graph", "Duplicate guard IDs.")
    terminal = {state["name"] for state in states["states"] if state["terminal"]}
    transitions = states["transitions"]
    seen = set()
    for transition in transitions:
        require(transition["from"] in known and transition["to"] in known and
                transition["from"] not in terminal, "state_graph", "Unknown or terminal transition source.")
        require(set(transition["guards"]) <= set(guards), "state_graph", "Unknown transition guard.")
        key = (transition["from"], transition["event"], transition["to"])
        require(key not in seen, "state_graph", "Duplicate transition.")
        seen.add(key)
    reached = set(states["initialStates"])
    require(reached <= known, "state_graph", "Unknown initial state.")
    while True:
        next_reached = reached | {t["to"] for t in transitions if t["from"] in reached}
        if next_reached == reached:
            break
        reached = next_reached
    require(reached == known, "state_graph", "Unreachable state.")
    for key, values in states["aggregateRules"].items():
        if key.endswith("In"):
            require(set(values) <= known, "state_graph", f"Unknown aggregate lifecycle: {key}")
    dispatch = [t for t in transitions if t["to"] == "running"]
    required = {"caller_bound", "grant_valid", "trusted_latch_enabled", "control_lease_valid",
                "fresh_context", "ownership_valid", "no_conflicting_uncertainty",
                "connection_quiescent", "deadline_valid", "dispatch_intent_durable", "proposal_unchanged"}
    require(bool(dispatch) and all(required <= set(t["guards"]) for t in dispatch),
            "state_graph", "Dispatch transition omits a declared guard.")
    # Validating these lists does not evaluate any guard against a real browser.


def check_limit_consistency(limits, schemas):
    expected = {
        "ingress": {"maxRequestBytes": 65536, "maxJsonDepth": 16,
                    "maxFieldTextUtf8Bytes": 16384, "maxSteps": 8, "maxQueuedPerLogicalClient": 8},
        "controllerBudgets": {"maxBatchWaitMs": 30000, "ordinaryUpstreamWaitMs": 10000,
                              "controlHeartbeatMs": 1000, "controlLeaseMs": 5000},
    }
    for group, constants in expected.items():
        for key, value in constants.items():
            require(limits[group][key] == value, "limit_consistency", f"Unexpected protocol 0.1 limit: {group}.{key}")
    request = {item["properties"]["method"]["const"]: item["properties"]["params"]
               for item in schemas["request.schema.json"]["oneOf"]}
    require(request["actions"]["properties"]["steps"]["maxItems"] == limits["ingress"]["maxSteps"],
            "limit_consistency", "Action step bound differs.")
    require(request["actions"]["properties"]["deadlineMs"]["maximum"] == limits["controllerBudgets"]["maxBatchWaitMs"],
            "limit_consistency", "Batch wait bound differs.")
    require(request["observe"]["properties"]["maxBytes"]["maximum"] == limits["retainedAndReturned"]["maxObservationUtf8Bytes"] == 32768,
            "limit_consistency", "Observation byte limits differ.")
    require(request["observe"]["properties"]["maxNodes"]["maximum"] == schemas["observation.schema.json"]["properties"]["nodes"]["maxItems"] == limits["retainedAndReturned"]["maxObservationNodes"] == 256,
            "limit_consistency", "Observation node limits differ.")
    wait_action = next(item for item in schemas["action.schema.json"]["oneOf"] if item["properties"]["type"].get("const") == "wait")
    require(wait_action["properties"]["timeoutMs"]["maximum"] == limits["controllerBudgets"]["ordinaryUpstreamWaitMs"],
            "limit_consistency", "Wait action limit differs.")
    require(limits["retainedAndReturned"]["terminalReceiptRetentionDays"] == 7,
            "limit_consistency", "Terminal receipt policy differs.")


def main() -> int:
    schemas = {path.name: read_json(path) for path in sorted(CONTRACTS.glob("*.schema.json"))}
    check_schema_design(schemas)
    registry = Registry().with_resources((schema["$id"], Resource.from_contents(schema))
                                         for schema in schemas.values())
    limits = read_json(CONTRACTS / "limits.json")
    states = read_json(CONTRACTS / "operation-states.json")
    for filename, schema_name in (("limits.json", "limits.schema.json"),
                                  ("operation-states.json", "operation-states.schema.json")):
        Draft202012Validator(schemas[schema_name], registry=registry,
                             format_checker=FORMATS).validate(read_json(CONTRACTS / filename))
    check_limit_consistency(limits, schemas)
    check_state_graph(states, schemas)
    manifest = read_json(FIXTURES / "cases.json")
    Draft202012Validator(schemas["fixtures.schema.json"], registry=registry,
                         format_checker=FORMATS).validate(manifest)
    ids = [case["id"] for case in manifest["cases"]]
    require(len(ids) == len(set(ids)), "fixture_manifest", "Duplicate fixture IDs.")
    counts = {"positive": 0, "negative": 0}
    failures = []
    for case in manifest["cases"]:
        path = (FIXTURES / case["path"]).resolve()
        require(path.is_relative_to(FIXTURES.resolve()) and path.is_file(),
                "fixture_manifest", "Fixture path is missing or outside fixtures.")
        require(case["schema"] in schemas, "fixture_manifest", "Unknown fixture schema.")
        failure = None
        try:
            validate_payload(path.read_bytes(), case["schema"], schemas, registry, limits, states)
        except ArtifactError as exc:
            failure = exc
        if case["expected"] == "valid":
            counts["positive"] += 1
            if failure:
                failures.append({"id": case["id"], "unexpected_error": str(failure)})
        else:
            counts["negative"] += 1
            if failure is None or ("expectedRule" in case and failure.rule != case["expectedRule"]):
                failures.append({"id": case["id"], "expected_rule": case.get("expectedRule"),
                                 "actual": str(failure) if failure else "accepted"})
    planned = validate_payload((FIXTURES / "runtime-scenarios.planned.json").read_bytes(),
                               "runtime-scenarios.schema.json", schemas, registry, limits, states)
    by_id = {case["id"]: case for case in manifest["cases"]}
    for correlation in manifest.get("correlations", []):
        request_case = by_id[correlation["requestFixtureId"]]
        response_case = by_id[correlation["responseFixtureId"]]
        require(request_case["expected"] == response_case["expected"] == "valid" and
                request_case["schema"] == "request.schema.json" and
                response_case["schema"] == "result.schema.json", "fixture_correlation",
                "Correlation fixtures must identify a valid request and response.")
        request = read_json(FIXTURES / request_case["path"])
        response = read_json(FIXTURES / response_case["path"])
        operation = response.get("result", {})
        require(request["requestId"] == response["requestId"] and
                request["method"] == response["method"] and
                request["params"]["taskId"] == operation.get("taskId") and
                "operationId" in operation and "proposalRevision" in operation,
                "fixture_correlation", "Admitted response does not correlate with its request.")
        if "operationId" in request["params"]:
            require(request["params"]["operationId"] == operation["operationId"],
                    "fixture_correlation", "Resume response changed the operation identity.")
    report = {
        "protocolVersion": "0.1", "artifactValidationOnly": True,
        "schemaCount": len(schemas), "positiveFixtures": counts["positive"],
        "negativeFixtures": counts["negative"], "fixtureFailures": failures,
        "correlationFixtures": len(manifest.get("correlations", [])),
        "stateCount": len(states["states"]), "transitionCount": len(states["transitions"]),
        "plannedRuntimeScenarios": len(planned["scenarios"]), "runtimeScenariosExecuted": 0,
        "runtimeCapabilitiesQualified": 0,
        "status": "artifact_checks_passed" if not failures else "artifact_checks_failed",
    }
    print(json.dumps(report, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ArtifactError, OSError, KeyError, ValueError) as exc:
        print(json.dumps({"artifactValidationOnly": True, "status": "artifact_checks_failed",
                          "error": str(exc)}, indent=2), file=sys.stderr)
        raise SystemExit(1)
