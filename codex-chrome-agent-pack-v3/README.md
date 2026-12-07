# Codex Chrome Companion — agent implementation pack v3

Prepared for Raouf on 7 December 2026 (Australia/Sydney).

This is a specification, research and contract-validation pack. It is not an installed browser controller. The browser runtime and comparative performance remain unverified.

## Start

1. Read AGENT_START_HERE.md.
2. Read SPEC.md and the contracts it names.
3. Run the offline validators.
4. Start T01 in work-items.json and proceed only through satisfied dependencies.

The protocol proposal is 0.1. It supports a narrow semantic/DOM slice; images, files, coordinates and advanced frames require later qualified extensions.

## Files

| File or directory | Purpose |
| --- | --- |
| SPEC.md | Normative policy and scope |
| contracts/ | Exact wire shapes, limits and lifecycle |
| fixtures/ | Synthetic valid/invalid contract examples and planned runtime scenarios |
| acceptance.json | R01–R36 and AC01–AC36 evidence obligations |
| work-items.json | T01–T12 implementation DAG |
| experiments.json | P0/P1/P2 continuation comparison and H0–H7 cases |
| decisions.md | Unresolved choices with owners/gates |
| industry-review.md | Current prior-art and differentiation research |
| audit-register.md | Historical design findings and v3 readiness repairs; runtime gates remain open |
| sources.md | Harvard-style primary references |
| evidence-manifest.example.json | Unverified target-environment template |
| validate_contracts.py | Offline schema and declared semantic checks |
| validate_pack.py | Package references, DAG, traceability and optional release-integrity checks |
| CHANGELOG.md | V2-to-v3 changes |
| IMPLEMENTATION_PROMPT.md | Copyable agent task |
| validation-results.json | Actual artifact checks from preparation, with runtime limits |

## Validation environment

Use Python with the dependency in requirements-validation.txt. The pinned dependency records the validation environment used to prepare this pack; it does not select the eventual browser runtime.

~~~bash
python3 validate_contracts.py
python3 validate_pack.py
~~~

For the unmodified release copy, add --check-integrity to validate_pack.py. The pack validator checks the initial planning release, including deliberately unverified runtime fields. Update its release expectations explicitly when the implementation develops; do not change evidence statuses merely to satisfy a check. After intentional edits, regenerate release hashes before asserting release integrity. The hash manifest detects changes relative to this copy; it is not a signed authenticity guarantee. A successful offline check does not establish grants, IPC security, Stop latency, Chrome compatibility or any benchmark result.

No live credentials or personal browser data are included. Proposed repository output directories become real only when their work item creates them.

