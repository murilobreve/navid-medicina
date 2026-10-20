@echo off
rem Navid Plataforma de Psicologia, VERSAO NOVA (ai-branch), em qualquer PC com Windows.
rem Baixa (ou atualiza) e roda em http://localhost:8000. Este arquivo funciona sozinho:
rem copie so ele para o computador e de dois cliques.
rem Fica numa pasta separada (%USERPROFILE%\Navid-ai), com dados proprios: a instalacao da main continua como esta.
rem Na primeira vez pede a chave da IA (Anthropic) e o ID do workspace; ficam so neste computador,
rem em Navid-ai\dados\config-local.txt. Para trocar depois, edite ou apague esse arquivo.
rem O que e novo nesta versao:
rem   Financeiro com Visao geral (dia, semana, mes), Fluxo de caixa, Cobranca, Custos e Tributos;
rem   convenios (lote, guias, glosas), Carne-Leao com o redutor de 2026, Receita Saude, simulador e calendario fiscal;
rem   Agenda inteligente (eventos pessoais, contas na agenda, pedidos do site em tempo real, sugestoes de horario);
rem   Pendencias do dia; tarefas e questionarios dentro de cada paciente;
rem   Meu site com 6 passos opcionais, fotos com recorte e zoom, artigos com banner;
rem   Importar dados (planilhas, exportacoes, fotos, calendario) e Pedidos de IA com compra pelo Pix.
setlocal
set "REPO=https://github.com/murilobreve/navid.git"
set "RAMO=ai-branch"
set "PASTA=%USERPROFILE%\Navid-ai"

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
echo Baixando a versao nova do Navid (%RAMO%) para %PASTA%...
echo O repositorio e privado: na primeira vez abre uma janela para entrar na sua conta do GitHub.
git clone --branch %RAMO% "%REPO%" "%PASTA%" || goto :erro
goto :configurar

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
if exist "%CFG%" findstr /b /c:"ANTHROPIC_API_KEY=" "%CFG%" >nul && goto :rodar
echo.
echo ===============================================================
echo  A IA do Navid (site, artigos, personalizacao, importacao, evolucao)
echo ===============================================================
echo Cole a chave da Anthropic (comeca com sk-ant-) e aperte Enter.
echo Sem chave, aperte so Enter: o Navid abre sem a IA e pergunta de novo na proxima vez.
set "CHAVE="
set /p "CHAVE=Chave: "
if not defined CHAVE goto :rodar
echo.
echo Agora o ID do workspace (comeca com wrkspc_). Fica em console.anthropic.com,
echo Settings, Workspaces. Se a sua chave ja for de um workspace, aperte so Enter.
set "WS="
set /p "WS=Workspace: "
> "%CFG%" echo # configuracoes deste computador: NOME=valor, uma por linha (o Navid le ao abrir)
>> "%CFG%" echo ANTHROPIC_API_KEY=%CHAVE%
if defined WS (>> "%CFG%" echo ANTHROPIC_WORKSPACE_ID=%WS%)
echo Guardado em %CFG%.

:rodar
echo.
echo Se a versao antiga estiver aberta, feche a janela dela antes: as duas usam a porta 8000.
echo O admin embutido entra em http://localhost:8000/entrar com o seu e-mail de admin e a senha de sempre.
echo Os codigos do cadastro e do entrar aparecem na propria tela, em "Modo de teste".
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
