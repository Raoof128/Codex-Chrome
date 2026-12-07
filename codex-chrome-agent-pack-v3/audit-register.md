# Codex Chrome Companion — design audit register v3

**Latest revision:** 7 December 2026, Australia/Sydney  
**Current target:** Implementation specification v3 and the agent implementation pack  
**Finding count:** 32 historical v2 design findings plus 12 v3 readiness findings  
**Status:** Design repairs specified; supplied contract artifacts validated separately. Runtime acceptance remains open.

## V3 disposition

V3 replaces repeated policy prose with a canonical specification, machine-readable protocol and lifecycle, 36 requirement/acceptance pairs and 12 dependency-ordered implementation packages. The companion remains unbuilt. Passing the offline validators establishes only the checks listed in their reports.

The industry review also changes positioning. Persistent sessions, compact snapshots, batching, human takeover, approval binding and semantic recovery have close prior art. The proposed contribution is a measured improvement in verified continuation across a person, Codex CLI and desktop in existing Chrome. Novelty and speed remain hypotheses.

The historical v2 repair descriptions below are retained for traceability. Where their wording differs, the v3 specification and its named contracts govern. In particular, update handling freezes dispatch and cancels queued-undispatched work; it does not execute a queue as “draining”.

## V3 agent-readiness findings

| ID | Priority | Gap found in v2 | V3 repair | Remaining evidence |
| --- | --- | --- | --- | --- |
| AR01 | High | Repeated normative rules lacked precedence. | One policy specification; explicit schema, lifecycle and acceptance responsibilities; conflicts block affected work. | Maintain agreement through implementation changes. |
| AR02 | High | Example JSON left action/result/observation contracts incomplete. | Strict Draft 2020-12 schemas, accepted/rejected fixtures, typed verification and excluded-feature boundaries. | Runtime validation and enforcement at every adapter boundary. |
| AR03 | High | Lifecycle and aggregate effects were not fully specified. | Legal transitions; independent step execution/effect/evidence; uncertainty precedence; correlated operation responses. | Fault injection around intent, dispatch, receipt, cancellation and reconciliation. |
| AR04 | High | Capability vocabularies disagreed. | Qualified/unverified/unsupported/temporarily_unavailable records, evidence and version fingerprint. | Exact-version qualification before execution. |
| AR05 | High | Startup election could be mistaken for lifetime ownership. | Lifetime exclusive lock; unresponsive live owner returns BROKER_UNAVAILABLE. | Concurrent launch, hung process, PID reuse, restart and no overlapping input. |
| AR06 | High | Retention caps could be mistaken for prevention of upstream writes. | Separate ingress, retention and enforced upstream-write controls. | Backend output-path inventory and any required hard quota. |
| AR07 | High | Live context checks could defeat receipt replay after navigation. | Authenticate and validate, then duplicate lookup, then fresh-dispatch checks. task.create uses a principal-level namespace. | Same-body replay after changed context/expired authority without redispatch. |
| AR08 | Medium | Session, task and authenticated principal identities were conflated. | Distinct names and typed read-only task.continuation; no model-supplied credentials/roles. | Principal continuity, foreign-principal rejection and trusted transfer. |
| AR09 | Medium | Epochs could imply unsupported DOM identity. | Observation counter explicitly differs from document identity; regionRef has one meaning. | Rerender, navigation, ambiguous targets and unavailable identity evidence. |
| AR10 | Medium | “Drain” allowed conflicting interpretations during updates. | Freeze mutation admission, cancel undispatched queue, preserve active slots/barriers through migration. | Update, crash and rollback tests. |
| AR11 | Medium | Work packages lacked exact handoff inputs and evidence obligations. | Portable backlog, owned paths, acceptance IDs, introduction versus qualification gates, first ready task and copyable agent prompt. | Actual outputs and runtime evidence for each completed package. |
| AR12 | Medium | Foundational controls could hide whether there was a worthwhile product benefit. | Small baseline/connection gates, isolated fixture authority, P0/P1/P2 ownership and H0–H7 experiment/stop criteria. | Strong baseline selection and held-out measurements including verification costs and failures. |

All AR repairs are specified. Structural fixtures and package cross-checks are recorded in the implementation pack's validation reports. These statuses do not close the browser/runtime obligations in the last column.

The final consistency pass also corrected the BROKER_UNAVAILABLE enum, the distinction between pre-admission errors and correlated operation results, and control-lease wording for the isolated fixture provider. Protection-state exhaustion now blocks new task namespaces as well as mutations and preserves reserved control/reconciliation capacity.

## Historical v2 review

