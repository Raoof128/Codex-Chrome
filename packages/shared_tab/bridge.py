"""Route Chrome requests over an automatic channel or one manual toolbar grant."""

import argparse
import asyncio
import contextlib
from dataclasses import dataclass
import errno
import hashlib
import os
from pathlib import Path
import re
import secrets
import signal
import socket
import stat
import sys
import time
from typing import Any

from . import automatic, commands
from .wire import (
    CODE,
    EXTENSION_ORIGIN,
    MAX_FRAME,
    WireError,
    decode,
    encode,
    is_origin,
    receive,
    send,
    valid_fill,
    valid_id,
    valid_text,
)

PAIR_SECONDS = 300
FINISH_SECONDS = 5
IO_ERRORS = (OSError, EOFError, TimeoutError, WireError)
LOST = "Sharing ended. If you approved a change, check the tab before requesting another action."


def rendezvous_dir() -> Path:
    # A short path is required on macOS, where sockaddr_un.sun_path is 104 bytes.
    directory = Path("/tmp") / f"codex-chrome-share-{os.getuid()}"
    directory.mkdir(mode=0o700, exist_ok=True)
    info = directory.lstat()
    if (
        not stat.S_ISDIR(info.st_mode)
        or info.st_uid != os.getuid()
        or info.st_mode & 0o077
    ):
        raise WireError("Private Chrome pairing directory is unavailable.")
    return directory


@dataclass
class Offer:
    code: str
    listener: socket.socket
    path: Path
    inode: int

    def close(self) -> None:
        self.listener.close()
        # Only unlink the socket we created, even during concurrent teardown.
        with contextlib.suppress(OSError):
            if self.path.lstat().st_ino == self.inode:
                self.path.unlink()


def pairing_address(pair: dict[str, Any]) -> str:
    """Keep recovery sockets out of the public list of eight-digit offers."""
    if not is_origin(pair.get("origin")):
        raise WireError("Invalid pairing origin.")
    keys = {"type", "origin"}
    token = pair.get("resumeKey")
    if "resumeKey" in pair:
        if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{32}", token):
            raise WireError("Invalid recovery key.")
        keys.add("resumeKey")
    if pair.get("type") == "resume" and token and set(pair) == keys:
        return "r-" + hashlib.sha256(token.encode("ascii")).hexdigest()[:32]
    code = pair.get("code")
    if (
        set(pair) != keys | {"code"}
        or pair.get("type") != "pair"
        or not isinstance(code, str)
        or not CODE.fullmatch(code)
    ):
        raise WireError("Invalid pairing request.")
    return code


def new_offer(recovery_address: str | None = None) -> Offer:
    directory = rendezvous_dir()
    for _ in range(16):
        code = recovery_address or f"{secrets.randbelow(100_000_000):08d}"
        path = directory / code
        listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            # bind() fails on a collision. Passing a path to start_unix_server
            # instead could unlink another live chat's listening socket.
            listener.bind(str(path))
        except OSError as exc:
            listener.close()
            if exc.errno == errno.EADDRINUSE and not recovery_address:
                continue
            raise
        offer = Offer(code, listener, path, path.lstat().st_ino)
        try:
            path.chmod(0o600)
            listener.setblocking(False)
            listener.listen(1)
            return offer
        except OSError:
            offer.close()
            raise
    raise WireError("Could not reserve a pairing code. Request a new code.")


