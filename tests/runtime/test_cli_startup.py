"""Keep the real browser launchers independent of the fixture runtime."""

import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class LauncherStartupTests(unittest.TestCase):
    def test_browser_dispatch_skips_fixture_imports(self):
        # Use a clean interpreter so test discovery cannot preload the broker.
        probe = """
import sys
from packages.companion import cli

calls = []
cli.launch_browser = lambda root, shared_tab=False: calls.append((root, shared_tab))
for command in ("shared-tab-mcp", "browser-mcp"):
    if cli.main([command]) != 0:
        raise SystemExit(command + " failed")
if calls != [(cli.ROOT, True), (cli.ROOT, False)]:
    raise SystemExit("Unexpected launch arguments")
loaded = set(sys.modules).intersection({
    "packages.companion.broker", "packages.companion.ipc",
    "packages.protocol", "jsonschema",
})
if loaded:
    raise SystemExit("Fixture modules loaded: " + ", ".join(sorted(loaded)))
"""
        result = subprocess.run(
            [sys.executable, "-B", "-E", "-s", "-c", probe],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
