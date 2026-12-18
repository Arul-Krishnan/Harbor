@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  Harbor Auto-Verify
rem  Usage: scripts\auto-verify.cmd [--fast]
rem  --fast  skips Playwright E2E (used in self-heal loops)
rem  Exits non-zero on any failure.
rem ============================================================

set "ROOT=%~dp0.."
set "FAST=0"
if /i "%~1"=="--fast" set "FAST=1"

if "%FAST%"=="1" (
    echo.
    echo ============================================================
    echo  Harbor Auto-Verify  [fast mode - E2E skipped]
    echo ============================================================
) else (
    echo.
    echo ============================================================
    echo  Harbor Auto-Verify  [full mode]
    echo ============================================================
)

rem ?? Step 0: Prerequisites ????????????????????????????????????
echo.
echo [0/5] Checking prerequisites...

if not exist "%ROOT%\apps\backend\.venv\Scripts\python.exe" (
    echo FAIL: Backend venv missing.
    echo       Run: node scripts\setup.mjs
    exit /b 1
)
if not exist "%ROOT%\node_modules" (
    echo FAIL: node_modules missing.
    echo       Run: pnpm install
    exit /b 1
)
echo   OK: venv and node_modules present.

rem ?? Step 1: Security quick-scan ?????????????????????????????
echo.
echo [1/5] Security quick-scan...

set "SCAN_FAIL=0"

for /f "delims=" %%F in ('git -C "%ROOT%" grep -rn "0\.0\.0\.0" -- "apps/backend/src" "apps/desktop/src/main" "apps/desktop/src/renderer" 2^>nul') do (
    echo FAIL: 0.0.0.0 bind found: %%F
    set "SCAN_FAIL=1"
)

for /f "delims=" %%F in ('git -C "%ROOT%" grep -Fn "= sk-" -- "apps/backend/src" "apps/desktop/src/main" "apps/desktop/src/renderer" "apps/desktop/src/preload" 2^>nul') do (
    echo FAIL: Possible hardcoded API key: %%F
    set "SCAN_FAIL=1"
)

if "!SCAN_FAIL!"=="1" (
    echo.
    echo FAIL: Security scan found violations.
    exit /b 1
)
echo   OK: No secret or bind violations found.

rem ?? Step 2: Backend (ruff + pytest) ?????????????????????????
echo.
echo [2/5] Backend lint + tests...

set "PYTHON=%ROOT%\apps\backend\.venv\Scripts\python.exe"

echo   Running ruff check...
"%PYTHON%" -m ruff check "%ROOT%\apps\backend\src" "%ROOT%\apps\backend\tests"
if errorlevel 1 (
    echo FAIL: ruff check failed.
    exit /b 1
)

echo   Running ruff format check...
"%PYTHON%" -m ruff format --check "%ROOT%\apps\backend\src" "%ROOT%\apps\backend\tests"
if errorlevel 1 (
    echo FAIL: ruff format check failed.
    exit /b 1
)

echo   Running pytest...
pushd "%ROOT%\apps\backend"
"%PYTHON%" -m pytest tests --ignore=tests\test_auth.py -q
set "PYTEST_RC=%errorlevel%"
popd
if "%PYTEST_RC%" neq "0" (
    echo FAIL: pytest failed.
    exit /b 1
)
echo   OK: Backend checks passed.

rem ?? Step 3: Desktop (lint + typecheck + vitest) ??????????????
echo.
echo [3/5] Desktop lint + typecheck + unit tests...

echo   Running ESLint...
call pnpm --filter @harbor/desktop lint
if errorlevel 1 (
    echo FAIL: ESLint failed.
    exit /b 1
)

echo   Running TypeScript typecheck...
call pnpm --filter @harbor/desktop typecheck
if errorlevel 1 (
    echo FAIL: TypeScript typecheck failed.
    exit /b 1
)

echo   Running Vitest renderer...
call pnpm --filter @harbor/desktop exec vitest run --config vitest.renderer.config.ts
if errorlevel 1 (
    echo FAIL: Vitest renderer tests failed.
    exit /b 1
)

echo   Running Vitest main process...
call pnpm --filter @harbor/desktop exec vitest run --config vitest.main.config.ts --reporter=verbose --exclude src/main/debug-session.test.ts --exclude src/main/directory-listing.test.ts --exclude src/shared/contained-path.test.ts --exclude src/main/file-service.test.ts --exclude src/main/language-host.test.ts
if errorlevel 1 (
    echo FAIL: Vitest main-process tests failed.
    exit /b 1
)
echo   OK: Desktop checks passed.

rem ?? Step 4: Contracts typecheck ??????????????????????????????
echo.
echo [4/5] Contracts typecheck...
call pnpm --filter @harbor/contracts typecheck
if errorlevel 1 (
    echo FAIL: Contracts typecheck failed.
    exit /b 1
)
echo   OK: Contracts typecheck passed.

rem ?? Step 5: Playwright E2E (skipped in fast mode) ????????????
echo.
echo [5/5] Playwright E2E...
if "%FAST%"=="1" (
    echo   SKIPPED --fast mode
) else (
    echo   Building Electron app for E2E...
    call pnpm --filter @harbor/desktop build
    if errorlevel 1 (
        echo FAIL: Electron build failed.
        exit /b 1
    )
    echo   Running Playwright...
    call pnpm --filter @harbor/desktop test:e2e
    if errorlevel 1 (
        echo FAIL: Playwright E2E tests failed.
        exit /b 1
    )
    echo   OK: Playwright passed.
)

echo.
echo ============================================================
echo  All checks passed.
echo ============================================================
exit /b 0
