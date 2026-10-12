@echo off
rem Navid na internet de graca: roda no seu PC e o Cloudflare da um endereco https publico (trycloudflare.com).
rem Pacientes e outros psicologos abrem por esse endereco, com camera e microfone funcionando.
rem O seu PC precisa ficar ligado e esta janela aberta. Para parar, feche esta janela.
rem O endereco muda cada vez que voce abre este arquivo: gere os convites de novo a partir do endereco novo.
setlocal
cd /d "%~dp0"

rem programas instalados agora so entram no PATH de janelas novas: poe os caminhos de sempre ja nesta
set "PATH=%PATH%;%ProgramFiles(x86)%\cloudflared;%ProgramFiles%\cloudflared;%USERPROFILE%\.local\bin;%ProgramFiles%\nodejs"

where uv >nul 2>nul
if errorlevel 1 (
  echo Falta o uv. Abra o PowerShell e rode:
  echo   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
  echo Ou use o baixar-e-rodar.bat, que instala tudo sozinho. Depois abra de novo este arquivo.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo Falta o Node.js. Instale a versao LTS em https://nodejs.org e abra de novo este arquivo.
  pause
  exit /b 1
)
where cloudflared >nul 2>nul
if not errorlevel 1 goto :tem_cloudflared
echo Instalando o cloudflared, o programa gratuito do tunel do Cloudflare...
where winget >nul 2>nul || goto :sem_cloudflared
winget install -e --id Cloudflare.cloudflared --source winget --accept-source-agreements --accept-package-agreements
where cloudflared >nul 2>nul || goto :sem_cloudflared
:tem_cloudflared
for /f "delims=" %%P in ('where cloudflared') do if not defined CFD set "CFD=%%P"

echo.
echo 1 de 4: instalando o Python e as bibliotecas do servidor...
call uv sync || goto :erro
echo.
echo 2 de 4: instalando e montando as telas...
call npm --prefix web install || goto :erro
call npm --prefix web run build || goto :erro

rem com o endereco aberto na internet, so cria consultorio quem souber o codigo (os pacientes entram pelo convite)
if not exist dados mkdir dados
if not exist "dados\codigo-cadastro.txt" powershell -NoProfile -Command "$s='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; $b=New-Object byte[] 8; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $s[$_ %% 32] }) | Set-Content -NoNewline -Encoding ascii 'dados\codigo-cadastro.txt'"
set /p NAVID_CODIGO_CADASTRO=<"dados\codigo-cadastro.txt"

echo.
echo 3 de 4: abrindo o tunel do Cloudflare...
set "LOG=%TEMP%\navid-tunel.log"
if exist "%LOG%" del "%LOG%" >nul 2>nul
rem o tunel roda nesta mesma janela: fechar a janela ou Ctrl+C desliga o servidor e o tunel juntos
powershell -NoProfile -Command "Start-Process -FilePath '%CFD%' -ArgumentList 'tunnel','--no-autoupdate','--url','http://127.0.0.1:8000' -NoNewWindow -RedirectStandardError '%LOG%' -RedirectStandardOutput '%LOG%.out'"
set "URL="
for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "for($i=0;$i -lt 90;$i++){ $t=Get-Content -Raw -ErrorAction SilentlyContinue '%LOG%'; if($t -match 'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com'){ $Matches[0]; exit }; Start-Sleep 1 }"`) do set "URL=%%U"
if not defined URL goto :sem_tunel
echo %URL%| clip

echo.
echo ===============================================================
echo   O Navid esta na internet em:
echo.
echo     %URL%
echo.
echo   (o endereco ja foi copiado: e so colar no WhatsApp)
echo.
echo   Codigo para criar consultorio: %NAVID_CODIGO_CADASTRO%
echo   Os pacientes nao precisam dele: entram pelo link de convite.
echo ===============================================================
echo.
echo 4 de 4: ligando o servidor. O navegador abre sozinho no endereco da internet.
echo Gere os convites com o Navid aberto por esse endereco, para os links sairem certos.
echo Deixe esta janela aberta enquanto usam o Navid. Para parar, feche esta janela.
echo.
rem abre o navegador so quando o endereco da internet responder
start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 90;$i++){try{Invoke-WebRequest -UseBasicParsing '%URL%/api/health' -TimeoutSec 5 | Out-Null; Start-Process '%URL%'; break}catch{Start-Sleep 2}}"
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
echo.
echo O servidor parou. Se apareceu um erro acima, copie a mensagem e mande para o Claude.
pause
goto :eof

:sem_cloudflared
echo.
echo Nao consegui instalar o cloudflared sozinho. Baixe o instalador do Windows em:
echo   https://github.com/cloudflare/cloudflared/releases/latest  (arquivo cloudflared-windows-amd64.msi)
echo Instale e abra de novo este arquivo.
pause
exit /b 1

:sem_tunel
echo.
echo O tunel do Cloudflare nao respondeu em 90 segundos. Confira a internet e abra de novo este arquivo.
echo O que o cloudflared disse:
type "%LOG%" 2>nul
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
