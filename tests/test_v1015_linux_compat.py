"""Regressões de compatibilidade da camada v1.0.15 integrada no fork multiplataforma."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_network
import model_fallback
import ouc_common
import tor_manager
import warp_embedded
import win_job


def test_locate_binary_selects_platform_pair(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Windows usa usque.exe/usque.sha256; Linux usa usque/usque-linux.sha256."""
    binary_name, checksum_name = warp_embedded._binary_names()
    payload = b"fake-usque-binary"
    (tmp_path / binary_name).write_bytes(payload)
    (tmp_path / checksum_name).write_text(
        hashlib.sha256(payload).hexdigest() + "  " + binary_name + "\n", encoding="utf-8"
    )
    monkeypatch.setattr(warp_embedded, "_assets_dir", lambda: tmp_path)

    path, err = warp_embedded.locate_binary()

    assert err == "", err
    assert Path(path).name == binary_name


def test_locate_binary_rejects_checksum_mismatch(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    binary_name, checksum_name = warp_embedded._binary_names()
    (tmp_path / binary_name).write_bytes(b"modified")
    (tmp_path / checksum_name).write_text("0" * 64 + "  " + binary_name + "\n", encoding="utf-8")
    monkeypatch.setattr(warp_embedded, "_assets_dir", lambda: tmp_path)

    path, err = warp_embedded.locate_binary()

    assert path == ""
    assert err.startswith("sha256_mismatch")


def test_inspect_tracked_usque_accepts_platform_process_name(monkeypatch: pytest.MonkeyPatch) -> None:
    """O nome do processo é 'usque.exe' no Windows e 'usque' no Linux."""
    expected_name = "usque.exe" if os.name == "nt" else "usque"

    class _Proc:
        def name(self) -> str:
            return expected_name

        def is_running(self) -> bool:
            return True

        def status(self) -> str:
            return "running"

        def create_time(self) -> float:
            return 1000.0

    class _FakePsutil:
        STATUS_ZOMBIE = "zombie"

        @staticmethod
        def pid_exists(pid: int) -> bool:
            return True

        @staticmethod
        def Process(pid: int) -> _Proc:
            return _Proc()

    monkeypatch.setitem(sys.modules, "psutil", _FakePsutil)
    kind, proc = warp_embedded._inspect_tracked_usque({"pid": 4242, "create_time": 1000.0})

    assert kind == "alive"
    assert isinstance(proc, _Proc)


def test_is_our_proxy_owner_recognizes_store_binary() -> None:
    """No Nix o executável fica no store, fora de KORE_DIR (dados XDG)."""
    owner = {
        "pid": 4242,
        "exe": "/nix/store/abc123-kore-1.0.15/bin/kore",
        "name": "kore",
        "cmdline": "/nix/store/abc123-kore-1.0.15/bin/kore --worker keeper",
    }
    assert kore_network._is_our_proxy_owner(owner) is True

    foreign = dict(owner, exe="/usr/bin/outro-app", name="outro-app", cmdline="outro-app")
    assert kore_network._is_our_proxy_owner(foreign) is False


def test_find_geoip_files_reads_system_dirs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "geoip").write_bytes(b"v4")
    (tmp_path / "geoip6").write_bytes(b"v6")
    monkeypatch.setattr(tor_manager, "_GEOIP_SYSTEM_DIRS", (tmp_path,))
    monkeypatch.setattr(tor_manager, "TOR_DIR", tmp_path / "portable")
    monkeypatch.setattr(tor_manager, "find_tor_exe", lambda: "")

    geo4, geo6 = tor_manager._find_geoip_files()

    assert geo4 == tmp_path / "geoip"
    assert geo6 == tmp_path / "geoip6"


def test_is_our_relay_owner_recognizes_nix_daemon() -> None:
    """O relay :41992 deve reconhecer o wrapper kore-daemon do perfil Nix."""
    owner = {
        "pid": 9999,
        "exe": "/nix/store/abc123-kore-1.0.15/bin/kore-daemon",
        "name": "kore-daemon",
        "cmdline": "/nix/store/abc123-kore-1.0.15/bin/kore-daemon --daemon",
    }
    assert warp_embedded._is_our_relay_owner(owner) is True


@pytest.mark.skipif(os.name == "nt", reason="mutex nomeado do Windows não é reentrante na mesma thread")
def test_rotate_lock_ctx_serializes_on_posix() -> None:
    with ouc_common.rotate_lock_ctx(timeout=0.5) as first:
        assert first is False
        with ouc_common.rotate_lock_ctx(timeout=0.5) as second:
            assert second is True


def test_preexec_fn_matches_platform() -> None:
    preexec = win_job.preexec_fn()
    if os.name == "nt":
        assert preexec is None
    else:
        assert callable(preexec)


def test_model_fallback_includes_xdg_data_drafts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path))
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))

    paths = model_fallback._draft_db_paths()

    assert tmp_path / "opencode" / "drafts.sqlite" in paths
