"""Kore silent installer & daemon launcher — zero external app window.

Double-clicking KoreSetup.exe installs Kore into OpenCode Desktop, starts the
background daemon + network workers, and opens OpenCode Desktop directly.
On Linux the same entrypoint is rootless: no sudo is needed anywhere.
"""
from __future__ import annotations

import ctypes
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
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
    PROXY_PORT,
    VERSION,
    append_log,
    daemon_launch_argv,
    daemon_launch_command,
    daemon_token,
    ensure_dirs,
    find_opencode_cli,
    find_opencode_desktop,
    is_opencode_running,
    is_port_open,
    load_settings,
    set_autostart,
    spawn_detached,
    stop_opencode_desktop,
)


def _msgbox(title: str, text: str, flags: int = 0x40) -> int:
    if os.name != "nt":
        # Linux: no Win32 MessageBox. Prefer a desktop dialog (zenity/kdialog);
        # fall back to the terminal so the user always sees the message.
        full = f"{title}\n\n{text}"
        try:
            for argv in (
                ["zenity", "--question" if (flags & 0x4) else "--info", f"--title={title}", f"--text={full}"],
                ["kdialog", "--title", title, "--yesno" if (flags & 0x4) else "--msgbox", full],
            ):
                if shutil.which(argv[0]):
                    res = subprocess.run(argv, capture_output=True, timeout=120)
                    return 6 if res.returncode == 0 else 7
        except Exception:
            pass
        try:
            print(f"\n=== {title} ===\n{text}\n", file=sys.stderr, flush=True)
        except Exception:
            pass
        return 0
    try:
        return int(ctypes.windll.user32.MessageBoxW(0, str(text), str(title), int(flags)))
    except Exception:
        return 0


def _daemon_version_ok(timeout: float = 3.0) -> bool:
    """True quando o daemon local responde /api/status com a versão atual do Kore."""
    import json

    tok = ""
    try:
        tok = daemon_token(create=False)
    except Exception:
        tok = ""
    url = f"http://{DAEMON_HOST}:{DAEMON_PORT}/api/status"
    if tok:
        url += f"?t={urllib.parse.quote(str(tok))}"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            data = json.loads(resp.read().decode("utf-8"))
            return bool(data.get("ok")) and str(data.get("version")) == str(VERSION)
    except Exception:
        return False


def _ensure_daemon_running() -> bool:
    if is_port_open(DAEMON_HOST, DAEMON_PORT):
        if _daemon_version_ok():
            return True
        # Daemon antigo (ex.: 1.0.9 em escuta) — reinicia com o binário atual.
        append_log("kore daemon antigo detectado; reiniciando com a versão atual")
        _stop_running_kore_daemons()
        deadline = time.monotonic() + 6.0
        while time.monotonic() < deadline and is_port_open(DAEMON_HOST, DAEMON_PORT):
            time.sleep(0.25)
    try:
        spawn_detached(daemon_launch_argv())
    except OSError as exc:
        append_log(f"failed to start kore daemon: {exc}")
        return False
    deadline = time.monotonic() + 8.0
    while time.monotonic() < deadline:
        if is_port_open(DAEMON_HOST, DAEMON_PORT) and _daemon_version_ok():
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
            if "kore_setup.py" in cmd or "koresetup" in name:
                is_kore_proc = True
            else:
                is_kore_proc = name in ("kore.exe", "koresetup.exe")
            if is_kore_proc and ("--daemon" in cmd or "--worker" in cmd):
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


def _lane_shim_script() -> str:
    """Bash wrapper that routes the opencode CLI through the Kore lane (proxy/rotation)."""
    stable = shutil.which("kore-lane")
    if stable:
        return (
            "#!/usr/bin/env bash\n"
            "# Kore lane shim: wraps the real opencode CLI with the Kore proxy/rotation lane.\n"
            f'exec {shlex.quote(stable)} "$@"\n'
        )
    from kore_common import kore_launch_argv
    command = shlex.join(kore_launch_argv("--lane"))
    return (
        "#!/usr/bin/env bash\n"
        "# Kore lane shim: wraps the real opencode CLI with the Kore proxy/rotation lane.\n"
        f'exec {command} "$@"\n'
    )


def _install_cli_shim() -> tuple[bool, str]:
    """Install the lane shim into Kore/bin and symlink it into ~/.local/bin when safe."""
    from ouc_common import BIN_DIR, ensure_dirs as ouc_ensure_dirs

    ouc_ensure_dirs()
    shim = BIN_DIR / "opencode"
    try:
        shim.write_text(_lane_shim_script(), encoding="utf-8")
        shim.chmod(0o755)
    except OSError as exc:
        return False, str(exc)

    local_bin = Path.home() / ".local" / "bin"
    link = local_bin / "opencode"
    try:
        if link.is_symlink() and "Kore/bin" in str(link.resolve()):
            link.unlink()
        if not link.exists() and not link.is_symlink():
            local_bin.mkdir(parents=True, exist_ok=True)
            link.symlink_to(shim)
            return True, f"shim instalado: {link} -> {shim}"
        # Existing entry points at us already (fresh link) or belongs to the user: leave it.
        if link.is_symlink() and "Kore/bin" in str(link.resolve()):
            return True, f"shim ativo: {link}"
        return True, f"shim em {shim} (adicione-o ao PATH; ~/.local/bin/opencode já existia)"
    except OSError as exc:
        return True, f"shim em {shim} (não foi possível criar o link em ~/.local/bin: {exc})"


def _remove_cli_shim() -> None:
    from ouc_common import BIN_DIR

    try:
        (BIN_DIR / "opencode").unlink(missing_ok=True)
    except OSError:
        pass
    link = Path.home() / ".local" / "bin" / "opencode"
    try:
        if link.is_symlink() and "Kore/bin" in str(link.resolve()):
            link.unlink()
    except OSError:
        pass


