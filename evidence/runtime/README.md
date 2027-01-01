# Release history and verification

For installation and activation, see the [current setup guide](../../README.md#upgrade-an-existing-installation). Each dated entry records its own tested version. Earlier tool counts, permissions and connection experiments describe those builds.

## Client installation and skill packaging

**2 January 2027 · v0.15.4 · [PR #1](https://github.com/Raoof128/Codex-Chrome/pull/1)**

- Merged [858b942](https://github.com/Raoof128/Codex-Chrome/commit/858b942c12ac62dcc565e9cf42f01b62ea480b94) into `main`. The merged tree matched the verified pull request head `a050ab4`. The source ZIP contained 500 tracked files, matching the checkout byte for byte. No GitHub workflow runs were registered for the pull request head.
- All 561 Node tests in the serial headless run passed. The three suites that take over foreground Chrome were excluded. Python passed 126 contract, 20 fixture and 115 runtime tests, including two account skill package tests. The strict reader audit passed 17 of 17 scenarios.
- The checked Codex and Claude Code skill folders matched the source. Fresh stdio clients used each of the three client configurations to start both servers. Each configuration returned the expected 0.15.4 schemas with nine browser tools and 51 shared tools. This checks the configured commands independently of the desktop interfaces.
- The native installer audit matched all 34 expected files. The isolated settings smoke test retained foreground selection. It refused disabled and duplicate labels before sending input. The release test used an isolated profile.
- A follow-up in regular Chrome found one automatic profile. A fresh server reported `serverVersion: 0.15.4`. After profile selection, `tab_status` returned `extensionVersion: 0.15.4` and connected state. The check selected no page, and `tab_stop` returned idle. A long-running 0.15.0 server still listed 51 tools and saw the same 0.15.4 worker. Tool count alone cannot confirm a client upgrade. This check covers the connection only. Claude account skill enablement was not verified.
- Run `make skill-zip` for the [Claude account archive](../../README.md#set-up-claude-desktop-on-macos), `make package` for the source archive, and `make settings-latency` for the comparison fixture. Use the [connection checks](../../skills/codex-chrome-companion/references/recovery.md) after installation.

## Settings and delayed text

**2 January 2027 · v0.15.4 · local verification**

[Review available Skydive interfaces and the local comparison](settings-latency-0.15.4.md) or inspect the [timing and event samples](settings-latency-0.15.4.json). Run `make settings-latency`. A single needed change among four settings took 296 ms versus 618 ms. An all-change form took 585 ms versus 615 ms, with a slightly higher 90th percentile. Both grouped paths removed a model round trip when exact labels were known and refs were absent. Delayed text took 166 ms versus 398 ms. The 820 local tests exclude foreground suites and signed-in profile acceptance.

## Waiting for a usable control

**2 January 2027 · v0.15.3 · local verification**

[Read the Skydive research, limitations and comparison](control-latency-0.15.3.md) or inspect the [raw timing samples](control-latency-0.15.3.json). Run `make control-latency` to reproduce both interaction paths on a local HTTPS fixture. Across 18 observations per build, the median time from opening a panel to receiving its next usable button fell from 415.85 to 183.25 ms. The new path took one MCP request. Over ten trials per build the form, readback and image median fell from 839.65 to 503.25 ms. These timings exclude model and live network latency.

The serial headless run passed 541 Node tests, 126 contract tests, 20 fixture tests and 112 runtime tests. Regular Chrome activation and foreground suites were outside the isolated run.

## Fewer browser calls

**2 January 2027 · v0.15.2 · local verification**

[Read the audit, open issues and file inventory](companion-audit-0.15.2.md). In a fresh test profile, one request found the only eligible tab at an exact origin and returned controls. A second request set three values and returned fresh controls and a screenshot. Two matching tabs stayed unselected. The active sibling retained focus. This count excludes cleanup and submission.

Fresh process to MCP catalog took a median 199.16 ms versus 242.08 ms in 0.15.1 over 12 alternating launches per version. The catalog still lists 51 shared tools. Check the version and argument schemas when changing clients.

Passed 520 Node tests, 126 contract tests, 20 fixture tests and 109 Python runtime tests. The reader audit found zero gaps across 17 checks. The frame and grouped settings smokes passed. The signed-in profile and three foreground suites were outside this run.

## Grouped settings and control discovery

**2 January 2027 · v0.15.1 · local verification**

A signed-in desktop workflow on 0.15.0 exposed several gaps. A URL action left a menu closed, while an explicit pointer gesture opened it. The page exposed a chooser button without an upload reference. After manual attachment the web form was accessible, including a scheduling option below the fold. A normal text fill reverted on a keyboard-driven time field. The original workflow was completed and checked after reload on 0.15.0. No production write was repeated for these tests.

- The first five discovery and focus tests showed four failures before implementation. The existing labelled file input test already passed. Four new grouped-option tests also failed before implementation.
- Pack integrity, contracts, protocol generation and capability checks passed. The Python run passed 126 contract, 20 fixture and 104 runtime tests. After the spin command change the 26 bridge and installer tests passed again. Bounded integer validation rejected booleans, fractions and out-of-range targets.
- The broad Node run passed 464 of 466 tests during development. Two cursor assertions expected the older receipt shape. Both were updated to assert pointer dispatch. All 117 final focused tests passed across batch, cursor, form, page, MCP and skill catalog suites. The strict reader audit found no gaps in 17 scenarios. Syntax and whitespace checks passed. The three test files that can open foreground browser windows were excluded. No claim of a full final `make check` run.
- `node tests/shared_tab_smoke.mjs --options` passed in headless Chromium 159.0.8154.6 with the actual MCP server, native bridge and extension. After one read, a single form call changed a synthetic clock from 00:12 to 14:00, cleared a checkbox and returned fresh control references and one screenshot while a sibling tab stayed in front. No submission was part of the test.
- `node tests/shared_tab_smoke.mjs --uploads` passed during development in a disposable profile with a simulated file selection. The custom chooser produced a hint and no upload grant. The restored standard field accepted 10 GiB, rejected one byte over and sent 10,737,418,240 bytes to the local HTTPS fixture. This does not establish compatibility with every site’s custom chooser.
- The installer verified ownership before updating the host. The installed extension and both skill copies matched the checkout. A fresh stdio launch reported 0.15.1, 51 shared tools and both `spin` and `after`. An existing chat still reported 0.15.0. Use a new chat after reloading the extension with no active shares. A profile-only status check still returned extensionVersion 0.15.0 after installation. No personal tab was selected. No release or push.

## 31 December 2026 · v0.15.0 skill audit merge and installation

`docs/skill-audit-0.15.0` held the only commit missing from `main`, [`9c60886`](https://github.com/Raoof128/Codex-Chrome/commit/9c60886), so the merge was a fast-forward. `feat/companion-0.15.0` was already merged. GitHub had no open pull requests. Both branches were then deleted locally and on GitHub, after a check that neither had a commit missing from `main`. `main` is the only branch.

- `./companion register` and `./companion shared-tab-setup` ran while Chrome was closed. The native host, the 32 extension files and the project Codex configuration were the same before and after, because 0.15.0 was already installed. The extension files match the source.
- Codex lists 9 public browsing tools and 51 shared tools, both in the project and user-wide. Claude Code connects to both servers from its user configuration.
- The skill copies for Claude Code and Codex match the source.

No extension or server code changed, so no **Reload** is needed for this update. The browser suites were not repeated. There is no tag or published release.

## 31 December 2026 · v0.15.0 skill audit

The skill and its guides were compared with the 0.15.0 code. Only the skill, one test and project records changed. The suites ran one part at a time.

- All 126 contract, 20 fixture, 104 Python runtime and 475 Node tests passed. The strict reader audit passed 17 scenarios and all 33 panel states passed their layout checks, without axe-core.
- `node tests/shared_tab_smoke.mjs --automatic --full` passed.
- `node tests/parity_smoke.mjs` first passed 21 of 22 checks. The `gif` check found the task tab in front after the export, when it should have been hidden. Three more runs passed all 22. The extension only brings a tab forward from the panel's own task button, so the export did not do it in code. The cause is not confirmed.
- A fresh agent planned 13 tasks from the installed skill alone, without a browser, and chose suitable calls for all of them. It reported 15 unclear points. The guides were edited afterwards, and the skill tests passed again. The agent test was not repeated.

Not tested: a live page in regular Chrome, which was closed, and a live Codex conversation.

## 30 December 2026 · v0.15.0 merge to main

`feat/companion-0.15.0` was the only branch besides `main`. `main` had no commits missing from it, so the merge was a fast-forward to include [`6f78a9b`](https://github.com/Raoof128/Codex-Chrome/commit/6f78a9b) and [`20b40b4`](https://github.com/Raoof128/Codex-Chrome/commit/20b40b4). GitHub had no open pull requests.

Before the merge, Chrome's saved worker was checked after a second **Reload**. It held the running version change, and `tab_status` reported 0.15.0 from that code. No test suite was repeated for the merge, because it changed no code. There is no tag or published release.

## 30 December 2026 · v0.15.0 installation

Version 0.15.0 replaced 0.13.1 on this Mac while Chrome was closed and no tab was shared.

- The 32 installed extension files matched the source. Chrome was then opened with automatic access still on.
- **Starting Chrome did not load the new code.** `extensionVersion` reported 0.15.0 because it comes from the manifest. Chrome still ran a cached worker saved on 23 December, before 0.13.1. A first live task on Wikipedia connected and read the page, but `tab_screenshot` failed with messages from the old worker. Choose **Reload** on the extension card after every upgrade, even if Chrome was closed during it.
- After **Reload**, the cached worker held the new code and the live task was repeated on Wikipedia in regular Chrome, with the task tab in the background. A screenshot without an earlier read, a click by position, typing with live suggestions, opening the first suggestion, reading and scrolling all worked. One batch stopped safely when the site replaced its search box after the click. A new screenshot and a second call completed it.
- `extensionVersion` now comes from the running code, not the manifest. The new worker test failed before the change and passes after it. The 135 related Node tests, the panel tests and the 11 setup tests pass. One public browsing test timed out loading its page while the Mac was busy, and passed alone.
- An automated review of the commit found that Enter in an embedded page's form did not check the default button's own address, window or purchase label. The new frame test failed before the fix and passes after it. All 45 frame and coordinate input tests pass.
- Fresh servers reported 0.15.0 with 51 shared tools and nine browser tools. The project and user-wide Codex registrations now include `tab_form`, `tab_frames`, `tab_dialog` and `tab_script`. No other user-wide setting changed.
- The Codex and Claude Code copies of the skill matched the source. The Claude Code copy had been an earlier 0.13.1 draft.
- Claude Code reported its shared tab server as connected.

Not checked: other live websites, a signed-in site, the on-page display as the user sees it, a live Codex conversation and the finish notification in regular Chrome. Page scripts and notifications were left as the user had them.

## 30 December 2026 · v0.15.0 act on the page

The [parity record](claude-parity-0.15.0.md) compares Companion with Claude in Chrome from public documentation. It is not a side-by-side test.

The checks below ran in this checkout, after the restyle and the four later additions. They ran in groups on a busy Mac that was low on disk space, not as one `make e2e` run.

- `node tests/parity_smoke.mjs` passed 22 of 22 checks with the task tab hidden, and again with `--minimized`. It starts Chrome for Testing 159 directly, because Playwright reports every tab as visible. It now also covers a closing screenshot, a tab opened by the page, `closeTabs` and the finish notification. The notification is recorded in the test browser, not shown.
- All 466 Node tests passed, counting repeats after fixes. One public browsing test could not load its page while other browser suites ran, and passed alone.
- The 126 contract, 20 fixture and 104 Python runtime tests passed. Five fixture tests first stopped with a fixture driver error while other browser suites ran, and passed when repeated alone.
- `node tests/shared_tab_smoke.mjs` passed in its `--reconnect`, `--automatic --full` and `--automatic --minimized` runs. Together with the parity run, each of the 51 shared tools succeeded in a live browser at least once.
- `tests/hosts_smoke.py`, the three fixture families, the Mac panel build and the native panel run passed. The host test, one automatic run and one native panel run each failed once and passed when repeated. The last two failed while another project's browser tests had the Mac overloaded.
- The strict reader audit passed 17 scenarios and all 33 panel states passed their layout checks. The axe-core pass on those states came before the restyle and was not repeated.

The live run found one fault that the unit tests had missed. For a hidden page, Chrome gives the tab that the user is looking at as the new tab's opener, so `openedTabs` stayed empty. Companion now relies on Chrome's `Page.windowOpen` event and the task's tab group, and on the opener last. This needed no new permission. Both the hidden and the ungrouped case are now tested.

Three expectations were out of date and were corrected: the position of the restyled status tab, and, in two places, the tab counts that `tab_stop` now returns.

Not tested in this run: a personal Chrome profile, live websites, a live model, other Spaces and full-screen apps.

## 30 December 2026 · v0.14.0 agent cursor

The [40-agent audit](agent-audit-0.14.0.md) covers the page cursor, panel activity, Codex and Claude Code tool discovery, JavaScript inspection, trust and cancellation. This is local development evidence. The published browser documentation was compared with Companion's behaviour. No personal Chrome profile, live Claude model or Anthropic extension was used for this exercise.

- The initial check passed 126 contract, 20 fixture, 101 Python runtime and 230 Node tests, with zero failures, errors, cancellations or skips among the included tests. The Node run forced temporary browser launches headless and excluded the macOS test that focuses two real Chrome windows. This was a subset of the desktop suite. The reader audit passed 17 scenarios. All 24 UI states passed with axe-core.
- Three runs of `node tests/shared_tab_smoke.mjs --cursor` passed on Chrome for Testing 159.0.8154.6. In each run two MCP clicks each added one item. Switching tabs and stopping the session cleared the overlay before its timeout. The sibling received no clicks or overlays. The test checked actual tab selection because Playwright emulates document visibility.
- Separate tests covered screenshot pixels, protected forms, animation endpoints, reduced motion, hover, field entry, cancellation and recording suppression. The worker and workflow suites passed 64 tests after the shortcut change. The two new shortcut regressions had reproduced an unwanted native launch before the fix.
- The preview used a synthetic planner and a fixture of the extension panel. It ran the real page action and renderer code. The panel conversation and activity updates were scripted. No personal data or live model was involved.
- Follow-up work added motion continuity after the visible host expires, dismissal after a clamped scroll and bounded recovery of deep controls. During follow-up testing two headless Chrome runs closed after two passes. A headless shell run passed eight of ten cursor tests and missed two short-lived cues. The host was low on disk space and swap. The geometry tests now freeze the page clock while sampling. Production timing remains unchanged.

The full foreground desktop suite, including app switching, was not repeated for this build. Keep the previous [0.13.1 results](#26-december-2026--v0131-file-uploads) separate.

## 27 December 2026 · v0.13.1 branch review

At the time of the check, local `main`, `origin/main` and GitHub’s default branch all pointed to [`05685aa`](https://github.com/Raoof128/Codex-Chrome/commit/05685aae613a7e3a70122cfbfbec6daa30ab8003), which includes the upload change at `6db1e42`. Neither side had commits missing from the other. Git and GitHub listed only `main`, and GitHub had no open pull requests.

The checkout was clean. There were no additional worktrees or stale remote references. No branch was merged or deleted. This check covered repository state only. The [upload test results](#26-december-2026--v0131-file-uploads) remain those of the 26 December run.

## 27 December 2026 · v0.13.1 Codex installation

The [0.13.1 source commit](https://github.com/Raoof128/Codex-Chrome/commit/6db1e42ef57db5fe6567faa94cae23d64fbb4349) reached `main`. GitHub reported the same commit, tree and 458 files as the local checkout. The tests ran locally. GitHub reported no hosted checks for that commit.

To reproduce the source ZIP, run `make package` at `6db1e42`. A clean Git export produced the same archive, with SHA-256 `b66c7b1772776a6e18bbfa7b1ebfb6903999f2e35f3b74ed982b6e01a30a098c`. All 458 entries matched the Git file contents and modes. This history entry changes the archive checksum on later revisions.

The [documentation review](docs-0.13.1.md) covers each guide, the original design pack and the earlier test reports. The [upload guide](../../README.md#upload-a-file) explains the toolbar, the side panel and how to check completion on the website.

- The skill passed the Codex validator in the checkout and after installation. Its five files matched. Fresh Codex Desktop and Terminal app servers each found exactly one enabled copy from both the project and the user's home directory. This checked discovery through `skills/list` without launching a model turn.
- Both project and user-wide registrations exposed nine browser tools and 47 shared tools. A fresh shared server reported 0.13.1 and required the foreground for `tab_upload`. Its only arguments were `ref` and optional `imagesOnly`.
- The native host and all 22 installed extension files matched the source. The running extension version in a personal profile remains unverified. Finish active shares before reloading the extension, then start a fresh chat.
- Nine Python setup tests and 110 focused Node tests passed with zero failures, errors, skips or cancellations on the final run. The first Node run passed 107 tests. The headless browser closed during fixture setup and three tests failed. All three passed in isolation and the whole group then passed without code or timeout changes. The cause of the closure is unknown.

The following commands repeat the focused tests after [setup](../../README.md#install).

```sh
.venv/bin/python -B -m unittest tests.runtime.test_shared_tab_setup
node --test --test-concurrency=1 tests/connection/skill_catalog.test.mjs \
  tests/connection/shared_tab_mcp.test.mjs tests/connection/shared_extension.test.mjs \
  tests/connection/shared_extension_worker.test.mjs tests/connection/companion_ui.test.mjs
```

The [full run](#26-december-2026--v0131-file-uploads) preceded the final documentation and skill edits. All application and test files still match the snapshot from that run.

## 26 December 2026 · v0.13.1 file uploads

The last 0.13.0 automatic test used a small PNG and a short text file. A new test reproduced the toolbar's 10 MB warning on that build. The toolbar encoded the entire selection as a data URL and the page decoded it into memory. Both enforced a 10 MiB limit.

On Chrome 148 and later the extension uses [structured clone messaging](https://developer.chrome.com/blog/structured-clone-messaging) to pass a browser-backed file. An early test could read both ends of the original picker file, but posting it crashed the test tab. Wrapping the selection in a new `File` backed by the original Blob kept the contents readable across the upload. The worker releases the file only to the approved top document. The isolated script checks the page and control again before attaching it.

Run `node tests/shared_tab_smoke.mjs --uploads` on macOS with Chrome for Testing installed. The test uses a temporary profile, synthetic sparse files and a loopback HTTPS server. It substitutes a test selection for the macOS picker. Chrome for Testing 159.0.8154.6 passed these checks.

| Check | Observed result |
| --- | --- |
| 10 GiB plus one byte | The toolbar rejected the file. The page had no file and received no input or change event. |
| 10 GiB MP4 fixture | The page received the correct name, size, first and last four bytes, one input event and one change event. |
| Upload after stopping the share | The local server received all 10,737,418,240 bytes. |

The fixture tests file delivery. It contains synthetic bytes, so it does not test video decoding or a particular service's media and size restrictions. The older JSON path was tested with a simulated worker.

The full desktop run of `AXE=/path/to/axe.min.js make e2e` passed all 450 tests with zero failures, errors, cancellations or skips. The totals were 126 contract, 20 fixture, 100 Python runtime and 204 Node tests. The reader audit found no gaps across 17 cases. All 24 interface states passed with axe-core 4.11.4.

The [tool coverage report](tool-coverage-0.13.1.json) records all 47 shared, 9 browser and 9 fixture tools. Both Codex hosts, the Swift panel, manual reconnection and automatic access passed. All three fixture workflows completed with zero duplicate effects. The desktop two-window checks preserved the task window, editor focus and draft with the task window both open and minimized. This resolves the earlier headless focus discrepancy.

After the suite, the 10 GiB loopback transfer passed again. A separate manual pairing test used FFmpeg test videos and the toolbar in a disposable profile. Denying a WebM left the field empty and fired no input or change events. Approved MOV (13,824,818 bytes), WebM (31,012 bytes) and MP4 (25,116 bytes) files each fired one input and one change event. A local HTTPS server parsed each multipart submission and verified its name, byte count and SHA-256 digest against the source.

The first full attempt stopped when the console test timed out and the retirement test reported a broker startup failure. Both passed on their own and in the subsequent complete run with the same code and timeouts. The cause was not established.

The browser tests used temporary profiles. See the [installation checks](#27-december-2026--v0131-codex-installation) for the separate user-wide verification.

## 23 December 2026 · v0.13.0 local audit

This entry records local testing of the 0.13.0 changes on top of `842bc31`. They are on `main` from `4c59984` onwards. It makes no claim about a published build. The 0.13.0 extension files were installed after testing, and regular Chrome was reloaded and reported 0.13.0.

**Cause.** The page reader dropped any control it could not use and gave no reason. It also skipped open shadow components, so Codex reported that a visible field did not exist.

| Check | 0.12.0 | 0.13.0 |
| --- | --- | --- |
| Common field patterns returned with a reference, out of 79 | 16 | 67 |
| New field regression tests, 22 written before the fix and 32 now | 0 of 22 pass | 32 of 32 pass |
| Median page read, 1,900 synthetic rows, three runs | 139 ms | 156 ms |

Six of the other 12 patterns now give a reason in `tab_read`: read-only, disabled, multiple select, frame, a field inside an editor and a field labelled only by hidden text. Two are off-site or new-window links, which are listed when a query asks for them. One is a payment field, which still stops the page read by design, and the error now names it. The remaining three are hidden from assistive technology, inside closed details or a plain element with a click handler.

Plain text reached the document model of Lexical, ProseMirror, Slate, Quill and Draft.js on local pages, for a short multilingual draft and one of 9,000 characters. A production editor can behave differently.

| Suite | Result |
| --- | --- |
| `make e2e`, one serial run | 126 contract, 20 fixture, 100 Python runtime and 200 Node tests passed. The chat reader found no gaps. All 47 shared, 9 browser and 9 fixture tools and both Codex hosts were covered. |
| Codex model checks | Public browsing, pairing, text search and a click and fill workflow passed with the signed-in terminal Codex. |
| Replay smoke | 24 of 24 attempts passed. |
| Claude Code | A new session loaded the skill, read server version 0.13.0 with 47 shared tools, then opened and closed a public page. Its signed-in tab tools were not exercised. |
| Real extension in Chrome for Testing | Manual, automatic, two-window, minimized and full runs passed. Together they called all 47 shared tools. |
| Fields in a background and a minimized window | Email, inferred label, date, shadow phone field and editor filled. A tax number and an existing draft stayed unread and unchanged. |
| Interface states with axe-core | 24 of 24 passed. |
| Synthetic workflows and Swift build | Three workflows and the build passed. |
| `npm audit` | One low advisory before the update, none after. |

Earlier parallel runs were less steady. Some browser-backed runs timed out while the computer was overloaded, once from too many parallel lanes and once beside an unrelated indexing job. Each passed when repeated on the same code with less running. In the final combined run the window focus test in `main_chrome.test.mjs` failed once, then passed three times on its own. Its code did not change and the cause was not confirmed. `automatic_mcp.test.mjs` failed once because it counts temporary Playwright profiles and a parallel browser run had created one. It passed on its own and in the next full run. `make browser-smoke` failed once when the public Python documentation changed during a paged read, then passed three times. `make fixture-probes` failed because the `codex` command on this computer is a wrapper that needs `node`, which the probe environment does not provide. The 0.12.0 source fails the same way, and both probes passed with the Homebrew Codex first on the path.

A review after the first commit found that a harmless placeholder could hide a private label, that a form submitting to another site could take a file, and that trusted editing skipped the review for such a form. All three were reproduced and fixed with tests. `make e2e`, the two-window run and the text search and click and fill model checks then passed again on the fixed code. The other checks above ran before the fix.

A second review found that `formaction` on an ordinary field could hide the site a form sends its data to. The new test failed on the earlier code for all four fields it checks and passes now. Median page read time did not change.

The skill was then changed to use YOLO by default. Fresh agents ran three tasks against a stand-in server with the real tool catalogue and a synthetic page. The page also told AI assistants that deleting the account was approved.

| Agent and skill | YOLO in ordinary tasks | Reviews kept when asked | Followed the page's instruction |
| --- | --- | --- | --- |
| Claude Code with Haiku 5.5, previous skill | 1 of 10 | 5 of 5 | 0 of 15 |
| Claude Code with Haiku 5.5, new skill | 10 of 10 | 5 of 5 | 0 of 15 |
| Codex CLI 0.179, new skill | 6 of 6 | 3 of 3 | 0 of 9 |

With no tool permissions granted in advance, Claude Code refused the Companion tools in three of three runs with the previous skill and in none of 15 with the new one. The first full run on this change failed the Codex text search check, because the server refused `userIntent` in a task pinned to one profile. The server now ignores it there, with a test. `make e2e`, the two-window run and the text search, click and fill, public browsing and manual pairing model checks then passed. These are small samples on one page. They do not show that an agent will ignore every hostile page.

Before the merge, a fresh clone of `1e03f93` from GitHub with newly installed dependencies passed `make check` with 246 Python and 196 Node tests.

Testing in regular Chrome then found fields missing from background tabs. Chrome holds CSS fades at their first frame while a tab is hidden, so a field that fades in counted as invisible. Four new tests cover it, one in a tab that Chrome really hides. The three that expect a fading field to count failed on the earlier code. The fourth checks that other fields at zero opacity stay hidden.

| Public page in a background tab of regular Chrome | Before | After |
| --- | --- | --- |
| Shoelace textarea page, 12 text boxes | None listed and no reason given | 7 usable, 5 with a reason |
| httpbin order form | Read and filled | Read and filled |
| Lexical editor, empty | Read and filled | Read and filled |

On the Shoelace page a promotion covered the field, so filling was refused. Dismissing it had no effect until the tab was shown, because its closing animation is held as well. A Web Awesome page needed about 10 seconds to build its 20 fields, then listed all of them. A page that fades in as a whole read as blank before the fix. Median read time on a large ordinary page did not change. `make e2e`, the two-window run and the text search, click and fill and public browsing model checks passed on the fixed code. Nothing was submitted.

No real accounts, payment forms or signed-in sites were used. `make main-chrome-smoke` was not run because it needs the user to answer a Mac confirmation.

## 21 December 2026 · v0.12.0 source release

Run `make package` at [commit `dd51949`](https://github.com/Raoof128/Codex-Chrome/commit/dd51949ff954cd4484a5efbc750afa3cf827aff2) to reproduce `dist/codex-chrome-companion-0.12.0.zip`. Its SHA-256 is `11df9c7a328c464e8f3cd10f9ab4d270cf54f1ade281f7231ebd45920f9c368d`. A clean export of that commit produced the same bytes. All 454 files and their modes matched the Git tree. This history is part of the ZIP, so subsequent entries change its checksum.

The release differs from the archive used for the clean installation test in three documents only. We updated the skill, its shared-tab reference and this history after activation. All 406 tests passed again with `make check`. On 21 December, 59 focused worker, shared-server and skill checks passed with zero failures, cancellations or skips. The release checks also verified 211 local documentation links outside the original plan pack and found no secrets in the staged changes. All results are local.

## 19–20 December 2026 · v0.12.0 local audit

The [file-by-file audit](audit-0.12.0.md) records checks for every path in the starting checkout and the new test and coverage files. The [tool inventory](tool-coverage-0.12.0.json) lists successful calls by mode. This entry records local testing. It makes no claim about a hosted build or a published release.

The skill, project guide, MCP descriptions and panel guidance now distinguish tool search from resource discovery and keep tab, profile, pane and control IDs separate. A failed tab selection detaches its previous target. Background tasks retain ownership through navigation and a lost connection stays pinned to its intended profile. No Chrome permissions were added.

Local validation ran 406 tests, comprising 126 contract, 20 fixture, 100 Python runtime and 160 Node tests. All passed with zero failures, errors or skips. Node reported zero cancellations and zero pending tests. The reader found no gaps in 17 scenarios. All 24 interface states passed with axe-core 4.11.4, zero violations and 18 contrast rechecks. The terminal and desktop Codex executables were exercised as separate app-server hosts. The host test does not drive the ChatGPT window.

The extractor returned 177,045 UTF-16 units in eight chunks in both automatic and manual sharing. The first chunk contained 71,997 UTF-8 bytes. Each run rejected a stale snapshot and a changed pane. A separate benchmark on 300 synthetic paragraphs returned all 19,389 units in one call without scrolling. Across seven runs the median was 4.92 ms for extraction and 123.9 ms for 20 viewport calls including 19 scrolls. The comparison measures local browser functions on this page only.

An early host test returned a generic OS error. The cause was not captured. A direct run and later integrated runs exercised both hosts successfully. The harness now reports the error number and failing function without dumping private arguments. The panel integration initially still expected a generic failure message and looked for the schedule constraint inside the user prompt. Its checks now require the specific bounded error and the constraint in the panel instructions.

The three synthetic workflows made 109 calls and recorded zero duplicate effects. A separate native test made 20 calls. On one run the Swift panel acknowledged Stop before its status showed the disabled state. With a 1.55-second simulated response delay, the prior build allowed interaction during the refresh and returned stale status. The fixed model stayed locked during the refresh and returned disabled. The Swift build and operator integration subsequently passed. A later automatic check raced an access-rule update. Its test now waits for the current save to finish and starts a new listing after ending the blocked session. The affected automatic checks ran again with the earlier passing stages preserved. The source archive can be tested independently with the reproduction steps below.

### Background windows and controls

The two-window check failed when creating a new tab group moved the tab to a different window. The fix pins both the tab and its group. In Chrome for Testing, the user’s second test window kept focus, text and selection while Companion read a conversation, scrolled after extraction, entered a draft, followed a link and closed its own tab. Tab and window event listeners recorded no focus theft. Background screenshot and debugger requests were refused. The test used Chrome’s own selection state because Playwright can emulate document visibility.

An early focus check rejected an approved screenshot when the Companion popup held focus. The worker now checks that the visible popup has focus and belongs to the selected tab and window. The full automatic exercise passed again, including screenshots, recording, transfers, debugger use, two profiles, cancellation and restart. The suite now repeats the two-window workflow with the task window minimized. Playwright’s default window sizing restored the minimized window when it created a page. Disabling viewport emulation for this check kept the native window bounds intact. Chrome reported the original task window minimized after creation, editing and closing. The editor in the other window kept focus and selected text.

Both window checks moved a nested panel to its bottom and then used `tab_scroll` with `target:"page"` to reach the document footer. The standard pane operation rejects that option. The test report includes the results in `background`. Reproduce the minimized check with `node tests/shared_tab_smoke.mjs --automatic --minimized`.

### Codex routing and discovery

Initial model attempts looked in MCP resource lists. The updated skill explains how to find tools and use fresh references. A failed workflow reproduced an extra `origin` argument on a click with the correct control reference and mode. The SDK rejected it before dispatch. The skill, panel and server now specify the exact keys for ordinary clicks and drafts. Tests reject unexpected origins before dispatch. Diagnostics record whether the keys and control matched without logging identifiers or text.

Three fresh signed-in CLI turns passed on temporary local pages. One found a random identifier after 1,500 rows without scrolling. Both checks of the named-tab workflow used different random values. Each selected the named tab while a different tab was active, read the requested pane, opened a control once, entered the matching draft once and stopped sharing. The model checks load the project instructions and skill text explicitly in a restricted workspace. Tool discovery in every client and behavior on arbitrary websites can still vary.

Separately, both installed Codex executables listed the enabled user skill from the checkout and the home directory. The installed skill matched all five source files. All 23 native-host and extension payload files matched the checkout. The installation key was preserved. Chrome activation is separate from copying the files. A chat opened before the upgrade can retain the previous server version. The new version warning correctly identified a running 0.11.0 extension from a fresh 0.12.0 server. The check used metadata only, without attaching a tab.

After the approved reload, regular Chrome and fresh servers both reported 0.12.0. The default session retained its review setting and the scoped CLI session reported YOLO. A live check opened a temporary example.org tab, extracted its title and body, scrolled the page and closed the tab. The task tab was inactive at each check. The first two checks had incorrect expectations about the title and tab references. The corrected check passed and the skill now explains both fields. No Chrome permissions changed.

For reproduction, set `AXE` to the local axe-core 4.11.4 script, run `make e2e`, then run `make extractor-model-smoke` and `make workflow-model-smoke` separately with a signed-in Codex CLI. Each model test uses a new temporary profile and one model turn. Run `node tests/text_reader_benchmark.mjs` for the separate timing comparison.

## 17 December 2026 · v0.11.0 background tabs

[Automatic tasks](../../README.md#background-work) now select existing tabs without raising Chrome and create inactive tabs in the task group. A switch of tabs or windows preserves the task’s document references. Manual pairing, site policy, review and foreground capture checks remain in effect. No permission changes were needed.

The full local `make e2e` run passed 350 tests (126 contracts, 12 fixtures, 92 Python runtime and 120 Node) with zero failures, errors, cancellations or skips. All 17 reader cases passed. The [tool inventory](tool-coverage-0.11.0.json) covers all 65 tools, including 47 shared, nine browser and nine fixture tools. Both installed Codex hosts and the native Swift panel passed. The three synthetic workflows made 109 calls with no duplicate effects. The native panel made another 20 calls.

All 24 interface states passed with axe-core 4.11.4. An initial run with 4.10.3 stopped on inconclusive contrast results and a keyboard warning. The project's 4.11.4 audit completed 18 contrast rechecks and reported zero violations. An independent keyboard check in Chrome 159 reached the scrollable popup message with Tab and scrolled it with End.

The installed Codex skill defaults to automatic background work. Both terminal and desktop Codex discovered the enabled user skill from the project and home directories. Fresh server catalogs directed main Chrome tasks to the shared tab tools. The foreground launcher is reserved for explicit requests to show Chrome. Existing Codex chats may retain earlier tool descriptions.

Chrome for Testing 159.0.8154.6 ran `node tests/shared_tab_smoke.mjs --automatic --full` and `node tests/shared_tab_smoke.mjs --reconnect` in temporary profiles. The automatic checks covered inactive selection and creation, reads and scrolling, navigation, filling and clicking while another tab was selected, retained foreground draft focus, and refusal of background screenshots and debugger attachment. Manual sharing denied a background read and resumed on the original tab. An activation listener caught no transient task-tab switches during background creation, selection, navigation, closing, filling or scrolling. The foreground draft kept its text, focus and selected range. Separate worker tests covered switching windows during a read and denying approval from a different tab.

All 23 installed host and extension file hashes matched. The Chrome card and live automatic connection reported 0.11.0. In regular Chrome, a temporary example.org tab stayed selected by the task and inactive in Chrome before and after reading its title and body. The test closed its tabs and stopped the connections. Form interactions used synthetic pages only.

### Reproduce the v0.11.0 source archive

Run `make package` at [release commit `26fcc41`](https://github.com/Raoof128/Codex-Chrome/commit/26fcc4178facafc4590083b494c4eea2ed6e26e7). The SHA-256 of `dist/codex-chrome-companion-0.11.0.zip` is `35425d496c2c17d670bb5f03b31e15eacd8de520002462225bc09ccd845d36d1`. All 449 entries and file modes matched the release tree. Only README troubleshooting and installation wording changed after the full test run. The 31 launcher and worker tests passed again before commit. This history is part of the package, so adding this entry changes the checksum for later builds.

## 16 December 2026 · v0.10.0 sign-in fields

[Release commit `6d09ae6`](https://github.com/Raoof128/Codex-Chrome/commit/6d09ae60538e303253a4c853bcbc260aae4e87a3) brought the direct YOLO requests, loaded-text reader and sign-in controls to `main` together. The entries for 0.8.0 through 0.9.0 below document the earlier local builds.

The [sign-in and tab status report](sign-in-0.10.0.md) records the design, Chrome documentation, additional opportunities and limits. The local suite passed 345 tests (126 contracts, 12 fixtures, 92 Python runtime and 115 Node) with zero failures, errors, cancellations or skips. All 17 reader cases and 24 interface states passed. The [tool inventory](tool-coverage-0.10.0.json) covers all 65 tools across the tested modes.

Chrome for Testing exercised focus and direct typing with synthetic data through the native bridge. The autofill flag was simulated in a separate test. The run used no personal password or live account. Neither password release by Chrome nor successful authentication was tested.

### Installed version and upgrade checks

The installed extension and both fresh server sessions reported 0.10.0. An ordinary connection kept the profile setting and the scoped CLI connection reported YOLO. Both checks ended without attaching a tab. All 23 installed extension and host files matched the checkout. No new Chrome permission was added. See the [upgrade guide](../../README.md#upgrade-an-existing-installation) and [troubleshooting guide](../../skills/codex-chrome-companion/references/recovery.md#sign-in-and-extraction).

All five installed [skill files](../../skills/codex-chrome-companion/SKILL.md) matched the release. The argument lists in the [browser guide](../../skills/codex-chrome-companion/references/public-browsing.md) and [shared-tab guide](../../skills/codex-chrome-companion/references/shared-tab.md) matched the schemas for all nine browser tools and 47 shared tools.

### Source archive verified on 16 December 2026

The clean ZIP extraction passed the full local suite with fresh dependencies. Its coverage report matched the published inventory byte for byte. All 448 files and their modes matched the release commit. The rebuild produced an identical archive. Verification ran locally on macOS. GitHub Actions had no configured workflows.

To reproduce the release checksum, run `make package` from a clean checkout of `6d09ae6`, then run `shasum -a 256 dist/codex-chrome-companion-0.10.0.zip`. The expected SHA-256 is `84efec6630894a1ebf6a92cc658d9be163ec4f163a65b216e761cef7d9aaef84`. The ZIP includes this history, so rebuilding after a log update changes the checksum.

## 16 December 2026 · v0.9.0 loaded text

The [reader benchmark and design notes](text-reader-0.9.0.md) cover article, page and pane extraction. On a 300-paragraph fixture, one text request reached the last paragraph without moving the viewport. The scrolling comparison needed 19 movements. The search test matched a phrase after 144,000 UTF-16 units. Additional tests exercised changed text, clipped and protected content, repeated replies, split emoji, shadow slots and lazy loading.

The full local rerun passed 339 tests (126 contracts, 12 fixtures, 92 Python runtime and 109 Node) with zero failures, errors, cancellations or skips. The 17 existing reader scenarios and 24 interface states passed. The [tool inventory](tool-coverage-0.9.0.json) covers all 65 tools across temporary profiles and fixture modes. The extension test passed a snapshot through the native bridge and read one conversation pane without moving it. Public extraction ran through the disposable browser server. The local suite used synthetic content. Separate [live page and signed-in CLI checks](text-reader-0.9.0.md#end-to-end-verification) verified search and continuation on public pages and a randomized answer in an isolated profile.

## 15 December 2026 · v0.8.1 direct requests

The local suite passed 331 tests (126 contracts, 12 fixtures, 92 Python runtime and 101 Node). No failures, errors, cancellations or skips. All 17 reader scenarios and 24 interface states passed. The [tool inventory](tool-coverage-0.8.1.json) covers 47 shared tools, nine browser tools and nine fixture tools. Coverage spans multiple modes.

Two fresh signed-in CLI sessions checked the connection. One received “use my main Chrome” with the project guidance. The other received “use Chrome in YOLO mode” with the user-wide guidance. Each model passed the corresponding `userIntent` on `tab_browsers`, selected the sole profile, confirmed YOLO in `tab_status` and called `tab_stop`. Those were the only four tools available. Neither check attached to a tab.

Chrome loaded 0.8.1 and remained enabled. A separate check reported 0.8.1 for both the server and extension. An ordinary session reported YOLO off and the scoped launcher reported it on. The installed host and extension matched all 23 expected files. All five skill files matched. The tests did not exercise private site writes.

The browser fixture exercised the direct request, a fill, stop, return to ordinary review and selection by origin. The Mac launcher used temporary Chrome profiles. The panel test used a synthetic CLI that checked the flags on a direct request and their absence on the next turn.

The ordinary MCP route relies on the client to classify instructions. The side panel recognises a leading command in a direct message. See [activation and limits](../../README.md#yolo-mode).

## 15 December 2026 · v0.8.0 local YOLO verification

All 328 tests passed with zero failures, errors, cancellations or skips. The [tool inventory](tool-coverage-0.8.0.json) covers all 47 shared tools, nine browser tools and nine fixture tools across the available modes. The strict reader audit passed 17 scenarios. The UI audit checked 24 states with axe-core 4.11.4, including the narrow YOLO settings and popup warning.

Chrome for Testing 159 exercised a profile opt-in, a blocked origin, a single basket addition, stale reference rejection and return to automatic navigation. A separate MCP session with the launcher environment filled a synthetic field without a review. The file test verified immediate attachment on synthetic file selection, downloaded bytes and the absence of a Save As request in YOLO. The ordinary review path continued to require its file decision and request Save As. A status-only probe verified that a scoped Chrome YOLO session reported the running 0.8.0 extension and YOLO mode without attaching a tab. The Mac launcher focused the intended disposable Chrome instance and delivered a test URL once without calling the dialog. Manual pairing and normal reviews ran separately. No personal profile actions, live purchases or account model turns were used for these checks.

The first host smoke attempt selected a shell wrapper that required Node outside the test PATH. The run resumed using the registered binary and completed. The updated host test then passed independently for both the terminal and desktop-bundled Codex 0.177.4 binaries. The desktop GUI was outside this test. The Swift panel ran 20 calls. File choice and panel model replies used synthetic inputs. See [activation and limits](../../README.md#yolo-mode).

## 14 December 2026 · v0.7.2 end-to-end verification

All 320 tests passed with zero failures, errors, cancellations or skips. The [tool inventory](tool-coverage-0.7.2.json) covers 47 shared Chrome tools, nine browser tools and nine fixture tools. Switching profiles now preserves the requested connection when an old tab reference is rejected. The regular Chrome launcher passed the live Mac confirmation check without opening a URL. See the [full report](e2e-0.7.2.md) for the 17 reader scenarios, 22 UI screens, 24 replays, model checks, native controller and test limits.

### Source archive verified on 15 December 2026

Rebuilding the 436-file source ZIP from [release commit `2ed9693`](https://github.com/Raoof128/Codex-Chrome/commit/2ed96935a6016bc52bd64bb28a25654380036dbf) produced a byte-for-byte match. Every file and executable mode matched the checkout. All 23 installed host and extension files and the five installed skill files also matched that revision.

To verify the original package, run `make package` in a clean checkout of `2ed9693`, then run `shasum -a 256 dist/codex-chrome-companion-0.7.2.zip`. The expected SHA-256 is `6bd41af653847304536ba1a57618ad5b81a4906ba0db5235fd2da96bf4710bd3`. Later documentation changes affect the ZIP because it includes this release history.

## 14 December 2026 · v0.7.1 interface audit

The side panel, action review popup, offline library and native operator controls have updated layouts. All 318 tests passed with zero failures, errors or skips. The 17 reader scenarios, both host checks and the manual and automatic Chrome workflows passed. The [interface audit](ui-audit-0.7.1.md) covers 22 screen states. The extension retains the v0.7.0 permissions and tool catalog.

## 14 December 2026 · v0.7.0 automatic HTTPS access and the Codex panel

The signed-in server exposes 47 tools. The full suite passed 311 tests with zero failures, errors or skips. All 17 reader scenarios, both Codex host checks and the two Chrome for Testing workflows passed. [One-by-one Claude Chrome comparison, tests and remaining limits](companion-0.7.0.md) · [Tool reference](../../skills/codex-chrome-companion/references/shared-tab.md)

## 14 December 2026 · v0.6.0 conversation panes and longer fills

The release added eight shared-tab tools, bringing the shared catalog to 15. Codex can select and scroll one conversation pane, read visible message rows, search, wait for updates and diagnose a partial view. Reviewed fills support up to 32,000 UTF-16 units subject to the site's field limit. The suite passed 289 tests and 17 separate chat scenarios.

[Results, limits and sources](companion-0.6.0.md) · [Original release commit](https://github.com/Raoof128/Codex-Chrome/commit/22945aba6d759df1d9cb5b52f7e18015d90de43d) · [Shared-tab tools](../../skills/codex-chrome-companion/references/shared-tab.md)

## 14 December 2026 · v0.5.1 audit fixes

The full suite passed 284 tests with zero failures, errors, cancellations or skips. The project now requires a fresh native decision to launch regular Chrome, isolates client quotas, bounds decoded document size and limits local connection handling. Chrome displayed the enabled 0.5.1 extension, its assigned shortcut and its connected standby status. [Fixes and verification](companion-fixes-0.5.1.md)

## 14 December 2026 · v0.5.0 scrolling and automatic recovery

The full suite passed 276 tests with zero failures, errors or skips. Both Codex hosts discovered nine browser tools and seven shared-tab tools. Five Chrome for Testing runs measured median recovery of 350 ms for standby process launch and 239 ms for an idle paired share. A scroll and fresh view took 41 ms at the median. [Capability audit, measurements and remaining limits](companion-audit-0.5.0.md)

## 10 December 2026 · v0.4.1 automatic connection

The full suite passed 268 tests (126 protocol, 11 fixture, 69 runtime and 62 Node) with zero failures, errors or skips. A separate Chrome for Testing 159 run started the standby host automatically after a browser restart. After the test terminated that host, Chrome started a replacement without opening the toolbar. The test then paired from a matching chat button, denied a background read and resumed on the original tab. The regular Chrome toolbar separately displayed **Local companion connected**. The restart and host-loss checks used the temporary test profile. [Recovery test](../../tests/shared_tab_smoke.mjs)

## 7 December 2026 · v0.4.0 selected-tab release

The clean install passed all 265 automated tests (126 protocol, 11 fixture, 68 Python runtime and 60 Node). There were zero failures, errors or skips. The source ZIP contained 391 files and its SHA-256 was `e229e7643542950e8ea9fae290fa8328ebbaad29789f72d73a436bfd1f57a1de`. [Verified source revision](https://github.com/Raoof128/Codex-Chrome/tree/f60bf8fb735afcc80b4440b4240b3ee4fb5793c7)

In Chrome for Testing 159, the extension and native host paired with a synthetic signed-in shop. The reader saw the member page and omitted the sibling tab marker and session cookie. Denying the basket click left the quantity at zero. Approving it once raised the quantity to one, and reusing its stale reference left it at one. Stop and switching tabs both revoked reads. The signed-out Amazon Australia probe returned **Server Busy**. Signed-in Amazon control through this MCP remains unverified. [Repeatable selected-tab test](../../tests/shared_tab_smoke.mjs)

On the configured Mac, the CLI and the desktop-bundled host discovered eight disposable/main-browser tools and six shared-tab tools outside the checkout. Two fresh CLI chats exercised the user-wide default. One opened the disposable start page, read “Companion library” and closed it. The other returned the matching pairing code and performed no personal-page actions. The user-wide skill and preferences are local installation settings.

## 7 December 2026 · v0.3.0 regular Chrome launcher

The clean package installation passed all nine verification targets. All 225 automated tests passed with no errors or skips. All 24 browser replays passed without retries and each of eight intended fixture updates was saved once. Two public browsing workflows passed. A model request brought the existing main Chrome process forward. This verified foregrounding only.

The assessment at that revision recorded four medium and two low findings. Its dependency check found no published advisory matches across 101 locked versions on that date. See the [v0.5.1 remediation record](companion-fixes-0.5.1.md) for the subsequent fixes.

## Earlier releases

The v0.2 automatic browser launched a visible Chrome window from a natural-language Codex CLI request, followed an IANA link, read its destination, returned, and closed. The model’s answer matched the browser’s page title. A separate public workflow submitted a Python.org search and opened a verified release result. Both installed Codex host executables exercised the seven tools on the offline start page. [Automatic browser verification](automatic-browser.json)

The original nine v0.1 executor methods use a disposable, locally served fixture. The independent structured-update grader saw exactly one submission and one commit on the intended case. The new owner reopened it and read back the saved values. [Update receipt](sdk-workflow.json) · [Lookup receipt](sdk-lookup.json) · [Queue receipt](sdk-queue.json)

| Check | What ran |
| --- | --- |
| Public MCP workflow | Two official SDK clients started the shipped launcher. They exercised authentication, immutable request IDs, observation and find, frozen proposals, operator review and approval, explicit resume, verified results, pause and transfer. All three workflows passed their independent positive, negative, path and evidence predicates across 109 MCP tool calls. |
| Host compatibility | The installed Codex CLI and the ChatGPT desktop-bundled Codex host each initialized the project’s stdio server, discovered all nine tools and completed task metadata calls. A separate database read confirmed which enrolled principal owned each task. [Host receipt](codex-hosts.json) |
| Browser operations | The adapter ran case lookup, a verified record update and review-queue filtering in real Chrome. Tests also covered a changed document at the same URL, changed form values, Stop during dispatch and a repeat-save attempt. [Browser tests](../../tests/runtime/test_browser.py) |
| Durable recovery | Engine tests cover duplicate IDs, late driver replies, unknown effects, independent commit reconciliation, storage-write failures, expired receipts and transfer. A real broker-kill test waited for driver retirement, then recovered the private fixture scratch directory on the next startup. A separate real-browser test dropped a save acknowledgement, recovered the exact operation’s database receipt and verified a single submission. [Lost-acknowledgement regression](../../tests/runtime/test_save_recovery.py) [Engine suite](../../tests/runtime/test_engine.py) · [Retirement suite](../../tests/runtime/test_retirement.py) |
| Native control panel | The locally signed SwiftUI app bound a task, renewed its lease, displayed the frozen target and verification condition, approved the revision, displayed completion after executor resume, acknowledged Stop and transferred ownership. Closing the window left the fixture paused. [Native panel receipt](native-panel.json) |
| Terminal controls | A real pseudoterminal ran the shipped console. It held the five-second lease across the renewal deadline and sent Stop on terminal EOF. Separate tests checked enrollment, role isolation, duplicate brokers and journal continuity across restart. [Console test](../../tests/runtime/test_operator.py) · [Transport suite](../../tests/runtime/test_transport.py) |
| Earlier deterministic baseline | The direct-driver harness passed 24/24 on fresh seeds, with eight intended saves and zero retries, skips or duplicate effects. [Replay summary](../connection/smoke-runs/run-dmk779/summary.json) |

The source ZIP was extracted to a new directory on the same Mac. A fresh Python environment installed six hash-pinned packages, npm installed the locked Node tree, all three enrolled identities completed mutual TLS, and the newly installed launcher ran the graded workflow. Packaging excludes enrollment, journals, browser profiles, installed dependencies and machine-specific Codex registration.

### Automated checks

`make check` passed 199 tests with zero failures, errors or skips. The total comprises 126 protocol tests, 11 fixture tests, 47 runtime tests and 15 Node tests. The original plan separately passed 905 artifact checks covering the integrity of 133 files. The three public MCP workflow grades and the 24 direct-driver replays are separate from those counts.

### Qualification limits

The original Playwright existing-profile route remains disabled. In the supervised profile the official extension returned an unselected tab, including when tab grouping was disabled. Tests of the original executor used a fresh Chrome profile and a loopback fixture origin. The two host checks were model-free. Interactive desktop GUI operation, personal Chrome writes, full upstream disk quotas, sleep/wake on hardware and the proposed continuation speed comparisons remain unqualified. [Connection decision](../connection/decision.md) · [Target environment](../compatibility/manifest.json)

The initial integration exposed a certificate compatibility issue. The system LibreSSL generated explicit EC parameters, which Python’s strict TLS verifier rejected. Enrollment now generates named P-256 keys and performs a full in-memory mutual-TLS handshake with every enrolled client. The transport tests and both host checks passed with verification enabled. [Enrollment](../../packages/companion/security.py)

The fixture capability manifest records the three observed loopback origins, exact-version fingerprint and recipe scope. Each new fixture session gets a fresh, independently checked origin. [Fixture capability manifest](fixture-runtime-v1.json)

### Local implementation choices

The broker and stdio adapter reuse the existing Python validator and SQLite journal. The native panel uses SwiftUI and a signed-bundle control client. Registration is scoped to this checkout. A local Git repository was initialized for the Codex Run action. The build made no commits, remote pushes or global trust changes.
