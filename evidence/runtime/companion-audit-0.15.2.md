# Chrome Companion 0.15.2 audit

2 January 2027 · macOS · Local build

## The short version

A routine settings change can now take **two MCP calls before cleanup**. One call finds the only eligible tab on a known site and returns the controls. The next sets the three values together and returns a fresh view and screenshot. In the test, a different tab stayed active. When two tabs matched, neither was selected automatically.

This remains an MCP integration. Codex controls its tool catalog and which tools load in a chat. The update keeps the existing 51 shared tools, adds optional arguments and teaches both clients the shorter path. Existing calls still work. No extension permissions were added.

## Measurements

| Operation | Incoming 0.15.1 | Local 0.15.2 | What the number means |
|---|---:|---:|---|
| New MCP process through tool listing | 242.08 ms | 199.16 ms | Median of 12 launches per version on the same Mac, 17.7% lower |
| Locate, select and read a unique known site | 3 calls | 1 call | Counted at the MCP client, with the same field labels returned |
| Lookup, three settings, readback and screenshot | 4 calls | 2 calls | The earlier path already supported a grouped change with a follow-up view |
| Reviewed three-field form | 19 page calls | 16 page calls | Internal browser operations for a title, menu and checkbox |
| One page probe | 2 scans | 1 scan | Whole-document wildcard queries with 10,000 additional elements |
| Time field from 00 to 59 | 179 scans | 120 scans | The same large-page fixture, with checks after each key event |
| Simultaneous debugger setup | 2 enables | 1 enable | Two clients sharing one tab session |
| Select one known profile among two | 3 handshakes | 1 handshake | Mocked selection stage, excluding the preceding list |
| 25 side-panel notifications in one turn | 25 status requests initiated | 1 status request | When a read was already running, one additional refresh delivered the latest state |

The launch comparison used a fresh process for every sample, a warm filesystem, one discarded warm-up per build, alternating order, identical dependencies and the official MCP client. It measured spawn through the first completed tool listing. Browser startup, model time, web loading and approvals were outside that interval. The launcher-only help command fell from 89.70 to 47.96 ms. Those savings overlap.

The lookup still performs separate checks inside Companion. The MCP counts exclude test setup, a separate ambiguity check, final `tab_stop` and any submission. The four-call baseline combines the measured three-call lookup with the existing grouped action. Nothing was posted or scheduled during verification.

## Usage

Ask naturally, for example “Find the open settings page at example.org. Set the time to 14:00 and turn off Also share. Show me the result before saving.”

1. For a sole known site, use `tab_list` with the exact HTTPS origin and `ifSingle:"read"`. Use `"regions"` for conversations. Keep the configured review mode and first-call intent rules. Check the returned origin and view.
2. For a specific document, list first and match its title. With several candidates, resolve which one the user means. `tab_select` accepts both `expectOrigin` and `after`. A new `tab_open` can request a same-origin view too.
3. Give `tab_form` fresh control references. For example, pass two spin fields with targets 14 and 0 and one checkbox with `checked:false`. Request `after:"read"` when controls suffice or `after:"both"` when visual confirmation matters. Read each field receipt. A partial result can include completed changes.
4. A slow label can use `tab_read` with a short literal query and `timeoutMs:2500`. An in-flight browser read may finish after the polling deadline. Never replay a write or tab open just to obtain a missing view.
5. Keep consequential submission separate. Verify the saved result independently. For a published caption compare all languages, punctuation, line breaks, names, credits and hashtags on a fresh reload. End the task with `tab_stop`.

## What changed and how it was checked

The ranges below locate the relevant code. The source inventory gives baseline ranges. Newly introduced MCP functions use 0.15.2 line numbers.

