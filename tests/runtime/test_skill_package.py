"""Release tests for the Claude account upload."""

from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from scripts import package_skill


class SkillPackageTests(unittest.TestCase):
    def test_only_public_instructions_are_packaged(self):
        with tempfile.TemporaryDirectory() as temp:
            target = Path(temp) / "skill.zip"
            package_skill.build(target)
            original = target.read_bytes()
            package_skill.build(target)
            self.assertEqual(target.read_bytes(), original)
            with ZipFile(target) as package:
                self.assertEqual(
                    package.namelist(),
                    [
                        "codex-chrome-companion/SKILL.md",
                        "codex-chrome-companion/references/public-browsing.md",
                        "codex-chrome-companion/references/recovery.md",
                        "codex-chrome-companion/references/shared-tab.md",
                    ],
                )
                main = package.read(package.namelist()[0]).decode()
                self.assertNotIn("allowed-tools:", main)
                self.assertIn("name: codex-chrome-companion", main)
                self.assertIn("expectOrigin", main)
                self.assertIn("Claude Desktop", main)

    def test_invalid_input_preserves_the_previous_archive(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / "previous.zip"
            output.write_bytes(b"previous")
            (root / "SKILL.md").write_text("invalid metadata", encoding="utf-8")
            with patch.object(package_skill, "SKILL", root):
                with self.assertRaises(ValueError):
                    package_skill.build(output)
            self.assertEqual(output.read_bytes(), b"previous")
