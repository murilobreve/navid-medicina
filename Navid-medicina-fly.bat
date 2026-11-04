@echo off
rem Navid Medicina do Trabalho no servidor de TESTE do Fly.io, de uma pasta separada, em qualquer PC com Windows.
rem Este arquivo funciona sozinho: copie so ele para o computador e de dois cliques.
rem Baixa (ou atualiza) a branch navid-medicina-do-trabalho em %USERPROFILE%\Navid-medicina e roda de la o
rem publicar-teste-medicina.bat, que cria o servidor de teste no Fly (na primeira vez) e publica a versao nova.
rem A sua pasta do Navid de sempre continua na main, e o publicar.bat dela continua publicando o Navid de verdade.
rem Nao precisa de uv nem de Node.js: as telas e o servidor sao montados no proprio Fly.
setlocal
set "REPO=https://github.com/murilobreve/navid.git"
set "RAMO=navid-medicina-do-trabalho"
set "PASTA=%USERPROFILE%\Navid-medicina"

rem programas instalados agora so entram no PATH de janelas novas: poe os caminhos de sempre ja nesta
set "PATH=%PATH%;%ProgramFiles%\Git\cmd;%USERPROFILE%\.fly\bin"

where git >nul 2>nul
if not errorlevel 1 goto :tem_git
echo Instalando o Git...
call :winget Git.Git || goto :sem_winget
where git >nul 2>nul || goto :reabrir
:tem_git

if exist "%PASTA%\.git" goto :atualizar
if exist "%PASTA%\" (
  dir /b "%PASTA%" | findstr . >nul && goto :pasta_ocupada
)
echo.
echo Baixando a medicina do trabalho (%RAMO%) para %PASTA%...
echo O repositorio e privado: na primeira vez abre uma janela para entrar na sua conta do GitHub.
git clone --branch %RAMO% "%REPO%" "%PASTA%" || goto :erro
goto :chave

:atualizar
echo.
echo Trazendo o mais novo da %RAMO% para %PASTA%...
echo (mudancas feitas a mao no codigo dessa pasta sao descartadas; o que e so deste computador fica)
git -C "%PASTA%" remote get-url origin >nul 2>nul || git -C "%PASTA%" remote add origin "%REPO%"
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
git -C "%PASTA%" fetch origin %RAMO% || goto :erro
git -C "%PASTA%" checkout -f -B %RAMO% FETCH_HEAD || goto :erro

:chave
rem a chave da IA, para a Iris no servidor de teste: a mesma das outras pastas do Navid, se houver.
rem Fica so neste computador; o publicar-teste-medicina.bat pergunta antes de manda-la para o Fly
if not exist "%PASTA%\dados" mkdir "%PASTA%\dados"
set "CFG=%PASTA%\dados\config-local.txt"
if exist "%CFG%" goto :publicar
set "CHAVE="
for %%P in ("%~dp0dados" "%USERPROFILE%\Navid\dados" "%USERPROFILE%\Navid-ai\dados" "%USERPROFILE%\Navid-teste\dados") do (
  if not defined CHAVE if exist "%%~P\config-local.txt" for /f "usebackq tokens=1,* delims==" %%A in ("%%~P\config-local.txt") do if /i "%%A"=="ANTHROPIC_API_KEY" set "CHAVE=%%B"
)
if not defined CHAVE goto :publicar
> "%CFG%" echo # configuracoes deste computador: NOME=valor, uma por linha
>> "%CFG%" echo ANTHROPIC_API_KEY=%CHAVE%

:publicar
echo.
call "%PASTA%\publicar-teste-medicina.bat"
exit /b %errorlevel%

:winget
where winget >nul 2>nul || exit /b 1
winget install -e --id %1 --source winget --accept-source-agreements --accept-package-agreements
exit /b %errorlevel%

:sem_winget
echo.
echo Nao consegui instalar o Git sozinho. Instale e abra de novo este arquivo:
echo   Git: https://git-scm.com/download/win
pause
exit /b 1

:reabrir
echo.
echo Terminei de instalar o Git. Feche esta janela e abra de novo este arquivo.
pause
exit /b 1

:pasta_ocupada
echo.
echo A pasta %PASTA% ja existe e nao e uma copia do Navid.
echo Mude o nome dela ou apague, e abra de novo este arquivo.
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
