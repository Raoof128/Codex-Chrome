# Chrome Companion 0.12.0 file audit

19–20 December 2026 · Local macOS checkout based on `ed2843e`

## What was checked

The tables cover all 449 paths in the starting revision, three new regression files and the new [tool run](tool-coverage-0.12.0.json). The audit excludes its own file, dependencies, generated builds, personal configuration and private logs. Each source row gives the area examined and a check or finding. The checks combine code review, format validation and targeted execution. A syntax check alone gives no assurance about live site behavior.

The original 134-file plan pack stays unchanged. The manifest matched all 133 payload hashes. The pack validators accepted 43 positive cases and rejected 55 negative cases as designed. Three negative specimens deliberately contain malformed UTF-8, a duplicate key or a nonfinite number. The historical evidence check parsed each record and reconciled seven ledgers with 76 receipts. Those record 74 passes and two tuning failures. Historical browser trials and old model sessions were not replayed.

## Findings that changed behavior

| Failure | Correction | How it was checked |
| --- | --- | --- |
| Codex looked for browser actions in the resource list. A disconnected session prompted it to share the active tab. | The skill and panel name the tool search route. Recovery distinguishes the current tab, an existing named tab and a new destination. | Fresh model turns, a four-request walkthrough and argument comparisons against both MCP catalogs. |
| A model included `origin` on a click with a correct control ID. | Show the exact arguments for clicks and ordinary fills in the skill, panel and MCP descriptions. Keep strict input validation. | The SDK refused the invalid call before dispatch. Checked the matching case with a new model task and a single interaction per control. |
| The bottom of a scrollable panel could be mistaken for the document’s bottom. | Recognize `target:"page"` on unscoped shared scrolls. Keep default scroll selection and pane isolation. | Reached an outer footer and read it after reaching the inner panel’s bottom, in normal and minimized windows. Rejected attempts to widen a pane. |
| Identical tool counts hid a version mismatch. | Report a warning with existing status or diagnosis responses if Chrome reports an older extension. | Verified numeric comparisons, batch responses and no extra bridge traffic. A metadata-only check detected 0.11.0 with a 0.12.0 server. |
| A second Chrome window could absorb a new task group and detach the tab. | Pass the task window to both tab creation and [Chrome group creation](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-group). | Two real test windows reproduced the failure. The corrected group stayed inactive in its original window. The other window kept its editor focus, text and selection. |
| Strict focus checks could reject a screenshot approved from the toolbar. | Accept a focused Companion popup on the same selected tab and window. Continue refusing foreground actions in other windows and inactive tabs. | Reproduced the window focus change in macOS Chrome. Checked wrong and unfocused popups, recording, capture, transfers and resizing. |
| The panel could lose the connector outside its checkout. | Supply the verified installed launcher on each interactive run. Report disabled or conflicting registrations. | Tested fresh and resumed launches, scheduled tool limits and project-only configuration. |
| A first text or table read did not always support scrolling. A site could reset a draft during input. | Establish the scroll guard during reads. Verify the input again after synchronous handlers and a microtask. | Tested hidden pages, controlled inputs, timing reads and draft focus. A two-window workflow scrolled directly after extraction. |
| A failed selection could leave the previous tab readable. A lost connection could choose a different profile. | Failed selection detaches the old target. Automatic profiles stay pinned until explicitly changed. The panel keeps its own profile. | Stale, frozen and moved targets, two profiles, simultaneous chats and navigation ownership. |
| Some labels, menus, switches and tabs were invisible to Codex. | Resolve visible accessible names and tooltips. Expose control state and verify it again before acting. Stop a mouse gesture if the control changes. | Controls that act on mouse-down, disabled ancestors, changed state, hidden labels, nested links, submitters and background focus. |
| Long non-ASCII text could time out despite fitting the field limit. | Allow a bounded 256 KiB MCP input buffer for encoded JSON. Keep the 32,000 UTF-16-unit field limit and bridge checks. | Reproduced a timeout through stdio, then verified exact textarea contents after a reviewed 32,000-unit multilingual fill. |
| A batch could read before all its arguments were checked or continue after Stop. | Validate the plan first and cancel outstanding waits before handing off the session. | Rejected an invalid second step with no dispatch. Stopped during a wait, started a second task and checked its operation list. |
| A conversation could reuse its previous pane. A form field could mask a browser property. Reads could include editor text. | Recheck pane identity, use the form’s native properties and omit draft and masked regions. | Changed thread and snapshot, open shadow roots, protected fields, screen capture checks, named controls and split emoji. |
| Approval timers, policy refreshes and panel errors could give misleading results. | Recheck expiration at dispatch. Ignore superseded policy reads. Distinguish a scoped mode in the panel. Drain large CLI events and surface bounded diagnostics. | Overdue decisions, permission changes, scheduled reads, synthetic CLI failure, cancellation, large events and redaction checks. |
| Older probes could accept unrelated results or grade too early. | Correlate actual calls with the response and exit status. Wait for fixture writes to settle. Preserve independent cleanup and isolate schedule records. | Deliberately delayed ledger commit, synthetic CLI events, duplicate fields, failed cleanup and unchanged historical receipts. |
| The Swift operator panel could finish Stop with stale enabled status under load. | Keep controls unavailable through the final status refresh. Preserve the current generation and refuse late results. | A delayed status double reproduced both failures on the old panel. The new panel stayed locked and returned disabled. The rebuilt Swift workflow passed. |

## Test boundaries

See [the local run history](README.md) for test totals and reproduction commands. Browser integration used temporary profiles and synthetic accounts. The panel CLI and file chooser have test doubles. Separate signed-in Codex model checks operate on local fixture pages only. No real password store, account submission, payment, message delivery or production form was tested.

Companion can ask Chrome to focus a sign-in field. The result cannot guarantee Chrome will offer a saved account. A site can silently clear optional fields and can ignore synthetic events. Closed shadow trees, embedded frames, canvas and unloaded virtualized history can limit coverage. A fill response alone cannot establish successful sign-in or delivery.


## Implementation, tests and operating guidance (164)

