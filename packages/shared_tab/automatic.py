"""Local, opt-in routing between an installed Chrome profile and MCP chats.

The profile publishes a private Unix socket only while automatic access is on.
The installation key authenticates both ends. Like the host itself it must be
protected by the local user account, not stored in a project or a command line.
"""

import asyncio
import contextlib
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys
from typing import Any

from .commands import REVIEW
from .wire import MAX_FRAME, WireError, encode, receive, send

IO_ERRORS = (OSError, EOFError, TimeoutError, WireError)
OFFLINE = "Open Chrome and enable automatic access in Codex Shared Tab, or use tab_share with manual enabled."
AMBIGUOUS = "Multiple Chrome profiles are connected. Use tab_browsers and tab_select_browser or share manually."
LOST = "Chrome disconnected. Check the outcome before requesting another action."
MAX_CLIENTS = 16


def installation_key(bundle: Path, checkout: Path | None = None) -> bytes:
    record = bundle / "installation.json"
    for path, kind in ((bundle, stat.S_ISDIR), (record, stat.S_ISREG)):
        info = path.lstat()
        if (
            not kind(info.st_mode)
            or info.st_uid != os.getuid()
            or info.st_mode & 0o077
            or (path == record and info.st_size > 16384)
        ):
            raise WireError("Unsafe Chrome installation.")
    try:
        data = json.loads(record.read_bytes())
        if checkout and data["checkout"] != str(checkout.resolve()):
            raise WireError("Chrome belongs to a different checkout.")
        key = data["autoKey"]
        if isinstance(key, str) and re.fullmatch("[a-f0-9]{64}", key):
            return bytes.fromhex(key)
    except (ValueError, TypeError, KeyError, RecursionError):
        pass
    raise WireError("Run shared-tab-setup to update the Chrome installation.")


def prefix(key: bytes) -> str:
    return "a-" + hashlib.sha256(key).hexdigest()[:16] + "-"


def proof(key: bytes, role: str, nonce: object) -> str:
    if not isinstance(nonce, str) or not re.fullmatch("[a-f0-9]{64}", nonce):
        raise WireError("Invalid handshake.")
    return hmac.digest(key, (role + nonce).encode("ascii"), "sha256").hex()


def authentic(message: dict, role: str, expected: str) -> bool:
    value = message.get(role)
    return (
        set(message) == {role}
        and isinstance(value, str)
        and value.isascii()
        and hmac.compare_digest(value, expected)
    )


async def serve(
    reader: asyncio.StreamReader, out: asyncio.StreamWriter, directory: Path
) -> None:
    """Multiplex channels using host-assigned identifiers, never client tab IDs."""
    key = installation_key(Path(sys.argv[0]).resolve().parent)
    path = directory / (prefix(key) + secrets.token_hex(12))
    clients: dict[str, asyncio.StreamWriter] = {}
    tasks: set[asyncio.Task] = set()

    async def handle(source: asyncio.StreamReader, peer: asyncio.StreamWriter) -> None:
        channel = secrets.token_hex(16)
        dispatched = False
        try:
            async with asyncio.timeout(3):
                nonce = secrets.token_hex(32)
                await send(peer, {"challenge": nonce})
                answer = await receive(source)
                if not authentic(answer, "client", proof(key, "client", nonce)):
                    return
                await send(peer, {"host": proof(key, "host", nonce)})
            clients[channel] = peer
            while True:
                frame = await receive(source)
                if frame.get("type") != "command" or "channel" in frame:
                    return
                dispatched = True
                await send(out, {**frame, "channel": channel})
        except IO_ERRORS:
            pass
        finally:
            peer.close()
            # Discovery authenticates without opening a chat in the extension.
            if clients.pop(channel, None) and dispatched:
                with contextlib.suppress(*IO_ERRORS):
                    await send(out, {"type": "ended", "channel": channel})

    def accept(source: asyncio.StreamReader, peer: asyncio.StreamWriter) -> None:
        if len(tasks) >= MAX_CLIENTS:
            peer.close()
            return
        task = asyncio.create_task(handle(source, peer))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    # A unique name avoids unlinking a different profile's live listener.
    server = await asyncio.start_unix_server(
        accept, str(path), limit=MAX_FRAME, start_serving=False
    )
    async with server:
        try:
            path.chmod(0o600)
            await server.start_serving()
            await send(
                out,
                {
                    "type": "ready",
                    "browser": hashlib.sha256(path.name.encode()).hexdigest()[:16],
                },
            )
            while True:
                frame = await receive(reader)
                channel = frame.pop("channel", None)
                if not isinstance(channel, str) or frame.get("type") not in (
                    "result",
                    "stop",
                ):
                    raise WireError("Unexpected Chrome message.")
                peer = clients.get(channel)
                if not peer:
                    continue  # Late completion after cancellation.
                if frame["type"] == "stop":
                    peer.close()
                else:
                    try:
                        await send(peer, frame)
                    except IO_ERRORS:
                        peer.close()
        finally:
            server.close()
            for task in list(tasks):
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)


