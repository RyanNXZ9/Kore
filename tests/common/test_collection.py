"""Platform suites must be excluded before pytest imports their modules."""
import os
from pathlib import Path
import subprocess
import sys

import pytest

CONFTEST = Path(__file__).resolve().parents[1] / "conftest.py"


@pytest.mark.parametrize("platform", ["linux", "win32", "darwin"])
def test_collection_never_imports_another_platform_suite(tmp_path, platform):
    tests = tmp_path / "tests"
    tests.mkdir()
    # Change only this plugin's view of the platform, keeping the real host
    # interpreter and pytest intact. Incompatible modules fail if imported.
    (tests / "conftest.py").write_text(
        CONFTEST.read_text(encoding="utf-8")
        + f"\nfrom types import SimpleNamespace\nsys = SimpleNamespace(platform={platform!r})\n",
        encoding="utf-8",
    )
    expected = {"common"}
    if platform in ("linux", "win32"):
        expected.add("linux" if platform == "linux" else "windows")
    for suite in ("common", "linux", "windows"):
        directory = tests / suite
        directory.mkdir()
        text = (
            f"def test_{suite}():\n    pass\n" if suite in expected
            else "raise RuntimeError('incompatible platform imported')\n"
        )
        (directory / f"test_{suite}.py").write_text(text, encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider", "tests"],
        cwd=tmp_path, env=os.environ | {"PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1"},
        capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    collected = {line.rsplit("::", 1)[1] for line in result.stdout.splitlines() if "::" in line}
    assert collected == {f"test_{suite}" for suite in expected}
