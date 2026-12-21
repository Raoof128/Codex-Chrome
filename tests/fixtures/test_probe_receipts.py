"""Offline checks of historical fixture probes without launching a host or browser."""

from contextlib import asynccontextmanager
import asyncio
import json
from pathlib import Path
import runpy
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
PROBES = ROOT / "spikes/connection"
with patch.object(sys, "path", [str(PROBES), *sys.path]):
    direct = runpy.run_path(str(PROBES / "model_trial_check.py"))
    dispatch = runpy.run_path(str(PROBES / "model_trial_dispatch_check.py"))
    fixture = runpy.run_path(str(PROBES / "host_fixture.py"))
    trial = runpy.run_path(str(PROBES / "model_trial.py"))
schedule = runpy.run_path(str(ROOT / "evidence/baseline/smoke_schedule.py"))["schedule"]


class ProbeReceipts(unittest.TestCase):
    def test_schedule_isolates_mutable_evidence(self):
        rows = list(schedule("replay", "isolated", ["A", "B"]))
        self.assertEqual(len(rows), 48)
        self.assertEqual(len({row["attemptId"] for row in rows}), len(rows))
        rows[0]["offsetMs"]["ended"] = 12
        rows[0]["observed"]["toolCalls"] = 3
        rows[0]["evidenceRefs"].append("attempt.json")
        for row in rows[1:]:
            self.assertIsNone(row["offsetMs"]["ended"])
            self.assertIsNone(row["observed"]["toolCalls"])
            self.assertEqual(row["evidenceRefs"], [])

    def test_dispatch_only_counts_the_scripted_call(self):
        text = "Page opened. Use browser_snapshot to inspect it."
        result = {
            "type": "function_call_output",
            "call_id": "fixture-call",
            "output": text,
        }

        def classify(*items):
            request = json.dumps({"prompt": text, "input": items}).encode()
            return dispatch["classify_output"](request, {})

        self.assertEqual(classify(result), "upstream_returned_success")
        structured = {**result, "output": [{"type": "input_text", "text": text}]}
        self.assertEqual(classify(structured), "upstream_returned_success")
        encoded = {**result, "output": json.dumps(structured["output"])}
        self.assertEqual(classify(encoded), "upstream_returned_success")
        failed = {"isError": True, "content": structured["output"]}
        self.assertNotEqual(
            classify({**result, "output": failed}), "upstream_returned_success"
        )
        self.assertEqual(classify({**result, "call_id": "other"}), "no_tool_output")
        self.assertEqual(classify(result, result), "ambiguous_tool_output")
        self.assertEqual(
            classify({**result, "output": "approval required"}),
            "approval_required_or_denied",
        )

    def test_dispatch_requires_clean_exit_and_a_single_navigation(self):
        report = {
            "dispatchOutcome": "upstream_returned_success",
            "cliExitCode": 0,
            "gatewayCalls": ["browser_navigate"],
        }
        self.assertTrue(dispatch["verified"](report))
        for extra in (
            {"gatewayCalls": []},
            {"gatewayCalls": report["gatewayCalls"] * 2},
            {"cliExitCode": 1},
            {"diagnostic": "timeout"},
            {"hostFailureLabel": "rejected"},
        ):
            self.assertFalse(dispatch["verified"]({**report, **extra}))

    def test_direct_diagnostic_requires_matching_catalog_and_calls(self):
        calls = [
            "browser_navigate",
            "browser_snapshot",
            "browser_click",
            "browser_snapshot",
        ]
        report = {
            "catalogMatched": True,
            "verifiedDetail": True,
            "gatewayCalls": calls,
            "cliExitCode": 0,
        }
        self.assertTrue(direct["verified"](report))
        for extra in (
            {"catalogMatched": False},
            {"gatewayCalls": calls[:-1]},
            {"diagnostic": "timeout"},
            {"cliExitCode": 1},
        ):
            self.assertFalse(direct["verified"]({**report, **extra}))

    def test_host_retains_failed_grade_but_rejects_helper_errors(self):
        failed = subprocess.CompletedProcess([], 1, b'{"passed": false}')
        with patch.object(subprocess, "run", return_value=failed):
            self.assertEqual(
                fixture["fixture_script"]("graders/grade.py"), {"passed": False}
            )
            with self.assertRaises(ValueError):
                fixture["fixture_script"]("resetters/reset.py")
            failed.returncode = 2
            with self.assertRaises(ValueError):
                fixture["fixture_script"]("graders/grade.py")


class TrialMessages(unittest.IsolatedAsyncioTestCase):
    async def test_only_final_response_counts(self):
        answer = json.dumps(
            {"caseId": "C-130", "status": "Needs review", "openItems": 11}
        )

        @asynccontextmanager
        async def synthetic(*args, **kwargs):
            stdout = asyncio.StreamReader()
            stderr = asyncio.StreamReader()
            for phase, text in (
                ("commentary", answer),
                ("final_answer", answer),
                ("final_answer", "invalid"),
            ):
                item = {"type": "agent_message", "phase": phase, "text": text}
                stdout.feed_data(
                    json.dumps({"type": "item.completed", "item": item}).encode()
                    + b"\n"
                )
            stdout.feed_eof()
            stderr.feed_eof()
            yield SimpleNamespace(
                stdout=stdout, stderr=stderr, wait=lambda: asyncio.sleep(0, result=0)
            )

        model = trial["model"]
        with patch.dict(model.__globals__, child=synthetic):
            self.assertEqual(
                await model("local", "synthetic", "read", ROOT, ROOT, {}), {}
            )
