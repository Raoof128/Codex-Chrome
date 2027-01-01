"""Install the selected-tab native host and unpacked extension outside the checkout."""

from __future__ import annotations

import ctypes
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import shlex
import stat
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from packages.shared_tab import EXTENSION_ID, HOST_NAME
from packages.shared_tab.automatic import installation_key
from packages.shared_tab.wire import WireError

EXTENSION_FILES = (
    "manifest.json",
    "cdp.mjs",
    "commands.mjs",
    "dialogs.mjs",
    "effects.js",
    "form.mjs",
    "frames.mjs",
    "hud.js",
    "pixel.mjs",
    "rank.mjs",
    "readiness.mjs",
    "script.mjs",
    "page.mjs",
    "scroll.mjs",
    "worker.mjs",
    "automatic.mjs",
    "inspector.mjs",
    "panel.html",
    "panel.css",
    "panel.mjs",
    "workflows.mjs",
    "policy.json",
    "gif.mjs",
    "flight.svg",
    "ui.css",
    "ui.mjs",
    "popup.html",
    "popup.css",
    "popup.mjs",
    "icon16.png",
    "icon32.png",
    "icon48.png",
    "icon128.png",
)
INSTALLED_FILES = frozenset(
    {"host.pyz", *(f"extension/{name}" for name in EXTENSION_FILES)}
)
OWNER = "installation.json"


def extension_path(directory: Path) -> Path:
    return directory / "Codex Shared Tab" / "extension"


def _descriptor(executable: Path) -> bytes:
    return (
        json.dumps(
            {
                "name": HOST_NAME,
                "description": "Connect Codex to one tab shared from Chrome",
                "type": "stdio",
                "path": str(executable),
                "allowed_origins": [f"chrome-extension://{EXTENSION_ID}/"],
            },
            indent=2,
        )
        + "\n"
    ).encode()


def _owned(path: Path, directory: bool = False) -> None:
    info = path.lstat()
    correct_kind = stat.S_ISDIR if directory else stat.S_ISREG
    if (
        not correct_kind(info.st_mode)
        or info.st_uid != os.getuid()
        or info.st_mode & 0o022
    ):
        raise PermissionError(
            "The Chrome installation contains an unsafe file or directory."
        )


def _contents(path: Path, size_limit: int) -> bytes:
    _owned(path)
    with path.open("rb") as stream:
        data = stream.read(size_limit + 1)
    if len(data) > size_limit:
        raise ValueError("The Chrome installation contains an oversized file.")
    return data


def _native_app(root: Path) -> bytes:
    interpreter = Path(sys.executable).resolve(strict=True)
    if any(
        interpreter.is_relative_to(Path.home() / name)
        for name in ("Desktop", "Documents", "Downloads")
    ):
        raise ValueError(
            "Install Python outside Desktop, Documents and Downloads, then run setup again."
        )
    if not os.access(interpreter, os.X_OK) or any(
        c in str(interpreter) for c in "\r\n"
    ):
        raise ValueError("The native host needs an executable Python interpreter.")
    stream = io.BytesIO()
    # An ordinary shebang cannot represent interpreter paths with spaces. Python
    # recognizes an executable ZIP by its trailer after this short shell prefix.
    stream.write(
        f'#!/bin/sh\nexec {shlex.quote(str(interpreter))} -I -S -B "$0" "$@"\nexit 1\n'.encode()
    )
    entry = b"""import sys
from packages.shared_tab.bridge import main
from packages.shared_tab.wire import EXTENSION_ORIGIN
if len(sys.argv) < 2 or sys.argv[1] != EXTENSION_ORIGIN:
    raise SystemExit(2)
sys.argv[1:] = ["--native", EXTENSION_ORIGIN]
raise SystemExit(main())
"""
    with ZipFile(stream, "a") as archive:
        sources = {"__main__.py": entry, "packages/__init__.py": b""}
        for name in (
            "__init__.py",
            "bridge.py",
            "wire.py",
            "automatic.py",
            "commands.py",
            "panel.py",
        ):
            member = "packages/shared_tab/" + name
            sources[member] = (root / member).read_bytes()
        for name, data in sorted(sources.items()):
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return stream.getvalue()


def _payload(root: Path) -> dict[str, bytes]:
    files = {"host.pyz": _native_app(root)}
    for name in EXTENSION_FILES:
        files[f"extension/{name}"] = (root / "extension/shared-tab" / name).read_bytes()
    return files


