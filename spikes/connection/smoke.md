# Disposable Chrome smoke replay

Use `make smoke` for the original fixture replays below. To test the current conversation reader, run `node tests/chat_reader_audit.mjs --strict`. For a real toolbar and native-host test with synthetic data, use `make shared-tab-smoke`. See [test prerequisites](../../README.md#verification).

Run the following from the project root on a Mac with Google Chrome installed at its standard application path. Node 22 or later and Python 3 are required.

```sh
npm ci --ignore-scripts --prefix spikes/connection
node spikes/connection/smoke.mjs
```

The runner gets the 24 H0 assignments from the baseline schedule. For each assignment, it creates private synthetic state, starts a loopback HTTP server and launches a fresh sandboxed headless Chrome instance through the pinned Playwright MCP server. It opens the dashboard URL, reads accessibility snapshots, and uses unique semantic references for navigation, selection and typing. The record-update recipe reads the saved case again. A separate Python process compares the visible answer and the route log to the durable state before the task is graded.

Each invocation creates a new directory under `evidence/connection/smoke-runs/`. The environment file records the installed Chrome version, pinned driver packages, operating system, runtime versions and recipe digest. The attempt ledger records elapsed time from client connection through independent grading, including teardown. Each numbered receipt records the tool calls, page paths, answer, individual grading predicates and synthetic oracle for the task. The runner retains every attempted result and exits with status 1 if any attempt fails. The harness removes its disposable working directory after confirmed shutdown and receipt creation. If either shutdown fails, it records a failed attempt, skips grading and leaves that working directory in place.

A single tuning run uses `node spikes/connection/smoke.mjs --tune semantic_ui_regression`. Tuning results go into their own directories. Full smoke runs cover each of the three task families at four seeds and two repeats. These results apply to deterministic replay through local headless Chrome. Existing-profile attachment, Codex client behavior, interrupted workflows and comparative timing require their own experiments.
