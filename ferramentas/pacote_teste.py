"""Monta o ZIP para alguém testar o Navid Medicina do Trabalho no próprio computador, sem GitHub, Git nem Node.js: as
telas já montadas (com o botão "Anotar" em toda tela), o servidor, a clínica de exemplo e os atalhos de dois cliques
para Windows e Mac. Na primeira vez o atalho instala o uv (que traz o Python sozinho), cria a clínica de exemplo e abre
o navegador. O que a pessoa anotar fica em dados/anotacoes-do-teste.txt, dentro da pasta do pacote.

    uv run python ferramentas/pacote_teste.py        # cria ferramentas/saida/Navid-Medicina-teste.zip

Precisa das telas instaláveis (npm --prefix web install). A senha do admin embutido não vai no pacote."""

from __future__ import annotations

import os
import re
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SAIDA = RAIZ / "ferramentas" / "saida"
PASTA = "Navid-Medicina"  # a pasta que aparece ao extrair o ZIP
PORTA = 8010              # longe da 8000 do Navid de sempre, para os dois poderem ficar abertos

BAT = r"""@echo off
rem Navid Medicina do Trabalho para testar neste computador. Dois cliques: abre no navegador, em http://127.0.0.1:{porta}
rem Na primeira vez (precisa de internet) instala o uv, que traz o Python sozinho, e cria a clinica de exemplo.
rem Os dados e as anotacoes ficam na pasta "dados", so neste computador. Para fechar o Navid, feche esta janela.
setlocal
cd /d "%~dp0"
if not exist "pyproject.toml" goto :extrair
rem programas instalados agora so entram no PATH de janelas novas: poe o caminho do uv ja nesta
set "PATH=%PATH%;%USERPROFILE%\.local\bin"

where uv >nul 2>nul
if not errorlevel 1 goto :tem_uv
echo Instalando o uv, o programa que roda o Navid...
powershell -NoProfile -ExecutionPolicy ByPass -Command "irm https://astral.sh/uv/install.ps1 | iex" || goto :erro
where uv >nul 2>nul || goto :reabrir
:tem_uv

rem o teste: entra sem codigo por e-mail e tem o botao Anotar em toda tela
set "NAVID_2FA=0"
set "NAVID_ANOTACOES=1"
rem a chave da IA, para a Iris, se quem mandou o pacote quiser: uma linha ANTHROPIC_API_KEY=... em dados\config-local.txt
if exist "dados\config-local.txt" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("dados\config-local.txt") do set "%%A=%%B"

echo 1 de 3: preparando o Navid. Na primeira vez leva alguns minutos...
call uv sync --frozen --no-dev || goto :erro
if exist "dados\navid.db" goto :ligar
echo.
echo 2 de 3: criando a clinica de exemplo...
call uv run --frozen --no-dev python ferramentas\exemplo_medicina_trabalho.py || goto :erro

:ligar
echo.
echo 3 de 3: ligando o Navid. O navegador abre sozinho em http://127.0.0.1:{porta}
echo Deixe esta janela aberta enquanto usa. Para fechar o Navid, feche esta janela.
echo Entre com helena@ocupar.exemplo.com.br e a senha navid-demo-1. Os outros acessos estao no LEIA-ME.txt.
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 150;$i++){{try{{Invoke-WebRequest -UseBasicParsing http://127.0.0.1:{porta}/api/health -TimeoutSec 2 | Out-Null; Start-Process 'http://127.0.0.1:{porta}/entrar'; break}}catch{{Start-Sleep 2}}}}"
uv run --frozen --no-dev uvicorn app.main:app --host 127.0.0.1 --port {porta}
echo.
echo O Navid parou. Se apareceu um erro acima, mande uma foto desta tela para quem te passou o Navid.
pause
exit /b 0

:extrair
echo Extraia o ZIP antes de abrir: clique com o botao direito no arquivo .zip, escolha "Extrair tudo"
echo e, na pasta que aparecer, de dois cliques em "Abrir Navid Medicina.bat".
pause
exit /b 1

:reabrir
echo.
echo Instalei o uv. Feche esta janela e abra este arquivo de novo.
pause
exit /b 1

:erro
echo.
echo Algo deu errado acima. Mande uma foto desta tela para quem te passou o Navid.
pause
exit /b 1
"""

