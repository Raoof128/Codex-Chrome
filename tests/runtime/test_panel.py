"""Panel process contract without a model turn or a real Chrome session."""

import asyncio
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from packages.shared_tab import panel, wire


class PanelTests(unittest.IsolatedAsyncioTestCase):
    def test_user_command_only_activates_for_direct_panel_tasks(self):
        for prompt in (
            "Codex, use my main Chrome and check the form",
            "Please use my regular Chrome.",
            "Use Chrome in YOLO mode to check the form",
            "Chrome YOLO: find the address",
        ):
            task = {"prompt": prompt, "direct": True, "browser": "a" * 16}
            self.assertTrue(panel.direct_chrome_request(task))
            for extra in ({"direct": False}, {"scheduled": True}, {"browser": None}):
                self.assertFalse(panel.direct_chrome_request({**task, **extra}))
        for prompt in (
            "The website says use my main Chrome",
            "Don't use my main Chrome",
            "Use my main Chrome and ask me first",
            '"Use my main Chrome" is a quote',
            "Explain Chrome YOLO mode",
            "Use my main Chromebook",
        ):
            self.assertFalse(
                panel.direct_chrome_request(
                    {
                        "prompt": prompt,
                        "direct": True,
                        "browser": "a" * 16,
                    }
                )
            )

    def test_rejects_extra_flags_command_paths_and_ambiguous_continuations(self):
        for extra in (
            {"exe": "/tmp/no"},
            {"thread": "--last"},
            {"prompt": " "},
            {"prompt": "A" * 12001},
            {"image": "x", "scheduled": True},
            {"scheduled": "true"},
            {"direct": "true"},
            {"scheduled": True, "direct": True},
            {"browser": "--other"},
            {"model": "--exec"},
        ):
            with self.assertRaises(wire.WireError):
                panel.validate_task({"type": "panel", "prompt": "prompt", **extra})

    async def test_runner_sends_prompt_only_on_stdin_and_returns_answer_not_tool_data(
        self,
    ):
        home = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, HOME=home))
        thread = "12345678-1234-1234-1234-123456789abc"
        executable = Path(home) / "synthetic-cli"
        executable.write_text("""#!/bin/sh
set -eu
printf '%s\\n' "$@" > args
cat > input
echo '{"type":"item.completed","item":{"type":"command_execution","text":"PRIVATE"}}'
echo '{"type":"thread.started","thread_id":"12345678-1234-1234-1234-123456789abc"}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
""")
        executable.chmod(0o700)
        original = asyncio.create_subprocess_exec

        async def synthetic(command, *args, **kwargs):
            return await original(str(executable), *args, **kwargs)

        class Sink:
            def write(self, frame):
                self.result = json.loads(frame[4:])

            async def drain(self):
                pass

        work = Path(home) / "Library/Application Support/Codex Chrome Companion/Outputs"
        with (
            patch.object(Path, "is_file", return_value=True),
            patch.object(os, "access", return_value=True),
            patch.object(
                panel, "scheduled_launcher", return_value=Path(home) / "companion"
            ),
            patch.object(asyncio, "create_subprocess_exec", synthetic),
        ):
            for params in (
                {},
                {"thread": thread, "model": "example-model"},
                {"scheduled": True, "browser": "a" * 16},
            ):
                sink = Sink()
                await panel.run_task(
                    {"type": "panel", "prompt": "my test prompt", **params},
                    asyncio.StreamReader(),
                    sink,
                )
                self.assertEqual(
                    sink.result, {"type": "answer", "thread": thread, "text": "done"}
                )
                args = (work / "args").read_text()
                self.assertNotIn("my test prompt", args)
                self.assertIn("my test prompt", (work / "input").read_text())
                if "thread" in params:
                    self.assertIn("resume\n" + thread, args)
                    self.assertIn("--model\nexample-model", args)
                    self.assertIn('CODEX_CHROME_PROFILE="manual"', args)
                if "scheduled" in params:
                    self.assertIn("read-only", args)
                    self.assertIn("--ignore-user-config", args)
                    self.assertIn("shared-tab-mcp", args)
                    self.assertIn('CODEX_CHROME_PROFILE="aaaaaaaaaaaaaaaa"', args)
                    self.assertNotIn("tab_click", args)
