"""The Chrome host is limited to one extension and runs from its installed copy."""

import base64
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from packages.companion.registration import ROOT
from packages.companion.shared_tab_setup import _descriptor, configure, extension_path
from packages.shared_tab import EXTENSION_ID, HOST_NAME
from packages.shared_tab.wire import EXTENSION_ORIGIN, HEADER


# Keep readiness last to exercise a mixed inventory during the 0.14.0 test.
POST_0140_FILES = (
    "cdp.mjs",
    "commands.mjs",
    "dialogs.mjs",
    "form.mjs",
    "frames.mjs",
    "hud.js",
    "pixel.mjs",
    "rank.mjs",
    "script.mjs",
    "readiness.mjs",
)


class ChromeHostSetupTests(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.tmp = Path(workspace.name)
        self.root = self.tmp / "Checkout with space"
        shutil.copytree(
            ROOT / "extension/shared-tab", self.root / "extension/shared-tab"
        )
        shutil.copytree(
            ROOT / "packages/shared_tab",
            self.root / "packages/shared_tab",
            ignore=shutil.ignore_patterns("__pycache__"),
        )
        self.directory = self.tmp / "Chrome Profile" / "NativeMessagingHosts"
        self.entry = self.directory / f"{HOST_NAME}.json"
        self.extension = extension_path(self.directory)

    def configure(self, **kwargs):
        configure(self.root, self.directory, **kwargs)

    def test_matches_extension_and_is_idempotent(self):
        self.configure(remove=True)
        self.assertFalse(self.directory.exists())
        self.configure()
        manifest = json.loads((self.extension / "manifest.json").read_bytes())
        digest = hashlib.sha256(
            base64.b64decode(manifest["key"], validate=True)
        ).hexdigest()[:32]
        self.assertEqual("".join(chr(97 + int(n, 16)) for n in digest), EXTENSION_ID)
        config = json.loads(self.entry.read_bytes())
        self.assertEqual(config["allowed_origins"], [EXTENSION_ORIGIN])
        host = Path(config["path"])
        self.assertEqual(host, self.extension.parent / "host.pyz")
        self.assertEqual(host.stat().st_mode & 0o777, 0o700)
        original = [p.stat().st_ino for p in (self.entry, self.extension, host)]
        self.configure()
        self.assertEqual(
            [p.stat().st_ino for p in (self.entry, self.extension, host)], original
        )
        self.configure(remove=True)
        self.assertFalse(self.entry.exists())
        self.assertFalse(self.extension.parent.exists())

    def test_installed_host_only_accepts_chrome_origin_and_runs_without_checkout(self):
        self.configure()
        host = json.loads(self.entry.read_bytes())["path"]
        self.root.rename(self.tmp / "moved source")
        for args in ([], ["--session"], ["chrome-extension://different/"]):
            run = subprocess.run(
                [host, *args], cwd="/", input=b"", capture_output=True, timeout=5
            )
            self.assertEqual((run.returncode, run.stdout, run.stderr), (2, b"", b""))
        # Connecting a real session proves imports and interpreter selection work
        # without the checkout or its .venv on Python's import path.
        with subprocess.Popen(
            [sys.executable, "-B", "-m", "packages.shared_tab.bridge", "--session"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=ROOT,
        ) as session:
            try:
                session.stdin.write(b'{"id":"r1","op":"start","manual":true}\n')
                session.stdin.flush()
                code = json.loads(session.stdout.readline())["data"]["code"]
                data = json.dumps(
                    {"type": "pair", "code": code, "origin": "https://example.test"}
                ).encode()
                run = subprocess.run(
                    [host, EXTENSION_ORIGIN, "--parent-window=0"],
                    input=HEADER.pack(len(data)) + data,
                    cwd="/",
                    capture_output=True,
                    timeout=5,
                    env={
                        "PATH": "/usr/bin:/bin",
                        "PYTHONPATH": str(self.tmp),
                        "PYTHONHOME": "invalid",
                    },
                )
                self.assertEqual((run.returncode, run.stderr), (0, b""))
                self.assertEqual(
                    len(run.stdout) - HEADER.size,
                    HEADER.unpack(run.stdout[: HEADER.size])[0],
                )
                self.assertEqual(
                    json.loads(run.stdout[HEADER.size :]), {"type": "paired"}
                )
            finally:
                session.communicate(timeout=5)

    def test_installed_host_supports_interpreter_path_with_spaces_and_apostrophe(self):
        interpreter = self.tmp / "User's Python 3"
        interpreter.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} "$@"\n')
        interpreter.chmod(0o700)
        with patch.object(sys, "executable", str(interpreter)):
            self.configure()
        host = json.loads(self.entry.read_bytes())["path"]
        run = subprocess.run(
            [host, EXTENSION_ORIGIN], input=b"", capture_output=True, timeout=5
        )
        self.assertEqual((run.returncode, run.stderr), (0, b""))
        self.assertEqual(json.loads(run.stdout[HEADER.size :])["type"], "error")

    def test_migrate_old_descriptor_then_replace_complete_installed_bundle(self):
        self.directory.mkdir(parents=True)
        self.entry.write_bytes(_descriptor(self.root / "script/shared_tab_native.sh"))
        self.configure()
        initial_entry = self.entry.read_bytes()
        initial_directory = self.extension.parent.stat().st_ino
        page = self.root / "extension/shared-tab/page.mjs"
        page.write_bytes(page.read_bytes() + b"\n// fixture update\n")
        self.configure()
        self.assertNotEqual(self.extension.parent.stat().st_ino, initial_directory)
        self.assertEqual(self.entry.read_bytes(), initial_entry)
        self.assertEqual((self.extension / "page.mjs").read_bytes(), page.read_bytes())
        self.assertEqual(
            set(p.name for p in self.directory.iterdir()),
            {self.entry.name, self.extension.parent.name},
        )
        self.configure(remove=True)

    def test_refuses_foreign_descriptor_and_checkout(self):
        self.configure()
        for remove in (True, False):
            with self.assertRaisesRegex(ValueError, "Another checkout"):
                configure(self.tmp / "elsewhere", self.directory, remove=remove)
        self.entry.write_text("{}")
        for remove in (True, False):
            with self.assertRaisesRegex(ValueError, "Another installation"):
                self.configure(remove=remove)
        self.assertEqual(self.entry.read_text(), "{}")
        self.assertTrue(self.extension.exists())

    def test_preserves_unknown_content_and_modified_generated_files(self):
        self.configure()
        personal = self.extension / "unexpected.json"
        personal.write_text("keep me")
        for remove in (True, False):
            with self.assertRaisesRegex(ValueError, "Unexpected files"):
                self.configure(remove=remove)
            self.assertEqual(personal.read_text(), "keep me")
        personal.unlink()
        known = self.extension / "popup.html"
        known.write_text("keep this edit")
        with self.assertRaisesRegex(ValueError, "modified"):
            self.configure(remove=True)
        self.assertEqual(known.read_text(), "keep this edit")
        self.assertTrue(self.entry.exists())

    def test_refuses_symlinked_or_publicly_writable_payload(self):
        self.configure()
        member = self.extension / "worker.mjs"
        member.unlink()
        outsider = self.tmp / "outside"
        outsider.write_text("unrelated")
        member.symlink_to(outsider)
        with self.assertRaises(PermissionError):
            self.configure(remove=True)
        self.assertEqual(outsider.read_text(), "unrelated")
        member.unlink()
        member.write_bytes((self.root / "extension/shared-tab/worker.mjs").read_bytes())
        os.chmod(member, 0o622)
        with self.assertRaises(PermissionError):
            self.configure(remove=True)

    def test_upgrade_verified_0152_installs_readiness_and_preserves_profile_key(self):
        self.configure()
        record = self.extension.parent / "installation.json"
        old = json.loads(record.read_bytes())
        module = self.extension / "readiness.mjs"
        expected = (self.root / "extension/shared-tab/readiness.mjs").read_bytes()
        self.assertEqual(module.read_bytes(), expected)
        module.unlink()
        # The files now look like 0.15.2 but the current receipt still lists the module.
        for remove in (True, False):
            with self.assertRaisesRegex(ValueError, "Another checkout"):
                self.configure(remove=remove)
        del old["sha256"]["extension/readiness.mjs"]
        manifest = self.extension / "manifest.json"
        previous = json.loads(manifest.read_bytes())
        previous["version"] = "0.15.2"
        manifest.write_text(json.dumps(previous))
        old["sha256"]["extension/manifest.json"] = hashlib.sha256(
            manifest.read_bytes()
        ).hexdigest()
        record.write_text(json.dumps(old))
        with self.assertRaisesRegex(ValueError, "Another checkout"):
            configure(self.tmp / "elsewhere", self.directory)
        self.configure()
        updated = json.loads(record.read_bytes())
        self.assertEqual(updated["autoKey"], old["autoKey"])
        self.assertEqual(module.read_bytes(), expected)
        self.assertEqual(
            updated["sha256"]["extension/readiness.mjs"],
            hashlib.sha256(expected).hexdigest(),
        )
        module.write_bytes(b"local edit")
        for remove in (True, False):
            with self.assertRaisesRegex(ValueError, "modified"):
                self.configure(remove=remove)
            self.assertEqual(module.read_bytes(), b"local edit")

    def test_upgrade_verified_0131_installs_effects_and_preserves_profile_key(self):
        self.configure()
        record = self.extension.parent / "installation.json"
        old = json.loads(record.read_bytes())
        script = self.extension / "effects.js"
        script.unlink()
        # A damaged current installation must not pass as a verified old one.
        with self.assertRaises(ValueError):
            self.configure()
        del old["sha256"]["extension/effects.js"]
        for name in POST_0140_FILES:
            del old["sha256"]["extension/" + name]
            (self.extension / name).unlink()
        manifest = self.extension / "manifest.json"
        previous = json.loads(manifest.read_bytes())
        previous["version"] = "0.13.1"
        manifest.write_text(json.dumps(previous))
        old["sha256"]["extension/manifest.json"] = hashlib.sha256(
            manifest.read_bytes()
        ).hexdigest()
        record.write_text(json.dumps(old))
        self.configure()
        updated = json.loads(record.read_bytes())
        self.assertEqual(updated["autoKey"], old["autoKey"])
        self.assertEqual(
            manifest.read_bytes(),
            (self.root / "extension/shared-tab/manifest.json").read_bytes(),
        )
        expected = (self.root / "extension/shared-tab/effects.js").read_bytes()
        self.assertEqual(script.read_bytes(), expected)
        self.assertEqual(
            updated["sha256"]["extension/effects.js"],
            hashlib.sha256(expected).hexdigest(),
        )

    def test_upgrade_verified_0140_installs_browser_control_files(self):
        self.configure()
        record = self.extension.parent / "installation.json"
        old = json.loads(record.read_bytes())
        for name in POST_0140_FILES:
            # A partial set must be refused even when its recorded hashes match.
            with self.subTest(missing=name):
                del old["sha256"]["extension/" + name]
                (self.extension / name).unlink()
                record.write_text(json.dumps(old))
                if name != POST_0140_FILES[-1]:
                    with self.assertRaisesRegex(ValueError, "Unexpected files"):
                        self.configure()
        self.configure()
        updated = json.loads(record.read_bytes())
        self.assertEqual(updated["autoKey"], old["autoKey"])
        for name in (*POST_0140_FILES, "effects.js", "worker.mjs"):
            self.assertEqual(
                (self.extension / name).read_bytes(),
                (self.root / "extension/shared-tab" / name).read_bytes(),
            )

    def test_upgrade_panel_preserves_the_profile_key_and_installs_local_art(self):
        self.configure()
        record = self.extension.parent / "installation.json"
        old = json.loads(record.read_bytes())
        assets = (*POST_0140_FILES, "effects.js", "ui.mjs", "ui.css", "flight.svg")
        for name in assets:
            del old["sha256"]["extension/" + name]
            (self.extension / name).unlink()
        record.write_text(json.dumps(old))
        self.configure()
        self.assertTrue(json.loads(record.read_bytes())["autoKey"] == old["autoKey"])
        for name in assets:
            self.assertEqual(
                (self.extension / name).read_bytes(),
                (self.root / "extension/shared-tab" / name).read_bytes(),
            )

    def test_upgrade_verified_pre_scroll_installation(self):
        self._check_legacy_upgrade(has_scroll=False)

    def test_upgrade_verified_legacy_installation_with_scroll(self):
        self._check_legacy_upgrade(has_scroll=True)

    def _check_legacy_upgrade(self, *, has_scroll: bool):
        self.configure()
        record = self.extension.parent / "installation.json"
        previous = json.loads(record.read_bytes())
        for name in (
            *POST_0140_FILES,
            "effects.js",
            "flight.svg",
            "ui.mjs",
            "ui.css",
            "automatic.mjs",
            "inspector.mjs",
            "panel.html",
            "panel.css",
            "panel.mjs",
            "workflows.mjs",
            "policy.json",
            "gif.mjs",
        ):
            del previous["sha256"]["extension/" + name]
            (self.extension / name).unlink()
        previous.pop("autoKey")
        if not has_scroll:
            del previous["sha256"]["extension/scroll.mjs"]
            (self.extension / "scroll.mjs").unlink()
        record.write_text(json.dumps(previous))
        self.configure()
        for name in ("scroll.mjs", "readiness.mjs"):
            self.assertEqual(
                (self.extension / name).read_bytes(),
                (self.root / "extension/shared-tab" / name).read_bytes(),
            )
