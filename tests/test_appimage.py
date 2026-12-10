"""Linux packaging contracts: relocation, persistent launchers and frozen helpers."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest
import psutil

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

import kore_common
import kore_sandbox

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="Linux packaging")


def test_frozen_daemon_uses_persistent_wrapper(tmp_path, monkeypatch):
    wrapper = tmp_path / "persistent runtime" / "kore-daemon"
    wrapper.parent.mkdir()
    wrapper.write_text("#!/bin/sh\n", encoding="utf-8")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setenv("KORE_DAEMON_BIN", str(wrapper))
    assert kore_common.daemon_launch_argv() == [str(wrapper)]


def test_frozen_sandbox_dispatches_through_executable(monkeypatch):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    cmd = kore_sandbox.build_bwrap_command(["/bin/true"], "/tmp/relay.sock", bwrap="/bin/bwrap")
    child = cmd[cmd.index("--") + 1:]
    assert child[:3] == [sys.executable, "--sandbox", "--sandbox-child"]


def test_packaged_desktop_is_detected_by_process_name(tmp_path, monkeypatch):
    binary = tmp_path / "kore-desktop"
    shutil.copy2(shutil.which("sleep"), binary)
    child = subprocess.Popen([str(binary), "30"])
    try:
        process = psutil.Process(child.pid)
        process.info = process.as_dict(attrs=["name", "cmdline"])
        monkeypatch.setattr(psutil, "process_iter", lambda _attrs: iter([process]))
        assert kore_common.is_opencode_running()
    finally:
        child.terminate()
        child.wait(timeout=5)


def test_appdir_survives_original_location_disappearing(tmp_path):
    source = tmp_path / "download with spaces"
    source.mkdir()
    (source / "bundle.id").write_text("a" * 64 + "\n")
    (source / "AppRun").write_bytes((ROOT / "packaging/appimage/AppRun").read_bytes())
    (source / "AppRun").chmod(0o755)
    bin_dir = source / "usr/bin"
    bin_dir.mkdir(parents=True)
    probe = bin_dir / "kore-setup"
    probe.write_text('#!/bin/sh\nprintf "%s\\n" "$KORE_BUNDLE_ROOT" "$@"\n')
    probe.chmod(0o755)
    env = os.environ.copy()
    env["XDG_DATA_HOME"] = str(tmp_path / 'data $cash %field')
    env.pop("KORE_BUNDLE_ROOT", None)
    first = subprocess.run([str(source / "AppRun"), "--version"], env=env, text=True, capture_output=True)
    assert first.returncode == 0, first.stderr
    persistent = Path(first.stdout.splitlines()[0])
    assert persistent.is_relative_to(Path(env["XDG_DATA_HOME"]))
    source.rename(tmp_path / "removed download")
    second = subprocess.run([str(persistent / "AppRun"), "--version"], env=env, text=True, capture_output=True)
    assert second.returncode == 0, second.stderr
    assert second.stdout == first.stdout


def test_desktop_autostart_quotes_reserved_characters(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    wrapper = tmp_path / 'a $b `c` %d "q"' / "kore-daemon"
    wrapper.parent.mkdir()
    wrapper.write_text("#!/bin/sh\n")
    monkeypatch.setenv("KORE_DAEMON_BIN", str(wrapper))
    ok, detail = kore_common.set_autostart(True, kore_common.daemon_launch_command())
    assert ok, detail
    entry = (tmp_path / "autostart/kore.desktop").read_text()
    assert "%%d" in entry
    assert "'" not in entry.split("Exec=", 1)[1].splitlines()[0]
    assert "\\\\$" in entry
