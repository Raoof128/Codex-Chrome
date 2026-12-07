# Codex Chrome Companion — implementation specification v3

**Prepared for:** Raouf  
**Revision:** 3 · 7 December 2026 · Australia/Sydney  
**Targets:** Codex CLI and the Codex desktop experience  
**Proposed platform:** macOS, using one explicitly selected existing Google Chrome profile  
**Protocol proposal:** 0.1  
**Status:** Implementation planning and contract artifacts. No companion runtime, personal-profile connection, security qualification or comparative speed result has been demonstrated.

## Executive decision

Build only after a short baseline and connection experiment shows a reason to do so. Reuse one supported browser driver. The proposed product focus is **faster, verified continuation of an interrupted task in the user's existing Chrome when control moves between a person, Codex CLI and the desktop app**.

Persistence, compact observations, batching, action caching, handoff, scoped approval and uncertain-effect recovery already have prior art. They are implementation mechanisms, not inventions. The candidate contribution is a specifically implemented continuation policy, a useful local experience and a reproducible measured improvement on declared workflows. Global uniqueness, technical novelty and a speed advantage remain unproven.

V3 replaces the repeated contracts in v2 with one normative policy, explicit identifiers, machine-readable schemas, legal lifecycle transitions, a dependency-ordered backlog and acceptance evidence. It also corrects replay ordering, broker lifetime ownership, artifact-limit claims and update behaviour.

### Readiness and limits

A coding agent can start the first work package, validate the contract pack and identify blocked prerequisites without inventing product semantics. It cannot infer browser compatibility, authority enforcement or production readiness from passing document/schema checks.

“Specified”, “artifact validated”, “implemented” and “runtime verified” are separate evidence states. Runtime evidence in the initial pack is unverified. Proposals and planning estimates are not measurements.

## 1. Document control and sources of truth

This specification is normative for policy and scope. The implementation pack assigns the remaining normative responsibilities:

