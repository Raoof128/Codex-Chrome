"""Sole owner of the fixture driver, journal and trusted control endpoint."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import hashlib
import json
import os
from pathlib import Path
import signal
import stat
import sys

from packages.protocol import decode_json

from .ipc import REQUEST_LIMIT, RESPONSE_LIMIT, read_frame, socket_path, write_frame
from .scratch import prepare, recover, scratch_root
from .security import CLIENTS, DEFAULT_STATE, checked, identity, lock_fd, server_context

FAMILIES = ("dashboard_lookup", "structured_record_update", "semantic_ui_regression")
CONTROL = {
    "bind",
    "enable",
    "heartbeat",
    "stop",
    "status",
    "approve",
    "transfer",
    "resolve",
    "review",
    "reconcile",
    "dismiss",
}


async def serve(state: Path, fixture: str | None, variant: int) -> None:
    from .engine import Engine

    os.umask(0o077)
    state = state.absolute()
    folder = identity(state)
    context = server_context(state)
    peers = json.loads(checked(folder / "peers.json").read_bytes())
    key = checked(folder / "replay.key").read_bytes()
    owner = lock_fd(state, "owner.lock", blocking=False)
    stopped = asyncio.Event()
    engine = browser = None
    scratch = scratch_root(key)
    managed_scratch = False
    servers, sockets = [], []
    connections = {"executor": set(), "control": set()}
    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, stopped.set)
    loop.add_signal_handler(signal.SIGINT, stopped.set)

    async def handle(role, reader, writer):
        task = asyncio.current_task()
        active = connections[role]
        active.add(task)
        try:
            if len(active) > (32 if role == "executor" else 8):
                return
            cert = writer.get_extra_info("ssl_object").getpeercert(binary_form=True)
            peer = peers.get(hashlib.sha256(cert).hexdigest(), {})
            if peer.get("role") != role:
                return
            raw = await asyncio.wait_for(read_frame(reader, REQUEST_LIMIT), 3)
            if stopped.is_set():
                return
            if role == "executor":
                reply = await engine.handle(peer["principal"], raw)
            else:
                msg = decode_json(raw)
                if (
                    not isinstance(msg, dict)
                    or set(msg) != {"command", "params"}
                    or not isinstance(msg["command"], str)
                    or not isinstance(msg["params"], dict)
                ):
                    raise ValueError("Invalid control message")
                command, params = msg["command"], msg["params"]
                if command == "shutdown" and not params:
                    stopped.set()
                    await engine.control("stop", {})
                    reply = {"ok": True, "shuttingDown": True}
                elif command == "transfer" and params.get("principalId") not in CLIENTS:
                    reply = {"ok": False, "error": "Unknown enrolled recipient"}
                elif command in CONTROL:
                    try:
                        reply = {"ok": True, **await engine.control(command, params)}
                    except ValueError:
                        reply = {
                            "ok": False,
                            "error": "Control refused for the current task, scope or state",
                        }
                else:
                    reply = {"ok": False, "error": "Unknown control command"}
            encoded = json.dumps(reply, allow_nan=False, separators=(",", ":")).encode()
            await asyncio.wait_for(write_frame(writer, encoded, RESPONSE_LIMIT), 3)
        except (
            ConnectionError,
            ValueError,
            OSError,
            TimeoutError,
            asyncio.IncompleteReadError,
            RecursionError,
        ):
            pass
        except Exception:
            # Payloads and exception strings can contain page data.
            print("Broker request failed internally.", file=sys.stderr, flush=True)
        finally:
            writer.close()
            with contextlib.suppress(OSError, TimeoutError):
                await asyncio.wait_for(writer.wait_closed(), 2)
            active.discard(task)

    try:
        paths = {role: socket_path(state, role) for role in ("control", "executor")}
        for path in paths.values():
            if os.path.lexists(path):
                checked(path, stat.S_IFSOCK).unlink()
        # Reclamation occurs only after proving the old broker and driver have
        # released the same lifetime lock, including on a metadata-only restart.
        recover(scratch, key)
        if fixture:
            from .browser import BrowserFixture

            if not os.environ.get("COMPANION_FIXTURE_TMPDIR"):
                prepare(scratch, key)
                managed_scratch = True
            browser = await BrowserFixture.open(
                fixture,
                variant,
                owner_lock_fd=owner,
                scratch_parent=scratch if managed_scratch else None,
            )
        engine = Engine(state, key, browser)
        for role, path in paths.items():

            def accept(reader, writer, role=role):
                return handle(role, reader, writer)

            server = await asyncio.start_unix_server(
                accept,
                path,
                ssl=context,
                ssl_handshake_timeout=3,
                ssl_shutdown_timeout=2,
            )
            servers.append(server)
            sockets.append(path)
            path.chmod(0o600)
        await stopped.wait()
    finally:
        for server in servers:
            server.close()
        if engine:
            await engine.control("stop", {})
        # Disarm the executor first. Let already admitted requests record
        # their outcomes before releasing the database or driver.
        accepted_tasks = connections["executor"] | connections["control"]
        if accepted_tasks:
            _, pending = await asyncio.wait(accepted_tasks, timeout=35)
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        if engine:
            await engine.close()
        elif browser:
            await browser.close()
        if managed_scratch:
            recover(scratch, key)
        for server in servers:
            await server.wait_closed()
        for path in sockets:
            with contextlib.suppress(FileNotFoundError):
                checked(path, stat.S_IFSOCK).unlink()
        # Closing our descriptor leaves the inherited driver lock intact
        # if cleanup failed or the broker was killed.
        os.close(owner)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--fixture", choices=FAMILIES)
    parser.add_argument("--variant", type=int, choices=range(1, 5), default=1)
    args = parser.parse_args(argv)
    try:
        asyncio.run(serve(args.state_dir, args.fixture, args.variant))
    except BlockingIOError:
        print(
            "Another broker or retiring driver owns this installation.", file=sys.stderr
        )
        return 2
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"Broker could not start ({type(exc).__name__}).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