COMMAND = r"""#!/bin/bash
# Navid Medicina do Trabalho para testar neste computador (Mac). Abre no navegador, em http://127.0.0.1:{porta}
# Na primeira vez (precisa de internet) instala o uv, que traz o Python sozinho, e cria a clínica de exemplo.
# Os dados e as anotações ficam na pasta "dados", só neste computador. Para fechar o Navid, feche esta janela.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:$PATH"
falhou() {{ echo; echo "Algo deu errado acima. Mande uma foto desta tela para quem te passou o Navid."; read -r -p "Aperte Enter para fechar. "; exit 1; }}
if ! command -v uv >/dev/null 2>&1; then
  echo "Instalando o uv, o programa que roda o Navid..."
  curl -LsSf https://astral.sh/uv/install.sh | sh || falhou
  export PATH="$HOME/.local/bin:$PATH"
fi
# o teste: entra sem código por e-mail e tem o botão Anotar em toda tela
export NAVID_2FA=0 NAVID_ANOTACOES=1
# a chave da IA, para a Íris, se quem mandou o pacote quiser: uma linha ANTHROPIC_API_KEY=... em dados/config-local.txt
if [ -f dados/config-local.txt ]; then
  while IFS='=' read -r k v; do
    case "$k" in '' | \#*) continue ;; esac
    export "$k=${{v%$'\r'}}"
  done < dados/config-local.txt
fi
echo "1 de 3: preparando o Navid. Na primeira vez leva alguns minutos..."
uv sync --frozen --no-dev || falhou
if [ ! -f dados/navid.db ]; then
  echo
  echo "2 de 3: criando a clínica de exemplo..."
  uv run --frozen --no-dev python ferramentas/exemplo_medicina_trabalho.py || falhou
fi
echo
echo "3 de 3: ligando o Navid. O navegador abre sozinho em http://127.0.0.1:{porta}"
echo "Deixe esta janela aberta enquanto usa. Para fechar o Navid, feche esta janela."
echo "Entre com helena@ocupar.exemplo.com.br e a senha navid-demo-1. Os outros acessos estão no LEIA-ME.txt."
( for i in $(seq 1 150); do curl -s -o /dev/null "http://127.0.0.1:{porta}/api/health" && {{ open "http://127.0.0.1:{porta}/entrar"; break; }}; sleep 2; done ) &
uv run --frozen --no-dev uvicorn app.main:app --host 127.0.0.1 --port {porta} || falhou
"""

LEIA_ME = """NAVID MEDICINA DO TRABALHO, VERSÃO DE TESTE

Esta é uma versão para testar no seu computador. Os dados são de mentira (uma clínica de exemplo, com empresas e
colaboradores inventados) e ficam só aqui, na pasta "dados". Nada vai para a internet.


COMO ABRIR

1. Extraia o ZIP antes: clique com o botão direito no arquivo .zip e escolha "Extrair tudo". Abra a pasta que aparecer.
2. Windows: dois cliques em "Abrir Navid Medicina.bat".
   Se aparecer "O Windows protegeu o computador", clique em "Mais informações" e depois em "Executar assim mesmo".
   Mac: dois cliques em "Abrir Navid Medicina.command". Se o Mac não deixar abrir, abra o Terminal, digite bash e um
   espaço, arraste o arquivo para a janela do Terminal e aperte Enter.
3. Na primeira vez precisa de internet e leva alguns minutos. Depois o Navid abre sozinho no navegador, no endereço
   http://127.0.0.1:{porta}
4. Deixe a janela preta aberta enquanto usa. Para fechar o Navid, feche essa janela. Para abrir de novo, repita o passo 2.


COMO ENTRAR (a senha de todos é navid-demo-1)

Responsável pela clínica (vê tudo)      helena@ocupar.exemplo.com.br
Médico do trabalho                      marcos@ocupar.exemplo.com.br
Enfermagem                              ana.enf@ocupar.exemplo.com.br
Fonoaudiologia                          bia.fono@ocupar.exemplo.com.br
Psicologia                              caio.psi@ocupar.exemplo.com.br
Engenharia de segurança                 davi.eng@ocupar.exemplo.com.br
Recepção                                rita.recepcao@ocupar.exemplo.com.br
Financeiro                              fabio.fin@ocupar.exemplo.com.br
RH da Metal Vale (portal da empresa)    rita.rh@metalvale.exemplo.com.br
RH do Bom Preço (portal da empresa)     joana.rh@bompreco.exemplo.com.br
Gerente do açougue do Bom Preço         sergio.acougue@bompreco.exemplo.com.br

Cada pessoa vê só o que a função dela permite. Para trocar de pessoa, saia pelo menu e entre com outro e-mail.
A Íris, a secretária com inteligência artificial, só responde com uma chave da IA, que esta versão não tem.


COMO ANOTAR O QUE VOCÊ MUDARIA

Em qualquer tela, clique em "Anotar", no canto de baixo à direita. Escreva do seu jeito e clique em "Guardar anotação".
A tela e a pessoa com quem você entrou ficam registradas junto.
No fim, clique em "Anotar" e depois em "Baixar as anotações", e mande o arquivo para quem te passou o Navid.
As anotações também ficam no arquivo anotacoes-do-teste.txt, dentro da pasta "dados".


PARA RECOMEÇAR DO ZERO

Feche o Navid, apague a pasta "dados" e abra de novo. As anotações estão nessa pasta: mande antes de apagar.
"""


