"""Unit and local integration tests for gateway in-place reset and Aether WARP backend."""
from __future__ import annotations

import hashlib
import http.client
import json
import os
from pathlib import Path
import socket
import sys
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_common
import opennexus_gateway
import opennexus_impersonate
import warp_aether


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


# ---------------------------------------------------------------- In-place reset tests
def test_virtual_session_identity_lifecycle() -> None:
    opennexus_gateway.clear_sessions()
    a1 = opennexus_gateway._get_virtual_identity("ses_real_alpha")
    a2 = opennexus_gateway._get_virtual_identity("ses_real_alpha")
    b1 = opennexus_gateway._get_virtual_identity("ses_real_beta")

    assert a1["virtual_sid"] == a2["virtual_sid"]
    assert a1["virtual_project"] == a2["virtual_project"]
    assert a1["virtual_sid"] != b1["virtual_sid"]
    assert a1["epoch"] == 0

    bumped = opennexus_gateway._bump_virtual_identity("ses_real_alpha")
    assert bumped["epoch"] == 1
    assert bumped["virtual_sid"] != a1["virtual_sid"]
    assert bumped["virtual_project"] != a1["virtual_project"]
    assert opennexus_gateway._select_tls_profile("chrome124", a1) == "chrome124"
    assert opennexus_gateway._select_tls_profile("chrome124", bumped) != "chrome124"

    payload = {"model": "big-pickle", "prompt_cache_key": "old_key", "metadata": {"session_id": "ses_real_alpha"}}
    mutated = opennexus_gateway._apply_virtual_payload(payload, bumped)
    assert mutated["prompt_cache_key"] == bumped["virtual_sid"]
    assert mutated["metadata"]["session_id"] == bumped["virtual_sid"]
    assert payload["prompt_cache_key"] == "old_key"  # original untouched


class _FakeResp:
    def __init__(self, status: int, body: bytes, ctype: str = "application/json", chunks: list[bytes] | None = None):
        self.status = status
        self._body = body
        self.headers = {"content-type": ctype}
        self._chunks = chunks if chunks is not None else [body]

    def read_all(self) -> bytes:
        return self._body

    def iter_chunks(self):
        for ch in self._chunks:
            yield ch

    def close(self) -> None:
        return None


def test_gateway_inplace_reset_on_429_preserves_same_chat(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", "http://fake.local/v1/chat/completions")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_inplace_reset": True, "memory_enabled": False, "gateway_backends": ["none"]},
    )

    seen_calls: list[dict[str, Any]] = []
    rotate_calls: list[int] = []

    def fake_rotate(**_kw: Any) -> dict[str, Any]:
        rotate_calls.append(1)
        return {"ok": True, "mode": "warp", "rotated": True, "detail": "warp-aether: rotated"}

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        seen_calls.append({
            "sid": hdrs.get("x-opencode-session-id"),
            "project": hdrs.get("x-opencode-project"),
            "impersonate": impersonate,
            "body": json.loads(body_bytes.decode("utf-8")),
        })
        if len(seen_calls) == 1:
            return _FakeResp(429, b'{"error":{"message":"Free usage limit exceeded","type":"provider.free-limit"}}')
        return _FakeResp(
            200,
            json.dumps({
                "id": "chatcmpl-ok",
                "object": "chat.completion",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "recovered"}, "finish_reason": "stop"}],
            }).encode("utf-8"),
        )

    monkeypatch.setattr(opennexus_gateway, "_rotate_egress", fake_rotate)
    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    st = opennexus_gateway.serve(port=port, background=True)
    assert st["running"] is True
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        req_body = json.dumps({
            "model": "deepseek-v4.1-flash-free",
            "messages": [{"role": "user", "content": "ping"}],
            "prompt_cache_key": "real_chat_1",
        })
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=req_body,
            headers={
                "Content-Type": "application/json",
                "x-opencode-session-id": "ses_real_chat_1",
            },
        )
        resp = conn.getresponse()
        raw = resp.read()
        assert resp.status == 200
        assert resp.getheader("X-Kore-Inplace-Reset") == "1"
        assert resp.getheader("X-Kore-Session-Epoch") == "1"
        data = json.loads(raw.decode("utf-8"))
        assert data["choices"][0]["message"]["content"] == "recovered"
        conn.close()

        assert len(rotate_calls) == 1
        assert len(seen_calls) == 2
        assert seen_calls[0]["sid"] != seen_calls[1]["sid"]
        assert seen_calls[0]["project"] != seen_calls[1]["project"]
        assert seen_calls[0]["impersonate"] != seen_calls[1]["impersonate"]
        assert seen_calls[1]["body"]["model"] == "deepseek-v4.1-flash-free"
        assert seen_calls[1]["body"]["prompt_cache_key"] == seen_calls[1]["sid"]
    finally:
        opennexus_gateway.stop()


