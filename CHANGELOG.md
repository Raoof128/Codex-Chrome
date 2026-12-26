# Changelog

Notable changes to Codex Chrome Companion. Test records for each release are in the [release history](evidence/runtime/README.md).

## 0.13.1 · Unreleased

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