class AutomaticClient:
    def __init__(self) -> None:
        self.peer: asyncio.StreamWriter | None = None
        self.source: asyncio.StreamReader | None = None
        self.browser: str | None = None

    @property
    def connected(self) -> bool:
        return bool(
            self.peer
            and self.source
            and not self.source.at_eof()
            and not self.peer.is_closing()
        )

    def close(self) -> None:
        if self.peer:
            self.peer.close()
        self.peer = self.source = None

    async def connect(
        self,
        directory: Path,
        *,
        discover: bool = False,
        choice: str | None = None,
        explicit_selection: bool = False,
    ) -> bool | list[str]:
        if self.connected and not discover and choice is None:
            return True
        bundle = (
            Path.home()
            / "Library/Application Support/Google/Chrome/NativeMessagingHosts/Codex Shared Tab"
        )
        try:
            key = installation_key(bundle, Path(__file__).resolve().parents[2])
        except IO_ERRORS:
            return [] if discover else False
        # A killed process may leave an inert socket. Ignore refused connections
        # but never choose arbitrarily between two authenticated live profiles.
        candidates = sorted(directory.glob(prefix(key) + "*"))
        authenticated = []
        try:
            for path in candidates:
                browser = hashlib.sha256(path.name.encode()).hexdigest()[:16]
                # A pinned panel should not open channels in other profiles.
                if choice is not None and browser != choice:
                    continue
                peer = None
                try:
                    info = path.lstat()
                    if (
                        not stat.S_ISSOCK(info.st_mode)
                        or info.st_uid != os.getuid()
                        or info.st_mode & 0o077
                    ):
                        continue
                    async with asyncio.timeout(2):
                        source, peer = await asyncio.open_unix_connection(
                            str(path), limit=MAX_FRAME
                        )
                        nonce = (await receive(source)).get("challenge")
                        await send(peer, {"client": proof(key, "client", nonce)})
                        if not authentic(
                            await receive(source), "host", proof(key, "host", nonce)
                        ):
                            raise WireError("Invalid host response.")
                    authenticated.append((source, peer, browser))
                    peer = None
                except (FileNotFoundError, ConnectionRefusedError):
                    continue
                except IO_ERRORS as error:
                    raise WireError(
                        "The installed Chrome host did not respond safely."
                    ) from error
                finally:
                    if peer:
                        peer.close()
            if discover:
                return [browser for _, _, browser in authenticated]
            if choice is not None and not authenticated:
                # A stale selection leaves the previous channel intact. A lost
                # task binding instead requires the reconnect guidance below.
                if explicit_selection:
                    return False
                if os.getenv("CODEX_CHROME_PROFILE"):
                    raise WireError(
                        "Panel browser disconnected. Start a new task in that profile."
                    )
                raise WireError(
                    "That browser disconnected. Use tab_browsers then tab_select_browser."
                )
            if len(authenticated) > 1:
                raise WireError(AMBIGUOUS)
            if not authenticated:
                return False
            self.close()
            self.source, self.peer, self.browser = authenticated.pop()
            return True
        finally:
            for _, peer, _ in authenticated:
                peer.close()

    async def execute(self, request: dict[str, Any]) -> dict[str, Any]:
        peer, source = self.peer, self.source
        if not peer or not source or not self.connected:
            raise WireError(LOST)
        command_id = secrets.token_hex(16)
        try:
            async with asyncio.timeout(90 if request["op"] in REVIEW else 15):
                # Attach host policy only after the closed tool schema passes.
                # Manual pairing uses a separate transport and never gets it.
                frame = {**request, "type": "command", "id": command_id}
                if os.getenv("CODEX_CHROME_YOLO") == "1":
                    frame["chromeYolo"] = True
                await send(peer, frame)
                result = await receive(source)
                return checked_result(result, command_id)
        except IO_ERRORS as error:
            self.close()
            raise WireError(LOST) from error


def checked_result(result: dict, expected: str) -> dict:
    if (
        result.get("type") != "result"
        or result.get("id") != expected
        or type(result.get("ok")) is not bool
    ):
        raise WireError("Unexpected Chrome response.")
    if result["ok"]:
        if (
            set(result) != {"type", "id", "ok", "data"}
            or type(result["data"]) is not dict
        ):
            raise WireError("Invalid Chrome result.")
        reply = {"ok": True, "data": result["data"]}
        if len(encode(reply)) > MAX_FRAME - 256:
            raise WireError("Chrome result exceeded the limit.")
        return reply
    error = result.get("error")
    if (
        set(result) != {"type", "id", "ok", "error"}
        or not isinstance(error, str)
        or not 0 < len(error) <= 240
        or not error.isprintable()
    ):
        raise WireError("Invalid Chrome error.")
    return {"ok": False, "error": error}
