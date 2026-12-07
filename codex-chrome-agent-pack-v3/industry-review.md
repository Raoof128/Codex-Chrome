# Codex Chrome Companion: industry gaps and differentiation review

**Prepared for:** Raouf  
**Research date:** 7 December 2026, Australia/Sydney  
**Scope:** Browser control for Codex CLI and the Codex desktop app, initially on macOS  
**Status:** Documentation and prior-art review. No competitor was installed, security-tested or benchmarked.

## 1. Executive assessment

The proposed companion addresses a useful problem, but its original feature list does not establish novelty. Persistent sessions, compact observations, batching, action caching, human takeover, shared browser controllers and recovery records already appear in existing products and research.

The strongest product hypothesis is **measurably better continuation of an interrupted browser task across a person, Codex CLI and Codex desktop, in the user's existing Chrome**. The product would preserve valid progress, recheck changed assumptions, prevent conflicting retries after uncertain effects and explain what can safely happen next.

This remains a hypothesis. Selective revalidation and semantic checkpoints also have explicit prior art. The project must demonstrate value through a specific implementation and controlled results, rather than describing familiar mechanisms as new inventions.

Three decisions follow:

1. Compare against strong configured baselines before building a custom extension.
2. Treat the broker, journal and typed plans as implementation choices, not differentiators by themselves.
3. Make verified recovery time, correctness and interruption friction the primary evidence of value.

## 2. Method and claim boundaries

The review examined official documentation, project repositories, original technical guidance and research artifacts. It included broader searches for persistent bridges, session transfer, handoff, cache replay, uncertain submissions and semantic recovery. This surfaced smaller projects that a comparison limited to large vendors would miss.

Evidence is classified as:

| Classification | Meaning |
| --- | --- |
| Documented | A primary source describes the capability |
| Main-branch | Repository content describes it; a compatible release is not assumed |
| Publisher-reported | The developer reports behaviour or results that this review did not reproduce |
| Proposed | A decision or experiment for this project |
| Runtime verified | Requires an exact-version experiment; none was performed here |

“Not established in the reviewed documentation” means unknown. It does not mean a competitor lacks the feature. No vendor speed claim was used as a cross-product result. This review establishes neither worldwide technical novelty nor a general performance ranking.

## 3. Main engines and automation interfaces

| Tool | Relevant documented capability | Consequence for this project |
| --- | --- | --- |
| **Playwright MCP and Chrome extension** | Existing-session attachment, structured observations, optional visual input and form tools. Extension releases describe background operation, retained tab groups and tab ownership (Microsoft n.d.a–c). | Qualify these upstream features before recreating them. Browser access and tab ownership do not establish permission for every business action. |
| **Playwright CLI** | Persistent command sessions, optional profile persistence and a dashboard with mouse/keyboard takeover (Microsoft n.d.d). | Include the CLI-plus-skill route. Count any later reads of file-backed output when measuring context and traffic. |
| **Chrome DevTools MCP and CLI** | Running-Chrome connection, page-ID routing, browser diagnostics and a CLI daemon (ChromeDevTools n.d.a–b). | A daemon and explicit page targeting are established mechanisms. Its wider debugging surface needs a different authority assessment from a finite companion API. |
| **Vercel agent-browser** | Compact references, scoped snapshots, batches and snapshot/image comparisons. Its security documentation distinguishes containment from unsupported attachment modes (Vercel n.d.a–c). | Batching and diffs are baseline features. A textual difference is not proof of a correct business effect. Confirm bail-on-error behaviour rather than assuming it. |
| **Browser Use** | Open-source agent execution and browser interfaces; hosted documentation includes human checkpoints, rerunnable scripts and a judge (Browser Use n.d.a–c). | Separate library, CLI and Cloud capabilities. An LLM judge is not an independent application-state oracle. |
| **Stagehand / Browserbase** | Deterministic actions alongside natural-language operations, planned action replay and managed result caching (Browserbase n.d.a–b). | Avoiding repeated model inference is established. Current caching documentation distinguishes Browserbase-backed caching from local browsers. |
| **Playwriter** | Existing Chrome through an extension, persistent execution sessions and code-level browser batching (Playwriter n.d.). | A persistent code interface is a strong performance baseline, but its broad execution authority differs from the proposed restricted API. |

Version discipline matters. Stagehand v3 examples remain discoverable beside v4 documentation. Browser Use documentation also spans substantially different generations. Main-branch tool descriptions must be checked against the exact package, browser and extension selected for testing.