| Area | Failure or extra work | Change and evidence |
|---|---|---|
| MCP dispatch · shared_tab_mcp.mjs 462–533, 676–725 | Every lookup went through separate model calls | Added an opt-in compound read guarded by a single active operation and stop signal. Incomplete, frozen, multiple, or wrong-origin listings cannot trigger a read. A paired target is reused. Another active task stays intact. |
| Observations · shared_tab_mcp.mjs 499–531 | Polling took repeated model turns and a failed follow-up could encourage repeating an action | Ordinary fills accept follow-up views. Bounded reads return the latest snapshot. Tests cover delayed and absent text, cancellation, redirects, missing origin and retention of the completed action receipt. |
| Transport · shared_tab_mcp.mjs 366–373, 534–571 | Several individually valid fields could exceed the native transport frame | Check the UTF-8 size of serialized fields against 127 KiB with room for the envelope. Reject an invalid group before starting any earlier batch action. Covered ASCII, multibyte text and JSON escaping. |
| Startup · cli.py 14–16, 127–191 | Both browser launchers imported fixture-only dependencies | Deferred fixture imports until those commands run. Verified both catalogs and fresh process timings. |
| Profile choice · bridge.py 314–336, automatic.py 178–250 | Selecting a listed profile contacted unrelated listeners | Authenticate only the chosen profile with ownership and pin checks. A stale choice leaves the current session intact. |
| Tab identity · automatic.mjs 383–398, worker.mjs 1657–1678 | A selection could expire or reload during the Chrome lookup | Recheck reference identity and expiration after lookup, before binding. Same-URL reload and expiry tests cover both cases. |
| Debugger · cdp.mjs 59–68, 153–184 | Parallel clients duplicated setup and could retain stale focus emulation | Share setup, recheck ownership and release failed uses without dropping another client. |
| Form engine · form.mjs 96–144 | Each field repeated a recent inspection and rescanned later controls | Reuse verified rows only after preflight and within the current operation. Recheck skipped toggles and dependent menus. Mark unconfirmed effects unknown if final verification fails. |
| Editor · page.mjs 845–855, 2061–2087 | A lost paragraph, sign or decimal could appear successful | Compare logical editor lines and punctuation, including Persian half-spaces. Numeric checks preserve sign and digits. A custom editor can still require independent verification. |
| Discovery · page.mjs 1753–1783, rank.mjs 50–106 | Large skipped menus hid later options. A prefix such as Sender could count as an exact match for Send | Charge only emitted rows to the output budget. Prefer full labels and compatible roles. Test oversized menus, prefix ambiguity and ordinals. |
| Frames · frames.mjs 335–401, 519–593 | Truncation could look like an empty page | Report control limits and timeouts and check ancestors again before returning a result. A stalled-frame test now proves that its request actually started. |
| Page scripts · script.mjs 174–181, 237–264 | Exception paths could skip the final document and protection check | Revalidate both successful results and errors before returning data. No new script permissions. |
| Diagnostics · inspector.mjs 81–145 | A pending request could retain a full URL, including its query | Store the filtered path and external origin when the request begins. A test checks pending memory and the redirect and failure records. |
| Review · panel.py 44–69, worker.mjs 416–439, 1102–1127 | An explicit review request could be overridden. Manual shares could proceed after focus loss | Prefer explicit review, check manual foreground access and count the full grouped draft toward the review timer. Tested 256 and 257 units and background automatic use. |
| Panel · panel.mjs 528–540, workflows.mjs 190–218, 375–396 | The user could switch tabs while an image was prepared | Revalidate tab ID and origin immediately before dispatch, preserving the draft on refusal. Coalesce redundant status work. |
| Scheduled shortcuts · workflows.mjs 272–332, 411–433 | A stale alarm could run a changed shortcut or drift after a clock change | Recheck saved state, reject duplicates and preserve the intended local clock time on later days. Tested edits, deletion and the Sydney time change. |
| Disposable browser · automatic_browser.mjs 31–42, automatic_session.mjs | A cancelled operation could retain the active slot and continue | Forward cancellation and retire the owned browser. Mocked launch and navigation checks preserve exclusive ownership through cleanup. A launch already in progress may take up to its 15-second timeout. |

## Remaining limits

