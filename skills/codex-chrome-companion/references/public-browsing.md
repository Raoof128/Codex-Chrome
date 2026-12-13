# Public browsing

The first `browser_open` starts a visible, disposable Chrome profile. Keep using the same MCP connection. Regular Chrome has its own profile and requires a separate share for page access.

| Tool | Use |
| --- | --- |
| `browser_open` | Pass the requested public HTTPS address as `url`. Omit it for the start page. |
| `browser_read` | Read document text. Start with offset 0 and use the returned `nextOffset` for more text. This leaves the viewport in place. |
| `browser_scroll` | Move the viewport. For example, call `browser_scroll({"direction":"bottom"})` to inspect the footer. |
| `browser_follow` | Pass a link's current `ref` and check the resulting destination and title. |
| `browser_click` | Use a control's `ref` to toggle a supported HTML disclosure. |
| `browser_search` | Supply a search form's `ref` and a `query` of up to 200 characters to submit a plain GET search. |
| `browser_back` | Get a fresh view of the preceding page. |
| `browser_close` | Release the disposable window when requested or when an expressly temporary workflow ends. |

The disposable reader disables website JavaScript. An empty view on a script-heavy site leaves its actual contents uncertain. When the task needs the user's existing session, use [a shared tab](shared-tab.md).