class Session:
    def __init__(self) -> None:
        self.auto = automatic.AutomaticClient()
        self.offer: Offer | None = None
        self.monitor: asyncio.Task | None = None
        self.peer: asyncio.StreamWriter | None = None
        self.origin: str | None = None
        self.pending: tuple[str, asyncio.Future] | None = None

    def status(self, show_code: bool = False) -> dict[str, str]:
        if self.peer:
            return {"state": "paired", "origin": self.origin}
        if self.offer and self.origin:
            return {"state": "reconnecting", "origin": self.origin}
        if self.offer:
            status = {"state": "waiting"}
            if show_code:
                status.update(
                    code=self.offer.code,
                    message="On the intended HTTPS tab, press Command+Shift+Y on Mac if only this chat is waiting. Otherwise open Codex Shared Tab and select the matching code. Expires in five minutes.",
                )
            return status
        return {"state": "idle"}

    def start(self) -> dict[str, str]:
        if not self.offer and not self.peer:
            self.offer = new_offer()
            self.monitor = asyncio.create_task(self.watch(self.offer))
        return self.status(show_code=True)

    def stop(self) -> None:
        self.auto.close()
        self.auto.browser = None
        if self.monitor and self.monitor is not asyncio.current_task():
            self.monitor.cancel()
        self.monitor = None
        if self.offer:
            self.offer.close()
            self.offer = None
        if self.peer:
            self.peer.close()
            self.peer = None
        self.origin = None
        if self.pending:
            _, future = self.pending
            if not future.done():
                future.set_result({"ok": False, "error": LOST})
            self.pending = None

    async def finish(self, close_tabs: bool) -> dict[str, int]:
        """Tell Chrome that the task ended normally, before access is revoked.

        The caller always stops the session afterwards. An older extension, a
        slow reply or a lost connection only loses the tidy-up.
        """
        if not self.auto.connected:
            return {}
        request: dict[str, Any] = {"op": "finish", "closeTabs": close_tabs}
        if os.getenv("CODEX_CHROME_PROFILE"):
            request["quiet"] = True  # The side panel announces its own tasks.
        try:
            async with asyncio.timeout(FINISH_SECONDS):
                reply = await self.auto.execute(request)
        except IO_ERRORS:
            return {}
        data = reply.get("data", {})
        return {
            key: data[key]
            for key in ("closedTabs", "openTabs")
            if type(data.get(key)) is int and data[key] >= 0
        }

    async def watch(self, offer: Offer, recovery: dict | None = None) -> None:
        writer = None
        loop = asyncio.get_running_loop()
        try:
            async with asyncio.timeout(5 if recovery else PAIR_SECONDS):
                while self.offer is offer:
                    client, _ = await loop.sock_accept(offer.listener)
                    try:
                        reader, writer = await asyncio.open_unix_connection(
                            sock=client, limit=MAX_FRAME
                        )
                        pair = await asyncio.wait_for(receive(reader), timeout=5)
                        if pairing_address(pair) != offer.code or (
                            recovery and pair != recovery
                        ):
                            raise WireError("Invalid pairing request.")
                        break
                    except IO_ERRORS:
                        if writer:
                            writer.close()
                        client.close()
                        writer = None
            # No await between checking ownership and consuming the one-use code.
            if self.offer is not offer:
                return
            offer.close()
            self.offer = None
            self.peer = writer
            self.origin = pair["origin"]
            await send(writer, {"type": "paired"})
            while True:
                try:
                    result = await receive(reader)
                except (EOFError, ConnectionError):
                    # Only an interrupted idle transport can resume. Stop,
                    # malformed messages and interrupted commands stay final.
                    if (
                        not self.pending
                        and self.monitor is asyncio.current_task()
                        and "resumeKey" in pair
                    ):
                        resume = {
                            "type": "resume",
                            "origin": self.origin,
                            "resumeKey": pair["resumeKey"],
                        }
                        self.offer = new_offer(pairing_address(resume))
                        self.peer = None
                        self.monitor = asyncio.create_task(
                            self.watch(self.offer, resume)
                        )
                    return
                if result == {"type": "stop"}:
                    return
                if not self.pending or self.pending[1].done():
                    raise WireError("Unexpected Chrome response.")
                expected, future = self.pending
                reply = automatic.checked_result(result, expected)
                self.pending = None
                future.set_result(reply)
        except IO_ERRORS:
            pass
        finally:
            # A new offer may already exist after an explicit Stop and Start.
            if self.monitor is asyncio.current_task():
                self.stop()
            if writer:
                writer.close()

    async def action(self, request: dict[str, Any]) -> dict[str, Any]:
        op = request.get("op")
        scoped = ("read_region", "read_messages", "scroll_region", "find", "wait")
        manage = (
            "list",
            "group",
            "select",
            "open",
            "navigate",
            "back",
            "forward",
            "reload",
            "close",
        )
        if op not in (
            "start",
            "status",
            "read",
            "scroll",
            "click",
            "fill",
            "regions",
            "diagnose",
            "select_option",
            "screenshot",
            "performance",
            "tables",
            *commands.OPTIONS,
            *manage,
            *scoped,
        ):
            raise WireError("Unknown tab operation.")
        keys = {"id", "op"}
        if op in commands.OPTIONS:
            commands.validate(request)
            keys.update(request)
        if op in ("browsers", "switch_browser", "select_browser"):
            if op != "browsers" and (self.peer or self.offer):
                raise WireError("Stop the manual share first.")
            pinned = os.getenv("CODEX_CHROME_PROFILE")
            if (
                pinned
                and op != "browsers"
                and (
                    op == "switch_browser"
                    or pinned == "manual"
                    or request.get("browser") != pinned
                )
            ):
                raise WireError(
                    "Start a new panel task in the intended Chrome profile."
                )
            if op == "select_browser":
                # connect filters by ID before opening a socket. A fresh handshake
                # with that profile suffices, even when a list was never requested.
                choice = request["browser"]
            else:
                browsers = (
                    []
                    if pinned == "manual"
                    else await self.auto.connect(
                        rendezvous_dir(), discover=True, choice=pinned
                    )
                )
                current = self.auto.browser if self.auto.connected else None
                if op == "browsers":
                    return {
                        "ok": True,
                        "data": {"browsers": browsers, "current": current},
                    }
                other = [b for b in browsers if b != current]
                if len(other) != 1:
                    raise WireError(
                        "Choose a browser with tab_browsers and tab_select_browser."
                    )
                choice = other[0]
            if not await self.auto.connect(
                rendezvous_dir(),
                choice=choice,
                explicit_selection=op == "select_browser",
            ):
                raise WireError("Choose a connected browser from tab_browsers.")
            return {"ok": True, "data": {"browser": choice, "state": "connected"}}
        if op == "start" and "manual" in request:
            keys.add("manual")
            if type(request["manual"]) is not bool:
                raise WireError("Invalid pairing mode.")
        if op == "list" and "origin" in request:
            keys.add("origin")
            if not is_origin(request["origin"]):
                raise WireError("Use an HTTPS origin without a path.")
        if op == "select":
            keys.add("tab")
            if not valid_id(request.get("tab")):
                raise WireError("Use a tab reference from tab_list.")
        if op in ("open", "navigate"):
            keys.add("url")
            url = request.get("url")
            if (
                not valid_text(url, 4096)
                or not url.startswith("https://")
                or " " in url
                or "\\" in url
                or not is_origin("https://" + re.split("[/?#]", url[8:], maxsplit=1)[0])
            ):
                raise WireError("Use a valid HTTPS URL without credentials.")
        if op == "select_option":
            keys.add("option")
            if not valid_text(request.get("option"), 140):
                raise WireError("Choose an exact option label.")
        if op in scoped or (op == "text" and "region" in request):
            keys.add("region")
            region = request.get("region")
            if not isinstance(region, str) or not re.fullmatch(
                r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}",
                region,
            ):
                raise WireError("Choose a pane from tab_regions.")
        read_query = op == "read" and "query" in request
        if op == "find" or read_query:
            keys.add("query")
            query = request.get("query")
            if not valid_text(query, 80) or not query.strip():
                raise WireError("Use 1 to 80 printable characters for a tab search.")
        if (op == "wait" or read_query) and "timeoutMs" in request:
            keys.add("timeoutMs")
            timeout = request["timeoutMs"]
            if type(timeout) is not int or not 250 <= timeout <= 5000:
                raise WireError("Use a deadline from 250 to 5000 milliseconds.")
            # The literal predicate is specific to a bounded page query. A
            # missing flag retains the exact-control wait used after actions.
            if read_query and request.get("literalWait") is True:
                keys.add("literalWait")
        if op in ("scroll", "scroll_region"):
            keys.add("direction")
            if "target" in request:
                if op == "scroll_region":
                    raise WireError("Omit target when scrolling a selected pane.")
                if request["target"] != "page":
                    raise WireError(
                        "Use target 'page' or omit it for automatic scrolling."
                    )
                keys.add("target")
            direction = request.get("direction")
            if direction not in ("up", "down", "left", "right", "top", "bottom"):
                raise WireError("Invalid scroll direction.")
            if "pixels" in request:
                keys.add("pixels")
                pixels = request["pixels"]
                if (
                    direction in ("top", "bottom")
                    or type(pixels) is not int
                    or not 1 <= pixels <= 10000
                ):
                    raise WireError("Use 1 to 10000 pixels for relative scrolling.")
        if op in ("click", "fill", "select_option"):
            keys.add("ref")
            if not valid_id(request.get("ref")):
                raise WireError("Use a reference from the latest tab read.")
        if op == "fill" and "signIn" in request:
            keys.update(("signIn", "origin"))
            if request["signIn"] not in (
                "chrome",
                "username",
                "password",
            ) or not is_origin(request.get("origin")):
                raise WireError("Use a sign-in field and its exact HTTPS origin.")
            if request["signIn"] != "chrome":
                keys.add("text")
                if not valid_text(request.get("text"), 1024):
                    raise WireError("Use a single line for sign-in.")
        elif op == "fill":
            keys.add("text")
            if not valid_fill(request.get("text")):
                raise WireError("Enter 1 to 32,000 UTF-16 units of ordinary text.")
        if set(request) != keys:
            raise WireError("Unexpected operation parameters.")
        if op == "start" and (self.origin or self.peer or request.get("manual")):
            if self.auto.connected:
                raise WireError(
                    "Stop automatic access in this chat before sharing manually."
                )
            return {"ok": True, "data": self.start()}
        if op in ("start", "open", "list", "shortcuts", "shortcut_run") and not (
            self.origin or self.peer
        ):
            # An outstanding code may predate the one-time Chrome setup. If
            # pairing wins this race, keep its grant and retire the new socket.
            # Losing the transport must not silently redirect the task to the
            # only other connected profile. Explicit selection or Stop resets it.
            preferred = None
            if not self.auto.connected:
                preferred = os.getenv("CODEX_CHROME_PROFILE") or self.auto.browser
            if preferred == "manual":
                if op == "start":
                    return {"ok": True, "data": self.start()}
                raise WireError(automatic.OFFLINE)
            if not await self.auto.connect(rendezvous_dir(), choice=preferred):
                # A prompt-free invocation should not silently create a
                # waiting pairing code. Explicit manual pairing runs above.
                if (
                    op == "start"
                    and not preferred
                    and os.getenv("CODEX_CHROME_YOLO") != "1"
                ):
                    return {"ok": True, "data": self.start()}
                raise WireError(automatic.OFFLINE)
            if self.origin or self.peer:
                self.auto.close()
                if op == "start":
                    return {"ok": True, "data": self.status()}
            elif self.offer:
                self.monitor.cancel()
                self.monitor = None
                self.offer.close()
                self.offer = None
        if self.auto.connected:
            return await self.auto.execute(request)
        if op == "status":
            return {"ok": True, "data": self.status()}
        if "signIn" in request:
            raise WireError("Sign-in requires automatic YOLO access.")
        if op in manage:
            raise WireError(
                "Use automatic access for tab management. Stop any manual share first."
            )
        if self.offer and self.origin:
            raise WireError(
                "The same tab is reconnecting. Check tab_status and read again."
            )
        if not self.peer:
            raise WireError("Share the desired tab with this chat first.")
        if self.pending:
            raise WireError("Another tab operation is pending.")
        peer = self.peer
        command_id = secrets.token_hex(16)
        future = asyncio.get_running_loop().create_future()
        self.pending = (command_id, future)
        try:
            command = {k: v for k, v in request.items() if k != "id"}
            await send(peer, {"type": "command", "id": command_id, **command})
            return await asyncio.wait_for(
                future,
                timeout=90 if op in commands.REVIEW else 15,
            )
        except IO_ERRORS:
            if self.peer is peer:
                self.stop()
            return {"ok": False, "error": LOST}


