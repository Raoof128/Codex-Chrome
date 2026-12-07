"""Control-only entry point installed into the native app's signed resource directory."""

import argparse
import asyncio
from pathlib import Path
import sys

# The caller uses Python's isolated mode. All executable modules below are
# shipped in the signed bundle, independently of the user's working directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from packages.companion.ipc import ControlClient  # noqa: E402
from packages.companion.operator_commands import control_args, render  # noqa: E402
from packages.companion.security import DEFAULT_STATE  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--state-dir", type=Path, default=DEFAULT_STATE)
    parser.add_argument("channel", choices=["control"])
    parser.add_argument("words", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    try:
        command, params = control_args(args.words)
        reply = asyncio.run(ControlClient(args.state_dir).control(command, params))
        render(reply)
        return 0 if reply.get("ok") else 1
    except (OSError, ValueError, RuntimeError):
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