| File | Status | Check | Review |
| --- | --- | --- | --- |
| `.codex/environments/environment.toml` | Retained | TOML · Run target exists | Confirmed the Run action resolves to the executable native build script. |
| `.gitignore` | Retained | Text · 12 lines | Verified private state, generated config, build output, dependencies and local test records stay outside the source package. |
| `.impeccable/config.json` | Retained | JSON · 1 key | Checked the single image exception against the panel’s initially hidden attachment preview and UI tests. |
| `AGENTS.md` | Updated | Markdown · 8 headings | Added direct tool discovery, separate ID types, sequential calls and recovery after stale selection. Clarified when automatic work ends. |
| `Makefile` | Updated | Make · targets resolved | Added an isolated named-tab workflow test. Checked full suite, package and model targets. |
| `README.md` | Updated | Markdown · 23 headings | Updated setup and troubleshooting, control lookup and local verification. Aligned the packaged Mac deployment minimum and archive names. |
| `companion` | Retained | Shell · syntax and execute bit | Verified root resolution, isolated Python invocation, missing environment diagnostic and argument forwarding. |
| `evidence/baseline/smoke_schedule.py` | Updated | Python · compiled | Deep-copied the template per attempt. A regression mutates offsets, counters and a list in one of 48 rows and checks all other rows. |
| `extension/shared-tab/automatic.mjs` | Updated | JS · syntax | Cleared the old target on selection failure. Reserved navigation ownership. Pinned both tab and group creation to the original window. Corrected slow new-tab reads, truncation and permission revocation. |
| `extension/shared-tab/flight.svg` | Retained | SVG · parsed | Parsed local vector asset and inspected element types. |
| `extension/shared-tab/gif.mjs` | Retained | JS · syntax | Reviewed frame dimensions, encoding, dictionary reset and base64 conversion. |
| `extension/shared-tab/icon128.png` | Retained | PNG · 128 × 128 | Validated 128 by 128 PNG dimensions, signature and all chunk CRCs. |
| `extension/shared-tab/icon16.png` | Retained | PNG · 16 × 16 | Validated 16 by 16 PNG dimensions, signature and all chunk CRCs. |
| `extension/shared-tab/icon32.png` | Retained | PNG · 32 × 32 | Validated 32 by 32 PNG dimensions, signature and all chunk CRCs. |
| `extension/shared-tab/icon48.png` | Retained | PNG · 48 × 48 | Validated 48 by 48 PNG dimensions, signature and all chunk CRCs. |
| `extension/shared-tab/inspector.mjs` | Updated | JS · syntax | Fixed console secrets continuing after a line break. Bounded individual arguments before joining them. |
| `extension/shared-tab/manifest.json` | Updated | JSON · 16 keys | Updated version. Referenced assets exist and permission declarations are unchanged. |
| `extension/shared-tab/page.mjs` | Updated | JS · syntax | Added accessible names, state checks, distinct control IDs, single mouse-down handling and immediate draft reset detection. Bound page scroll after text, tables and timing reads. Rechecked pane identity, form destinations and protected fields. |
| `extension/shared-tab/panel.css` | Retained | CSS · 99 rules | Checked the narrow and short panel breakpoints, chat scrolling and review hint styles. |
| `extension/shared-tab/panel.html` | Retained | HTML · 70 unique IDs | Checked 70 unique IDs, form constraints, label references, local links and icons. |
| `extension/shared-tab/panel.mjs` | Updated | JS · syntax | Surface task-scoped YOLO alongside the persistent profile mode. Guard premature grant and report handlers during first load. |
| `extension/shared-tab/policy.json` | Retained | JSON · 2 keys | Parsed schema and matched Enabled, Allow and Block to the workflow policy reader. |
| `extension/shared-tab/popup.css` | Retained | CSS · 46 rules | Checked review, file input, notification, narrow layout and decision controls. |
| `extension/shared-tab/popup.html` | Updated | HTML · 24 unique IDs | Disable the panel button during initial load. |
| `extension/shared-tab/popup.mjs` | Updated | JS · syntax | Checked the panel window ID. Reported current popup focus and displayed tab identity to the extension worker for dispatch checks. |
| `extension/shared-tab/scroll.mjs` | Updated | JS · syntax | Honors an explicit document target while keeping automatic and scoped panels separate. Rechecks protected fields, clears stale scroll state and excludes editors. |
| `extension/shared-tab/ui.css` | Retained | CSS · 53 rules | Reviewed common signals, focus, contrast, forced colors and reduced motion. |
| `extension/shared-tab/ui.mjs` | Retained | JS · syntax | Checked packaged SVG glyphs and text-only label updates. |
| `extension/shared-tab/worker.mjs` | Updated | JS · syntax | Verified scroll targeting, review expiry, ownership and focus. Matched the toolbar to the current tab and window, rejected stale approvals and retained independent sessions. |
| `extension/shared-tab/workflows.mjs` | Updated | JS · syntax | Ignore stale policy snapshots over a newer pause. Display bounded native task errors from explicit error frames. Ending a recording no longer queries an unrelated active tab. |
| `fixtures/graders/grade.py` | Retained | Python · compiled | Keep one read-only transaction and the four independent predicates. Grade after all request handlers finish so the snapshot includes the last read. |
| `fixtures/resetters/reset.py` | Updated | Python · compiled | Rejected boolean and floating-point seed values before creating a trial. Regression confirms no file is created. |
| `fixtures/smoke-app/README.md` | Retained | Markdown · 1 heading | Keep the stop-before-grade sequence and separate HTTP path evidence from browser gesture evidence. |
| `fixtures/smoke-app/server.py` | Retained | Python · compiled | Kept transaction completion after the response so partial reads can still roll back. The test harness now waits for handler retirement before grading. |
| `fixtures/task-definitions/dashboard_lookup.json` | Retained | JSON · 10 keys | Retain the target-only read and integer count checks. The grader independently rejects opening the decoy. |
| `fixtures/task-definitions/semantic_ui_regression.json` | Retained | JSON · 10 keys | Retain the unfiltered queue visit before filtering. Seed status determines the single visible ID and count. |
| `fixtures/task-definitions/structured_record_update.json` | Retained | JSON · 10 keys | Keep one target save with a receipt and fresh detail read. The grader checks revision, untouched fields and the second record. |
| `native/Package.swift` | Retained | Swift · build and test | Built the Swift 5.9 package. The signed app specifies a newer Mac deployment floor than the Swift target alone. |
| `native/Sources/CompanionPanel/CompanionPanelApp.swift` | Retained | Swift · build and test | Type-checked lifecycle callbacks for sleep and termination. |
| `native/Sources/CompanionPanel/ControlClient.swift` | Retained | Swift · build and test | Reviewed subprocess timeout, bounded output and child reaping. Type-check passed. |
| `native/Sources/CompanionPanel/PanelModel.swift` | Updated | Swift · build and test | Kept Stop in progress through its status refresh. Blocked periodic polling from invalidating the final disabled status. |
| `native/Sources/CompanionPanel/PanelView.swift` | Retained | Swift · build and test | Checked binding and review controls against PanelModel. Type-check passed. |
| `native/Tests/PanelSmoke.swift` | Updated | Swift · build and test | Checked that Stop immediately disables interaction, ends renewal and returns with a confirmed disabled state. |
| `packages/companion/__init__.py` | Retained | Python · compiled | Package marker imports through runtime tests. |
| `packages/companion/broker.py` | Retained | Python · compiled | Checked local peer roles, admission limits, shutdown and metadata-only startup. |
| `packages/companion/browser.py` | Retained | Python · compiled | Inspected fixture scope, freshness and single dispatch guards. Exercised browser actions in three synthetic workflows. |
| `packages/companion/browser_driver.py` | Retained | Python · compiled | Checked pinned driver, isolated origin and bounded process transport. Launched via isolated fixture workflows. |
| `packages/companion/browser_site.py` | Retained | Python · compiled | Checked loopback fixture boundary and durable receipts against the independent grader. |
| `packages/companion/cli.py` | Retained | Python · compiled | Inspected console lifecycle and exercised setup through the SDK test. |
| `packages/companion/engine.py` | Retained | Python · compiled | Exercised queue guards, leases and recovery against a synthetic adapter. |
| `packages/companion/engine_common.py` | Retained | Python · compiled | Checked refusal handling including uncertain effects and retry policy. |
| `packages/companion/engine_controls.py` | Retained | Python · compiled | Exercised operator status, approval, scope and reconciliation on synthetic tasks. |
| `packages/companion/engine_execution.py` | Retained | Python · compiled | Reviewed deadline, stale ownership and durable intent checks. Synthetic execution passed. |
| `packages/companion/ipc.py` | Retained | Python · compiled | Exercised framing, autostart and one-request transport with a metadata-only broker. |
| `packages/companion/journal.py` | Retained | Python · compiled | Exercised replay, restart and persistence against test state. |
| `packages/companion/mcp.py` | Retained | Python · compiled | Exercised bounded JSON-RPC routing with both Python and the SDK. |
| `packages/companion/mcp_catalog.py` | Retained | Python · compiled | Compared the advertised tools with positive contract fixtures. |
| `packages/companion/operator_commands.py` | Retained | Python · compiled | Inspected fixed command vocabulary and escaped terminal rendering. |
| `packages/companion/registration.py` | Retained | Python · compiled | Checked generated registration, upgrade paths, client selection and launch environment in tests. |
| `packages/companion/scratch.py` | Retained | Python · compiled | Checked private scratch ownership and bounded cleanup. Verified driver fencing after broker shutdown and recovery in the process retirement tests. |
| `packages/companion/security.py` | Retained | Python · compiled | Exercised enrollment and role-restricted local credentials in temporary state. |
| `packages/companion/shared_tab_setup.py` | Retained | Python · compiled | Checked bundle inventory, digest verification, prior keys, preservation and atomic upgrades. |
| `packages/protocol/README.md` | Updated | Markdown · 5 headings | Removed stale Companion version and tool count. Verified the validator example. |
| `packages/protocol/__init__.py` | Retained | Python · compiled | Checked exported protocol API through contract tests. |
| `packages/protocol/__main__.py` | Retained | Python · compiled | Ran the validator against a positive observation request. |
| `packages/protocol/generate_types.py` | Retained | Python · compiled | Ran generator consistency check. |
| `packages/protocol/replay.py` | Retained | Python · compiled | Ran replay and ownership checks from the contract suite. |
| `packages/protocol/requirements.in` | Retained | Text · 3 lines | Compared dependency pins with the resolved requirements. |
| `packages/protocol/requirements.txt` | Retained | Text · 157 lines | Ran uv pip check for the local virtual environment. No reinstall. |
| `packages/protocol/validation.py` | Retained | Python · compiled | Ran positive and negative fixtures including malformed payloads and lifecycle guards. |
| `packages/protocol/wire_types.py` | Retained | Python · compiled | Generated declarations match the source schema. |
| `packages/shared_tab/__init__.py` | Retained | Python · compiled | Checked host and extension identifiers through native setup tests. |
| `packages/shared_tab/automatic.py` | Updated | Python · compiled | Restricted socket discovery to the requested profile. A lost connection cannot silently select another. |
| `packages/shared_tab/bridge.py` | Updated | Python · compiled | Pinned panel discovery and selection, cleared affinity on Stop and returned safe panel errors. Restricted the document target to unscoped scrolls. |
| `packages/shared_tab/commands.py` | Retained | Python · compiled | Checked closed command argument and text continuation rules against bridge tests. |
| `packages/shared_tab/panel.py` | Updated | Python · compiled | Validated the installed launcher, supported project-only configuration and rejected conflicting or disabled registrations. Checked conversation IDs, large CLI output, progress filtering, task routing and bounded errors. |
| `packages/shared_tab/wire.py` | Retained | Python · compiled | Checked 128 KiB framing with 32,000 UTF-16 units on input and 24,000 on output. |
| `script/build_and_run.sh` | Retained | Shell · syntax and execute bit | Shell syntax passed. Confirmed delegation to the panel launcher without opening a window. |
| `scripts/control.py` | Retained | Python · compiled | Checked signed resource imports, control-only argument parsing and nonzero error exits. |
| `scripts/package.py` | Updated | Python · compiled | Updated archive target. Verified packaged paths, modes, bytes, duplicate protection through comparison, and deterministic output. |
| `scripts/panel.py` | Updated | Python · compiled | Stopped rebuilding over an active operator window. Read the displayed version from the manifest. Verified signed bundle rebuild. |
| `skills/codex-chrome-companion/SKILL.md` | Updated | Markdown · 9 headings | Added exact tool discovery and a named-tab example. Clarified reference types and when to stop. Validated metadata and dry-ran four request types. |
| `skills/codex-chrome-companion/agents/openai.yaml` | Retained | YAML · implicit discovery | Verified implicit discovery and default prompt point to the Companion skill. |
| `skills/codex-chrome-companion/references/public-browsing.md` | Updated | Markdown · 4 headings | Checked the nine disposable and launch tool argument lists against server discovery. |
| `skills/codex-chrome-companion/references/recovery.md` | Updated | Markdown · 8 headings | Documented how to recover a lost profile, uncertain open, blocked batch or missing control without changing the task tab. |
| `skills/codex-chrome-companion/references/shared-tab.md` | Updated | Markdown · 10 headings | Checked all 47 shared tool argument lists. Corrected idle and frozen-tab routing and added control state, waits and menu guidance. |
| `spikes/connection/automatic_browser.mjs` | Updated | JS · syntax | Inspected public tool permissions, sequential execution, shutdown during launch, extraction options and explicit foreground launcher routing. |
| `spikes/connection/automatic_network.mjs` | Retained | JS · syntax | Reviewed destination validation, limited connections, pinned addresses, authentication and cleanup. Exercised with local network doubles. |
| `spikes/connection/automatic_pages.mjs` | Retained | JS · syntax | Checked fixed demo destinations, query escaping and bundled offline fallback. Exercised search, disclosure and back. |
| `spikes/connection/automatic_session.mjs` | Updated | JS · syntax | Fixed search forms with named controls, draft exclusion and split emoji in paginated text. Checked stale references and profile retirement. |
| `spikes/connection/client_discovery.py` | Retained | Python · compiled | Keep the temporary Codex home and one-tool catalog filter. Reject interactive JSON-RPC requests explicitly before matching IDs, as host_fixture does. |
| `spikes/connection/document_body.mjs` | Retained | JS · syntax | Checked decoded-byte counting, stream closure, rewritten headers and one-byte overflow in disposable Chrome. |
| `spikes/connection/document_identity.mjs` | Retained | JS · syntax | Retain independent document markers. A single dashboard row can still belong to a replacement with an identical title and URL. |
| `spikes/connection/host_fixture.py` | Updated | Python · compiled | Retained structured grader output on a failed verdict. Actual helper failures still raise. Covered both outcomes offline. |
| `spikes/connection/host_fixture_handshake.mjs` | Retained | JS · syntax | Keep fixed disposable launch arguments, bounded initialization frames and revision-only receipts. Include failed acknowledgement in any new handshake test. |
| `spikes/connection/index_reuse.mjs` | Updated | JS · syntax | Isolated temporary directory cleanup in a finally block so an SDK close error cannot skip it. Checked syntax. |
| `spikes/connection/listing.mjs` | Retained | JS · syntax | Keep exact fixture URL, full row and single YAML role checks. Pair this with the identity probe whenever document continuity matters. |
| `spikes/connection/main_chrome.mjs` | Retained | JS · syntax | Reviewed explicit launch intent, AppKit checks, lock ownership, cancellation and input limits. Positive launch test uses disposable Chrome for Testing. |
| `spikes/connection/main_chrome_decision.js` | Retained | JS · syntax | Checked matching one-time approval, request presentation and refusal behavior. No real macOS approval was requested. |
| `spikes/connection/main_chrome_focus.js` | Retained | JS · syntax | Checked lock identity and process verification before explicit focus. Background task selection does not invoke this script. |
| `spikes/connection/model_trial.md` | Retained | Markdown · 1 heading | Preserve the distinction between the historical blocked execution and actual browser dispatch. Revalidate with the local diagnostic before scheduling another paid attempt. |
| `spikes/connection/model_trial.py` | Updated | Python · compiled | Ignored commentary, cleared stale parsed answers when a later response was malformed and excluded failed turns from success. Verified with synthetic CLI events. |
| `spikes/connection/model_trial_check.py` | Updated | Python · compiled | Required a matching catalog, exact gateway call order, verified detail and clean process exit without diagnostics. Regressions reject incomplete or failed reports. |
| `spikes/connection/model_trial_dispatch_check.py` | Updated | Python · compiled | Correlated the scripted call ID and exact gateway output. Required one navigation and a clean CLI exit. Regressions cover ambiguous and unrelated outputs, misleading prompts and failed diagnostics. |
| `spikes/connection/model_trial_gateway.mjs` | Retained | JS · syntax | Keep the single active dispatch, fixed origin and assigned case reference. Reject duplicate or conflicting URL metadata before returning a snapshot. |
| `spikes/connection/open_test_profile.py` | Retained | Python · compiled | Preserve the original address check and atomic descriptor replacement on resume. Verify the resume path never launches or alters the browser. |
| `spikes/connection/package-lock.json` | Updated | Lock · 98 integrity entries | Checked all package integrity entries, direct pins and root versions against package.json. |
| `spikes/connection/package.json` | Updated | JSON · 7 keys | Checked exact direct pins and Node runtime floor. Updated the release version. |
| `spikes/connection/retirement-slot.mjs` | Retained | JS · syntax | Keep unconfirmed retirement quarantined and confirmed retirement terminal. Reject concurrent reads while an earlier dispatch is unresolved. |
| `spikes/connection/retirement.md` | Retained | Markdown · 1 heading | Keep the distinction between local exit evidence and an outbound cancellation notification. Retain the stated process sampling limitation. |
| `spikes/connection/retirement.mjs` | Updated | JS · syntax | Isolated client close failures so sockets and receipts still finalize. Cleanup failure marks the attempt failed. Checked syntax. |
| `spikes/connection/scroll_input.mjs` | Retained | JS · syntax | Checked directional distances, jump exclusions and numeric bounds for both servers. |
| `spikes/connection/selected_tab.mjs` | Retained | JS · syntax | Retain HEAD-only preflight, exact single-tab selection, one snapshot and the lock on ambiguous retirement. Keep upstream exception text out of receipts. |
| `spikes/connection/shared_tab_mcp.mjs` | Updated | JS · syntax | Added older extension warnings and exact argument guidance, explicit document scrolling, bounded multilingual input, batch validation and cancellation. |
| `spikes/connection/smoke.md` | Updated | Markdown · 1 heading | Documented the failed-shutdown behavior, skipped grading and retention of the isolated working directory. |
| `spikes/connection/smoke.mjs` | Updated | JS · syntax | Separated client and fixture shutdown. A cleanup failure records a failed receipt, prevents stale grading and preserves temporary state. Covered partial initialization and failure combinations. |
| `spikes/connection/text_input.mjs` | Retained | JS · syntax | Checked literal-query and snapshot validation, text-unit offsets and limit boundaries against both readers. |
| `tests/automatic_browser_codex.py` | Updated | Python · compiled | Added the skill body to the isolated model workspace and restricted the workflow tools to the disposable fixture profile. No personal profile fallback. |
| `tests/automatic_browser_public.mjs` | Retained | JS · syntax | Checked public network assumptions and explicit disposal. External sites use a separate opt-in smoke test. |
| `tests/chat_reader_audit.mjs` | Retained | JS · syntax | Ran the strict reader scenarios including delayed rows, clipping, nested panes, shadow content and exclusions. |
| `tests/companion_ui_audit.mjs` | Updated | JS · syntax | Checked 24 interface states with the local accessibility engine and updated the versioned output folder. |
| `tests/connection/automatic_mcp.test.mjs` | Retained | JS · syntax and test run | Verified separate clients, transport shutdown, extraction pagination and stale references. |
| `tests/connection/automatic_network.test.mjs` | Retained | JS · syntax and test run | Checked DNS, reserved addresses, handshakes, resource budgets and teardown. |
| `tests/connection/automatic_session.test.mjs` | Updated | JS · syntax and test run | Added real disposable-browser reproduction for hidden drafts, named controls and intact emoji across the page boundary. |
| `tests/connection/companion_ui.test.mjs` | Updated | JS · syntax and test run | Added a task-scoped YOLO indicator check with unchanged automatic policy and reset after the task ends. |
| `tests/connection/document_body.test.mjs` | Updated | JS · syntax and test run | Verified exact multibyte byte counts, rewritten Content-Length and overflow rejection under fixed, chunked and compressed delivery. |
| `tests/connection/fixture_probes.test.mjs` | Added | JS · syntax and test run | Added two offline tests for independent cleanup and redaction of private exception details. |
| `tests/connection/listing.test.mjs` | Retained | JS · syntax and test run | Keep zero snapshot calls on a rejected listing and exactly one on a verified listing. |
| `tests/connection/main_chrome.test.mjs` | Retained | JS · syntax and test run | Checked launcher cancellation, consent, duplicate window avoidance and isolated two-browser focus. |
| `tests/connection/preflight.test.mjs` | Updated | JS · syntax and test run | Added rejection of repeated fixture identity headers alongside redirect and stale-instance checks. |
| `tests/connection/retirement.test.mjs` | Updated | JS · syntax and test run | Verified later exit confirmation retires a quarantined slot without re-enabling reads. |
| `tests/connection/shared_extension.test.mjs` | Updated | JS · syntax and test run | Added coverage for accessible names, nested controls, stale IDs, private drafts, immediate resets, form destinations, background scrolling and stale panes. |
| `tests/connection/shared_extension_worker.test.mjs` | Updated | JS · syntax and test run | Covered independent chats, navigation ownership, first group window, closed tabs, delayed reviews, unfocused and minimized windows, toolbar focus, permission changes and reconnects. |
| `tests/connection/shared_tab_mcp.test.mjs` | Updated | JS · syntax and test run | Tested version comparison, no extra reads, exact scroll arguments, Unicode drafts, strict action validation, batch stop and session isolation. |
| `tests/connection/skill_catalog.test.mjs` | Added | JS · syntax and test run | Added live in-memory MCP discovery checks for both reference tables, required and optional arguments, duplicates and version agreement. |
| `tests/connection/text_reader.test.mjs` | Retained | JS · syntax and test run | Inspected and reran unchanged. Existing tests cover loaded page traversal, literal search across markup, stable continuation, clip and hidden rules, stale panes, open shadow slots and scan limits. |
| `tests/connection/workflows.test.mjs` | Retained | JS · syntax and test run | Reviewed policy, schedule, inspector and encoder contracts. |
| `tests/contracts/test_wire.py` | Updated | Python · compiled | Reject duplicate generated test names to avoid silently dropping contract fixtures. |
| `tests/e2e.py` | Updated | Python · compiled | Rebuilds the panel and rejects incomplete or skipped runs. Requires two-window checks with normal and minimized task windows. Verifies full tool coverage independently. |
| `tests/extractor_e2e.mjs` | Updated | JS · syntax | Checks exact chunk reconstruction, changed snapshots, scoped history, hidden fields and the new named-tab model scenario using a random reference. |
| `tests/extractor_model.py` | Updated | Python · compiled | Validated model tool results and actions against the verified tab, pane, review mode and fresh controls. Added failure diagnostics without page text, draft content or control IDs. |
| `tests/fixtures/test_probe_receipts.py` | Added | Python · compiled | Added six offline checks for schedule isolation, call correlation, grader verdicts, final messages and complete clean task receipts. |
| `tests/fixtures/test_smoke.py` | Updated | Python · compiled | Waited for admitted handlers before grading. A controlled delay reproduces the original stale snapshot. Added an invalid-seed test. |
| `tests/hosts_smoke.py` | Updated | Python · compiled | Added error number and test method reporting for previously opaque host errors. Checked terminal and desktop executable identity, temporary state and catalog. |
| `tests/native_panel_client.mjs` | Retained | JS · syntax | Checked isolated Swift application copy, signing, request timeouts and child teardown. |
| `tests/panel_fixture_host.py` | Updated | Python · compiled | Exercised a CLI double in a temporary installation. Verified interactive launcher routing, separate panel instructions, scheduled restrictions and cancellation. |
| `tests/runtime/test_automatic_tab.py` | Updated | Python · compiled | Added passing disconnect, profile isolation and full Unicode transport regressions. Verified explicit page scroll transport. |
| `tests/runtime/test_browser.py` | Retained | Python · compiled | Exercised scoped fixture pages and decoys in the runtime suite. |
| `tests/runtime/test_engine.py` | Retained | Python · compiled | Passed synthetic executor and persistence suite. |
| `tests/runtime/test_mcp.py` | Retained | Python · compiled | Passed catalog and JSON-RPC tests. |
| `tests/runtime/test_mcp_sdk.mjs` | Retained | JS · syntax | Passed one SDK integration case with two local identities and a browser-free broker. |
| `tests/runtime/test_operator.py` | Retained | Python · compiled | Checked terminal lease integration with the fixture broker. |
| `tests/runtime/test_panel.py` | Updated | Python · compiled | Exercised project-only setup, disabled and conflicting connectors, fresh and resumed launches, schedules, oversized events, malformed IDs, cancellation and diagnostic privacy. |
| `tests/runtime/test_registration.py` | Retained | Python · compiled | Passed project ownership, upgrade and launcher tests. |
| `tests/runtime/test_retirement.py` | Retained | Python · compiled | Ran the child termination, fencing and recovery checks in the runtime suite. |
| `tests/runtime/test_save_recovery.py` | Retained | Python · compiled | Exercised interrupted save recovery and duplicate prevention. |
| `tests/runtime/test_shared_tab_bridge.py` | Updated | Python · compiled | Verified manual transport of document scrolling and rejection of unsupported targets, attempts to widen pane requests and invalid distances. |
| `tests/runtime/test_shared_tab_setup.py` | Retained | Python · compiled | Passed installation, stale bundle and tamper-preservation tests. |
| `tests/runtime/test_transport.py` | Retained | Python · compiled | Passed enrollment, broker, malformed-frame and socket tests. |
| `tests/runtime_smoke.mjs` | Retained | JS · syntax | Checked all three fixture families, independent grader, receipt validation, duplicate effects and native handoff. |
| `tests/shared_tab_extended.mjs` | Updated | JS · syntax | Verified the panel’s new safe failure message, reviewed actions, two-profile routing, scheduling, cancellation and return to manual review. |
| `tests/shared_tab_smoke.mjs` | Updated | JS · syntax | Tested normal and minimized task windows, outer page and inner panel scrolling, foreground draft focus, multilingual input, failed selection, custom menus and named-tab model use. |
| `tests/text_reader_benchmark.mjs` | Retained | JS · syntax | Reviewed bounded extraction versus scrolling on the same offline document. Timing comparisons are local only. |
| `tests/ui_fixture.mjs` | Updated | JS · syntax | Updated the mock version. Reviewed simulated permissions, panel messages and rendering fixtures. |