def test_gateway_inplace_reset_on_sse_first_chunk_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", "http://fake.local/v1/chat/completions")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_inplace_reset": True, "memory_enabled": False, "gateway_backends": ["none"]},
    )

    calls = 0

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        nonlocal calls
        calls += 1
        if calls == 1:
            return _FakeResp(
                200,
                b"",
                ctype="text/event-stream; charset=utf-8",
                chunks=[b'data: {"error":{"message":"Free usage limit reached"}}\n\n'],
            )
        return _FakeResp(
            200,
            b"",
            ctype="text/event-stream; charset=utf-8",
            chunks=[
                b'data: {"id":"1","choices":[{"index":0,"delta":{"content":"ok"}}]}\n\n',
                b"data: [DONE]\n\n",
            ],
        )

    monkeypatch.setattr(opennexus_gateway, "_rotate_egress", lambda **_kw: {"ok": True, "mode": "warp", "rotated": True, "detail": "ok"})
    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({"model": "big-pickle", "stream": True, "messages": [{"role": "user", "content": "hi"}]}),
            headers={"Content-Type": "application/json", "x-opencode-session-id": "ses_sse_1"},
        )
        resp = conn.getresponse()
        body = resp.read()
        assert resp.status == 200
        assert resp.getheader("X-Kore-Inplace-Reset") == "1"
        assert b'"content":"ok"' in body
        assert calls == 2
        conn.close()
    finally:
        opennexus_gateway.stop()


# ---------------------------------------------------------------- Aether backend tests
def test_warp_aether_status_without_binary(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path / "kore_home")
    monkeypatch.setattr(warp_aether, "_assets_dir", lambda: tmp_path / "no_assets")
    monkeypatch.setenv("KORE_AETHER_RELAY_PORT", str(_free_port()))
    monkeypatch.setenv("KORE_AETHER_PROXY_PORT", str(_free_port()))
    st = warp_aether.status()
    assert st["binary_ok"] is False
    assert st["ready"] is False
    assert st["last_error"]


