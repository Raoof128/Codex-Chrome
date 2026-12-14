# Codex Chrome Companion interface audit

**Implementation integrity verdict — pass for the tested workflows.** The side panel keeps the active site, message and controls together. Action reviews show the exact target, draft, decision and time left in one view. The toolbar and panel share local icons, typography, focus styles and colors. The offline library uses the same original illustration. The Mac operator window retains native controls.

On 14 December 2026, I compared the v0.7.0 installation with v0.7.1. The biggest problems were the missing conversation area in a short window, decisions pushed outside the popup and an emergency pause that depended on the validity of unfinished settings. All three have regression checks.

## Score and scope

These scores reflect design judgment on a four-point scale for each area. They are separate from the automated checks.

| Dimension | Earlier | Updated | Basis |
|---|---:|---:|---|
| Accessibility | 2 | 3 | Keyboard access, visible focus, structure, control spacing and contrast. VoiceOver remains untested. |
| Performance | 3 | 3 | Refresh preserves unchanged chat content. Local artwork adds 5,484 bytes. No device latency benchmark. |
| Responsive design | 1 | 4 | Smallest conversation area recovered. Long origins, labels and review text fit the tested widths. |
| Theming | 2 | 4 | Light and dark palettes cover both Chrome surfaces and the offline library. |
| Implementation integrity | 2 | 4 | Shared controls, explicit connection state, independent pause and visible review deadline. |
| **Total** | **10/20** | **18/20** | **Acceptable → Excellent** under the audit rubric. |

The baseline had **10 findings** with 0 blocking, 4 major, 5 minor and 1 polish issue. The locations below refer to v0.7.0 within `extension/shared-tab/` unless a different path is shown. Each row records the change in v0.7.1. Multiple occurrences of one defect count once.

| Severity and category | Evidence and user impact | Resolution and verification |
|---|---|---|
| P1 · Responsive | `panel.css` 65–86 and `panel.html` 25–51. Fixed controls left zero pixels for chat at 300 × 460. | Shrink optional content, keep the composer compact and give the remaining space to chat. The same view now has 227 px. |
| P1 · Responsive | `popup.html` 37–45 and `popup.css` 28–33. A long origin at 320 px caused 20 px horizontal overflow and put the bottom of Deny at 619 px. | Wrap the origin, bound the preview and keep decisions and Stop outside its scroll container. Deny ends at 514 px in a 590 px popup. |
| P1 · Integrity | `panel.mjs` 269–286. Pause submitted the entire policy. An invalid field could prevent stopping, and unfinished edits could be saved. | The independent pause action uses saved settings. The Chrome workflow pauses and resumes with an invalid draft still present. |
| P1 · Accessibility | `panel.html` 25, 37–39 and `popup.html` 26–27. Chat scrolling lacked keyboard focus and Model and pairing controls had crowded targets. | Make scroll areas focusable, give controls visible focus and expand label hit areas. Recheck keyboard access and axe target size, relevant to WCAG 2.1.1 and 2.5.8. |
| P2 · Accessibility | `panel.html` 10–25. Screen reader users lacked a main landmark and first-level heading. | Add a heading, main region, named conversation, labeled controls and textual statuses. Landmark and heading checks passed. |
| P2 · Performance | `panel.mjs` 79–98. Refresh rebuilt the conversation, disturbing users reading previous answers. | Reuse the message DOM when unchanged. Check identity and scroll position across a status change. Render answers with text nodes and a limited set of formatting elements. |
| P2 · Responsive | `panel.css` 180 and `panel.mjs` 122. A 60-character name overflowed two containers. A raw date obscured the schedule. | Wrap names, allow actions to reflow, format the local time and expose timing fields only when scheduled. |
| P2 · Integrity | `popup.html` 11–23, 37–45. Users had no deadline for review. Pairing codes followed unrelated setup options. | Show an expiry countdown, disable expired approval, move waiting chats first and match keyboard order. Test denial, expired decisions and long drafts. |
| P2 · Theming | `spikes/connection/automatic_pages.mjs` 33 and `popup.css` 16–22. The library had fixed dark text and a light-only appearance. Controls varied between surfaces. | Use light and dark color pairs, system type and a matching search layout. Check the library at desktop and phone widths. |
| P3 · Integrity | `native/Sources/CompanionPanel/PanelView.swift` 7–65. Operation details competed with current status and warnings. | Group secondary identifiers under a disclosure, lead with unresolved effects and keep Stop visible. Return and Bind use the same busy check. The app builds and its signature verifies. |

## Measurements

| Check | v0.7.0 | v0.7.1 |
|---|---:|---:|
| Conversation height at 380 × 770 | 285 px | 481 px |
| Conversation height at 300 × 460 | 0 px | 227 px |
| Conversation height at 320 × 568 with 20 px root type | 34 px | 279 px |
| Horizontal overflow in narrow review | 20 px | 0 px |
| Overflowing containers with a long shortcut | 2 | 0 |
| Screens with automated violations, including best practices | 10 of 14 | 0 of 22 |

Measurements use CSS pixels. The 20 px case changes root font size independently of browser zoom. The baseline captured 15 screens and skipped axe on the enlarged-text case. The updated checks cover the original layouts plus empty shortcuts, trusted sites, managed access, pause, dark review, a mixed-language long chat and a narrow dark library. The active chat now uses dark mode in the preview.

## Checks and limits

- The reusable [screen audit](../../tests/companion_ui_audit.mjs) runs actual extension markup in Chrome with synthetic state, with all fixture traffic intercepted. The [interaction tests](../../tests/connection/companion_ui.test.mjs) cover five panel sizes, shortcut keys, model focus, inert HTML, Persian and English text, long drafts, expiry and validation.
- Axe-core 4.11.4 ran the WCAG A and AA tags through 2.2 and best practices. Its first pass marked 16 contrast cases for review on six screens. After scrolling, 15 passed directly. The remaining reply exceeded the viewport. Its computed opaque text and background measured 15.8 to 1. The lowest of the 16 checks was 5.93 to 1.
- The static detector flagged an image without a source. The hidden attachment preview receives a local object URL only after a file is selected. The audit verifies that a 128 px image decodes and removal clears its source. Two shadow advisories concern the composer and its floating shortcuts. The offset shadow helps separate them from the conversation. Focus is shown separately by a solid outline.
- The full suite passed 318 tests (126 contract, 12 fixture, 89 runtime and 91 Node) with zero failures, errors, cancellations or skips. All 17 reader scenarios passed. Both Codex hosts and the two Chrome for Testing workflows passed, including reconnect, pause, review and stop. The manifest changed only in version. No new permission was added.
- The native view was reviewed in code, compiled and signature checked. A full VoiceOver walkthrough, a live native operator transaction and paid model calls are outside these results. The screen checks do not establish full WCAG conformance.

## Reproduce and maintain

Run `make check`, `make host-smoke`, `node tests/shared_tab_smoke.mjs --reconnect` and `make automatic-tab-smoke` after the [normal setup](../../README.md#install). Run `AXE=/absolute/path/to/axe.min.js make ui-audit` with a local copy of axe-core. Without AXE the layout and attachment checks still run. Screenshots, `preview.png` and `results.json` appear under `dist/companion-ui-0.7.1/`.

The recurring issue was that optional controls consumed the space needed to complete the task. Keep the explicit stop controls, text status labels, native permission prompts and separate review step. For future work, start with `/impeccable adapt` for small windows and `/impeccable harden` for interruption and keyboard cases. Use `/impeccable audit` after changes and finish with `/impeccable polish` for spacing and typography.
