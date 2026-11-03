#!/usr/bin/env bash
# Publica a versão desta pasta no Fly.io (Mac ou Linux). Os dados da clínica continuam.
# Sem login no Fly? Deixe a chave de deploy num arquivo .fly-token nesta pasta.
set -e
cd "$(dirname "$0")"
command -v fly >/dev/null || { echo "Falta o programa do Fly: brew install flyctl"; exit 1; }
if grep -q '^app = "navid-consultorio"' fly.toml; then
  echo "O fly.toml ainda não tem o nome do app. Copie o fly.toml de quem criou o app."; exit 1
fi
# o fly.toml é o Navid de verdade, com os pacientes: só a main vai para ele (a branch da medicina do trabalho tem o
# publicar-teste-medicina.sh, que publica num app separado)
if [ -d .git ] && command -v git >/dev/null && [ "$(git rev-parse --abbrev-ref HEAD)" != main ]; then
  echo "Esta pasta está na branch $(git rev-parse --abbrev-ref HEAD). O publicar.sh publica no Navid de verdade, e só a partir da main."
  echo "Para testar a medicina do trabalho num servidor separado, use o publicar-teste-medicina.sh."; exit 1
fi
if [ -d .git ] && command -v git >/dev/null; then echo "1 de 3: trazendo as mudanças do GitHub..."; git pull --ff-only; fi
if command -v uv >/dev/null; then echo "2 de 3: rodando os testes..."; uv run pytest -q || { echo "Teste falhou: nada publicado."; exit 1; }; fi
echo "3 de 3: publicando no Fly..."
if [ -f .fly-token ]; then export FLY_API_TOKEN="$(tr -d '\r\n' < .fly-token)"; else fly auth whoami >/dev/null 2>&1 || fly auth login; fi
fly deploy --ha=false
fly status
