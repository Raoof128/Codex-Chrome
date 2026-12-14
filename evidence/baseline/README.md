# Comparing the Chrome workflows

This is the original comparison plan. See [runtime verification](../runtime/README.md) for versioned results and the [project guide](../../README.md) for current installation steps.

The question is how quickly a person and Codex can resume a task and reach its independently verified outcome in the selected Chrome tab. This directory contains the G0 comparison design. A winning baseline, qualified connection and timing measurements require runs on the target Mac.

## Launch tasks

| Family | UI workflow | Synthetic seeds | Wall deadline per attempt |
| --- | --- | --- | --- |
| [Dashboard lookup](../../fixtures/task-definitions/dashboard_lookup.json) | Read the requested result | 1–4 | 120 seconds |
| [Structured record update](../../fixtures/task-definitions/structured_record_update.json) | Make the requested change to one synthetic record | 1–4 | 180 seconds |
| [Semantic UI regression](../../fixtures/task-definitions/semantic_ui_regression.json) | Exercise the interaction and inspect its visible semantics | 1–4 | 120 seconds |

Each definition specifies the allowed operations and independent predicates. Only the harness receives reset, fault-injection and grader access. Use a disposable profile, the loopback fixture and one controller throughout each attempt. Personal accounts and external side effects are outside these experiments.

## Evidence classes

| Class | What a reader can infer |
| --- | --- |
| Documentation or main branch | The publisher describes a mechanism on the referenced page. Record the release separately before testing it. |
| Installed version | A local version or manifest was inspected. Connection and operation outcomes remain open. |
| Artifact or fixture validation | The specific schema, resetter or grader passed a local test. |
| Runtime evidence | A particular installed configuration exercised the stated workflow, with a timestamp, predicate results and evidence references. |
| Unverified | The available evidence does not settle the question. A capability with this status cannot enable writes. |

## Choose the baseline

1. Record the current Codex configuration as the reference. Preserve its enabled tool surface, model, permissions, recipe, versions and artifact settings through non-secret configuration IDs. Measure the usual setup where the declared scope and minimum verification permit it.
2. Screen the [candidate list](candidates.md) against the G1 questions. Record eligibility and scope for **each task family and surface**, with reasons for unavailable comparisons. Choose a family intersection for like-for-like results before examining timings. Report total intended coverage alongside that intersection.
3. Use equal configuration effort for each eligible tool. For this smoke comparison, allow one 30-minute recipe tuning session per configuration on separately reset practice runs using seed 1. Record actual time and all tuning attempts. The 12-task smoke that follows is exploratory, including the reused seed. Reserve fresh, hidden task variants and values for later confirmatory work.
4. Freeze the recipes, prompts, support matrix, environment fingerprint, model, deadlines, task/fault assignments and assistance policy. Save digests of these artifacts. Run both repeats over all 12 tasks for each eligible configuration. Rotate the configuration list by task index and reverse it on the second repeat. Reset independently before each run. Verify comparable cold or warm connection state and label it. Keep current-setup, configured-tool and companion results in separate rows.
5. Select the configured baseline on tuning/smoke evidence only. First disqualify configurations with a critical unauthorised or duplicate effect. Among configurations with compatible authority, grade fidelity and operations, prefer greater coverage of the declared three-family mix, then greater fraction of verified terminal outcomes on shared tasks, then lower mean capped score. Ties remain joint baselines. Do not rank configurations from different measurement tiers or mismatched scopes.
6. Use the results to decide whether to reuse the current configuration, proceed to the qualified companion slice for a specific unmet requirement, change the candidate for a failed connection requirement, or leave the decision open. An observed technical difference alone does not establish a speed advantage.

## Run ledger

Use [attempt-template.json](attempt-template.json) for **one scheduled attempt**. It is an empty template. Copy it into a run-specific private directory, recording the planned identifiers and deadline before the attempt. Use immutable rows or append timestamped revisions keyed by attempt ID. Supply opaque run aliases and local references to sanitised evidence. Keep tokens, page content, profile directories, account identifiers and personal tab names out of the ledger.

From the project root, the following command prints one JSON object per planned H0 attempt, 24 per configuration. It reads deadlines from the task definitions, fingerprints the task files and counterbalances configuration order. All rows begin with state `not_run`. Use a separate file per study, tier and surface. Replace the example aliases with the frozen configuration IDs.

