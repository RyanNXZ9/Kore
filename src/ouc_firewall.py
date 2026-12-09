"""Leak-blocker firewall rules that force opencode through the local proxy.

Windows: Windows Defender Firewall outbound block rules for opencode-cli.exe.
Linux: iptables rules (xt_cgroup, cgroup v2) that block every non-loopback
connection made from the `kore-opencode.scope` systemd user scope; zen_lane
launches opencode inside that scope while the kill switch is installed, so
bypassing the local proxy fails closed.
"""

from __future__ import annotations

import sys
from pathlib import Path

from ouc_common import (
    FW_RULE_PREFIX,
    IS_WINDOWS,
    L,
    LANE_DIR,
    OLD_FW_RULE_PREFIX,
    find_opencode_cli,
    is_admin,
    run_hidden,
)

CLI_RULE_NAME = f"{FW_RULE_PREFIX}CLI"
OLD_CLI_RULE_NAME = f"{OLD_FW_RULE_PREFIX}CLI"   # made by Opencode Unlimited (before 3.0)
_PUBLIC_RANGES = (
    "0.0.0.0-9.255.255.255,"
    "11.0.0.0-126.255.255.255,"
    "128.0.0.0-172.15.255.255,"
    "172.32.0.0-192.167.255.255,"
    "192.169.0.0-255.255.255.255,"
    "2000::/3"
)

# Linux backend
CGROUP_SCOPE = "kore-opencode.scope"
KILLSWITCH_FLAG = LANE_DIR / "killswitch.flag"


# ---------------------------------------------------------------------------

def _rule_exists(name: str) -> bool:
    try:
        res = run_hidden(["netsh", "advfirewall", "firewall", "show", "rule", f"name={name}"], timeout=6.0)
        return res.returncode == 0 and name in res.stdout
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Linux helpers

def _iptables(args: list[str], timeout: float = 8.0):
    return run_hidden(["iptables", *args], timeout=timeout)


def _ip6tables(args: list[str], timeout: float = 8.0):
    return run_hidden(["ip6tables", *args], timeout=timeout)


def _has_cgroup_module() -> bool:
    try:
        res = _iptables(["-m", "cgroup", "-h"], timeout=6.0)
        return "cgroup" in (res.stdout or "") or "cgroup" in (res.stderr or "")
    except Exception:
        return False


def _cgroup_rules_present() -> bool:
    """True when the kore-opencode cgroup block rules are loaded in iptables."""
    try:
        for fn, family_ok in ((_iptables, True), (_ip6tables, True)):
            res = fn(["-S", "OUTPUT"], timeout=6.0)
            if res.returncode != 0:
                continue
            for line in (res.stdout or "").splitlines():
                if "cgroup" in line and CGROUP_SCOPE in line and "REJECT" in line.upper():
                    return True
    except Exception:
        pass
    return False


def _install_linux_rules() -> tuple[bool, str]:
    if not is_admin():
        return False, L("The leak blocker needs administrator (root) permission.",
                        "El bloqueo de fugas necesita permiso de administrador (root).")
    if not _has_cgroup_module():
        return False, L(
            "iptables has no cgroup support (xt_cgroup missing); the leak blocker can't be installed here.",
            "iptables no tiene soporte de cgroup (falta xt_cgroup); no se puede instalar el bloqueo de fugas aquí.")

    # Reject every non-loopback TCP connection from the kore-opencode scope,
    # forcing opencode through the local proxy (loopback stays reachable).
    last_err = ""
    applied = 0
    for fn, v6 in ((_iptables, False), (_ip6tables, True)):
        if v6:
            # ip6tables: only global unicast (2000::/3) is blocked, so link-local stays usable.
            rule = ["-A", "OUTPUT", "-m", "cgroup", "--path", CGROUP_SCOPE,
                    "-p", "tcp", "-d", "2000::/3", "-j", "REJECT",
                    "-m", "comment", "--comment", CLI_RULE_NAME]
        else:
            rule = ["-A", "OUTPUT", "-m", "cgroup", "--path", CGROUP_SCOPE,
                    "-p", "tcp", "!", "-d", "127.0.0.0/8", "-j", "REJECT",
                    "-m", "comment", "--comment", CLI_RULE_NAME]
        res = fn(rule)
        if res.returncode == 0:
            applied += 1
        else:
            last_err = ((res.stderr or "") + (res.stdout or "")).strip()
            # A module/extension error means no cgroup support at all.
            if "cgroup" in last_err.lower() and ("no such" in last_err.lower() or "invalid" in last_err.lower()):
                return False, last_err or "iptables -m cgroup failed"
    if applied == 0:
        return False, last_err or "iptables rejected every leak-blocker rule"
    try:
        KILLSWITCH_FLAG.parent.mkdir(parents=True, exist_ok=True)
        KILLSWITCH_FLAG.write_text("installed", encoding="utf-8")
    except OSError:
        pass
    return True, L("Leak blocker is on: the OpenCode CLI can't skip the local proxy anymore.",
                   "Bloqueo de fugas activado: la CLI de OpenCode ya no puede saltarse el proxy local.")


