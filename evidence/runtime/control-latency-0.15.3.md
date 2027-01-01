# What makes Skydive fast and what works in Chrome Companion

2 January 2027 · Local 0.15.3 build · macOS · Chrome/159.0.8154.6

## Findings

When an open menu takes time to render, waiting inside the selected tab helps more than returning early with a screenshot of the old menu. Companion now makes one opening action and watches for the next usable control. The model receives a fresh reference and decides whether to proceed.

On the synthetic test page, this reduced median click-to-control time by **55.9%**. A two-field change with a fresh view and screenshot took **40.1% less time**. Both comparisons include the site's delay and exclude model thinking. They measure a part of the browser workflow, so they cannot establish a speed ratio against Skydive.

## What OpenAI published

| Evidence | What was measured | What we can learn |
|---|---|---|
| [OpenAI launch report](https://openai.com/index/meet-skydive/) | In a test from new visual information to clicking, Skydive was 17× faster on Default and 26× on Fastest than existing ChatGPT computer use with GPT-6.1 Terra on Fast. | Measure reaction time separately from the duration of complete tasks. |
| [OpenAI’s OSWorld 2.1 result](https://openai.com/index/meet-skydive/) | Tasks took roughly two minutes with Skydive and eleven minutes with the earlier setup at similar accuracy. The article does not specify exact per-task distributions in the accompanying text. | Pair speed with task completion. The reaction ratio cannot be applied to an entire workflow. |
| [Skydive product architecture](https://openai.com/index/meet-skydive/) | Desktop frames arrive during actions. Voice is supplied directly as streaming audio tokens. OpenAI also optimized inference and the control software. | Move the next observation closer to the event. An MCP tool can reduce turns while waiting for a specific page state. |
| [Terra safety addendum](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive) | The system uses fast initial checks with escalation to reasoning checks. Safeguards run before an action proceeds. | Keep permissions and final target checks on the action path. The local implementation uses existing deterministic checks. It does not implement OpenAI’s safety models. |
| [Skydive user guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) | Action pacing and model speed have separate settings. Pointer activity can pause some work. Stop ends the task. | Test stopping pending work. A faster pointer alone says little about task completion. |
| [OpenAI computer-use guide](https://developers.openai.com/api/docs/guides/tools-computer-use) and [SDK driver guidance](https://developers.openai.com/api/docs/guides/tools-computer-use-sdk-drivers) | Use short action groups, inspect fresh state and bind consent to the specific operation. A prior view can go stale. | Keep the click and its observation in one call. Require a separately chosen next action. |
| [OpenAI Node browser rehearsal](https://github.com/openai/openai-node/blob/v7.33.0/examples/browser-use-demo/README.md) | The SDK example exercises a real browser with scripted choices, approval, stale targets and transfer of control. | Reproduce behavior locally without a model call and make the distinction clear. |

I found no published Skydive-specific harness source, dedicated API or verified raw click-latency distribution in the OpenAI materials reviewed. The public [Terra API model page](https://developers.openai.com/api/docs/models/gpt-6.1-terra) lists text and image inputs and marks audio and video unsupported. Having access to that model does not reproduce the desktop product.

### Independent measurements

- [CMU’s FlashCUA study](https://cmu-l3.github.io/blog/2026/flashcua/) reports a 504 ms mean for Skydive across 30 sequential Aim Trainer targets. Each target follows the previous click. This covers vision, model execution and physical input delivery end to end. The same study reports different figures on a 50-task OSWorld subset. Those tasks and settings differ from the OpenAI launch evaluation.
- [CUA-Speedrun](https://cuaspeedrun.com/) found that reducing screenshot delay could increase total task time. One five-run comparison rose from 89.5 to 99.0 seconds because the agent saw unfinished application states. This is why Companion waits for a usable label, or keeps a settling delay when a transition is unknown.
- [QuickGameBench](https://arxiv.org/abs/2612.40075), a December 2026 preprint, reports a 0.605 mean score for Skydive and 0.018 for the same model in a turn-based Codex setup. This tests continuous interactive games. It is evidence that the interaction loop matters, with no conversion to form speed or ordinary web-task accuracy.

## Local implementation

A typical request is “Open the schedule menu and show me the time controls.” For a menu that exposes a button or field labelled Minutes, use `tab_click({"ref":"<fresh menu ref>","waitFor":"Minutes","timeoutMs":2000})`. For ordinary clicks, fills, selects and forms, add `after:"both"` when the screenshot is useful. A verified pointer action through `tab_computer` accepts the same wait with `screenshot:true`.

1. Validate the request before dispatch. The wait is optional and limited to 250–5,000 ms. Keep sign-in handling, approvals and final submission separate.
2. Dispatch once and preserve the receipt. Read immediately. If the label is missing, observe relevant changes in the selected document’s isolated world. Each short observation emits only a Boolean. No desktop stream or microphone is used.
3. A change prompts another protected read. The worker checks access, tab, origin and navigation state, pins the document and uses a timer for quiet pages, throttled tabs and changes the observer cannot see. The worker bounds the number of follow-up scans to 32. One observation window lasts at most 400 ms.
4. Check the returned `controlState`. Only `ready` means the read found one exact normalized control label with a reference and no reported truncation. Inspect role and context before using that reference. `partial`, `ambiguous`, `sign_in`, `busy` and `timeout` require further inspection. A label never authorizes the following action.
5. A verified form followed by a fresh read, or a confirmed control, can skip an extra 300 ms before the screenshot. Other transitions retain the unused part of the delay. Hiding the input overlay can complete on a style check. Screen captures and recordings keep paint and privacy checks.

The design follows the [OpenAI latency guidance](https://developers.openai.com/api/docs/guides/latency-optimization/) on reducing requests and overhead. It adds no continuous capture, new permissions, third-party model or background service. The host still controls tool discovery, inference and chat latency.

## Reproducible measurements

| Measured interval | Samples | MCP calls per sample | Median ms | Range ms |
|---|---:|---:|---:|---:|
| 0.15.2 click then bounded label read | 18 | 2 | 415.85 | 150.6–931.4 |
| 0.15.3 same separate calls | 18 | 2 | 419.55 | 146.1–920.8 |
| 0.15.3 click with control wait | 18 | 1 | 183.25 | 63.4–426.0 |
| 0.15.2 grouped form, readback and screenshot | 10 | 1 | 839.65 | 836.1–840.8 |
| 0.15.3 grouped form, readback and screenshot | 10 | 1 | 503.25 | 489.2–510.8 |

The ordinary two-call comparison is a control. Keeping the old call pattern on 0.15.3 leaves its median close to the earlier build. The significant change comes from requesting the expected control with the opening action.

| Requested page delay | 0.15.2 separate ms | 0.15.3 separate ms | 0.15.3 combined ms | Combined time outside measured page delay, ms |
|---|---:|---:|---:|---:|
| 50 ms | 155.55 | 155.65 | 70.85 | 17.90 |
| 160 ms | 415.85 | 419.55 | 183.25 | 18.95 |
| 395 ms | 917.05 | 917.15 | 425.30 | 25.25 |

Each row contains medians from six observations per path. The last column subtracts the actual in-page interval from each client measurement before taking the median. It includes dispatch and delivery overhead. The measurements do not cover cold startup, the model’s choice of action, initial lookup, human approval, final cleanup or a live website.

### How to reproduce

Run `make control-latency` from a configured checkout. The benchmark starts temporary headless Chrome for Testing with the extension, a local native host and an HTTPS fixture. It creates a sibling tab and confirms that it retains focus. Each run omits one warm-up per path. The click handler starts a controlled delay outside the hidden tab to avoid timer throttling, then renders a button. The harness alternates separate and combined paths and checks actual page state, a single click and a fresh usable reference. The form case verifies the saved-on-page input values, checked state, fresh references and a returned image.

The report pools two independent runs per version. The baseline used the 0.15.2 source package with the same measurement helper added. See [raw synthetic samples](control-latency-0.15.3.json). These small local samples support tuning the harness. Networked websites and foreground apps can behave differently.

### Verification and limits

The serial headless run passed 541 Node tests. Python passed 126 contract, 20 fixture and 112 runtime tests, for **799 tests**. The suite covers wrong origins, navigation during the first and later reads, changed document IDs, invalid waits, old-worker errors, cancellation, ambiguous controls and permission checks. The isolated Chrome smoke scenario also exercised a disabled button, a plain text decoy, one usable match and duplicates. Three foreground test files and real signed-in applications remained outside this run.

A long browser operation already in progress can outlast the requested observation interval. A new document or a failed view can require a separate read. Never replay a write to recover its view. A fresh reference verifies a local UI state. Verify consequential saved changes independently, including the complete reloaded caption when publishing.