def test_warp_aether_sha256_verification(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    bin_name, sha_name = warp_aether._binary_names()
    exe = tmp_path / bin_name
    payload = b"fake-aether-binary"
    exe.write_bytes(payload)
    digest = hashlib.sha256(payload).hexdigest()
    (tmp_path / sha_name).write_text(f"{digest}  {bin_name}\n", encoding="utf-8")
    monkeypatch.setattr(warp_aether, "_assets_dir", lambda: tmp_path)

    path, err = warp_aether.locate_binary()
    assert err == ""
    assert Path(path) == exe

    # Corrupt checksum -> must fail closed
    (tmp_path / sha_name).write_text("0" * 64 + f"  {bin_name}\n", encoding="utf-8")
    path2, err2 = warp_aether.locate_binary()
    assert path2 == ""
    assert "sha256_mismatch" in err2


def test_warp_aether_escalation_and_argv(tmp_path: Path) -> None:
    assert warp_aether._next_escalation("masque", 0, "auto") == ("mim", 1)
    assert warp_aether._next_escalation("mim", 1, "auto") == ("gool", 2)
    assert warp_aether._next_escalation("gool", 2, "auto") == ("tor", 0)
    assert warp_aether._next_escalation("tor", 0, "auto") == ("masque", 1)
    assert warp_aether._next_escalation("masque", 0, "mim") == ("mim", 1)

    argv_mim = warp_aether.build_aether_argv(
        "aether.exe", tmp_path / "slot0.toml", 41995, 42095, "mim", use_h2=True, noize="gfw"
    )
    assert "--mim" in argv_mim
    assert "--h2" in argv_mim
    assert "--dual" in argv_mim
    assert "--no-quick-reconnect" in argv_mim
    assert argv_mim[argv_mim.index("--scan") + 1] == "verified"
    assert argv_mim[argv_mim.index("--noize") + 1] == "gfw"
    assert "--http-proxy" in argv_mim and "127.0.0.1:41995" in argv_mim

    argv_tor = warp_aether.build_aether_argv(
        "aether.exe", tmp_path / "slot1.toml", 41995, 42095, "tor", use_h2=False, noize="firewall"
    )
    assert "--tor" in argv_tor
    assert "--tor-http" in argv_tor and "127.0.0.1:41995" in argv_tor
    assert "--http-proxy" not in argv_tor
    assert "--h3" in argv_tor


def test_warp_aether_open_tunnel_fails_when_relay_down(monkeypatch: pytest.MonkeyPatch) -> None:
    dead_port = _free_port()
    monkeypatch.setenv("KORE_AETHER_RELAY_PORT", str(dead_port))
    with pytest.raises(OSError):
        warp_aether.open_tunnel("example.com", 443, timeout=0.5)


def test_warp_aether_relay_returns_502_when_proxy_down(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    relay_port = _free_port()
    dead_proxy_port = _free_port()
    ok, _msg = warp_aether._start_relay_server(relay_port, dead_proxy_port)
    assert ok is True
    def _read_all(sock: socket.socket) -> bytes:
        chunks: list[bytes] = []
        while True:
            ch = sock.recv(4096)
            if not ch:
                break
            chunks.append(ch)
        return b"".join(chunks)

    try:
        with socket.create_connection(("127.0.0.1", relay_port), timeout=5.0) as s:
            s.sendall(b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n")
            resp = _read_all(s)
        assert b"502" in resp and b"warp_aether_down" in resp

        with socket.create_connection(("127.0.0.1", relay_port), timeout=5.0) as s:
            s.sendall(b"GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\n\r\n")
            resp_get = _read_all(s)
        assert b"502" in resp_get and b"warp_aether_down" in resp_get
    finally:
        warp_aether._stop_relay_server()


def test_warp_aether_stop_refuses_foreign_pid_mismatch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    run_dir = tmp_path / "run"
    run_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(kore_common, "RUN_DIR", run_dir)
    kore_common.atomic_write_json(
        run_dir / "warp_aether.json",
        {"pid": os.getpid(), "create_time": 1.0, "relay_port": None, "proxy_port": None},
    )
    res = warp_aether.stop()
    assert res["ok"] is False
    assert res["msg"] == "pid_mismatch"


def test_gateway_two_inplace_retries_and_same_v6_escalation(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    # Leave _UPSTREAM_OVERRIDE None for _probe_egress_ip path? No, override _build_attempt_plan URL
    # while leaving _UPSTREAM_OVERRIDE None so _try_inplace_retry exercises real /64 comparison!
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", None)
    monkeypatch.setattr(opennexus_gateway, "PRIMARY_UPSTREAM_URL", "http://fake.local/v1/chat/completions")
    monkeypatch.setattr(opennexus_gateway, "_active_proxy_url", lambda: "http://127.0.0.1:41994")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {
            "gateway_inplace_reset": True,
            "gateway_inplace_retries": 2,
            "memory_enabled": False,
            "gateway_backends": ["none"],
        },
    )

    # Initial IP is 2606:4700:110:aaaa::1; 1st rotate returns same /64 (::2), forcing automatic escalation
    # to 2606:4700:110:bbbb::1; 2nd 429 triggers 2nd in-place retry to 2606:4700:110:cccc::1 -> 200 OK!
    probe_ips = iter([
        "2606:4700:110:aaaa::1",  # old_bucket on retry #1
        "2606:4700:110:bbbb::1",  # old_bucket on retry #2
    ])
    rotate_ips = iter([
        "2606:4700:110:aaaa::2",  # same /64 -> triggers force escalation!
        "2606:4700:110:bbbb::1",  # new /64 after escalation
        "2606:4700:110:cccc::1",  # new /64 on retry #2
    ])
    rotate_forces: list[bool] = []

    def fake_probe(proxy_url, timeout=3.0) -> str:
        return next(probe_ips, "2606:4700:110:dddd::1")

    def fake_rotate(*, force: bool = False) -> dict[str, Any]:
        rotate_forces.append(force)
        return {"ok": True, "mode": "warp", "rotated": True, "ip": next(rotate_ips, ""), "detail": f"force={force}"}

    seen_sids: list[str] = []

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        seen_sids.append(str(hdrs.get("x-opencode-session-id")))
        if len(seen_sids) <= 2:
            return _FakeResp(429, b'{"error":{"message":"Free usage limit exceeded"}}')
        return _FakeResp(
            200,
            json.dumps({
                "id": "chatcmpl-ok2",
                "object": "chat.completion",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok-after-2"}, "finish_reason": "stop"}],
            }).encode("utf-8"),
        )

    monkeypatch.setattr(opennexus_gateway, "_probe_egress_ip", fake_probe)
    monkeypatch.setattr(opennexus_gateway, "_rotate_egress", fake_rotate)
    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({"model": "deepseek-v4.1-flash-free", "messages": [{"role": "user", "content": "hi"}]}),
            headers={"Content-Type": "application/json", "x-opencode-session-id": "ses_multi_retry"},
        )
        resp = conn.getresponse()
        raw = resp.read()
        assert resp.status == 200
        assert resp.getheader("X-Kore-Inplace-Reset") == "2"
        assert resp.getheader("X-Kore-Session-Epoch") == "2"
        assert json.loads(raw)["choices"][0]["message"]["content"] == "ok-after-2"
        conn.close()

        assert len(seen_sids) == 3
        assert len(set(seen_sids)) == 3
        # 1st rotate (False) gave same /64 -> escalated immediately (True), then 2nd retry (True)
        assert rotate_forces == [False, True, True]
    finally:
        opennexus_gateway.stop()


def test_gateway_sse_peek_skips_keepalive_comments(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", "http://fake.local/v1/chat/completions")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_inplace_reset": True, "memory_enabled": False, "gateway_backends": ["none"]},
    )

    calls = 0

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        nonlocal calls
        calls += 1
        if calls == 1:
            return _FakeResp(
                200,
                b"",
                ctype="text/event-stream; charset=utf-8",
                chunks=[
                    b": ping - keepalive\n\n",
                    b"\n",
                    b"event: error\n",
                    b'data: {"error":{"message":"Free usage limit reached"}}\n\n',
                ],
            )
        return _FakeResp(
            200,
            b"",
            ctype="text/event-stream; charset=utf-8",
            chunks=[
                b": ping\n\n",
                b'data: {"id":"2","choices":[{"index":0,"delta":{"content":"clean"}}]}\n\n',
                b"data: [DONE]\n\n",
            ],
        )

    monkeypatch.setattr(opennexus_gateway, "_rotate_egress", lambda **kw: {"ok": True, "mode": "warp", "rotated": True, "detail": "ok"})
    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({"model": "big-pickle", "stream": True, "messages": [{"role": "user", "content": "hi"}]}),
            headers={"Content-Type": "application/json", "x-opencode-session-id": "ses_sse_keepalive"},
        )
        resp = conn.getresponse()
        body = resp.read()
        assert resp.status == 200
        assert resp.getheader("X-Kore-Inplace-Reset") == "1"
        assert b": ping" in body
        assert b'"content":"clean"' in body
        assert calls == 2
        conn.close()
    finally:
        opennexus_gateway.stop()


def test_kore_network_and_guard_rotate_via_aether_and_reconcile(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import kore_network
    import warp_embedded
    import zen_guard

    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "SETTINGS_FILE", tmp_path / "settings.json")
    kore_common.save_settings({"warp_backend": "aether"})

    # 1. kore_network.rotate_now escalates when 1st hop keeps same /64, succeeds on 2nd hop
    net = kore_network.KoreNetworkEngine()
    monkeypatch.setattr(kore_network, "_foreign_proxy_owner", lambda _p: None)
    monkeypatch.setattr(kore_network, "is_port_open", lambda _h, _p: True)
    monkeypatch.setattr(kore_network.proxy_chain, "get_egress_config", lambda: {"mode": "warp"})
    monkeypatch.setattr(kore_network.auto_resume, "clear_opencode_free_limit", lambda: None)
    monkeypatch.setattr(kore_network.auto_resume, "is_auto_resume_enabled", lambda: False)

    traces = iter([
        {"ip": "2606:4700:110:1111::1", "warp": "on"},  # initial
        {"ip": "2606:4700:110:1111::9", "warp": "on"},  # 1st hop: same /64!
        {"ip": "2606:4700:110:2222::1", "warp": "on"},  # 2nd hop (escalated): new /64!
    ])
    monkeypatch.setattr(kore_network, "trace_service_proxy", lambda timeout=6.0: next(traces))
    monkeypatch.setattr(warp_aether, "ready_for_egress", lambda: True)
    rot_calls: list[bool] = []

    def fake_ae_rotate(*, reprovision: bool = False, force: bool = False) -> dict[str, Any]:
        rot_calls.append(force)
        tier = "mim" if force else "masque"
        return {"ok": True, "msg": f"started:{tier}", "tier": tier, "slot": int(force)}

    monkeypatch.setattr(warp_aether, "rotate", fake_ae_rotate)
    res = net.rotate_now(reason="limit")
    assert res["ok"] is True
    assert res["ip"] == "2606:4700:110:2222::1"
    assert res["tier"] == "mim"
    assert rot_calls == [False, True]

    # 2. zen_guard._rotate logs structured source=aether line
    guard_log = tmp_path / "guard.log"
    monkeypatch.setattr(zen_guard, "GUARD_LOG_FILE", guard_log)
    monkeypatch.setattr(zen_guard, "_egress_mode", lambda: "warp")
    monkeypatch.setattr(zen_guard, "_save_state", lambda _s: None)
    g_traces = iter([
        {"ip": "2606:4700:110:2222::1", "warp": "on"},
        {"ip": "2606:4700:110:3333::1", "warp": "on"},
    ])
    monkeypatch.setattr(zen_guard, "trace_service_proxy", lambda timeout=6.0: next(g_traces))
    gstate: dict[str, Any] = {"hops": 0, "pending": {"ses_abc": 1}}
    zen_guard._rotate(gstate, warp_bin=None, resume=False, wall_sessions=["ses_abc"])
    assert gstate["verified_ip"] == "2606:4700:110:3333::1"
    log_txt = guard_log.read_text(encoding="utf-8")
    assert "source=aether" in log_txt and "result=ok" in log_txt

    # 3. reconcile_warp_backends stops Aether when switching to 'embedded'
    stopped_ae: list[int] = []
    monkeypatch.setattr(warp_aether, "status", lambda: {"aether_pid": 99999})
    monkeypatch.setattr(warp_aether, "stop", lambda: (stopped_ae.append(1) or {"ok": True, "msg": "stopped"}))
    monkeypatch.setattr(warp_embedded, "status", lambda: {"usque_pid": None})
    kore_common.save_settings({"warp_backend": "embedded"})
    rec = net.reconcile_warp_backends()
    assert rec["resolved"] == "embedded"
    assert len(stopped_ae) == 1


def test_aether_runtime_dll_block_falls_back_to_embedded_in_auto(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import warp_embedded

    monkeypatch.setattr(kore_common, "SETTINGS_FILE", tmp_path / "settings.json")
    kore_common.save_settings({"warp_backend": "auto"})
    monkeypatch.setattr(kore_common, "find_warp_cli", lambda: None)

    class _CrashedProc:
        def poll(self) -> int:
            return -1073741502  # 0xC0000142 STATUS_DLL_INIT_FAILED

    monkeypatch.setattr(warp_aether, "_RUNTIME_BLOCKED", False)
    ok, _trace, err = warp_aether._wait_tunnel_ready(_CrashedProc(), 41995, timeout=1.0)  # type: ignore[arg-type]
    assert ok is False
    assert "0xc0000142" in err
    assert warp_aether._RUNTIME_BLOCKED is True
    assert warp_aether.enabled() is False
    assert warp_embedded.enabled() is True
    monkeypatch.setattr(warp_aether, "_RUNTIME_BLOCKED", False)


def test_opencode_25_session_part_handoff_and_ptbr_wall_pipeline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sqlite3
    import auto_resume
    import chat_handoff
    import wall_watch
    import zen_guard

    assert chat_handoff.AVAILABLE is True

    db_file = tmp_path / "opencode.db"
    proj_dir = tmp_path / "proj"
    proj_dir.mkdir(parents=True, exist_ok=True)

    con = sqlite3.connect(str(db_file))
    con.executescript(
        """
        CREATE TABLE session_v2 (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            title TEXT,
            directory TEXT,
            agent TEXT,
            model TEXT,
            time_archived INTEGER,
            time_updated INTEGER
        );
        CREATE TABLE session_message (
            id TEXT PRIMARY KEY,
            session_id TEXT,
            type TEXT,
            seq INTEGER,
            time_created INTEGER,
            data TEXT
        );
        CREATE TABLE session_part (
            message_id TEXT,
            session_id TEXT,
            ordinal INTEGER,
            type TEXT,
            time_created INTEGER,
            data TEXT
        );
        """
    )
    sid = "ses_real_251_limit"
    con.execute(
        "INSERT INTO session_v2 VALUES (?, NULL, ?, ?, 'build', ?, NULL, 2000)",
        (sid, "Refatorar Proxy Kore", str(proj_dir), json.dumps({"providerID": "opencode", "id": "deepseek-v4.1-flash-free"})),
    )
    # 1. First user prompt stored in OpenCode 2.5.1 metadata.displayText (no legacy d.text!)
    con.execute(
        "INSERT INTO session_message VALUES ('msg_1', ?, 'user', 1, 1000, ?)",
        (sid, json.dumps({"metadata": {"displayText": "adicione suporte multi-hop no modulo de rede"}})),
    )
    # 2. First assistant reply stored in OpenCode 2.5.1 session_part (`content: []` in session_message!)
    con.execute(
        "INSERT INTO session_message VALUES ('msg_2', ?, 'assistant', 2, 1100, ?)",
        (sid, json.dumps({"content": [], "finish": "stop"})),
    )
    con.execute(
        "INSERT INTO session_part VALUES ('msg_2', ?, 0, 'reasoning', 1101, ?)",
        (sid, json.dumps({"type": "reasoning", "text": "Vou checar as portas 41994 e 41995 antes de editar."})),
    )
    con.execute(
        "INSERT INTO session_part VALUES ('msg_2', ?, 1, 'tool', 1102, ?)",
        (
            sid,
            json.dumps({
                "type": "tool",
                "name": "execute",
                "state": {"status": "completed", "input": {"code": "git status -s"}, "output": "M src/kore_network.py"},
            }),
        ),
    )
    con.execute(
        "INSERT INTO session_part VALUES ('msg_2', ?, 2, 'text', 1103, ?)",
        (sid, json.dumps({"type": "text", "text": "Inspecionei o modulo de rede e mapeei as portas."})),
    )
    # 3. Second user prompt that gets cut off by PT-BR free limit message!
    con.execute(
        "INSERT INTO session_message VALUES ('msg_3', ?, 'user', 3, 1500, ?)",
        (sid, json.dumps({"metadata": {"displayText": "agora implemente o fallback automatico e rode os testes"}})),
    )
    con.execute(
        "INSERT INTO session_message VALUES ('msg_4', ?, 'assistant', 4, 1600, ?)",
        (
            sid,
            json.dumps({
                "content": [],
                "finish": "error",
                "error": {
                    "type": "provider.free-limit",
                    "message": "Você usou as mensagens gratuitas de hoje. Elas serão redefinidas às 21:13.",
                },
            }),
        ),
    )
    con.commit()
    con.close()

    monkeypatch.setattr(chat_handoff, "opencode_db_path", lambda: db_file)

    # Verify wall_watch catches the PT-BR limit row
    wstate: dict[str, Any] = {"wall_seen_ms": 500}
    wall_hit, hit_sids, _ = wall_watch.poll_db_walls(wstate, db_path=db_file, now_ms=2000, ignore_sessions=set())
    assert wall_hit is True
    assert hit_sids == [sid]

    # Verify OpenCode 2.5.1 `answers` and `build_handoff` extract 100% of session_part + unanswered prompt
    assert chat_handoff.answers(sid) == 1
    md = chat_handoff.build_handoff(sid)
    assert "adicione suporte multi-hop no modulo de rede" in md
    assert "Inspecionei o modulo de rede e mapeei as portas." in md
    assert "execute: git status -s -> M src/kore_network.py" in md
    assert "Vou checar as portas 41994 e 41995 antes de editar." in md
    assert "Pending user request interrupted by the limit" in md
    assert "agora implemente o fallback automatico e rode os testes" in md

    # Verify post-rotation _dispatch_auto_resume_sync migrates to a NEW chat instead of sending 'continue' to dead chat
    monkeypatch.setattr(zen_guard, "_egress_mode", lambda: "warp")
    monkeypatch.setattr(zen_guard, "_chat_move_enabled", lambda: True)
    monkeypatch.setattr(zen_guard, "_test_ip_first", lambda _st, _sids: "works")
    monkeypatch.setattr(zen_guard, "_archived_chats", lambda _sids: set())
    monkeypatch.setattr(zen_guard, "_save_state", lambda _st: None)
    monkeypatch.setattr(zen_guard, "GUARD_LOG_FILE", tmp_path / "guard.log")
    monkeypatch.setattr(zen_guard.time, "sleep", lambda _s: None)
    monkeypatch.setattr(auto_resume, "is_auto_resume_enabled", lambda: True)
    monkeypatch.setattr(auto_resume, "clear_opencode_free_limit", lambda: 0)

    moved_calls: list[tuple[str, str]] = []
    continue_calls: list[Any] = []
    monkeypatch.setattr(chat_handoff, "already_moved", lambda _s: "")
    monkeypatch.setattr(
        chat_handoff,
        "move_to_new_chat",
        lambda s, model_override="": (moved_calls.append((s, model_override)) or ("ses_new_fresh_chat", "ok")),
    )
    monkeypatch.setattr(
        auto_resume,
        "resume_active_session",
        lambda sids=None, model="": (continue_calls.append(sids) or (True, "ok")),
    )

    gstate: dict[str, Any] = {
        "last_ok_hop": 5000.0,
        "pending": {sid: 4990},
        "resumed": {},
    }
    zen_guard._dispatch_auto_resume_sync(gstate)
    assert len(moved_calls) == 1
    assert moved_calls[0][0] == sid
    assert sid not in gstate["pending"]
    assert continue_calls == []  # zero wasted 'continue' on dead limited chat!


# ---------------------------------------------------------------- v1.0.19 Cross-process Aether & Kore Desktop detection tests
def test_aether_start_relay_reuses_peer_kore_keeper(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "RUN_DIR", tmp_path / "run")
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path / "kore_home")
    warp_aether._stop_relay_server()

    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    rport = srv.getsockname()[1]
    try:
        peer_owner = {
            "pid": os.getpid() + 99999,
            "name": "Kore.exe",
            "exe": str((tmp_path / "kore_home" / "Kore.exe")),
            "cmdline": f'"{tmp_path / "kore_home" / "Kore.exe"}" --worker keeper',
        }
        monkeypatch.setattr(warp_aether, "_find_port_owner", lambda p: peer_owner if int(p) == rport else None)
        ok, msg = warp_aether._start_relay_server(rport, rport + 1)
        assert ok is True
        assert msg == "relay_reused_peer"
    finally:
        srv.close()


def test_aether_start_adopts_our_running_aether_when_state_pid_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    run_dir = tmp_path / "run"
    run_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(kore_common, "RUN_DIR", run_dir)
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path)

    bin_name, sha_name = warp_aether._binary_names()
    exe = tmp_path / bin_name
    payload = b"fake-aether-v1019"
    exe.write_bytes(payload)
    (tmp_path / sha_name).write_text(f"{hashlib.sha256(payload).hexdigest()}  {bin_name}\n", encoding="utf-8")
    monkeypatch.setattr(warp_aether, "_assets_dir", lambda: tmp_path)

    # Open two local TCP listeners simulating keeper's relay (:rport) and our aether.exe (:pport)
    rel_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    rel_sock.bind(("127.0.0.1", 0))
    rel_sock.listen(1)
    rport = rel_sock.getsockname()[1]

    pxy_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    pxy_sock.bind(("127.0.0.1", 0))
    pxy_sock.listen(1)
    pport = pxy_sock.getsockname()[1]

    monkeypatch.setenv("KORE_AETHER_RELAY_PORT", str(rport))
    monkeypatch.setenv("KORE_AETHER_PROXY_PORT", str(pport))
    warp_aether._stop_relay_server()

    # State has pid=None (simulating race window before keeper wrote pid, or stale state)
    kore_common.atomic_write_json(
        run_dir / "warp_aether.json",
        {"pid": None, "tier": "mim", "slot": 1, "last_error": f"port_occupied:{pport}"},
    )

    ident_slot = warp_aether._config_file(1)
    peer_keeper = {
        "pid": os.getpid() + 88888,
        "name": "Kore.exe",
        "exe": str(tmp_path / "Kore.exe"),
        "cmdline": f'"{tmp_path / "Kore.exe"}" --worker keeper',
    }
    our_aether = {
        "pid": 43320,
        "name": bin_name,
        "exe": str(exe),
        "cmdline": f'"{exe}" --config "{ident_slot}" --mim --http-proxy 127.0.0.1:{pport}',
    }

    def fake_owner(port: int):
        if int(port) == rport:
            return peer_keeper
        if int(port) == pport:
            return our_aether
        return None

    monkeypatch.setattr(warp_aether, "_find_port_owner", fake_owner)
    monkeypatch.setattr(warp_aether, "_probe_proxy_trace", lambda _p, timeout=3.0: {"ip": "104.28.243.222", "colo": "GRU"})
    monkeypatch.setattr(warp_aether, "_proc_create_time", lambda _pid: 12345.0)

    try:
        res = warp_aether.start()
        assert res["ok"] is True
        assert res["msg"] == "adopted_running:mim"
        assert res["ip"] == "104.28.243.222"
        assert res["tier"] == "mim"
        assert res["slot"] == 1
        saved = warp_aether._read_state()
        assert saved["pid"] == 43320
        assert saved["last_error"] is None
    finally:
        rel_sock.close()
        pxy_sock.close()


