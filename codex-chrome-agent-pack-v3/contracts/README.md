# Protocol 0.1 planning contracts

These files define a **proposed companion protocol**. They are not existing Codex, Chrome, MCP or Playwright SDK interfaces. No browser runtime, connection, grant issuer, persistent broker, trusted helper or driver is implemented here.

## Validate the artifacts

From the pack directory, run:

```sh
python validate_contracts.py
```

The script uses Python, `jsonschema` and `referencing`. It registers every schema locally, checks the Draft 2020-12 metaschema, validates the state graph and policy constants, and checks the expected acceptance or rejection of each synthetic fixture. Schema identifiers under `spec.codex-chrome.invalid` are local registry identifiers; the script does not fetch them.

The report deliberately distinguishes artifact checks from runtime execution. `runtimeScenariosExecuted` and `runtimeCapabilitiesQualified` remain zero. Runtime expectations are in `fixtures/runtime-scenarios.planned.json`, with `status: planned_not_executed` and `verificationStatus: not_run`.

## Contract map

| File | Purpose |
|---|---|
| `request.schema.json` | Strict envelopes for the nine proposed executor methods |
| `action.schema.json` | Seven typed actions and required per-step verification |
| `predicate.schema.json` | Four leaf predicates and one bounded, nonrecursive `all` variant |
| `result.schema.json` | Method-specific replies, operation lifecycle, step outcomes and errors |
| `observation.schema.json` | Bounded semantic observations, omissions and reference provenance |
| `capability.schema.json` | Scoped capability records with evidence and version requirements |
| `common.schema.json` | Shared identifiers, epochs, timestamps, lifecycle and error definitions |
| `limits.json` and `limits.schema.json` | Numeric policy and its strict artifact shape |
| `operation-states.json` and its schema | Machine-readable lifecycle transitions and named guard obligations |
| `fixtures.schema.json` | Fixture manifest shape |
| `runtime-scenarios.schema.json` | Planned runtime scenario shape; no passing runtime status is permitted |

All payload objects reject additional properties. Images, files, raw selectors, coordinates, arbitrary code, raw CDP and advanced frames require later, explicitly qualified extensions. Their presence in a capability inventory does not add a protocol method or action.

## Identity, authority and references

The logical principal is authenticated out of band. No executor method accepts a claimed principal, role, approved status or client-supplied risk label. `taskId`, `requestId` and `operationId` have different purposes: task scope, envelope deduplication and durable operation identity. An opaque ID does not confer authority.

An action proposal names `operationDefinitionId` and `operationDefinitionVersion`. The future server resolves its reviewed meaning, permitted effects, grant requirements and minimum verification. A `click` action cannot declare itself harmless. `grantRef` references server-side authority; supplying it does not establish validity.

`connectionEpoch` fences a driver connection. `ownershipEpoch` fences the task writer. `observationEpoch` is only a broker observation counter. It is not a DOM version, a freshness proof or permission to reuse a target after page changes. Runtime validation must bind targets to the authorised task, tab, origin, connection and observation and revalidate the reviewed context before dispatch.

## Bootstrap and continuation

`task.create` creates metadata without a browser effect. The read-only `task.continuation({taskId})` returns the authorised bootstrap or continuation record:

- `taskSummary`, `authorisedBindings`, task-wide `ownershipEpoch` and `capabilityManifestRef`.
- `control` metadata containing `state`, `latch`, `leaseStatus` and `pendingControl`.
- `operationRefs`, `unresolvedEffectRefs` and `remainingOperationDefinitions`.
- `requiresRevalidation: true` in every response.

Bindings expose `profileId`, `tabId`, `connectionEpoch`, `lastObservedOrigin` and `lastObservedAt`. The last two fields are paired historical metadata, or both null. Empty bindings are valid before trusted profile/tab selection. The client waits for that selection; reading continuation cannot attach a browser, issue a grant, transfer ownership or clear a pause.

The future producer must omit credentials, raw conversation transcripts and executable saved target references. Schema checks cannot prove that free text contains no secret or that the caller is authorised. The runtime must enforce those obligations. All unresolved effects must be represented or the read fails explicitly; the producer must never silently truncate them.