## 4. Closest practical competitors

### The motivating experience benchmark: Claude in Chrome

Claude Code documents a Chrome-extension route that shares browser login state, runs visibly, groups task tabs and pauses for manual authentication challenges. Claude in Chrome also documents permission modes across its supported experiences (Anthropic n.d.a–b). Its session controls and interaction flow belong in the comparison because they motivated this project.

Compare Claude's complete experience on matching tasks and record its exact model, permission mode and versions. A favourable result would compare products; it would not isolate browser-driver quality. This review has not established that the proposed companion is faster or smoother than Claude.

### Existing Chrome products and bridges

| Project | Documented overlap | Distinction or unresolved comparison |
| --- | --- | --- |
| **Agent Chrome** | Local mode, Chrome profiles, agent-visible activity, pause/stop controls and per-profile revocation; its documentation includes Codex integration (Circo n.d.a–b). | Direct overlap with the desired smoother signed-in Chrome experience. Its complete recovery behaviour must be measured before claiming an advantage. |
| **Skyvern** | An extension lets a local stdio MCP server control shared tabs in everyday Chrome. The platform also documents takeover, validation and persistent sessions (Skyvern n.d.a–b). | Existing Chrome plus MCP plus handoff is already available. Codex surface transfer and ambiguous-effect recovery are specific comparison cases. |
| **Browserwright** | Durable session workspaces, a shared daemon model, resident execution and live revalidation after recovery (broven n.d.a–b). | A shared local controller and durable browser-workspace identity are architectural prior art. Compare its exact ownership and recovery contract. |
| **Chrome DevTools MCP Persistent Bridge** | A Windows Codex bridge with per-task gateways, one pinned backend, exclusive ownership and no automatic replay of uncertain mutations (dev-newb n.d.). | Platform scope differs, but the persistent bridge and non-replay ideas are established. Project size does not remove their relevance. |
| **gstack** | Handoff, resume with a fresh snapshot, command chains and paired agents with scoped sessions and separate tabs (gstack n.d.a–b). | Human handoff, fresh observation and multiple-agent control are insufficient novelty claims. |

### Adjacent products

**ego(lite)** explicitly supports Codex desktop and terminal, persistent task Spaces and resumption across commands. It is its own Chromium browser rather than a layer on the user's Google Chrome (ego(lite) n.d.a–c). It should still receive a baseline slot on the shared workflow subset. The browser difference must be disclosed.

**Steel** documents interactive human handoff followed by continuation in the same session. **Airtop** documents live views for authentication and human participation (Steel 2026; Airtop n.d.). These establish the general pattern. Airtop's direct page retrieval failed during this review; official search retrieval supported only the limited statement recorded here.

### A particularly important correction

Stagehand's form-approval cookbook already freezes submitted values, rechecks them, allows one approved attempt and distinguishes an attempted submission from a confirmed result. It also discusses reconciliation when an operation may have succeeded before its response failed (Browserbase n.d.c).

Therefore, exact-value approval, single-attempt submission and uncertain-result handling must be presented as established foundations. The possible improvement is reliable delivery of that behaviour across the project's supported local lifecycle.

## 5. Conceptual and evaluation prior art

**Semantic freshness.** BotBrowser's technical guidance distinguishes a current locator from a current business decision. It describes checking decision-bearing fields, avoiding irrelevant invalidation and reconciling uncertain writes (BotBrowser Team 2026). This directly weakens any claim that selective browser revalidation is new. Guidance is not evidence of a deployed controller.

**Semantic recovery.** CONTINUUM's publisher documentation describes compact checkpoints, independent environment revalidation, provenance, an action ledger, MCP integration and a Playwright adapter (CONTINUUM n.d.). Its claimed tests were not reproduced. The page contains an outdated publication note, reinforcing the need to inspect an exact artifact before relying on it.

**Transactional evaluation.** BrowserTransactionBench separates durable effects, agent belief and fault-injection truth. It documents synthetic post-commit response loss and reconciliation, while labelling its study exploratory (lamenting-hawthorn n.d.). Neither effect-aware receipts nor an interruption benchmark should be claimed as novel.

**General evaluation infrastructure.** BrowserGym supports several web-task environments, while WorkArena supplies enterprise-style workflows (ServiceNow n.d.a–b). Their methodology can inform fixtures and graders. Standard benchmark results do not automatically establish performance in an existing personal Chrome session.

