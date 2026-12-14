# Synthetic Chrome smoke tasks

This guide covers standalone loopback fixtures. Use [the fixture broker workflow](../../README.md#operate-a-fixture) for two-client approvals and handoffs. For conversation panes and reviewed drafts, use the separate [shared-tab test](../../tests/shared_tab_smoke.mjs) in a temporary Chrome for Testing profile.

Each run creates two fictional cases. Start in the dashboard and give the browser operator the prompt printed by the resetter. Choose one of the three family names below and a variant from 1 through 4. The four variants per family vary the case IDs, target ordering, owner and counts.

```sh
run_dir=$(mktemp -d)
python3 fixtures/resetters/reset.py --state "$run_dir/trial.sqlite" --task dashboard_lookup --variant 1
python3 fixtures/smoke-app/server.py --state "$run_dir/trial.sqlite" --port 0
```

Open the printed loopback URL in the designated synthetic browser. Save the operator's answer as JSON in a separate file. Stop the server with Ctrl-C when the attempt ends and run the grader from the workspace root.

```sh
python3 fixtures/graders/grade.py --state "$run_dir/trial.sqlite" --answer "$run_dir/answer.json"
python3 -m unittest discover -s tests/fixtures -v
```

| Family | Answer fields | Wall deadline |
| --- | --- | --- |
| dashboard_lookup | caseId, status, openItems | 120 seconds |
| structured_record_update | caseId, status, owner | 180 seconds |
| semantic_ui_regression | filter, visibleCaseIds, count | 120 seconds |

IDs, labels and owner are strings. Counts are integers and visibleCaseIds is a list of strings. The grader exits 0 when all four predicates pass, 1 for a failed predicate and 2 for an invalid grading input or environment. It reads private seed data, current records and an append-only-by-the-app request/effect log from one SQLite read transaction. A new trial requires a new state file. Keep each attempt, including failures.

For a browser trial, the operator receives the public task prompt and the loopback URL. The harness owns the database, grader, deadline and browser-tool trace. The HTTP service exposes only the case and queue pages. Its path log proves the order of HTTP requests. Evidence of actual browser gestures and use of the allowed interface requires a separately observed browser-tool trace. Scripted HTTP replay is a fixture self-test. Run one server per trial and allow one writer per browser, with a separate state file for each repeat.
