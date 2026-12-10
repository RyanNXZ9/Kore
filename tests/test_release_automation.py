"""Release metadata must remain authored text and agree with packaged versions."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import shutil
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.release.metadata import load_release, prepare_build, write_metadata
from scripts.release.verify import verify_checksum, verify_diagnostic
from scripts.release import metadata, verify


def write_changelog(root: Path, **changes) -> Path:
    value = {"version": "2.3.4", "markdown": "## Corrigido\n\n- Acentuação e `código`.\n"}
    value.update(changes)
    path = root / "scripts/release/CHANGELOGS.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    return path


def test_metadata_cli_reads_nested_source_and_ignores_old_root_file(tmp_path, monkeypatch):
    write_changelog(tmp_path)
    (tmp_path / "CHANGELOGS.json").write_text("old location must not be read", encoding="utf-8")
    monkeypatch.setattr(sys, "argv", ["metadata.py", "--source", str(tmp_path)])
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)

    metadata.main()

    emitted = json.loads((tmp_path / "build/release/CHANGELOGS.json").read_text(encoding="utf-8"))
    assert emitted["version"] == "2.3.4"
    assert emitted["markdown"] == "## Corrigido\n\n- Acentuação e `código`.\n"


def test_artifact_cli_reads_version_from_release_directory(tmp_path, monkeypatch):
    write_changelog(tmp_path)
    artifact = tmp_path / "KoreSetup-2.3.4-x64.exe"
    artifact.write_bytes(b"MZtest")
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    artifact.with_name(artifact.name + ".sha256").write_text(
        f"{digest}  {artifact.name}\n", encoding="utf-8",
    )
    monkeypatch.setattr(verify, "ROOT", tmp_path)
    monkeypatch.setattr(sys, "argv", ["verify.py", "windows", "--directory", str(tmp_path)])

    verify.main()


@pytest.mark.parametrize("version", ["v1.2.3", "1.2", "01.2.3", "1.2.3\ntag=bad", 123, "65536.0.0"])
def test_rejects_versions_that_cannot_name_a_tag_and_windows_resource(tmp_path, version):
    with pytest.raises(ValueError, match="version"):
        load_release(write_changelog(tmp_path, version=version))


@pytest.mark.parametrize("changes", [{"markdown": " \n"}, {"markdown": []}, {"notes": "typo"}])
def test_rejects_empty_notes_and_unknown_fields(tmp_path, changes):
    with pytest.raises(ValueError):
        load_release(write_changelog(tmp_path, **changes))


def test_emits_authored_markdown_without_evaluating_or_rewriting_it(tmp_path):
    markdown = "## Alterações\n\n- `$(touch never)` e `${{ secrets.EXAMPLE }}`.\n\n::error::texto\n"
    release = load_release(write_changelog(tmp_path, markdown=markdown))
    output = tmp_path / "generated"
    write_metadata(release, output)
    assert (output / "notes.md").read_text(encoding="utf-8") == markdown
    assert json.loads((output / "CHANGELOGS.json").read_text(encoding="utf-8")) == {
        "version": "2.3.4", "markdown": markdown,
    }
    assert not (tmp_path / "never").exists()


@pytest.fixture
def build_source(tmp_path):
    for name in ("src/kore_common.py", "packaging/windows/version_info.txt"):
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target)
    return tmp_path


def test_prepares_both_platform_versions_without_importing_application(build_source):
    common = build_source / "src/kore_common.py"
    common.write_text('raise AssertionError("must not import")\nVERSION = "1.0.15"\n', encoding="utf-8")
    release = load_release(write_changelog(build_source))
    prepare_build(build_source, release)
    assert 'VERSION = "2.3.4"' in common.read_text(encoding="utf-8")
    resource = (build_source / "packaging/windows/version_info.txt").read_text(encoding="utf-8")
    assert "filevers=(2, 3, 4, 0)" in resource
    assert "prodvers=(2, 3, 4, 0)" in resource
    assert "u'FileVersion', u'2.3.4.0'" in resource
    assert "u'ProductVersion', u'2.3.4.0'" in resource
    prepare_build(build_source, release)
    assert (build_source / "packaging/windows/version_info.txt").read_text(encoding="utf-8") == resource


def test_invalid_resource_does_not_partially_change_source(build_source):
    release = load_release(write_changelog(build_source))
    common = build_source / "src/kore_common.py"
    before = common.read_bytes()
    (build_source / "packaging/windows/version_info.txt").write_text("broken", encoding="utf-8")
    with pytest.raises(ValueError):
        prepare_build(build_source, release)
    assert common.read_bytes() == before


def test_rejects_corrupted_or_misnamed_artifacts(tmp_path):
    artifact = tmp_path / "KoreSetup-2.3.4-x64.exe"
    artifact.write_bytes(b"MZtest")
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    checksum = artifact.with_name(artifact.name + ".sha256")
    checksum.write_text(f"{digest}  {artifact.name}\n", encoding="utf-8")
    verify_checksum(artifact, b"MZ")
    artifact.write_bytes(b"MZtampered")
    with pytest.raises(ValueError, match="SHA-256"):
        verify_checksum(artifact, b"MZ")
    artifact.write_bytes(b"MZtest")
    checksum.write_text(f"{digest}  Other.exe\n", encoding="utf-8")
    with pytest.raises(ValueError):
        verify_checksum(artifact, b"MZ")


@pytest.mark.parametrize("changes", [{"ok": False}, {"ok": 1}, {"version": "2.3.3"}, {"frozen": False}])
def test_requires_successful_json_diagnostic_of_the_expected_binary(changes):
    report = {"ok": True, "version": "2.3.4", "frozen": True, "usque_verified": True}
    verify_diagnostic("runtime output\n" + json.dumps(report), "2.3.4")
    report.update(changes)
    with pytest.raises(ValueError):
        verify_diagnostic("runtime output\n" + json.dumps(report), "2.3.4")
