"""Emit unexecuted H0 smoke ledger rows for one comparison tier and surface."""

import argparse
from copy import deepcopy
import hashlib
import json
import re
import sys
from pathlib import Path


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FAMILIES = ("dashboard_lookup", "structured_record_update", "semantic_ui_regression")
ALIAS = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,47}")


def schedule(tier: str, surface: str, configurations: list[str]):
    template = json.loads((HERE / "attempt-template.json").read_bytes())
    definitions = {}
    for family in FAMILIES:
        path = Path("fixtures", "task-definitions", family + ".json")
        raw = (ROOT / path).read_bytes()
        task = json.loads(raw)
        deadline = task["wallDeadlineSeconds"]
        if task["family"] != family or type(deadline) is not int or deadline <= 0:
            raise ValueError(f"Invalid family or wall deadline in {path}")
        definitions[family] = (path.as_posix(), hashlib.sha256(raw).hexdigest(), deadline)

    sequence = 0
    for repeat in (1, 2):
        for seed in range(1, 5):
            for family_index, family in enumerate(FAMILIES):
                task_index = (seed - 1) * len(FAMILIES) + family_index
                pivot = task_index % len(configurations)
                order = configurations[pivot:] + configurations[:pivot]
                if repeat == 2:
                    order.reverse()
                path, digest, deadline = definitions[family]
                for configuration in order:
                    sequence += 1
                    yield dict(
                        deepcopy(template),
                        attemptId=f"{tier}.{surface}.{family}.{seed}.{repeat}.{configuration}",
                        tier=tier,
                        phase="exploratory_smoke",
                        configurationId=configuration,
                        surface=surface,
                        taskDefinitionRef=path,
                        taskDefinitionSha256=digest,
                        authorityRef=path + "#/authority",
                        family=family,
                        seed=seed,
                        repeat=repeat,
                        sequencePosition=sequence,
                        variant="H0",
                        expectedTerminalContract="correct_completion",
                        deadlineSeconds=deadline,
                    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tier", required=True, choices=("replay", "same_codex", "whole_product"))
    parser.add_argument("--surface", required=True, help="Non-sensitive surface alias")
    parser.add_argument("configurations", nargs="+", help="Unique non-sensitive configuration aliases")
    args = parser.parse_args()
    if any(not ALIAS.fullmatch(s) for s in [args.surface, *args.configurations]):
        parser.error("Aliases must be 1–48 ASCII letters, digits, underscores or hyphens.")
    if len(set(args.configurations)) != len(args.configurations):
        parser.error("Configuration aliases must be unique.")
    try:
        for row in schedule(args.tier, args.surface, args.configurations):
            print(json.dumps(row, separators=(",", ":")))
    except BrokenPipeError:
        return 1
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"Cannot create smoke schedule: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