async def stdio() -> tuple[asyncio.StreamReader, asyncio.StreamWriter]:
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=MAX_FRAME)
    await loop.connect_read_pipe(
        lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer
    )
    transport, protocol = await loop.connect_write_pipe(
        asyncio.streams.FlowControlMixin, sys.stdout.buffer
    )
    return reader, asyncio.StreamWriter(transport, protocol, None, loop)


async def run_session(reader: asyncio.StreamReader, out: asyncio.StreamWriter) -> None:
    session = Session()
    active: asyncio.Task | None = None

    async def reply(request_id: str | None, body: dict[str, Any]) -> None:
        out.write(encode({"id": request_id, **body}) + b"\n")
        await asyncio.wait_for(out.drain(), timeout=5)

    async def action(request: dict[str, Any]) -> None:
        try:
            body = await session.action(request)
        except asyncio.CancelledError:
            body = {"ok": False, "error": LOST}
        except OSError:
            body = {"ok": False, "error": "Private Chrome connection is unavailable."}
        except WireError as exc:
            body = {"ok": False, "error": str(exc)}
        await reply(request["id"], body)

    try:
        while True:
            line = await reader.readline()
            if not line:
                break
            if len(line) > MAX_FRAME or not line.endswith(b"\n"):
                raise WireError("Invalid command frame.")
            request = decode(line)
            req_id = request.get("id")
            if not valid_id(req_id):
                raise WireError("Invalid command identifier.")
            if active and active.done():
                await active
                active = None
            op = request.get("op")
            if op == "stop":
                close_tabs = request.get("closeTabs", False)
                if (
                    not {"id", "op"} <= set(request) <= {"id", "op", "closeTabs"}
                    or type(close_tabs) is not bool
                ):
                    await reply(
                        req_id,
                        {"ok": False, "error": "Unexpected operation parameters."},
                    )
                    continue
                # Stopping an unfinished action is not a finished task.
                tidied = {} if active else await session.finish(close_tabs)
                session.stop()
                if active:
                    active.cancel()
                    await asyncio.gather(active, return_exceptions=True)
                    active = None
                await reply(
                    req_id, {"ok": True, "data": {**session.status(), **tidied}}
                )
            elif active:
                await reply(
                    req_id, {"ok": False, "error": "Another tab operation is pending."}
                )
            else:
                active = asyncio.create_task(action(request))
                # Establish its operation before a following buffered Stop can revoke it.
                await asyncio.sleep(0)
    finally:
        session.stop()
        if active:
            active.cancel()
            await asyncio.gather(active, return_exceptions=True)


