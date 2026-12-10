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
import opennexus_memory
import ouc_migrate
import proxy_chain
import warp_embedded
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
    monkeypatch.setattr(kore_asar, "find_opencode_asar", lambda: asar_path)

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
    if ctypes.sizeof(ctypes.c_void_p) == 8:
        assert ctypes.sizeof(win_job._JOBOBJECT_BASIC_LIMIT_INFORMATION) == 64
        assert ctypes.sizeof(win_job._IO_COUNTERS) == 48
        assert ctypes.sizeof(win_job._JOBOBJECT_EXTENDED_LIMIT_INFORMATION) == 144
    assert win_job.assign(-1) is False
    assert win_job.assign(0) is False
    assert win_job.assign(99999999) is False


def _isolate_memory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    mem_dir = tmp_path / "memory"
    monkeypatch.setattr(kore_common, "MEMORY_DIR", mem_dir)
    monkeypatch.setattr(kore_common, "SETTINGS_FILE", tmp_path / "settings.json")
    return mem_dir


def test_memory_dedupe_spaces_and_case(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    r1 = opennexus_memory.add("proj1", "Comp500", r"C:\Work\Comp500", "Usar   Bun  no projeto", "directive")
    r2 = opennexus_memory.add("proj1", "Comp500", r"C:\Work\Comp500", "usar bun no projeto", "directive")
    assert r1["ok"] is True and r1["deduped"] is False
    assert r2["ok"] is True and r2["deduped"] is True
    ents = opennexus_memory.entries("proj1")
    assert len(ents) == 1


def test_memory_cap_drops_oldest(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    t_base = 1765400000.0
    for i in range(30):
        monkeypatch.setattr(opennexus_memory.time, "time", lambda val=t_base + i: val)
        opennexus_memory.add("projcap", "CapProj", r"C:\Work\CapProj", f"fact number {i}", "manual")
    ents = opennexus_memory.entries("projcap")
    assert len(ents) == 25
    texts = [e["text"] for e in ents]
    assert "fact number 29" in texts
    assert "fact number 0" not in texts
    assert "fact number 4" not in texts


def test_memory_render_respects_max_block_chars_on_line_boundary(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    t_base = 1765400000.0
    for i in range(15):
        monkeypatch.setattr(opennexus_memory.time, "time", lambda val=t_base + i: val)
        opennexus_memory.add("projren", "Comp500", r"C:\Work\Comp500", f"entry-{i:02d}-" + ("x" * 180), "manual")
    block = opennexus_memory.render("projren", max_entries=15, max_chars=opennexus_memory.MAX_BLOCK_CHARS)
    assert len(block) <= opennexus_memory.MAX_BLOCK_CHARS
    assert block.startswith("<learned_memory>\n")
    assert block.endswith("\n</learned_memory>")
    # Every bullet line must be complete (not cut mid-entry)
    bullet_lines = [ln for ln in block.splitlines() if ln.startswith("- [Comp500] ")]
    assert len(bullet_lines) >= 1
    assert all(ln.endswith("x" * 180) for ln in bullet_lines)


def test_memory_project_from_payload_working_directory(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    payload = {
        "messages": [
            {"role": "system", "content": "<env>\nWorking directory: C:\\Users\\Ryan\\Documents\\Work\\Comp500\n</env>"},
            {"role": "user", "content": "oi"},
        ]
    }
    key, name = opennexus_memory.project_from_payload(payload)
    assert name == "Comp500"
    assert len(key) == 12
    assert key != "global"


def test_memory_apply_idempotent(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    opennexus_memory.add("projidem", "Comp500", r"C:\Work\Comp500", "usar Bun no lugar de npm", "directive")
    payload = {
        "messages": [
            {"role": "system", "content": "You are helpful."},
            {"role": "user", "content": "hello"},
        ]
    }
    first = opennexus_memory.apply(payload, "projidem")
    second = opennexus_memory.apply(first, "projidem")
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    assert first["messages"][0]["content"].count("<learned_memory>") == 1


def test_memory_apply_does_not_alter_user_messages(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    opennexus_memory.add("projusr", "Comp500", r"C:\Work\Comp500", "sempre rodar pytest", "directive")
    payload = {
        "messages": [
            {"role": "user", "content": "keep my exact user text untouched"},
        ]
    }
    out = opennexus_memory.apply(payload, "projusr")
    user_msgs = [m for m in out["messages"] if m["role"] == "user"]
    assert len(user_msgs) == 1
    assert user_msgs[0]["content"] == "keep my exact user text untouched"
    assert out["messages"][0]["role"] == "system"
    assert "<learned_memory>" in out["messages"][0]["content"]


def test_memory_consume_directive_without_mutating_original(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    original = {
        "messages": [
            {"role": "system", "content": "Working directory: C:\\Work\\DemoApp"},
            {"role": "user", "content": "#memoria: usar Bun neste projeto\nagora rode os testes"},
        ]
    }
    snap = json.dumps(original, sort_keys=True)
    cleaned, meta = opennexus_memory.consume(original, {"memory_enabled": True})
    assert json.dumps(original, sort_keys=True) == snap
    assert meta["captured"] == 1
    assert meta["project"] == "DemoApp"
    assert "#memoria:" not in cleaned["messages"][1]["content"]
    assert "agora rode os testes" in cleaned["messages"][1]["content"]
    ents = opennexus_memory.entries(meta["key"])
    assert len(ents) == 1 and ents[0]["text"] == "usar Bun neste projeto"


def test_memory_project_isolation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _isolate_memory(tmp_path, monkeypatch)
    opennexus_memory.add("projA", "Alpha", r"C:\Work\Alpha", "alpha secret fact", "manual")
    opennexus_memory.add("projB", "Beta", r"C:\Work\Beta", "beta secret fact", "manual")
    a_texts = [e["text"] for e in opennexus_memory.entries("projA")]
    b_texts = [e["text"] for e in opennexus_memory.entries("projB")]
    assert a_texts == ["alpha secret fact"]
    assert b_texts == ["beta secret fact"]


def _free_local_port() -> int:
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_warp_embedded_status_without_binary(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "SETTINGS_FILE", tmp_path / "settings.json")
    monkeypatch.setattr(warp_embedded, "_assets_dir", lambda: tmp_path / "no_assets")
    st = warp_embedded.status()
    assert st["binary_ok"] is False
    assert st["ready"] is False
    assert st["binary"] == ""
    assert st["last_error"]


def test_warp_embedded_open_tunnel_fails_when_relay_down(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    dead_port = _free_local_port()
    monkeypatch.setenv("KORE_EMBED_RELAY_PORT", str(dead_port))
    with pytest.raises(ConnectionError):
        warp_embedded.open_tunnel("example.com", 443, timeout=0.5)


def test_warp_embedded_relay_returns_502_when_usque_down(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import socket
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "DAEMON_LOG", tmp_path / "kore.log")
    relay_port = _free_local_port()
    dead_usque_port = _free_local_port()
    monkeypatch.setenv("KORE_EMBED_RELAY_PORT", str(relay_port))
    monkeypatch.setenv("KORE_EMBED_USQUE_PORT", str(dead_usque_port))

    def _read_all(sock: socket.socket) -> bytes:
        chunks: list[bytes] = []
        while True:
            part = sock.recv(4096)
            if not part:
                break
            chunks.append(part)
        return b"".join(chunks)

    ok, _msg = warp_embedded._start_relay_server(relay_port, dead_usque_port)
    assert ok is True
    try:
        # CONNECT when usque is dead -> 502 warp_embedded_down
        with socket.create_connection(("127.0.0.1", relay_port), timeout=3.0) as s:
            s.settimeout(3.0)
            s.sendall(b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n")
            resp = _read_all(s)
        assert b"502" in resp.split(b"\r\n", 1)[0]
        assert b"warp_embedded_down" in resp

        # Plain absolute-URI GET when usque is dead -> 502 warp_embedded_down
        with socket.create_connection(("127.0.0.1", relay_port), timeout=3.0) as s:
            s.settimeout(3.0)
            s.sendall(b"GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n")
            resp_get = _read_all(s)
        assert b"502" in resp_get.split(b"\r\n", 1)[0]
        assert b"warp_embedded_down" in resp_get
    finally:
        warp_embedded._stop_relay_server()


def test_warp_embedded_stop_refuses_foreign_pid_mismatch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "DAEMON_LOG", tmp_path / "kore.log")
    (tmp_path / "run").mkdir(parents=True, exist_ok=True)
    # Write our own python PID (definitely not usque.exe) into warp_embedded.json
    kore_common.atomic_write_json(
        tmp_path / "run" / "warp_embedded.json",
        {
            "pid": os.getpid(),
            "create_time": 1.0,
            "usque_port": 41993,
            "relay_port": 41992,
            "registered_at": None,
            "last_rotate": None,
            "last_error": None,
        },
    )
    res = warp_embedded.stop()
    assert res["ok"] is False
    assert res["msg"] == "pid_mismatch"
