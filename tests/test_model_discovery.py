"""Model discovery must leave the desktop database and concurrent callers alone."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import sqlite3
import sys
import time

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

import model_fallback
import ouc_common


@pytest.fixture
def discovery_cli(tmp_path, monkeypatch):
    if os.name == "nt":
        pytest.skip("Executable script fixture requires a Unix shebang")
    cli = tmp_path / "models-cli"
    cli.write_text(f"#!{sys.executable}\n" + '''
import os, sqlite3, time
from pathlib import Path
marker = os.environ.get("DISCOVERY_MARKER")
if marker:
    with Path(marker).open("a") as stream:
        stream.write("started\\n")
db = sqlite3.connect(os.environ["OPENCODE_DB"], timeout=0.1)
db.execute("CREATE TABLE discovery (id INTEGER)")
if marker:
    deadline = time.monotonic() + 5
    while not Path(marker + ".release").exists() and time.monotonic() < deadline:
        time.sleep(0.01)
print("opencode/big-pickle\\nopencode/example-free\\npaid/model\\nopencode/example-free")
''')
    cli.chmod(0o755)
    monkeypatch.setattr(ouc_common, "find_opencode_cli", lambda: str(cli))
    monkeypatch.setattr(model_fallback, "_DISCOVERED", {"at": 0.0, "models": []})
    return cli


def test_discovery_does_not_touch_locked_desktop_database(discovery_cli, tmp_path, monkeypatch):
    desktop = tmp_path / "desktop.db"
    monkeypatch.setenv("OPENCODE_DB", str(desktop))
    with sqlite3.connect(desktop) as connection:
        connection.execute("CREATE TABLE sessions (id INTEGER)")
        connection.execute("BEGIN EXCLUSIVE")
        assert model_fallback.discover_free_models() == ["opencode/big-pickle", "opencode/example-free"]
        assert connection.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall() == [("sessions",)]
    assert os.environ["OPENCODE_DB"] == str(desktop)


def test_concurrent_discovery_returns_cache_without_spawning_another_cli(discovery_cli, tmp_path, monkeypatch):
    marker = tmp_path / "started"
    monkeypatch.setenv("DISCOVERY_MARKER", str(marker))
    # Before the fix, the child uses this persistent database. A second child
    # fails CREATE TABLE, making the duplicate invocation observable.
    monkeypatch.setenv("OPENCODE_DB", str(tmp_path / "discovery.db"))
    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(model_fallback.discover_free_models)
        try:
            deadline = time.monotonic() + 3
            while not marker.exists() and time.monotonic() < deadline:
                time.sleep(0.01)
            assert marker.exists(), "First discovery process did not start"
            second = executor.submit(model_fallback.discover_free_models)
            assert second.result(timeout=1) == []
            assert marker.read_text().splitlines() == ["started"]
        finally:
            Path(str(marker) + ".release").touch()
        assert first.result(timeout=3) == ["opencode/big-pickle", "opencode/example-free"]
    assert model_fallback.discover_free_models() == first.result()