**Prepared for:** Raouf  
**Date:** 6 December 2026, Australia/Sydney  
**Target:** The first Codex Chrome Companion plan; revised engineering plan v2  
**Scope:** Architecture, integration, security/privacy, evaluation, usability, delivery and release readiness  
**Method:** Full-document review, three independent specialist reviews, primary-source checks and an integrated revision  
**Classification:** Design findings. No implemented product was penetration-tested or benchmarked.

## Verdict

Keep the existing-engine direction. The initial plan needed stronger contracts before it could safely guide work in an authenticated personal Chrome profile.

The revised plan specifies a single local broker, a pinned upstream MCP boundary, truthful cancellation, operation/effect/evidence states, authenticated scoped grants, backend allowlisting, artifact handling and a three-tier evaluation design.

This register tracks **32 review findings**. Some address different aspects of the same underlying problem. They are not 32 discovered code vulnerabilities. The severity indicates the importance of settling the design before the affected work proceeds.

### Status vocabulary

- **Specified:** the revision makes an explicit decision or requirement.
- **Runtime gate open:** implementation and tests must demonstrate the requirement.
- **Qualified limitation:** the design narrows a claim that cannot be guaranteed generally.

All runtime gates remain open. “Specified” does not mean implemented or tested.

## A. Architecture and integration

| ID | Severity | Original gap | V2 repair | Evidence still required |
| --- | --- | --- | --- | --- |
| A01 | Blocker before general implementation | The chosen “supported Playwright connection” had no exact API boundary or release provenance. | Broker-owned MCP client to a pinned Playwright MCP subprocess. Direct-library extension attachment is separately qualified. | G1: exact package/extension/browser combination, tab binding, reconnect and both clients. |
| A02 | High | Shared configuration/core code could be mistaken for one shared browser process. | One per-user broker; separate stdio adapters and short-lived CLI clients. | Concurrent launch produces one broker generation and no competing driver ownership. |
| A03 | High | Existing-tab, browser and process cleanup ownership was incomplete. | Record user vs agent tab ownership; preserve user tabs; prohibit browser-wide close as task cleanup. | Client, broker and driver termination plus uninstall preserve unrelated state. |
| A04 | High | “Failed” combined execution failure and failed outcome verification. | Separate execution, possible/observed effect and evidence status; write dispatch intent before effects. | Faults before/after dispatch and receipt persistence produce honest uncertainty without replay. |
| A05 | High | Stop was stronger in the prose than the upstream cancellation contract established. | Separate wait budgets from abort guarantees, retain uncertain in-flight slots, and require trusted Resume after Stop. | Stop during waits/forms/navigation/hangs; no new driver call while an old call is unquiesced; record later inputs. |
| A06 | High | Stable IDs and incremental observations assumed events/identity the backend might not expose. | Baseline opaque mapping and conservative invalidation; optional capabilities explicitly qualified. | Stale refs, frame loss, reconnect and output-format changes cannot select a different target silently. |
| A07 | High | Ownership lacked fencing, acquisition order and expiry semantics. | Broker generations, lease fencing, conservative serial dispatch and ordered locks. | Old queued work cannot execute after revoke or transfer; no deadlock. |
| A08 | Medium | Two MCP protocol generations were noted but not architecturally separated. | Independently negotiate front and upstream connections; avoid SDK-object coupling. | Manifest records negotiated versions, schemas and cancellation/progress behaviour. |
| A09 | Medium | Profile reuse omitted changes to browser preferences or connection defaults. | A non-interference contract and pre/post settings evidence. | Focus, media preferences, downloads and unrelated tabs remain as intended. |
| A10 | Medium | Schemas lacked bounds and human-approval timeout behaviour. | Versioned envelopes, limits, deadlines, canonical request binding and prompt approval-required responses. | Oversized calls rejected; long approval waits/resume do not duplicate operations. |

**Disposition:** A01 is resolved as an architecture decision but remains a feasibility gate. A02–A10 have specified repairs and open runtime gates.

A key evidence distinction: the current main-branch Playwright API documentation describes an extension endpoint absent from the stable page retrieved during review. The MCP package manifest also identifies a prerelease Playwright dependency. That does not prove the route is unsupported everywhere; it requires checking the selected release rather than treating main-branch documentation as a stable guarantee.

