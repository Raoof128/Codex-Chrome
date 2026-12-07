# Codex Chrome Companion

Codex Chrome Companion provides two local Model Context Protocol (MCP) servers for macOS. Use `codex_browser` to have Codex open a visible Chrome window and read a public site. Use `chrome_companion` to rehearse record changes and handoffs between two Codex clients in a synthetic fixture.

| What you want to do | How it works |
| --- | --- |
| Browse a public site | Codex starts a disposable Chrome profile on demand. It can read page text, follow links, toggle HTML details, submit a plain GET search and go back. |
| Open your regular Chrome | Ask explicitly for “my main Chrome.” Codex can bring it forward, start it or send it an HTTPS address. Chrome chooses which profile handles the address. The tool reports whether it dispatched the request. |
| Rehearse an update with approval | Start a fixture broker, review the proposed action in the local controls and approve a specific revision. The fixture records the outcome for independent verification. |

Website JavaScript is disabled in the disposable profile. The click tool operates HTML disclosure controls. Account sign-in, adding an item to an Amazon basket and checkout are outside the shipped tool set. Page reading, clicking and closing all apply to the disposable window. The main-Chrome tool has no access to personal tab contents.

## Install

Use a Mac with a graphical desktop, Google Chrome, Python 3.13, Node.js 22 or later with npm, and system OpenSSL. To use Codex, install the Codex CLI and sign in. The commands below use Git and uv. The optional native control panel requires macOS 13 or later and a Swift 5.9-compatible toolchain. [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Playwright Chrome support](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge) · [uv virtual environments](https://docs.astral.sh/uv/pip/environments/)

```sh
git clone https://github.com/Raoof128/Codex-Chrome.git
cd Codex-Chrome
uv venv --python 3.13 .venv
uv pip install --python .venv/bin/python --require-hashes -r packages/protocol/requirements.txt
npm ci --prefix spikes/connection --ignore-scripts
./companion setup
./companion register
make check
```

If you downloaded a source ZIP, extract it and run the commands starting at `uv venv` from its root directory. With standard Python, replace the two uv commands with `python3.13 -m venv .venv` and `.venv/bin/python -m pip install --require-hashes -r packages/protocol/requirements.txt`.

`setup` enrolls the local fixture identities. `register` writes project-scoped Codex settings and grants standing approval to the eight browser tools, including the main-Chrome launcher. That launcher relies on Codex to recognize an explicit request. It has no independent per-request consent check. Open a new chat in the trusted project directory to load the tools, or launch a session in Terminal with `./companion codex`. Other local MCP clients can run `./companion browser-mcp` over stdio.

## Try it in Codex

> Open https://www.iana.org/help/example-domains in Chrome. Follow “IANA-managed Reserved Domains” and tell me the page title.

The window stays open for follow-up requests such as “go back” and “close the browser.” Each MCP connection owns its own disposable profile. Closing the browser through the tool or ending the connection releases it.

For an offline example, ask “Open the browser start page, expand Browser controls, then search the library for privacy.” To bring your existing Chrome window forward, ask “Open my main Chrome.” To send it an address, ask “Open https://www.python.org in my main Chrome.”

## Operate a fixture

The `chrome_companion` server supports case lookup, record updates, review queues and handoff between two Codex clients. Run `make mcp-smoke` for three automatically graded examples. The Mac panel controls approvals in this workflow. Testing the existing-profile extension exposed the unselected Review queue tab, so this build operates on disposable fixtures. [Connection test](evidence/connection/decision.md) · [Runnable fixture example](tests/runtime_smoke.mjs)

1. In one terminal, run `./companion broker --fixture structured_record_update --variant 1`. If a metadata-only broker already owns the installation, close it with `./companion control shutdown` first. A broker launched on demand by an MCP client serves task metadata until the operator starts a fixture session.
2. In Codex, call `task_create` with a fresh request ID and a goal. The returned task ID identifies the work across connections.
3. In another terminal run `./companion control`. Type `bind TASK`, then `enable`, substituting the returned ID. The open console renews the five-second control lease once per second.
4. In Codex use `task_continuation` to obtain the authorized tab and epochs. Use `observe` with scope `relevant`, then `find` to resolve targets. Submit a reviewed recipe with `actions`. The result includes the operation ID and proposal revision.
5. In the console, type `review TASK OPERATION` to inspect the exact proposal and `approve TASK OPERATION REVISION` to approve it. In Codex call `operation_resume` with a new request ID and the frozen revision. `operation_status` returns verification and effect receipts.
6. Type `stop` in the console to pause. To hand the bound task to the other enrolled client, use `transfer TASK desktop` or `transfer TASK terminal`. Enable again and refresh the observation on the receiving client.

The fixture families are `dashboard_lookup`, `structured_record_update` and `semantic_ui_regression`, each with variants 1–4. Version 1.0.0 of the fixture recipes supports browsing, preparing permitted field values and committing one verified save. The adapter checks the originating document, target and destination. A conflicting field edit requires a fresh plan.

### Native Mac controls

With a fixture broker running, launch the native control panel from this checkout.

```sh
./script/build_and_run.sh
```

The build script uses SwiftPM and the installed macOS toolchain, then stages the ad-hoc-signed app in `dist/Companion Control.app`. The panel runs a bundled control-only client with this installation’s Python interpreter. Use `make panel` to build the app without opening a window. The Run action in the project’s Codex environment uses the same launcher. A downloaded source ZIP needs a local build so its panel uses the correct local interpreter.

## Fixture MCP tools

All tools take `{"requestId":"unique-id","params":{...}}`. Repeat the same ID and arguments for recovery after a lost response. The broker checks the authenticated principal, request body and task before it uses a stored receipt.

| Tool | Purpose |
| --- | --- |
| `task_create` | Create a task and return its ID. |
| `task_continuation` | Read authorized bindings, ownership epoch, pending work and unresolved effects. |
| `observe` | Read a bounded, scoped semantic view of the bound fixture tab. |
| `find` | Match role, name or text in a specific observation and obtain opaque target references. |
| `actions` | Freeze a bounded action plan against a named, versioned fixture recipe. |
| `operation_status` | Retrieve an operation’s lifecycle, per-step effects and verification receipts. |
| `operation_resume` | Resume an approved revision after checking current control and context. |
| `handoff_request` | Request human intervention or pause work for an ownership transfer. |
| `diagnostics` | Read bounded health information for an authorized task. |

## State and recovery

The default installation lives under `~/.local/state/codex-chrome-companion`. For a separate installation, put `--state-dir /short/private/path` **before** the command. Setup creates private per-installation TLS credentials and verifies all three client-role handshakes. Two Unix sockets separate executor traffic from operator controls. An unrestricted shell running under the same macOS account can read that account’s credentials. An OS lock covers the broker and driver lifetime. The SQLite journal stores keyed replay protection and redacted receipts. The broker keeps field values and frozen action bodies in memory. The disposable fixture has its own database so the grader can independently verify saved values. Stop and ownership transfer invalidate outstanding authority. An uncertain dispatched effect fences new mutations until the operator reviews it. [Protocol](packages/protocol/README.md) · [Local security model](codex-chrome-agent-pack-v3/SPEC.md)

The console’s `status` command shows the binding, lease, pending proposals and unresolved effects. For an uncertain save in the same fixture session, `reconcile TASK OPERATION` checks its operation-specific database receipt. A missing receipt leaves the outcome uncertain. Use `resolve TASK OPERATION stop_task` to retire an uncertain task, or `resolve TASK OPERATION allow_new_plan` after reviewing it. Both record the decision and preserve the prior effect history. To stop the broker, run `./companion control shutdown`. To remove the generated workspace entry, run `./companion unregister`. Enrollment and recovery history remain in the state directory.

## Verification

On 7 December 2026, a clean install of the v0.3.0 package passed all nine verification targets. All **225 tests passed**, with zero failures, errors or skips. All **24 browser replays** passed without retries. Each of eight intended fixture updates was saved exactly once. Two public browsing workflows passed, and an explicit model request brought the existing main Chrome process to the foreground.

The first-party security assessment recorded **four Medium and two Low findings**, all open in v0.3.0. They concern main-Chrome consent, shared broker capacity, document size limits and local connection handling. The dependency check found zero published advisory matches across 101 locked package versions on the assessment date.

| Command | What it exercises |
| --- | --- |
| `make check` | Original pack integrity and wire fixtures, Python runtime and browser regressions, IPC, crash recovery and official SDK interoperability. |
| `make mcp-smoke` | The nine-tool workflow through the shipped launcher, with two enrolled clients, real Chrome and an independent database grader. |
| `make host-smoke` | Automatic browsing on the offline start page and the original task workflow through both installed Codex host executables. |
| `make browser-smoke` | Opens visible Chrome, follows a link between two public IANA pages and searches Python.org. Requires internet access. |
| `make browser-model-smoke` | Sends one natural-language request through the signed-in Codex CLI and verifies its reported page title against its browser tool results. Requires internet access and uses one model turn. |
| `make main-chrome-smoke` | Asks the signed-in Codex CLI to open your main Chrome and checks the foreground app against the default Chrome process. Brings your real Chrome forward and uses one model turn. |
| `make smoke` | The original 24 deterministic Chrome replays across three fixture families. |
| `make fixture-probes` | Document identity, retirement of fixture sessions and handshakes with the fixture host. |
| `make panel` | Build the local native control panel. |
| `make package` | Rebuild the source ZIP from reviewed source paths and synthetic evidence. |

The desktop check exercised its bundled host executable. The interactive Codex desktop chat UI and comparative performance remain unverified. The main-Chrome test checked foregrounding only. The existing-profile extension remains disabled after selected-tab isolation failed in supervised tests. [Runtime verification](evidence/runtime/README.md) · [Existing-profile connection decision](evidence/connection/decision.md)
