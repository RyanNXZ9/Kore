"""Rootless Linux tests: bwrap relay, killswitch flag, lane integration, loader, autostart."""
from __future__ import annotations

import os
from pathlib import Path
import socket
import sys
import threading

import pytest

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_asar
import kore_common
import kore_sandbox
import ouc_firewall
import zen_lane

IS_LINUX = sys.platform.startswith("linux")
IS_WINDOWS = os.name == "nt"


def _echo_server() -> tuple[socket.socket, int, list[bytes]]:
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.bind(("127.0.0.1", 0))
    server.listen(4)
    received: list[bytes] = []

    def _serve() -> None:
        try:
            conn, _ = server.accept()
        except OSError:
            return
        try:
            data = conn.recv(65536)
            received.append(data)
            conn.sendall(b"echo:" + data)
        finally:
            conn.close()
            server.close()

    threading.Thread(target=_serve, daemon=True).start()
    return server, server.getsockname()[1], received


def test_proxy_bridge_unix_to_tcp_roundtrip(tmp_path: Path) -> None:
    if IS_WINDOWS:
        pytest.skip("AF_UNIX relay is Linux-only in this project")
    _server, port, received = _echo_server()
    bridge = kore_sandbox.ProxyBridge("127.0.0.1", port, socket_path=tmp_path / "bridge.sock")
    path = bridge.start()
    try:
        client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        client.settimeout(4.0)
        client.connect(str(path))
        client.sendall(b"ping")
        assert client.recv(64) == b"echo:ping"
        client.close()
    finally:
        bridge.stop()
    assert received == [b"ping"]
    assert not path.exists()


def test_build_bwrap_command_has_no_iptables_and_uses_relay_port() -> None:
    cmd = kore_sandbox.build_bwrap_command(
        ["/bin/true"],
        "/tmp/kore-test.sock",
        bwrap="/nix/store/fake/bin/bwrap",
    )
    text = " ".join(cmd)
    assert "--unshare-net" in cmd
    assert "--unshare-pid" in cmd
    assert "--die-with-parent" in cmd
    assert "iptables" not in text
    assert "systemd-run" not in text
    assert "HTTP_PROXY" in cmd
    assert "http://127.0.0.1:41987" in cmd
    assert "KORE_SANDBOX_ACTIVE" in cmd


def test_rootless_sandbox_blocks_direct_egress() -> None:
    ok, detail = kore_sandbox.sandbox_supported()
    if not ok:
        pytest.skip(f"bwrap/user namespaces unavailable: {detail}")
    _server, port, _received = _echo_server()
    code = kore_sandbox.launch_sandboxed(
        [
            sys.executable,
            "-c",
            "import socket\n"
            "try:\n"
            "    socket.create_connection(('1.1.1.1', 80), 2)\n"
            "    print('LEAK')\n"
            "except OSError as exc:\n"
            "    print('BLOCKED', exc)\n",
        ],
        proxy_port=port,
    )
    assert code == 0


