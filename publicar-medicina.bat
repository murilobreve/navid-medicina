@echo off
rem Navid Medicina do Trabalho num servidor para uma clinica USAR, no Fly.io, em Sao Paulo, ainda sem dominio proprio:
rem o endereco fica https://NOME.fly.dev.
rem Primeira vez: entra na sua conta do Fly, pergunta o nome do servidor, cria o app e o disco, sorteia o codigo de
rem cadastro e a chave mestra e publica. Das proximas vezes: traz as mudancas do GitHub e publica de novo; os dados ficam.
rem O que e so deste computador (nome do app, codigo de cadastro, chave mestra) fica no arquivo .fly-medicina desta
rem pasta, que nao vai para o GitHub. Guarde uma copia dele.
rem De outra pasta, sem ter baixado o repositorio: Navid-medicina-servidor.bat.
rem O servidor de teste, com a clinica de exemplo, e outro: publicar-teste-medicina.bat.
rem
rem Outra pessoa tambem pode publicar, sem a sua conta do Fly:
rem   publicar-medicina.bat criar-chave   voce, o dono: cria uma chave que so publica neste app e monta o zip para mandar
rem   publicar-medicina.bat chave         a outra pessoa: publica com essa chave (o Navid-medicina-atualizar.bat faz isso)
setlocal EnableExtensions
cd /d "%~dp0"
rem uma chave de deploy deixada no ambiente pode ser de outro app: aqui vale o seu login no Fly
set "FLY_API_TOKEN="
rem o programa do Fly recem-instalado so entra no PATH de janelas novas: poe o caminho dele ja nesta. E o flyctl,
rem que o instalador sempre cria (o atalho fly depende de aceitar o pedido de permissao do Windows)
set "PATH=%PATH%;%USERPROFILE%\.fly\bin"
set "CONF=fly.medicina.toml"
set "LOCAL=.fly-medicina"
rem o app do Navid de psicologia, com os pacientes: este script nunca publica nele
set "PROD=navid-olattw"
set "MODO=%~1"
set "CHAVE_ARQ=.fly-medicina-chave"

where flyctl >nul 2>nul
if not errorlevel 1 goto :tem_fly
echo Instalando o programa do Fly. Se o Windows pedir permissao, pode aceitar...
powershell -NoProfile -ExecutionPolicy Bypass -Command "iwr https://fly.io/install.ps1 -useb | iex"
where flyctl >nul 2>nul
if errorlevel 1 goto :reabrir
:tem_fly

if defined NAVID_ATUALIZADO goto :configuracao
if not exist .git goto :configuracao
where git >nul 2>nul
if errorlevel 1 goto :configuracao
set "BRANCH="
for /f "delims=" %%B in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%B"
if /i "%BRANCH%"=="HEAD" goto :sem_branch
echo Trazendo as mudancas do GitHub para a branch %BRANCH%...
rem as mudancas podem trocar este proprio arquivo, e o Windows le um .bat aos poucos: por isso ele comeca de novo
rem depois de atualizar, e este bloco entre parenteses, lido inteiro de uma vez, e a ultima coisa que a versao antiga faz
set "NAVID_ATUALIZADO=1"
(
  call git pull --ff-only origin %BRANCH% || goto :erro
  call "%~f0" %*
  exit /b
)

:configuracao
if not exist "%CONF%" goto :sem_branch
if /i "%MODO%"=="chave" goto :com_chave
set "APP="
set "NOVO="
set "L_APP="
set "L_CODIGO="
set "L_CHAVE="
set "L_IA="
if exist "%LOCAL%" for /f "usebackq tokens=1,* delims==" %%A in ("%LOCAL%") do set "L_%%A=%%B"
if /i "%L_APP%"=="%PROD%" goto :e_producao

echo.
echo 1 de 3: entrando na sua conta do Fly, pode abrir o navegador...
flyctl auth whoami >nul 2>nul
if errorlevel 1 call flyctl auth login
flyctl auth whoami >nul 2>nul
if errorlevel 1 goto :erro
if /i "%MODO%"=="criar-chave" goto :criar_chave

