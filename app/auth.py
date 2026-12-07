"""Accounts: many consultórios, one psychologist in each, and patients who join through an invite link.

- Any psychologist creates a consultório from the landing page (NAVID_CODIGO_CADASTRO, when set, is
  asked for, so a test server doesn't take sign-ups from strangers). Each consultório is its own file.
- The psychologist creates an invite for a patient; whoever opens the link sees the consultório and
  creates the patient's account in it.
- A login is "<consultório>.<random token>" in an HttpOnly cookie (30 days). Passwords are scrypt hashes.
- A patient's session reaches only their own records: the routes they may call are listed in PACIENTE,
  and each of those routes checks the ids it touches (main.py: own_*).
- A member of the psychologist's team (papel 'equipe': recepcionista, secretário(a)...) reaches only what their
  switches allow: every route is classified in equipe.ROTAS, and one that isn't answers 403."""

import base64
import contextvars
import hashlib
import os
import hmac
import ipaddress
import json
import re
import threading
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta

from fastapi import APIRouter, Body, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from . import abordagens, central, db, envio, estilo, logic, seed
from .db import iso

COOKIE = "navid_sessao"
COOKIE_ADMIN = "navid_admin"  # Navid's own team: a session of its own, outside any consultório (central.admin_sessoes)
SESSAO_DIAS = 30
CONVITE_DIAS = 7
TERMOS_VERSAO = 1  # the Terms of Use and the Privacy Policy (web/src/pages/Legal.tsx): a new version is accepted again
# an e-mail already in a patient's or a team's account: never which one (being a patient here is health data)
EMAIL_USADO = "Esse e-mail já tem uma conta no Navid. Use outro e-mail para a sua clínica."

current: contextvars.ContextVar[dict | None] = contextvars.ContextVar("diva_user", default=None)
admin_atual: contextvars.ContextVar[str | None] = contextvars.ContextVar("navid_admin", default=None)

# what a patient's session may call; anything else under /api answers 403
PACIENTE = [
    ("GET", r"/api/me"),
    ("GET", r"/api/scales"),
    ("GET", r"/api/patients/\d+"),
    ("PATCH", r"/api/patients/\d+"),
    ("POST", r"/api/patients/\d+/(moods|scales|registros)"),
    ("PATCH", r"/api/registros/\d+"),
    ("DELETE", r"/api/registros/\d+"),
    ("GET", r"/api/patients/\d+/espaco"),
    ("GET", r"/api/patients/\d+/pulso"),   # the app's minute: small, and the whole record only when it changed
    ("PATCH", r"/api/appointments/\d+"),
    ("PATCH", r"/api/tasks/\d+"),
    ("POST", r"/api/charges/\d+/pagar"),
    ("POST", r"/api/charges/\d+/pix"),   # the charge's own Pix from the psychologist's Asaas account (asaas.py)
    ("GET", r"/api/charges/\d+/pix"),
    ("GET", r"/api/livres"),
    ("POST", r"/api/appointments/\d+/checkin"),
    ("POST", r"/api/patients/\d+/medidas/respostas"),
    ("PUT", r"/api/patients/\d+/plano"),
    ("GET", r"/api/documentos/\d+"),
    ("GET", r"/api/documentos/\d+/(folha|pdf)"),   # a document they can see, to print or keep as PDF (never an editable Word copy)
    ("POST", r"/api/patients/\d+/transcricao/consentimento"),
    ("POST", r"/api/patients/\d+/contrato/aceitar"),
    ("POST", r"/api/patients/\d+/whatsapp"),  # the patient turns the WhatsApp reminders on or off
    ("GET", r"/api/push/chave"),                       # notices on this phone (push.py): the account's own devices only
    ("POST", r"/api/push/(inscricao|teste)"),
    ("DELETE", r"/api/push/inscricao"),
    ("GET", r"/api/patients/\d+/notas-fiscais"),
    ("GET", r"/api/patients/\d+/contrato/(folha|word)"),   # the contracts accepted and the one waiting, to print or keep
    ("POST", r"/api/conta/senha"),   # their own password (trocar_senha)
]
PUBLICO = [r"/api/health", r"/api/auth/.*", r"/api/abordagens", r"/api/whatsapp/webhook", r"/api/c/[a-z0-9-]+", r"/api/c/[a-z0-9-]+/(foto|foto-psi|interesse|livres)",
           r"/api/c/[a-z0-9-]+/artigos(/[a-z0-9-]+)?",  # the site's published articles
           r"/api/c/[a-z0-9-]+/img/[A-Za-z0-9_-]+",  # the consultório's own images (cover, team, space), by their id
           r"/api/c/[a-z0-9-]+/convites/[A-Za-z0-9_-]+", r"/api/p/[A-Za-z0-9_-]+(/\d+\.png)?",
           r"/api/agenda/[a-z0-9-]+/[A-Za-z0-9_-]+\.ics",  # the agenda for Google and the phone's calendar: the token is the key
           r"/api/nfse/aviso/[a-z0-9-]+",  # Focus NFe's webhook: the secret it carries in a header is checked there (nfse.py)
           r"/api/asaas/webhook/[a-z0-9-]+",  # Asaas's notices: the consultório's own token checks them (asaas.py)
           r"/api/c/[a-z0-9-]+/equipe/[A-Za-z0-9_-]+",  # the invite of a member of the team (equipe.py)
           r"/api/c/[a-z0-9-]+/empresa/[A-Za-z0-9_-]+",  # the invite to a client company's portal (portal_empresa.py)
           r"/api/c/[a-z0-9-]+/aso/[A-Za-z0-9]+",  # the check of an ASO's authenticity, by the code its QR carries (atendimentos.py)
           r"/api/c/[a-z0-9-]+/painel/[A-Za-z0-9_-]+",  # the waiting room's TV, by its link (recepcao.py)
           r"/api/c/[a-z0-9-]+/pesquisa/[A-Za-z0-9_-]+",  # a company's anonymous psychosocial survey, by its link (psicossocial.py)
           r"/api/anotacoes(/\d+|/arquivo)?"]  # the notes of someone testing on their own computer: 404 unless NAVID_ANOTACOES=1 (anotacoes.py)

# what a psychologist whose free month ended (and who hasn't paid) can still call: the plan screen, leaving, and taking
# the clinic's data with them (exportar.py)
PLANO_LIVRE = [r"/api/me", r"/api/plano(/.*)?", r"/api/profile", r"/api/conta/senha", r"/api/exportar"]

router = APIRouter(prefix="/api")


# ------------------------------------------------------------------ passwords and sessions
# each scrypt takes 16 MB while it runs. Always the same two threads do it: at most two at a time,
# and the memory they free is reused by them instead of piling up in every request thread
# (a burst of 40 logins kept 213 MB before this; the Fly machine has 256 MB)
_scrypt = ThreadPoolExecutor(max_workers=2, thread_name_prefix="senha")


def _kdf(senha: str, sal: bytes) -> bytes:
    return _scrypt.submit(hashlib.scrypt, senha.encode(), salt=sal, n=2**14, r=8, p=1, dklen=32).result()


def hash_senha(senha: str) -> str:
    sal = secrets.token_bytes(16)
    return f"scrypt${sal.hex()}${_kdf(senha, sal).hex()}"


def confere_senha(senha: str, guardada: str) -> bool:
    try:
        _, sal, h = guardada.split("$")
        return hmac.compare_digest(_kdf(senha, bytes.fromhex(sal)).hex(), h)
    except ValueError:
        return False


