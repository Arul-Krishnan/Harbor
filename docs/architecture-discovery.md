# Architecture Discovery

Verified from source at `D:\ide\source\harbor-source.0.4.0`, December 2026.

## Process layout

```
harbor.exe (Electron main)
├── apps/desktop/src/main/index.ts        — app bootstrap, IPC handlers, menu
├── apps/desktop/src/main/backend-launch.ts — spawn/restart the Python backend
├── apps/desktop/src/main/backend-proxy.ts  — WebSocket + HTTP bridge to backend
├── apps/desktop/src/preload/index.ts     — contextBridge → window.harbor API
└── renderer (Chromium)
    └── apps/desktop/src/renderer/        — React + Vite + Tailwind UI

Python backend (separate process)
└── apps/backend/src/harbor_backend/      — FastAPI + LangGraph + SQLite
    ├── main.py / __main__.py             — uvicorn entrypoint
    ├── app.py                            — FastAPI factory, lifespan, routers
    ├── api.py                            — /health, /meta, /projects, /events WS
    ├── auth.py                           — loopback token (auth.token file)
    └── db.py                             — aiosqlite, WAL, migrations v1–v8
```

**Startup sequence (packaged app):**
1. `harbor.exe` starts; `backend-launch.ts` spawns `windows-python/python.exe -m harbor_backend`.
2. Python writes `~/.harbor/auth.token` (mode 0600).
3. `BackendProxy` polls for the token file, then opens a WebSocket to `/api/v1/events`.
4. On `hello` frame the renderer shows "Connected".

**Startup timing gap:** Python takes 3–40 s to start (cold import of uvicorn, fastapi, langgraph). The proxy retries with exponential backoff (500 ms → 15 s max). The status bar shows "Connecting…" during this window.

## Editor

Monaco Editor (`monaco-editor ^0.58.0`) embedded in the renderer via `electron-vite`. Workers are loaded from `out/renderer/assets/*.worker-*.js` (Vite worker build). The main editor instance is accessed through `editor-handle.ts` (`activeEditor()`). Language servers run in the main process via `language-host.ts` (TypeScript, JSON, HTML, CSS via `typescript-language-server` and `vscode-langservers-extracted`; Python via `pyright`).

## Existing model and provider code

### Local engines (`apps/backend/src/harbor_backend/providers/`)
- `engines.py` — `OllamaEngine` (Ollama REST API), `LlamaCppEngine` (llama.cpp `/completion`), `EngineSession` (one model loaded at a time), `strip_think` (removes `<think>` blocks).
- `guard.py` — `assert_loopback`: rejects non-loopback URLs unless `HARBOR_ALLOW_REMOTE=1`.
- `http.py` — `request_json`: synchronous urllib wrapper used by engines.
- `json_text.py` — `parse_model_json`: extracts JSON from model output.

### Cloud models (`apps/desktop/src/`)
- `shared/cloud-catalog.ts` — static list of free Apache-2.0 models on Groq, OpenRouter, SambaNova. `chatCompletionRequest` builds the fetch payload.
- `main/cloud-client.ts` — `completeCloud`: fetches from the provider URL in the main process (bypasses CSP).
- `main/cloud-keys.ts` — `saveCloudKey` / `readCloudKey`: base64-encoded `safeStorage`-encrypted keys in `~/.harbor/cloud-keys.json`.

### Model catalog (`apps/backend/src/harbor_backend/catalog/`)
- `loader.py` — loads `default_models.json` (Ollama-tagged open-weight models).
- `policy.py` — `split_models`: filters by `model_policy` (default `osi-permissive`).
- `profile.py` — selects models by hardware tier (low/mid/high RAM).
- `routes.py` — `/api/v1/catalog/models`.

### Orchestration (`apps/backend/src/harbor_backend/orchestration/`)
- `graph.py` — `build_model(provider, engine_url, allow_remote)` returns a `LocalModel`. Supports `fake`, `ollama`, `llama.cpp`. `FakeModel` is used in tests. `Orchestrator` runs LangGraph workflows.

### Chat (`apps/backend/src/harbor_backend/chat/`)
- `routes.py` — `POST /api/v1/chat` (ask/edit/agent/review/plan), apply, revert.
- `service.py` — `start_chat`: calls `model.generate`, parses JSON, applies edits.
- `autocomplete.py` — FIM autocomplete endpoint.
- `commit.py` — AI commit message generation.

