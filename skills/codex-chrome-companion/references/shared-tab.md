# Signed-in workflows in v0.6.0

Use `shared_chrome_tab`. Chrome automatically connects to the native host without a manual port. Standby gives no access to a page. Each chat needs the user's choice of one regular HTTPS tab. Page text can reach the model. Use the narrowest read that answers the request.

## Tool reference

A question mark marks an optional argument. Use an empty object when there are no arguments. The arguments are object keys. A `region` identifies a pane and a `ref` identifies a control.

| Tool | Arguments | Result or next step |
| --- | --- | --- |
| `tab_capabilities` | `clientTools?` | Check the server version, supported tools and fill limit before sharing. Supply the actual bare tool names exposed to this client to compare them. |
| `tab_share` | None | Start pairing or reuse this chat's share. |
| `tab_status` | None | Check the current state without starting a new share. |
| `tab_stop` | None | End access or cancel a waiting code. Keep the tab open. |
| `tab_diagnose` | None | Get the running extension version, page counts and flags without page text. Discover fresh panes afterward. |
| `tab_regions` | None | List visible panes with temporary references, role, position and scrollability. |
| `tab_read_region` | `region` | Return visible text from one pane. |
| `tab_read_messages` | `region` | Read visible rows. Sender and time depend on explicit page markup. |
| `tab_find` | `region`, `query` | Match literal text across adjacent inline fragments within a visible row. |
| `tab_scroll_region` | `direction`, `pixels?`, `region` | Move one pane once and return its fresh rows. |
| `tab_wait` | `region`, `timeoutMs?` | Wait for a quiet interval, then check the returned rows and `pending`. Use 250 to 5,000 ms. The default is 1,500 ms. |
| `tab_read` | `query?` | Get a bounded page-wide view and fresh control references. This can include rendered content outside the viewport. |
| `tab_scroll` | `direction`, `pixels?` | After a page read, move the page or an automatically selected panel and get a viewport view. |
| `tab_click` | `ref` | Request one click on a matched control. Check the resulting page. |
| `tab_fill` | `ref`, `text` | Request one replacement of an ordinary text field. Review the complete draft in Chrome. |

## Follow the pairing state

- **waiting**. Show the eight-digit code in this chat, including leading zeroes. If this is the only waiting chat, the user can press **Command+Shift+Y** on the intended tab. This keeps idle pairing enabled and automatic link following off. Otherwise the user chooses **Share with chat** beside the matching code in the popup. Manual entry lasts five minutes.
- **paired**. Keep the original tab selected. Use `tab_regions` for a conversation or `tab_read` for page controls. With **Stay paired when I switch tabs**, return to the original idle tab and read again. Switching during an operation, closing the tab or leaving the origin ends access.
- **reconnecting**. Recheck `tab_status` during the five-second idle recovery window. Read again after recovery. Never replay an interrupted write automatically.
- **idle**. If the user still wants to connect, use `tab_share` for a fresh offer.

## Read a conversation

1. Match a pane by its role and `box`, ordered as left, top, width and height in CSS pixels. A log role is a hint. If multiple panes could match, clarify before reading private text.
2. Use the returned `region` for the selected pane. Preserve separate rows, including repeated replies. Leave uncertain authors and timestamps unknown. The site may group or recycle rows.
3. For a phrase the user expects to see, try a short literal query. Both search tools accept up to 80 printable UTF-16 units. A pane search covers visible rows only. The page filter searches a bounded portion of rendered text and controls.
4. For earlier history, scroll the same pane up once. Check movement and the returned rows. Reverse layouts can have negative positions. For all scroll tools use `up`, `down`, `left` or `right` with 1 to 10,000 whole CSS pixels or omit the distance for 85% of the viewport. Use `top` or `bottom` without a distance.
5. If content is pending, wait in that pane. A quiet interval of 220 ms can precede later updates. Stop at the requested result or when position and content both stop changing. Check [partial results](recovery.md#partial-results) before drawing conclusions.

Rediscover panes after two minutes of inactivity, navigation, a changed thread, session recovery, a new listing, diagnostics or a page-wide read or scroll. Check that the intended conversation is still selected. A site can reuse the same element for a different conversation.

## Review a change

Get a fresh control reference from `tab_read`. Confirm the label, context and requested action. For a basket, stop when the requested item and quantity are visible. The user can opt into following eligible same-origin links during this share. Reviewed clicks and fills require the user's decision in the popup. Respect a denial.

`tab_fill` supports ordinary text and search inputs and textareas. Send the entire draft once, up to **32,000 UTF-16 units** or the website's smaller limit. Use a textarea for paragraphs. Line endings are normalized before review. Text above 256 units has 75 seconds for review. Other reviewed actions have 45 seconds. Do not split a rejected draft into repeated replacements.

A fill checks the immediate field value. Later reads omit editable field contents. Verify any observable outcome before continuing. Ask for user verification if a draft cannot be confirmed otherwise. Sending is a separate action and requires explicit authorization. After an uncertain response, inspect the conversation before any retry.

Leave sign-in, credentials and payment to the user. Embedded frames, protected fields and rich-text editors are outside this workflow.
