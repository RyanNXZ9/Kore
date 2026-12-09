"""Kore silent installer & daemon launcher — zero external app window.

Double-clicking KoreSetup.exe installs Kore into OpenCode Desktop, starts the
background daemon + network workers, and opens OpenCode Desktop directly.
"""
from __future__ import annotations

import ctypes
import os
from pathlib import Path
import shutil
import sys
import time
import webbrowser

_SRC = Path(__file__).resolve().parent
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

import kore_asar
from kore_common import (
    APP_NAME,
    DAEMON_HOST,
    DAEMON_PORT,
    KORE_DIR,
    OPENCODE_DOWNLOAD_URL,
    VERSION,
    append_log,
    daemon_launch_command,
    ensure_dirs,
    find_opencode_desktop,
    is_opencode_running,
    is_port_open,
    load_settings,
    set_windows_autostart,
    spawn_detached,
    stop_opencode_desktop,
)


def _msgbox(title: str, text: str, flags: int = 0x40) -> int:
    try:
        return int(ctypes.windll.user32.MessageBoxW(0, str(text), str(title), int(flags)))
    except Exception:
        return 0


def _ensure_daemon_running() -> bool:
    if is_port_open(DAEMON_HOST, DAEMON_PORT):
        return True
    if getattr(sys, "frozen", False):
        target = KORE_DIR / "Kore.exe"
        exe = str(target if target.is_file() else Path(sys.executable).resolve())
        spawn_detached([exe, "--daemon"])
    else:
        pyw = Path(sys.executable).with_name("pythonw.exe")
        py = str(pyw if pyw.is_file() else Path(sys.executable))
        spawn_detached([py, str(Path(__file__).resolve()), "--daemon"])
    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline:
        if is_port_open(DAEMON_HOST, DAEMON_PORT):
            return True
        time.sleep(0.25)
    return False


def _stop_running_kore_daemons() -> None:
    """Stop any older Kore.exe --daemon instance so upgrades replace the binary cleanly."""
    try:
        import psutil
        me = os.getpid()
        targets = []
        for proc in psutil.process_iter(["pid", "name", "cmdline"]):
            if proc.info.get("pid") == me:
                continue
            name = (proc.info.get("name") or "").casefold()
            cmd = " ".join(proc.info.get("cmdline") or []).lower()
            if name in ("kore.exe", "koresetup.exe") and ("--daemon" in cmd or "--worker" in cmd):
                targets.append(proc)
        for p in targets:
            try:
                p.terminate()
            except Exception:
                pass
        if targets:
            _, alive = psutil.wait_procs(targets, timeout=3.0)
            for p in alive:
                try:
                    p.kill()
                except Exception:
                    pass
            time.sleep(0.35)
    except Exception:
        pass


def install_and_launch(silent: bool = True) -> tuple[bool, str]:
    ensure_dirs()
    opencode_exe = find_opencode_desktop()
    if not opencode_exe:
        msg = (
            "OpenCode Desktop não foi encontrado neste computador.\n\n"
            "Deseja abrir a página oficial de download do OpenCode agora?"
        )
        if not silent:
            # MB_YESNO | MB_ICONINFORMATION = 0x04 | 0x40
            if _msgbox(f"{APP_NAME} v{VERSION}", msg, 0x44) == 6:
                webbrowser.open(OPENCODE_DOWNLOAD_URL)
        return False, "OpenCode Desktop não encontrado."

    _stop_running_kore_daemons()

    if getattr(sys, "frozen", False):
        installed_exe = KORE_DIR / "Kore.exe"
        src_exe = Path(sys.executable).resolve()
        if src_exe != installed_exe.resolve():
            try:
                shutil.copy2(src_exe, installed_exe)
            except OSError as exc:
                append_log(f"copy Kore.exe skipped: {exc}")

    st = kore_asar.status()
    if not st["patched"] or st.get("legacy_patch"):
        if is_opencode_running():
            stop_opencode_desktop(timeout=6.0)
            time.sleep(0.8)
        ok, msg, _ = kore_asar.apply_patch()
        if not ok:
            if not silent:
                _msgbox(f"{APP_NAME} v{VERSION}", msg, 0x10)
            return False, msg

    cfg = load_settings()
    if cfg.get("start_with_windows", True):
        set_windows_autostart(True, daemon_launch_command())

    _ensure_daemon_running()

    try:
        spawn_detached([str(opencode_exe)])
    except OSError as exc:
        append_log(f"failed to launch OpenCode Desktop: {exc}")
        if not silent:
            _msgbox(f"{APP_NAME} v{VERSION}", f"Kore instalado, mas não foi possível abrir o OpenCode: {exc}", 0x30)
        return False, str(exc)

    append_log("Kore integrated and OpenCode Desktop launched")
    return True, "Kore integrado e OpenCode Desktop iniciado."


def uninstall_kore(wait_for_close: bool = False) -> tuple[bool, str]:
    if wait_for_close:
        deadline = time.monotonic() + 15.0
        while time.monotonic() < deadline and is_opencode_running():
            time.sleep(0.5)
    if is_opencode_running():
        stop_opencode_desktop(timeout=6.0)
        time.sleep(0.8)
    ok, msg = kore_asar.restore_original()
    set_windows_autostart(False, "")
    return ok, msg


def _attach_parent_console() -> None:
    """Attach to parent console when running a GUI-subsystem exe with CLI flags like --selftest."""
    if os.name != "nt":
        return
    try:
        if sys.stdout is not None and sys.stderr is not None:
            return
        kernel32 = ctypes.windll.kernel32
        if kernel32.AttachConsole(0xFFFFFFFF):
            sys.stdout = open("CONOUT$", "w", encoding="utf-8", buffering=1)
            sys.stderr = open("CONOUT$", "w", encoding="utf-8", buffering=1)
    except Exception:
        pass


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) >= 2 and args[0] == "--worker":
        role = args[1].lower()
        if role == "keeper":
            import warp_keeper
            return warp_keeper.main()
        if role == "guard":
            import zen_guard
            return zen_guard.main()
    if "--daemon" in args:
        import kore_daemon
        return kore_daemon.run_daemon()
    if "--uninstall" in args:
        ok, msg = uninstall_kore(wait_for_close="--wait" in args)
        if "--quiet" not in args:
            _msgbox(f"{APP_NAME} · Desinstalação", msg, 0x40 if ok else 0x10)
        return 0 if ok else 1
    if "--selftest" in args:
        import json
        import threading
        _attach_parent_console()

        def _watchdog_abort() -> None:
            kore_asar._selftest_mark("timeout", "exit_code=124")
            try:
                print("[FALHA] (124) selftest_watchdog: tempo limite de 120s excedido.", flush=True)
            except Exception:
                pass
            os._exit(124)

        watchdog = threading.Timer(120.0, _watchdog_abort)
        watchdog.daemon = True
        watchdog.start()
        try:
            res = kore_asar.run_selftest()
        finally:
            watchdog.cancel()
        if "--json" in args:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            for item in res.get("items", []):
                tag = "OK" if item.get("ok") else "FALHA"
                print(f"[{tag}] ({item.get('code')}) {item.get('name')}: {item.get('detail')}")
        return int(res.get("exit_code", 1))
    if "--install" in args:
        _attach_parent_console()
        ok, msg = install_and_launch(silent=True)
        print(msg)
        return 0 if ok else 1

    # Default double-click behavior: zero external app window — integrate and open OpenCode directly.
    ok, _ = install_and_launch(silent=False)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
