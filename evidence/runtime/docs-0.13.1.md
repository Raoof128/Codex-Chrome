# Documentation review for Companion 0.13.1

27 December 2026 · macOS

This review covers all 43 Markdown files present before this record, plus the skill metadata. The tables distinguish current instructions from dated results. See the [installation checks](README.md#27-december-2026--v0131-codex-installation) and [upload tests](README.md#26-december-2026--v0131-file-uploads) for the evidence behind the changes.

## User and operator guides

| File | Review result |
| --- | --- |
| [README.md](../../README.md) | Added the toolbar workflow, limits by Chrome version, troubleshooting and separate commands for the full suite and HTTPS transfer. Corrected the upgrade example for both Codex skill locations. |
| [AGENTS.md](../../AGENTS.md) | Added upload and verification steps, clarified review requests and updated maintenance history. |
| [CHANGELOG.md](../../CHANGELOG.md) | Recorded the implementation and the later skill installation separately. |
| [SKILL.md](../../skills/codex-chrome-companion/SKILL.md) | Added upload discovery and guidance on checking the active review mode and site response. |
| [agents/openai.yaml](../../skills/codex-chrome-companion/agents/openai.yaml) | Listed upload support in the skill description. Implicit invocation remains enabled. |
| [public-browsing.md](../../skills/codex-chrome-companion/references/public-browsing.md) | Verified nine tools. Clarified the Mac launch prompt for a YOLO session. |
| [shared-tab.md](../../skills/codex-chrome-companion/references/shared-tab.md) | Verified 47 tools, their arguments, toolbar selection, approval and attachment receipts. |
| [recovery.md](../../skills/codex-chrome-companion/references/recovery.md) | Distinguished the toolbar fallback, an older extension still running and the side panel’s image limit. |
| [packages/protocol/README.md](../../packages/protocol/README.md) | Explained why the native frame limit is independent of the selected file’s size. |
| [fixtures/smoke-app/README.md](../../fixtures/smoke-app/README.md) | The three synthetic fixture families retain their own scope and commands. |
| [spikes/connection/model_trial.md](../../spikes/connection/model_trial.md) | The dashboard tuning trial uses a separate fixture gateway. |
| [spikes/connection/retirement.md](../../spikes/connection/retirement.md) | The timeout and driver retirement checks still apply to the fixture driver. |
| [spikes/connection/smoke.md](../../spikes/connection/smoke.md) | The disposable replay command still covers the original 24 runs. |

## Test records

| File | Review result |
| --- | --- |
| [Runtime history](README.md) | Added the full suite, exact byte boundary, separate upload receipts and Codex installation checks. |
| [audit-0.12.0.md](audit-0.12.0.md) | The inventory and test counts belong to the 0.12.0 tree. |
| [sign-in-0.10.0.md](sign-in-0.10.0.md) | The sign-in checks describe synthetic credentials and the tested version. |
| [text-reader-0.9.0.md](text-reader-0.9.0.md) | The recorded extraction limits concern page text. |
| [e2e-0.7.2.md](e2e-0.7.2.md) | Retained the original archive and end-to-end results. |
| [ui-audit-0.7.1.md](ui-audit-0.7.1.md) | Screenshot paths and screen counts refer to that run. |
| [companion-0.7.0.md](companion-0.7.0.md) | The 10 MiB limit was accurate for this comparison. |
| [companion-0.6.0.md](companion-0.6.0.md) | Retained the pane and text-entry test results. |
| [chat-reader-gap-audit-0.5.1.md](chat-reader-gap-audit-0.5.1.md) | Pinned eight source links to the tested revision so later code changes cannot move the cited lines. |
| [companion-fixes-0.5.1.md](companion-fixes-0.5.1.md) | Retained the original fixes and verification limits. |
| [companion-audit-0.5.0.md](companion-audit-0.5.0.md) | The lack of file support refers to that build. |

## Earlier experiments

| File | Scope retained |
| --- | --- |
| [baseline/README.md](../baseline/README.md) | Original comparison plan and link to current setup. |
| [baseline/candidates.md](../baseline/candidates.md) | Candidate configurations for the original comparison. |
| [connection/alternatives.md](../connection/alternatives.md) | Tab identity and alternative adapters. |
| [connection/artifacts.md](../connection/artifacts.md) | The upload restriction described here applied to the experimental driver. |
| [connection/client-discovery.md](../connection/client-discovery.md) | Client discovery results for the earlier host experiment. |
| [connection/decision.md](../connection/decision.md) | Selection and connection findings for that adapter. |
| [connection/follow-up.md](../connection/follow-up.md) | Selected-tab follow-up from the same experiment. |
| [connection/host-fixture.md](../connection/host-fixture.md) | Host-driven synthetic lookup. |
| [contracts/implementation-decisions.md](../contracts/implementation-decisions.md) | Protocol 0.1 decisions for the fixture executor. |

## Original implementation pack

The [v3 pack](../../codex-chrome-agent-pack-v3/README.md) has a checksum manifest. All 133 integrity checks on files passed. The pack and its test inputs remain unchanged.

| File in the pack | Scope retained |
| --- | --- |
| `AGENTS.md` | Operating instructions for the pack. |
| `AGENT_START_HERE.md` | Original implementation sequence. |
| `CHANGELOG.md` | History of revisions to the pack itself. |
| `IMPLEMENTATION_PROMPT.md` | Initial implementation request. |
| `README.md` | Pack contents and validation steps. |
| `SPEC.md` | Protocol 0.1 restrictions and future file handling requirements. |
| `audit-register.md` | Original design risks, including approval of file contents. |
| `contracts/README.md` | Protocol 0.1 wire contracts. |
| `decisions.md` | Scope of the original fixture protocol and deferred features. |
| `industry-review.md` | Comparison at the time of design. |
| `sources.md` | Sources for the original design. |
