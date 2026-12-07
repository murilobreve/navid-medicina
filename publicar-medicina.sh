#!/usr/bin/env bash
# Navid Medicina do Trabalho num servidor para uma clínica USAR, no Fly.io (Mac ou Linux), em São Paulo, ainda sem
# domínio próprio: o endereço fica https://NOME.fly.dev. O mesmo que o publicar-medicina.bat: na primeira vez entra na
# sua conta do Fly, pergunta o nome do servidor, cria o app e o disco, sorteia o código de cadastro e a chave mestra e
# publica; das próximas vezes traz as mudanças do GitHub e publica de novo, e os dados ficam. O que é só deste computador
# (nome do app, código de cadastro, chave mestra) fica no arquivo .fly-medicina, que não vai para o GitHub: guarde uma
# cópia dele. O servidor de teste, com a clínica de exemplo, é outro: publicar-teste-medicina.sh.
#
# Outra pessoa também pode publicar, sem a sua conta do Fly:
#   ./publicar-medicina.sh criar-chave   você, o dono: cria uma chave que só publica neste app e monta o zip para mandar
#   ./publicar-medicina.sh chave         a outra pessoa: publica com essa chave, guardada no arquivo .fly-medicina-chave
set -e
cd "$(dirname "$0")"
unset FLY_API_TOKEN  # uma chave de deploy deixada no ambiente pode ser de outro app: aqui vale o seu login no Fly
CONF=fly.medicina.toml
LOCAL=.fly-medicina
PROD=navid-olattw  # o app do Navid de psicologia, com os pacientes: este script nunca publica nele
MODO="${1:-}"
CHAVE_ARQ=.fly-medicina-chave

command -v fly >/dev/null || { echo "Falta o programa do Fly: brew install flyctl (ou curl -L https://fly.io/install.sh | sh)"; exit 1; }
sem_branch() {
  echo "Esta pasta não está numa branch do Navid Medicina do Trabalho com o $CONF. Rode, nesta pasta: git checkout main"
  exit 1
}
if [ -z "${NAVID_ATUALIZADO:-}" ] && [ -d .git ] && command -v git >/dev/null; then
  ramo="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$ramo" = HEAD ]; then sem_branch; fi
  echo "Trazendo as mudanças do GitHub para a branch $ramo..."
  git pull --ff-only origin "$ramo"
  # as mudanças podem trocar este próprio arquivo, que o bash lê aos poucos: ele começa de novo depois de atualizar
  NAVID_ATUALIZADO=1 exec "./$(basename "$0")" "$@"
fi
[ -f "$CONF" ] || sem_branch

if [ "$MODO" = chave ]; then
  # outra pessoa publica com a chave que o dono do servidor mandou: ela só vale para aquele app, e quem publica não
  # precisa de conta no Fly
  K_APP="" K_TOKEN=""
  if [ -f "$CHAVE_ARQ" ]; then
    while IFS='=' read -r k v; do
      case "$k" in APP | TOKEN) printf -v "K_$k" '%s' "${v%$'\r'}" ;; esac
    done < "$CHAVE_ARQ"
  fi
  if [ -z "$K_APP" ] || [ -z "$K_TOKEN" ]; then
    echo "Falta a chave de publicação. Quem cuida do servidor manda um arquivo chave-de-publicacao.txt:"
    echo "copie esse arquivo para esta pasta com o nome $CHAVE_ARQ e rode de novo."
    exit 1
  fi
  if [ "$K_APP" = "$PROD" ]; then echo "O app $PROD é o Navid de psicologia: este script nunca publica nele."; exit 1; fi
  echo
  echo "Publicando a versão desta pasta no servidor $K_APP. Leva uns 5 minutos..."
  if ! FLY_API_TOKEN="$K_TOKEN" fly deploy -c "$CONF" -a "$K_APP" --ha=false; then
    echo
    echo "Não deu para publicar. Se a mensagem acima fala de token ou de autorização (unauthorized), a chave venceu"
    echo "ou foi cancelada: peça outra a quem cuida do servidor."
    exit 1
  fi
  echo
  echo "Versão nova no ar: https://$K_APP.fly.dev"
  exit 0
fi

