"""Unit tests for DB wall watcher, service-proxy rotation validation, durable resume, and foreign proxy detection."""
from __future__ import annotations

import json
import sqlite3
import sys
import time
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[2] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))


@pytest.fixture(autouse=True)
def _embedded_warp_off_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    """Estes testes simulam o fluxo clássico com warp-cli; não usar o backend embutido do perfil.

    Sem esta fixture o estado real do daemon (warp_backend=embedded, relay pronto)
    intercepta a rotação de forma dependente da ordem dos testes.
    """
    import warp_embedded

    monkeypatch.setattr(warp_embedded, "ready_for_egress", lambda: False)


def _make_opencode_db(db_path: Path, rows: list[tuple[str, str, int, str]]) -> None:
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        "CREATE TABLE session_message ("
        "id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)"
    )
    for idx, (sid, mtype, ts, data) in enumerate(rows, start=1):
        conn.execute(
            "INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)",
            (f"m{idx}", sid, mtype, idx, ts, ts, data),
        )
    conn.commit()
    conn.close()


def test_wall_watch_detects_db_without_log_and_ignores_test_chats(tmp_path: Path) -> None:
    import wall_watch

    now_ms = int(time.time() * 1000)
    db = tmp_path / "opencode.db"
    _make_opencode_db(
        db,
        [
            (
                "ses_real_1",
                "idle",
                now_ms - 5000,
                json.dumps({"outcome": "failed", "error": {"type": "provider.free-limit", "message": "Free usage limit reached"}}),
            ),
            (
                "ses_probe_ignored",
                "idle",
                now_ms - 4000,
                json.dumps({"outcome": "failed", "error": {"type": "provider.free-limit"}}),
            ),
            (
                "ses_real_2",
                "assistant",
                now_ms - 3000,
                "Free usage limit reached. Try again later.",
            ),
        ],
    )

    state: dict = {}
    wall, sessions, max_ms = wall_watch.poll_db_walls(
        state,
        db_path=db,
        now_ms=now_ms,
        ignore_sessions={"ses_probe_ignored"},
    )
    assert wall is True
    assert sessions == ["ses_real_1", "ses_real_2"]
    assert max_ms == now_ms - 3000
    assert state["wall_seen_ms"] == now_ms - 3000

    # Second poll with no new rows must not re-trigger
    wall2, sessions2, _ = wall_watch.poll_db_walls(
        state,
        db_path=db,
        now_ms=now_ms + 1000,
        ignore_sessions={"ses_probe_ignored"},
    )
    assert wall2 is False
    assert sessions2 == []