## Evidence and recorded attempts (155)

| File | Status | Check | Review |
| --- | --- | --- | --- |
| `evidence/baseline/README.md` | Retained | Markdown · 6 headings | Historical reference. Comparing the Chrome workflows |
| `evidence/baseline/attempt-template.json` | Retained | JSON · 43 keys | Recorded fields include `templateVersion`, `attemptId`, `state`. |
| `evidence/baseline/candidates.md` | Retained | Markdown · 3 headings | Historical reference. Baseline candidates and connection questions |
| `evidence/baseline/model-trial-diagnostic-3oaocacc/receipt.json` | Retained | JSON · 6 keys | Earlier scripted CLI diagnostic · approval required or denied. Model calls recorded · 0. |
| `evidence/baseline/model-trial-diagnostic-qcukm3xk/receipt.json` | Retained | JSON · 11 keys | Earlier scripted CLI diagnostic · approval required or denied. Model calls recorded · 0. |
| `evidence/baseline/model-trial-diagnostic-sm7nz7yb/receipt.json` | Retained | JSON · 6 keys | Direct host check. Verified the detail and catalog without a model call. |
| `evidence/baseline/model-trial-diagnostic-vcv3j9zz/receipt.json` | Retained | JSON · 9 keys | Earlier scripted CLI diagnostic · unclassified failure. Model calls recorded · 0. |
| `evidence/baseline/model-trial-diagnostic-wcwd059u/receipt.json` | Retained | JSON · 11 keys | Earlier scripted CLI diagnostic · approval required or denied. Model calls recorded · 0. |
| `evidence/baseline/model-trial-g_tgbtmq/receipt.json` | Retained | JSON · 29 keys | Recorded fields include `tier`, `phase`, `surface`. |
| `evidence/compatibility/capabilities.json` | Retained | JSON · 6 keys | Passed the protocol capability validator. |
| `evidence/compatibility/manifest.json` | Retained | JSON · 14 keys | Earlier outcome · partial observation gate failed. |
| `evidence/connection/alternatives.md` | Retained | Markdown · 1 heading | Historical reference. G1 adapter decision |
| `evidence/connection/artifacts.md` | Retained | Markdown · 1 heading | Historical reference. G1 output inventory |
| `evidence/connection/client-discovery.json` | Retained | JSON · 10 keys | Recorded fields include `scope`, `observedAtUtc`, `mcpVersion`. |
| `evidence/connection/client-discovery.md` | Retained | Markdown · 1 heading | Historical reference. Codex host discovery |
| `evidence/connection/decision.md` | Retained | Markdown · 2 headings | Historical reference. Existing Chrome connection decision |
| `evidence/connection/document-identity.json` | Retained | JSON · 14 keys | Earlier outcome · passed. |
| `evidence/connection/fixture-restore.json` | Retained | JSON · 10 keys | Earlier outcome · passed. |
| `evidence/connection/follow-up.md` | Retained | Markdown · 3 headings | Historical reference. Follow-up on the selected-tab test |
| `evidence/connection/host-fixture-direct.json` | Retained | JSON · 8 keys | Prior host diagnostic. Model turns recorded · 0. |
| `evidence/connection/host-fixture-handshake.json` | Retained | JSON · 8 keys | Prior host diagnostic. Model turns recorded · 0. |
| `evidence/connection/host-fixture.md` | Retained | Markdown · 3 headings | Historical reference. Codex host-driven fixture lookup |
| `evidence/connection/index-reuse.json` | Retained | JSON · 8 keys | Earlier outcome · observed. |
| `evidence/connection/retirement-LNOanc/receipt.json` | Retained | JSON · 12 keys | Earlier outcome · passed. |
| `evidence/connection/retirement-t0npI2/receipt.json` | Retained | JSON · 12 keys | Earlier outcome · passed. |
| `evidence/connection/selected-tab-01.json` | Retained | JSON · 13 keys | Earlier outcome · failed. Tested version · 0.6.0. |
| `evidence/connection/selected-tab-02.json` | Retained | JSON · 15 keys | Earlier outcome · failed. Tested version · 0.6.0. |
| `evidence/connection/selected-tab-03.json` | Retained | JSON · 16 keys | Earlier outcome · failed. Tested version · 0.6.0. |
| `evidence/connection/selected-tab-04.json` | Retained | JSON · 17 keys | Earlier outcome · failed. Tested version · 0.6.0. |
| `evidence/connection/smoke-runs/run-F52IQS/01.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/02.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/03.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/04.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/05.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/06.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/07.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/08.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/09.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/10.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/11.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/12.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/13.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/14.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/15.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/16.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/17.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/18.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/19.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/20.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/21.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/22.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/23.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/24.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/attempts.jsonl` | Retained | Ledger · 24 attempts matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/environment.json` | Retained | JSON · 16 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-F52IQS/summary.json` | Retained | Summary · 24/24 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/01.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/02.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/03.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/04.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/05.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/06.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/07.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/08.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/09.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/10.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/11.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/12.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/13.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/14.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/15.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/16.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/17.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/18.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/19.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/20.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/21.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/22.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/23.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/24.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/attempts.jsonl` | Retained | Ledger · 24 attempts matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/environment.json` | Retained | JSON · 16 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-T1xVnI/summary.json` | Retained | Summary · 24/24 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/01.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/02.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/03.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/04.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/05.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/06.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/07.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/08.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/09.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/10.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/11.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/12.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/13.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/14.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/15.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/16.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/17.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/18.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/19.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/20.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/21.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/22.json` | Retained | Recorded pass · dashboard_lookup | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/23.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/24.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/attempts.jsonl` | Retained | Ledger · 24 attempts matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/environment.json` | Retained | JSON · 16 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/run-dmk779/summary.json` | Retained | Summary · 24/24 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-CYU2jy/03.json` | Retained | Recorded pass · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-CYU2jy/attempts.jsonl` | Retained | Ledger · 1 attempt matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-CYU2jy/environment.json` | Retained | JSON · 15 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-CYU2jy/summary.json` | Retained | Summary · 1/1 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-apuxih/03.json` | Retained | Recorded failure · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-apuxih/attempts.jsonl` | Retained | Ledger · 1 attempt matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-apuxih/environment.json` | Retained | JSON · 15 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-apuxih/summary.json` | Retained | Summary · 0/1 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-hxCuPV/03.json` | Retained | Recorded failure · semantic_ui_regression | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-hxCuPV/attempts.jsonl` | Retained | Ledger · 1 attempt matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-hxCuPV/environment.json` | Retained | JSON · 15 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-hxCuPV/summary.json` | Retained | Summary · 0/1 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-nKbQUK/02.json` | Retained | Recorded pass · structured_record_update | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-nKbQUK/attempts.jsonl` | Retained | Ledger · 1 attempt matched receipts | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-nKbQUK/environment.json` | Retained | JSON · 15 keys | Matched attempt ledger, environment and recorded outcome. |
| `evidence/connection/smoke-runs/tuning-nKbQUK/summary.json` | Retained | Summary · 1/1 passed | Matched attempt ledger, environment and recorded outcome. |
| `evidence/contracts/build-checks.json` | Retained | JSON · 10 keys | Earlier build result · exit code 0. |
| `evidence/contracts/implementation-decisions.md` | Retained | Markdown · 1 heading | Historical reference. Protocol 0.1 implementation decisions |
| `evidence/contracts/pack-fixtures.json` | Retained | JSON · 13 keys | Earlier outcome · artifact checks passed. |
| `evidence/contracts/pack-integrity.json` | Retained | JSON · 15 keys | Earlier outcome · artifact checks passed. |
| `evidence/runtime/README.md` | Updated | Markdown · 26 headings | Kept earlier release entries intact and added the local audit result. |
| `evidence/runtime/automatic-browser.json` | Retained | JSON · 11 keys | Recorded fields include `verifiedOn`, `platform`, `chrome`. |
| `evidence/runtime/chat-reader-gap-audit-0.5.1.md` | Retained | Markdown · 9 headings | Historical reference. Why Codex can miss a visible X conversation |
| `evidence/runtime/codex-hosts.json` | Retained | JSON · 4 keys | Prior host diagnostic. Model turns recorded · 0. |
| `evidence/runtime/companion-0.6.0.md` | Retained | Markdown · 5 headings | Historical reference. Chrome Companion 0.6.0 verification |
| `evidence/runtime/companion-0.7.0.md` | Retained | Markdown · 5 headings | Historical reference. Codex Chrome Companion 0.7.0 compared with Claude in Chrome |
| `evidence/runtime/companion-audit-0.5.0.md` | Retained | Markdown · 6 headings | Historical reference. Chrome Companion audit |
| `evidence/runtime/companion-fixes-0.5.1.md` | Retained | Markdown · 3 headings | Historical reference. Chrome Companion 0.5.1 |
| `evidence/runtime/e2e-0.7.2.md` | Retained | Markdown · 6 headings | Historical reference. Chrome Companion 0.7.2 verification |
| `evidence/runtime/extractor-e2e-0.9.0.json` | Retained | JSON · 7 keys | Recorded fields include `version`, `date`, `hosts`. |
| `evidence/runtime/fixture-runtime-v1.json` | Retained | JSON · 6 keys | Passed the protocol capability validator. |
| `evidence/runtime/native-panel.json` | Retained | JSON · 8 keys | Recorded fields include `testedAtUtc`, `platform`, `toolchain`. |
| `evidence/runtime/sdk-lookup.json` | Retained | JSON · 13 keys | Earlier outcome · passed. Verified steps · 1. Duplicate effects · 0. |
| `evidence/runtime/sdk-queue.json` | Retained | JSON · 13 keys | Earlier outcome · passed. Verified steps · 3. Duplicate effects · 0. |
| `evidence/runtime/sdk-workflow.json` | Retained | JSON · 13 keys | Earlier outcome · passed. Verified steps · 6. Duplicate effects · 0. |
| `evidence/runtime/sign-in-0.10.0.md` | Retained | Markdown · 4 headings | Historical reference. YOLO sign-in and tab status |
| `evidence/runtime/text-reader-0.9.0.md` | Retained | Markdown · 6 headings | Historical reference. Reading loaded page text in Companion 0.9.0 |
| `evidence/runtime/tool-coverage-0.10.0.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/tool-coverage-0.11.0.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/tool-coverage-0.12.0.json` | Added | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Fresh successful tool sets from the full integration suite. Includes manual and automatic mode breakdown. |
| `evidence/runtime/tool-coverage-0.7.2.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/tool-coverage-0.8.0.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/tool-coverage-0.8.1.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/tool-coverage-0.9.0.json` | Retained | Recorded tool counts · 47 shared, 9 browser, 9 fixture | Prior version. Checked recorded tool lists separately from current coverage. |
| `evidence/runtime/ui-audit-0.7.1.md` | Retained | Markdown · 5 headings | Historical reference. Codex Chrome Companion interface audit |