APP="" NOVO="" L_APP="" L_CODIGO="" L_CHAVE="" L_IA=""
if [ -f "$LOCAL" ]; then
  while IFS='=' read -r k v; do
    case "$k" in APP | CODIGO | CHAVE | IA) printf -v "L_$k" '%s' "${v%$'\r'}" ;; esac
  done < "$LOCAL"
fi
if [ "$L_APP" = "$PROD" ]; then
  echo "O app $PROD é o Navid de psicologia, com os pacientes. Este servidor precisa ser outro app."
  echo "Corrija ou apague o arquivo $LOCAL."
  exit 1
fi

guardar() {
  {
    echo "APP=$APP"
    if [ -n "$L_CODIGO" ]; then echo "CODIGO=$L_CODIGO"; fi
    if [ -n "$L_CHAVE" ]; then echo "CHAVE=$L_CHAVE"; fi
    if [ -n "$L_IA" ]; then echo "IA=$L_IA"; fi
  } > "$LOCAL"
}
sortear() { LC_ALL=C tr -dc "$2" < /dev/urandom | head -c "$1"; }
perguntar() {
  echo
  echo "Que nome o servidor vai ter? Ele vira o endereço NOME.fly.dev, por exemplo clinica-do-joao."
  echo "Use só letras minúsculas, números e hífen."
  while :; do
    read -rp "Nome: " APP
    if [[ "$APP" =~ ^[a-z0-9-]+$ ]] && [ "$APP" != "$PROD" ]; then break; fi
  done
}

echo
echo "1 de 3: entrando na sua conta do Fly..."
fly auth whoami >/dev/null 2>&1 || fly auth login

