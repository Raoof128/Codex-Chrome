# Claude in Chrome parity record for Companion 0.15.0

Research date: 30 December 2026. This record compares published behaviour of Anthropic's Claude in Chrome with Companion 0.14.0 and 0.15.0. No Claude in Chrome session was run and no personal browser was used. It is documentation research, not a side-by-side test.

In the 0.15 column, **checked** means that `tests/parity_smoke.mjs` passed that step on 30 December 2026 through the real MCP server, native host and extension. It ran in Chrome for Testing 159 with a disposable profile, once with the task tab hidden behind another tab and once with its window minimised. **Tested** means that only the component tests cover it. Local fixture pages were used, so neither word says how a particular website behaves.

## Summary

- Claude in Chrome works from screenshots and element references, with coordinate clicks, typing, shortcuts, zoom, batches, GIF recording, file attachment and page JavaScript. Companion 0.14.0 works mainly from element references. 0.15.0 adds the coordinate loop, frame reading, dialog answers, batch form filling and optional page scripts.
- Both products keep working while the user is on another tab. Claude in Chrome screenshots and input are reported to fail when the Chrome window is hidden or not in front [G1, G2, G3], not confirmed by us. Companion's 0.15 design captures through the Chrome debugger with focus emulation so that hidden tabs and minimised windows work. Both cases passed in the merged build with a temporary Chrome for Testing profile.
- Claude in Chrome relies on a server-side safety classifier in its default mode [A3]. Companion has no classifier. It relies on fixed field protections, origin pinning, site rules, optional review and the user's Stop control.
- No official page found describes what Claude in Chrome draws on a web page while it works. The style sheet and text in the published extension do [A11]: a glowing edge, a status tab with **Stop** and an arrow cursor with a label. Companion's display follows that layout with its own artwork and code.

## Sources

"Date" is the date the page showed or carried in its metadata when opened on 30 December 2026.

