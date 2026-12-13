"""Private, transactional storage for request bindings and redacted operation receipts."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sqlite3
import stat
import time
from pathlib import Path

from packages.protocol import RequestKey


def encode(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class Journal:
    def __init__(self, directory: Path, key: bytes):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        st = directory.lstat()
        if (
            not stat.S_ISDIR(st.st_mode)
            or st.st_uid != os.getuid()
            or st.st_mode & 0o077
        ):
            raise ValueError("A private per-user state directory is required.")
        path = directory / "journal.sqlite3"
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        try:
            st = os.fstat(fd)
            if (
                not stat.S_ISREG(st.st_mode)
                or st.st_uid != os.getuid()
                or st.st_mode & 0o077
            ):
                raise ValueError("The journal must be a private regular file.")
        finally:
            os.close(fd)
        self.key = key
        self.db = sqlite3.connect(path, timeout=1)
        self.db.row_factory = sqlite3.Row
        try:
            self.db.execute("PRAGMA foreign_keys=ON")
            self.db.execute("PRAGMA synchronous=FULL")
            version = self.db.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, 1, 2, 3, 4, 5):
                raise ValueError("Unknown journal version.")
            self.db.executescript("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, epoch INTEGER NOT NULL,
                    retired INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE IF NOT EXISTS ops (
                    id TEXT PRIMARY KEY, task TEXT NOT NULL REFERENCES tasks(id),
                    definition TEXT NOT NULL, state TEXT NOT NULL, receipt TEXT NOT NULL, terminal_at REAL);
                CREATE INDEX IF NOT EXISTS by_task ON ops(task);
                CREATE INDEX IF NOT EXISTS pending_ops ON ops(task)
                    WHERE state IN ('awaiting_approval','ready');
                CREATE TABLE IF NOT EXISTS requests (
                    id BLOB PRIMARY KEY, digest BLOB NOT NULL, operation TEXT,
                    receipt TEXT, receipt_expires REAL);
                CREATE TABLE IF NOT EXISTS admissions (
                    request BLOB PRIMARY KEY REFERENCES requests(id),
                    principal TEXT NOT NULL, admitted REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS by_principal ON admissions(principal, admitted);
                CREATE TABLE IF NOT EXISTS evidence (
                    id TEXT PRIMARY KEY, op TEXT NOT NULL REFERENCES ops(id),
                    step TEXT NOT NULL, kind TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS intents (
                    op TEXT NOT NULL REFERENCES ops(id), step TEXT NOT NULL, tab TEXT NOT NULL,
                    connection_epoch INTEGER NOT NULL, owner_epoch INTEGER NOT NULL,
                    grant_generation INTEGER NOT NULL, version TEXT NOT NULL, created REAL NOT NULL,
                    PRIMARY KEY(op,step));
                CREATE TABLE IF NOT EXISTS reconciliation_scope (
                    op TEXT PRIMARY KEY REFERENCES ops(id) ON DELETE CASCADE, step TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS meta (id TEXT PRIMARY KEY, value BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS handoffs (
                    id TEXT PRIMARY KEY, task TEXT NOT NULL REFERENCES tasks(id),
                    intent TEXT NOT NULL, created REAL NOT NULL);

            """)
            with self.db:
                if version == 1:
                    self.db.execute("ALTER TABLE ops ADD COLUMN terminal_at REAL")
                    self.db.execute(
                        "UPDATE ops SET terminal_at=? WHERE state NOT IN ('awaiting_approval','ready','queued','running','outcome_unknown','user_resolved')",
                        (time.time(),),
                    )
                if version in (1, 2):
                    self.db.execute(
                        "ALTER TABLE requests ADD COLUMN receipt_expires REAL"
                    )
                self.db.execute("PRAGMA user_version=5")
                self.last_prune = 0.0
                fingerprint = hmac.digest(
                    key, b"companion-installation-check-1", "sha256"
                )
                self.db.execute(
                    "INSERT OR IGNORE INTO meta VALUES('key',?)", (fingerprint,)
                )
                existing = self.db.execute(
                    "SELECT value FROM meta WHERE id='key'"
                ).fetchone()[0]
                if not hmac.compare_digest(fingerprint, existing):
                    raise ValueError(
                        "Installation key does not match the protection store."
                    )
                for row in self.db.execute(
                    "SELECT receipt FROM ops WHERE state IN ('awaiting_approval','ready','queued','running')"
                ).fetchall():
                    op = json.loads(row[0])
                    uncertain = any(s["effect"] == "possible" for s in op["steps"])
                    finish(op, "outcome_unknown" if uncertain else "cancelled")
                    self.save(op)
        except BaseException:
            self.db.close()
            raise

    def opaque_key(self, key: RequestKey) -> bytes:
        return hmac.digest(
            self.key,
            encode([key.scope, key.namespace, key.request_id]).encode(),
            "sha256",
        )

    def request(self, key: RequestKey):
        return self.db.execute(
            "SELECT * FROM requests WHERE id=?", (self.opaque_key(key),)
        ).fetchone()

    def digest(self, key: RequestKey) -> bytes | None:
        row = self.request(key)
        return row["digest"] if row else None

    def remember(
        self,
        check,
        principal: str,
        *,
        operation: str | None = None,
        receipt: dict | None = None,
    ) -> None:
        expiry = (
            time.time() + 7 * 86400 if receipt and check.key.scope == "task" else None
        )
        self.db.execute(
            "INSERT INTO requests VALUES(?,?,?,?,?)",
            (
                self.opaque_key(check.key),
                check.digest,
                operation,
                encode(receipt) if receipt else None,
                expiry,
            ),
        )

        # Admission is charged in the same transaction as the replay binding.
        # Older journals have no trustworthy attribution for historical requests.
        self.db.execute(
            "INSERT INTO admissions(request,principal,admitted) VALUES(?,?,?)",
            (self.opaque_key(check.key), principal, time.time()),
        )

    def task(self, task_id: str):
        return self.db.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()

    def owns(self, principal: str, task_id: str) -> bool:
        row = self.task(task_id)
        return bool(row and row["owner"] == principal)

    def operation(self, operation_id: str) -> dict | None:
        row = self.db.execute(
            "SELECT receipt FROM ops WHERE id=?", (operation_id,)
        ).fetchone()
        return json.loads(row[0]) if row else None

    def operations(
        self, task_id: str | None = None, *, uncertain: bool = False
    ) -> list[dict]:
        query = "SELECT receipt FROM ops"
        clauses, params = [], []
        if task_id is not None:
            clauses.append("task=?")
            params.append(task_id)
        if uncertain:
            clauses.append("state IN ('running','outcome_unknown')")
        if clauses:
            query += " WHERE " + " AND ".join(clauses)
        return [
            json.loads(row[0])
            for row in self.db.execute(query + " ORDER BY rowid", params)
        ]

    def save(self, op: dict, definition: str | None = None) -> None:
        terminal = op["lifecycle"] in {
            "completed",
            "cancelled",
            "needs_replan",
            "rejected",
            "expired",
            "failed",
            "reconciled_succeeded",
            "reconciled_failed",
        }
        terminal_at = time.time() if terminal else None
        if definition is not None:
            self.db.execute(
                "INSERT INTO ops(id,task,definition,state,receipt) VALUES(?,?,?,?,?)",
                (
                    op["operationId"],
                    op["taskId"],
                    definition,
                    op["lifecycle"],
                    encode(op),
                ),
            )
        else:
            self.db.execute(
                "UPDATE ops SET state=?, receipt=?,terminal_at=? WHERE id=?",
                (op["lifecycle"], encode(op), terminal_at, op["operationId"]),
            )

    def intent(self, op, step: str, params, generation: int) -> None:
        context = params["expected"]
        self.db.execute(
            "INSERT INTO intents VALUES(?,?,?,?,?,?,?,?)",
            (
                op["operationId"],
                step,
                params["tabId"],
                context["connectionEpoch"],
                context["ownershipEpoch"],
                generation,
                params["operationDefinitionVersion"],
                time.time(),
            ),
        )

    def allow_commit_witness(self, op: str, step: str) -> None:
        self.db.execute("INSERT INTO reconciliation_scope VALUES(?,?)", (op, step))

    def commit_scope(self, op: str, step: str):
        return self.db.execute(
            """
            SELECT i.tab,i.connection_epoch,i.owner_epoch,i.version,o.definition,
                   (r.step IS NOT NULL) AS predicate_covered
            FROM intents i JOIN ops o ON o.id=i.op
            LEFT JOIN reconciliation_scope r ON r.op=i.op AND r.step=i.step
            WHERE i.op=? AND i.step=?
        """,
            (op, step),
        ).fetchone()

    def proof(self, ref: str, op: str, step: str, kind: str) -> None:
        self.db.execute(
            "INSERT INTO evidence VALUES(?,?,?,?,?)", (ref, op, step, kind, time.time())
        )

    def active_count(self, principal: str) -> int:
        return self.db.execute(
            "SELECT COUNT(*) FROM admissions WHERE principal=? AND admitted>=?",
            (principal, time.time() - 7 * 86400),
        ).fetchone()[0]

    def prune(self) -> None:
        # Compact request HMACs always survive ordinary receipt retention.
        if time.monotonic() - self.last_prune < 60 and self.last_prune:
            return
        cutoff = time.time() - 7 * 86400
        self.db.execute(
            "UPDATE requests SET receipt=NULL,receipt_expires=NULL WHERE receipt_expires<?",
            (time.time(),),
        )
        self.db.execute(
            "DELETE FROM intents WHERE op IN (SELECT id FROM ops WHERE terminal_at<?)",
            (cutoff,),
        )
        self.db.execute(
            "DELETE FROM evidence WHERE op IN (SELECT id FROM ops WHERE terminal_at<?)",
            (cutoff,),
        )
        self.db.execute("DELETE FROM ops WHERE terminal_at<?", (cutoff,))
        self.db.execute("DELETE FROM handoffs WHERE created<?", (cutoff,))
        # Expire quota charges only. Requests and uncertain effects keep their
        # original identities, even after an ownership transfer or restart.
        self.db.execute("DELETE FROM admissions WHERE admitted<?", (cutoff,))
        self.last_prune = time.monotonic()

    def effect_ref(self, operation: str, step: str) -> str:
        return (
            "effect-"
            + hashlib.sha256(encode([operation, step]).encode()).hexdigest()[:32]
        )


def finish(op: dict, state: str) -> None:
    op["lifecycle"] = state
    op.pop("reasonCode", None)
    op.pop("reviewRef", None)
    for step in op["steps"]:
        if step["effect"] == "possible":
            step.update(execution="indeterminate", evidence="unavailable")
        elif step["execution"] == "queued":
            step.update(execution="not_dispatched")
        elif step["evidence"] == "pending":
            step["evidence"] = "unavailable"
            if step["execution"] in {"in_flight", "dispatch_intent"}:
                step["execution"] = "indeterminate"
    if state == "outcome_unknown":
        op["reasonCode"] = "OUTCOME_UNKNOWN"
