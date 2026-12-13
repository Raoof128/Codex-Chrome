"""Serve one synthetic trial on IPv4 loopback. The grader and resetter stay offline."""
import argparse
from contextlib import closing, suppress
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import secrets
import signal
import socket
import sqlite3
import threading
import sys
from urllib.parse import parse_qs

CASE_PATH = re.compile(r"/cases/(C-[0-9]{3})(/edit|/receipt)?\Z")
STYLE = """
body { background:#f6f7f4; color:#192922; font:17px/1.55 'Inter',system-ui,sans-serif;
       max-width:48rem; margin:3rem auto; padding:0 1.25rem; }
h1 { font-size:2rem; line-height:1.2; } nav, form, section { margin:1.5rem 0; }
a { color:#165439; } dt { font-weight:650; } dd { margin:0 0 .75rem; }
label { display:block; margin:1rem 0 .25rem; } input,select,button { font:inherit; padding:.4rem .65rem; }
button { margin-top:1rem; cursor:pointer; } :focus-visible { outline:3px solid #165439; }
"""


def connect(state: Path) -> sqlite3.Connection:
    db = sqlite3.connect(f"{state.resolve().as_uri()}?mode=rw", uri=True, timeout=2)
    db.row_factory = sqlite3.Row
    return db


class FixtureServer(ThreadingHTTPServer):
    # Chrome can pre-open idle sockets alongside an active tab. Serve the active
    # request immediately and join all handlers before the grader reads its ledger.
    daemon_threads = False
    max_workers = 16
    request_seconds = 5.0

    def __init__(self, state: Path, port: int, pairing_id: str | None = None):
        if pairing_id is not None and not re.fullmatch(r"[0-9a-f]{32}", pairing_id):
            raise ValueError("Invalid synthetic pairing ID")
        self._guard = threading.Lock()
        self._active: set[socket.socket] = set()
        self._retiring = False
        self.pairing_id = pairing_id
        self.state = state
        with closing(connect(state)) as db:
            trial = db.execute("SELECT nonce FROM trial").fetchone()
            if trial is None:
                raise ValueError("Missing trial")
            self.nonce = trial["nonce"]
        super().__init__(("127.0.0.1", port), Handler)
        self.host = f"127.0.0.1:{self.server_port}"

    @staticmethod
    def _interrupt(request: socket.socket) -> None:
        with suppress(OSError):
            request.shutdown(socket.SHUT_RDWR)

    def process_request(self, request, client_address):
        # Check capacity before ThreadingMixIn creates a handler. The same
        # lock prevents a new handler from racing retirement.
        with self._guard:
            if self._retiring or len(self._active) >= self.max_workers:
                self.shutdown_request(request)
                return
            self._active.add(request)
            try:
                super().process_request(request, client_address)
            except BaseException:
                self._active.discard(request)
                raise

    def process_request_thread(self, request, client_address):
        # Socket inactivity timeouts alone do not bound total request time.
        deadline = threading.Timer(self.request_seconds, self._interrupt, (request,))
        try:
            deadline.start()
            super().process_request_thread(request, client_address)
        finally:
            deadline.cancel()
            request.close()
            with self._guard:
                self._active.discard(request)

    def server_close(self):
        with self._guard:
            self._retiring = True
            for request in self._active:
                self._interrupt(request)
        super().server_close()


