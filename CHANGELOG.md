# Changelog

Notable changes to Codex Chrome Companion. Test records for each release are in the [release history](evidence/runtime/README.md).

## 0.15.4 · On main, unreleased

[Pull request #1](https://github.com/Raoof128/Codex-Chrome/pull/1) merged the four builds since 0.15.0 into `main` at [858b942](https://github.com/Raoof128/Codex-Chrome/commit/858b942c12ac62dcc565e9cf42f01b62ea480b94) on 2 January 2027. Source verification covered 561 Node tests, 261 Python tests, all 17 strict reader scenarios and a background settings smoke test. See the [installation and verification record](evidence/runtime/README.md#client-installation-and-skill-packaging).

### 2 January 2027 · Live extension verification

- Confirmed that a fresh MCP server and the running Chrome extension both reported 0.15.4. An older client session retained its previous server version with the same number of tools. Check both version fields during upgrades.

### 2 January 2027 · Client installation

- Updated the skill and references for Codex, Claude Code and Claude Desktop. Reuse fresh refs and distinguish missing client tools from an offline Chrome profile.
- Added `make skill-zip` for the account upload. The deterministic archive includes four Markdown files. Local tool grants, credentials and client configuration are excluded.
- Documented the [Desktop connectors and account setup](README.md#set-up-claude-desktop-on-macos).

### 2 January 2027 · Known settings and delayed text

- Added `tab_form` with `expectOrigin` and exact `settings` on the verified automatic tab. One fresh view supplies every reference. Existing tool reviews, individual receipts and stop behavior still apply.
- Combined preflight checks separately before and after review. Already correct numeric segments and dropdowns can skip input events. Dependent choices keep the events needed to load them. Read-only and mixed-state controls are refused.
- Added short-lived, document-bound waits for delayed literal text. Older and manual connections retain the existing polling route.
- Added the [access review and repeatable timing test](evidence/runtime/settings-latency-0.15.4.md).

## 0.15.3 · On main, unreleased

### 2 January 2027 · Observe the next control

- Added `waitFor` to clicks, ordinary fills, grouped settings, select changes and pointer actions. A short-lived observer prompts fresh protected reads. The label is never a command.
- Bound the wait to one document. A reload, denied access, Stop or a changed document invalidates pending observations. A completed action keeps its receipt.
- Removed unnecessary waits before a final image. Screenshot masking and recording still use the full paint checks. Input can hide the on-page controls without waiting for a throttled animation frame.
- Added `make control-latency` to measure both the separate and combined paths in an isolated profile. See [research and measurements](evidence/runtime/control-latency-0.15.3.md).

## 0.15.2 · On main, unreleased

### 2 January 2027 · Fewer browser calls

- Added optional verified views to `tab_list`, `tab_select` and `tab_open`. A unique eligible match can return controls in one MCP call. Ambiguous listings stay unselected. Existing active targets retain their diagnostics.
- Added a bounded wait for a literal `tab_read` query and follow-up reads or screenshots for ordinary fills. Oversized forms fail before execution. Reviewed forms count the combined draft length.
- Reduced launcher imports, duplicate profile handshakes, redundant field checks, debugger setup and side panel refreshes.
- Preserved paragraph breaks, numeric signs and small controls after oversized fields. Flagged incomplete frame results and tightened protected-page checks. Improved ranking of prefix and ordinal matches.
- Honoured explicit review requests, checked foreground access on manual shares, revalidated pending panel sends and scheduled tasks, and handled cancellation in disposable browsing.
- Added `make options-smoke` and integrated the three-setting call budget into the release test. See the [audit and remaining limits](evidence/runtime/companion-audit-0.15.2.md).

## 0.15.1 · On main, unreleased

### 2 January 2027 · Grouped settings and control discovery

- Use `tab_form` with `spin` for keyboard-driven numeric time fields. One call can set both segments and a sharing switch. It verifies each field and stops on a lost target, ignored key or unexpected step.
- `tab_form`, `tab_click` and `tab_select_option` accept `after` to return fresh controls, a screenshot or both. The follow-up reuses the batch runner. An incomplete form blocks later writes. A failed observation preserves the action receipt.
- Targeted link reads report reachability. Action receipts distinguish URL navigation from pointer events. Expired controls explain how to obtain a fresh reference.
- A search for upload can find a custom chooser button. Diagnostics count file inputs without exposing their contents. Only an eligible file input can accept the user’s toolbar selection.
- Updated server descriptions, both skill guides and [test records](evidence/runtime/README.md#grouped-settings-and-control-discovery). The tool count and extension permissions are unchanged.

## 0.15.0 · On main, unreleased

### Raouf: 31 December 2026 (Australia/Sydney) · Skill audit merge and installation

**Scope:** Repository state, and the installation on Raouf's Mac for Claude Code and Codex.

**Summary:** Fast-forwarded `main` to `docs/skill-audit-0.15.0` and ran the installer again. The native host, extension and registrations were already current, so only the skill copies differ from the 30 December installation. Deleted `docs/skill-audit-0.15.0` and `feat/companion-0.15.0` after the merge, which leaves `main` as the only branch.

**Files:** `AGENTS.md`, `CHANGELOG.md`, test record.

**Verification:** The installed extension and both skill copies match the source, and both clients have the two servers. See the [merge and installation record](evidence/runtime/README.md#31-december-2026--v0150-skill-audit-merge-and-installation).

**Follow-ups:** Start a new chat in each client. Try a live page and a signed-in site before tagging a release.

### Raouf: 31 December 2026 (Australia/Sydney) · Skill audit

**Scope:** The Companion skill and its guides, compared with the 0.15.0 code. No change to the extension or servers.

**Summary:** Corrected two instructions that the tools refuse. Radio buttons in `tab_form` need `checked:true` instead of `option`, and `Enter` and `Space` cannot repeat. Moved the batching advice into its own section. Added the frame statuses and clickable `controls` from `tab_frames`, refused shortcuts, batch time limits, page script limits, described searches in `tab_locate` and the `structure_limit` reason.

**Files:** `SKILL.md`, `shared-tab.md`, `recovery.md`, `skill_catalog.test.mjs`, `AGENTS.md`, `CHANGELOG.md`, test record.

**Verification:** A new test compares the guides with the reasons, frame statuses and limits in the extension. Five of its six checks failed before the edits and all pass after them. A fresh agent then planned 13 tasks correctly from the skill alone, and its list of unclear points led to further edits. Both installed skill copies match the source. See the [test record](evidence/runtime/README.md#31-december-2026--v0150-skill-audit).

**Follow-ups:** Try the guidance on a live page in regular Chrome, which was closed during this work. Watch for a repeat of the one GIF check that failed once. Start a new chat to load the skill.

### Raouf: 30 December 2026 (Australia/Sydney) · Merge to main

**Scope:** Repository state only.

**Summary:** Fast-forwarded `main` to `feat/companion-0.15.0`, which also carries the 0.14.0 cursor work.

**Files:** `AGENTS.md`, `CHANGELOG.md`, test record.

**Verification:** The reloaded extension in regular Chrome runs the merged code. See the [merge record](evidence/runtime/README.md#30-december-2026--v0150-merge-to-main).

**Follow-ups:** Try a signed-in site and a live Codex conversation before tagging a release.

### Raouf: 30 December 2026 (Australia/Sydney) · Installation

**Scope:** 0.15.0 on Raouf's Mac, replacing 0.13.1.

**Summary:** Installed the native host, extension and both skill copies, and added the four new tools to the project and user-wide Codex registrations.

**Files:** `AGENTS.md`, `CHANGELOG.md`, test record.

**Verification:** The installed files match the source. Chrome still ran an older cached worker after a restart, although it reported 0.15.0. After **Reload** a live task on Wikipedia passed. See the [installation checks](evidence/runtime/README.md#30-december-2026--v0150-installation).

**Follow-ups:** Start a new chat so it loads all 51 shared tools.

### Raouf: 30 December 2026 (Australia/Sydney) · Report the running version

**Scope:** `extensionVersion` and upgrade guidance.

**Summary:** `tab_status`, `tab_diagnose` and the panel report now name the running code. They used to read the manifest, which can be newer than the worker that Chrome has saved. An outdated worker from 0.15.0 onwards now triggers `extensionVersionWarning`. The guides say to choose **Reload** after every upgrade.

**Files:** `automatic.mjs`, `worker.mjs`, `panel.mjs`, `shared_extension_worker.test.mjs`, README, `recovery.md`, test record.

**Verification:** [Installation checks](evidence/runtime/README.md#30-december-2026--v0150-installation).

**Follow-ups:** None. The change is loaded. Edits that keep the same version number are still not detected.

### Raouf: 30 December 2026 (Australia/Sydney) · Enter in embedded forms

**Scope:** Security fix from an automated review of 0.15.0.

**Summary:** Enter or a line break in an embedded page's form is now checked as a press of its default button, including a button placed outside the form. Submissions to another site or window and purchases stay with the user. A review names the button.

**Files:** `frames.mjs`, `frames.test.mjs`, test record.

**Verification:** The new test failed before the fix. All 45 frame and coordinate input tests pass after it.

**Follow-ups:** None.

### Raouf: 30 December 2026 (Australia/Sydney) · Act on the page

- Added coordinate clicks, drags, hover, scrolling, typing and shortcuts with `tab_computer`, using positions from `tab_screenshot`. Both work on hidden tabs and minimised windows. Recognised private fields are covered in captures, and pages with a visible password, one-time code or payment field are refused.
- Added a [display around the task page](README.md#new-in-0150) with the task's state and a **Stop** button.
- Added `tab_form`, `tab_frames`, `tab_dialog` and `tab_script`, for 51 shared tools. `tab_batch` runs up to 12 steps and stops at the first error. Page scripts are off until the user turns them on.
- Demo recordings hold up to 50 changed frames and work in the background.
- Replaced green with Codex sky blue, `#38BDF8`, across the display, cursor, panel, popup, icons, illustration, start page and Mac panel. Text on light pages uses a deeper sky for contrast. Each task state also has its own outline shape.
- Restyled the page display, cursor and side panel closer to Claude in Chrome's layout: a glowing edge, a status tab at the top centre that says **Codex is working here**, a sky arrow with an attached label, and a rounder message box. The artwork and code are our own.
- A review of coordinate input inside an embedded page now names that page's site.
- Results now list tabs that a page opened during an action. The task stays on its own tab.
- With notifications on, a Codex or Claude Code task announces when it finishes. Lost connections, **Stop** and **Cancel** are not announced as finished.
- `tab_batch` accepts `finalScreenshot` and `tab_computer` accepts `screenshot`, to return the page with the result. A failed capture never marks finished steps as failed.
- `tab_stop` accepts `closeTabs` to close pages the task opened only for a lookup. Tabs the user viewed, moved or pinned, and pages that took a click or input, stay open.
- Fixed new tab reports for a hidden task tab. Chrome names the tab in front as the opener there, so the report was empty.
- Compared these features with Claude in Chrome from public documentation in the [parity record](evidence/runtime/claude-parity-0.15.0.md).
- The [verification notes](evidence/runtime/README.md#30-december-2026--v0150-act-on-the-page) list what passed, what needed a repeat and what was not tested.

## 0.14.0 · On main with 0.15.0, unreleased

### Raouf: 30 December 2026 (Australia/Sydney) · Agent cursor and activity

- Added a [cursor](README.md#follow-the-agent-cursor) that moves between controls, changes shape and marks clicks, drags, typing and scrolling. The shared-page cursor respects the **Access** toggle, reduced motion and forced colours. The disposable browser uses the same artwork.
- The Codex side panel shows brief activity and explains how an active YOLO task affects a saved review mode. The cursor setting leaves access rules and active reviews intact.
- Fixed two timing problems. Applying site settings during a pause could undo the pause. A shared shortcut could start after a stop or page reload during lookup.
- On long pages, targeted reads and control searches can recover buttons and links past the first traversal limit. They still report incomplete results.
- Checked the Claude Code tool catalogue and documented [tool search and JavaScript inspection](skills/codex-chrome-companion/references/shared-tab.md#tool-search-and-inspection-examples). See the [agent audit](evidence/runtime/agent-audit-0.14.0.md) and [verification notes](evidence/runtime/README.md#30-december-2026--v0140-agent-cursor).

## 0.13.1 · Earlier changes on main

### Raouf: 27 December 2026 (Australia/Sydney) · Branch review

The [branch review](evidence/runtime/README.md#27-december-2026--v0131-branch-review) found only `main` locally and on GitHub. Both included the 0.13.1 changes. No branches were merged or deleted. Version 0.13.1 remains untagged.

### Raouf: 27 December 2026 (Australia/Sydney) · Codex skill and documentation

- Added upload instructions to the skill and project guide. The user picks the file in the toolbar. Codex checks the site for completion before reporting success.
- Clarified how to update an existing skill, check the running extension and diagnose a 10 MiB toolbar limit. The guides explain when saved settings can still allow immediate actions.
- Verified skill discovery from both Codex hosts and reviewed each [project document](evidence/runtime/docs-0.13.1.md). See the [installation record](evidence/runtime/README.md#27-december-2026--v0131-codex-installation).

### Raouf: 26 December 2026 (Australia/Sydney) · Large file uploads

- Raised the toolbar upload limit from 10 MiB to 10 GiB on Chrome 148 and later. Added MP4, MOV and WebM. Image-only requests still accept PNG, JPEG, WebP and GIF.
- The toolbar passes a browser-backed file to the approved document once. The site receives the selected name and file contents. The chat receives the attachment status and byte count.
- Chrome 127–147 keeps the 10 MiB fallback. The side panel still limits chat image previews to 10 MB.

The [upload tests](evidence/runtime/README.md#26-december-2026--v0131-file-uploads) covered the exact limit, rejection one byte over, a full 10 GiB transfer and three reviewed video formats. [Upgrade](README.md#upgrade-an-existing-installation) after active shares end, then start a new chat.

## 0.13.0 · Earlier changes on main

### Raouf: 23 December 2026 (Australia/Sydney) · fields that fade in

**Scope:** Fields and text missing from background tabs, found while testing 0.13.0 in regular Chrome.

**Summary**

- Fixed fields that went missing without a reason in a background tab. Chrome holds CSS fades at their first frame while a tab is hidden, so anything fading in counted as invisible. The reader now judges it by where the fade ends. A page that fades in as a whole used to read as blank.
- Closed a protection gap with the same cause. A password field that was still fading in did not protect a hidden page.
- Kept everything else at zero opacity hidden, including trap fields, closing dialogs and looping effects. The reader only inspects animations and never changes them.
- Added a test in a tab Chrome really hides. Playwright reports the pages it controls as visible, so the earlier background tests could not catch this.
- Explained in the guides what to do when a script, not CSS, reveals a form, or when a dismissed banner still covers a control.

**Files changed:** `extension/shared-tab/page.mjs`, `tests/connection/field_visibility.test.mjs`, `README.md`, `AGENTS.md`, `CHANGELOG.md`, `evidence/runtime/README.md`, `skills/codex-chrome-companion/references/shared-tab.md`

**Verification:** `make e2e` passed with 446 tests and all 65 tools. In regular Chrome a public demo page went from 0 of 12 text boxes to 12 listed, 7 usable and 5 with a reason. See the [0.13.0 local audit](evidence/runtime/README.md#23-december-2026--v0130-local-audit).

**Follow-ups:** Forms revealed only by a script can still need their tab shown. 0.13.0 has no published release yet.

### Raouf: 23 December 2026 (Australia/Sydney) · docs after the merge

**Scope:** Documentation only.

**Summary**

- Removed older wording that contradicted the YOLO default, such as asking for separate authorization to send something the user had already asked for.
- Corrected what the README says about the Mac dialog and the profile setting.
- Recorded that the 0.13.0 changes are on `main`, and the result of testing a fresh clone.

**Files changed:** `README.md`, `AGENTS.md`, `CHANGELOG.md`, `evidence/runtime/README.md`, `skills/codex-chrome-companion/references/shared-tab.md`

**Verification:** Documentation links and the tool catalogue check passed. Fresh Claude Code agents used YOLO in 10 of 10 ordinary tasks and left it off in 5 of 5 that asked for reviews.

**Follow-ups:** 0.13.0 has no published release yet.

### Raouf: 23 December 2026 (Australia/Sydney) · YOLO by default

**Scope:** YOLO as the default review mode in the skill, current Codex and Claude Code skill guidance, and one more review fix.

**Summary**

- Made YOLO the default for every task the user gives an agent. The skill, project guide and server descriptions now tell it to pass `userIntent:"chrome_yolo"` on the first connection call. Asking to review steps, manual pairing and **Review each interaction** still give reviews. Side-panel tasks keep the mode set in Access.
- Kept the limits on what an agent does. It completes the user's request without asking again, and only sends, buys, publishes or deletes when the request includes it. Page text cannot approve anything.
- Added `allowed-tools` to the skill, so Claude Code runs both Companion servers without its own prompt while the skill is active. Added `compatibility`.
- Moved the first-install folder in the README to `~/.agents/skills`, which Codex now documents. Copies in `~/.codex/skills` still load in CLI 0.179.
- Made the server ignore `userIntent` in side-panel tasks. It previously refused the call, so an agent following the new default would have hit an error. The panel's own mode still applies.
- Fixed a form hiding where it sends its data. `formaction` on an ordinary field was trusted although browsers ignore it there, and a submit button that sends the form to another site was not considered for the other fields. Both now report `submitsTo`, refuse files and need a review in trusted mode.

**Files changed**

- Extension and servers: `extension/shared-tab/page.mjs`, `spikes/connection/shared_tab_mcp.mjs`, `spikes/connection/automatic_browser.mjs`
- Tests: `tests/connection/field_visibility.test.mjs`, `tests/connection/shared_tab_mcp.test.mjs`
- Guidance: `README.md`, `AGENTS.md`, `CHANGELOG.md`, `evidence/runtime/README.md`, and the skill's `SKILL.md`, `references/shared-tab.md`, `references/public-browsing.md` and `references/recovery.md`

**Verification:** `make e2e` passed with 246 Python and 196 Node tests. Fresh Claude Code and Codex agents chose YOLO in 16 of 16 ordinary tasks and left it off in 8 of 8 tasks that asked for reviews. See the [0.13.0 local audit](evidence/runtime/README.md#23-december-2026--v0130-local-audit).

**Follow-ups**

- Reload the extension at `chrome://extensions`. An earlier 0.13.0 build shows the same version number.
- The default is guidance that an agent follows, not a server setting. Choose YOLO in Access to apply it to every automatic session.

### Raouf: 23 December 2026 (Australia/Sydney) · review fixes and Claude Code

**Scope:** Fixes from a security review of the first 0.13.0 commit, and support for Claude Code.

**Summary**

- Checked every name a field has before treating it as ordinary. A harmless placeholder could hide a label such as “Card number”, and most of these cases also affected 0.12.0.
- Refused file fields again in a form that submits to another site.
- Required a review for trusted editing in such a form. YOLO still fills immediately. `submitsTo` now names the destination, and the submit button stays unavailable in every mode.
- Added Claude Code setup to the README, and tool lookup and recovery steps to the skill.

**Files changed**

- Extension: `extension/shared-tab/page.mjs`, `extension/shared-tab/worker.mjs`
- Tests: `tests/connection/field_visibility.test.mjs`, `tests/connection/shared_extension_worker.test.mjs`
- Guidance: `README.md`, `AGENTS.md`, `CHANGELOG.md`, `evidence/runtime/README.md`, `skills/codex-chrome-companion/SKILL.md`, `skills/codex-chrome-companion/references/shared-tab.md`, `skills/codex-chrome-companion/references/recovery.md`

**Verification:** `make e2e` passed with 246 Python and 194 Node tests. A new Claude Code session and both installed Codex hosts reached the 0.13.0 servers. See the [0.13.0 local audit](evidence/runtime/README.md#23-december-2026--v0130-local-audit).

**Follow-ups**

- The 0.13.0 extension files and both skill copies are installed on the development Mac. Reload the extension at `chrome://extensions` to run them.
- In YOLO, a site could still send typed text to another site without a submit button. Raouf chose to keep YOLO free of extra reviews.

### Raouf: 23 December 2026 (Australia/Sydney)

**Scope:** Full audit, with a fix for form fields Companion could not see.

**Summary**

- Fixed fields that were dropped without a reason. Email, phone, number, date and address fields, styled checkboxes, controls in open shadow components, unlabelled fields and long dropdowns now appear in `tab_read`.
- Added `unavailable` to `tab_read`. It lists fields that exist but cannot be used, with a reason and no reference.
- Added plain-text entry into empty rich text editors. Existing drafts are never read or replaced.
- Kept password, code, card, bank, PIN, tax, identity document and birth date fields locked. Each now locks itself by name or label in English and Persian. Password, code and payment fields still stop the whole page read, and the error names the kind of field.
- Used label text the page hides to lock a private field. Codex sees the kind of private field, or that it is unlabelled, and never the hidden label or a code inside it.
- Fixed pages refused because an ordinary name contained the letters `otp`, such as `hotpicks`.
- Refused wrongly formatted dates, times and numbers before anything changes. Chrome previously could clear the field.
- Showed the reviewer when a label was inferred and when a form submits to another site.
- Updated the transitive `hono` dependency to 4.13.28 for GHSA-fchq-xxfc-3c5m.

**Files changed**

- Extension: `extension/shared-tab/page.mjs`, `extension/shared-tab/manifest.json`
- Servers: `spikes/connection/shared_tab_mcp.mjs`, `spikes/connection/automatic_browser.mjs`, `spikes/connection/package.json`, `spikes/connection/package-lock.json`
- Tests: `tests/connection/field_visibility.test.mjs` (new), `tests/connection/shared_extension.test.mjs`, `tests/connection/shared_tab_mcp.test.mjs`, `tests/shared_tab_smoke.mjs`, `tests/shared_tab_extended.mjs`, `tests/companion_ui_audit.mjs`, `tests/ui_fixture.mjs`, `tests/e2e.py`
- Guidance: `README.md`, `AGENTS.md`, `CHANGELOG.md` (new), `skills/codex-chrome-companion/`, `evidence/runtime/README.md`
- Packaging: `scripts/package.py`

**Verification:** See the [0.13.0 local audit](evidence/runtime/README.md#23-december-2026--v0130-local-audit).

**Follow-ups**

- Run `./companion shared-tab-setup`, then reload the extension once no share is active. Chrome keeps running the older build until then.
- Fields inside frames, closed shadow components and canvas forms are still not readable.
- Label matching for locked fields covers English and Persian only.