def _valida(email: str, senha: str, nome: str | None = None) -> str:
    email = (email or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(422, "Escreva um e-mail válido.")
    if len(senha or "") < 8:
        raise HTTPException(422, "A senha precisa ter pelo menos 8 caracteres.")
    if len(senha) > 200:
        raise HTTPException(422, "A senha pode ter no máximo 200 caracteres.")
    if nome is not None and not nome.strip():
        raise HTTPException(422, "Escreva o seu nome.")
    return email


def _https(request: Request) -> bool:
    return (request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
            or '"https"' in request.headers.get("cf-visitor", ""))


def _entrar(response: Response, request: Request, user_id: int, slug: str) -> None:
    """Called inside the consultório's file: the session lives there, the cookie says which file."""
    token = secrets.token_urlsafe(32)
    agora = db.now()
    with db.tx() as c:
        c.execute("INSERT INTO auth_sessions (token, user_id, criado_em, expira_em) VALUES (?, ?, ?, ?)",
                  (hashlib.sha256(token.encode()).hexdigest(), user_id, iso(agora), iso(agora + timedelta(days=SESSAO_DIAS))))
        c.execute("UPDATE users SET ultimo_acesso = ? WHERE id = ?", (iso(agora), user_id))
    response.set_cookie(COOKIE, f"{slug}.{token}", max_age=SESSAO_DIAS * 86400, httponly=True, samesite="lax",
                        secure=_https(request), path="/")


def _cookie(valor: str | None) -> tuple[str, str, object] | None:
    """(slug, token, file) from the cookie, or None when it doesn't point at a consultório."""
    if not valor or "." not in valor:
        return None
    slug, token = valor.split(".", 1)
    slug = central.canonico(slug)  # a cookie from before the consultório changed its address still opens it
    arq = central.caminho(slug)
    return (slug, token, arq) if arq else None


def cookie_admin(response: Response, request: Request, email: str) -> None:
    """The admin area's own session (12 hours), once the password and the second step passed."""
    response.set_cookie(COOKIE_ADMIN, central.nova_sessao_admin(email), max_age=central.ADMIN_SESSAO_HORAS * 3600, httponly=True,
                        samesite="strict", secure=_https(request), path="/")


def renovar_cookie(response: Response, request: Request, slug: str) -> None:
    """The same session under the consultório's new address."""
    valor = request.cookies.get(COOKIE) or ""
    if "." in valor:
        response.set_cookie(COOKIE, f"{slug}.{valor.split('.', 1)[1]}", max_age=SESSAO_DIAS * 86400, httponly=True, samesite="lax",
                            secure=_https(request), path="/")


def dominio() -> str:
    """Navid's own domain (NAVID_DOMINIO, for example navid.com.br): each consultório answers at slug.domain."""
    return (os.environ.get("NAVID_DOMINIO") or "").strip().lower().lstrip(".")


def slug_do_endereco(request: Request) -> str | None:
    """The consultório a subdomain names: gustavodaniel.navid.com.br, or gustavodaniel.localhost on one's own computer.
    Or a domain of its own the team connected (consultoriohelena.com.br, central.dominios)."""
    host = (request.headers.get("host") or "").split(":")[0].lower()
    for base in [d for d in (dominio(), "localhost") if d]:
        if host.endswith("." + base):
            sub = host[: -len(base) - 1]
            if "." not in sub:
                return central.canonico(sub)
    return central.slug_do_dominio(host) if "." in host else None


def historico_entrada(request: Request, user_id: int, acao: str = "entrou", texto: str = "Entrou no Navid.") -> None:
    """A login (or a logout) of the psychologist or of a member of the team, for the history in Configurações, Equipe."""
    u = db.row("SELECT nome, papel FROM users WHERE id = ?", user_id)
    if u and u["papel"] in ("psi", "equipe"):
        with db.tx() as c:
            c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, ip) VALUES (?, ?, ?, ?, ?, ?, ?)",
                      (db.now(seconds=True).isoformat(timespec="seconds"), user_id, u["nome"], u["papel"], acao, texto, _ip_curto(request)))


def user_da_sessao(token: str | None) -> dict | None:
    """Inside the consultório's file already chosen."""
    if not token:
        return None
    return db.row(
        "SELECT u.id, u.email, u.nome, u.papel, u.patient_id FROM auth_sessions s JOIN users u ON u.id = s.user_id "
        "WHERE s.token = ? AND s.expira_em > ?", hashlib.sha256(token.encode()).hexdigest(), iso(db.now()))


# a few wrong passwords in a row slow that e-mail and address down.
# Kept in memory, pruned on every login so a stream of made-up e-mails cannot grow it without end.
_tentativas: dict[str, list[float]] = {}
_tentativas_lock = threading.Lock()
JANELA = 600
MAX_CHAVES = 5000


def _poda(agora: float) -> None:
    for k in [k for k, v in _tentativas.items() if not v or agora - v[-1] >= JANELA]:
        del _tentativas[k]
    while len(_tentativas) > MAX_CHAVES:  # still too many: drop the oldest
        del _tentativas[next(iter(_tentativas))]


def _ip(request: Request) -> str:
    """Who is asking, for the attempt limits. On Fly the proxy writes Fly-Client-IP itself; X-Forwarded-For
    (which uvicorn trusts with --forwarded-allow-ips) can be made up by the client, so it is not used there."""
    ip = (request.headers.get("fly-client-ip") or "") if os.environ.get("FLY_APP_NAME") else (request.client.host if request.client else "")
    if ":" in ip:  # one IPv6 network hands out a whole /64 to each customer: it counts as one
        try:
            return str(ipaddress.ip_network(ip + "/64", strict=False).network_address)
        except ValueError:
            return ip
    return ip


def _ip_curto(request: Request) -> str:
    """The network someone came from, for the admin's list of logins: the last part of the address is dropped."""
    ip = _ip(request)
    if ":" in ip:
        return ":".join(ip.split(":")[:3]) + "::"
    partes = ip.split(".")
    return ".".join(partes[:3] + ["0"]) if len(partes) == 4 else ip


def acesso_registrado(request: Request, email: str, slug: str, papel: str, ok: bool, motivo: str = "") -> None:
    """`motivo` of a failure (central.MOTIVOS_ACESSO): the password, the second step's code, or too many tries."""
    central.registrar_acesso(email, slug, papel, ok, _ip_curto(request), request.headers.get("user-agent") or "", motivo)


@contextmanager
def bloqueio_registrado(request: Request, email: str):
    """A login stopped by a limit (429) goes to the access log too: tries that never reach the password check."""
    try:
        yield
    except HTTPException as e:
        if e.status_code == 429:
            acesso_registrado(request, email, "", "", False, motivo="bloqueado")
        raise


POR_ENDERECO = 30  # failed logins from one address, any e-mail, in the same window (a clinic behind one router stays well below)
POR_CHAVE = 10     # any other key (an e-mail from one address, a form...) in the same window


def _limite(chave: str, aviso: str = "") -> None:
    with _tentativas_lock:
        _limite_(chave, aviso)


def _limite_(chave: str, aviso: str = "") -> None:
    agora = time.time()
    _poda(agora)
    lista = [t for t in _tentativas.get(chave, []) if agora - t < JANELA]
    if lista:
        _tentativas[chave] = lista
    if len(lista) >= (POR_ENDERECO if chave.startswith("ip|") else POR_CHAVE):
        raise HTTPException(429, aviso or "Muitas tentativas. Espere 10 minutos e tente de novo.")


def _reservar(*chaves: str) -> None:
    """For what sends an e-mail or an SMS: every limit checked and the attempt counted in one step, so requests
    in parallel can't all slip in before any of them is counted."""
    with _tentativas_lock:
        for k in chaves:
            _limite_(k)
        agora = time.time()
        for k in chaves:
            _tentativas.setdefault(k, []).append(agora)


def _falhou(chave: str) -> int:
    """Counts a failed try; returns how many that key has in the window."""
    with _tentativas_lock:
        agora = time.time()
        lista = [t for t in _tentativas.get(chave, []) if agora - t < JANELA] + [agora]
        _tentativas[chave] = lista
        return len(lista)


def _zerar(chave: str) -> None:
    """The right password: the typos before it stop counting."""
    with _tentativas_lock:
        _tentativas.pop(chave, None)