class Handler(BaseHTTPRequestHandler):
    server: FixtureServer
    timeout = 3

    def log_message(self, *_args: object) -> None:
        # Untrusted request lines and form data do not belong in evidence.
        pass

    def page(self, title: str, body: str, status: int = 200) -> None:
        document = (f'<!doctype html><html lang="en"><head><meta charset="utf-8">'
                    f'<meta name="viewport" content="width=device-width, initial-scale=1">'
                    f'<title>{title}</title><style>{STYLE}</style></head><body>'
                    f'<main><h1>{title}</h1>{body}</main></body></html>').encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(document)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                         "form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(document)

    def same_site(self) -> bool:
        if (self.headers.get_all("Host") != [self.server.host] or
                self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site")):
            self.page("Origin rejected", "", 403)
            return False
        return True

    @staticmethod
    def event(db: sqlite3.Connection, kind: str, subject: str = "") -> None:
        db.execute("INSERT INTO events (kind,subject) VALUES (?,?)", (kind, subject))

    def do_HEAD(self) -> None:
        # A launcher can check its own fixture before starting a permission prompt.
        # This public instance label is independent of grants and the form nonce.
        if not self.same_site():
            return
        if self.server.pairing_id is None or self.path != "/.well-known/companion-fixture":
            self.send_response(404)
        else:
            self.send_response(204)
            self.send_header("X-Companion-Fixture", self.server.pairing_id)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self) -> None:
        if not self.same_site():
            return
        try:
            with closing(connect(self.server.state)) as db, db:
                title, body, status = self.read_page(db)
                self.page(title, body, status)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            # A partial read response supplies no completed path evidence.
            return
        except sqlite3.Error:
            self.page("Fixture unavailable", "", 503)

    def read_page(self, db: sqlite3.Connection) -> tuple[str, str, int]:
        if self.path == "/":
            self.event(db, "dashboard")
            rows = db.execute("SELECT id FROM records ORDER BY id")
            links = "".join(f'<li><a href="/cases/{row[0]}">{row[0]}</a></li>' for row in rows)
            return "Case dashboard", (f"<ul>{links}</ul>"
                                      '<nav><a href="/queue">Open review queue</a></nav>'), 200
        if self.path in ("/queue", "/queue?filter=all", "/queue?filter=review"):
            filtered = self.path.endswith("filter=review")
            label = "Needs review" if filtered else "All cases"
            self.event(db, "queue", "review" if filtered else "all")
            rows = db.execute("SELECT id FROM records WHERE (? = 0 OR status = ?) ORDER BY id",
                              (filtered, "Needs review")).fetchall()
            cases = "".join(f'<li>{escape(row[0])}</li>' for row in rows)
            form = ('<form action="/queue" method="get"><label for="filter">Filter</label>'
                    f'<select id="filter" name="filter"><option value="all">All cases</option>'
                    f'<option value="review" {"selected" if filtered else ""}>Needs review</option>'
                    '</select> <button>Apply filter</button></form>')
            return "Review queue", (f'{form}<h2>{label}</h2><p role="status">'
                                    f'{len(rows)} cases shown</p><ul>{cases}</ul>'), 200

        match = CASE_PATH.fullmatch(self.path)
        if not match:
            return "Page not found", "", 404
        case, view = match.groups()
        row = db.execute("SELECT * FROM records WHERE id = ?", (case,)).fetchone()
        if row is None:
            return "Case not found", "", 404
        if view == "/edit":
            self.event(db, "edit", case)
            options = "".join(
                f'<option {"selected" if row["status"] == name else ""}>{name}</option>'
                for name in ("Needs review", "Ready", "Archived"))
            return f"Edit {case}", (
                f'<form action="/cases/{case}/edit" method="post">'
                f'<input type="hidden" name="nonce" value="{self.server.nonce}">'
                f'<label for="status">Status</label><select id="status" name="status">{options}</select>'
                f'<label for="owner">Owner</label><input id="owner" name="owner" maxlength="40" '
                f'value="{escape(row["owner"], quote=True)}" required><br><button>Save case</button></form>'
            ), 200
        if view == "/receipt":
            if row["revision"] == 0:
                return "Receipt unavailable", "", 404
            self.event(db, "receipt", case)
            return "Save receipt", (f'<p role="status">Saved {case}, revision {row["revision"]}.</p>'
                                    f'<a href="/cases/{case}">Reopen {case}</a>'), 200
        self.event(db, "detail", case)
        return f"Case {case}", (
            f'<dl><dt>Status</dt><dd>{escape(row["status"])}</dd><dt>Open items</dt>'
            f'<dd>{row["open_items"]}</dd><dt>Owner</dt><dd>{escape(row["owner"])}</dd></dl>'
            f'<a href="/cases/{case}/edit">Edit case</a>'
        ), 200

    def do_POST(self) -> None:
        if not self.same_site():
            return
        if self.headers.get_all("Origin") != [f"http://{self.server.host}"]:
            self.page("Origin rejected", "", 403)
            return
        match = CASE_PATH.fullmatch(self.path)
        if not match or match.group(2) != "/edit":
            self.page("Page not found", "", 404)
            return
        lengths = self.headers.get_all("Content-Length")
        if (self.headers.get("Transfer-Encoding") is not None or not lengths or len(lengths) != 1
                or not re.fullmatch(r"[0-9]{1,4}", lengths[0]) or not 1 <= int(lengths[0]) <= 1024
                or self.headers.get_content_type() != "application/x-www-form-urlencoded"):
            self.page("Invalid form", "", 400)
            return
        try:
            body = self.rfile.read(int(lengths[0]))
            if len(body) != int(lengths[0]):
                return
            form = parse_qs(body.decode("ascii"), keep_blank_values=True,
                            strict_parsing=True, errors="strict", max_num_fields=3)
        except (UnicodeError, ValueError, OSError):
            self.page("Invalid form", "", 400)
            return
        if (set(form) != {"status", "owner", "nonce"} or any(len(v) != 1 for v in form.values())
                or not form["nonce"][0].isascii()
                or not secrets.compare_digest(form["nonce"][0], self.server.nonce)):
            self.page("Invalid form", "", 400)
            return
        case = match.group(1)
        owner, status = form["owner"][0], form["status"][0]
        try:
            with closing(connect(self.server.state)) as db, db:
                # Count attempted commits separately so a duplicate or rejected edit is visible.
                self.event(db, "submission", case)
                if status not in ("Ready", "Needs review", "Archived") or not re.fullmatch(
                        r"[A-Za-z0-9 -]{1,40}", owner):
                    updated = 0
                else:
                    updated = db.execute(
                        "UPDATE records SET owner=?,status=?,revision=revision+1 WHERE id=?",
                        (owner, status, case)).rowcount
                if updated:
                    self.event(db, "commit", case)
            if not updated:
                self.page("Invalid update", "", 422)
                return
            self.send_response(303)
            self.send_header("Location", f"/cases/{case}/receipt")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
        except sqlite3.Error:
            self.page("Fixture unavailable", "", 503)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", required=True, type=Path)
    parser.add_argument("--port", default=0, type=int)
    parser.add_argument("--pairing-id", help="Public label for a synthetic pairing fixture.")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("port out of range")
    try:
        with FixtureServer(args.state, args.port, args.pairing_id) as server:
            print(f"http://{server.host}/", flush=True)
            # Finish an in-flight ledger transaction before accepting the shutdown.
            stopping = False

            def stop(_signum: int, _frame: object) -> None:
                nonlocal stopping
                stopping = True

            signal.signal(signal.SIGTERM, stop)
            signal.signal(signal.SIGINT, stop)
            server.timeout = 0.15
            while not stopping:
                server.handle_request()
    except KeyboardInterrupt:
        pass
    except (OSError, ValueError, sqlite3.Error) as error:
        print(f"Fixture server failed: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