async def relay(
    source: asyncio.StreamReader, destination: asyncio.StreamWriter
) -> None:
    while True:
        await send(destination, await receive(source))


def waiting_codes() -> list[str]:
    codes = []
    cutoff = time.time() - PAIR_SECONDS
    for path in rendezvous_dir().iterdir():
        if not CODE.fullmatch(path.name):
            continue
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue  # Another chat consumed or retired its offer.
        if (
            stat.S_ISSOCK(info.st_mode)
            and info.st_uid == os.getuid()
            and not info.st_mode & 0o077
            and info.st_mtime >= cutoff
        ):
            codes.append(path.name)
        if len(codes) == 16:
            break
    return sorted(codes)


async def standby(reader: asyncio.StreamReader, out: asyncio.StreamWriter) -> None:
    # This port only advertises offers. A toolbar grant opens its own action channel.
    await send(out, {"type": "ready"})
    while True:
        message = await receive(reader)
        if message == {"type": "offers"}:
            await send(out, {"type": "offers", "codes": waiting_codes()})
        elif (
            set(message) == {"type", "id"}
            and message["type"] == "quick"
            and valid_id(message["id"])
        ):
            await send(
                out, {"type": "quick", "id": message["id"], "codes": waiting_codes()}
            )
        else:
            return


