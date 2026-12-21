"""Protocol 0.1 wire fixtures and additional regression cases."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from unittest.mock import Mock

from packages.protocol import (
    ProtocolError,
    inspect_request,
    transition_guards,
    validate,
    validate_exchange,
    validate_transition,
)
from packages.protocol.generate_types import generate
from packages.protocol.wire_types import RequestTaskCreateParams

ROOT = Path(__file__).resolve().parents[2]
PACK = ROOT / "codex-chrome-agent-pack-v3"
FIXTURES = PACK / "fixtures"
MANIFEST = json.loads((FIXTURES / "cases.json").read_text())


def wire(value: dict) -> bytes:
    return json.dumps(value, separators=(",", ":")).encode()


def positive(name: str) -> dict:
    return json.loads((FIXTURES / "positive" / f"{name}.json").read_bytes())


class TestReleaseFixtures(unittest.TestCase):
    """One named runtime validator invocation per shipped wire fixture."""


def fixture_check(case: dict):
    def run(test: unittest.TestCase) -> None:
        raw = (FIXTURES / case["path"]).read_bytes()
        kind = case["schema"].partition(".")[0]
        if case["expected"] == "valid":
            validate(raw, kind)
        else:
            with test.assertRaises(ProtocolError) as caught:
                validate(raw, kind)
            test.assertEqual(caught.exception.rule, case["expectedRule"])

    return run


for case in MANIFEST["cases"]:
    method = "test_" + case["id"].replace("-", "_")
    if hasattr(TestReleaseFixtures, method):
        raise ValueError(f"Duplicate contract test name {method}")
    setattr(TestReleaseFixtures, method, fixture_check(case))


class TestBoundary(unittest.TestCase):
    def test_generated_types_are_current(self):
        self.assertEqual(
            (ROOT / "packages/protocol/wire_types.py").read_text(), generate()
        )
        self.assertEqual(RequestTaskCreateParams.__required_keys__, {"goal"})

    def test_byte_limit_applies_to_whitespace_before_parse(self):
        body = wire(positive("request-task-create"))
        at_limit = body.ljust(65536)
        validate(at_limit, "request")
        with self.assertRaisesRegex(ProtocolError, "request_bytes"):
            validate(at_limit + b" ", "request")

    def test_deep_frame_rejected_without_parser_exception(self):
        with self.assertRaisesRegex(ProtocolError, "json_depth"):
            validate(b"[" * 3000 + b"]" * 3000, "request")

    def test_surrogates_in_data_and_keys(self):
        for raw in (b'{"x":"\\ud800"}', b'{"\\udfff":0}'):
            with (
                self.subTest(raw=raw),
                self.assertRaisesRegex(ProtocolError, "utf8_text"),
            ):
                validate(raw, "request")

    def test_rejection_does_not_echo_secrets(self):
        for raw in (
            b'{"private value":1,"private value":2}',
            b'{"unknown":"private value"}',
        ):
            with self.assertRaises(ProtocolError) as caught:
                validate(raw, "request")
            self.assertNotIn("private", str(caught.exception))

    def test_terminal_newline_in_identifier(self):
        req = positive("request-task-create")
        req["requestId"] += "\n"
        with self.assertRaisesRegex(ProtocolError, "schema"):
            validate(wire(req), "request")

    def test_numeric_rounding_rejected_before_digest(self):
        raw = wire(positive("request-diagnostics"))
        for token in (
            b"8.0000000000000000001",
            b"1e-9999",
            b"1e9999",
            b"9007199254740993",
            b"9" * 5000,
        ):
            with (
                self.subTest(token=token[:25]),
                self.assertRaisesRegex(ProtocolError, "number_domain"),
            ):
                validate(
                    raw.replace(b'"maxItems":8', b'"maxItems":' + token), "request"
                )
        self.assertEqual(
            validate(raw.replace(b'"maxItems":8', b'"maxItems":80e-1'), "request")[
                "params"
            ]["maxItems"],
            8,
        )

    def test_feedback_preserves_text_and_disallows_invalid_scalar(self):
        request = positive("request-task-create")
        request["params"]["goal"] = "صفحه\n𐀀"
        self.assertEqual(validate(wire(request), "request"), request)
        with self.assertRaisesRegex(ProtocolError, "schema"):
            validate(b"true", "request")

    def test_historical_binding_uses_origin_policy(self):
        result = positive("result-continuation-authorised-binding")
        for origin in (
            "https://example.test/?query",
            "https://User@example.test",
            "https://[fe80::1%25en0]",
        ):
            result["result"]["authorisedBindings"][0]["lastObservedOrigin"] = origin
            with (
                self.subTest(origin=origin),
                self.assertRaisesRegex(ProtocolError, "origin"),
            ):
                validate(wire(result), "result")

    def test_url_authority_and_path_syntax(self):
        for url in (
            "https://[::1]suffix/value",
            "http://0177.0.0.1/x",
            "https://site../",
            "https://site/{value}",
            "https://host/?raw=[value]",
            "https://site/#a#b",
        ):
            with (
                self.subTest(url=url),
                self.assertRaisesRegex(ProtocolError, "http_url"),
            ):
                validate(wire({"type": "navigate", "url": url}), "action")
        for url in (
            "https://[::1]:8040/a%20b",
            "https://host/%5B?q=a%5Db",
            "https://site.0xanimal/?key=value#item",
        ):
            validate(wire({"type": "navigate", "url": url}), "action")

    def test_unresolved_continuation_has_references(self):
        reply = positive("result-continuation-authorised-binding")
        reply["result"]["unresolvedEffectRefs"].clear()
        with self.assertRaisesRegex(ProtocolError, "continuation_missing_effect"):
            validate(wire(reply), "result")

    def test_predispatch_lifecycle_rejects_acknowledged_call(self):
        reply = positive("result-lifecycle-ready")
        reply["result"]["steps"][0]["execution"] = "acknowledged"
        with self.assertRaisesRegex(ProtocolError, "pre_dispatch_execution"):
            validate(wire(reply), "result")


class TestCorrelation(unittest.TestCase):
    def test_shipped_pairs(self):
        by_id = {case["id"]: FIXTURES / case["path"] for case in MANIFEST["cases"]}
        for pair in MANIFEST["correlations"]:
            validate_exchange(
                by_id[pair["requestFixtureId"]].read_bytes(),
                by_id[pair["responseFixtureId"]].read_bytes(),
            )

    def test_response_ids_include_failure(self):
        reply = positive("result-error-broker-unavailable")
        with self.assertRaisesRegex(ProtocolError, "response_correlation"):
            validate_exchange(wire(positive("request-diagnostics")), wire(reply))

    def test_resume_matches_frozen_revision(self):
        request, reply = (
            positive("request-operation-resume"),
            positive("result-resume-ready"),
        )
        reply["requestId"] = request["requestId"]
        validate_exchange(wire(request), wire(reply))
        reply["result"]["proposalRevision"] += 1
        with self.assertRaisesRegex(ProtocolError, "response_scope"):
            validate_exchange(wire(request), wire(reply))

    def test_observation_scope_and_requested_node_cap(self):
        request, reply = positive("request-observe"), positive("result-observation")
        reply["requestId"] = request["requestId"]
        node = reply["result"]["nodes"][0]
        reply["result"]["nodes"].append({**node, "targetRef": "ref-other"})
        request["params"]["maxNodes"] = 1
        with self.assertRaisesRegex(ProtocolError, "observation_requested_limit"):
            validate_exchange(wire(request), wire(reply))
        reply["result"]["tabId"] = "other-tab"
        with self.assertRaisesRegex(ProtocolError, "response_scope"):
            validate_exchange(wire(request), wire(reply))

    def test_frozen_plan_cannot_gain_steps_or_report_partial_success(self):
        req, reply = (
            positive("request-actions-no-grant-reference"),
            positive("result-lifecycle-completed"),
        )
        reply["requestId"] = req["requestId"]
        validate_exchange(wire(req), wire(reply))
        step = req["params"]["steps"][0]
        req["params"]["steps"].append({**step, "stepId": "step-another"})
        with self.assertRaisesRegex(ProtocolError, "operation_steps"):
            validate_exchange(wire(req), wire(reply))
        reply["result"]["steps"][0]["stepId"] = "unknown"
        with self.assertRaisesRegex(ProtocolError, "operation_steps"):
            validate_exchange(wire(req), wire(reply))


class TestLifecycle(unittest.TestCase):
    def test_all_edges_expose_exact_guards(self):
        rows = json.loads((PACK / "contracts/operation-states.json").read_bytes())[
            "transitions"
        ]
        for row in rows:
            self.assertEqual(
                transition_guards(row["from"], row["event"], row["to"]),
                set(row["guards"]),
            )

    def test_no_unknown_to_cancelled_edge(self):
        with self.assertRaisesRegex(ProtocolError, "illegal_transition"):
            transition_guards(
                "outcome_unknown", "stopped_with_known_effects", "cancelled"
            )

    def test_trusted_resolution_preserves_possible(self):
        old, new = (
            positive("result-lifecycle-outcome_unknown"),
            positive("result-lifecycle-user_resolved"),
        )
        guards = validate_transition(wire(old), wire(new), "trusted_resolution")
        self.assertIn("trusted_control_decision", guards)
        new["result"]["steps"][0]["effect"] = "none_dispatched"
        with self.assertRaisesRegex(
            ProtocolError, "trusted_resolution_lost_uncertainty"
        ):
            validate_transition(wire(old), wire(new), "trusted_resolution")

    def test_operation_id_immutable_across_transition(self):
        old, new = (
            positive("result-lifecycle-outcome_unknown"),
            positive("result-lifecycle-reconciled_failed"),
        )
        new["result"]["operationId"] += "-different"
        with self.assertRaisesRegex(ProtocolError, "operation_identity"):
            validate_transition(wire(old), wire(new), "reconciled_failure")

    def test_cancellation_keeps_observed_effects(self):
        old, new = (
            positive("result-lifecycle-running"),
            positive("result-lifecycle-cancelled"),
        )
        old["result"]["steps"][0] = new["result"]["steps"].pop(0)
        with self.assertRaisesRegex(ProtocolError, "lost_known_effect"):
            validate_transition(wire(old), wire(new), "stopped_with_known_effects")


class TestReplay(unittest.TestCase):
    def setUp(self):
        self.request = positive("request-diagnostics")
        self.options = {
            "principal": "fixture-a",
            "installation_key": bytes(range(32)),
            "can_read_task": Mock(return_value=True),
            "lookup_digest": Mock(return_value=None),
        }

    def test_known_cross_language_hmac(self):
        check = inspect_request(wire(self.request), **self.options)
        self.assertEqual(check.disposition, "new")
        # Independent Node crypto.createHmac('sha256', key) over a hand-ordered
        # JCS envelope. The key and workload here are public test vectors.
        self.assertEqual(
            check.digest.hex(),
            "fec7ba997ea2fa318fe684d1e87bcd79d74ad078f5dd647d4df8ff3933164609",
        )
        self.assertNotIn("digest=", repr(check))
        self.options["lookup_digest"].return_value = check.digest
        reordered = json.dumps(self.request, indent=2, sort_keys=True)
        self.assertEqual(
            inspect_request(reordered.encode(), **self.options).disposition, "existing"
        )

    def test_no_unicode_normalisation(self):
        req = positive("request-task-create")
        req["params"]["goal"] = "é"
        original = inspect_request(wire(req), **self.options)
        req["params"]["goal"] = "e\u0301"
        self.options["lookup_digest"].return_value = original.digest
        with self.assertRaisesRegex(ProtocolError, "REQUEST_ID_CONFLICT"):
            inspect_request(wire(req), **self.options)

    def test_no_lookup_until_namespace_access(self):
        self.options["can_read_task"].return_value = False
        with self.assertRaisesRegex(ProtocolError, "CALLER_SCOPE_MISMATCH"):
            inspect_request(wire(self.request), **self.options)
        self.options["lookup_digest"].assert_not_called()

    def test_lookup_failure_is_closed(self):
        self.options["lookup_digest"].side_effect = OSError("private store path")
        with self.assertRaisesRegex(ProtocolError, "^BROKER_UNAVAILABLE$"):
            inspect_request(wire(self.request), **self.options)

    def test_task_namespace_follows_authorised_transfer(self):
        first = inspect_request(wire(self.request), **self.options)
        self.options["lookup_digest"].return_value = first.digest
        self.options["principal"] = "fixture-b"
        second = inspect_request(wire(self.request), **self.options)
        self.assertEqual(first.key, second.key)
        self.assertEqual(second.disposition, "existing")
        self.options["can_read_task"].assert_called_with(
            "fixture-b", self.request["params"]["taskId"]
        )

    def test_creation_uses_principal_namespace(self):
        create = wire(positive("request-task-create"))
        first = inspect_request(create, **self.options)
        self.options["principal"] = "fixture-b"
        second = inspect_request(create, **self.options)
        self.assertEqual(first.key.scope, "principal")
        self.assertNotEqual(first.key, second.key)
        self.options["can_read_task"].assert_not_called()
