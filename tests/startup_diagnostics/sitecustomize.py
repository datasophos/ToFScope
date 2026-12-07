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

_run = subprocess.run


def _diagnostic_run(*args, **kwargs):
    command = args[0] if args else kwargs.get("args", [])
    if not isinstance(command, (list, tuple)) or not command or os.path.basename(str(command[0])).lower() not in ("git", "git.exe"):
        return _run(*args, **kwargs)
    action = next((arg for arg in command if arg in ("rev-parse", "status")), "other")
    started = time.monotonic()
    print(f"startup diagnostics: Git command started ({action})", flush=True, file=sys.stderr)
    try:
        return _run(*args, **kwargs)
    except Exception as exc:
        print(f"startup diagnostics: Git command failed ({action}): {type(exc).__name__}", flush=True, file=sys.stderr)
        raise
    finally:
        elapsed = time.monotonic() - started
        print(f"startup diagnostics: Git command finished ({action}) after {elapsed:.3f}s", flush=True, file=sys.stderr)


subprocess.run = _diagnostic_run

if os.environ.get("TOFSCOPE_COMPARE_MODE") == "pipe":
    import tofscope.version

    def _original_pipe_output(command, timeout=1):
        print("startup diagnostics: using original pipe lookup", flush=True, file=sys.stderr)
        return subprocess.check_output(
            command, stderr=subprocess.DEVNULL, text=True, timeout=timeout,
        )

    tofscope.version._git_output = _original_pipe_output