def test_linux_killswitch_is_a_rootless_flag(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")
    flag = tmp_path / "killswitch.flag"
    monkeypatch.setattr(ouc_firewall, "KILLSWITCH_FLAG", flag)
    monkeypatch.setattr(kore_sandbox, "sandbox_supported", lambda force=False: (True, "ok"))

    def _forbidden(*_a, **_k):
        raise AssertionError("Linux killswitch must not call netsh/iptables")

    monkeypatch.setattr(ouc_firewall, "run_hidden", _forbidden)
    monkeypatch.setattr(ouc_firewall, "is_admin", _forbidden)

    ok, msg = ouc_firewall.install_killswitch()
    assert ok, msg
    assert flag.is_file()
    assert ouc_firewall.is_killswitch_installed() is True

    ok, msg = ouc_firewall.remove_killswitch()
    assert ok, msg
    assert not flag.exists()
    assert ouc_firewall.is_killswitch_installed() is False


def test_linux_killswitch_reports_unavailable_sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")
    monkeypatch.setattr(ouc_firewall, "KILLSWITCH_FLAG", tmp_path / "killswitch.flag")
    monkeypatch.setattr(kore_sandbox, "sandbox_supported", lambda force=False: (False, "no userns"))
    ok, msg = ouc_firewall.install_killswitch()
    assert ok is False
    assert "no userns" in msg


def test_zen_lane_uses_sandbox_instead_of_systemd_run(monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")

    class _FakeServer:
        def shutdown(self) -> None:
            pass

        def server_close(self) -> None:
            pass

    calls: list[tuple[list[str], dict]] = []

    def _fake_launch(cmd: list[str], **kwargs):
        calls.append((cmd, kwargs))
        return 0

    def _no_subprocess(*_a, **_k):
        raise AssertionError("zen_lane must not call systemd-run/subprocess.run when sandboxed")

    monkeypatch.setattr(zen_lane, "find_opencode_cli", lambda: "/bin/true")
    monkeypatch.setattr(zen_lane, "_ensure_tunnel_up", lambda: True)
    monkeypatch.setattr(zen_lane, "_print_cli_banner", lambda port: None)
    monkeypatch.setattr(zen_lane, "start_proxy_server", lambda port: (_FakeServer(), 45678, "edge"))
    monkeypatch.setattr(zen_lane.subprocess, "run", _no_subprocess)
    monkeypatch.setattr(kore_common, "load_settings", lambda: {})
    monkeypatch.setattr(kore_sandbox, "sandbox_supported", lambda force=False: (True, "ok"))
    monkeypatch.setattr(kore_sandbox, "launch_sandboxed", _fake_launch)
    monkeypatch.setattr(ouc_firewall, "is_killswitch_installed", lambda: True)
    monkeypatch.setattr(sys, "argv", ["zen_lane", "run"])

    assert zen_lane.main() == 0
    assert calls, "launch_sandboxed was not called"
    cmd, kwargs = calls[0]
    assert cmd[0] == "/bin/true"
    assert kwargs["proxy_port"] == 45678


def test_daemon_launch_prefers_stable_wrapper(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if IS_WINDOWS:
        pytest.skip("Linux daemon wrapper")
    exe = tmp_path / "kore-daemon"
    exe.write_text("#!/bin/sh\n", encoding="utf-8")
    exe.chmod(0o755)
    monkeypatch.setenv("KORE_DAEMON_BIN", str(exe))
    assert kore_common.daemon_launch_argv() == [str(exe)]
    assert str(exe) in kore_common.daemon_launch_command()


def test_loader_template_is_shared_and_substituted(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    js = kore_asar.loader_js("http://127.0.0.1:41990", 'tok"en')
    assert "__KORE_BASE__" not in js
    assert "__KORE_TOKEN__" not in js
    assert '"http://127.0.0.1:41990"' in js
    assert 'tok\\"en' in js
    assert (SRC / "kore_loader.js").is_file()
    assert "loader.js" in (ROOT / "kore_shim" / "main.js").read_text(encoding="utf-8")

    monkeypatch.setattr(kore_asar, "daemon_token", lambda create=True: "test-token")
    tag = kore_asar._loader_tag()
    assert 'id="kore-loader"' in tag
    assert "test-token" in tag


def test_linux_autostart_writes_xdg_entry(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    ok, msg = kore_common.set_autostart(True, "/home/u/.nix-profile/bin/kore-daemon")
    assert ok, msg
    desktop = tmp_path / "autostart" / "kore.desktop"
    assert desktop.is_file()
    text = desktop.read_text(encoding="utf-8")
    assert "Exec=/home/u/.nix-profile/bin/kore-daemon" in text
    ok, msg = kore_common.set_autostart(False, "")
    assert ok, msg
    assert not desktop.exists()


class _FakeProxyServer:
    def shutdown(self) -> None:
        pass

    def server_close(self) -> None:
        pass


def _prepare_lane(monkeypatch: pytest.MonkeyPatch, sandbox_ok: bool) -> None:
    monkeypatch.setattr(zen_lane, "find_opencode_cli", lambda: "/bin/true")
    monkeypatch.setattr(zen_lane, "_ensure_tunnel_up", lambda: True)
    monkeypatch.setattr(zen_lane, "_print_cli_banner", lambda port: None)
    monkeypatch.setattr(
        zen_lane, "start_proxy_server", lambda port: (_FakeProxyServer(), 45678, "edge")
    )
    monkeypatch.setattr(kore_common, "load_settings", lambda: {})
    monkeypatch.setattr(kore_sandbox, "sandbox_supported", lambda force=False: (sandbox_ok, "probe"))
    monkeypatch.setattr(ouc_firewall, "is_killswitch_installed", lambda: True)
    monkeypatch.setattr(sys, "argv", ["zen_lane", "run"])
    monkeypatch.delenv("KORE_SANDBOX_FALLBACK", raising=False)


def test_zen_lane_fails_closed_when_sandbox_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")
    _prepare_lane(monkeypatch, sandbox_ok=False)
    monkeypatch.setattr(
        zen_lane.subprocess,
        "run",
        lambda *a, **k: (_ for _ in ()).throw(AssertionError("must not run without sandbox")),
    )
    assert zen_lane.main() == 1


def test_zen_lane_fallback_runs_proxy_only_when_requested(monkeypatch: pytest.MonkeyPatch) -> None:
    if not IS_LINUX:
        pytest.skip("Linux-only")
    _prepare_lane(monkeypatch, sandbox_ok=False)
    monkeypatch.setenv("KORE_SANDBOX_FALLBACK", "1")
    calls: list[list[str]] = []

    class _Result:
        returncode = 0

    def _fake_run(cmd, **kwargs):
        calls.append(list(cmd))
        return _Result()

    monkeypatch.setattr(zen_lane.subprocess, "run", _fake_run)
    assert zen_lane.main() == 0
    assert calls and calls[0][0] == "/bin/true"
    assert "--standalone" in calls[0]


def test_build_bwrap_command_blocked_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    cmd = kore_sandbox.build_bwrap_command(
        ["/bin/true"], "/tmp/kore-test.sock", dns_mode="blocked", bwrap="/nix/store/fake/bin/bwrap"
    )
    assert "--ro-bind-try" in cmd
    assert "/etc/resolv.conf" in cmd
    assert "KORE_SANDBOX_DNS" in cmd
    assert cmd[cmd.index("KORE_SANDBOX_DNS") + 1] == "blocked"


def test_proxy_bridge_socket_is_private(tmp_path: Path) -> None:
    if IS_WINDOWS:
        pytest.skip("AF_UNIX relay is Linux-only")
    bridge = kore_sandbox.ProxyBridge("127.0.0.1", 9, socket_path=tmp_path / "s.sock")
    path = bridge.start()
    try:
        assert path.stat().st_mode & 0o777 == 0o600
    finally:
        bridge.stop()


def test_find_opencode_cli_honours_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if IS_WINDOWS:
        pytest.skip("executable bit/PATH semantics")
    import ouc_common

    exe = tmp_path / "opencode"
    exe.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    exe.chmod(0o755)
    monkeypatch.setenv("KORE_OPENCODE_CLI", str(exe))
    assert ouc_common.find_opencode_cli() == str(exe)
    assert kore_common.find_opencode_cli() == str(exe)


def test_asar_shim_launcher_honours_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if IS_WINDOWS:
        pytest.skip("Linux shim")
    shim = tmp_path / "opencode-desktop-kore"
    shim.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
    shim.chmod(0o755)
    monkeypatch.setenv("KORE_DESKTOP_SHIM", str(shim))
    monkeypatch.setattr(kore_asar.shutil, "which", lambda name: None)
    assert kore_asar._shim_launcher() == shim
    assert kore_asar.integration_mode() == "shim"


def test_desktop_env_sets_proxy_without_windows_flags() -> None:
    if IS_WINDOWS:
        pytest.skip("Linux desktop env")
    import kore_setup

    env = kore_setup._desktop_env()
    assert env["HTTPS_PROXY"] == "http://127.0.0.1:41987"
    assert env["NO_PROXY"].startswith("127.0.0.1")


def test_integration_mode_detects_flake_shim(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    if IS_WINDOWS:
        pytest.skip("Windows always uses the asar patch")
    for name in ("KORE_DESKTOP_ENTRY", "KORE_DESKTOP_RUNTIME", "KORE_DESKTOP_SHIM"):
        monkeypatch.delenv(name, raising=False)
    launcher = tmp_path / "opencode-desktop-kore"
    launcher.write_text("#!/bin/sh\n", encoding="utf-8")
    launcher.chmod(0o755)
    monkeypatch.setenv("KORE_DESKTOP_ENTRY", str(launcher))
    monkeypatch.delenv("KORE_DESKTOP_SHIM", raising=False)
    assert kore_asar._shim_launcher() == launcher
    assert kore_asar.integration_mode() == "shim"
    monkeypatch.delenv("KORE_DESKTOP_ENTRY", raising=False)
    real_app = tmp_path / "app.asar"
    real_app.write_text("asar", encoding="utf-8")
    monkeypatch.setenv("KORE_REAL_APP", str(real_app))
    monkeypatch.setattr(kore_asar.shutil, "which", lambda name: None)
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))
    # KORE_REAL_APP alone is not an executable launcher: it must not fake 'shim'.
    assert kore_asar._shim_launcher() is None
    assert kore_asar.integration_mode() == "patch"
