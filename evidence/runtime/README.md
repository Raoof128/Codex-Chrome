# Runtime verification on the target Mac

The v0.2 automatic browser launched a visible Chrome window from a natural-language Codex CLI request, followed an IANA link, read its destination, returned, and closed. The model’s answer matched the browser’s page title. A separate public workflow submitted a Python.org search and opened a verified release result. Both installed Codex host executables exercised the seven tools on the offline start page. [Automatic browser verification](automatic-browser.json)

The original nine v0.1 executor methods use a disposable, locally served fixture. The independent structured-update grader saw exactly one submission and one commit on the intended case. The new owner reopened it and read back the saved values. [Update receipt](sdk-workflow.json) · [Lookup receipt](sdk-lookup.json) · [Queue receipt](sdk-queue.json)

| Check | What ran |
| --- | --- |
| Public MCP workflow | Two official SDK clients started the shipped launcher. They exercised authentication, immutable request IDs, observation and find, frozen proposals, operator review and approval, explicit resume, verified results, pause and transfer. All three workflows passed their independent positive, negative, path and evidence predicates across 109 MCP tool calls. |
| Host compatibility | The installed Codex CLI and the ChatGPT desktop-bundled Codex host each initialized the project’s stdio server, discovered all nine tools and completed task metadata calls. A separate database read confirmed which enrolled principal owned each task. [Host receipt](codex-hosts.json) |
| Browser operations | The adapter ran case lookup, a verified record update and review-queue filtering in real Chrome. Tests also covered a changed document at the same URL, changed form values, Stop during dispatch and a repeat-save attempt. [Browser tests](../../tests/runtime/test_browser.py) |
| Durable recovery | Engine tests cover duplicate IDs, late driver replies, unknown effects, independent commit reconciliation, storage-write failures, expired receipts and transfer. A real broker-kill test waited for driver retirement, then recovered the private fixture scratch directory on the next startup. A separate real-browser test dropped a save acknowledgement, recovered the exact operation’s database receipt and verified a single submission. [Lost-acknowledgement regression](../../tests/runtime/test_save_recovery.py) [Engine suite](../../tests/runtime/test_engine.py) · [Retirement suite](../../tests/runtime/test_retirement.py) |
| Native control panel | The locally signed SwiftUI app bound a task, renewed its lease, displayed the frozen target and verification condition, approved the revision, displayed completion after executor resume, acknowledged Stop and transferred ownership. Closing the window left the fixture paused. [Native panel receipt](native-panel.json) |
| Terminal controls | A real pseudoterminal ran the shipped console. It held the five-second lease across the renewal deadline and sent Stop on terminal EOF. Separate tests checked enrollment, role isolation, duplicate brokers and journal continuity across restart. [Console test](../../tests/runtime/test_operator.py) · [Transport suite](../../tests/runtime/test_transport.py) |
| Earlier deterministic baseline | The direct-driver harness passed 24/24 on fresh seeds, with eight intended saves and zero retries, skips or duplicate effects. [Replay summary](../connection/smoke-runs/run-dmk779/summary.json) |

The source ZIP was extracted to a new directory on the same Mac. A fresh Python environment installed six hash-pinned packages, npm installed the locked Node tree, all three enrolled identities completed mutual TLS, and the newly installed launcher ran the graded workflow. Packaging excludes enrollment, journals, browser profiles, installed dependencies and machine-specific Codex registration.

## Automated checks

`make check` passed 199 tests with zero failures, errors or skips. The total comprises 126 protocol tests, 11 fixture tests, 47 runtime tests and 15 Node tests. The original plan separately passed 905 artifact checks covering the integrity of 133 files. The three public MCP workflow grades and the 24 direct-driver replays are separate from those counts.

## Qualification limits

The existing-profile gate is still closed. In the supervised profile the official extension returned an unselected tab, including when tab grouping was disabled. Tests of the shipped build used a fresh Chrome profile and a loopback fixture origin. The two host checks were model-free. Interactive desktop GUI operation, personal Chrome writes, full upstream disk quotas, sleep/wake on hardware and the proposed continuation speed comparisons remain unqualified. [Connection decision](../connection/decision.md) · [Target environment](../compatibility/manifest.json)

The initial integration exposed a certificate compatibility issue. The system LibreSSL generated explicit EC parameters, which Python’s strict TLS verifier rejected. Enrollment now generates named P-256 keys and performs a full in-memory mutual-TLS handshake with every enrolled client. The transport tests and both host checks passed with verification enabled. [Enrollment](../../packages/companion/security.py)

The fixture capability manifest records the three observed loopback origins, exact-version fingerprint and recipe scope. Each new fixture session gets a fresh, independently checked origin. [Fixture capability manifest](fixture-runtime-v1.json)

## Local implementation choices

The broker and stdio adapter reuse the existing Python validator and SQLite journal. The native panel uses SwiftUI and a signed-bundle control client. Registration is scoped to this checkout. A local Git repository was initialized for the Codex Run action. The build made no commits, remote pushes or global trust changes.
