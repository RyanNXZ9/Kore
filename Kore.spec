# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).resolve()
SRC = ROOT / 'src'

datas = []
for asset_name in ('usque.exe', 'usque.sha256'):
    asset_path = ROOT / 'assets' / asset_name
    if asset_path.is_file():
        datas.append((str(asset_path), 'assets'))
binaries = []
hiddenimports = [p.stem for p in sorted(SRC.glob('*.py'))]

for pkg in ('curl_cffi',):
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception:
        try:
            hiddenimports += collect_submodules(pkg)
        except Exception:
            pass

a = Analysis(
    [str(SRC / 'kore_setup.py')],
    pathex=[str(SRC)],
    binaries=binaries,
    datas=datas,
    hiddenimports=sorted(set(hiddenimports)),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['pytest', 'unittest', 'webview', 'pythonnet', 'clr_loader', 'numpy', 'pandas', 'PIL', 'tkinter', '_tkinter'],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='KoreSetup',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    uac_admin=False,
    icon=str(ROOT / 'app.ico'),
    version=str(ROOT / 'version_info.txt'),
)
