"""One bounded request per mutually authenticated local connection."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys

from .security import checked, client_context, lock_fd

PROJECT = Path(__file__).resolve().parents[2]
REQUEST_LIMIT = 65_536
RESPONSE_LIMIT = 262_144


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate field in control response")
    return fields


def socket_path(state: Path, role: str) -> Path:
    path = state.absolute() / f"{role}.sock"
    if len(os.fsencode(path)) > 103:
        raise ValueError("Use a shorter state directory for the local socket")
    return path


async def read_frame(reader: asyncio.StreamReader, limit: int) -> bytes:
    (size,) = struct.unpack("!I", await reader.readexactly(4))
    if not 0 < size <= limit:
        raise ValueError("Invalid frame size")
    return await reader.readexactly(size)


async def write_frame(writer: asyncio.StreamWriter, data: bytes, limit: int) -> None:
    if not 0 < len(data) <= limit:
        raise ValueError("Invalid frame size")
    writer.write(struct.pack("!I", len(data)) + data)
    await writer.drain()


def _start_idle_broker(state: Path) -> subprocess.Popen | None:
    try:
        fd = lock_fd(state, "owner.lock", blocking=False)
    except BlockingIOError:
        return None
    os.close(fd)
    # Contending starters are harmless. Only the winner of the actual lifetime
    # lock may create a driver, recover journals or publish sockets.
    return subprocess.Popen(
        [
            sys.executable,
            "-B",
            "-E",
            "-s",
            "-m",
            "packages.companion.broker",
            "--state-dir",
            str(state),
        ],
        cwd=PROJECT,
        env={"PATH": os.defpath, "HOME": str(Path.home())},
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        close_fds=True,
    )


class LocalClient:
    def __init__(
        self, state_dir: Path, credential_file: Path, role: str, *, autostart: bool
    ):
        self.state = Path(state_dir).absolute()
        self.role = role
        self.path = socket_path(self.state, role)
        self.context = client_context(self.state, Path(credential_file))
        self.autostart = autostart
        self.child = None

    async def _connect(self):
        checked(self.path, stat.S_IFSOCK)
        return await asyncio.open_unix_connection(
            self.path,
            ssl=self.context,
            server_hostname="localhost",
            ssl_handshake_timeout=3,
        )

    async def request(self, raw: bytes) -> dict:
        async with asyncio.timeout(45):
            try:
                reader, writer = await self._connect()
            except (FileNotFoundError, ConnectionRefusedError):
                if not self.autostart:
                    raise
                self.child = _start_idle_broker(self.state)
                for attempt in range(60):
                    await asyncio.sleep(0.08)
                    try:
                        reader, writer = await self._connect()
                        break
                    except (FileNotFoundError, ConnectionRefusedError):
                        if self.child is None and attempt % 6 == 5:
                            self.child = _start_idle_broker(self.state)
                        continue
                else:
                    raise ConnectionError("Local broker unavailable")
            try:
                # Once written, a client never resends on transport failure.
                await write_frame(writer, raw, REQUEST_LIMIT)
                response = await read_frame(reader, RESPONSE_LIMIT)
                if self.role == "executor":
                    from packages.protocol import decode_json

                    result = decode_json(response)
                else:
                    result = json.loads(response, object_pairs_hook=_unique_fields)
                if not isinstance(result, dict):
                    raise ValueError("Invalid broker reply")
                return result
            except asyncio.IncompleteReadError as exc:
                raise ConnectionError("Local broker closed the connection") from exc
            finally:
                writer.close()
                with contextlib.suppress(OSError, TimeoutError):
                    await asyncio.wait_for(writer.wait_closed(), 2)


class ExecutorClient(LocalClient):
    def __init__(self, state_dir: Path, credential_file: Path):
        super().__init__(state_dir, credential_file, "executor", autostart=True)


class ControlClient(LocalClient):
    def __init__(self, state_dir: Path):
        super().__init__(
            state_dir, state_dir / "identity/control.pem", "control", autostart=False
        )

    async def control(self, command: str, params: dict) -> dict:
        return await self.request(
            json.dumps(
                {"command": command, "params": params}, separators=(",", ":")
            ).encode()
        )
