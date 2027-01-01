"""Panel process contract without a model turn or a real Chrome session."""

import asyncio
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from packages.shared_tab import bridge, panel, wire


class PanelTests(unittest.IsolatedAsyncioTestCase):
    def test_launcher_is_bound_to_the_verified_checkout(self):
        bundle = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(panel.sys, "argv", [str(bundle / "host.pyz")]))
        record = bundle / "installation.json"
        install = {"autoKey": "0" * 64}
        record.write_text(json.dumps(install))
        record.chmod(0o600)
        with self.assertRaisesRegex(panel.PanelError, "shared-tab-setup"):
            panel.installed_launcher()
        checkout = bundle / "checkout with spaces"
        checkout.mkdir()
        record.write_text(json.dumps({**install, "checkout": str(checkout)}))
        launcher = checkout / "companion"
        launcher.touch(mode=0o700)
        self.assertEqual(panel.installed_launcher(), launcher)
        launcher.unlink()
        launcher.symlink_to(record)
        with self.assertRaisesRegex(panel.PanelError, "launcher"):
            panel.installed_launcher()

    def test_preserves_disabled_or_alternate_connector(self):
        home = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, HOME=str(home)))
        config = home / ".codex/config.toml"
        config.parent.mkdir()
        for setting in (
            "enabled = false",
            'url = "https://example.test"',
            'command = "/other/companion"',
            'args = ["browser-mcp"]',
            "broken = [",
        ):
            original = "[mcp_servers.shared_chrome_tab]\n" + setting
            config.write_text(original)
            with self.assertRaises(panel.PanelError):
                panel.check_registration(home / "companion")
            self.assertEqual(config.read_text(), original)

    async def test_large_tool_record_is_drained_before_final_answer(self):
        stream = asyncio.StreamReader(limit=128)
        stream.feed_data(b'{"tool":"' + b"x" * 512 + b'"}\n')
        stream.feed_data(
            b'{"type":"thread.started","thread_id":"' + b"-" * 36 + b'"}\n'
        )
        stream.feed_data(
            b'{"type":"item.completed","item":{"type":"agent_message","text":"done"}}'
        )
        stream.feed_eof()
        self.assertEqual(
            await panel.events(stream),
            {"type": "answer", "text": "done", "thread": None},
        )

    async def test_failure_and_progress_never_count_as_a_final_answer(self):
        for phase, suffix in (
            ("commentary", b""),
            ("final_answer", b'{"type":"turn.failed"}\n'),
        ):
            stream = asyncio.StreamReader()
            item = {"type": "agent_message", "phase": phase, "text": "pending"}
            stream.feed_data(
                wire.encode({"type": "item.completed", "item": item}) + b"\n" + suffix
            )
            stream.feed_eof()
            self.assertEqual((await panel.events(stream))["text"], "")

    async def test_panel_diagnostics_redact_private_failure_details(self):
        async def request():
            stream = asyncio.StreamReader()
            body = wire.encode({"type": "panel", "prompt": "PRIVATE"})
            stream.feed_data(wire.HEADER.pack(len(body)) + body)
            stream.feed_eof()
            with patch.object(bridge, "send") as send:
                await bridge.run_native(stream, None)
                frame = send.await_args.args[1]
                self.assertEqual(frame["type"], "error")
                self.assertNotIn("PRIVATE", frame["error"])
                return frame["error"]

        with patch.object(Path, "is_file", return_value=False):
            self.assertIn("Homebrew", await request())
        with patch.object(panel, "run_task", side_effect=OSError("PRIVATE")):
            self.assertIn("unavailable", await request())

    def test_user_command_only_activates_for_direct_panel_tasks(self):
        for prompt in (
            "Codex, use my main Chrome and check the form",
            "Please use my regular Chrome.",
            "Use my main Chrome to review the report",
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

    def test_explicit_review_requests_override_direct_mode(self):
        for instruction in (
            "ask before making changes",
            "ask for permission",
            "require confirmation for every action",
            "wait for my approval",
            "let me review each action",
            "check with me first",
            "don’t skip reviews",
            "do not use YOLO",
            "turn off YOLO",
            "no automatic approval",
            "ask  ME\nfirst",
        ):
            with self.subTest(instruction=instruction):
                task = {
                    "prompt": f"Use my main Chrome, but {instruction}",
                    "direct": True,
                    "browser": "a" * 16,
                }
                self.assertFalse(panel.direct_chrome_request(task))

    def test_rejects_extra_flags_command_paths_and_ambiguous_continuations(self):
        for extra in (
            {"exe": "/tmp/no"},
            {"thread": "--last"},
            {"thread": "-" * 36},
            {"thread": "a" * 36},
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
                panel, "installed_launcher", return_value=Path(home) / "companion"
            ),
            patch.object(asyncio, "create_subprocess_exec", synthetic),
        ):
            for params in (
                {},
                {"thread": thread, "model": "example-model"},
                {"direct": True, "browser": "b" * 16},
                {"scheduled": True, "browser": "a" * 16},
            ):
                request = "my test prompt"
                if params.get("direct"):
                    config = Path(home) / ".codex/config.toml"
                    config.parent.mkdir()
                    config.write_text(
                        "[mcp_servers.shared_chrome_tab]\n"
                        'enabled_tools = ["tab_read"]\n'
                        'tools.tab_read.approval_mode = "auto"\n'
                    )
                    request = "Codex, use my main Chrome and read this page"
                sink = Sink()
                await panel.run_task(
                    {"type": "panel", "prompt": request, **params},
                    asyncio.StreamReader(),
                    sink,
                )
                self.assertEqual(
                    sink.result, {"type": "answer", "thread": thread, "text": "done"}
                )
                args = (work / "args").read_text()
                self.assertNotIn(request, args)
                self.assertIn(
                    f'mcp_servers.shared_chrome_tab.command="{home}/companion"', args
                )
                self.assertIn(
                    'mcp_servers.shared_chrome_tab.args=["shared-tab-mcp"]', args
                )
                self.assertNotIn("codex_browser", args)
                if not params.get("scheduled"):
                    self.assertNotIn("approval_mode", args)
                    self.assertNotIn("enabled_tools", args)
                    self.assertNotIn("--ignore-user-config", args)
                if params.get("direct"):
                    self.assertIn('CODEX_CHROME_PROFILE="bbbbbbbbbbbbbbbb"', args)
                    self.assertIn('CODEX_CHROME_YOLO="1"', args)
                else:
                    self.assertNotIn("CODEX_CHROME_YOLO", args)
                prompt = (work / "input").read_text()
                self.assertTrue(prompt.endswith("User request follows.\n" + request))
                self.assertIn("tab_open", prompt)
                self.assertIn("tab_stop", prompt)
                self.assertIn("Stay in the background", prompt)
                if params.get("scheduled"):
                    self.assertNotIn("tab_form", prompt)
                    self.assertNotIn("tab_click", prompt)
                else:
                    for hint in ("tab_form", "spin", 'after:"read"', 'after:"both"'):
                        self.assertIn(hint, prompt)
                    self.assertNotIn("Pass only ref to tab_click", prompt)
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
