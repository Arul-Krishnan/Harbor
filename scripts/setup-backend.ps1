# First-run API setup for the Windows portable build.
$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$Src = Join-Path $Root "backend-src"
$Data = if ($env:HARBOR_DATA_DIR) { $env:HARBOR_DATA_DIR } else { Join-Path $env:USERPROFILE ".harbor" }
New-Item -ItemType Directory -Force -Path $Data | Out-Null
$Python = Join-Path $Data "venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
  # Use py launcher if available, otherwise fall back to python3 / python
  $PyExe = $null
  foreach ($candidate in @("py", "python3", "python")) {
    try {
      $ver = & $candidate --version 2>&1
      if ($ver -match "3\.(1[0-9]|[2-9]\d)") {
        $PyExe = $candidate
        break
      }
    } catch { }
  }
  if (-not $PyExe) {
    Write-Error "Python 3.10 or newer is required. Install it from https://python.org and re-run this script."
    exit 1
  }
  & $PyExe -m venv (Join-Path $Data "venv")
}
& $Python -m pip install -e $Src
Write-Host "Harbor API installed in $Data\venv"
Write-Host "Start Harbor again. It will launch this virtualenv."
