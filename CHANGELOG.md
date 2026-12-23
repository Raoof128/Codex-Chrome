# Changelog

Notable changes to Codex Chrome Companion. Test records for each release are in the [release history](evidence/runtime/README.md).

## Unreleased · 0.13.0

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
