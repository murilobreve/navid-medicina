@echo off
rem Navid no Fly.io, primeira vez (so quem cria o app roda isto, uma vez):
rem instala o fly se faltar, entra na conta, cria o app e o disco em Sao Paulo e publica.
cd /d "%~dp0"

where fly >nul 2>nul
if errorlevel 1 (
  echo Instalando o programa do Fly...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "iwr https://fly.io/install.ps1 -useb | iex"
  echo.
  echo Instalado. Feche esta janela e abra este arquivo de novo.
  pause
  exit /b 0
)

echo 1 de 4: entrando na sua conta do Fly (abre o navegador)...
fly auth whoami >nul 2>nul
if errorlevel 1 (
  call fly auth login || goto :erro
)

findstr /r /c:"^app = \"navid-consultorio\"" fly.toml >nul
if errorlevel 1 (
  echo O fly.toml ja tem um app configurado. Para publicar, use publicar.bat.
  pause
  exit /b 0
)

:nome
echo.
echo 2 de 4: escolha o nome do app. Ele vira o endereco: NOME.fly.dev
echo Use so letras minusculas, numeros e hifen. Exemplo: diva-murilo
set "NOME="
set /p NOME=Nome: 
if "%NOME%"=="" goto :nome
echo %NOME%| findstr /r /x "[a-z0-9-]*" >nul
if errorlevel 1 (
  echo Nome invalido. Use so letras minusculas, numeros e hifen.
  goto :nome
)
call fly apps create %NOME%
if errorlevel 1 (
  echo Esse nome nao deu certo, provavelmente ja existe. Tente outro.
  goto :nome
)
powershell -NoProfile -Command "$p = Join-Path (Get-Location) 'fly.toml'; $l = [IO.File]::ReadAllLines($p) -replace '^app = .*', 'app = \"%NOME%\"'; [IO.File]::WriteAllLines($p, $l)" || goto :erro

echo.
echo 3 de 4: criando o disco dos dados em Sao Paulo (1 GB, criptografado)...
call fly volumes create dados --region gru --size 1 --yes || goto :erro

echo.
echo 4 de 4: publicando (a primeira vez leva uns 5 minutos)...
call fly deploy --ha=false || goto :erro

echo.
echo Pronto. O Navid esta em https://%NOME%.fly.dev
echo Guarde o fly.toml: ele tem o nome do app. Para as proximas vezes, use publicar.bat.
start "" https://%NOME%.fly.dev
pause
exit /b 0

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
