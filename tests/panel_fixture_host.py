"""Install an offline panel CLI double in the temporary test profile only."""

import json
from pathlib import Path
import shlex
import shutil
import sys
from unittest.mock import patch


def install(scratch: Path) -> None:
    from packages.companion import shared_tab_setup as setup

    root = Path.cwd()
    if not scratch.name.startswith("codex-selected-tab-smoke-") or any(
        scratch.iterdir()
    ):
        raise ValueError("Use a fresh fixture directory")
    profile = scratch / "Library/Application Support/Google/Chrome"
    directory = profile / "NativeMessagingHosts"
    source = root / "packages/shared_tab"
    isolated = scratch / "packages/shared_tab"
    shutil.copytree(source, isolated, ignore=shutil.ignore_patterns("__pycache__"))
    stub = scratch / "panel_fixture_host.py"
    shutil.copyfile(__file__, stub)
    cli = scratch / "fixture-cli"
    cli.write_text(
        "#!/bin/sh\nexec "
        + shlex.join([str(Path(sys.executable).resolve()), "-I", "-B", str(stub)])
        + ' "$@"\n'
    )
    cli.chmod(0o700)
    # Exercise the actual subprocess and native messaging protocol, without
    # making a real model call or adding a runtime command override to the app.
    panel = isolated / "panel.py"
    code = panel.read_text()
    paths = '(Path("/opt/homebrew/bin/codex"), Path("/usr/local/bin/codex"))'
    if code.count(paths) != 1:
        raise ValueError("Review the fixture CLI binding")
    panel.write_text(code.replace(paths, f"(Path({str(cli)!r}),)"))
    archive = setup._native_app(scratch)
    with patch.object(setup, "_native_app", return_value=archive):
        setup.configure(root, directory)
    print(setup.extension_path(directory))


def fake_turn(args: list[str]) -> None:
    guidance, prompt = sys.stdin.read().split("User request follows.\n", 1)
    thread = "12345678-1234-1234-1234-123456789abc"
    if "wait for cancellation" in prompt:
        import time

        Path("started").touch()
        time.sleep(60)
        return
    if "synthetic failure" in prompt:
        sys.exit(1)
    yolo = [arg for arg in args if "CODEX_CHROME_YOLO" in arg]
    commands = [
        arg for arg in args if arg.startswith("mcp_servers.shared_chrome_tab.command=")
    ]
    assert (
        len(commands) == 1
        and Path(json.loads(commands[0].split("=", 1)[1])).name == "companion"
    )
    assert 'mcp_servers.shared_chrome_tab.args=["shared-tab-mcp"]' in args
    assert not any("mcp_servers.codex_browser" in arg for arg in args)
    if prompt.startswith("Codex, use my main Chrome"):
        assert yolo == ['mcp_servers.shared_chrome_tab.env.CODEX_CHROME_YOLO="1"']
    else:
        assert not yolo
    if "--image" in args:
        image = Path(args[args.index("--image") + 1]).read_bytes()
        assert image.startswith(b"\xff\xd8") and image.endswith(b"\xff\xd9")
        assert args[args.index("--model") + 1] == "fixture-model"
        reply = "Verified image and model"
    elif "resume" in args:
        assert args[args.index("resume") + 1] == thread
        reply = "Resumed conversation"
    elif "--ignore-user-config" in args:
        assert args[args.index("--sandbox") + 1] == "read-only"
        assert "unattended observation only" in guidance
        assert not any("tab_fill" in arg or "tab_click" in arg for arg in args)
        reply = "Scheduled observation"
    else:
        reply = "Fixture completed"
    print(json.dumps({"type": "thread.started", "thread_id": thread}))
    print(
        json.dumps(
            {"type": "item.completed", "item": {"type": "agent_message", "text": reply}}
        )
    )


if __name__ == "__main__":
    fake_turn(sys.argv[1:])
