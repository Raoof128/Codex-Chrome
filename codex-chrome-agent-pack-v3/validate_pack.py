#!/usr/bin/env python3
"""Check the initial v3 planning release, not a browser implementation.

Uses the standard library. Run validate_contracts.py separately for JSON Schema
and fixture validation. --check-integrity also checks the unsigned release hashes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parent
FAILURES: list[str] = []
CHECKS: list[str] = []


def check(condition: bool, description: str) -> None:
    CHECKS.append(description)
    if not condition:
        FAILURES.append(description)


def unique_pairs(pairs: list[tuple[str, object]]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def reject_constant(value: str) -> None:
    raise ValueError(f"Non-JSON numeric constant: {value}")


def read_json(name: str) -> dict:
    return json.loads(
        (ROOT / name).read_text(encoding="utf-8"),
        object_pairs_hook=unique_pairs,
        parse_constant=reject_constant,
    )


def index_by_id(records: list[dict], label: str) -> dict:
    ids = [record["id"] for record in records]
    check(len(ids) == len(set(ids)), f"{label}: unique IDs")
    return {record["id"]: record for record in records}


def portable_path(value: str) -> bool:
    p = Path(value)
    return bool(value) and not p.is_absolute() and ".." not in p.parts and "\\" not in value


def release_files() -> list[Path]:
    return sorted(
        p for p in ROOT.rglob("*")
        if p.is_file() and "__pycache__" not in p.parts and p.name != "release-manifest.json"
    )


def validate_integrity() -> int:
    manifest = read_json("release-manifest.json")
    check(manifest.get("algorithm") == "sha256", "Integrity: SHA-256 manifest")
    check(manifest.get("signed") is False, "Integrity: no signature claim")
    records = manifest["files"]
    names = [r["path"] for r in records]
    check(len(names) == len(set(names)), "Integrity: unique file paths")
    actual = {p.relative_to(ROOT).as_posix() for p in release_files()}
    check(set(names) == actual, "Integrity: exact release inventory")
    for record in records:
        name = record["path"]
        safe = portable_path(name)
        check(safe, f"Integrity: portable path {name}")
        if not safe:
            continue
        path = ROOT / name
        if not path.is_file():
            check(False, f"Integrity: file exists {name}")
            continue
        data = path.read_bytes()
        check(len(data) == record["bytes"], f"Integrity: size {name}")
        check(hashlib.sha256(data).hexdigest() == record["sha256"], f"Integrity: digest {name}")
    return len(records)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-integrity", action="store_true")
    args = parser.parse_args()
    required = [
        "README.md", "AGENT_START_HERE.md", "AGENTS.md", "IMPLEMENTATION_PROMPT.md",
        "SPEC.md", "acceptance.json", "work-items.json", "experiments.json",
        "decisions.md", "sources.md", "industry-review.md", "audit-register.md",
        "CHANGELOG.md", "requirements-validation.txt", "evidence-manifest.example.json",
        "contracts/README.md", "contracts/limits.json", "contracts/operation-states.json",
        "fixtures/cases.json", "fixtures/runtime-scenarios.planned.json",
        "fixtures/artifact-validation-report.json", "validate_contracts.py", "validate_pack.py",
    ]
    for name in required:
        check((ROOT / name).is_file(), f"Required file: {name}")

    acceptance = read_json("acceptance.json")
    backlog = read_json("work-items.json")
    experiments = read_json("experiments.json")
    evidence = read_json("evidence-manifest.example.json")
    for name, doc in [("acceptance", acceptance), ("backlog", backlog),
                      ("experiments", experiments), ("evidence template", evidence)]:
        check(doc["planRevision"] == 3, f"{name}: v3 revision")

    requirements = index_by_id(acceptance["requirements"], "Requirements")
    cases = index_by_id(acceptance["cases"], "Acceptance cases")
    tasks = index_by_id(backlog["workItems"], "Work items")
    expected_r = {f"R{i:02d}" for i in range(1, 37)}
    expected_ac = {f"AC{i:02d}" for i in range(1, 37)}
    expected_t = {f"T{i:02d}" for i in range(1, 13)}
    check(set(requirements) == expected_r, "Requirement registry: R01–R36")
    check(set(cases) == expected_ac, "Acceptance registry: AC01–AC36")
    check(set(tasks) == expected_t, "Work registry: T01–T12")

    spec = (ROOT / "SPEC.md").read_text(encoding="utf-8")
    rows = re.findall(r"^\| (R\d{2}) \| ([^|]+) \| ([^|]+) \|$", spec, re.MULTILINE)
    check(len(rows) == 36 and {r[0] for r in rows} == expected_r,
          "SPEC: one table row per requirement")
    for rid, title, summary in rows:
        expected = requirements[rid]
        check(title.strip() == expected["title"], f"{rid}: title agrees with SPEC")
        check(summary.strip() == expected["normativeSummary"], f"{rid}: policy summary agrees with SPEC")
    for rid, requirement in requirements.items():
        ac = "AC" + rid[1:]
        check(requirement["acceptanceIds"] == [ac], f"{rid}: declared acceptance mapping")
        check(cases[ac]["requirementIds"] == [rid], f"{ac}: reciprocal requirement mapping")
    for cid, case in cases.items():
        check(case["status"] == "planned" and not case["evidenceRefs"], f"{cid}: runtime evidence remains planned")
        check(bool(case["expectedEvidence"]) and bool(case["negativeOrBoundaryCases"]),
              f"{cid}: evidence and negative/boundary obligations")
        start = case["introducedAt"]
        end = case["qualificationGate"]
        check(start in backlog["phaseDefinitions"] and end in backlog["phaseDefinitions"],
              f"{cid}: defined introduction and qualification gates")
        check(int(start[1:]) <= int(end[1:]), f"{cid}: introduction is no later than qualification")

    covered_r: set[str] = set()
    covered_ac: set[str] = set()
    for tid, task in tasks.items():
        check(task["status"] == "not_started", f"{tid}: initial implementation state")
        check(set(task["dependsOn"]) <= set(tasks) and tid not in task["dependsOn"],
              f"{tid}: valid predecessors")
        check(len(task["dependsOn"]) == len(set(task["dependsOn"])), f"{tid}: no duplicate predecessors")
        check(set(task["requirementIds"]) <= expected_r, f"{tid}: valid requirement references")
        check(set(task["acceptanceIds"]) <= expected_ac, f"{tid}: valid acceptance references")
        check({"AC" + r[1:] for r in task["requirementIds"]} == set(task["acceptanceIds"]),
              f"{tid}: matching requirement and evidence contributions")
        check(task["phase"] in backlog["phaseDefinitions"], f"{tid}: defined gate")
        for key in ["inputs", "ownedPaths", "outputs", "definitionOfDone", "stopConditions"]:
            check(bool(task[key]), f"{tid}: nonempty {key}")
        check(all(portable_path(p) for p in task["ownedPaths"]), f"{tid}: portable owned paths")
        covered_r.update(task["requirementIds"])
        covered_ac.update(task["acceptanceIds"])
    check(covered_r == expected_r and covered_ac == expected_ac, "Work items cover every requirement and acceptance obligation")
    ready = sorted(t for t, item in tasks.items() if not item["dependsOn"])
    check(ready == ["T01"], "T01 is the only initial ready work item")
    ordered: list[str] = []
    pending = set(tasks)
    while pending:
        layer = sorted(t for t in pending if set(tasks[t]["dependsOn"]) <= set(ordered))
        if not layer:
            break
        ordered.extend(layer)
        pending.difference_update(layer)
    check(not pending, "Work-item dependency graph is acyclic")
    check(backlog["packRoot"] == ".", "Backlog root is portable")

    policies = index_by_id(experiments["policies"], "Policies")
    variants = index_by_id(experiments["variants"], "Interruption variants")
    check(set(policies) == {"P0", "P1", "P2"}, "Policy comparison: P0/P1/P2")
    check(set(variants) == {f"H{i}" for i in range(8)}, "Interruption comparison: H0–H7")
    check(experiments["status"] == "planned" and experiments["runtimeVerified"] is False,
          "Experiment results are unverified")
    check(all(v["status"] == "not_run" and not v["evidenceRefs"] for v in variants.values()),
          "All interruption cases remain not_run")
    check(evidence["status"] == "unverified" and not evidence["runs"] and not evidence["evidenceRefs"],
          "Environment template contains no runtime qualification")
    check(all(value is None for key in ["target", "dependencies"] for value in evidence[key].values()),
          "No target-machine versions inferred from this preparation environment")

    stale_markers = re.compile(r"\{\{(?:TODO|PLACEHOLDER)|__INSERT_|\[TODO\]|turn\d+(?:search|view|fetch)\d+")
    for path in sorted(ROOT.rglob("*.md")):
        check(not stale_markers.search(path.read_text(encoding="utf-8")),
              f"Document has no unresolved template or internal citation token: {path.relative_to(ROOT)}")

    integrity_count = None
    if args.check_integrity:
        check((ROOT / "validation-results.json").is_file(), "Release validation report exists")
        integrity_count = validate_integrity()

    report = {
        "planRevision": 3,
        "artifactValidationOnly": True,
        "requirements": len(requirements),
        "acceptanceCases": len(cases),
        "workItems": len(tasks),
        "initialReadyWorkItems": ready,
        "topologicalOrder": ordered,
        "continuationPolicies": sorted(policies),
        "interruptionVariants": sorted(variants),
        "runtimeAcceptanceCasesExecuted": 0,
        "runtimeCapabilitiesQualified": 0,
        "checks": len(CHECKS),
        "integrityFilesChecked": integrity_count,
        "failures": FAILURES,
        "status": "artifact_checks_passed" if not FAILURES else "artifact_checks_failed",
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 1 if FAILURES else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(json.dumps({"status": "artifact_checks_failed", "artifactValidationOnly": True,
                          "error": str(exc)}, indent=2))
        sys.exit(1)
