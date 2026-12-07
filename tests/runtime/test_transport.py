"""Regression checks for local enrollment, broker ownership, IPC and registration."""

from __future__ import annotations

import asyncio
import contextlib
import json
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest

from packages.companion.ipc import ControlClient, ExecutorClient, LocalClient
from packages.companion.registration import ROOT, register
from packages.companion.security import setup


def request(method, request_id, **params):
    return json.dumps(
        dict(protocolVersion="0.1", method=method, requestId=request_id, params=params)
    ).encode()


class InstallationTests(unittest.TestCase):
    def test_enrollment_is_private_stable_and_contains_no_signing_key(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            state = Path(tmp)
            setup(state)
            folder = state / "identity"
            before = {p.name: p.read_bytes() for p in folder.iterdir()}
            setup(state)
            self.assertEqual(before, {p.name: p.read_bytes() for p in folder.iterdir()})
            self.assertEqual(
                set(before),
                {
                    "ca.pem",
                    "replay.key",
                    "peers.json",
                    "terminal.pem",
                    "desktop.pem",
                    "control.pem",
                    "server.pem",
                },
            )
            self.assertNotIn(b"PRIVATE KEY", before["ca.pem"])
            self.assertTrue(
                all(stat.S_IMODE(p.stat().st_mode) == 0o600 for p in folder.iterdir())
            )
            self.assertEqual(len(json.loads(before["peers.json"])), 3)

    def test_unsafe_state_is_rejected_without_changing_modes_or_targets(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            root = Path(tmp)
            state = root / "state"
            state.mkdir(mode=0o755)
            state.chmod(0o755)
            with self.assertRaises(PermissionError):
                setup(state)
            self.assertFalse((state / "identity").exists())
            state.chmod(0o700)
            (root / "alias").symlink_to(state)
            with self.assertRaises(PermissionError):
                setup(root / "alias")

    def test_register_remove_preserves_existing_workspace_config(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            root = Path(tmp)
            state = root / "state"
            register(root, state)
            register(root, state)
            file = root / ".codex/config.toml"
            self.assertIn("--client", file.read_text())
            register(root, state, remove=True)
            self.assertFalse(file.exists())
            file.write_text("# private settings\n")
            for remove in (True, False):
                with self.assertRaises(ValueError):
                    register(root, state, remove=remove)
            self.assertEqual(file.read_text(), "# private settings\n")


class BrokerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory(dir="/tmp", prefix="cc-ipc-")
        self.state = Path(self.temp.name)
        setup(self.state)
        self.terminal = ExecutorClient(self.state, self.state / "identity/terminal.pem")
        self.desktop = ExecutorClient(self.state, self.state / "identity/desktop.pem")
        self.control = ControlClient(self.state)
        self.owner = None

    async def asyncTearDown(self):
        if self.owner and self.owner.poll() is None:
            with contextlib.suppress(OSError):
                await self.control.control("shutdown", {})
            try:
                await asyncio.to_thread(self.owner.wait, 5)
            except subprocess.TimeoutExpired:
                self.owner.kill()
                await asyncio.to_thread(self.owner.wait, 5)
        self.temp.cleanup()

    async def create(self):
        raw = request("task.create", "once", goal="Private synthetic goal")
        try:
            reply = await self.terminal.request(raw)
            return raw, reply
        finally:
            self.owner = self.terminal.child

    async def test_auto_start_replay_stable_after_restart_and_scope(self):
        raw, first = await self.create()
        task = first["result"]["taskId"]
        self.assertEqual(
            (await self.control.control("status", {}))["latchEnabled"], False
        )
        self.assertEqual(
            (await self.control.control("bind", {"taskId": task}))["ok"], False
        )
        self.assertEqual(
            (
                await self.desktop.request(
                    request("task.continuation", "peek", taskId=task)
                )
            )["error"]["code"],
            "CALLER_SCOPE_MISMATCH",
        )
        self.assertEqual(
            stat.S_IMODE((self.state / "executor.sock").stat().st_mode), 0o600
        )
        self.assertTrue((await self.control.control("shutdown", {}))["ok"])
        self.assertEqual(await asyncio.to_thread(self.owner.wait, 5), 0)
        self.assertEqual((await self.create())[1], first)
        self.assertEqual(
            (
                await self.terminal.request(
                    request("task.create", "once", goal="different")
                )
            )["error"]["code"],
            "REQUEST_ID_CONFLICT",
        )

    async def test_only_one_owner_can_publish_or_recover(self):
        _, first = await self.create()
        before = (self.state / "executor.sock").stat().st_ino
        contender = await asyncio.create_subprocess_exec(
            ROOT / "companion",
            "--state-dir",
            self.state,
            "broker",
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        self.assertEqual(await asyncio.wait_for(contender.wait(), 5), 2)
        self.assertEqual(before, (self.state / "executor.sock").stat().st_ino)
        same = await self.terminal.request(
            request("task.create", "once", goal="Private synthetic goal")
        )
        self.assertEqual(same, first)

    async def test_executor_and_control_credentials_are_role_bound(self):
        await self.create()
        for role, name, data in (
            ("control", "terminal", b'{"command":"enable","params":{}}'),
            ("executor", "control", request("task.create", "bad-role", goal="Example")),
        ):
            client = LocalClient(
                self.state,
                self.state / "identity" / f"{name}.pem",
                role,
                autostart=False,
            )
            with self.assertRaises(ConnectionError):
                await client.request(data)
        self.assertFalse((await self.control.control("status", {}))["latchEnabled"])

    async def test_malformed_frame_and_nonfixture_profile_leave_broker_available(self):
        await self.create()
        with self.assertRaises(ConnectionError):
            await self.terminal.request(b"not json")
        unsupported = request(
            "task.create", "private", goal="Example", requestedProfileId="personal"
        )
        self.assertEqual(
            (await self.terminal.request(unsupported))["error"]["code"],
            "UNSUPPORTED_CAPABILITY",
        )
        self.assertTrue((await self.control.control("status", {}))["ok"])
