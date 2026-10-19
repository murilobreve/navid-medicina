"""Pix com baixa automática: each charge gets a Pix of its own from the psychologist's own Asaas account, and the
payment confirms itself (Asaas calls the webhook; the minute loop asks as a safety net).

- Configurações, Pagamentos: the psychologist pastes the API key of their Asaas account. It is checked with a read that
  changes nothing, its environment (sandbox or production) comes from its prefix, and it is kept encrypted with the
  master key, like the Google token (video.py). A webhook is created in that account, pointing to
  /api/asaas/webhook/<slug>, with a random token kept encrypted too.
- A charge gets one Asaas payment, when the patient opens it to pay or when the psychologist sends it: a customer for
  whoever pays (name and CPF, which Asaas requires) and a PIX payment described as "Sessões de psicologia", nothing
  clinical. Its QR code is kept (asaas_pix) and shown again until it expires.
- Paid (webhook or poll): the same path as the psychologist's "Recebi" (financeiro.receber), once, with pago_via 'asaas'.
- Paid another way, cancelled or with a new value: the pending Asaas payment is removed (best effort, and again by the
  minute loop).

Asaas is reached only through `_http` (the tests replace it). What the docs did not settle lives in the constants below."""

import base64
import hmac
import ipaddress
import json
import os
import re
import secrets
import threading
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from . import auth, central, db, financeiro, jornada, logic, transcricao
from .db import iso, log

router = APIRouter(prefix="/api")

# docs.asaas.com/docs/authentication-2: the key in the access_token header, one base URL per environment, and the
# key's prefix says which. A key without either prefix (older accounts) is tried in production, then in the sandbox.
BASE = {"producao": "https://api.asaas.com/v3", "sandbox": "https://api-sandbox.asaas.com/v3"}
PREFIXOS = {"$aact_prod_": "producao", "$aact_hmlg_": "sandbox"}
VALIDAR = "/myAccount/status/"   # a read with no side effect; answers the account's id and approval (general)
AGENTE = "Navid"                 # User-Agent: required for accounts created from 13/06/2024 on
TEMPO = 10                       # seconds for each call
# what the webhook listens to: a Pix paid arrives as PAYMENT_RECEIVED; CONFIRMED is for card and boleto, kept for safety
EVENTOS = ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED", "PAYMENT_DELETED", "PAYMENT_REFUNDED"]
STATUS_DO_EVENTO = {"PAYMENT_RECEIVED": "RECEIVED", "PAYMENT_CONFIRMED": "CONFIRMED", "PAYMENT_DELETED": "DELETED",
                    "PAYMENT_REFUNDED": "REFUNDED"}
PAGO = {"RECEIVED", "CONFIRMED"}
ABERTO = {"PENDING", "OVERDUE"}   # still payable: a Pix past its due date can still be paid
DESCRICAO = "Sessões de psicologia"
# asaas.com/precos-e-taxas, read on 19/10/2026
TAXA = "R$ 1,99 por Pix recebido (R$ 0,99 nos 3 primeiros meses da conta), sem mensalidade"
TAXA_EM = "19/10/2026"

POLL_DIAS = 3          # the minute loop asks about payments made in the last 3 days...
POLL_MINUTOS = 10      # ...at most every 10 minutes each
ESPERA_SEGUNDOS = 30   # while the patient waits on the screen, Asaas is asked at most every 30 seconds

FORA = "O Asaas não respondeu agora. Tente de novo em instantes."


class AsaasErro(Exception):
    pass


# ------------------------------------------------------------------ the network and the secrets
def _http(metodo: str, url: str, chave: str, corpo: dict | None = None) -> tuple[int, dict]:
    """The only door to Asaas: (HTTP status, the JSON answer). No answer at all raises AsaasErro.
    The key travels in the access_token header and nowhere else: never in a message or a log."""
    cab = {"access_token": chave, "Accept": "application/json", "User-Agent": AGENTE}
    dados = None
    if corpo is not None:
        dados, cab["Content-Type"] = json.dumps(corpo).encode(), "application/json"
    req = urllib.request.Request(url, data=dados, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=TEMPO) as r:
            bruto, st = r.read(), r.status
    except urllib.error.HTTPError as e:
        bruto, st = e.read(), e.code
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        # no chained traceback: it would carry the request and its header (an invalid header's error quotes its value)
        raise AsaasErro(FORA) from None
    try:
        j = json.loads(bruto or b"{}")
    except ValueError:
        j = {}
    return st, j if isinstance(j, dict) else {"data": j}


