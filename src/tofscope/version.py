"""Display information for source checkouts."""

import re
import subprocess
import tempfile
from pathlib import Path
from subprocess import DEVNULL, SubprocessError

from tofscope import __version__


def _git_output(command: list[str], timeout: float = 1) -> str:
    # A descendant can keep a Windows stdout pipe open after Git is killed.
    with tempfile.TemporaryFile() as output:
        subprocess.run(command, stdin=DEVNULL, stdout=output, stderr=DEVNULL,
                       timeout=timeout, check=True)
        output.seek(0)
        return output.read().decode("utf-8", errors="replace")


def display_version(root: Path | None = None) -> str:
    root = root if root is not None else Path(__file__).resolve().parents[2]
    if not (root / ".git").exists():
        return __version__

    git = ["git", "--no-optional-locks", "-C", str(root)]
    try:
        commit = _git_output([*git, "rev-parse", "--short=7", "HEAD"]).strip()
        if not re.fullmatch(r"[0-9a-f]{7,64}", commit):
            return __version__
        changes = _git_output([*git, "status", "--porcelain"])
    except (OSError, SubprocessError):
        return __version__

    suffix = ".dirty" if changes else ""
    return f"{__version__}+dev.{commit}{suffix}"
