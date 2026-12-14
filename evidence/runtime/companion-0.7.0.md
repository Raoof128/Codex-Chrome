# Codex Chrome Companion 0.7.0 compared with Claude in Chrome

14 December 2026 · macOS · [Setup](../../README.md#use-your-signed-in-tab) · [All 47 shared tools and arguments](../../skills/codex-chrome-companion/references/shared-tab.md)

The biggest change since 0.6.0 is the connection. After one Chrome grant per profile, a Codex request can select a current or existing HTTPS tab or create a new one without a code. Manual pairing still works. The shared server grew from 15 to 47 tools. The separate disposable browser and synthetic fixture servers each retain nine tools.

## What was compared

I checked the [product page](https://claude.com/claude-in-chrome), [extension setup and workflows](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome), [permission modes](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) and [developer integration](https://code.claude.com/docs/en/chrome). I also checked the installed Claude extension manifest (1.0.112) and queried the Claude Code 2.1.346 Chrome MCP catalog with an isolated home directory. The catalog check used initialization and tool discovery only.

The table covers all 20 names in that snapshot. **Available** means a corresponding operation exists in Codex. **Partial** identifies a narrower operation, a different interaction or an unsupported option. Neither label implies wire compatibility or identical model behavior. A test of one path does not establish compatibility with every website.

| # | Claude Chrome MCP | Codex equivalent | Coverage and differences |
| --- | --- | --- | --- |
| 1 | `javascript_tool` | `tab_javascript`, `tab_performance` | Partial. Reviewed title, origin, viewport, element count and bounding box expressions. Navigation timing and resource counts are available separately. No arbitrary script execution or access to page secrets. |
| 2 | `read_page` | `tab_page`, `tab_read`, `tab_regions`, `tab_read_region` | Partial. Rendered headings, landmarks, control references and CSS geometry, with depth and count limits. Pane and literal filters replace arbitrary subtree and character controls. This is a DOM projection with top-frame limits. |
| 3 | `find` | `tab_locate`, `tab_find`, `tab_read` | Partial. Words in labels and context, literal fragments within visible rows and a bounded page filter. Codex interprets natural language. No separate semantic ranking service. |
| 4 | `form_input` | `tab_fill`, `tab_select_option`, `tab_click` | Partial. Whole text or search drafts, textareas, exact single-select options, ordinary checkboxes and radios. Site limits and the 32,000 UTF-16 unit cap apply. Protected and rich-text fields are excluded. |
| 5 | `computer` | `tab_computer`, `tab_click`, `tab_fill`, `tab_scroll`, `tab_scroll_region`, `tab_screenshot`, `tab_wait` | Partial. See the detailed action breakdown below. |
| 6 | `browser_batch` | `tab_batch` | Partial. Up to six ordered observations or short waits. Stops on error. Writes are separate to make the effect of each step observable. |
| 7 | `navigate` | `tab_navigate`, `tab_back`, `tab_forward`, `tab_reload` | Partial. HTTPS destinations and accessible same-origin history. Recheck after redirects. Chrome settings, local files and HTTP destinations are outside this mode. |
| 8 | `resize_window` | `tab_resize` | Available. Reviewed resize of the selected window within 360 × 320 and 3840 × 2160. The window manager can adjust dimensions. |
| 9 | `gif_creator` | `tab_gif` | Partial. Start, stop, export to Save As and clear. Up to 24 frames on one document. Losing the tab or changing documents discards the capture. No annotated multi-page replay. |
| 10 | `upload_image` | `tab_upload` with `imagesOnly`, panel image input | Partial. User-selected images go to supported file inputs or into the model prompt. No arbitrary coordinate drop or screenshot ID upload. |
| 11 | `get_page_text` | `tab_text`, `tab_tables` | Partial. Paginated rendered text and HTML tables. Editable, hidden and protected content is filtered. Canvas, embedded documents and unloaded content may be missing. |
| 12 | `tabs_context_mcp` | `tab_list`, `tab_share`, `tab_status`, `tab_group`, `tab_group_read` | Available. Origins by default, titles with an exact site filter, temporary tab IDs and a group per chat. Up to 100 listed tabs and eight background summaries. |
| 13 | `tabs_create_mcp` | `tab_open` | Available for requested HTTPS pages. Creates a visible signed-in tab in the chat’s Codex group. A chat can own up to 24 new tabs. |
| 14 | `tabs_close_mcp` | `tab_close` | Partial. One selected, unpinned tab created by the same chat and still in its group. Pre-existing tabs are preserved. |
| 15 | `read_console_messages` | `tab_debug`, `tab_console` | Partial. Console and exception records for the selected tab’s main context, with literal, error and count filters and clear. No third-party frame logs. |
| 16 | `read_network_requests` | `tab_debug`, `tab_network` | Partial. Same-origin response paths, status, cache and resource type with filtering and clear. No headers, bodies, cookies, query strings or full request trace. |
| 17 | `file_upload` | `tab_upload` | Partial. The user picks one supported image or document up to 10 MiB. Neither a caller-supplied filesystem path nor an unattended upload is accepted. `tab_download` adds reviewed same-site file saves. |
| 18 | `switch_browser` | `tab_switch_browser` | Available when exactly one other local profile is connected. |
| 19 | `list_connected_browsers` | `tab_browsers` | Available for local Chrome profiles that enabled automatic access. Returns temporary IDs without reading pages. |
| 20 | `select_browser` | `tab_select_browser` | Available by current connection ID. Match the ID in the panel and request fresh references. No remote device routing. |

### Computer actions

| Action | How it works here |
| --- | --- |
| Left click, right click and hover | Target a fresh control reference. Optional CSS pixel coordinates must still hit the control both at review and dispatch. Right click sends a page context-menu event. Native browser menus are outside the page. |
| Double or triple click | Ordinary text controls only. Synthetic clicks cannot guarantee the browser’s text selection behavior. |
| Drag | Supply source and destination references. Both controls must be visible. HTML drag events use a data transfer object. Canvas gestures and operating system file drags are unsupported. |
| Key, repeat, modifiers and type | Named keys with optional Shift. Repeat navigation keys up to ten times. Enter ordinary text with a complete fill. No general operating system key chords. Sites may ignore synthetic events. |
| Scroll and scroll to | Relative page or pane movement, top, bottom and reveal a referenced control. |
| Wait | Short timed waits in batches or a bounded quiet interval in an identified pane. |
| Screenshot, region, zoom and save | Review the visible area or crop a CSS rectangle, return a bounded JPEG or request a local save. Chrome must grant capture through its toolbar. Filled fields or embedded content can prevent capture. |

## Product experience

The following compares [Claude’s extension features](https://claude.com/claude-in-chrome) and [operating modes](https://support.claude.com/en/articles/12012173-get-started-with-claude-in-chrome) separately from the MCP tool list.

| Area | Codex implementation and remaining differences |
| --- | --- |
| Automatic use and stop | The native connection stays available after an optional HTTPS and tab-group grant. A chat binds on demand. The toolbar shows ownership, pending review, recording and debugger state. Stop, pause, revoke and manual eight-digit pairing are separate operations. |
| Multiple pages and background work | Open a Codex group, add a selected tab or drag tabs into the group. Read bounded summaries while another tab has focus. Interactive actions require the selected tab. Independent chats cannot concurrently claim the same selected or chat-created tab. |
| Side panel, CLI and desktop | Open the panel from the toolbar or use the registered Codex hosts. The panel sends prompts, an optional image and optional model ID through the installed [Codex CLI](https://developers.openai.com/codex/noninteractive/). Model availability, connectors, plugins and skills depend on the account and CLI. |
| Follow-ups and deliverables | Resume local CLI threads. Panel history retains ten conversations with eight exchanges each. The CLI has separate retention. Generated files can go to the local Outputs folder. No Claude cloud account, mobile continuity, shared skill publishing or cross-device transcript sync. |
| Prompts and shortcuts | Site-based starter prompts, slash lookup, up to 50 editable local shortcuts and reviewed MCP launch. The calling chat releases the selected tab to the panel. This does not transfer authority to close the tab. |
| Show a workflow | Record up to 30 deliberate button or link labels for two minutes in one document. Review the editable prompt. No recording of typed values, complete navigation chains or deterministic replay. |
| Scheduling and notifications | Daily, weekly, monthly and yearly local schedules use [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms), a fresh read-only CLI sandbox, the scheduling profile and a reduced browser catalog. User configuration is omitted for scheduled launches. Optional completion notices. Requires an awake Mac, Chrome and an available Codex account. No hosted runner or guaranteed catch-up. |
| Review and administration | Manual action review, automatic simple navigation and opt-in trusted origins for common edits. Local and [managed Chrome settings](../../extension/shared-tab/policy.json) support exact allow and block lists. Block wins. These rules cover Companion operations. There is no Anthropic organization console, equivalent classifier or unrestricted skip-all mode. [Claude permission details](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide) |
| Sensitive actions, authentication and reporting | Keep credentials, payment, MFA and CAPTCHA with the user. Continue after manual sign-in. No direct Claude 1Password or biometric integration. Stop with Command+Shift+U. The panel prepares a local diagnostic report. It never sends a report to a vendor. |
| Development | Page geometry, form interactions, screenshots, console errors, network metadata and performance can support UI checks. Chrome declares [debugger permission](https://developer.chrome.com/docs/extensions/reference/api/debugger) at install time. Attachment is explicit and selected-tab only. **Stop debugger** detaches without ending the chat. |

The examples on the product page are workflows, each combining several capabilities. For analytics use tables and compare reports. For Drive review file lists and propose a folder plan. For calendars compare visible events. For competitor research collect group summaries and request a local deck. For CRM work prepare a reviewed draft. For email list candidate promotions first. Sending, deleting and other commitments require explicit instructions. These examples were not tested against private accounts.

## Verification and residual risk

The complete local run passed **311 tests** (126 + 12 + 88 Python tests and 85 Node tests) with zero failures, errors, cancellations or skips. All **17** additional reader scenarios passed. Both Codex 0.177.4 hosts passed catalog and lifecycle checks. Both Chrome for Testing 159.0.8154.6 runs passed. The manual run measured 377 ms for standby recovery, 242 ms for idle share recovery and 43 ms for scroll and view. These timings are one local sample.

- `make check` covers the protocol, runtime, Chrome and Node tests plus strict synthetic reader scenarios.
- `make host-smoke` checks terminal and desktop-bundled Codex host discovery, exact tool sets, manual lifecycle and fixture isolation without a model turn or desktop GUI automation.
- `node tests/shared_tab_smoke.mjs --reconnect` checks signed-in fixture reading, review, rejected mutations, scrolling, manual pairing and recovery.
- `make automatic-tab-smoke` runs Chrome for Testing with a temporary profile, synthetic HTTPS fixtures and pre-provisioned test permissions. It checks current and existing tabs, two-chat isolation, grouped summaries, stale references, navigation, reload, protected close, the toolbar, reviewed capture, multiple GIF frames, debugger attach and detach, filtered records, shortcut storage, site blocking and restart.
- The panel process tests substitute a synthetic CLI. The installed Codex executable also parsed the fresh, scheduled and resumed command options. Its MCP configuration parser recognized all 16 scheduled browser tools in an isolated home directory. No paid model task, unattended job, OS file picker or complete real-account workflow was tested.
- After installation the Chrome extension card showed 0.7.0 enabled, the popup reported a connected native companion, and the actual side panel opened to Chat and Access. Both Codex binaries returned the new 47-tool allowlist inside and outside this project. A fresh MCP connection reported zero missing tools. A browser permission grant is independent of installation and belongs to the user.

The native listener uses an installation key and a private Unix socket. Processes with unrestricted access to the same macOS account can read that key. Review what is visible before capture. Logs, screenshots, page content and prompts can still contain private information even after filtering. A local application can retain separate conversation history. Read the [privacy and setup notes](../../README.md#privacy-and-authority) before enabling access.
