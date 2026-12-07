"""Emit launcher startup diagnostics in the test service process only."""

import faulthandler
import os
import subprocess
import sys
import time

faulthandler.dump_traceback_later(
    float(os.environ.get("TOFSCOPE_DIAGNOSTIC_DUMP_AFTER", "20")),
    file=sys.stderr,
)

_check_output = subprocess.check_output


def _diagnostic_check_output(*args, **kwargs):
    command = args[0] if args else kwargs.get("args", [])
    if not isinstance(command, (list, tuple)) or not command or os.path.basename(str(command[0])).lower() not in ("git", "git.exe"):
        return _check_output(*args, **kwargs)
    action = next((arg for arg in command if arg in ("rev-parse", "status")), "other")
    started = time.monotonic()
    print(f"startup diagnostics: Git command started ({action})", flush=True, file=sys.stderr)
    try:
        return _check_output(*args, **kwargs)
    finally:
        elapsed = time.monotonic() - started
        print(f"startup diagnostics: Git command finished ({action}) after {elapsed:.3f}s", flush=True, file=sys.stderr)


subprocess.check_output = _diagnostic_check_output
