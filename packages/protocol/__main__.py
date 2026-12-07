"""Validate a single JSON document from a file or standard input."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .validation import ContractError, ProtocolError, frame_limit, validate


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "kind",
        choices=(
            "request",
            "result",
            "observation",
            "capability",
            "action",
            "predicate",
        ),
    )
    parser.add_argument(
        "path", nargs="?", help="Read this file, or omit to use standard input."
    )
    options = parser.parse_args()
    try:
        limit = frame_limit(options.kind) + 1
        if options.path:
            with Path(options.path).open("rb") as reader:
                raw = reader.read(limit)
        else:
            raw = sys.stdin.buffer.read(limit)
        validate(raw, options.kind)
    except ProtocolError as exc:
        print(f"Rejected ({exc.rule}).", file=sys.stderr)
        return 1
    except (OSError, ContractError):
        print("Unable to read input or load local contracts.", file=sys.stderr)
        return 2
    print(f"Valid {options.kind}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
