"""Create a synthetic pairing profile or restore its fixture at the original address."""

import argparse
from contextlib import contextmanager
import json
from pathlib import Path
import re
import secrets
import selectors
import signal
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
CHROME = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
STORE = "https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm"


def restore_run(scratch: Path, name: str) -> tuple[Path, int]:
    if not re.fullmatch(r"pairing-[a-z0-9_]{8}", name):
        raise ValueError("Invalid pairing run identifier")
    run = scratch / name
    profile = run / "chrome-data"
    descriptor = run / "fixture.json"
    state = run / "trial.sqlite"
    if (
        any(p.resolve() != p for p in (profile, descriptor, state))
        or not profile.is_dir()
        or not state.is_file()
    ):
        raise ValueError("Expected the original local profile and fixture state")
    data = json.loads(descriptor.read_text(encoding="utf-8"))
    url = data.get("url") if isinstance(data, dict) else None
    match = (
        re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})/", url)
        if isinstance(url, str)
        else None
    )
    if not match or int(match[1]) > 65535:
        raise ValueError("Invalid original fixture address")
    return run, int(match[1])


@contextmanager
def serve_fixture(run: Path, port: int):
    pairing_id = secrets.token_hex(16)
    server = subprocess.Popen(
        [
            sys.executable,
            ROOT / "fixtures/smoke-app/server.py",
            "--state",
            run / "trial.sqlite",
            "--port",
            str(port),
            "--pairing-id",
            pairing_id,
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(server.stdout, selectors.EVENT_READ)
            if not selector.select(timeout=8):
                raise ValueError("Fixture start timed out")
            url = server.stdout.readline(128).decode("ascii").strip()
        if not re.fullmatch(r"http://127\.0\.0\.1:[1-9][0-9]{0,4}/", url):
            raise ValueError("Fixture could not bind its loopback address")
        if port and url != f"http://127.0.0.1:{port}/":
            raise ValueError("Fixture did not restore its original address")
        # Publish only after a successful bind. A busy port leaves the old record alone.
        with tempfile.NamedTemporaryFile(
            mode="w", dir=run, delete=False, encoding="utf-8"
        ) as f:
            json.dump({"url": url, "pairingId": pairing_id}, f)
        Path(f.name).replace(run / "fixture.json")
        yield server, url
    finally:
        if server.poll() is None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)
        server.stdout.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--resume",
        metavar="RUN",
        help="Serve the same trial without opening or altering Chrome.",
    )
    args = parser.parse_args()
    scratch = ROOT / ".local"
    scratch.mkdir(mode=0o700, exist_ok=True)
    if scratch.resolve() != scratch:
        raise ValueError("Expected a workspace-local pairing directory")
    if args.resume:
        run, port = restore_run(scratch, args.resume)
    else:
        if not CHROME.is_file():
            raise ValueError("The macOS Google Chrome application is required")
        run = Path(tempfile.mkdtemp(prefix="pairing-", dir=scratch))
        port = 0
        subprocess.run(
            [
                sys.executable,
                ROOT / "fixtures/resetters/reset.py",
                "--state",
                run / "trial.sqlite",
                "--task",
                "dashboard_lookup",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        (run / "chrome-data").mkdir(mode=0o700)

    def stop(_signum, _frame):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    try:
        with serve_fixture(run, port) as (server, url):
            print(f"Run identifier: {run.name}\nFixture: {url}", flush=True)
            if args.resume:
                # The original window and extension installation belong to the operator.
                server.wait()
                return
            browser = subprocess.Popen(
                [
                    CHROME,
                    f"--user-data-dir={run / 'chrome-data'}",
                    "--profile-directory=Default",
                    "--no-first-run",
                    "--no-default-browser-check",
                    "--disable-sync",
                    url + "queue",
                    url,
                    STORE,
                ],
                start_new_session=True,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            print(
                "Share only Case dashboard in the connection chooser. Ctrl-C stops the fixture.",
                flush=True,
            )
            browser.wait()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"Could not start the fixture: {error}")
