"""Native Win32 Job Object ABI and worker launch contracts."""
import ctypes
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

import win_job


def test_win_job_layout_matches_windows_x64_abi():
    assert ctypes.sizeof(ctypes.c_void_p) == 8
    assert ctypes.sizeof(win_job._JOBOBJECT_BASIC_LIMIT_INFORMATION) == 64
    assert ctypes.sizeof(win_job._IO_COUNTERS) == 48
    assert ctypes.sizeof(win_job._JOBOBJECT_EXTENDED_LIMIT_INFORMATION) == 144


def test_worker_launch_does_not_use_posix_preexec():
    assert win_job.preexec_fn() is None
