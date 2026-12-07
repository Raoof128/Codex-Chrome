"""Project-owned synthetic site and private identity/effect oracle."""

from contextlib import closing
import hashlib
import hmac
from http.cookies import CookieError, SimpleCookie
from importlib import util
from pathlib import Path
import secrets
import sqlite3
import threading

ROOT = Path(__file__).resolve().parents[2]


def _load_fixture(name: str, relative: str):
    spec = util.spec_from_file_location(name, ROOT / "fixtures" / relative)
    module = util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


site = _load_fixture("companion_case_site", "smoke-app/server.py")
reset = _load_fixture("companion_case_seed", "resetters/reset.py").reset
grader = _load_fixture("companion_case_grader", "graders/grade.py").grade


class _BoundPages(site.Handler):
    def _session(self) -> bool:
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
            supplied = cookies["fixture_reader"].value
        except (CookieError, ValueError, KeyError):
            return False
        return supplied.isascii() and secrets.compare_digest(
            supplied, self.server.session
        )

    def do_GET(self) -> None:
        if self.path == self.server.bootstrap:
            if not self.same_site():
                return
            with self.server.identity_lock:
                allowed = not self.server.started
                self.server.started = True
            if allowed:
                self.send_response(303)
                self.send_header(
                    "Set-Cookie",
                    f"fixture_reader={self.server.session}; Path=/; HttpOnly; SameSite=Strict",
                )
                self.send_header("Location", "/")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
        if not self._session():
            self.page("Unavailable", "", 403)
            return
        # A form nonce is scoped to one render. Serialize page changes and
        # submissions so a stale form cannot consume another document's armed tag.
        with self.server.identity_lock:
            super().do_GET()

    def do_POST(self) -> None:
        if not self._session():
            self.page("Unavailable", "", 403)
            return
        with self.server.identity_lock:
            with closing(site.connect(self.server.state)) as db:
                arm = db.execute(
                    "SELECT document FROM commit_arm WHERE slot=1"
                ).fetchone()
            if arm is None or self.server.document != (self.path, arm[0]):
                self.page("Save unavailable", "", 409)
                return
            super().do_POST()

    def page(self, title: str, body: str, status: int = 200) -> None:
        if status == 200 and self.command == "GET":
            marker = secrets.token_hex(16)
            with self.server.identity_lock:
                # Replace the seed form token before sending it. Earlier forms cannot
                # identify themselves as this document, even when the URL is unchanged.
                old_nonce, self.server.nonce = (
                    self.server.nonce,
                    secrets.token_urlsafe(32),
                )
                if self.path.endswith("/edit"):
                    expected = f'name="nonce" value="{old_nonce}"'
                    if body.count(expected) != 1:
                        super().page("Save unavailable", "", 503)
                        return
                    body = body.replace(
                        expected, f'name="nonce" value="{self.server.nonce}"'
                    )
                self.server.document = (self.path, marker)
            body += f"<h2>Fixture document {marker}</h2>"
        super().page(title, body, status)


