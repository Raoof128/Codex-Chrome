# Why Codex can miss a visible X conversation

14 December 2026 · Companion 0.5.1 · commit `7945d36` · macOS · Chrome 158.0.8127.108

**Historical baseline.** [Version 0.6.0](companion-0.6.0.md) implements pane selection and the new reading tools. The current audit passes the 17 scenarios. To examine the original behavior, use the [0.5.1 reader](https://github.com/Raoof128/Codex-Chrome/tree/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab) with the [audit harness](../../tests/chat_reader_audit.mjs) in an isolated copy. The findings below describe the earlier implementation.

**Recommendation.** Give the shared reader a way to select one conversation pane, read what is actually visible inside it and scroll the same pane. Add explicit partial results and a tool availability check first. The existing transport can deliver a valid but incomplete view even when the extension is connected.

## Evidence and limits

The user could see messages in X. I did not open the account, request a PIN, inspect a previous chat transcript, read private messages or send anything. The exact X page layout, tool calls and response from that session remain unknown. X says recipient devices decrypt messages for display and supports Chat on the web. That explains why a person can read them. It does not establish how X renders them or which parts an extension can read. [X Chat](https://help.x.com/en/using-x/about-chat) · [X Direct Messages](https://help.x.com/en/using-x/direct-messages)

All 12 installed extension and host payload files matched the checkout. The two fresh MCP processes advertised nine public browser tools and seven shared-tab tools, including both scroll tools. The catalog offered to this audit chat exposed eight and six respectively, missing both scroll tools. This discrepancy is real, but its cause and its presence in the original session are unconfirmed. It affects navigation, while `tab_read` remains available. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [MCP tool discovery](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)

The [disposable session](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/spikes/connection/automatic_session.mjs#L203) runs in a separate profile with JavaScript disabled. Opening regular Chrome only dispatches a launch. A signed-in chat needs the selected tab shared with the specific Codex conversation. The [worker](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/worker.mjs#L143) uses the isolated world of frame 0 and checks the origin and document. Chrome's [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting) and [content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) explain the access model. A connected standby host alone has no read access.

## Repeatable results

Run these from the installed checkout. The [manual audit](../../tests/chat_reader_audit.mjs) uses the actual page and scroll functions against synthetic HTML in a fresh, headless Chrome. All page requests are intercepted. It tests the reader separately from toolbar permissions and native messaging. A printed gap records a capability limit. Fixture and safety assertion failures exit with an error.

```sh
node tests/chat_reader_audit.mjs
node --test --test-concurrency=1 tests/connection/shared_extension.test.mjs tests/connection/shared_extension_worker.test.mjs tests/connection/shared_tab_mcp.test.mjs
```

Three runs returned identical observations, with 12 gaps and five working cases per run. The separate existing suite passed 30 tests with zero failures, skips or cancellations. These results cover the selected tests only.

| # | Reproduction | Observation on 0.5.1 |
| --- | --- | --- |
| 1 | Inbox before a visibly open conversation | Inbox previews used all 4,000 characters. The actual thread was missing. |
| 2 | Search for three words with the middle word bold | The unfiltered read contained the phrase. The literal query missed it because it spans nodes. |
| 3 | Single long message | Only 500 characters returned with `truncated: false`. |
| 4 | Ordinary message containing “footpath” | The sensitive-word check matched the letters “otp” inside the word and dropped the text. |
| 5 | Two message rows versus one with identical combined wording | Both reads were indistinguishable. Sender and message boundaries cannot be inferred reliably. |
| 6 | Preformatted message body | The reader excluded the entire preformatted block. |
| 7 | Text in an open shadow root | It was on screen but outside the reader's light DOM walk. |
| 8 | Visible row after 18,010 empty elements | Even an exact query missed the row after the 18,000-node walk limit. Truncation was flagged. |
| 9 | Inbox covering 60% of the window and conversation on the right | Down moved the inbox 680 px and the thread 0 px. |
| 10 | Reverse-column chat | Top stayed at 0. Up reached −680 and still reported the top despite older rows remaining. |
| 11 | Row clipped by a short overflow panel | The viewport response included a row outside the panel's visible rectangle. This can expose unrelated text. |
| 12 | Message rendered 180 ms after a scroll event | The simulated 32 ms follow-up missed it. A fresh read after rendering found it. |

The five working cases were ordinary English and Persian text with drafts excluded, a short query recovering the conversation in case 1, embedded frame isolation, a fresh read recovering case 12 and protected-field refusal. Cases 6 and 7 concern intentionally unsupported surfaces. Case 12 models slow rendering, without making a timing claim about X.

Relevant code includes the [text and field filters](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/page.mjs#L19), [bounded traversal and flattening](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/page.mjs#L171), [viewport rectangles](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/page.mjs#L34), [scroll target and coordinates](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/scroll.mjs#L18), [post-scroll delay](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/extension/shared-tab/worker.mjs#L214) and [MCP input schema](https://github.com/Raoof128/Codex-Chrome/blob/7945d36a6d49ebd6e032412fbb50a540a8733798/spikes/connection/shared_tab_mcp.mjs#L182).

## Upgrade order and acceptance criteria

### 1. Make incomplete results explicit

- Have the skill check for `tab_read` and `tab_scroll` in the tools available to this chat. Include server version and supported operations in `tab_status`. Compare the client catalog with the server before suggesting another installation. Reconnect the MCP client or start a new chat if the client lacks an installed tool. A new chat needs its own share.
- Return bounded reason codes for node, character, per-fragment and output limits, loading, exclusions and unsupported surfaces. Keep diagnostic output to counts, timing, scope and flags. Do not log private text, identifiers, search strings or page titles.
- A partial view with no matches should say “I couldn’t find it in the portion I could read.” A protected page should retain its refusal. Test every limit independently, including the 8,192-character per-node search window and 40 KiB response budget.

### 2. Select and isolate the conversation

- Offer an optional conversation view in `tab_read`. Discover visible regions by their layout, scrollability and semantics. Treat `role="log"` as a hint. If ambiguous, let the user select a panel through the toolbar. Give each candidate an opaque, short-lived reference. Bind it to the active share, document and element. Invalidate it on replacement, navigation or a thread switch. Pass the same reference to `tab_scroll`.
- Before returning text, intersect line rectangles with the viewport and every clipping ancestor. Exclude covered content and unrelated sidebar previews. Keep protected-field checks independent of the selected region. An ambiguous or stale target should stop the action.
- Pass when the right pane moves while the left stays fixed, the clipped row is absent, and visible messages still appear after a large inbox. Preserve the existing origin, approval and Stop behavior. [W3C chat log example, updated June 2026](https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA23) · [MDN visibility limits](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility) · [intersection rectangles](https://developer.mozilla.org/en-US/docs/Web/API/IntersectionObserverEntry/intersectionRect)

### 3. Read messages as rows and handle slow history

- Preserve separate rows. Include sender, time and reply attribution only when visibly supported. Keep uncertain fields unknown. Match normalized text across adjacent spans in the same row without joining unrelated messages. Test Persian, mixed right-to-left text, emoji and repeated identical replies. Review benign filter matches with redaction regression tests before changing sensitive-word rules.
- Support negative scroll offsets and compare actual row changes as well as coordinates. Wait only for the selected panel to settle, with a deadline and a pending result when loading continues. Recheck share identity before returning. Never repeat a movement or a write automatically. Avoid claiming full history when an app only mounts a moving window of rows.
- Pass when older messages scroll correctly in both layouts, the delayed row appears or is flagged pending, and two distinct messages survive a repeated-text search. [Negative scroll offsets](https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTop) · [Virtualized lists](https://web.dev/articles/virtualize-long-lists-react-window) · [Scoped DOM observation](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver/observe)

### 4. Expand coverage only where needed

Evaluate read-only support for visible preformatted text and open shadow roots with the same protection checks and shared budgets. Keep embedded documents, closed roots, drafts, credential fields and unrendered data outside the default reader. Avoid blanket permissions and automatic screenshots of private inboxes. The [2026 Chrome extension updates](https://developer.chrome.com/docs/extensions/whats-new) and [WebMCP](https://developer.chrome.com/docs/ai/webmcp) offer future integration options. WebMCP relies on site-provided tools. No first-party X chat-reading tool was established in this review. [Shadow root access](https://developer.mozilla.org/en-US/docs/Web/API/Element/shadowRoot)

## Verify on X with minimal disclosure

Use a consenting test conversation containing a unique, harmless phrase. Keep the intended thread open and unlocked in Chrome. Share it in a fresh Codex chat using the matching code, or Command+Shift+Y if only that chat is waiting. Ask for a read-only check of one distinctive word already visible, then compare a normal read and a short filtered read. Keep only the tool names, success flags, match counts, timing and whether the correct pane moved. Stop sharing afterward. If X asks for a PIN, leave it to the user. Do not reset it for this test.

A filtered hit after an unfiltered miss supports a budget or ordering issue. A hit after waiting supports late rendering. A scroll that moves only the inbox supports a targeting issue. A persistent miss needs a scoped layout check before attributing it to a particular X implementation.
