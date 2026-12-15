"""Tests for Bun upstream bridge, shared wire identity, forced stream, fail-closed, /responses, and quota probe."""
from __future__ import annotations

import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import socket
import sys
import threading
import time
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_bridge
import kore_wire
import opennexus_gateway
import opennexus_impersonate


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class _FakeResp:
    def __init__(
        self,
        status: int,
        body: bytes = b"",
        ctype: str = "application/json",
        chunks: list[bytes] | None = None,
        headers: dict[str, str] | None = None,
        engine: str = "fake",
    ):
        self.status = status
        self._body = body
        self.headers = {"content-type": ctype, **(headers or {})}
        self._chunks = chunks if chunks is not None else ([body] if body else [])
        self.engine = engine

    def read_all(self) -> bytes:
        return self._body

    def iter_chunks(self):
        for ch in self._chunks:
            yield ch

    def close(self) -> None:
        return None


# ---------------------------------------------------------------- Wire identity
def test_wire_session_id_48bit_complement_and_freshness() -> None:
    ms = 1_797_210_000_000
    kore_wire._LAST_MS = 0
    kore_wire._COUNTER = 0

    sid1 = kore_wire.wire_session_id(now_ms=ms)
    sid2 = kore_wire.wire_session_id(now_ms=ms)

    assert len(sid1) == 30
    assert sid1.startswith("ses_")
    assert sid1 != sid2

    expected_val_1 = ((ms << 12) | 1) & 0xFFFFFFFFFFFF
    expected_inv_1 = (~expected_val_1) & 0xFFFFFFFFFFFF
    assert sid1[4:16] == f"{expected_inv_1:012x}"

    expected_val_2 = ((ms << 12) | 2) & 0xFFFFFFFFFFFF
    expected_inv_2 = (~expected_val_2) & 0xFFFFFFFFFFFF
    assert sid2[4:16] == f"{expected_inv_2:012x}"

    # Must NOT equal raw uncomplemented ms
    assert sid1[4:16] != f"{ms & 0xFFFFFFFFFFFF:012x}"


