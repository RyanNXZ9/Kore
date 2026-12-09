"""Automated test suite for Kore (fully isolated via tmp_path, never touches real app.asar or %LOCALAPPDATA%\\Kore)."""
from __future__ import annotations

import ctypes
from http.server import ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import struct
import sys
import threading
import urllib.error
import urllib.request
import zipfile

import pytest

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_asar
import kore_common
import kore_daemon
import kore_plugins
import ouc_migrate
import proxy_chain
import win_job


def _make_synthetic_asar(dest: Path, html: str) -> Path:
    """Create a minimal valid Electron .asar archive containing out/renderer/index.html."""
    raw_html = html.encode("utf-8")
    header = {
        "files": {
            "out": {
                "files": {
                    "renderer": {
                        "files": {
                            "index.html": {
                                "size": len(raw_html),
                                "offset": "0",
                            }
                        }
                    }
                }
            }
        }
    }
    js = json.dumps(header, separators=(",", ":")).encode("utf-8")
    pad = (4 - len(js) % 4) % 4
    payload = 4 + len(js) + pad
    hdr_bytes = struct.pack("<IIII", 4, payload + 4, payload, len(js)) + js + (b"\0" * pad)
    dest.write_bytes(hdr_bytes + raw_html)
    return dest


def test_daemon_auth_cors_host_and_audit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    tok_file = tmp_path / "daemon.token"
    monkeypatch.setattr(kore_common, "DAEMON_TOKEN_FILE", tok_file)
    monkeypatch.setattr(kore_daemon._KoreHandler, "_cached_token", None)
    captured: list[tuple[str, str]] = []
    monkeypatch.setattr(kore_daemon, "append_log", lambda msg, level="info": captured.append((level, msg)))

    srv = ThreadingHTTPServer(("127.0.0.1", 0), kore_daemon._KoreHandler)
    port = srv.server_port
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        tok = kore_common.daemon_token(create=True)
        assert len(tok) >= 24

        # /health without token -> 403
        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=3)
        assert exc.value.code == 403

        # /health with X-Kore-Token -> 200
        req_ok = urllib.request.Request(f"http://127.0.0.1:{port}/health", headers={"X-Kore-Token": tok})
        with urllib.request.urlopen(req_ok, timeout=3) as resp:
            assert resp.status == 200

        # Host: evil.com -> 403
        req_host = urllib.request.Request(
            f"http://127.0.0.1:{port}/health",
            headers={"Host": "evil.com", "X-Kore-Token": tok},
        )
        with pytest.raises(urllib.error.HTTPError) as exc_h:
            urllib.request.urlopen(req_host, timeout=3)
        assert exc_h.value.code == 403

        # Origin: https://evil.com -> 403 and no ACAO
        req_evil = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/status",
            headers={"Origin": "https://evil.com"},
        )
        with pytest.raises(urllib.error.HTTPError) as exc_o:
            urllib.request.urlopen(req_evil, timeout=3)
        assert exc_o.value.code == 403
        assert exc_o.value.headers.get("Access-Control-Allow-Origin") is None

        # Origin: oc://app -> 204 with ACAO
        req_oc = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/status",
            method="OPTIONS",
            headers={
                "Origin": "oc://app",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "x-kore-token",
            },
        )
        with urllib.request.urlopen(req_oc, timeout=3) as resp_oc:
            assert resp_oc.status == 204
            assert resp_oc.headers.get("Access-Control-Allow-Origin") == "oc://app"

        # POST /api/plugins/audit accepts `id` and logs `plugin=<id> perm=<perm>`
        req_aud = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/plugins/audit",
            data=json.dumps({"id": "demo", "permission": "ui.network", "detail": "blocked"}).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Kore-Token": tok},
            method="POST",
        )
        with urllib.request.urlopen(req_aud, timeout=3) as resp_aud:
            assert resp_aud.status == 200
        assert any(lvl == "warn" and "plugin=demo perm=ui.network" in msg for lvl, msg in captured)
    finally:
        srv.shutdown()
        srv.server_close()


