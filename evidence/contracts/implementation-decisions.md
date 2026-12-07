# Protocol 0.1 implementation decisions

The distributed v3 pack is preserved under `codex-chrome-agent-pack-v3/`. This interpretation accompanies its implementation.

**Lifecycle aggregation, 7 December 2026.** Section 8's general rule about possible effects applies when ordinary execution stops with unresolved uncertainty. The same section assigns transient execution to `running` and gives a trusted human an explicit `user_resolved` decision. The machine-readable lifecycle lists precisely three states that may carry a possible effect. Accordingly:

- An in-flight step can appear as `running` with `effect: possible`.
- If execution stops with that uncertainty, the operation enters `outcome_unknown`.
- A trusted resolution can retain the possible effect and its history. It cannot turn that effect into verified success or authorize retrying the same call.

This reconciles the general sentence with the specific transition table and both shipped examples. The wire checker cannot authenticate the helper, establish quiescence or validate the truth of an evidence reference. Those obligations belong to the broker. [State table](../../codex-chrome-agent-pack-v3/contracts/operation-states.json) · [Running receipt](../../codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-running.json) · [Trusted resolution receipt](../../codex-chrome-agent-pack-v3/fixtures/positive/result-lifecycle-user_resolved.json)

**Validation runtime.** Both planned frontends can hand raw frames to one Python validator. It uses the supplied JSON Schema vocabulary and the pinned RFC 8785 library. The installation-key callback boundary allows a future broker to supply a protected HMAC key. Implementing a broker, provisioning production secrets and choosing a packaged runtime depend on the connection decision. [Package documentation](../../packages/protocol/README.md)
