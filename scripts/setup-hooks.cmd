@echo off
setlocal

rem ============================================================
rem  Harbor Setup Git Hooks
rem  Configures git to use .githooks/ as the hooks directory.
rem  Usage: scripts\setup-hooks.cmd
rem ============================================================

set "ROOT=%~dp0.."

echo.
echo ============================================================
echo  Harbor Setup Git Hooks
echo ============================================================

rem Verify we are inside a git repo
git -C "%ROOT%" rev-parse --git-dir >nul 2>&1
if errorlevel 1 (
    echo FAIL: Not a git repository: %ROOT%
    exit /b 1
)

rem Create .githooks directory if it does not exist
if not exist "%ROOT%\.githooks" (
    mkdir "%ROOT%\.githooks"
    echo   Created .githooks\
)

rem Configure git to use .githooks
git -C "%ROOT%" config core.hooksPath .githooks
if errorlevel 1 (
    echo FAIL: Could not set core.hooksPath.
    exit /b 1
)

echo   git config core.hooksPath = .githooks

rem Verify the hooks exist
set "HOOKS_OK=1"
for %%H in (pre-commit pre-push) do (
    if exist "%ROOT%\.githooks\%%H" (
        echo   Found: .githooks\%%H
    ) else (
        echo   WARN: .githooks\%%H not found ? hook will not run.
        set "HOOKS_OK=0"
    )
)

echo.
if "%HOOKS_OK%"=="1" (
    echo   All hooks installed.
) else (
    echo   Some hooks are missing. Check .githooks\ directory.
)

echo.
echo ============================================================
echo  Git hooks configured.
echo  Verify: git config --get core.hooksPath
echo ============================================================
exit /b 0