def limpar() -> None:
    """Expired logins and invites that can no longer be used. Run with the automations. An expired invite stays a month,
    so the patient's page can say it expired (and offer a new link) instead of looking as if none was ever sent."""
    agora = iso(db.now())
    with db.tx() as c:
        c.execute("DELETE FROM auth_sessions WHERE expira_em <= ?", (agora,))
        c.execute("DELETE FROM invites WHERE usado_em IS NULL AND expira_em <= ?", (iso(db.now() - timedelta(days=30)),))
    central.limpar_central()


# ------------------------------------------------------------------ the gate
async def gate(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/") or any(re.fullmatch(p, path) for p in PUBLICO):
        return await call_next(request)
    tipo = request.headers.get("content-type", "").split(";")[0].strip().lower()
    som = tipo.startswith("audio/") and re.fullmatch(r"/api/transcricoes/\d+/audio|/api/secretaria/voz", path)
    if request.method in ("POST", "PUT", "PATCH") and tipo != "application/json" and not som:
        # a form on another site cannot send JSON (nor audio) without the browser asking first
        return JSONResponse({"detail": "Envie os dados como JSON."}, status_code=415)
    if path.startswith("/api/admin/"):
        return await _gate_admin(request, call_next)
    # the cookie, the session, the plan and a member's switches are read in a worker thread, like the routes themselves:
    # the event loop (every other request, the video room's signalling) never waits for a database
    entrada = await run_in_threadpool(_entrada, request, path)
    if isinstance(entrada, JSONResponse):
        return entrada
    user, visto, slug, arq = entrada
    tok_db = db.entrar(arq)  # from here on, every query of this request reads this consultório's file only
    try:
        tok = current.set({**user, "slug": slug})
        tok_quem = db.quem.set({"user_id": user["id"], "nome": user["nome"], "papel": user["papel"], "ip": _ip_curto(request)}
                               if user["papel"] in ("psi", "equipe") else None)
        try:
            resposta = await call_next(request)
            if visto and resposta.status_code == 200:
                from . import equipe
                await run_in_threadpool(equipe.registrar_visto, visto, request.method, path)
            if user["papel"] == "equipe" and request.method in ("POST", "PUT", "PATCH", "DELETE") and resposta.status_code < 400:
                from . import equipe  # every change a member makes is in the history, even where the route wrote nothing
                await run_in_threadpool(equipe.registrar_escrita, path)
            return resposta
        finally:
            db.quem.reset(tok_quem)
            current.reset(tok)
    finally:
        db.sair(tok_db)


def _entrada(request: Request, path: str) -> JSONResponse | tuple[dict, object, str, object]:
    """Whether this session may call this route: a refusal, or the user, the patient whose clinical data a member is
    opening (the history keeps it), the consultório and its file."""
    ck = _cookie(request.cookies.get(COOKIE))
    if not ck:
        return JSONResponse({"detail": "Entre com o seu e-mail e senha."}, status_code=401)
    slug, token, arq = ck
    with db.usar(arq):
        user = user_da_sessao(token)
        if not user:
            return JSONResponse({"detail": "Entre com o seu e-mail e senha."}, status_code=401)
        if user["papel"] == "pac" and not any(m == request.method and re.fullmatch(p, path) for m, p in PACIENTE):
            return JSONResponse({"detail": "Essa área é só do psicólogo."}, status_code=403)
        if user["papel"] == "empresa":
            from . import portal_empresa  # it builds on this module
            if not any(re.fullmatch(p, path) for p in portal_empresa.ROTAS):
                return JSONResponse({"detail": "Essa área é da clínica."}, status_code=403)
            acesso = portal_empresa.acesso_de(user["id"])
            if not acesso or not acesso["ativo"]:
                return JSONResponse({"detail": "Seu acesso ao portal foi desativado."}, status_code=401)
            if db.value("SELECT status FROM empresas WHERE id = ?", acesso["empresa_id"]) == "inativa":  # also the sessions already open
                return JSONResponse({"detail": "O portal desta empresa está pausado. Fale com a clínica."}, status_code=403)
            user = {**user, "empresa": portal_empresa.publico(acesso)}
        if (user["papel"] == "psi" and not any(re.fullmatch(p, path) for p in PLANO_LIVRE)
                and central.assinatura(slug)["status"] == "bloqueado"):
            # the patients keep coming in; the psychologist's own area waits for the plan
            return JSONResponse({"detail": "O seu mês grátis acabou. Para continuar, ative o Plano Básico.", "plano": "bloqueado"},
                                status_code=402)
        visto = None
        if user["papel"] == "equipe":
            from . import equipe  # it builds on this module
            membro = equipe.colaborador(user["id"])
            if not membro or not membro["ativo"]:
                return JSONResponse({"detail": "Seu acesso a esta clínica foi desativado."}, status_code=401)
            if path != "/api/me" and central.assinatura(slug)["status"] == "bloqueado":
                return JSONResponse({"detail": "O acesso à clínica está pausado. Fale com o(a) responsável.", "plano": "bloqueado"}, status_code=402)
            if membro["termo_versao"] < equipe.TERMO_VERSAO and not equipe.sem_termo(request.method, path):
                return JSONResponse({"detail": "Leia e aceite o termo de confidencialidade para continuar.", "termo": True}, status_code=403)
            user = {**user, "equipe": equipe.publico(membro)}
            tok_eu = current.set({**user, "slug": slug})  # the rules read the member's switches
            try:
                ok, visto = equipe.permitido(request.method, path)
            finally:
                current.reset(tok_eu)
            if not ok:
                return JSONResponse({"detail": "Seu acesso não inclui essa área. Peça ao(à) responsável pela clínica."}, status_code=403)
        if user["papel"] in ("psi", "equipe") and (recusa := _arquivado(request.method, path, user["papel"])):
            return recusa
        return user, visto, slug, arq


# an archived patient (exclusao.py) is read only, and only for the psychologist: the routes of the patient and of their rows
_DO_PACIENTE = re.compile(r"/api/patients/(\d+)(/.*)?")
_DA_LINHA = [(re.compile(rf"/api/{t}/(\d+)(/.*)?"), t) for t in ("notes", "appointments", "tasks", "documentos", "transcricoes", "medidas")]
_ARQUIVO_LIVRE = {("DELETE", re.compile(r"/api/patients/\d+")), ("POST", re.compile(r"/api/patients/\d+/desarquivar"))}  # exclusao.py answers


def _arquivado(metodo: str, path: str, papel: str) -> JSONResponse | None:
    escreve = metodo not in ("GET", "HEAD")
    if papel == "psi" and not escreve:
        return None
    pid = None
    if m := _DO_PACIENTE.fullmatch(path):
        if papel == "psi" and any(metodo == verbo and padrao.fullmatch(path) for verbo, padrao in _ARQUIVO_LIVRE):
            return None
        pid = int(m[1])
    else:
        for padrao, tabela in _DA_LINHA:
            if m := padrao.fullmatch(path):
                pid = db.value(f"SELECT patient_id FROM {tabela} WHERE id = ?", int(m[1]))
                break
    if pid is None or not db.value("SELECT 1 FROM patients WHERE id = ? AND status = 'arquivado'", pid):
        return None
    if papel == "equipe":
        return JSONResponse({"detail": "Paciente não encontrado."}, status_code=404)
    return JSONResponse({"detail": "Este cadastro está arquivado e fica só para consulta. Para mudar algo, desarquive primeiro."}, status_code=409)


async def _gate_admin(request: Request, call_next):
    """The admin area: Navid's team, by an admin login of its own or by a psychologist's login whose e-mail is an admin's."""
    email, ck = await run_in_threadpool(_email_admin, request)
    if not email:
        return JSONResponse({"detail": "Essa área é só da equipe do Navid."}, status_code=403 if ck else 401)
    tok = admin_atual.set(email)
    try:
        return await call_next(request)
    finally:
        admin_atual.reset(tok)


def _email_admin(request: Request) -> tuple[str | None, tuple | None]:
    """The admin's e-mail (None: not an admin), and the consultório's cookie when there is one."""
    ck = _cookie(request.cookies.get(COOKIE))
    email = central.sessao_admin(request.cookies.get(COOKIE_ADMIN))
    if not email and ck:
        with db.usar(ck[2]):
            user = user_da_sessao(ck[1])
        if user and user["papel"] == "psi" and admin_por_conta(user["email"]):
            email = user["email"]
    return email, ck


def admin_por_conta(email: str) -> bool:
    """A psychologist whose account was made admin (dar_admin). Never the built-in admin: anybody could create a
    consultório with that e-mail, so the built-in one enters only with its own password (the navid_admin cookie)."""
    a = central.admin(email)
    return bool(a) and not a["embutido"]


def admin_eu() -> str | None:
    """The admin calling an /api/admin route (the gate already checked)."""
    return admin_atual.get()


def eu() -> dict | None:
    return current.get()


def paciente() -> int | None:
    """The patient id when a patient is calling, else None (the psychologist sees everything)."""
    u = current.get()
    return u["patient_id"] if u and u["papel"] == "pac" else None


def own_patient(pid: int) -> None:
    mine = paciente()
    if mine is not None and mine != pid:
        raise HTTPException(403, "Você só pode ver a sua própria clínica.")


# ------------------------------------------------------------------ the consultório as others see it
def _perfil_publico() -> dict:
    p = db.row("SELECT nome, crp, chave_pix, cidade, antecedencia_cancelamento, duracao FROM profile WHERE id = 1") or {}
    return p


def slug_atual() -> str:
    return db.value("SELECT valor FROM meta WHERE chave = 'slug'") or ""


# the profile's two pictures, kept as data URLs, and where each is served (_foto_do_perfil)
ROTAS_FOTO = {"foto": "foto", "foto_psi": "foto-psi"}


def versao_foto(dados: str) -> str:
    return hashlib.sha256(dados.encode()).hexdigest()[:8]


def url_foto(campo: str, dados: str | None, slug: str | None = None) -> str:
    """A profile picture as the address the screens load it from, never its bytes: the version in it changes with
    the picture, so browsers keep it for good and a new picture shows at once. '' without one."""
    if not dados or not dados.startswith("data:image/"):
        return ""
    return f"/api/c/{slug or slug_atual()}/{ROTAS_FOTO[campo]}?v={versao_foto(dados)}"


def marca() -> dict:
    """What makes the consultório the psychologist's own: name, photo, colours and words.
    Public: the invite page and the consultório's page show it before anyone logs in."""
    p = db.row("SELECT nome, crp, cidade, nome_consultorio, cor, cor_escura, foto, foto_tipo, foto_psi, estilo, apresentacao, boas_vindas, instagram, aceitando, "
               "mostrar_whatsapp, telefone, titulo_prof, mostrar_horarios, mostrar_endereco, end_logradouro, end_bairro, end_uf, end_cep, "
               "modalidade, endereco_publico FROM profile WHERE id = 1") or {}
    fone = re.sub(r"\D", "", p.get("telefone") or "")
    slug = slug_atual()
    return {
        "slug": slug,
        "nome": p.get("nome") or "",
        "nome_consultorio": (p.get("nome_consultorio") or "").strip() or (p.get("nome") or "Clínica"),
        "crp": p.get("crp") or "", "cidade": p.get("cidade") or "",
        "cor": p.get("cor") or "", "cor_escura": p.get("cor_escura") or "", "foto": url_foto("foto", p.get("foto"), slug),
        "foto_tipo": p.get("foto_tipo") or "foto", "foto_psi": url_foto("foto_psi", p.get("foto_psi"), slug),
        "estilo": estilo.com_padrao(p.get("estilo")),
        "apresentacao": p.get("apresentacao") or "", "boas_vindas": p.get("boas_vindas") or "",
        "abordagens": [abordagens.ABORDAGENS[k]["curto"] for k in logic.abordagens_do_consultorio()],
        "instagram": p.get("instagram") or "", "aceitando": bool(p.get("aceitando", 1)), "titulo_prof": p.get("titulo_prof") or "",
        # the consultório's WhatsApp only when the psychologist chose to show it on the public page
        "whatsapp": fone if p.get("mostrar_whatsapp") and len(fone) >= 10 else "",
        # the free slots on the public page, so whoever arrives asks for a time instead of "any time"
        "mostrar_horarios": bool(p.get("mostrar_horarios")) and bool(p.get("aceitando", 1)),
        # online, in person or both, and the address (whole, or only the neighbourhood) when they see people in person
        **_onde(p),
        # the line under the name, the cover, the space and the team (personalizar.py): URLs, never bytes
        **_personalizado(),
    }


def _personalizado() -> dict:
    from . import personalizar  # it imports this module: loaded on first use
    return personalizar.publico()


def _onde(p: dict) -> dict:
    from . import meusite  # it imports this module: loaded on first use
    return meusite.onde_publico(p)


def _no_consultorio(slug: str):
    arq = central.caminho(slug)
    if not arq:
        raise HTTPException(404, "Esta clínica não existe. Confira o link com quem atende você.")
    return db.usar(arq)


# ------------------------------------------------------------------ routes
@router.get("/auth/estado")
def estado(request: Request):
    """Who is here: nobody (the landing page), a psychologist or a patient, and their consultório."""
    ck = _cookie(request.cookies.get(COOKIE))
    adm = central.sessao_admin(request.cookies.get(COOKIE_ADMIN))
    if ck:
        slug, token, arq = ck
        with db.usar(arq):
            user = user_da_sessao(token)
            if user and user["papel"] == "equipe":
                from . import equipe
                membro = equipe.colaborador(user["id"])
                user = {**user, "equipe": equipe.publico(membro)} if membro and membro["ativo"] else None
            if user and user["papel"] == "empresa":
                from . import portal_empresa
                acesso = portal_empresa.acesso_de(user["id"])
                user = {**user, "empresa": portal_empresa.publico(acesso)} if acesso and acesso["ativo"] else None
            if user:
                psi = user["papel"] == "psi"
                # a member of the team sees only whether the consultório is paused, never the plan itself
                ass = central.assinatura(slug) if psi else {"status": central.assinatura(slug)["status"]} if user["papel"] == "equipe" else None
                return {"user": {**user, "slug": slug}, "agora": iso(db.now()), "perfil": _perfil_publico(), "marca": marca(),
                        "dominio": dominio(), "host_slug": slug_do_endereco(request),
                        "admin": adm or (user["email"] if psi and admin_por_conta(user["email"]) else None),
                        "assinatura": ass}
    return {"user": None, "agora": iso(db.now()), "perfil": None, "marca": None, "admin": adm,
            "codigo": bool(os.environ.get("NAVID_CODIGO_CADASTRO")), "sms": envio.sms_ligado(), "cobranca": central.cobranca(),
            "host_slug": slug_do_endereco(request), "dominio": dominio()}


@router.get("/auth/navid")
def navid_publico():
    """What Navid's own pages (the landing page, the Terms, the Privacy Policy) show: how to reach the team
    (NAVID_CONTATO_EMAIL, NAVID_SUPORTE_WHATSAPP; nothing shows while unset) and the plan's price when it is charged.
    `privacidade`: the channel of the person in charge of the data (LGPD, art. 41), the e-mail or, without one, the
    support's WhatsApp; never an address made up here (the admin's "Serviços do servidor" says when it is missing)."""
    email = (os.environ.get("NAVID_CONTATO_EMAIL") or "").strip()
    zap = re.sub(r"\D", "", os.environ.get("NAVID_SUPORTE_WHATSAPP") or "")
    return {"email": email, "whatsapp": zap,
            "privacidade": {"tipo": "email", "valor": email} if email else {"tipo": "whatsapp", "valor": zap} if zap else None,
            "preco": central.PLANOS["basico"]["preco"] if central.cobranca() else None, "termos": TERMOS_VERSAO}


@router.post("/auth/criar-consultorio")
def criar_consultorio(request: Request, response: Response, body: dict = Body(...)):
    codigo = os.environ.get("NAVID_CODIGO_CADASTRO")
    if codigo and (body.get("codigo") or "").strip() != codigo:
        raise HTTPException(403, "Código de cadastro inválido. Peça o código a quem administra este Navid.")
    nome = (body.get("nome") or "").strip()
    email = _valida(body.get("email", ""), body.get("senha", ""), nome)
    if body.get("abordagens") is not None and not abordagens.valida(body["abordagens"]):
        raise HTTPException(422, "Escolha pelo menos uma abordagem.")
    if central.psi_existe(email):
        chave = f"cadastro|{_ip(request)}"  # trying e-mails one by one to see which have a consultório counts
        _limite(chave)
        _falhou(chave)
        raise HTTPException(409, "Já existe uma clínica com esse e-mail. Entre com ela.")
    from . import plano  # the sign-up's codes live there (it imports this module)
    celular = plano.celular_do_cadastro(body, email)  # with the codes on: the e-mail and the phone confirmed
    # a patient's or a team's e-mail: the same login would open two areas. After the codes, so only whoever proved the
    # e-mail is theirs hears it (the first step already says so, in the same words)
    if central.tem_conta(email):
        chave = f"cadastro|{_ip(request)}"
        _limite(chave)
        _falhou(chave)
        raise HTTPException(409, EMAIL_USADO)
    if envio.dois_fatores() and body.get("termos") is not True:
        raise HTTPException(422, "Para criar a clínica, aceite os Termos de Uso e a Política de Privacidade.")
    nome_c = (body.get("nome_consultorio") or "").strip()[:80]
    slug = central.novo_slug(nome_c or nome)
    arq = db.caminho_novo(slug)
    with db.usar(arq):
        seed.reset(slug=slug)  # a new file, empty: the psychologist adds their own patients
        with db.tx() as c:
            cur = c.execute("INSERT INTO users (email, nome, senha, papel, criado_em) VALUES (?, ?, ?, 'psi', ?)",
                            (email, nome, hash_senha(body["senha"]), iso(db.now())))
            c.execute("UPDATE profile SET nome = ?, crp = ?, email = ?, nome_consultorio = ?, telefone = COALESCE(?, telefone), mostrar_horarios = 1 WHERE id = 1",
                      (nome, (body.get("crp") or "").strip(), email, nome_c, celular))
            if body.get("abordagens") is not None:
                logic.definir_abordagens(c, body["abordagens"])
            if body.get("ramo") == "medicina_trabalho":  # Navid Medicina do Trabalho: the site and its drafts speak to companies
                c.execute("UPDATE profile SET ramo = 'medicina_trabalho', titulo_prof = '', modalidade = 'presencial', mostrar_endereco = 1, "
                          "mostrar_whatsapp = 1 WHERE id = 1")
            db.log(c, "psi", nome, "Criou a conta da clínica.")
            if body.get("termos") is True:  # which version, when and from where: kept with the consultório
                c.execute("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('termos', ?)",
                          (json.dumps({"versao": TERMOS_VERSAO, "aceito_em": iso(db.now(seconds=True)), "ip": _ip_curto(request)}),))
                db.log(c, "psi", nome, f"Aceitou os Termos de Uso e a Política de Privacidade (versão {TERMOS_VERSAO}).")
        central.registrar(slug, arq)
        central.conta(email, slug, "psi")
        central.iniciar_assinatura(slug)  # the free month starts now
        plano.celular_confirmado(celular, email, slug)  # one free month per phone
        _entrar(response, request, cur.lastrowid, slug)
    acesso_registrado(request, email, slug, "psi", True)
    return {"ok": True, "slug": slug}


@router.post("/auth/entrar")
def entrar(request: Request, response: Response, body: dict = Body(...)):
    """E-mail and password; the e-mail says which consultório (or consultórios: a patient of two)."""
    email = (body.get("email") or "").strip().lower()
    chave, endereco = f"{email}|{_ip(request)}", f"ip|{_ip(request)}"
    aviso = 'Muitas tentativas. Espere 10 minutos ou use "Esqueci a senha".'
    with bloqueio_registrado(request, email):
        _limite(chave, aviso)
        _limite(endereco, aviso)
    slugs = central.consultorios_do_email(email)
    if body.get("slug"):
        # the login on a consultório's page, also under its old address: that consultório first. A patient at another
        # clinic's door (an old link, a second clinic) still comes in, to their own clinic
        alvo = central.canonico(str(body["slug"]))
        slugs = [s for s in slugs if s == alvo] + [s for s in slugs if s != alvo]
    adm = None if body.get("slug") else central.admin(email)
    # Navid's team with a password of its own (the built-in admin). Checked first: when the owner also has a
    # consultório under that e-mail with the same password, the login opens both the consultório and the admin area
    adm_ok = bool(adm and adm["senha"] and confere_senha(body.get("senha", ""), adm["senha"]))
    from . import plano  # the second step lives there (it imports this module)
    for slug in slugs:
        with _no_consultorio(slug):
            u = db.row("SELECT * FROM users WHERE email = ?", email)
            if u and confere_senha(body.get("senha", ""), u["senha"]):
                _zerar(chave)
                if u["papel"] == "equipe":
                    from . import equipe
                    equipe.pode_entrar(u["id"])  # deactivated: says so (the password matched, so nothing leaks)
                if u["papel"] == "empresa":
                    from . import portal_empresa
                    portal_empresa.pode_entrar(u["id"])
                if u["papel"] in ("psi", "equipe"):
                    # a device not trusted yet: the authenticator app's code, or a code to the e-mail and the phone. The
                    # team follows the psychologist's rule; the admin area, when the same password is also the admin's,
                    # opens after the same step (only for the psychologist)
                    adm_ok = adm_ok and u["papel"] == "psi"
                    pede = plano.segundo_fator(request, email, u["id"], admin=adm_ok, login=body.get("login"))
                    if pede:
                        return pede
                    if adm_ok:
                        cookie_admin(response, request, email)
                _entrar(response, request, u["id"], slug)
                historico_entrada(request, u["id"])
                acesso_registrado(request, email, slug, u["papel"], True)
                return {"ok": True, "papel": u["papel"], "slug": slug}
    if adm_ok:  # the admin area alone, no consultório: a code to the admin's e-mail first
        _zerar(chave)
        pede = plano.segundo_fator(request, email, admin=True, login=body.get("login"))
        if pede:
            return pede
        cookie_admin(response, request, email)
        acesso_registrado(request, email, "", "admin", True)
        return {"ok": True, "papel": "admin", "slug": None}
    if body.get("slug") and (alvo := central.canonico(str(body["slug"]))) and central.caminho(alvo):
        from . import exclusao  # it builds on this module
        with _no_consultorio(alvo):
            if exclusao.encerrado(email, body.get("senha", "")):  # an archived patient: the password matched, so nothing leaks
                _zerar(chave)
                raise HTTPException(403, "Seu acesso foi encerrado pela clínica. Se precisar de algo, fale direto com quem atendia você.")
    if not slugs and not adm:
        confere_senha(body.get("senha", ""), hash_senha("x" * 12))  # same time whether the e-mail exists or not
    acesso_registrado(request, email, slugs[0] if len(slugs) == 1 else "", "", False, motivo="senha")
    n = _falhou(chave)
    _falhou(endereco)
    # the last tries before the pause say so (the same for an e-mail with no account: nothing leaks)
    restam = POR_CHAVE - n
    if restam <= 0:
        raise HTTPException(401, 'E-mail ou senha não conferem. Para proteger a conta, a entrada fica parada por 10 minutos. '
                                 'Se não lembra a senha, use "Esqueci a senha".')
    if n >= POR_CHAVE - 3:
        raise HTTPException(401, f'E-mail ou senha não conferem. {"Resta 1 tentativa" if restam == 1 else f"Restam {restam} tentativas"} '
                                 'antes de uma pausa de 10 minutos. Se não lembra a senha, use "Esqueci a senha".')
    raise HTTPException(401, "E-mail ou senha não conferem.")


@router.post("/auth/sair")
def sair(request: Request, response: Response):
    ck = _cookie(request.cookies.get(COOKIE))
    if ck:  # the old login stops working on the server too, not only in this browser
        slug, token, arq = ck
        with db.usar(arq):
            u = user_da_sessao(token)
            with db.tx() as c:
                c.execute("DELETE FROM auth_sessions WHERE token = ?", (hashlib.sha256(token.encode()).hexdigest(),))
            if u:
                historico_entrada(request, u["id"], "saiu", "Saiu do Navid.")
    central.sair_admin(request.cookies.get(COOKIE_ADMIN))
    response.delete_cookie(COOKIE, path="/")
    response.delete_cookie(COOKIE_ADMIN, path="/")
    return {"ok": True}


@router.get("/me")
def me():
    return {"user": eu(), "agora": iso(db.now()), "perfil": _perfil_publico(), "marca": marca()}


@router.post("/conta/senha")
def trocar_senha(request: Request, body: dict = Body(...)):
    """{atual, nova}: whoever is logged in (psychologist, team, patient) changes the password. One e-mail has one
    password, so it changes in every consultório of that e-mail; every other login of the person ends and the trusted
    devices are forgotten, this browser stays in. A notice goes to the e-mail."""
    u = eu()
    chave = f"senha-atual|{u['email']}"
    _limite(chave)
    atual = str(body.get("atual") or "")
    if not confere_senha(atual, db.value("SELECT senha FROM users WHERE id = ?", u["id"]) or ""):
        _falhou(chave)
        raise HTTPException(422, "A senha atual não confere.")
    nova = str(body.get("nova") or "")
    _valida(u["email"], nova)
    if nova == atual:
        raise HTTPException(422, "Escolha uma senha nova, diferente da atual.")
    novo = hash_senha(nova)
    fica = hashlib.sha256(_cookie(request.cookies.get(COOKIE))[1].encode()).hexdigest()
    for slug in central.consultorios_do_email(u["email"]):
        with _no_consultorio(slug), db.tx() as c:
            ids = [x[0] for x in c.execute("SELECT id FROM users WHERE email = ?", (u["email"],)).fetchall()]
            c.execute("UPDATE users SET senha = ? WHERE email = ?", (novo, u["email"]))
            c.executemany("DELETE FROM auth_sessions WHERE user_id = ? AND token != ?", [(i, fica) for i in ids])
    central._w("DELETE FROM dispositivos WHERE email = ?", u["email"])
    if u["papel"] in ("psi", "equipe"):
        historico_entrada(request, u["id"], "senha", "Trocou a senha.")
    envio.aviso_conta(u["email"], "senha")
    return {"ok": True}


def dono(request: Request, slug: str) -> bool:
    """Whether whoever calls is this consultório's own psychologist (by the session cookie): the previews of what is
    not public yet (the site's draft, an unpublished article)."""
    ck = _cookie(request.cookies.get(COOKIE))
    if not ck or ck[0] != central.canonico(slug):
        return False
    with db.usar(ck[2]):
        user = user_da_sessao(ck[1])
    return bool(user and user["papel"] == "psi")


@router.get("/c/{slug}")
def consultorio_publico(slug: str, request: Request, previa: str | None = None, partes: str | None = None, site: str | None = None):
    """The consultório's page. With `previa` (a proposal's random token), the page as that proposal would make it,
    without saving anything: the preview in Personalizar com IA. With its own site published (meusite.py), the site
    and its latest articles; `site=rascunho`: the draft, only for the psychologist."""
    from . import artigos, meusite
    with _no_consultorio(slug):
        m = marca()
        if previa:
            from . import personalizar
            m = personalizar.previa(m, previa, partes)
        rascunho = site == "rascunho" and dono(request, slug)
        m["site"] = meusite.publico(rascunho)
        if rascunho:
            m["previa"] = True
        m["artigos"] = artigos.recentes(3)
        return m


def _foto_do_perfil(slug: str, coluna: str, request: Request, v: str = "", w: str = "") -> Response:
    """A profile picture as an image file. At the address with its own version (url_foto) it never changes, so it is
    kept for good; any other address is checked again each time. The ETag spares the bytes when it is the same.
    `w`: its smaller copy for the avatars (made with it when it was cropped), when there is one."""
    with _no_consultorio(slug):
        foto = db.value(f"SELECT {coluna} FROM profile WHERE id = 1") or ""
        versao = versao_foto(foto)
        menor = (db.row("SELECT mime, dados FROM imagens_menores WHERE id = ? AND largura = ?", f"{coluna}:{versao}", int(w))
                 if re.fullmatch(r"[0-9]{1,4}", w) else None)
    m = re.fullmatch(r"data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)", foto)
    if not m:
        raise HTTPException(404, "Sem foto.")
    etag = f'"{versao}-{w}"' if menor else f'"{versao}"'
    cab = {"ETag": etag, "Cache-Control": "public, max-age=31536000, immutable" if v == versao else "no-cache"}
    if etag in [t.strip().removeprefix("W/") for t in request.headers.get("if-none-match", "").split(",")]:
        return Response(status_code=304, headers=cab)
    if menor:
        return Response(menor["dados"], media_type=menor["mime"], headers=cab)
    return Response(base64.b64decode(m.group(2)), media_type=m.group(1), headers=cab)


@router.get("/c/{slug}/foto")
def foto_publica(slug: str, request: Request, v: str = "", w: str = ""):
    """The consultório's photo or logo: in the menu, the invite, the page, and the preview Instagram and WhatsApp
    show for the link."""
    return _foto_do_perfil(slug, "foto", request, v, w)


@router.get("/c/{slug}/foto-psi")
def foto_psi_publica(slug: str, request: Request, v: str = "", w: str = ""):
    """The psychologist's own photo, already on the public page: the link's preview when the clinic has no cover nor
    picture of its own (busca._imagem)."""
    return _foto_do_perfil(slug, "foto_psi", request, v, w)


def _livres_publicos(frequencia: str = "") -> list[str]:
    """`frequencia` (semanal, quinzenal, mensal): only the times free at the next repeats too, for whoever wants a fixed
    time. A time someone already asked for on this page is held for them (agenda.reservas), and so are the psychologist's
    events that hold the time; holidays stay out when the psychologist doesn't work on them."""
    p = db.row("SELECT mostrar_horarios, aceitando, antecedencia_agendamento FROM profile WHERE id = 1") or {}
    if not p.get("mostrar_horarios") or not p.get("aceitando", 1):
        return []
    from . import agenda
    minimo = max(2, p.get("antecedencia_agendamento") or 24)
    if frequencia in agenda.PASSOS:
        return agenda.livres_recorrentes(14, minimo, frequencia)
    return logic.horarios_livres(14, minimo, feriados=True)


def _frequencia_pedida(tipo: str, frequencia: str) -> str:
    """semanal|quinzenal|mensal for a fixed time, '' for one session."""
    if frequencia in ("semanal", "quinzenal", "mensal"):
        return frequencia
    return "semanal" if tipo == "recorrente" and frequencia not in ("unica", "extra") else ""


@router.get("/c/{slug}/livres")
def livres_publicos(slug: str, tipo: str = "", frequencia: str = ""):
    """The free starts of the next two weeks, when the psychologist chose to show them. Only the times:
    nothing says who has the other ones. `tipo=recorrente` or `frequencia=semanal|quinzenal`: only the times free at
    the next repeats too (agenda preferences, 6 by default). `sugeridos`: the best ones by the agenda's scoring
    (the reasons stay with the psychologist)."""
    with _no_consultorio(slug):
        from . import agenda
        duracao = db.value("SELECT duracao FROM profile WHERE id = 1") or 50
        freq = _frequencia_pedida(tipo, frequencia)
        livres = _livres_publicos(freq)
        sugeridos: list[str] = []
        if livres:
            try:
                ant = max(2, db.value("SELECT antecedencia_agendamento FROM profile WHERE id = 1") or 24)
                melhores = agenda.melhores_horarios(semanas=2, recorrente=bool(freq), frequencia=freq or "semanal", n=8, minimo_horas=ant)
                sugeridos = [x["inicio"] for x in melhores if x["inicio"] in set(livres)][:4]
            except Exception as e:  # noqa: BLE001 - the free times are what matters; the highlights are a bonus
                print("sugeridos da página:", repr(e))
        return {"livres": livres, "duracao": duracao, "sugeridos": sorted(sugeridos), "frequencia": freq, "agora": iso(db.now())}


@router.post("/c/{slug}/interesse")
def interesse(slug: str, request: Request, body: dict = Body(...)):
    """Someone coming from Instagram leaves a name and a WhatsApp, and maybe one of the free times:
    they go into the waiting list, and the psychologist confirms the time with one click.
    `tipo`: "novo" (first time; `frequencia` semanal, quinzenal or unica) or "paciente" (already in care; `frequencia`
    extra or fixo). A patient is recognized by the phone, on the server only: the answer is the same either way."""
    chave = f"interesse|{slug}|{_ip(request)}"
    _limite(chave)
    if (body.get("site") or "").strip():  # a field people never see: only robots fill it
        return {"ok": True}
    nome = (body.get("nome") or "").strip()[:80]
    fone = (body.get("telefone") or "").strip()[:30]
    if not nome:
        raise HTTPException(422, "Escreva o seu nome.")
    if len(re.sub(r"\D", "", fone)) < 10:
        raise HTTPException(422, "Escreva o seu WhatsApp com DDD.")
    if not body.get("aceite"):
        raise HTTPException(422, "Marque que concorda com o contato pelo WhatsApp.")
    horario = (body.get("horario") or "").strip() or None
    paciente_ja = body.get("tipo") in ("paciente", "recorrente")
    escolha = str(body.get("frequencia") or "")
    with _no_consultorio(slug):
        from . import agenda
        pid = agenda.paciente_pelo_telefone(fone) if paciente_ja else None
        # the time is checked by what the visitor chose only, never by the record the phone matched: otherwise the
        # answer would tell anyone whether a number belongs to a patient (and how often they come)
        if paciente_ja:
            consulta = "" if escolha == "extra" else (escolha if escolha in agenda.PASSOS else "semanal")
            real = db.value("SELECT frequencia FROM patients WHERE id = ?", pid) if pid else None
            freq = "unica" if escolha == "extra" else (real if real in agenda.PASSOS else consulta)  # the psychologist sees the real one
        else:
            freq = escolha if escolha in ("semanal", "quinzenal", "unica") else ""
            consulta = freq if freq in agenda.PASSOS else ""
        quem = db.value("SELECT nome FROM patients WHERE id = ?", pid) if pid else None
        with db.tx() as c:
            # checked and held in the same transaction (one lock for the whole process): two visitors sending the same
            # time at once never both get it; the second one hears it was just taken
            if horario and horario not in _livres_publicos(consulta):
                raise HTTPException(409, "Esse horário não fica livre nas próximas semanas. Escolha outro ou deixe sem horário." if consulta and horario in _livres_publicos()
                                    else "Esse horário acabou de ser ocupado. Escolha outro ou deixe sem horário.")
            cur = c.execute("INSERT INTO waitlist (nome, telefone, preferencia, criado_em, origem, mensagem, horario, tipo, frequencia, patient_id) "
                            "VALUES (?, ?, ?, ?, 'pagina', ?, ?, ?, ?, ?)",
                            (nome, fone, (body.get("preferencia") or "").strip()[:200], iso(db.now()), (body.get("mensagem") or "").strip()[:600], horario,
                             "recorrente" if paciente_ja else "novo", freq, pid))
            o_que = ("uma sessão extra" if freq == "unica" else "um novo horário fixo") if paciente_ja else "uma conversa"
            db.log(c, "pac", logic.primeiro_nome(nome), ("Pediu " + o_que + " pela página da clínica" if paciente_ja else "Deixou o contato pela página da clínica")
                   + (f" ({logic.dia_hora(horario)})." if horario else "."))
            pedido = f" Pediu {logic.dia_hora(horario)}: confirme em Agenda, Pedidos de horário, e a sessão fica marcada." if horario else ""
            titulo = (f"{nome} pediu {o_que}" if paciente_ja else f"{nome} quer marcar uma conversa") + (f" ({logic.dia_hora(horario)})" if horario else "")
            logic.alertar(c, "ok", titulo,
                          # the number was typed by whoever filled the form: it points to a record, it doesn't prove who it is
                          ("Chegou pela página da clínica." + (f" O WhatsApp bate com o cadastro de {quem}: confirme com a pessoa." if pid
                                                                   else " O WhatsApp não bate com um paciente só: confira quem é.")
                           # with a time chosen it is answered in Pedidos de horário, not on the waiting list
                           if paciente_ja else "Chegou pela página da clínica." if horario
                           else "Chegou pela página da clínica (link na bio). Está na lista de espera com o WhatsApp.") + pedido,
                          pid, "/agenda?aba=pedidos")
            from . import push  # it imports this module
            push.ao_psicologo(c, "Pedido pela sua página", f"{logic.primeiro_nome(nome)} " + (f"pediu {o_que}." if paciente_ja else "quer marcar uma conversa."),
                              "/agenda?aba=pedidos", f"pedido-{cur.lastrowid}")
            if logic.ligada("pedido"):
                logic.enviar(c, None, "WhatsApp", logic.assunto("pedido"), logic.texto("pedido", nome), "pedido", para=nome)
    _falhou(chave)  # counts towards the limit: 10 in 10 minutes from one address
    return {"ok": True}


@router.post("/patients/{pid}/convite")
def criar_convite(pid: int):
    p = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    if db.value("SELECT 1 FROM users WHERE patient_id = ?", pid):
        raise HTTPException(409, f"{p['nome']} já tem acesso. Para trocar, remova o acesso primeiro.")
    token = secrets.token_urlsafe(18)
    agora = db.now()
    with db.tx() as c:
        c.execute("DELETE FROM invites WHERE patient_id = ? AND usado_em IS NULL", (pid,))  # only the newest link works
        c.execute("INSERT INTO invites (token, patient_id, criado_em, expira_em) VALUES (?, ?, ?, ?)",
                  (token, pid, iso(agora), iso(agora + timedelta(days=CONVITE_DIAS))))
        db.log(c, "psi", logic.psicologo(), f"Gerou o link para {p['nome']} criar o acesso ao app.")
        from . import contrato  # late: contrato builds on auth
        if not db.value("SELECT 1 FROM contratos WHERE patient_id = ?", pid):
            contrato.ao_cadastrar(c, pid)  # with the automatic sending on, an older patient's invite brings it too
        # the automatic welcome said "em seguida mando o link": the link (the drawer's welcome or invite) takes its place,
        # so a second, different welcome is never offered
        c.execute("DELETE FROM outbox WHERE patient_id = ? AND origem = 'cadastro' AND enviada_em IS NULL "
                  "AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')", (pid,))
    return {"token": token, "slug": slug_atual(), "caminho": f"/c/{slug_atual()}/convite/{token}",
            "expira_em": iso(agora + timedelta(days=CONVITE_DIAS)),
            "mensagem": logic.texto("convite", p["nome"], link="{link}")}


def convite_aberto(pid: int) -> str | None:
    """The full link of the invite still open for a patient with no account; None otherwise (nothing is created)."""
    if db.value("SELECT 1 FROM users WHERE patient_id = ?", pid):
        return None
    tok = db.value("SELECT token FROM invites WHERE patient_id = ? AND usado_em IS NULL AND expira_em > ? ORDER BY criado_em DESC LIMIT 1",
                   pid, iso(db.now()))
    if not tok:
        return None
    from . import whatsapp  # late: whatsapp builds on auth
    return f"{whatsapp._base(slug_atual())}/c/{slug_atual()}/convite/{tok}"


def link_convite(pid: int) -> str | None:
    """The full invite link for a patient with no account yet: the one still open, else a new one (messages queued by the
    server, such as "sessão marcada", carry it). None once the account exists."""
    if db.value("SELECT 1 FROM users WHERE patient_id = ?", pid):
        return None
    tok = db.value("SELECT token FROM invites WHERE patient_id = ? AND usado_em IS NULL AND expira_em > ? ORDER BY criado_em DESC LIMIT 1",
                   pid, iso(db.now()))
    if not tok:
        tok = criar_convite(pid)["token"]
    from . import whatsapp  # late: whatsapp builds on auth
    return f"{whatsapp._base(slug_atual())}/c/{slug_atual()}/convite/{tok}"


@router.delete("/patients/{pid}/acesso")
def remover_acesso(pid: int):
    p = db.row("SELECT nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    u = db.row("SELECT email FROM users WHERE patient_id = ? AND papel = 'pac'", pid)
    with db.tx() as c:
        c.execute("DELETE FROM users WHERE patient_id = ? AND papel = 'pac'", (pid,))
        c.execute("DELETE FROM invites WHERE patient_id = ?", (pid,))
        db.log(c, "psi", logic.psicologo(), f"Removeu o acesso de {p['nome']}.")
    if u:
        central.tirar_conta(u["email"], slug_atual())
    return {"ok": True}


def _clinica() -> str:
    """The clinic's name, or the psychologist's when it has none of its own (as the messages say it)."""
    return (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip() or logic.psicologo()


def acesso(pid: int) -> dict:
    """sem, convidado (a link waiting), vencido (the last link expired unused) or ativo. The link itself only comes from
    GET /patients/{pid}/convite, for who can send it."""
    u = db.row("SELECT email, criado_em, ultimo_acesso FROM users WHERE patient_id = ?", pid)
    if u:
        return {"estado": "ativo", **u}
    inv = db.row("SELECT criado_em, expira_em FROM invites WHERE patient_id = ? AND usado_em IS NULL ORDER BY criado_em DESC LIMIT 1", pid)
    if not inv:
        return {"estado": "sem"}
    return {"estado": "convidado" if inv["expira_em"] > iso(db.now()) else "vencido", **inv}


@router.get("/patients/{pid}/convite")
def ver_link(pid: int):
    """The link to send again: the invite waiting (or the one that expired), or, with the account made, the address where
    the patient logs in, with the e-mail they use."""
    p = db.row("SELECT nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    a = acesso(pid)
    out = {"estado": a["estado"], "slug": slug_atual(), "expira_em": a.get("expira_em")}
    if a["estado"] == "ativo":
        return {**out, "caminho": f"/c/{slug_atual()}/entrar", "email": a["email"],
                "mensagem": f"Oi, {logic.primeiro_nome(p['nome'])}. Você entra no espaço de {_clinica()} por este link, "
                            f"com o e-mail {a['email']} e a sua senha: {{link}}"}
    inv = db.row("SELECT token FROM invites WHERE patient_id = ? AND usado_em IS NULL ORDER BY criado_em DESC LIMIT 1", pid)
    if not inv:
        return {**out, "caminho": None, "mensagem": ""}
    return {**out, "caminho": f"/c/{slug_atual()}/convite/{inv['token']}", "mensagem": logic.texto("convite", p["nome"], link="{link}")}


def _convite(token: str) -> dict:
    inv = db.row("SELECT i.*, p.nome, p.email FROM invites i JOIN patients p ON p.id = i.patient_id WHERE i.token = ?", token)
    if inv and inv["usado_em"]:  # the old message tapped again: the account is there, the page leads to the login
        raise HTTPException(410, "Você já criou a sua conta com este convite. Entre com o seu e-mail e a sua senha.")
    if not inv or inv["expira_em"] <= iso(db.now()):
        # an expired link and one replaced by a newer one look alike: both point to the newest message
        raise HTTPException(404, f"Ele venceu ou foi trocado por um mais novo. Use o link da última mensagem de {logic.psicologo()}, ou peça um link novo.")
    return inv


@router.get("/c/{slug}/convites/{token}")
def ver_convite(slug: str, token: str):
    with _no_consultorio(slug):
        inv = _convite(token)
        from . import asaas, contrato, questionario_inicial, whatsapp  # late: they build on auth
        pac = db.row("SELECT abordagem, telefone FROM patients WHERE id = ?", inv["patient_id"]) or {}
        # the session already booked, so the page says what the account is for, and when
        prox = db.value("SELECT inicio FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio >= ? "
                        "ORDER BY inicio LIMIT 1", inv["patient_id"], iso(db.now() - timedelta(hours=1)))
        return {"nome": inv["nome"], "email": inv["email"], "psicologo": logic.psicologo(), "expira_em": inv["expira_em"],
                "sessao": logic.quando_txt(prox) if prox else None,
                "marca": marca(), "whatsapp": whatsapp.ligado() and bool(whatsapp.telefone(pac.get("telefone"))),
                "pix": bool((_perfil_publico().get("chave_pix") or "").strip()) or asaas.ligado(),  # the page promises Pix only then
                # what waits after the account, so the page can say it
                "depois": {"questionario": bool(questionario_inicial.do_paciente(questionario_inicial.abordagem(pac))),
                           "contrato": bool(contrato.pendente(inv["patient_id"]))}}


@router.post("/c/{slug}/convites/{token}")
def aceitar_convite(slug: str, token: str, request: Request, response: Response, body: dict = Body(...)):
    slug = central.canonico(slug) or slug  # a link sent before the clinic changed its address: the account goes under the new one
    with _no_consultorio(slug):
        inv = _convite(token)
        email = _valida(body.get("email", ""), body.get("senha", ""))
        if db.value("SELECT 1 FROM users WHERE email = ?", email):
            raise HTTPException(409, "Já existe uma conta com esse e-mail nesta clínica. Entre com ela ou use outro e-mail.")
        if central.psi_existe(email) or central.equipe_existe(email):  # a psychologist's or a team's e-mail: one login would open two areas
            raise HTTPException(409, "Esse e-mail já tem uma conta no Navid. Use outro e-mail para a conta do paciente.")
        from . import plano  # the codes live there (it imports this module)
        # the e-mail the psychologist registered, typed again by the patient: two sources agree, so no trip to the mailbox
        # (the code is there so "Esqueci a senha" reaches the right inbox); any other e-mail is confirmed by the code
        cadastrado = (inv["email"] or "").strip().lower()
        if email != cadastrado and (pede := plano.convite_confirmado(request, f"{slug}:{token}", email, body.get("codigo"), body.get("pular") is True)):
            return pede
        with db.tx() as c:
            cur = c.execute("INSERT INTO users (email, nome, senha, papel, patient_id, criado_em) VALUES (?, ?, ?, 'pac', ?, ?)",
                            (email, inv["nome"], hash_senha(body["senha"]), inv["patient_id"], iso(db.now())))
            c.execute("UPDATE invites SET usado_em = ? WHERE token = ?", (iso(db.now()), token))
            c.execute("UPDATE patients SET email = COALESCE(NULLIF(email, ''), ?) WHERE id = ?", (email, inv["patient_id"]))
            if body.get("whatsapp"):  # the box on the invite: reminders by WhatsApp, sent by Navid for the consultório
                from . import whatsapp
                whatsapp.autorizar(c, inv["patient_id"], True, "convite")
            db.log(c, "pac", logic.primeiro_nome(inv["nome"]), "Criou a conta e entrou no app.")
            central.conta(email, slug, "pac")  # inside: if the e-mail index refuses it, the account and the invite stay as they were
        _entrar(response, request, cur.lastrowid, slug)
    acesso_registrado(request, email, slug, "pac", True)
    return {"ok": True}
