"""Bounded stdio client for the pinned local Playwright MCP process."""

import asyncio
import json
import os
from pathlib import Path
import shutil

from .browser_site import ROOT


class Driver:
    def __init__(self, process):
        self.process = process
        self.serial = 0
        self.quarantined = False
        self.dispatch_guard = None
        self.active = False

    @classmethod
    async def open(cls, directory: Path, origin: str, owner_lock_fd: int | None):
        bridge = ROOT / "spikes/connection/node_modules/@playwright/mcp"
        if json.loads((bridge / "package.json").read_text())["version"] != "0.0.86":
            raise RuntimeError("Pinned Playwright MCP is unavailable")
        node = shutil.which("node")
        if not node:
            raise RuntimeError("Node runtime unavailable")
        proc = await asyncio.create_subprocess_exec(
            node,
            bridge / "cli.js",
            "--browser",
            "chrome",
            "--isolated",
            "--headless",
            "--sandbox",
            "--no-webmcp",
            "--codegen",
            "none",
            "--snapshot-mode",
            "none",
            "--image-responses",
            "omit",
            "--allowed-origins",
            origin,
            "--timeout-action",
            "5000",
            "--timeout-navigation",
            "6500",
            "--output-dir",
            directory,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=131072,
            cwd=directory,
            env={
                "HOME": str(directory),
                "TMPDIR": str(directory),
                "PATH": os.environ["PATH"],
            },
            pass_fds=() if owner_lock_fd is None else (owner_lock_fd,),
        )
        driver = cls(proc)
        try:
            result = await driver.rpc(
                "initialize",
                {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {
                        "name": "synthetic-fixture-companion",
                        "version": "0.1.0",
                    },
                },
            )
            if result.get("protocolVersion") != "2025-11-25":
                raise RuntimeError("Unexpected MCP protocol version")
            proc.stdin.write(
                b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n'
            )
            await proc.stdin.drain()
            return driver
        except BaseException:
            await driver.close()
            raise

    async def rpc(self, method: str, params: dict, *, before_write=None) -> dict:
        if self.active or self.quarantined or self.process.returncode is not None:
            raise RuntimeError("Fixture driver unavailable")
        self.serial += 1
        message = {
            "jsonrpc": "2.0",
            "id": self.serial,
            "method": method,
            "params": params,
        }
        wire = json.dumps(message, separators=(",", ":")).encode() + b"\n"
        if before_write is not None:
            before_write()
        if method == "tools/call" and self.dispatch_guard is not None:
            try:
                self.dispatch_guard()
            except Exception:
                # No input is in the transport at this point. Post-input callers must
                # preserve ambiguity if this refusal concerns a verification snapshot.
                raise ValueError("Trusted control refused dispatch") from None
        self.active = True
        try:
            self.process.stdin.write(wire)
            async with asyncio.timeout(9):
                await self.process.stdin.drain()
                for _ in range(32):
                    line = await self.process.stdout.readline()
                    if not line:
                        break
                    obj = json.loads(line)
                    if "id" not in obj and "method" in obj:
                        continue
                    if obj.get("id") == self.serial and isinstance(
                        obj.get("result"), dict
                    ):
                        return obj["result"]
                    break
            raise RuntimeError("Unexpected fixture driver response")
        except BaseException as error:
            self.quarantined = True
            if isinstance(error, asyncio.CancelledError):
                raise
            raise RuntimeError("Fixture driver exchange failed") from None
        finally:
            self.active = False

    async def call(self, name: str, args: dict, *, before_write=None) -> str:
        result = await self.rpc(
            "tools/call", {"name": name, "arguments": args}, before_write=before_write
        )
        content = result.get("content", [])
        if (
            result.get("isError")
            or not isinstance(content, list)
            or len(content) > 8
            or any(
                item.get("type") != "text" or not isinstance(item.get("text"), str)
                for item in content
            )
        ):
            self.quarantined = True
            raise RuntimeError("Fixture driver could not confirm operation")
        return "\n".join(item["text"] for item in content)

    async def close(self) -> None:
        self.quarantined = True
        self.process.stdin.close()
        if self.process.returncode is not None:
            return
        try:
            await asyncio.wait_for(self.process.wait(), 5)
        except TimeoutError:
            self.process.terminate()
            try:
                await asyncio.wait_for(self.process.wait(), 2)
            except TimeoutError:
                self.process.kill()
                await self.process.wait()