def _audit(target: Path, root: Path) -> dict[str, str]:
    """Refuse changes to any installation containing files we cannot identify."""
    _owned(target, directory=True)
    _owned(target / "extension", directory=True)
    installed = {p.name for p in (target / "extension").iterdir()}
    # All 0.15.0–0.15.2 releases shared an inventory. Derive older sets
    # from that one so none can contain a stray 0.15.3 module.
    v0152 = set(EXTENSION_FILES) - {"readiness.mjs"}
    v0140 = v0152 - {
        "cdp.mjs",
        "commands.mjs",
        "dialogs.mjs",
        "form.mjs",
        "frames.mjs",
        "hud.js",
        "pixel.mjs",
        "rank.mjs",
        "script.mjs",
    }
    v0131 = v0140 - {"effects.js"}
    v070 = v0131 - {"flight.svg", "ui.css", "ui.mjs"}
    legacy = v070 - {
        "automatic.mjs",
        "inspector.mjs",
        "panel.html",
        "panel.css",
        "panel.mjs",
        "workflows.mjs",
        "policy.json",
        "gif.mjs",
    }
    # Before 0.5 the bundle did not ship the scroll helper. Require an exact
    # match to the old inventory AND its ownership hashes before upgrading.
    if {p.name for p in target.iterdir()} != {
        OWNER,
        "host.pyz",
        "extension",
    } or installed not in (
        set(EXTENSION_FILES),
        v0152,
        v0140,
        v0131,
        v070,
        legacy,
        legacy - {"scroll.mjs"},
    ):
        raise ValueError(
            "Unexpected files in the installed Chrome bundle. They have been preserved."
        )
    record = json.loads(_contents(target / OWNER, 16_384))
    if (
        not isinstance(record, dict)
        or record.get("checkout") != str(root)
        or not isinstance(record.get("sha256"), dict)
        or set(record["sha256"])
        != {"host.pyz", *(f"extension/{name}" for name in installed)}
    ):
        raise ValueError("Another checkout owns the Chrome installation.")
    for name, digest in record["sha256"].items():
        data = _contents(target / name, 2 * 1024 * 1024)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(
                "An installed Chrome file was modified. It has been preserved."
            )
    return record["sha256"]


def _discard_known(path: Path) -> None:
    # Never recursively delete files added by Chrome, another checkout or a user.
    for name in INSTALLED_FILES | {OWNER}:
        (path / name).unlink(missing_ok=True)
    if (path / "extension").exists():
        (path / "extension").rmdir()
    path.rmdir()


def _swap_installs(stage: Path, target: Path) -> None:
    # Darwin RENAME_SWAP exchanges the complete bundles in one operation, so
    # Chrome always sees a complete host and extension at the same stable paths.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        rename = libc.renamex_np
        rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        result = rename(os.fsencode(stage), os.fsencode(target), 2)
    elif sys.platform.startswith("linux"):
        rename = libc.renameat2
        rename.argtypes = [
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_int,
            ctypes.c_char_p,
            ctypes.c_uint,
        ]
        result = rename(-100, os.fsencode(stage), -100, os.fsencode(target), 2)
    else:
        raise OSError("Atomic Chrome updates require a supported filesystem.")
    if result != 0:
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err))


def _install(target: Path, root: Path, previous: dict[str, str] | None) -> None:
    files = _payload(root)
    digests = {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}
    # Preserve the key while a verified previous host may still be running.
    try:
        key = installation_key(target, root).hex() if previous else None
    except WireError:
        key = None
    if key and previous == digests and os.access(target / "host.pyz", os.X_OK):
        return
    stage = Path(tempfile.mkdtemp(dir=target.parent, prefix=".codex-tab-stage-"))
    try:
        (stage / "extension").mkdir(mode=0o700)
        for name, content in files.items():
            item = stage / name
            item.write_bytes(content)
            item.chmod(0o700 if name == "host.pyz" else 0o600)
        owner = stage / OWNER
        owner.write_text(
            json.dumps(
                {
                    "checkout": str(root),
                    "sha256": digests,
                    "autoKey": key or secrets.token_hex(32),
                },
                sort_keys=True,
            )
        )
        owner.chmod(0o600)
        if previous is None:
            stage.rename(target)
        else:
            _swap_installs(stage, target)
    finally:
        if stage.exists():
            _discard_known(stage)


def configure(root: Path, directory: Path, *, remove: bool = False) -> None:
    original_launcher = root.absolute() / "script/shared_tab_native.sh"
    root = root.resolve()
    directory = directory.absolute()
    if remove and not directory.exists():
        return
    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    _owned(directory, directory=True)
    fd = os.open(directory, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        target = extension_path(directory).parent
        entry = directory / f"{HOST_NAME}.json"
        expected = _descriptor(target / "host.pyz")
        legacy = _descriptor(root / "script/shared_tab_native.sh")
        existing = _contents(entry, 8192) if os.path.lexists(entry) else None
        if existing not in (None, expected, legacy, _descriptor(original_launcher)):
            raise ValueError(
                "Another installation owns the Chrome host entry. Remove it from its original checkout first."
            )
        previous = _audit(target, root) if os.path.lexists(target) else None
        if previous is None and existing == expected:
            raise ValueError(
                "The Chrome host entry has no matching installation record."
            )
        if remove:
            entry.unlink(missing_ok=True)
            if previous is not None:
                _discard_known(target)
            return
        _install(target, root, previous)
        if existing != expected:
            with tempfile.NamedTemporaryFile(dir=directory, delete=False) as stream:
                temp = Path(stream.name)
                try:
                    stream.write(expected)
                    stream.flush()
                    os.fsync(stream.fileno())
                    os.replace(temp, entry)
                finally:
                    temp.unlink(missing_ok=True)
    finally:
        os.close(fd)