def _desktop_env() -> dict[str, str]:
    """Environment for the desktop: route its embedded CLI through the local lane."""
    env = os.environ.copy()
    if os.name == "nt":
        return env
    proxy_url = f"http://127.0.0.1:{PROXY_PORT}"
    for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        env[key] = proxy_url
    env["NO_PROXY"] = "127.0.0.1,localhost,::1"
    env["no_proxy"] = "127.0.0.1,localhost,::1"
    return env


def _wait_for_proxy(timeout: float = 6.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if is_port_open("127.0.0.1", PROXY_PORT):
            return True
        time.sleep(0.25)
    return False


def _launch_desktop(target: str) -> None:
    env = _desktop_env()
    if os.name != "nt" and os.environ.get("KORE_SANDBOX_DESKTOP") == "1":
        _wait_for_proxy(4.0)
        try:
            from kore_sandbox import launch_sandboxed, sandbox_supported
            ok, detail = sandbox_supported()
            if ok:
                launch_sandboxed([target], proxy_port=PROXY_PORT, env=env, detached=True)
                return
            append_log(f"desktop sandbox unavailable ({detail}); using proxy env only")
        except Exception as exc:  # noqa: BLE001
            append_log(f"desktop sandbox failed ({exc}); using proxy env only")
    spawn_detached([target], env=env)


def install_and_launch(silent: bool = True) -> tuple[bool, str]:
    ensure_dirs()
    try:
        import kore_providers
        kore_providers.ensure_all()
    except Exception as exc:
        append_log(f"providers init error: {exc}", level="warn")
    opencode_exe = find_opencode_desktop()
    cli_mode = False
    if not opencode_exe:
        # No OpenCode Desktop (Electron): still integrate in CLI-only mode when the
        # opencode CLI exists — daemon, workers, gateway, autostart and lane shim.
        if find_opencode_cli():
            cli_mode = True
        else:
            msg = (
                "Nem o OpenCode Desktop nem o CLI do OpenCode foram encontrados.\n\n"
                "Deseja abrir a página oficial de download do OpenCode agora?"
            )
            if not silent:
                # MB_YESNO | MB_ICONINFORMATION = 0x04 | 0x40
                if _msgbox(f"{APP_NAME} v{VERSION}", msg, 0x44) == 6:
                    webbrowser.open(OPENCODE_DOWNLOAD_URL)
            return False, "OpenCode Desktop/CLI não encontrado."

    _stop_running_kore_daemons()

    if os.name == "nt" and getattr(sys, "frozen", False):
        installed_exe = KORE_DIR / "Kore.exe"
        src_exe = Path(sys.executable).resolve()
        if src_exe != installed_exe.resolve():
            try:
                shutil.copy2(src_exe, installed_exe)
            except OSError as exc:
                append_log(f"copy Kore.exe skipped: {exc}")

    if not cli_mode:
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
        set_autostart(True, daemon_launch_command())

    _ensure_daemon_running()
    if os.name != "nt":
        _wait_for_proxy(6.0)

    if cli_mode:
        if os.name != "nt":
            ok, shim_msg = _install_cli_shim()
            if not ok:
                append_log(f"lane shim install failed: {shim_msg}")
        append_log("Kore integrated in CLI-only mode (no OpenCode Desktop)")
        msg = (
            "Kore integrado em modo CLI: daemon, workers, gateway e lane ativos.\n"
            "O 'opencode' no PATH passa pelo lane do Kore (proxy/rotação de IP).\n"
            "Instale o OpenCode Desktop para a interface completa (temas, skills, plugins)."
        )
        if not silent:
            _msgbox(f"{APP_NAME} v{VERSION}", msg, 0x40)
        return True, msg

    try:
        _launch_desktop(str(opencode_exe))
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
    set_autostart(False, "")
    _remove_cli_shim()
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
    if args == ["--version"]:
        print(VERSION)
        return 0
    if args and args[0] == "--sandbox":
        import kore_sandbox
        return kore_sandbox.main(args[1:])
    if args and args[0] == "--doctor":
        import doctor
        return doctor.main()
    if args and args[0] == "--lane":
        import zen_lane
        sys.argv = [sys.argv[0], *args[1:]]
        return zen_lane.main()
    if args == ["--check-bundle"]:
        import kore_bundle
        return kore_bundle.check()
    if args and args[0] == "--desktop":
        target = find_opencode_desktop()
        if not target:
            print("OpenCode Desktop não encontrado.", file=sys.stderr)
            return 1
        return subprocess.call([target, *args[1:]], env=_desktop_env())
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
    if "--ensure-daemon" in args:
        ok = _ensure_daemon_running()
        if not ok:
            append_log("kore daemon nao subiu ou tem versao incorreta")
        return 0 if ok else 1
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
    if "--providers" in args or any(a.startswith("--provider-") for a in args):
        import json
        import kore_providers
        if "--providers" in args:
            print(json.dumps(kore_providers.status(), ensure_ascii=False, indent=2))
            return 0
        action = next((a for a in args if a.startswith("--provider-")), "")
        values = [a for a in args if not a.startswith("--")]
        if action == "--provider-clear-key":
            res = kore_providers.clear_key(values[0] if values else "")
        elif action == "--provider-set-key":
            res = kore_providers.set_key(values[0] if values else "", values[1] if len(values) > 1 else "")
        elif action == "--provider-test":
            res = kore_providers.test_provider(values[0] if values else "")
        else:
            res = {"ok": False, "error": f"Opção desconhecida: {action}"}
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if res.get("ok", True) else 1

    # Default double-click behavior: zero external app window — integrate and open OpenCode directly.
    ok, _ = install_and_launch(silent=False)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