async def run_native(reader: asyncio.StreamReader, out: asyncio.StreamWriter) -> None:
    peer = None
    tasks: set[asyncio.Task] = set()
    paired = False
    try:
        pair = await asyncio.wait_for(receive(reader), timeout=10)
        if pair.get("type") == "panel":
            from .panel import PanelError, run_task

            try:
                await run_task(pair, reader, out)
                return
            except PanelError as error:
                message = str(error)
            except TimeoutError:
                message = "Task timed out. Check the current page before retrying."
            except (*IO_ERRORS, ValueError):
                message = "Codex task unavailable. Check CLI sign-in, registration and access."
            with contextlib.suppress(*IO_ERRORS):
                await send(out, {"type": "error", "error": message})
            return
        if pair == {"type": "automatic"}:
            with contextlib.suppress(*IO_ERRORS):
                await automatic.serve(reader, out, rendezvous_dir())
            return
        if pair == {"type": "standby"}:
            with contextlib.suppress(*IO_ERRORS):
                await standby(reader, out)
            return
        path = rendezvous_dir() / pairing_address(pair)
        info = path.lstat()
        if (
            not stat.S_ISSOCK(info.st_mode)
            or info.st_uid != os.getuid()
            or info.st_mode & 0o077
        ):
            raise WireError("Invalid socket.")
        remote, peer = await asyncio.wait_for(
            asyncio.open_unix_connection(str(path), limit=MAX_FRAME), timeout=5
        )
        await send(peer, pair)
        if await asyncio.wait_for(receive(remote), timeout=5) != {"type": "paired"}:
            raise WireError("Invalid pairing confirmation.")
        await send(out, {"type": "paired"})
        paired = True
        from_chat = asyncio.create_task(relay(remote, out))
        tasks = {from_chat, asyncio.create_task(relay(reader, peer))}
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        # Distinguish a completed chat from a native process that vanished.
        if from_chat in done and "resumeKey" in pair:
            await send(out, {"type": "ended"})
    except IO_ERRORS:
        if not paired:
            with contextlib.suppress(*IO_ERRORS):
                await send(
                    out,
                    {
                        "type": "error",
                        "error": "Pairing failed. Request a current code in Codex and try again.",
                    },
                )
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if peer:
            peer.close()


async def run(native: bool) -> None:
    task = asyncio.current_task()
    loop = asyncio.get_running_loop()
    loop.add_signal_handler(signal.SIGTERM, task.cancel)
    reader, writer = await stdio()
    try:
        if native:
            await run_native(reader, writer)
        else:
            await run_session(reader, writer)
    finally:
        writer.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--session", action="store_true")
    mode.add_argument("--native", metavar="CHROME_ORIGIN")
    args, _ = parser.parse_known_args()
    if args.native is not None and args.native != EXTENSION_ORIGIN:
        return 2
    try:
        asyncio.run(run(args.native is not None))
    except (
        OSError,
        EOFError,
        ValueError,
        TimeoutError,
        asyncio.CancelledError,
        KeyboardInterrupt,
    ):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