| Key | Page | Date | Kind |
| --- | --- | --- | --- |
| A1 | [Get started with Claude in Chrome](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome) | 22 Dec 2026 | Official |
| A2 | [Claude in Chrome permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) | 18 Nov 2026 | Official |
| A3 | [Use Claude in Chrome safely](https://support.claude.com/en/articles/12902428-using-claude-in-chrome-safely) | 22 Dec 2026 | Official |
| A4 | [Claude in Chrome troubleshooting](https://support.claude.com/en/articles/12902405-claude-in-chrome-troubleshooting) | 22 Dec 2026 | Official |
| A5 | [Claude in Chrome admin controls](https://support.claude.com/en/articles/13065128-claude-in-chrome-admin-controls) | 22 Dec 2026 | Official |
| A6 | [Use Claude Code with Chrome](https://code.claude.com/docs/en/chrome) | none shown | Official |
| A7 | [Computer use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool) | none shown (examples use API version 2026-10-21) | Official, API not the extension |
| A8 | [Browser use tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool) | none shown | Official, API not the extension |
| A9 | [Generally available changelog](https://claude.com/changelog/claude-in-chrome-generally-available) | 26 Aug 2026 | Official |
| A10 | Tool definitions that the installed `claude-in-chrome` connector gave this Claude Code session (`computer`, `browser_batch`, `gif_creator`, `file_upload`, `javascript_tool`, `read_page`, `form_input`, `upload_image`). Definitions were read and no tool was called. | 30 Dec 2026 | First-party, not a public page |
| A11 | Style sheet, interface text and manifest of the published Claude extension, version 1.0.125, read on disk. It was not run for this record. | 29 Dec 2026 | First-party, not a public page |
| A12 | [Claude in Chrome product page](https://claude.com/chrome) | none shown | Official |
| A13 | [Claude Desktop changelog](https://claude.com/docs/cowork/changelog) and [Claude Code changelog](https://code.claude.com/docs/en/changelog) | read 30 Dec 2026 | Official |
| O1 | [OpenAI browser extension](https://developers.openai.com/codex/app/chrome-extension.md) | none shown | Official |
| O2 | [OpenAI Browser](https://developers.openai.com/codex/app/browser.md) | none shown | Official |
| O3 | [Codex skills](https://developers.openai.com/codex/skills.md) | none shown | Official |
| O4 | [Codex MCP](https://developers.openai.com/codex/mcp.md) | none shown | Official |
| C1 | [chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger) | 8 Dec 2026 | Official |
| C2 | [chrome.scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) | 26 Nov 2026 | Official |
| C3 | [chrome.tabGroups](https://developer.chrome.com/docs/extensions/reference/api/tabGroups) | 29 Oct 2026 | Official |
| C4 | [chrome.sidePanel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) | 29 Oct 2026 | Official |
| G1 | [claude-code issue 106407](https://github.com/anthropics/claude-code/issues/106407) | opened 31 Oct 2026, open | Third-party, reported, not confirmed by us |
| G2 | [claude-code issue 78533](https://github.com/anthropics/claude-code/issues/78533) | opened 17 Jul 2026, closed | Third-party, reported, not confirmed by us |
| G3 | [claude-code issue 100511](https://github.com/anthropics/claude-code/issues/100511) | opened 8 Oct 2026, closed | Third-party, reported, not confirmed by us |
| G4 | [claude-code issue 52826](https://github.com/anthropics/claude-code/issues/52826) | opened 24 Apr 2026, closed | Third-party, reported, not confirmed by us |
| G5 | [claude-code issue 15436](https://github.com/anthropics/claude-code/issues/15436) | opened 26 Dec 2025, closed | Third-party, reported, not confirmed by us |

Every G entry is **reported, not confirmed by us**. None was reproduced here, and a closed issue does not show that the problem was fixed. A release notes article listed for Claude in Chrome returned HTTP 404 on 30 December 2026, so release history comes from A9 only. No separate official page on shortcuts or GIF recording was found. Both are covered by A1, A6 and A10.

## Capability table

| Capability | Claude in Chrome | Companion 0.14 | Companion 0.15 | Notes and sources |
| --- | --- | --- | --- | --- |
| Active indicator on the page | Not documented officially. The published extension contains a glowing edge, a status tab with Stop and a labelled arrow | Short cursor cues | checked: edge glow and state panel with a Stop button for that task. Tested: absent on sign-in pages | A11. Companion also shows Chrome's debugger bar [C1] |
| Tab grouping | Claude's tabs go in a coloured tab group | Green Codex group | Blue Codex group | A1, C3. Leftover groups are reported, not confirmed by us [G5] |
| Side panel | Cowork session, or classic panel on some plans | Codex side panel | Adds settings for the glow and page scripts, and a list of running tasks | A1, C4 |
| Screenshot | Yes, with a scale option from 0.1 to 1 | JPEG, task tab in front, may need a toolbar click | checked: background and minimised capture, private fields covered | A10, C1 |
| Zoom into a region | Yes. Coordinates stay in the full frame | Crop rectangle on `tab_screenshot` | checked: crop with a stated origin and scale, enlarged up to three times | A7, A8, A10 |
| Click | Left, right, double, triple, by coordinate or ref, with modifiers | By ref only, synthetic events | checked: trusted input by coordinate, ref kept | A10 |
| Middle click, button down and up | In the API toolsets, not in the extension's tool | No | Not planned | A7, A8, A10 |
| Hover and drag | Hover and drag | Between listed controls | checked: by coordinate, and by ref as before | A10 |
| Scroll | 1 to 10 ticks at a coordinate, scroll to a ref | Page and pane scrolling | checked: adds scroll at a coordinate | A10 |
| Type and shortcuts | Type literal text, key sequences, repeat up to 100. Page zoom shortcuts refused | Draft fill and navigation keys | checked: `type` and key chords. Tested: repeat up to 100 | A10 |
| Batched actions | `browser_batch`, stops at first error, coordinates refer to the screenshot taken before the batch | Up to six observations and waits | checked: `tab_batch` runs up to 12 steps, including input, and stops at the first error | A7, A10 |
| Wait | Up to 10 seconds | Pane wait and batch wait | Unchanged | A10 |
| Forms | `form_input` by ref | One field or dropdown per call | checked: `tab_form`, up to 25 fields, never submits | A10 |
| Frames | Coordinates reach them. Refs are unreliable inside cross-origin frames in the API guidance | Not read | checked: `tab_frames` lists and reads them, and a click or drag at a coordinate reaches them. A frame with a password stays closed. Tested: payment frames stay closed | A8, C2. Frame behaviour of the extension is not documented |
| JavaScript dialogs | The user is told to dismiss a blocking dialog by hand | None | checked: `tab_dialog` status and dismiss. Tested: accept | A6, C1 |
| Page JavaScript | `javascript_tool` | Six read-only expressions | checked: `tab_script`, off until the user turns it on | A10, A8 (disabled by default in the API toolset) |
| Background tab | "keeps working even when you switch tabs" | Read, fill, click and scroll work. Captures need the front | checked: input and capture work in the background | A1. Failures reported, not confirmed by us [G1, G2, G3] |
| Minimised window | Not documented. Failures reported, not confirmed by us | Reads and DOM actions work | checked: input and capture work | G1 (third-party, not confirmed by us) |
| Multiple tabs | Drag tabs into Claude's group | Group reads and tab selection | Unchanged | A1 |
| Passwords and codes | Designed not to see them. Secure sign-in form, 1Password | Never read. Chrome autofill or user entry in YOLO | Unchanged. checked: private fields are covered in screenshots, and a page with a visible card field refuses capture and input | A1, A3 |
| Purchases | The permissions guide prohibits them in every mode. The product page says they wait for the user | Purchase controls left to the user | Unchanged. Tested: also refused for coordinate clicks | A2, A12. The two official pages differ |
| CAPTCHA | User can let Claude try | Left to the user | Unchanged | A3 |
| File upload | Agent supplies paths from session files, 10 MB per call. Refuses files with credential names such as `.env` or `.pem`. Can also upload a screenshot | User picks one file, 10 GiB on Chrome 148+ | Unchanged | A6, A10 |
| Downloads | Needs approval | Same-origin download with Chrome grant | Unchanged | A2 |
| Record a demo | GIF with click marks, labels, progress bar and watermark | 24 frames of the visible tab | checked: background recording and export. Tested: newest 50 frames, up to 800 px, with action marks | A6, A10 |
| Console and network | Read console and network | Sanitised, on request, task tab in front | checked: also in the background | A1, A6 |
| Saved prompts and schedules | Skills. Older shortcuts run only in some classic panels, and the tools that started them from Claude Code and Desktop were removed. Schedules through Claude Desktop | Shortcuts and local schedules | Unchanged | A1, A13 |
| Permission modes | Manual, Auto (default, classifier), Skip | Review each interaction, Trusted sites, YOLO | Unchanged | A2 |
| Blocked sites | Adult and pirated content, plus admin lists | User and managed allow and block lists | Unchanged | A3, A5 |
| Stop | Stop in the chat or task | Toolbar, shortcut, `tab_stop` | Adds Stop on the page and honours Cancel on Chrome's bar. Tested in components, not with a physical click | C1 |

## What Companion does differently, and why

- **No model-side classifier.** Claude's Auto mode screens each action [A2]. Companion cannot do that inside an extension. It keeps hard refusals for protected fields and purchase controls, rechecks origin and document after every wait, and offers review. YOLO skips reviews, so it is closest to Skip.
- **Files stay in the user's hands.** Claude in Chrome lets the agent attach session files by path [A6, A10]. Companion keeps the toolbar picker. A prompt injection cannot choose a local file.
- **Page scripts are off by default.** A script can read anything on the page, including values that the readers withhold. The user has to turn it on.
- **Coordinates are CSS pixels, not image pixels.** The API toolsets use screenshot pixels and ask the caller to scale [A7, A8]. Companion's tools take CSS viewport pixels and each screenshot states how to convert. Agents need the conversion rule, which the skill gives.
- **A batch stops at the first doubt.** Both products batch actions [A10]. Companion ends a batch at the first error or uncertain result, reports which steps ran, and refuses references that an earlier step made stale.
- **Uncertain writes are never retried.** A timeout detaches the debugger so that late input cannot land.

## Notes for builders

- Chrome shows a warning bar in every window of the profile while an extension is attached with `debugger`. Cancel ends the session with reason `canceled_by_user` [C1]. Companion treats that as Stop.
- The debugger API offers a fixed list of protocol domains [C1].
- `scripting.executeScript` with `allFrames: true` reaches frames that host access covers [C2].
- A screenshot of up to 1,568 px on the long edge and about 1.15 megapixels suits every Claude model. Newer models accept up to 2,576 px [A7]. Inference: keeping Companion's images at or below 1,440 px wide is safe for Claude Code.
- A persistent page display should not animate `box-shadow`. High GPU and CPU use was reported for a pulsing border [G4], not confirmed by us.
- Codex reads MCP server instructions and asks that the first 512 characters stand alone [O4]. The default MCP tool timeout is 60 seconds [O4]. A review can wait up to 90 seconds in the bridge, so the default would cut it off. Companion's generated registration (`packages/companion/registration.py`) sets 120 seconds for `shared_chrome_tab` and 50 seconds for `codex_browser` and `chrome_companion`. A hand-written Codex entry without `tool_timeout_sec` gets the 60 second default.
- From Codex CLI 0.176 the initial skill list has names and locations without descriptions [O3].
- OpenAI's own browser extension asks per website host, keeps allow and block lists, asks before reading history and needs "Allow access to file URLs" for uploads [O1].

## Open questions

- Does Claude in Chrome read cross-origin frames or payment frames through `read_page`? Not documented.
- How does the current extension treat a JavaScript dialog raised by its own click? A6 only covers a dialog that already blocks.
- Do the hidden-window failures in G1 still occur on the current extension version?
- Does Companion's background capture work on a real desktop with occluded and minimised windows after the merge? Hidden and minimised windows passed on the merged build in Chrome for Testing. A personal Chrome profile, other Spaces and full-screen apps were not tried.
- Do Companion's page display and masking hold on sites with transforms, zoom or nested scrolling? Not tested here.

## Second reading of the official pages

Read again on 30 December 2026, for behaviour that Companion did not have. The first four rows were then built. They passed in a test Chrome, with the task tab hidden and with the window minimised.

| Official behaviour | Companion 0.15 | Source |
| --- | --- | --- |
| An action's result should report each tab it opened, and each download | Built: `openedTabs` reports a new tab in the same window. Pop-up windows and downloads are not reported | A8 |
| A desktop notification when a task finishes or needs the user | Built: `tab_stop` announces a finished chat task. Reviews, file choices and side panel tasks already notified. All need the notification permission | A1 |
| A batch can carry a fresh screenshot on its last result | Built: `finalScreenshot` on a batch and `screenshot` on `tab_computer` | A8 |
| Clearing a session closes its tab group. Exiting closes it only if every tab is an empty new tab | Built differently: `tab_stop` closes lookup pages only when asked with `closeTabs`, and keeps any page the user viewed or the task changed | A6 |
| Prefer references, use coordinates for canvas, video and cross-origin frames | Same guidance | A8 |
| Middle click, held keys, separate button down and up | No. The extension's own tool does not list them either | A8, A10 |
| Content and action classifiers | None | A3 |

## Further improvements

Ranked by value first, then effort. Effort is an estimate (small, medium, large).

| Rank | Idea | Value | Effort | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Done in 0.15.0: return a fresh screenshot with each coordinate action on request, to save a round trip | High | Small | A7 suggests attaching a screenshot after a batch |
| 2 | A foreground and minimised-window acceptance run on real Chrome, repeated per release | High | Medium | G1, G2, G3 report that such tools break here, not confirmed by us |
| 3 | Tabs done in 0.15.0. Dialogs were already reported. Downloads remain | High | Medium | A8 `browser_state` |
| 4 | Ref-based `scroll_to` and click for elements outside the viewport, and refs that stay valid until navigation | High | Medium | A8 asks for stable refs |
| 5 | Done in 0.15.0: an action batch that stops at the first error | Medium | Medium | A10 `browser_batch`, A7 |
| 6 | Done in 0.15.0: desktop notification when a task from a Codex or Claude Code chat finishes. Reviews and side panel tasks already notify | Medium | Small | A1 |
| 7 | `scale` option on screenshots to spend fewer tokens | Medium | Small | A10 |
| 8 | Scan page text and dialog text for instructions and flag them in results | Medium | Large | A3, A8 use classifiers |
| 9 | A plan approval step: sites and actions agreed once, then enforced | Medium | Large | A2 classic panel |
| 10 | Password manager hand-off for sign-in | Medium | Large | A1, A3 |
| 11 | Held keys and separate mouse down and up | Low | Small | A7, A8 |
| 12 | Done in 0.15.0: `closeTabs` on `tab_stop` closes lookup pages the task opened | Low | Small | G5, A6 |