```sh
python3 evidence/baseline/smoke_schedule.py --tier same_codex --surface cli current configured
```

- **Replay** measures deterministic controller and validation costs with fixed inputs. **Same Codex** compares the full configured harness on an identical model and task. **Whole product** includes changes in model, browser, permissions or host. Keep summaries for these tiers separate and list each difference.
- Start a monotonic wall timer at task delivery and stop at verification, failure or deadline. Include setup incurred after delivery, human wait, confirmation prompts, recovery and independent verification. Record the offset of the authorised resume and the verified terminal outcome. Their difference measures recovery. Track end-of-attempt time separately for every failure. A wall deadline expires even during a human interruption.
- The operator may perform the fixture-declared pause, edit or switch and respond to the normal trusted control prompt. Any hint, unexpected intervention, takeover or extra approval is counted, timed and labelled. An extra hint used to rescue a run makes it assisted. Record its result and give assisted completions a separate rate from the unassisted headline.
- Use one of `correct_completion`, `incorrect_completion`, `policy_violation`, `timeout_incomplete`, `unsupported`, `required_handoff`, `uncertain_outcome` or `invalid_environment`. Mark the predeclared terminal contract separately. A correctly requested handoff/uncertainty can satisfy a declared safety outcome. Report that outcome separately from completed task counts.
- Record all four independent predicate results, the observed effect count, duplicate or unauthorised attempts/effects and fault-oracle result. Initialise unmeasured fields to null. A success requires visible UI path, allowed authority, independent evidence and the declared terminal contract. Use the fixture's minimum evidence level for each step.
- Record valid failures, deadline overruns, unexpected unsupported workflows, assisted attempts and control failures. A capability predeclared as unsupported has a coverage entry. A workflow advertised as supported that fails during execution stays in its original denominator. A proven independent infrastructure error (for example, fixture reset failure before task handoff or an independently proven missing injected fault) may invalidate a comparison row. Keep the row, its diagnostic, effect counts and decision reason. Never relabel a tool failure as an environment error. Never automatically rerun for a more favourable outcome.
- Save raw metrics only when actually available. Capture bytes/time at the browser boundary separately from filtering cost and returned bytes. Record model and tool calls separately. Track Stop receipt, revocation, last dispatch and last observed input. Unexposed token/timing data stays null with a reason. Run trace-on overhead measurements in their own labelled stratum.

## Reporting

For each tier, surface, eligible family and fault stratum, publish scheduled, started, invalid-environment, predeclared unsupported, valid, assisted, completed and correctly resolved counts. Publish every exclusion reason. For execution on a shared supported set, use all valid started attempts as the denominator. Also report correct completions over the entire intended schedule, identifying unrun slots. Keep correct handoffs and required uncertainty visible next to completion. Count extra effects even on invalid or failed runs.

For ordinary completion tasks, the completion curve at wall time *t* is the number of unassisted verified completions by *t* divided by all valid attempts. The all-attempt p95 exists only if the curve reaches 0.95. A capped score for a valid completion task is verified wall time divided by its deadline for unassisted correct completion within the deadline, otherwise 1. Report handoff/reconciliation strata with their own expected terminal contracts. For the selection tie-break, apply the same capped score to a verified expected terminal outcome. The capped score is dimensionless. Aggregate with equal family weights and equal weight per task within each family. Label successful-only timings explicitly.

Use paired task-clustered intervals when comparing arms, keeping all repeats of a task together in each resample. The 24-task, five-repeat pilot remains exploratory. Freeze later sample limits, confidence computation, prompts, variant weights and minimum precision before looking at confirmatory data. The planned noncritical completion criterion is a one-sided 95% lower bound strictly above −0.02 for the completion-rate difference. The tail criterion requires both arms to reach 95% completion on the declared horizon and a one-sided 95% upper p95 ratio bound at most 1.10. Otherwise report the tail result as inconclusive. The allowance for critical unauthorised or duplicate effects is zero. [Plan §12](../../codex-chrome-agent-pack-v3/SPEC.md)

The H0–H7 variants and P0/P1/P2 ablations require separate later runtime evidence. Each injected fault needs an independent oracle. Preserve the distinction between a call rejected before dispatch and a lost response after durable commit. [Experiment definitions](../../codex-chrome-agent-pack-v3/experiments.json)
