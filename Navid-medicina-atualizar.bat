@echo off
rem Publica a versao nova do Navid Medicina do Trabalho num servidor do Fly.io que OUTRA pessoa criou, com a chave de
rem publicacao que ela mandou. Nao precisa de conta no Fly: a chave so vale para aquele servidor.
rem Como usar: ponha este arquivo e o chave-de-publicacao.txt na mesma pasta e de dois cliques neste. Das proximas
rem vezes, so este arquivo: a chave fica guardada em %USERPROFILE%\Navid-medicina.
rem Ele baixa (ou atualiza) o repositorio navid-medicina, que e privado: a sua conta do GitHub precisa ter sido
rem convidada. Nao precisa de uv nem de Node.js: as telas e o servidor sao montados no proprio Fly.
rem Quem criou o servidor usa o Navid-medicina-servidor.bat, que tambem faz a chave.
setlocal
set "REPO=https://github.com/murilobreve/navid-medicina.git"
set "RAMO=main"
rem enquanto o publicar-medicina.bat nao chega na main, ele esta nesta branch
set "RAMO2=claude/paginas-publicas"
set "SCRIPT=publicar-medicina.bat"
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
echo O repositorio e privado: na primeira vez abre uma janela para entrar na sua conta do GitHub,
echo que precisa ter sido convidada para o repositorio.
git clone --branch %RAMO% "%REPO%" "%PASTA%" || goto :erro
goto :conferir

:atualizar
echo.
echo Trazendo o mais novo da %RAMO% para %PASTA%...
echo (mudancas feitas a mao no codigo dessa pasta sao descartadas; o que e so deste computador fica)
git -C "%PASTA%" remote get-url origin >nul 2>nul || git -C "%PASTA%" remote add origin "%REPO%"
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
git -C "%PASTA%" fetch origin %RAMO% || goto :erro
git -C "%PASTA%" checkout -f -B %RAMO% FETCH_HEAD || goto :erro

:conferir
if exist "%PASTA%\%SCRIPT%" goto :chave
echo.
echo A %RAMO% ainda nao tem o %SCRIPT%: trazendo a branch %RAMO2%...
git -C "%PASTA%" config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"
git -C "%PASTA%" fetch origin %RAMO2% || goto :erro
git -C "%PASTA%" checkout -f -B %RAMO2% FETCH_HEAD || goto :erro
if not exist "%PASTA%\%SCRIPT%" goto :erro

:chave
rem a chave de publicacao que veio junto com este arquivo fica guardada na pasta do repositorio, fora do GitHub
if exist "%~dp0chave-de-publicacao.txt" copy /y "%~dp0chave-de-publicacao.txt" "%PASTA%\.fly-medicina-chave" >nul
echo.
call "%PASTA%\%SCRIPT%" chave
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
