"""Shared backend packaging, independent of the environment manager."""
from __future__ import annotations

from pathlib import Path
import subprocess
import sys


def check_dependencies() -> None:
    try:
        import PyInstaller, psutil, PIL, curl_cffi  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            f"Dependência Python ausente: {exc}. Instale requirements.txt no Python selecionado."
        ) from exc


def build_backend(source: Path, output: Path) -> None:
    check_dependencies()
    subprocess.run([
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean",
        "--distpath", str(output), "--workpath", str(source / "build/pyinstaller"),
        str(source / "packaging/pyinstaller/Kore.spec"),
    ], cwd=source, check=True)