## Original plan and contract pack (134)

| File | Status | Check | Review |
| --- | --- | --- | --- |
| `codex-chrome-agent-pack-v3/AGENTS.md` | Retained | Markdown · 1 heading | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/AGENT_START_HERE.md` | Retained | Markdown · 7 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/CHANGELOG.md` | Retained | Markdown · 2 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/IMPLEMENTATION_PROMPT.md` | Retained | Markdown · 1 heading | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/README.md` | Retained | Markdown · 4 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/SPEC.md` | Retained | Markdown · 41 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/acceptance.json` | Retained | JSON · 6 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/audit-register.md` | Retained | Markdown · 18 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/contracts/README.md` | Retained | Markdown · 7 headings | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/action.schema.json` | Retained | JSON · 6 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/capability.schema.json` | Retained | JSON · 9 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/common.schema.json` | Retained | JSON · 4 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/fixtures.schema.json` | Retained | JSON · 7 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/limits.json` | Retained | JSON · 7 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/limits.schema.json` | Retained | JSON · 7 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/observation.schema.json` | Retained | JSON · 9 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/operation-states.json` | Retained | JSON · 8 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/operation-states.schema.json` | Retained | JSON · 7 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/predicate.schema.json` | Retained | JSON · 6 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/request.schema.json` | Retained | JSON · 5 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/result.schema.json` | Retained | JSON · 5 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/contracts/runtime-scenarios.schema.json` | Retained | JSON · 7 keys | Original schema or contract reference. Validated with the pack. |
| `codex-chrome-agent-pack-v3/decisions.md` | Retained | Markdown · 1 heading | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/evidence-manifest.example.json` | Retained | JSON · 10 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/experiments.json` | Retained | JSON · 17 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/fixtures/artifact-validation-report.json` | Retained | JSON · 13 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/fixtures/cases.json` | Retained | JSON · 4 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-coordinates.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-eval.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-file.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-image.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-raw-cdp.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-action-selector.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-batch-wait-overflow.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-boolean-capability.json` | Retained | JSON · 6 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-cancelled-possible-effect.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-client-approval.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-client-principalId.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-client-risk.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-client-role.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-completed-possible-effect.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-continuation-claimed-principal.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-continuation-freshness-claim.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-duplicate-capability.json` | Retained | JSON · 6 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-duplicate-json-key.json` | Retained | Intentional rejection · duplicate | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-duplicate-step-id.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-duplicate-target-reference.json` | Retained | JSON · 12 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-failed-possible-effect.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-false-observation-completeness.json` | Retained | JSON · 12 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-field-utf8-overflow.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-find-cardinality.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-generic-retry-boolean.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-invalid-timestamp.json` | Retained | JSON · 12 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-json-depth.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-malformed-utf8.json` | Retained | Intentional rejection · UTF-8 | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-missing-verification.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-nine-steps.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-no-dispatch-observed-effect.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-non-http-url.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-non-json-number.json` | Retained | Intentional rejection · constant | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-observation-byte-overflow.json` | Retained | JSON · 12 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-origin-case.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-origin-default-port.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-origin-path.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-pending-without-reason-code.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-pending-without-review-reference.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-plain-postdispatch-unknown.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-planning-qualification.json` | Retained | JSON · 6 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-protocol-version.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-qualified-without-evidence.json` | Retained | JSON · 6 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-reconciliation-without-reference.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-recursive-predicate.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-reference-provenance.json` | Retained | JSON · 12 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-request-byte-overflow.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-resume-replacement.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-unknown-auto-retry.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-unknown-without-possible-effect.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-unverified-success.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-url-credentials.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-user-claimed-success.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-verified-without-reference.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/negative/reject-wait-overflow.json` | Retained | JSON · 4 keys | Expected rejection checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/capabilities-all-unverified.json` | Retained | JSON · 6 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/observation-complete.json` | Retained | JSON · 12 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/observation-partial.json` | Retained | JSON · 12 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-actions-all-variants.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-actions-no-grant-reference.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-diagnostics.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-eight-step-boundary.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-field-utf8-boundary.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-find.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-handoff-request.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-observe.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-operation-resume.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-operation-status.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-task-continuation.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/request-task-create.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-actions-pending-approval.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-continuation-authorised-binding.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-continuation-fresh-task-unbound.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-diagnostics-unavailable.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-error-broker-unavailable.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-error-pre-admission-barrier.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-error-queue-full.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-find-ambiguous.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-find-not_found.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-find-unique.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-handoff-request-recorded.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-awaiting_approval.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-cancelled.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-completed.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-expired.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-failed.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-needs_replan.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-outcome_unknown.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-queued.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-ready.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-reconciled_failed.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-reconciled_succeeded.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-rejected.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-running.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-user_resolved.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-observation.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-resume-ready.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/positive/result-task-created.json` | Retained | JSON · 4 keys | Expected acceptance checked by contract validation. |
| `codex-chrome-agent-pack-v3/fixtures/runtime-scenarios.planned.json` | Retained | JSON · 3 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/industry-review.md` | Retained | Markdown · 20 headings | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/release-manifest.json` | Retained | JSON · 7 keys | Verified every listed path against its original SHA-256. |
| `codex-chrome-agent-pack-v3/requirements-validation.txt` | Retained | Text · 2 lines | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/sources.md` | Retained | Markdown · 1 heading | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/validate_contracts.py` | Retained | Python · compiled | Ran the supplied validator without changing the source. |
| `codex-chrome-agent-pack-v3/validate_pack.py` | Retained | Python · compiled | Ran the supplied validator without changing the source. |
| `codex-chrome-agent-pack-v3/validation-results.json` | Retained | JSON · 10 keys | Original reference. Integrity checked against the manifest. |
| `codex-chrome-agent-pack-v3/work-items.json` | Retained | JSON · 14 keys | Original reference. Integrity checked against the manifest. |
