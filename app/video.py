"""Where the session happens: Navid's own video room, or Google Meet (a link the psychologist pastes, or one Google
creates for each session once the psychologist connects their Google account). And the WhatsApp messages the
psychologist sends from their own phone, with the link and a suggested text.

Google is reached only through `_rede` (the tests replace it). The OAuth app may stay in Google's testing mode: up to
100 test users, and a consent that lasts 7 days; Google then answers `invalid_grant` and the screen asks to reconnect.
The refresh token is kept encrypted (AES-GCM, the same master key as the transcripts); the client secret lives only in
the server's environment (NAVID_GOOGLE_CLIENT_ID, NAVID_GOOGLE_CLIENT_SECRET, NAVID_GOOGLE_REDIRECT)."""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import auth, db, logic, transcricao
from .db import iso, log

router = APIRouter(prefix="/api")

GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE = "https://oauth2.googleapis.com/revoke"
MEET_SPACES = "https://meet.googleapis.com/v2/spaces"
ESCOPO_MEET = "https://www.googleapis.com/auth/meetings.space.created"  # only the rooms Navid creates; nothing else in the account
ESCOPOS = f"openid email {ESCOPO_MEET}"
ESTADO_MINUTOS = 10

# a room's own link: meet.google.com/abc-defg-hij, with or without https, any case, with a ?query or #part after it
MEET_RE = re.compile(r"(?:https?://)?meet\.google\.com/(?P<codigo>[a-z]{3}-[a-z]{4}-[a-z]{3})/?(?:[?#].*)?", re.I)
# what Google itself answers is trusted a little further: its codes may be longer than the usual 3-4-3
MEET_GOOGLE_RE = re.compile(r"https://meet\.google\.com/(?P<codigo>[a-z0-9-]{3,128})", re.I)

SEM_GOOGLE = "A conexão com o Google ainda não foi ligada neste servidor. Por enquanto, use um link fixo ou cole o link em cada sessão."
RECONECTAR = "A conexão com o Google expirou. Reconecte em Configurações, Sessões e horários."


class GoogleErro(Exception):
    def __init__(self, msg: str, expirou: bool = False):
        super().__init__(msg)
        self.expirou = expirou


# ------------------------------------------------------------------ links
def normalizar_meet(v) -> str:
    """'' for an empty field, the room as https://meet.google.com/abc-defg-hij, or 422 saying what to paste."""
    s = str(v or "").strip()
    if not s:
        return ""
    m = MEET_RE.fullmatch(s)
    if m:
        return f"https://meet.google.com/{m['codigo'].lower()}"
    if re.search(r"meet\.google\.com/new\b", s, re.I):
        raise HTTPException(422, "Esse link cria uma reunião nova a cada clique. Abra meet.google.com/new, copie o link da sala que abriu "
                                 "(como meet.google.com/abc-defg-hij) e cole aqui.")
    if re.search(r"(^|//)g\.co/meet", s, re.I):
        raise HTTPException(422, "Esse é um atalho do Google, não o link da sala. Cole o link completo, como meet.google.com/abc-defg-hij.")
    raise HTTPException(422, "Cole o link de uma sala do Google Meet, como https://meet.google.com/abc-defg-hij.")


def config() -> dict:
    p = db.row("SELECT video, meet_link, google FROM profile WHERE id = 1") or {}
    return {"video": p.get("video") or "navid", "meet_link": p.get("meet_link") or "", "google": db.loads(p.get("google"), {})}


def link_da_sessao(a: dict, cfg: dict | None = None) -> dict:
    """Where this session happens, the one rule every screen and message follows: the session's own Meet link
    (pasted, or created by Google) -> the consultório's fixed Meet room, when it uses Meet -> Navid's own room."""
    cfg = cfg or config()
    if a.get("meet_link"):
        return {"tipo": "meet", "link": a["meet_link"], "origem": a.get("meet_origem") or "manual"}
    if cfg["video"] == "meet" and cfg["meet_link"]:
        return {"tipo": "meet", "link": cfg["meet_link"], "origem": "fixo"}
    # a consultório on Meet whose session has no link yet: Navid's room still works, and the screens say so
    return {"tipo": "navid", "link": "", "origem": "navid", "falta_meet": cfg["video"] == "meet"}


