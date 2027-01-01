"""Package the Claude account skill separately from the Companion source ZIP."""

import json
from pathlib import Path
import re
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills" / "codex-chrome-companion"
GUIDES = ("public-browsing.md", "recovery.md", "shared-tab.md")


def skill_files() -> dict[str, bytes]:
    """Export only the public skill body and its three linked guides."""
    version = json.loads(
        (ROOT / "extension/shared-tab/manifest.json").read_text(encoding="utf-8")
    )["version"]
    entries = {}
    for name in ["SKILL.md", *(f"references/{guide}" for guide in GUIDES)]:
        source = SKILL / name
        if source.is_symlink() or source.resolve() != source or not source.is_file():
            raise ValueError(f"Unsafe skill path: {name}")
        text = source.read_text(encoding="utf-8")
        if name == "SKILL.md":
            header, delimiter, body = text.partition("\n---\n")
            match = re.fullmatch(
                r"---\nname: codex-chrome-companion\ndescription: ([^\n]{1,1024})\n"
                r"metadata:\n  version: \"([0-9.]+)\"\n  compatibility: [^\n]+\n"
                r"allowed-tools: [^\n]+",
                header,
            )
            if not delimiter or not match or match[2] != version:
                raise ValueError("Check skill metadata and extension version")
            # Claude account uploads need only name and description. Do not
            # transfer Claude Code's local tool grants or client configuration.
            text = (
                "---\nname: codex-chrome-companion\ndescription: "
                + json.dumps(match[1], ensure_ascii=False)
                + delimiter
                + body
            )
        entries[f"{SKILL.name}/{name}"] = text.encode("utf-8")
    return entries


def build(output: Path) -> None:
    entries = skill_files()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        candidate = Path(temp) / output.name
        with ZipFile(candidate, "w") as archive:
            for name, data in sorted(entries.items()):
                info = ZipInfo(name, (2027, 1, 2, 0, 0, 0))
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, ZIP_DEFLATED, compresslevel=9)
        with ZipFile(candidate) as archive:
            if archive.namelist() != sorted(entries) or any(
                archive.read(name) != content for name, content in entries.items()
            ):
                raise ValueError("Claude skill archive failed verification")
        candidate.replace(output)


if __name__ == "__main__":
    destination = ROOT / "dist" / "codex-chrome-companion-skill.zip"
    try:
        build(destination)
    except (OSError, KeyError, ValueError) as error:
        raise SystemExit(f"Unable to package the Claude skill: {error}") from error
    print(destination.relative_to(ROOT))
