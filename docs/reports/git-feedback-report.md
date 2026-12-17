# Git integration feedback report

Review date: 2026-11-25. Git stays optional. The sample was copied to its own repository and opened in Harbor.

## Hands-on

After saving `frontend/src/App.tsx`, Source Control listed that file, staged it, and committed “Review the sample”. The history line appeared. Screenshot: `git-01-source.png`.

## Scanners

See `docs/reports/phase2-feedback-report.md`. No Git-specific scanner finding was confirmed. The first OpenGrep hit in `git-service.ts:186` is `RegExp.exec` on a diff hunk, not a shell.

## Findings

### G1 — Medium — fixed

- File: `apps/desktop/src/main/git-service.ts`, `gitStatus` and `gitHeadFile`
- Line: the status invocation (now passes `-- .` and a prefix)
- Evidence: in a throwaway repo, `git status` run inside `samples/notes` printed `M README.md` and `?? samples/`, paths from the parent repository. `git show HEAD:app.py` from that directory failed; `git show HEAD:samples/notes/app.py` worked. Harbor would have offered the parent file and then looked up the wrong path.
- Recommendation: list only paths under the opened folder, and turn folder-relative paths back into repository paths for `git show`.
- Status: fixed. `git-service.test.ts` opens `app/` inside a parent repo, expects only `note.txt`, and reads that file from `HEAD`.

## Counts

| | |
| --- | --- |
| Findings | 1 |
| Fixed | 1 |
| Accepted | 0 |
| Open high | 0 |