echo.
echo 2 de 3: o app, o disco dos dados, o codigo de cadastro e a chave mestra...
if not defined L_APP goto :perguntar
set "APP=%L_APP%"
goto :conferir

:perguntar
echo.
echo Que nome o servidor vai ter? Ele vira o endereco NOME.fly.dev, por exemplo clinica-do-joao.
echo Use so letras minusculas, numeros e hifen.
:nome
set "APP="
set /p "APP=Nome: "
if not defined APP goto :nome
echo %APP%| findstr /r /x "[a-z0-9-]*" >nul
if errorlevel 1 goto :nome
if /i "%APP%"=="%PROD%" goto :nome

:conferir
flyctl status -a %APP% >nul 2>nul
if errorlevel 1 goto :criar
rem o app ja existe na sua conta: se o nome veio do arquivo, e o deste servidor; se foi digitado agora, confirma
if defined L_APP goto :app_ok
choice /c SN /m "O app %APP% ja existe na sua conta do Fly. Publicar o Navid Medicina do Trabalho nele"
if errorlevel 2 goto :perguntar
goto :app_ok

:criar
call flyctl apps create %APP%
if errorlevel 1 goto :nome_ocupado
set "NOVO=1"
goto :app_ok

:nome_ocupado
echo.
echo Nao deu para criar o app %APP%. Se a mensagem acima fala de cartao ou de pagamento, cadastre um cartao em
echo https://fly.io/dashboard e abra este arquivo de novo. Se nao, o nome ja e de outra pessoa no Fly: escolha outro.
set "L_APP="
goto :perguntar

:app_ok
set "L_APP=%APP%"
rem a chave mestra cifra o que e mais sensivel no banco. So num app criado agora: num servidor que ja rodou sem ela,
rem uma chave nova deixaria de abrir o que ja foi cifrado
if not defined NOVO goto :chave_ok
if defined L_CHAVE goto :chave_ok
call :chave
if not defined L_CHAVE goto :erro
:chave_ok
call :guardar
flyctl volumes list -a %APP% 2>nul | findstr /c:"dados" >nul
if not errorlevel 1 goto :disco_ok
call flyctl volumes create dados --region gru --size 1 --yes -a %APP% || goto :erro
:disco_ok
rem so cria clinica nova quem souber o codigo: o endereco fica aberto na internet
if not defined L_CODIGO call :sortear 8 L_CODIGO ABCDEFGHJKLMNPQRSTUVWXYZ23456789
if not defined L_CODIGO goto :erro
call :guardar
set "SEGREDOS=NAVID_CODIGO_CADASTRO=%L_CODIGO%"
if defined L_CHAVE set "SEGREDOS=%SEGREDOS% NAVID_CHAVE_MESTRA=%L_CHAVE%"
call flyctl secrets set %SEGREDOS% -a %APP% --stage || goto :erro

rem a Iris (secretaria com IA) precisa da chave da Anthropic: a mesma do dados\config-local.txt, se voce quiser
set "CHAVE_IA="
if exist "dados\config-local.txt" for /f "usebackq tokens=1,* delims==" %%A in ("dados\config-local.txt") do if /i "%%A"=="ANTHROPIC_API_KEY" set "CHAVE_IA=%%B"
if not defined CHAVE_IA goto :ia_ok
if defined L_IA goto :ia_decidida
echo.
echo A Iris (a secretaria com IA) so funciona no servidor com a sua chave da Anthropic. O uso sai na sua conta de la.
choice /c SN /m "Copiar a chave da IA do dados\config-local.txt para este servidor"
if errorlevel 2 (set "L_IA=nao") else set "L_IA=sim"
call :guardar
:ia_decidida
if /i not "%L_IA%"=="sim" goto :ia_ok
call flyctl secrets set ANTHROPIC_API_KEY=%CHAVE_IA% -a %APP% --stage || goto :erro
:ia_ok

