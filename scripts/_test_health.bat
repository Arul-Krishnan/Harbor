@echo off
start /b apps\backend\.venv\Scripts\python.exe -m harbor_backend
timeout /t 5 /nobreak >nul
for /f %%t in (%USERPROFILE%\.harbor\auth.token) do (
  curl -s -H "Authorization: Bearer %%t" http://127.0.0.1:8765/api/v1/health
)