def _cifrar(texto: str, para: str) -> str:
    nonce = secrets.token_bytes(12)
    return base64.b64encode(nonce + AESGCM(transcricao._mestra()).encrypt(nonce, texto.encode(), f"navid:asaas:{para}".encode())).decode()


def _decifrar(guardado: str, para: str) -> str:
    bruto = base64.b64decode(guardado)
    return AESGCM(transcricao._mestra()).decrypt(bruto[:12], bruto[12:], f"navid:asaas:{para}".encode()).decode()


def config() -> dict:
    """The connection, as kept in profile.asaas: the key and the webhook's token encrypted, the rest in the clear."""
    return db.loads(db.value("SELECT asaas FROM profile WHERE id = 1"), {})


def _chave(cfg: dict) -> str | None:
    """The API key in the clear, or None when there is none or the master key changed and it no longer opens."""
    if not cfg.get("chave"):
        return None
    try:
        return _decifrar(cfg["chave"], "chave")
    except (InvalidTag, ValueError):
        return None


def ligado() -> bool:
    """The consultório receives through Asaas: each charge gets a Pix of its own."""
    return _chave(config()) is not None


def _url(cfg: dict, caminho: str) -> str:
    return BASE[cfg.get("ambiente") if cfg.get("ambiente") in BASE else "producao"] + caminho


def _mensagem(r: dict) -> str:
    """What Asaas said went wrong (errors[].description, in Portuguese), short."""
    erros = r.get("errors") if isinstance(r.get("errors"), list) else []
    d = next((str(e.get("description") or "") for e in erros if isinstance(e, dict) and e.get("description")), "")
    return d.strip()[:200]


def _agora() -> str:
    return db.now(True).isoformat(timespec="seconds")


def _antes(**kw) -> str:
    return (db.now(True) - timedelta(**kw)).isoformat(timespec="seconds")


def _me() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


# one payment per charge: two clicks, or the patient and the psychologist at once, wait for each other
_travas: dict[str, threading.Lock] = {}
_travas_lock = threading.Lock()


def _trava(cid: int) -> threading.Lock:
    k = f"{db.db_path()}:{cid}"
    with _travas_lock:
        if len(_travas) > 2000:  # the ones nobody holds go; a busy one stays
            for chave in [x for x, t in _travas.items() if not t.locked()]:
                del _travas[chave]
        return _travas.setdefault(k, threading.Lock())


# ------------------------------------------------------------------ the connection
def estado() -> dict:
    """What Configurações, Pagamentos shows."""
    cfg = config()
    tem = bool(cfg.get("chave"))
    abre = tem and _chave(cfg) is not None
    mes = db.now().date().isoformat()[:7]
    return {
        "conectado": abre, "reconectar": tem and not abre,
        "ambiente": cfg.get("ambiente") or "", "conectado_em": cfg.get("conectado_em"),
        "situacao": cfg.get("situacao") or "",  # the account's approval at Asaas (APPROVED, PENDING, AWAITING_APPROVAL...)
        "aviso_automatico": bool(cfg.get("webhook")), "aviso": cfg.get("aviso") or "",
        "confirmados_mes": db.value("SELECT COUNT(*) FROM charges WHERE pago_via = 'asaas' AND substr(pago_em, 1, 7) = ?", mes) or 0,
        "taxa": TAXA, "taxa_em": TAXA_EM,
    }


def _validar(chave: str) -> tuple[str, dict]:
    """(environment, the account's status) for a key Asaas accepts; 422 otherwise."""
    ambientes = [a for p, a in PREFIXOS.items() if chave.startswith(p)] or ["producao", "sandbox"]
    for amb in ambientes:
        try:
            st, r = _http("GET", BASE[amb] + VALIDAR, chave)
        except AsaasErro as e:
            raise HTTPException(502, str(e)) from None
        if st == 200:
            return amb, r
        if st not in (401, 403):
            raise HTTPException(502, "O Asaas não conferiu a chave agora. Tente de novo em instantes.")
    raise HTTPException(422, "O Asaas não aceitou essa chave. Confira se copiou a chave inteira, de uma conta ativa.")


