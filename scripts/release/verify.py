"""Check release binaries, checksums and the actual AppImage diagnostic JSON."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

try:
    from .metadata import CHANGELOG_PATH, ROOT, load_release
except ImportError:  # Direct CLI execution.
    from metadata import CHANGELOG_PATH, ROOT, load_release


def verify_checksum(artifact: Path, magic: bytes) -> None:
    with artifact.open("rb") as stream:
        if stream.read(len(magic)) != magic:
            raise ValueError(f"Cabeçalho inválido: {artifact}")
        stream.seek(0)
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    fields = artifact.with_name(artifact.name + ".sha256").read_text(encoding="utf-8").split()
    if fields != [digest, artifact.name]:
        raise ValueError(f"SHA-256 ou nome divergente: {artifact}")


def verify_diagnostic(text: str, version: str) -> None:
    start = text.find("{")
    if start < 0:
        raise ValueError("Diagnóstico sem JSON")
    data, _ = json.JSONDecoder().raw_decode(text[start:])
    if (data.get("ok") is not True or data.get("version") != version
            or data.get("frozen") is not True or data.get("usque_verified") is not True):
        raise ValueError(f"Diagnóstico do AppImage inválido para a versão {version}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("windows", "appimage"))
    parser.add_argument("--directory", type=Path, default=ROOT / "dist")
    parser.add_argument("--diagnostic", type=Path)
    args = parser.parse_args()
    release = load_release(ROOT / CHANGELOG_PATH)
    if args.platform == "windows":
        artifact = args.directory / f"KoreSetup-{release.version}-x64.exe"
        verify_checksum(artifact, b"MZ")
    else:
        artifact = args.directory / f"Kore-{release.version}-x86_64.AppImage"
        verify_checksum(artifact, b"\x7fELF")
        manifest = json.loads(artifact.with_suffix(".AppImage.json").read_text(encoding="utf-8"))
        if manifest["version"] != release.version or manifest["elf_audit"]["nix_linked_paths"]:
            raise ValueError("AppImage com versão divergente ou dependências do Nix no build Ubuntu")
        if args.diagnostic:
            verify_diagnostic(args.diagnostic.read_text(encoding="utf-8"), release.version)
    print(f"Artefato e SHA-256 verificados: {artifact.name}")


if __name__ == "__main__":
    main()
