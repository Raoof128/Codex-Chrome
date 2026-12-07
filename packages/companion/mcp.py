"""Expose the nine Companion 0.1 executor operations over local MCP stdio."""

from __future__ import annotations

import argparse
import asyncio
from collections.abc import Awaitable
from decimal import Decimal
import json
from pathlib import Path
import sys
from typing import Any, Protocol

from packages.protocol import (
    ProtocolError,
    decode_json,
    read_request,
    validate_exchange,
)
from packages.protocol.validation import CONTRACTS
from .mcp_catalog import METHODS, catalog

REVISIONS = ("2025-11-25", "2025-06-18")
SERVER_INFO = {"name": "codex-chrome-companion", "version": "0.1.0"}


class Executor(Protocol):
    async def request(self, raw: bytes) -> dict: ...


def encode(obj: Any) -> bytes:
    def integer(value: Decimal) -> int:
        # Metadata may contain ordinary fractions. Only exact safe integers occur
        # in the executor contract. Never round a proposed action argument.
        if (
            isinstance(value, Decimal)
            and -9007199254740991 <= value <= 9007199254740991
        ):
            if value == value.to_integral_value():
                return int(value)
        raise ValueError("unsupported number")

    return json.dumps(
        obj, ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=integer
    ).encode("utf-8")


def reply(rpc_id, result) -> dict:
    return {"jsonrpc": "2.0", "id": rpc_id, "result": result}


