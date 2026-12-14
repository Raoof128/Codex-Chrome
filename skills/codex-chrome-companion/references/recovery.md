# Connection and reader recovery

## Check each layer

1. **Codex chat.** Discover `codex_browser` and `shared_chrome_tab` in the current host. For v0.7.2 expect nine browser tools and 47 shared tools. A previously opened chat can retain an older catalog.
2. **Server.** Call `tab_capabilities({})` before pairing. Check `serverVersion`, `tools` and `maxFillUtf16`. To compare, pass the shared tool names actually exposed to this chat as `clientTools`, omitting any MCP prefix. An omitted list returns `missingFromClient: null`. An empty result array after comparison means every advertised tool was present. If the call itself is missing, check the registration below.
3. **Extension.** After pairing, use `tab_diagnose({})` for the running version, pane and frame counts, loading state and scan limits. It returns no page text. If an older extension cannot diagnose, check its version on `chrome://extensions`. Installing new files and loading them into Chrome are separate steps.
4. **Page.** After diagnosis request fresh `tab_regions` or `tab_read` results. Check the selected pane and page state before assuming the page is empty.

If `tab_browsers` returns an empty list, check **Enable automatic access** in Chrome. A manual offer is still available. The panel distinguishes **Manual**, **Connecting**, **Connected** and **Paused**. A local companion connection by itself does not grant page access. The user can resume from **Access**. For several connections use the ID shown under Access. Refresh the list after a Chrome restart. After switching profiles, the old tab references expire. If one is rejected, call `tab_list` on the chosen profile. If a new action returns a site restriction, respect the policy. A popup review requires the intended tab to be selected. Click the toolbar icon for capture and attachment review.

## Registration and updates

Run these checks from the intended workspace. To check user-wide registration, repeat them outside that project.

```sh
codex mcp get codex_browser
codex mcp get shared_chrome_tab
```

Check the command path, arguments and enabled tools. In the installed checkout, `./companion register` updates generated project entries. Review any separately managed user-wide allowlist. For an unavailable native host, Chrome retries automatically. If the issue persists, use `./companion shared-tab-setup` from the checkout that owns the installation.

Reloading **Codex Shared Tab** ends an active share. Leave an active share running unless the user approves interruption. Once the share ends, reload the extension, open a fresh Codex chat and pair again. A conflicting shortcut can be reassigned at `chrome://extensions/shortcuts`.

## Partial results

| Signal | How to respond |
| --- | --- |
| `pending` or `loading` | Call `tab_wait` for the selected pane. If still busy, report the incomplete result. Do not scroll again just to refresh it. |
| `region_limit` or `node_limit` | Discovery can list up to 24 panes and traversal visits up to 18,000 nodes. Choose an identified pane to narrow the read. |
| `text_limit`, `fragment_limit`, `partial_row` or `byte_limit` | The view may have omitted text. Try a distinctive literal word in the relevant pane. Inspect adjacent visible rows as needed. |
| `control_limit` | Use a short literal filter with `tab_read` and match the fresh controls. |
| `filtered`, `embedded_document` or `canvas` | The reader excluded content or encountered an unsupported surface. Preserve field protections. Describe the coverage limit. |

## Interrupted work

- **No Mac prompt.** If Codex reports that interactive approval is unavailable, the launcher never received the request. Use an interactive session for regular Chrome. If the Mac prompt was declined or expired, wait for a new user request. See [regular Chrome confirmation](public-browsing.md#regular-chrome-confirmation).
- **Lost share.** Check `tab_status` in the original chat. Allow up to five seconds for idle recovery. Return to the selected tab and follow the [pairing state](shared-tab.md#follow-the-pairing-state).
- **Stale pane or wrong panel moved.** Stop scrolling. Use `tab_regions` again, identify the intended scrollable pane by role and box, then read before deciding whether to move.
- **Text refused.** Check the running tool limit and extension version, the field type and the website's own maximum. Multiline drafts need an ordinary textarea. A reviewed fill replaces the field value. Splitting it into repeated fills would overwrite earlier text.
- **Uncertain action.** Inspect the current result before any retry. A connection failure after dispatch can leave a completed action. Never use a second send to test whether the first succeeded.
- **Fixture task.** The project server `chrome_companion` has its own operator console, leases and handoff process. A fixture approval does not pair a regular tab.

Keep pairing codes, private page contents, drafts, credentials and cookies out of diagnostic logs.
