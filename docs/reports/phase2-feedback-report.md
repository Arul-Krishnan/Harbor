# Phase 2 feedback report

Review date: 2026-11-25. The running IDE was used on a copy of `samples/notes-api`.

## Hands-on

Playwright opened the sample, loaded `frontend/src/App.tsx` in Monaco, confirmed the minimap, typed text, saw the unsaved marker, cancelled a close, saved with Ctrl+S, searched for `FastAPI`, and opened the terminal. The terminal note says Harbor does not run model-written commands. Screenshots: `phase2-02-editor.png`, `phase2-03-dirty.png`, `phase2-04-terminal.png`.

## Scanners

Same run as the other reports on this date.

- ESLint: exit 0, no findings.
- Gitleaks 8.28.0: 9 commits, no leaks.
- OpenGrep 2.0.0, first rule set: 3 warnings, all `RegExp.exec` (`git-service.ts:186`, `language-host.ts:214`, `search-service.ts:102`). They are not shell spawns. The rule was corrected to match `child_process.exec`, `execSync`, and `spawn` with `shell: true`. The second scan reported no findings.
- Trivy 0.76.2 without dev dependencies: no findings. With dev dependencies: two MEDIUM `CVE-2026-118764` hits on `minimatch` 9.0.9 and 10.2.6 in `pnpm-lock.yaml`, both from the packager. Same accepted item as Phase 1 finding F5.

## Findings

### P2-1 — Medium — fixed

- File: `apps/desktop/src/renderer/features/editor/EditorView.tsx`
- Line: the tab close control, previously a `span` inside the tab `button`
- Evidence: the close control was not a button, so the dirty-file dialog was not a reliable control. The review script now clicks `Close frontend/src/App.tsx` and sees “Save changes to frontend/src/App.tsx?”.
- Recommendation: use a real button for close.
- Status: fixed. `e2e/phase-review.spec.mjs` covers the dialog.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Accepted | 0 |
| Open high | 0 |
