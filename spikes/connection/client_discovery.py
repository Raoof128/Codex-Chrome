"""Check local MCP catalog discovery in each Codex host without invoking a tool."""

import asyncio
import datetime
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import signal
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
DESKTOP = Path("/Applications/ChatGPT.app/Contents")
SERVER = "fixture_catalog"
TOOL = "browser_snapshot"
BRIDGE = HERE / "node_modules" / "@playwright" / "mcp"
TIMEOUT = 25


def binary(name: str) -> str:
    located = shutil.which(name)
    if not located:
        raise ValueError(f"Missing executable: {name}")
    return located


def isolated_config(root: Path, node: str) -> dict[str, str]:
    home = root / "home"
    codex_directory = root / "codex"
    temp = root / "tmp"
    for directory in (home, codex_directory, temp):
        directory.mkdir(mode=0o700)
    settings = (
        'cli_auth_credentials_store = "file"\n'
        'mcp_oauth_credentials_store = "file"\n'
        '[analytics]\nenabled = false\n'
        f'[mcp_servers.{SERVER}]\n'
        f'command = {json.dumps(node)}\n'
        f'args = {json.dumps([str(BRIDGE / "cli.js"), "--extension"])}\n'
        f'enabled_tools = [{json.dumps(TOOL)}]\n'
    )
    (codex_directory / "config.toml").write_text(settings, encoding="utf-8")
    return {
        "HOME": str(home),
        "CODEX_HOME": str(codex_directory),
        "TMPDIR": str(temp),
        "PATH": os.defpath,
        "LANG": "C",
    }


async def catalog(host: str, env: dict[str, str], cwd: Path) -> dict:
    process = await asyncio.create_subprocess_exec(
        host, "app-server", "--listen", "stdio://",
        env=env, cwd=cwd, start_new_session=True, limit=1024 * 1024,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )

    async def send(message: dict) -> None:
        process.stdin.write(json.dumps(message).encode() + b"\n")
        await process.stdin.drain()

    async def response(request_id: int) -> dict:
        while line := await process.stdout.readline():
            data = json.loads(line)
            if data.get("id") != request_id:
                continue
            if "error" in data:
                raise ValueError(f"App-server refused request {request_id}, code {data['error'].get('code')}")
            return data["result"]
        raise ValueError(f"App-server closed before response {request_id}")

    try:
        await send({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "chrome_companion_probe", "version": "1.0.0"}
        }})
        await response(1)
        await send({"method": "initialized", "params": {}})
        await send({"id": 2, "method": "mcpServerStatus/list",
                    "params": {"serverName": SERVER, "detail": "toolsAndAuthOnly"}})
        result = await response(2)
        entries = [row for row in result["data"] if row["name"] == SERVER]
        if len(entries) != 1:
            raise ValueError("Single configured server missing from status")
        entry = entries[0]
        names = sorted(tool["name"] for tool in entry["tools"].values())
        if names != [TOOL] or entry.get("serverCapabilities") is None:
            raise ValueError("Filtered catalog or live server capabilities differ from expected")
        return {
            "serverCapabilitiesReturned": True,
            "expectedToolListed": TOOL,
            "advertisedToolCount": len(names),
            "catalogNamesSha256": hashlib.sha256(json.dumps(names).encode()).hexdigest(),
        }
    finally:
        process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), 2)
        except TimeoutError:
            # Stop only the temporary app-server session and its own children.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await process.wait()


def probe(host: str, node: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="companion-catalog-") as directory:
        root = Path(directory)
        env = isolated_config(root, node)

        def command(*args: str) -> bytes:
            return subprocess.run(
                [host, *args], check=True, cwd=root, env=env, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, timeout=TIMEOUT,
            ).stdout

        result = {}
        try:
            result["clientVersion"] = command("--version").decode().strip()
            configured = json.loads(command("mcp", "list", "--json"))
            result["isolatedConfigRegistered"] = any(
                row["name"] == SERVER and row["enabled"] for row in configured
            )
            result["catalog"] = asyncio.run(asyncio.wait_for(catalog(host, env, root), TIMEOUT))
            result["status"] = "passed" if result["isolatedConfigRegistered"] else "failed"
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
            result["status"] = "failed"
            result["diagnostic"] = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
        return result


def main() -> int:
    try:
        node = binary("node")
        pin = json.loads((HERE / "package.json").read_text())["dependencies"]["@playwright/mcp"]
        installed = json.loads((BRIDGE / "package.json").read_text())["version"]
        if installed != pin:
            raise ValueError("Installed MCP version differs from the project's exact pin")
        with (DESKTOP / "Info.plist").open("rb") as info:
            app = plistlib.load(info)
        hosts = {"cli": binary("codex"), "desktopBundledHost": str(DESKTOP / "Resources/codex-cli/bin/codex")}
        results = {surface: probe(host, node) for surface, host in hosts.items()}
        print(json.dumps({
            "scope": "Isolated config and catalog discovery on the two local host executables",
            "observedAtUtc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "mcpVersion": installed, "desktopVersion": app["CFBundleShortVersionString"],
            "desktopBuild": app["CFBundleVersion"], "hosts": results,
            "browserToolsCalled": 0, "modelTurnsStarted": 0,
            "desktopGui": "not_exercised", "existingChromePairing": "unverified",
        }, indent=2))
        return int(any(entry["status"] != "passed" for entry in results.values()))
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        print(f"Cannot run client discovery ({type(exc).__name__}).", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
