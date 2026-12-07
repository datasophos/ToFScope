"""Display information for source checkouts."""

import re
from pathlib import Path
from subprocess import DEVNULL, SubprocessError, check_output

from tofscope import __version__


def display_version(root: Path | None = None) -> str:
    root = root if root is not None else Path(__file__).resolve().parents[2]
    if not (root / ".git").exists():
        return __version__

    git = ["git", "--no-optional-locks", "-C", str(root)]
    try:
        commit = check_output(
            [*git, "rev-parse", "--short=7", "HEAD"],
            stderr=DEVNULL,
            text=True,
            timeout=1,
        ).strip()
        if not re.fullmatch(r"[0-9a-f]{7,64}", commit):
            return __version__
        changes = check_output(
            [*git, "status", "--porcelain"],
            stderr=DEVNULL,
            timeout=1,
        )
    except (OSError, SubprocessError):
        return __version__

    suffix = ".dirty" if changes else ""
    return f"{__version__}+dev.{commit}{suffix}"
