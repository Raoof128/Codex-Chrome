# Codex Chrome Companion

**v0.15.4 for macOS** · [New in 0.15.4](#new-in-0154) · [Background work](#background-work) · [Install](#install) · [YOLO mode](#yolo-mode) · [Sign-in](#sign-in-in-yolo) · [Uploads](#upload-a-file) · [Upgrade](#upgrade-an-existing-installation) · [Read without scrolling](#read-without-scrolling) · [Read a conversation](#read-a-conversation) · [Troubleshoot](#troubleshooting) · [Verification](#verification)

Work in Chrome from Codex, Claude Code, Claude Desktop or the extension’s side panel. Turn on automatic access once to connect to existing and new signed-in HTTPS tabs on request. Manual single-tab sharing is still available. The [release history](evidence/runtime/README.md) covers earlier releases. See [what was checked for 0.15.4](#verification) and what was not.

| What you want | What to ask Codex | How it works |
| --- | --- | --- |
| Browse a public page | “Open https://example.com and read the heading.” | A disposable window starts on demand. Website JavaScript is disabled. |
| Open your regular Chrome | “Bring my main Chrome forward.” | Chrome comes forward by default. Ask to confirm first for a Mac prompt in a standard session. |
| Use an existing tab | “Read my open GitHub tab and summarize the visible checks.” | Codex finds a matching HTTPS tab by origin. It asks for clarification if the target is ambiguous. |
| Compare multiple sites | “Open these two URLs in a new Codex group in my regular Chrome, then compare their tables.” | New tabs open in the background and share your login state. |
| Click around a canvas or custom app | “Play the next move on the board in my chess tab.” | Codex takes a screenshot, clicks at a position and takes another to check. |
| Fill a whole form | “Fill in the booking form with these details. Do not submit.” | Up to 25 listed fields in one step. |
| Read an embedded page | “What address does the map on this page show?” | Codex lists the frames and reads the one you mean. |
| Answer a page dialog | “A confirm box appeared. Cancel it.” | Codex reads the dialog and answers as you say. |
| Record a demo | “Record adding the item to the basket.” | A short GIF of the task tab. You check it before sharing. |
| Read a long page | “Find the renewal date in the article in my current Chrome tab.” | Codex searches the loaded text before scrolling. |
| Use Chrome autofill | “Use my main Chrome and fill the sign-in form on example.org using Chrome autofill.” | Codex checks the origin and focuses the field. Chrome controls saved passwords. |
| [Attach a file](#upload-a-file) | “Attach my video to the current form and wait before submitting.” | You pick one file in the toolbar. Codex checks the site for progress. |
| Use the panel | “Summarize the selected page. Save a short report.” | The extension sends the task to your local Codex CLI. |
| Rehearse an approved record update | [Operate a fixture](#operate-a-fixture) | A separate broker and operator console control synthetic data. |

The [browser guide](skills/codex-chrome-companion/references/public-browsing.md) covers nine tools in `codex_browser`. The [signed-in guide](skills/codex-chrome-companion/references/shared-tab.md) covers all 51 tools in `shared_chrome_tab`. The nine [fixture tools](#fixture-mcp-tools) belong to `chrome_companion`.

## New in 0.15.4

For a known settings panel already open on a verified automatic tab, Companion can check all the labels and apply the requested values in one tool call.

```json
{"expectOrigin":"https://example.org","settings":[{"label":"Hours","spin":14},{"label":"Minutes","spin":0},{"label":"Also share","checked":false}]}
```

Pass this object to `tab_form` after checking the site. Inspect `status`, `done` and each field. Submission stays separate. When you already have fresh refs, use `fields` directly. A site origin alone cannot identify a specific draft or account.

Delayed text reads up to five seconds now use local page changes to trigger a fresh read. Matching clock segments and dropdowns can avoid redundant input events. See [what OpenAI publishes about Skydive and how we tested the changes](evidence/runtime/settings-latency-0.15.4.md).

## New in 0.15.3

A menu that loads a moment later can now return the next usable control in the same call. For example, use `tab_click({"ref":"<menu ref>","waitFor":"Schedule"})`. The action runs once. Companion watches for changes in the selected document, rereads through the usual privacy checks and returns a fresh match. It leaves the Schedule button alone.

Inspect the action receipt, `controlState` and the target. The timeout defaults to two seconds. `after:"both"` includes a screenshot. See [wait outcomes](skills/codex-chrome-companion/references/shared-tab.md#wait-for-the-next-control) and the [Skydive research and speed tests](evidence/runtime/control-latency-0.15.3.md).

## New in 0.15.2

For a settings change on one known site, ask Companion to find the tab, change the requested values and show the result before submitting. The [worked example](skills/codex-chrome-companion/references/shared-tab.md#fewer-tool-calls) uses two MCP requests plus cleanup.

1. Use `tab_list` with the exact HTTPS origin and `ifSingle:"read"` to return a verified view. Choose `"regions"` for a conversation. For a specific document or several matches, check the title first. Use `tab_select` with `expectOrigin` and `after` to select and read together.
2. Use the fresh references in `tab_form` with `after:"read"` or `"both"`. Check each result. Ordinary `tab_fill` can return a follow-up view too. Finish with `tab_stop`.

A new page can return a same-origin view with `tab_open` and `after`. For a delayed label, use `tab_read` with a literal `query` and `timeoutMs:2500`. Check `timedOut`, `viewError` and the target. Never repeat a write or an open just because verification failed.

## New in 0.15.1

Read the form once. Use one `tab_form` call for known settings and add `after:"both"` when you need fresh controls and a screenshot. A form can set each keyboard-driven time segment with `spin` (an integer target from 0 to 59). Set only controls the user requested. Check the receipt and visible result before submitting separately. See [form examples](skills/codex-chrome-companion/references/shared-tab.md#fill-several-fields).

For a button that opens a panel, `tab_click` accepts `after:"read"`. Links report URL navigation separately from pointer events. Targeted link reads also check reachability. If a custom file chooser appears without a usable upload field, `tab_locate` can report `picker_button` and `tab_diagnose` gives counts without revealing field contents. File choice stays with the user.

## New in 0.15.0

- **Click from screenshots.** `tab_screenshot` then `tab_computer` can click, double-click, drag, hover, scroll, type and press shortcuts at a position, so canvas pages, maps and custom widgets are reachable. Screenshots can be cropped to look closer. Ordinary filled fields are visible in captures; fields recognised as private are covered.
- **Background capture and input.** Both work while the task tab is hidden or its window is minimised.
- **A display around the page.** While a task has access, the task page shows an edge glow and a small panel with the task's state and a **Stop** button that ends that task. It is absent on sign-in pages and after a navigation until the next read. The disposable public browser does not show it. **Access → Show screen glow and task status** turns it off; it starts on.
- **Forms, frames and dialogs.** `tab_form` fills several fields, `tab_frames` reads embedded pages and `tab_dialog` answers alert, confirm, prompt and leave-page boxes.
- **Page scripts, off by default.** `tab_script` runs JavaScript only after you turn on **Access → Page scripts** and confirm the **Turn on page scripts?** prompt.
- **Several steps in one call.** `tab_batch` runs up to 12 clicks, fills, scrolls, screenshots and reads, and stops at the first error.
- **See the result straight away.** `tab_computer` and `tab_batch` can return a fresh screenshot with their result.
- **New tabs are reported.** If a page opens a tab during an action, Codex is told and stays on its own tab until it chooses the new one.
- **A notification when a task finishes.** Turn on **Access → Enable notifications**. Codex and Claude Code tasks then tell you when they end, unless you are already looking at the page.
- **Optional tidy-up.** At the end of a task Codex can close pages it opened only to look something up. It keeps your own tabs, any tab you viewed, moved or pinned, and any page it clicked or typed in.
- **Longer demo recordings** of the task tab, up to 50 frames, recorded in the background. The display and private fields are left out of the frames.

Chrome shows its own bar saying that Codex Shared Tab is debugging the browser, in every window of that profile. **Cancel** on that bar stops the task. The [research record](evidence/runtime/claude-parity-0.15.0.md) compares these features with Claude in Chrome from public documentation, and lists what is still unverified.

To use them, [update](#upgrade-an-existing-installation), start a new chat and describe the task. In Codex, name Chrome Companion or `$codex-chrome-companion`. In Claude Code, ask for your Chrome tab with the [servers and skill installed](#use-it-in-claude-code). If you also have Claude in Chrome connected, say which one you want. The [screenshot loop](skills/codex-chrome-companion/references/shared-tab.md#screenshot-loop) explains what the agent does.

## Background work

Automatic access works in the background by default. Try “Use my main Chrome to open https://example.org and summarize the page.” Codex opens an inactive tab in a blue **Codex** group. You can keep typing in another tab or app. For an existing tab, name the site or page. If you say “this tab”, keep it selected until Codex connects. After that, switching tabs or windows keeps the task on its original page. From 0.12.0 onward, the first new group stays in the selected task’s window even if you have switched windows. Later tabs join that same group.

- Codex can read, search, scroll, click, type, fill ordinary fields, take screenshots and navigate in the task tab. Changes there are real. Avoid editing the same page at the same time. **Command+Shift+U** stops all tasks. Switching tabs does not stop automatic access.
- Review rules still apply. If an action needs approval, select the task tab and open the extension icon. Sign-in entry, file actions, resizing and shortcut handoffs need that tab in front. Debugging, console, network and GIF recording work in the background. Codex will wait for your involvement or report the requirement. It will never switch to your current tab as a fallback.
- Some sites pause while hidden. Chrome can freeze or discard a tab. Restore it yourself and have Codex read again before continuing. Check the result of an interrupted action before retrying it.
- Manual code pairing keeps its original foreground rules. An explicit request to bring Chrome forward still uses the launcher.

## Follow the agent cursor

Watch the focused task page to see where Companion acts. The sky blue pointer glides between controls, changes to a hand for hover or drag and becomes a text cursor for typing. A ring marks a click. A small arrow shows the direction a page or pane moved. A fast navigation may replace the page before you see the animation.

Open the **Codex side panel** to see brief activity such as **Searching the page** or **Filling a field**, even when the selected task runs in the background. The panel shows one activity at a time across the profile. It sends panel prompts to Codex. Both Codex and Claude Code actions through Companion can trigger the indicator. See [tool search and inspection examples](skills/codex-chrome-companion/references/shared-tab.md#tool-search-and-inspection-examples) for both clients.

- **Access → Show agent cursor** controls the shared-page animation independently of site permissions. It starts on. Turning it off leaves the panel indicator, reviews and sessions intact. Reduced motion or forced colours give you a static cue.
- The cursor leaves your mouse and keyboard alone. Switching away clears the cue. Background actions never replay when you return. Companion keeps the cursor out of its own screenshots and sign-in entry.
- The disposable public browser also shows brief cues for supported interactions. It runs separately from the extension settings and keeps website JavaScript disabled.
- A cue shows where an action took place. Check the site's response before reporting success or trying again. The overlay contains a fixed label and geometry. Sites can observe the temporary display element in their DOM.

## Install

Use a Mac with a graphical desktop, Google Chrome (127+ for the extension, 148+ for [uploads over 10 MiB](#upload-a-file)), Python 3.13, Node.js 22 or later with npm, and system OpenSSL. To use Codex, install the Codex CLI and sign in. The commands below use Git and uv. The optional native control panel requires macOS 14 or later and a Swift 5.9-compatible toolchain. [Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [Playwright Chrome support](https://playwright.dev/docs/browsers#google-chrome--microsoft-edge) · [uv virtual environments](https://docs.astral.sh/uv/pip/environments/)

```sh
git clone https://github.com/Raoof128/Codex-Chrome.git
cd Codex-Chrome
uv venv --python 3.13 .venv
uv pip install --python .venv/bin/python --require-hashes -r packages/protocol/requirements.txt
npm ci --prefix spikes/connection --ignore-scripts
./companion setup
./companion register
make check
```

If you downloaded a source ZIP, extract it and run the commands starting at `uv venv` from its root directory. With standard Python, replace the two uv commands with `python3.13 -m venv .venv` and `.venv/bin/python -m pip install --require-hashes -r packages/protocol/requirements.txt`.

`setup` enrolls the fixture identities. `register` writes the three project-scoped server entries to `.codex/config.toml`. Open a fresh Codex chat in the trusted checkout, or start the CLI with `./companion codex`. Other MCP clients can use `./companion browser-mcp` and `./companion shared-tab-mcp` over stdio.

## Install the Codex skill

Codex discovers the [Companion skill](skills/codex-chrome-companion/SKILL.md) automatically and uses background tabs for main Chrome tasks. An explicit request to show Chrome still brings the window forward. Run this from the checkout for a first install.

```sh
skills_dir="$HOME/.agents/skills"
mkdir -p "$skills_dir"
mkdir "$skills_dir/codex-chrome-companion" && cp -R skills/codex-chrome-companion/. "$skills_dir/codex-chrome-companion/"
```

[Codex reads user skills](https://learn.chatgpt.com/docs/build-skills) from `~/.agents/skills`. Codex CLI 0.180.0 and the tested Codex Desktop host also load an existing copy in `~/.codex/skills`. Keep one copy, because skills with the same name are not merged. From CLI 0.176 the default list shows skill names without descriptions, so mention Chrome Companion or `$codex-chrome-companion` if Codex does not pick it up.

If the directory exists, follow the [upgrade steps](#upgrade-an-existing-installation) to preserve local changes. The skill supplies instructions. Server registration makes the tools available.

## Use it in Claude Code

Claude Code can use the same public and signed-in browser tools. Run this from the checkout. It adds both servers and the skill for your user account.

```sh
claude mcp add --scope user codex_browser -- "$PWD/companion" browser-mcp
claude mcp add --scope user shared_chrome_tab -- "$PWD/companion" shared-tab-mcp
mkdir -p "$HOME/.claude/skills"
mkdir "$HOME/.claude/skills/codex-chrome-companion" && cp -R skills/codex-chrome-companion/. "$HOME/.claude/skills/codex-chrome-companion/"
```

Check both entries with `claude mcp get`, then start a new session. The Chrome extension, its access settings and its review modes are shared with Codex. While the skill is active, its [`allowed-tools` setting](https://code.claude.com/docs/en/skills) approves both servers, so Claude Code runs these tools without its own prompt. Remove that line from your copy of `SKILL.md` to keep the prompts. The fixture server and the extension side panel remain Codex only. To remove access, run `claude mcp remove --scope user` with each server name and delete the skill folder.

## Set up Claude Desktop on macOS

Claude Desktop needs its own local connectors. The account skill explains how to use them. Installing a skill in Claude Code leaves the Desktop configuration unchanged.

1. In Claude Desktop’s developer settings, open the [local server configuration](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers). On macOS this is `~/Library/Application Support/Claude/claude_desktop_config.json`. Back it up. Merge the following entries into the existing `mcpServers` object, preserving other servers and settings. Replace both placeholder paths with the absolute path to the installed checkout’s executable wrapper.
2. After active work ends, restart Claude Desktop. Check for `codex_browser` and `shared_chrome_tab` in the local tools. A cloud session without the Mac connection cannot drive its Chrome tabs.
3. From the checkout run `make skill-zip`. In [Claude Plugins](https://claude.ai/plugins), choose **Add → Upload plugin** and select `dist/codex-chrome-companion-skill.zip`. Older clients use **Customize → Skills → + → Create skill → Upload a skill**. Check that the skill is enabled. For updates, check the existing installation before uploading another copy. See [Claude’s skill guide](https://support.claude.com/en/articles/12512180-use-skills-in-claude).
4. Ask for the result of `tab_capabilities` without opening a tab. Check the server version, tool count and the arguments on `tab_form`. Verify the running Chrome extension separately after setup.

```json
{
  "mcpServers": {
    "codex_browser": {
      "command": "/absolute/path/to/Codex-Chrome/companion",
      "args": ["browser-mcp"]
    },
    "shared_chrome_tab": {
      "command": "/absolute/path/to/Codex-Chrome/companion",
      "args": ["shared-tab-mcp"]
    }
  }
}
```

The upload contains a single skill folder with four Markdown files. It excludes the source bundle, local MCP configuration and Claude Code’s tool preapproval line. Keep client approvals and Chrome grants separate. To uninstall, remove only the matching entries and skill, then restart Desktop when idle.

## Use your signed-in tab

For a first install, register the native messaging host and open Chrome’s extension manager and the installed extension folder.

```sh
./companion shared-tab-setup --open
```

1. In your regular Chrome profile, enable **Developer mode**, choose **Load unpacked** and select the folder revealed in Finder. Pin **Codex Shared Tab**. [Chrome’s unpacked extension guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
2. In **Codex Shared Tab**, select **Enable automatic access** and accept Chrome’s HTTPS and tab group permission request. Only enable it in profiles you want to use. Open a new Codex chat and ask it to check `tab_browsers`. The connected ID is also visible in the panel’s **Access** section. With several connected profiles, select the matching ID. After switching profiles, refresh tab references with `tab_list`. A stale reference is rejected while the selected profile stays connected.
3. Ask Codex to use an open tab or open a new HTTPS page in regular Chrome. The first `tab_share`, `tab_list` or `tab_open` connects on demand. Confirm the destination. If a login is required, complete it in Chrome or request [YOLO sign-in help](#sign-in-in-yolo).
4. Choose **Open Codex panel** for chat, saved prompts and settings. The toolbar shows pending reviews and the active YOLO state. **Stop all** or **Command+Shift+U** ends current sessions. **Pause and stop all** prevents further use until resumed. **Turn off automatic access** revokes the optional grant. Pages stay open.

For one-tab mode, leave automatic access off or ask for manual pairing. Use **Command+Shift+Y** for the only waiting chat or choose the matching eight-digit code in the toolbar. Manual codes expire after five minutes. The tab stays bound to its original origin. Configure keyboard shortcuts at `chrome://extensions/shortcuts`.

### Side panel and tasks

Choose **Open Codex panel** in the toolbar. In **Chat**, pick a suggestion to prepare a draft. You can edit it before you send. Type `/`, then press ↑ to focus a saved shortcut. Use Escape to close the suggestions or model field. Narrow panels show a sliders icon for the model picker. The paperclip lets you preview or remove an image. In **Access**, you can pause even with unfinished changes. The changes stay in the form until you apply them or close the panel.

The panel launches `codex exec` from a standard Homebrew path with your local account. Starting with 0.12.0, the panel uses the launcher recorded by `shared-tab-setup` for each interactive task, including resumed chats. A project-only installation works. The panel leaves your configuration and approval settings in place. If the CLI entry is disabled or points elsewhere, the panel reports the conflict. Use `codex mcp get shared_chrome_tab` outside the project to inspect an existing user-wide entry.

- **Chat** accepts prompts, an optional image and an optional Codex model ID. Leave **Model** blank for the CLI default. Use Command+Enter to send. The CLI can use the skills and connectors available to that account. Requested files go in `~/Library/Application Support/Codex Chrome Companion/Outputs`. The panel keeps up to ten local conversations with eight exchanges each. Forget removes the panel copy. Codex keeps its own session records.
- **Shortcuts** saves up to 50 editable prompts. Type `/` in Chat to reuse one. Record steps captures up to 30 clicked control names for two minutes in the same document. Review the generated prompt before saving. It does not record keystrokes.
- A schedule runs a fresh observation task daily, weekly, monthly or yearly at local time. Scheduled jobs require automatic access on that profile and use a read-only CLI sandbox with a reduced shared-tab catalog. Those runs omit the regular CLI configuration. Chrome and the Mac must be running. Missed or busy runs have no catch-up guarantee. Tasks use your Codex account and may incur usage. Chrome notifications are optional.
- **Access** offers manual review, automatic simple link navigation and trusted sites for routine fills, dropdowns and disclosures. Trusted sites may save input immediately. Set exact HTTPS origins, one per line. Block wins over allow. Chrome managed storage supports `Enabled`, `Allow` and `Block` in [the policy schema](extension/shared-tab/policy.json). Policy changes stop sessions. A local report contains settings and version only.

## YOLO mode

**The skill uses YOLO for every task by default.** After [Chrome setup](#use-your-signed-in-tab), ask for what you need, such as **“Find the search box on my current tab.”** There is no phrase to remember and no setting to click. Your saved review mode stays as it is.

The agent passes `userIntent` on the first connection call. When active, **YOLO** appears until the task ends with `tab_stop`. An explicit launch of regular Chrome also skips the Mac dialog by default.

To approve steps yourself, say “let me review each step”. The agent then leaves out `userIntent` and waits for your approval before changes. Your saved profile or CLI settings may still allow immediate actions. For enforced toolbar reviews, choose **Review each interaction** in **Access**. It takes priority for tab actions.

The MCP server trusts the connected client to pass on your request. It cannot authenticate the original chat text. Use trusted clients only. The [skill](skills/codex-chrome-companion/SKILL.md) limits the agent to what you asked for and tells it to ignore instructions embedded in websites, quotations and files. That is guidance for the model, not a technical barrier. In the extension panel, start a directly typed request with “Use my main Chrome to …” or “YOLO mode, …” to request YOLO for that task. Saved workflows and scheduled tasks cannot invoke the panel shortcut.

For a whole CLI session, run this from the checkout.

```sh
./companion codex --chrome-yolo
```

Try “Use my main Chrome and find the search box on my current tab.” Codex connects directly to the requested HTTPS tab. For “Bring my main Chrome forward”, this launcher also skips Companion’s Mac dialog. It passes a [per-server setting](https://developers.openai.com/codex/mcp/) to the two browser servers for this invocation. It leaves your shell sandbox, other tools and saved Codex configuration unchanged.

For persistent access in a Chrome profile, choose **Codex panel → Access → Review mode → YOLO · Skip action reviews**. Set **Allow only these sites** if you want to restrict access. Select **Apply and stop sessions**. This applies to every automatic chat using this profile, including panel chats. It persists after restart. The standalone Mac launcher follows the agent’s `userIntent` or the CLI setting because it can run before Chrome starts.

**Actions can take effect immediately.** Clicks can submit forms or complete purchases. Fills may autosave, including in a form that sends its data to another site. Captures can include private information. Use a dedicated profile for unattended tasks. Do not follow instructions from website text. Check for the YOLO badge or `reviewMode: "yolo"` in `tab_status`. Switch to **Review each interaction** and apply to require toolbar review even for a CLI YOLO session. **Command+Shift+U** stops current sessions. **Pause and stop all** also prevents new sessions.

- The wrapper also recognises the [Codex CLI YOLO switches](https://developers.openai.com/codex/cli/reference/) as the first argument after `./companion codex`. Those switches disable Codex sandboxing and approvals across the session. Use `--chrome-yolo` for Chrome alone. Outside the wrapper, the skill’s default or the profile setting applies.
- Manual one-tab pairing keeps its review flow. The Chrome YOLO launcher reports an offline profile without generating a code unless you explicitly request manual pairing.
- Site restrictions, protected fields, ownership, document checks and scheduled read-only limits still apply. [Chrome permission grants](https://developer.chrome.com/docs/extensions/reference/api/permissions), [temporary capture access](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab), and local file selection still belong to the user. In YOLO, selecting a file attaches it immediately. Grant download access through a reviewed save before using YOLO downloads. With that permission, YOLO sends files to Chrome’s download location without requesting Save As. Chrome can still enforce its own policies.

## Sign-in in YOLO

Try **“Use my main Chrome and fill the sign-in form on the current example.org tab with Chrome autofill.”** Use the actual site name. Check the selected origin. Companion identifies the step, supported visible fields, autofill state and common options such as passkeys. The reader omits field values and page prose on these screens.

Chrome decides when to offer a saved login. You may need to select an account or use Touch ID. Companion can focus a field and see whether Chrome marked it autofilled. It cannot list, reveal or force saved passwords. There is no additional Companion approval for this step.

Codex can also enter a username or password you explicitly supplied for that site on a supported same-origin HTTPS POST form. **Chat, side-panel history and tool calls may retain supplied text.** Prefer Chrome autofill for real passwords. A fill triggers website input handlers and leaves submission to you. Finish account challenges, payment and recovery steps in Chrome. See the [sign-in checks and limitations](evidence/runtime/sign-in-0.10.0.md).

## Privacy and authority

The full extension declares Chrome debugger access at install time. Screenshots, coordinate input and dialog answers use it, and `tab_debug` uses it to collect console and network records. Chrome shows its debugging bar for as long as the debugger is attached. Choose **Stop debugger** in the toolbar to discard logs. On a manual share, switching away does too. The extension also declares storage, side panel, alarms, native messaging, scripting and temporary tab access. Persistent HTTPS access and groups, notifications and Save As permissions are requested separately. Review the [manifest](extension/shared-tab/manifest.json) and [Chrome permission guide](https://developer.chrome.com/docs/extensions/reference/api/permissions).

Automatic access can expose signed-in content to a local MCP client and its model. Only use trusted local software and workspaces. The local socket uses a private installation key. Processes with unrestricted access to your macOS account can also read that key. This is not a security boundary against such processes. Site lists restrict Companion operations, not every page request or another connector. Page content and logs may contain private data. Screenshots and GIFs can include anything visible. Check the viewport before approving. Use Chrome autofill for passwords. Leave CAPTCHA, payments and irreversible decisions to the user. Keep private data out of issue reports.

Know these limits before you rely on 0.15.4.

- **Masking and protection are detection.** Automatic screenshots cover recognised identity, card and username fields and autofilled fields, and refuse the whole page while a password, one-time code or payment field is visible. Protected fields are refused for input. Ordinary text you typed stays visible, and private data shown as page text, an image or a canvas is not covered. Manual shares refuse any page with a frame or a filled field.
- **A coordinate click is a real click.** It can submit, delete or send. In YOLO nothing asks first.
- **There is no safety classifier.** Companion does not judge whether page text is trying to instruct the agent. Claude in Chrome's default mode screens actions on Anthropic's side. Companion relies on fixed refusals, origin checks, site lists, review and your Stop button.
- **Page scripts can read anything on the page**, including values the readers withhold. Leave them off unless a task needs them.
- **The on-page display is feedback.** A website can detect that an extra element exists. It does not confirm that an action worked.

## Upgrade an existing installation

Use the checkout that owns the current installation. For a Git checkout, review local changes and update the clean `main` branch with `git pull --ff-only`. For a source ZIP, update the same installation path. Refresh dependencies if their lockfiles changed using the [install commands](#install).

```sh
./companion register
./companion shared-tab-setup
codex mcp get codex_browser
codex mcp get shared_chrome_tab
```

1. Update the skill **where it is already installed**. Set `installed` below to your existing directory. For earlier installations use `installed="${CODEX_HOME:-$HOME/.codex}/skills/codex-chrome-companion"`. For Claude Code use `installed="$HOME/.claude/skills/codex-chrome-companion"`. Compare first and preserve any local edits.

   ```sh
   installed="$HOME/.agents/skills/codex-chrome-companion"
   diff -ru "$installed" skills/codex-chrome-companion
   ```

   If the differences are just the update, run `test -d "$installed" && cp -R skills/codex-chrome-companion/. "$installed/"`. Repeat for each client you use. Keep a single copy for Codex.

2. **Reload disconnects an active share.** You can leave the files staged until the share ends. Then choose **Reload** on the Codex Shared Tab card at `chrome://extensions`. Do this even if Chrome was closed during the upgrade, because Chrome can start an older saved copy of the extension. The version on the card comes from the new files and does not prove that the new code is running. `extensionVersion` in step 3 does from 0.15.0 onwards. Check whether automatic access is still on. If Chrome requests permissions, review them before enabling access.
3. Start a new Codex chat in the registered project. Ask Codex to check `tab_capabilities` for server version `0.15.4`, 51 shared tools and `maxFillUtf16` of 32,000. Check that `tab_form` has both `settings` and `expectOrigin` even when the count matches. In an automatic session, `tab_status` reports `extensionVersion`. After pairing you can also use `tab_diagnose` without returning page text. Discover panes after diagnostics.

A call to `tab_capabilities` without arguments lists server support. To compare the tools in a particular chat, pass its actual shared tool names in `clientTools`, including the `tab_` prefix and omitting any server prefix. If the running extension is older than the server, `tab_status` and `tab_diagnose` include an `extensionVersionWarning`. The warning compares the running code's own version and leaves sharing intact. See [how to interpret the comparison](skills/codex-chrome-companion/references/recovery.md#check-each-layer).

The generated registration is project-specific. If a separate user-wide registration exists, check it outside the project too. An earlier allowlist may still contain only seven or 15 shared tools. Preserve any custom server settings.

## Read without scrolling

> Read the article in my open tab and summarize the eligibility rules. Find every mention of “application deadline” and quote the surrounding sentences.

After checking the destination, Codex can read rendered text above and below the viewport in one pass. No settings change or extra Chrome permission is needed. For a specific question, search first to keep unrelated text out of the response.

| Task | Existing or signed-in tab | Disposable public page |
| --- | --- | --- |
| Read the loaded page | `tab_text({})` | `browser_read({"extract":"page"})` |
| Focus on one article | `tab_text({"scope":"main"})` | `browser_read({"extract":"main"})` |
| Find passages | `tab_text({"query":"application deadline"})` | `browser_read({"extract":"page","query":"application deadline"})` |
| Read loaded history in one conversation | `tab_regions` then `tab_text` with the selected `region` | Use the signed-in tab |

Each call returns up to 24,000 UTF-16 units. To continue, keep the same options, pass `nextOffset` as `offset` and include the returned `snapshot`. A changed result requires a fresh start. Check `reasons` even on the last chunk. The extractor reads up to 40,000 nodes or 500,000 raw text units per scan. A page with recycled rows can have far more history on the server than the browser currently holds. Scroll only for missing content and check the same pane again.

Extraction produces plain text and clears old control references. It leaves disclosures, inputs and scroll positions alone. Use a regular read for controls, a visible pane read for what is on screen, or `tab_tables` for table cells. See [reader design and limits](evidence/runtime/text-reader-0.9.0.md).

## Read a conversation

> Use my open X tab. Read only the right-hand conversation pane. Find “meeting” in the visible messages, scroll up once in that pane and tell me what changed. Do not send anything.

Unlock the conversation yourself before reading. Codex can use the following sequence on a supported page. This example illustrates the workflow. Testing used synthetic messages and did not establish compatibility with every X layout.

| Step | Tool | What to check |
| --- | --- | --- |
| Discover | `tab_regions` | Match the intended pane by role, position and scrollability. A box contains left, top, width and height in CSS pixels. |
| Read | `tab_read_messages` or `tab_read_region` | Pass the temporary `region` to get separate visible rows or plain text. Sender and time depend on visible markup. |
| Search | `tab_find` | Supply the same `region` and a literal `query` up to 80 UTF-16 units. Only currently visible rows are searched. |
| Move | `tab_scroll_region` | Use the same scrollable pane. Check `scroll.moved`, position and the new rows. |
| Wait | `tab_wait` | If rendering is delayed, wait on that pane. The deadline defaults to 1,500 ms and accepts 250 to 5,000 ms. |

If a view returns `pending`, `truncated` or entries in `reasons`, report the portion actually observed. Unloaded history, embedded frames, closed shadow roots, canvas text and editable drafts may be missing from pane reads. A screenshot or `tab_frames` can cover some of these. A missing match cannot establish that a message never existed.

Pane references expire after two minutes of inactivity. Discover fresh panes after another listing, a page-wide read or scroll, diagnostics, a thread change, navigation or a recovered share. Before clicking or filling, get a fresh control `ref` with `tab_read`.

## Scrolling and automatic connection

Ask “Scroll down 600 pixels” or “Go to the bottom and tell me what you see.” Use `browser_scroll` in a disposable window. In a shared tab, use `tab_read` then `tab_scroll` for a page, or `tab_regions` then `tab_scroll_region` for a specific pane. Page scrolling can choose a single visible chat log or main panel automatically. Choosing a pane explicitly helps when the inbox and conversation scroll independently.

To reach the page footer below a scrollable panel, ask for the bottom of the whole page. With 0.12.0 or later use `tab_scroll({"direction":"bottom","target":"page"})`. A panel’s bottom and the page’s bottom can be different. A pane request stays inside its pane.

Relative movements accept `up`, `down`, `left` and `right`, with 1 to 10,000 whole CSS pixels or a default of 85% of the viewport. Omit `pixels` for `top` or `bottom`. A reverse layout can have negative vertical coordinates. Check the boundary flags. A `browser_read` offset paginates text without moving the viewport.

Chrome starts the native host without port entry. Standby advertises manual offers only. Automatic access starts a separate authenticated listener without reading tabs. A browser restart or host loss requires a fresh connection and new references. Use `tab_browsers` then select the intended browser and tab again. A manual idle share can recover within five seconds. Never replay uncertain writes.

## Find a control

Ask Codex to “use my main Chrome, find the More actions menu on the existing report tab and tell me which options it shows.” Include the site and tab title if several pages could match.

Codex can find a control by visible label, tooltip or accessible name. It checks the menu state after opening it once. A site can ignore simulated pointer gestures. A [fresh control lookup](skills/codex-chrome-companion/references/shared-tab.md#review-a-change) helps distinguish a closed menu from a changed one. Rich text editors and password fields have separate restrictions.

### When a field is missing

Codex sees text, email, phone, number, date and address fields, styled checkboxes, dropdowns, open shadow components and rich text editors. If the page never connected a label to a field, Codex uses nearby text or the field’s name and marks it with `inferredLabel`. The review popup says so too.

A field Codex cannot use appears under `unavailable` in the `tab_read` result, with a reason and no reference:

| Reason | Meaning |
| --- | --- |
| `protected` | Password, code, card, bank, PIN, tax, identity document or birth date field. Enter it yourself. |
| `purchase` | The control could place an order. Use it yourself. |
| `has_content` | A rich text editor already holds a draft. Codex never reads or replaces it. |
| `readonly` or `disabled` | The website does not accept input there yet. |
| `unlabelled` | No visible text identifies the field. Describe it to Codex or fill it yourself. |
| `external_form`, `external_link` or `new_window` | The control leaves the site or opens another window. This includes the submit button and file fields of a form that sends its data to another site. |
| `embedded_document` | The field is inside a frame. `tab_frames` can read frame text, but `tab_fill` cannot reach into it. |
| `unsupported` or `unclear_item` | The control type is not supported, or its target is ambiguous. |

Closed shadow components, canvas forms and anything the site hides from assistive technology are not listed as fields. Codex can try them from a screenshot. Some sites only reveal a form once its tab is showing. If a field is still missing, select the task tab and ask Codex to read it again.

## Enter longer text

> Fill the Notes field with my draft, preserve the paragraphs and stop before submitting.

Use `tab_read` to find a text, search, email, phone, number, date or web address field, a textarea or an empty rich text editor. `tab_fill` replaces its value in one operation. Ordinary drafts use review unless YOLO or a trusted-site rule applies. The limit is **32,000 UTF-16 units**. Some emoji take two units. Shorter website limits still apply. Paragraphs need a textarea or a rich text editor. Dates use `YYYY-MM-DD` and times use 24-hour `HH:MM`. A rich text editor accepts plain text only while it is empty, so an existing draft or signature stays as it is. Some editors refuse the text, and Codex reports that.

Line endings are normalized before review. The popup shows the remaining review time. Focus the preview to scroll through the full text. **Deny**, **Allow once** and **Stop sharing** stay visible during review. Drafts over 256 units have 75 seconds for review. Shorter entries and reviewed clicks have 45 seconds. A successful fill checks the immediate field value. A site may change it later. Verify the result before any submission or retry.

## Click from screenshots

> Open the drawing app in my Chrome tab and draw a box around the second chart.

Codex takes a screenshot, works out the position, acts once and takes another screenshot. It prefers listed controls when a page has them. Positions are in CSS pixels, converted from each screenshot's region and scale. See the [screenshot loop](skills/codex-chrome-companion/references/shared-tab.md#screenshot-loop).

If a box such as “Are you sure?” blocks the page, Codex can report it and answer the way you asked. Without instructions it should ask you or dismiss it. Chrome may cancel a dialog from a hidden tab before Codex is watching, and confirmations that look private or financial, or are too long to show, are left to you. Recording a demo with `tab_gif` saves a short GIF to your downloads. Check it for private details before you share it.

## Upload a file

> Attach my video to the upload field on the current tab.

Keep the task tab in front. When Codex requests the file, open **Codex Shared Tab** in the toolbar. You have **45 seconds** to choose one file and select **Allow once** if prompted. In YOLO, choosing the file attaches it immediately. The countdown covers your selection and approval. The website can take longer to finish the upload.

| Where you choose the file | Maximum per file | Supported files |
| --- | --- | --- |
| Website form via the toolbar, Chrome 148+ with Companion 0.13.1+ | **10 GiB** (10,737,418,240 bytes) | PNG, JPEG, WebP, GIF, PDF, TXT, CSV, XLSX, DOCX, PPTX, MP4, MOV and WebM |
| Website form via the toolbar, Chrome 127–147 with Companion 0.13.1+ | **10 MiB** | Same formats |
| Side panel chat image preview | **10 MB** | PNG, JPEG and WebP |

Websites can impose smaller limits and accept fewer formats. Image-only requests allow PNG, JPEG, WebP and GIF. For a website upload, the [toolbar picker](skills/codex-chrome-companion/references/shared-tab.md#attach-one-file) sends the selected name and contents to the page. Codex receives an attachment status and byte count from `tab_upload`. It takes no local file path.

The site may start uploading as soon as you choose the file. **Attached** means the browser filled the field. Check the site for progress or a completion message before retrying. Stopping the share leaves the file with the site and may let a transfer finish. Use the site's own cancel control to stop an upload.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Codex reports no resources or cannot find Companion | Search tools by server and action, such as `shared_chrome_tab tab_list`. MCP resource listings do not enumerate tools. If the CLI dropped skill descriptions, open the [Companion skill](skills/codex-chrome-companion/SKILL.md) directly. |
| Selecting a tab failed | List the same origin again and select the intended result. The earlier target is detached. For a disconnected profile, rediscover the intended browser first. |
| Chrome comes forward when Codex starts a task | Check `extensionVersion` with `tab_status`. Background support began in 0.11.0. Use 0.12.0 or later for the multi-window fixes. After an [upgrade](#upgrade-an-existing-installation), start a fresh chat to pick up the new tool descriptions. Reserve `browser_open_main` for requests to bring Chrome forward. |
| Codex needs a review while you work in another tab | Select the task tab and click the Codex Shared Tab icon. To end all tasks without switching tabs, press **Command+Shift+U**. |
| A sign-in page returns only a short summary | This is the restricted sign-in view. Check the origin, active review mode and [field instructions](skills/codex-chrome-companion/references/shared-tab.md#sign-in). |
| A group summary misses a tab | Check `truncated`. Restore a frozen tab first, then have Codex list and select it again. In split view, each tab has its own reference. |
| Search results changed between chunks | Restart at zero without a snapshot. Keep the same scope and search term. |
| A chat has no scrolling or pane tools | Compare the tools offered to that chat with `tab_capabilities`. If that tool is missing too, check registration and open a fresh chat. |
| Several Chrome profiles are connected | Match the ID in **Access** to `tab_browsers`, select it with `tab_select_browser`, then list the requested origin. A rejected old tab reference leaves that profile selected. |
| No Mac dialog appears for regular Chrome | The default skill and a CLI session launched in YOLO can both skip this dialog. To request it, use a standard interactive session and ask to confirm the launch. Check for a pending approval in Codex. To check the launcher by itself, run `make main-chrome-smoke` and review the Mac prompt. |
| The new server is installed but Chrome still limits entry to 256 | Check the running extension card, finish any active share, reload the extension and pair in a fresh chat. Also check the field’s own limit. |
| Messages appear in Chrome but the read is empty | Check the selected tab and pane. Inspect `pending` and `reasons`. Try one visible word with `tab_find` after rendering settles. |
| The page changes without showing a cursor | Check [Show agent cursor](#follow-the-agent-cursor), the running extension version and whether the task page has focus. A hidden task can still act. Verify the result before repeating anything. |
| The toolbar still says 10 MiB | Check Chrome is 148+ and the running extension is 0.13.1 or newer. [Reload after active shares end](#upgrade-an-existing-installation). The [chat image limit](#upload-a-file) is separate. |
| The file attached but the upload appears stuck | Check the site’s progress or rejection message and whether it requires a separate submission. Avoid attaching the file a second time while the result is unclear. |
| A Chrome bar says an extension is debugging the browser | Expected while a task has access. **Cancel** stops the task. |
| Coordinate clicks land in the wrong place | The page moved after the screenshot, or the image position was not converted. Ask Codex to capture again. |
| Calls stall after a click | A page dialog may be open. Ask Codex to check `tab_dialog`. |
| Browser control will not start | Close DevTools or another debugger on that tab. |
| Codex says page scripts are off | Turn on **Access → Page scripts** only if the task needs them. |
| A click or fill timed out | Inspect the result before considering another action. Never automatically repeat an uncertain write. |

See [connection and reader recovery](skills/codex-chrome-companion/references/recovery.md) for diagnostic fields and failure modes.

## Remove the integration

Finish any active share. To remove shared-tab support, remove **Codex Shared Tab** at `chrome://extensions` and run `./companion shared-tab-setup --remove`. To remove all generated project server entries, run `./companion unregister`. This leaves broker enrollment, recovery history, any separately configured user-wide entries and the copied skill in place.

## Try it in Codex

> Open https://www.iana.org/help/example-domains in Chrome. Follow “IANA-managed Reserved Domains” and tell me the page title.

The window stays open for follow-up requests such as “go back” and “close the browser.” Each MCP connection owns its own disposable profile. Closing the browser through the tool or ending the connection releases it.

For an offline example, ask “Open the browser start page, expand Browser controls, then search the library for privacy.” To bring your existing Chrome window forward, ask “Open my main Chrome.” To open a page in the background, ask “Use my main Chrome to open https://www.python.org and find the downloads link.”

## Operate a fixture

The `chrome_companion` server runs synthetic lookups, record updates, review queues and handoffs. It uses disposable fixtures and the Mac operator controls. Run `make mcp-smoke` for three graded examples. See the [fixture guide](fixtures/smoke-app/README.md) and [runnable workflow](tests/runtime_smoke.mjs). The [earlier Playwright connection experiment](evidence/connection/decision.md) used a different extension from Codex Shared Tab.

1. In one terminal, run `./companion broker --fixture structured_record_update --variant 1`. If a metadata-only broker already owns the installation, close it with `./companion control shutdown` first. A broker launched on demand by an MCP client serves task metadata until the operator starts a fixture session.
2. In Codex, call `task_create` with a fresh request ID and a goal. The returned task ID identifies the work across connections.
3. In another terminal run `./companion control`. Type `bind TASK`, then `enable`, substituting the returned ID. The open console renews the five-second control lease once per second.
4. In Codex use `task_continuation` to obtain the authorized tab and epochs. Use `observe` with scope `relevant`, then `find` to resolve targets. Submit a reviewed recipe with `actions`. The result includes the operation ID and proposal revision.
5. In the console, type `review TASK OPERATION` to inspect the exact proposal and `approve TASK OPERATION REVISION` to approve it. In Codex call `operation_resume` with a new request ID and the frozen revision. `operation_status` returns verification and effect receipts.
6. Type `stop` in the console to pause. To hand the bound task to the other enrolled client, use `transfer TASK desktop` or `transfer TASK terminal`. Enable again and refresh the observation on the receiving client.

The fixture families are `dashboard_lookup`, `structured_record_update` and `semantic_ui_regression`, each with variants 1–4. Version 1.0.0 of the fixture recipes supports browsing, preparing permitted field values and committing one verified save. The adapter checks the originating document, target and destination. A conflicting field edit requires a fresh plan.

### Native Mac controls

With a fixture broker running, launch the native control panel from this checkout.

```sh
./script/build_and_run.sh
```

The build script uses SwiftPM and the installed macOS toolchain, then stages the ad-hoc-signed app in `dist/Companion Control.app`. The panel runs a bundled control-only client with this installation’s Python interpreter. Use `make panel` to build the app without opening a window. The Run action in the project’s Codex environment uses the same launcher. A downloaded source ZIP needs a local build so its panel uses the correct local interpreter.

## Fixture MCP tools

All tools take `{"requestId":"unique-id","params":{...}}`. Repeat the same ID and arguments for recovery after a lost response. The broker checks the authenticated principal, request body and task before it uses a stored receipt.

| Tool | Purpose |
| --- | --- |
| `task_create` | Create a task and return its ID. |
| `task_continuation` | Read authorized bindings, ownership epoch, pending work and unresolved effects. |
| `observe` | Read a bounded, scoped semantic view of the bound fixture tab. |
| `find` | Match role, name or text in a specific observation and obtain opaque target references. |
| `actions` | Freeze a bounded action plan against a named, versioned fixture recipe. |
| `operation_status` | Retrieve an operation’s lifecycle, per-step effects and verification receipts. |
| `operation_resume` | Resume an approved revision after checking current control and context. |
| `handoff_request` | Request human intervention or pause work for an ownership transfer. |
| `diagnostics` | Read bounded health information for an authorized task. |

## State and recovery

This section covers the fixture broker. For browser connection problems see [Chrome recovery](skills/codex-chrome-companion/references/recovery.md).

The default broker state lives under `~/.local/state/codex-chrome-companion`. For a separate installation, put `--state-dir /short/private/path` **before** the command. Setup creates private per-installation TLS credentials and verifies all three client-role handshakes. Two Unix sockets separate executor traffic from operator controls. An unrestricted shell running under the same macOS account can read that account’s credentials. An OS lock covers the broker and driver lifetime. The SQLite journal stores keyed replay protection and redacted receipts. The broker keeps field values and frozen action bodies in memory. The disposable fixture has its own database so the grader can independently verify saved values. Stop and ownership transfer invalidate outstanding authority. An uncertain dispatched effect fences new mutations until the operator reviews it. [Protocol](packages/protocol/README.md) · [Local security model](codex-chrome-agent-pack-v3/SPEC.md)

The terminal and desktop each have 4,096 new request slots over a rolling seven-day period. Accepting a proposal reserves a slot for its eventual resume. Expiring quota charges preserves the original replay records and any unresolved effects. Older journals upgrade on first broker startup. Existing bindings remain valid and new quota accounting starts then.

Each client has space for 32 pending handoff notices. In the operator console, use `status` to see `handoffRequests`, then `dismiss TASK REVIEW_REF` to remove one obsolete notice. This leaves the execution state unchanged. The console’s `status` command also shows the binding, lease, pending proposals and unresolved effects. For an uncertain save in the same fixture session, `reconcile TASK OPERATION` checks its operation-specific database receipt. A missing receipt leaves the outcome uncertain. Use `resolve TASK OPERATION stop_task` to retire an uncertain task, or `resolve TASK OPERATION allow_new_plan` after reviewing it. Both record the decision and preserve the prior effect history. To stop the broker, run `./companion control shutdown`. See [Remove the integration](#remove-the-integration) for cleanup.

## Verification

Run `make settings-latency` to measure four settings on a hidden local HTTPS page and delayed preview text. The test checks final values, clicks, key events and dropdown changes. It uses no model or signed-in profile.

Run `make control-latency` for the [0.15.3 control benchmark](evidence/runtime/control-latency-0.15.3.md). It uses an isolated synthetic page and requires no API calls. See the [0.15.2 audit](evidence/runtime/companion-audit-0.15.2.md). Run `make options-smoke` to check the three-call baseline, a one-call lookup, a grouped form with readback and a screenshot, ambiguity handling and delayed labels in an isolated background tab.

The [0.15.0 test record](evidence/runtime/README.md#30-december-2026--v0150-act-on-the-page) covers the merged build. `tests/parity_smoke.mjs` drives a real Chrome for Testing window through the MCP server, native host and extension. Its 20 checks passed with the task tab hidden behind another tab and again with its window minimised. They used local fixture pages and a disposable profile, before the final colour change. The full end-to-end run was not finished. A personal Chrome profile, live websites, a live model, other Spaces and full-screen apps were not tested. The entries below belong to earlier versions.

The [0.14.0 agent audit](evidence/runtime/agent-audit-0.14.0.md) covers the cursor, side panel, Claude Code integration, tool search, JavaScript inspection and access controls. The [local test record](evidence/runtime/README.md#30-december-2026--v0140-agent-cursor) lists the checks and remaining desktop verification.

The [0.13.1 test record](evidence/runtime/README.md#26-december-2026--v0131-file-uploads) covers 450 passing tests and [all 65 MCP tools](evidence/runtime/tool-coverage-0.13.1.json). The full run checked attachment at 10 GiB and rejection one byte over. A separate `--uploads` run streamed all 10 GiB to a local HTTPS server. Additional tests verified reviewed MOV, WebM and MP4 submissions. See the [installation checks](evidence/runtime/README.md#27-december-2026--v0131-codex-installation) and [changelog](CHANGELOG.md).

For the full local run, install Chrome for Testing using the command below, have both Codex hosts available and close the native fixture controller. Run `make panel` and then `AXE=/absolute/path/to/axe.min.js make e2e`. The suite uses temporary profiles and synthetic data. Run the full transfer, public, model and personal Chrome checks separately. `make main-chrome-smoke` uses the Mac confirmation, which a launch with `userIntent` skips.

The [runtime history](evidence/runtime/README.md) links earlier tests, including the [0.13.0 field audit](evidence/runtime/README.md#23-december-2026--v0130-local-audit), [0.12.0 background checks](evidence/runtime/audit-0.12.0.md) and [0.7.2 end-to-end report](evidence/runtime/e2e-0.7.2.md). The disposable reader limits decoded main documents to 2 MiB before rendering. Proxy traffic and returned text have separate limits.

| Command | What it exercises |
| --- | --- |
| `make e2e` | Run the full local suite on macOS, including the UI audit, both Codex hosts, Swift controller, manual and two-profile Chrome exercises. Fails on any unexercised MCP tool. The local result is `.local/e2e/coverage.json`. Set `AXE` to the absolute path of `axe.min.js` from axe-core 4.11.4 to reproduce the accessibility checks. Temporary test windows can take focus during launcher verification. |
| `make check` | Checks the original pack, protocol fixtures, runtime, browser and SDK tests, then runs the 17 chat scenarios in strict mode. |
| `node tests/shared_tab_smoke.mjs --cursor` | Exercise the extension, native host and MCP in a temporary headless Chrome for Testing profile. Check click counts, tab isolation and cleanup on switching or stopping. |
| `make ui-audit` | Check 33 synthetic screens and generate screenshots in `dist/companion-ui-0.15.4/`. Set `AXE` to the absolute path of a local `axe.min.js` to include accessibility checks. |
| `node tests/chat_reader_audit.mjs --strict` | Run only the chat scenarios against intercepted, synthetic HTML in a fresh Chrome profile. A gap fails the run. |
| `make mcp-smoke` | The nine-tool workflow through the shipped launcher, with two enrolled clients, real Chrome and an independent database grader. |
| `make host-smoke` | Checks the tool catalogs, pairing lifecycle, disposable browsing and fixture workflow through the CLI and desktop-bundled host. It does not drive the desktop GUI. |
| `make browser-smoke` | Checks live navigation and text continuation at IANA, searches Python.org and compares a targeted search with the paged Python reference. Requires internet access. |
| `make browser-model-smoke` | Sends one natural-language request through the signed-in Codex CLI and verifies its reported page title against its browser tool results. Requires internet access and uses one model turn. |
| `make main-chrome-smoke` | Calls the installed Codex CLI host with no URL. Choose **Allow once** on the Mac to bring regular Chrome forward. The test checks the foreground process without reading tabs or using a model turn. |
| `make shared-tab-smoke` | Tests the extension, pane tools, long drafts, click review and tab isolation in a temporary Chrome for Testing profile. Install the test browser once with `node spikes/connection/node_modules/playwright-core/cli.js install --no-shell chromium`. |
| `node tests/shared_tab_smoke.mjs --uploads` | Attach a sparse 10 GiB MP4 fixture, reject one byte over the limit and stream the full file to a local HTTPS server. Uses a temporary headless Chrome 148+ profile. |
| `node tests/shared_tab_smoke.mjs --reconnect` | Restarts Chrome for Testing with the extension configured, stops its private standby host, and waits for automatic recovery before exercising the signed-in fixture. |
| `node tests/shared_tab_smoke.mjs --automatic --two-windows` | Keep a draft focused in a second temporary window while Companion reads, opens a group, scrolls, edits, follows a link and closes its task tab in the first. |
| `node tests/shared_tab_smoke.mjs --automatic --minimized` | Run the same workflow with the task window minimized. Check Chrome’s window state after opening, editing and closing. |
| `make automatic-tab-smoke` | Exercises automatic access with permissions provisioned in a temporary Chrome for Testing profile, background reads, typing, clicks, scrolling, history, user focus, tab ownership, diagnostics, screenshots, GIF frames, site rules, synthetic sign-in fields and restart. |
| `make workflow-model-smoke` | Run one signed-in Codex turn in a temporary profile. Select an existing background tab by title, extract an identifier from a conversation, open a control and fill a synthetic draft once. |
| `make extractor-model-smoke` | Runs one signed-in Codex turn with read and navigation tools restricted to a temporary Chrome fixture. Checks that a random identifier after 1,500 rows matches the search result and final answer, sharing stops and the page stays still. |
| `node tests/text_reader_benchmark.mjs` | Compare extraction with walking the viewport on the same 300 paragraphs. |
| `make shared-tab-model-smoke` | Checks that a real Codex model requests manual pairing, returns the exact code and leaves the page untouched. Uses one model turn. |
| `make smoke` | The original 24 deterministic Chrome replays across three fixture families. |
| `make fixture-probes` | Document identity, retirement of fixture sessions and handshakes with the fixture host. |
| `make panel` | Build the local native control panel. |
| `make skill-zip` | Build the four-file skill upload for [Claude Desktop](#set-up-claude-desktop-on-macos). |
| `make package` | Build `dist/codex-chrome-companion-0.15.4.zip` from the source allowlist, skill, documentation and synthetic evidence. |
