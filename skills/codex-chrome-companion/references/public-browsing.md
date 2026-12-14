# Browser tools in v0.7.2

Use the `codex_browser` server. The first `browser_open` starts a visible disposable profile. Keep the same connection for follow-ups. Only `browser_open_main` targets the user's regular Chrome. For page access there, follow [signed-in workflows](shared-tab.md).

A question mark marks an optional argument. Use an empty object when there are no arguments.

| Tool | Arguments | Result or next step |
| --- | --- | --- |
| `browser_open` | `url?` | Open a public HTTPS page or the built-in start page. |
| `browser_open_main` | `url?` | On an explicit request, foreground regular Chrome. Supply a destination only when requested. The user reviews the Mac dialog within 30 seconds. A receipt confirms dispatch. |
| `browser_read` | `offset?` | Read a page of text without moving the viewport. Start at 0 and follow the returned `nextOffset` while present. Offsets range from 0 to 9. |
| `browser_scroll` | `direction`, `pixels?` | Move the viewport and get fresh references. For example, `{"direction":"bottom"}` jumps to the footer. |
| `browser_follow` | `ref` | Use a current link reference. Verify the resulting destination and title. |
| `browser_click` | `ref` | Toggle a supported HTML disclosure using its control reference. |
| `browser_search` | `ref`, `query` | Use a search form reference with a nonblank query up to 200 UTF-16 units. This submits a plain GET search. |
| `browser_back` | None | Return to the preceding page and use the fresh view. |
| `browser_close` | None | Release the disposable window when requested or when an explicitly temporary task ends. |

For `up`, `down`, `left` or `right`, specify 1 to 10,000 whole CSS pixels or omit the distance for 85% of the viewport. Omit `pixels` with `top` and `bottom`. Read the returned `scroll` object before moving again.

Website JavaScript is disabled in the disposable profile. An empty view on a script-heavy site leaves its contents uncertain. Do not infer anything about the user's account from a disposable profile.

## Regular Chrome confirmation

An interactive Codex session may ask for tool approval before macOS shows **Allow once**. In a noninteractive CLI session the request can stop at that first step. Explain which step blocked the launch. Leave both decisions to the user. A cancelled or expired prompt ends that request. For an explicitly requested launcher check, `make main-chrome-smoke` in the Companion checkout calls the installed CLI host without a URL and checks which process came forward.
