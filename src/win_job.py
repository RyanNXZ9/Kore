"""Windows Job Object helper (JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) for Kore child workers.

Binds spawned worker processes (keeper, guard) to the daemon's lifetime so terminating
the daemon automatically cleans up its children on Windows. No-op on non-Windows.
"""
from __future__ import annotations

import ctypes as ct
from ctypes import wintypes as wt
import os
import threading
from typing import Any

_JOB_OBJECT_EXTENDED_LIMIT_INFORMATION = 9
_JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
_PROCESS_SET_QUOTA = 0x0100
_PROCESS_TERMINATE = 0x0001

_LOCK = threading.Lock()
_JOB_HANDLE: int = 0


class _IO_COUNTERS(ct.Structure):
    _fields_ = [
        ("ReadOperationCount", ct.c_uint64),
        ("WriteOperationCount", ct.c_uint64),
        ("OtherOperationCount", ct.c_uint64),
        ("ReadTransferCount", ct.c_uint64),
        ("WriteTransferCount", ct.c_uint64),
        ("OtherTransferCount", ct.c_uint64),
    ]


class _JOBOBJECT_BASIC_LIMIT_INFORMATION(ct.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ct.c_int64),
        ("PerJobUserTimeLimit", ct.c_int64),
        ("LimitFlags", wt.DWORD),
        ("MinimumWorkingSetSize", ct.c_size_t),
        ("MaximumWorkingSetSize", ct.c_size_t),
        ("ActiveProcessLimit", wt.DWORD),
        ("Affinity", ct.c_size_t),
        ("PriorityClass", wt.DWORD),
        ("SchedulingClass", wt.DWORD),
    ]


class _JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ct.Structure):
    _fields_ = [
        ("BasicLimitInformation", _JOBOBJECT_BASIC_LIMIT_INFORMATION),
        ("IoInfo", _IO_COUNTERS),
        ("ProcessMemoryLimit", ct.c_size_t),
        ("JobMemoryLimit", ct.c_size_t),
        ("PeakProcessMemoryUsed", ct.c_size_t),
        ("PeakJobMemoryUsed", ct.c_size_t),
    ]


if ct.sizeof(ct.c_void_p) == 8:
    assert ct.sizeof(_JOBOBJECT_BASIC_LIMIT_INFORMATION) == 64
    assert ct.sizeof(_IO_COUNTERS) == 48
    assert ct.sizeof(_JOBOBJECT_EXTENDED_LIMIT_INFORMATION) == 144


def _kernel32():
    k32 = ct.WinDLL("kernel32", use_last_error=True)
    k32.CreateJobObjectW.argtypes = [wt.LPVOID, wt.LPCWSTR]
    k32.CreateJobObjectW.restype = wt.HANDLE
    k32.SetInformationJobObject.argtypes = [wt.HANDLE, ct.c_int, wt.LPVOID, wt.DWORD]
    k32.SetInformationJobObject.restype = wt.BOOL
    k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    k32.OpenProcess.restype = wt.HANDLE
    k32.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
    k32.AssignProcessToJobObject.restype = wt.BOOL
    k32.IsProcessInJob.argtypes = [wt.HANDLE, wt.HANDLE, ct.POINTER(wt.BOOL)]
    k32.IsProcessInJob.restype = wt.BOOL
    k32.TerminateJobObject.argtypes = [wt.HANDLE, wt.UINT]
    k32.TerminateJobObject.restype = wt.BOOL
    k32.CloseHandle.argtypes = [wt.HANDLE]
    k32.CloseHandle.restype = wt.BOOL
    return k32


def _ensure_job() -> int:
    global _JOB_HANDLE
    if os.name != "nt":
        return 0
    with _LOCK:
        if _JOB_HANDLE:
            return _JOB_HANDLE
        k32 = _kernel32()
        handle = k32.CreateJobObjectW(None, None)
        if not handle or int(handle) == 0:
            return 0
        info = _JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok = k32.SetInformationJobObject(
            handle,
            _JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
            ct.byref(info),
            ct.sizeof(info),
        )
        if not ok:
            k32.CloseHandle(handle)
            return 0
        _JOB_HANDLE = int(handle)
        return _JOB_HANDLE


def is_in_job(proc: Any) -> bool:
    """Return True if proc (Popen or PID) is currently assigned to Kore's Job Object."""
    if os.name != "nt" or proc is None or not _JOB_HANDLE:
        return False
    pid = int(proc.pid if hasattr(proc, "pid") else proc)
    if pid <= 0:
        return False
    k32 = _kernel32()
    ph = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not ph:
        return False
    try:
        res = wt.BOOL(0)
        if not k32.IsProcessInJob(ph, _JOB_HANDLE, ct.byref(res)):
            return False
        return bool(res.value)
    finally:
        k32.CloseHandle(ph)


def assign(proc: Any) -> bool:
    """Assign a subprocess.Popen (or integer PID) to Kore's kill-on-close Job Object."""
    if os.name != "nt" or proc is None:
        return False
    pid = int(proc.pid if hasattr(proc, "pid") else proc)
    if pid <= 0:
        return False
    job = _ensure_job()
    if not job:
        return False
    k32 = _kernel32()
    ph = k32.OpenProcess(_PROCESS_SET_QUOTA | _PROCESS_TERMINATE, False, pid)
    if not ph:
        return False
    try:
        return bool(k32.AssignProcessToJobObject(job, ph))
    finally:
        k32.CloseHandle(ph)


def terminate_all() -> None:
    """Terminate every worker assigned to the Job Object and close the job handle."""
    global _JOB_HANDLE
    if os.name != "nt":
        return
    with _LOCK:
        job = _JOB_HANDLE
        _JOB_HANDLE = 0
    if not job:
        return
    try:
        k32 = _kernel32()
        k32.TerminateJobObject(job, 0)
        k32.CloseHandle(job)
    except Exception:
        pass
