"""The Electron loader template is shared across platforms."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "src"))

import kore_asar


def test_loader_template_is_shared_and_substituted(monkeypatch):
    js = kore_asar.loader_js("http://127.0.0.1:41990", 'tok"en')
    assert "__KORE_BASE__" not in js
    assert "__KORE_TOKEN__" not in js
    assert '"http://127.0.0.1:41990"' in js
    assert 'tok\\"en' in js
    assert (ROOT / "src/kore_loader.js").is_file()
    assert "loader.js" in (ROOT / "kore_shim/main.js").read_text(encoding="utf-8")

    monkeypatch.setattr(kore_asar, "daemon_token", lambda create=True: "test-token")
    tag = kore_asar._loader_tag()
    assert 'id="kore-loader"' in tag
    assert "test-token" in tag
