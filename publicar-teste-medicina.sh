#!/usr/bin/env bash
# Navid Medicina do Trabalho num servidor de TESTE no Fly.io (Mac ou Linux), em São Paulo, separado do Navid de verdade
# (navid-olattw). O mesmo que o publicar-teste-medicina.bat: na primeira vez entra na sua conta do Fly, cria o app e o
# disco, põe um código de cadastro, publica e, se você quiser, cria a clínica de exemplo lá; das próximas vezes traz as
# mudanças do GitHub e publica de novo, e os dados de teste ficam. O que é só deste computador (nome do app, código de
# cadastro, senha da clínica de exemplo) fica no arquivo .fly-teste-medicina, que não vai para o GitHub.
set -e
cd "$(dirname "$0")"
unset FLY_API_TOKEN  # a chave do publicar.sh (.fly-token) só publica o Navid de verdade: aqui vale o seu login no Fly
CONF=fly.medicina-teste.toml
LOCAL=.fly-teste-medicina

command -v fly >/dev/null || { echo "Falta o programa do Fly: brew install flyctl (ou curl -L https://fly.io/install.sh | sh)"; exit 1; }
na_main() {
  echo "Esta pasta não está na branch da medicina do trabalho. Rode, nesta pasta:"
  echo "  git fetch origin navid-medicina-do-trabalho && git checkout navid-medicina-do-trabalho"
  exit 1
}
if [ -d .git ] && command -v git >/dev/null; then
  ramo="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$ramo" = main ] || [ "$ramo" = HEAD ]; then na_main; fi
  echo "1 de 5: trazendo as mudanças do GitHub para a branch $ramo..."
  git pull --ff-only origin "$ramo"
fi
[ -f "$CONF" ] || na_main

APP="$(sed -n "s/^app = '\([^']*\)'.*/\1/p" "$CONF")"
PROD="$(sed -n "s/^app = '\([^']*\)'.*/\1/p" fly.toml)"
L_APP="" L_CODIGO="" L_SENHA="" L_IA=""
if [ -f "$LOCAL" ]; then
  while IFS='=' read -r k v; do
    case "$k" in APP | CODIGO | SENHA | IA) printf -v "L_$k" '%s' "${v%$'\r'}" ;; esac
  done < "$LOCAL"
fi
if [ -n "$L_APP" ]; then APP="$L_APP"; fi
if [ -z "$APP" ] || [ "$APP" = "$PROD" ]; then
  echo "O app de teste não pode ser o Navid de verdade ($PROD). Corrija ou apague o arquivo $LOCAL."
  exit 1
fi

guardar() {
  {
    echo "APP=$APP"
    if [ -n "$L_CODIGO" ]; then echo "CODIGO=$L_CODIGO"; fi
    if [ -n "$L_SENHA" ]; then echo "SENHA=$L_SENHA"; fi
    if [ -n "$L_IA" ]; then echo "IA=$L_IA"; fi
  } > "$LOCAL"
}
sortear() { LC_ALL=C tr -dc "$2" < /dev/urandom | head -c "$1"; }

echo
echo "2 de 5: entrando na sua conta do Fly..."
fly auth whoami >/dev/null 2>&1 || fly auth login

echo
echo "3 de 5: o app de teste $APP, o disco dos dados e o código de cadastro..."
while ! fly status -a "$APP" >/dev/null 2>&1 && ! fly apps create "$APP"; do
  echo "Não deu para criar o app $APP: o nome provavelmente já é de outra pessoa no Fly."
  echo "Escolha outro nome. Ele vira o endereço NOME.fly.dev. Use só letras minúsculas, números e hífen."
  while :; do
    read -rp "Nome: " APP
    if [[ "$APP" =~ ^[a-z0-9-]+$ ]] && [ "$APP" != "$PROD" ]; then break; fi
  done
done
guardar
if ! fly volumes list -a "$APP" 2>/dev/null | grep -q dados; then
  fly volumes create dados --region gru --size 1 --yes -a "$APP"
fi
# só cria clínica nova quem souber o código: o endereço fica aberto na internet
if [ -z "$L_CODIGO" ]; then L_CODIGO="$(sortear 8 ABCDEFGHJKLMNPQRSTUVWXYZ23456789)"; fi
fly secrets set "NAVID_CODIGO_CADASTRO=$L_CODIGO" -a "$APP" --stage
guardar

# a Íris (secretária com IA) precisa da chave da Anthropic: a mesma do dados/config-local.txt, se você quiser
CHAVE_IA=""
if [ -f dados/config-local.txt ]; then CHAVE_IA="$(tr -d '\r' < dados/config-local.txt | sed -n 's/^ANTHROPIC_API_KEY=//p' | tail -n 1)"; fi
if [ -n "$CHAVE_IA" ]; then
  if [ -z "$L_IA" ]; then
    read -rp "Copiar a chave da IA do dados/config-local.txt para o servidor de teste, para a Íris funcionar lá? (s/n) " r
    case "$r" in [sS]*) L_IA=sim ;; *) L_IA=nao ;; esac
    guardar
  fi
  if [ "$L_IA" = sim ]; then fly secrets set "ANTHROPIC_API_KEY=$CHAVE_IA" -a "$APP" --stage; fi
fi

echo
echo "4 de 5: publicando a versão desta pasta. A primeira vez leva uns 5 minutos..."
fly deploy -c "$CONF" -a "$APP" --ha=false

if [ -z "$L_SENHA" ]; then
  echo
  read -rp "5 de 5: pôr no servidor a clínica de exemplo, com empresas, colaboradores e exames de mentira? (s/n) " r
  case "$r" in
    [sS]*)
      senha="$(sortear 12 abcdefghjkmnpqrstuvwxyz23456789)"
      curl -fs -m 60 -o /dev/null "https://$APP.fly.dev/api/health" || true  # acorda o servidor, se ele já parou
      fly ssh console -a "$APP" -C "env NAVID_DEMO_SENHA=$senha DIVA_DB=/data/diva.db DIVA_TZ=America/Sao_Paulo /app/.venv/bin/python /app/ferramentas/exemplo_medicina_trabalho.py"
      L_SENHA="$senha"
      guardar
      ;;
  esac
fi

echo
echo "==============================================================="
echo "  Servidor de teste: https://$APP.fly.dev"
echo
echo "  Código para criar uma clínica nova: $L_CODIGO"
if [ -n "$L_SENHA" ]; then
  echo "  Clínica de exemplo: helena@ocupar.exemplo.com.br, senha $L_SENHA"
  echo "  As outras contas de exemplo estão no MEDICINA-DO-TRABALHO.md, com a mesma senha."
fi
echo "  O código de entrada aparece na própria tela: o servidor de teste não manda e-mail."
echo "  Tudo isso fica guardado no arquivo $LOCAL desta pasta."
echo "  Para apagar o servidor de teste e os dados dele: fly apps destroy $APP"
echo "==============================================================="
(open "https://$APP.fly.dev/entrar" || xdg-open "https://$APP.fly.dev/entrar") >/dev/null 2>&1 || true
