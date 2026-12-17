# Windows installer

Review date: 2026-11-26.

## What was exercised

`electron-builder` produced `harbor-0.2.0-windows-setup.exe` (NSIS, 32-bit installer stub) and `harbor-0.2.0-windows-portable.zip`. Both include `resources/windows-python/python.exe` from the official Python 3.12.8 Windows installer, with Harbor's API dependencies installed (FastAPI, LangGraph, uvicorn, and the rest). The zip does not contain the Linux `harbor-backend` binary. `setup-backend.ps1` is still in the package. A manual Python install is not required to start the API.

Wine 9 with `wine32` is installed on this machine. `wine harbor-0.2.0-windows-setup.exe /S` exits 2 and leaves the target directory empty. The installer runs `powershell.exe -C "if (Get-Command Get-CimInstance ...)"`. Wine's PowerShell stub fails that check. Replacing the stub with an executable that exits 0 still ends with status 2, so the silent install does not complete here.

`harbor.exe` from the unpacked payload starts under Wine, writes a desktop log, and records `Started local API ...\windows-python\python.exe`. Wine then reports `Unhandled exception 0x80000003` and the window does not stay up. The same bundled `python.exe -m harbor_backend` was started under Wine on port 18780. `GET /api/v1/health` returned 200 with `"status":"ok"` and `"database":"ok"`.

The Linux AppImage is `harbor-0.2.0-linux.AppImage`.

## Findings

Silent NSIS install and a lasting Electron window are not demonstrated under this Wine. The bundled Windows Python API is. No high-severity product defect was found in that API start.

## Counts

| | |
| --- | --- |
| Open high | 0 |
