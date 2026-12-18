# Git and Release Rules

## Branch Hygiene

- All feature work happens on a branch off `main`: `git checkout -b feat/<short-name>` or `fix/<short-name>`.
- Pull with `--ff-only`: `git pull --ff-only origin main`. If fast-forward fails, rebase: `git rebase origin/main`.
- Never `git push --force` or `git push --force-with-lease` without explicit user confirmation. Always ask first.
- Never commit directly to `main`. PRs only.
- Commit messages: imperative mood, ≤72 chars subject, blank line, then body with `- file:line: what changed`.

## Windows Build Verification

The Windows build uses `electron-builder` with `apps/desktop/electron-builder.win.yml`.

Targets:
- NSIS installer: `harbor-0.5.0-windows-setup.exe` (output: `apps/desktop/release/`)
- Portable zip: `harbor-0.5.0-windows-portable.zip` (output: `apps/desktop/release/`)

Build command (from repo root, cmd.exe):
```cmd
pnpm package:win
```

With explicit Python path:
```cmd
set HARBOR_WIN_PYTHON=C:\Users\<you>\AppData\Local\Programs\Python\Python312
pnpm package:win
```

Verify the installer hash:
```cmd
certutil -hashfile apps\desktop\release\harbor-0.5.0-windows-setup.exe SHA256
```

The build script is `scripts/package-win.mjs`. It:
1. Runs `pnpm build` (Vite + tsc)
2. Freezes the backend with PyInstaller
3. Runs `electron-builder --config electron-builder.win.yml`

Never modify `electron-builder.win.yml` `asar`, `asarUnpack`, or `extraResources` sections without verifying the packaged app boots correctly.

## Definition of Done

A task is done only when **all** of the following pass:

### Backend changes
- [ ] `apps\backend\.venv\Scripts\python.exe -m ruff check apps\backend\src\` — zero errors
- [ ] `apps\backend\.venv\Scripts\python.exe -m pytest apps\backend\tests\ -x -q` — all tests pass
- [ ] New routes have at least one integration test
- [ ] No secrets, file contents, or tokens in logs

### Desktop changes
- [ ] `pnpm --filter @harbor/desktop lint` — zero errors
- [ ] `pnpm --filter @harbor/desktop typecheck` — zero errors
- [ ] `pnpm --filter @harbor/desktop test` — all Vitest tests pass
- [ ] New UI features have at least one Playwright E2E test

### All changes
- [ ] `git diff --stat` reviewed — no unintended files changed
- [ ] No `console.log`, `print()`, or debug statements left in production paths
- [ ] No placeholder/stub code (`TODO`, `pass`, `throw new Error('not implemented')`)
- [ ] `git status` is clean after staging intended files
- [ ] Commit message follows the format above

## Release Checklist

Before tagging a release:
1. Run `pnpm check` (lint + typecheck + test + e2e) — all green.
2. Bump version in `apps/desktop/package.json` and `apps/backend/pyproject.toml` consistently.
3. Update `CHANGELOG.md` with the new version section.
4. Build: `pnpm package:win` — verify both artifacts exist in `apps/desktop/release/`.
5. Verify installer boots and connects to the local backend.
6. Tag: `git tag v0.x.0 -m "Release v0.x.0"` — do not push the tag without user confirmation.
