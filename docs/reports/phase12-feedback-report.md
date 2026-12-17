# Phase 12 feedback report

Review date: 2026-11-25.

## Hands-on

Check isolation on this machine. Screenshot: `phase12-01-safety.png`. The sentence says whether Docker or Podman is present. On this build machine the container runtime was not available, and the window says so.

Delete, install, migrate, network, and deploy return 400 until `confirmed` is true. Test commands stay on the allowlist, with a timeout and a CPU cap.

## Packaging

Linux AppImage and the Windows portable zip are the packages. The AppImage health check is recorded with the split files. The Windows zip was not run on Windows. `makensis` 3.09 is installed, and electron-builder started an NSIS file, then failed with `spawn wine ENOENT`. The 161,512 byte `harbor-0.2.0-windows-portable.exe` is an incomplete stub and is not a usable installer. The portable zip is the Windows package.

`docker/` remains a reserved directory.

## Findings

### P12-1 — Medium — fixed

- File: `apps/backend/src/harbor_backend/providers/engines.py`
- Line: the Ollama `generate` request
- Evidence: a live `qwen3:0.6b` call timed out at 5 seconds while the model was not already warm.
- Recommendation: wait up to 120 seconds, matching the embedding call.
- Status: fixed. `test_generate_waits_past_five_seconds` sleeps 6 seconds and still returns the completion.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Open high | 0 |