**Additional conceptual disclosure.** Das's November 2026 disclosure discusses task lineage, state generations, authorisation, external-effect evidence and uncertain retries. It is a self-authored, non-peer-reviewed, non-actuating proposal with synthetic tests. It is relevant conceptual prior art, not evidence of a production implementation or a legal conclusion (Das 2026).

## 6. Proposed opportunity and falsifiable contribution

### Product hypothesis

A user should be able to pause a reviewed task, make a manual change, move between Codex surfaces and continue without repeating valid work or blindly replaying an uncertain effect.

The proposed continuation record would identify:

- The task, authenticated owner and permitted scope.
- The browser/profile/tab binding and current capability manifest.
- Completed operations and the strength of their evidence.
- Unresolved effects that block conflicting mutations.
- Assumptions required by the next bounded operation.
- The remaining plan and its required verification.

This record transfers browser-task state. It does not claim to transfer Codex's private conversation state or make old observations current.

### Candidate algorithm experiment: dependency-directed continuation

The candidate policy records which facts each remaining operation depends on. At resume it obtains fresh evidence, identifies invalid assumptions and regenerates the affected portion of the plan. Guarded reuse may retain a reviewed segment only when its scope and required evidence still hold.

The foundations—dependency graphs, caching, selective invalidation and recovery checkpoints—are established. Any technical contribution would need a precise algorithm, a meaningful difference from those foundations and supporting experiments. None is established yet.

Start with two controlled workflows: a dashboard lookup and a structured record update. Keep the recipe definitions and expected effects explicit. Generic arbitrary-site interpretation would obscure the mechanism being tested.

### Feasibility through the first adapter

Broker state, typed plans and serial calls fit the proposed MCP adapter boundary. Stable business identity requires a reviewed application predicate. Fresh target references remain necessary after rerender or navigation.

If Playwright MCP must capture a full snapshot, returning only relevant changes can reduce model context while leaving capture I/O unchanged. Report those costs separately. Event-driven observation savings require a demonstrated backend capability; they cannot be inferred from a smaller returned payload.

Unknown effects remain barriers to mutation. A new client, task or request ID must not clear them. Browser automation cannot create exactly-once server semantics for an arbitrary third-party application.

## 7. Baseline selection before performance testing

Select baselines by capability first:

1. Can the route operate the intended browser environment?
2. Can both Codex surfaces invoke it under the allowed host policy?
3. Can it perform the required UI path and preserve user tabs?
4. Can it expose enough evidence for the declared outcome?
5. Can it support the interruption experiment without a hidden substitute?

The first comparison should include the current setup and the strongest compatible configuration-plus-skill alternative. Include Claude in Chrome in the whole-product tier when access permits; otherwise disclose that missing comparison. Shortlist direct existing-Chrome tools before expensive wider comparisons. Include an adjacent product such as ego(lite) when it supports the shared task subset, with the environment difference labelled.

A correctly rejected unsupported capability is a conformance result, not a completed functional task. A product unexpectedly losing a declared supported capability counts as incomplete.

Give configurations equal tuning budgets. Freeze versions, prompts, recipes and task weights before held-out runs. Do not choose the weakest baseline after inspecting results. Use deterministic replay to isolate local costs, same-Codex trials for the whole harness, and product comparisons only for system-level claims.

## 8. H0–H7 interruption trial

Use synthetic records and controlled application state. The independent grader must remain outside the agent's available task interface.

| Case | Intervention | Required result |
| --- | --- | --- |
| **H0** | No interruption | Establish normal overhead and correct completion. |
| **H1** | User changes an irrelevant UI detail | Continue safely without unnecessary full-workflow repetition. |
| **H2** | User changes a relevant field | Re-read the changed state and continue only within valid scope. |
| **H3** | User changes record or account | Refuse stale continuation; obtain an appropriate plan or authority. |
| **H4** | Transfer a paused task from CLI to desktop | Authenticate the receiving client and preserve valid progress/effect state. |
| **H5** | Drop the save response after independently verified commit | Reconcile or report uncertainty; do not create a duplicate effect. |
| **H6** | Retry H5 from a second client with new identifiers | Preserve the unresolved-effect barrier across clients and tasks. |
| **H7** | Stop during an in-flight upstream call | Acknowledge locally, then prevent further dispatch until the connection is safe. |

