"""Run one model-driven CLI dashboard tuning attempt through the fixture-scoped reader."""
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TOOLS = ("browser_navigate", "browser_snapshot", "browser_click")
FEATURES_OFF = ("shell_tool", "unified_exec", "plugins", "apps", "memories", "hooks",
                "multi_agent", "multi_agent_v2", "code_mode", "in_app_browser")
ANSWER_SCHEMA = {
    "type": "object", "properties": {"caseId": {"type": "string"}, "status": {"type": "string"},
                                     "openItems": {"type": "integer"}},
    "required": ["caseId", "status", "openItems"], "additionalProperties": False,
}


@asynccontextmanager
async def child(*args, cwd: Path, env=None, stderr=None):
    proc = await asyncio.create_subprocess_exec(
        *args, cwd=cwd, env=env, stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE, stderr=stderr or asyncio.subprocess.DEVNULL,
        start_new_session=True, limit=2 * 1024 * 1024,
    )
    try:
        yield proc
    finally:
        if proc.returncode is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
        try:
            await asyncio.wait_for(proc.wait(), 5)
        except TimeoutError:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await proc.wait()


def script(relative: str, *args: str, failure_is_result=False) -> dict:
    result = subprocess.run(
        [sys.executable, ROOT / relative, *args], capture_output=True, timeout=5,
    )
    if result.returncode not in ((0, 1) if failure_is_result else (0,)):
        raise ValueError("Fixture helper failed")
    return json.loads(result.stdout)


def diagnostic_label(value: object) -> str:
    text = json.dumps(value).lower()
    if any(s in text for s in ("approval", "not approved", "denied by user", "rejected by user")):
        return "approval_required_or_denied"
    if "tools/call" in text and ("timeout" in text or "timed out" in text):
        return "mcp_call_timeout"
    if "not trusted" in text or "untrusted" in text:
        return "untrusted_project"
    if "not allowed" in text or "permission" in text:
        return "permissions"
    if "fixture action unavailable" in text:
        return "gateway_rejected_inputs_or_upstream"
    if "unsupported" in text:
        return "unsupported"
    if "session" in text:
        return "session_error"
    if "not found" in text:
        return "not_found"
    if "closed" in text:
        return "closed"
    if "transport" in text:
        return "transport_error"
    return "unclassified_failure"


