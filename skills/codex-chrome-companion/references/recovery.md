# Connection and reader recovery

## Check each layer

1. **Codex chat.** Discover `codex_browser` and `shared_chrome_tab` in the current host. For v0.15.4 expect nine browser tools and 51 shared tools. Check for `tab_form.settings`, `tab_form.expectOrigin`, `tab_click.waitFor`, `tab_list.ifSingle`, `tab_read.timeoutMs` and `tab_fill.after` even when the count matches. A previously opened chat can retain an older catalog. An empty MCP resource list is normal. Search tools by server and exact action. The names may include a host prefix.
2. **Server.** Call `tab_capabilities({})` before pairing. Check `serverVersion`, `tools`, `maxFillUtf16` and `automaticForeground` (the steps that need the task tab in front). To compare, pass the shared tool names actually exposed to this chat as `clientTools`, omitting any MCP prefix. An omitted list returns `missingFromClient: null`. An empty result array after comparison means every advertised tool was present. If the call itself is missing, check the registration below.
3. **Extension.** In an automatic session, check `extensionVersion` with `tab_status`. To check without selecting a tab, use `tab_browsers`, select the intended profile with `tab_select_browser`, check status and finish with `tab_stop`. After pairing, `tab_diagnose({})` also reports the running version and page diagnostics. It returns no page text. Installing new files and loading them into Chrome are separate steps. Chrome can start an older saved copy even after a restart, and the version on `chrome://extensions` then shows the new files. Versions before 0.15.0 also report that number as `extensionVersion`. If a tool fails in a way that these guides rule out, ask the user to choose **Reload** on the extension card after shares end.
4. **Page.** After diagnosis request fresh `tab_regions` or `tab_read` results. Check the selected pane and page state before assuming the page is empty.

If selecting a task tab raises Chrome, switching tabs blocks ordinary reads or a new group appears in the wrong window, check the running version. Background access began in 0.11.0. The window and group fixes require 0.12.0. Preserve active shares before reloading. For a frozen or discarded task tab, wait for the user to restore it and read again. A foreground requirement for a capture or sign-in action is expected.

If `tab_browsers` returns an empty list, check **Enable automatic access** in Chrome. A manual offer is still available. The panel distinguishes **Manual**, **Connecting**, **Connected** and **Paused**. A local companion connection by itself does not grant page access. The user can resume from **Access**. For several connections use the ID shown under Access. Refresh the list after a Chrome restart. After switching profiles, the old tab references expire. If one is rejected, call `tab_list` on the chosen profile. If a new action returns a site restriction, respect the policy. A popup review requires the intended tab to be selected. Click the toolbar icon for capture and attachment review.

## Recover without switching tabs

