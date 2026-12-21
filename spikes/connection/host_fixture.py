"""Exercise a read-only dashboard lookup through each installed Codex host."""
import argparse
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile

from client_discovery import BRIDGE, DESKTOP, HERE, binary

ROOT = HERE.parents[1]
TOOLS = ("browser_navigate", "browser_snapshot", "browser_click")
REFERENCE = r"(?:f[0-9]+)?e[0-9]+"
SERVER = "fixture_read"


def config(work: Path, node: str, origin: str, measure_handshake: bool) -> dict:
    profile, codex, outputs = (work / name for name in ("home", "codex", "outputs"))
    for directory in (profile, codex, outputs):
        directory.mkdir(mode=0o700)
    entry = HERE / "host_fixture_handshake.mjs" if measure_handshake else BRIDGE / "cli.js"
    args = [str(entry), "--browser", "chrome", "--isolated", "--headless", "--sandbox",
            "--no-webmcp", "--snapshot-mode", "none", "--image-responses", "omit", "--codegen", "none",
            "--timeout-navigation", "8000", "--allowed-origins", origin, "--output-dir", str(outputs)]
    (codex / "config.toml").write_text(
        'cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "file"\n'
        '[analytics]\nenabled = false\n'
        f'[mcp_servers.{SERVER}]\ncommand = {json.dumps(node)}\nargs = {json.dumps(args)}\n'
        f'enabled_tools = {json.dumps(TOOLS)}\ncwd = {json.dumps(str(outputs))}\n',
        encoding="utf-8",
    )
    return {"HOME": str(profile), "CODEX_HOME": str(codex), "TMPDIR": str(outputs),
            "PATH": os.defpath, "LANG": "C"}


def fixture_script(script: str, *args: str) -> dict:
    result = subprocess.run([sys.executable, ROOT / "fixtures" / script, *args],
                            capture_output=True, timeout=10)
    # The grader returns 1 with a valid structured verdict for a failed attempt.
    if result.returncode != 0 and not (script == "graders/grade.py" and result.returncode == 1):
        raise ValueError(f"Fixture command failed: {script} ({result.returncode})")
    return json.loads(result.stdout)


@asynccontextmanager
async def process(*command, cwd: Path, env=None, stop_after_eof=False):
    proc = await asyncio.create_subprocess_exec(
        *command, cwd=cwd, env=env, stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        start_new_session=True, limit=2 * 1024 * 1024,
    )
    try:
        yield proc
    finally:
        proc.stdin.close()
        if not stop_after_eof and proc.returncode is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
        try:
            await asyncio.wait_for(proc.wait(), 4)
        except TimeoutError:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            await proc.wait()


def exactly_one(snapshot: str, pattern: str) -> str:
    matches = re.findall(pattern, snapshot, re.MULTILINE)
    if len(matches) != 1:
        raise ValueError("Fixture snapshot cardinality mismatch")
    return matches[0]


async def lookup(proc, url: str, case: str, cwd: Path, receipt: dict) -> dict:
    request_id = 0

    async def rpc(method: str, params: dict, notification=False):
        nonlocal request_id
        message = {"method": method, "params": params}
        if not notification:
            request_id += 1
            message["id"] = request_id
        proc.stdin.write(json.dumps(message).encode() + b"\n")
        await proc.stdin.drain()
        if notification:
            return None
        while line := await proc.stdout.readline():
            response = json.loads(line)
            if "method" in response and "id" in response:
                raise ValueError("Host requested interactive input")
            if response.get("id") == request_id:
                if "error" in response:
                    raise ValueError(f"Host rejected {method}, code {response['error'].get('code')}")
                return response["result"]
        raise ValueError(f"Host closed during {method}")

    await rpc("initialize", {"clientInfo": {"name": "chrome_fixture_read", "version": "1.0.0"}})
    await rpc("initialized", {}, notification=True)
    thread = await rpc("thread/start", {"cwd": str(cwd), "ephemeral": True,
                                        "sandbox": "read-only", "approvalPolicy": "on-request"})
    thread_id = thread["thread"]["id"]
    status = await rpc("mcpServerStatus/list", {"threadId": thread_id, "serverName": SERVER,
                                               "detail": "toolsAndAuthOnly"})
    rows = [row for row in status["data"] if row["name"] == SERVER]
    if len(rows) != 1 or set(tool["name"] for tool in rows[0]["tools"].values()) != set(TOOLS):
        raise ValueError("Thread's filtered tool catalog differs from expected")
    receipt["threadCatalogMatched"] = True

    async def call(name: str, arguments: dict) -> str:
        if name not in TOOLS:
            raise ValueError("Tool outside fixture scope")
        receipt["toolCalls"].append(name)
        result = await rpc("mcpServer/tool/call", {"threadId": thread_id, "server": SERVER,
                                                  "tool": name, "arguments": arguments})
        if result.get("isError") or any(c["type"] != "text" for c in result["content"]):
            if any("Socket directory path is too long" in c.get("text", "") for c in result["content"]):
                raise ValueError("Driver socket directory exceeds the Unix path limit")
            raise ValueError(f"Tool returned an error or unexpected format: {name}")
        return "\n".join(c["text"] for c in result["content"])

    await call("browser_navigate", {"url": url})
    dashboard = await call("browser_snapshot", {})
    if f"- Page URL: {url}\n" not in dashboard or 'heading "Case dashboard"' not in dashboard:
        raise ValueError("Dashboard URL or heading mismatch")
    ref = exactly_one(dashboard, rf'^\s*- link "{re.escape(case)}" \[ref=({REFERENCE})\]')
    await call("browser_click", {"target": ref, "element": case})
    detail = await call("browser_snapshot", {})
    if f"- Page URL: {url}cases/{case}\n" not in detail:
        raise ValueError("Selected case URL mismatch")

    def field(label: str) -> str:
        raw = exactly_one(detail, rf"^\s*- term \[ref={REFERENCE}\]: {label}\n"
                          rf"\s*- definition \[ref={REFERENCE}\]: (.+)$")
        return json.loads(raw) if raw.startswith('"') else raw

    return {"caseId": exactly_one(detail, r'- heading "Case (C-\d{3})" \[level=1\]'),
            "status": field("Status"), "openItems": int(field("Open items"))}


