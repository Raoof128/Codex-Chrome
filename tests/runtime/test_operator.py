"""Exercise the shipped operator console with a real terminal and five-second lease."""

import asyncio
import json
import os
from pathlib import Path
import pty
import select
import tempfile
import time
import unittest

from packages.companion.ipc import ControlClient, ExecutorClient, PROJECT
from packages.companion.security import setup


def read_prompt(fd):
    buffer = b""
    deadline = time.monotonic() + 8
    while b"companion> " not in buffer:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([fd], [], [], remaining)[0]:
            raise TimeoutError("Console did not present a prompt")
        buffer += os.read(fd, 8192)
    return buffer


class OperatorTest(unittest.IsolatedAsyncioTestCase):
    async def test_console_renews_lease_and_stops_on_terminal_eof(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            state = Path(tmp)
            setup(state)
            launcher = [PROJECT / "companion", "--state-dir", state]
            client = ControlClient(state)
            proc = await asyncio.create_subprocess_exec(
                *launcher,
                "broker",
                "--fixture",
                "dashboard_lookup",
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            console = master = slave = None
            try:
                async with asyncio.timeout(15):
                    while not (state / "executor.sock").is_socket():
                        self.assertIsNone(proc.returncode)
                        await asyncio.sleep(0.05)
                executor = ExecutorClient(state, state / "identity/terminal.pem")
                result = await executor.request(
                    json.dumps(
                        {
                            "protocolVersion": "0.1",
                            "method": "task.create",
                            "requestId": "console-task",
                            "params": {"goal": "Check trusted terminal for fixture"},
                        }
                    ).encode()
                )
                task = result["result"]["taskId"]
                master, slave = pty.openpty()
                console = await asyncio.create_subprocess_exec(
                    *launcher,
                    "control",
                    stdin=slave,
                    stdout=slave,
                    stderr=slave,
                    start_new_session=True,
                )
                os.close(slave)
                slave = None
                await asyncio.to_thread(read_prompt, master)
                for line in (f"bind {task}", "enable"):
                    os.write(master, (line + "\n").encode())
                    self.assertIn(
                        b'"ok": true', await asyncio.to_thread(read_prompt, master)
                    )
                await asyncio.sleep(5.3)
                self.assertTrue((await client.control("status", {}))["latchEnabled"])
                os.write(master, b"\x04")
                self.assertEqual(await asyncio.wait_for(console.wait(), 4), 0)
                self.assertFalse((await client.control("status", {}))["latchEnabled"])
            finally:
                if console and console.returncode is None:
                    console.terminate()
                    await console.wait()
                for fd in (master, slave):
                    if fd is not None:
                        os.close(fd)
                if proc.returncode is None:
                    proc.terminate()
                await asyncio.wait_for(proc.wait(), 10)