- A coordinate click that did nothing is usually a conversion mistake or an old image. Capture again, convert with that capture's `region` and `scale`, and check the page has not moved. [Screenshot loop](shared-tab.md#screenshot-loop)
- If calls stall or time out after a click or key, check `tab_dialog({"action":"status"})`. An open page dialog blocks the page. [Page dialogs](shared-tab.md#page-dialogs)
- If the user pressed **Cancel** on Chrome's debugging bar or **Stop** on the page, the task has ended. Say so and wait for the user before reconnecting.
- If browser control cannot start, another debugger such as DevTools may be attached to the tab. Ask the user to close it. Do not reload the page to work around it.
- Missing cursor feedback alone is expected on hidden or unfocused pages, during sign-in or capture and on fast navigations. Check the [agent cursor settings](shared-tab.md#agent-cursor) and running extension version. Use the site's state to verify any change before retrying it.

- An `extensionVersionWarning` on `tab_status` or `tab_diagnose` means Chrome is running an older build than the server expects. Compare `extensionVersion` with `expectedExtensionVersion`. Keep current shares intact. Use the [upgrade procedure](#registration-and-updates) after sharing ends. The explicit page scroll target requires 0.12.0 on both sides.
- If opening or navigating reports an uncertain result, use `tab_list` for the intended origin before doing anything else. Look for the requested destination and `created` or `selected` flags. Avoid creating a duplicate tab.
- If a control is unknown or expired, check the outcome first. If the intended change is still needed, use `tab_read` with a distinctive label or `tab_locate` with a few words. Copy the exact fresh `ref`.
- After a failed selection, list the same origin again and select by the new `tab` key. Avoid `tab_share` unless the intended target really is the user's current tab.
- For a disconnected profile, use `tab_browsers`, match its ID, then `tab_select_browser` and list the intended origin. A side-panel task stays with its original profile. If that profile disconnected, start a new task from its panel.
- If a new page is still loading, check the target origin and repeat the read once after it settles. Inspect `tab_list` before considering another open. A timed-out open may have created a tab.
- When a control is missing, try `tab_locate` with a few label words. If it still cannot be found, check `tab_diagnose` for frames, canvas or editor limits. Get fresh references after diagnosis.
- If another command is running, wait for its result. Stopping a batch cancels the steps that have not run. Inspect the page after uncertain changes.

## Unexpected reviews

Check `tab_status` for `reviewMode: "yolo"`. Check the user’s requested mode first. If the default was intended and the first connection call left out `userIntent`, finish or stop that task and pass `chrome_yolo` on the next ordinary task. When the user asks to review, follow the [review instructions](shared-tab.md#yolo-mode). If the tool does not list the argument, open a fresh chat with the updated server. A task cannot switch an already bound channel into YOLO. A manual share, a profile set to **Review each interaction**, or an older extension can still require review. Check the user-selected profile and running version. A direct Codex CLI invocation does not pass the Companion wrapper’s settings. If access is offline, the Chrome YOLO launcher avoids creating a pairing offer. Never change a user’s permissions or review mode to resolve a failure.

## Registration and updates

**Claude Desktop on macOS.** A personal skill can appear in Plugins or Customize while its servers are unavailable. Check the local connectors and the two entries in `~/Library/Application Support/Claude/claude_desktop_config.json`. Each command should point to the verified checkout’s absolute `companion` path. The respective argument arrays are `["browser-mcp"]` and `["shared-tab-mcp"]`. Preserve existing configuration. Restart Desktop after changes only when that will not interrupt other work. A Claude Code registration does not install the Chat skill.

**Locate the mismatch.** If the schema lacks `settings`, reconnect the client or open a new conversation. If `tab_capabilities` is current but `tab_status` reports an old worker, reload Codex Shared Tab after shares finish. If no automatic profile is available, report that separately. A client may still use fresh refs on an older worker. Keep browser grants and changes to automatic access with the user.

Run these checks from the intended workspace. To check user-wide registration, repeat them outside that project.

```sh
codex mcp get codex_browser
codex mcp get shared_chrome_tab
```

In Claude Code use `claude mcp get codex_browser` and `claude mcp get shared_chrome_tab`. After a change, start a new session. Where these guides mention a fresh Codex chat, a new Claude Code session serves the same purpose.

From 0.12.0 the side panel supplies the verified installed launcher on each interactive run. Project-only setup works. If the panel reports a disabled or conflicting connector, inspect the existing CLI entry before changing anything. Check the command path, arguments and enabled tools. In the installed checkout, `./companion register` updates generated project entries. Review any separately managed user-wide allowlist. For an unavailable native host, Chrome retries automatically. If the issue persists, use `./companion shared-tab-setup` from the checkout that owns the installation.

Reloading **Codex Shared Tab** ends an active share. Leave an active share running unless the user approves interruption. Once the share ends, reload the extension, open a fresh Codex chat and pair again. A conflicting shortcut can be reassigned at `chrome://extensions/shortcuts`.

## Upload limits

- The **Codex Shared Tab** toolbar shows the active file limit. For **10 GiB**, use Chrome 148 or later and check that `tab_status` reports `extensionVersion` 0.13.1 or later on the connected profile. Chrome 127–147 supports up to **10 MiB**. Websites can set smaller limits.
- If Chrome is current and the toolbar still shows **10 MiB**, check the running extension against the installed version. After active shares end, reload **Codex Shared Tab** at `chrome://extensions` and [reconnect](#registration-and-updates).
- For a supported format that still fails, check the filename. It must have an allowed extension, start with a character other than a dot and fit within 180 UTF-16 units. Slashes, backslashes and control characters are refused. Also check whether the request restricted the picker to images.
- The side panel’s chat image preview has a separate **10 MB** limit for PNG, JPEG and WebP. For a requested website upload, use the [toolbar file picker](shared-tab.md#attach-one-file).

## Sign-in and extraction

- If `tab_fill` rejects `signIn` or `origin`, compare the server, running extension and current chat schema. Version 0.10.0 and later support both arguments. Open a fresh chat after an upgrade. A regular field fill cannot substitute for a sign-in operation.
- If Chrome only focuses a field, check `autofilled` on a fresh `tab_read`. An unmatched field does not reveal whether a saved login exists. Chrome may require the user to select an account. [Sign-in steps](shared-tab.md#sign-in)
- If a snapshot changes, discard the partial read and restart with the same scope and query at offset zero without a snapshot. Never combine chunks from different snapshots. For a stale pane, rediscover and verify the intended conversation first.

## Partial results

| Signal | How to respond |
| --- | --- |
| `sign_in` | The sign-in view omits page prose. For an authorized sign-in use `tab_read` for fresh control references. |
| `truncated` on a group read | Check the group membership and `frozen` flags. Use a separate read for an intended missing tab. |
| `pending` or `loading` | Call `tab_wait` for the selected pane. If still busy, report the incomplete result. Do not scroll again just to refresh it. |
| `region_limit`, `node_limit` or `scan_limit` | Discovery allows 24 panes and 18,000 nodes. Text extraction allows 40,000 nodes and 500,000 raw text units. Narrow to the intended pane or article. |
| `dynamic_list` | A feed, log or numbered list may recycle rows. Verify missing history by scrolling the intended pane. |
| `clipped` or `non_text_content` | The extractor omitted clipped text or encountered an embedded or graphical surface. Report the limitation. |
| `nextOffset` and `snapshot` | Request the next chunk with the same options. If the snapshot changed, discard the earlier partial result and begin again. |
| `text_limit`, `fragment_limit`, `partial_row` or `byte_limit` | The view may have omitted text. Try a distinctive literal word in the relevant pane. Inspect adjacent visible rows as needed. |
| `structure_limit` | `tab_page` left out some of the page outline. Raise `limit` up to 300 or `depth` up to 12. |
| `control_limit` or `control_timeout` | Only part of the controls were scanned or returned. Use a short literal filter with the same reader, including `tab_frames` for a frame, and match the fresh controls. |
| `unavailable` rows or `unavailable_limit` | The page has fields that cannot be used. [Report each reason](shared-tab.md#when-a-field-is-missing). |
| `filtered`, `embedded_document` or `canvas` | The reader excluded content. For an embedded page try `tab_frames`. For a canvas use a screenshot. Preserve field protections and describe the coverage limit. |

## Interrupted work

- **No Mac prompt.** If Codex reports that interactive approval is unavailable, the launcher never received the request. Use an interactive session for regular Chrome. If the Mac prompt was declined or expired, wait for a new user request. See [regular Chrome confirmation](public-browsing.md#regular-chrome-confirmation).
- **Lost share.** Check `tab_status` in the original chat. Allow up to five seconds for idle recovery. Verify the original target and follow the [pairing state](shared-tab.md#follow-the-pairing-state).
- **Stale pane or wrong panel moved.** Stop scrolling. Use `tab_regions` again, identify the intended scrollable pane by role and box, then read before deciding whether to move.
- **Text refused.** Check the running tool limit and extension version, the field type and the website's own maximum. Multiline drafts need a textarea or an empty rich text editor. Dates and times need the format in [typed fields](shared-tab.md#typed-fields-and-editors). A reviewed fill replaces the field value. Splitting it into repeated fills would overwrite earlier text.
- **Uncertain action.** Inspect the current result before any retry. A connection failure after dispatch can leave a completed action. Never use a second send to test whether the first succeeded.
- **Fixture task.** The project server `chrome_companion` has its own operator console, leases and handoff process. A fixture approval does not pair a regular tab.

Keep pairing codes, private page contents, drafts, credentials and cookies out of diagnostic logs.
