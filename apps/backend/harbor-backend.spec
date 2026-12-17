# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for the Linux Harbor API. Windows builds use the setup script."""

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

datas = collect_data_files("harbor_backend") + collect_data_files("langgraph")
hidden = (
    collect_submodules("harbor_backend")
    + collect_submodules("uvicorn")
    + collect_submodules("langgraph")
)

a = Analysis(
    ["harbor_backend_entry.py"],
    pathex=["src"],
    binaries=[],
    datas=datas,
    hiddenimports=hidden
    + [
        "aiosqlite",
        "pydantic",
        "pydantic_settings",
        "multipart",
        "httptools",
        "websockets",
        "watchfiles",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="harbor-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="harbor-backend",
)
