@echo off
rem Compara os modelos de IA no rascunho da evolucao, com sessoes inventadas. Gasta alguns centavos de dolar.
rem Usa a chave da IA de dados\config-local.txt. O resultado abre no navegador.
cd /d "%~dp0"
if exist "dados\config-local.txt" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("dados\config-local.txt") do set "%%A=%%B"
call uv run python ferramentas\comparar_rascunhos.py || goto :erro
for /f "delims=" %%F in ('dir /b /o-d "ferramentas\saida\comparacao-*.html" 2^>nul') do (start "" "ferramentas\saida\%%F" & goto :fim)
:fim
pause
goto :eof

:erro
echo.
echo Algo deu errado acima. Copie a mensagem e mande para o Claude.
pause
exit /b 1
