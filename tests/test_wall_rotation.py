"""Unit tests for DB wall watcher, service-proxy rotation validation, durable resume, and foreign proxy detection."""
from __future__ import annotations

import json
import sqlite3
import sys
import time
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))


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

    foreign = {"pid": 5356, "name": "TokenCode.exe", "exe": r"C:\Users\Ryan\Downloads\TokenCode.exe", "cmdline": "TokenCode.exe --worker keeper"}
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
