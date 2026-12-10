"""Contratos do bridge genérico de providers (qualquer ID, vários ao mesmo tempo)."""
from __future__ import annotations

import json
from http.server import ThreadingHTTPServer
from pathlib import Path
import sys
import threading
import urllib.request

import pytest

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

import kore_providers


@pytest.fixture(autouse=True)
def _isolated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))
    monkeypatch.setattr(kore_providers.kore_common, "KORE_DIR", tmp_path / "Kore")
    monkeypatch.setattr(kore_providers.kore_common, "append_log", lambda *a, **kw: None)
    monkeypatch.setattr(kore_providers.kore_common, "is_port_open", lambda *a, **kw: False)
    return kore_providers.config_path()


def _registry() -> Path:
    return kore_providers.registry_path()


def _write_registry(data: dict) -> None:
    _registry().parent.mkdir(parents=True, exist_ok=True)
    _registry().write_text(json.dumps(data), encoding="utf-8")


def _read_config() -> dict:
    return json.loads(kore_providers.config_path().read_text(encoding="utf-8"))


def _block(base: str, key: str, models: dict) -> dict:
    return {
        "name": base,
        "package": "@ai-sdk/openai",
        "settings": {"baseURL": base, "apiKey": key},
        "models": models,
    }


def test_first_run_seeds_defaults_from_data_file(_isolated: Path) -> None:
    registry = kore_providers.load_registry()
    assert "xingchi" in registry
    assert registry["xingchi"]["settings"]["baseURL"] == "https://api.xingchiapi.com/v1"
    assert set(registry["xingchi"]["models"]) == {"gpt-6.1-sol", "gpt-6-astra"}


def test_multiple_providers_are_ensured_together(_isolated: Path) -> None:
    _write_registry({
        "alpha": _block("https://alpha.test/v1", "sk-alpha", {"a-1": {"name": "A1"}}),
        "beta": _block("https://beta.test/v1", "sk-beta", {"b-1": {"name": "B1"}}),
    })

    result = kore_providers.ensure_all()
    providers = _read_config()["providers"]

    assert {item["id"] for item in result["providers"]} == {"alpha", "beta"}
    assert providers["alpha"]["settings"]["apiKey"] == "sk-alpha"
    assert providers["beta"]["settings"]["apiKey"] == "sk-beta"


def test_existing_provider_is_never_overwritten(_isolated: Path) -> None:
    _write_registry({"alpha": _block("https://alpha.test/v1", "sk-padrao", {})})
    kore_providers.ensure_all()
    _isolated.parent.mkdir(parents=True, exist_ok=True)
    data = _read_config()
    data["providers"]["alpha"]["settings"]["apiKey"] = "sk-user"
    _isolated.write_text(json.dumps(data), encoding="utf-8")

    kore_providers.ensure_all()

    assert _read_config()["providers"]["alpha"]["settings"]["apiKey"] == "sk-user"
    assert kore_providers.status()["providers"][0]["key_mode"] == "custom"


def test_clear_and_set_key_are_per_provider(_isolated: Path) -> None:
    _write_registry({
        "alpha": _block("https://alpha.test/v1", "sk-alpha", {}),
        "beta": _block("https://beta.test/v1", "sk-beta", {}),
    })
    kore_providers.ensure_all()

    cleared = kore_providers.clear_key("alpha")
    assert cleared["key_mode"] == "empty"
    assert _read_config()["providers"]["alpha"]["settings"]["apiKey"] == ""
    assert _read_config()["providers"]["beta"]["settings"]["apiKey"] == "sk-beta"

    assert kore_providers.ensure_all()["providers"][0]["key_mode"] == "empty"
    assert kore_providers.set_key("alpha", "sk-minha")["key_mode"] == "custom"
    assert _read_config()["providers"]["alpha"]["settings"]["apiKey"] == "sk-minha"


def test_env_key_applies_only_when_injecting(_isolated: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _write_registry({"alpha": _block("https://alpha.test/v1", "sk-padrao", {})})
    monkeypatch.setenv("KORE_PROVIDER_API_KEY_ALPHA", "sk-env")
    kore_providers.ensure_all()
    assert _read_config()["providers"]["alpha"]["settings"]["apiKey"] == "sk-env"


def test_status_never_exposes_any_key(_isolated: Path) -> None:
    _write_registry({"alpha": _block("https://alpha.test/v1", "sk-super-secreta", {})})
    kore_providers.ensure_all()
    assert "sk-super-secreta" not in json.dumps(kore_providers.status())


def test_unknown_provider_is_rejected(_isolated: Path) -> None:
    assert kore_providers.clear_key("inexistente")["ok"] is False
    assert kore_providers.test_provider("inexistente")["ok"] is False


def test_provider_test_uses_endpoint_and_reports_models(
    _isolated: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _write_registry({"alpha": _block("https://alpha.test/v1", "sk-alpha", {"a-1": {}})})
    kore_providers.ensure_all()
    seen = {}

    class _Response:
        status_code = 200
        text = ""

        def json(self):
            return {"data": [{"id": "a-1"}, {"id": "a-2"}]}

    def _fake_get(url, **kwargs):
        seen.update(url=url, headers=kwargs.get("headers") or {})
        return _Response()

    monkeypatch.setattr(kore_providers.cffi_requests, "get", _fake_get)
    result = kore_providers.test_provider("alpha")

    assert result["ok"] is True
    assert result["models"] == ["a-1", "a-2"]
    assert seen["url"] == "https://alpha.test/v1/models"
    assert seen["headers"]["Authorization"] == "Bearer sk-alpha"


def test_daemon_endpoints_are_generic(_isolated: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import kore_daemon

    _write_registry({
        "alpha": _block("https://alpha.test/v1", "sk-alpha", {}),
        "beta": _block("https://beta.test/v1", "sk-beta", {}),
    })
    kore_providers.ensure_all()
    monkeypatch.setattr(kore_daemon._KoreHandler, "_origin_ok", lambda self: True)
    monkeypatch.setattr(kore_daemon._KoreHandler, "_authorized", lambda self, qs: True)
    monkeypatch.setattr(kore_providers.cffi_requests, "get", lambda url, **kw: None)
    server = ThreadingHTTPServer(("127.0.0.1", 0), kore_daemon._KoreHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"

    def post(payload):
        req = urllib.request.Request(
            base + "/api/providers",
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as response:
            return json.load(response)

    try:
        with urllib.request.urlopen(base + "/api/providers", timeout=5) as response:
            listed = json.load(response)
        assert {item["id"] for item in listed["providers"]} == {"alpha", "beta"}

        cleared = post({"action": "clear_key", "id": "beta"})
        assert cleared["key_mode"] == "empty"
        assert _read_config()["providers"]["alpha"]["settings"]["apiKey"] == "sk-alpha"

        set_key = post({"action": "set_key", "id": "beta", "key": "sk-nova"})
        assert set_key["key_mode"] == "custom"
    finally:
        server.shutdown()
        server.server_close()
