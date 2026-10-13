@echo off
rem Navid em qualquer PC (Windows): baixa a main do GitHub e roda em http://localhost:8000
rem Este arquivo funciona sozinho: copie so ele para o outro computador e de dois cliques.
rem Instala o que falta (Git, uv, Node.js), baixa o Navid para a pasta abaixo e, nas
rem proximas vezes, traz a versao mais nova da main antes de abrir.
rem Os dados ficam em "dados" dentro da pasta e continuam la quando o codigo e atualizado.
setlocal
set "REPO=https://github.com/murilobreve/navid.git"
set "PASTA=%USERPROFILE%\Navid"

rem programas instalados agora so entram no PATH de janelas novas: poe os caminhos de sempre ja nesta
set "PATH=%PATH%;%ProgramFiles%\Git\cmd;%ProgramFiles%\nodejs;%USERPROFILE%\.local\bin"

where git >nul 2>nul
if not errorlevel 1 goto :tem_git
echo Instalando o Git...
call :winget Git.Git || goto :sem_winget
:tem_git

where uv >nul 2>nul
if not errorlevel 1 goto :tem_uv
echo Instalando o uv...
powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex" || goto :erro
:tem_uv

where npm >nul 2>nul
if not errorlevel 1 goto :tem_node
echo Instalando o Node.js...
call :winget OpenJS.NodeJS.LTS || goto :sem_winget
:tem_node

where git >nul 2>nul || goto :reabrir
where uv >nul 2>nul || goto :reabrir
where npm >nul 2>nul || goto :reabrir

if exist "%PASTA%\.git" goto :atualizar
if exist "%PASTA%\" (
  dir /b "%PASTA%" | findstr . >nul && goto :pasta_ocupada
)
echo.
echo Baixando o Navid para %PASTA%...
echo O repositorio e privado: na primeira vez abre uma janela para entrar na sua conta do GitHub.
git clone --branch main "%REPO%" "%PASTA%" || goto :erro
goto :rodar

:atualizar
echo.
echo Trazendo a versao mais nova da main para %PASTA%...
echo (mudancas feitas a mao no codigo dessa pasta sao descartadas; a pasta "dados" fica)
rem uma pasta baixada de outro jeito pode nao ter o "origin", ou nao guardar os ramos dele (sem origin/main):
rem o endereco e a regra de busca sao postos de novo, e a main vem do que acabou de chegar (FETCH_HEAD)
git -C "%PASTA%" remote get-url origin >nul 2>nul || git -C "%PASTA%" remote add origin "%REPO%"
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
git -C "%PASTA%" fetch origin main || goto :erro
git -C "%PASTA%" checkout -f -B main FETCH_HEAD || goto :erro

:rodar
echo.
call "%PASTA%\rodar-local.bat"
exit /b %errorlevel%

:winget
where winget >nul 2>nul || exit /b 1
winget install -e --id %1 --source winget --accept-source-agreements --accept-package-agreements
exit /b %errorlevel%

:sem_winget
echo.
echo Nao consegui instalar sozinho. Instale e abra de novo este arquivo:
echo   Git:     https://git-scm.com/download/win
echo   Node.js: https://nodejs.org (versao LTS)
pause
exit /b 1

:reabrir
echo.
echo Terminei de instalar os programas. Feche esta janela e abra de novo este arquivo.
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