def test_wire_headers_exact_identity_and_accept_wildcard(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KORE_OPENCODE_UA_VERSION", "2.4.1")
    kore_wire._UA_VERSION = None
    proj = kore_wire.project_id("/tmp/sample-proj")
    assert proj == hashlib.sha1(b"directory:/tmp/sample-proj").hexdigest()

    hdrs = kore_wire.wire_headers(auth="public", project=proj)
    assert hdrs["User-Agent"] == "opencode/local/2.4.1/cli"
    assert hdrs["Authorization"] == "Bearer public"
    assert hdrs["Accept"] == "*/*"
    assert hdrs["x-opencode-client"] == "cli"
    assert hdrs["x-opencode-project"] == proj

    sid = hdrs["x-opencode-session-id"]
    assert len(sid) == 30 and sid.startswith("ses_")
    assert hdrs["x-opencode-session"] == sid
    assert hdrs["x-session-affinity"] == sid
    assert hdrs["x-session-id"] == sid


def test_wire_ua_version_rejects_below_1_18(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KORE_OPENCODE_UA_VERSION", "1.17.9")
    monkeypatch.setattr(kore_wire.kore_common, "find_kore_cli", lambda: None)
    kore_wire._UA_VERSION = None
    assert kore_wire.ua_version(force_refresh=True) == kore_wire.DEFAULT_UA_VERSION


# ---------------------------------------------------------------- Forced stream & /responses
def test_forced_upstream_stream_reaggregated_to_json(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(kore_bridge, "is_running", lambda timeout=0.25: False)
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", "http://fake.local/inference/openai/v1/chat/completions")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_inplace_reset": False, "memory_enabled": False, "gateway_backends": ["none"]},
    )

    seen: list[dict[str, Any]] = []

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        seen.append({
            "url": url,
            "stream_arg": stream,
            "accept": hdrs.get("Accept"),
            "body": json.loads(body_bytes.decode("utf-8")),
        })
        return _FakeResp(
            200,
            ctype="text/event-stream; charset=utf-8",
            chunks=[
                b": keepalive\n\n",
                b'data: {"id":"chatcmpl-99","created":1700000000,"model":"big-pickle","choices":[{"index":0,"delta":{"role":"assistant","content":"Hel"},"finish_reason":null}]}\n\n',
                b'data: {"id":"chatcmpl-99","created":1700000000,"model":"big-pickle","choices":[{"index":0,"delta":{"content":"lo!"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n',
                b"data: [DONE]\n\n",
            ],
        )

    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({
                "model": "big-pickle",
                "stream": False,
                "messages": [{"role": "user", "content": "hi"}],
            }),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        raw = resp.read()
        conn.close()

        assert resp.status == 200
        assert "application/json" in (resp.getheader("Content-Type") or "")
        data = json.loads(raw.decode("utf-8"))
        assert data["id"] == "chatcmpl-99"
        assert data["choices"][0]["message"]["content"] == "Hello!"
        assert data["choices"][0]["finish_reason"] == "stop"
        assert data["usage"]["total_tokens"] == 7

        assert len(seen) == 1
        assert seen[0]["stream_arg"] is True
        assert seen[0]["body"]["stream"] is True
        assert seen[0]["accept"] == "*/*"
    finally:
        opennexus_gateway.stop()


def test_responses_endpoint_respects_client_stream_flag(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(kore_bridge, "is_running", lambda timeout=0.25: False)
    monkeypatch.setattr(opennexus_gateway, "_UA_VERSION", "2.3.0")
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", None)
    monkeypatch.setattr(opennexus_gateway, "_egress_expected", lambda _s: False)
    monkeypatch.setattr(opennexus_gateway, "_active_proxy_url", lambda: None)
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_inplace_reset": False, "memory_enabled": False, "gateway_backends": ["none"]},
    )

    seen: list[dict[str, Any]] = []

    def fake_post(url, hdrs, body_bytes, timeout=45.0, proxy=None, impersonate="chrome124", stream=False):
        seen.append({"url": url, "stream_arg": stream, "body": json.loads(body_bytes.decode("utf-8"))})
        return _FakeResp(
            200,
            body=json.dumps({"id": "resp_1", "object": "response", "output_text": "ok"}).encode("utf-8"),
        )

    monkeypatch.setattr(opennexus_impersonate, "post", fake_post)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/responses",
            body=json.dumps({"model": "big-pickle", "stream": False, "input": "hi"}),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8"))
        conn.close()

        assert resp.status == 200
        assert data["id"] == "resp_1"
        assert seen[0]["url"] == opennexus_gateway.PRIMARY_RESPONSES_URL
        assert seen[0]["stream_arg"] is False
        assert seen[0]["body"]["stream"] is False
    finally:
        opennexus_gateway.stop()


# ---------------------------------------------------------------- Fail-closed & Honest 429
def test_fail_closed_503_when_egress_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", None)
    monkeypatch.setattr(opennexus_gateway, "_egress_expected", lambda _s: True)
    monkeypatch.setattr(opennexus_gateway, "_wait_egress", lambda _t=0.0: None)
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"gateway_allow_direct": False, "gateway_wait_egress_s": 0.1, "memory_enabled": False},
    )

    called = False

    def fail_if_called(*_a, **_kw):
        nonlocal called
        called = True
        raise AssertionError("upstream must not be called when fail-closed")

    monkeypatch.setattr(opennexus_impersonate, "post", fail_if_called)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({"model": "big-pickle", "messages": [{"role": "user", "content": "hi"}]}),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8"))
        conn.close()

        assert resp.status == 503
        assert data["error"]["type"] == "egress_unavailable"
        assert called is False
    finally:
        opennexus_gateway.stop()


def test_empty_plan_returns_honest_429_with_retry_after(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_sessions()
    opennexus_gateway.clear_cooldowns()
    monkeypatch.setattr(opennexus_gateway, "_UPSTREAM_OVERRIDE", "http://fake.local/v1/chat/completions")
    monkeypatch.setattr(
        opennexus_gateway,
        "_load_settings",
        lambda: {"memory_enabled": False, "gateway_backends": ["none"]},
    )

    # Cool down primary tier so plan is empty
    opennexus_gateway._mark_cooldown(opennexus_gateway.PRIMARY_TIER_KEY, 42.0)

    port = _free_port()
    opennexus_gateway.stop()
    opennexus_gateway.serve(port=port, background=True)
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5.0)
        conn.request(
            "POST",
            "/v1/chat/completions",
            body=json.dumps({"model": "big-pickle", "messages": [{"role": "user", "content": "hi"}]}),
            headers={"Content-Type": "application/json"},
        )
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8"))
        ra = resp.getheader("Retry-After")
        conn.close()

        assert resp.status == 429
        assert ra is not None and int(ra) >= 1
        assert data["error"]["retry_after_ms"] >= 1000
    finally:
        opennexus_gateway.stop()
        opennexus_gateway.clear_cooldowns()


