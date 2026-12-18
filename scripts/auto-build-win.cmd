@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  Harbor Auto-Build Windows
rem  Runs full verify then builds NSIS installer + portable zip.
rem  Usage: scripts\auto-build-win.cmd
rem         set HARBOR_WIN_PYTHON=C:\Python312 && scripts\auto-build-win.cmd
rem ============================================================

set "ROOT=%~dp0.."
set "RELEASE_DIR=%ROOT%\apps\desktop\release"

echo.
echo ============================================================
echo  Harbor Auto-Build Windows
echo ============================================================

rem ?? Step 1: Full verify (no --fast ? build must be clean) ????
echo.
echo [1/3] Running full verification...
call "%ROOT%\scripts\auto-verify.cmd"
if errorlevel 1 (
    echo.
    echo FAIL: Verification failed. Fix errors before building.
    exit /b 1
)

rem ?? Step 2: Build ????????????????????????????????????????????
echo.
echo [2/3] Building Windows installer and portable zip...
echo   Using: node scripts\package-win.mjs

node "%ROOT%\scripts\package-win.mjs"
if errorlevel 1 (
    echo.
    echo FAIL: Build failed. See output above.
    exit /b 1
)

rem ?? Step 3: Report artifacts ?????????????????????????????????
echo.
echo [3/3] Build artifacts:

set "FOUND=0"
for %%F in ("%RELEASE_DIR%\harbor-*-windows-setup.exe" "%RELEASE_DIR%\harbor-*-windows-portable.zip") do (
    if exist "%%F" (
        set "FOUND=1"
        for %%S in ("%%F") do (
            set /a "SIZE_KB=%%~zS / 1024"
            echo   %%~nxF  (!SIZE_KB! KB)
            echo   Path: %%F
        )
        echo   SHA256:
        certutil -hashfile "%%F" SHA256 | findstr /v "hash" | findstr /v "CertUtil"
        echo.
    )
)

if "!FOUND!"=="0" (
    echo FAIL: No artifacts found in %RELEASE_DIR%
    exit /b 1
)

echo ============================================================
echo  Build complete.
echo ============================================================
exit /b 0
