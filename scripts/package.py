"""Build a deterministic source ZIP with only release inputs and synthetic receipts."""

import hashlib
import json
from pathlib import Path
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "codex-chrome-agent-pack-v3"
ARTIFACT = ROOT / "dist" / "codex-chrome-companion-0.13.1.zip"


def sources():
    yield from (
        ROOT / name
        for name in (
            "README.md",
            "AGENTS.md",
            "CHANGELOG.md",
            "Makefile",
            "companion",
            ".gitignore",
        )
    )
    yield ROOT / "script/build_and_run.sh"
    yield ROOT / ".impeccable/config.json"
    skill = ROOT / "skills/codex-chrome-companion"
    for name in (
        "SKILL.md",
        "agents/openai.yaml",
        "references/public-browsing.md",
        "references/shared-tab.md",
        "references/recovery.md",
    ):
        yield skill / name
    yield from (
        path
        for path in (ROOT / "extension/shared-tab").iterdir()
        if path.is_file()
        and not path.name.startswith(".")
        and path.suffix in {".json", ".mjs", ".js", ".html", ".css", ".png", ".svg"}
    )
    yield ROOT / ".codex/environments/environment.toml"
    yield ROOT / "native/Package.swift"
    yield ROOT / "native/Tests/PanelSmoke.swift"
    yield from (ROOT / "native/Sources").rglob("*.swift")
    manifest = json.loads((PACK / "release-manifest.json").read_bytes())
    yield PACK / "release-manifest.json"
    for item in manifest["files"]:
        path = PACK / item["path"]
        if hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
            raise ValueError("Original plan integrity check failed")
        yield path
    allowed = {
        "packages": {".py", ".md", ".in", ".txt"},
        "scripts": {".py"},
        "tests": {".py", ".mjs"},
        "fixtures": {".json", ".md", ".py"},
        "evidence": {".md", ".json", ".jsonl", ".py"},
    }
    for folder, suffixes in allowed.items():
        yield from (
            p
            for p in (ROOT / folder).rglob("*")
            if p.is_file()
            and p.suffix in suffixes
            and not any(
                part.startswith(".") or part == "__pycache__"
                for part in p.relative_to(ROOT).parts
            )
        )
    # This folder contains the local dependency installation. Only direct
    # source files and the two Node manifests are part of a source release.
    for p in (ROOT / "spikes/connection").iterdir():
        if p.is_file() and (
            p.suffix in {".md", ".mjs", ".py"}
            or p.name
            in {
                "main_chrome_focus.js",
                "main_chrome_decision.js",
                "package.json",
                "package-lock.json",
            }
        ):
            yield p


def main():
    ARTIFACT.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=ARTIFACT.parent, delete=False) as staged:
        tmp = Path(staged.name)
    try:
        with zipfile.ZipFile(tmp, "w") as archive:
            for path in sorted(sources()):
                if path.is_symlink() or not path.resolve().is_relative_to(ROOT):
                    raise ValueError("Refusing to package a symlink or external file")
                name = path.relative_to(ROOT).as_posix()
                entry = zipfile.ZipInfo(
                    f"codex-chrome-companion/{name}", (2026, 12, 7, 0, 0, 0)
                )
                entry.create_system = 3
                entry.external_attr = (
                    0o100755
                    if name in {"companion", "script/build_and_run.sh"}
                    else 0o100644
                ) << 16
                archive.writestr(
                    entry, path.read_bytes(), zipfile.ZIP_DEFLATED, compresslevel=9
                )
        tmp.chmod(0o644)
        tmp.replace(ARTIFACT)
    finally:
        tmp.unlink(missing_ok=True)
    print(
        f"{hashlib.sha256(ARTIFACT.read_bytes()).hexdigest()}  {ARTIFACT.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
