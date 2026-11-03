@echo off
rem Publica a versao desta pasta no Fly.io. Os dados da clinica continuam.
rem Quem nao tem login no Fly (o amigo) pode deixar a chave de deploy num arquivo .fly-token nesta pasta.
cd /d "%~dp0"

where fly >nul 2>nul
if errorlevel 1 (
  echo Falta o programa do Fly. Rode configurar-fly.bat uma vez, ou no PowerShell:
  echo   powershell -Command "iwr https://fly.io/install.ps1 -useb | iex"
  pause
  exit /b 1
)
findstr /r /c:"^app = \"navid-consultorio\"" fly.toml >nul
if not errorlevel 1 (
  echo O fly.toml ainda nao tem o nome do app. Rode configurar-fly.bat primeiro,
  echo ou copie o fly.toml de quem criou o app.
  pause
  exit /b 1
)

rem o fly.toml e o Navid de verdade, com os pacientes: so a main vai para ele (a branch da medicina do trabalho tem o
rem publicar-teste-medicina.bat, que publica num app separado)
set "BRANCH="
if exist .git (
  where git >nul 2>nul
  if not errorlevel 1 for /f "delims=" %%B in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%B"
)
if defined BRANCH if /i not "%BRANCH%"=="main" goto :outra_branch

if exist .git (
  where git >nul 2>nul
  if not errorlevel 1 (
    echo 1 de 3: trazendo as mudancas do GitHub...
    call git pull --ff-only || goto :erro
  )
)

where uv >nul 2>nul
if not errorlevel 1 (
  echo 2 de 3: rodando os testes antes de publicar...
  call uv run pytest -q || goto :testes
)

echo 3 de 3: publicando no Fly (uns 3 a 5 minutos)...
if exist .fly-token (
  powershell -NoProfile -Command "$env:FLY_API_TOKEN = (Get-Content -Raw .fly-token).Trim(); fly deploy --ha=false; exit $LASTEXITCODE" || goto :erro
) else (
  fly auth whoami >nul 2>nul
  if errorlevel 1 call fly auth login
  call fly deploy --ha=false || goto :erro
)
echo.
echo Publicado.
call fly status
pause
exit /b 0

:outra_branch
echo Esta pasta esta na branch %BRANCH%. O publicar.bat publica no Navid de verdade, e so a partir da main.
echo Para testar a medicina do trabalho num servidor separado, use o publicar-teste-medicina.bat.
pause
exit /b 1

:testes
echo.
echo Algum teste falhou, entao nao publiquei nada. O que esta no ar continua igual.
echo Copie a mensagem acima e mande para o Claude.
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
