"""Project launcher and trusted keyboard-operated control console."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import shlex
import subprocess
import sys
from typing import TYPE_CHECKING

from .engine_common import FAMILIES
from .registration import (
    ROOT,
    TERMINAL_HOSTS,
    host_client,
    launch_browser,
    register,
    scoped_flags,
)
from .security import CLIENTS, DEFAULT_STATE, setup

if TYPE_CHECKING:
    from .ipc import ControlClient


async def console(client: ControlClient) -> None:
    import asyncio
    import contextlib

    from .operator_commands import HELP, control_args, render

    if not sys.stdin.isatty():
        raise ValueError("The interactive console requires a terminal")
    print(
        "Companion operator controls. Type help for commands. Ctrl-D closes the console."
    )
    render(await client.control("status", {}))
    enabled = False

    async def renew():
        nonlocal enabled
        while True:
            await asyncio.sleep(1)
            if enabled:
                try:
                    result = await client.control("heartbeat", {})
                    if result.get("ok") is not True:
                        enabled = False
                        print(
                            "\nLease expired. Review status before enabling.",
                            flush=True,
                        )
                except (OSError, TimeoutError, ValueError):
                    enabled = False
                    print(
                        "\nLost contact with broker. Review status before enabling.",
                        flush=True,
                    )

    lease = asyncio.create_task(renew())
    # add_reader keeps Ctrl-C responsive without an input() worker that can
    # outlive the event loop and continue to hold the terminal.
    reader = asyncio.StreamReader(limit=4096)
    protocol = asyncio.StreamReaderProtocol(reader)
    transport, _ = await asyncio.get_running_loop().connect_read_pipe(
        lambda: protocol, sys.stdin
    )
    try:
        while True:
            print("companion> ", end="", flush=True)
            line = await reader.readline()
            if not line:
                break
            try:
                words = shlex.split(line.decode().strip())
                if words == ["quit"]:
                    break
                if not words or words == ["help"]:
                    print(HELP)
                    continue
                command, params = control_args(words)
                reply = await client.control(command, params)
                render(reply)
                if command == "enable":
                    enabled = reply.get("ok") is True
                elif reply.get("ok") and command in {
                    "stop",
                    "transfer",
                    "bind",
                    "shutdown",
                    "resolve",
                }:
                    enabled = False
                if command == "shutdown" and reply.get("ok"):
                    break
            except (OSError, ValueError, TimeoutError) as exc:
                print(
                    f"Control command failed ({type(exc).__name__}).", file=sys.stderr
                )
    finally:
        lease.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await lease
        if enabled:
            with contextlib.suppress(OSError, TimeoutError):
                await client.control("stop", {})
        transport.close()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="companion", description=__doc__)
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("setup", help="enroll private local identities")
    commands.add_parser(
        "register", help="register this checkout with Codex in its project scope"
    )
    commands.add_parser(
        "unregister", help="remove this checkout's generated registration"
    )
    host = commands.add_parser(
        "codex",
        help="launch Codex CLI with the project's MCP servers for one invocation",
        # All remaining flags belong to the Codex executable. NUL cannot occur in argv.
        add_help=False,
        prefix_chars="\0",
    )
    host.add_argument("host_args", nargs=argparse.REMAINDER)
    serve = commands.add_parser("broker", help="run the local broker in the foreground")
    serve.add_argument("--fixture", choices=FAMILIES)
    serve.add_argument("--variant", type=int, choices=range(1, 5), default=1)
    commands.add_parser(
        "browser-mcp",
        help="serve isolated browsing and the main Chrome launcher on stdio",
    )
    commands.add_parser(
        "shared-tab-mcp",
        help="serve automatic and manually shared Chrome tabs on stdio",
    )
    share_setup = commands.add_parser(
        "shared-tab-setup", help="install the local Chrome native messaging host"
    )
    share_options = share_setup.add_mutually_exclusive_group()
    share_options.add_argument(
        "--remove", action="store_true", help="unregister this checkout's native host"
    )
    share_options.add_argument(
        "--open",
        action="store_true",
        help="open Chrome's extensions page and reveal the folder in Finder",
    )
    stdio = commands.add_parser("mcp", help="serve the nine executor tools on stdio")
    stdio.add_argument("--client", choices=(*CLIENTS, "auto"), default="terminal")
    control = commands.add_parser(
        "control", help="open the control console or perform one control"
    )
    control.add_argument("words", nargs=argparse.REMAINDER)
    args = parser.parse_args(argv)
    state = args.state_dir.expanduser().absolute()
    try:
        if args.command == "setup":
            setup(state)
            print("Local Companion identities are ready.")
        elif args.command in {"register", "unregister"}:
            register(ROOT, state, remove=args.command == "unregister")
            print("Workspace configuration updated.")
        elif args.command == "codex":
            host = next((path for path in TERMINAL_HOSTS if path.is_file()), None)
            if host is None:
                raise FileNotFoundError("Cannot find installed Codex CLI")
            tail = (
                args.host_args[1:] if args.host_args[:1] == ["--"] else args.host_args
            )
            # Only a leading switch counts. Never scan a prompt, option value
            # or child command for a word that could grant browser authority.
            first = tail[0] if tail else None
            chrome_yolo = first in (
                "--chrome-yolo",
                "--yolo",
                "--dangerously-bypass-approvals-and-sandbox",
            )
            if first == "--chrome-yolo":
                tail = tail[1:]
            flags = scoped_flags(ROOT, state, chrome_yolo=chrome_yolo)
            os.execv(host, [str(host), *flags, *tail])
        elif args.command == "browser-mcp":
            launch_browser(ROOT)
        elif args.command == "shared-tab-mcp":
            launch_browser(ROOT, shared_tab=True)
        elif args.command == "shared-tab-setup":
            from .shared_tab_setup import configure, extension_path

            directory = (
                Path.home()
                / "Library/Application Support/Google/Chrome/NativeMessagingHosts"
            )
            try:
                configure(ROOT, directory, remove=args.remove)
            except (OSError, ValueError) as exc:
                print(f"Chrome host setup failed: {exc}", file=sys.stderr)
                return 1
            if args.remove:
                print("Local Chrome host entry removed.")
            else:
                folder = extension_path(directory)
                print(
                    "Local Chrome host ready. In chrome://extensions enable Developer mode,"
                )
                print(
                    f"choose Load unpacked, and select {folder}. On upgrade, reload after shares end. "
                    "For automatic connections, choose Enable automatic access in Codex Shared Tab."
                )
                if args.open:
                    subprocess.run(
                        [
                            "/usr/bin/open",
                            "-a",
                            "Google Chrome",
                            "chrome://extensions/",
                        ],
                        check=True,
                    )
                    subprocess.run(
                        ["/usr/bin/open", "-R", str(folder)],
                        check=True,
                    )
        elif args.command == "broker":
            # Browser launchers exec Node directly and never use the fixture protocol.
            from . import broker

            return broker.main(
                [
                    "--state-dir",
                    str(state),
                    "--variant",
                    str(args.variant),
                    *(["--fixture", args.fixture] if args.fixture else []),
                ]
            )
        elif args.command == "mcp":
            from . import mcp

            name = host_client() if args.client == "auto" else args.client
            return mcp.main(
                [
                    "--state-dir",
                    str(state),
                    "--credential-file",
                    str(state / "identity" / f"{name}.pem"),
                ]
            )
        else:
            import asyncio

            from .ipc import ControlClient
            from .operator_commands import control_args, render

            client = ControlClient(state)
            if not args.words:
                asyncio.run(console(client))
            else:
                command, params = control_args(args.words)
                reply = asyncio.run(client.control(command, params))
                render(reply)
                return 0 if reply.get("ok") else 1
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(
            f"Companion {args.command} failed ({type(exc).__name__}). "
            "Check the state directory, enrollment and broker status.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
