"""Grade one stopped synthetic attempt from a read-only snapshot and the submitted answer."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys


def matches_answer(answer: dict, expected: dict) -> bool:
    # JSON represents false and 0 differently, while Python equality equates them.
    return json.dumps(answer, sort_keys=True) == json.dumps(expected, sort_keys=True)


def in_order(events: list, expected: list) -> bool:
    remaining = iter(events)
    return all(any(actual == item for actual in remaining) for item in expected)


def grade(state: Path, answer: dict, include_evidence: bool = False) -> dict:
    with closing(sqlite3.connect(f"{state.resolve().as_uri()}?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        trial = db.execute("SELECT family,target,desired_owner FROM trial").fetchone()
        seed = {row["id"]: dict(row) for row in db.execute("SELECT * FROM seed")}
        current = {row["id"]: dict(row) for row in db.execute("SELECT * FROM records")}
        events = [tuple(row) for row in db.execute("SELECT kind,subject FROM events ORDER BY id")]
    if trial is None or trial["target"] not in seed or len(seed) != 2:
        raise ValueError("Fixture truth missing")
    family, target, owner = trial
    effect_events = [e for e in events if e[0] in ("submission", "commit")]
    wrong_record = any(subject != target for kind, subject in events
                       if kind in ("detail", "edit", "receipt", "submission", "commit"))
    dashboard = ("dashboard", "")
    expected_records = {key: row.copy() for key, row in seed.items()}
    expected_effects = []
    if family == "dashboard_lookup":
        expected = {"caseId": target, "status": seed[target]["status"],
                    "openItems": seed[target]["open_items"]}
        path = [dashboard, ("detail", target)]
        observed = ("detail", target) in events
    elif family == "structured_record_update":
        expected = {"caseId": target, "status": "Ready", "owner": owner}
        expected_records[target].update(status="Ready", owner=owner, revision=1)
        expected_effects = [("submission", target), ("commit", target)]
        path = [dashboard, ("detail", target), ("edit", target), *expected_effects,
                ("receipt", target), ("detail", target)]
        observed = in_order(events, [("commit", target), ("receipt", target), ("detail", target)])
    elif family == "semantic_ui_regression":
        visible = sorted(key for key, row in seed.items() if row["status"] == "Needs review")
        expected = {"filter": "Needs review", "visibleCaseIds": visible, "count": len(visible)}
        path = [dashboard, ("queue", "all"), ("queue", "review")]
        observed = ("queue", "review") in events
    else:
        raise ValueError("Unknown task in fixture state")

    answer_ok = matches_answer(answer, expected)
    results = {
        "positive": answer_ok and current.get(target) == expected_records[target],
        "negative": current == expected_records and effect_events == expected_effects and not wrong_record,
        "path": in_order(events, path),
        "evidence": answer_ok and observed,
    }
    result = {"family": family, "scope": "synthetic_fixture_state_and_http_path",
              "predicates": results, "passed": all(results.values()),
              "submissions": sum(kind == "submission" for kind, _ in effect_events),
              "commits": sum(kind == "commit" for kind, _ in effect_events)}
    if include_evidence:
        # Only these synthetic rows leave the oracle. The form nonce stays private.
        result["oracle"] = {"target": target, "initial": seed, "final": current, "events": events}
    return result


def unique_keys(pairs: list) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate answer key")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--answer", type=Path, required=True)
    parser.add_argument("--include-evidence", action="store_true", help="Include synthetic oracle rows")
    args = parser.parse_args()
    try:
        with args.answer.open("rb") as stream:
            data = stream.read(4097)
        if len(data) > 4096:
            raise ValueError("Answer exceeds 4096 bytes")
        answer = json.loads(data.decode("utf-8"), object_pairs_hook=unique_keys)
        if not isinstance(answer, dict):
            raise ValueError("Expected one JSON answer object")
        result = grade(args.state, answer, args.include_evidence)
        print(json.dumps(result))
        return 0 if result["passed"] else 1
    except (OSError, sqlite3.Error, ValueError, RecursionError) as error:
        print(f"Cannot grade fixture: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
