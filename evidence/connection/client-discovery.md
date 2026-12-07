# Codex host discovery

Both installed host executables initialized the pinned Playwright MCP server and returned the single configured tool. The [observed receipt](client-discovery.json) records their version strings and catalog fingerprints. This is partial T02 evidence for discovery.

| Host | What was exercised |
| --- | --- |
| Terminal Codex executable | Configuration listing and a live app-server catalog request in its own temporary home |
| Codex executable bundled in ChatGPT.app | Configuration listing and the same live request in a second temporary home |

The probe first checks that the local Playwright MCP package version matches the project pin. It then starts each host in a new temporary working directory with an empty Codex configuration store, file-only credential storage and analytics disabled. Each isolated configuration enables only the snapshot tool on the local extension-mode server. It sends the documented app-server initialization handshake and requests the server's tool inventory. It requires a live capabilities record and the exact filtered tool list, with a bounded timeout. Raw logs, tokens, personal paths and tab data are excluded from the receipt. [App-server protocol](https://learn.chatgpt.com/docs/app-server), [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)

From the root of this workspace on the target Mac, run the following commands with the Homebrew Codex CLI and Node on the path, ChatGPT.app installed, and Python 3.11 or newer.

```sh
npm ci --prefix spikes/connection --ignore-scripts
python3 spikes/connection/client_discovery.py
```

No thread, model turn or browser tool was invoked. The interactive desktop GUI, actual selected-tab pairing, profile binding, transfer, cancellation and non-interference still require separate evidence. Discovery grants no browser mutation capability.
