# Chrome Companion 0.6.0 verification

14 December 2026 · macOS · [Tested release source](https://github.com/Raoof128/Codex-Chrome/commit/22945aba6d759df1d9cb5b52f7e18015d90de43d)

[Upgrade and activation](../../README.md#upgrade-an-existing-installation) · [Tool reference](../../skills/codex-chrome-companion/references/shared-tab.md) · [Recovery](../../skills/codex-chrome-companion/references/recovery.md)

The shared reader now exposes 15 tools. Eight additions cover tool discovery, diagnosis, pane selection, scoped reads and scrolling, message rows, literal search and bounded waiting. The extension retains its existing permissions. The reader uses temporary references in the isolated extension world. A new share, new document, changed URL, replaced pane, changed identifying heading or expired reference requires fresh discovery. A website can reuse a pane without changing any observable identifier. Verify the intended conversation before interpreting a result.

## Measured results

| Check | Observed result |
| --- | --- |
| `make check` | 289 tests passed across 126 contracts, 12 fixtures, 77 Python runtime tests and 74 Node tests. Zero failures, errors, skips or cancellations. |
| `node tests/chat_reader_audit.mjs --strict` | All 17 synthetic scenarios passed in Chrome 158. The [previous audit](chat-reader-gap-audit-0.5.1.md) had 12 gaps. The strict audit runs separately from the 289 tests and is now part of `make check`. Two further runs returned identical results. |
| Split-pane scroll | The conversation moved 680 CSS pixels while the inbox remained at zero. The previous reader moved the inbox instead. |
| Reverse layout | The jump to the oldest row reached −1,600 CSS pixels. Another upward movement stayed there. |
| `node tests/shared_tab_smoke.mjs --reconnect` | A separate Chrome for Testing 159 profile exercised the eight new tools, both reviewed fills, one denied click, isolated tabs, Stop, browser restart and recovery. One run measured 341 ms to replace the standby host, 241 ms to restore the idle share and 45 ms for a page scroll and view. These are observations from a synthetic fixture. |
| Long entry | The real extension popup reviewed a bilingual multiline draft including Persian joining marks and emoji. The resulting textarea matched the draft exactly and subsequent reads omitted it. Separate reader and transport tests covered 32,000 UTF-16 units, oversize rejection and website limits changing during review. |
| `make host-smoke` | Codex CLI 0.177.4 and desktop-bundled host 0.177.1 discovered all 15 shared tools and nine disposable/launch tools. This check used direct host calls with zero model turns. The desktop GUI was outside the test. |
| Installation | Verified the 12 host and extension files against the build, the installed skill against the project copy and both Codex tool allowlists. The existing Chrome share was left running. Reload the extension after that share ends and start a fresh Codex chat. |

## Catalog comparison follow-up

After the initial build, checking `tab_capabilities` with all 15 names revealed that the SDK counted the array property and every name against an eight-element limit. The original call accepted only seven names. The shared server now reserves room for the property and up to 64 names, matching the input schema. A fresh local client supplied the complete catalog and received an empty `missingFromClient` array. [Comparison and boundary tests](../../tests/connection/shared_tab_mcp.test.mjs)

## Limits

The tests used synthetic conversations. No private X account was read or modified. [X explains](https://help.x.com/en/using-x/about-chat) how the recipient's device displays decrypted messages. Actual web layouts vary. This reader works on rendered text with a bounded traversal and visible text geometry. It cannot retrieve unloaded history, infer a missing sender, inspect closed shadow roots or reach into embedded documents. Text fields and drafts are excluded from observations. The pane reader uses hit testing and clipping, which cannot guarantee a pixel-perfect match to every transformed or overlapping site layout.

Scoped scrolling and waiting look for 220 ms without observed changes, with a default 1,500 ms deadline. Late changes can still arrive. A subsequent read may be necessary. The server reports the tools it advertises. A caller can pass the tools actually available to that client for comparison. An already running host may retain an earlier catalog.

Ordinary input fields and textareas support a single reviewed fill up to 32,000 UTF-16 units within the 128 KiB local framing limit. Shorter site limits apply. Rich-text editors remain outside the fill operation. A successful fill confirms the immediate field value before any later application processing. Check the result independently before sending.

## Sources checked for this build

- The [2026 MCP tools specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) and [Codex MCP documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) describe tool discovery and configuration.
- [Chrome extension updates](https://developer.chrome.com/docs/extensions/whats-new), [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) and [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) informed the one-tab design and independent local message bounds.
- The [W3C chat log example](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23), [negative scroll offsets](https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTop), [visibility limits](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility) and [DOM observation](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver/observe) informed pane detection, waits and scrolling.
- [HTML maxlength](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/maxlength), [textarea](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/textarea) and [input events](https://developer.mozilla.org/en-US/docs/Web/API/Element/input_event) informed text handling and review checks.