def _remove_linux_rules() -> tuple[bool, str]:
    if not is_admin():
        return False, L("Removing the leak blocker needs administrator (root) permission.",
                        "Quitar el bloqueo de fugas necesita permiso de administrador (root).")
    last_err = ""
    for fn in (_iptables, _ip6tables):
        # Delete every rule tagged with our comment (idempotent).
        while True:
            res = fn(["-S", "OUTPUT"], timeout=6.0)
            if res.returncode != 0:
                break
            target = None
            for line in (res.stdout or "").splitlines():
                if "cgroup" in line and CGROUP_SCOPE in line and CLI_RULE_NAME in line:
                    target = line
                    break
            if not target:
                break
            spec = target.split()[1:]  # strip "-A OUTPUT"
            res_del = fn(["-D", "OUTPUT", *spec])
            if res_del.returncode != 0:
                last_err = (res_del.stderr or "").strip()
                break
    try:
        KILLSWITCH_FLAG.unlink(missing_ok=True)
    except OSError:
        pass
    return True, last_err or L("Leak blocker is off.", "Bloqueo de fugas desactivado.")


# ---------------------------------------------------------------------------

def is_killswitch_installed() -> bool:
    """Return True if the leak-blocker firewall rule exists (new name, or the old pre-3.0 one)."""
    if not IS_WINDOWS:
        return _cgroup_rules_present() or KILLSWITCH_FLAG.is_file()
    return _rule_exists(CLI_RULE_NAME) or _rule_exists(OLD_CLI_RULE_NAME)


def install_killswitch() -> tuple[bool, str]:
    """Install outbound non-loopback/non-LAN block rule for opencode-cli.exe."""
    if not IS_WINDOWS:
        cli = find_opencode_cli()
        if not cli:
            return False, L("The OpenCode CLI wasn't found, so there's nothing to block.",
                            "No se encuentra la CLI de OpenCode, así que no hay nada que bloquear.")
        return _install_linux_rules()

    if not is_admin():
        return False, L("The leak blocker needs administrator permission.",
                        "El bloqueo de fugas necesita permiso de administrador.")

    cli = find_opencode_cli()
    if not cli or not cli.lower().endswith(".exe"):
        return False, L("opencode-cli.exe wasn't found, so there's nothing to block.",
                        "No se encuentra opencode-cli.exe, así que no hay nada que bloquear.")

    remove_killswitch()
    res = run_hidden(
        [
            "netsh",
            "advfirewall",
            "firewall",
            "add",
            "rule",
            f"name={CLI_RULE_NAME}",
            "dir=out",
            "action=block",
            f"program={cli}",
            f"remoteip={_PUBLIC_RANGES}",
            "profile=any",
            "enable=yes",
            "description=opennexus: force opencode-cli through the local opennexus proxy",
        ],
        timeout=10.0,
    )
    if res.returncode == 0:
        return True, L("Leak blocker is on: the OpenCode CLI can't skip opennexus anymore.",
                       "Bloqueo de fugas activado: la CLI de OpenCode ya no puede saltarse opennexus.")
    return False, (res.stderr or res.stdout).strip() or "netsh failed"


def remove_killswitch() -> tuple[bool, str]:
    """Remove the leak-blocker firewall rules (new and old names)."""
    if not IS_WINDOWS:
        return _remove_linux_rules()

    if not is_admin():
        return False, L("Removing the leak blocker needs administrator permission.",
                        "Quitar el bloqueo de fugas necesita permiso de administrador.")
    for name in (CLI_RULE_NAME, OLD_CLI_RULE_NAME):
        run_hidden(["netsh", "advfirewall", "firewall", "delete", "rule", f"name={name}"], timeout=8.0)
    return True, L("Leak blocker is off.", "Bloqueo de fugas desactivado.")


def main() -> int:
    action = sys.argv[1].lower() if len(sys.argv) > 1 else "status"
    if action == "install":
        ok, msg = install_killswitch()
    elif action == "remove":
        ok, msg = remove_killswitch()
    elif action == "status":
        ok = is_killswitch_installed()
        msg = "installed" if ok else "not installed"
    else:
        print("Usage: ouc_firewall.py [install|remove|status]", file=sys.stderr)
        return 2
    print(msg)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