An observation's omitted `regionRef` may be returned to `observe.params.regionRef` within its original task, tab and observation scope. It is a read pointer, not an executable target reference. Binding and expiry remain server obligations.

## Outcomes and reconciliation

Operation lifecycle is separate from each step's `execution`, `effect` and `evidence`. A driver acknowledgement does not prove the external effect. An unresolved `possible` effect outranks aggregate `failed` or `cancelled` outcomes. `cancelled` can retain known partial effects, but never an unresolved possible effect.

`confirmed_absent` means reviewed authoritative evidence is strong enough to rule out delayed effects after dispatch. Missing UI state, a missing toast or unchanged field values are insufficient. The validator can require evidence references; it cannot establish their truth.

`user_resolved` records an authenticated trusted decision to stop the task or permit a new plan while acknowledging unresolved history. It never rewrites uncertainty as verified success. `needs_replan` ends the frozen operation: a revised plan uses a new operation. `operation.resume` accepts only an existing operation and proposal revision, not replacement steps or approval data.

Once a durable operation exists, `actions` and `operation.resume` return the operation envelope with `operationId`, `proposalRevision`, `lifecycle` and step metadata. `awaiting_approval` also requires `reviewRef` and `reasonCode: APPROVAL_REQUIRED`. `outcome_unknown` requires `reasonCode: OUTCOME_UNKNOWN` and the unresolved step metadata. The outer `requestId` correlates the result with the submitted request. The fixture validator checks one pending-operation request/response pair for this correlation; it does not prove durable runtime storage.

A plain `error` envelope is reserved for a request failure without an admitted operation. A pre-admission uncertainty barrier uses `UNCERTAIN_EFFECT_BLOCK`; post-dispatch uncertainty must retain its operation envelope. `BROKER_UNAVAILABLE` covers an unresponsive lifetime-lock holder and does not permit starting a replacement driver. Plain `APPROVAL_REQUIRED` and `OUTCOME_UNKNOWN` error responses are rejected by the result schema.

For continuation, the planned three-way field comparison uses base, desired and freshly observed current values. Current equal to base makes preparation eligible under ordinary guards. Current equal to desired permits verify-and-skip only for independently qualified idempotent preparation. Current different from both requires conflict review. None of these cases establishes an external commit.

## What the offline validator checks

JSON Schema bounds characters, not UTF-8 bytes. The script therefore also checks request wire bytes, string UTF-8 bytes, JSON depth, duplicate JSON keys, malformed UTF-8, duplicate step IDs, observation byte size, provenance consistency, aggregate outcome consistency and selected continuation references. JSON roots count as depth one. Observation output uses compact UTF-8 JSON for size accounting; this is **not** cryptographic canonicalisation.

`FormatChecker` is used with explicit protocol timestamp and URI checks because optional JSON Schema format dependencies may be absent. Timestamps follow the protocol's RFC 3339 profile with years 0001–9999 and no leap seconds. HTTP(S) fields receive additional checks for host syntax, credentials, control characters, malformed percent escapes and canonical origin form. Browser interpretation, redirect scope and grant matching remain runtime checks.

The state graph records future guard obligations, including durable dispatch intent, authority, a trusted latch, a control lease, fresh context, ownership, uncertainty barriers and connection quiescence. Graph validation does not execute those guards. A future fixture-only control provider must be structurally isolated to synthetic profiles and origins; no executor flag may enable it.

The 30-second batch budget and 10-second ordinary wait bound waiting, not guaranteed cancellation. Ingress limits, retained data limits and backend-enforced allocation limits are separate. Backend artifact-write controls remain unverified; no upstream disk cap is claimed.

Protection-cap exhaustion blocks new mutations and new task/namespace creation. Bounded status, Stop and reconciliation remain available using reserved protection-state update storage. Live barriers are never evicted to admit work. The exact cap and reserve are implementation decisions for G1/G2.

Future replay protection requires RFC 8785 JCS plus a server HMAC and protected key handling. This pack implements neither cryptographic request binding nor secret hashing. It also does not test runtime grant enforcement, replay protection, cancellation, effect barriers, driver behaviour, authority transfer, packaging, latency or usability. Those remain implementation and acceptance work.
