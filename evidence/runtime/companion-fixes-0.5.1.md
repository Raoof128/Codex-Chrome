# Chrome Companion 0.5.1

14 December 2026 · macOS · Local remediation of the [six earlier findings](companion-audit-0.5.0.md)

| Finding | Change | Verification |
| --- | --- | --- |
| 01 · Regular Chrome consent | Opening or focusing regular Chrome requires a native Mac decision. The helper displays the normalized destination, accepts a one-use request ID over a private pipe and defaults to Cancel. A mismatch, cancellation, missing helper or 30-second timeout prevents dispatch. The project no longer forces standing approval for this tool. | [Launcher tests](../../tests/connection/main_chrome.test.mjs) exercised missing, stale and rejected decisions using inert adapters. The actual browser dispatch test used an isolated profile. A separate local check constructed the native alert and verified its two buttons and URL without approving a personal launch. |
| 02 · Request capacity | Each authenticated executor has 4,096 slots per rolling seven days. A proposal reserves its own resume slot. Expired charges are independent of replay records. Version 4 journals migrate to version 5 without inferring an owner for old requests. | [Engine tests](../../tests/runtime/test_engine.py) checked restart, exhausted capacity, busy-queue refusal, replay after quota expiry and preservation of uncertain operations after migration. |
| 03 · Document size | The disposable reader streams the decoded main document through a bounded buffer before supplying it to Chrome. It closes the stream on success or failure and replaces transport headers when fulfilling a permitted response. | [Real browser test](../../tests/connection/document_body.test.mjs) applied a 256-byte test budget to fixed-length, chunked and gzip fixtures. Exactly 256 bytes rendered and 257 were refused for all three. The response security policy was preserved. |
| 04 · Fixture workers | The loopback fixture admits at most 16 concurrent requests before starting workers. A five-second network deadline complements the idle timeout. Closing the server interrupts outstanding sockets and joins handlers. A short POST body cannot commit. | [Fixture checks](../../tests/fixtures/test_smoke.py) used a one-worker test ceiling, an absolute deadline and retirement with an outstanding connection. |
| 05 · Proxy accounting | Only authenticated connections consume the disposable session's 1,024-connection allowance. A separate temporary budget allows a burst of 64 incoming handshakes and replenishes at 32 per second. The 32-client concurrency bound remains in force. | [Proxy tests](../../tests/connection/automatic_network.test.mjs) checked rejected authentication, replenishment, the separate authenticated allowance and shutdown with idle connections. |
| 06 · Handoff isolation | Each client gets 32 pending handoffs. The authenticated operator can use `dismiss TASK REVIEW_REF`. The task and notice must both match. A pause still stops the bound session even at capacity. | [Engine tests](../../tests/runtime/test_engine.py) covered independent capacity and mismatched dismissal. [Two-client smoke tests](../../tests/runtime_smoke.mjs) exercise dismissal through the operator CLI before transfer. |

## Verification

- `make check` passed 284 tests. The total covers 126 protocol, 12 fixture, 76 Python runtime and 70 Node tests, with zero failures, errors, skips or cancellations.
- `make host-smoke` passed on Codex CLI 0.177.4 and the desktop-bundled host 0.177.1. Each discovered nine browser and seven shared-tab tools and exercised scrolling.
- `make mcp-smoke` passed all three two-client workflows, including notice dismissal. The 109 calls produced one intended synthetic commit and zero duplicate effects. All 12 independent grading checks passed.
- `make smoke` passed all 24 isolated Chrome replays with zero skips or retries. `make browser-smoke` passed IANA navigation and the Python.org search and release check.
- `node tests/shared_tab_smoke.mjs --reconnect` passed restart, recovery, scrolling, isolation, review and Stop checks in a temporary Chrome for Testing 159 profile. This run observed 383 ms to replace the standby process, 250 ms to restore the idle share and 42 ms for a scroll with a fresh view.

## Scope

The extension update uses the same Chrome permissions. The extension detail page showed version 0.5.1 enabled. The toolbar reported **Local companion connected** and Chrome assigned **Command+Shift+Y**. A new share requires a gesture on the intended HTTPS tab. Ordinary reading, scrolling and idle host recovery retain the existing behaviour.

The document ceiling does not control all renderer memory or subresource sizes. Quota expiry preserves replay digests, so durable journal storage can still grow over time. The local account and its installed application files remain trusted. The native confirmation test did not approve a real personal browsing request. These are local engineering checks, with no independent reassessment or remote release.
