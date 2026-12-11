"""Avoid importing tests for a different operating system during collection."""
from pathlib import Path
import sys

TESTS = Path(__file__).resolve().parent


def pytest_ignore_collect(collection_path: Path) -> bool | None:
    if collection_path.is_relative_to(TESTS / "linux") and sys.platform != "linux":
        return True
    if collection_path.is_relative_to(TESTS / "windows") and sys.platform != "win32":
        return True
    return None
