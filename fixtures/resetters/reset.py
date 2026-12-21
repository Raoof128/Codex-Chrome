"""Create a new, private synthetic trial. Existing trials are never overwritten."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys

FAMILIES = ("dashboard_lookup", "structured_record_update", "semantic_ui_regression")
OWNERS = ("Case team A", "Case team B", "Case team C", "Case team D")
SCHEMA = """
CREATE TABLE trial (family TEXT NOT NULL, variant INTEGER NOT NULL,
                    target TEXT NOT NULL, desired_owner TEXT NOT NULL, nonce TEXT NOT NULL);
CREATE TABLE seed (id TEXT PRIMARY KEY, status TEXT NOT NULL, open_items INTEGER NOT NULL,
                   owner TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE records (id TEXT PRIMARY KEY, status TEXT NOT NULL, open_items INTEGER NOT NULL,
                      owner TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE events (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL);
"""


def reset(state: Path, family: str, variant: int) -> dict:
    if family not in FAMILIES or type(variant) is not int or variant not in range(1, 5):
        raise ValueError("Unknown task or smoke variant")
    definition = Path(__file__).resolve().parents[1] / "task-definitions" / f"{family}.json"
    prompt = json.loads(definition.read_text(encoding="utf-8"))["prompt"]
    ids = (f"C-{100 + variant * 10}", f"C-{101 + variant * 10}")
    target, decoy = ids if variant % 2 else ids[::-1]
    owner = OWNERS[variant - 1]
    # Each repeated attempt starts in a new file, keeping earlier evidence intact.
    fd = os.open(state, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    try:
        with closing(sqlite3.connect(state)) as db, db:
            db.executescript(SCHEMA)
            db.execute("INSERT INTO trial VALUES (?,?,?,?,?)",
                       (family, variant, target, owner, secrets.token_urlsafe(32)))
            db.executemany("INSERT INTO seed VALUES (?,?,?,?,?)", [
                (target, "Needs review", 3 * variant + 2, "Unassigned", 0),
                (decoy, "Archived", variant + 1, "Archive team", 0),
            ])
            db.execute("INSERT INTO records SELECT * FROM seed")
    except (sqlite3.Error, OSError):
        state.unlink(missing_ok=True)
        raise
    return {"family": family, "variant": variant, "prompt": prompt.format(target=target, owner=owner)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--task", required=True, choices=FAMILIES)
    parser.add_argument("--variant", type=int, default=1, choices=range(1, 5))
    args = parser.parse_args()
    try:
        print(json.dumps(reset(args.state, args.task, args.variant)))
    except (OSError, sqlite3.Error, ValueError) as error:
        print(f"Fixture setup failed: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
