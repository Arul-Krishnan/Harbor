# Phase 1 feedback report

Review date: 2026-11-25. Scope: the Phase 1 Harbor tree, then the fixes below, then Phase 2. Scanner output is from the tools named here. No finding was invented to fill a list.

## Validation before fixes

| Check | Result |
| --- | --- |
| `pnpm lint` / `pnpm typecheck` | Failed. `AbortSignal` is not in the contracts `ES2022` lib (`packages/contracts/src/spec/provider.ts` lines 94–95, TS2304). |
| Desktop ESLint | Passed, no findings. |
| Ruff check and format | Passed. |
| Pyright | 0 errors. |
| Vitest | 10 renderer + 11 main passed. |
| pytest | 25 passed. |
| Electron build and `e2e/smoke.spec.mjs` | Passed. |
| Packaged AppImage under Xvfb | Launched. `GET /api/v1/health` returned 200. |

## Dogfood

Playwright drove Electron against `samples/notes-api`. The welcome screen, open folder, lazy tree, watcher (`WATCH.txt` appeared), search, settings, command palette, light and dark themes, status-bar connection, and recent projects all ran. Screenshots are in `/opt/cursor/artifacts/phase1-01-welcome.png` through `phase1-07-recent.png`. After Phase 2, the same script also opens `App.tsx` in Monaco, searches for `FastAPI`, and shows the terminal (`phase2-01-terminal.png`).

## Scanners

Commands and results, unchanged except where a rule file had to be corrected so the tool would run:

- ESLint (`pnpm --filter @harbor/desktop lint`): exit 0, no findings.
- Gitleaks 8.28.0 (`gitleaks detect --redact`): 5 commits, no leaks.
- OpenGrep 2.0.0 with Harbor's own four rules (eval, `shell=True`, `child_process` shell execution, hardcoded bearer). The first run failed because a YAML pattern was unquoted (`spawn(..., { shell: true })`). After quoting it, the scan reported `no findings` on git-tracked files.
- Trivy 0.76.2 filesystem scan without dev dependencies: 0 findings. With `--include-dev-deps`: two MEDIUM hits, both `CVE-2026-118764` (`minimatch` 10.2.6 and 9.0.9) in `pnpm-lock.yaml`. Fixed version listed: 11.0.1. The packages are `app-builder-lib` and `@electron/universal`, which run at package time, not inside the IDE.

## Findings

### F1 — Medium — fixed

- File: `packages/contracts/src/spec/provider.ts` lines 94–95
- Evidence: `tsc` TS2304, `Cannot find name 'AbortSignal'`. `pnpm check` stopped on lint and typecheck.
- Recommendation: give the contracts project a lib that defines `AbortSignal`.
- Status: fixed. `packages/contracts/tsconfig.json` now includes `DOM`. Typecheck passes.

### F2 — Medium — fixed

- File: `apps/desktop/src/main/project-host.ts` (the old `resolve` helper, previously around lines 104–106)
- Evidence: `showInFolder` and `copyPath` used `resolveInside`, which does not follow symlinks. `listDirectory` already rejected a symlink whose real path left the project. A symlink inside the folder pointing at `/etc/passwd` could still be handed to the file manager.
- Recommendation: realpath the target and reject it when it leaves the root.
- Status: fixed in `resolveContained` (`apps/desktop/src/shared/contained-path.ts`). Regression: `contained-path.test.ts`. File reads use the same check.

### F3 — Medium — fixed

- File: `apps/backend/src/harbor_backend/auth.py` lines 22–26 before the change
- Evidence: `Path.write_text` created `auth.token` with the process umask, then `chmod(0o600)`. A crash in between left the token world-readable.
- Recommendation: create the file with mode `0600`.
- Status: fixed. `_write_private` uses `os.open(..., 0o600)`. Regression: `tests/test_auth.py` with umask `0`.

### F4 — Low — fixed

- File: `apps/desktop/src/main/watcher.ts` `isIgnored`
- Evidence: a path outside the root returned “do not ignore”, so a watch event that escaped the folder was not dropped at the filter.
- Recommendation: ignore paths whose relative form starts with `..`.
- Status: fixed. `shouldIgnoreWatchPath`. Regression: `watcher.test.ts`.

### F5 — Medium — accepted

- File: `pnpm-lock.yaml` (`minimatch@10.2.6`, `minimatch@9.0.9`)
- Evidence: Trivy `CVE-2026-118764`, denial of service via glob expansion. Severity MEDIUM. Parents: `app-builder-lib@26.18.0` and `@electron/universal@2.0.3`.
- Recommendation: move those packages to a minimatch release that includes the fix when electron-builder publishes one. Forcing minimatch 11 onto electron-builder 26 is an untested major bump of the packager, and the advisory lists no 9.x or 10.x fix.
- Status: accepted. The IDE process does not import minimatch. A runtime scan without dev dependencies reported zero findings.

## Counts

| | |
| --- | --- |
| Findings recorded | 5 |
| Fixed | 4 (F1–F4) |
| Accepted | 1 (F5) |
| Open High | 0 |
| Confirmed bugs left open | 0 |

Re-run after the fixes: desktop ESLint clean, contracts and desktop `tsc` clean, Ruff clean, Vitest main 21 passed, renderer 11 passed, pytest including `test_auth.py`, and both Electron e2e tests passed.
