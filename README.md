# Codex Chrome Companion

Codex Chrome Companion lets Codex browse public sites in a disposable Chrome window, or work inside one signed-in Chrome tab you share. On macOS, it also provides an operator-controlled test fixture for rehearsing record updates.

| What you want to do | How it works |
| --- | --- |
| Browse a public site | Codex starts a disposable Chrome profile on demand. It can read page text, scroll, follow links, toggle HTML details, submit a plain GET search and go back. |
| Open your regular Chrome | Ask explicitly for “my main Chrome.” Codex can bring it forward, start it or send it an HTTPS address. Review the request in the Mac dialog. Chrome chooses which profile handles the address. The tool reports whether it dispatched the request. |
| Use a tab where you are already signed in | Share that tab with the **Codex Shared Tab** extension. Codex can read and scroll its visible page, follow same-site links, enter search terms and request button clicks in the existing session. |
| Rehearse an update with approval | Start a fixture broker, review the proposed action in the local controls and approve a specific revision. The fixture records the outcome for independent verification. |

Website JavaScript is disabled in the disposable profile. Its click tool operates HTML disclosure controls. Interactive sites such as Amazon use the shared-tab workflow below. Sign in yourself before sharing.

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

`setup` enrolls the local fixture identities. `register` installs the three project-scoped MCP entries. It grants standing tool approval to the disposable browser. Opening regular Chrome has its own Mac confirmation. Check the address, if any, and choose **Allow once** within 30 seconds. Cancelling or closing the dialog leaves Chrome alone. The separate shared-tab tools enforce pairing and action review in Chrome. Open a new chat in the trusted project directory to load the tools, or launch a session in Terminal with `./companion codex`. Other MCP clients can run `./companion browser-mcp` or `./companion shared-tab-mcp` over stdio.

## Install the Codex skill

The [Companion skill](skills/codex-chrome-companion/SKILL.md) helps Codex choose the right Chrome session, scroll, and recover a share. Install it after registering the servers. For a first install from this checkout, run the following commands.

```sh
skills_dir="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills_dir"
mkdir "$skills_dir/codex-chrome-companion" && cp -R skills/codex-chrome-companion/. "$skills_dir/codex-chrome-companion/"
```

If the directory already exists, review any local edits before replacing the bundle. Open a new Codex chat in the registered project and try “Use $codex-chrome-companion to open https://example.com”. The skill supplies instructions. The MCP servers provide the browser tools.

## Use your signed-in tab

Run this once from the installed checkout. It registers the native messaging host, opens Chrome's extensions page and reveals the extension folder in Finder.

```sh
./companion shared-tab-setup --open
```

