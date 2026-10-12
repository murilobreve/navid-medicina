#!/usr/bin/env bash
# Navid no seu computador (Mac ou Linux): instala o que falta, monta as telas e abre http://localhost:8000
# Os dados ficam na pasta "dados", só neste computador. Para parar, Ctrl+C.
set -e
cd "$(dirname "$0")"

if ! command -v uv >/dev/null 2>&1; then
  echo "Falta o uv. Rode no terminal:"
  echo "  curl -LsSf https://astral.sh/uv/install.sh | sh"
  echo "Depois feche e abra o terminal e rode este arquivo de novo."
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "Falta o Node.js. Instale a versão LTS em https://nodejs.org e rode este arquivo de novo."
  exit 1
fi

echo "1 de 3: instalando o Python e as bibliotecas do servidor..."
uv sync
echo "2 de 3: instalando e montando as telas..."
npm --prefix web install
npm --prefix web run build
echo "3 de 3: ligando o servidor. O navegador abre sozinho quando ele estiver pronto."
# abre o navegador só quando http://localhost:8000 responder
( for i in $(seq 1 150); do curl -s -o /dev/null http://localhost:8000/api/health && { (open http://localhost:8000 || xdg-open http://localhost:8000) >/dev/null 2>&1; break; }; sleep 2; done ) &
exec uv run uvicorn app.main:app --port 8000