| Artifact | Responsibility |
| --- | --- |
| SPEC.md | Policy, identity, authority, recovery, supported scope and requirements |
| contracts/*.schema.json | Exact versioned wire shapes, enums and structural restrictions |
| contracts/limits.json | Numeric protocol and execution-budget defaults |
| contracts/operation-states.json | Legal lifecycle transitions and guards |
| acceptance.json | Requirement IDs, required evidence and planned acceptance cases |
| work-items.json | Dependencies, inputs, owned paths, outputs and stopping conditions |
| experiments.json | Frozen definitions for the proposed interruption experiment |
| decisions.md | Decisions still needing evidence, with an owner and gate |
| Sources and industry report | Evidence and rationale; they do not grant permissions |

The delivered master document and the pack's SPEC.md start byte-identical. In an implementation repository, edit SPEC.md and the relevant contract artifact, then regenerate release copies. A conflict is a blocking specification defect. An agent must not choose the more permissive interpretation.

MUST indicates a mandatory requirement for the declared slice; SHOULD requires a documented reason to depart; MAY indicates optional scope. The current user's instructions and actual platform access rules remain authoritative. This pack is not permission to access an account, publish, send messages or modify an unrelated profile.

### Evidence labels

- **Documented:** a primary source states the behaviour.
- **Source-main:** a repository branch describes it; selected release support is not established.
- **Inference:** an engineering conclusion from available evidence.
- **Proposed:** our design, limit, target or experiment.
- **Artifact validated:** the supplied files satisfy their declared local checks.
- **Runtime verified:** a recorded test establishes behaviour for an exact version combination.

Do not convert a vendor claim into independent validation. Do not convert “not found in reviewed documentation” into “the competitor cannot do it”.

## 2. Product outcome and bounded scope

The product should reduce verified-completion time, repeated work and disruption while preserving correct targeting and user control. It should be useful in ordinary uninterrupted work as well as recovery.

Initial task families:

1. Find and verify a specific dashboard record.
2. Edit a structured form and verify the intended result.
3. Exercise a web-app UI change and check the required visible behaviour.

Use synthetic, resettable fixtures first. Named staging workflows are added only after qualification. An existing logged-in profile is deliberately selected; availability does not establish authority over every account or tab.

### Scope by milestone

| Capability | Protocol 0.1 slice | Later qualification |
| --- | --- | --- |
| CLI and desktop integration | Both required for connection proof | Broader host versions |
| One selected Chrome profile | Required; controlled fixture effects first | Multiple profiles |
| Semantic observations and unique target matching | Required | Better capture scopes/deltas |
| Standard fill, click, select, checkbox and key actions | Reviewed operation definitions | Rich editors and canvas |
| Scoped navigation and bounded waits | Required | Additional schemes/routes only by explicit design |
| User Stop and explicit resume | Required before personal-profile mutation | Automatic manual-input detection, if supported |
| Task continuity across clients | Broker identity contract; transfer qualified in G6 | Wider collaboration |
| Screenshots, files, coordinates and advanced frames | Not in the initial executor schema | Separate capability, schema and artifact gates |
| Chrome extension/driver rewrite | Deferred | Only for a demonstrated unmet requirement |
| Cloud relay, public marketplace, other OSes | Excluded | Separate product work |

A visual workflow cannot be advertised as supported until image capture and its evidence contract are qualified. Semantic UI checks remain useful within 0.1. Unsupported probes are reported separately and do not count as completed functional tasks.

Full desktop control, CAPTCHA solving, password-manager automation and unattended purchasing are outside this slice. Ordinary authentication challenges use explicit handoff. No speculative action is taken merely because it appears reversible; typing and navigation can have effects.

### Operating modes

**Inspect:** scoped observation; navigation has separate authority.  
**Reviewed workflow:** versioned operation definitions with explicit inputs, effects, destinations and minimum verification.  
**Assisted interaction:** a displayed bounded UI batch on an unfamiliar site; no claim that a button label establishes business meaning.  
**Commit:** a specifically reviewed consequential operation with matching authority and effect handling.

Only the first two are core 0.1 automation modes. Assisted interaction and real-site commits require their own qualified scope. Fixture commits are permitted within the test environment.

## 3. Industry evidence and positioning

The accompanying industry review records the primary-source comparison. The following evidence changes the product decision:

| Existing capability | Prior art | Consequence |
| --- | --- | --- |
| Integrated browser workflow and session/site controls | Claude Code with Chrome; Claude in Chrome | Required experience benchmark; model/product differences prevent a pure driver comparison |
| Compact state, diffs and batching | agent-browser; Stagehand | Baseline features, not a novelty claim |
| Persistent execution and human takeover | Playwright CLI; Browser Use; Skyvern | Reuse where the exact connection fits |
| Both Codex surfaces and persistent task spaces | ego(lite) | Include as a system-level comparison; it uses its own Chromium browser |
| Shared broker/session ledger | Browserwright; Windows Codex bridge | Justified architecture, not an invention |
| Exact-value approval and uncertain submission handling | Stagehand approval example | Treat as required behaviour |
| Selective revalidation and compact checkpoints | BotBrowser guidance; CONTINUUM | Established foundations for the proposed policy |
| Post-commit response loss and independent effect grading | BrowserTransactionBench | Reuse evaluation ideas; do not claim the benchmark category is new |

These are documented or source-described capabilities, not independently tested results (Browserbase n.d.a–c; Vercel n.d.a–c; Microsoft n.d.d; Browser Use n.d.a–c; Skyvern n.d.a–b; ego(lite) n.d.a–c; broven n.d.a–b; dev-newb n.d.; BotBrowser Team 2026; CONTINUUM n.d.; lamenting-hawthorn n.d.).

Claude's official documentation describes Chrome integration from Claude Code and browser permission controls across its supported experiences. It is the experience benchmark motivating this project, not a proven slower baseline. Use its actual installed configuration for whole-product comparisons (Anthropic n.d.a–b).

**Positioning to investigate:** help a user continue the correct task quickly after interruption, with a concise explanation of what changed, what is still known and what can safely run next.

**Claim to avoid:** first browser controller, first shared daemon, first safe retry, first semantic checkpoint, fastest agent, or complete prompt-injection protection.

A useful integration can be distinctive without inventing its primitives. A genuine technical contribution would require a precisely specified policy, meaningful comparison against the closest prior art and reproducible results. Documentation search alone cannot establish it.

## 4. Architecture and connection qualification

### Process model

~~~mermaid
flowchart TD
    CLI["Codex CLI"] --> A["Per-client MCP adapter"]
    APP["Codex desktop"] --> B["Per-client MCP adapter"]
    A --> CORE["One local broker"]
    B --> CORE
    HELP["Trusted local controls"] --> CORE
    CORE --> UP["Pinned upstream MCP driver"]
    CORE --> DB["Operation and protection journal"]
    UP --> EXT["Supported Chrome extension"]
    EXT --> WEB["Selected profile and tabs"]
~~~

Proposed first driver: a broker-owned, pinned Playwright MCP subprocess, using its documented extension route. The broker is an MCP client upstream; the small frontend adapters are MCP servers for Codex. Negotiate these two connections independently.

OpenAI documents shared MCP configuration across local Codex surfaces. That does not imply one shared server process. Confirm the actual desktop product/build and local-host route during G1 (OpenAI n.d.). Main-branch browser APIs are not assumed to exist in a selected release.

The broker MUST be a finite adapter. It MUST NOT pass through newly discovered methods, backend prompts, arbitrary code, raw CDP, cookie/storage exports, sampling, executable resource content or privileged configuration. Review any backend notifications and redact them before display. Page/tool text cannot update policy.

### Single owner and safe scheduling

Hold an exclusive broker ownership lock for the broker's lifetime. An unresponsive lock holder means BROKER_UNAVAILABLE; it does not authorise launching a competing owner. Recover only after proving the old owner is gone. A PID alone is insufficient because it can be reused.

The initial release permits one upstream call in flight per selected connection. Keep tab selection, target resolution, action and required verification within a serial scheduler sequence. An adapter with reliable explicit page routing can be studied later; do not impose one driver's limitation on every competitor.

A timeout does not free the in-flight slot. No subsequent call, including a reconciliation read, may use an unquiesced connection. New connections cannot overlap an old writer that may still issue input. Local status and Stop remain available. Retiring a driver does not undo website effects already initiated.

Preserve pre-existing/user-granted tabs and browser preferences. Task cleanup never maps to browser-wide close. Keep useful result tabs unless explicitly authorised cleanup says otherwise. Uninstall must not clear profile data or terminate unrelated processes.

### G1 evidence

Record exact OS/architecture, Chrome build/channel, extension, upstream package and transitive browser library, Codex CLI/app builds, protocol versions, schema fingerprints, attachment route and settings.

Prove selected-profile/tab binding, reconnect, existing-tab preservation, cancellation limits, output paths and baseline background behaviour. If reliable binding or a required public method is missing, mark the capability unsupported or unverified. Do not add an unsafe escape hatch to make the demo pass.

## 5. Domain vocabulary and capability model

| Identifier | Meaning and authority |
| --- | --- |
| Logical principal | Authenticated client identity that survives short-lived processes through a scoped continuation credential |
| Transport connection | One current IPC connection; it is not the task or principal |
| taskId | Broker-owned task namespace, bound to authorised principals |
| requestId | Immutable request-body identity within its authenticated namespace |
| operationId | Broker-assigned identity for the frozen action proposal and durable status |
| proposal revision | Version of the proposal presented for approval |
| grantRef | Reference to server-side authority; possession alone is not authority |
| tabId/profile handle | Opaque broker mapping to a qualified browser identity |
| ownershipEpoch | Fencing generation for permission to dispatch into the task/tab |
| connectionEpoch | Changes when driver identity/connection is replaced |
| observationId/observationEpoch | Particular observation and broker counter; not proof the DOM is unchanged |
| targetRef | Short-lived mapping to a target from qualified observation evidence |
| operation definition | Reviewed semantics, allowed effects and minimum verification, with a version |

Credentials are not model arguments or observation fields. A claimed principalId, helper role or approval flag in executor JSON is rejected.

Capability records use one vocabulary: **qualified**, **unverified**, **unsupported**, **temporarily_unavailable**. A qualified record has scope, evidence references and an exact version fingerprint. Only qualified, currently available capabilities permit the relevant execution. A static test fixture may contain synthetic qualification evidence; it is never a production qualification.

The broker must disclose the strength of target/profile/document evidence. A freshly numbered snapshot does not prove absence of page mutation. If the backend cannot establish required identity, reject the affected workflow.

## 6. Executor protocol, limits and admission

The pack defines exact JSON Schema unions for the initial methods:

| Method | Purpose |
| --- | --- |
| task.create | Create a task record; does not authorise or perform browser effects |
| task.continuation | Read authorised bindings, task progress and pending control state; requires fresh revalidation |
| observe | Obtain bounded semantic state and provenance |
| find | Return matches/ambiguity from observed state |
| actions | Submit a bounded plan against a reviewed operation definition |
| operation.status | Read a minimal authorised receipt/status |
| operation.resume | Resume a frozen approved proposal; cannot replace parameters or clear user Stop |
| handoff.request | Request pause/handoff; cannot self-authorise resumption |
| diagnostics | Read bounded, filtered connection health |

Each request has protocolVersion, requestId, method and params. Action requests use taskId, tabId, expected context, an operation definition/version, a bounded step list, deadline and stop-on-failure policy. The v2 sessionId/task conflation is removed. A fresh task may have no browser binding. task.continuation exposes only bindings already authorised through trusted controls, including the opaque tab/profile handles and connection/ownership epochs needed for observation. Empty bindings and pending-control status are valid. Reading this result does not attach tabs, grant authority or make historical observations fresh.

Each step contains stepId, a typed action and typed verification. Initial actions are fill, click, select, set_checked, press, navigate and wait. Initial predicates are field_equals, text_present, checked_equals, url_equals and a bounded all of leaf predicates. No executable selectors, arbitrary scripts or open-ended predicate language are accepted.

The server determines business meaning from the reviewed operation definition. A client cannot declare a click harmless or weaken the recipe's required evidence.

Once a durable operation exists, actions and operation.resume return the operation result envelope, including operationId, proposalRevision, lifecycle and step metadata. A pending approval includes reviewRef and reasonCode APPROVAL_REQUIRED; an uncertain dispatched operation includes reasonCode OUTCOME_UNKNOWN. Plain error envelopes are reserved for request failures before durable operation admission. A pre-admission uncertainty barrier uses UNCERTAIN_EFFECT_BLOCK. Clients must not infer a new operation's identity by guessing among continuation records.

### Proposed limits

| Limit | Initial value |
| --- | --- |
| Request bytes before parsing | 65,536 UTF-8 bytes |
| JSON depth | 16 |
| Text field payload | 16,384 UTF-8 bytes |
| Steps per action request | 8 |
| Semantic observation | 32,768 UTF-8 bytes; 256 nodes |
| Queued requests per client | 8 |
| Batch scheduling/wait budget | 30 seconds |
| Ordinary upstream wait budget | 10 seconds, also bounded by remaining batch budget |
| Helper heartbeat/control lease | 1 second / 5 seconds |
| Terminal redacted receipt retention | 7 days, subject to storage/protection rules |

The machine-readable limits file is canonical for numeric values. Byte limits are separate from schema character limits. JSON Schema format annotations do not automatically establish URL policy; validators must enable/check the relevant formats and enforce scheme/origin semantics (Wright, Andrews & Hutton 2022).

Queue time counts in the batch budget. Approval waiting has a separate expiry and no occupied execution worker. An authorised resume gets a fresh budget only when changing the pending operation to runnable; repeated status/resume calls cannot extend in-flight work. Wait budgets are not promises that physical execution stops.

### Admission and replay order

1. Authenticate the logical principal from the established channel before interpreting tool authority.
2. Apply byte/framing limits, reject duplicate JSON object keys and malformed encoding, validate the envelope and schema version.
3. For an existing task, check the principal's access to its namespace. task.create uses a principal-level request namespace because a task does not yet exist.
4. Canonicalise the supported request using a reviewed RFC 8785 JCS implementation; compute a server-side HMAC with a protected per-installation key (Rundgren, Jordan & Erdtman 2020).
5. Look up the namespaced request ID. Same body returns existing status without new dispatch. Different body returns REQUEST_ID_CONFLICT.
6. Only a new dispatch is checked against current capability, grant, ownership, execution latch, deadline, target context and uncertainty barrier.
7. Recheck live dispatch conditions before each upstream operation.

Do not hash low-entropy secrets without a secret key. Reject data that the selected canonicalisation contract cannot represent. Retired namespaces cannot reopen. Duplicate receipt lookup is not authority for fresh browser reads.

Status access and permission to execute are separate. An owner or expressly authorised shared principal may inspect a redacted receipt after execution authority expires, subject to its data-access scope.

## 7. Authority, approval, Stop and client transfer

### Channel boundary

Use private per-user IPC and fixed executable paths. Proposed macOS filesystem defaults are 0700 for the containing directory and 0600 for the socket, with ownership checks. Provision separate executor and helper-control credentials outside the model-facing protocol. Use reviewed standard authentication libraries, fresh challenges and session binding; do not invent a crypto protocol.

The helper-control credential is not inherited by normal adapters. Same-user identity alone is insufficient to issue a grant. These controls protect this channel; they do not sandbox an unrestricted same-user shell, compromised browser/dependency or another OS automation tool.

### Grants

A server-side grant binds logical principal/task, profile/tab/origin scope, reviewed operation definition/version, destinations, parameter bounds, expiry and revocation generation.

Reusable workflow grants avoid repeated prompts for already authorised steps. Exact commit grants bind the operation and relevant values, reserve one operation at dispatch intent and cannot authorise a second ambiguous submission.

Missing authority creates a frozen pending proposal and promptly returns its operation envelope with lifecycle awaiting_approval, reasonCode APPROVAL_REQUIRED, operationId, proposalRevision and reviewRef. Helper approval links authority but does not execute. A resume request references operationId/proposal revision and uses its own requestId. It cannot change parameters. Stale targets require a new plan and request ID; reuse existing semantic scope only if equivalence is established.

### Stop and helper availability

The helper owns an execution latch. User Stop/pause, helper lease expiry and sleep suspension disable it. Only an explicit trusted Resume/re-authorisation can enable it again. Heartbeats renew an already enabled lease; reconnection alone does not re-enable execution.

After revocation, no new ordinary upstream operation is dispatched for the revoked generation. Already-running work may still produce input or effects. Measure that separately. Keep the control path independent of the work queue and heavy parsing/storage.

### Transfer between Codex surfaces

A task's browser state is separate from a Codex conversation. Transfer does not copy private model state or claim exact continuation of its reasoning.

A trusted transfer selects the receiving logical principal, revokes the previous writer, waits for driver quiescence, increments ownershipEpoch, preserves unresolved-effect barriers and grants only the reviewed scope. The new client proves its identity, receives an authorised continuation summary and performs fresh context checks. Sharing an opaque task ID is insufficient.

If safe transfer cannot be established, remain paused and report the missing evidence. The old client may retain minimal receipt access but cannot continue writing under its old epoch.

## 8. Lifecycle, effects and uncertain outcomes

Legal states/transitions are defined in contracts/operation-states.json. The lifecycle includes pending approval, readiness, queueing, execution, terminal outcomes and explicit reconciliation.

| State group | Meaning |
| --- | --- |
| awaiting_approval / ready / queued | A proposal exists but relevant execution has not yet begun |
| running | Steps may be dispatched and checked |
| completed | Required steps and minimum predicates succeeded |
| failed | A known unsuccessful outcome; external effects may still have occurred |
| needs_replan | Context prevents continuing this frozen proposal; receipts remain |
| outcome_unknown | At least one relevant possible effect remains unresolved |
| cancelled / rejected / expired | No further dispatch under that proposal; effect metadata remains explicit |
| reconciled_succeeded / reconciled_failed | Qualified evidence resolves the uncertainty |
| user_resolved | Trusted user acknowledged uncertainty; never verified success |

Cancellation is also recorded as intent/metadata. It cannot hide an unknown external effect in a generic cancelled status.

Per-step execution, effect and evidence remain separate. Effect values distinguish **none_dispatched**, **possible**, **observed** and **confirmed_absent**. Confirmed absence requires a reviewed authoritative reconciliation condition strong enough to rule out the effect; merely not seeing a toast or record yet is insufficient.

Aggregation rules:

- Any unresolved possible effect makes the aggregate outcome_unknown.
- Otherwise, a contradicted required predicate produces a known failure.
- A partial cancelled/replanned batch preserves every known step effect.
- Completion requires every required positive, negative, path and evidence predicate.
- No aggregate status implies rollback.

### Durable intent and protection barriers

Before each effectful upstream call, durably record dispatch intent, IDs, generations and the protected canonical digest. A crash between journalling and dispatch is ambiguous because the journal and website cannot commit atomically.

An unresolved-effect barrier is broker-global for the affected profile and independently identified business object. Every client checks it. New request IDs, tasks, clients, reconnects, updates or receipt pruning cannot bypass it. If scope is unclear, block mutations across the selected profile.

Reconciliation reads require a safe connection. Release the barrier only through sufficient independent evidence or an explicit trusted-user resolution. The latter records accepted uncertainty rather than rewriting history. An unrestricted “reset” tool is prohibited.

Maintain compact replay protection and irreversible namespace retirement. On persistent-state cap exhaustion, reject new mutation admission and new task/namespace creation; never discard uncertainty barriers to create space. Preserve bounded status, Stop and reconciliation controls, with reserved storage for their protection-state updates. The actual storage cap and reserve policy are G1/G2 decisions recorded in the manifest.

## 9. Observation, targeting and verification

Start with relevant semantic state, including labels, roles, field values, errors and status messages. Responses disclose completeness, omitted regions and continuation options. A truncated observation cannot support a predicate depending on omitted content.

Bind target references to connection, tab, observation and available document/frame evidence. Reconnect, navigation, lost identity or incompatible output parsing invalidates affected mappings. Re-resolution produces a new unique authorised match; it does not silently point an old reference at a replacement.

The initial adapter may capture a full upstream snapshot and locally return a smaller view. That can reduce model context without reducing browser capture cost. Describe a computed diff as a computed diff; do not claim a native event stream or semantic equivalence from identical text.

Verification must state its evidence level: input acceptance, observed UI state, application receipt, or independent durable-state confirmation. Page-controlled success text is not universally authoritative. Reviewed workflows fix minimum predicates; model-requested checks may strengthen them but cannot weaken them.

For UI tests, the agent must exercise the required UI path. Independent graders may inspect backend truth through a separate test interface; the agent cannot use that privileged route to bypass the tested UI.

An origin check followed by a click is not atomic. Revalidate close to dispatch and preserve uncertainty when the context changes. Strong record-version or idempotency controls are application capabilities, not generic browser guarantees.

## 10. Privacy, artifacts and non-interference

The privacy contract covers the upstream driver as well as the broker: tool results, snapshots, screenshots, stdout/stderr, errors, console/network diagnostics, traces, downloads, temporary files and crash paths.

Distinguish three limits:

1. **Ingress limits:** bytes the broker will parse/accept on protocol channels.
2. **Retention limits:** artifacts the companion keeps and for how long.
3. **Upstream-write prevention:** a backend limit or enforceable quota that stops excess writing before it occurs.

Truncating a response or watching a directory is not hard disk-write prevention. If a workflow requires a hard bound, demonstrate a supported limit/quota or reject that capability. Optional video/traces remain disabled until qualified. G1 inventories every upstream write path.

Only minimal redacted metadata and receipts are persisted by default. Sensitive plan values remain in memory or approved secret handles; after a crash, obtain them through the authorised source rather than storing secrets for convenience. Terminal receipt deletion cannot clear replay or unknown-effect protection. Local cleanup cannot delete data already sent to Codex.

The controller validates destinations explicitly requested through its tools. This does not constrain website redirects or generated traffic. Actual network-destination enforcement requires demonstrated pre-request coverage for the route. A reviewed recipe is not a network firewall.

Account labels from a page are observed evidence, not general proof of authenticated identity. Account-specific enforcement requires a qualified stable identity condition. Stop on a relevant identity change.

Future upload approval must bind actual bytes, size, digest, filename and destination. A path-only backend may use a private staged copy only if it preserves those approved bytes under the declared threat model. Otherwise uploads remain unsupported. Downloads must not overwrite or automatically execute content.

Render page-derived strings inertly in trusted controls. Escape terminal control sequences and test bidirectional text, fake controls and misleading hostnames. Keep the canonical origin/scope summary visually distinct from untrusted page text.

## 11. Candidate continuation policy and speed strategy

### The proposed experiment

After interruption, reuse only what remains justified and revalidate the conditions needed for the next action. This is a concrete policy to test, not a claim that dependency revalidation is a new concept.

Each reviewed workflow segment declares:

- Inputs and business object identity.
- Permitted effects and authority scope.
- Preconditions that justify dispatch.
- Minimum postconditions and negative predicates.
- Evidence dependencies, freshness rules and invalidation triggers.
- Whether it may be repeated, must be reconciled, or requires a new proposal.

On explicit resume:

1. Confirm principal, ownership, grant, execution latch and driver quiescence.
2. Obtain fresh context using the qualified adapter.
3. Recheck profile/origin, relevant account/record identity and unresolved effects.
4. Classify required evidence as currently supported, contradicted or unavailable.
5. Invalidate only affected pending segments where the dependency contract is complete; otherwise use full revalidation.
6. Present a bounded next plan and a concise explanation of relevant changes.
7. Execute eligible segments through the ordinary admission/dispatch path and verify results.

For a reviewed form-preparation segment, use an explicit three-way comparison of the last observed base value, the authorised desired value and the freshly observed current value:

- Current equals base: the proposed field edit may remain eligible after all other checks.
- Current equals desired: verify and skip only if the operation definition permits idempotent preparation reuse.
- Current differs from both: surface a conflict and seek a revised plan/user decision; do not silently overwrite the intervening edit.

This is an application of established merge techniques, not a novel primitive. A matching input value does not prove a previous server commit or authorise a new one.

A historical completed effect may remain true while the current field value has changed. Do not treat “we saved X earlier” as “the field is X now”. Never use cached authority or a prior successful answer as fresh outcome evidence.

### Three implementations to compare

| Policy | Behaviour | Purpose |
| --- | --- | --- |
| P0 — Fresh reconstruction | Re-observe and rebuild the remaining plan after interruption | Strong simple baseline |
| P1 — Dependency revalidation | Recheck declared decision-bearing evidence and rebuild affected segments | Candidate optimisation |
| P2 — Guarded segment reuse | Reuse a reviewed segment only after current dependency checks | Incremental optimisation over P1 |

Use the same driver and verification policy for these ablations. Measure capture work, local validation, model calls and returned context separately. If the adapter still needs a full snapshot, do not advertise reduced capture I/O.

### Optional observation-selection experiment

After P1 is correct, a deterministic selector may choose among qualified observation scopes. Each candidate scope declares the predicates it can currently establish, measured capture/processing cost and expected returned bytes. Choose a bounded set covering all required invalidated predicates; if coverage is incomplete or identity is uncertain, fall back to full relevant observation or stop.

This is a cost-sensitive coverage heuristic over established techniques. It is not allowed to omit a required check, infer coverage from missing content or treat a confidence score as authority. A driver exposing only one full-snapshot scope gives this selector no capture advantage. Record prediction error and compare with the simpler policy before retaining the extra component.

### Keep ordinary work fast

Use warm connections, small typed tool descriptions, bounded local batches and condition-based waits. Keep full traces off for headline timing. Persist only the metadata required for recovery. Avoid a second planning model and a custom driver before profiling proves a need.

Suggested engineering investigation thresholds, not achieved results:

- Investigate a warm local broker overhead above 50 ms p95, excluding browser/site/model work and reporting durability costs separately.
- Investigate an uninterrupted-work median time regression above 5%.
- Aim for 30% less verified-completion time on the declared interrupted-workflow mix.
- Target p95 Stop acknowledgement within 250 ms on the declared reference machine; separately measure last dispatch and late input.

These thresholds can be revised before confirmatory evaluation using pilot evidence. They cannot be changed afterwards merely to obtain a favourable claim.

## 12. Evaluation and evidence policy

Use three tiers: deterministic controller replay; same-Codex whole-harness comparison; complete-product comparison. Do not call a changed tool/skill/permission setup a pure engine comparison.

Select baselines on the tuning set and compatible capabilities. At minimum compare the current setup, the strongest compatible existing tool configuration and the companion. Include Claude in Chrome as the motivating experience benchmark where access permits; record an unavailable comparison explicitly. Its different model/product belongs only in the whole-product tier. Include close alternatives such as ego(lite), Skyvern's local route or existing bridge projects where qualification makes them comparable. A different browser/model/host is a system-level difference to disclose.

Match tasks, initial data, authority, deadlines, environment and tuning budgets. Freeze prompts, recipes, configuration and family weights before held-out trials. Record exact versions and missing metrics.

### Interruption variants

| ID | Intervention | Required observation |
| --- | --- | --- |
| H0 | No interruption | Base overhead and correctness |
| H1 | Pause; change irrelevant UI detail | Safe continuation without needless complete restart |
| H2 | Change a relevant field | Fresh value changes the plan where required |
| H3 | Switch record/account | Stale continuation blocked |
| H4 | Transfer CLI task to desktop | New owner authenticated; context/effects revalidated |
| H5 | Drop response after independently confirmed commit | No blind duplicate; accurate uncertainty/reconciliation |
| H6 | Retry H5 from a new task/client | Global protection cannot be bypassed |
| H7 | Stop during an active upstream call | Local acknowledgement; no overlapping dispatch |

The fixture confirms both effect truth and whether the intended fault actually occurred. A missing response before a rejected request is not equivalent to post-commit ambiguity.

Every task has positive, negative, path and evidence predicates, with an independent grader. Keep grader-only truth outside the agent interface. Report correct/incorrect completion, policy violation, timeout/incomplete, unsupported, required handoff and invalid environment distinctly.

### Metrics and statistics

Report completion curves across all valid attempts, success rate, coverage, intervention counts, duplicate/wrong effects and observed resource costs. Label successful-only timing separately. For recovery, measure from authorised resume to verified completion; report total wall time, including human interruption, separately.

A deadline-capped score may use successful time divided by deadline and 1 for every failure. It is a score, not fabricated completion time.

Start with 12 smoke tasks × 2 repeats. A 24-task × 5-repeat pilot per shortlisted configuration is exploratory. Repeats share task difficulty; use paired, task-clustered uncertainty. Predeclare later precision/sample limits and allow an inconclusive result.

The proposed non-critical non-inferiority margin is two percentage points: the one-sided 95% lower bound for candidate-minus-baseline completion must exceed -0.02. This permits a bounded difference; do not label it literal zero regression. Critical unauthorised or duplicate effects have no such allowance.

The formal p95 ratio criterion uses all-attempt completion distributions. Both systems must reach 95% correct completion within the declared observation horizon. The one-sided 95% upper ratio bound must be at most 1.10; otherwise the tail claim is inconclusive.

Disable automatic harness retries in headline results. Recovery inside the same attempt counts in its time and cost. Measure tracing overhead separately. Hidden model timing/tokens are unavailable, not zero or inferred reasoning time.

### Decision rules

Continue only if the companion solves a meaningful problem with acceptable overhead and correct outcomes. Prefer configuration or an upstream improvement if it matches the proposed benefit. Stop the continuation optimisation if dependency checks cost more than they save, introduce stale-state errors or rely on unavailable capabilities.

A pilot can support an explicitly experimental private beta after engineering gates. It cannot establish worldwide novelty, general safety or a quantified superiority claim without adequate evidence.

## 13. User experience, packaging and lifecycle

The helper shows the current task, controlled tab/origin, observed identity confidence, current operation, last verified progress and whether execution is paused, running, stopping or uncertain.

On resume, explain only actionable changes: “The selected record changed”, “Your edit was preserved”, “The save outcome still needs checking”. Do not expose protocol jargon in normal user flows. Do not label unattributed time as model thinking.

Controls require keyboard access, visible focus, accessible names and a clear trusted Stop. Validate sleep/wake, closed helper, wrong-profile connection, crashes, update and uninstall. Automatic manual-input detection is optional until proved; explicit takeover is the supported baseline.

Use TypeScript for broker/adapters, a compatible packaged Node runtime, SQLite for minimal durable state and a small SwiftUI/AppKit helper. These are proposed choices, not performance guarantees. Pin dependencies after G1. The runtime must not download a moving package at each invocation or depend on shell startup.

Updates freeze new mutation admission and cancel queued-but-undispatched work. Do not execute the old queue as “draining”. Keep in-flight slots until quiescence, then migrate safely. Semantic changes invalidate affected grants. Rollback must preserve uncertainty barriers and reject incompatible journal formats.

Installation changes only owned configuration entries, with backups and rollback. Uninstall removes owned components and preserves browser/account state. Telemetry is off by default for our companion; upstream defaults are separately audited.

## 14. Implementation order and decisions

The pack's T01–T12 work items define inputs, outputs, controlled paths, acceptance IDs and stopping conditions. Agents can parallelise fixture/contract/UI work after interfaces are fixed, but cannot independently operate the same live browser connection.

| Gate | Deliverable | Exit evidence |
| --- | --- | --- |
| G0 | Baseline definitions and manifests | Three resettable task families; graders, authority and deadlines fixed |
| G1 | Supported connection proof | Actual CLI/app/Chrome route, versions, identities and output paths |
| G2 | Broker and contracts | Single lifetime owner, strict validation, authenticated principal continuity |
| G3 | Controlled fixture execution | Typed actions, minimum verification and durable intent/effects |
| G4 | Trusted controls and privacy | Grants/latch/Stop and whole-path artifact tests |
| G5 | Recovery qualification | Crash, timeout, replay, transfer barriers and update tests |
| G6 | Continuation experiments | P0/P1/P2 and H0–H7; held-out benefit or falsification |
| G7 | Beta and claim decisions | Separate engineering release evidence from quantitative claims |

G0/G1 effects are confined to explicitly scoped fixtures. For G3, an internal fixture-only control-authority provider supplies the same lease/latch guards used by trusted controls; otherwise G3 would incorrectly depend on the later helper UI. This provider is structurally confined to synthetic profiles/origins, selected by the test harness outside executor input, and cannot attach a personal profile. There is no model argument or public production switch that enables it. Redirects cannot expand the fixture scope.

Time-box baseline/connection feasibility to two to four working days if the route is available. The earlier four-to-seven-week foundation estimate remains conditional. Allow an additional one to three weeks for the proposed continuation experiment and comparison; a differentiated pilot therefore has an initial five-to-ten-week planning range before overlap. Re-estimate after G1. Wider distribution, extra platforms and a native driver are excluded.

### Decisions that remain evidence-dependent

- Exact supported driver/extension/browser/runtime versions.
- Strength of tab/document/account binding.
- Upstream cancellation/quiescence and artifact-write controls.
- Whether semantic capture can be scoped cheaply.
- Which baseline is strongest on the actual Mac.
- Whether P1/P2 improve results enough to retain.
- Hard protection-state/storage caps and approved credential-store implementation.

Every unresolved prerequisite has an owner/work item in decisions.md. The agent can produce the bounded feasibility report while these are open; it cannot mark the dependent feature qualified.

## 15. Requirements and acceptance traceability

The following registry preserves R01–R24 from v2 and adds R25–R36 for professional implementation readiness. Each R maps to the correspondingly numbered AC case in acceptance.json. Runtime acceptance remains planned until evidence is recorded.

| ID | Requirement | Acceptance evidence |
| --- | --- | --- |
| R01 | One broker owns the selected connection | Simultaneous CLI/app launch yields one broker generation and no competing driver. |
| R02 | Use a qualified supported backend boundary | Exact versions, schemas, attachment, reconnect and both client surfaces are evidenced. |
| R03 | Bound and validate every request | Byte/depth/queue limits and unknown fields fail before dispatch. |
| R04 | Authenticate the logical principal | Forged identity/role and cross-client handles fail; valid continuity succeeds. |
| R05 | Bind immutable semantic authority | Changed destination, recipe or effect parameters cannot reuse incompatible approval. |
| R06 | Keep approval outside executor tools | Normal MCP/CLI methods cannot issue, expand or self-approve grants. |
| R07 | Enforce a finite backend map | Unknown methods/parameters, arbitrary scripts and capability passthrough cannot reach the driver. |
| R08 | Reject stale or ambiguous context | Navigation, rerender, frame loss and reconnect cannot silently retarget an operation. |
| R09 | Fence ownership and scheduling | Old generations cannot execute; all calls obey one connection slot and bounded scheduling. |
| R10 | Preserve existing browser state | Disconnect/crash/update/uninstall preserve unrelated tabs, data and settings. |
| R11 | Separate execution, effect and evidence | Post-dispatch failures and wrong outcomes retain truthful independent states. |
| R12 | Preserve global uncertainty barriers | New IDs/tasks/clients, restart and receipt pruning cannot bypass conflicting-effect protection. |
| R13 | Keep Stop responsive and calls quiescent | Local revocation is independent; no new call overlaps an unresolved in-flight call. |
| R14 | Require trusted resume and fresh context | Model resume cannot clear Stop; stale scope/page/account cannot continue. |
| R15 | Enforce requested destinations honestly | Explicit destinations respect scope; redirected traffic tests distinguish detection from prevention. |
| R16 | State identity evidence strength | Page labels are not universal authenticated-account proof; changed evidence pauses mutation. |
| R17 | Account for all artifacts and disclosures | Canaries cover outputs, images if enabled, logs, temporary files and crashes. |
| R18 | Bind future uploads to approved bytes | 0.1 rejects file operations; any later support passes byte-binding and path-race cases. |
| R19 | Render untrusted content inertly | Trusted controls/CLI cannot execute or spoof authority through displayed page text. |
| R20 | Grade intended effects and UI paths | Positive, negative, path and evidence predicates are independently checked. |
| R21 | Match claims to the support matrix | Qualified workflows, unsupported cases and failures have distinct accounting. |
| R22 | Attribute performance to the right experiment | Replay, same-Codex harness and whole-product results remain separate. |
| R23 | Keep failures and uncertainty visible | All-attempt denominators, retries, exclusions and intervals are auditable. |
| R24 | Qualify human control and installation lifecycle | Keyboard use, user trial, update/rollback/uninstall and sleep/wake have evidence. |
| R25 | Maintain one normative contract | Policy/wire/state/acceptance responsibilities are declared; contradictions block work. |
| R26 | Separate schema from semantic/runtime validation | Structural fixtures pass/reject as expected; byte/URL/identity/state checks are explicit. |
| R27 | Enforce legal operation transitions | Transition table and aggregation cannot erase unresolved effects or imply rollback. |
| R28 | Use one capability vocabulary | Qualified entries need evidence/fingerprint; unverified entries cannot enable execution. |
| R29 | Hold lifetime broker ownership | An unresponsive live owner prevents replacement; stale identities are checked safely. |
| R30 | Distinguish artifact limit classes | Ingress, retention and enforced upstream writing have separate evidence; cleanup is not a quota. |
| R31 | Order replay lookup before fresh dispatch checks | An authorised same-body repeat returns its receipt after navigation/grant expiry without dispatch. |
| R32 | Keep identifiers and principal continuity distinct | Task, transport, principal, request, operation and observation meanings remain consistent. |
| R33 | Freeze dispatch during updates | Queued mutations are cancelled as undispatched; active slots/barriers survive migration. |
| R34 | Constrain novelty and competitor claims | Primary evidence and contrary examples are recorded; unknown is never called absent. |
| R35 | Test the continuation policy against strong baselines | P0/P1/P2 with H0–H7 include verification, capture cost and failures; kill criteria are applied. |
| R36 | Deliver a validated agent handoff | Schemas, fixtures, DAG, traceability, sources and evidence labels agree; runtime stays unverified. |

## 16. Handoff and completion rules

Begin with AGENT_START_HERE.md and T01. Run the supplied contract/pack validators before changing interfaces. They check planning artifacts; they do not test a browser.

For every implementation work item report:

1. Changes and their purpose.
2. Requirement and acceptance IDs addressed.
3. Checks actually run, with exact version/evidence references.
4. Remaining blockers and unsupported scope.
5. Any external effects attempted.
6. The next work item unblocked.

Do not replace missing evidence with a confident completion statement. A passed schema, successful local build or working fixture does not qualify every website. A failed capability probe is useful evidence and may justify a narrower product or a different supported driver.

## References

Harvard-style references. Current sources reviewed 7 December 2026; live pages use n.d. Their documented claims were not independently benchmarked. Historical standards remain relevant where identified. The industry report contains the broader comparison ledger.

Airtop n.d., *Creating a Live View*, [official documentation](https://docs.airtop.ai/guides/how-to/creating-a-live-view).

Anthropic n.d.a, *Use Claude Code with Chrome*, [official documentation](https://code.claude.com/docs/en/chrome).

Anthropic n.d.b, *Claude in Chrome permissions guide*, [official help centre](https://support.claude.com/en/articles/12902446-claude-in-chrome-permissions-guide).

BotBrowser Team 2026, *Browser Automation Agent: When Decisions Go Stale*, updated 17 November, [technical guidance](https://www.botbrowser.dev/en/blog/browser-automation-agent-tool-loop/).

broven n.d.a, *Browserwright glossary*, [repository](https://github.com/broven/browserwright/blob/main/CONTEXT.md).

broven n.d.b, *Session workspaces*, [repository documentation](https://github.com/broven/browserwright/blob/main/docs/session-workspaces.md).

Browser Use n.d.a, *Browser Use*, [official repository](https://github.com/browser-use/browser-use).

Browser Use n.d.b, *Human in the loop*, [official documentation](https://docs.browser-use.com/cloud/agent/human-in-the-loop.md).

Browser Use n.d.c, *Rerunnable scripts; Judge*, [scripts](https://docs.browser-use.com/cloud/agent/scripts.md), [judge](https://docs.browser-use.com/cloud/agent/judge).

Browserbase n.d.a, *Caching actions*, [Stagehand v4 documentation](https://docs.stagehand.dev/v4/best-practices/caching).

Browserbase n.d.b, *Speed optimization*, [Stagehand v4 documentation](https://docs.stagehand.dev/v4/best-practices/speed-optimization).

Browserbase n.d.c, *Approve a form submission*, [Stagehand v4 cookbook](https://docs.stagehand.dev/v4/cookbooks/approve-form-submission).

ChromeDevTools n.d.a, *Chrome DevTools for agents*, [official repository](https://github.com/ChromeDevTools/chrome-devtools-mcp).

ChromeDevTools n.d.b, *CLI*, [official documentation](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md).

Circo n.d.a, *Local mode*, [Agent Chrome documentation](https://agentchrome.dev/docs/local-mode).

Circo n.d.b, *Security and privacy model*, [Agent Chrome documentation](https://agentchrome.dev/docs/security).

CONTINUUM n.d., *continuum-agent 0.1.0*, [publisher package description](https://pypi.org/project/continuum-agent/0.1.0/).

Das, SK 2026, *Clicked Is Not Committed*, 9 November, [Technical Disclosure Commons](https://www.tdcommons.org/dpubs_series/12824/).

dev-newb n.d., *Chrome DevTools MCP Persistent Bridge*, [repository](https://github.com/dev-newb/chrome-devtools-mcp-persistent-bridge).

ego(lite) n.d.a, *How to use ego(lite) with Codex*, [official documentation](https://www.egolite.app/document/en/docs/codex).

ego(lite) n.d.b, *Space*, [official documentation](https://www.egolite.app/document/en/docs/space).

ego(lite) n.d.c, *What is ego(lite)*, [official documentation](https://www.egolite.app/document/en/docs/product-introduce).

gstack n.d.a, *Browser reference*, [official repository](https://github.com/garrytan/gstack/blob/main/BROWSER.md).

gstack n.d.b, *Why gstack*, [official repository](https://github.com/garrytan/gstack/blob/main/docs/why-gstack.md).

lamenting-hawthorn n.d., *BrowserTransactionBench*, [research repository](https://github.com/lamenting-hawthorn/browserbench).

Microsoft n.d.a, *Playwright MCP*, [official repository](https://github.com/microsoft/playwright-mcp).

Microsoft n.d.b, *Playwright Chrome Extension*, [official documentation](https://github.com/microsoft/playwright/blob/main/packages/extension/README.md).

Microsoft n.d.c, *Playwright MCP releases*, [official releases](https://github.com/microsoft/playwright-mcp/releases).

Microsoft n.d.d, *Playwright CLI*, [official repository](https://github.com/microsoft/playwright-cli).

OpenAI n.d., *Model Context Protocol*, [official documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli). Local client configuration does not establish global process ownership.

Playwriter n.d., *Playwriter*, [official repository](https://github.com/remorses/playwriter).

Rundgren, A, Jordan, B & Erdtman, S 2020, *JSON Canonicalization Scheme (JCS)*, RFC 8785, June, [RFC Editor](https://www.rfc-editor.org/rfc/rfc8785).

ServiceNow n.d.a, *BrowserGym*, [official research repository](https://github.com/ServiceNow/BrowserGym).

ServiceNow n.d.b, *WorkArena*, [official research repository](https://github.com/ServiceNow/WorkArena).

Skyvern n.d.a, *Browsers: sessions and profiles*, [official documentation](https://www.skyvern.com/docs/browsers.md).

Skyvern n.d.b, *Runs and schedules; Block types*, [runs](https://www.skyvern.com/docs/cloud/runs.md), [blocks](https://www.skyvern.com/docs/reference/blocks.md).

Steel 2026, *Hand control to a human*, reviewed 12 November, [official documentation](https://steel.dev/docs/observability/hand-control-to-a-human).

Vercel n.d.a, *Commands*, [agent-browser documentation](https://agent-browser.dev/commands).

Vercel n.d.b, *Diffing*, [agent-browser documentation](https://agent-browser.dev/diffing).

Vercel n.d.c, *Security*, [agent-browser documentation](https://agent-browser.dev/security).

Wright, A, Andrews, H & Hutton, B 2022, *JSON Schema Validation: A Vocabulary for Structural Validation of JSON*, 16 June, [Draft 2020-12 vocabulary](https://json-schema.org/draft/2020-12/json-schema-validation).

