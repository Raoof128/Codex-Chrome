"""Reclaim only this installation's private disposable browser files."""

from __future__ import annotations

import hashlib
import hmac
import os
from pathlib import Path
import re
import shutil
import stat

from .security import checked


def scratch_root(key: bytes) -> Path:
    label = hmac.digest(key, b"fixture-temporary-root-1", hashlib.sha256).hex()[:20]
    return Path("/tmp") / ("cc-" + label)


def _seal(root: Path, key: bytes) -> bytes:
    info = root.lstat()
    data = f"fixture-root-1/{info.st_dev}/{info.st_ino}".encode("ascii")
    return hmac.digest(key, data, hashlib.sha256)


def recover(root: Path, key: bytes) -> None:
    if not os.path.lexists(root):
        return
    checked(root, stat.S_IFDIR)
    # Interrupted preparation or final removal can leave the keyed directory
    # empty. rmdir is atomic and cannot discard newly appearing contents.
    if not any(root.iterdir()):
        root.rmdir()
        return
    receipt = checked(root / ".owned")
    if not hmac.compare_digest(receipt.read_bytes(), _seal(root, key)):
        raise ValueError("Fixture scratch ownership check failed")
    children = [p for p in root.iterdir() if p != receipt]
    if any(not re.fullmatch(r"cc-app-[a-z0-9_]{8}", p.name) for p in children):
        raise ValueError("Unexpected content in the fixture scratch directory")
    for child in children:
        checked(child, stat.S_IFDIR)
    for child in children:
        # Darwin's fd-based rmtree never follows symlinks inside the tree.
        if not shutil.rmtree.avoids_symlink_attacks:
            raise RuntimeError("Platform lacks descriptor-relative directory cleanup")
        shutil.rmtree(child)
    receipt.unlink()
    root.rmdir()


def prepare(root: Path, key: bytes) -> None:
    root.mkdir(mode=0o700)
    marker = root / ".owned"
    with marker.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(_seal(root, key))
        out.flush()
        os.fsync(out.fileno())
