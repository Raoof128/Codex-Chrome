# Baseline candidates and connection questions

G0 documentation review on 7 December 2026. Compatibility and performance require evidence from the selected Mac, browser, extension and installed clients. The G1 decision remains open until that evidence is available.

## Configurations to screen

| Configuration | Evidence from primary documentation | Proposed use |
| --- | --- | --- |
| Current Codex setup | Codex documents local stdio and Streamable HTTP, desktop server setup and CLI server discovery. A cached catalog may precede the first live connection. [OpenAI MCP guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) | Record the actual setup and compare it on both installed surfaces. Verify a live result from each. |
| Configured Playwright MCP Bridge | The extension's first connection prompts for shared tabs or a group. Selecting nothing creates a blank tab. Release 0.0.86 documents resumable groups, single-client tab ownership and browser-wide cookie reads with the updated extension. [Microsoft extension guide](https://github.com/microsoft/playwright/blob/main/packages/extension/README.md), [0.0.86 release](https://github.com/microsoft/playwright-mcp/releases/tag/v0.0.86) | First candidate for a direct same-Codex comparison. Pin the server and extension. Test exact-version ownership, identity and teardown in an isolated fixture. Preserve native approval. |
| Skyvern Agent extension | The local stdio route requires Chrome 138+. On macOS a broker can serve multiple clients. Initial pairing uses an approval page. New sessions default to a new tab. A shared-tab request can also create a new tab when none is available. [Skyvern local extension](https://www.skyvern.com/docs/browsers.md#share-tabs-with-a-local-mcp-server) | Comparable existing-Chrome candidate. Check the selected synthetic tab after every reconnect, ownership transfer and revocation. Restrict probes to the local extension route. |
| Agent Chrome local mode | The publisher documents a loopback MCP endpoint and local storage for screenshot and recording artifacts. [Circo local mode](https://agentchrome.dev/docs/local-mode) | Direct existing-Chrome candidate. Check scoped capabilities and local artifact handling before using it in a family. |
| ego(lite) | The Codex guide describes desktop and terminal integration, task Spaces and a local agent browser. [ego(lite) Codex guide](https://www.egolite.app/document/en/docs/codex) | Measure the shared task subset as an adjacent browser configuration. Record the browser difference explicitly. |
| Claude in Chrome | Claude Code integrates with the extension and documents permission behaviour tied to session mode and rules. [Anthropic Chrome guide](https://code.claude.com/docs/en/chrome) | Whole-product experience benchmark where access permits. Record the model, mode and human prompts. |

For prior art, Browserwright documents a shared daemon and session workspaces. A separate Codex persistent bridge targets Windows x64. BrowserTransactionBench describes independent SQLite effect checks and a post-commit lost-response oracle. These examples constrain novelty claims for the broker and recovery design. Their published descriptions do not supply performance data for this Mac. [Browserwright](https://github.com/broven/browserwright/blob/main/docs/session-workspaces.md), [Persistent Bridge](https://github.com/dev-newb/chrome-devtools-mcp-persistent-bridge), [BrowserTransactionBench](https://github.com/lamenting-hawthorn/browserbench)

## G1 questions and evidence

| Question | Evidence needed from an isolated fixture |
| --- | --- |
| Did both installed Codex surfaces reach the approved existing tab? | Client-specific live observations of a seeded fixture marker and identity binding, plus browser, extension, client and backend versions. Record wrong-profile rejection and which side owns the connection. |
| Can the human switch, move, revoke and reselect a tab safely? | Verify the two fixture tabs have distinct stable identities despite matching names, list reordering, reload and disconnection. Document which changes invalidate target references and require re-observation. |
| Can the controller reliably bind a write to the selected synthetic record and account? | Independent identity evidence before dispatch and a grader check of target and sibling records. Tool list indices, tab titles and snapshot reference numbering alone cannot establish the binding. |
| Can the route retire without affecting unrelated work? | After timeout/disconnect, observe late activity and obtain proof of quiescence before any replacement writer. Use an unrelated synthetic sentinel tab to check teardown and background focus. |
| Which bytes can enter or persist? | Inventory tool responses, stdout/stderr, temp/output paths, logs, screenshots, downloads and crash artifacts. Measure ingress and retention separately from an enforced upstream write cap. Unknown hard caps stay unknown. |
| Can scoped authority be enforced with public interfaces? | Record the permitted finite operations, trusted grant/Stop path and upstream visibility. Playwright documents that its origin filters do not cover redirects. Its own controls cannot establish the companion's redirect confinement. [Playwright MCP configuration](https://github.com/microsoft/playwright-mcp#configuration) |
| Does an existing configuration already meet the workflow goal? | Time the same three fixture families with equivalent authority and independent verification. Keep failed and assisted attempts. Record whether reconfiguration alone meets each unmet requirement. |

Raw execution, broader debugging privileges and a user-facing token are outside the proposed runtime interface. If a required binding, cancellation property or privacy guarantee cannot be demonstrated through a supported path, record the operation and scope that remain blocked.
