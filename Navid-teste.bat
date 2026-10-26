@echo off
rem Navid Plataforma de Psicologia, AMBIENTE DE TESTE (branch "teste"), em qualquer PC com Windows.
rem Baixa (ou atualiza) e roda em http://127.0.0.1:8001. Este arquivo funciona sozinho:
rem copie so ele para o computador e de dois cliques.
rem Fica numa pasta separada (%USERPROFILE%\Navid-teste), com dados proprios: a versao normal
rem (http://localhost:8000) continua como esta, e as duas podem ficar abertas ao mesmo tempo.
rem O endereco usa 127.0.0.1 de proposito: assim o login do teste nao derruba o login da versao normal.
rem Na primeira vez reaproveita a chave da IA do Navid-ai (se houver) ou pergunta.
rem Mudancas feitas a mao no codigo da pasta Navid-teste NAO sao apagadas: com elas, a atualizacao e pulada.
setlocal
set "REPO=https://github.com/murilobreve/navid.git"
set "RAMO=teste"
set "PASTA=%USERPROFILE%\Navid-teste"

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
echo.
git -C "%PASTA%" remote get-url origin >nul 2>nul || git -C "%PASTA%" remote add origin "%REPO%"
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
rem mudancas feitas a mao no codigo: ficam, e a atualizacao espera
git -C "%PASTA%" status --porcelain --untracked-files=no | findstr . >nul && goto :com_mudancas
echo Trazendo o mais novo da branch %RAMO% para %PASTA%...
git -C "%PASTA%" fetch origin %RAMO% || goto :erro
git -C "%PASTA%" checkout -B %RAMO% FETCH_HEAD || goto :erro
goto :configurar

:com_mudancas
echo Ha mudancas feitas a mao no codigo de %PASTA%: elas ficam como estao e a atualizacao foi pulada.
echo Para descartar e pegar o mais novo: git -C "%PASTA%" checkout -- .  (depois abra de novo este arquivo)
echo.

:configurar

:atualizar
echo.
echo Trazendo o mais novo da %RAMO% para %PASTA%...
echo (mudancas feitas a mao no codigo dessa pasta sao descartadas; a pasta "dados" fica)
git -C "%PASTA%" remote get-url origin >nul 2>nul || git -C "%PASTA%" remote add origin "%REPO%"
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
git -C "%PASTA%" fetch origin %RAMO% || goto :erro
git -C "%PASTA%" checkout -f -B %RAMO% FETCH_HEAD || goto :erro

:configurar
if not exist "%PASTA%\dados" mkdir "%PASTA%\dados"
set "CFG=%PASTA%\dados\config-local.txt"
if not exist "%CFG%" if exist "%USERPROFILE%\Navid-ai\dados\config-local.txt" copy "%USERPROFILE%\Navid-ai\dados\config-local.txt" "%CFG%" >nul
if exist "%CFG%" findstr /b /c:"ANTHROPIC_API_KEY=" "%CFG%" >nul && goto :rodar
echo.
echo AMBIENTE DE TESTE: http://127.0.0.1:8001 (dados proprios, separados da versao normal).
echo A versao normal (http://localhost:8000) pode continuar aberta ao mesmo tempo.
echo Os codigos do cadastro e do entrar aparecem na propria tela, em "Modo de teste".
set "NAVID_PORTA=8001"
set "NAVID_HOST=127.0.0.1"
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