| Priority | What remains | Practical consequence |
|---|---|---|
| First | Live activation and foreground acceptance | Verify the running worker in the intended profile. The signed-in workflow, toolbar reviews, uploads and window switching were deliberately left out of the isolated run. |
| First | Panel target after dispatch · workflows.mjs 254–264 | The new check ends at dispatch. A later switch before the first share, or a same-site navigation inside the tab, still requires destination verification. |
| First | User-selected files and saved captions | A picker hint cannot supply a file. A correct editor value cannot prove what a site persisted. Keep the user's file choice and verify the complete saved caption on reload. |
| Next | Group reads and slow peers · worker.mjs 1035–1055, automatic.py 133–150 | Grouped tabs are still read serially. A blocked client can delay peers. Test bounded parallel reads and per-client backpressure before changing ordering. |
| Next | Duplicate targets in disposable browsing · automatic_session.mjs 88–151 | A capped result can omit a later duplicate. Use an explicit verified target for ambiguous controls. Additional projections also cost time. |
| Next | New-tab attribution and scrolling · automatic.mjs 301–355, scroll.mjs 33–74 | Concurrent opens and layered scroll areas need more real-window tests. Verify the actual destination and pane. |
| Later | Recording and status overhead · gif.mjs 327–335, 504–508, popup.mjs 436–441, PanelModel.swift 35–113 | Shared overlays can be charged twice. Idle pairing and native-panel polling still consume work. |
| Later | Diagnostics and fixture quality · inspector.mjs 293–314, engine.py 353–367, 463–502 | Clearing a filtered view can clear its broader buffer. Fixture health checks and long-document serialization need separate work. |

## Method and references