def _publico(host: str) -> bool:
    """An address Asaas can reach: not this computer nor a private network."""
    if not host or "." not in host or host == "localhost" or host.endswith(".localhost"):
        return False
    try:
        return ipaddress.ip_address(host).is_global
    except ValueError:
        return True


def _endereco_webhook(request: Request, slug: str) -> str:
    """Where Asaas sends its notices: Navid's main address when there is one, else the one the screen was opened at.
    '' on one's own computer, which Asaas cannot reach."""
    principal = (os.environ.get("NAVID_HOST_PRINCIPAL") or "").strip().lower()
    origem = f"https://{principal}" if principal else f"{'https' if auth._https(request) else 'http'}://{request.headers.get('host') or ''}"
    host = urllib.parse.urlsplit(origem).hostname or ""
    return f"{origem}/api/asaas/webhook/{slug}" if _publico(host) else ""


def _email() -> str:
    return ((db.value("SELECT email FROM profile WHERE id = 1") or "").strip()
            or db.value("SELECT email FROM users WHERE papel = 'psi' ORDER BY id LIMIT 1") or "")


def _criar_webhook(chave: str, amb: str, url: str, token: str) -> tuple[str, str]:
    """(webhook id, '') or ('', why not). An earlier webhook to the same address is removed first: an account holds
    at most 10, and reconnecting must not pile them up."""
    cfg = {"ambiente": amb}
    try:
        st, r = _http("GET", _url(cfg, "/webhooks?limit=100"), chave)
        for w in (r.get("data") or []) if st == 200 else []:
            if isinstance(w, dict) and w.get("url") == url and w.get("id"):
                _http("DELETE", _url(cfg, f"/webhooks/{w['id']}"), chave)
        st, r = _http("POST", _url(cfg, "/webhooks"), chave, {
            "name": "Navid: Pix automático", "url": url, "email": _email(), "enabled": True, "interrupted": False,
            "apiVersion": 3, "authToken": token, "sendType": "SEQUENTIALLY", "events": EVENTOS})
    except AsaasErro:
        return "", "O Asaas não respondeu ao criar o aviso de pagamento."
    if st == 200 and r.get("id"):
        return str(r["id"]), ""
    return "", f"O Asaas não criou o aviso de pagamento{': ' + _mensagem(r) if _mensagem(r) else '.'}"


def _soltar_webhook(cfg: dict) -> None:
    chave = _chave(cfg)
    if chave and cfg.get("webhook"):
        try:
            _http("DELETE", _url(cfg, f"/webhooks/{cfg['webhook']}"), chave)
        except AsaasErro:
            pass


def _apagar_pendentes(cfg: dict) -> None:
    """Best effort: the payments still open removed from the account of `cfg`, so none of their QR codes can be paid
    with nobody here to see it (disconnecting, or reconnecting with another account)."""
    chave = _chave(cfg)
    if not chave:
        return
    for r in db.rows("SELECT asaas_id FROM charges WHERE asaas_id != '' AND asaas_status IN ('PENDING', 'OVERDUE') "
                     "ORDER BY id DESC LIMIT 30"):
        try:
            _http("DELETE", _url(cfg, f"/payments/{r['asaas_id']}"), chave)
        except AsaasErro:
            break


def _esquecer_pendentes(c) -> None:
    """Payments of an account no longer connected: the next Pix of each open charge is made anew."""
    c.execute("DELETE FROM asaas_pix WHERE charge_id IN (SELECT id FROM charges WHERE pago_em IS NULL)")
    c.execute("UPDATE charges SET asaas_id = '', asaas_status = '' WHERE pago_em IS NULL AND asaas_id != ''")
    c.execute("DELETE FROM asaas_clientes")


@router.get("/asaas")
def ver():
    return estado()


