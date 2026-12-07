# G1 output inventory

The supervised tests used Playwright MCP 0.0.86 and playwright-core 1.66.0-alpha-2026-11-18 on the Mac described in the compatibility manifest. The lab accounts for these channels before a production adapter can be considered.

| Channel | Observation or configuration in this build | Production qualification |
| --- | --- | --- |
| MCP request/response over stdio | The protocol validator caps requests at 65,536 bytes. The fixture client receives the upstream SDK response in memory. The operation schema does not bound the driver's earlier allocations. | Upstream frame/allocation bound unverified |
| Snapshots and returned page text | Headless trials use explicit text snapshots and record their byte counts. Receipts store synthetic answers, step names, route paths and grader results. The extension probe discards source page text and records only test predicates. | Output redaction and completeness across arbitrary sites unverified |
| Base64 images, screenshots, PDF, uploads and downloads | Images omitted from test responses. The fixed recipes have no file or screenshot call. Download-triggered behavior of a real site is outside the test. | Disabled in the proposed executor |
| Browser console, network diagnostics, exceptions and traces | SDK driver stderr is discarded. WebMCP collection disabled, tracing/session/video capture not requested. Driver-originated diagnostic files and browser failures may have independent paths. | No verified all-channel privacy guarantee |
| Driver output, transient snapshots and temporary downloads | Test commands explicitly set an output directory. Headless replay gives each driver a private working directory, HOME and TMPDIR. Browser or macOS caches, crash reports and logs are separate channels. | No verified hard disk quota |
| Existing Chrome state | A private test directory contains the isolated Chrome profile, cache, extension and preferences created by Chrome. The operator selected a tab through the extension UI. No personal Chrome data was used as a fixture. | Teardown and active-tab behavior require separate qualification |
| Evidence and retention | Smoke ledger and grading receipts persist in this workspace for reproducibility. The seven-day retention in the plan applies to the future broker journal. | No live journal or protected production storage installed |

The pinned driver's `--output-max-size` evicts old output files. Eviction happens after writes and cannot enforce a pre-write quota. Origin allowlisting also cannot contain redirects or page-generated traffic. A workflow requiring either guarantee remains unavailable pending independent enforcement. [Pinned MCP options](https://github.com/microsoft/playwright-mcp/blob/v0.0.86/README.md) · [Normative limits](../../codex-chrome-agent-pack-v3/contracts/limits.json)
