"""Exercise the actual native and MCP bridge processes with synthetic tab data."""

import asyncio
import os
from pathlib import Path
import signal
import sys
import tempfile
import unittest
from unittest.mock import patch

from packages.shared_tab import bridge, wire

ROOT = Path(__file__).resolve().parents[2]


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        # An installed profile must never be considered by a synthetic chat.
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.home = home.name

    async def proc(self, *args):
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            "-B",
            "-m",
            "packages.shared_tab.bridge",
            *args,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=ROOT,
            env={**os.environ, "HOME": self.home},
        )

        async def cleanup():
            if process.returncode is None:
                process.stdin.close()
                try:
                    await asyncio.wait_for(process.wait(), 3)
                except TimeoutError:
                    process.kill()
                    await process.wait()
            self.assertEqual(await process.stderr.read(), b"")

        self.addAsyncCleanup(cleanup)
        return process

    async def request(self, proc, op, **params):
        identifier = f"call-{op}"
        proc.stdin.write(wire.encode({"id": identifier, "op": op, **params}) + b"\n")
        await proc.stdin.drain()
        result = wire.decode(await asyncio.wait_for(proc.stdout.readline(), timeout=5))
        self.assertEqual(result["id"], identifier)
        return result

    async def pair(self, code, origin="https://shop.example"):
        native = await self.proc("--native", wire.EXTENSION_ORIGIN)
        await wire.send(native.stdin, {"type": "pair", "code": code, "origin": origin})
        return native, await asyncio.wait_for(wire.receive(native.stdout), timeout=5)

    async def test_yolo_offline_never_falls_back_to_a_code_unless_manual(self):
        with patch.dict(os.environ, {"CODEX_CHROME_YOLO": "1"}):
            proc = await self.proc("--session")
        self.assertFalse((await self.request(proc, "start", chromeYolo=True))["ok"])
        self.assertFalse((await self.request(proc, "start"))["ok"])
        self.assertEqual((await self.request(proc, "status"))["data"]["state"], "idle")
        paired = await self.request(proc, "start", manual=True)
        self.assertRegex(paired["data"]["code"], r"^[0-9]{8}$")

    async def test_standby_survives_chat_changes_and_cannot_dispatch(self):
        native = await self.proc("--native", wire.EXTENSION_ORIGIN)
        await wire.send(native.stdin, {"type": "standby"})
        self.assertEqual(await wire.receive(native.stdout), {"type": "ready"})

        async def offers():
            await wire.send(native.stdin, {"type": "offers"})
            return (await asyncio.wait_for(wire.receive(native.stdout), 5))["codes"]

        session = await self.proc("--session")
        code = (await self.request(session, "start"))["data"]["code"]
        self.assertIn(code, await offers())
        self.assertFalse((await self.request(session, "read"))["ok"])
        await self.request(session, "stop")
        self.assertNotIn(code, await offers())
        await wire.send(native.stdin, {"type": "command", "op": "read"})
        await asyncio.wait_for(native.wait(), 5)
        self.assertEqual(await native.stdout.read(), b"")

    async def test_real_native_framing_two_chats_and_one_use_codes(self):
        first = await self.proc("--session")
        second = await self.proc("--session")
        code = (await self.request(first, "start"))["data"]["code"]
        other_code = (await self.request(second, "start"))["data"]["code"]
        self.assertNotEqual(code, other_code)
        self.assertEqual((await self.request(first, "start"))["data"]["code"], code)
        self.assertEqual(
            (await self.request(first, "status"))["data"], {"state": "waiting"}
        )
        self.assertEqual((bridge.rendezvous_dir() / code).stat().st_mode & 0o777, 0o600)
        _, denied = await self.pair(code, "https://user:pw@shop.example/path")
        self.assertEqual(denied["type"], "error")
        native, hello = await self.pair(code)
        self.assertEqual(hello, {"type": "paired"})
        _, reused = await self.pair(code)
        self.assertEqual(reused["type"], "error")
        self.assertEqual(
            (await self.request(first, "status"))["data"],
            {"state": "paired", "origin": "https://shop.example"},
        )
        self.assertEqual(
            (await self.request(second, "status"))["data"], {"state": "waiting"}
        )
        self.assertFalse((await self.request(second, "read"))["ok"])
        self.assertFalse(
            (await self.request(first, "fill", ref="r1", text="x" * 32001))["ok"]
        )
        self.assertFalse(
            (await self.request(first, "click", ref="//span", text="x"))["ok"]
        )
        pane = "12345678-1234-4234-9234-123456789abc"
        for invalid in [
            {"region": "selector"},
            {"scope": "main", "region": pane},
            {"query": " "},
            {"snapshot": "x" * 64},
            {"offset": 500001},
            {"limit": True},
        ]:
            self.assertFalse((await self.request(first, "text", **invalid))["ok"])
        for op, params in [
            ("text", {"region": pane, "query": "phrase", "limit": 24000}),
            ("text", {"scope": "main", "snapshot": "a" * 64, "offset": 240000}),
            ("read", {}),
            ("scroll", {"direction": "down", "pixels": 500}),
            ("scroll", {"direction": "bottom", "target": "page"}),
            ("scroll_region", {"region": pane, "direction": "up", "pixels": 100}),
            ("read", {"query": "Pencils [2] + 🛒"}),
            ("read", {"query": "Schedule", "timeoutMs": 250}),
            ("read", {"query": "زمان", "timeoutMs": 5000}),
            ("read", {"query": "Schedule", "timeoutMs": 250, "literalWait": True}),
            ("read", {"query": "زمان", "timeoutMs": 5000, "literalWait": True}),
            ("fill", {"ref": "r1", "text": "pencils"}),
            ("fill", {"ref": "r1", "text": "界" * 32000}),
            ("fill", {"ref": "r1", "text": "می\u200cروم\n" + "👋" * 500}),
            ("click", {"ref": "r2"}),
        ]:
            call = asyncio.create_task(self.request(first, op, **params))
            command = await asyncio.wait_for(wire.receive(native.stdout), 5)
            self.assertEqual(command["op"], op)
            self.assertNotEqual(command["id"], "call-" + op)
            self.assertEqual(
                {k: v for k, v in command.items() if k not in ("type", "id", "op")},
                params,
            )
            await wire.send(
                native.stdin,
                {
                    "type": "result",
                    "id": command["id"],
                    "ok": True,
                    "data": {"accepted": True},
                },
            )
            self.assertTrue((await call)["data"]["accepted"])
        self.assertEqual((await self.request(first, "stop"))["data"], {"state": "idle"})
        await asyncio.wait_for(native.wait(), 5)
        self.assertEqual(
            (await self.request(second, "stop"))["data"], {"state": "idle"}
        )

    async def test_disconnect_mid_action_and_out_of_order_result(self):
        session = await self.proc("--session")
        for disconnect in (True, False):
            code = (await self.request(session, "start"))["data"]["code"]
            native, _ = await self.pair(code)
            change = asyncio.create_task(self.request(session, "click", ref="r1"))
            await asyncio.wait_for(wire.receive(native.stdout), 5)
            if disconnect:
                native.stdin.close()
            else:
                await wire.send(
                    native.stdin,
                    {"type": "result", "id": "unrelated", "ok": True, "data": {}},
                )
            result = await change
            self.assertFalse(result["ok"])
            self.assertIn("check the tab", result["error"])
            self.assertEqual(
                (await self.request(session, "status"))["data"], {"state": "idle"}
            )
            self.assertFalse((await self.request(session, "click", ref="r1"))["ok"])

    async def test_stop_interrupts_pending_approval_and_allows_new_pair(self):
        session = await self.proc("--session")
        code = (await self.request(session, "start"))["data"]["code"]
        native, _ = await self.pair(code)
        session.stdin.write(b'{"id":"change","op":"click","ref":"r1"}\n')
        await session.stdin.drain()
        command = await asyncio.wait_for(wire.receive(native.stdout), 5)
        self.assertEqual(command["op"], "click")
        session.stdin.write(b'{"id":"revoke","op":"stop"}\n')
        await session.stdin.drain()
        replies = {}
        for _ in range(2):
            reply = wire.decode(await asyncio.wait_for(session.stdout.readline(), 5))
            replies[reply["id"]] = reply
        self.assertFalse(replies["change"]["ok"])
        self.assertEqual(replies["revoke"]["data"], {"state": "idle"})
        await asyncio.wait_for(native.wait(), 5)
        self.assertEqual(
            (await self.request(session, "start"))["data"]["state"], "waiting"
        )

    async def test_sigterm_and_input_eof_retire_waiting_socket(self):
        for term in (True, False):
            p = await self.proc("--session")
            code = (await self.request(p, "start"))["data"]["code"]
            if term:
                p.send_signal(signal.SIGTERM)
            else:
                p.stdin.close()
            await asyncio.wait_for(p.wait(), 5)
            self.assertFalse((bridge.rendezvous_dir() / code).exists())

    async def test_foreign_extension_is_rejected_before_reading_stdin(self):
        p = await self.proc("--native", "chrome-extension://unrelated/")
        self.assertEqual(await asyncio.wait_for(p.wait(), 5), 2)
        self.assertEqual(await p.stdout.read(), b"")

    async def test_expiry_and_collision_preserve_other_session(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(bridge, "rendezvous_dir", return_value=Path(tmp)),
            patch.object(bridge, "PAIR_SECONDS", 0.06),
        ):
            session = bridge.Session()
            code = session.start()["code"]
            with patch("secrets.randbelow", return_value=int(code)):
                with self.assertRaises(wire.WireError):
                    bridge.new_offer()
            self.assertTrue((Path(tmp) / code).is_socket())
            await asyncio.wait_for(session.monitor, 2)
            self.assertEqual(session.status(), {"state": "idle"})
            self.assertFalse((Path(tmp) / code).exists())

    async def test_reject_unbounded_or_ambiguous_frames(self):
        for raw in (b'{"x":1,"x":2}', b'{"n":NaN}', b"[]", b"\xff"):
            with self.assertRaises(wire.WireError):
                wire.decode(raw)
        reader = asyncio.StreamReader()
        reader.feed_data(wire.HEADER.pack(wire.MAX_FRAME + 1))
        with self.assertRaises(wire.WireError):
            await wire.receive(reader)
        self.assertFalse(wire.valid_text("\ud800", 256))
        self.assertFalse(wire.valid_text("\U0001f642" * 129, 256))
        self.assertFalse(wire.is_origin("https://shop.example@other.example"))
        self.assertTrue(wire.is_origin("https://[::1]:9999"))

    async def test_native_unicode_text_round_trips_with_a_truncated_emoji(self):
        page = {"title": "Café 🍎", "label": "Mixed UTF-16 " + chr(0xD83D)}
        data = wire.encode(page)
        self.assertIn("Café 🍎".encode(), data)
        self.assertIn(b"\\ud83d", data)
        self.assertEqual(wire.decode(data), page)

    async def test_query_is_bounded_plain_text_only_on_read(self):
        session = bridge.Session()
        for query in (None, "", "   ", "a" * 81, "🛒" * 41, "a\u0000b", "a\nb"):
            with (
                self.subTest(query=query),
                self.assertRaisesRegex(wire.WireError, "tab search"),
            ):
                await session.action({"id": "c", "op": "read", "query": query})
        for op, additional in (("click", {}), ("fill", {"text": "pencils"})):
            with (
                self.subTest(op=op),
                self.assertRaisesRegex(wire.WireError, "Unexpected"),
            ):
                await session.action(
                    {"id": "c", "op": op, "ref": "r", "query": "item", **additional}
                )

    async def test_read_timeout_requires_a_query_and_an_integer_deadline(self):
        session = bridge.Session()
        read = {"id": "c", "op": "read", "query": "Schedule"}
        for timeout in (None, True, False, 249, 5001, 250.0, "500", [], {}):
            with (
                self.subTest(timeout=timeout),
                self.assertRaisesRegex(wire.WireError, "deadline"),
            ):
                await session.action({**read, "timeoutMs": timeout})
        for query in (None, "", "   ", "a" * 81, "a\nb"):
            with (
                self.subTest(query=query),
                self.assertRaisesRegex(wire.WireError, "tab search"),
            ):
                await session.action({**read, "query": query, "timeoutMs": 500})
        for request in (
            {"op": "read"},
            {"op": "read", "query": "Schedule", "waitFor": "Schedule"},
            {"op": "click", "ref": "r"},
            {
                "op": "find",
                "query": "Schedule",
                "region": "cfd7c7a6-1361-44af-a8ce-731315a32860",
            },
        ):
            with (
                self.subTest(request=request),
                self.assertRaisesRegex(wire.WireError, "Unexpected"),
            ):
                await session.action({"id": "c", **request, "timeoutMs": 500})

    async def test_literal_wait_is_an_opt_in_only_for_a_bounded_query_read(self):
        session = bridge.Session()
        pane = "cfd7c7a6-1361-44af-a8ce-731315a32860"
        valid = {"op": "read", "query": "Preview", "timeoutMs": 500}
        for extra in (
            {"op": "read", "query": "Preview"},
            {"op": "read", "timeoutMs": 500},
            {"op": "wait", "region": pane, "timeoutMs": 500},
            {"op": "find", "region": pane, "query": "Preview"},
            {"op": "click", "ref": "button"},
            *({**valid, "literalWait": v} for v in (None, False, 1, 1.0, "true", [], {})),
        ):
            with self.subTest(extra=extra), self.assertRaisesRegex(
                wire.WireError, "Unexpected"
            ):
                await session.action({"id": "c", "literalWait": True, **extra})

    async def test_pane_and_long_fill_validation(self):
        session = bridge.Session()
        region = "cfd7c7a6-1361-44af-a8ce-731315a32860"
        for extra in [
            {"op": "wait", "region": region, "timeoutMs": True},
            {"op": "wait", "region": region, "timeoutMs": 5001},
            {"op": "read_region", "region": "main"},
            {"op": "find", "region": region},
            {
                "op": "scroll_region",
                "region": region,
                "direction": "down",
                "selector": "main",
            },
            {"op": "regions", "region": region},
            {"op": "fill", "ref": "r", "signIn": "chrome"},
            {
                "op": "fill",
                "ref": "r",
                "signIn": "chrome",
                "origin": "https://example.org",
                "text": "invalid",
            },
            {
                "op": "fill",
                "ref": "r",
                "signIn": "password",
                "origin": "https://example.org",
            },
            {
                "op": "fill",
                "ref": "r",
                "signIn": "password",
                "origin": "https://example.org",
                "text": "mock",
            },
            {"op": "fill", "ref": "r", "text": "x\u202ey"},
            {"op": "fill", "ref": "r", "text": "👋" * 16001},
        ]:
            with (
                self.subTest(op=extra["op"]),
                self.assertRaises(wire.WireError) as error,
            ):
                await session.action({"id": "c", **extra})
            self.assertNotIn("Share the desired", str(error.exception))

    async def test_scroll_target_is_page_only_and_never_applies_to_a_region(self):
        session = bridge.Session()
        request = {"id": "c", "op": "scroll", "direction": "down"}
        # A valid override should reach the share check, even before pairing.
        with self.assertRaisesRegex(wire.WireError, "Share the desired"):
            await session.action({**request, "target": "page", "pixels": 500})
        for target in (None, True, 1, {}, [], "", "Page", "pane", "#main"):
            with (
                self.subTest(target=target),
                self.assertRaisesRegex(wire.WireError, "target"),
            ):
                await session.action({**request, "target": target})
        with self.assertRaisesRegex(wire.WireError, "target"):
            await session.action(
                {
                    **request,
                    "op": "scroll_region",
                    "region": "cfd7c7a6-1361-44af-a8ce-731315a32860",
                    "target": "page",
                }
            )

    async def test_scroll_accepts_only_valid_directions_and_bounded_distances(self):
        session = bridge.Session()
        for extra in [
            {"direction": "top", "pixels": 1},
            {"direction": "bottom", "pixels": 1, "target": "page"},
            {"direction": "down", "ref": "r1"},
            {"direction": "sideways"},
            *({"direction": "up", "pixels": n} for n in (True, 0, 1.1, 10001)),
        ]:
            with self.subTest(extra=extra), self.assertRaises(wire.WireError) as error:
                await session.action({"id": "c", "op": "scroll", **extra})
            self.assertNotIn("Share the desired", str(error.exception))

    async def test_resume_is_private_origin_bound_and_revoked_by_stop(self):
        session = await self.proc("--session")
        code = (await self.request(session, "start"))["data"]["code"]
        grant = {"resumeKey": "a" * 32, "origin": "https://shop.example"}

        async def attach(**params):
            native = await self.proc("--native", wire.EXTENSION_ORIGIN)
            await wire.send(native.stdin, {**grant, **params})
            result = await asyncio.wait_for(wire.receive(native.stdout), 5)
            return native, result["type"]

        native, hello = await attach(type="pair", code=code)
        self.assertEqual(hello, "paired")
        native.kill()
        await native.wait()
        for _ in range(50):
            status = (await self.request(session, "status"))["data"]
            if status["state"] == "reconnecting":
                break
            await asyncio.sleep(0.01)
        self.assertEqual(status, {"state": "reconnecting", "origin": grant["origin"]})
        self.assertEqual((await self.request(session, "start"))["data"], status)
        self.assertNotIn(code, bridge.waiting_codes())
        for invalid in [{"origin": "https://another.example"}, {"resumeKey": "b" * 32}]:
            _, error = await attach(type="resume", **invalid)
            self.assertEqual(error, "error")
        resumed, hello = await attach(type="resume")
        self.assertEqual(hello, "paired")
        await self.request(session, "stop")
        await asyncio.wait_for(resumed.wait(), 5)
        _, error = await attach(type="resume")
        self.assertEqual(error, "error")