def test_asar_inject_restore_and_legacy_cleanup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    tok_file = tmp_path / "daemon.token"
    monkeypatch.setattr(kore_common, "DAEMON_TOKEN_FILE", tok_file)
    monkeypatch.setattr(kore_asar, "BACKUPS_DIR", tmp_path / "backups")
    monkeypatch.setattr(kore_asar, "BACKUP_ASAR", tmp_path / "backups" / "app.asar.orig")
    monkeypatch.setattr(kore_asar, "BACKUP_META", tmp_path / "backups" / "asar_backup.json")
    monkeypatch.setattr(kore_asar, "PATCH_STATE_FILE", tmp_path / "asar_patch.json")
    monkeypatch.setattr(kore_asar, "SHADOW_ASAR", tmp_path / "desktop" / "resources" / "app.asar")
    monkeypatch.setattr(kore_asar, "SHADOW_DESKTOP_LAUNCHER", tmp_path / "bin" / "opencode-desktop-kore")
    monkeypatch.setattr(kore_asar, "is_opencode_running", lambda: False)
    monkeypatch.setattr(kore_asar, "asar_integrity_enforced", lambda: False)
    monkeypatch.setattr(kore_asar, "_AUTO_REPATCHED", False)

    base_html = (
        '<!doctype html><html><head>'
        '<style id="opennexus-wordmark" data-x="1">body{}</style>'
        '</head><body><div id="root"></div>'
        '<script id="opennexus-extras" data-v="1e0bd6419a65">console.log("legacy");</script>'
        '</body></html>'
    )
    asar_path = _make_synthetic_asar(tmp_path / "app.asar", base_html)
    monkeypatch.setattr(kore_asar, "find_opencode_asar", lambda skip_shadow=False: asar_path)

    # Before patch: patched=False, legacy_patch=True
    st0 = kore_asar.status()
    assert st0["installed"] is True
    assert st0["patched"] is False
    assert st0["legacy_patch"] is True

    # Idempotence on synthetic HTML with both legacy blocks
    once = kore_asar._inject_html(base_html, enable=True)
    twice = kore_asar._inject_html(once, enable=True)
    assert once == twice
    assert "opennexus-extras" not in once
    assert "opennexus-wordmark" not in once
    assert 'id="kore-loader"' in once

    # Apply patch writes file and clears legacy_patch
    ok, _, wrote = kore_asar.apply_patch()
    assert ok is True and wrote is True
    st1 = kore_asar.status()
    assert st1["patched"] is True
    assert st1["legacy_patch"] is False

    # Second auto_repatch_on_boot does NOT rewrite or set _AUTO_REPATCHED
    ar_ok, ar_msg = kore_asar.auto_repatch_on_boot()
    assert ar_ok is False and ar_msg == "Já integrado."
    assert kore_asar._AUTO_REPATCHED is False

    # Restore cleans marker
    cur = kore_asar._read_index_html(asar_path)
    kore_asar._rewrite_asar(asar_path, kore_asar._inject_html(cur, enable=False))
    assert 'id="kore-loader"' not in kore_asar._read_index_html(asar_path)


def test_settings_and_legacy_egress_migration(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    sf = tmp_path / "settings.json"
    ef = tmp_path / "egress_mode.json"
    monkeypatch.setattr(kore_common, "SETTINGS_FILE", sf)
    monkeypatch.setattr(proxy_chain, "EGRESS_CONFIG_FILE", ef)

    saved = kore_common.save_settings({"kore_wordmark": False, "gateway_enabled": True})
    assert saved["kore_wordmark"] is False
    assert saved["gateway_enabled"] is True
    loaded = kore_common.load_settings()
    assert loaded["kore_wordmark"] is False
    assert "egress_mode" not in loaded

    # Simulate legacy settings.json with egress_mode and run migration
    sf.write_text(json.dumps({"egress_mode": "tor", "warp_scope": "isolated"}), encoding="utf-8")
    assert ouc_migrate.migrate_legacy_egress_from_settings() is True
    migrated = json.loads(ef.read_text(encoding="utf-8"))
    assert migrated["mode"] == "tor"


def test_log_rotation_and_level_filter(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    log_p = tmp_path / "daemon.log"
    monkeypatch.setattr(kore_common, "LOG_MAX_BYTES", 512)
    monkeypatch.setenv("KORE_LOG_LEVEL", "warn")

    kore_common.append_log("filtered_info_line", path=log_p, level="info")
    kore_common.append_log("kept_warn_line", path=log_p, level="warn")
    content = log_p.read_text(encoding="utf-8")
    assert "filtered_info_line" not in content
    assert "kept_warn_line" in content

    for i in range(40):
        kore_common.append_log(f"rot-{i}-" + ("a" * 80), path=log_p, level="error")
    names = sorted(p.name for p in tmp_path.iterdir())
    assert "daemon.log" in names
    assert "daemon.log.1" in names
    assert "daemon.log.2" in names
    assert "daemon.log.3" not in names


def test_plugin_permissions_validation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_plugins, "PLUGINS_DIR", tmp_path)

    def _make_zip(manifest: dict) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("repo-main/kore.json", json.dumps(manifest))
            zf.writestr("repo-main/index.js", "console.log('ok');")
        return buf.getvalue()

    class _FakeResp:
        def __init__(self, payload: bytes) -> None:
            self._payload = payload
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self, n: int = -1) -> bytes: return self._payload

    # Unknown permission rejected and directory removed
    bad_zip = _make_zip({"id": "bad-pl", "name": "Bad", "version": "1.0.0", "permissions": ["ui.inject", "fs.exec"]})
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=25: _FakeResp(bad_zip))
    with pytest.raises(ValueError, match="fs.exec"):
        kore_plugins.install_from_repo("https://github.com/test/bad-pl", "main")
    assert not (tmp_path / "bad-pl").exists()

    # Missing permissions defaults to ["ui.inject"]
    good_zip = _make_zip({"id": "good-pl", "name": "Good", "version": "1.0.0"})
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout=25: _FakeResp(good_zip))
    res = kore_plugins.install_from_repo("https://github.com/test/good-pl", "main")
    assert res["ok"] is True
    assert res["plugin"]["permissions"] == ["ui.inject"]


def test_win_job_layout_and_invalid_pid() -> None:
    if os.name == "nt" and ctypes.sizeof(ctypes.c_void_p) == 8:
        assert ctypes.sizeof(win_job._JOBOBJECT_BASIC_LIMIT_INFORMATION) == 64
        assert ctypes.sizeof(win_job._IO_COUNTERS) == 48
        assert ctypes.sizeof(win_job._JOBOBJECT_EXTENDED_LIMIT_INFORMATION) == 144
    else:
        # Non-Windows uses the PDEATHSIG/registry backend; the Win32 structs are unused.
        assert win_job.preexec_fn() is not None if os.name != "nt" else win_job.preexec_fn() is None
    assert win_job.assign(-1) is False
    assert win_job.assign(0) is False
    assert win_job.assign(99999999) is False
