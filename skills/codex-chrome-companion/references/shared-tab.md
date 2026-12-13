# Signed-in workflows

Chrome connects to the local native host automatically without a manual port. Standby gives no access to a page. Each chat needs the user's selection of one tab.

## Follow the state returned by `tab_share` or `tab_status`

- **waiting** — Preserve leading zeroes in the code. Let the user choose the intended HTTPS tab. With just this chat waiting, **Command+Shift+Y** shares it with idle pairing enabled and automatic link following off. Otherwise the user selects **Share with chat** beside the matching code in the toolbar popup. Manual entry is available for five minutes. Wait for the user's selection.
- **paired** — Keep the original tab selected and call `tab_read({})`. With **Stay paired when I switch tabs**, return to the original idle tab and read again. Switching during an operation, closing the tab or leaving the origin ends access.
- **reconnecting** — Check `tab_status({})` again during the brief recovery window. Read again after recovery. Never replay an interrupted write automatically.
- **idle** — If the user still wants access, call `tab_share({})` for a new offer.

Use `tab_stop({})` when asked to stop, including to cancel an unused code.

## Find, act and check

1. For a long page, filter with `tab_read({"query":"Add to Cart"})` or a product name. Use up to 80 printable characters as a literal query. To move the viewport after reading, use `tab_scroll({"direction":"down"})`. Each view has fresh references.
2. Match the label and context to the requested item, variant and quantity. Use `tab_click` with its `ref` or `tab_fill` with a field's `ref` and ordinary `text` up to 256 printable characters. The user reviews button clicks and text entry in the popup within 45 seconds. They may opt into following eligible same-site links for this share. Respect a denial.
3. Read again to check the result. For a basket, stop when the correct line and quantity are visible. For an explicitly requested message, distinguish a posted message from a draft and avoid a duplicate after an uncertain result. Report site errors accurately.

Page text may reach the model. Keep reads focused. Let the user handle sign-in, credentials and payment. Embedded frames and rich-text editors can be unavailable. If the user chooses another control method, keep its own permission flow and identify which method completed the action.