1. In your regular Chrome profile, turn on **Developer mode**, choose **Load unpacked**, and select the folder revealed in Finder. Pin **Codex Shared Tab** in the toolbar. The setup command prints the full folder path. To upgrade an existing checkout, run `./companion register` and `./companion shared-tab-setup`, then click **Reload** for Codex Shared Tab and start a new chat. Finish any active share first. [Chrome's unpacked extension guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
2. Open the Amazon product you want in that profile. In a new Codex chat in this project, say **“Use my signed-in Amazon tab. Tell me the product and price, then add one to my basket. Stop there.”**
3. With only your intended chat waiting, press **Command+Shift+Y** on the product tab to share it. The shortcut uses the current tab, keeps the idle share when you switch tabs and leaves automatic link navigation off. If several chats are waiting, or you want to verify the chat, choose **Share with chat** beside its eight-digit code in the **Codex Shared Tab** popup. Manual entry is available for five minutes. If the shortcut conflicts with another extension, assign it at `chrome://extensions/shortcuts`.
4. Review the action and target in the Chrome popup. Choose **Allow once** or **Deny**. For browsing, you can opt in to **Follow links on this site without asking** when you share. Button clicks and text entry still show a review. Codex can read again to verify the basket. Choose **Stop sharing** or tell Codex to stop. With **Stay paired when I switch tabs** selected, returning to the same idle tab resumes access after a fresh read. Switching away during an operation, leaving the shared origin, closing the tab or ending the chat ends the share.

The extension uses the browser's existing sign-in. Codex receives a bounded view of the visible top-level document, including text displayed to the signed-in user. It may send that information to the model handling your chat. The extension has no cookie, history, debugger or all-sites permission. Chrome connects to the local native host at startup. The standby connection has no page access. It retries automatically after host loss while Chrome is running. Each chat separately pairs with one tab. Chrome reconnects after a browser restart, and a new share requires your selection. [Chrome service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle/) · [Alarm behavior during sleep](https://developer.chrome.com/docs/extensions/reference/api/alarms) Login, payment and final purchase flows are outside the supported workflow. A site may reject synthetic button clicks, render controls in an iframe or omit a control from the bounded view. Verify the resulting page before repeating a change.

### Scrolling and automatic connection

Ask “Scroll down 600 pixels” or “Go to the bottom and tell me what you see.” Use `browser_scroll` in a disposable window. For a shared tab, call `tab_read` first, then `tab_scroll`. Both accept `{"direction":"down","pixels":600}`. Directions are `up`, `down`, `left`, `right`, `top` and `bottom`. Relative movements default to 85% of a screen and accept 1 to 10,000 CSS pixels. Omit pixels for top or bottom.

The response includes a new bounded viewport view, fresh references and a `scroll` object with the target, coordinates, movement and vertical boundaries. When the document cannot scroll, the tool looks for a scrollable panel under the centre. On dynamic sites, additional content may appear later. Read again if needed. A text offset in `browser_read` still paginates the document without moving it.

The companion connects locally without a port number. Chrome starts the standby host. After a brief interruption an idle share can recover automatically for five seconds in the same chat, tab and origin. Read again after recovery. Stopping, switching during a command, changing sites or restarting Chrome ends that grant. A new share still needs one gesture. See the [audit and timing results](evidence/runtime/companion-audit-0.5.0.md).

### Read a conversation in v0.6.0

Share the intended tab in the same Codex chat. Try “Read the visible messages in the right conversation pane. Scroll up once in that pane and tell me what changed.” Let the user unlock the site first. A signed-in conversation stays in its original browser tab.

| Tool | Use |
| --- | --- |
| `tab_capabilities` | List the server's supported tools and text limit. Optionally pass `clientTools` with the current chat's bare tool names to compare them. This tool works before sharing. |
| `tab_diagnose` | Check the running extension version, loading state, counts of panes, frames, draft areas, canvases and open shadow roots, plus scan limits. No page text is returned. |
| `tab_regions` | Identify visible panes by role, scrolling support and box in CSS pixels, ordered as left, top, width and height. |
| `tab_read_region` | Pass the selected `region` to read visible text inside it. |
| `tab_read_messages` | Read separate visible rows in that pane. Explicitly marked sender and time text may also be returned. |
| `tab_find` | Pass `region` and a short literal `query`. Search across adjacent inline text within each visible row. |
| `tab_scroll_region` | Pass `region`, `direction` and optional `pixels`. Read the same pane after moving it once. |
| `tab_wait` | Wait for the selected pane to settle. The optional `timeoutMs` ranges from 250 to 5,000 and defaults to 1,500. |

Pane references expire after two minutes of inactivity. Refresh with `tab_regions` after a new page read, diagnostics, navigation, a changed conversation or an interrupted share. These commands provide a bounded view of rendered content. Older history may require scrolling. Site layouts determine whether message boundaries can be inferred. Missing messages or metadata are inconclusive when the view is partial. Embedded documents, closed shadow roots, canvas text, editable drafts and credentials remain outside the reader.

### Enter longer text

`tab_fill` accepts up to 32,000 UTF-16 units in ordinary text, search and textarea fields. Many emoji count as two units. The website's smaller `maxlength` takes precedence. Use a textarea for paragraphs. Line endings are normalized before the full text is shown for one review. The popup allows 75 seconds for drafts over 256 units and 45 seconds otherwise. Review and submission are separate. The tool does not type into rich-text composers or submit a message. If a site changes the text, verify the field before retrying.

See [verification and design references](evidence/runtime/companion-0.6.0.md) for the tested scope.

On a long page, ask Codex to find the product name or a button label such as **Add to Cart**. The shared reader accepts a literal text filter and returns matching controls with fresh references.

To disconnect the integration permanently, stop sharing, remove **Codex Shared Tab** at `chrome://extensions` and run `./companion shared-tab-setup --remove`. If Chrome says the local host is unavailable, run `./companion shared-tab-setup` from this checkout and start a fresh share in the same chat.

### What informed the design

Anthropic documents an extension that can interact with existing signed-in pages, a visible tab group, and a manual approval mode. This project's toolbar shows which site is shared and lets the user review actions. Chrome's `activeTab` permission grants temporary access when the user invokes the extension. Native messaging connects that extension to the local host over stdio. [Claude Code with Chrome](https://code.claude.com/docs/en/chrome) · [Claude in Chrome permissions](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) · [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)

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

The terminal and desktop each have 4,096 new request slots over a rolling seven-day period. Accepting a proposal reserves a slot for its eventual resume. Expiring quota charges preserves the original replay records and any unresolved effects. Older journals upgrade on first broker startup. Existing bindings remain valid and new quota accounting starts then.

Each client has space for 32 pending handoff notices. In the operator console, use `status` to see `handoffRequests`, then `dismiss TASK REVIEW_REF` to remove one obsolete notice. This leaves the execution state unchanged. The console’s `status` command also shows the binding, lease, pending proposals and unresolved effects. For an uncertain save in the same fixture session, `reconcile TASK OPERATION` checks its operation-specific database receipt. A missing receipt leaves the outcome uncertain. Use `resolve TASK OPERATION stop_task` to retire an uncertain task, or `resolve TASK OPERATION allow_new_plan` after reviewing it. Both record the decision and preserve the prior effect history. To stop the broker, run `./companion control shutdown`. To remove the generated workspace entry, run `./companion unregister`. Enrollment and recovery history remain in the state directory.

## Verification

Version 0.5.1 addresses all six findings in the earlier assessment. See the [fixes, checks and limits](evidence/runtime/companion-fixes-0.5.1.md). The public reader checks up to 2 MiB of decoded document content before rendering. This limit applies to the main document. Separate limits cover proxy traffic and returned text.

On 7 December 2026, the v0.4.0 browser test loaded the installed extension in Chrome for Testing 159 and paired it through the native host. The shared reader saw a synthetic member-only product. A second tab's marker and the session cookie stayed out of the result. A denied click produced zero basket updates and an approved click produced one. Stopping sharing kept the tab open and revoked further reads. Both installed Codex hosts exercised pairing, and a real Codex model gave the user the matching code. A separate signed-out Amazon Australia probe returned **Server Busy**. Live Amazon account control remains unverified. [Repeatable browser test](tests/shared_tab_smoke.mjs)

On 7 December 2026, a clean install of the v0.3.0 package passed all nine verification targets. All **225 tests passed**, with zero failures, errors or skips. All **24 browser replays** passed without retries. Each of eight intended fixture updates was saved exactly once. Two public browsing workflows passed, and an explicit model request brought the existing main Chrome process to the foreground.

The first-party security assessment recorded **four Medium and two Low findings**, all open in v0.3.0. They concern main-Chrome consent, shared broker capacity, document size limits and local connection handling. The dependency check found zero published advisory matches across 101 locked package versions on the assessment date.

| Command | What it exercises |
| --- | --- |
| `make check` | Original pack integrity and wire fixtures, Python runtime and browser regressions, IPC, crash recovery and official SDK interoperability. |
| `make mcp-smoke` | The nine-tool workflow through the shipped launcher, with two enrolled clients, real Chrome and an independent database grader. |
| `make host-smoke` | Automatic browsing on the offline start page and the original task workflow through both installed Codex host executables. |
| `make browser-smoke` | Opens visible Chrome, follows a link between two public IANA pages and searches Python.org. Requires internet access. |
| `make browser-model-smoke` | Sends one natural-language request through the signed-in Codex CLI and verifies its reported page title against its browser tool results. Requires internet access and uses one model turn. |
| `make main-chrome-smoke` | Asks the signed-in Codex CLI to open your main Chrome and checks the foreground app against the default Chrome process. Requires **Allow once** in the Mac dialog, brings your real Chrome forward and uses one model turn. |
| `make shared-tab-smoke` | Exercises the real extension and native host in a temporary Chrome for Testing profile with a synthetic signed-in shop. Install the test browser once with `node spikes/connection/node_modules/playwright-core/cli.js install --no-shell chromium`. |
| `node tests/shared_tab_smoke.mjs --reconnect` | Restarts Chrome for Testing with the extension configured, stops its private standby host, and waits for automatic recovery before exercising the signed-in fixture. |
| `make shared-tab-model-smoke` | Checks that a real Codex model routes a signed-in tab request to pairing and gives the user the correct code. Uses one model turn. |
| `make smoke` | The original 24 deterministic Chrome replays across three fixture families. |
| `make fixture-probes` | Document identity, retirement of fixture sessions and handshakes with the fixture host. |
| `make panel` | Build the local native control panel. |
| `make package` | Rebuild the source ZIP from reviewed source paths and synthetic evidence. |

The v0.3.0 desktop check exercised its bundled host executable. The interactive Codex desktop chat UI and comparative performance remain unverified. The main-Chrome launcher test checked foregrounding only. The earlier Playwright extension route remains disabled after selected-tab isolation failed in supervised tests. Version 0.4.0 introduces the independent Codex Shared Tab extension. [Runtime verification](evidence/runtime/README.md) · [Earlier Playwright connection decision](evidence/connection/decision.md)