if [ "$MODO" = criar-chave ]; then
  # o dono do servidor cria uma chave que só publica neste app e monta o zip que a outra pessoa abre
  if [ -z "$L_APP" ]; then echo "Este computador ainda não criou o servidor: rode primeiro ./publicar-medicina.sh"; exit 1; fi
  kit="ferramentas/saida/publicar-$L_APP"
  zip="ferramentas/saida/Navid-medicina-publicar-$L_APP.zip"
  echo
  echo "Criando uma chave que só publica no servidor $L_APP, válida por 1 ano..."
  token="$(fly tokens create deploy -a "$L_APP" -x 8760h -n publicar-de-outro-computador | grep '^FlyV1' | tail -n 1)"
  [ -n "$token" ] || { echo "O Fly não devolveu a chave."; exit 1; }
  rm -rf "$kit" "$zip"
  mkdir -p "$kit"
  (umask 077; printf 'APP=%s\r\nTOKEN=%s\r\n' "$L_APP" "$token" > "$kit/chave-de-publicacao.txt")
  cp Navid-medicina-atualizar.bat "$kit/"
  if command -v zip >/dev/null && (cd "$kit" && zip -q "../$(basename "$zip")" ./*); then
    rm -rf "$kit"
    pronto="$zip"
  else
    pronto="$kit (os dois arquivos; faça um zip deles)"
  fi
  echo
  echo "==============================================================="
  echo "  Pronto: $pronto"
  echo
  echo "  Mande para quem vai publicar. No Windows, a pessoa extrai os dois arquivos numa pasta e abre o"
  echo "  Navid-medicina-atualizar.bat; no Mac ou Linux, copia o chave-de-publicacao.txt para a pasta do"
  echo "  repositório com o nome $CHAVE_ARQ e roda ./publicar-medicina.sh chave."
  echo "  Ela precisa de uma conta do GitHub convidada para o repositório navid-medicina, e não precisa de conta no Fly."
  echo
  echo "  Quem tiver essa chave publica versões no servidor $L_APP (e só nele) por 1 ano. Não mande para mais ninguém."
  echo "  Para cancelar a chave: fly tokens list -a $L_APP   e depois   fly tokens revoke ID"
  echo "==============================================================="
  exit 0
fi

echo
echo "2 de 3: o app, o disco dos dados, o código de cadastro e a chave mestra..."
APP="$L_APP"
if [ -z "$APP" ]; then perguntar; fi
while :; do
  if fly status -a "$APP" >/dev/null 2>&1; then
    # o app já existe na sua conta: se o nome veio do arquivo, é o deste servidor; se foi digitado agora, confirma
    if [ -n "$L_APP" ]; then break; fi
    read -rp "O app $APP já existe na sua conta do Fly. Publicar o Navid Medicina do Trabalho nele? (s/n) " r
    case "$r" in [sS]*) break ;; esac
  elif fly apps create "$APP"; then
    NOVO=1
    break
  else
    echo
    echo "Não deu para criar o app $APP. Se a mensagem acima fala de cartão ou de pagamento, cadastre um cartão em"
    echo "https://fly.io/dashboard e rode de novo. Se não, o nome já é de outra pessoa no Fly: escolha outro."
    L_APP=""
  fi
  perguntar
done
L_APP="$APP"
# a chave mestra cifra o que é mais sensível no banco. Só num app criado agora: num servidor que já rodou sem ela, uma
# chave nova deixaria de abrir o que já foi cifrado
if [ -n "$NOVO" ] && [ -z "$L_CHAVE" ]; then
  L_CHAVE="$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')"
  [ "${#L_CHAVE}" = 43 ] || { echo "Não consegui sortear a chave mestra."; exit 1; }
fi
guardar
if ! fly volumes list -a "$APP" 2>/dev/null | grep -q dados; then
  fly volumes create dados --region gru --size 1 --yes -a "$APP"
fi
# só cria clínica nova quem souber o código: o endereço fica aberto na internet
if [ -z "$L_CODIGO" ]; then L_CODIGO="$(sortear 8 ABCDEFGHJKLMNPQRSTUVWXYZ23456789)"; fi
guardar
segredos=("NAVID_CODIGO_CADASTRO=$L_CODIGO")
if [ -n "$L_CHAVE" ]; then segredos+=("NAVID_CHAVE_MESTRA=$L_CHAVE"); fi
fly secrets set "${segredos[@]}" -a "$APP" --stage

# a Íris (secretária com IA) precisa da chave da Anthropic: a mesma do dados/config-local.txt, se você quiser
CHAVE_IA=""
if [ -f dados/config-local.txt ]; then CHAVE_IA="$(tr -d '\r' < dados/config-local.txt | sed -n 's/^ANTHROPIC_API_KEY=//p' | tail -n 1)"; fi
if [ -n "$CHAVE_IA" ]; then
  if [ -z "$L_IA" ]; then
    echo
    echo "A Íris (a secretária com IA) só funciona no servidor com a sua chave da Anthropic. O uso sai na sua conta de lá."
    read -rp "Copiar a chave da IA do dados/config-local.txt para este servidor? (s/n) " r
    case "$r" in [sS]*) L_IA=sim ;; *) L_IA=nao ;; esac
    guardar
  fi
  if [ "$L_IA" = sim ]; then fly secrets set "ANTHROPIC_API_KEY=$CHAVE_IA" -a "$APP" --stage; fi
fi

echo
echo "3 de 3: publicando a versão desta pasta. A primeira vez leva uns 5 minutos..."
fly deploy -c "$CONF" -a "$APP" --ha=false

echo
echo "==============================================================="
echo "  Navid Medicina do Trabalho no ar: https://$APP.fly.dev"
echo
echo "  Para criar a clínica: https://$APP.fly.dev/criar"
echo "  Código de cadastro: $L_CODIGO"
echo "  Só cria clínica nova quem tiver esse código. Depois de criada, a equipe entra em https://$APP.fly.dev/entrar"
echo
echo "  Este servidor ainda não manda e-mail: a entrada é só com senha, e \"esqueci a senha\" não funciona."
echo "  Vale ligar o aplicativo autenticador em Configurações, Segurança."
echo
if [ -n "$L_CHAVE" ]; then
  echo "  O arquivo $LOCAL desta pasta guarda o nome do app, o código e a CHAVE MESTRA: faça uma cópia dele."
else
  echo "  Este app já existia: a chave mestra dele não foi criada por este computador."
fi
echo "  Versão nova: rode este arquivo de novo. Os dados ficam."
echo "  Para outra pessoa poder publicar sem a sua conta do Fly: ./publicar-medicina.sh criar-chave"
echo "  Para apagar o servidor e TUDO o que tem nele: fly apps destroy $APP"
echo "==============================================================="
(open "https://$APP.fly.dev/criar" || xdg-open "https://$APP.fly.dev/criar") >/dev/null 2>&1 || true
