"""Exercise codex exec tool dispatch using scripted local Responses events and an empty home."""
import asyncio
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import threading

from model_trial import FEATURES_OFF, HERE, ROOT, TOOLS, child, diagnostic_label, script


def classify_output(data, report):
    # Restrict the verdict to the scripted call. Prompts and tool descriptions
    # can contain the same words without any navigation having occurred.
    try:
        items = json.loads(data).get("input", [])
        if not isinstance(items, list):
            raise ValueError("Missing input list")
    except (ValueError, AttributeError):
        return "unreadable_local_request"
    outputs = [
        item.get("output") for item in items
        if isinstance(item, dict) and item.get("call_id") == "fixture-call"
        and item.get("type") in ("function_call_output", "custom_tool_call_output")
    ]
    if len(outputs) != 1:
        return "ambiguous_tool_output" if outputs else "no_tool_output"
    output = outputs[0]
    # Some clients serialize the MCP content list as JSON in the output string.
    if isinstance(output, str) and output.lstrip().startswith(("[", "{")):
        try:
            output = json.loads(output)
        except (ValueError, RecursionError):
            return "unreadable_tool_output"
    if isinstance(output, dict) and not output.get("isError") and not output.get("is_error"):
        output = output.get("content", output)
    if isinstance(output, list) and len(output) == 1 and isinstance(output[0], dict):
        if output[0].get("type") in ("input_text", "text"):
            output = output[0].get("text")
    if output == "Page opened. Use browser_snapshot to inspect it.":
        return "upstream_returned_success"
    report["outputLabels"] = [diagnostic_label(output)]
    tokens = ("approval", "retry", "blocked", "trust", "unsupported", "unknown",
              "unavailable", "unrecognized", "not found", "not loaded", "tool search",
              "not available", "missing", "denied", "namespace", "mcp", "arguments")
    report["scriptedDiagnosticTokens"] = [k for k in tokens if k in str(output).lower()]
    return report["outputLabels"][0]


def verified(report):
    return (
        report.get("dispatchOutcome") == "upstream_returned_success"
        and report.get("gatewayCalls") == ["browser_navigate"]
        and report.get("cliExitCode") == 0
        and not any(report.get(key) for key in ("diagnostic", "hostFailureLabel", "hostErrorLabel"))
    )


