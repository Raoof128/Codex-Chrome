"""Single-writer engine and persistence regressions on a structurally isolated fake fixture."""

import asyncio
import copy
from contextlib import closing
import json
import tempfile
import time
import unittest
from pathlib import Path

from packages.companion.engine import Engine


class Fixture:
    origin = "http://127.0.0.1:19001"
    definitions = ("fixture-prepare", "fixture-commit")
    case = "C-110"
    quiescent = True

    def __init__(self):
        self.gate = lambda: None
        self.calls = []
        self.effect_count = 0
        self.started = asyncio.Event()
        self.proceed = asyncio.Event()
        self.proceed.set()
        self.failure = None
        self.matches = True
        self.reads = 0
        self.expected_commit = None
        self.witnesses = set()
        self.record_witness = True

    def expect_commit(self, op, step):
        self.expected_commit = (op, step)

    def clear_expected_commit(self):
        self.expected_commit = None

    def committed(self, op, step):
        return (op, step) in self.witnesses

    def set_dispatch_guard(self, guard):
        self.gate = guard

    async def observe(self):
        self.gate()
        self.reads += 1
        return [
            {
                "targetRef": "internal",
                "kind": "control",
                "role": "textbox",
                "name": "Owner",
                "value": "old",
            }
        ]

    def check_plan(self, definition, version, steps):
        for step in steps:
            if (
                definition not in self.definitions
                or step["action"].get("targetRef") != "internal"
            ):
                raise ValueError("Unreviewed")

    async def execute(self, action, definition):
        self.gate()
        self.started.set()
        await self.proceed.wait()
        self.gate()
        if self.failure == "stale":
            raise ValueError("Stale")
        self.calls.append(definition)
        self.effect_count += 1
        if (
            definition == "fixture-commit"
            and self.record_witness
            and self.expected_commit
        ):
            self.witnesses.add(self.expected_commit)
        if self.failure == "lost":
            raise RuntimeError("Lost response")

    async def verify(self, predicate):
        self.gate()
        return self.matches

    async def close(self):
        pass


