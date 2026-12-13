"""Frozen proposal admission, serial driver execution and durable effect tracking."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import time

from .engine_common import Refusal, ident
from .journal import finish


class Execution:
    def _expire(self, op):
        plan = self.proposals.get(op["operationId"])
        if (
            plan
            and op["lifecycle"] in {"awaiting_approval", "ready"}
            and time.monotonic() >= plan["expires"]
        ):
            with self.store.db:
                finish(op, "expired")
                self.store.save(op)
            self.proposals.pop(op["operationId"], None)

    def _translate(self, value):
        if isinstance(value, list):
            return [self._translate(item) for item in value]
        if isinstance(value, dict):
            result = {}
            for k, v in value.items():
                if k == "targetRef":
                    if v not in self.mapping:
                        raise Refusal("CONTEXT_CHANGED")
                    result[k] = self.mapping[v]
                else:
                    result[k] = self._translate(v)
            return result
        return value

    def _expected(self, params):
        expected = params["expected"]
        if (
            not self.observation
            or expected["observationId"] != self.observation["observationId"]
        ):
            raise Refusal("CONTEXT_CHANGED")
        if expected["ownershipEpoch"] != self.store.task(params["taskId"])["epoch"]:
            raise Refusal("STALE_OWNERSHIP")
        if (
            expected["origin"] != self.browser.origin
            or expected["connectionEpoch"] != self.connection_epoch
        ):
            raise Refusal("CONTEXT_CHANGED")

    def _propose(self, check, principal, params):
        if self._barrier():
            raise Refusal("UNCERTAIN_EFFECT_BLOCK")
        self._live(params["taskId"], params["tabId"])
        self._expected(params)
        for oid in list(self.proposals):
            self._expire(self.store.operation(oid))
        existing = self.store.db.execute(
            "SELECT COUNT(*) FROM ops WHERE task=?", (params["taskId"],)
        ).fetchone()[0]
        if (
            len(self.proposals) >= self.max_pending
            or existing >= self.max_task_operations
        ):
            raise Refusal("QUEUE_FULL")
        if params.get("grantRef") is not None:
            raise Refusal("CALLER_SCOPE_MISMATCH")
        definition = params["operationDefinitionId"]
        if (
            definition not in self.browser.definitions
            or params["operationDefinitionVersion"] != "1.0.0"
        ):
            raise Refusal("UNSUPPORTED_CAPABILITY")
        if definition == "fixture-commit" and (
            len(params["steps"]) != 1
            or params["steps"][0]["action"]["type"] != "click"
            or not all(
                callable(getattr(self.browser, name, None))
                for name in ("expect_commit", "clear_expected_commit", "committed")
            )
        ):
            raise Refusal("UNSUPPORTED_CAPABILITY")
        steps = self._translate(params["steps"])
        try:
            # This is the trusted fixture's synchronous recipe validator, never a browser read.
            self.browser.check_plan(
                definition, params["operationDefinitionVersion"], steps
            )
        except (ValueError, KeyError):
            raise Refusal("UNSUPPORTED_CAPABILITY") from None
        oid = ident("op")
        op = {
            "taskId": params["taskId"],
            "operationId": oid,
            "proposalRevision": 1,
            "lifecycle": "awaiting_approval",
            "steps": [],
            "evidenceRefs": [],
            "reasonCode": "APPROVAL_REQUIRED",
            "reviewRef": ident("review"),
        }
        target_refs = {s["action"].get("targetRef") for s in params["steps"]}
        review = [
            {"targetRef": n["targetRef"], "role": n["role"], "name": n["name"]}
            for n in self.observation["nodes"]
            if n["targetRef"] in target_refs
        ]
        # The trusted control transport uses ASCII-escaped JSON and a 256 KiB
        # response frame. Refuse a proposal whose exact review would not fit.
        if (
            len(json.dumps([review, params["steps"]], ensure_ascii=True).encode())
            > 240 * 1024
        ):
            raise Refusal("PAYLOAD_TOO_LARGE")
        self.store.save(op, definition)
        self.store.remember(check, principal, operation=oid)
        self.proposals[oid] = {
            "params": params,
            "steps": steps,
            "generation": self.generation,
            "expires": time.monotonic() + self.approval_seconds,
            "review": review,
        }
        return {"result": op}

    def _resume(self, check, principal, params):
        oid = params["operationId"]
        op = self.store.operation(oid)
        if not op or op["taskId"] != params["taskId"]:
            raise Refusal("OPERATION_NOT_FOUND")
        if op["proposalRevision"] != params["proposalRevision"]:
            raise Refusal("NEEDS_REPLAN")
        self._expire(op)
        op = self.store.operation(oid)
        if op["lifecycle"] != "ready":
            self.store.remember(check, principal, operation=oid)
            return {"result": op}
        if self.queue[principal] >= 8:
            raise Refusal("QUEUE_FULL")
        plan = self.proposals[oid]
        self.store.remember(check, principal, operation=oid)
        if self._barrier():
            finish(op, "rejected")
            self.store.save(op)
            self.proposals.pop(oid, None)
            return {"result": op}
        try:
            if not self._check_lease() or plan["generation"] != self.generation:
                raise Refusal("EXECUTION_PAUSED")
            self._expected(plan["params"])
        except Refusal:
            op = self.store.operation(oid)
            if op["lifecycle"] == "ready":
                finish(op, "needs_replan")
                self.store.save(op)
            self.proposals.pop(oid, None)
            return {"result": op}
        op.update(
            lifecycle="queued",
            steps=[
                {
                    "stepId": s["stepId"],
                    "execution": "queued",
                    "effect": "none_dispatched",
                    "evidence": "not_started",
                    "evidenceRefs": [],
                }
                for s in plan["steps"]
            ],
        )
        self.store.save(op)
        self.queue[principal] += 1
        deadline = time.monotonic() + plan["params"]["deadlineMs"] / 1000
        return self._job(self._run(oid, principal, plan, deadline))

    def _guard(self, plan, deadline):
        if time.monotonic() >= deadline:
            raise Refusal("DEADLINE_EXCEEDED")
        if plan["generation"] != self.generation:
            raise Refusal("STALE_OWNERSHIP")
        self._live(plan["params"]["taskId"], plan["params"]["tabId"])
        if self._barrier():
            raise Refusal("UNCERTAIN_EFFECT_BLOCK")

    def _next_wait(self, deadline):
        return min(self.wait_seconds, deadline - time.monotonic())

    async def _run(self, oid, principal, plan, deadline):
        started = False
        acquired = False
        try:
            async with asyncio.timeout_at(
                asyncio.get_running_loop().time() + max(0, deadline - time.monotonic())
            ):
                await self.lock.acquire()
            acquired = True
            self.queue[principal] -= 1
            started = True
            op = self.store.operation(oid)
            if op["lifecycle"] != "queued":
                return {"result": op}
            self._guard(plan, deadline)
            self._expected(plan["params"])
            for index, step in enumerate(plan["steps"]):
                self._guard(plan, deadline)
                # Persist an uncertain intent before even constructing the effectful call.
                op["lifecycle"] = "running"
                record = op["steps"][index]
                read_only = step["action"]["type"] == "wait"
                commit = plan["params"]["operationDefinitionId"] == "fixture-commit"
                # The independent application receipt substitutes only for this
                # reviewed outcome. Extra caller predicates carry separate obligations.
                covered = commit and step["verify"] == {
                    "type": "text_present",
                    "text": f"Saved {self.browser.case}, revision 1.",
                }
                record.update(
                    execution="dispatch_intent",
                    effect="none_dispatched" if read_only else "possible",
                    evidence="pending",
                )
                with self.store.db:
                    self.store.intent(
                        op, step["stepId"], plan["params"], plan["generation"]
                    )
                    if covered:
                        self.store.allow_commit_witness(oid, step["stepId"])
                    self.store.save(op)
                self._clear_observation()
                try:
                    if commit:
                        self.browser.expect_commit(oid, step["stepId"])
                    await self._call(
                        self.browser.execute(
                            step["action"], plan["params"]["operationDefinitionId"]
                        ),
                        self._next_wait(deadline),
                    )
                except ValueError:
                    # The fixture adapter reserves ValueError for positively established pre-input refusal.
                    if self.store.operation(oid)["lifecycle"] != "running":
                        break
                    record.update(
                        execution="not_dispatched",
                        effect="none_dispatched",
                        evidence="not_started",
                    )
                    finish(op, "needs_replan")
                    with self.store.db:
                        self.store.save(op)
                    break
                finally:
                    if commit:
                        if self.upstream and not self.upstream.done():
                            self.upstream.add_done_callback(
                                lambda _: self.browser.clear_expected_commit()
                            )
                        else:
                            self.browser.clear_expected_commit()
                self._guard(plan, deadline)
                minimum_ref = ident("evidence")
                record.update(
                    execution="acknowledged",
                    effect="none_dispatched" if read_only else "observed",
                    evidenceRefs=[minimum_ref],
                )
                with self.store.db:
                    self.store.proof(
                        minimum_ref,
                        oid,
                        step["stepId"],
                        "adapter_minimum_fixture_verification",
                    )
                    self.store.save(op)
                passed = await self._call(
                    self.browser.verify(step["verify"]), self._next_wait(deadline)
                )
                self._guard(plan, deadline)
                if passed is not True:
                    ref = ident("evidence")
                    with self.store.db:
                        self.store.proof(
                            ref, oid, step["stepId"], "fixture_predicate_contradicted"
                        )
                        record.update(
                            evidence="contradicted", evidenceRefs=[minimum_ref, ref]
                        )
                        finish(op, "failed")
                        self.store.save(op)
                    break
                ref = ident("evidence")
                # Acknowledgement and verification are recorded independently.
                with self.store.db:
                    self.store.proof(
                        ref, oid, step["stepId"], "reviewed_fixture_verification"
                    )
                    record.update(evidence="verified", evidenceRefs=[minimum_ref, ref])
                    if index + 1 == len(plan["steps"]):
                        finish(op, "completed")
                    self.store.save(op)
        except sqlite3.Error:
            self._fence_storage_fault()
            raise RuntimeError("Broker protection state unavailable.") from None
        except (Exception, asyncio.CancelledError) as exc:
            op = self.store.operation(oid)
            if op["lifecycle"] in {"queued", "running"}:
                possible = any(s["effect"] == "possible" for s in op["steps"])
                if possible:
                    state = "outcome_unknown"
                elif op["lifecycle"] == "queued" and (
                    isinstance(exc, TimeoutError)
                    or isinstance(exc, Refusal)
                    and exc.code == "DEADLINE_EXCEEDED"
                ):
                    state = "expired"
                else:
                    state = "needs_replan"
                finish(op, state)
                with self.store.db:
                    self.store.save(op)
        finally:
            if not started:
                self.queue[principal] -= 1
            if acquired:
                self.lock.release()
            self.proposals.pop(oid, None)
        return {"result": self.store.operation(oid)}