def numero_whatsapp(tel: str | None) -> str:
    """The number the way WhatsApp links want it: country and area code, digits only. '' when there isn't one."""
    bruto = (tel or "").strip()
    n = re.sub(r"\D", "", bruto)
    if bruto.startswith("+"):
        return n if 8 <= len(n) <= 15 else ""
    if len(n) in (10, 11):
        return "55" + n
    if len(n) in (12, 13) and n.startswith("55"):
        return n
    return ""


def _eu() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


# ------------------------------------------------------------------ Google: the network, the keys, the tokens
def _rede(metodo: str, url: str, form: dict | None = None, corpo: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    """The only door to Google: (HTTP status, the JSON answer). No answer at all raises GoogleErro."""
    dados, cab = None, {"Accept": "application/json"}
    if form is not None:
        dados, cab["Content-Type"] = urllib.parse.urlencode(form).encode(), "application/x-www-form-urlencoded"
    elif corpo is not None:
        dados, cab["Content-Type"] = json.dumps(corpo).encode(), "application/json"
    if token:
        cab["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=dados, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            bruto, st = r.read(), r.status
    except urllib.error.HTTPError as e:
        bruto, st = e.read(), e.code
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise GoogleErro("O Google não respondeu agora. Tente de novo em instantes.") from e
    try:
        return st, json.loads(bruto or b"{}")
    except ValueError:
        return st, {}


def _credenciais() -> tuple[str, str] | None:
    cid = (os.environ.get("NAVID_GOOGLE_CLIENT_ID") or "").strip()
    seg = (os.environ.get("NAVID_GOOGLE_CLIENT_SECRET") or "").strip()
    return (cid, seg) if cid and seg else None


def _cifrar(texto: str) -> str:
    nonce = secrets.token_bytes(12)
    return base64.b64encode(nonce + AESGCM(transcricao._mestra()).encrypt(nonce, texto.encode(), b"navid:google")).decode()


def _decifrar(guardado: str) -> str:
    bruto = base64.b64decode(guardado)
    return AESGCM(transcricao._mestra()).decrypt(bruto[:12], bruto[12:], b"navid:google").decode()


# access tokens last an hour: kept in memory only, per consultório file, so a series of bookings asks Google once
_acessos: dict[str, tuple[str, float]] = {}


def _chave_cache() -> str:
    return str(db.db_path())


def _marcar_expirado() -> None:
    with db.tx() as c:
        g = db.loads(c.execute("SELECT google FROM profile WHERE id = 1").fetchone()[0], {})
        if g.get("token"):
            c.execute("UPDATE profile SET google = ? WHERE id = 1", (json.dumps({**g, "expirado": True}),))
            log(c, "auto", logic.MARCA, "A conexão com o Google expirou. É preciso reconectar para criar as salas do Meet.")
    _acessos.pop(_chave_cache(), None)


def _token_de_acesso(cfg: dict) -> str:
    t = _acessos.get(_chave_cache())
    if t and t[1] > time.time() + 60:
        return t[0]
    cred, g = _credenciais(), cfg["google"]
    if not cred:
        raise GoogleErro(SEM_GOOGLE)
    if not g.get("token"):
        raise GoogleErro("Conecte a sua conta Google em Configurações, Sessões e horários.")
    if g.get("expirado"):
        raise GoogleErro(RECONECTAR, expirou=True)
    try:
        refresh = _decifrar(g["token"])
    except (InvalidTag, ValueError):  # the master key changed: the token cannot be read anymore
        _marcar_expirado()
        raise GoogleErro(RECONECTAR, expirou=True) from None
    st, r = _rede("POST", GOOGLE_TOKEN, form={"grant_type": "refresh_token", "refresh_token": refresh,
                                              "client_id": cred[0], "client_secret": cred[1]})
    if r.get("error") == "invalid_grant":  # revoked, or the 7 days of Google's testing mode are over
        _marcar_expirado()
        raise GoogleErro(RECONECTAR, expirou=True)
    if st != 200 or not r.get("access_token"):
        raise GoogleErro("O Google não liberou o acesso agora. Tente de novo em instantes.")
    _acessos[_chave_cache()] = (r["access_token"], time.time() + int(r.get("expires_in") or 3000))
    return r["access_token"]


def google_estado(cfg: dict | None = None) -> dict:
    g, disponivel = (cfg or config())["google"], bool(_credenciais())
    # connected means rooms can be created now: an account kept from before the server lost its credentials is not
    return {"disponivel": disponivel, "conectado": disponivel and bool(g.get("token")) and not g.get("expirado"),
            "expirado": bool(g.get("token")) and bool(g.get("expirado")), "email": g.get("email") or "", "conectado_em": g.get("conectado_em")}


def criar_espaco(cfg: dict | None = None) -> dict:
    """A new Meet room in the psychologist's account. TRUSTED: whoever is not from the account's organization asks to
    join and the psychologist lets them in, so a link passed along does not open the session to anyone."""
    cfg = cfg or config()
    for vez in (1, 2):
        st, r = _rede("POST", MEET_SPACES, corpo={"config": {"accessType": "TRUSTED"}}, token=_token_de_acesso(cfg))
        if st == 401 and vez == 1:  # the hour-long token was cut short: once more with a fresh one
            _acessos.pop(_chave_cache(), None)
            continue
        break
    if st == 429:
        raise GoogleErro("O Google pediu uma pausa: muitas salas criadas em pouco tempo. Tente de novo em um minuto.")
    if st in (401, 403):
        raise GoogleErro("A sua conta Google não deixou criar a sala. Desconecte e conecte o Google de novo, marcando a permissão do Meet.")
    m = MEET_GOOGLE_RE.fullmatch(str(r.get("meetingUri") or ""))
    if st >= 300 or not m:
        raise GoogleErro("O Google não criou a sala agora. Tente de novo em instantes.")
    return {"link": f"https://meet.google.com/{m['codigo'].lower()}", "espaco": str(r.get("name") or "")[:200]}


def depois_de_marcar(ids: list[int], patient_id: int, nome: str) -> None:
    """Sessions just booked, in a consultório that creates a Meet for each one (Meet, Google connected, no fixed room).
    A weekly series shares one room, like a recurring meeting: one call to Google instead of up to 26 (Meet allows
    10 a minute per account). Google failing never undoes the booking: the session stays without a link and an alert says so."""
    cfg = config()
    if not ids or cfg["video"] != "meet" or cfg["meet_link"] or not google_estado(cfg)["conectado"]:
        return
    try:
        sala = criar_espaco(cfg)
    except GoogleErro as e:
        with db.tx() as c:
            logic.alertar(c, "aviso", f"Sessão de {logic.primeiro_nome(nome)} sem link do Meet",
                          f"{e} A sessão ficou marcada: crie o link pela agenda ou cole um.", patient_id, "/agenda")
        return
    with db.tx() as c:
        c.executemany("UPDATE appointments SET meet_link = ?, meet_origem = 'google', meet_espaco = ? WHERE id = ?",
                      [(sala["link"], sala["espaco"], i) for i in ids])


# ------------------------------------------------------------------ the consultório's choice
def _estado() -> dict:
    cfg = config()
    return {"video": cfg["video"], "meet_link": cfg["meet_link"], "google": google_estado(cfg)}


@router.get("/video")
def ver_video():
    return _estado()


@router.put("/video")
def salvar_video(body: dict = Body(...)):
    cfg = config()
    sets = {}
    if "video" in body:
        if body["video"] not in ("navid", "meet"):
            raise HTTPException(422, "Escolha a sala do Navid ou o Google Meet.")
        sets["video"] = body["video"]
    if "meet_link" in body:
        sets["meet_link"] = normalizar_meet(body["meet_link"])
    mudou = {k: v for k, v in sets.items() if v != cfg[k]}
    if mudou:
        with db.tx() as c:
            c.execute(f"UPDATE profile SET {', '.join(k + ' = ?' for k in mudou)} WHERE id = 1", tuple(mudou.values()))
            if "video" in mudou:
                log(c, "psi", _eu(), "As sessões passaram para o Google Meet." if mudou["video"] == "meet" else "As sessões voltaram para a sala do Navid.")
            if "meet_link" in mudou:
                log(c, "psi", _eu(), "Guardou o link fixo da sala no Meet." if mudou["meet_link"] else "Tirou o link fixo da sala no Meet.")
    return _estado()


# ------------------------------------------------------------------ connecting Google (OAuth, the web server flow)
def _origem(request: Request) -> str:
    return f"{'https' if auth._https(request) else 'http'}://{request.headers.get('host') or 'localhost'}"


def _hash(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


@router.get("/google/conectar")
def conectar_google(request: Request):
    """The address of Google's consent page. The `state` is random, kept here for 10 minutes, and tied to this
    consultório (its own file) and so to the psychologist's login: an answer with any other state is refused."""
    cred = _credenciais()
    if not cred:
        raise HTTPException(409, SEM_GOOGLE)
    redirect = (os.environ.get("NAVID_GOOGLE_REDIRECT") or "").strip() or f"{_origem(request)}/api/google/retorno"
    estado = secrets.token_urlsafe(24)
    with db.tx() as c:
        c.execute("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('google_estado', ?)",
                  (json.dumps({"h": _hash(estado), "ate": iso(db.now() + timedelta(minutes=ESTADO_MINUTOS)), "redirect": redirect}),))
    q = {"client_id": cred[0], "redirect_uri": redirect, "response_type": "code", "scope": ESCOPOS, "access_type": "offline",
         "prompt": "consent", "include_granted_scopes": "true", "state": estado}
    return {"url": f"{GOOGLE_AUTH}?{urllib.parse.urlencode(q)}"}


def _email(id_token: str | None) -> str:
    """The account's e-mail from the ID token. It came straight from Google's token endpoint over TLS, so its
    signature needs no second check (Google's own guidance for this flow)."""
    try:
        meio = (id_token or "").split(".")[1]
        dados = json.loads(base64.urlsafe_b64decode(meio + "=" * (-len(meio) % 4)))
        return str(dados.get("email") or "")[:200]
    except (IndexError, ValueError):
        return ""


@router.get("/google/retorno")
def retorno_google(code: str = "", state: str = "", error: str = ""):
    """Where Google sends the browser back. Always ends on Configurações, Atendimento, saying how it went."""
    def volta(ok: bool, motivo: str = "") -> RedirectResponse:
        return RedirectResponse(f"/configuracoes?aba=atendimento&google={'ok' if ok else 'erro'}" + (f"&motivo={motivo}" if motivo else ""),
                                status_code=303)

    salvo = db.loads(db.value("SELECT valor FROM meta WHERE chave = 'google_estado'"), {})
    if not state or not salvo or not hmac.compare_digest(str(salvo.get("h", "")), _hash(state)) or str(salvo.get("ate", "")) < iso(db.now()):
        return volta(False, "estado")
    with db.tx() as c:  # one use only
        c.execute("DELETE FROM meta WHERE chave = 'google_estado'")
    cred = _credenciais()
    if error or not code or not cred:
        return volta(False, "negado" if error else "")
    try:
        st, r = _rede("POST", GOOGLE_TOKEN, form={"code": code, "client_id": cred[0], "client_secret": cred[1],
                                                  "redirect_uri": salvo.get("redirect", ""), "grant_type": "authorization_code"})
    except GoogleErro:
        return volta(False, "rede")
    if st != 200 or not r.get("refresh_token"):
        return volta(False)
    escopos = str(r.get("scope") or "").split()
    if ESCOPO_MEET not in escopos:  # the consent screen lets the Meet permission be unticked
        return volta(False, "permissao")
    email = _email(r.get("id_token"))
    g = {"email": email, "conectado_em": iso(db.now()), "token": _cifrar(r["refresh_token"]), "escopos": escopos}
    with db.tx() as c:
        c.execute("UPDATE profile SET google = ?, video = 'meet' WHERE id = 1", (json.dumps(g),))
        log(c, "psi", _eu(), f"Conectou a conta Google{f' {email}' if email else ''} para criar as salas do Meet.")
    if r.get("access_token"):
        _acessos[_chave_cache()] = (r["access_token"], time.time() + int(r.get("expires_in") or 3000))
    return volta(True)


@router.post("/google/desconectar")
def desconectar_google():
    g, cred = config()["google"], _credenciais()
    if g.get("token") and cred:
        try:  # Google forgets the permission too; if it does not answer, the token is dropped here all the same
            _rede("POST", GOOGLE_REVOKE, form={"token": _decifrar(g["token"])})
        except (GoogleErro, InvalidTag, ValueError):
            pass
    with db.tx() as c:
        c.execute("UPDATE profile SET google = '{}' WHERE id = 1")
        if g:
            log(c, "psi", _eu(), "Desconectou a conta Google.")
    _acessos.pop(_chave_cache(), None)
    return _estado()


# ------------------------------------------------------------------ one session's room
def _sessao(aid: int) -> dict:
    a = db.row("SELECT a.*, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", aid)
    if not a:
        raise HTTPException(404, "Sessão não encontrada.")
    return a


@router.get("/appointments/{aid}/meet")
def sala_da_sessao(aid: int):
    a, cfg = _sessao(aid), config()
    return {"id": aid, "sala": link_da_sessao(a, cfg), "video": cfg["video"], "google": google_estado(cfg)}


@router.put("/appointments/{aid}/meet")
def colar_meet(aid: int, body: dict = Body(...)):
    a = _sessao(aid)
    link = normalizar_meet(body.get("link"))
    with db.tx() as c:
        c.execute("UPDATE appointments SET meet_link = ?, meet_origem = ?, meet_espaco = '' WHERE id = ?", (link, "manual" if link else "", aid))
        log(c, "psi", _eu(), f"{'Colou o link do Meet' if link else 'Tirou o link do Meet'} da sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}.")
    return sala_da_sessao(aid)


@router.post("/appointments/{aid}/meet")
def criar_meet(aid: int):
    a, cfg = _sessao(aid), config()
    if not _credenciais():
        raise HTTPException(409, SEM_GOOGLE)
    if not google_estado(cfg)["conectado"]:
        raise HTTPException(409, RECONECTAR if google_estado(cfg)["expirado"] else "Conecte a sua conta Google em Configurações, Sessões e horários.")
    try:
        sala = criar_espaco(cfg)
    except GoogleErro as e:
        raise HTTPException(409 if e.expirou else 502, str(e)) from None
    with db.tx() as c:
        c.execute("UPDATE appointments SET meet_link = ?, meet_origem = 'google', meet_espaco = ? WHERE id = ?", (sala["link"], sala["espaco"], aid))
        log(c, "psi", _eu(), f"Criou uma sala no Google Meet para a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}.")
    return sala_da_sessao(aid)


# ------------------------------------------------------------------ the WhatsApp message
def _proxima(pid: int) -> dict | None:
    agora = db.now()
    for a in db.rows("SELECT * FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND encerrada_em IS NULL "
                     "AND inicio >= ? ORDER BY inicio LIMIT 5", pid, iso(agora - timedelta(hours=6))):
        if datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"]) > agora:
            return a
    return None


def modelos(p: dict, s: dict | None, sala: dict | None, acesso: str, psi: str, desta: bool = False) -> list[dict]:
    """The suggested texts, short and warm, with the patient's first name and the psychologist's name, never anything
    clinical. {acesso} (the consultório's address) and {convite} (a new invite link) are filled in by the screen,
    which knows the address it is opened at."""
    nome = logic.primeiro_nome(p["nome"])
    oi, sou = f"Oi, {nome}!", f" Aqui é {psi}." if psi else ""
    # the patient sees the clinic, not the platform; a clinic with no name of its own is the psychologist, already named
    clinica = (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip()
    ao_espaco = f" ao espaço de {clinica}" if clinica else ""
    entrar = "{acesso}" if acesso == "ativo" else "{convite}"
    pelo = "Você entra pelo seu acesso:" if acesso == "ativo" else "Antes, crie o seu acesso por este link:"
    onde = lembra = ""
    # each link on a line of its own: WhatsApp shows it whole, and a tap on it opens it
    if s and sala and sala["tipo"] == "meet":
        onde = f", pelo Google Meet:\n{sala['link']}\nNa hora, é só abrir o link e pedir para entrar, que eu aceito."
        lembra = f" O link do Meet é este:\n{sala['link']}\n"
    elif s:
        onde = f", por vídeo. {pelo}\n{entrar}\nA sala de espera abre 10 minutos antes."
        lembra = f" {pelo}\n{entrar}\n"
    quando = logic.quando_txt(s["inicio"]) if s else ""
    sem = "Nenhuma sessão marcada. Marque na agenda e volte aqui."
    if acesso == "ativo":
        convite = f"{oi} Você entra no {f'espaço de {clinica}' if clinica else 'seu espaço'} por este endereço, com o seu e-mail e a sua senha:\n{{acesso}}"
        boas = f"{oi}{sou} Que bom começar este caminho com você. O seu acesso{ao_espaco} fica aqui:\n{{acesso}}\nQualquer dúvida, é só me chamar."
    else:
        convite = logic.texto("convite", p["nome"], link="{convite}")
        from . import contrato, questionario_inicial  # late: they build on logic, like this module
        # only what is really waiting: the contract sent (or going with the invite, when its sending is automatic)
        vai_contrato = contrato.pendente(p["id"]) or (db.value("SELECT contrato_auto FROM profile WHERE id = 1")
                                                       and not db.value("SELECT 1 FROM contratos WHERE patient_id = ?", p["id"]))
        partes = ["as suas sessões"] + (["o questionário inicial"] if questionario_inicial.ativo() else []) + (["o contrato"] if vai_contrato else [])
        ficam = partes[0] if len(partes) == 1 else ", ".join(partes[:-1]) + " e " + partes[-1]
        boas = (f"{oi}{sou} Que bom começar este caminho com você. Este é o link para você criar o seu acesso{ao_espaco}, onde ficam {ficam}:\n"
                "{convite}\nO link vale por 7 dias. Qualquer dúvida, é só me chamar.")
    return [
        {"chave": "proxima", "nome": "Link desta sessão" if desta else "Link da próxima sessão",
         "texto": f"{oi}{sou} Nossa {'sessão' if desta else 'próxima sessão'} é {quando}{onde}" if s else "", "indisponivel": "" if s else sem},
        {"chave": "convite", "nome": "Convite para o app", "texto": convite, "indisponivel": ""},
        {"chave": "boas-vindas", "nome": "Boas-vindas", "texto": boas, "indisponivel": ""},
        {"chave": "lembrete", "nome": "Lembrete da sessão", "texto": f"{oi} Passando para lembrar da nossa sessão {quando}.{lembra or ' '}Até lá!" if s else "",
         "indisponivel": "" if s else sem},
        {"chave": "livre", "nome": "Mensagem livre", "texto": f"{oi} ", "indisponivel": ""},
    ]


@router.get("/patients/{pid}/whatsapp")
def mensagem_whatsapp(pid: int, sessao: int | None = None):
    """What the "Mensagem no WhatsApp" panel needs: the number, the session (the next one, or the one asked for)
    with its right link, and the suggested texts. Nothing is sent from here: the psychologist's own WhatsApp opens
    with the text ready."""
    p = db.row("SELECT id, nome, telefone FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    s = db.row("SELECT * FROM appointments WHERE id = ? AND patient_id = ?", sessao, pid) if sessao else _proxima(pid)
    if sessao and not s:
        raise HTTPException(404, "Sessão não encontrada.")
    sala = link_da_sessao(s) if s else None
    acesso = auth.acesso(pid)["estado"]
    psi = (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip()
    return {
        "nome": p["nome"], "primeiro_nome": logic.primeiro_nome(p["nome"]), "telefone": p["telefone"], "whatsapp": numero_whatsapp(p["telefone"]),
        "psicologo": psi, "acesso": acesso,
        "sessao": {"id": s["id"], "inicio": s["inicio"], "quando": logic.quando_txt(s["inicio"]), "sala": sala} if s else None,
        "modelos": modelos(p, s, sala, acesso, psi, desta=bool(sessao)),
    }