async def check(work, report):
    job, upstream, cfg, profile = (work / n for n in ("job", "browser", "cfg", "home"))
    for directory in (job, upstream, cfg, profile):
        directory.mkdir()
    state, ledger = work / "state.sqlite", work / "ledger"
    script("fixtures/resetters/reset.py", "--state", str(state), "--task", "dashboard_lookup", "--variant", "3")
    async with child(sys.executable, ROOT / "fixtures/smoke-app/server.py", "--state", state,
                     cwd=work) as fixture:
        url = (await fixture.stdout.readline()).decode().strip()
        assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/", url)
        async with child(shutil.which("node"), HERE / "model_trial_gateway.mjs", url, "C-130",
                         upstream, ledger, cwd=work) as gateway:
            endpoint = (await gateway.stdout.readline()).decode().strip()
            assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/[a-f0-9-]{36}", endpoint)
            replies = 0

            class Replies(BaseHTTPRequestHandler):
                def log_message(self, *_args):
                    pass

                def do_POST(self):
                    nonlocal replies
                    if self.path not in ("/responses", "/v1/responses"):
                        self.send_error(404)
                        return
                    length = int(self.headers.get("Content-Length", 0))
                    if not 0 < length <= 4 * 1024 * 1024:
                        self.send_error(400)
                        return
                    data = self.rfile.read(length)
                    replies += 1
                    report["localResponses"] = replies
                    if replies == 1:
                        tools = json.loads(data).get("tools", [])
                        report["trialWireShapes"] = [
                            {"type": t.get("type"), "name": t.get("name"),
                             "children": [x.get("name") for x in t.get("tools", []) if x.get("name") in TOOLS]}
                            for t in tools if "trial" in str(t.get("name", ""))
                        ]
                        item = {"type": "function_call", "name": "browser_navigate", "namespace": "mcp__trial",
                                "call_id": "fixture-call", "arguments": json.dumps({"url": url})}
                    else:
                        report["dispatchOutcome"] = classify_output(data, report)
                        item = {"type": "message", "role": "assistant", "id": "msg",
                                "content": [{"type": "output_text", "text": "Finished"}]}
                    response = {"id": f"r{replies}"}
                    events = [{"type": "response.created", "response": response},
                              {"type": "response.output_item.done", "item": item},
                              {"type": "response.completed", "response": response}]
                    payload = "".join("data: " + json.dumps(ev) + "\n\n" for ev in events).encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)

            with HTTPServer(("127.0.0.1", 0), Replies) as stub:
                thread = threading.Thread(target=stub.serve_forever, daemon=True)
                thread.start()
                cmd = [shutil.which("codex"), "--no-daemon", "exec", "--ephemeral", "--ignore-user-config",
                       "--ignore-rules", "--skip-git-repo-check", "--sandbox", "read-only", "--json",
                       "-c", "analytics.enabled=false", "-c", 'approval_policy="never"',
                       "-c", "project_doc_max_bytes=0", "-c", 'web_search="disabled"',
                       "-c", 'model_provider="fixture"', "-c", 'model_providers.fixture.name="fixture"',
                       "-c", 'model_providers.fixture.wire_api="responses"',
                       "-c", "model_providers.fixture.requires_openai_auth=false",
                       "-c", f'model_providers.fixture.base_url="http://127.0.0.1:{stub.server_port}/v1"',
                       "-c", "mcp_servers.trial.url=" + json.dumps(endpoint),
                       "-c", "mcp_servers.trial.enabled_tools=" + json.dumps(TOOLS)]
                for feature in FEATURES_OFF:
                    cmd += ["--disable", feature]
                cmd += ["--enable", "skip_host_skill_discovery", "Use the synthetic fixture reader."]
                try:
                    async with child(*cmd, cwd=job, env={"HOME": str(profile), "CODEX_HOME": str(cfg),
                                                         "PATH": os.environ["PATH"], "TMPDIR": str(work)}) as host:
                        while line := await host.stdout.readline():
                            event = json.loads(line)
                            item = event.get("item", {})
                            if item and event.get("type") == "item.completed":
                                kind = item.get("type", "")
                                if re.fullmatch(r"[a-z_]{1,40}", kind):
                                    report["cliItemKinds"].append(kind)
                                if kind == "error":
                                    report["hostErrorLabel"] = diagnostic_label(item.get("message", ""))
                                if kind == "mcp_tool_call":
                                    result = item.get("result") or {}
                                    if item.get("error") or result.get("is_error") or result.get("isError"):
                                        report["hostFailureLabel"] = diagnostic_label(item.get("error") or result)
                        report["cliExitCode"] = await host.wait()
                    report["gatewayCalls"] = ledger.read_text().splitlines() if ledger.is_file() else []
                finally:
                    stub.shutdown()
                    thread.join(timeout=1)


if __name__ == "__main__":
    report = {"type": "codex_exec_scripted_dispatch", "modelCalls": 0, "localResponses": 0,
              "cliItemKinds": [], "gatewayCalls": []}
    try:
        with tempfile.TemporaryDirectory(prefix="cc-ex-", dir="/tmp") as d:
            asyncio.run(asyncio.wait_for(check(Path(d), report), 30))
    except (ValueError, OSError, TimeoutError, AssertionError):
        report["diagnostic"] = "invalid_environment_or_unexpected_response"
    dest = Path(tempfile.mkdtemp(prefix="model-trial-diagnostic-", dir=ROOT / "evidence/baseline"))
    (dest / "receipt.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
    raise SystemExit(int(not verified(report)))
