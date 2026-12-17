# Phase 3 feedback report

Review date: 2026-11-25. Model download, pause, resume, checksum, and assignment are covered by pytest against a local file server. The IDE was used on the notes sample for the settings surface.

## Hands-on

Settings filters the catalog. Typing “coder” leaves “Qwen2.5-Coder 7B Instruct” visible. The screen says no download is in progress because the catalog has not published a weight file, and that a download is a network step. Screenshot: `phase3-01-models.png`.

## Scanners

See `docs/reports/phase2-feedback-report.md`. Trivy’s two MEDIUM `minimatch` findings remain the accepted packager issue from Phase 1. They are not in the download path.

## Findings

### P3-1 — Medium — fixed

- File: `apps/desktop/src/renderer/features/settings/SettingsView.tsx`
- Line: the models section, before `RuntimeAndDownloads`
- Evidence: pause, resume, and job state existed only on `GET /api/v1/models/downloads`. The window never requested that route, so a published artifact could not be watched or paused from the IDE.
- Recommendation: show the job list and its network label in Settings.
- Status: fixed. The review sees “No download is in progress” from that request. Download behavior itself is covered by `tests/test_downloads.py`.

### P3-2 — Low — accepted

- File: `apps/backend/src/harbor_backend/catalog/default_models.json`
- Line: model records, which have no `artifacts` array
- Evidence: the curated file lists licenses and sizes, not weight URLs or checksums. The IDE correctly refuses to invent a download.
- Recommendation: add an artifact URL and SHA-256 to the catalog data when a file is published. Do not hardcode one in Python.
- Status: accepted. This is missing catalog data, not a broken downloader.

## Counts

| | |
| --- | --- |
| Findings | 2 |
| Fixed | 1 |
| Accepted | 1 |
| Open high | 0 |
