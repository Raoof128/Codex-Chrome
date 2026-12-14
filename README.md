# Codex Chrome Companion

**v0.6.0 for macOS** · [Install](#install) · [Upgrade](#upgrade-an-existing-installation) · [Read a conversation](#read-a-conversation) · [Troubleshoot](#troubleshooting) · [Verification](#verification)

Use Codex to browse a public page or work in one signed-in Chrome tab you choose. Version 0.6.0 adds conversation panes, search within visible messages, independent scrolling and longer reviewed drafts. See the [release history](evidence/runtime/README.md) for measured results and limitations.

| What you want | What to ask Codex | How it works |
| --- | --- | --- |
| Browse a public page | “Open https://example.com and read the heading.” | A disposable window starts on demand. Website JavaScript is disabled. |
| Open your regular Chrome | “Bring my main Chrome forward.” | Confirm the Mac dialog within 30 seconds. This opens or focuses Chrome. Reading a tab needs a share. |
| Work in an existing tab | “Use my signed-in tab and tell me what’s visible in the right conversation pane.” | Select that HTTPS tab in Chrome and share it with this Codex chat. |
| Rehearse an approved record update | [Operate a fixture](#operate-a-fixture) | A separate broker and operator console control synthetic data. |

The [browser tool guide](skills/codex-chrome-companion/references/public-browsing.md) covers the nine tools in `codex_browser`. The [shared-tab guide](skills/codex-chrome-companion/references/shared-tab.md) covers all 15 tools in `shared_chrome_tab`. The nine [fixture tools](#fixture-mcp-tools) belong to `chrome_companion`.

## Install

Use a Mac with a graphical desktop, Google Chrome (127 or later for the extension), Python 3.13, Node.js 22 or later with npm, and system OpenSSL. To use Codex, install the Codex CLI and sign in. The commands below use Git and uv. The optional native control panel requires macOS 13 or later and a Swift 5.9-compatible toolchain. [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Playwright Chrome support](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge) · [uv virtual environments](https://docs.astral.sh/uv/pip/environments/)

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

`setup` enrolls the fixture identities. `register` writes the three project-scoped server entries to `.codex/config.toml`. Open a fresh Codex chat in the trusted checkout, or start the CLI with `./companion codex`. Other MCP clients can use `./companion browser-mcp` and `./companion shared-tab-mcp` over stdio.

## Install the Codex skill

The [Companion skill](skills/codex-chrome-companion/SKILL.md) tells Codex how to choose a session, select a pane and recover a share. Run this from the checkout for a first install.

```sh
skills_dir="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills_dir"
mkdir "$skills_dir/codex-chrome-companion" && cp -R skills/codex-chrome-companion/. "$skills_dir/codex-chrome-companion/"
```

If the directory exists, follow the [upgrade steps](#upgrade-an-existing-installation) to preserve local changes. The skill supplies instructions. Server registration makes the tools available.

## Use your signed-in tab

For a first install, register the native messaging host and open Chrome’s extension manager and the installed extension folder.

```sh
./companion shared-tab-setup --open
```

1. In your regular Chrome profile, enable **Developer mode**, choose **Load unpacked** and select the folder revealed in Finder. Pin **Codex Shared Tab**. [Chrome’s unpacked extension guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
2. Open the intended HTTPS page and sign in yourself. In Codex, ask to use the tab you already have open. Codex calls `tab_share` and shows an eight-digit code if pairing is needed.
3. With only the intended chat waiting, press **Command+Shift+Y** on that tab. If several chats are waiting or you want to check the destination, open the toolbar popup and choose **Share with chat** beside the matching code. Manual entry lasts five minutes. Reassign a conflicting shortcut at `chrome://extensions/shortcuts`.
4. Keep the tab selected during operations. Review requested changes in the toolbar popup and choose **Allow once** or **Deny**. Eligible links can run directly if you select **Follow links on this site without asking**. The shortcut leaves this option off.
5. Choose **Stop sharing** or ask Codex to stop. The tab stays open. With **Stay paired when I switch tabs**, you can leave an idle tab and return for a fresh read. Switching during an operation, leaving the origin, closing the tab or ending the session ends access.

**Privacy.** The extension can return rendered text from the selected top-level page to the model handling the conversation. A page-wide read can include content outside the viewport. Prefer a pane read for private conversations. The extension has no cookies, history, debugger or all-sites permission. Leave sign-in, credentials, payments and final purchase steps to the user. [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

## Upgrade an existing installation

Use the checkout that owns the current installation. For a Git checkout, review local changes and update the clean `main` branch with `git pull --ff-only`. For a source ZIP, update the same installation path. Refresh dependencies if their lockfiles changed using the [install commands](#install).

```sh
./companion register
./companion shared-tab-setup
codex mcp get codex_browser
codex mcp get shared_chrome_tab
```

1. Compare the installed skill with the checkout using `diff -ru "${CODEX_HOME:-$HOME/.codex}/skills/codex-chrome-companion" skills/codex-chrome-companion`. A difference is expected after an update. Preserve local edits before copying the new bundle. If the installed copy has no custom edits, use `cp -R skills/codex-chrome-companion/. "${CODEX_HOME:-$HOME/.codex}/skills/codex-chrome-companion/"`.
2. **Reload disconnects an active share.** You can leave the files staged until the share ends. Then choose **Reload** on the Codex Shared Tab card at `chrome://extensions`. Check that the card displays **0.6.0**.
3. Start a new Codex chat in the registered project. Ask Codex to check `tab_capabilities` for server version `0.6.0`, 15 shared tools and `maxFillUtf16` of 32,000. After pairing, `tab_diagnose` can report the running extension version without returning page text. Discover panes after diagnostics.

A call to `tab_capabilities` without arguments lists server support. To compare the tools in a particular chat, pass its actual shared tool names in `clientTools`, including the `tab_` prefix and omitting any server prefix. See [how to interpret the comparison](skills/codex-chrome-companion/references/recovery.md#check-each-layer).

The generated registration is project-specific. If a separate user-wide registration exists, check it outside the project too. A saved tool allowlist may still contain only the seven earlier shared tools. Preserve any custom server settings.

## Read a conversation

> Use my open X tab. Read only the right-hand conversation pane. Find “meeting” in the visible messages, scroll up once in that pane and tell me what changed. Do not send anything.

Unlock the conversation yourself before sharing. Codex can use the following sequence on a supported page. This example illustrates the workflow. Testing used synthetic messages and did not establish compatibility with every X layout.

| Step | Tool | What to check |
| --- | --- | --- |
| Discover | `tab_regions` | Match the intended pane by role, position and scrollability. A box contains left, top, width and height in CSS pixels. |
| Read | `tab_read_messages` or `tab_read_region` | Pass the temporary `region` to get separate visible rows or plain text. Sender and time depend on visible markup. |
| Search | `tab_find` | Supply the same `region` and a literal `query` up to 80 UTF-16 units. Only currently visible rows are searched. |
| Move | `tab_scroll_region` | Use the same scrollable pane. Check `scroll.moved`, position and the new rows. |
| Wait | `tab_wait` | If rendering is delayed, wait on that pane. The deadline defaults to 1,500 ms and accepts 250 to 5,000 ms. |

If a view returns `pending`, `truncated` or entries in `reasons`, report the portion actually observed. Unloaded history, embedded frames, closed shadow roots, canvas text and editable drafts may be unavailable. A missing match cannot establish that a message never existed.

Pane references expire after two minutes of inactivity. Discover fresh panes after another listing, a page-wide read or scroll, diagnostics, a thread change, navigation or a recovered share. Before clicking or filling, get a fresh control `ref` with `tab_read`.

## Scrolling and automatic connection

Ask “Scroll down 600 pixels” or “Go to the bottom and tell me what you see.” Use `browser_scroll` in a disposable window. In a shared tab, use `tab_read` then `tab_scroll` for a page, or `tab_regions` then `tab_scroll_region` for a specific pane. Page scrolling can choose a single visible chat log or main panel automatically. Choosing a pane explicitly helps when the inbox and conversation scroll independently.

Relative movements accept `up`, `down`, `left` and `right`, with 1 to 10,000 whole CSS pixels or a default of 85% of the viewport. Omit `pixels` for `top` or `bottom`. A reverse layout can have negative vertical coordinates. Check the boundary flags. A `browser_read` offset paginates text without moving the viewport.

Chrome starts the local host without manual port entry. **Local companion connected** means the host is available. Each Codex chat still needs its own tab selection. An interrupted idle share can recover for up to five seconds. Check `tab_status`, return to the original tab and read again. A browser restart needs a new selection.

## Enter longer text

> Fill the Notes field with my draft, preserve the paragraphs and stop before submitting.

Use `tab_read` to find a supported, labelled text input, search input or textarea. `tab_fill` replaces its value in one reviewed operation. The limit is **32,000 UTF-16 units**. Some emoji take two units. Shorter website limits still apply. Paragraphs need a textarea. Rich-text editors are unsupported.

Line endings are normalized before review. The popup displays the full text in a scrollable preview. Drafts over 256 units have 75 seconds for review. Shorter entries and reviewed clicks have 45 seconds. A successful fill checks the immediate field value. A site may change it later. Verify the result before any submission or retry.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| A chat has no scrolling or pane tools | Compare the tools offered to that chat with `tab_capabilities`. If that tool is missing too, check registration and open a fresh chat. |
| The new server is installed but Chrome still limits entry to 256 | Check the running extension card, finish any active share, reload the extension and pair in a fresh chat. Also check the field’s own limit. |
| Messages appear in Chrome but the read is empty | Check the selected tab and pane. Inspect `pending` and `reasons`. Try one visible word with `tab_find` after rendering settles. |
| A click or fill timed out | Inspect the result before considering another action. Never automatically repeat an uncertain write. |

See [connection and reader recovery](skills/codex-chrome-companion/references/recovery.md) for diagnostic fields and failure modes.

## Remove the integration

Finish any active share. To remove shared-tab support, remove **Codex Shared Tab** at `chrome://extensions` and run `./companion shared-tab-setup --remove`. To remove all generated project server entries, run `./companion unregister`. This leaves broker enrollment, recovery history, any separately configured user-wide entries and the copied skill in place.

## Try it in Codex

> Open https://www.iana.org/help/example-domains in Chrome. Follow “IANA-managed Reserved Domains” and tell me the page title.

The window stays open for follow-up requests such as “go back” and “close the browser.” Each MCP connection owns its own disposable profile. Closing the browser through the tool or ending the connection releases it.

For an offline example, ask “Open the browser start page, expand Browser controls, then search the library for privacy.” To bring your existing Chrome window forward, ask “Open my main Chrome.” To send it an address, ask “Open https://www.python.org in my main Chrome.”

## Operate a fixture

The `chrome_companion` server runs synthetic lookups, record updates, review queues and handoffs. It uses disposable fixtures and the Mac operator controls. Run `make mcp-smoke` for three graded examples. See the [fixture guide](fixtures/smoke-app/README.md) and [runnable workflow](tests/runtime_smoke.mjs). The [earlier Playwright connection experiment](evidence/connection/decision.md) used a different extension from Codex Shared Tab.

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

This section covers the fixture broker. For browser connection problems see [Chrome recovery](skills/codex-chrome-companion/references/recovery.md).

The default broker state lives under `~/.local/state/codex-chrome-companion`. For a separate installation, put `--state-dir /short/private/path` **before** the command. Setup creates private per-installation TLS credentials and verifies all three client-role handshakes. Two Unix sockets separate executor traffic from operator controls. An unrestricted shell running under the same macOS account can read that account’s credentials. An OS lock covers the broker and driver lifetime. The SQLite journal stores keyed replay protection and redacted receipts. The broker keeps field values and frozen action bodies in memory. The disposable fixture has its own database so the grader can independently verify saved values. Stop and ownership transfer invalidate outstanding authority. An uncertain dispatched effect fences new mutations until the operator reviews it. [Protocol](packages/protocol/README.md) · [Local security model](codex-chrome-agent-pack-v3/SPEC.md)

The terminal and desktop each have 4,096 new request slots over a rolling seven-day period. Accepting a proposal reserves a slot for its eventual resume. Expiring quota charges preserves the original replay records and any unresolved effects. Older journals upgrade on first broker startup. Existing bindings remain valid and new quota accounting starts then.

Each client has space for 32 pending handoff notices. In the operator console, use `status` to see `handoffRequests`, then `dismiss TASK REVIEW_REF` to remove one obsolete notice. This leaves the execution state unchanged. The console’s `status` command also shows the binding, lease, pending proposals and unresolved effects. For an uncertain save in the same fixture session, `reconcile TASK OPERATION` checks its operation-specific database receipt. A missing receipt leaves the outcome uncertain. Use `resolve TASK OPERATION stop_task` to retire an uncertain task, or `resolve TASK OPERATION allow_new_plan` after reviewing it. Both record the decision and preserve the prior effect history. To stop the broker, run `./companion control shutdown`. See [Remove the integration](#remove-the-integration) for cleanup.

## Verification

The [v0.6.0 verification report](evidence/runtime/companion-0.6.0.md) records **289 passing tests** and **17 additional chat scenarios**. Both tested Codex host executables discovered the browser and shared-tab catalogs. A temporary Chrome for Testing profile exercised pane selection, independent scrolling, recovery and reviewed bilingual text entry. These checks did not use a private X conversation or drive the Codex desktop interface.

For older release results see the [runtime history](evidence/runtime/README.md), [v0.5.1 fixes](evidence/runtime/companion-fixes-0.5.1.md) and [original chat audit](evidence/runtime/chat-reader-gap-audit-0.5.1.md). The disposable reader limits decoded main documents to 2 MiB before rendering. Proxy traffic and returned text have separate limits.

| Command | What it exercises |
| --- | --- |
| `make check` | Checks the original pack, protocol fixtures, runtime, browser and SDK tests, then runs the 17 chat scenarios in strict mode. |
| `node tests/chat_reader_audit.mjs --strict` | Run only the chat scenarios against intercepted, synthetic HTML in a fresh Chrome profile. A gap fails the run. |
| `make mcp-smoke` | The nine-tool workflow through the shipped launcher, with two enrolled clients, real Chrome and an independent database grader. |
| `make host-smoke` | Checks the tool catalogs, pairing lifecycle, disposable browsing and fixture workflow through the CLI and desktop-bundled host. It does not drive the desktop GUI. |
| `make browser-smoke` | Opens visible Chrome, follows a link between two public IANA pages and searches Python.org. Requires internet access. |
| `make browser-model-smoke` | Sends one natural-language request through the signed-in Codex CLI and verifies its reported page title against its browser tool results. Requires internet access and uses one model turn. |
| `make main-chrome-smoke` | Asks the signed-in Codex CLI to open your main Chrome and checks the foreground app against the default Chrome process. Requires **Allow once** in the Mac dialog, brings your real Chrome forward and uses one model turn. |
| `make shared-tab-smoke` | Tests the extension, pane tools, long drafts, click review and tab isolation in a temporary Chrome for Testing profile. Install the test browser once with `node spikes/connection/node_modules/playwright-core/cli.js install --no-shell chromium`. |
| `node tests/shared_tab_smoke.mjs --reconnect` | Restarts Chrome for Testing with the extension configured, stops its private standby host, and waits for automatic recovery before exercising the signed-in fixture. |
| `make shared-tab-model-smoke` | Checks that a real Codex model routes a signed-in tab request to pairing and gives the user the correct code. Uses one model turn. |
| `make smoke` | The original 24 deterministic Chrome replays across three fixture families. |
| `make fixture-probes` | Document identity, retirement of fixture sessions and handshakes with the fixture host. |
| `make panel` | Build the local native control panel. |
| `make package` | Build `dist/codex-chrome-companion-0.6.0.zip` from the source allowlist, skill, documentation and synthetic evidence. |