@router.post("/asaas/conectar")
def conectar(request: Request, body: dict = Body(...)):
    chave = str(body.get("chave") or "").strip().strip("'\"").strip()
    if not re.fullmatch(r"\$aact_[A-Za-z0-9_$:=+/.-]{20,400}", chave):
        raise HTTPException(422, "Cole a chave de API do Asaas inteira. Ela começa com $aact_.")
    amb, conta = _validar(chave)
    antes = config()
    if antes.get("conta") and antes.get("conta") != str(conta.get("id") or ""):
        _apagar_pendentes(antes)  # another account: the open Pix of the old one go with the old key
    _soltar_webhook(antes)  # reconnecting: the old notice goes with the old key
    url = _endereco_webhook(request, auth.slug_atual())
    token = secrets.token_urlsafe(32)  # 43 characters: Asaas asks for 32 to 255
    webhook, aviso = _criar_webhook(chave, amb, url, token) if url else ("", "")
    cfg = {"chave": _cifrar(chave, "chave"), "ambiente": amb, "conta": str(conta.get("id") or ""),
           "situacao": str(conta.get("general") or ""), "webhook": webhook, "token": _cifrar(token, "webhook") if webhook else "",
           "conectado_em": iso(db.now()), "aviso": aviso}
    with db.tx() as c:
        if antes.get("conta") != cfg["conta"]:
            _esquecer_pendentes(c)
        c.execute("UPDATE profile SET asaas = ? WHERE id = 1", (json.dumps(cfg),))
        log(c, "psi", _me(), "Conectou a conta do Asaas para o Pix automático" + (", no sandbox (para testes)." if amb == "sandbox" else "."))
    return estado()


@router.post("/asaas/desconectar")
def desconectar():
    """The webhook and the payments still open are removed from the account (best effort), then the key is forgotten."""
    cfg = config()
    _apagar_pendentes(cfg)
    _soltar_webhook(cfg)
    with db.tx() as c:
        _esquecer_pendentes(c)
        c.execute("UPDATE profile SET asaas = '{}' WHERE id = 1")
        if cfg:
            log(c, "psi", _me(), "Desconectou a conta do Asaas. O Pix volta a ser pela chave, com a confirmação à mão.")
    return estado()


# ------------------------------------------------------------------ a charge's Pix
def _pagador(pid: int) -> dict:
    """Who pays: the legal guardian when there is one with a CPF, else the patient. Asaas needs a valid CPF."""
    p = db.row("SELECT nome, cpf, responsavel_nome, responsavel_cpf FROM patients WHERE id = ?", pid) or {}
    resp = (p.get("responsavel_nome") or "").strip()
    if resp and jornada.cpf_valido(p.get("responsavel_cpf") or ""):
        return {"nome": resp, "cpf": re.sub(r"\D", "", p["responsavel_cpf"]), "campo": "responsavel_cpf"}
    if jornada.cpf_valido(p.get("cpf") or ""):
        return {"nome": p["nome"], "cpf": re.sub(r"\D", "", p["cpf"]), "campo": "cpf"}
    return {"nome": resp or p.get("nome") or "", "cpf": "", "campo": "responsavel_cpf" if resp else "cpf"}


def _cliente(pid: int, pagador: dict, chave: str, cfg: dict, novo: bool = False) -> str:
    """The payer's customer in the Asaas account, made once per patient and CPF. No e-mail nor phone goes, and Asaas's
    own notices stay off: the messages are the consultório's."""
    if not novo:
        cid = db.value("SELECT cliente FROM asaas_clientes WHERE patient_id = ? AND cpf = ?", pid, pagador["cpf"])
        if cid:
            return cid
    st, r = _http("POST", _url(cfg, "/customers"), chave, {
        "name": pagador["nome"][:100], "cpfCnpj": pagador["cpf"], "externalReference": f"navid:{auth.slug_atual()}:paciente:{pid}",
        "notificationDisabled": True})
    if st != 200 or not r.get("id"):
        raise AsaasErro(_mensagem(r) or "O Asaas não aceitou o cadastro de quem paga.")
    with db.tx() as c:
        c.execute("INSERT OR REPLACE INTO asaas_clientes (patient_id, cpf, cliente, criado_em) VALUES (?, ?, ?, ?)",
                  (pid, pagador["cpf"], str(r["id"]), iso(db.now())))
    return str(r["id"])


