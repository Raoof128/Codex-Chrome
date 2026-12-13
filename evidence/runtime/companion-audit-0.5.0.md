# Chrome Companion audit

14 December 2026 · macOS · local version 0.5.0

For the follow-up fixes and checks, see [version 0.5.1](companion-fixes-0.5.1.md).

## What changed

| Finding in 0.4.1 | Resolution in 0.5.0 | Verification |
| --- | --- | --- |
| Neither browser server could physically scroll. The public reader's offset only selected text. | Both servers support vertical and horizontal motion, top and bottom. Each result includes a bounded view, new references and a movement receipt. | Real disposable Chrome, a signed-in test shop and a nested scroll panel. Covered stale controls, offscreen content, a long paragraph, invalid distances and hitting a boundary. |
| Standby waited for a one-minute alarm after host loss. | Retry starts at 250 ms and backs off to 8 s. A 30-second alarm covers suspension. | Five cold Chrome restarts and forced standby host exits in separate test profiles. |
| Loss of an idle paired process required another grant. | An in-memory random key lets the same worker recover the same tab, origin and chat within five seconds. The recovery endpoint is absent from toolbar offers. A fresh read is required. | Killed only the test profile's paired host. Verified recovery, wrong-key and wrong-origin refusal, fresh-read requirement and Stop. |
| The popup polled every 1.5 s and pairing required picking a chat button. | The open popup refreshes offers every 300 ms. Command+Shift+Y requests a fresh offer list and shares only when one offer is present. A switch or Stop cancels the pending shortcut. | Chrome registered the key in a clean profile. Worker tests covered one, multiple and stale replies, cancellation and continued click review. No physical keystroke was sent to the personal profile. |
| Old installation inventories and Codex tool lists excluded the scroll helper and tools. | The installer recognises the previous, hash-verified inventory. The project generator migrates known registrations. The local Codex lists now include both scroll tools. | Upgrade tests, on-disk comparison of all 12 installed files, and Codex discovery in both installed host executables. |

## Connection and approval

The shared extension uses [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) over standard streams. The MCP session uses a private local Unix socket. No TCP port needs to be entered or opened for pairing. The separate disposable browser manages its own temporary loopback proxy.

The standby connection starts automatically. It can return pending chat codes but cannot read a tab. A fresh signed-in share needs a [Chrome activeTab gesture](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab). Only use the shortcut when expecting one specific chat. With multiple waiting chats, use the matching code in the toolbar. A single pending request alone does not prove which chat the user intended. The shortcut keeps the tab paired during idle switches and leaves automatic link following off.

Reads, scrolling and idle recovery need no further approval. Button clicks and filling ordinary fields still require review. The toolbar can grant simple same-origin link navigation when sharing. No all-sites permission, debugger permission, cookie access or background reading was added. A local process running under the same OS account remains within the trust boundary. The short recovery grant is held in memory. An interrupted operation is never replayed automatically.

## Timing

Five consecutive runs of `node tests/shared_tab_smoke.mjs --reconnect` used Chrome for Testing 159.0.8154.6, temporary profiles, a local HTTPS shop and a fresh MCP client per run.

| Measurement in ms | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 | Median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Standby process exit to replacement process observed | 350 | 353 | 349 | 346 | 354 | 350 |
| Idle paired host exit to replacement and paired status | 244 | 240 | 239 | 237 | 237 | 239 |
| Scroll to bottom through MCP and return the new view | 42 | 41 | 41 | 42 | 41 | 41 |

The recovery probe polls at 80 ms intervals. Detecting a process measures launch. The separate paired check measures the chat's status. These timings exclude human decisions, model response time, real network loads and sleep. Chrome can delay [alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms) while the computer sleeps.

## Capability inventory

| Surface | Available tools and scope | Limits |
| --- | --- | --- |
| Disposable browser | `browser_open`, `browser_read`, `browser_scroll`, `browser_follow`, `browser_click`, `browser_search`, `browser_back`, `browser_close` | Public HTTPS, JavaScript disabled, native disclosures and plain GET searches. No general text entry, forward, refresh, file transfer, screenshot or arbitrary keyboard input. |
| Regular Chrome launcher | `browser_open_main` | Dispatch or foreground only. Cannot inspect the resulting page. |
| Selected signed-in tab | `tab_share`, `tab_status`, `tab_read`, `tab_scroll`, `tab_click`, `tab_fill`, `tab_stop` | One selected HTTPS tab and origin. No general iframe, shadow DOM, rich editor, drag, hover, dropdown, upload, checkout or multi-tab automation. Site scripts may reject synthetic clicks. |
| Synthetic operator fixtures | Nine task, observation, review, operation, handoff and diagnostic tools | Separate operator lease and approval workflow. No authority over the signed-in profile. |

The scroll target is the page, falling back to a scrollable panel under the centre when the page cannot scroll. Multiple side panes are ambiguous. Both readers limit traversal. Virtualised lists may load after the returned view, and a viewport intersection does not guarantee a control is uncovered. Use a fresh filtered read if needed. The next practical improvements are explicit scroll-region selection and a bounded wait for new results on dynamic pages.

## Verification and remaining work

- `make check` completed with **276 passed**, 0 failed, 0 errors, 0 skipped and 0 cancelled. The breakdown was 126 protocol, 11 fixture, 72 Python runtime and 67 Node tests. The separate integrity check passed 905 checks over 133 files. Contract fixtures covered 43 positive cases, 55 negative cases and one correlation case.
- `make smoke` passed all 24 deterministic Chrome replays across three fixture families in a temporary source copy with no failures, skips or automatic retries.
- `make host-smoke` passed with CLI 0.177.4 and desktop-bundled host 0.177.1. Each discovered nine browser and seven shared-tab tools and exercised disposable scrolling. The test used temporary configurations and no model turns.
- `make browser-smoke` passed public IANA navigation and a Python.org search with a verified release. `make mcp-smoke` passed three workflows, 109 calls and 12 independent grading checks. One intended synthetic commit occurred and no duplicate effects were recorded.
- The signed-in fixture tested background denial, sibling isolation, refusal of stale references, Stop, an approved fill, a denied click and exactly one basket change after approval. No personal account was used.
- npm audit and pip-audit reported no known advisory matches for the production Node dependency tree and the six pinned Python packages. These checks do not assess browser binaries, operating-system components or every possible defect.

The earlier review's four Medium and two Low items were open in version 0.5.0. The main-Chrome launcher still relies on the caller to communicate explicit user intent. The fixture broker still shares its request and handoff capacity across clients. The public reader still checks declared document length, and the local fixture and proxy have outstanding connection-accounting limits. These areas were reviewed against the current implementation. No resource-exhaustion testing was performed. See [registration](../../packages/companion/registration.py), [broker](../../packages/companion/engine.py), [reader](../../spikes/connection/automatic_session.mjs), [fixture](../../fixtures/smoke-app/server.py) and [proxy](../../spikes/connection/automatic_network.mjs).

The tests did not cover hardware sleep and wake, the interactive Codex desktop chat UI or real signed-in sites. The installed unpacked extension needs a reload after existing shares finish. A new Codex session loads the updated tool lists.