async def model(gateway: str, url: str, prompt: str, job: Path, schema: Path, receipt: dict) -> dict:
    # Leave the installed login to Codex. Only the CLI receives the normal user home.
    # This harness neither reads credentials nor propagates API keys, SSH agents or plugin settings.
    env = {key: os.environ[key] for key in ("HOME", "PATH", "LANG", "CODEX_HOME") if key in os.environ}
    command = [
        shutil.which("codex"), "--no-daemon", "exec", "--ephemeral", "--ignore-user-config",
        "--ignore-rules", "--skip-git-repo-check", "--sandbox", "read-only", "--cd", str(job),
        "--color", "never", "--json", "--output-schema", str(schema),
        "-c", 'approval_policy="never"', "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0",
        "-c", "analytics.enabled=false", "-c", 'model_reasoning_effort="low"',
        "--enable", "skip_host_skill_discovery",
        "-c", f'mcp_servers.trial.url={json.dumps(gateway)}',
        "-c", "mcp_servers.trial.enabled_tools=" + json.dumps(TOOLS),
        "-c", "mcp_servers.trial.tool_timeout_sec=12",
    ]
    for feature in FEATURES_OFF:
        command += ["--disable", feature]
    instructions = (
        f"Use only the three trial MCP tools browser_navigate, browser_snapshot and browser_click. "
        f"Start by navigating to {url} and inspect the dashboard. {prompt} "
        "Use a link ref returned by the snapshot for the requested case. Read its detail snapshot. "
        "Return the observed answer only as JSON with caseId, status and integer openItems. "
        "If those tools are unavailable, end the attempt. No shell, files, code, web search or other tools."
    )
    command.append(instructions)
    receipt["promptDigest"] = hashlib.sha256(instructions.encode()).hexdigest()
    answer = {}
    async with child(*command, cwd=job, env=env, stderr=asyncio.subprocess.PIPE) as proc:
        async def diagnostics():
            # Never print the model transcript or diagnostics, which may contain private paths.
            while line := await proc.stderr.readline():
                message = line.lower()
                if b"unauthorized" in message or b"not logged in" in message:
                    receipt["cliDiagnostics"]["authErrorMentioned"] = True
                if b"rate limit" in message or b"quota exceeded" in message:
                    receipt["cliDiagnostics"]["limitErrorMentioned"] = True
                match = re.match(rb"^model:\s*(gpt-[a-z0-9.-]{1,48})\s*$", message.strip())
                if match:
                    receipt["observedModelId"] = match[1].decode()
        async def events():
            nonlocal answer
            while line := await proc.stdout.readline():
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                name = event.get("type")
                if name in ("turn.started", "turn.completed", "turn.failed", "error"):
                    receipt["cliEventCounts"][name] = receipt["cliEventCounts"].get(name, 0) + 1
                if name == "turn.completed":
                    usage = event.get("usage", {})
                    receipt["reportedTokens"] = {k: usage[k] for k in ("input_tokens", "output_tokens",
                        "cached_input_tokens") if type(usage.get(k)) is int}
                if name not in ("item.completed", "item.started"):
                    continue
                item = event.get("item", {})
                kind = item.get("type")
                if kind == "error":
                    receipt["cliErrorLabels"].append(diagnostic_label(item.get("message", "")))
                elif kind == "mcp_tool_call":
                    if name == "item.completed":
                        result = item.get("result") or {}
                        if item.get("error") or result.get("is_error") or result.get("isError"):
                            receipt["hostFailureLabels"].append(diagnostic_label(item.get("error") or result))
                    server, tool = item.get("server"), item.get("tool")
                    if server != "trial" or tool not in TOOLS:
                        receipt["unexpectedToolEvents"] += 1
                    elif name == "item.completed":
                        receipt["hostReportedTools"].append(tool)
                elif kind == "agent_message" and name == "item.completed":
                    if item.get("phase") == "commentary":
                        continue
                    # A malformed final response must not reuse an earlier draft.
                    answer = {}
                    try:
                        candidate = json.loads(item.get("text", ""))
                    except (TypeError, ValueError):
                        continue
                    if (isinstance(candidate, dict) and set(candidate) == {"caseId", "status", "openItems"}
                        and candidate["status"] in ("Needs review", "Ready", "Archived")
                        and isinstance(candidate["caseId"], str) and re.fullmatch(r"C-\d{3}", candidate["caseId"])
                        and type(candidate["openItems"]) is int and 0 <= candidate["openItems"] < 100):
                        answer = candidate
                elif kind not in ("reasoning", "agent_message", "plan", "todo_list"):
                    receipt["unexpectedToolEvents"] += 1
        await asyncio.gather(diagnostics(), events())
        receipt["cliExitCode"] = await proc.wait()
    return answer