def _criar(ch: dict, pagador: dict, chave: str, cfg: dict) -> None:
    """A PIX payment for the charge, kept on it. The due date is never in the past (Asaas refuses it)."""
    hoje = db.now().date().isoformat()
    corpo = {"billingType": "PIX", "value": round(ch["valor"], 2), "dueDate": max(ch["vencimento"][:10], hoje),
             "description": DESCRICAO, "externalReference": f"navid:{auth.slug_atual()}:{ch['id']}"}
    guardado = db.value("SELECT 1 FROM asaas_clientes WHERE patient_id = ? AND cpf = ?", ch["patient_id"], pagador["cpf"])
    for vez in (1, 2):
        corpo["customer"] = _cliente(ch["patient_id"], pagador, chave, cfg, novo=vez == 2)
        st, r = _http("POST", _url(cfg, "/payments"), chave, corpo)
        if st == 200 and r.get("id"):
            break
        if vez == 2 or not guardado or st not in (400, 404):
            raise AsaasErro(_mensagem(r) or "O Asaas não criou o Pix agora. Tente de novo em instantes.")
        # the customer kept here was removed in the Asaas account meanwhile: once more with a new one
    agora = _agora()
    with db.tx() as c:
        c.execute("UPDATE charges SET asaas_id = ?, asaas_status = ? WHERE id = ?", (str(r["id"]), str(r.get("status") or "PENDING"), ch["id"]))
        c.execute("INSERT OR REPLACE INTO asaas_pix (charge_id, pagamento, valor, imagem, copia_cola, expira_em, criado_em, visto_em) "
                  "VALUES (?, ?, ?, '', '', NULL, ?, ?)", (ch["id"], str(r["id"]), round(ch["valor"], 2), agora, agora))


def _data_asaas(v) -> str | None:
    """'2026-10-05 23:59:59' (Asaas's way, in Brasília time) as 2026-10-05T23:59."""
    s = str(v or "").strip().replace(" ", "T")
    if len(s) == 10:
        s += "T23:59"  # a day alone: it is valid through that day
    try:
        return iso(datetime.fromisoformat(s[:19]))
    except ValueError:
        return None


def _buscar_qr(cid: int, pagamento: str, chave: str, cfg: dict) -> dict:
    st, r = _http("GET", _url(cfg, f"/payments/{pagamento}/pixQrCode"), chave)
    if st != 200 or not r.get("payload"):
        raise AsaasErro(_mensagem(r) or "O Asaas não mandou o QR code agora. Tente de novo em instantes.")
    imagem = str(r.get("encodedImage") or "")
    if len(imagem) > 300_000 or not re.fullmatch(r"[A-Za-z0-9+/=\s]*", imagem):
        imagem = ""  # the screen draws the QR from the copia e cola instead
    with db.tx() as c:
        c.execute("UPDATE asaas_pix SET imagem = ?, copia_cola = ?, expira_em = ? WHERE charge_id = ?",
                  (re.sub(r"\s", "", imagem), str(r["payload"])[:1000], _data_asaas(r.get("expirationDate")), cid))
    return db.row("SELECT * FROM asaas_pix WHERE charge_id = ?", cid)


def _expirou(x: dict) -> bool:
    return bool(x.get("expira_em")) and x["expira_em"] <= iso(db.now() + timedelta(minutes=1))


def _cobranca(cid: int) -> dict:
    ch = db.row("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.id = ?", cid)
    if not ch:
        raise HTTPException(404, "Cobrança não encontrada.")
    if auth.paciente() is not None:
        auth.own_patient(ch["patient_id"])
    if ch["convenio_id"] is not None:
        raise HTTPException(409, "Essa sessão é paga pelo convênio.")
    return ch


def _base(cfg: dict, ch: dict) -> dict:
    return {"modo": "asaas", "ambiente": cfg.get("ambiente") or "", "valor": ch["valor"], "charge_id": ch["id"]}


def _resposta(cfg: dict, ch: dict, x: dict | None) -> dict:
    if ch["pago_em"]:
        return {**_base(cfg, ch), "estado": "pago", "pago_em": ch["pago_em"], "automatico": ch.get("pago_via") == "asaas"}
    if ch["cancelada_em"]:
        return {**_base(cfg, ch), "estado": "cancelada"}
    if not x or not x.get("copia_cola") or not ch.get("asaas_id") or ch.get("asaas_status") not in ABERTO:
        return {**_base(cfg, ch), "estado": "novo"}
    return {**_base(cfg, ch), "estado": "expirado" if _expirou(x) else "aguardando", "imagem": x["imagem"],
            "copia_cola": x["copia_cola"], "expira_em": x["expira_em"]}


