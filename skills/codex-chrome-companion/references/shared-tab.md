# Signed-in workflows in v0.7.2

Use `shared_chrome_tab` only when the user asks for work in regular Chrome. A standby connection alone exposes no pages. After the user selects **Enable automatic access** and accepts Chrome’s one-time HTTPS and group request, use the following routes.

- For the current tab start with `tab_share`. For an existing named tab use `tab_list` with its exact origin, then `tab_select`. For a new tab use `tab_open`. If the intended page is ambiguous, clarify before reading private content. Verify the resulting origin even after redirects.
- For multiple profiles use `tab_browsers`, match the ID shown in the intended panel’s **Access** section and call `tab_select_browser` first. IDs change on restart. Never choose arbitrarily. After a switch discard the old references. If the first request used an old reference, the selected profile is retained. Call `tab_list` with the requested origin, then `tab_select` with a fresh result.
- Keep the same chat and session for follow-ups. A tab may belong to another chat. Pages and diagnostic data can reach the model. Use the narrowest read that answers the request. Never put secrets in URLs, queries or logs.
- Use `manual:true` on a fresh `tab_share` to pair just one tab. Manual pairing also works when automatic access is off. Only show a pairing code if returned.
- `tab_stop` ends this chat’s session. **Command+Shift+U** or the panel’s **Stop all** ends current work. **Pause and stop all** blocks new work until resumed, even when site settings have unsaved changes. The toolbar can turn off automatic access and revoke its grant. Access settings can block or limit exact origins.

## Tool reference

A question mark marks an optional argument. Use an empty object when there are no arguments. The arguments are object keys. A `region` identifies a pane and a `ref` identifies a control.

| Tool | Arguments | Result or next step |
| --- | --- | --- |
| `tab_capabilities` | `clientTools?` | Check the server version, supported tools and fill limit before sharing. Supply the actual bare tool names exposed to this client to compare them. |
| `tab_share` | `manual?` | Select the active HTTPS tab or continue the current session. Use manual pairing only when needed. |
| `tab_browsers` | None | List temporary connection IDs without reading pages. |
| `tab_select_browser` | `browser` | Choose a connected profile by ID. Refresh tab references. |
| `tab_switch_browser` | None | Switch to the only other connected profile. Call `tab_list` again before using a tab reference. |
| `tab_list` | `origin?` | List up to 100 regular HTTPS tabs. An exact origin such as `https://example.org` adds titles. |
| `tab_select` | `tab` | Focus a tab from the latest list. References expire after two minutes or a URL change. |
| `tab_open` | `url` | Open an HTTPS tab in this chat’s Codex group. |
| `tab_group` | None | Add the selected tab to this group. This grants no permission to close it. |
| `tab_group_read` | `query?` | Read summaries of up to eight group members without switching tabs. Check `truncated`. |
| `tab_close` | None | Close a requested, unpinned tab created in this chat and still in the group. |
| `tab_navigate` | `url` | Go to a requested HTTPS address in the selected tab. |
| `tab_back` | None | After reading, visit the previous accessible same-origin history entry. |
| `tab_forward` | None | After reading, visit the next accessible same-origin entry. |
| `tab_reload` | None | Refresh the selected tab. Avoid unsaved work and form resubmission. |
| `tab_resize` | `width`, `height` | Request a window size in pixels from 360 × 320 to 3840 × 2160. |
| `tab_page` | `depth?`, `limit?` | Get structure, roles and control rectangles in CSS pixels. Depth 1–12, limit 10–300. |
| `tab_text` | `offset?`, `limit?` | Read up to 24,000 units of rendered text. Continue with `nextOffset` if present. |
| `tab_locate` | `query` | Find controls by words in their label and context. |
| `tab_tables` | None | Read bounded HTML table rows and check truncation. |
| `tab_performance` | None | Read timing and resource counts. |
| `tab_select_option` | `ref`, `option` | Select an enabled, unique option by visible label. |
| `tab_computer` | `ref`, `action`, `x?`, `y?`, `to?`, `key?`, `shift?`, `repeat?` | Review a pointer or key action on a visible control. See below. |
| `tab_screenshot` | `x?`, `y?`, `width?`, `height?`, `save?` | Review a JPEG of the viewport or supply all four CSS crop coordinates. Use `save:true` for Save As. |
| `tab_gif` | `action` | `start`, `stop`, `export` or `clear` a short reviewed recording. Export opens Save As. |
| `tab_upload` | `ref`, `imagesOnly?` | Ask the user to choose one file up to 10 MiB in the toolbar. A site may upload immediately. |
| `tab_download` | `ref` | Request a reviewed same-origin file download. Verify the save separately. |
| `tab_debug` | `action` | After reading the selected page use `start`. End with `stop` or **Stop debugger** in Chrome. |
| `tab_console` | `query?`, `limit?`, `errors?`, `clear?` | Inspect filtered console entries from this document’s main context. |
| `tab_network` | `query?`, `limit?`, `clear?` | Inspect same-origin response metadata. No cookies, headers, query strings or bodies. |
| `tab_javascript` | `expression` | Request a supported read-only document or layout expression. |
| `tab_shortcuts` | None | List names, IDs and schedule flags for saved prompts. |
| `tab_shortcut_run` | `shortcut` | Review a saved prompt by ID. The panel takes over the selected tab in a new conversation. Check the result there. |
| `tab_batch` | `actions` | Run up to six observations and short waits in order. Stop on error and use only fresh references. |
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