async def probe(host: str, node: str, work: Path, variant: int, receipt: dict, measure_handshake: bool):
    state = work / "trial.sqlite"
    task = fixture_script("resetters/reset.py", "--state", str(state), "--task", "dashboard_lookup",
                          "--variant", str(variant))
    case = exactly_one(task["prompt"], r"open (C-\d{3})\.")
    async with process(sys.executable, str(ROOT / "fixtures/smoke-app/server.py"), "--state", str(state),
                       cwd=work) as fixture:
        url = (await fixture.stdout.readline()).decode().strip()
        if not re.fullmatch(r"http://127\.0\.0\.1:[1-9]\d{0,4}/", url):
            raise ValueError("Invalid synthetic fixture origin")
        env = config(work, node, url.rstrip("/"), measure_handshake)
        receipt["version"] = subprocess.check_output([host, "--version"], cwd=work, env=env,
                                                     stderr=subprocess.DEVNULL, timeout=5).decode().strip()
        async with process(host, "app-server", "--stdio", cwd=work, env=env, stop_after_eof=True) as client:
            answer = await lookup(client, url, case, work, receipt)
    if measure_handshake:
        handshakes = [json.loads(path.read_bytes())
                      for path in sorted((work / "outputs").glob("handshake-*.json"))]
        if not handshakes or not all(item.get("clientAcknowledged") is True for item in handshakes):
            raise ValueError("Missing completed MCP initialization")
        receipt["mcpHandshakes"] = handshakes
    answer_file = work / "answer.json"
    answer_file.write_text(json.dumps(answer), encoding="utf-8")
    receipt["grade"] = fixture_script("graders/grade.py", "--state", str(state), "--answer", str(answer_file))
    receipt["status"] = "passed" if receipt["grade"]["passed"] else "failed"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--measure-handshake", action="store_true",
                        help="Instrument stdio to retain only MCP revision negotiation metadata.")
    args = parser.parse_args()
    node = binary("node")
    pin = json.loads((HERE / "package.json").read_text())["dependencies"]["@playwright/mcp"]
    installed = json.loads((BRIDGE / "package.json").read_text())["version"]
    if installed != pin:
        raise ValueError("Installed server differs from requested pin")
    report = {"observedAtUtc": datetime.now(timezone.utc).isoformat(),
              "scope": "Codex host / isolated headless Chrome / dashboard_lookup",
              "handshakeInstrumentation": args.measure_handshake,
              "mcpVersion": installed, "modelTurns": 0, "desktopGui": "not_exercised",
              "existingProfile": "not_exercised", "hosts": {}}
    hosts = {"cli": binary("codex"), "desktopBundledHost": str(DESKTOP / "Resources/codex-cli/bin/codex")}
    for index, (name, host) in enumerate(hosts.items(), 1):
        receipt = {"status": "failed", "family": "dashboard_lookup", "seed": index, "toolCalls": []}
        report["hosts"][name] = receipt
        # The driver creates AF_UNIX sockets beneath TMPDIR on macOS.
        with tempfile.TemporaryDirectory(prefix="cc-read-", dir="/tmp") as temp:
            try:
                run = probe(host, node, Path(temp), index, receipt, args.measure_handshake)
                asyncio.run(asyncio.wait_for(run, 35))
            except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
                receipt["diagnostic"] = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
    print(json.dumps(report, indent=2))
    return int(any(host["status"] != "passed" for host in report["hosts"].values()))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(f"Cannot run host fixture probe ({type(error).__name__}).", file=sys.stderr)
        raise SystemExit(1)
