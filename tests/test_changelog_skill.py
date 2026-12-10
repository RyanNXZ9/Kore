"""The changelog skill must reject primary branches using real Git metadata."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / ".agents/skills/kore-changelog/scripts/check_branch.py"
SPEC = importlib.util.spec_from_file_location("changelog_branch_guard", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)


def git(root: Path, *arguments: str) -> str:
    return subprocess.run(
        ["git", "-C", str(root), "-c", "user.name=Skill Test", "-c", "user.email=skill@example.invalid",
         "-c", "commit.gpgsign=false", "-c", f"core.hooksPath={root / 'no-hooks'}", *arguments],
        check=True, capture_output=True, text=True, encoding="utf-8",
    ).stdout.strip()


@pytest.fixture
def repository(tmp_path):
    git(tmp_path, "init", "--initial-branch=main")
    (tmp_path / "example.txt").write_text("base\n", encoding="utf-8")
    git(tmp_path, "add", "example.txt")
    git(tmp_path, "commit", "-m", "Initial version")
    return tmp_path


@pytest.mark.parametrize("branch", ["main", "master", "trunk"])
def test_rejects_common_primary_names(repository, branch):
    if branch != "main":
        git(repository, "switch", "-c", branch)
    with pytest.raises(ValueError, match="principal protegida"):
        guard.check_branch(repository, "refs/heads/main")


def test_rejects_explicit_primary_with_a_custom_name(repository):
    git(repository, "switch", "-c", "production/stable")
    with pytest.raises(ValueError, match="principal protegida"):
        guard.check_branch(repository, "refs/heads/production/stable")


def test_remote_default_is_protected_even_with_another_selected_base(repository):
    git(repository, "remote", "add", "fork", str(repository))
    git(repository, "update-ref", "refs/remotes/fork/production/stable", "HEAD")
    git(repository, "symbolic-ref", "refs/remotes/fork/HEAD", "refs/remotes/fork/production/stable")
    git(repository, "switch", "-c", "production/stable")
    with pytest.raises(ValueError, match="principal protegida"):
        guard.check_branch(repository, "refs/heads/main")


def test_feature_returns_fixed_commits_without_changing_the_repository(repository):
    base = git(repository, "rev-parse", "HEAD")
    git(repository, "switch", "-c", "feature/changelog")
    git(repository, "commit", "--allow-empty", "-m", "Change on feature")
    (repository / "example.txt").write_text("uncommitted user work\n", encoding="utf-8")
    before = git(repository, "status", "--porcelain=v1")

    report = guard.check_branch(repository, "refs/heads/main")

    assert report == {
        "branch": "feature/changelog", "head": git(repository, "rev-parse", "HEAD"),
        "base": "refs/heads/main", "base_commit": base, "merge_base": base,
    }
    assert git(repository, "status", "--porcelain=v1") == before
    assert (repository / "example.txt").read_text(encoding="utf-8") == "uncommitted user work\n"


def test_rejects_detached_head(repository):
    git(repository, "switch", "--detach")
    with pytest.raises(ValueError, match="HEAD destacado"):
        guard.check_branch(repository, "refs/heads/main")


def test_rejects_shallow_history(repository, tmp_path_factory):
    clone = tmp_path_factory.mktemp("changelog-shallow") / "clone"
    git(repository, "clone", "--depth=1", repository.as_uri(), str(clone))
    git(clone, "switch", "-c", "feature/changelog")
    with pytest.raises(ValueError, match="Histórico raso"):
        guard.check_branch(clone, "refs/heads/main")


def test_rejects_unrelated_history(repository):
    git(repository, "switch", "--orphan", "feature/unrelated")
    git(repository, "commit", "--allow-empty", "-m", "Unrelated root")
    with pytest.raises(ValueError, match="base comum única"):
        guard.check_branch(repository, "refs/heads/main")


def test_requires_a_full_branch_ref(repository):
    git(repository, "switch", "-c", "feature/changelog")
    with pytest.raises(ValueError, match="branch completa"):
        guard.check_branch(repository, "main")
