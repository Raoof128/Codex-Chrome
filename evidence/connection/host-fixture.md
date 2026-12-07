# Codex host-driven fixture lookup

The terminal Codex executable and the executable bundled in ChatGPT.app each completed a synthetic dashboard lookup through the public app-server API. The terminal host read seed 1 and the desktop host read seed 2. Each navigated to the fixture, read its dashboard, followed the requested case link by its fresh semantic reference, and read the details. The independent SQLite grader confirmed the reported case, status, count, UI path and absence of extra effects. Each host made four MCP calls and zero model turns. [Direct host results](host-fixture-direct.json)

The public app-server client created an ephemeral thread and used its filtered tool catalog and `mcpServer/tool/call` interface. Each host used its own temporary configuration, a fresh headless Chrome profile, a sandboxed browser process, a loopback-only fixture and the locally pinned Playwright MCP server. These checks exercise the browser tool path in the two host executables. The interactive desktop GUI, existing-profile extension connection and cross-client handoff remain unverified. [App-server methods](https://learn.chatgpt.com/docs/app-server)

## MCP revision

In a second run, a stdio relay recorded the proposed revision, the server's selected revision and the client's initialization acknowledgement. Both hosts proposed **2025-06-18**, the server selected **2025-06-18**, and both clients acknowledged it. Each instrumented run also passed its four independent grader predicates. The relay stopped inspecting frames after the handshake. Its receipt stores no raw requests, tool results or browser data. Earlier direct host runs used the upstream server executable with no relay. [Observed handshake results](host-fixture-handshake.json), [MCP initialization protocol](https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle)

## Reproduce

On the target Mac, with the CLI, ChatGPT.app, Google Chrome, Python 3.11+ and Node 22+ installed, run the following from the project root.

```sh
npm ci --prefix spikes/connection --ignore-scripts
python3 spikes/connection/host_fixture.py
python3 spikes/connection/host_fixture.py --measure-handshake
```

During setup at 01:59 UTC on 7 December 2026, two diagnostic runs reached the thread catalog on both hosts and failed on the first navigation. The upstream driver reported a 105-byte Unix socket directory path. Creating private test directories beneath `/tmp` shortened the path and let the driver start. The probe accepts no external URL, profile, task or action input. The results above are regression evidence for the fixture and host path. No comparison timing was collected.
