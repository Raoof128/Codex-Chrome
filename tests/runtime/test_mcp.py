import asyncio
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from jsonschema import Draft202012Validator

from packages.companion.mcp import Session, encode
from packages.companion.mcp_catalog import METHODS, catalog
from packages.companion.security import setup

PACK = Path(__file__).resolve().parents[2] / "codex-chrome-agent-pack-v3"


def frame(method: str, params: dict, number=10):
    return encode({"jsonrpc": "2.0", "id": number, "method": method, "params": params})


class Recorder:
    def __init__(self):
        self.requests = []
        self.raises = False

    async def request(self, raw):
        self.requests.append(json.loads(raw))
        if self.raises:
            raise ConnectionError("sensitive backend diagnostic")
        message = json.loads(raw)
        return {
            "protocolVersion": "0.1",
            "requestId": message["requestId"],
            "method": "task.create",
            "result": {
                "taskId": "test-task",
                "state": "created",
                "browserEffect": "none_dispatched",
            },
        }


class McpProtocolTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.backend = Recorder()
        self.session = Session(self.backend)

    def initialize(self, version="2025-06-18"):
        params = {
            "clientInfo": {"name": "test", "version": "1"},
            "capabilities": {},
            "protocolVersion": version,
        }
        result = self.session.route(frame("initialize", params, 0))
        self.assertIsNone(
            self.session.route(
                b'{"jsonrpc":"2.0","method":"notifications/initialized"}'
            )
        )
        return result

    def operation(self, arguments=None, rpc_id=5):
        if arguments is None:
            arguments = {"requestId": "create-1", "params": {"goal": "Inspect fixture"}}
        return self.session.route(
            frame("tools/call", {"name": "task_create", "arguments": arguments}, rpc_id)
        )

    async def test_negotiation_ack_and_ping(self):
        self.assertEqual(
            self.session.route(frame("tools/list", {}))["error"]["code"], -32002
        )
        self.assertEqual(self.session.route(frame("ping", {}))["result"], {})
        self.assertEqual(
            self.initialize("future")["result"]["protocolVersion"], "2025-11-25"
        )
        self.assertEqual(
            self.session.route(frame("initialize", {}))["error"]["code"], -32600
        )
        self.assertEqual(
            self.session.route(frame("unknown", {}))["error"]["code"], -32601
        )

    async def test_finite_strict_catalog_supports_contract_fixtures(self):
        self.initialize()
        listed = self.session.route(frame("tools/list", {}))["result"]["tools"]
        self.assertEqual(len(listed), 9)
        self.assertEqual(set(METHODS), {tool["name"] for tool in listed})
        validators = {
            tool["name"]: Draft202012Validator(tool["inputSchema"])
            for tool in catalog()
        }
        for fixture in (PACK / "fixtures/positive").glob("request-*.json"):
            request = json.loads(fixture.read_bytes())
            arguments = {field: request[field] for field in ("requestId", "params")}
            validator = validators[request["method"].replace(".", "_")]
            validator.validate(arguments)
            self.assertFalse(validator.is_valid({**arguments, "grant": {}}))
        for name in ("grant", "stop", "transfer", "control", "raw_cdp", "tools_call"):
            response = self.session.route(
                frame("tools/call", {"name": name, "arguments": {}})
            )
            self.assertEqual(response["error"]["code"], -32602)

    async def test_strict_frame_and_invalid_args_never_dispatched(self):
        self.initialize()
        for raw in (
            b'{"jsonrpc":"2.0","id":1,"id":2,"method":"ping"}',
            b'{"x":{"y":1,"y":2}}',
            b'{"invalid":"\xff"}',
            b'{"id":NaN}',
        ):
            with self.subTest(raw=raw):
                self.assertEqual(self.session.route(raw)["error"]["code"], -32700)
        for raw in (b"[" * 32 + b"]" * 32, b" " * (self.session.max_bytes + 1)):
            self.assertEqual(self.session.route(raw)["error"]["code"], -32600)
        for args in (
            {"requestId": "r", "params": {"principalId": "other", "goal": "a"}},
            {"requestId": "r", "params": {"goal": "a"}, "role": "control"},
            {"requestId": "r", "params": {"goal": chr(0xD800)}},
        ):
            if args["params"].get("goal") == chr(0xD800):
                message = {
                    "jsonrpc": "2.0",
                    "id": 5,
                    "method": "tools/call",
                    "params": {"name": "task_create", "arguments": args},
                }
                result = self.session.route(json.dumps(message).encode())
            else:
                result = self.operation(args)
            self.assertTrue(result["result"]["isError"])
        self.assertEqual(self.backend.requests, [])

    async def test_reply_correlation_and_error_privacy(self):
        self.initialize()
        self.backend.raises = True
        failed = await self.operation()
        self.assertEqual(failed["id"], 5)
        self.assertEqual(failed["error"]["code"], -32603)
        self.assertNotIn("sensitive", str(failed))
        self.assertNotIn("none_dispatched", str(failed))
        self.assertEqual(len(self.backend.requests), 1)
        self.backend.raises = False
        wrong = self.session.route(
            frame(
                "tools/call",
                {
                    "name": "task_continuation",
                    "arguments": {
                        "requestId": "read",
                        "params": {"taskId": "test-task"},
                    },
                },
            )
        )
        self.assertEqual((await wrong)["error"]["code"], -32603)

    async def test_stable_request_correlation_cancellation_and_replay(self):
        self.initialize()
        pending = self.operation(rpc_id=1)
        self.assertEqual(self.operation(rpc_id=1)["error"]["code"], -32600)
        self.assertIsNone(
            self.session.route(
                b'{"jsonrpc":"2.0","method":"notifications/cancelled",'
                b'"params":{"requestId":1}}'
            )
        )
        one = await pending
        two = await self.operation(rpc_id=2)
        self.assertEqual(one["result"], two["result"])
        self.assertEqual(
            [r["requestId"] for r in self.backend.requests], ["create-1", "create-1"]
        )
        self.assertFalse(two["result"]["isError"])
        self.assertEqual(
            json.loads(two["result"]["content"][0]["text"]),
            two["result"]["structuredContent"],
        )

    async def test_bounded_concurrent_submission(self):
        self.initialize()
        batch = [self.operation(rpc_id=i) for i in range(self.session.max_calls)]
        self.assertEqual(self.operation(rpc_id=99)["error"]["code"], -32000)
        await asyncio.gather(*batch)
        self.assertEqual(len(self.backend.requests), self.session.max_calls)

    def test_stdio_rejects_duplicate_invalid_and_oversized_frames_without_logging_payload(
        self,
    ):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
            state = Path(tmp)
            setup(state)
            command = [
                sys.executable,
                "-B",
                "-m",
                "packages.companion.mcp",
                "--state-dir",
                tmp,
                "--credential-file",
                str(state / "identity/terminal.pem"),
            ]
            wire = (
                b'{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":1,"x":"sensitive"}}\n'
                b'{"id":2,"v":"\xff"}\n'
                + frame("ping", {}, 3)
                + b"\n"
                + b" " * 65540
                + b"\n"
            )
            result = subprocess.run(
                command,
                input=wire,
                capture_output=True,
                cwd=PACK.parent,
                check=True,
                timeout=8,
            )
            messages = [json.loads(line) for line in result.stdout.splitlines()]
            self.assertEqual([m["id"] for m in messages], [None, None, 3, None])
            self.assertEqual(
                [m["error"]["code"] for m in messages if "error" in m],
                [-32700, -32700, -32600],
            )
            self.assertNotIn(b"sensitive", result.stdout)
            self.assertEqual(result.stderr, b"")


if __name__ == "__main__":
    unittest.main()
