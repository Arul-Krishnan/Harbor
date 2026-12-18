@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  Harbor Auto-Git-Ship
rem  Usage: scripts\auto-git-ship.cmd "commit message" [--allow-main]
rem  Never uses --force. Refuses to run on main without --allow-main.
rem ============================================================

set "ROOT=%~dp0.."
set "COMMIT_MSG=%~1"
set "ALLOW_MAIN=0"

if /i "%~2"=="--allow-main" set "ALLOW_MAIN=1"
if /i "%~3"=="--allow-main" set "ALLOW_MAIN=1"

rem ?? Validate commit message ??????????????????????????????????
if "%COMMIT_MSG%"=="" (
    echo FAIL: Commit message required.
    echo Usage: scripts\auto-git-ship.cmd "your commit message" [--allow-main]
    exit /b 1
)

rem Check subject line length (warn if over 72 chars)
set "MSG_LEN=0"
set "TEMP_MSG=%COMMIT_MSG%"
:count_loop
if "!TEMP_MSG!"=="" goto count_done
set "TEMP_MSG=!TEMP_MSG:~1!"
set /a MSG_LEN+=1
if !MSG_LEN! lss 200 goto count_loop
:count_done
if !MSG_LEN! gtr 72 (
    echo WARN: Commit subject is !MSG_LEN! chars (recommended max: 72).
)

rem ?? Check current branch ?????????????????????????????????????
for /f "delims=" %%B in ('git -C "%ROOT%" branch --show-current 2^>nul') do set "CURRENT_BRANCH=%%B"

if "%CURRENT_BRANCH%"=="" (
    echo FAIL: Not in a git repository or detached HEAD.
    exit /b 1
)

echo Current branch: %CURRENT_BRANCH%

if /i "%CURRENT_BRANCH%"=="main" (
    if "%ALLOW_MAIN%"=="0" (
        echo FAIL: Refusing to ship directly to main.
        echo       Create a feature branch first: git checkout -b feat/your-feature
        echo       Or pass --allow-main to override (use with caution).
        exit /b 1
    )
    echo WARN: Shipping to main (--allow-main passed).
)

rem ?? Step 1: Fast verify ??????????????????????????????????????
echo.
echo [1/4] Running fast verification...
call "%ROOT%\scripts\auto-verify.cmd" --fast
if errorlevel 1 (
    echo.
    echo FAIL: Verification failed. Fix errors before shipping.
    exit /b 1
)

rem ?? Step 2: Stage and commit ?????????????????????????????????
echo.
echo [2/4] Staging all changes...
git -C "%ROOT%" add -A
if errorlevel 1 (
    echo FAIL: git add failed.
    exit /b 1
)

echo   Staged files:
git -C "%ROOT%" diff --cached --stat

echo.
echo   Committing: %COMMIT_MSG%
git -C "%ROOT%" commit -m "%COMMIT_MSG%"
if errorlevel 1 (
    echo FAIL: git commit failed. Nothing to commit, or commit hook blocked it.
    exit /b 1
)

rem ?? Step 3: Pull with rebase if upstream exists ??????????????
echo.
echo [3/4] Syncing with upstream...
git -C "%ROOT%" fetch origin 2>nul
if errorlevel 1 (
    echo   INFO: No remote 'origin' or fetch failed ? skipping pull.
    goto push
)

git -C "%ROOT%" rev-parse --verify "origin/%CURRENT_BRANCH%" >nul 2>&1
if errorlevel 1 (
    echo   INFO: No upstream for %CURRENT_BRANCH% yet ? skipping pull.
    goto push
)

git -C "%ROOT%" pull --rebase origin "%CURRENT_BRANCH%"
if errorlevel 1 (
    echo FAIL: git pull --rebase failed. Resolve conflicts then re-run.
    exit /b 1
)

rem ?? Step 4: Push ?????????????????????????????????????????????
:push
echo.
echo [4/4] Pushing to origin/%CURRENT_BRANCH%...
git -C "%ROOT%" push -u origin "%CURRENT_BRANCH%"
if errorlevel 1 (
    echo FAIL: git push failed. Check remote access and try again.
    exit /b 1
)

echo.
echo ============================================================
echo  Shipped: %CURRENT_BRANCH%
echo  Commit:  %COMMIT_MSG%
echo ============================================================
exit /b 0
