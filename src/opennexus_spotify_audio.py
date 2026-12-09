"""Per-app Windows audio sessions for Spotify/Spicetify and SoundCloud; never changes device master volume."""
from __future__ import annotations

import ctypes as ct
import os
import uuid

import psutil

_APP_PROCESS_HINTS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ('spotify', ('spotify.exe',)),
    ('spicetify', ('spotify.exe',)),
    ('soundcloud', ('soundcloud.exe', 'soundcloud desktop.exe', 'auryo.exe', 'soundnode.exe')),
    ('msedge', ('msedge.exe',)),
    ('chrome', ('chrome.exe',)),
    ('brave', ('brave.exe',)),
    ('firefox', ('firefox.exe',)),
    ('opera', ('opera.exe',)),
    ('vivaldi', ('vivaldi.exe',)),
    ('zen', ('zen.exe',)),
    ('arc', ('arc.exe',)),
)


def process_names_for_app(app_id: str = '', source: str = 'spotify') -> tuple[str, ...]:
    low = (app_id or '').casefold()
    for token, names in _APP_PROCESS_HINTS:
        if token in low:
            return names
    if (source or '').casefold() == 'soundcloud':
        return ('soundcloud.exe', 'soundcloud desktop.exe', 'chrome.exe', 'msedge.exe', 'brave.exe', 'firefox.exe', 'opera.exe', 'vivaldi.exe')
    return ('spotify.exe',)


class Guid(ct.Structure):
    _fields_ = [('data1', ct.c_uint32), ('data2', ct.c_uint16),
                ('data3', ct.c_uint16), ('data4', ct.c_ubyte * 8)]

    def __init__(self, value):
        super().__init__()
        ct.memmove(ct.byref(self), uuid.UUID(value).bytes_le, 16)


def _call(pointer, slot, signature, *args):
    address = ct.cast(pointer, ct.POINTER(ct.POINTER(ct.c_void_p))).contents[slot]
    method = ct.WINFUNCTYPE(ct.c_long, ct.c_void_p, *signature)(address)
    code = method(pointer, *args)
    if code < 0:
        raise OSError(f'Windows Audio: HRESULT {code & 0xffffffff:08x}')


def _query(pointer, iid, references):
    result = ct.c_void_p()
    identifier = Guid(iid)
    _call(pointer, 0, (ct.POINTER(Guid), ct.POINTER(ct.c_void_p)), ct.byref(identifier), ct.byref(result))
    references.append(result)
    return result


def media_audio(volume: float | None = None, muted: bool | None = None,
                app_names: tuple[str, ...] | list[str] | None = None) -> dict:
    if os.name != 'nt':
        return {'can_volume': False, 'volume': 0, 'muted': False}
    wanted = {name.casefold() for name in (app_names or ('spotify.exe',)) if name}
    targets = {process.info['pid'] for process in psutil.process_iter(['pid', 'name'])
               if (process.info['name'] or '').casefold() in wanted}
    if not targets:
        return {'can_volume': False, 'volume': 0, 'muted': False}
    ole = ct.WinDLL('ole32')
    ole.CoInitializeEx.argtypes = [ct.c_void_p, ct.c_uint32]
    ole.CoInitializeEx.restype = ct.c_long
    initialized = ole.CoInitializeEx(None, 0)
    if initialized < 0 and (initialized & 0xffffffff) != 0x80010106:
        raise OSError('Não foi possível acessar o áudio do Windows.')
    references = []
    try:
        enumerator = ct.c_void_p()
        clsid = Guid('BCDE0395-E52F-467C-8E3D-C4579291692E')
        iid = Guid('A95664D2-9614-4F35-A746-DE8DB63617E6')
        ole.CoCreateInstance.argtypes = [ct.POINTER(Guid), ct.c_void_p, ct.c_uint32,
                                        ct.POINTER(Guid), ct.POINTER(ct.c_void_p)]
        ole.CoCreateInstance.restype = ct.c_long
        if ole.CoCreateInstance(ct.byref(clsid), None, 23, ct.byref(iid), ct.byref(enumerator)) < 0:
            raise OSError('Não foi possível enumerar as saídas de áudio.')
        references.append(enumerator)
        devices = ct.c_void_p()
        _call(enumerator, 3, (ct.c_int, ct.c_uint32, ct.POINTER(ct.c_void_p)), 0, 1, ct.byref(devices))
        references.append(devices)
        count = ct.c_uint()
        _call(devices, 3, (ct.POINTER(ct.c_uint),), ct.byref(count))
        levels = []
        for index in range(min(count.value, 32)):
            device = ct.c_void_p()
            _call(devices, 4, (ct.c_uint, ct.POINTER(ct.c_void_p)), index, ct.byref(device))
            references.append(device)
            manager = ct.c_void_p()
            identifier = Guid('77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F')
            try:
                _call(device, 3, (ct.POINTER(Guid), ct.c_uint32, ct.c_void_p, ct.POINTER(ct.c_void_p)),
                      ct.byref(identifier), 23, None, ct.byref(manager))
                references.append(manager)
                sessions = ct.c_void_p()
                _call(manager, 5, (ct.POINTER(ct.c_void_p),), ct.byref(sessions))
                references.append(sessions)
                total = ct.c_int()
                _call(sessions, 3, (ct.POINTER(ct.c_int),), ct.byref(total))
                for slot in range(min(total.value, 256)):
                    control = ct.c_void_p()
                    _call(sessions, 4, (ct.c_int, ct.POINTER(ct.c_void_p)), slot, ct.byref(control))
                    references.append(control)
                    control2 = _query(control, 'BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D', references)
                    pid = ct.c_uint32()
                    _call(control2, 14, (ct.POINTER(ct.c_uint32),), ct.byref(pid))
                    if pid.value not in targets:
                        continue
                    audio = _query(control, '87CE5498-68D6-44E5-9215-6DA47EF883D8', references)
                    if volume is not None:
                        _call(audio, 3, (ct.c_float, ct.c_void_p), volume / 100, None)
                    if muted is not None:
                        _call(audio, 5, (ct.c_int, ct.c_void_p), int(muted), None)
                    level, mute = ct.c_float(), ct.c_int()
                    _call(audio, 4, (ct.POINTER(ct.c_float),), ct.byref(level))
                    _call(audio, 6, (ct.POINTER(ct.c_int),), ct.byref(mute))
                    levels.append((level.value, bool(mute.value)))
            except OSError:
                continue  # A device can disappear while the Windows mixer is being enumerated.
        return {'can_volume': bool(levels), 'volume': round(levels[0][0] * 100) if levels else 0,
                'muted': all(mute for _, mute in levels) if levels else False}
    finally:
        for pointer in reversed(references):
            address = ct.cast(pointer, ct.POINTER(ct.POINTER(ct.c_void_p))).contents[2]
            ct.WINFUNCTYPE(ct.c_ulong, ct.c_void_p)(address)(pointer)
        if initialized >= 0:
            ole.CoUninitialize()


def spotify_audio(volume: float | None = None, muted: bool | None = None) -> dict:
    return media_audio(volume=volume, muted=muted, app_names=('spotify.exe',))
