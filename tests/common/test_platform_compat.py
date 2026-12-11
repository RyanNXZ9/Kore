"""Contracts that must work with the native backend on both Linux and Windows."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

import warp_embedded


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
