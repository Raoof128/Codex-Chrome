# Companion 0.14.0 agent audit

30 December 2026 · Australia/Sydney · Local development build

Forty agents reviewed separate parts of Companion, its integration with Codex and Claude Code, and the published browser workflows. The review combined source inspection, MCP discovery, synthetic browser tests and primary documentation. The [test record](README.md#30-december-2026--v0140-agent-cursor) separates local results from earlier release evidence.

## What changed

- The focused page now shows an independent cursor. A hand indicates a hover or drag. A text cursor marks entry. A ring marks each click and an arrow shows scroll direction. The panel reports the current activity, including reading, finding controls and waiting for review. Neither display records a history of target names or typed values.
- **Show agent cursor** is on by default. Turning it off in **Access** immediately retires the shared-page visual. The panel still reports activity. For a background task, the panel is the place to look.
- Two races affected user control. A concurrent settings change could lose a pause. A shortcut could start after the originating session stopped or its tab reloaded during lookup. Regression tests reproduced both problems. Policy writes now run in order. The shortcut checks its owner and document again before launching.
- The [operator examples](../../skills/codex-chrome-companion/references/shared-tab.md#tool-search-and-inspection-examples) cover tool discovery, content search, control lookup and read-only JavaScript in Codex and Claude Code.

## Comparisons that informed the design

[OpenAI describes Codex working with its own cursor on Mac](https://openai.com/index/codex-for-almost-everything/). Companion implements a browser-local version with its own artwork, green accents and a short action label. It does not take over the system pointer.

[Anthropic's computer use API](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool) specifies actions such as movement, clicks and drags. The [reference executor](https://github.com/anthropics/claude-quickstarts/blob/main/computer-use-demo/computer_use_demo/tools/computer.py) implements desktop actions. Companion animates the point approved by its existing page checks. It adds no second input event and never waits for a visual transition before dispatching.

[Claude in Chrome](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome) and [Claude Code with Chrome](https://code.claude.com/docs/en/chrome) document a side panel, browser actions and debugging. The [permissions guide](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) informed the review of user control. Companion keeps its own approval rules. Claude Code can use Companion's MCP tools. The extension chat still launches the local Codex CLI. The review did not drive Anthropic's own extension or submit a live prompt to a Claude model.

Anthropic's [tool search guide](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) and [embeddings cookbook](https://platform.claude.com/cookbook/tool-use-tool-search-with-embeddings) describe discovering tools on demand. Companion has a small, named catalogue. Exact server and tool names work here without uploading page text to a search service. A page search is a separate request after selection.

Chrome documents [isolated content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) and [script targeting by document](https://developer.chrome.com/docs/extensions/reference/api/scripting). The isolated world protects the renderer's JavaScript state. The display host shares the DOM with the website and can be observed or removed by it. The cursor is never evidence of site acceptance or permission.

## Findings by reviewer

| Agent | Area | Finding or decision |
| --- | --- | --- |
| 01 | Click geometry | Use the verified contact point after scrolling. An immediate navigation can interrupt the cue. |
| 02 | Gestures | Keep precise coordinates, drag endpoints and repeated presses. Add no pointer events for animation. |
| 03 | Form entry | Cover ordinary fields, editors and selections. Preserve post-input checks and existing receipts. |
| 04 | Extraction | Keep the closed shadow tree outside the body. Clear it before selector inspection. |
| 05 | Lifetime | Remove feedback on stop, pause, manual disconnect and ownership changes. |
| 06 | Extension injection | Load a fixed packaged file in the isolated top document. Recheck the task after loading. |
| 07 | Background tabs | Suppress drawing when hidden or unfocused. Never replay a hidden action on return. |
| 08 | Capture | Remove the host before screenshot checks, allow a bounded paint and suppress new cues while recording. |
| 09 | Privacy | Use fixed words and viewport geometry. No field value, selector, file name or page text is needed. |
| 10 | Scroll | Check actual displacement, including reverse panes and clamped endpoints. |
| 11 | JavaScript | Preserve six inspection forms. Reject arbitrary source, storage calls and field value reads. |
| 12 | Deep search | Reproduced a button missed after the 18,000-node traversal limit. Targeted searches get a bounded second pass with truncation reasons. |
| 13 | Pause and Apply | Serialize policy edits and preserve a pending pause through storage events and failed writes. |
| 14 | Claude Code | Check both MCP registrations, exact deferred tool names and the two server patterns in the skill. |
| 15 | Disposable browsing | Keep site JavaScript disabled. Use an isolated renderer and a controller timer in this separate profile. |
| 16 | Panel | Show one brief action label and a review prompt. Keep cursor visibility independent of access policy. |
| 17 | Worker | Accept preference writes from the extension panel only. Keep commands out of activity state. |
| 18 | Concurrent sessions | Pin cleanup to the originating tab, document and gesture token. Stale dismissal must leave newer work alone. |
| 19 | Distribution | Include the renderer in the 23-file extension. Validate the previous inventory before upgrading. |
| 20 | Chrome integration | Check real MCP click counts, sibling isolation and immediate teardown in a temporary profile. |
| 21 | Claude in Chrome | Use the existing panel as the activity display. Keep unrelated tabs untouched. |
| 22 | Claude Code browser workflow | Keep the native Claude connector separate from Companion and respect an explicit connector choice. |
| 23 | Computer use | Map gestures to visual feedback without adding desktop control. |
| 24 | Tool search | Distinguish deferred tool lookup, matching a control and searching loaded text. |
| 25 | Trust | Retain exact origins, blocked sites, local file selection, review and stop controls. |
| 26 | Codex cursor | Use independent artwork, short movement, a press and a fade. No operating-system cursor changes. |
| 27 | Chrome API | No new manifest grants or downloaded code. The target document owns the visual. |
| 28 | Motion | Retarget from the painted point. A short gap can reuse the last landing position within eight seconds. |
| 29 | Accessibility | Use a static cue for reduced motion and forced colours. Keep the overlay inert and the panel label accessible. |
| 30 | Viewport | Work in CSS pixels. Position the label away from the nearest edge. Physical multi-display zoom remains unverified. |
| 31 | Performance | Limit each document to one visible host. Avoid redundant bounding-box reads on ordinary control lists. |
| 32 | Uploads | Keep file choice with the user. An attachment cue confirms neither submission nor server acceptance. |
| 33 | Batches and shortcuts | Preserve ordered batches. Recheck a reviewed shortcut at the last synchronous step before native dispatch. |
| 34 | Native surfaces | Keep the native protocol and synthetic fixture controller separate from page rendering. |
| 35 | Earlier comparisons | Historical comparison reports describe earlier builds. Use current server catalogues for tool availability. |
| 36 | Review modes | Show when a task uses YOLO over a saved Trusted sites policy. Review each interaction takes precedence. |
| 37 | Discovery | Check all 47 shared-tab and nine public-browser tool names and the guide argument tables. |
| 38 | Lifecycle | Clear on resize, page exit and focus loss. Suppress cues in fullscreen and over modal dialogs. |
| 39 | Rendered behaviour | Exercise animation endpoints, reduced motion, screenshot pixels, hit testing and cancellation in a browser. |
| 40 | Action outcomes | Keep review, dispatch and website success distinct. Never repeat a change because a cue was absent. |

## Reproduce the critical path

With [dependencies installed](../../README.md#install), run these checks from the checkout.

```sh
node tests/shared_tab_smoke.mjs --cursor
node --test --test-concurrency=1 tests/connection/cursor.test.mjs \
  tests/connection/companion_ui.test.mjs tests/connection/shared_extension_worker.test.mjs \
  tests/connection/workflows.test.mjs tests/connection/skill_catalog.test.mjs \
  tests/connection/field_visibility.test.mjs
```

The first check uses a temporary Chrome for Testing profile, the extension, a temporary native host and an HTTPS fixture. The tests sample the closed shadow tree using fixture-only instrumentation. The shipped renderer exposes no test controls. For the wider desktop checks see [Verification](../../README.md#verification).
