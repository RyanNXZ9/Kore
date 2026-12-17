"""Contratos do AGENTS.md padrão do Kore: semear, atualizar e limpar o bloco global."""
from __future__ import annotations

from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_agents
import kore_common

USER_TEXT = "# Meu AGENTS.md\n\n- regra do usuário\n"
BODY_V1 = "<!-- persona v1 -->\nregra um\n"
BODY_V2 = "<!-- persona v2 -->\nregra dois com \\g e \\1 no corpo\n"


@pytest.fixture()
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict[str, Path]:
    agents_md = tmp_path / "config" / "opencode" / "AGENTS.md"
    template = tmp_path / "assets" / "kore-AGENTS.md"
    template.parent.mkdir(parents=True)
    template.write_text(BODY_V1, encoding="utf-8")
    monkeypatch.setenv("KORE_AGENTS_PATH", str(agents_md))
    monkeypatch.setattr(kore_common, "KORE_DIR", tmp_path / "Kore")
    monkeypatch.setattr(kore_common, "append_log", lambda *a, **kw: None)
    monkeypatch.setattr(kore_common, "load_settings", lambda: {"seed_agents_md": True})
    monkeypatch.setattr(kore_agents, "template_path", lambda: template)
    return {"agents": agents_md, "template": template, "root": tmp_path}


def _backups(env: dict[str, Path]) -> list[Path]:
    folder = env["root"] / "Kore" / "backups" / "agents"
    return sorted(folder.glob("*-AGENTS.md")) if folder.is_dir() else []


def test_creates_file_with_block_when_absent(env: dict[str, Path]) -> None:
    res = kore_agents.ensure()

    assert res["ok"] is True and res["changed"] is True
    text = env["agents"].read_text(encoding="utf-8")
    assert text.startswith(kore_agents.BEGIN)
    assert text.rstrip().endswith(kore_agents.END)
    assert BODY_V1.strip() in text
    assert res["hash"] == kore_agents._digest(BODY_V1.strip())
    assert _backups(env) == []


def test_appends_block_and_keeps_user_content(env: dict[str, Path]) -> None:
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")

    res = kore_agents.ensure()

    assert res["ok"] is True and res["changed"] is True
    text = env["agents"].read_text(encoding="utf-8")
    assert text.startswith(USER_TEXT.rstrip())
    assert kore_agents.BEGIN in text
    assert len(_backups(env)) == 1
    assert _backups(env)[0].read_text(encoding="utf-8") == USER_TEXT


def test_second_call_is_a_noop(env: dict[str, Path]) -> None:
    first = kore_agents.ensure()
    before = env["agents"].read_text(encoding="utf-8")

    second = kore_agents.ensure()

    assert first["changed"] is True
    assert second["ok"] is True and second["changed"] is False
    assert env["agents"].read_text(encoding="utf-8") == before
    assert len(_backups(env)) == 0


def test_force_rewrites_block_once(env: dict[str, Path]) -> None:
    kore_agents.ensure()
    kore_agents.ensure()

    res = kore_agents.ensure(force=True)

    text = env["agents"].read_text(encoding="utf-8")
    assert res["changed"] is True
    assert text.count(kore_agents.BEGIN) == 1
    assert text.count(kore_agents.END) == 1


def test_template_change_replaces_block_without_duplicating(env: dict[str, Path]) -> None:
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")
    kore_agents.ensure()

    env["template"].write_text(BODY_V2, encoding="utf-8")
    res = kore_agents.ensure()

    text = env["agents"].read_text(encoding="utf-8")
    assert res["changed"] is True
    assert text.count(kore_agents.BEGIN) == 1
    assert BODY_V1.strip() not in text
    assert "regra dois" in text
    assert text.startswith(USER_TEXT.rstrip())


def test_status_reports_up_to_date(env: dict[str, Path]) -> None:
    kore_agents.ensure()

    res = kore_agents.status()

    assert res["ok"] is True and res["exists"] is True
    assert res["up_to_date"] is True
    assert res["active"]["hash"] == res["template_hash"]


def test_clear_removes_only_the_block(env: dict[str, Path]) -> None:
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")
    kore_agents.ensure()

    res = kore_agents.clear()

    text = env["agents"].read_text(encoding="utf-8")
    assert res["ok"] is True
    assert kore_agents.BEGIN not in text and kore_agents.END not in text
    assert text.strip() == USER_TEXT.strip()
    assert len(_backups(env)) == 2


def test_clear_empties_file_when_only_block_existed(env: dict[str, Path]) -> None:
    kore_agents.ensure()

    res = kore_agents.clear()

    assert res["ok"] is True
    assert env["agents"].read_text(encoding="utf-8") == ""


def test_clear_without_block_fails(env: dict[str, Path]) -> None:
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")

    res = kore_agents.clear()

    assert res["ok"] is False
    assert "Nenhum bloco" in res["error"]
    assert env["agents"].read_text(encoding="utf-8") == USER_TEXT


def test_disabled_setting_writes_nothing(env: dict[str, Path], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_common, "load_settings", lambda: {"seed_agents_md": False})

    res = kore_agents.ensure()

    assert res["ok"] is True and "skipped" in res
    assert env["agents"].exists() is False
    assert kore_agents.status()["enabled"] is False


def test_missing_template_is_reported(env: dict[str, Path], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_agents, "template_path", lambda: None)

    res = kore_agents.ensure()

    assert res["ok"] is False
    assert "Template" in res["error"]
    assert env["agents"].exists() is False


def test_oversized_file_is_rejected(env: dict[str, Path], monkeypatch: pytest.MonkeyPatch) -> None:
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")
    monkeypatch.setattr(kore_agents, "MAX_FILE", 8)

    res = kore_agents.ensure()

    assert res["ok"] is False
    assert "8 MB" in res["error"]
    assert env["agents"].read_text(encoding="utf-8") == USER_TEXT


def test_backups_are_capped(env: dict[str, Path], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(kore_agents, "KEEP_BACKUPS", 2)
    env["agents"].parent.mkdir(parents=True)
    env["agents"].write_text(USER_TEXT, encoding="utf-8")

    for _ in range(5):
        assert kore_agents.ensure(force=True)["ok"] is True

    assert len(_backups(env)) == 2


def test_shipped_template_is_present_and_large() -> None:
    path = kore_agents.template_path()

    assert path is not None and path.is_file()
    body = path.read_text(encoding="utf-8")
    assert len(body.encode("utf-8")) > 20_000
    assert "<!-- Kore:agents:start -->" not in body