echo.
echo 3 de 3: publicando a versao desta pasta. A primeira vez leva uns 5 minutos...
call flyctl deploy -c "%CONF%" -a %APP% --ha=false || goto :erro

echo.
echo ===============================================================
echo   Navid Medicina do Trabalho no ar: https://%APP%.fly.dev
echo.
echo   Para criar a clinica: https://%APP%.fly.dev/criar
echo   Codigo de cadastro: %L_CODIGO%
echo   So cria clinica nova quem tiver esse codigo. Depois de criada, a equipe entra em https://%APP%.fly.dev/entrar
echo.
echo   Este servidor ainda nao manda e-mail: a entrada e so com senha, e "esqueci a senha" nao funciona.
echo   Vale ligar o aplicativo autenticador em Configuracoes, Seguranca.
echo.
if defined L_CHAVE echo   O arquivo %LOCAL% desta pasta guarda o nome do app, o codigo e a CHAVE MESTRA: faca uma copia dele.
if not defined L_CHAVE echo   Este app ja existia: a chave mestra dele nao foi criada por este computador.
echo   Versao nova: abra este arquivo de novo. Os dados ficam.
echo   Para outra pessoa poder publicar sem a sua conta do Fly: publicar-medicina.bat criar-chave
echo   Para apagar o servidor e TUDO o que tem nele: flyctl apps destroy %APP%
echo ===============================================================
start "" https://%APP%.fly.dev/criar
pause
exit /b 0

:com_chave
rem outra pessoa publica com a chave que o dono do servidor mandou: ela so vale para aquele app, e quem publica
rem nao precisa de conta no Fly
set "K_APP="
set "K_TOKEN="
if exist "%CHAVE_ARQ%" for /f "usebackq tokens=1,* delims==" %%A in ("%CHAVE_ARQ%") do set "K_%%A=%%B"
if not defined K_APP goto :sem_chave
if not defined K_TOKEN goto :sem_chave
if /i "%K_APP%"=="%PROD%" goto :e_producao
set "APP=%K_APP%"
set "FLY_API_TOKEN=%K_TOKEN%"
echo.
echo Publicando a versao desta pasta no servidor %APP%. Leva uns 5 minutos...
call flyctl deploy -c "%CONF%" -a %APP% --ha=false || goto :erro_chave
echo.
echo ===============================================================
echo   Versao nova no ar: https://%APP%.fly.dev
echo   Para publicar de novo, abra o mesmo arquivo. Os dados ficam.
echo ===============================================================
pause
exit /b 0

:sem_chave
echo.
echo Falta a chave de publicacao. Quem cuida do servidor manda um arquivo chave-de-publicacao.txt:
echo ponha esse arquivo na mesma pasta do Navid-medicina-atualizar.bat e abra o .bat de novo.
pause
exit /b 1

:erro_chave
echo.
echo Nao deu para publicar. Se a mensagem acima fala de token ou de autorizacao (unauthorized), a chave venceu
echo ou foi cancelada: peca outra a quem cuida do servidor. Se nao, copie a mensagem e mande para o Claude.
pause
exit /b 1

