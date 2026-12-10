"""Core paths, settings, atomic persistence, logging, and OpenCode discovery for Kore."""
from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any

APP_NAME = "Kore"
VERSION = "1.0.15"

DAEMON_HOST = "127.0.0.1"
DAEMON_PORT = int(os.environ.get("KORE_DAEMON_PORT") or 41990)
PROXY_PORT = 41987
EMBEDDED_RELAY_PORT = int(os.environ.get("KORE_EMBED_RELAY_PORT") or 41992)
EMBEDDED_USQUE_PORT = int(os.environ.get("KORE_EMBED_USQUE_PORT") or 41993)

REGISTRY_URLS: tuple[str, ...] = (
    "https://kore-plugins.vercel.app/api/plugins",
    "https://kore-plugins.vercel.app/registry.json",
)
OPENCODE_DOWNLOAD_URL = "https://opencode.ai/download"
WARP_DOWNLOAD_URL = "https://1.1.1.1/"

LOCAL_APPDATA = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
APPDATA = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))

KORE_DIR = LOCAL_APPDATA / "Kore"
LOGS_DIR = KORE_DIR / "logs"
BACKUPS_DIR = KORE_DIR / "backups"
PLUGINS_DIR = KORE_DIR / "plugins"
RUN_DIR = KORE_DIR / "run"
MEMORY_DIR = KORE_DIR / "memory"

SETTINGS_FILE = KORE_DIR / "settings.json"
STATE_FILE = RUN_DIR / "guard_state.json"
DAEMON_TOKEN_FILE = RUN_DIR / "daemon.token"
DAEMON_LOG = LOGS_DIR / "kore.log"

# State ownership map:
# - %LOCALAPPDATA%\Kore\settings.json         -> UI, daemon, gateway, and registry preferences (kore_common)
# - %LOCALAPPDATA%\Kore\app_settings.json     -> Guard automation flags: auto_tor, new_chat_on_limit (zen_guard)
# - %LOCALAPPDATA%\Kore\lane\egress_mode.json -> Canonical network egress mode, warp_scope, custom proxy (proxy_chain)
DEFAULT_SETTINGS: dict[str, Any] = {
    "auto_dismiss_modal": True,
    "start_with_windows": True,
    "kore_wordmark": True,
    "registry_url": REGISTRY_URLS[0],
    "gateway_enabled": False,
    "gateway_tls_impersonate": True,
    "gateway_context_sanitize": True,
    "gateway_keyless_fallback": True,
    "gateway_persona": "",
    "warp_backend": "auto",          # auto | cli | embedded
    "warp_embedded_http2": True,
    "memory_enabled": True,
    "memory_autolearn": False,
    "memory_max_entries": 25,
    "memory_max_injected": 15,
}

_CFG_LOCK = threading.RLock()
_LOG_LOCK = threading.Lock()
_LOG_LEVELS = {"debug": 10, "info": 20, "warn": 30, "error": 40}
LOG_MAX_BYTES = 5 * 1024 * 1024
LOG_BACKUPS = 2