The design used published behavior for reading pages, navigating, filling fields and coordinating browser tasks from [Claude Code in Chrome](https://code.claude.com/docs/en/chrome). The implementation uses this repository's existing source and public interfaces. No Claude extension internals, private traffic, or proprietary code were inspected. Anthropic limits reverse engineering under its [consumer terms](https://www.anthropic.com/legal/consumer-terms) and [commercial terms](https://www.anthropic.com/legal/commercial-terms). The applicable agreement and law determine any exception.

The [Codex MCP documentation](https://developers.openai.com/codex/mcp/) and [configuration reference](https://developers.openai.com/codex/config-reference/) describe host registration and tool visibility. This build keeps both existing servers and their tool names. A tool count alone cannot distinguish an old schema. Check the server version and the new arguments.

## Verification record

**775 automated tests passed.** The final serial run passed 520 Node tests, including the pending-URL regression. Python passed 126 contract, 20 fixture and 109 runtime tests. Ancillary checks are excluded from that total.

- The independent reader audit found zero gaps across 17 observations. The grouped-options scenario ran in a fresh headless Chrome for Testing 159 profile with a temporary native host, real extension and synthetic HTTPS site. It asserted the separate lookup count, ambiguous-tab refusal, field values, fresh references, screenshot, delayed and absent labels, and a different active tab.
- The frame test exercised immediate injection and a deliberately blocked child. With immediate injection disabled, the test now checks the expected bounded refusal. The previous time-only assertion could miss a wrong page.
- Protocol generation, original pack integrity, capability files, source syntax, the 51-tool catalog and whitespace checks passed. The release test now includes the options scenario. Reproduce the focused browser check with `make options-smoke`.
- Three foreground suites were excluded to leave regular Chrome alone. These were `automatic_mcp.test.mjs`, `automatic_session.test.mjs` and `main_chrome.test.mjs`. The complete headed release matrix, real-account publishing, Chrome toolbar approval and physical focus switching remain unverified. Static review cannot guarantee the absence of defects.

## Source review inventory

**168 files and 43,819 physical lines** in the incoming 0.15.1 source tree, including blank lines, tests and fixtures. The inventory covers the first-party implementation, launchers, build scripts, extension markup and styles, manifests, test programs and synthetic tasks. Static review and test execution are separate measures.

| Area | Files | Lines |
| --- | ---: | ---: |
| Chrome extension | 27 | 11,573 |
| Python packages | 30 | 7,100 |
| Native panel | 6 | 758 |
| Launch and build | 6 | 391 |
| Connection and MCP | 27 | 4,068 |
| Test suites | 65 | 19,342 |
| Synthetic fixtures | 7 | 587 |
| **Total** | 168 | 43,819 |

Baseline commit `e90f640059f7796ce2b9f79a4f77d4193fd53202` plus the saved incoming changes. All 28 incoming patches were reconstructed and checked against both Git blob identifiers. The figures count each path once. Reviewers read some tests during edits, so their individual line references may include later additions. This table always uses the incoming source. The new startup test and other edits made during the audit are outside these totals.

Excluded generated types and lockfiles, dependency and editor settings, design assets, history, documentation, vendored code, archived packs and output samples. The protocol reviewer also checked the generated types separately.

### Fixture findings

- **Count attempted operations at the client.** The synthetic server records submissions after validating the request and nonce in `fixtures/smoke-app/server.py` lines 209–244. The grader counts recorded submissions and commits in `fixtures/graders/grade.py` lines 30–71. These counts measure accepted request shapes and saved effects. A malformed attempt, an extra MCP read or a retry that never reaches the fixture can be absent from the ledger.
- **Separate option-setting from the save.** The existing task definitions cover lookup, queue filtering and a record update with one save. The grouped-options smoke scenario is the direct check for setting three controls without submitting. Preserve that separate call budget when comparing later versions.

### Baseline files and inclusive source ranges

Paths are relative to the source root. Every range starts at line 1.

#### Chrome extension

| Path | Lines |
| --- | ---: |
| `extension/shared-tab/automatic.mjs` | 1–631 |
| `extension/shared-tab/cdp.mjs` | 1–216 |
| `extension/shared-tab/commands.mjs` | 1–52 |
| `extension/shared-tab/dialogs.mjs` | 1–177 |
| `extension/shared-tab/effects.js` | 1–195 |
| `extension/shared-tab/form.mjs` | 1–144 |
| `extension/shared-tab/frames.mjs` | 1–604 |
| `extension/shared-tab/gif.mjs` | 1–585 |
| `extension/shared-tab/hud.js` | 1–349 |
| `extension/shared-tab/inspector.mjs` | 1–315 |
| `extension/shared-tab/manifest.json` | 1–30 |
| `extension/shared-tab/page.mjs` | 1–2103 |
| `extension/shared-tab/panel.css` | 1–709 |
| `extension/shared-tab/panel.html` | 1–317 |
| `extension/shared-tab/panel.mjs` | 1–777 |
| `extension/shared-tab/pixel.mjs` | 1–378 |
| `extension/shared-tab/policy.json` | 1–8 |
| `extension/shared-tab/popup.css` | 1–295 |
| `extension/shared-tab/popup.html` | 1–75 |
| `extension/shared-tab/popup.mjs` | 1–441 |
| `extension/shared-tab/rank.mjs` | 1–107 |
| `extension/shared-tab/script.mjs` | 1–272 |
| `extension/shared-tab/scroll.mjs` | 1–108 |
| `extension/shared-tab/ui.css` | 1–397 |
| `extension/shared-tab/ui.mjs` | 1–173 |
| `extension/shared-tab/worker.mjs` | 1–1703 |
| `extension/shared-tab/workflows.mjs` | 1–412 |

#### Python packages

| Path | Lines |
| --- | ---: |
| `packages/companion/__init__.py` | 1 |
| `packages/companion/broker.py` | 1–206 |
| `packages/companion/browser.py` | 1–503 |
| `packages/companion/browser_driver.py` | 1–164 |
| `packages/companion/browser_site.py` | 1–231 |
| `packages/companion/cli.py` | 1–268 |
| `packages/companion/engine.py` | 1–555 |
| `packages/companion/engine_common.py` | 1–32 |
| `packages/companion/engine_controls.py` | 1–419 |
| `packages/companion/engine_execution.py` | 1–333 |
| `packages/companion/ipc.py` | 1–155 |
| `packages/companion/journal.py` | 1–313 |
| `packages/companion/mcp.py` | 1–307 |
| `packages/companion/mcp_catalog.py` | 1–75 |
| `packages/companion/operator_commands.py` | 1–41 |
| `packages/companion/registration.py` | 1–379 |
| `packages/companion/scratch.py` | 1–60 |
| `packages/companion/security.py` | 1–256 |
| `packages/companion/shared_tab_setup.py` | 1–333 |
| `packages/protocol/__init__.py` | 1–29 |
| `packages/protocol/__main__.py` | 1–48 |
| `packages/protocol/generate_types.py` | 1–127 |
| `packages/protocol/replay.py` | 1–75 |
| `packages/protocol/validation.py` | 1–365 |
| `packages/shared_tab/__init__.py` | 1–4 |
| `packages/shared_tab/automatic.py` | 1–297 |
| `packages/shared_tab/bridge.py` | 1–736 |
| `packages/shared_tab/commands.py` | 1–310 |
| `packages/shared_tab/panel.py` | 1–366 |
| `packages/shared_tab/wire.py` | 1–112 |

#### Native panel

| Path | Lines |
| --- | ---: |
| `native/Package.swift` | 1–9 |
| `native/Sources/CompanionPanel/CompanionPanelApp.swift` | 1–42 |
| `native/Sources/CompanionPanel/ControlClient.swift` | 1–183 |
| `native/Sources/CompanionPanel/PanelModel.swift` | 1–246 |
| `native/Sources/CompanionPanel/PanelView.swift` | 1–183 |
| `native/Tests/PanelSmoke.swift` | 1–95 |

#### Launch and build

| Path | Lines |
| --- | ---: |
| `Makefile` | 1–79 |
| `companion` | 1–9 |
| `script/build_and_run.sh` | 1–4 |
| `scripts/control.py` | 1–32 |
| `scripts/package.py` | 1–121 |
| `scripts/panel.py` | 1–146 |

#### Connection and MCP

| Path | Lines |
| --- | ---: |
| `spikes/connection/automatic_browser.mjs` | 1–100 |
| `spikes/connection/automatic_network.mjs` | 1–270 |
| `spikes/connection/automatic_pages.mjs` | 1–88 |
| `spikes/connection/automatic_session.mjs` | 1–450 |
| `spikes/connection/client_discovery.py` | 1–166 |
| `spikes/connection/document_body.mjs` | 1–33 |
| `spikes/connection/document_identity.mjs` | 1–111 |
| `spikes/connection/host_fixture.py` | 1–212 |
| `spikes/connection/host_fixture_handshake.mjs` | 1–86 |
| `spikes/connection/index_reuse.mjs` | 1–43 |
| `spikes/connection/listing.mjs` | 1–83 |
| `spikes/connection/main_chrome.mjs` | 1–149 |
| `spikes/connection/main_chrome_decision.js` | 1–35 |
| `spikes/connection/main_chrome_focus.js` | 1–56 |
| `spikes/connection/model_trial.py` | 1–261 |
| `spikes/connection/model_trial_check.py` | 1–117 |
| `spikes/connection/model_trial_dispatch_check.py` | 1–169 |
| `spikes/connection/model_trial_gateway.mjs` | 1–107 |
| `spikes/connection/open_test_profile.py` | 1–165 |
| `spikes/connection/package.json` | 1–16 |
| `spikes/connection/retirement-slot.mjs` | 1–35 |
| `spikes/connection/retirement.mjs` | 1–227 |
| `spikes/connection/scroll_input.mjs` | 1–8 |
| `spikes/connection/selected_tab.mjs` | 1–131 |
| `spikes/connection/shared_tab_mcp.mjs` | 1–655 |
| `spikes/connection/smoke.mjs` | 1–283 |
| `spikes/connection/text_input.mjs` | 1–12 |

#### Test suites

| Path | Lines |
| --- | ---: |
| `tests/automatic_browser_codex.py` | 1–324 |
| `tests/automatic_browser_public.mjs` | 1–100 |
| `tests/chat_reader_audit.mjs` | 1–145 |
| `tests/companion_ui_audit.mjs` | 1–372 |
| `tests/connection/automatic_mcp.test.mjs` | 1–66 |
| `tests/connection/automatic_network.test.mjs` | 1–322 |
| `tests/connection/automatic_session.test.mjs` | 1–159 |
| `tests/connection/batch.test.mjs` | 1–290 |
| `tests/connection/capture.test.mjs` | 1–347 |
| `tests/connection/capture_chrome.test.mjs` | 1–224 |
| `tests/connection/cdp.test.mjs` | 1–213 |
| `tests/connection/companion_ui.test.mjs` | 1–692 |
| `tests/connection/cursor.test.mjs` | 1–293 |
| `tests/connection/dialogs.test.mjs` | 1–476 |
| `tests/connection/document_body.test.mjs` | 1–50 |
| `tests/connection/field_visibility.test.mjs` | 1–626 |
| `tests/connection/fixture_probes.test.mjs` | 1–19 |
| `tests/connection/form.test.mjs` | 1–423 |
| `tests/connection/frames.test.mjs` | 1–426 |
| `tests/connection/gif.test.mjs` | 1–568 |
| `tests/connection/hud.test.mjs` | 1–673 |
| `tests/connection/listing.test.mjs` | 1–127 |
| `tests/connection/main_chrome.test.mjs` | 1–220 |
| `tests/connection/panel_tasks.test.mjs` | 1–101 |
| `tests/connection/pixel.test.mjs` | 1–543 |
| `tests/connection/preflight.test.mjs` | 1–33 |
| `tests/connection/rank.test.mjs` | 1–82 |
| `tests/connection/retirement.test.mjs` | 1–42 |
| `tests/connection/script.test.mjs` | 1–245 |
| `tests/connection/shared_extension.test.mjs` | 1–857 |
| `tests/connection/shared_extension_worker.test.mjs` | 1–1428 |
| `tests/connection/shared_tab_mcp.test.mjs` | 1–354 |
| `tests/connection/skill_catalog.test.mjs` | 1–141 |
| `tests/connection/text_reader.test.mjs` | 1–111 |
| `tests/connection/workflows.test.mjs` | 1–164 |
| `tests/contracts/test_wire.py` | 1–345 |
| `tests/cursor_smoke.mjs` | 1–68 |
| `tests/e2e.py` | 1–175 |
| `tests/extractor_e2e.mjs` | 1–165 |
| `tests/extractor_model.py` | 1–172 |
| `tests/fixtures/test_probe_receipts.py` | 1–146 |
| `tests/fixtures/test_smoke.py` | 1–306 |
| `tests/frames_smoke.mjs` | 1–103 |
| `tests/hosts_smoke.py` | 1–433 |
| `tests/native_panel_client.mjs` | 1–49 |
| `tests/panel_fixture_host.py` | 1–96 |
| `tests/parity_smoke.mjs` | 1–487 |
| `tests/runtime/test_automatic_tab.py` | 1–342 |
| `tests/runtime/test_browser.py` | 1–319 |
| `tests/runtime/test_engine.py` | 1–700 |
| `tests/runtime/test_mcp.py` | 1–232 |
| `tests/runtime/test_mcp_sdk.mjs` | 1–68 |
| `tests/runtime/test_operator.py` | 1–92 |
| `tests/runtime/test_panel.py` | 1–240 |
| `tests/runtime/test_registration.py` | 1–322 |
| `tests/runtime/test_retirement.py` | 1–107 |
| `tests/runtime/test_save_recovery.py` | 1–195 |
| `tests/runtime/test_shared_tab_bridge.py` | 1–394 |
| `tests/runtime/test_shared_tab_setup.py` | 1–306 |
| `tests/runtime/test_transport.py` | 1–189 |
| `tests/runtime_smoke.mjs` | 1–297 |
| `tests/shared_tab_extended.mjs` | 1–541 |
| `tests/shared_tab_smoke.mjs` | 1–1044 |
| `tests/text_reader_benchmark.mjs` | 1–62 |
| `tests/ui_fixture.mjs` | 1–91 |

#### Synthetic fixtures

| Path | Lines |
| --- | ---: |
| `evidence/baseline/smoke_schedule.py` | 1–84 |
| `fixtures/graders/grade.py` | 1–104 |
| `fixtures/resetters/reset.py` | 1–66 |
| `fixtures/smoke-app/server.py` | 1–297 |
| `fixtures/task-definitions/dashboard_lookup.json` | 1–12 |
| `fixtures/task-definitions/semantic_ui_regression.json` | 1–12 |
| `fixtures/task-definitions/structured_record_update.json` | 1–12 |

The SHA-256 digest of the sorted inventory is `f001668f04fbd2f5fedce19fd8ba7b5c61d31c7443965e778222b40644e88be8`. Each UTF-8 row consists of the relative path, a space, the full Git blob ID and a line feed.
