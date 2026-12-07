@echo off
rem Mostra o que o Navid no Fly esta fazendo agora. Para sair, Ctrl+C.
cd /d "%~dp0"
if exist .fly-token (
  powershell -NoProfile -Command "$env:FLY_API_TOKEN = (Get-Content -Raw .fly-token).Trim(); fly logs"
) else (
  fly logs
)
pause
