"""Recover one unknown synthetic save using the operation's independent, durable receipt."""

import json
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import patch

from packages.companion.browser import BrowserFixture
from packages.companion.engine import Engine


class RealSaveRecovery(unittest.IsolatedAsyncioTestCase):
    async def test_lost_acknowledgement_after_real_save_reconciles_without_retry(self):
        browser = await BrowserFixture.open("structured_record_update", 1)
        self.addAsyncCleanup(browser.close)
        with tempfile.TemporaryDirectory() as state:
            engine = Engine(Path(state), secrets.token_bytes(32), browser)
            try:
                await self.exercise_save(engine, browser)
            finally:
                await engine.close()

    async def exercise_save(self, engine, browser):
        async def request(method, params):
            frame = {
                "protocolVersion": "0.1",
                "requestId": "test-" + secrets.token_hex(12),
                "method": method,
                "params": params,
            }
            reply = await engine.handle("terminal", json.dumps(frame).encode())
            self.assertNotIn("error", reply)
            return reply["result"]

        task_id = (
            await request(
                "task.create",
                {"goal": "Verify a synthetic save after acknowledgement loss."},
            )
        )["taskId"]
        binding = await engine.control("bind", {"taskId": task_id})
        tab_id = binding["tabId"]
        await engine.control("enable", {})

        async def proposal(definition, role, name, action, predicate, step_id):
            # Keep the same trusted operator lease live through the preparation workflow.
            await engine.control("heartbeat", {})
            obs = await request(
                "observe",
                {
                    "taskId": task_id,
                    "tabId": tab_id,
                    "scope": "relevant",
                    "maxNodes": 256,
                    "maxBytes": 32768,
                },
            )
            match = await request(
                "find",
                {
                    "taskId": task_id,
                    "tabId": tab_id,
                    "observationId": obs["observationId"],
                    "query": {"role": role, "name": name},
                },
            )
            self.assertEqual(match["matchStatus"], "unique")
            target = match["targetRefs"][0]
            if predicate["type"] == "field_equals":
                predicate = {**predicate, "targetRef": target}
            op = await request(
                "actions",
                {
                    "taskId": task_id,
                    "tabId": tab_id,
                    "operationDefinitionId": definition,
                    "operationDefinitionVersion": "1.0.0",
                    "onFailure": "stop",
                    "deadlineMs": 10000,
                    "expected": {
                        key: obs[key]
                        for key in (
                            "origin",
                            "ownershipEpoch",
                            "connectionEpoch",
                            "observationId",
                        )
                    },
                    "steps": [
                        {
                            "stepId": step_id,
                            "action": {**action, "targetRef": target},
                            "verify": predicate,
                        }
                    ],
                },
            )
            self.assertEqual(op["lifecycle"], "awaiting_approval")
            frozen = {
                key: op[key] for key in ("taskId", "operationId", "proposalRevision")
            }
            await engine.control("approve", frozen)
            return frozen

        for definition, role, name, action, predicate in [
            (
                "fixture-browse",
                "link",
                browser.case,
                {"type": "click"},
                {"type": "text_present", "text": "Case " + browser.case},
            ),
            (
                "fixture-browse",
                "link",
                "Edit case",
                {"type": "click"},
                {"type": "text_present", "text": "Edit " + browser.case},
            ),
            (
                "fixture-prepare",
                "textbox",
                "Owner",
                {"type": "fill", "value": browser.desired_owner},
                {"type": "field_equals", "equals": browser.desired_owner},
            ),
            (
                "fixture-prepare",
                "combobox",
                "Status",
                {"type": "select", "values": ["Ready"]},
                {"type": "field_equals", "equals": "Ready"},
            ),
        ]:
            frozen = await proposal(
                definition, role, name, action, predicate, "prepare"
            )
            self.assertEqual(
                (await request("operation.resume", frozen))["lifecycle"], "completed"
            )

        save = await proposal(
            "fixture-commit",
            "button",
            "Save case",
            {"type": "click"},
            {"type": "text_present", "text": f"Saved {browser.case}, revision 1."},
            "save",
        )
        actual_call = browser._driver.call
        lost_acks = []

        async def lose_save_ack(name, args, **options):
            # Drop the reply at the adapter boundary only after real Chrome returned from
            # the click. This does not simulate transport retirement or a browser crash.
            response = await actual_call(name, args, **options)
            if name == "browser_click":
                lost_acks.append(name)
                raise RuntimeError("Injected post-save acknowledgement loss")
            return response

        with patch.object(browser._driver, "call", side_effect=lose_save_ack):
            unknown = await request("operation.resume", save)
        self.assertEqual(lost_acks, ["browser_click"])
        self.assertEqual(unknown["lifecycle"], "outcome_unknown")
        self.assertEqual(unknown["steps"][0]["effect"], "possible")
        committed = (
            1,
            "Ready",
            browser.desired_owner,
            1,
            1,
        )  # revision, status, owner, commits, submissions
        self.assertEqual(browser._site.durable(), committed)
        self.assertTrue(browser.quiescent)

        ids = {"taskId": task_id, "operationId": save["operationId"]}
        await engine.control("stop", {})
        self.assertEqual(
            (await engine.control("reconcile", ids))["lifecycle"],
            "reconciled_succeeded",
        )
        status = await request("operation.status", ids)
        self.assertEqual(status["resolution"]["kind"], "independent_evidence")
        self.assertEqual(status["steps"][0]["effect"], "observed")
        self.assertEqual(status["steps"][0]["evidence"], "verified")
        self.assertTrue(status["resolution"]["evidenceRefs"])
        self.assertEqual((await engine.control("status", {}))["unresolvedEffects"], [])
        self.assertEqual(browser._site.durable(), committed)


if __name__ == "__main__":
    unittest.main()
