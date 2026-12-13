"""Private operator controls. The transport authenticates this channel separately."""

from __future__ import annotations

import copy
import sqlite3
import time

from .engine_common import Refusal, ident
from .journal import finish


class Controls:
    def _stop(self):
        self.enabled = False
        self.expires = 0.0
        self.generation += 1
        self._clear_observation()
        self.cache.clear()
        if self.storage_fault:
            return
        with self.store.db:
            for oid in list(self.proposals):
                op = self.store.operation(oid)
                if op and op["lifecycle"] in {
                    "awaiting_approval",
                    "ready",
                    "queued",
                    "running",
                }:
                    possible = any(s["effect"] == "possible" for s in op["steps"])
                    finish(op, "outcome_unknown" if possible else "cancelled")
                    self.store.save(op)
                self.proposals.pop(oid, None)

    def _busy(self) -> bool:
        return (
            self.lock.locked()
            or bool(self.upstream and not self.upstream.done())
            or self.browser is not None
            and getattr(self.browser, "quiescent", True) is not True
        )

    def _effects(self, task=None):
        return [
            {
                "taskId": op["taskId"],
                "operationId": op["operationId"],
                "stepId": s["stepId"],
                "effectRef": self.store.effect_ref(op["operationId"], s["stepId"]),
            }
            for op in self.store.operations(task, uncertain=True)
            for s in op["steps"]
            if s["effect"] == "possible"
        ]

    def _continuation(self, task):
        active = self._check_lease()
        bound = self.bound == task
        ops = self.store.operations(task)
        for op in ops:
            self._expire(op)
        ops = self.store.operations(task)
        effects = self._effects(task)
        if len(ops) > 256 or len(effects) > 256:
            raise Refusal("PAYLOAD_TOO_LARGE")
        obs = self.observation if bound else None
        bindings = (
            [
                {
                    "profileId": self.profile_id,
                    "tabId": self.tab,
                    "connectionEpoch": self.connection_epoch,
                    "lastObservedOrigin": obs["origin"] if obs else None,
                    "lastObservedAt": obs["capturedAt"] if obs else None,
                }
            ]
            if bound
            else []
        )
        pending = any(op["lifecycle"] == "awaiting_approval" for op in ops)
        control = {
            "state": "unselected" if not bound else "ready" if active else "paused",
            "latch": "enabled" if bound and active else "disabled",
            "leaseStatus": "valid" if bound and active else "unavailable",
            "pendingControl": "profile_selection"
            if not bound
            else "approval"
            if pending
            else "none"
            if active
            else "resume",
        }
        return {
            "taskId": task,
            "taskSummary": "Synthetic browser fixture task.",
            "authorisedBindings": bindings,
            "ownershipEpoch": self.store.task(task)["epoch"],
            "capabilityManifestRef": "fixture-runtime-v1",
            "control": control,
            "operationRefs": [
                {"operationId": op["operationId"], "lifecycle": op["lifecycle"]}
                for op in ops
            ],
            "unresolvedEffectRefs": [
                {k: v for k, v in effect.items() if k != "taskId"} for effect in effects
            ],
            "remainingOperationDefinitions": [
                {
                    "operationDefinitionId": definition,
                    "operationDefinitionVersion": "1.0.0",
                }
                for definition in self.browser.definitions
            ]
            if bound
            else [],
            "requiresRevalidation": True,
        }

    def _control_status(self):
        active = self._check_lease()
        for oid in list(self.proposals):
            self._expire(self.store.operation(oid))
        pending = []
        for oid, plan in self.proposals.items():
            op = self.store.operation(oid)
            if op["lifecycle"] in {"awaiting_approval", "ready"}:
                pending.append(self._summary(op, plan))
        handoffs = [
            dict(row)
            for row in self.store.db.execute(
                "SELECT task AS taskId,id AS reviewRef,intent FROM handoffs ORDER BY rowid"
            )
        ]
        task = self.store.task(self.bound) if self.bound else None
        latest = self.store.db.execute(
            "SELECT id AS operationId,state AS lifecycle FROM ops WHERE task=? ORDER BY rowid DESC LIMIT 1",
            (self.bound,),
        ).fetchone()
        return {
            "boundTaskId": self.bound,
            "profileId": self.profile_id if task else None,
            "tabId": self.tab if task else None,
            "origin": self.browser.origin if task else None,
            "owner": task["owner"] if task else None,
            "lastOperation": dict(latest) if latest else None,
            "latchEnabled": active,
            "leaseStatus": "valid" if active else "unavailable",
            "busy": self._busy(),
            "pendingProposals": pending,
            "unresolvedEffects": self._effects(),
            "handoffRequests": handoffs,
        }

    def _summary(self, op, plan):
        params = plan["params"]
        return {
            "taskId": op["taskId"],
            "operationId": op["operationId"],
            "proposalRevision": op["proposalRevision"],
            "definition": params["operationDefinitionId"],
            "profileId": self.profile_id,
            "ownershipEpoch": params["expected"]["ownershipEpoch"],
            "connectionEpoch": params["expected"]["connectionEpoch"],
            "version": params["operationDefinitionVersion"],
            "origin": params["expected"]["origin"],
            "tabId": params["tabId"],
            "state": op["lifecycle"],
            "stepCount": len(params["steps"]),
            "expiresInMs": max(0, int((plan["expires"] - time.monotonic()) * 1000)),
        }

    async def control(self, command: str, params: dict) -> dict:
        if self.storage_fault:
            if command == "stop" and params == {}:
                return {"stopped": True, "busy": self._busy(), "storageFault": True}
            raise ValueError(
                "Protection state unavailable. Broker recovery is required."
            )
        try:
            return self._control(command, params)
        except sqlite3.Error:
            self._fence_storage_fault()
            raise ValueError(
                "Protection state unavailable. Broker recovery is required."
            ) from None

    def _control(self, command: str, params: dict) -> dict:
        expected = {
            "bind": {"taskId"},
            "dismiss": {"taskId", "reviewRef"},
            "stop": set(),
            "enable": set(),
            "heartbeat": set(),
            "status": set(),
            "approve": {"taskId", "operationId", "proposalRevision"},
            "review": {"taskId", "operationId"},
            "transfer": {"taskId", "principalId"},
            "resolve": {"taskId", "operationId", "decision"},
            "reconcile": {"taskId", "operationId"},
        }
        if (
            self.closed
            or command not in expected
            or not isinstance(params, dict)
            or set(params) != expected[command]
        ):
            raise ValueError("Unknown or invalid control command.")
        for k, v in params.items():
            if k == "proposalRevision":
                if type(v) is not int or v != 1:
                    raise ValueError("Invalid proposal revision.")
            elif not isinstance(v, str) or not v or len(v) > 128:
                raise ValueError("Invalid control identifier.")
        task = params.get("taskId")
        if task and not self.store.task(task):
            raise ValueError("Unknown task.")
        if command == "status":
            return self._control_status()
        if command == "stop":
            self._stop()
            with self.store.db:
                self.store.db.execute(
                    "DELETE FROM handoffs WHERE task=? AND intent='pause'",
                    (self.bound,),
                )
            return {"stopped": True, "busy": self._busy()}
        if command == "dismiss":
            # Dismissing a notice never grants or resumes a task.
            with self.store.db:
                changed = self.store.db.execute(
                    "DELETE FROM handoffs WHERE task=? AND id=?",
                    (task, params["reviewRef"]),
                ).rowcount
                if changed != 1:
                    raise ValueError("No matching handoff notice.")
            return {"dismissed": True}
        if command == "heartbeat":
            if not self._check_lease():
                raise ValueError("Explicit operator enable is required.")
            self.wall_expires = time.time() + self.lease_seconds
            self.expires = time.monotonic() + self.lease_seconds
            return {"leaseStatus": "valid"}
        if command == "enable":
            if not self.bound or self.store.task(self.bound)["retired"] or self._busy():
                raise ValueError("A quiescent bound fixture is required.")
            self._check_lease()
            with self.store.db:
                self.store.db.execute(
                    "DELETE FROM handoffs WHERE task=? AND intent='resume'",
                    (self.bound,),
                )
            self.enabled = True
            self.wall_expires = time.time() + self.lease_seconds
            self.expires = time.monotonic() + self.lease_seconds
            return {"latchEnabled": True, "leaseStatus": "valid"}
        if command == "bind":
            if not self.browser or self.store.task(task)["retired"] or self._busy():
                raise ValueError(
                    "A quiescent synthetic fixture and active task are required."
                )
            self._stop()
            with self.store.db:
                self.store.db.execute(
                    "UPDATE tasks SET epoch=epoch+1 WHERE id=?", (task,)
                )
            self.bound, self.tab = task, ident("tab")
            return {
                "taskId": task,
                "tabId": self.tab,
                "profileId": self.profile_id,
                "connectionEpoch": self.connection_epoch,
                "ownershipEpoch": self.store.task(task)["epoch"],
            }
        if command == "transfer":
            if task != self.bound or self.store.task(task)["retired"]:
                raise ValueError("Transfer requires an active binding.")
            self._stop()
            if self._busy():
                raise ValueError("Stopped; transfer awaits quiescence.")
            with self.store.db:
                self.store.db.execute(
                    "UPDATE tasks SET owner=?,epoch=epoch+1 WHERE id=?",
                    (params["principalId"], task),
                )
                self.store.db.execute("DELETE FROM handoffs WHERE task=?", (task,))
            return {
                "taskId": task,
                "ownershipEpoch": self.store.task(task)["epoch"],
                "latchEnabled": False,
            }
        oid = params["operationId"]
        op = self.store.operation(oid)
        if not op or op["taskId"] != task:
            raise ValueError("Unknown operation.")
        self._expire(op)
        op = self.store.operation(oid)
        if command == "reconcile":
            return self._reconcile(op)
        if command == "review":
            if (
                op["lifecycle"] not in {"awaiting_approval", "ready"}
                or oid not in self.proposals
            ):
                raise ValueError("No current frozen proposal to review.")
            plan = self.proposals[oid]
            return {
                "proposal": {
                    **self._summary(op, plan),
                    "steps": copy.deepcopy(plan["params"]["steps"]),
                    "targetDescriptions": copy.deepcopy(plan["review"]),
                }
            }
        if command == "approve":
            if (
                task != self.bound
                or not self._check_lease()
                or op["lifecycle"] != "awaiting_approval"
            ):
                raise ValueError(
                    "A current, pending fixture proposal and operator enable are required."
                )
            plan = self.proposals[oid]
            self._expected(plan["params"])
            if self._barrier() or plan["generation"] != self.generation:
                raise ValueError("Proposal is fenced.")
            op.update(lifecycle="ready")
            op.pop("reasonCode")
            op.pop("reviewRef")
            with self.store.db:
                self.store.save(op)
            return {"operationId": oid, "lifecycle": "ready"}
        if command == "resolve":
            decision = params["decision"]
            if (
                decision not in {"stop_task", "allow_new_plan"}
                or op["lifecycle"] != "outcome_unknown"
                or self._busy()
            ):
                raise ValueError(
                    "Trusted resolution requires a quiescent, uncertain operation."
                )
            self._stop()
            proof = ident("decision")
            finish(op, "user_resolved")
            op["resolution"] = {
                "kind": "trusted_user",
                "decision": decision,
                "reason": "Operator acknowledged unresolved fixture history.",
                "evidenceRefs": [proof],
            }
            with self.store.db:
                self.store.proof(proof, oid, "", "operator_acknowledged_uncertainty")
                self.store.save(op)
                if decision == "stop_task":
                    self.store.db.execute(
                        "UPDATE tasks SET retired=1 WHERE id=?", (task,)
                    )
            return {
                "operationId": oid,
                "lifecycle": "user_resolved",
                "latchEnabled": False,
            }
        raise ValueError("Unknown control command.")

    def _reconcile(self, op: dict) -> dict:
        oid, task = op["operationId"], op["taskId"]
        if (
            self.bound != task
            or self._busy()
            or getattr(self.browser, "quiescent", False) is not True
        ):
            raise ValueError(
                "Reconciliation requires the same quiescent bound fixture."
            )
        if op["lifecycle"] == "reconciled_succeeded":
            return {"operationId": oid, "lifecycle": op["lifecycle"]}
        if op["lifecycle"] != "outcome_unknown" or len(op["steps"]) != 1:
            raise ValueError("Expected one uncertain fixture save.")
        step = op["steps"][0]
        scope = self.store.commit_scope(oid, step["stepId"])
        if (
            step["effect"] != "possible"
            or not scope
            or scope["definition"] != "fixture-commit"
            or scope["version"] != "1.0.0"
            or scope["tab"] != self.tab
            or scope["connection_epoch"] != self.connection_epoch
            or scope["owner_epoch"] != self.store.task(task)["epoch"]
        ):
            raise ValueError(
                "Save intent and current trusted fixture binding do not match."
            )
        unchanged = {"operationId": oid, "lifecycle": "outcome_unknown"}
        if not scope["predicate_covered"]:
            return unchanged
        try:
            # This is a bounded, private application-receipt read, independent of
            # the browser, page content, executor input and public success text.
            confirmed = self.browser.committed(oid, step["stepId"])
        except (OSError, ValueError, RuntimeError, sqlite3.Error):
            return unchanged
        if confirmed is not True:
            return unchanged
        ref = ident("evidence")
        step.update(effect="observed", evidence="verified", evidenceRefs=[ref])
        finish(op, "reconciled_succeeded")
        op["resolution"] = {
            "kind": "independent_evidence",
            "decision": "confirmed_success",
            "reason": "An operation-tagged application receipt confirmed the reviewed fixture save.",
            "evidenceRefs": [ref],
        }
        with self.store.db:
            self.store.proof(
                ref, oid, step["stepId"], "operation_tagged_fixture_commit"
            )
            self.store.save(op)
        return {"operationId": oid, "lifecycle": op["lifecycle"]}