def test_rotation_clears_all_model_cooldowns(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway.clear_cooldowns()
    opennexus_gateway._mark_cooldown("big-pickle", 300.0)
    opennexus_gateway._mark_cooldown("deepseek-v4.1-flash-free", 300.0)
    opennexus_gateway._mark_cooldown(opennexus_gateway.PRIMARY_TIER_KEY, 120.0)

    import proxy_chain
    import warp_aether

    monkeypatch.setattr(proxy_chain, "get_egress_config", lambda: {"mode": "warp"})
    monkeypatch.setattr(warp_aether, "ready_for_egress", lambda: True)
    monkeypatch.setattr(warp_aether, "rotate", lambda force=False: {"ok": True, "ip": "203.0.113.5", "tier": "masque", "slot": 1, "msg": "ok"})

    res = opennexus_gateway._rotate_egress()
    assert res["rotated"] is True
    assert not opennexus_gateway._is_in_cooldown("big-pickle")
    assert not opennexus_gateway._is_in_cooldown("deepseek-v4.1-flash-free")
    assert not opennexus_gateway._is_in_cooldown(opennexus_gateway.PRIMARY_TIER_KEY)


# ---------------------------------------------------------------- Quota probe guards
def test_probe_quota_inconclusive_without_bridge(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_bridge, "is_running", lambda timeout=0.4: False)
    res = opennexus_gateway.probe_quota()
    assert res["ok"] is False
    assert res["inconclusive"] is True
    assert res["reason"] == "bun_bridge_unavailable"


def test_probe_quota_single_probe_per_exit_on_429(monkeypatch: pytest.MonkeyPatch) -> None:
    opennexus_gateway._PROBED_EXIT_429.clear()
    monkeypatch.setattr(kore_bridge, "is_running", lambda timeout=0.4: True)
    monkeypatch.setattr(kore_wire, "assets_status", lambda: {"complete": True, "tools_count": 299, "has_head": True, "has_env": True})
    monkeypatch.setattr(opennexus_gateway, "_probe_egress_ip", lambda _p, timeout=3.0: "2001:db8:1234:5678::1")

    calls = 0

    def fake_bridge_post(url, hdrs, body, timeout=20.0, proxy=None, stream=True):
        nonlocal calls
        calls += 1
        return _FakeResp(
            429,
            body=b'{"error":{"message":"FreeUsageLimitError daily limit"}}',
            headers={"retry-after": "360"},
            engine="bun-bridge",
        )

    monkeypatch.setattr(kore_bridge, "post", fake_bridge_post)

    first = opennexus_gateway.probe_quota(proxy_url="http://127.0.0.1:41994")
    assert first["ok"] is False
    assert first["status"] == 429
    assert calls == 1

    # Second probe on the same /64 exit bucket MUST be skipped to avoid abuse penalty
    second = opennexus_gateway.probe_quota(proxy_url="http://127.0.0.1:41994")
    assert second["ok"] is False
    assert second["skipped"] is True
    assert second["reason"] == "exit_already_429"
    assert calls == 1


def test_register_and_unregister_provider_opencode_v2_and_body_shape(tmp_path: Path) -> None:
    cfg_file = tmp_path / "opencode.json"
    cfg_file.write_text(
        json.dumps({
            "providers": {
                "xingchi": {"name": "XingChi", "package": "@ai-sdk/openai", "settings": {"baseURL": "https://api.xingchiapi.com/v1"}},
            },
            "mcp": {},
        }),
        encoding="utf-8",
    )

    reg = opennexus_gateway.register_provider(path=cfg_file, port=4199)
    assert reg["ok"] is True and reg["changed"] is True
    after_reg = json.loads(cfg_file.read_text(encoding="utf-8"))
    assert "provider" not in after_reg  # must stay pure OpenCode 2.x schema
    assert after_reg["providers"]["opencode"]["settings"]["baseURL"] == "http://127.0.0.1:4199/v1"
    assert after_reg["providers"]["opennexus"]["settings"]["baseURL"] == "http://127.0.0.1:4199/v1"
    assert after_reg["providers"]["xingchi"]["settings"]["baseURL"] == "https://api.xingchiapi.com/v1"

    unreg = opennexus_gateway.unregister_provider(path=cfg_file, port=4199)
    assert unreg["ok"] is True and unreg["changed"] is True
    after_unreg = json.loads(cfg_file.read_text(encoding="utf-8"))
    assert "opencode" not in after_unreg["providers"]
    assert "opennexus" not in after_unreg["providers"]
    assert "xingchi" in after_unreg["providers"]

    # Body shape preservation across cap_system + ensure_wire_body_shape
    kore_wire.clear_assets_cache()
    shaped = kore_wire.ensure_wire_body_shape({"model": "big-pickle", "messages": [{"role": "user", "content": "hi"}]})
    assert shaped["messages"][0]["role"] == "system"
    sys_content = shaped["messages"][0]["content"]
    assert sys_content.startswith("You are an AI agent running in OpenCode")
    assert "<env>" in sys_content and "</env>" in sys_content

    import opennexus_context
    huge = sys_content.replace("<env>", ("X" * 80_000) + "\n<env>")
    capped = opennexus_context.cap_system({"messages": [{"role": "system", "content": huge}]}, max_chars=4000)
    capped_txt = capped["messages"][0]["content"]
    assert capped_txt.startswith("You are an AI agent running in OpenCode")
    assert "<env>" in capped_txt and "</env>" in capped_txt

    # Plan ceiling max_attempts includes final degraded step
    opennexus_gateway.clear_cooldowns()
    plan = opennexus_gateway._build_attempt_plan(
        {"model": "big-pickle"},
        {"gateway_attempts": 3, "gateway_backends": ["none"]},
    )
    assert len(plan) == 3
    assert plan[-1]["degrade"] is True


# ---------------------------------------------------------------- Live Bun bridge integration
@pytest.mark.skipif(not shutil.which("bun"), reason="bun not installed")
def test_live_bun_bridge_http_and_sse_roundtrip() -> None:
    captured: list[dict[str, Any]] = []

    class _MockUpstream(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return None

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(length)
            captured.append({
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body.decode("utf-8", "replace"),
            })
            if self.path.endswith("/sse"):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.end_headers()
                self.wfile.write(b'data: {"choices":[{"delta":{"content":"via-bun"}}]}\n\n')
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
                return
            out = json.dumps({"ok": True, "echo": json.loads(body.decode("utf-8"))}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

    up_port = _free_port()
    up_srv = ThreadingHTTPServer(("127.0.0.1", up_port), _MockUpstream)
    up_thread = threading.Thread(target=up_srv.serve_forever, daemon=True)
    up_thread.start()

    br_port = _free_port()
    kore_bridge.stop()
    try:
        st = kore_bridge.start(port=br_port, wait_seconds=5.0)
        assert st["running"] is True

        hdrs = kore_wire.wire_headers(auth="public")
        resp = kore_bridge.post(
            f"http://127.0.0.1:{up_port}/v1/chat/completions",
            hdrs,
            json.dumps({"hello": "bridge"}).encode("utf-8"),
            timeout=10.0,
            proxy=None,
            stream=False,
            port=br_port,
        )
        assert resp.status == 200
        assert resp.engine == "bun-bridge"
        assert json.loads(resp.read_all().decode("utf-8"))["echo"]["hello"] == "bridge"

        # Control headers MUST be stripped before reaching upstream
        assert "x-kore-upstream-url" not in captured[0]["headers"]
        assert "x-openlumora-upstream-proxy" not in captured[0]["headers"]
        assert captured[0]["headers"]["x-opencode-client"] == "cli"

        # SSE streaming roundtrip through Bun bridge
        sse_resp = kore_bridge.post(
            f"http://127.0.0.1:{up_port}/sse",
            hdrs,
            b"{}",
            timeout=10.0,
            proxy=None,
            stream=True,
            port=br_port,
        )
        assert sse_resp.status == 200
        chunks = b"".join(sse_resp.iter_chunks())
        assert b"via-bun" in chunks
        assert b"[DONE]" in chunks
    finally:
        kore_bridge.stop()
        up_srv.shutdown()
        up_srv.server_close()
