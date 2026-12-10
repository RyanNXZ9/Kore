"""Check a changelog review branch without changing the repository."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess


def git(root: Path, *arguments: str, missing_ok: bool = False) -> str:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments], capture_output=True, text=True,
        encoding="utf-8", errors="replace", check=False,
    )
    if result.returncode and not (missing_ok and result.returncode == 1):
        raise ValueError(result.stderr.strip() or "Falha ao consultar o Git")
    return result.stdout.strip()


def branch_name(ref: str, remotes: list[str]) -> str:
    prefixes = ["refs/heads/", *(f"refs/remotes/{name}/" for name in remotes)]
    for prefix in sorted(prefixes, key=len, reverse=True):
        if ref.startswith(prefix) and ref[len(prefix):] != "HEAD":
            return ref[len(prefix):]
    raise ValueError("--base deve ser uma branch completa: refs/heads/... ou refs/remotes/<remoto>/...")


def check_branch(root: Path, base: str) -> dict[str, str]:
    branch_ref = git(root, "symbolic-ref", "--quiet", "HEAD", missing_ok=True)
    if not branch_ref:
        raise ValueError("HEAD destacado: selecione uma branch de trabalho antes de gerar o changelog")

    remotes = git(root, "remote").splitlines()
    branch = branch_name(branch_ref, remotes)
    principal = branch_name(base, remotes)
    protected = {"main", "master", "trunk", principal}
    for remote in remotes:
        default = git(root, "symbolic-ref", "--quiet", f"refs/remotes/{remote}/HEAD", missing_ok=True)
        if default:
            protected.add(branch_name(default, remotes))
    if branch in protected:
        raise ValueError(f"Branch principal protegida: {branch}. Use uma branch de trabalho para gerar o changelog")

    if git(root, "rev-parse", "--is-shallow-repository") == "true":
        raise ValueError("Histórico raso: obtenha o histórico completo antes de selecionar os commits")
    head = git(root, "rev-parse", "--verify", "HEAD^{commit}")
    base_commit = git(root, "rev-parse", "--verify", "--end-of-options", f"{base}^{{commit}}")
    common = git(root, "merge-base", "--all", base_commit, head, missing_ok=True).splitlines()
    if len(common) != 1:
        raise ValueError("Não há uma base comum única; esclareça a referência e o histórico antes de continuar")
    return {"branch": branch, "head": head, "base": base, "base_commit": base_commit, "merge_base": common[0]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--base", required=True, help="referência completa da principal identificada para a release")
    args = parser.parse_args()
    try:
        result = check_branch(args.repo, args.base)
    except (ValueError, OSError) as error:
        parser.error(str(error))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
