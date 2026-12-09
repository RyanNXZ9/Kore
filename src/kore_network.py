"""Full Kore network & limit-reset engine backed by the proven WARP/Tor/Proxy/Guard stack."""
from __future__ import annotations

import ctypes as ct
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import socket
import struct
import sys
import threading
import time
from typing import Any

from kore_common import (
    KORE_DIR,
    append_log,
    is_port_open,
    spawn_detached,
)
from ouc_common import (
    DEST_DIR,
    GUARD_STATE_FILE,
    LANE_DIR,
    SERVICE_PROXY_PORT,
    bump_egress_epoch,
    current_warp_scope,
    ensure_dirs as ouc_ensure_dirs,
    find_warp_cli,
    get_egress_v6,
    get_warp_local_v6,
    hop_once,
    keeper_pause_ctx,
    trace_via_socks,
    warp_status as ouc_warp_status,
)
import auto_resume
import chat_handoff
import clean_endpoint
import proxy_chain
import tor_manager

_SETTINGS_FILE = DEST_DIR / "app_settings.json"
_SERVICE_ENV_KEYS = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")


def _load_app_settings() -> dict[str, Any]:
    try:
        if _SETTINGS_FILE.is_file():
            raw = json.loads(_SETTINGS_FILE.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
    except (OSError, ValueError):
        pass
    return {}


def _save_app_settings(patch: dict[str, Any]) -> dict[str, Any]:
    cur = _load_app_settings()
    cur.update(patch)
    _SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    _SETTINGS_FILE.write_text(json.dumps(cur, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return cur


def _worker_cmd(role: str) -> list[str]:
    if getattr(sys, "frozen", False):
        installed = KORE_DIR / "Kore.exe"
        exe = str(installed if installed.is_file() else Path(sys.executable).resolve())
        return [exe, "--worker", role]
    script = Path(__file__).resolve().parent / "kore_setup.py"
    pyw = Path(sys.executable).with_name("pythonw.exe")
    py = str(pyw if pyw.is_file() else Path(sys.executable))
    return [py, str(script), "--worker", role]


_PORT_WARN_CACHE: dict[tuple[int, int], float] = {}
_AF_INET = 2
_TCP_TABLE_OWNER_PID_LISTENER = 3
_ERROR_INSUFFICIENT_BUFFER = 122


def _find_tcp_listener_pid(port: int) -> int | None:
    """Return PID listening on IPv4 TCP `port` via GetExtendedTcpTable (no elevation needed), psutil fallback."""
    if os.name == "nt":
        try:
            iphlpapi = ct.WinDLL("iphlpapi")
            iphlpapi.GetExtendedTcpTable.argtypes = [
                wt.LPVOID, ct.POINTER(wt.DWORD), wt.BOOL, wt.ULONG, ct.c_int, wt.ULONG
            ]
            iphlpapi.GetExtendedTcpTable.restype = wt.DWORD
            size = wt.DWORD(0)
            rc = iphlpapi.GetExtendedTcpTable(None, ct.byref(size), False, _AF_INET, _TCP_TABLE_OWNER_PID_LISTENER, 0)
            if rc == _ERROR_INSUFFICIENT_BUFFER and size.value >= 4:
                buf = ct.create_string_buffer(size.value)
                rc = iphlpapi.GetExtendedTcpTable(buf, ct.byref(size), False, _AF_INET, _TCP_TABLE_OWNER_PID_LISTENER, 0)
                if rc == 0:
                    raw = buf.raw
                    count = struct.unpack_from("<I", raw, 0)[0]
                    off = 4
                    for _ in range(count):
                        if off + 24 > len(raw):
                            break
                        _state, _laddr, lport, _raddr, _rport, pid = struct.unpack_from("<6I", raw, off)
                        off += 24
                        if socket.ntohs(lport & 0xFFFF) == port and pid:
                            return int(pid)
        except Exception:
            pass
    try:
        import psutil
        for conn in psutil.net_connections(kind="inet"):
            if conn.status == "LISTEN" and conn.laddr and conn.laddr.port == port and conn.pid:
                return int(conn.pid)
    except Exception:
        pass
    return None


def _find_tcp_listener_owner(port: int) -> dict[str, Any] | None:
    """Return {'pid', 'name', 'cmdline'} for the process listening on TCP `port`, or None."""
    pid = _find_tcp_listener_pid(port)
    if not pid:
        return None
    name = ""
    cmdline = ""
    try:
        import psutil
        proc = psutil.Process(pid)
        name = proc.name() or ""
        try:
            cmd = proc.cmdline()
            cmdline = " ".join(cmd)[:160] if cmd else name
        except (psutil.AccessDenied, psutil.ZombieProcess):
            cmdline = name
    except Exception:
        pass
    return {"pid": pid, "name": name, "cmdline": cmdline}


def _worker_running(role: str) -> bool:
    hb = (DEST_DIR / ("keeper" if role == "keeper" else "guard") / "heartbeat.txt")
    try:
        if hb.is_file() and (time.time() - hb.stat().st_mtime) < 25.0:
            return True
    except OSError:
        pass
    if role == "keeper" and is_port_open("127.0.0.1", SERVICE_PROXY_PORT):
        owner = _find_tcp_listener_owner(SERVICE_PROXY_PORT)
        pid = int(owner["pid"]) if owner else 0
        now = time.time()
        key = (SERVICE_PROXY_PORT, pid)
        if now - _PORT_WARN_CACHE.get(key, 0.0) >= 60.0:
            _PORT_WARN_CACHE[key] = now
            if owner:
                append_log(
                    f"port {SERVICE_PROXY_PORT} occupied with stale keeper heartbeat: pid={owner['pid']} cmdline={owner['cmdline']}",
                    level="warn",
                )
            else:
                append_log(
                    f"port {SERVICE_PROXY_PORT} occupied with stale keeper heartbeat (owner unknown)",
                    level="warn",
                )
    return False


def ensure_workers_running() -> dict[str, bool]:
    """Start the real warp_keeper (:41987 proxy) and zen_guard (auto limit-reset) workers."""
    import win_job
    ouc_ensure_dirs()
    started = {"keeper": False, "guard": False}
    for role in ("keeper", "guard"):
        if not _worker_running(role):
            try:
                proc = spawn_detached(_worker_cmd(role), pdeathsig=True)
                assigned = win_job.assign(proc)
                started[role] = True
                append_log(f"spawned Kore worker: {role} (pid={proc.pid}, job={assigned})")
            except Exception as exc:
                append_log(f"failed to spawn worker {role}: {exc}")
    return started


def clear_stale_service_proxy_if_down() -> None:
    """Avoid 'Desktop IPC handler failed' if :41987 proxy is not listening."""
    if is_port_open("127.0.0.1", SERVICE_PROXY_PORT):
        return
    svc_cfg = Path.home() / ".config" / "opencode" / "service.json"
    if not svc_cfg.is_file():
        return
    try:
        raw = json.loads(svc_cfg.read_text(encoding="utf-8-sig"))
        env_d = raw.get("env") if isinstance(raw, dict) else None
        if isinstance(env_d, dict) and any(f"127.0.0.1:{SERVICE_PROXY_PORT}" in str(v) for v in env_d.values()):
            for k in _SERVICE_ENV_KEYS:
                env_d.pop(k, None)
            if not env_d:
                raw.pop("env", None)
            svc_cfg.write_text(json.dumps(raw, indent=2), encoding="utf-8")
    except Exception:
        pass


class KoreNetworkEngine:
    """Unified controller for WARP (isolated/system), Tor, Custom Proxy, VPN, Keeper & Guard."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._rotating = False
        self._healing = False
        self._tor_setup = False
        self._ip_cache = ""
        self._ip_mode = ""
        self._ip_ts = 0.0
        self._last_message = "Pronto."

    def start(self) -> None:
        ensure_workers_running()

    def stop(self) -> None:
        clear_stale_service_proxy_if_down()

    def _read_guard_state(self) -> dict[str, Any]:
        try:
            if GUARD_STATE_FILE.is_file():
                raw = json.loads(GUARD_STATE_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    return raw
        except Exception:
            pass
        return {}

    def _record_hop(self, new_ip: str) -> None:
        try:
            st = self._read_guard_state()
            st["hops"] = int(st.get("hops", 0) or 0) + 1
            st["last_hop"] = int(time.time())
            st["last_ok_hop"] = time.time()
            if new_ip:
                st["current"] = new_ip
            GUARD_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
            GUARD_STATE_FILE.write_text(json.dumps(st, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except Exception:
            pass

    def recent_logs(self, lines: int = 35) -> dict[str, Any]:
        def _tail(p: Path) -> list[str]:
            try:
                if p.is_file():
                    return p.read_text(encoding="utf-8", errors="replace").splitlines()[-lines:]
            except OSError:
                pass
            return []
        return {
            "ok": True,
            "guard": _tail(DEST_DIR / "guard" / "guard.log"),
            "keeper": _tail(DEST_DIR / "keeper" / "keeper.log"),
            "kore": _tail(DEST_DIR / "logs" / "kore.log"),
        }

    def run_doctor(self) -> dict[str, Any]:
        try:
            import doctor
            checks = doctor.run_checks() if hasattr(doctor, "run_checks") else []
            return {"ok": True, "checks": checks}
        except Exception as exc:
            return {"ok": False, "error": str(exc), "checks": []}

    def _fetch_ip_for_mode(self, mode: str) -> str:
        if mode == "tor":
            target = tor_manager.get_active_tor_target()
            if target:
                return str(trace_via_socks(target[0], target[1], timeout=7.0).get("ip", "") or "")
            return ""
        if mode in ("warp", "clean"):
            return get_egress_v6(timeout=5.0) or (get_warp_local_v6() or "")
        return get_egress_v6(timeout=4.0)

    def status(self, refresh_ip: bool = False) -> dict[str, Any]:
        cfg = proxy_chain.get_egress_config()
        mode = str(cfg.get("mode", "warp") or "warp")
        scope = current_warp_scope()
        now = time.time()
        if refresh_ip or not self._ip_cache or self._ip_mode != mode or (now - self._ip_ts) > 25.0:
            ip = self._fetch_ip_for_mode(mode)
            if ip or mode != self._ip_mode:
                self._ip_cache = ip
                self._ip_mode = mode
                self._ip_ts = now

        warp_bin = find_warp_cli()
        warp_conn = False
        if warp_bin:
            try:
                warp_conn, _, _ = ouc_warp_status(warp_bin)
            except Exception:
                warp_conn = False

        tor_target = tor_manager.get_active_tor_target()
        tor_installed = bool(tor_target or tor_manager.find_tor_exe())
        gstate = self._read_guard_state()
        app_cfg = _load_app_settings()
        backoff_until = int(gstate.get("backoff_until", 0) or 0)
        phase = "rotating" if self._rotating else ("paused" if backoff_until > now else "idle")

        proxy_open = is_port_open("127.0.0.1", SERVICE_PROXY_PORT)
        keeper_owner = _find_tcp_listener_owner(SERVICE_PROXY_PORT) if proxy_open else None
        return {
            "ok": True,
            "mode": mode,
            "warp_scope": scope,
            "custom_proxy": str(cfg.get("custom_proxy", "127.0.0.1:10808")),
            "custom_type": str(cfg.get("custom_type", "socks5")),
            "public_ip": self._ip_cache or str(gstate.get("current", "")),
            "rotating": self._rotating,
            "healing": self._healing,
            "tor_downloading": self._tor_setup,
            "phase": phase,
            "hops": int(gstate.get("hops", 0) or 0),
            "failed_hops": int(gstate.get("failed_hops", 0) or 0),
            "backoff_until": backoff_until,
            "last_message": self._last_message,
            "proxy_running": proxy_open,
            "proxy_port": SERVICE_PROXY_PORT,
            "keeper_running": _worker_running("keeper"),
            "keeper_port_owner": keeper_owner,
            "guard_running": _worker_running("guard"),
            "warp_installed": bool(warp_bin),
            "warp_connected": bool(warp_conn),
            "tor_installed": tor_installed,
            "tor_running": bool(tor_target),
            "auto_resume": auto_resume.is_auto_resume_enabled(),
            "chat_handoff": bool(app_cfg.get("new_chat_on_limit", True)),
            "auto_tor": bool(app_cfg.get("auto_tor", True)),
        }

    def set_mode(
        self,
        mode: str,
        custom_proxy: str | None = None,
        custom_type: str | None = None,
        warp_scope: str | None = None,
    ) -> dict[str, Any]:
        mode = str(mode or "warp").strip().lower()
        if mode not in ("warp", "clean", "tor", "custom", "vpn"):
            return {"ok": False, "error": f"Modo de rede inválido: {mode}"}
        cur = proxy_chain.get_egress_config()
        cp = custom_proxy if custom_proxy is not None else str(cur.get("custom_proxy", "127.0.0.1:10808"))
        ct = custom_type if custom_type is not None else str(cur.get("custom_type", "socks5"))
        ws = warp_scope if warp_scope is not None else cur.get("warp_scope")

        if mode == "tor":
            if not tor_manager.get_active_tor_target() and not tor_manager.find_tor_exe():
                self._start_tor_download_async()
                self._last_message = "Baixando Tor portátil (~15 MB) em segundo plano…"
            ok, msg = proxy_chain.switch_to_tor(wait=False)
            self._ip_cache = ""
            self._ip_mode = "tor"
            self._last_message = msg or "Modo Tor ativado."
            return {"ok": ok, "message": self._last_message}

        proxy_chain.set_egress_config(mode, cp, ct, ws)
        bump_egress_epoch()
        self._ip_cache = ""
        self._ip_mode = mode
        self._last_message = f"Modo alterado para {mode.upper()}."
        ensure_workers_running()
        return {"ok": True, "message": self._last_message}

    def _start_tor_download_async(self) -> None:
        if self._tor_setup:
            return
        self._tor_setup = True

        def _run() -> None:
            try:
                ok, msg = tor_manager.download_and_extract_tor()
                if ok:
                    tor_manager.start_portable_tor()
                self._last_message = msg
                append_log(f"tor setup: ok={ok} {msg}")
            finally:
                self._tor_setup = False

        threading.Thread(target=_run, daemon=True).start()

    def rotate_now(self) -> dict[str, Any]:
        with self._lock:
            if self._rotating:
                return {"ok": False, "message": "Troca de IP já está em andamento."}
            self._rotating = True
        try:
            cfg = proxy_chain.get_egress_config()
            mode = str(cfg.get("mode", "warp") or "warp")
            auto_resume.clear_opencode_free_limit()

            if mode == "tor":
                ok, msg = tor_manager.rotate_tor_circuit()
                target = tor_manager.get_active_tor_target()
                ip = str(trace_via_socks(target[0], target[1], timeout=7.0).get("ip", "") or "") if target else ""
                if ok:
                    bump_egress_epoch()
                    self._ip_cache = ip
                    self._ip_mode = "tor"
                    self._ip_ts = time.time()
                self._last_message = f"Tor rotacionado ({ip or '?'})." if ok else f"Falha no Tor: {msg}"
                return {"ok": ok, "ip": ip, "message": self._last_message}

            if mode == "custom":
                ok, msg = proxy_chain.rotate_custom_proxy()
                if ok:
                    bump_egress_epoch()
                self._last_message = msg
                return {"ok": ok, "message": msg}

            if mode == "vpn":
                self._last_message = "Modo VPN: troque o servidor no app da sua VPN."
                return {"ok": True, "message": self._last_message}

            warp_bin = find_warp_cli()
            if not warp_bin:
                self._last_message = "Cloudflare WARP (warp-cli) não instalado."
                return {"ok": False, "message": self._last_message}

            with keeper_pause_ctx("kore-ui-hop", seconds=300):
                new_v6 = hop_once(warp_bin, max_reg_tries=4)
            if not new_v6:
                self._last_message = "Não foi possível obter um novo IP no WARP agora."
                return {"ok": False, "message": self._last_message}

            try:
                (LANE_DIR / "edge_reroll").write_text(str(time.time()), encoding="utf-8")
            except OSError:
                pass
            bump_egress_epoch()
            self._record_hop(new_v6)
            self._ip_cache = new_v6
            self._ip_mode = mode
            self._ip_ts = time.time()
            self._last_message = f"Novo IP WARP: {new_v6}"
            return {"ok": True, "ip": new_v6, "message": self._last_message}
        finally:
            with self._lock:
                self._rotating = False

    def heal_warp(self) -> dict[str, Any]:
        with self._lock:
            if self._healing:
                return {"ok": False, "message": "Desbloqueio do WARP já em andamento."}
            self._healing = True
        try:
            ok, msg = clean_endpoint.auto_heal_warp_endpoint(timeout=18.0)
            self._last_message = msg
            return {"ok": ok, "message": msg}
        finally:
            with self._lock:
                self._healing = False

    def update_options(self, patch: dict[str, Any]) -> dict[str, Any]:
        if "auto_resume" in patch:
            auto_resume.set_auto_resume(bool(patch["auto_resume"]))
        if "chat_handoff" in patch:
            _save_app_settings({"new_chat_on_limit": bool(patch["chat_handoff"])})
        if "auto_tor" in patch:
            _save_app_settings({"auto_tor": bool(patch["auto_tor"])})
        if "egress_mode" in patch or "warp_scope" in patch or "custom_proxy" in patch:
            cur = proxy_chain.get_egress_config()
            self.set_mode(
                mode=str(patch.get("egress_mode") or cur.get("mode", "warp")),
                custom_proxy=patch.get("custom_proxy"),
                custom_type=patch.get("custom_type"),
                warp_scope=patch.get("warp_scope"),
            )
        return self.status(refresh_ip=False)
