"""Portable launcher preferences and real service lifecycle."""
import tempfile
import time
import unittest
from pathlib import Path

from tofscope.windows_launcher import ServiceController, load_folder, save_folder


class LauncherTests(unittest.TestCase):
    def test_comparison_mode_selects_original_pipe_lookup(self):
        import os
        import subprocess
        import sys

        env = {**os.environ, "PYTHONPATH": str(Path(__file__).parent / "startup_diagnostics"),
               "TOFSCOPE_COMPARE_MODE": "pipe"}
        result = subprocess.run(
            [sys.executable, "-c", "import tofscope.version; print(tofscope.version._git_output.__name__)"],
            env=env, capture_output=True, text=True, timeout=10, check=True,
        )
        self.assertEqual(result.stdout.strip(), "_original_pipe_output")

    def test_startup_diagnostics_capture_git_and_thread_stacks(self):
        import os
        import subprocess
        import sys

        diagnostics = Path(__file__).parent / "startup_diagnostics"
        env = {**os.environ, "PYTHONPATH": str(diagnostics),
               "TOFSCOPE_DIAGNOSTIC_DUMP_AFTER": "0.1"}
        result = subprocess.run(
            [sys.executable, "-c", "import subprocess, time; subprocess.run(['git', '--version'], check=True); time.sleep(0.3)"],
            env=env, capture_output=True, text=True, timeout=10, check=True,
        )
        self.assertIn("startup diagnostics: Git command started", result.stderr)
        self.assertIn("startup diagnostics: Git command finished", result.stderr)
        self.assertIn("Timeout", result.stderr)
        self.assertIn("<string>", result.stderr)

    def test_open_file_uses_platform_handler(self):
        from unittest.mock import patch

        from tofscope.windows_launcher import open_local_file
        path = Path("/tmp/tofscope-config.toml")
        with patch("os.name", "posix"), patch("sys.platform", "darwin"), patch("subprocess.Popen") as process:
            open_local_file(path)
        process.assert_called_once_with(["open", str(path)])

    def test_button_icons_use_native_foreground(self):
        from types import SimpleNamespace

        from tofscope.windows_launcher import button_icons

        class Image:
            def __init__(self, **kwargs):
                self.colors = set()

            def put(self, color, position):
                self.colors.add(color)

        for color in ("#222222", "#ffffff"):
            icons = button_icons(SimpleNamespace(PhotoImage=Image), color)
            self.assertTrue(all(icon.colors == {color} for icon in icons.values()))

    def test_config_created_and_preserved(self):
        from tofscope.config import load_settings
        from tofscope.windows_launcher import ensure_config
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            config = ensure_config(state)
            self.assertIn("uncomment", config.read_text().lower())
            self.assertIn("Stop, then Start", config.read_text())
            self.assertEqual(load_settings(config, env={}, cli={"data_root": state}).response_bytes, 1024**4)
            config.write_text("[tofscope]\nresponse_bytes = 12345\n")
            self.assertEqual(ensure_config(state).read_text(), "[tofscope]\nresponse_bytes = 12345\n")

    def test_worker_loads_config_and_keeps_launcher_settings(self):
        from unittest.mock import patch

        from tofscope.windows_launcher import run_worker
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            config = state / "config.toml"
            config.write_text('[tofscope]\nresponse_bytes = 12345\nhost = "0.0.0.0"\nport = 1\n')
            with patch("tofscope.cli.run_service") as run, patch("threading.Thread"):
                run_worker([str(state), str(state / "runtime"), "1234", str(config)])
            settings = run.call_args.args[0]
            self.assertEqual(settings.response_bytes, 12345)
            self.assertEqual((settings.host, settings.port), ("127.0.0.1", 1234))

    def test_worker_reads_changes_on_next_start(self):
        from unittest.mock import patch

        from tofscope.windows_launcher import run_worker
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            config = state / "config.toml"
            arguments = [str(state), str(state / "runtime"), "1234", str(config)]
            with patch("tofscope.cli.run_service") as run, patch("threading.Thread"):
                config.write_text("[tofscope]\nresponse_bytes = 100\n")
                run_worker(arguments)
                config.write_text("[tofscope]\nresponse_bytes = 200\n")
                run_worker(arguments)
            self.assertEqual([call.args[0].response_bytes for call in run.call_args_list], [100, 200])

    def test_worker_uses_local_origin_with_discovered_hosted_configuration(self):
        from unittest.mock import patch

        from tofscope.windows_launcher import run_worker
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            system = state / "system.toml"
            system.write_text('[tofscope]\npublic_origin = "https://example.org"\n')
            config = state / "config.toml"
            config.write_text("[tofscope]\n")
            with (patch("tofscope.config.config_paths", return_value=[system]),
                  patch("tofscope.cli.run_service") as run, patch("threading.Thread")):
                run_worker([str(state), str(state / "runtime"), "1234", str(config)])
            self.assertIsNone(run.call_args.args[0].public_origin)

    def test_preferences_roundtrip_and_invalid_preferences(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.assertEqual(load_folder(state), "")
            folder = state / "acquisitions with spaces"
            folder.mkdir()
            save_folder(state, folder)
            self.assertEqual(load_folder(state), str(folder))
            (state / "launcher.json").write_text("broken")
            self.assertEqual(load_folder(state), "")

    def test_service_ready_duplicate_start_and_clean_stop(self):
        import json
        import os
        import subprocess
        import urllib.request
        from unittest.mock import patch

        from tofscope import __version__
        from tofscope import version as version_module

        checkout = Path(version_module.__file__).resolve().parents[2]
        expected_commit = None
        if (checkout / ".git").exists():
            expected_commit = subprocess.run(
                ["git", "-C", str(checkout), "rev-parse", "--short=7", "HEAD"],
                stdin=subprocess.DEVNULL, capture_output=True, text=True,
                timeout=15, check=True,
            ).stdout.strip()
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            folder = state / "acquisitions with spaces"
            folder.mkdir()
            service = ServiceController(state)
            try:
                diagnostics = str(Path(__file__).parent / "startup_diagnostics")
                pythonpath = os.pathsep.join(filter(None, [diagnostics, os.environ.get("PYTHONPATH")]))
                with patch.dict(os.environ, {"PYTHONPATH": pythonpath}):
                    service.start(folder)
                process = service.process
                with self.assertRaises(ValueError):
                    service.start(folder)
                deadline = time.monotonic() + 30
                while not service.ready() and time.monotonic() < deadline:
                    if process.poll() is not None:
                        self.fail(service.log_path.read_text())
                    time.sleep(0.1)
                if os.environ.get("TOFSCOPE_COMPARE_MODE"):
                    print(f"\nLauncher comparison ({os.environ['TOFSCOPE_COMPARE_MODE']}):\n{service.log_path.read_text()}", flush=True)
                self.assertTrue(service.ready(), service.log_path.read_text())
                if expected_commit is not None:
                    credential = json.loads((service.runtime_dir / "launch.json").read_text())
                    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                    with opener.open(credential["url"] + "/healthz", timeout=5) as response:
                        label = json.load(response)["display_version"]
                    expected = f"{__version__}+dev.{expected_commit}"
                    self.assertIn(label, (expected, expected + ".dirty"), service.log_path.read_text())
                    if os.environ.get("TOFSCOPE_COMPARE_MODE"):
                        print(f"Launcher comparison development version: {label}", flush=True)
                self.assertIn("#bootstrap=", service.browser_url())
                service.stop()
                self.assertEqual(process.returncode, 0)
                self.assertFalse(service.ready())
                self.assertFalse(service.runtime_dir.exists())
                service.stop()
            finally:
                service.stop()

    def test_invalid_folder_does_not_start_process(self):
        with tempfile.TemporaryDirectory() as directory:
            service = ServiceController(Path(directory))
            with self.assertRaises(ValueError):
                service.start(Path(directory) / "missing")
            self.assertIsNone(service.process)

    def test_service_stops_when_parent_pipe_closes(self):
        with tempfile.TemporaryDirectory() as directory:
            service = ServiceController(Path(directory))
            try:
                service.start(Path(directory))
                process = service.process
                process.stdin.close()
                self.assertEqual(process.wait(timeout=15), 0, service.log_path.read_text())
            finally:
                service.stop()

    def test_startup_failure_is_available_in_log(self):
        import os
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as directory:
            service = ServiceController(Path(directory))
            try:
                with patch.dict(os.environ, {"TOFSCOPE_GLOBAL_BYTES": "invalid"}):
                    service.start(Path(directory))
                self.assertNotEqual(service.process.wait(timeout=15), 0)
                self.assertFalse(service.ready())
                self.assertIn("invalid", service.log_path.read_text())
            finally:
                service.stop()

    def test_stop_cleans_up_if_child_exits_during_pipe_write(self):
        import subprocess
        import sys
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as directory:
            service = ServiceController(Path(directory))
            service.runtime_dir = Path(directory) / "runtime"
            service.runtime_dir.mkdir()
            process = subprocess.Popen([sys.executable, "-c", "pass"], stdin=subprocess.PIPE)
            process.wait(timeout=5)
            service.process = process
            # Model the child exiting immediately after the initial poll.
            with patch.object(process, "poll", return_value=None):
                service.stop()
            self.assertIsNone(service.process)
            self.assertFalse(service.runtime_dir.exists())
