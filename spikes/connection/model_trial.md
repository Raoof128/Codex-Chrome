# Codex CLI dashboard tuning attempt

The installed Codex CLI completed one model turn in an empty temporary job directory using its existing login, an ephemeral session, ignored user configuration, a read-only sandbox and disabled shell tools. A separate local gateway exposed three synthetic browser tools. It accepted navigation only to the generated dashboard and clicks only on the assigned case's most recently observed link reference. The private grader and state file were outside the browser workspace.

The model attempt returned an incomplete result after 12,769 ms. The host reported a navigation invocation, the gateway dispatched zero browser calls, and the independent oracle recorded zero page reads, submissions or commits. The actual model ID was unavailable in this attempt's retained metadata. The CLI returned exit status 0. The dashboard task failed its positive, path and evidence predicates. [Model attempt receipt](../../evidence/baseline/model-trial-g_tgbtmq/receipt.json)

The installed CLI's direct app-server route completed a four-call dashboard lookup with the same gateway. A separate deterministic check exercised the actual noninteractive `codex exec` dispatch path with locally scripted Responses events. Its correctly namespaced tool call produced an explicit MCP approval diagnostic before the gateway received the request. The earlier model receipt retained counts only, so this identifies a reproducing host boundary without recovering the original diagnostic text. The experiment installed no new trust or permission. The model-free dispatch check exits 1 when the host prevents the browser call. [Host tool-call receipt](../../evidence/baseline/model-trial-diagnostic-sm7nz7yb/receipt.json) · [Noninteractive dispatch receipt](../../evidence/baseline/model-trial-diagnostic-wcwd059u/receipt.json)

Run these model-free checks from the project root. They use disposable homes and local fixture data.

```sh
python3 -B spikes/connection/model_trial_check.py
python3 -B spikes/connection/model_trial_dispatch_check.py
```

The development diagnostics include two early scripted requests using an unsupported flat tool name. The first diagnostic inspected the whole synthetic request when classifying the error. Its approval label is inconclusive. The corrected classifier inspects only the tool result, and the matching tool call uses the MCP namespace. The retained preliminary receipts are separate from the actual model attempt. [First classifier](../../evidence/baseline/model-trial-diagnostic-3oaocacc/receipt.json) · [Flat-name check](../../evidence/baseline/model-trial-diagnostic-vcv3j9zz/receipt.json)

`python3 -B spikes/connection/model_trial.py` starts one new model-backed tuning attempt using the installed CLI login and local generated fixture. Its 120-second task budget includes cleanup and independent grading. Each invocation records a new receipt and never retries automatically. Host-reported error labels use a fixed vocabulary; command output, credentials, transcripts, private paths and gateway session identifiers are excluded from the receipts. Repeating the same blocked configuration would add no new qualification evidence.
