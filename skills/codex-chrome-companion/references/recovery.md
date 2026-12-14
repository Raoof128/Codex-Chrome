# Recovery and capability limits

- **Conversation tools unavailable.** Discover the tools in this chat. When available, use `tab_capabilities` with the actual bare `tab_*` names as `clientTools`. It reports server support. After sharing, `tab_diagnose` checks the running extension version and page limits without returning page text. Run it before requesting fresh regions. With an older server prefer a short literal `tab_read` filter. Avoid reloading an active share without approval.
- **Missing server or scroll tool.** Discover `codex_browser` and `shared_chrome_tab` in the current host. Check `codex mcp get codex_browser` and `codex mcp get shared_chrome_tab` in the intended working directory. Registration can be project-specific. For a project upgrade, run `./companion register` from the installed checkout. Start a new chat to load a changed tool list.
- **Native host unavailable.** Chrome retries automatically. If the problem persists after an update, check the launcher path in the registration and run `./companion shared-tab-setup` from that checkout. Finish any active share before using **Reload** on the extension card at `chrome://extensions`. A reload disconnects that chat. The shortcut can be reassigned at `chrome://extensions/shortcuts`.
- **Interrupted share.** Check `tab_status` in the original chat. Allow up to five seconds for idle recovery, then follow the [current pairing state](shared-tab.md). A new chat or browser restart needs a fresh tab selection.
- **Stale control or no movement.** Read again and match the current label or try a short literal filter. Check the scroll target and boundaries. A document may have a separate scrolling panel. Verify any uncertain change before retrying.
- **Synthetic fixtures.** The separate project server `chrome_companion` and operator console handle approved fixture tasks, leases and handoffs.

Keep pairing codes, private page contents, credentials and cookies out of diagnostic logs.