## Settings and secret storage

| What | Where | How |
|---|---|---|
| UI preferences (theme) | `~/.harbor/ui.json` | Plain JSON, written by main process |
| Editor settings | `~/.harbor/settings.json` | Plain JSON |
| Auth token | `~/.harbor/auth.token` | Mode 0600, regenerated on each start |
| Cloud API keys | `~/.harbor/cloud-keys.json` | `safeStorage.encryptString` → base64 |
| Engine URLs | `~/.harbor/engines.json` | Plain JSON |
| SQLite DB | `~/.harbor/harbor.db` | WAL mode, 8 migrations |
| Wizard state | `~/.harbor/wizard.json` | Plain JSON |

## Chat and model-picker UIs

- `apps/desktop/src/renderer/features/chat/ChatPanel.tsx` — right-side chat panel (Ctrl+Shift+L). Session tabs, history, streaming, mode picker (ask/edit/agent/plan/review), @ context.
- `apps/desktop/src/renderer/features/models/ModelsView.tsx` — sidebar Models tab. Catalog cards, Ollama pull/delete, role assignment, GPU dashboard, cloud key entry.
- `apps/desktop/src/renderer/features/models/ModelWizard.tsx` — first-run wizard.
- `apps/desktop/src/renderer/store/model-store.ts` — `useModelChoice`: per-mode model selection, persisted to `localStorage`.
- `apps/desktop/src/renderer/features/shell/StatusBar.tsx` — model picker dropdown in the status bar.

## Extension / plugin system

None exists yet. The activity bar items are hardcoded in `ActivityBar.tsx`. The command palette commands are hardcoded in `CommandProvider.tsx`. There is no plugin API.

## Files changed by Phase 0

| File | Reason |
|---|---|
| `scripts/package-win.mjs` | Install Harbor deps into bundled Python during packaging |
| `apps/desktop/src/main/backend-launch.ts` | Auto-setup, restart-with-backoff, `BackendManager` API |
| `apps/desktop/src/main/index.ts` | Use `BackendManager`, add `backend:restart` and `backend:open-logs` IPC |
| `apps/desktop/src/main/backend-proxy.ts` | Better "no token" message |
| `packages/contracts/src/phase1.ts` | Add `restartBackend` and `openBackendLogs` to `HarborApi` |
| `apps/desktop/src/preload/index.ts` | Expose new IPC calls |
| `apps/desktop/src/renderer/features/shell/StatusBar.tsx` | Restart/logs buttons, better status dot |
| `apps/desktop/src/renderer/features/shell/Workbench.tsx` | `ServiceOfflineBanner` with specific error messages |

## Files changed by Phase 0 bug fixes (this session)

| File | Reason |
|---|---|
| `apps/backend/src/harbor_backend/chat/routes.py` | Store `prompt` in the chat document so history search (`LIKE`) can find it |
| `apps/backend/src/harbor_backend/testing/sandbox.py` | Fix Windows incompatibility: `preexec_fn` and `resource` module don't exist on Windows |
| `apps/desktop/src/renderer/test/setup.ts` | Add missing `restartBackend` and `openBackendLogs` to the test mock (TS2739) |
| `apps/desktop/src/renderer/features/editor/tab-autocomplete.ts` | Replace non-existent `freeInlineCompletions` with correct `disposeInlineCompletions` (TS2561) |
| `apps/desktop/src/renderer/features/shell/CommandProvider.tsx` | Add missing `id` to the Show Source Control command (TS2741) |
| `apps/desktop/src/renderer/features/chat/ChatPanel.tsx` | Remove unused `sessionId` destructuring from `MessageBubble` (TS6133) |
| `apps/desktop/src/renderer/features/editor/EditorView.tsx` | Remove unused `session` subscription from `SecondaryPane` (TS6133) |
| `apps/desktop/src/renderer/features/shell/StatusBar.test.tsx` | Fix test to match actual rendered text "Local-first · offline-ready" |
| `apps/desktop/src/shared/log-path.ts` | Use `path.posix.join` for non-Windows paths so the test passes on Windows |
| `docs/providers.md` | New: every provider, free key links, troubleshooting |
| `docs/mcp.md` | New: MCP client setup, server gallery, config format |