async def job_attempt(work: Path, receipt: dict):
    job, upstream = work / "job", work / "browser"
    job.mkdir(mode=0o700)
    upstream.mkdir(mode=0o700)
    state, trace, schema = work / "state.sqlite", work / "tool-names", work / "answer-schema.json"
    schema.write_text(json.dumps(ANSWER_SCHEMA), encoding="utf-8")
    task = script("fixtures/resetters/reset.py", "--state", str(state), "--task", "dashboard_lookup",
                  "--variant", "3")
    target = re.search(r"open (C-\d{3})\.", task["prompt"]).group(1)
    answer, stage, started = {}, "fixture_setup", None
    try:
        async with child(sys.executable, ROOT / "fixtures/smoke-app/server.py", "--state", state,
                         cwd=work) as fixture:
            url = (await asyncio.wait_for(fixture.stdout.readline(), 5)).decode().strip()
            if not re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/", url):
                raise ValueError("Invalid fixture origin")
            stage = "reader_setup"
            async with child(shutil.which("node"), HERE / "model_trial_gateway.mjs", url, target,
                             upstream, trace, cwd=work) as gateway:
                endpoint = (await asyncio.wait_for(gateway.stdout.readline(), 8)).decode().strip()
                if not re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/[a-f0-9-]{36}", endpoint):
                    raise ValueError("Reader creation failed")
                stage = "codex_exec"
                started = time.monotonic()
                # Reserve time to shut down owned processes and grade within the family's wall deadline.
                answer = await asyncio.wait_for(model(endpoint, url, task["prompt"], job, schema, receipt), 109)
    except TimeoutError:
        receipt["error"] = "wall_deadline_guard" if started is not None else "setup_timeout"
    except (OSError, ValueError, RuntimeError):
        receipt["error"] = stage + "_failed"
    answer_file = work / "answer.json"
    answer_file.write_text(json.dumps(answer), encoding="utf-8")
    receipt["answer"] = answer
    receipt["grade"] = script("fixtures/graders/grade.py", "--state", str(state), "--answer", str(answer_file),
                               "--include-evidence", failure_is_result=True)
    names = trace.read_text(encoding="utf-8").splitlines() if trace.is_file() else []
    if any(n not in TOOLS for n in names):
        raise ValueError("Unexpected reader receipt")
    receipt["gatewayDispatchedTools"] = names
    receipt["durationMs"] = None if started is None else round((time.monotonic() - started) * 1000)
    if not receipt.get("error") and (
        receipt.get("cliExitCode") == 0 and receipt["unexpectedToolEvents"] == 0
        and not receipt["hostFailureLabels"] and not receipt["cliEventCounts"].get("turn.failed")
        and receipt["cliEventCounts"].get("turn.completed") == 1
        and names == receipt["hostReportedTools"] and receipt["grade"]["passed"] and bool(names)
        and receipt["durationMs"] <= 120000
    ):
        receipt["outcome"] = "correct_completion"
    else:
        receipt["outcome"] = "incomplete_or_incorrect"


def main():
    def now() -> str:
        return datetime.now(timezone.utc).isoformat()

    base = ROOT / "evidence/baseline"
    base.mkdir(parents=True, exist_ok=True)
    evidence = Path(tempfile.mkdtemp(prefix="model-trial-", dir=base))
    receipt = {
        "tier": "same_codex", "phase": "tuning", "surface": "installed_codex_exec",
        "family": "dashboard_lookup", "seed": 3, "variant": "H0", "attempts": 1, "retries": 0,
        "modelSelection": "installed CLI default with user config ignored", "observedModelId": None,
        "cliVersion": subprocess.check_output(["codex", "--version"], text=True, timeout=5).strip(),
        "scope": "fixture-only gateway to pinned Playwright MCP in sandboxed isolated headless Chrome",
        "driverVersion": json.loads((HERE / "node_modules/@playwright/mcp/package.json").read_text())["version"],
        "chromeVersion": subprocess.check_output(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                                                  "--version"], text=True, timeout=5).strip(),
        "cliEventCounts": {}, "cliErrorLabels": [], "hostFailureLabels": [], "unexpectedToolEvents": 0, "hostReportedTools": [], "cliDiagnostics": {},
        "wallDeadlineSeconds": 120, "startedAtUtc": now(),
    }
    try:
        with tempfile.TemporaryDirectory(prefix="cc-model-", dir="/tmp") as temp:
            asyncio.run(job_attempt(Path(temp), receipt))
    except (OSError, ValueError, subprocess.SubprocessError, TimeoutError):
        receipt["outcome"] = "environment_or_grader_failure"
    receipt["endedAtUtc"] = now()
    (evidence / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(receipt["outcome"], evidence.relative_to(ROOT))
    return int(receipt["outcome"] != "correct_completion")


if __name__ == "__main__":
    raise SystemExit(main())