class TestEngine(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.fixture = Fixture()
        self.key = b"synthetic-key-for-tests".ljust(32, b"*")
        self.engine = Engine(self.path, self.key, self.fixture)
        self.seq = 0
        self.principal = "cli"
        self.task = (await self.result("task.create", {"goal": "SENSITIVE-GOAL"}))[
            "taskId"
        ]
        self.bind = await self.engine.control("bind", {"taskId": self.task})
        self.tab = self.bind["tabId"]
        await self.engine.control("enable", {})

    async def asyncTearDown(self):
        self.fixture.proceed.set()
        await self.engine.close()

    def frame(self, method, params, rid=None):
        self.seq += 1
        return json.dumps(
            {
                "method": method,
                "requestId": rid or f"req-{self.seq}",
                "protocolVersion": "0.1",
                "params": params,
            }
        ).encode()

    async def public(self, method, params, rid=None):
        return await self.engine.handle(self.principal, self.frame(method, params, rid))

    async def result(self, method, params, rid=None):
        return (await self.public(method, params, rid))["result"]

    def scope(self):
        return {
            "taskId": self.task,
            "tabId": self.tab,
            "scope": "relevant",
            "maxNodes": 256,
            "maxBytes": 32768,
        }

    async def propose(self, *, commit=False, predicate=None):
        obs = await self.result("observe", self.scope())
        target = obs["nodes"][0]["targetRef"]
        self.params = {
            "taskId": self.task,
            "tabId": self.tab,
            "operationDefinitionId": "fixture-prepare",
            "operationDefinitionVersion": "1.0.0",
            "expected": {
                k: obs[k]
                for k in (
                    "origin",
                    "ownershipEpoch",
                    "observationId",
                    "connectionEpoch",
                )
            },
            "onFailure": "stop",
            "deadlineMs": 30000,
            "steps": [
                {
                    "stepId": "prepare",
                    "action": {
                        "type": "fill",
                        "targetRef": target,
                        "value": "SENSITIVE-VALUE",
                    },
                    "verify": {
                        "type": "field_equals",
                        "targetRef": target,
                        "equals": "SENSITIVE-VALUE",
                    },
                }
            ],
        }
        if commit:
            self.params["operationDefinitionId"] = "fixture-commit"
            self.params["steps"] = [
                {
                    "stepId": "save",
                    "action": {"type": "click", "targetRef": target},
                    "verify": predicate
                    or {"type": "text_present", "text": "Saved C-110, revision 1."},
                }
            ]
        return await self.result("actions", self.params, "original-proposal")

    async def ready(self, **kwargs):
        op = await self.propose(**kwargs)
        self.resume = {k: op[k] for k in ("taskId", "operationId", "proposalRevision")}
        await self.engine.control("approve", self.resume)
        return op

    async def test_frozen_proposal_and_replay(self):
        op = await self.ready()
        self.assertEqual(op["lifecycle"], "awaiting_approval")
        status = await self.engine.control("status", {})
        self.assertNotIn("steps", status["pendingProposals"][0])
        reviewed = await self.engine.control(
            "review", {"taskId": self.task, "operationId": op["operationId"]}
        )
        self.assertEqual(reviewed["proposal"]["steps"], self.params["steps"])
        self.assertEqual(self.fixture.effect_count, 0)
        r1, r2 = await asyncio.gather(
            self.result("operation.resume", self.resume, "r"),
            self.result("operation.resume", self.resume, "r"),
        )
        self.assertIn("completed", {r1["lifecycle"], r2["lifecycle"]})
        self.assertEqual(self.fixture.effect_count, 1)
        await self.engine.control("stop", {})
        duplicate = await self.result("actions", self.params, "original-proposal")
        self.assertEqual(duplicate["lifecycle"], "completed")
        changed = copy.deepcopy(self.params)
        changed["steps"][0]["action"]["value"] = "different"
        self.assertEqual(
            (await self.public("actions", changed, "original-proposal"))["error"][
                "code"
            ],
            "REQUEST_ID_CONFLICT",
        )

    async def test_unknown_persists_across_new_task_and_restart(self):
        await self.ready()
        self.fixture.failure = "lost"
        op = await self.result("operation.resume", self.resume)
        self.assertEqual(op["lifecycle"], "outcome_unknown")
        await self.engine.close()
        self.engine = Engine(self.path, self.key, Fixture())
        cont = await self.result("task.continuation", {"taskId": self.task})
        self.assertEqual(len(cont["unresolvedEffectRefs"]), 1)
        self.assertEqual(cont["authorisedBindings"], [])
        new = await self.result("task.create", {"goal": "other"})
        other = {**self.params, "taskId": new["taskId"]}
        self.assertEqual(
            (await self.public("actions", other))["error"]["code"],
            "UNCERTAIN_EFFECT_BLOCK",
        )
        await self.engine.control(
            "resolve",
            {
                "taskId": self.task,
                "operationId": op["operationId"],
                "decision": "stop_task",
            },
        )
        resolved = await self.result(
            "operation.status", {"taskId": self.task, "operationId": op["operationId"]}
        )
        self.assertEqual(
            (resolved["lifecycle"], resolved["steps"][0]["effect"]),
            ("user_resolved", "possible"),
        )
        with self.assertRaises(ValueError):
            await self.engine.control("bind", {"taskId": self.task})
        contents = (self.path / "journal.sqlite3").read_bytes()
        for sensitive in (b"SENSITIVE-GOAL", b"SENSITIVE-VALUE", b"original-proposal"):
            self.assertNotIn(sensitive, contents)

    async def test_stop_revokes_inflight_and_blocks_transfer_until_quiescent(self):
        await self.ready()
        self.fixture.proceed.clear()
        worker = asyncio.create_task(self.result("operation.resume", self.resume))
        await self.fixture.started.wait()
        self.assertTrue((await self.engine.control("stop", {}))["busy"])
        with self.assertRaises(ValueError):
            await self.engine.control(
                "transfer", {"taskId": self.task, "principalId": "desktop"}
            )
        self.fixture.proceed.set()
        self.assertEqual((await worker)["lifecycle"], "outcome_unknown")
        self.assertEqual(self.fixture.effect_count, 0)
        await self.engine.control(
            "transfer", {"taskId": self.task, "principalId": "desktop"}
        )
        self.assertEqual(
            (await self.public("task.continuation", {"taskId": self.task}))["error"][
                "code"
            ],
            "CALLER_SCOPE_MISMATCH",
        )
        self.principal = "desktop"
        self.assertEqual(
            (await self.result("task.continuation", {"taskId": self.task}))["control"][
                "latch"
            ],
            "disabled",
        )

    async def test_timeout_holds_upstream_slot_and_prevents_cross_task_reuse(self):
        await self.ready()
        self.fixture.proceed.clear()
        self.engine.wait_seconds = 0.02
        result = await self.result("operation.resume", self.resume)
        self.assertEqual(result["lifecycle"], "outcome_unknown")
        self.assertTrue((await self.engine.control("status", {}))["busy"])
        with self.assertRaises(ValueError):
            await self.engine.control(
                "resolve",
                {
                    "taskId": self.task,
                    "operationId": result["operationId"],
                    "decision": "allow_new_plan",
                },
            )
        self.assertEqual(
            (await self.public("observe", self.scope()))["error"]["code"],
            "CONNECTION_NOT_QUIESCENT",
        )
        self.fixture.proceed.set()
        await asyncio.sleep(0.01)
        self.assertFalse((await self.engine.control("status", {}))["busy"])
        self.assertEqual(self.fixture.effect_count, 0)

    async def test_duplicate_reads_share_one_browser_call_and_queue_is_bounded(self):
        frame = self.frame("observe", self.scope(), "duplicate-observe")
        replies = await asyncio.gather(
            *(self.engine.handle(self.principal, frame) for _ in range(4))
        )
        self.assertEqual(len({r["result"]["observationId"] for r in replies}), 1)
        self.assertEqual(self.fixture.reads, 1)
        await self.engine.lock.acquire()
        jobs = []
        try:
            for _ in range(8):
                jobs.append(asyncio.create_task(self.public("observe", self.scope())))
            await asyncio.sleep(0)
            self.assertEqual(
                (await self.public("observe", self.scope()))["error"]["code"],
                "QUEUE_FULL",
            )
        finally:
            self.engine.lock.release()
        await asyncio.gather(*jobs)
        self.assertEqual(self.fixture.reads, 9)

    async def test_partial_projection_and_foreign_or_stale_reference(self):
        obs = await self.result("observe", {**self.scope(), "scope": "page"})
        params = {
            "taskId": self.task,
            "tabId": self.tab,
            "observationId": obs["observationId"],
            "query": {"name": "Owner"},
        }
        self.assertEqual(obs["completeness"], "partial")
        self.assertEqual(
            (await self.public("find", params))["error"]["code"], "CONTEXT_CHANGED"
        )
        obs = await self.result("observe", self.scope())
        params["observationId"] = obs["observationId"]
        self.assertEqual((await self.result("find", params))["matchStatus"], "unique")
        other = await self.engine.handle("unknown", self.frame("find", params))
        self.assertEqual(other["error"]["code"], "CALLER_SCOPE_MISMATCH")

    async def test_approval_expiry_and_heartbeat_after_expiry(self):
        self.engine.approval_seconds = 0
        op = await self.propose()
        lookup = {"taskId": self.task, "operationId": op["operationId"]}
        self.assertEqual(
            (await self.result("operation.status", lookup))["lifecycle"], "expired"
        )
        self.engine.expires = time.monotonic() - 1
        with self.assertRaises(ValueError):
            await self.engine.control("heartbeat", {})
        response = await self.result(
            "handoff.request", {"taskId": self.task, "intent": "resume"}
        )
        status = await self.engine.control("status", {})
        self.assertEqual(
            status["handoffRequests"][0]["reviewRef"], response["reviewRef"]
        )
        self.assertFalse(status["latchEnabled"])

    async def test_recorded_intent_recovery_preserves_barrier(self):
        op = await self.ready()
        await self.engine.close()
        # Crash boundary: intent durable, no conclusive outcome durable.
        import sqlite3

        op.update(
            lifecycle="running",
            steps=[
                {
                    "stepId": "prepare",
                    "execution": "dispatch_intent",
                    "effect": "possible",
                    "evidence": "pending",
                    "evidenceRefs": [],
                }
            ],
        )
        op.pop("reasonCode")
        op.pop("reviewRef")
        with closing(sqlite3.connect(self.path / "journal.sqlite3")) as db, db:
            db.execute(
                "UPDATE ops SET state='running',receipt=? WHERE id=?",
                (json.dumps(op), op["operationId"]),
            )
        self.engine = Engine(self.path, self.key, self.fixture)
        recovered = await self.result(
            "operation.status", {"taskId": self.task, "operationId": op["operationId"]}
        )
        self.assertEqual(
            (recovered["lifecycle"], recovered["steps"][0]["execution"]),
            ("outcome_unknown", "indeterminate"),
        )

    async def test_pre_input_failure_and_contradicted_verify_are_distinct(self):
        await self.ready()
        self.fixture.failure = "stale"
        result = await self.result("operation.resume", self.resume)
        self.assertEqual(
            (result["lifecycle"], result["steps"][0]["effect"]),
            ("needs_replan", "none_dispatched"),
        )

    async def test_false_predicate_keeps_known_effect(self):
        await self.ready()
        self.fixture.matches = False
        result = await self.result("operation.resume", self.resume)
        step = result["steps"][0]
        self.assertEqual(
            (result["lifecycle"], step["effect"], step["evidence"]),
            ("failed", "observed", "contradicted"),
        )

    async def test_receipt_pruning_preserves_replay_protection(self):
        await self.ready()
        await self.result("operation.resume", self.resume)
        with self.engine.store.db:
            self.engine.store.db.execute("UPDATE ops SET terminal_at=1")
        self.engine.store.last_prune = 0
        repeat = await self.public("actions", self.params, "original-proposal")
        self.assertEqual(repeat["error"]["code"], "OPERATION_NOT_FOUND")
        self.assertEqual(self.fixture.effect_count, 1)
        self.engine.max_bindings = 1
        self.assertIn(
            "result",
            await self.public(
                "diagnostics", {"taskId": self.task, "scope": "task", "maxItems": 1}
            ),
        )
        self.assertEqual(
            (await self.public("task.create", {"goal": "cannot admit"}))["error"][
                "code"
            ],
            "QUEUE_FULL",
        )

    async def test_frozen_proposal_and_task_history_caps_preserve_access(self):
        await self.propose()
        self.engine.max_pending = 1
        refusal = await self.public("actions", self.params)
        self.assertEqual(refusal["error"]["code"], "QUEUE_FULL")
        self.engine.max_pending = 8
        self.engine.max_task_operations = 1
        self.assertEqual(
            (await self.public("actions", self.params))["error"]["code"], "QUEUE_FULL"
        )
        cont = await self.result("task.continuation", {"taskId": self.task})
        self.assertEqual(len(cont["operationRefs"]), 1)

    async def test_pending_handoff_requests_coalesce(self):
        params = {"taskId": self.task, "intent": "resume"}
        first = await self.result("handoff.request", params)
        second = await self.result("handoff.request", params)
        self.assertEqual(first, second)
        self.assertEqual(
            len((await self.engine.control("status", {}))["handoffRequests"]), 1
        )

    async def test_storage_failure_after_input_preserves_crash_barrier(self):
        await self.ready()
        op_id = self.resume["operationId"]
        with self.engine.store.db:
            self.engine.store.db.execute("""
                CREATE TEMP TRIGGER storage_failure BEFORE INSERT ON evidence
                BEGIN SELECT RAISE(ABORT, 'synthetic write failure'); END
            """)
        with self.assertRaisesRegex(RuntimeError, "protection state unavailable"):
            await self.result("operation.resume", self.resume)
        self.assertEqual(self.fixture.effect_count, 1)
        self.assertTrue((await self.engine.control("stop", {}))["storageFault"])
        with self.assertRaises(ValueError):
            await self.engine.control("enable", {})
        await self.engine.close()
        self.engine = Engine(self.path, self.key, Fixture())
        op = await self.result(
            "operation.status", {"taskId": self.task, "operationId": op_id}
        )
        self.assertEqual(op["lifecycle"], "outcome_unknown")

    async def uncertain_commit(self, **kwargs):
        await self.ready(commit=True, **kwargs)
        self.fixture.failure = "lost"
        result = await self.result("operation.resume", self.resume)
        self.assertEqual(result["lifecycle"], "outcome_unknown")
        return {k: result[k] for k in ("taskId", "operationId")}

    async def test_tagged_durable_commit_reconciles_once(self):
        ids = await self.uncertain_commit()
        await self.engine.control("stop", {})
        self.assertEqual(
            (await self.engine.control("reconcile", ids))["lifecycle"],
            "reconciled_succeeded",
        )
        status = await self.result("operation.status", ids)
        self.assertEqual(status["resolution"]["kind"], "independent_evidence")
        self.assertEqual(
            (
                status["steps"][0]["execution"],
                status["steps"][0]["effect"],
                status["steps"][0]["evidence"],
            ),
            ("indeterminate", "observed", "verified"),
        )
        self.assertEqual(
            status["resolution"]["evidenceRefs"], status["steps"][0]["evidenceRefs"]
        )
        self.assertEqual(self.fixture.effect_count, 1)
        self.assertEqual(
            (await self.engine.control("status", {}))["unresolvedEffects"], []
        )
        self.assertFalse((await self.engine.control("status", {}))["latchEnabled"])

    async def test_untagged_save_and_wrong_operation_or_step_cannot_release_barrier(
        self,
    ):
        self.fixture.record_witness = False
        ids = await self.uncertain_commit()
        self.fixture.witnesses.update(
            [("different-op", "save"), (ids["operationId"], "different-step")]
        )
        self.assertEqual(self.fixture.effect_count, 1)
        self.assertEqual(
            (await self.engine.control("reconcile", ids))["lifecycle"],
            "outcome_unknown",
        )
        self.assertEqual(
            (await self.public("actions", self.params))["error"]["code"],
            "UNCERTAIN_EFFECT_BLOCK",
        )
        with self.assertRaises(ValueError):
            await self.engine.control("reconcile", {**ids, "stepId": "different-step"})

    async def test_quarantine_and_changed_binding_refuse_reconciliation(self):
        ids = await self.uncertain_commit()
        self.fixture.quiescent = False
        with self.assertRaises(ValueError):
            await self.engine.control("reconcile", ids)
        self.fixture.quiescent = True
        await self.engine.control("bind", {"taskId": self.task})
        with self.assertRaises(ValueError):
            await self.engine.control("reconcile", ids)
        self.assertEqual(
            (await self.result("operation.status", ids))["lifecycle"], "outcome_unknown"
        )

    async def test_receipt_cannot_prove_caller_added_predicate(self):
        ids = await self.uncertain_commit(
            predicate={"type": "text_present", "text": "An unrelated second condition"}
        )
        self.assertIn((ids["operationId"], "save"), self.fixture.witnesses)
        self.assertEqual(
            (await self.engine.control("reconcile", ids))["lifecycle"],
            "outcome_unknown",
        )

    async def test_restart_requires_fresh_connection_evidence(self):
        ids = await self.uncertain_commit()
        await self.engine.close()
        self.engine = Engine(self.path, self.key, self.fixture)
        await self.engine.control("bind", {"taskId": self.task})
        with self.assertRaises(ValueError):
            await self.engine.control("reconcile", ids)
        self.assertEqual(
            (await self.public("actions", self.params))["error"]["code"],
            "UNCERTAIN_EFFECT_BLOCK",
        )

    async def test_trusted_status_shows_bound_scope_and_last_operation(self):
        initial = await self.engine.control("status", {})
        self.assertEqual(
            (
                initial["owner"],
                initial["origin"],
                initial["tabId"],
                initial["profileId"],
            ),
            (self.principal, self.fixture.origin, self.tab, self.bind["profileId"]),
        )
        self.assertIsNone(initial["lastOperation"])
        op = await self.ready()
        self.assertEqual(
            (await self.engine.control("status", {}))["lastOperation"],
            {"operationId": op["operationId"], "lifecycle": "ready"},
        )
        await self.result("operation.resume", self.resume)
        self.assertEqual(
            (await self.engine.control("status", {}))["lastOperation"]["lifecycle"],
            "completed",
        )

    async def test_independent_rolling_admission_and_replay_after_restart(self):
        self.engine.max_bindings = 1
        params = {"goal": "additional work"}
        self.assertEqual(
            (await self.public("task.create", params))["error"]["code"], "QUEUE_FULL"
        )
        self.principal = "desktop"
        receipt = await self.result("task.create", params, "desktop-work")
        await self.engine.close()
        self.engine = Engine(self.path, self.key, self.fixture)
        self.engine.max_bindings = 1
        for principal in ("cli", "desktop"):
            self.principal = principal
            self.assertEqual(
                (await self.public("task.create", params))["error"]["code"],
                "QUEUE_FULL",
            )
        with self.engine.store.db:
            self.engine.store.db.execute(
                "UPDATE admissions SET admitted=1 WHERE principal='desktop'"
            )
        self.engine.store.last_prune = 0
        await self.result("task.create", params)
        self.assertEqual(
            await self.result("task.create", params, "desktop-work"), receipt
        )
        conflict = await self.public("task.create", {"goal": "other"}, "desktop-work")
        self.assertEqual(conflict["error"]["code"], "REQUEST_ID_CONFLICT")
        self.principal = "cli"
        self.assertEqual(
            (await self.public("task.create", params))["error"]["code"], "QUEUE_FULL"
        )

    async def test_ready_operation_has_reserved_completion_capacity(self):
        self.engine.max_bindings = 4
        await self.ready()
        self.engine.queue[self.principal] = 8
        self.assertEqual(
            (await self.public("operation.resume", self.resume))["error"]["code"],
            "QUEUE_FULL",
        )
        self.engine.queue[self.principal] = 0
        blocked = await self.public("task.create", {"goal": "extra"})
        self.assertEqual(blocked["error"]["code"], "QUEUE_FULL")
        invalid = await self.public(
            "operation.resume", {**self.resume, "operationId": "wrong"}
        )
        self.assertEqual(invalid["error"]["code"], "QUEUE_FULL")
        self.assertEqual(
            (await self.result("operation.resume", self.resume))["lifecycle"],
            "completed",
        )
        self.assertEqual(self.fixture.effect_count, 1)
        self.assertEqual(self.engine.store.active_count(self.principal), 4)

    async def test_handoffs_are_isolated_and_dismissal_is_exact(self):
        self.engine.max_handoffs = 1
        first = await self.result(
            "handoff.request", {"taskId": self.task, "intent": "resume"}
        )
        pause = await self.public(
            "handoff.request", {"taskId": self.task, "intent": "pause"}
        )
        self.assertEqual(pause["error"]["code"], "QUEUE_FULL")
        self.assertFalse(self.engine.enabled)
        self.principal = "desktop"
        other = (await self.result("task.create", {"goal": "desktop work"}))["taskId"]
        second = await self.result(
            "handoff.request", {"taskId": other, "intent": "resume"}
        )
        with self.assertRaises(ValueError):
            await self.engine.control(
                "dismiss", {"taskId": other, "reviewRef": first["reviewRef"]}
            )
        await self.engine.control(
            "dismiss", {"taskId": self.task, "reviewRef": first["reviewRef"]}
        )
        self.assertFalse(self.engine.enabled)
        notices = (await self.engine.control("status", {}))["handoffRequests"]
        self.assertEqual([n["reviewRef"] for n in notices], [second["reviewRef"]])
        self.principal = "cli"
        await self.engine.control("enable", {})
        self.engine.max_bindings = 1
        await self.public("handoff.request", {"taskId": self.task, "intent": "pause"})
        self.assertFalse(self.engine.enabled)

    async def test_v4_migration_preserves_existing_replay_and_uncertain_barrier(self):
        await self.uncertain_commit()
        with self.engine.store.db:
            self.engine.store.db.execute("DROP TABLE admissions")
            self.engine.store.db.execute("PRAGMA user_version=4")
        await self.engine.close()
        self.engine = Engine(self.path, self.key, self.fixture)
        original = await self.result("task.create", {"goal": "SENSITIVE-GOAL"}, "req-1")
        self.assertEqual(original["taskId"], self.task)
        self.assertEqual(self.engine.store.active_count(self.principal), 0)
        blocked = await self.public("actions", self.params)
        self.assertEqual(blocked["error"]["code"], "UNCERTAIN_EFFECT_BLOCK")