Sources: [stable BrowserType](https://playwright.dev/docs/api/class-browsertype), [main-branch BrowserType](https://github.com/microsoft/playwright/blob/main/docs/src/api/class-browsertype.md), [MCP package manifest](https://raw.githubusercontent.com/microsoft/playwright-mcp/main/package.json), [OpenAI MCP](https://learn.chatgpt.com/docs/extend/mcp).

## B. Security, privacy and authority

| ID | Severity | Original gap | V2 repair | Evidence still required |
| --- | --- | --- | --- | --- |
| S01 | High | References and a “private interface” did not define principal authentication or immutable grant binding. | Established channel identity; separate control role; server-side grants, nonce/digest binding and explicit resume semantics. | Cross-client use, forged approval, changed payload and replay are rejected. |
| S02 | High | Source/destination tracking could imply general DLP or prevention of redirected transfers. | Scope companion-requested destinations; qualify stronger pre-request network enforcement separately. No general DLP claim. | Query/form/popup and encoded requests respect scope; redirected-transfer cases distinguish detection from prevention. |
| S03 | High | “Ephemeral screenshots” ignored upstream writes before the wrapper received a result. | Driver artifact contract, private capped temporary storage and audit of every output path. | Canary inspection of screenshot, trace, console, stderr and crash paths. |
| S04 | High | Origin checks and leases could be read as atomic protection against changing pages. | Dispatch generations, context checks and a residual race limit with uncertain-effect reporting. | Navigate, swap targets and replace frames at the dispatch boundary. |
| S05 | High | Deduplication/restart/cancellation needed a precise effect contract. | Namespaced request IDs, payload HMAC, dispatch intent, fencing and broker-global uncertainty barriers. Protection-state caps block work rather than evict barriers. | Same/different payload replay; new IDs/tasks/clients; restart, pruning and storage-cap injections. |
| S06 | High | Path normalisation did not close the upload time-of-check/time-of-use gap. | Bind approval to actual bytes; buffer or private staged snapshot; unsupported if the adapter cannot preserve those bytes. | Source replacement, symlink swap, mutation and malicious filenames. |
| S07 | High | A generic proxy could expose new unsafe methods or parameter escape hatches. | Finite backend method/argument map; no discovery passthrough or permissive fallback. | Hidden methods, scripts, cookies, filenames, config and new upstream tools are rejected. |
| S08 | Medium | Account labels were not distinguished from authoritative identity. | Profile/origin identity plus explicit account-evidence confidence; stronger claims require reviewed recipes. | Cross-tab account switch, missing markers and misleading names. |
| S09 | Medium | The trusted helper itself displays untrusted page text. | Inert rendering, trusted/untrusted visual separation, terminal control escaping and no automatic executable links. | HTML, ANSI, bidi, fake controls and long-hostname cases. |
| S10 | Medium | IPC framing, queues and resource caps lacked implementable limits. | Versioned envelopes, pre-parse limits, bounded queues and separate control role. | Truncated/oversized frames, nesting, floods and slow consumers. |
| S11 | Medium | Updates could change the meaning of previously approved operations. | Recipe/capability fingerprints, drain/reconcile, grant invalidation and rollback compatibility. | Update while paused, driver drift and incompatible journal downgrade. |
| S12 | Medium | Journal redaction did not cover all disclosure channels. | Filter tool outputs, diagnostics and artifacts; bounded trace opt-in; accurate deletion/transmission limits. | Secret canaries across results, images, logs, URLs, temporary files and errors. |

**Disposition:** S01–S12 are specified. S02, S04 and S08 also carry explicit limitations because universal DLP, atomic browser UI transactions and generic authoritative account identification are not established.

Private sockets and a native helper do not sandbox an unrestricted same-user process. The design's boundary is the companion channel. The revision removes any interpretation that a malicious page is rendered harmless merely by passing through a typed tool.

Sources: [MCP security guidance](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices), [Chrome extension security](https://developer.chrome.com/docs/extensions/develop/security-privacy/stay-secure), [Playwright MCP](https://github.com/microsoft/playwright-mcp), [file input API](https://playwright.dev/docs/input#upload-files).

## C. Evaluation, usability and release

| ID | Severity | Original gap | V2 repair | Evidence still required |
| --- | --- | --- | --- | --- |
| E01 | High | Holding the model fixed was treated as isolating engine speed despite changed tools/skills. | Three tiers: model-free replay, same-Codex harness, complete-product comparison. | Separate local and end-to-end reports with controlled ablations. |
| E02 | High | “No material regression” and tail acceptance had no margins or decision rule. | Predeclared non-inferiority margin and all-attempt p95 criterion; public claims separated from beta gates. | Appropriate intervals; both curves reach 95% completion for the formal tail claim, otherwise inconclusive. |
| E03 | High | A 120-trial pilot could be overread as strong tail/reliability evidence. | Pilot label, task-clustered analysis, predeclared sample cap and precision-based expansion. | Enough evidence for the precise claim, not just a favourable point estimate. |
| E04 | High | Success checks did not fully specify extra effects, durable state or required UI path. | Positive, negative, path and evidence predicates with independent graders. | Wrong-record, duplicate, bypassed-UI and false-toast cases fail grading. |
| E05 | High | Broad benchmark capabilities exceeded the narrow intended first release. | Frozen support matrix; exploratory probes and safe rejection reported separately. | Every release claim matches a qualified capability and workflow. |
| E06 | High | Tracing and test-runner retries could distort time and hide first-attempt failures. | Minimal equal instrumentation; diagnostic runs separate; no automatic harness retries in headline results. | On/off tracing measurement and explicit first-attempt/recovery accounting. |
| E07 | Medium | Hidden model timing and token metrics might be presented as observable. | Observed/estimated/unavailable labels; no inferred reasoning-time claim. | Reports contain missing values rather than invented zeros or estimates presented as facts. |
| E08 | Medium | The native helper's delivery work was underrepresented in the schedule. | Separate fixture-only grant engine from the G4 helper; minimal operation definitions are P0. | Dependency order, actual packaging effort and re-estimate after connection proof. |
| E09 | Medium | Stop responsiveness lacked exact timing boundaries. | Request, receipt, acknowledgement, last dispatch and final in-flight timestamps. | Proposed 250 ms acknowledgement target plus actual no-new-dispatch and input evidence. |
| E10 | Medium | Smoothness relied only on proxy counts; update/uninstall acceptance was thin. | Paired user trials and lifecycle regression tests. | Raouf can regain control, understands status, and install/update/uninstall preserve data. |

**Disposition:** E01–E10 are specified; no benchmark or usability result is claimed.

The proposed 2-percentage-point non-critical non-inferiority margin and 10% all-attempt p95 tolerance are engineering policy choices to freeze before a confirmatory evaluation. They are not universal standards or results. The 30% time reduction remains an ambition.

Sources: [agent evaluation guidance](https://www.anthropic.com/research/demystifying-evals-for-ai-agents), [Playwright tracing](https://playwright.dev/docs/trace-viewer), [Playwright retries](https://playwright.dev/docs/test-retries), [NIST exact binomial intervals](https://www.itl.nist.gov/div898/software/dataplot/refman2/auxillar/exacbino.htm).

## Changes that matter most

### 1. The architecture is now specific enough to investigate

The first engine boundary is an upstream MCP process owned by the broker. A direct library implementation is a measured alternative, not an implicit requirement. Capability and output-format assumptions are written down.

### 2. A failed request no longer means “nothing happened”

Execution, effect and evidence are separate. An uncertain submission cannot be repeated merely by changing its request ID, task or client. Reconciliation reads wait until a safe driver connection is available; local status and trusted controls remain available.

### 3. Stop has an honest contract

The broker prevents new dispatch after revocation. In-flight backend work may finish. Both the acknowledgement and actual browser inputs are measured. A fresh observation is required on resume.

### 4. Privacy covers the upstream tool too

Temporary files, screenshots, stderr, traces and errors are included. Filtering the final model response cannot undo a file the backend already wrote.

### 5. Success is defined before measuring speed

Correctness includes forbidden additional effects and the required UI path. Failures remain in the denominator. A faster but less correct agent cannot silently win through selective reporting.

## Unresolved runtime questions

These are the intended first experiments, not missing user preferences:

1. Does the selected pinned upstream route preserve reliable tab/profile binding on Raouf's actual installation?
2. What are its exact close, cancellation, artifact and background behaviours?
3. Which optional identities/events are exposed through its public interface?
4. Do both Codex surfaces discover and use the companion without configuration conflicts?
5. Can the broker/helper meet the responsiveness target under realistic load?
6. Does the companion improve the three launch workflows enough to justify its overhead?

## Cross-check and references

All 32 findings map to the master plan's 24 acceptance requirements. A final independent pass checked architecture, security and evaluation consistency. It tightened timeout handling, broker-global uncertainty barriers, redirect claims, trusted resume, work dependencies and the all-attempt tail criterion.

The master plan includes the full Harvard-style bibliography and evidence labels for the primary documentation viewed on 6 December 2026. This register's source links identify the supporting documents without treating proposed controls as documented platform guarantees.

## Completion statement

The plan has been enhanced at the design level. It is ready to guide a bounded feasibility stage and the subsequent gated build. Runtime compatibility, security behaviour and comparative performance remain to be demonstrated. No approval, account state or browser setting was changed during this audit.