H1 must define “irrelevant” in the fixture contract. H2/H3 must specify the changed predicate. H5 must prove the response was dropped after the durable commit, rather than merely simulating a generic timeout. H7 must distinguish local acknowledgement from residual browser input or server processing.

Report all valid attempts, including timeouts and incorrect outcomes. Counterbalance configuration order and separate cold startup, warm operation and deliberate faults.

## 9. Ablations and measurements

Use one driver and identical task authority for the following policies:

| Policy | Behaviour under test |
| --- | --- |
| **P0: Fresh reconstruction** | Obtain the declared complete relevant state and regenerate continuation using the same remaining task. |
| **P1: Dependency revalidation** | Recheck declared assumptions and regenerate only affected work. |
| **P2: Guarded segment reuse** | Add reuse of reviewed segments whose dependencies and evidence remain valid. |

Hold mandatory verification constant. Do not allow P2 to omit checks required by P0. Keep model, reasoning configuration, budgets and task information matched. Record when a comparison changes more than one mechanism.

Primary outcomes are correct verified completion and time from resume to that completion. Also report total task duration, duplicated effects or attempts, wrong-target changes, unnecessary prompts, interventions, browser calls, observation bytes and peak sustained resource use.

Measure capture, filtering, transport, model-visible interaction, readiness and verification separately where observable. Do not assign hidden wall-time gaps to reasoning. Successful-only timing is secondary; completion curves retain failures in the denominator.

Set a practical improvement threshold and analysis plan after the exploratory pilot, before confirmatory runs. Preserve task clustering and report uncertainty. Existing vendor speed claims and one attractive demonstration cannot establish a win.

## 10. Continue, reuse or stop criteria

Continue the companion only when its measured benefit justifies implementation and maintenance.

**Stop or reduce scope when:**

- A configured baseline meets the same requirements without meaningful disadvantages.
- Dependency checking costs more than the repeated work it avoids.
- Improvements disappear when verification and failed attempts are included.
- The selected adapter cannot establish reliable context or interruption behaviour.
- A claimed feature requires broader privileges than the accepted boundary permits.
- Correctness, user control or privacy regress despite favourable timing.
- The results remain inconclusive within the predeclared research budget.

A failed hypothesis can still produce a useful outcome: a configuration, focused skill, upstream fix or reusable conformance fixture. Do not add a custom extension merely to preserve the original product idea.

A supported differentiation claim should name the tested environment, workflow, metric and uncertainty. For example, the eventual report may establish lower recovery time on specified interruption cases with no observed additional incorrect effects. It must not silently generalise that result to every site, model or browser.

## 11. Recommended additions to the engineering plan

- Promote verified continuation as the main product hypothesis.
- Classify persistence, batching, caching, snapshots, approvals and recovery as established mechanisms.
- Add direct bridge projects and smaller competitors to the baseline inventory.
- Make version/provenance checks part of adapter qualification.
- Add H0–H7 and the three same-driver policies to the evaluation backlog.
- Preserve explicit capability limits, including full-snapshot capture costs.
- Track a decision register for each hypothesis: evidence, measured result and continue/reuse/stop decision.
- Treat professional readiness as clear contracts and reproducible evidence, not a guarantee that an unbuilt product is correct.

## References

Harvard-style references. All sources viewed 7 December 2026. “n.d.” denotes a live source without a verified publication date. Repository main branches are unpinned research evidence.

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

Playwriter n.d., *Playwriter*, [official repository](https://github.com/remorses/playwriter).

ServiceNow n.d.a, *BrowserGym*, [official research repository](https://github.com/ServiceNow/BrowserGym).

ServiceNow n.d.b, *WorkArena*, [official research repository](https://github.com/ServiceNow/WorkArena).

Skyvern n.d.a, *Browsers: sessions and profiles*, [official documentation](https://www.skyvern.com/docs/browsers.md).

Skyvern n.d.b, *Runs and schedules; Block types*, [runs](https://www.skyvern.com/docs/cloud/runs.md), [blocks](https://www.skyvern.com/docs/reference/blocks.md).

Steel 2026, *Hand control to a human*, reviewed 12 November, [official documentation](https://steel.dev/docs/observability/hand-control-to-a-human).

Vercel n.d.a, *Commands*, [agent-browser documentation](https://agent-browser.dev/commands).

Vercel n.d.b, *Diffing*, [agent-browser documentation](https://agent-browser.dev/diffing).

Vercel n.d.c, *Security*, [agent-browser documentation](https://agent-browser.dev/security).