:criar_chave
rem o dono do servidor cria uma chave que so publica neste app e monta o zip que a outra pessoa abre
if not defined L_APP goto :sem_servidor
set "APP=%L_APP%"
set "SAIDA=ferramentas\saida"
set "KIT=%SAIDA%\publicar-%APP%"
set "ZIP=%SAIDA%\Navid-medicina-publicar-%APP%.zip"
if not exist "Navid-medicina-atualizar.bat" goto :sem_branch
echo.
echo Criando uma chave que so publica no servidor %APP%, valida por 1 ano...
if exist "%KIT%" rd /s /q "%KIT%"
mkdir "%KIT%" || goto :erro
call flyctl tokens create deploy -a %APP% -x 8760h -n publicar-de-outro-computador > "%KIT%\chave.tmp"
if errorlevel 1 goto :erro
set "TOKEN="
for /f "usebackq delims=" %%T in (`findstr /b /c:"FlyV1" "%KIT%\chave.tmp"`) do set "TOKEN=%%T"
del "%KIT%\chave.tmp" >nul 2>nul
if not defined TOKEN goto :erro
> "%KIT%\chave-de-publicacao.txt" echo APP=%APP%
>> "%KIT%\chave-de-publicacao.txt" echo TOKEN=%TOKEN%
copy /y "Navid-medicina-atualizar.bat" "%KIT%\" >nul || goto :erro
if exist "%ZIP%" del "%ZIP%"
powershell -NoProfile -Command "Compress-Archive -Force -Path '%KIT%\*' -DestinationPath '%ZIP%'" || goto :erro
rd /s /q "%KIT%"
echo.
echo ===============================================================
echo   Pronto: %CD%\%ZIP%
echo.
echo   Mande esse zip para quem vai publicar. A pessoa extrai os dois arquivos numa pasta e abre o
echo   Navid-medicina-atualizar.bat. Ela precisa de uma conta do GitHub convidada para o repositorio
echo   navid-medicina, e nao precisa de conta no Fly.
echo.
echo   Quem tiver esse zip publica versoes no servidor %APP% (e so nele) por 1 ano. Nao mande para mais ninguem.
echo   Para cancelar a chave: flyctl tokens list -a %APP%   e depois   flyctl tokens revoke ID
echo ===============================================================
explorer /select,"%CD%\%ZIP%"
pause
exit /b 0

:sem_servidor
echo.
echo Este computador ainda nao criou o servidor: abra primeiro o publicar-medicina.bat, sem nada depois do nome.
pause
exit /b 1

:reabrir
echo.
echo Instalei o programa do Fly. Feche esta janela e abra este arquivo de novo.
pause
exit /b 0

:sem_branch
echo Esta pasta nao esta numa branch do Navid Medicina do Trabalho com o %CONF%. No terminal, nesta pasta, rode:
echo   git checkout main
echo e abra este arquivo de novo.
pause
exit /b 1

:e_producao
echo O app %PROD% e o Navid de psicologia, com os pacientes. Este servidor precisa ser outro app.
echo Corrija ou apague o arquivo %LOCAL% e abra este arquivo de novo.
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
echo Pode abrir este arquivo de novo depois: ele continua de onde parou.
pause
exit /b 1

rem ---------------------------------------------------------------- ajudantes
:guardar
> "%LOCAL%" echo APP=%APP%
if defined L_CODIGO >> "%LOCAL%" echo CODIGO=%L_CODIGO%
if defined L_CHAVE >> "%LOCAL%" echo CHAVE=%L_CHAVE%
if defined L_IA >> "%LOCAL%" echo IA=%L_IA%
exit /b 0

:sortear
rem %1 caracteres sorteados de %3, na variavel %2
set "%2="
powershell -NoProfile -Command "$s='%3'; $b=New-Object byte[] %1; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $s[$_ %% $s.Length] }) | Set-Content -NoNewline -Encoding ascii '%TEMP%\navid-sorteio.txt'"
set /p %2=<"%TEMP%\navid-sorteio.txt"
del "%TEMP%\navid-sorteio.txt" >nul 2>nul
exit /b 0

:chave
rem 32 bytes sorteados, em base64 sem os caracteres que atrapalham numa linha de comando
set "L_CHAVE="
powershell -NoProfile -Command "$b=New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b).Replace('+','-').Replace('/','_').TrimEnd('=') | Set-Content -NoNewline -Encoding ascii '%TEMP%\navid-sorteio.txt'"
set /p L_CHAVE=<"%TEMP%\navid-sorteio.txt"
del "%TEMP%\navid-sorteio.txt" >nul 2>nul
exit /b 0
