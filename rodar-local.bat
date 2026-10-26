@echo off
rem Navid no seu PC (Windows): instala o que falta, monta as telas e abre http://localhost:8000
rem (NAVID_PORTA e NAVID_HOST mudam o endereco: o Navid-teste.bat usa http://127.0.0.1:8001)
rem Os dados ficam na pasta "dados", so neste computador. Para parar, feche esta janela.
cd /d "%~dp0"
if not defined NAVID_PORTA set "NAVID_PORTA=8000"
if not defined NAVID_HOST set "NAVID_HOST=localhost"

where uv >nul 2>nul
if errorlevel 1 (
  echo Falta o uv. Abra o PowerShell e rode:
  echo   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
  echo Depois feche e abra de novo este arquivo.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo Falta o Node.js. Instale a versao LTS em https://nodejs.org e abra de novo este arquivo.
  pause
  exit /b 1
)

echo.
echo 1 de 3: instalando o Python e as bibliotecas do servidor (na primeira vez leva alguns minutos)...
call uv sync || goto :erro
echo.
echo 2 de 3: instalando e montando as telas...
call npm --prefix web install || goto :erro
call npm --prefix web run build || goto :erro
echo.
rem as configuracoes deste computador (chave da IA, e-mail, SMS...), uma por linha: NOME=valor. Ficam em "dados", fora do codigo
if exist "dados\config-local.txt" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("dados\config-local.txt") do set "%%A=%%B"
rem no seu computador nao ha servico de e-mail nem de SMS: os codigos do cadastro e do entrar aparecem na propria tela
if not defined NAVID_CODIGOS_NA_TELA set "NAVID_CODIGOS_NA_TELA=1"
echo 3 de 3: ligando o servidor. O navegador abre sozinho quando ele estiver pronto.
echo Deixe esta janela aberta enquanto usa o Navid.
echo.
rem abre o navegador so quando o servidor responder
start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 150;$i++){try{Invoke-WebRequest -UseBasicParsing http://%NAVID_HOST%:%NAVID_PORTA%/api/health -TimeoutSec 2 | Out-Null; Start-Process 'http://%NAVID_HOST%:%NAVID_PORTA%'; break}catch{Start-Sleep 2}}"
uv run uvicorn app.main:app --port %NAVID_PORTA%
echo.
echo O servidor parou. Se apareceu um erro acima, copie a mensagem e mande para o Claude.
pause
goto :eof

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
