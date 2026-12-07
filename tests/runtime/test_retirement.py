"""Actual process death, inherited driver ownership and bounded scratch cleanup."""

import asyncio
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest

from packages.companion.ipc import ControlClient, PROJECT
from packages.companion.scratch import prepare, recover, scratch_root
from packages.companion.security import lock_fd, setup


class RetirementTests(unittest.IsolatedAsyncioTestCase):
    async def test_owned_driver_retires_and_scratch_is_recovered_after_kill(self):
        with tempfile.TemporaryDirectory(prefix="cc-rt-", dir="/tmp") as tmp:
            state = Path(tmp)
            setup(state)
            client = ControlClient(state)
            key = (state / "identity/replay.key").read_bytes()
            root = scratch_root(key)
            child = None

            async def start(*args):
                nonlocal child
                child = await asyncio.create_subprocess_exec(
                    PROJECT / "companion",
                    "--state-dir",
                    state,
                    "broker",
                    *args,
                    env={k: os.environ[k] for k in ("PATH", "HOME")},
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                async with asyncio.timeout(20):
                    while child.returncode is None:
                        try:
                            status = await client.control("status", {})
                            self.assertTrue(status["ok"])
                            return
                        except (ConnectionError, FileNotFoundError):
                            await asyncio.sleep(0.08)
                    self.fail("Broker failed to start")

            try:
                await start("--fixture", "dashboard_lookup")
                self.assertTrue((root / ".owned").exists())
                self.assertEqual(len(list(root.glob("cc-app-*"))), 1)
                # Hold the test-owned bridge at a known live point even after
                # the broker dies. A replacement must still lose the OS lock.
                found = subprocess.check_output(
                    ["/usr/bin/pgrep", "-P", str(child.pid), "-x", "node"]
                ).splitlines()
                self.assertEqual(len(found), 1)
                driver_pid = int(found[0])
                os.kill(driver_pid, signal.SIGSTOP)
                try:
                    child.kill()
                    await child.wait()
                    try:
                        unwanted = lock_fd(state, "owner.lock", blocking=False)
                    except BlockingIOError:
                        pass
                    else:
                        os.close(unwanted)
                        self.fail(
                            "Surviving driver failed to retain exclusive ownership"
                        )
                finally:
                    os.kill(driver_pid, signal.SIGCONT)
                # The driver shares the kernel lock. Wait for its EOF retirement
                # before starting the replacement, without forcing termination.
                async with asyncio.timeout(15):
                    while True:
                        try:
                            fd = lock_fd(state, "owner.lock", blocking=False)
                            os.close(fd)
                            break
                        except BlockingIOError:
                            await asyncio.sleep(0.05)
                await start()
                self.assertFalse(root.exists())
                self.assertTrue((await client.control("shutdown", {}))["ok"])
                self.assertEqual(await asyncio.wait_for(child.wait(), 5), 0)
            finally:
                if child and child.returncode is None:
                    child.terminate()
                    await asyncio.wait_for(child.wait(), 10)

    def test_recovery_refuses_foreign_contents_and_replaced_directory(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            root = Path(tmp) / "scratch"
            key = os.urandom(32)
            prepare(root, key)
            unrelated = root / "personal-note"
            unrelated.write_text("preserve")
            with self.assertRaises(ValueError):
                recover(root, key)
            self.assertEqual(unrelated.read_text(), "preserve")
            unrelated.unlink()
            (root / ".owned").write_bytes(os.urandom(32))
            with self.assertRaises(ValueError):
                recover(root, key)
            self.assertTrue(root.exists())
