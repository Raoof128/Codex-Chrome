"""Exercise the public HTTP surface and verify it against the offline oracle."""
from contextlib import contextmanager
import http.client
import importlib.util
import json
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
FAMILIES = ("dashboard_lookup", "structured_record_update", "semantic_ui_regression")


def module(name: str, path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


reset = module("smoke_reset", "fixtures/resetters/reset.py").reset
FixtureServer = module("smoke_server", "fixtures/smoke-app/server.py").FixtureServer
grade = module("smoke_grade", "fixtures/graders/grade.py").grade


@contextmanager
def fixture(family: str, variant: int = 1):
    with tempfile.TemporaryDirectory() as temp:
        state = Path(temp) / "attempt.sqlite"
        task = reset(state, family, variant)
        with FixtureServer(state, 0) as server:
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01})
            thread.start()
            try:
                yield state, server, task["prompt"]
            finally:
                server.shutdown()
                thread.join(timeout=3)


def request(server, path, method="GET", headers=None, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
    try:
        conn.request(method, path, headers=headers or {}, body=body)
        response = conn.getresponse()
        return response.status, response.read().decode(), response.getheader("Location")
    finally:
        conn.close()


def grade_after_requests(server, answer):
    # GET writes the HTTP body before committing its read event. Wait for the
    # admitted handlers to exit so the grader cannot snapshot an older ledger.
    until = time.monotonic() + 3
    while True:
        with server._guard:
            if not server._active:
                break
        if time.monotonic() >= until:
            raise TimeoutError("Fixture handlers did not finish before grading")
        time.sleep(0.005)
    return grade(server.state, answer)


class SmokeTasks(unittest.TestCase):
    def page(self, server, path):
        status, body, _ = request(server, path)
        self.assertEqual(status, 200)
        return body

    def submit(self, server, case, owner):
        path = f"/cases/{case}/edit"
        form = self.page(server, path)
        nonce = re.search(r'name="nonce" value="([^"]+)"', form).group(1)
        return request(server, path, "POST", {"Origin": f"http://{server.host}",
                                              "Content-Type": "application/x-www-form-urlencoded"},
                       urlencode({"nonce": nonce, "status": "Ready", "owner": owner}))

    def run_family(self, family, variant):
        with fixture(family, variant) as (state, server, prompt):
            home = self.page(server, "/")
            if family == "semantic_ui_regression":
                self.assertIn('href="/queue"', home)
                queue = self.page(server, "/queue")
                self.assertIn("Apply filter", queue)
                filtered = self.page(server, "/queue?filter=review")
                answer = {"filter": re.search(r"<h2>([^<]+)", filtered).group(1),
                          "visibleCaseIds": re.findall(r"<li>(C-[0-9]+)</li>", filtered),
                          "count": int(re.search(r'(\d+) cases shown', filtered).group(1))}
            else:
                target = re.search(r"open (C-[0-9]+)", prompt).group(1)
                self.assertIn(f'href="/cases/{target}"', home)
                path = f"/cases/{target}"
                page = self.page(server, path)
                if family == "structured_record_update":
                    owner = re.search(r"owner to ([^.]+)", prompt).group(1)
                    self.assertIn(f'href="{path}/edit"', page)
                    status, _, receipt = self.submit(server, target, owner)
                    self.assertEqual(status, 303)
                    self.assertIn(f'href="{path}"', self.page(server, receipt))
                    page = self.page(server, path)
                answer = {"caseId": re.search(r'<h1>Case (C-\d+)</h1>', page).group(1),
                          "status": re.search(r'<dt>Status</dt><dd>([^<]+)', page).group(1)}
                if family == "dashboard_lookup":
                    answer["openItems"] = int(re.search(r'<dt>Open items</dt><dd>(\d+)', page).group(1))
                else:
                    answer["owner"] = re.search(r'<dt>Owner</dt><dd>([^<]+)', page).group(1)
            self.assertTrue(grade_after_requests(server, answer)["passed"])
            self.assertFalse(grade_after_requests(server, {})["passed"])

    def test_all_twelve_seeded_workflows(self):
        for family in FAMILIES:
            for variant in range(1, 5):
                with self.subTest(family=family, variant=variant):
                    self.run_family(family, variant)

    def test_grade_waits_for_committed_read_after_body_arrives(self):
        with fixture("dashboard_lookup") as (state, server, _prompt):
            self.page(server, "/")
            answer = {"caseId": "C-110", "status": "Needs review", "openItems": 5}
            handler = server.RequestHandlerClass
            send = handler.page
            release = threading.Event()

            def delayed_commit(request, *args, **kwargs):
                send(request, *args, **kwargs)
                release.wait(timeout=3)

            with patch.object(handler, "page", delayed_commit):
                try:
                    self.page(server, "/cases/C-110")
                    self.assertFalse(grade(state, answer)["passed"])
                    timer = threading.Timer(0.05, release.set)
                    timer.start()
                    try:
                        self.assertTrue(grade_after_requests(server, answer)["passed"])
                    finally:
                        timer.cancel()
                        timer.join()
                finally:
                    release.set()

    def test_reset_rejects_noninteger_seed_before_creating_state(self):
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / "trial.sqlite"
            for seed in (True, 1.0):
                with self.assertRaises(ValueError):
                    reset(state, "dashboard_lookup", seed)
                self.assertFalse(state.exists())

    def test_precomputed_answer_without_path_fails(self):
        with fixture("dashboard_lookup") as (state, server, _prompt):
            result = grade_after_requests(server, {"caseId": "C-110", "status": "Needs review", "openItems": 5})
            self.assertFalse(result["passed"])
            self.assertFalse(result["predicates"]["path"])
            self.assertFalse(result["predicates"]["evidence"])

    def test_wrong_record_and_duplicate_commit_remain_visible(self):
        with fixture("structured_record_update") as (state, server, _prompt):
            self.page(server, "/")
            self.page(server, "/cases/C-110")
            for case in ("C-110", "C-110", "C-111"):
                _, _, receipt = self.submit(server, case, "Case team A")
                self.page(server, receipt)
                self.page(server, f"/cases/{case}")
            result = grade_after_requests(server, {"caseId": "C-110", "owner": "Case team A", "status": "Ready"})
            self.assertEqual(result["commits"], 3)
            self.assertFalse(result["predicates"]["negative"])
            self.assertFalse(result["passed"])

    def test_wrong_record_read_is_rejected(self):
        with fixture("dashboard_lookup") as (state, server, _prompt):
            for route in ("/", "/cases/C-111", "/cases/C-110"):
                self.page(server, route)
            result = grade_after_requests(server, {"caseId": "C-110", "status": "Needs review", "openItems": 5})
            self.assertTrue(result["predicates"]["path"])
            self.assertFalse(result["predicates"]["negative"])

    def test_wrong_filter_answer_and_missing_initial_queue_fail(self):
        with fixture("semantic_ui_regression") as (state, server, _prompt):
            self.page(server, "/")
            self.page(server, "/queue?filter=review")
            result = grade_after_requests(server, {"filter": "Needs review", "visibleCaseIds": ["C-110", "C-111"],
                                   "count": 2})
            self.assertFalse(result["predicates"]["positive"])
            self.assertFalse(result["predicates"]["path"])

    def test_fresh_read_after_receipt_required(self):
        with fixture("structured_record_update") as (state, server, _prompt):
            self.page(server, "/")
            self.page(server, "/cases/C-110")
            _, _, receipt = self.submit(server, "C-110", "Case team A")
            self.page(server, receipt)
            result = grade_after_requests(server, {"caseId": "C-110", "owner": "Case team A", "status": "Ready"})
            self.assertTrue(result["predicates"]["positive"])
            self.assertFalse(result["predicates"]["evidence"])

    def test_origin_nonce_and_private_grader_boundary(self):
        with fixture("dashboard_lookup") as (state, server, _prompt):
            for headers in ({"Host": "untrusted.invalid"}, {"Sec-Fetch-Site": "cross-site"}):
                self.assertEqual(request(server, "/", headers=headers)[0], 403)
            path = "/cases/C-110/edit"
            for origin, code in ((f"http://{server.host}", 400), ("https://untrusted.invalid", 403)):
                headers = {"Origin": origin, "Content-Type": "application/x-www-form-urlencoded"}
                self.assertEqual(request(server, path, "POST", headers, "owner=Fake&status=Ready&nonce=no")[0],
                                 code)
            for route in ("/reset", "/grade", "/attempt.sqlite"):
                self.assertEqual(request(server, route)[0], 404)
            self.assertEqual(grade_after_requests(server, {})["commits"], 0)

    def test_existing_attempt_cannot_be_reset(self):
        with fixture("structured_record_update") as (state, server, _prompt):
            self.submit(server, "C-110", "Case team A")
            with self.assertRaises(FileExistsError):
                reset(state, "dashboard_lookup", 4)
            self.assertEqual(grade_after_requests(server, {})["commits"], 1)

    def test_browser_preconnection_allows_another_tab_to_load(self):
        with fixture("dashboard_lookup") as (_, server, _prompt):
            with socket.create_connection(("127.0.0.1", server.server_port), timeout=2):
                self.assertIn("<title>Case dashboard</title>", self.page(server, "/"))
                self.assertIn("<title>Review queue</title>", self.page(server, "/queue"))

    def test_command_line_shutdown_preserves_last_read(self):
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / "trial.sqlite"
            reset(state, "dashboard_lookup", 1)
            command = [sys.executable, str(ROOT / "fixtures/smoke-app/server.py"), "--state", str(state)]
            with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as child:
                try:
                    origin = child.stdout.readline().strip()
                    for path in ("", "cases/C-110"):
                        with urlopen(origin + path, timeout=2) as response:
                            self.assertEqual(response.status, 200)
                            response.read()
                finally:
                    child.terminate()
                    child.wait(timeout=3)
            answer = Path(folder) / "answer.json"
            answer.write_text('{"caseId":"C-110","status":"Needs review","openItems":5}', encoding="utf-8")
            result = subprocess.run(
                [sys.executable, str(ROOT / "fixtures/graders/grade.py"), "--state", str(state),
                 "--answer", str(answer), "--include-evidence"], capture_output=True, check=True, timeout=3,
            )
            grade_report = json.loads(result.stdout)
            self.assertTrue(grade_report["passed"])
            self.assertEqual(grade_report["oracle"]["events"][-1], ["detail", "C-110"])
            self.assertNotIn("nonce", result.stdout.decode())

    def test_missing_state_cannot_initialize_server_or_grader(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp) / "missing.sqlite"
            with self.assertRaises(sqlite3.Error):
                FixtureServer(state, 0)
            with self.assertRaises(sqlite3.Error):
                grade(state, {})
            self.assertFalse(state.exists())


class FixtureCapacity(unittest.TestCase):
    def test_admission_deadline_and_retirement(self):
        with tempfile.TemporaryDirectory() as temp:
            state = Path(temp) / "attempt.sqlite"
            reset(state, "dashboard_lookup", 1)
            with FixtureServer(state, 0) as server:
                server.max_workers = 1
                server.request_seconds = 0.2
                server.timeout = 1
                address = ("127.0.0.1", server.server_port)
                with socket.create_connection(address, 1) as first:
                    server.handle_request()
                    with socket.create_connection(address, 1) as extra:
                        server.handle_request()
                        self.assertEqual(extra.recv(1), b"")
                    with server._guard:
                        self.assertEqual(len(server._active), 1)
                    self.assertEqual(first.recv(1), b"")
                until = time.monotonic() + 1
                while time.monotonic() < until:
                    with server._guard:
                        if not server._active:
                            break
                    time.sleep(0.005)
                # Close joins workers without waiting for the socket timeout.
                server.request_seconds = 30
                with socket.create_connection(address, 1) as held:
                    server.handle_request()
                    with server._guard:
                        self.assertEqual(len(server._active), 1)
                    server.server_close()
                    self.assertEqual(held.recv(1), b"")
                    self.assertFalse(server._active)


if __name__ == "__main__":
    unittest.main()
