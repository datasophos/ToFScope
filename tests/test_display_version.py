import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tofscope import __version__
from tofscope.version import display_version


class DisplayVersionTests(unittest.TestCase):
    def test_installed_package_uses_release_version(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch("tofscope.version.check_output") as git,
        ):
            self.assertEqual(display_version(Path(directory)), __version__)
            git.assert_not_called()

    def test_checkout_uses_commit_and_dirty_suffix(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".git").touch()
            for changes in ("", " M src/tofscope/api/app.py\n"):
                with patch(
                    "tofscope.version.check_output", side_effect=["4f59c69\n", changes]
                ):
                    suffix = ".dirty" if changes else ""
                    self.assertEqual(
                        display_version(root), f"{__version__}+dev.4f59c69{suffix}"
                    )
            with patch(
                "tofscope.version.check_output",
                side_effect=subprocess.TimeoutExpired("git", 1),
            ):
                self.assertEqual(display_version(root), __version__)