def test_aether_refuses_foreign_tokencode_on_relay_or_proxy_port(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    run_dir = tmp_path / "run"
    run_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(kore_common, "RUN_DIR", run_dir)
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path / "kore_home")

    bin_name, sha_name = warp_aether._binary_names()
    exe = tmp_path / bin_name
    payload = b"fake-aether-foreign-check"
    exe.write_bytes(payload)
    (tmp_path / sha_name).write_text(f"{hashlib.sha256(payload).hexdigest()}  {bin_name}\n", encoding="utf-8")
    monkeypatch.setattr(warp_aether, "_assets_dir", lambda: tmp_path)
    warp_aether._stop_relay_server()

    busy_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    busy_sock.bind(("127.0.0.1", 0))
    busy_sock.listen(16)
    busy_port = busy_sock.getsockname()[1]
    free_other = _free_port()

    foreign_owner = {
        "pid": 7944,
        "name": "TokenCode.exe",
        "exe": r"C:\Users\Ryan\Downloads\TokenCode.exe",
        "cmdline": r'"C:\Users\Ryan\Downloads\TokenCode.exe" --worker keeper',
    }
    monkeypatch.setattr(warp_aether, "_find_port_owner", lambda p: foreign_owner if int(p) == busy_port else None)

    try:
        # Case A: foreign process occupies relay port (41994 equivalent)
        ok_rel, rel_msg = warp_aether._start_relay_server(busy_port, free_other)
        assert ok_rel is False
        assert f"port_occupied:{busy_port}" in rel_msg
        assert "TokenCode.exe" in rel_msg

        # Case B: foreign process occupies proxy port (41995 equivalent)
        monkeypatch.setenv("KORE_AETHER_RELAY_PORT", str(free_other))
        monkeypatch.setenv("KORE_AETHER_PROXY_PORT", str(busy_port))
        res = warp_aether.start()
        assert res["ok"] is False
        assert f"port_occupied:{busy_port}" in res["msg"]
        assert "TokenCode.exe" in res["msg"]
    finally:
        busy_sock.close()


