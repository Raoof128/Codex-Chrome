# Signed-in workflows

Chrome connects to the local native host automatically without a manual port. Standby gives no access to a page. Each chat needs the user's selection of one tab.

## Follow the state returned by `tab_share` or `tab_status`

- **waiting** — Preserve leading zeroes in the code. Let the user choose the intended HTTPS tab. With just this chat waiting, **Command+Shift+Y** shares it with idle pairing enabled and automatic link following off. Otherwise the user selects **Share with chat** beside the matching code in the toolbar popup. Manual entry is available for five minutes. Wait for the user's selection.
- **paired** — Keep the original tab selected. Use `tab_regions({})` for conversations or `tab_read({})` for ordinary pages and controls. With **Stay paired when I switch tabs**, return to the original idle tab and read again. Switching during an operation, closing the tab or leaving the origin ends access.
- **reconnecting** — Check `tab_status({})` again during the brief recovery window. Read again after recovery. Never replay an interrupted write automatically.
- **idle** — If the user still wants access, call `tab_share({})` for a new offer.

Use `tab_stop({})` when asked to stop, including to cancel an unused code.

## Read a chat pane

1. Find the appropriate `region` in `tab_regions`. The box is left, top, width and height in CSS pixels. A log is a hint. Use the requested position and context to identify the conversation. If multiple panes are plausible, clarify the intended one before reading private text.
2. Use `tab_read_messages({region})` for visible rows or `tab_read_region({region})` for text. Preserve repeated rows. Sender, time and grouping depend on visible markup. Leave unknown attribution unknown.
3. Use `tab_find({region,query})` for a literal search in visible rows. For more history call `tab_scroll_region({region,direction:"up"})` on the intended scrollable pane. Inspect movement and the new rows. Stop at the requested result or when both position and content stop changing.
4. When content is pending use `tab_wait({region})` for a bounded wait. The deadline defaults to 1,500 ms. Check `pending`, `truncated` and `reasons` before interpreting an empty result. Report exactly what was visible. A partial match or empty view cannot establish complete history.
5. A new page read, diagnosis, another pane listing, a changed document or two minutes of inactivity can invalidate references. Rediscover before continuing. Get fresh controls from `tab_read` before a click or fill.

## Find, act and check

1. For a long page, filter with `tab_read({"query":"Add to Cart"})` or a product name. Use up to 80 printable characters as a literal query. To move the viewport after reading, use `tab_scroll({"direction":"down"})`. Each view has fresh references.
2. Match the label and context to the requested item, variant and quantity. Use `tab_click` with its `ref` or `tab_fill` with a field's `ref` and ordinary `text` up to 32,000 UTF-16 units. Use a textarea for multiline drafts and respect the website's shorter limit. Submit one complete draft for review. Never split a rejected fill into repeated replacements. The user reviews long drafts above 256 units within 75 seconds and other actions within 45 seconds. A fill does not send a message. They may opt into following eligible same-site links for this share. Respect a denial.
3. Read again to check the result. For a basket, stop when the correct line and quantity are visible. For an explicitly requested message, distinguish a posted message from a draft and avoid a duplicate after an uncertain result. Report site errors accurately.

Page text may reach the model. Keep reads focused. Let the user handle sign-in, credentials and payment. Embedded frames and rich-text editors can be unavailable. If the user chooses another control method, keep its own permission flow and identify which method completed the action.
