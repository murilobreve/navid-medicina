@echo off
rem Navid Medicina do Trabalho num servidor do Fly.io para uma clinica USAR, sem dominio proprio (NOME.fly.dev),
rem de uma pasta separada, em qualquer PC com Windows.
rem Este arquivo funciona sozinho: copie so ele para o computador e de dois cliques.
rem Baixa (ou atualiza) o repositorio navid-medicina em %USERPROFILE%\Navid-medicina e roda de la o
rem publicar-medicina.bat, que cria o servidor no Fly (na primeira vez, perguntando o nome) e publica a versao nova.
rem Para atualizar o servidor depois, abra este arquivo de novo. O servidor de teste e o Navid de psicologia sao outros
rem apps e nao sao tocados.
rem Nao precisa de uv nem de Node.js: as telas e o servidor sao montados no proprio Fly.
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
echo O repositorio e privado: na primeira vez abre uma janela para entrar na sua conta do GitHub.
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
rem a chave da IA, para a Iris no servidor: a mesma das outras pastas do Navid, se houver.
rem Fica so neste computador; o publicar-medicina.bat pergunta antes de manda-la para o Fly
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
rem depois que este computador ja criou o servidor, da para escolher: publicar, ou fazer a chave para outra pessoa publicar
set "MODO="
if not exist "%PASTA%\.fly-medicina" goto :rodar
echo.
echo Este computador ja criou o servidor. O que voce quer fazer?
echo   1. Publicar a versao nova
echo   2. Criar a chave para outra pessoa poder publicar: um zip para mandar para ela
choice /c 12 /m "Escolha"
if errorlevel 2 set "MODO=criar-chave"
:rodar
echo.
call "%PASTA%\%SCRIPT%" %MODO%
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
