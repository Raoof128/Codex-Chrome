"""Use the installed native executable in an isolated synthetic profile."""

import asyncio
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from packages.companion.registration import ROOT
from packages.companion.shared_tab_setup import configure, extension_path
from packages.shared_tab import automatic, bridge, wire


class AutomaticTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.enterContext(patch.dict(os.environ, HOME=home.name))
        self.directory = (
            Path(home.name)
            / "Library/Application Support/Google/Chrome/NativeMessagingHosts"
        )
        configure(ROOT, self.directory)
        self.bundle = extension_path(self.directory).parent
        self.key = automatic.installation_key(self.bundle, ROOT)
        self.session = bridge.Session()
        self.addAsyncCleanup(self.end_session)

    async def end_session(self):
        self.session.stop()

    async def native(self):
        host = await asyncio.create_subprocess_exec(
            self.bundle / "host.pyz",
            wire.EXTENSION_ORIGIN,
            cwd="/",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        async def shutdown():
            if host.returncode is None:
                host.stdin.close()
                await asyncio.wait_for(host.wait(), 5)
            self.assertEqual(await host.stderr.read(), b"")

        self.addAsyncCleanup(shutdown)
        await wire.send(host.stdin, {"type": "automatic"})
        self.assertEqual(
            (await asyncio.wait_for(wire.receive(host.stdout), 5))["type"], "ready"
        )
        return host

    async def command(self, host, session, op="start", **args):
        action = asyncio.create_task(session.action({"id": "local", "op": op, **args}))
        frame = await asyncio.wait_for(wire.receive(host.stdout), 3)
        self.assertEqual(frame["op"], op)
        self.assertNotEqual(frame["id"], "local")
        return action, frame

    async def test_multiple_chats_isolate_replies_and_revoke_on_eof(self):
        host = await self.native()
        other = bridge.Session()
        self.addCleanup(other.stop)
        first, a = await self.command(host, self.session)
        second, b = await self.command(host, other, "list")
        self.assertNotEqual(a["channel"], b["channel"])
        self.assertNotIn(self.key.hex(), str(a))
        for frame, title in [(b, "B"), (a, "A")]:
            await wire.send(
                host.stdin,
                {
                    "channel": frame["channel"],
                    "type": "result",
                    "id": frame["id"],
                    "ok": True,
                    "data": {"title": title},
                },
            )
        self.assertEqual((await second)["data"], {"title": "B"})
        self.assertEqual((await first)["data"], {"title": "A"})
        self.session.stop()
        ended = await asyncio.wait_for(wire.receive(host.stdout), 3)
        self.assertEqual(ended, {"channel": a["channel"], "type": "ended"})
        operation, write = await self.command(
            host, other, "fill", ref="r1", text="sample"
        )
        self.assertEqual(write["channel"], b["channel"])
        await wire.send(host.stdin, {"type": "stop", "channel": b["channel"]})
        with self.assertRaisesRegex(wire.WireError, "Check the outcome"):
            await asyncio.wait_for(operation, 3)
        self.assertFalse(other.auto.connected)
        with self.assertRaises(wire.WireError):
            await other.action({"id": "local", "op": "read"})

    async def test_finish_reaches_chrome_and_keeps_only_tab_counts(self):
        host = await self.native()
        self.assertEqual(await self.session.finish(False), {})
        for quiet in (False, True):
            await self.session.auto.connect(bridge.rendezvous_dir())
            profile = {"CODEX_CHROME_PROFILE": "panel"} if quiet else {}
            with patch.dict(os.environ, profile):
                ending = asyncio.create_task(self.session.finish(True))
                frame = await asyncio.wait_for(wire.receive(host.stdout), 3)
            self.assertEqual((frame["op"], frame["closeTabs"]), ("finish", True))
            self.assertEqual(frame.get("quiet", False), quiet)
            await wire.send(
                host.stdin,
                {
                    "channel": frame["channel"],
                    "type": "result",
                    "id": frame["id"],
                    "ok": True,
                    "data": {"closedTabs": 2, "openTabs": True, "title": "page"},
                },
            )
            self.assertEqual(await asyncio.wait_for(ending, 3), {"closedTabs": 2})

    async def test_an_older_extension_only_loses_the_tidy_up(self):
        host = await self.native()
        await self.session.auto.connect(bridge.rendezvous_dir())
        ending = asyncio.create_task(self.session.finish(False))
        frame = await asyncio.wait_for(wire.receive(host.stdout), 3)
        await wire.send(
            host.stdin,
            {
                "channel": frame["channel"],
                "type": "result",
                "id": frame["id"],
                "ok": False,
                "error": "Unsupported shared-tab request.",
            },
        )
        self.assertEqual(await asyncio.wait_for(ending, 3), {})

    async def test_discovery_and_switch_require_real_connected_profile_ids(self):
        await self.native()
        await self.native()

        async def call(op, **params):
            return (await self.session.action({"id": "r", "op": op, **params}))["data"]

        profiles = await call("browsers")
        self.assertEqual(len(profiles["browsers"]), 2)
        first, second = profiles["browsers"]
        self.assertEqual(
            (await call("select_browser", browser=first))["browser"], first
        )
        self.assertEqual((await call("switch_browser"))["browser"], second)
        with self.assertRaises(wire.WireError):
            await call("select_browser", browser="unrelated")
        self.assertEqual((await call("browsers"))["current"], second)

    async def test_explicit_selection_authenticates_only_the_requested_profile(self):
        await self.native()
        await self.native()

        async def call(op, **params):
            return (await self.session.action({"id": "r", "op": op, **params}))["data"]

        with patch.object(
            asyncio, "open_unix_connection", wraps=asyncio.open_unix_connection
        ) as dial:
            first, second = (await call("browsers"))["browsers"]
            self.assertEqual(dial.await_count, 2)
            for profile in ({}, {"CODEX_CHROME_PROFILE": first}):
                with patch.dict(os.environ, profile):
                    dial.reset_mock()
                    selected = await call("select_browser", browser=first)
                    self.assertEqual(selected["browser"], first)
                    dial.assert_awaited_once()

            dial.reset_mock()
            with patch.dict(os.environ, CODEX_CHROME_PROFILE=first):
                with self.assertRaisesRegex(wire.WireError, "panel task"):
                    await call("select_browser", browser=second)
            dial.assert_not_awaited()
            self.assertEqual(self.session.auto.browser, first)

    async def test_explicit_selection_rechecks_socket_ownership_after_listing(self):
        await self.native()
        (path,) = bridge.rendezvous_dir().glob(automatic.prefix(self.key) + "*")
        listing = await self.session.action({"id": "r", "op": "browsers"})
        (choice,) = listing["data"]["browsers"]
        lstat = Path.lstat

        def foreign_owner(candidate):
            info = lstat(candidate)
            if candidate == path:
                return SimpleNamespace(st_mode=info.st_mode, st_uid=info.st_uid + 1)
            return info

        with (
            patch.object(Path, "lstat", foreign_owner),
            patch.object(asyncio, "open_unix_connection") as dial,
        ):
            with self.assertRaisesRegex(wire.WireError, "Choose a connected browser"):
                await self.session.action(
                    {"id": "r", "op": "select_browser", "browser": choice}
                )
            dial.assert_not_awaited()
        self.assertFalse(self.session.auto.connected)

    async def test_stale_selection_does_not_probe_or_replace_another_profile(self):
        first = await self.native()
        (stale,) = (await self.session.action({"id": "r", "op": "browsers"}))[
            "data"
        ]["browsers"]
        first.stdin.close()
        await asyncio.wait_for(first.wait(), 5)
        await self.native()
        await self.session.auto.connect(bridge.rendezvous_dir())
        current = self.session.auto.peer
        with patch.object(
            asyncio, "open_unix_connection", wraps=asyncio.open_unix_connection
        ) as dial:
            with self.assertRaisesRegex(wire.WireError, "Choose a connected browser"):
                await self.session.action(
                    {"id": "r", "op": "select_browser", "browser": stale}
                )
            dial.assert_not_awaited()
        self.assertIs(self.session.auto.peer, current)
        self.assertTrue(self.session.auto.connected)

    async def test_full_size_unicode_and_explicit_page_scroll_cross_native_frames(self):
        host = await self.native()
        await self.session.auto.connect(bridge.rendezvous_dir())
        # Three UTF-8 bytes per UTF-16 unit exercise the largest ordinary draft.
        draft = "文" * 32_000
        extracted = "語" * 24_000
        for op, args, data in (
            ("fill", {"ref": "r1", "text": draft}, {"filled": True}),
            ("text", {"limit": 24_000}, {"text": extracted}),
            (
                "scroll",
                {"direction": "down", "pixels": 500, "target": "page"},
                {"moved": True},
            ),
        ):
            action, frame = await self.command(host, self.session, op, **args)
            self.assertEqual({key: frame[key] for key in args}, args)
            await wire.send(
                host.stdin,
                {
                    "type": "result",
                    "channel": frame["channel"],
                    "id": frame["id"],
                    "ok": True,
                    "data": data,
                },
            )
            self.assertEqual((await asyncio.wait_for(action, 3))["data"], data)

    async def test_manual_panel_never_defaults_to_another_connected_profile(self):
        await self.native()
        with patch.dict(os.environ, CODEX_CHROME_PROFILE="manual"):
            result = await self.session.action({"op": "browsers", "id": "panel"})
            self.assertEqual(result["data"]["browsers"], [])
            with self.assertRaisesRegex(wire.WireError, "panel task"):
                await self.session.action({"op": "switch_browser", "id": "panel"})
            result = await self.session.action({"op": "start", "id": "panel"})
            self.assertEqual(result["data"]["state"], "waiting")
            self.assertFalse(self.session.auto.connected)

    async def test_disconnect_requires_explicit_choice_before_using_another_profile(
        self,
    ):
        first = await self.native()

        async def call(op, **params):
            return (await self.session.action({"id": "r", "op": op, **params}))["data"]

        (original,) = (await call("browsers"))["browsers"]
        await call("select_browser", browser=original)
        first.stdin.close()
        await asyncio.wait_for(first.wait(), 5)
        await self.native()
        (other,) = (await call("browsers"))["browsers"]
        self.assertNotEqual(original, other)
        with self.assertRaisesRegex(wire.WireError, "disconnected"):
            await asyncio.wait_for(call("list"), 3)
        self.assertFalse(self.session.auto.connected)
        await call("select_browser", browser=other)
        self.assertEqual(self.session.auto.browser, other)
        self.session.stop()
        self.assertIsNone(self.session.auto.browser)

    async def test_panel_chooses_its_own_profile_and_rejects_disconnected_id(self):
        first = await self.native()
        (browser,) = (await self.session.action({"id": "list", "op": "browsers"}))[
            "data"
        ]["browsers"]
        await self.native()
        profiles = await self.session.action({"id": "list", "op": "browsers"})
        (other,) = set(profiles["data"]["browsers"]) - {browser}
        with patch.dict(os.environ, CODEX_CHROME_PROFILE="0" * 16):
            with self.assertRaisesRegex(wire.WireError, "disconnected"):
                await self.session.action({"id": "old", "op": "list"})
        with patch.dict(os.environ, CODEX_CHROME_PROFILE=browser):
            profiles = await self.session.action({"id": "list", "op": "browsers"})
            self.assertEqual(profiles["data"]["browsers"], [browser])
            with self.assertRaisesRegex(wire.WireError, "panel task"):
                await self.session.action(
                    {"id": "wrong", "op": "select_browser", "browser": other}
                )
            action, frame = await self.command(first, self.session, "list")
            await wire.send(
                first.stdin,
                {
                    "type": "result",
                    "id": frame["id"],
                    "channel": frame["channel"],
                    "ok": True,
                    "data": {"tabs": []},
                },
            )
            self.assertEqual((await action)["data"], {"tabs": []})
            self.assertEqual(self.session.auto.browser, browser)

    async def test_wrong_proof_and_reused_handshake_are_rejected(self):
        await self.native()
        (path,) = bridge.rendezvous_dir().glob(automatic.prefix(self.key) + "*")
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        old = None
        for _ in range(2):
            source, peer = await asyncio.open_unix_connection(str(path))
            try:
                nonce = (await wire.receive(source))["challenge"]
                await wire.send(peer, {"client": old or "incorrect"})
                self.assertEqual(await asyncio.wait_for(source.read(), 2), b"")
                old = automatic.proof(self.key, "client", nonce)
            finally:
                peer.close()
                await peer.wait_closed()

    async def test_ambiguous_profiles_do_not_receive_commands(self):
        await self.native()
        await self.native()
        with self.assertRaisesRegex(wire.WireError, "Multiple Chrome profiles"):
            await self.session.action(
                {"op": "open", "id": "r", "url": "https://example.test/"}
            )
        self.assertFalse(self.session.auto.connected)
        manual = await self.session.action({"op": "start", "id": "r", "manual": True})
        self.assertEqual(manual["data"]["state"], "waiting")

    async def test_waiting_code_is_retired_after_enabling_automatic_access(self):
        waiting = await self.session.action({"op": "start", "id": "r"})
        code = waiting["data"]["code"]
        host = await self.native()
        action, frame = await self.command(host, self.session)
        self.assertNotIn(code, bridge.waiting_codes())
        await wire.send(
            host.stdin,
            {
                "type": "result",
                "channel": frame["channel"],
                "id": frame["id"],
                "ok": True,
                "data": {"state": "paired", "mode": "automatic"},
            },
        )
        self.assertEqual((await action)["data"]["mode"], "automatic")

    async def test_wrong_checkout_or_public_installation_key_is_refused(self):
        with self.assertRaises(wire.WireError):
            automatic.installation_key(self.bundle, self.directory)
        record = self.bundle / "installation.json"
        record.chmod(0o644)
        with self.assertRaises(wire.WireError):
            automatic.installation_key(self.bundle)
        record.chmod(0o600)
        data = json.loads(record.read_bytes())
        data["autoKey"] = "wrong"
        record.write_text(json.dumps(data))
        self.assertFalse(await self.session.auto.connect(bridge.rendezvous_dir()))

    async def test_no_browser_side_effects_for_bad_commands(self):
        for request in [
            {"op": "open", "url": "file:///test"},
            {"op": "navigate", "url": "https://u:p@example.org"},
            {"op": "open", "url": "https://example.org\\@host"},
            {"op": "list", "origin": "https://site/path"},
            {"op": "select", "tab": 1},
            {"op": "close", "tabId": 3},
            {"op": "start", "manual": "no"},
            {"op": "select_option", "ref": "ok", "option": "abc\n"},
            {"op": "screenshot", "window": 2},
            {"op": "computer", "ref": "xy", "action": "left_click", "x": 34},
            {
                "op": "computer",
                "ref": "xy",
                "action": "key",
                "key": "Enter",
                "repeat": 2,
            },
            {
                "op": "computer",
                "ref": "xy",
                "action": "key",
                "key": "ArrowDown",
                "repeat": 11,
            },
        ]:
            with (
                self.subTest(op=request["op"]),
                self.assertRaises(wire.WireError) as error,
            ):
                await self.session.action({"id": "op", **request})
            self.assertNotEqual(str(error.exception), automatic.OFFLINE)