def error(rpc_id, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": rpc_id, "error": {"code": code, "message": message}}


def invalid_input(rpc_id, message: str) -> dict:
    return reply(
        rpc_id, {"isError": True, "content": [{"type": "text", "text": message}]}
    )


def valid_id(value) -> bool:
    if type(value) is int:
        return True
    if isinstance(value, str) and len(value) <= 256:
        try:
            value.encode("utf-8")
            return True
        except UnicodeEncodeError:
            pass
    return False


def within_depth(raw: bytes, limit: int) -> bool:
    depth = 0
    quoted = escaped = False
    for c in raw:
        if quoted:
            if escaped:
                escaped = False
            elif c == 92:
                escaped = True
            elif c == 34:
                quoted = False
        elif c == 34:
            quoted = True
        elif c in (91, 123):
            depth += 1
            if depth > limit:
                return False
        elif c in (93, 125):
            depth -= 1
    return True


class Session:
    def __init__(self, executor: Executor):
        self.executor = executor
        self.stage = "new"
        limits = json.loads((CONTRACTS / "limits.json").read_bytes())["ingress"]
        self.max_bytes = limits["maxRequestBytes"]
        # JSON-RPC has two extra container levels outside the wire arguments.
        self.max_depth = limits["maxJsonDepth"] + 2
        self.max_calls = limits["maxQueuedPerLogicalClient"]
        self.active: set[int | str] = set()

    def route(self, raw: bytes) -> dict | Awaitable[dict] | None:
        if len(raw) > self.max_bytes or not within_depth(raw, self.max_depth):
            return error(None, -32600, "Request exceeds framing limits")
        try:
            msg = decode_json(raw, preserve_decimals=True)
        except ProtocolError:
            return error(None, -32700, "Invalid JSON frame")
        if (
            not isinstance(msg, dict)
            or msg.get("jsonrpc") != "2.0"
            or not isinstance(msg.get("method"), str)
        ):
            return error(None, -32600, "Invalid JSON-RPC request")
        method = msg["method"]
        params = msg.get("params", {})
        if "id" not in msg:
            if (
                method == "notifications/initialized"
                and self.stage == "negotiated"
                and isinstance(params, dict)
            ):
                self.stage = "ready"
            # Executor side effects may already be in flight. Transport-level
            # cancellation never declares quiescence or grants a new writer.
            return None
        rpc_id = msg["id"]
        if not valid_id(rpc_id):
            return error(None, -32600, "Invalid JSON-RPC request ID")
        if rpc_id in self.active:
            return error(rpc_id, -32600, "Request ID is in use")
        if set(msg) - {"jsonrpc", "id", "method", "params"} or not isinstance(
            params, dict
        ):
            return error(rpc_id, -32602, "Invalid parameters")
        if method == "initialize":
            return self.initialize(rpc_id, params)
        if method == "ping":
            return reply(rpc_id, {})
        if self.stage != "ready":
            return error(rpc_id, -32002, "Server is not initialized")
        if method == "tools/list":
            if set(params) - {"_meta", "cursor"} or params.get("cursor") is not None:
                return error(
                    rpc_id, -32602, "Invalid tool catalog cursor or parameters"
                )
            return reply(rpc_id, {"tools": catalog()})
        if method != "tools/call":
            return error(rpc_id, -32601, "Method not found")
        if (
            set(params) - {"name", "arguments", "_meta"}
            or not isinstance(params.get("name"), str)
            or params["name"] not in METHODS
        ):
            return error(rpc_id, -32602, "Invalid or unknown executor tool")
        args = params.get("arguments", {})
        if not isinstance(args, dict):
            return error(rpc_id, -32602, "Tool arguments must be an object")
        if set(args) != {"requestId", "params"}:
            return invalid_input(
                rpc_id, "Expected requestId and method-specific params"
            )
        try:
            request = encode(
                {"protocolVersion": "0.1", "method": METHODS[params["name"]], **args}
            )
            read_request(request)
        except ProtocolError as exc:
            return invalid_input(
                rpc_id, "Executor request failed contract validation: " + exc.rule
            )
        except (ValueError, TypeError, RecursionError):
            return invalid_input(rpc_id, "Executor input contains an unsupported value")
        if len(self.active) >= self.max_calls:
            return error(
                rpc_id, -32000, "Concurrent request limit reached before submission"
            )
        self.active.add(rpc_id)
        return self.call(rpc_id, request)

    def initialize(self, rpc_id, params: dict) -> dict:
        info = params.get("clientInfo")
        version = params.get("protocolVersion")
        if self.stage != "new":
            return error(rpc_id, -32600, "Server already initialized")
        if (
            not isinstance(version, str)
            or not version
            or not isinstance(params.get("capabilities"), dict)
            or not isinstance(info, dict)
            or not isinstance(info.get("name"), str)
            or not isinstance(info.get("version"), str)
        ):
            return error(rpc_id, -32602, "Invalid initialization parameters")
        self.stage = "negotiated"
        return reply(
            rpc_id,
            {
                "protocolVersion": version if version in REVISIONS else REVISIONS[0],
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        )

    async def call(self, rpc_id, request: bytes) -> dict:
        try:
            result = await self.executor.request(request)
            encoded = encode(result)
            checked = validate_exchange(request, encoded)
            return reply(
                rpc_id,
                {
                    "content": [{"type": "text", "text": encoded.decode("utf-8")}],
                    "structuredContent": checked,
                    "isError": "error" in checked,
                },
            )
        except Exception:
            # A disconnected or malformed broker response supplies no dispatch
            # evidence. Never synthesize a pre-dispatch error or retry the request.
            return error(
                rpc_id,
                -32603,
                "No verified broker response. Check task continuation before retrying.",
            )
        finally:
            self.active.discard(rpc_id)


async def serve(executor: Executor) -> None:
    session = Session(executor)
    reader = asyncio.StreamReader(limit=session.max_bytes + 1)
    loop = asyncio.get_running_loop()
    transport, _ = await loop.connect_read_pipe(
        lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer
    )
    write_lock = asyncio.Lock()
    tasks: set[asyncio.Task] = set()

    async def send(response: dict):
        wire = encode(response) + b"\n"
        async with write_lock:
            # Backpressure is bounded by the number of outstanding calls.
            def output():
                sys.stdout.buffer.write(wire)
                sys.stdout.buffer.flush()

            await asyncio.to_thread(output)

    async def finish(result):
        await send(await result)

    try:
        while True:
            # Keep blocked stdout writers within the same fixed allowance even
            # if the peer keeps sending but stops consuming tool responses.
            if len(tasks) >= session.max_calls:
                completed, tasks = await asyncio.wait(
                    tasks, return_when=asyncio.FIRST_COMPLETED
                )
                for task in completed:
                    task.result()
            try:
                line = await reader.readuntil(b"\n")
            except asyncio.IncompleteReadError as exc:
                if exc.partial:
                    await send(error(None, -32700, "Incomplete stdio frame"))
                break
            except asyncio.LimitOverrunError:
                await send(error(None, -32600, "Request exceeds framing limits"))
                break
            response = session.route(line[:-1])
            if response is None:
                continue
            if isinstance(response, dict):
                await send(response)
            else:
                pending = asyncio.create_task(finish(response))
                tasks.add(pending)
    finally:
        transport.close()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", type=Path, required=True)
    parser.add_argument("--credential-file", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        from .ipc import ExecutorClient

        asyncio.run(serve(ExecutorClient(args.state_dir, args.credential_file)))
    except (OSError, ValueError, RuntimeError, KeyboardInterrupt):
        print("Companion MCP transport stopped.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