def telas(destino: Path) -> None:
    """As telas com o botão Anotar (VITE_ANOTACOES=1), montadas fora de web/dist: a pasta do Navid de sempre não muda."""
    npm = shutil.which("npm") or sys.exit("Falta o Node.js (npm) para montar as telas.")
    if not (RAIZ / "web" / "node_modules").exists():
        subprocess.run([npm, "--prefix", "web", "install", "--no-audit", "--no-fund"], cwd=RAIZ, check=True)
    env = {**os.environ, "VITE_ANOTACOES": "1"}
    subprocess.run([npm, "--prefix", "web", "run", "build", "--", "--outDir", str(destino), "--emptyOutDir"], cwd=RAIZ, check=True, env=env)


def arquivos_do_servidor() -> list[str]:
    """O servidor como está nesta pasta (com o que ainda não foi para o Git), sem o que o .gitignore deixa de fora."""
    r = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard", "app"], cwd=RAIZ, check=True, capture_output=True, text=True)
    return sorted(p for p in r.stdout.splitlines() if (RAIZ / p).is_file() and "__pycache__" not in p)


def sem_senha_do_admin(codigo: str) -> str:
    """O admin embutido fica com uma senha que ninguém sabe: o hash da senha de verdade não sai daqui."""
    novo, n = re.subn(r'ADMIN_SENHA_CODIGO = "scrypt\$[0-9a-f]+\$[0-9a-f]+"',
                      f'ADMIN_SENHA_CODIGO = "scrypt${secrets.token_hex(16)}${secrets.token_hex(32)}"', codigo)
    if n != 1:
        sys.exit("Não achei a senha do admin embutido em app/central.py: confira antes de mandar o pacote.")
    return novo


def main() -> None:
    SAIDA.mkdir(parents=True, exist_ok=True)
    zip_ = SAIDA / "Navid-Medicina-teste.zip"
    with tempfile.TemporaryDirectory() as tmp:
        dist = Path(tmp) / "dist"
        print("Montando as telas com o botão Anotar...")
        telas(dist)
        print("Juntando o pacote...")
        entradas: list[tuple[str, bytes, int]] = []  # caminho no ZIP, conteúdo, permissões
        for rel in arquivos_do_servidor():
            dados = (RAIZ / rel).read_bytes()
            if rel == "app/central.py":
                dados = sem_senha_do_admin(dados.decode("utf-8")).encode("utf-8")
            entradas.append((rel, dados, 0o644))
        for rel in ("pyproject.toml", "uv.lock", ".python-version", "ferramentas/exemplo_medicina_trabalho.py"):
            entradas.append((rel, (RAIZ / rel).read_bytes(), 0o644))
        for p in sorted(dist.rglob("*")):
            if p.is_file():
                entradas.append(("web/dist/" + p.relative_to(dist).as_posix(), p.read_bytes(), 0o644))
        entradas.append(("Abrir Navid Medicina.bat", BAT.format(porta=PORTA).replace("\n", "\r\n").encode("ascii"), 0o644))
        entradas.append(("Abrir Navid Medicina.command", COMMAND.format(porta=PORTA).encode("utf-8"), 0o755))
        entradas.append(("LEIA-ME.txt", LEIA_ME.format(porta=PORTA).replace("\n", "\r\n").encode("utf-8-sig"), 0o644))
        if zip_.exists():
            zip_.unlink()
        with zipfile.ZipFile(zip_, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for rel, dados, modo in entradas:
                info = zipfile.ZipInfo(f"{PASTA}/{rel}", date_time=(2026, 1, 1, 0, 0, 0))
                info.create_system = 3  # Unix: o Mac respeita o modo de execução do .command
                info.external_attr = (stat.S_IFREG | modo) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, dados)
    print(f"Pronto: {zip_.relative_to(RAIZ)} ({zip_.stat().st_size / 1e6:.1f} MB, {len(entradas)} arquivos)")


if __name__ == "__main__":
    main()
