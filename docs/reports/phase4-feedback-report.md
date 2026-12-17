# Phase 4 feedback report

Review date: 2026-11-25. Ollama and llama.cpp stay behind `open_engine`. Tests use a local fake engine.

## Hands-on

Settings shows the runtime line from `GET /api/v1/models/runtime`: “No engine has reported live RAM or VRAM. Catalog sizes are estimates.” No model is loaded, and the IDE is not restarted. Screenshot: `phase4-01-runtime.png`.

## Scanners

See `docs/reports/phase2-feedback-report.md`. Nothing in the provider modules was reported by ESLint, Gitleaks, the corrected OpenGrep rules, or a Trivy scan of production dependencies.

## Findings

### P4-1 — Medium — fixed

- File: `apps/desktop/src/renderer/features/settings/SettingsView.tsx`
- Line: the offline copy, before the runtime request
- Evidence: `EngineSession` could load and unload a loopback engine, but the window never asked what was loaded or whether the engine reported memory.
- Recommendation: expose the session on `GET /api/v1/models/runtime` and show that sentence in Settings.
- Status: fixed. `tests/test_downloads.py` asserts `modelId` is null and the message mentions RAM. The review reads the same sentence in the window.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Accepted | 0 |
| Open high | 0 |
