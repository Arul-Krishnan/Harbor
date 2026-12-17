# Troubleshooting

## "fetch failed" / "The local service is not reachable"

### Root cause (0.4.0 installer)

The 0.4.0 Windows installer bundled the bare system Python (`windows-python/python.exe`) without installing Harbor's Python dependencies (`uvicorn`, `fastapi`, `langgraph`, etc.) into it. When the app started, Python exited immediately with:

```
ModuleNotFoundError: No module named 'uvicorn'
```

The desktop app showed "fetch failed" because the backend never wrote `auth.token`, so every HTTP request failed before it could even reach the service.

### Fix (0.5.0 installer)

`scripts/package-win.mjs` now runs `pip install -e backend-src` against the bundled Python before electron-builder packages it. The bundled Python ships with all dependencies pre-installed. No first-run setup is needed.

### Verify the fix

After installing `harbor-0.5.0-windows-setup.exe`:

1. Launch Harbor from the Start menu.
2. The status bar should show "Connecting…" for a few seconds, then "Connected".
3. Open a folder. The backend health endpoint should return 200:

```
curl -H "Authorization: Bearer <token>" http://127.0.0.1:8765/api/v1/health
```

The token is in `%USERPROFILE%\.harbor\auth.token`.

### If the service is still offline after 0.5.0

**Check the log:**

```
%APPDATA%\Harbor\logs\desktop.log
```

**Common causes:**

| Symptom in log | Cause | Fix |
|---|---|---|
| `ModuleNotFoundError: No module named 'uvicorn'` | Old installer or corrupted install | Reinstall `harbor-0.5.0-windows-setup.exe` |
| `Address already in use` | Port 8765 is taken by another process | `netstat -ano \| findstr 8765`, kill the process, or set `HARBOR_PORT` |
| `Local API exited with code 1` immediately | Python crash — see full traceback above it | Check the log for the traceback |
| `Waiting for the local service to start (no auth token yet)` | Backend is still starting (normal for 3–40 s) | Wait; the status bar will update |
| `Local API exited with code null` | Process was killed (normal on app close) | Not an error |

**Restart the service** without restarting the app: click "↺ Restart" in the status bar (visible when disconnected), or use the "↺ Restart" button in the offline banner.

**View logs** without leaving the app: click "View logs" in the status bar or offline banner. This opens `%APPDATA%\Harbor\logs` in Explorer.

### Manual backend start (dev mode)

```cmd
cd d:\ide\source\harbor-source.0.4.0
apps\backend\.venv\Scripts\python.exe -m harbor_backend
```

Then open Harbor. It will connect to the already-running backend.

### Port conflict

```cmd
netstat -ano | findstr :8765
```

If something else is on 8765, set `HARBOR_PORT=8766` in your environment before launching Harbor.

## Chat returns 400 "No local model is selected"

The backend's `HARBOR_PROVIDER` is `none` by default. Set it to `ollama` and ensure Ollama is running:

```cmd
set HARBOR_PROVIDER=ollama
set HARBOR_ENGINE_URL=http://127.0.0.1:11434
```

Or use `HARBOR_PROVIDER=fake` for testing without a model.

## Ollama not detected

1. Install Ollama from https://ollama.com/download.
2. Start it: `ollama serve` (or it starts automatically on Windows).
3. Pull a model: `ollama pull qwen2.5-coder:7b`.
4. In Harbor, open the Models tab and click "Test connection".

## Language servers not working

Language servers (`typescript-language-server`, `pyright`, `vscode-langservers-extracted`) are bundled in the app's `node_modules` inside the asar. They are unpacked to `app.asar.unpacked` on install. If they fail, check `%APPDATA%\Harbor\logs\desktop.log` for LSP errors.

## Windows Defender / antivirus blocking the backend

The bundled `python.exe` and `uvicorn.exe` may be flagged on first run. Add an exclusion for `%LOCALAPPDATA%\Programs\harbor\resources\windows-python\` in Windows Security.

## Build from source on Windows

See `README.md` → "Build on Windows" for the exact Command Prompt steps.
