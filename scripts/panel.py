"""Build and launch the project-owned native operator panel on macOS."""

import argparse
from pathlib import Path
import os
import plistlib
import shutil
import signal
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "dist/Companion Control.app"
EXECUTABLE = "CompanionPanel"
BUNDLE_ID = "local.codex.chrome-companion.control"


def running():
    found = subprocess.run(["/usr/bin/pgrep", "-x", EXECUTABLE], capture_output=True)
    for value in found.stdout.split():
        if value.isdigit():
            proc = subprocess.run(
                ["/bin/ps", "-p", value, "-o", "comm="], capture_output=True
            )
            executable = Path(os.fsdecode(proc.stdout.strip()))
            if executable == APP / "Contents/MacOS" / EXECUTABLE:
                yield int(value)


def build():
    command = [
        "/usr/bin/swift",
        "build",
        "-c",
        "release",
        "--package-path",
        str(ROOT / "native"),
    ]
    subprocess.run(command, check=True)
    output = Path(
        subprocess.check_output(command + ["--show-bin-path"], text=True).strip()
    )
    APP.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=APP.parent) as temp:
        staged = Path(temp) / APP.name
        macos = staged / "Contents/MacOS"
        macos.mkdir(parents=True)
        shutil.copy2(output / EXECUTABLE, macos / EXECUTABLE)
        resources = staged / "Contents/Resources"
        modules = resources / "packages/companion"
        modules.mkdir(parents=True)
        (resources / "packages/__init__.py").write_text("")
        for name in ("__init__.py", "ipc.py", "security.py", "operator_commands.py"):
            shutil.copy2(ROOT / "packages/companion" / name, modules / name)
        shutil.copy2(ROOT / "scripts/control.py", resources / "control.py")
        # GUI controls read their code from their own signed bundle. The
        # interpreter is the tested installation's fixed base interpreter.
        python = subprocess.check_output(
            [
                str(ROOT / ".venv/bin/python"),
                "-I",
                "-c",
                "import os,ssl,sys; assert ssl.HAS_TLSv1_3; print(os.path.realpath(sys._base_executable))",
            ],
            text=True,
        ).strip()
        info = {
            "CFBundleExecutable": EXECUTABLE,
            "CFBundleIdentifier": BUNDLE_ID,
            "CFBundleName": "Companion Control",
            "CFBundleDisplayName": "Companion Control",
            "CFBundlePackageType": "APPL",
            "CFBundleVersion": "1",
            "CFBundleShortVersionString": "0.1.0",
            "LSMinimumSystemVersion": "14.0",
            "NSPrincipalClass": "NSApplication",
            "NSHighResolutionCapable": True,
            "CompanionLauncher": str(ROOT / "companion"),
            "CompanionPython": python,
        }
        (staged / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
        subprocess.run(
            ["/usr/bin/codesign", "--sign", "-", "--force", str(staged)], check=True
        )
        subprocess.run(
            ["/usr/bin/codesign", "--verify", "--strict", str(staged)], check=True
        )
        # A previous build can contain a fixed launcher for this checkout only.
        # Refuse to replace unrelated or user-managed applications at this path.
        prior = Path(temp) / "previous.app"
        if os.path.lexists(APP):
            if APP.is_symlink() or not APP.is_dir():
                raise ValueError("Unexpected app destination")
            previous = plistlib.loads((APP / "Contents/Info.plist").read_bytes())
            if (
                previous.get("CFBundleIdentifier"),
                previous.get("CompanionLauncher"),
            ) != (BUNDLE_ID, str(ROOT / "companion")):
                raise ValueError("Existing application belongs to another installation")
            for pid in running():
                os.kill(pid, signal.SIGTERM)
            end = time.monotonic() + 7
            while list(running()):
                if time.monotonic() >= end:
                    raise RuntimeError("Running control panel has not retired")
                time.sleep(0.1)
            APP.rename(prior)
        try:
            staged.rename(APP)
        except OSError:
            if prior.exists() and not APP.exists():
                prior.rename(APP)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-only", action="store_true")
    parser.add_argument(
        "--verify", action="store_true", help="verify the launched executable"
    )
    parser.add_argument("--state-dir", type=Path)
    args = parser.parse_args()
    build()
    if not args.build_only:
        command = ["/usr/bin/open", "-n", str(APP)]
        if args.state_dir:
            command += ["--args", "--state-dir", str(args.state_dir.absolute())]
        subprocess.run(command, check=True)
        if args.verify:
            end = time.monotonic() + 8
            while not list(running()):
                if time.monotonic() >= end:
                    raise RuntimeError("Native control panel failed to launch")
                time.sleep(0.1)
    print(APP)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(
            f"Native panel build or launch failed ({type(exc).__name__}): {exc}",
            file=sys.stderr,
        )
        raise SystemExit(1)