def test_find_opencode_desktop_detects_kore_electron_only_with_app_asar(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import ouc_common

    local_app = tmp_path / "LocalAppData"
    prog_files = tmp_path / "ProgramFiles"
    prog_files_x86 = tmp_path / "ProgramFilesX86"
    for d in (local_app, prog_files, prog_files_x86):
        d.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(kore_common, "LOCAL_APPDATA", local_app)
    monkeypatch.setattr(ouc_common, "LOCAL_APPDATA", local_app)
    monkeypatch.setenv("ProgramFiles", str(prog_files))
    monkeypatch.setenv("ProgramFiles(x86)", str(prog_files_x86))
    # Force Windows desktop discovery branch without scanning live host processes
    monkeypatch.setattr(ouc_common, "IS_WINDOWS", True)
    import psutil
    monkeypatch.setattr(psutil, "process_iter", lambda *_a, **_kw: iter(()))

    # 1. Backend-only Kore.exe WITHOUT resources/app.asar must NOT be mistaken for Electron Desktop
    fake_backend = local_app / "Programs" / "Kore" / "Kore.exe"
    fake_backend.parent.mkdir(parents=True, exist_ok=True)
    fake_backend.write_bytes(b"MZ-python-backend")
    assert kore_common.find_opencode_desktop() is None

    # 2. Once resources/app.asar exists beside Programs/Kore/Kore.exe, it IS detected as Desktop
    asar_file = fake_backend.parent / "resources" / "app.asar"
    asar_file.parent.mkdir(parents=True, exist_ok=True)
    asar_file.write_bytes(b"asar-archive")
    found = kore_common.find_opencode_desktop()
    assert found is not None
    assert Path(found) == fake_backend



