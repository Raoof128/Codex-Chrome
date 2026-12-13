"""Single-event-loop domain engine for one operator-selected synthetic fixture."""

from __future__ import annotations

import asyncio
import json
import secrets
import sqlite3
import time
from collections import Counter, OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from packages.protocol import (
    ProtocolError,
    inspect_request,
    read_request,
    validate_exchange,
)

from .engine_common import Refusal, failure, ident
from .engine_controls import Controls
from .engine_execution import Execution
from .journal import Journal, encode


class Engine(Execution, Controls):
    """Transport authenticates the principal and exposes controls only on its private channel."""

    # Per enrolled client. The terminal and desktop cannot use each other's share.
    max_bindings = 4096
    max_task_operations = 256
    max_pending = 8
    max_handoffs = 32
    lease_seconds = 5.0
    approval_seconds = 300.0
    wait_seconds = 10.0
    profile_id = "fixture-profile"

    def __init__(
        self, directory: Path, installation_key: bytes, browser: object | None
    ):
        if not isinstance(installation_key, bytes) or len(installation_key) < 32:
            raise ValueError("A protected installation key is required.")
        if browser is not None:
            if not callable(getattr(browser, "set_dispatch_guard", None)):
                raise ValueError(
                    "The fixture adapter must support per-dispatch fencing."
                )
            origin = urlsplit(browser.origin)
            if not (
                origin.scheme == "http"
                and origin.hostname == "127.0.0.1"
                and origin.port
                and browser.origin == f"http://127.0.0.1:{origin.port}"
            ):
                raise ValueError(
                    "Only a launcher-owned synthetic IPv4 loopback fixture is supported."
                )
        self.store = Journal(Path(directory), installation_key)
        self.browser = browser
        self.connection_epoch = secrets.randbelow(2**52) + 1
        self.generation = 0
        self.tab = ident("tab")
        self.bound = None
        self.enabled = False
        self.expires = 0.0
        self.wall_expires = 0.0
        self.closed = False
        self.storage_fault = False
        self.lock = asyncio.Lock()
        self.upstream = None
        self.jobs = set()
        self.queue = Counter()
        self.proposals = {}
        self.observation = None
        self.observation_epoch = 0
        self.mapping = {}
        self.pending_reads = {}
        self.cache = OrderedDict()

    def _fence_storage_fault(self):
        # Do not manufacture a pre-admission receipt if persistence failed
        # after an intent. On restart the journal recovers any possible effect.
        self.storage_fault = True
        self.enabled = False
        self.generation += 1
        self.proposals.clear()
        self.cache.clear()
        self._clear_observation()

    def _check_lease(self) -> bool:
        if self.enabled and (
            time.monotonic() >= self.expires or time.time() >= self.wall_expires
        ):
            self._stop()
        return self.enabled

    def _clear_observation(self) -> None:
        self.observation = None
        self.mapping = {}

    def _cache(self, key, receipt: dict) -> None:
        self.cache[key] = receipt
        self.cache.move_to_end(key)
        while len(self.cache) > 128:
            self.cache.popitem(last=False)

    def _job(self, coroutine) -> asyncio.Task:
        job = asyncio.create_task(coroutine)
        self.jobs.add(job)

        def finished(done):
            self.jobs.discard(done)
            if not done.cancelled() and isinstance(done.exception(), sqlite3.Error):
                self._fence_storage_fault()

        job.add_done_callback(finished)
        return job

    def _live(self, task_id: str, tab: str) -> None:
        if not self.browser:
            raise Refusal("UNSUPPORTED_CAPABILITY")
        if (
            self.bound != task_id
            or self.tab != tab
            or self.store.task(task_id)["retired"]
        ):
            raise Refusal("CALLER_SCOPE_MISMATCH")
        if not self._check_lease():
            raise Refusal("EXECUTION_PAUSED")
        if (
            self.upstream
            and not self.upstream.done()
            or getattr(self.browser, "quiescent", True) is not True
        ):
            raise Refusal("CONNECTION_NOT_QUIESCENT")

    def _barrier(self) -> bool:
        return any(
            op["lifecycle"] == "outcome_unknown"
            for op in self.store.operations(uncertain=True)
        )

    def _old(self, check, method: str, params: dict):
        row = self.store.request(check.key)
        if row["operation"]:
            op = self.store.operation(row["operation"])
            if not op:
                return failure("OPERATION_NOT_FOUND")
            self._expire(op)
            return {"result": self.store.operation(row["operation"])}
        if row["receipt"]:
            return json.loads(row["receipt"])
        if check.key in self.pending_reads:
            return self.pending_reads[check.key]
        # Current redacted status needs no fresh browser read.
        if method in {"operation.status", "diagnostics", "task.continuation"}:
            return {"result": self._local(method, params)}
        if check.key in self.cache:
            return self.cache[check.key]
        return failure("CONTEXT_CHANGED")

    async def handle(self, principal: str, raw: bytes) -> dict:
        if self.closed or self.storage_fault:
            raise RuntimeError("Broker protection state unavailable.")
        if not isinstance(principal, str) or not 1 <= len(principal) <= 128:
            raise ProtocolError("CALLER_SCOPE_MISMATCH")
        request = read_request(raw)
        method, params = request["method"], request["params"]
        try:
            with self.store.db:
                self.store.prune()
                check = inspect_request(
                    raw,
                    principal=principal,
                    installation_key=self.store.key,
                    can_read_task=self.store.owns,
                    lookup_digest=self.store.digest,
                )
                if check.disposition == "existing":
                    result = self._old(check, method, params)
                else:
                    result = self._begin(check, principal, method, params)
            if isinstance(result, asyncio.Future):
                result = await asyncio.shield(result)
        except sqlite3.Error:
            self._fence_storage_fault()
            raise RuntimeError("Broker protection state unavailable.") from None
        except (Refusal, ProtocolError) as exc:
            code = exc.code if isinstance(exc, Refusal) else exc.rule
            result = failure(
                code
                if code
                in {
                    "CALLER_SCOPE_MISMATCH",
                    "REQUEST_ID_CONFLICT",
                    "BROKER_UNAVAILABLE",
                    "CONTEXT_CHANGED",
                    "EXECUTION_PAUSED",
                    "UNSUPPORTED_CAPABILITY",
                    "UNCERTAIN_EFFECT_BLOCK",
                    "CONNECTION_NOT_QUIESCENT",
                    "QUEUE_FULL",
                    "OPERATION_NOT_FOUND",
                    "PAYLOAD_TOO_LARGE",
                    "INVALID_REQUEST",
                    "STALE_OWNERSHIP",
                    "NEEDS_REPLAN",
                    "DEADLINE_EXCEEDED",
                    "DRIVER_DISCONNECTED",
                }
                else "INVALID_REQUEST"
            )
        reply = {
            "protocolVersion": "0.1",
            "requestId": request["requestId"],
            "method": method,
            **result,
        }
        # Round-trip the result boundary, including the caller's response-size and scope contract.
        return validate_exchange(raw, encode(reply).encode())

    def _begin(self, check, principal, method, params):
        # Pausing the current task must work even if both quotas are full.
        if (
            method == "handoff.request"
            and params["intent"] == "pause"
            and params["taskId"] == self.bound
        ):
            self._stop()
        # Reserve one future resume for every admitted proposal. Only a valid
        # resume of a ready proposal can spend its slot. Driver completion
        # updates the same receipt without charging a second request.
        if self.proposals:
            for oid in list(self.proposals):
                self._expire(self.store.operation(oid))
        pending = self.store.db.execute(
            """SELECT o.id, o.task, o.state FROM ops o JOIN tasks t ON t.id=o.task
               WHERE t.owner=? AND o.state IN ('awaiting_approval','ready')""",
            (principal,),
        ).fetchall()
        cost = 2 if method == "actions" else 1
        if (
            method == "operation.resume"
            and params["proposalRevision"] == 1
            and any(
                row["id"] == params["operationId"]
                and row["task"] == params["taskId"]
                and row["state"] == "ready"
                for row in pending
            )
        ):
            if self.queue[principal] >= 8:
                # A transient busy queue cannot consume the reserved slot.
                raise Refusal("QUEUE_FULL")
            cost = 0
        if self.store.active_count(principal) + len(pending) + cost > self.max_bindings:
            if method in {"operation.status", "task.continuation", "diagnostics"}:
                return {"result": self._local(method, params)}
            raise Refusal("QUEUE_FULL")
        try:
            if method == "task.create":
                if params.get("requestedProfileId", self.profile_id) != self.profile_id:
                    raise Refusal("UNSUPPORTED_CAPABILITY")
                task = ident("task")
                self.store.db.execute(
                    "INSERT INTO tasks(id,owner,epoch) VALUES(?,?,1)", (task, principal)
                )
                reply = {
                    "result": {
                        "taskId": task,
                        "state": "created",
                        "browserEffect": "none_dispatched",
                    }
                }
            elif method == "actions":
                return self._propose(check, principal, params)
            elif method == "operation.resume":
                return self._resume(check, principal, params)
            elif method == "observe":
                self._live(params["taskId"], params["tabId"])
                if self.queue[principal] >= 8:
                    raise Refusal("QUEUE_FULL")
                self.store.remember(check, principal)
                self.queue[principal] += 1
                job = self._job(
                    self._observe(
                        check.key,
                        params,
                        self.generation,
                        principal,
                        time.monotonic() + self.wait_seconds,
                    )
                )
                self.pending_reads[check.key] = job
                return job
            elif method == "handoff.request":
                prior = self.store.db.execute(
                    "SELECT id FROM handoffs WHERE task=? AND intent=?",
                    (params["taskId"], params["intent"]),
                ).fetchone()
                if (
                    not prior
                    and self.store.db.execute(
                        "SELECT COUNT(*) FROM handoffs h JOIN tasks t ON t.id=h.task WHERE t.owner=?",
                        (principal,),
                    ).fetchone()[0]
                    >= self.max_handoffs
                ):
                    raise Refusal("QUEUE_FULL")
                reply = {
                    "result": {
                        "taskId": params["taskId"],
                        "status": "request_recorded",
                        "controlState": "paused"
                        if params["intent"] == "pause"
                        else "awaiting_trusted_action",
                        "reviewRef": prior["id"] if prior else ident("review"),
                    }
                }
                if not prior:
                    self.store.db.execute(
                        "INSERT INTO handoffs VALUES(?,?,?,?)",
                        (
                            reply["result"]["reviewRef"],
                            params["taskId"],
                            params["intent"],
                            time.time(),
                        ),
                    )
            else:
                reply = {"result": self._local(method, params)}
        except Refusal as exc:
            reply = failure(exc.code)
        durable = method in {"task.create", "handoff.request"} or "error" in reply
        self.store.remember(check, principal, receipt=reply if durable else None)
        if not durable:
            self._cache(check.key, reply)
        return reply

    def _local(self, method, params):
        task = params["taskId"]
        if method == "operation.status":
            op = self.store.operation(params["operationId"])
            if not op or op["taskId"] != task:
                raise Refusal("OPERATION_NOT_FOUND")
            self._expire(op)
            return self.store.operation(op["operationId"])
        if method == "task.continuation":
            return self._continuation(task)
        if method == "diagnostics":
            return {
                "taskId": task,
                "checks": [
                    {
                        "name": "broker_connection",
                        "status": "ok",
                        "message": "Local fixture broker is available.",
                    },
                    {
                        "name": "driver_connection",
                        "status": "ok" if self.bound == task else "unavailable",
                        "message": "Only an operator-bound synthetic fixture is supported.",
                    },
                ][: params["maxItems"]],
            }
        if method == "find":
            self._live(task, params["tabId"])
            obs = self.observation
            if (
                not obs
                or obs["observationId"] != params["observationId"]
                or obs["completeness"] == "partial"
            ):
                raise Refusal("CONTEXT_CHANGED")
            refs = [
                n["targetRef"]
                for n in obs["nodes"]
                if all(
                    (value in n.get(key, "") if key == "text" else value == n.get(key))
                    for key, value in params["query"].items()
                )
            ]
            return {
                "taskId": task,
                "tabId": self.tab,
                "observationId": obs["observationId"],
                "matchStatus": "not_found"
                if not refs
                else "unique"
                if len(refs) == 1
                else "ambiguous",
                "targetRefs": refs,
            }
        raise Refusal("UNSUPPORTED_CAPABILITY")

    async def _observe(self, key, params, generation, principal, deadline):
        try:
            async with asyncio.timeout(max(0, deadline - time.monotonic())):
                await self.lock.acquire()
            try:
                self._live(params["taskId"], params["tabId"])
                if generation != self.generation or params.get("regionRef") is not None:
                    raise Refusal("CONTEXT_CHANGED")
                nodes = await self._call(
                    self.browser.observe(), max(0, deadline - time.monotonic())
                )
                self._live(params["taskId"], params["tabId"])
                if generation != self.generation:
                    raise Refusal("CONTEXT_CHANGED")
                observation = self._observation(params, nodes)
                reply = {"result": observation}
            finally:
                self.lock.release()
        except TimeoutError:
            reply = failure("DEADLINE_EXCEEDED")
        except Refusal as exc:
            reply = failure(exc.code)
        except Exception:
            reply = failure("DRIVER_DISCONNECTED")
        finally:
            self.queue[principal] -= 1
            self.pending_reads.pop(key, None)
        self._cache(key, reply)
        return reply

    def _observation(self, params, nodes):
        from packages.protocol import validate

        if not isinstance(nodes, list):
            raise Refusal("DRIVER_DISCONNECTED")
        self._clear_observation()
        self.observation_epoch += 1
        obs_id = ident("obs")
        provenance = {
            "observationId": obs_id,
            "observationEpoch": self.observation_epoch,
            "frameScope": "top_level",
        }
        obs = {
            "protocolVersion": "0.1",
            "taskId": params["taskId"],
            "tabId": self.tab,
            "observationId": obs_id,
            "observationEpoch": self.observation_epoch,
            "connectionEpoch": self.connection_epoch,
            "ownershipEpoch": self.store.task(params["taskId"])["epoch"],
            "origin": self.browser.origin,
            "capturedAt": datetime.now(timezone.utc).isoformat(),
            "nodes": [],
            "completeness": "partial",
            "omittedRegions": [
                {
                    "reason": "byte_limit",
                    "description": "Further fixture nodes omitted.",
                }
            ],
        }
        mapping = {}
        underlying = set()
        for node in nodes:
            if len(mapping) >= params["maxNodes"]:
                obs["omittedRegions"][0]["reason"] = "node_limit"
                break
            if node["targetRef"] in underlying:
                raise Refusal("DRIVER_DISCONNECTED")
            underlying.add(node["targetRef"])
            ref = ident("ref")
            mapped = {**node, "targetRef": ref, "provenance": provenance}
            obs["nodes"].append(mapped)
            if len(encode(obs).encode()) > params["maxBytes"]:
                obs["nodes"].pop()
                break
            mapping[ref] = node["targetRef"]
        else:
            if params["scope"] == "page":
                obs["omittedRegions"] = [
                    {
                        "reason": "unavailable",
                        "description": "Only reviewed fixture semantics are exposed.",
                    }
                ]
            else:
                obs.update(
                    completeness="complete_for_requested_scope", omittedRegions=[]
                )
        while len(encode(obs).encode()) > params["maxBytes"]:
            if not obs["nodes"]:
                raise Refusal("PAYLOAD_TOO_LARGE")
            mapping.pop(obs["nodes"].pop()["targetRef"])
            obs.update(
                completeness="partial",
                omittedRegions=[
                    {
                        "reason": "byte_limit",
                        "description": "Further fixture nodes omitted.",
                    }
                ],
            )
        validate(encode(obs).encode(), "observation")
        self.observation, self.mapping = obs, mapping
        return obs

    async def _call(self, coroutine, seconds):
        task = None
        generation = self.generation
        deadline = time.monotonic() + max(0, seconds)

        def dispatch_guard():
            if (
                self.closed
                or task is None
                or self.upstream is not task
                or task.done()
                or not self._check_lease()
                or generation != self.generation
                or time.monotonic() >= deadline
            ):
                raise ValueError("Fixture call is fenced.")

        try:
            self.browser.set_dispatch_guard(dispatch_guard)
        except Exception:
            coroutine.close()
            raise
        task = asyncio.create_task(coroutine)
        self.upstream = task
        # A wait timeout is not evidence that the driver's work was aborted.
        task.add_done_callback(
            lambda done: None if done.cancelled() else done.exception()
        )
        done, _ = await asyncio.wait({task}, timeout=max(0, seconds))
        if not done:
            raise TimeoutError()
        return task.result()

    async def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self._stop()
        except sqlite3.Error:
            self._fence_storage_fault()
        if self.jobs:
            await asyncio.gather(*list(self.jobs), return_exceptions=True)
        if self.upstream and not self.upstream.done():
            await asyncio.gather(self.upstream, return_exceptions=True)
        try:
            if self.browser:
                await self.browser.close()
        finally:
            self.store.db.close()
