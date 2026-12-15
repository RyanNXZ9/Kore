"""The launcher only runs Kore and preserves CLI arguments."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

import kore_common
import kore_setup
import ouc_common


def test_no_external_lookup(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(kore_common, "__file__", str(tmp_path / "src/kore_common.py"))
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path / "Kore")
    monkeypatch.setattr(kore_common, "LOCAL_APPDATA", tmp_path)
    for key in ("PATH", "ProgramFiles", "ProgramFiles(x86)"):
        monkeypatch.setenv(key, str(tmp_path))
    for file in ("opencode.exe", "Programs/OpenCode/OpenCode.exe", "Programs/OpenCode/resources/app.asar"):
        path = tmp_path / file
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
    monkeypatch.delenv("KORE_DESKTOP_CLI", raising=False)
    monkeypatch.setenv("KORE_OPENCODE_CLI", str(tmp_path / "opencode.exe"))
    assert kore_common.find_kore_cli() is None
    assert ouc_common.find_opencode_cli() is None
    assert kore_common.find_opencode_desktop() is None
    cli = tmp_path / "Kore/bin/kore.exe"
    cli.parent.mkdir(parents=True)
    cli.touch()
    assert ouc_common.find_opencode_cli() == str(cli)


def test_forward_cli(monkeypatch):
    calls = []
    monkeypatch.setattr(kore_setup, "find_kore_cli", lambda: "kore.exe")
    monkeypatch.setattr(kore_setup.subprocess, "call", lambda args: calls.append(args) or 17)
    for args in (["rede", "--sem-abrir"], ["run", "--", "--uninstall"]):
        assert kore_setup.main(args) == 17
        assert calls[-1] == ["kore.exe", *args]


def test_default_and_install_open_the_desktop_without_cli(tmp_path, monkeypatch):
    desktop = tmp_path / "Kore.exe"
    monkeypatch.setattr(kore_setup, "_SRC", tmp_path / "src")
    monkeypatch.setattr(kore_setup, "find_opencode_desktop", lambda: desktop)
    monkeypatch.setattr(kore_setup, "find_kore_cli", lambda: None)
    calls = []
    monkeypatch.setattr(kore_setup, "_launch_desktop", calls.append)
    for args in ([], ["--install"]):
        assert kore_setup.main(args) == 0
        assert calls[-1] == str(desktop)


def test_bundled_cli_precedes_installed_console(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path)
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin/kore.exe").touch()
    cli = tmp_path / "kore-cli.exe"
    cli.touch()
    monkeypatch.setenv("KORE_DESKTOP_CLI", str(cli))
    assert kore_common.find_kore_cli() == str(cli)


def test_gateway_reads_bundled_engine_version(monkeypatch):
    import opennexus_gateway as gateway
    from subprocess import CompletedProcess

    monkeypatch.delenv("KORE_OPENCODE_UA_VERSION", raising=False)
    monkeypatch.setattr(gateway, "_UA_VERSION", "")
    monkeypatch.setattr(kore_common, "find_kore_cli", lambda: "kore-cli.exe")
    calls = []

    def version(args, **kwargs):
        calls.append(args)
        return CompletedProcess(args, 0, "kore v2.4.6-kore.1.0.19\n", "")

    monkeypatch.setattr(gateway.subprocess, "run", version)
    assert gateway._opencode_ua_version() == "2.4.6"
    assert gateway._opencode_ua_version() == "2.4.6"
    assert calls == [["kore-cli.exe", "--version"]]


def test_gateway_does_not_guess_a_missing_engine_version(monkeypatch):
    import opennexus_gateway as gateway

    monkeypatch.delenv("KORE_OPENCODE_UA_VERSION", raising=False)
    monkeypatch.setattr(gateway, "_UA_VERSION", "")
    monkeypatch.setattr(kore_common, "find_kore_cli", lambda: None)
    assert gateway._opencode_ua_version() == "unknown"