def test_rotate_same_ip_does_not_bump_or_resume(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import zen_guard

    log_file = tmp_path / "guard.log"
    state_file = tmp_path / "state.json"
    monkeypatch.setattr(zen_guard, "GUARD_LOG_FILE", log_file)
    monkeypatch.setattr(zen_guard, "GUARD_STATE_FILE", state_file)
    monkeypatch.setattr(zen_guard, "MAX_HOP_TRIES", 2)
    monkeypatch.setattr(zen_guard, "_work_is_live", lambda: False)
    monkeypatch.setattr(zen_guard, "_heartbeat", lambda: None)
    monkeypatch.setattr(zen_guard, "warp_path_leaking", lambda max_age=60: False)
    monkeypatch.setattr(zen_guard, "hop_once", lambda wb, max_reg_tries=2: "2a09:bac5:84f:1c8c::2d8:d8")
    monkeypatch.setattr(
        zen_guard,
        "trace_service_proxy",
        lambda timeout=6.0: {"ip": "2a09:bac5:84f:1c8c::2d8:d8", "warp": "on", "colo": "GRU", "path": "service-proxy"},
    )

    bumped = []
    resumed = []
    monkeypatch.setattr(zen_guard, "bump_egress_epoch", lambda: bumped.append(True))
    monkeypatch.setattr(zen_guard, "_dispatch_auto_resume", lambda st, **kw: resumed.append(True))
    monkeypatch.setattr(zen_guard, "keeper_pause_ctx", lambda *a, **kw: _NullCtx())

    state = {"pending": {"ses_1": time.time()}, "blacklist": [], "burnt_until": {}}
    zen_guard._rotate(state, "warp-cli.exe", wall_source="db", wall_sessions=["ses_1"])

    assert bumped == []
    assert resumed == []
    assert state["last_rotate_ok"] is False
    log_text = log_file.read_text(encoding="utf-8")
    assert "wall session=ses_1" in log_text
    assert "result=same" in log_text


def test_rotate_new_ip_validates_proxy_and_resumes_all_pending(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import zen_guard
    import auto_resume

    log_file = tmp_path / "guard.log"
    state_file = tmp_path / "state.json"
    monkeypatch.setattr(zen_guard, "GUARD_LOG_FILE", log_file)
    monkeypatch.setattr(zen_guard, "GUARD_STATE_FILE", state_file)
    monkeypatch.setattr(zen_guard, "LANE_DIR", tmp_path)
    monkeypatch.setattr(zen_guard, "DEST_DIR", tmp_path)
    monkeypatch.setattr(zen_guard, "MAX_HOP_TRIES", 2)
    monkeypatch.setattr(zen_guard, "_work_is_live", lambda: False)
    monkeypatch.setattr(zen_guard, "_heartbeat", lambda: None)
    monkeypatch.setattr(zen_guard, "warp_path_leaking", lambda max_age=60: False)
    monkeypatch.setattr(zen_guard, "keeper_pause_ctx", lambda *a, **kw: _NullCtx())

    traces = iter(
        [
            {"ip": "2a09:bac5:84f:1111::1", "warp": "on", "colo": "GRU", "path": "service-proxy"},
            {"ip": "2a09:bac5:84f:2222::9", "warp": "on", "colo": "GRU", "path": "service-proxy"},
        ]
    )
    monkeypatch.setattr(zen_guard, "trace_service_proxy", lambda timeout=6.0: next(traces))
    monkeypatch.setattr(zen_guard, "hop_once", lambda wb, max_reg_tries=2: "2a09:bac5:84f:2222::9")

    bumped = []
    monkeypatch.setattr(zen_guard, "bump_egress_epoch", lambda: bumped.append(True))

    # Run resume synchronously and capture all resumed session IDs
    sent_sids: list[str] = []
    monkeypatch.setattr(zen_guard, "_test_ip_first", lambda st, sids: "works")
    monkeypatch.setattr(zen_guard, "_probe_model", lambda sids: "opencode/deepseek-v4.1-flash-free")
    monkeypatch.setattr(auto_resume, "clear_opencode_free_limit", lambda: 0)
    monkeypatch.setattr(auto_resume, "is_auto_resume_enabled", lambda: True)
    monkeypatch.setattr(
        auto_resume,
        "resume_active_session",
        lambda sids=None, model="": (sent_sids.extend(sids or []), (True, f"sent {len(sids or [])}"))[1],
    )
    monkeypatch.setattr(zen_guard.time, "sleep", lambda s: None)
    monkeypatch.setattr(zen_guard, "_dispatch_auto_resume", lambda st, **kw: zen_guard._dispatch_auto_resume_sync(st))

    now = time.time()
    pending = {f"ses_{i}": now - i for i in range(1, 6)}
    state = {"pending": dict(pending), "blacklist": [], "burnt_until": {}}
    zen_guard._rotate(state, "warp-cli.exe", wall_source="db", wall_sessions=["ses_1"])

    assert bumped == [True]
    assert state["verified_ip"] == "2a09:bac5:84f:2222::9"
    assert state["verified_by"] == "service-proxy"
    assert state["last_rotate_ok"] is True
    assert set(sent_sids) == set(pending.keys())
    log_text = log_file.read_text(encoding="utf-8")
    assert "wall session=ses_1 ip=2a09:bac5:84f:2222::9 source=db action=rotate attempt=1 result=ok" in log_text


def test_durable_resume_retries_after_crash_until_confirmed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import zen_guard
    import auto_resume

    monkeypatch.setattr(zen_guard, "GUARD_LOG_FILE", tmp_path / "guard.log")
    monkeypatch.setattr(zen_guard, "GUARD_STATE_FILE", tmp_path / "state.json")
    monkeypatch.setattr(auto_resume, "is_auto_resume_enabled", lambda: True)

    sent: list[str] = []
    monkeypatch.setattr(
        auto_resume,
        "resume_active_session",
        lambda sids=None, model="": (sent.extend(sids or []), (True, "ok"))[1],
    )

    arrived_set: set[str] = set()
    monkeypatch.setattr(auto_resume, "continue_arrived", lambda sid, since_ms: sid in arrived_set)

    now = time.time()
    # Simulate crash right after confirmed hop: pending still has 2 chats, no resume_attempts yet
    state = {
        "last_ok_hop": now - 10,
        "pending": {"ses_a": now - 20, "ses_b": now - 15},
        "resumed": {},
    }

    # First poll: dispatches retry #1 for both
    zen_guard._retry_pending_resumes(state, now)
    assert set(sent) == {"ses_a", "ses_b"}
    assert set(state["pending"].keys()) == {"ses_a", "ses_b"}

    # Confirm ses_a arrived; ses_b still not arrived after 20s -> ses_b gets retried
    arrived_set.add("ses_a")
    sent.clear()
    zen_guard._retry_pending_resumes(state, now + 20)
    assert "ses_a" not in state["pending"]
    assert "ses_b" in state["pending"]
    assert sent == ["ses_b"]

    # Confirm ses_b arrived on next poll
    arrived_set.add("ses_b")
    zen_guard._retry_pending_resumes(state, now + 25)
    assert state["pending"] == {}


def test_clear_opencode_free_limit_globs_dev_profile(tmp_path: Path) -> None:
    import auto_resume

    for folder in ("ai.opencode.desktop", "ai.opencode.desktop.dev", "com.kore.desktop"):
        d = tmp_path / folder
        d.mkdir()
        db = d / "drafts.sqlite"
        conn = sqlite3.connect(str(db))
        conn.execute("CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute("INSERT INTO state VALUES ('free-limit', '123456')")
        conn.execute("INSERT INTO state VALUES ('other-key', 'keep')")
        conn.commit()
        conn.close()

    deleted = auto_resume.clear_opencode_free_limit(extra_roots=[tmp_path])
    assert deleted == 3


def test_foreign_proxy_owner_detection_blocks_fake_rotation(monkeypatch: pytest.MonkeyPatch) -> None:
    import kore_network

    foreign = {"pid": 5356, "name": "ExternalProxy.exe", "exe": r"C:\Users\User\Downloads\ExternalProxy.exe", "cmdline": "ExternalProxy.exe --worker keeper"}
    ours = {"pid": 9001, "name": "Kore.exe", "exe": str(kore_network.KORE_DIR / "Kore.exe"), "cmdline": "Kore.exe --worker keeper"}

    assert kore_network._is_our_proxy_owner(foreign) is False
    assert kore_network._is_our_proxy_owner(ours) is True

    monkeypatch.setattr(kore_network, "_foreign_proxy_owner", lambda port=kore_network.SERVICE_PROXY_PORT: foreign)
    monkeypatch.setattr(kore_network.auto_resume, "clear_opencode_free_limit", lambda: 0)
    monkeypatch.setattr(kore_network.proxy_chain, "get_egress_config", lambda: {"mode": "warp"})

    engine = kore_network.KoreNetworkEngine()
    res = engine.rotate_now()
    assert res["ok"] is False
    assert res["proxy_foreign_owner"]["pid"] == 5356
    assert "5356" in res["error"]


def test_dead_worker_with_fresh_heartbeat_is_not_reported_alive(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Regression: a dead worker whose heartbeat.txt is <90s old must NOT look alive when its OS mutex is released."""
    import kore_network
    import ouc_common

    (tmp_path / "guard").mkdir(parents=True, exist_ok=True)
    (tmp_path / "guard" / "heartbeat.txt").write_text(str(int(time.time())), encoding="utf-8")
    monkeypatch.setattr(kore_network, "DEST_DIR", tmp_path)
    monkeypatch.setattr(kore_network, "is_mutex_held", lambda _name: False)

    assert kore_network._worker_running("guard") is False
    assert ouc_common.is_own_path(r"C:\Users\User\AppData\Local\Programs\Kore\resources\opencode-cli.exe") is False
    assert ouc_common.is_own_path(str(ouc_common.DEST_DIR / "Kore.exe")) is True


def test_concurrent_rotate_now_coalesces_without_http_400(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two simultaneous rotate_now() calls must coalesce and both return ok=True instead of failing the second caller."""
    import threading as _th
    import kore_network

    monkeypatch.setattr(kore_network, "_foreign_proxy_owner", lambda port=kore_network.SERVICE_PROXY_PORT: None)
    monkeypatch.setattr(kore_network, "rotate_lock_ctx", lambda timeout=135.0: _FalseCtx())
    monkeypatch.setattr(kore_network, "keeper_pause_ctx", lambda *a, **kw: _NullCtx())
    monkeypatch.setattr(kore_network.auto_resume, "clear_opencode_free_limit", lambda: 0)
    monkeypatch.setattr(kore_network.auto_resume, "is_auto_resume_enabled", lambda: False)
    monkeypatch.setattr(kore_network.proxy_chain, "get_egress_config", lambda: {"mode": "warp"})
    monkeypatch.setattr(kore_network, "find_warp_cli", lambda: "warp-cli.exe")
    monkeypatch.setattr(kore_network, "bump_egress_epoch", lambda: None)

    calls = {"n": 0}

    def _slow_hop(_wb, max_reg_tries=3):
        calls["n"] += 1
        time.sleep(0.25)
        return "2a09:bac5:849:7777::1"

    traces = [
        {"ip": "2a09:bac5:849:1111::1", "warp": "on", "colo": "GRU", "path": "service-proxy"},
        {"ip": "2a09:bac5:849:7777::1", "warp": "on", "colo": "GRU", "path": "service-proxy"},
    ]
    idx = {"i": 0}

    def _fake_trace(timeout=6.0):
        i = min(idx["i"], len(traces) - 1)
        idx["i"] += 1
        return traces[i]

    monkeypatch.setattr(kore_network, "hop_once", _slow_hop)
    monkeypatch.setattr(kore_network, "trace_service_proxy", _fake_trace)

    engine = kore_network.KoreNetworkEngine()
    monkeypatch.setattr(engine, "_read_guard_state", lambda: {})
    monkeypatch.setattr(engine, "_record_hop", lambda _ip: None)

    results: list[dict] = []
    t1 = _th.Thread(target=lambda: results.append(engine.rotate_now(reason="provider.free-limit", session_id="ses_a")))
    t2 = _th.Thread(target=lambda: results.append(engine.rotate_now(reason="ui-limit")))
    t1.start()
    time.sleep(0.05)
    t2.start()
    t1.join(timeout=5)
    t2.join(timeout=5)

    assert len(results) == 2
    assert all(r.get("ok") is True for r in results)
    assert calls["n"] == 1


class _FalseCtx:
    def __enter__(self):
        return False

    def __exit__(self, *args):
        return False


class _NullCtx:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def test_zen_proxy_direct_fallback_when_warp_not_installed(monkeypatch, tmp_path):
    """Out-of-the-box users without Cloudflare WARP must not be bricked by 503 loops."""
    import ouc_common
    import tor_manager
    import zen_proxy

    class _FakeWarpState:
        def get(self, wait_if_rotating=False):
            return ("", "")

    class _FakeSock:
        def settimeout(self, _t):
            pass

    monkeypatch.setattr(zen_proxy, "LANE_DIR", tmp_path)
    monkeypatch.delenv("OUC_STRICT_PROXY", raising=False)
    monkeypatch.setattr(ouc_common, "current_warp_scope", lambda: "isolated")
    monkeypatch.setattr(ouc_common, "find_warp_cli", lambda: None)
    monkeypatch.setattr(tor_manager, "get_active_tor_target", lambda: None)
    monkeypatch.setattr(
        tor_manager,
        "open_socks5_tunnel",
        lambda *a, **kw: (_ for _ in ()).throw(ConnectionRefusedError("40000 closed")),
    )

    called = {}

    def _fake_create_connection(addr, timeout=None):
        called["addr"] = addr
        return _FakeSock()

    monkeypatch.setattr(zen_proxy.socket, "create_connection", _fake_create_connection)
    sock = zen_proxy._open_warp_direct("opencode.ai", 443, _FakeWarpState())
    assert isinstance(sock, _FakeSock)
    assert called["addr"] == ("opencode.ai", 443)


def test_zen_proxy_strict_mode_blocks_when_warp_down(monkeypatch, tmp_path):
    """Strict fail-closed mode must still raise NoRealIpError when WARP is unavailable."""
    import ouc_common
    import tor_manager
    import zen_proxy

    class _FakeWarpState:
        def get(self, wait_if_rotating=False):
            return ("", "")

    monkeypatch.setattr(zen_proxy, "LANE_DIR", tmp_path)
    monkeypatch.setenv("OUC_STRICT_PROXY", "1")
    monkeypatch.setattr(ouc_common, "current_warp_scope", lambda: "isolated")
    monkeypatch.setattr(ouc_common, "find_warp_cli", lambda: None)
    monkeypatch.setattr(tor_manager, "get_active_tor_target", lambda: None)
    monkeypatch.setattr(
        tor_manager,
        "open_socks5_tunnel",
        lambda *a, **kw: (_ for _ in ()).throw(ConnectionRefusedError("40000 closed")),
    )

    with pytest.raises(zen_proxy.NoRealIpError):
        zen_proxy._open_warp_direct("opencode.ai", 443, _FakeWarpState())


def test_rotate_now_blacklists_burned_prefix_and_escalates_new_reg(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Limit-triggered rotate_now must blacklist the old /64 and use force_new_reg=True on retry."""
    import kore_network

    state_file = tmp_path / "state.json"
    monkeypatch.setattr(kore_network, "GUARD_STATE_FILE", state_file)
    monkeypatch.setattr(kore_network, "GUARD_DIR", tmp_path)
    monkeypatch.setattr(kore_network, "LANE_DIR", tmp_path)
    monkeypatch.setattr(kore_network, "_foreign_proxy_owner", lambda port=kore_network.SERVICE_PROXY_PORT: None)
    monkeypatch.setattr(kore_network, "rotate_lock_ctx", lambda timeout=135.0: _FalseCtx())
    monkeypatch.setattr(kore_network, "keeper_pause_ctx", lambda *a, **kw: _NullCtx())
    monkeypatch.setattr(kore_network.auto_resume, "clear_opencode_free_limit", lambda: 0)
    monkeypatch.setattr(kore_network.auto_resume, "is_auto_resume_enabled", lambda: False)
    monkeypatch.setattr(kore_network.proxy_chain, "get_egress_config", lambda: {"mode": "warp"})
    monkeypatch.setattr(kore_network, "find_warp_cli", lambda: "warp-cli.exe")
    monkeypatch.setattr(kore_network, "bump_egress_epoch", lambda: None)

    # Pre-seed blacklist with 2a09:bac5:849:2222:: so attempt 1 hits blacklist and attempt 2 escalates
    state_file.write_text(
        json.dumps({"burnt_until": {"2a09:bac5:849:2222::": time.time() + 3600}, "blacklist": ["2a09:bac5:849:2222::"]}),
        encoding="utf-8",
    )

    hop_calls: list[tuple[bool, str]] = []
    hop_ips = ["2a09:bac5:849:2222::5", "2a09:bac5:849:3333::9"]

    def _fake_hop(_wb, max_reg_tries=3, force_new_reg=False, alt_endpoint=""):
        idx = len(hop_calls)
        hop_calls.append((bool(force_new_reg), str(alt_endpoint)))
        return hop_ips[min(idx, len(hop_ips) - 1)]

    traces = [
        {"ip": "2a09:bac5:849:1111::1", "warp": "on", "colo": "GRU", "path": "service-proxy"},
        {"ip": "2a09:bac5:849:2222::5", "warp": "on", "colo": "GRU", "path": "service-proxy"},
        {"ip": "2a09:bac5:849:3333::9", "warp": "on", "colo": "GRU", "path": "service-proxy"},
    ]
    t_idx = {"i": 0}

    def _fake_trace(timeout=6.0):
        i = min(t_idx["i"], len(traces) - 1)
        t_idx["i"] += 1
        return traces[i]

    monkeypatch.setattr(kore_network, "hop_once", _fake_hop)
    monkeypatch.setattr(kore_network, "trace_service_proxy", _fake_trace)

    engine = kore_network.KoreNetworkEngine()
    res = engine.rotate_now(reason="provider.free-limit", session_id="ses_test1")

    assert res["ok"] is True
    assert res["ip"] == "2a09:bac5:849:3333::9"
    assert len(hop_calls) == 2
    assert hop_calls[1][0] is True  # Attempt 2 escalated to force_new_reg=True
    assert hop_calls[1][1] != ""    # Attempt 2 rotated Anycast endpoint
    saved = json.loads(state_file.read_text(encoding="utf-8"))
    assert "2a09:bac5:849:1111::" in saved["blacklist"]


def test_model_fallback_updates_kore_drafts_sqlite(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """model_fallback.set_session_model must update com.kore.desktop/drafts.sqlite."""
    import model_fallback

    kore_dir = tmp_path / "com.kore.desktop"
    kore_dir.mkdir()
    db_path = kore_dir / "drafts.sqlite"
    conn = sqlite3.connect(str(db_path))
    conn.execute("CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT)")
    payload = {"session": {"ses_abc": {"choice": {"providerID": "opencode", "modelID": "deepseek-v4.1-flash-free"}}}}
    conn.execute("INSERT INTO state VALUES ('workspace:model-selection', ?)", (json.dumps(payload),))
    conn.commit()
    conn.close()

    monkeypatch.setenv("APPDATA", str(tmp_path))
    changed = model_fallback.set_session_model(["ses_abc"], "opencode/hy4-flash-free")
    assert changed >= 1

    conn2 = sqlite3.connect(str(db_path))
    raw = conn2.execute("SELECT value FROM state WHERE key = 'workspace:model-selection'").fetchone()[0]
    conn2.close()
    updated = json.loads(raw)
    assert updated["session"]["ses_abc"]["choice"]["modelID"] == "hy4-flash-free"
