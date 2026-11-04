@echo off
rem Navid Medicina do Trabalho num servidor de TESTE no Fly.io, em Sao Paulo, separado do Navid de verdade (navid-olattw).
rem Primeira vez: entra na sua conta do Fly, cria o app e o disco, poe um codigo de cadastro, publica e, se voce quiser,
rem cria a clinica de exemplo la. Das proximas vezes: traz as mudancas do GitHub e publica de novo; os dados de teste ficam.
rem O que e so deste computador (nome do app, codigo de cadastro, senha da clinica de exemplo) fica no arquivo
rem .fly-teste-medicina desta pasta, que nao vai para o GitHub.
rem De outra pasta, sem trocar a branch da sua pasta do Navid de sempre: Navid-medicina-fly.bat.
setlocal EnableExtensions
cd /d "%~dp0"
rem a chave do publicar.bat (.fly-token) so publica o Navid de verdade: aqui vale o seu login no Fly
set "FLY_API_TOKEN="
rem o programa do Fly recem-instalado so entra no PATH de janelas novas: poe o caminho dele ja nesta. E o flyctl,
rem que o instalador sempre cria (o atalho fly depende de aceitar o pedido de permissao do Windows)
set "PATH=%PATH%;%USERPROFILE%\.fly\bin"
set "CONF=fly.medicina-teste.toml"
set "LOCAL=.fly-teste-medicina"

where flyctl >nul 2>nul
if not errorlevel 1 goto :tem_fly
echo Instalando o programa do Fly. Se o Windows pedir permissao, pode aceitar...
powershell -NoProfile -ExecutionPolicy Bypass -Command "iwr https://fly.io/install.ps1 -useb | iex"
where flyctl >nul 2>nul
if errorlevel 1 goto :reabrir
:tem_fly

if not exist .git goto :configuracao
where git >nul 2>nul
if errorlevel 1 goto :configuracao
set "BRANCH="
for /f "delims=" %%B in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%B"
if /i "%BRANCH%"=="main" goto :na_main
if /i "%BRANCH%"=="HEAD" goto :na_main
echo 1 de 5: trazendo as mudancas do GitHub para a branch %BRANCH%...
call git pull --ff-only origin %BRANCH% || goto :erro

:configuracao
if not exist "%CONF%" goto :na_main
set "APP="
for /f "tokens=2 delims='" %%A in ('findstr /b /c:"app = " "%CONF%"') do set "APP=%%A"
set "PROD="
for /f "tokens=2 delims='" %%A in ('findstr /b /c:"app = " fly.toml') do set "PROD=%%A"
set "L_APP="
set "L_CODIGO="
set "L_SENHA="
set "L_IA="
if exist "%LOCAL%" for /f "usebackq tokens=1,* delims==" %%A in ("%LOCAL%") do set "L_%%A=%%B"
if defined L_APP set "APP=%L_APP%"
if not defined APP goto :erro
if /i "%APP%"=="%PROD%" goto :e_producao

echo.
echo 2 de 5: entrando na sua conta do Fly, pode abrir o navegador...
flyctl auth whoami >nul 2>nul
if errorlevel 1 call flyctl auth login
flyctl auth whoami >nul 2>nul
if errorlevel 1 goto :erro

echo.
echo 3 de 5: o app de teste %APP%, o disco dos dados e o codigo de cadastro...
flyctl status -a %APP% >nul 2>nul
if not errorlevel 1 goto :app_ok
:criar
call flyctl apps create %APP%
if not errorlevel 1 goto :app_ok
echo.
echo Nao deu para criar o app %APP%: o nome provavelmente ja e de outra pessoa no Fly.
echo Escolha outro nome. Ele vira o endereco NOME.fly.dev. Use so letras minusculas, numeros e hifen.
:nome
set "APP="
set /p "APP=Nome: "
if not defined APP goto :nome
echo %APP%| findstr /r /x "[a-z0-9-]*" >nul
if errorlevel 1 goto :nome
if /i "%APP%"=="%PROD%" goto :nome
flyctl status -a %APP% >nul 2>nul
if errorlevel 1 goto :criar
:app_ok
call :guardar
flyctl volumes list -a %APP% 2>nul | findstr /c:"dados" >nul
if not errorlevel 1 goto :disco_ok
call flyctl volumes create dados --region gru --size 1 --yes -a %APP% || goto :erro
:disco_ok
rem so cria clinica nova quem souber o codigo: o endereco fica aberto na internet
if not defined L_CODIGO call :sortear 8 L_CODIGO ABCDEFGHJKLMNPQRSTUVWXYZ23456789
if not defined L_CODIGO goto :erro
call flyctl secrets set NAVID_CODIGO_CADASTRO=%L_CODIGO% -a %APP% --stage || goto :erro
call :guardar