def ensure_dirs() -> None:
    for d in (KORE_DIR, LOGS_DIR, BACKUPS_DIR, PLUGINS_DIR, RUN_DIR, MEMORY_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _rotate_log_if_needed(path: Path) -> None:
    try:
        if not path.is_file() or path.stat().st_size < LOG_MAX_BYTES:
            return
        for idx in range(LOG_BACKUPS, 0, -1):
            src = path if idx == 1 else Path(f"{path}.{idx - 1}")
            dst = Path(f"{path}.{idx}")
            if src.is_file():
                if dst.is_file():
                    dst.unlink(missing_ok=True)
                os.replace(src, dst)
    except OSError:
        pass


def append_log(msg: str, path: Path = DAEMON_LOG, level: str = "info") -> None:
    lvl = str(level or "info").lower()
    min_lvl = str(os.environ.get("KORE_LOG_LEVEL", "info") or "info").lower()
    if _LOG_LEVELS.get(lvl, 20) < _LOG_LEVELS.get(min_lvl, 20):
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        ts = time.strftime("%Y-%m-%d %H:%M:%S")
        tag = f"[{lvl.upper()}] " if lvl != "info" else ""
        line = f"[{ts}] {tag}{msg}\n"
        with _LOG_LOCK:
            _rotate_log_if_needed(path)
            with path.open("a", encoding="utf-8") as fh:
                fh.write(line)
    except OSError:
        pass


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        try:
            Path(tmp).unlink(missing_ok=True)
        except OSError:
            pass


def atomic_write_json(path: Path, data: Any) -> None:
    atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def daemon_token(create: bool = True) -> str:
    """Return the local daemon auth token, generating and persisting it atomically if needed."""
    with _CFG_LOCK:
        try:
            if DAEMON_TOKEN_FILE.is_file():
                existing = DAEMON_TOKEN_FILE.read_text(encoding="utf-8").strip()
                if len(existing) >= 24:
                    return existing
        except OSError:
            pass
        if not create:
            return ""
        tok = secrets.token_urlsafe(32)
        atomic_write_text(DAEMON_TOKEN_FILE, tok + "\n")
        return tok


def load_settings() -> dict[str, Any]:
    with _CFG_LOCK:
        merged = dict(DEFAULT_SETTINGS)
        try:
            if SETTINGS_FILE.is_file() and SETTINGS_FILE.stat().st_size <= 65536:
                raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    for k, v in raw.items():
                        if k in DEFAULT_SETTINGS:
                            merged[k] = v
        except (OSError, ValueError):
            pass
        return merged


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    with _CFG_LOCK:
        cur = load_settings()
        for k, v in (patch or {}).items():
            if k in DEFAULT_SETTINGS:
                cur[k] = v
        atomic_write_json(SETTINGS_FILE, cur)
        return cur


def is_port_open(host: str, port: int, timeout: float = 0.35) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def find_opencode_desktop() -> Path | None:
    try:
        import ouc_common
        found = ouc_common.find_opencode_desktop()
        if found:
            p = Path(found)
            if p.is_file():
                return p
    except Exception:
        pass
    candidates = [
        LOCAL_APPDATA / "Programs" / "ai.opencode.desktop" / "OpenCode.exe",
        LOCAL_APPDATA / "Programs" / "OpenCode" / "OpenCode.exe",
        LOCAL_APPDATA / "OpenCode" / "OpenCode.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "OpenCode" / "OpenCode.exe",
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "OpenCode" / "OpenCode.exe",
    ]
    for p in candidates:
        if p.is_file():
            return p
    return None


def find_opencode_asar() -> Path | None:
    exe = find_opencode_desktop()
    if not exe:
        return None
    asar = exe.parent / "resources" / "app.asar"
    return asar if asar.is_file() else None


def find_opencode_cli() -> str | None:
    found = shutil.which("opencode")
    if found:
        return found
    for p in (
        Path.home() / ".opencode" / "bin" / "opencode.exe",
        LOCAL_APPDATA / "Programs" / "OpenCode" / "resources" / "bin" / "opencode.exe",
        LOCAL_APPDATA / "Programs" / "OpenCode" / "resources" / "opencode-cli.exe",
    ):
        if p.is_file():
            return str(p)
    return None


def opencode_db_path() -> Path:
    return Path.home() / ".local" / "share" / "opencode" / "opencode.db"


def opencode_config_path() -> Path:
    base = Path(os.environ["XDG_CONFIG_HOME"]) if os.environ.get("XDG_CONFIG_HOME") else (Path.home() / ".config")
    folder = base / "opencode"
    for name in ("opencode.jsonc", "opencode.json"):
        p = folder / name
        if p.is_file():
            return p
    return folder / "opencode.json"


def find_warp_cli() -> str | None:
    found = shutil.which("warp-cli")
    if found:
        return found
    for p in (
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Cloudflare" / "Cloudflare WARP" / "warp-cli.exe",
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Cloudflare" / "Cloudflare WARP" / "warp-cli.exe",
    ):
        if p.is_file():
            return str(p)
    return None


def is_opencode_running() -> bool:
    try:
        import psutil
        for proc in psutil.process_iter(["name"]):
            name = (proc.info.get("name") or "").casefold()
            if name in ("opencode.exe", "opencode desktop.exe"):
                return True
    except Exception:
        pass
    return False


def stop_opencode_desktop(timeout: float = 6.0) -> bool:
    try:
        import psutil
        oc_exe = find_opencode_desktop()
        oc_dir = str(oc_exe.parent.resolve()).casefold() if oc_exe else ""
        procs = []
        for proc in psutil.process_iter(["name", "pid", "exe"]):
            name = (proc.info.get("name") or "").casefold()
            exe = (proc.info.get("exe") or "").casefold()
            if name in ("opencode.exe", "opencode desktop.exe", "opencode-cli.exe") or (oc_dir and exe.startswith(oc_dir)):
                procs.append(proc)
        for p in procs:
            try:
                p.terminate()
            except Exception:
                pass
        if procs:
            _, alive = psutil.wait_procs(procs, timeout=timeout)
            for p in alive:
                try:
                    p.kill()
                except Exception:
                    pass
            if alive:
                psutil.wait_procs(alive, timeout=2.0)
        return True
    except Exception:
        return False


def set_windows_autostart(enable: bool, target_cmd: str) -> tuple[bool, str]:
    if os.name != "nt":
        return False, "Autostart disponível apenas no Windows."
    try:
        import winreg
        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_SET_VALUE) as key:
            if enable:
                winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, target_cmd)
            else:
                try:
                    winreg.DeleteValue(key, APP_NAME)
                except FileNotFoundError:
                    pass
        return True, "Autostart atualizado."
    except OSError as exc:
        return False, str(exc)


def daemon_launch_command() -> str:
    if getattr(sys, "frozen", False):
        installed = KORE_DIR / "Kore.exe"
        exe = installed if installed.is_file() else Path(sys.executable).resolve()
        return f'"{exe}" --daemon'
    script = Path(__file__).resolve().parent / "kore_setup.py"
    pyw = Path(sys.executable).with_name("pythonw.exe")
    py = pyw if pyw.is_file() else Path(sys.executable)
    return f'"{py}" "{script}" --daemon'


def spawn_detached(args: list[str]) -> subprocess.Popen:
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    return subprocess.Popen(
        args,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL,
        creationflags=flags,
        close_fds=True,
    )
