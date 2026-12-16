# Reading loaded page text in Companion 0.9.0

16 December 2026 · [Usage](../../README.md#read-without-scrolling) · [Reader tests](../../tests/connection/text_reader.test.mjs) · [Benchmark](../../tests/text_reader_benchmark.mjs)

## What changed

The earlier shared `tab_text` could already read beyond the viewport. Its default response was 12,000 units and it stopped offering continuation past offset 100,000. The public `browser_read` offers ten 4,000-unit pages with controls. Those ordinary public reads still work.

The same extractor now serves `tab_text` and `browser_read` with `extract`. It follows rendered blocks in document order, joins inline text, handles open shadow roots and slots, and keeps repeated paragraphs. A literal search returns surrounding passages, including matches split by inline markup. A scoped conversation read uses a live pane reference and omits the page title. Missing or ambiguous main content produces an error.

## Measured result

A synthetic page contained 300 paragraphs, 19,389 UTF-16 units and 10,252 CSS pixels of body height. Both approaches recovered every paragraph. The viewport was 900 × 600. Measurements used headless Chrome 159.0.8154.59, one warm-up and seven measured runs on the same Mac.

| Reading method | Logical reader calls | Scrolls | Median local time |
| --- | ---: | ---: | ---: |
| Read once, then move down by 85% of a viewport through the bottom | 20 | 19 | 89.62 ms |
| Extract the main landmark | 1 | 0 | 3.57 ms |

Run `node tests/text_reader_benchmark.mjs` to reproduce. The timer covers browser evaluation and local Playwright calls. It excludes model thinking, MCP transport, extension wait timers and network loading. The baseline measures a scrolling workflow. Earlier versions also had a text-only path. Real sites and end-to-end task times will differ.

## End-to-end verification

The [test receipt](extractor-e2e-0.9.0.json) records the 16 December rerun. Chrome loaded the extension in temporary profiles following the [Chrome testing guide](https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing). The signed-in fixture used a local HTTPS shop with a test cookie. The automatic profile had its optional permissions provisioned for testing. The manual profile used code pairing.

| Run | Checked result |
| --- | --- |
| `make e2e` | Both sharing modes reconstructed exactly 177,045 UTF-16 units in eight chunks, including Persian, Chinese, a split emoji boundary and repeated rows. The first text payload alone was 71,997 UTF-8 bytes. Neither read scrolled. |
| [Extension and bridge](../../tests/extractor_e2e.mjs) | A literal query with punctuation found both results, including the match across inline markup. Changed snapshots, reused pane references after a thread change and a protected shadow root were rejected. Offscreen pane text stayed separate from the sidebar. |
| [Codex hosts](../../tests/hosts_smoke.py) | The terminal and desktop hosts both verified public article search and continuation through the browser MCP server. |
| `make extractor-model-smoke` | A fresh signed-in CLI turn searched a temporary profile for an identifier generated after 1,500 rows. It chose `tab_share`, `tab_text` and `tab_stop`. The identifier was absent from the prompt. The extracted passage and final answer both matched the fixture. |
| `make browser-smoke` | The public reader reconstructed [IANA reserved domains](https://www.iana.org/domains/reserved), matched the release selected through [Python.org](https://www.python.org/), and searched the [Python 3.13 built-in functions](https://docs.python.org/3.13/library/functions.html). All five matches for `strict=True` agreed with the four-chunk read of 76,745 units. The last match began at offset 73,359. |

The standalone benchmark rerun measured median local times of 3.29 ms for extraction and 82.01 ms for the viewport walk. The [tool inventory](tool-coverage-0.9.0.json) includes the two sharing modes separately. Live page lengths and result counts may change. The model and network runs are separate from the offline suite. The model run requires a signed-in Codex CLI and uses one turn. It exposes only the test browser and a limited tool selection. The regular Chrome profile was left running.

## Choosing an approach

- [Chrome scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) supports a packaged function in an isolated world. Companion uses its existing top-frame grants. It sends no page-supplied script to the browser. [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) carries the result through the existing bridge.
- [Rendered text](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/innerText) can include more than the intended scope. Traversing the tree lets the reader reject form values, drafts, hidden subtrees and protected fields. [Visibility checks](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility), [layout bounds](https://developer.mozilla.org/en-US/docs/Web/API/Range/getBoundingClientRect) and [assigned nodes](https://developer.mozilla.org/en-US/docs/Web/API/HTMLSlotElement/assignedNodes) help distinguish rendered content. They cannot prove that every character is unobstructed on screen.
- [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-reference) gives individual tool results a token budget. Each call returns up to 24,000 UTF-16 units. Use smaller chunks if the host clips output. A [SHA-256 digest](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest) checks repeated reads of the same result when the client echoes the snapshot. Each continuation rescans the document. The extractor keeps no page-text cache. Tool output can enter the conversation.
- [Mozilla Readability](https://github.com/mozilla/readability) is useful for article cleanup but can omit relevant lists and sidebars. [Chrome page capture](https://developer.chrome.com/docs/extensions/reference/api/pageCapture) packages the page and resources in MHTML. [WebMCP](https://developer.chrome.com/docs/ai/webmcp) depends on tools supplied by the site. The current reader needs no new dependency, archive, site integration or permission.

## Coverage limits

Only loaded text is in scope. A scan stops at 40,000 nodes or 500,000 raw UTF-16 units. An unfinished block at a safety limit can be omitted. Filters can suppress ordinary text that looks sensitive. Hidden form values, closed disclosures, embedded frames, closed shadow internals, canvas pixels and image text are outside this reader. Text is normalized for reading, so use the table tool for cell boundaries and the message tool for visible sender and time metadata.

[Virtualized lists](https://web.dev/articles/virtualize-long-lists-react-window) may replace earlier rows as the reader scrolls. A log, feed or list marker raises a warning. Sites can also load content without these markers. A missing match cannot prove absence from the entire history. If needed, scroll the selected pane, wait for it to settle and read that pane again. Never expand a private pane request to the full page. No test used a personal inbox or a live private account.