## Interaction and diagnosis

For `tab_computer` choose `left_click`, `right_click`, `hover`, `scroll_to`, `double_click`, `triple_click`, `drag` with a second `ref` as `to`, or `key`. Multiple clicks are limited to ordinary text controls. Optional viewport `x` and `y` must land inside the same visible control for pointer input. Keys include arrows, Enter, Escape, Tab, Home, End, PageUp, PageDown and Space. Shift is optional. Only navigation keys support repetition up to ten. Synthetic events can be ignored by the site. Inspect the outcome. Use `tab_fill` for text and `tab_scroll` for movement.

Debug only at the user’s request. Stay on the selected tab. Switch away or stop to discard records. The last 100 console and network entries are kept separately. `clear:true` empties that buffer after reading. Filtering cannot guarantee removal of private data. Read-only expressions include `document.title`, `location.origin`, `innerWidth`, `innerHeight`, `document.querySelectorAll("button").length` and `document.querySelector("main").getBoundingClientRect()` with simple selectors.

A batch action has an `op` from `read`, `diagnose`, `regions`, `tables`, `performance`, `page`, `text`, `locate`, `console`, `network`, `status` or `wait`. Use a `query` for locate or a supported optional filter. Batch waits take `durationMs` from 50 to 3,000. For pane readiness use `tab_wait` separately.

Use a fresh `tab_read` before requesting a screenshot or GIF. Open the toolbar to review capture. Expect up to 24 frames on one document. A visible embedded frame, filled field or protected page can prevent capture. Only save, attach, export or start a shortcut on the user’s instructions.

## Follow the pairing state

- **connected**. An automatic profile is available. Use `tab_share`, `tab_list` then `tab_select`, or `tab_open` to choose the intended tab.

- **waiting**. Show the eight-digit code in this chat, including leading zeroes. If this is the only waiting chat, the user can press **Command+Shift+Y** on the intended tab. This keeps idle pairing enabled and automatic link following off. Otherwise the user chooses **Share with chat** beside the matching code in the popup. Manual entry lasts five minutes.
- **paired**. Keep the selected tab in front while acting. Automatic mode can switch using fresh tab references. Use `tab_regions` for a conversation or `tab_read` for page controls. With **Stay paired when I switch tabs**, return to the original idle tab and read again. Switching during an operation, closing the tab or leaving the origin ends access.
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

Get a fresh control reference from `tab_read`. Confirm the label, context and requested action. For a basket, stop when the requested item and quantity are visible. Automatic mode follows simple same-origin links by default. Manual mode offers an opt-in. Trusted sites can also allow ordinary fills, selections and disclosures. Use only the user’s requested actions. Reviewed clicks and fills require the user's decision in the popup. The countdown shows how long the user has to review. Respect a denial or expiry.

`tab_fill` supports ordinary text and search inputs and textareas. Send the entire draft once, up to **32,000 UTF-16 units** or the website's smaller limit. Use a textarea for paragraphs. Line endings are normalized before review. Text above 256 units has 75 seconds for review. Other reviewed actions have 45 seconds. Do not split a rejected draft into repeated replacements.

A fill checks the immediate field value. Later reads omit editable field contents. Verify any observable outcome before continuing. Ask for user verification if a draft cannot be confirmed otherwise. Sending is a separate action and requires explicit authorization. After an uncertain response, inspect the conversation before any retry.

Leave sign-in, credentials and payment to the user. Embedded frames, protected fields and rich-text editors are outside this workflow.