rem a Iris (secretaria com IA) precisa da chave da Anthropic: a mesma do dados\config-local.txt, se voce quiser
set "CHAVE_IA="
if exist "dados\config-local.txt" for /f "usebackq tokens=1,* delims==" %%A in ("dados\config-local.txt") do if /i "%%A"=="ANTHROPIC_API_KEY" set "CHAVE_IA=%%B"
if not defined CHAVE_IA goto :ia_ok
if defined L_IA goto :ia_decidida
echo.
choice /c SN /m "Copiar a chave da IA do dados\config-local.txt para o servidor de teste, para a Iris funcionar la"
if errorlevel 2 (set "L_IA=nao") else set "L_IA=sim"
call :guardar
:ia_decidida
if /i not "%L_IA%"=="sim" goto :ia_ok
call flyctl secrets set ANTHROPIC_API_KEY=%CHAVE_IA% -a %APP% --stage || goto :erro
:ia_ok

echo.
echo 4 de 5: publicando a versao desta pasta. A primeira vez leva uns 5 minutos...
call flyctl deploy -c "%CONF%" -a %APP% --ha=false || goto :erro

if defined L_SENHA goto :pronto
echo.
choice /c SN /m "5 de 5: por no servidor a clinica de exemplo, com empresas, colaboradores e exames de mentira"
if errorlevel 2 goto :pronto
call :sortear 12 L_SENHA abcdefghjkmnpqrstuvwxyz23456789
if not defined L_SENHA goto :erro
rem acorda o servidor, se ele ja parou por falta de visitas
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing https://%APP%.fly.dev/api/health -TimeoutSec 60 | Out-Null } catch {}"
call flyctl ssh console -a %APP% -C "env NAVID_DEMO_SENHA=%L_SENHA% DIVA_DB=/data/diva.db DIVA_TZ=America/Sao_Paulo /app/.venv/bin/python /app/ferramentas/exemplo_medicina_trabalho.py" || goto :erro
call :guardar

:pronto
echo.
echo ===============================================================
echo   Servidor de teste: https://%APP%.fly.dev
echo.
echo   Codigo para criar uma clinica nova: %L_CODIGO%
if defined L_SENHA echo   Clinica de exemplo: helena@ocupar.exemplo.com.br, senha %L_SENHA%
if defined L_SENHA echo   As outras contas de exemplo estao no MEDICINA-DO-TRABALHO.md, com a mesma senha.
echo   O codigo de entrada aparece na propria tela: o servidor de teste nao manda e-mail.
echo   Tudo isso fica guardado no arquivo %LOCAL% desta pasta.
echo   Para apagar o servidor de teste e os dados dele: flyctl apps destroy %APP%
echo ===============================================================
start "" https://%APP%.fly.dev/entrar
pause
exit /b 0

:reabrir
echo.
echo Instalei o programa do Fly. Feche esta janela e abra este arquivo de novo.
pause
exit /b 0

:na_main
echo Esta pasta nao esta na branch da medicina do trabalho. No terminal, nesta pasta, rode:
echo   git fetch origin navid-medicina-do-trabalho
echo   git checkout navid-medicina-do-trabalho
echo e abra este arquivo de novo.
pause
exit /b 1

:e_producao
echo O app %APP% e o Navid de verdade, o do fly.toml. O servidor de teste precisa ser outro app.
echo Corrija ou apague o arquivo %LOCAL% e abra este arquivo de novo.
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1

rem ---------------------------------------------------------------- ajudantes
:guardar
> "%LOCAL%" echo APP=%APP%
if defined L_CODIGO >> "%LOCAL%" echo CODIGO=%L_CODIGO%
if defined L_SENHA >> "%LOCAL%" echo SENHA=%L_SENHA%
if defined L_IA >> "%LOCAL%" echo IA=%L_IA%
exit /b 0

:sortear
rem %1 caracteres sorteados de %3, na variavel %2
set "%2="
powershell -NoProfile -Command "$s='%3'; $b=New-Object byte[] %1; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $s[$_ %% $s.Length] }) | Set-Content -NoNewline -Encoding ascii '%TEMP%\navid-sorteio.txt'"
set /p %2=<"%TEMP%\navid-sorteio.txt"
del "%TEMP%\navid-sorteio.txt" >nul 2>nul
exit /b 0