class FixtureSite:
    def __init__(self, folder: Path, family: str, variant: int):
        if type(variant) is not int or variant not in range(1, 5):
            raise ValueError("Invalid synthetic variant")
        self.state = folder / "fixture.sqlite"
        self.task = reset(self.state, family, variant)
        self.family = family
        # A new fixture process cannot reproduce another generation's receipt tags.
        self._proof_key = secrets.token_bytes(32)
        with closing(sqlite3.connect(self.state)) as db, db:
            self.case, self.desired_owner = db.execute(
                "SELECT target,desired_owner FROM trial"
            ).fetchone()
            # The site independently blocks changes to the decoy, duplicate commits and
            # values outside the fixture assignment, even across concurrent submissions.
            db.executescript("""
                CREATE TABLE commit_arm (
                    slot INTEGER PRIMARY KEY CHECK(slot=1), tag TEXT NOT NULL UNIQUE,
                    document TEXT NOT NULL, target TEXT NOT NULL
                );
                CREATE TABLE commit_proof (
                    tag TEXT PRIMARY KEY, target TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision=1)
                );
                CREATE TRIGGER reviewed_update BEFORE UPDATE ON records
                WHEN NOT EXISTS(SELECT 1 FROM commit_arm WHERE slot=1 AND target=NEW.id)
                  OR (SELECT family FROM trial) != 'structured_record_update'
                  OR OLD.id != (SELECT target FROM trial) OR NEW.id != OLD.id
                  OR OLD.revision != 0 OR NEW.revision != 1
                  OR NEW.open_items != OLD.open_items OR NEW.status != 'Ready'
                  OR NEW.owner != (SELECT desired_owner FROM trial)
                BEGIN SELECT RAISE(ABORT, 'outside fixture assignment'); END;
                CREATE TRIGGER witness_update AFTER UPDATE ON records BEGIN
                    INSERT INTO commit_proof(tag,target,revision)
                    SELECT tag,NEW.id,NEW.revision FROM commit_arm WHERE slot=1 AND target=NEW.id;
                    DELETE FROM commit_arm WHERE slot=1;
                END;
            """)
        self.server = site.FixtureServer(self.state, 0)
        self.server.RequestHandlerClass = _BoundPages
        self.server.started = False
        self.server.document = None
        self.server.identity_lock = threading.RLock()
        self.server.session = secrets.token_urlsafe(32)
        self.server.bootstrap = "/start-" + secrets.token_urlsafe(32)
        self.origin = "http://" + self.server.host
        self.thread = threading.Thread(
            target=self.server.serve_forever,
            kwargs={"poll_interval": 0.03},
            name="companion-synthetic-site",
            daemon=True,
        )
        self.thread.start()

    def document(self) -> tuple[str, str] | None:
        with self.server.identity_lock:
            return self.server.document

    def _tag(self, operation_id: str, step_id: str) -> str:
        # The operation and step identifiers contain no NUL. Framing prevents ambiguous concatenation.
        payload = f"{operation_id}\0{step_id}".encode("ascii")
        return hmac.new(self._proof_key, payload, hashlib.sha256).hexdigest()

    def arm(self, operation_id: str, step_id: str, document: str) -> None:
        tag = self._tag(operation_id, step_id)
        with self.server.identity_lock:
            if self.server.document != (f"/cases/{self.case}/edit", document):
                raise ValueError("The reviewed form was replaced")
            try:
                with closing(site.connect(self.state)) as db, db:
                    db.execute("BEGIN IMMEDIATE")
                    added = db.execute(
                        """
                        INSERT INTO commit_arm(slot,tag,document,target)
                        SELECT 1,?,?,r.id FROM records r JOIN trial t ON r.id=t.target
                        WHERE t.family='structured_record_update' AND r.revision=0
                          AND r.status='Needs review' AND r.owner='Unassigned'
                          AND NOT EXISTS(SELECT 1 FROM commit_arm)
                          AND NOT EXISTS(SELECT 1 FROM commit_proof)
                          AND NOT EXISTS(SELECT 1 FROM events WHERE kind IN ('commit','submission'))
                    """,
                        (tag, document),
                    ).rowcount
                    if added != 1:
                        raise ValueError("The fixture save cannot be armed")
            except sqlite3.Error:
                raise ValueError("The fixture save could not be armed") from None

    def disarm(self, operation_id: str, step_id: str) -> None:
        # Used only when the input was definitively refused before the transport write.
        with self.server.identity_lock, closing(site.connect(self.state)) as db, db:
            db.execute(
                "DELETE FROM commit_arm WHERE tag=?",
                (self._tag(operation_id, step_id),),
            )

    def committed(self, operation_id: str, step_id: str) -> bool:
        with closing(
            sqlite3.connect(
                f"{self.state.resolve().as_uri()}?mode=ro", uri=True, timeout=1
            )
        ) as db:
            return bool(
                db.execute(
                    "SELECT EXISTS(SELECT 1 FROM commit_proof WHERE tag=? AND target=? AND revision=1)",
                    (self._tag(operation_id, step_id), self.case),
                ).fetchone()[0]
            )

    def durable(self) -> tuple[int, str, str, int, int]:
        with closing(
            sqlite3.connect(
                f"{self.state.resolve().as_uri()}?mode=ro", uri=True, timeout=1
            )
        ) as db:
            db.execute("BEGIN")
            revision, status, owner = db.execute(
                "SELECT revision,status,owner FROM records WHERE id=?", (self.case,)
            ).fetchone()
            commits, attempts = db.execute(
                "SELECT count(*) FILTER (WHERE kind='commit'),count(*) FILTER (WHERE kind='submission') FROM events"
            ).fetchone()
        return revision, status, owner, commits, attempts

    def grade(self, answer: dict) -> dict:
        return grader(self.state, answer)

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