def abrir(ch: dict) -> dict:
    """The charge's Pix, made once: reused while it is still valid and of the same value; a new one otherwise."""
    cfg = config()
    chave = _chave(cfg)
    if not chave:
        return {"modo": "estatico"}
    if ch["pago_em"] or ch["cancelada_em"]:
        return _resposta(cfg, ch, None)
    with _trava(ch["id"]):
        for _ in range(3):  # at most: the old payment dropped (new value, or a code already expired), then a new one
            ch = _cobranca(ch["id"])  # again, after waiting for the other click
            if ch["pago_em"] or ch["cancelada_em"]:
                return _resposta(cfg, ch, None)
            x = db.row("SELECT * FROM asaas_pix WHERE charge_id = ?", ch["id"])
            valido = bool(ch["asaas_id"]) and ch["asaas_status"] in ABERTO and bool(x) and x["pagamento"] == ch["asaas_id"]
            if valido and abs(x["valor"] - ch["valor"]) >= 0.005:
                if not _soltou(ch["id"], chave, cfg):  # the value changed since: the old Pix would charge the old one
                    return {**_base(cfg, ch), "estado": "erro", "mensagem": FORA}
                continue
            try:
                if not valido:
                    pagador = _pagador(ch["patient_id"])
                    if not pagador["cpf"]:
                        return {**_base(cfg, ch), "estado": "sem_cpf", "pagador": pagador["nome"], "campo": pagador["campo"]}
                    _criar(ch, pagador, chave, cfg)
                    x = db.row("SELECT * FROM asaas_pix WHERE charge_id = ?", ch["id"])
                if not x["copia_cola"] or _expirou(x):
                    x = _buscar_qr(ch["id"], x["pagamento"], chave, cfg)
            except AsaasErro as e:
                return {**_base(cfg, ch), "estado": "erro", "mensagem": str(e)}
            ch = _cobranca(ch["id"])
            if not _expirou(x):
                return _resposta(cfg, ch, x)
            if not _soltou(ch["id"], chave, cfg):  # Asaas handed an expired code again: drop that payment, make a new one
                break
    return {**_base(cfg, ch), "estado": "erro", "mensagem": "O Asaas não mandou um código válido agora. Tente de novo em instantes."}


def pix_texto(ch: dict) -> str | None:
    """The Pix of the "cobrar" message when Asaas is on: the charge's own copia e cola, which confirms itself.
    None: the consultório's static key (logic.pix_texto)."""
    if ch.get("convenio_id") is not None or ch.get("pago_em") or ch.get("cancelada_em") or not config().get("chave"):
        return None
    try:
        r = abrir(ch)
    except HTTPException:
        return None
    if r.get("estado") != "aguardando":
        return None
    return f"Pague pelo Pix de {logic.reais(ch['valor'])} com este código copia e cola, e o pagamento é confirmado sozinho:\n{r['copia_cola']}\n"


@router.post("/charges/{cid}/pix")
def abrir_pix(cid: int):
    """The patient opens a charge to pay (or the psychologist, to see it): its Pix, made now if it doesn't exist."""
    return abrir(_cobranca(cid))


@router.get("/charges/{cid}/pix")
def ver_pix(cid: int):
    """The screen asks every few seconds while the patient pays. With the code on the screen and no news for 30
    seconds, Asaas is asked too: on one's own computer no notice arrives."""
    ch = _cobranca(cid)
    cfg = config()
    chave = _chave(cfg)
    if not chave:
        return {"modo": "estatico"}
    x = db.row("SELECT * FROM asaas_pix WHERE charge_id = ?", cid)
    if (x and not ch["pago_em"] and not ch["cancelada_em"] and ch["asaas_status"] in ABERTO and x["pagamento"] == ch["asaas_id"]
            and x["visto_em"] <= _antes(seconds=ESPERA_SEGUNDOS)):
        try:
            _consultar(cid, ch["asaas_id"], chave, cfg)
        except AsaasErro:
            pass
        ch = _cobranca(cid)
    return _resposta(cfg, ch, x)


# ------------------------------------------------------------------ what Asaas says about a payment
def _status(r: dict) -> str:
    return "DELETED" if r.get("deleted") else str(r.get("status") or "")


