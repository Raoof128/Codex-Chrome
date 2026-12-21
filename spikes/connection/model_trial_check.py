"""Check the CLI-hosted tool-call path with a synthetic home and zero model requests."""
import asyncio
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

from model_trial import HERE, ROOT, TOOLS, child, diagnostic_label, script


def verified(report):
    return (
        report.get("verifiedDetail") is True
        and report.get("catalogMatched") is True
        and report.get("cliExitCode") == 0
        and report.get("gatewayCalls") == [
            "browser_navigate", "browser_snapshot", "browser_click", "browser_snapshot"
        ]
        and not report.get("diagnostic")
        and not report.get("interactiveRequest")
    )


async def check(work, report):
    state, ledger = work / "fixture.sqlite", work / "events"
    script("fixtures/resetters/reset.py", "--state", str(state), "--task", "dashboard_lookup", "--variant", "3")
    upstream, job, cfg, profile = (work / n for n in ("browser", "job", "settings", "home"))
    for d in (upstream, job, cfg, profile):
        d.mkdir()
    async with child(sys.executable, ROOT / "fixtures/smoke-app/server.py", "--state", state, cwd=work) as fixture:
        url = (await fixture.stdout.readline()).decode().strip()
        assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/", url)
        async with child(shutil.which("node"), HERE / "model_trial_gateway.mjs", url, "C-130",
                         upstream, ledger, cwd=work) as gateway:
            endpoint = (await gateway.stdout.readline()).decode().strip()
            assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/[a-f0-9-]{36}", endpoint)
            env = {"PATH": os.environ["PATH"], "HOME": str(profile), "CODEX_HOME": str(cfg), "TMPDIR": str(work)}
            proc = await asyncio.create_subprocess_exec(
                shutil.which("codex"), "app-server", "--stdio", "-c", 'approval_policy="never"',
                "-c", "mcp_servers.trial.url=" + json.dumps(endpoint),
                "-c", "mcp_servers.trial.enabled_tools=" + json.dumps(TOOLS),
                cwd=job, env=env, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL, limit=1048576,
            )
            idx = 0

            async def rpc(method, params):
                nonlocal idx
                idx += 1
                proc.stdin.write(json.dumps({"id": idx, "method": method, "params": params}).encode() + b"\n")
                await proc.stdin.drain()
                while line := await proc.stdout.readline():
                    message = json.loads(line)
                    if "method" in message and "id" in message:
                        report["interactiveRequest"] = "required"
                        raise RuntimeError("interactive_input_required")
                    if message.get("id") == idx:
                        if "error" in message:
                            raise RuntimeError(diagnostic_label(message["error"]))
                        return message.get("result", {})
                raise RuntimeError("host_closed")

            try:
                await rpc("initialize", {"clientInfo": {"name": "fixture_diagnostic", "version": "1.0"}})
                proc.stdin.write(b'{"method":"initialized","params":{}}\n')
                thread = await rpc("thread/start", {"cwd": str(job), "sandbox": "read-only",
                    "approvalPolicy": "never", "ephemeral": True})
                tid = thread["thread"]["id"]
                if re.fullmatch(r"gpt-[a-zA-Z0-9.-]{1,48}", str(thread.get("model", ""))):
                    report["hostDefaultModel"] = thread["model"]
                status = await rpc("mcpServerStatus/list", {"threadId": tid,
                    "serverName": "trial", "detail": "toolsAndAuthOnly"})
                names = {t["name"] for r in status["data"] if r["name"] == "trial"
                         for t in r["tools"].values()}
                report["catalogMatched"] = set(TOOLS) == names
                assert report["catalogMatched"]
                async def call(name, args):
                    result = await rpc("mcpServer/tool/call", {
                        "threadId": tid, "server": "trial", "tool": name, "arguments": args})
                    if result.get("isError") or not result.get("content"):
                        raise RuntimeError(diagnostic_label(result))
                    return "\n".join(e.get("text", "") for e in result["content"])
                await call("browser_navigate", {"url": url})
                dashboard = await call("browser_snapshot", {})
                match = re.search(r'link "C-130" \[ref=((?:f\d+)?e\d+)\]', dashboard)
                assert match
                await call("browser_click", {"target": match.group(1)})
                detail = await call("browser_snapshot", {})
                report["verifiedDetail"] = 'heading "Case C-130"' in detail
            finally:
                proc.stdin.close()
                try:
                    await asyncio.wait_for(proc.wait(), 3)
                except TimeoutError:
                    proc.terminate()
                    await proc.wait()
                report["cliExitCode"] = proc.returncode
                report["gatewayCalls"] = ledger.read_text().splitlines() if ledger.is_file() else []


if __name__ == "__main__":
    report = {"type": "CLI_host_direct_tool_call", "modelCalls": 0, "catalogMatched": False,
              "verifiedDetail": False}
    try:
        with tempfile.TemporaryDirectory(dir="/tmp", prefix="cc-md-") as d:
            asyncio.run(asyncio.wait_for(check(Path(d), report), 25))
    except RuntimeError as err:
        report["diagnostic"] = str(err)
    except (ValueError, OSError, TimeoutError, AssertionError):
        report["diagnostic"] = "invalid_environment_or_unexpected_response"
    dest = Path(tempfile.mkdtemp(prefix="model-trial-diagnostic-", dir=ROOT / "evidence/baseline"))
    (dest / "receipt.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))
    raise SystemExit(int(not verified(report)))
