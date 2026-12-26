# Companion protocol 0.1

Protocol 0.1 applies to the [fixture executor](../../README.md#fixture-mcp-tools). Companion uses a separate [shared-tab transport](../shared_tab/wire.py) for the [shared-tab tools](../../skills/codex-chrome-companion/references/shared-tab.md). Its frame limit is 128 KiB. The reviewed fill limit is 32,000 UTF-16 units. For [website uploads](../../README.md#upload-a-file), this transport carries the request and the attachment result. Chrome passes the selected file to the page internally, so the 128 KiB frame limit does not cap file size.

This package validates executor requests, replies, observations, capability manifests, actions and predicates against the local v3 release. Both frontends can send their original UTF-8 frames to the same Python implementation. It also supplies typed Python interfaces, request/reply correlation, lifecycle edge checks and broker-side replay classification.

## Run it

Use Python 3.12 or later. From the repository root, create a virtual environment and install the pinned dependencies once.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install --require-hashes -r packages/protocol/requirements.txt
.venv/bin/python -B -m packages.protocol request codex-chrome-agent-pack-v3/fixtures/positive/request-observe.json
.venv/bin/python -B -m unittest discover -s tests/contracts
.venv/bin/python -B packages/protocol/generate_types.py --check
```

With a uv-created environment that has no pip executable, use `uv pip install --python .venv/bin/python --require-hashes -r packages/protocol/requirements.txt`. The validator reads standard input when the file argument is omitted. It exits 0 for a valid frame, 1 for a rejected frame and 2 for input or installation errors. Its output contains a verdict and a stable rule name on rejection. Validation runs offline.

## API

| Entry point | Result |
| --- | --- |
| `validate(raw, kind)` | A validated decoded document. Accepted kinds are `request`, `result`, `observation`, `capability`, `action` and `predicate`. |
| `read_request(raw)` | A request with the generated method-specific Python type. |
| `validate_exchange(request, response)` | Validated response correlated with its request, including exposed bindings, observation limits, frozen steps and proposal revision. |
| `transition_guards(source, event, destination)` | Required guard names from the normative lifecycle table. An illegal edge raises `ProtocolError`. |
| `validate_transition(previous, current, event)` | Guard names for two adjacent operation envelopes with matching operation identity and preserved effect history. |
| `inspect_request(raw, *, principal, installation_key, can_read_task, lookup_digest)` | A namespaced request key, protected digest and a `new` or `existing` classification. |
| `frame_limit(kind)` | Maximum bytes to read for that wire kind. A streaming reader can read through the limit plus one byte to detect overflow. |

The wire types in `wire_types.py` are generated from the schemas' fields, required keys, variants and literal domains. Length limits, formats, conditional cross-field rules and historical predicates are enforced during validation. Regenerate the types with `packages/protocol/generate_types.py` after a coordinated contract revision.

The initial request limit is 65,536 bytes. A standalone observation is bounded to 32,768 bytes, and a nested observation is measured in compact UTF-8 JSON. The implementation also caps the file/IPC reader for other document kinds at 4 MiB. The browser driver has a separate artifact boundary. Wire processing rejects duplicate decoded keys, invalid UTF-8, unpaired surrogates, excessive depth, text-byte overflow and ambiguous numeric conversions. Protocol 0.1 numeric fields accept exact safe integers, including equivalent JSON exponent notation. Strings retain their exact Unicode sequence.

## Replay integration

Authenticate the channel before calling `inspect_request`. Supply the logical principal and installation key from the broker. A principal-level namespace covers `task.create`. Other requests use the shared task namespace after `can_read_task` authorises access for the current principal. A transport connection ID never forms part of the replay key.

The function computes HMAC-SHA-256 over the complete validated RFC 8785 representation using a caller-provided high-entropy secret of at least 32 bytes. It compares stored digests in constant time. A body conflict, inaccessible namespace or unavailable protection store raises an error. Both CLI and desktop must submit the original frame before any lossy parsing or normalization. The public validator command never accepts or prints a key. [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) and [Python implementation](https://pypi.org/project/rfc8785/0.1.4/)

The [fixture broker](../companion/broker.py) must protect the key, enforce namespace retirement and perform lookup and reservation in a single admission transaction. An existing binding allows a scoped historical receipt read. A new binding proceeds through the live capability, grant, latch, lease, budget, ownership, fresh-context and barrier checks. Each browser dispatch needs a fresh guard evaluation and durable intent. A failed lookup cannot admit work.

## Evidence and scope

The contract suite exercises all 43 shipped positive and 55 negative wire fixtures, verifies the declared reason for every rejection, and checks all 22 transition edges. Regression tests also cover response correlation, lost effects, historical origin validation, parser and identifier edge cases, canonical HMAC equality, scope denial and protection-store failure. The stable HMAC vector for `request-diagnostics.json` uses the 32 public bytes from 0 through 31 and was independently computed with Node.js `crypto.createHmac`. These checks exercise the T03 portion of AC03, AC25, AC26, AC27, AC28, AC31, AC32 and AC36. Authentication, grant issuance, queue enforcement, capability evidence, persistence, driver quiescence and actual browser effects are covered separately by the [runtime checks](../../evidence/runtime/README.md).