def _aplicar(pagamento: str, status: str) -> bool:
    """The one place a charge changes from what Asaas says (webhook, poll, removal). True when it was marked paid now.
    Paid: main's "Recebi" path (financeiro.receber: the record of the day and the receipt), once."""
    if not pagamento or not status:
        return False
    with db.tx() as c:
        r = c.execute("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.asaas_id = ?", (pagamento,)).fetchone()
        if not r:
            return False
        ch = dict(r)
        antes = ch["asaas_status"]
        if antes in PAGO and status in ABERTO:
            return False  # an older answer than the one already kept
        c.execute("UPDATE charges SET asaas_status = ? WHERE id = ?", (status, ch["id"]))
        if status in PAGO and antes not in PAGO:
            if ch["pago_em"] is None and ch["cancelada_em"] is None:
                financeiro.receber(c, ch, {"forma": "pix"}, "auto", logic.MARCA)
                c.execute("UPDATE charges SET pago_via = 'asaas' WHERE id = ?", (ch["id"],))
                return True
            if ch["cancelada_em"]:
                logic.alertar(c, "aviso", "Pix recebido numa cobrança cancelada",
                              f"{ch['nome']} pagou {logic.reais(ch['valor'])} pelo Pix automático, mas a cobrança ({ch['descricao']}) estava "
                              "cancelada. Veja no Asaas se é preciso devolver.", ch["patient_id"], "/financeiro?aba=cobranca")
            elif ch["forma"] == "pix":  # "Recebi" by Pix a moment before the notice: it was this Pix
                c.execute("UPDATE charges SET pago_via = 'asaas' WHERE id = ?", (ch["id"],))
            else:
                logic.alertar(c, "aviso", "Pagamento em dobro?",
                              f"{ch['nome']} pagou {logic.reais(ch['valor'])} pelo Pix automático, e a cobrança ({ch['descricao']}) já estava "
                              f"paga em {financeiro.FORMAS.get(ch['forma'], 'outra forma').lower()}. Veja no Asaas se é preciso devolver.",
                              ch["patient_id"], "/financeiro?aba=cobranca")
        elif status == "REFUNDED" and antes != "REFUNDED" and ch["pago_via"] == "asaas":
            logic.alertar(c, "aviso", "Pix devolvido",
                          f"O Pix de {logic.reais(ch['valor'])} de {ch['nome']} ({ch['descricao']}) foi devolvido pelo Asaas. "
                          "Se a cobrança voltou a valer, desfaça o recebimento em Financeiro, Cobrança.", ch["patient_id"], "/financeiro?aba=cobranca")
    return False


def _consultar(cid: int, pagamento: str, chave: str, cfg: dict) -> None:
    st, r = _http("GET", _url(cfg, f"/payments/{pagamento}"), chave)
    with db.tx() as c:
        c.execute("UPDATE asaas_pix SET visto_em = ? WHERE charge_id = ?", (_agora(), cid))
    if st == 404:
        _aplicar(pagamento, "DELETED")
    elif st == 200:
        _aplicar(pagamento, _status(r))


def soltar(cid: int, chave: str | None = None, cfg: dict | None = None) -> None:
    """Best effort: the charge's pending Asaas payment removed, so the old QR can no longer be paid. When Asaas refuses
    (it was paid a moment ago), what it says the payment is now is kept instead."""
    ch = db.row("SELECT asaas_id, asaas_status FROM charges WHERE id = ?", cid)
    if not ch or not ch["asaas_id"] or ch["asaas_status"] not in ABERTO:
        return
    cfg = cfg if cfg is not None else config()
    chave = chave or _chave(cfg)
    if not chave:
        return
    with db.tx() as c:  # tried now: the minute loop tries again only in 10 minutes
        c.execute("UPDATE asaas_pix SET visto_em = ? WHERE charge_id = ?", (_agora(), cid))
    try:
        st, r = _http("DELETE", _url(cfg, f"/payments/{ch['asaas_id']}"), chave)
        if (st == 200 and r.get("deleted")) or st == 404:
            _aplicar(ch["asaas_id"], "DELETED")
            return
        st, r = _http("GET", _url(cfg, f"/payments/{ch['asaas_id']}"), chave)
        if st == 200:
            _aplicar(ch["asaas_id"], _status(r))
    except AsaasErro:
        pass


def _soltou(cid: int, chave: str, cfg: dict) -> bool:
    """soltar, and whether the old payment is really gone: a new one is made only then, or the old QR could still be
    paid with nobody here to see it."""
    soltar(cid, chave, cfg)
    return db.value("SELECT asaas_status FROM charges WHERE id = ?", cid) not in ABERTO


def depois_da_acao(cid: int, acao: str) -> None:
    """main.charge_action, after its write. Paid by hand or cancelled: the pending Asaas payment goes. A payment undone:
    the charge forgets its Asaas payment, and the next Pix is a new one."""
    if acao == "desfazer":
        with db.tx() as c:
            c.execute("UPDATE charges SET asaas_id = '', asaas_status = '', pago_via = '' WHERE id = ?", (cid,))
            c.execute("DELETE FROM asaas_pix WHERE charge_id = ?", (cid,))
    elif acao in ("pagar", "cancelar"):
        ch = db.row("SELECT pago_via FROM charges WHERE id = ?", cid)
        if ch and ch["pago_via"] != "asaas":
            soltar(cid)


def vigiar() -> None:
    """The minute loop, in each consultório: the safety net under the webhook. Pending payments of charges paid another
    way, cancelled or with a new value are removed; the ones made in the last 3 days are asked about, each at most every
    10 minutes. Never raises: Asaas being out waits for the next minute."""
    try:
        cfg = config()
        chave = _chave(cfg)
        if not chave:
            return
        dez = _antes(minutes=POLL_MINUTOS)
        for r in db.rows("SELECT ch.id FROM charges ch JOIN asaas_pix x ON x.charge_id = ch.id WHERE ch.asaas_id != '' "
                         "AND ch.asaas_status IN ('PENDING', 'OVERDUE') AND x.visto_em <= ? AND (ch.cancelada_em IS NOT NULL "
                         "OR (ch.pago_em IS NOT NULL AND ch.pago_via != 'asaas') OR ABS(ch.valor - x.valor) >= 0.005) LIMIT 10", dez):
            soltar(r["id"], chave, cfg)
        for r in db.rows("SELECT ch.id, ch.asaas_id FROM charges ch JOIN asaas_pix x ON x.charge_id = ch.id WHERE ch.asaas_id != '' "
                         "AND x.pagamento = ch.asaas_id AND ch.asaas_status IN ('PENDING', 'OVERDUE') AND ch.pago_em IS NULL "
                         "AND ch.cancelada_em IS NULL AND x.criado_em >= ? AND x.visto_em <= ? ORDER BY x.visto_em LIMIT 20",
                         _antes(days=POLL_DIAS), dez):
            _consultar(r["id"], r["asaas_id"], chave, cfg)
    except AsaasErro:
        return
    except Exception as e:  # a bad answer never stops the other consultórios' minute
        print("pix automático:", type(e).__name__)  # the name only: nothing of an answer or a key reaches the log


# ------------------------------------------------------------------ the webhook
def _webhook(slug: str, token: str, bruto: bytes) -> tuple[int, dict]:
    arq = central.caminho(slug)
    if not arq:
        return 401, {"detail": "Aviso não reconhecido."}
    with db.usar(arq):
        cfg = config()
        try:
            esperado = _decifrar(cfg["token"], "webhook") if cfg.get("token") and cfg.get("chave") else ""
        except (InvalidTag, ValueError):
            esperado = ""
        if not esperado or not hmac.compare_digest(token.encode(), esperado.encode()):
            return 401, {"detail": "Aviso não reconhecido."}
        try:
            ev = json.loads(bruto or b"{}")
        except ValueError:
            return 200, {"ok": True}
        if not isinstance(ev, dict):
            return 200, {"ok": True}
        evid = str(ev.get("id") or "")[:200]
        if evid and db.value("SELECT 1 FROM asaas_eventos WHERE id = ?", evid):
            return 200, {"ok": True, "repetido": True}
        pag = ev.get("payment") if isinstance(ev.get("payment"), dict) else {}
        status = STATUS_DO_EVENTO.get(str(ev.get("event") or "")) or ""
        _aplicar(str(pag.get("id") or "")[:100], status)  # an unknown payment or event changes nothing
        if evid:  # after the work: a notice that failed halfway is done again when Asaas sends it again
            with db.tx() as c:
                c.execute("INSERT OR IGNORE INTO asaas_eventos (id, recebido_em) VALUES (?, ?)", (evid, _agora()))
                c.execute("DELETE FROM asaas_eventos WHERE recebido_em < ?", (_antes(days=30),))
    return 200, {"ok": True}


@router.post("/asaas/webhook/{slug}")
async def webhook(slug: str, request: Request):
    """Asaas's notices (public: auth.PUBLICO). The asaas-access-token header must be this consultório's token. Always a
    quick 200 for what is not about a charge, or was already seen: Asaas pauses a webhook after 15 failures in a row."""
    bruto = await request.body()
    st, corpo = await run_in_threadpool(_webhook, slug, request.headers.get("asaas-access-token") or "", bruto)
    return JSONResponse(corpo, status_code=st)
