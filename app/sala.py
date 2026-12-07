"""The video room: the psychologist and the patient talk browser to browser (WebRTC). The server only
introduces them: it passes the offer, the answer and the network candidates between the two, and never
sees the video or the sound. The media goes encrypted (DTLS-SRTP) straight from one device to the other.

STUN finds each side's public address. Behind some strict networks (a corporate firewall, some 4G
operators with carrier NAT) a TURN relay is needed: Cloudflare's (NAVID_TURN_CLOUDFLARE_ID and
NAVID_TURN_CLOUDFLARE_TOKEN; the first 1,000 GB a month are free), or a coturn of one's own (NAVID_TURN_URL with
NAVID_TURN_SECRET, or NAVID_TURN_USER and NAVID_TURN_PASS)."""

import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from . import auth, db, push, transcricao

router = APIRouter()

# who is in each room right now: "slug:appointment" -> {"psi": socket, "pac": socket}. One machine, kept in memory.
_salas: dict[str, dict[str, WebSocket]] = {}
# the psychologist's room page before the call (?vigiar=1): told when the patient arrives or leaves, never seen by them
_vigias: dict[str, set[WebSocket]] = {}
_lock = asyncio.Lock()
RELAY = {"oferta", "resposta", "ice", "encerrar", "midia", "reiniciar", "transcricao", "tchau", "chat"}  # reiniciar: the patient asks for a fresh offer;
# transcricao: the patient's screen shows, the whole time, that the session is being transcribed (and the patient can stop it);
# tchau: the person left on purpose, so the other side stops waiting for the video to come back
MAX_MSG = 64 * 1024  # an offer is a few KB; anything much larger is not a call
MAX_CHAT = 2000  # the call's text chat: passed on as it is typed, never kept (not here, not in the database)


def _turn_cloudflare() -> list[dict]:
    """Credentials of Cloudflare's TURN for this one person, valid for 6 hours (a patient never holds a permanent
    password). Without an answer the call still tries straight between the two devices."""
    req = urllib.request.Request(
        f"https://rtc.live.cloudflare.com/v1/turn/keys/{os.environ['NAVID_TURN_CLOUDFLARE_ID']}/credentials/generate-ice-servers",
        data=json.dumps({"ttl": 6 * 3600}).encode(), method="POST",
        # Cloudflare refuses urllib's own User-Agent (error 1010): without a name of our own no call ever got a relay
        headers={"Authorization": f"Bearer {os.environ.get('NAVID_TURN_CLOUDFLARE_TOKEN', '')}", "Content-Type": "application/json",
                 "User-Agent": "Navid/1.0 (+https://navid.com.br)"})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            ice = json.loads(r.read()).get("iceServers") or []
        ice = [s for s in (ice if isinstance(ice, list) else [ice]) if isinstance(s, dict)]
        for s in ice:  # browsers block port 53: that URL only makes the call wait for its timeout
            if isinstance(s.get("urls"), list):
                s["urls"] = [u for u in s["urls"] if not str(u).split("?")[0].endswith(":53")]
        return [s for s in ice if s.get("username")]  # the STUN entry is already in the list
    except Exception as e:  # no answer, or an answer of another shape: never the room's failure
        print("TURN da Cloudflare:", repr(e))
        return []


def retransmissao_configurada() -> bool:
    """A TURN relay is set up (coturn or Cloudflare's): without one, two devices behind strict networks never meet."""
    return bool(os.environ.get("NAVID_TURN_URL") or os.environ.get("NAVID_TURN_CLOUDFLARE_ID"))


def tem_retransmissao(ice: list[dict]) -> bool:
    """The list given to this call has a relay in it (Cloudflare may not have answered)."""
    return any(s.get("username") for s in ice)


def ice_servers(quem: str = "") -> list[dict]:
    """STUN always; TURN when configured. With NAVID_TURN_SECRET (coturn's use-auth-secret) each person gets a
    password of their own that expires in 6 hours, so a patient never holds the relay's permanent password."""
    servers = [{"urls": [u.strip() for u in os.environ.get("NAVID_STUN", "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478").split(",") if u.strip()]}]
    if os.environ.get("NAVID_TURN_URL"):
        urls = [u.strip() for u in os.environ["NAVID_TURN_URL"].split(",")]
        segredo = os.environ.get("NAVID_TURN_SECRET")
        if segredo:
            usuario = f"{int(time.time()) + 6 * 3600}:{quem or 'navid'}"
            senha = base64.b64encode(hmac.new(segredo.encode(), usuario.encode(), hashlib.sha1).digest()).decode()
            servers.append({"urls": urls, "username": usuario, "credential": senha})
        else:
            servers.append({"urls": urls, "username": os.environ.get("NAVID_TURN_USER", ""), "credential": os.environ.get("NAVID_TURN_PASS", "")})
    elif os.environ.get("NAVID_TURN_CLOUDFLARE_ID"):
        servers += _turn_cloudflare()
    return servers


def sala_aberta(a: dict, agora: datetime) -> bool:
    """Whether the patient may be in the session's room now: on its day, or from 10 minutes before until an hour after
    its end (a session at 23:45 goes past midnight), or while it runs (up to three hours past its length: one started and
    never ended does not keep the room open for days). Never once it ended, was cancelled or missed."""
    if a["status"] in ("cancelada", "faltou", "realizada") or a.get("encerrada_em"):
        return False
    if a.get("iniciada_em") and agora <= datetime.fromisoformat(a["iniciada_em"]) + timedelta(minutes=a["duracao"] + 180):
        return True
    inicio = datetime.fromisoformat(a["inicio"])
    return inicio.date() == agora.date() or inicio - timedelta(minutes=10) <= agora <= inicio + timedelta(minutes=a["duracao"] + 60)


def _quem(arq, token: str, aid: int):
    with db.usar(arq):
        u = auth.user_da_sessao(token)
        a = db.row("SELECT id, patient_id, inicio, duracao, status, iniciada_em, encerrada_em FROM appointments WHERE id = ?", aid)
        agora = db.now()
    return u, a, agora


def _pausar_transcricao(arq, aid: int) -> None:
    """The patient asked, from the call, to stop transcribing this session: it stops here, whatever the other screen does,
    and it is not turned back on in this session."""
    with db.usar(arq), db.tx() as c:
        c.execute("UPDATE transcricoes SET ativa = 0, encerrada_em = ? WHERE appointment_id = ? AND ativa = 1", (db.iso(db.now()), aid))
        c.execute("INSERT OR REPLACE INTO meta (chave, valor) VALUES (?, ?)", (transcricao.chave_parada(aid), db.iso(db.now())))


async def _enviar(ws: WebSocket | None, msg: dict) -> None:
    if ws is None:
        return
    try:
        await ws.send_text(json.dumps(msg))
    except Exception:  # the other side just left; its own disconnect cleans up
        pass


async def _recusar(ws: WebSocket, codigo: int) -> None:
    await ws.accept()
    await ws.close(code=codigo)


@router.websocket("/api/sala/{aid}/ws")
async def sala(ws: WebSocket, aid: int):
    # a refusal is sent after accepting: closed during the handshake, the browser only sees 1006 and keeps retrying
    origem = urllib.parse.urlsplit(ws.headers.get("origin") or "").netloc
    if origem and origem != ws.headers.get("host"):
        await _recusar(ws, 4403)  # only Navid's own page, at the address it was opened on, opens the room
        return
    ck = auth._cookie(ws.cookies.get(auth.COOKIE))
    if not ck:
        await _recusar(ws, 4401)
        return
    slug, token, arq = ck
    u, a, agora = await asyncio.to_thread(_quem, arq, token, aid)
    if not u or not a:
        await _recusar(ws, 4401 if not u else 4404)
        return
    papel = u["papel"]
    if papel not in ("psi", "pac"):
        await _recusar(ws, 4403)  # the call is the psychologist's and the patient's: a team account is not a third side
        return
    if papel == "pac" and (u["patient_id"] != a["patient_id"] or not sala_aberta(a, agora)):
        await _recusar(ws, 4403)  # a patient enters only their own session, while its room is open
        return
    chave, outro = f"{slug}:{aid}", ("pac" if papel == "psi" else "psi")
    if papel == "psi" and ws.query_params.get("vigiar"):
        await _vigiar(ws, chave)
        return
    # Cloudflare's TURN is a call over the network: before joining the room, never between joining and saying who is here
    ice = await asyncio.to_thread(ice_servers, f"{slug}-{papel}")
    await ws.accept()
    try:
        async with _lock:
            sala_ = _salas.setdefault(chave, {})
            velho = sala_.get(papel)
            sala_[papel] = ws
            presente = outro in sala_
            # "estado" is the first message on this socket, and it goes before the other side hears "chegou": the
            # other side's offer can never reach this page before it knows the other person is here (both arriving at
            # once, or both coming back after a deploy, used to tear down the call just built)
            await _enviar(ws, {"tipo": "estado", "papel": papel, "outro": presente, "ice": ice, "retransmissao": tem_retransmissao(ice)})
            if presente:
                await _enviar(sala_.get(outro), {"tipo": "chegou", "papel": papel})
        if velho is not None:  # the same person opened the room in another tab: the newest one stays
            try:
                await velho.close(code=4000)
            except Exception:
                pass
        if papel == "pac" and not presente:
            push.sala_espera(slug, arq, aid)  # the psychologist's phone, from a thread: the socket doesn't wait for it
        if papel == "pac":
            await _aos_vigias(chave, {"tipo": "chegou", "papel": "pac"})
        while True:
            texto = await ws.receive_text()
            if len(texto) > MAX_MSG:
                continue
            try:
                msg = json.loads(texto)
            except ValueError:
                continue
            if not isinstance(msg, dict) or not isinstance(msg.get("tipo"), str):
                continue
            if msg["tipo"] == "ping":  # the page checks the socket is alive (a half-open one shows nothing otherwise)
                await _enviar(ws, {"tipo": "pong"})
                continue
            if msg.get("tipo") == "chat":
                texto = msg.get("texto")
                if not isinstance(texto, str) or not texto.strip() or len(texto) > MAX_CHAT:
                    continue
                msg = {"tipo": "chat", "texto": texto}  # only the words go on
            if isinstance(msg, dict) and msg.get("tipo") in RELAY:
                if papel == "pac" and msg.get("tipo") == "transcricao" and msg.get("pedido"):
                    await asyncio.to_thread(_pausar_transcricao, arq, aid)
                await _enviar(_salas.get(chave, {}).get(outro), {**msg, "de": papel})
    except WebSocketDisconnect:
        pass
    finally:
        async with _lock:
            sala_ = _salas.get(chave, {})
            ficou = sala_.get(outro)
            if sala_.get(papel) is ws:
                del sala_[papel]
                if not sala_:
                    _salas.pop(chave, None)
                saiu = True
            else:
                saiu = False  # replaced by a newer tab: the other side keeps talking to that one
        if saiu:
            await _enviar(ficou, {"tipo": "saiu", "papel": papel})
            if papel == "pac":
                await _aos_vigias(chave, {"tipo": "saiu", "papel": "pac"})


async def _aos_vigias(chave: str, msg: dict) -> None:
    for v in list(_vigias.get(chave, ())):
        await _enviar(v, msg)


async def _vigiar(ws: WebSocket, chave: str) -> None:
    """The room's page before the psychologist joins the call: whether the patient is in the room, at once."""
    await ws.accept()
    async with _lock:
        _vigias.setdefault(chave, set()).add(ws)
        presente = "pac" in _salas.get(chave, {})
    await _enviar(ws, {"tipo": "estado", "papel": "psi", "outro": presente, "vigia": True})
    try:
        while True:
            await ws.receive_text()  # it only listens
    except WebSocketDisconnect:
        pass
    finally:
        async with _lock:
            vs = _vigias.get(chave)
            if vs is not None:
                vs.discard(ws)
                if not vs:
                    _vigias.pop(chave, None)


def em_chamada() -> int:
    """How many rooms are open now (for the health check)."""
    return len(_salas)


# ------------------------------------------------------------------ the psychologist's personal notes
# countertransference, impressions: the psychologist's own, kept apart and encrypted, never in the evolution or the
# prontuário (which the patient may ask to see)
# its heading: "Notas pessoais" ending in a colon (text may follow), or alone on its line, with or without a parenthesis.
# web/src/pages/Room.tsx warns with this same rule
PESSOAIS = re.compile(r"^\s*notas pessoais\b(?:[^:\n]*:\s*|\s*(?:\([^)\n]*\))?\s*$)", re.I)


def notas_pessoais(aid: int) -> str:
    v = db.value("SELECT valor FROM meta WHERE chave = ?", f"sala:pessoal:{aid}")
    return transcricao.decifrar(base64.b64decode(v), aid, "pessoal") if v else ""


def guardar_pessoais(aid: int, texto: str) -> None:
    texto = texto.strip()[:20000]
    # before the transaction: the first use creates the consultório's key in one of its own
    cifrado = base64.b64encode(transcricao.cifrar(texto, aid, "pessoal")).decode() if texto else None
    with db.tx() as c:
        if cifrado:
            c.execute("INSERT INTO meta (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
                      (f"sala:pessoal:{aid}", cifrado))
        else:
            c.execute("DELETE FROM meta WHERE chave = ?", (f"sala:pessoal:{aid}",))
        # a session (or a patient) deleted since: its notes go with it
        c.execute("DELETE FROM meta WHERE chave LIKE 'sala:pessoal:%' AND CAST(substr(chave, 14) AS INTEGER) NOT IN (SELECT id FROM appointments)")


def separar_pessoais(texto: str, titulos: list[str]) -> tuple[str, str]:
    """The room's notes without a "Notas pessoais" part (from its heading to the next heading of the approach), and that
    part: typed into the notes by habit, it still stays out of the evolution."""
    outros = [t.strip() for t in titulos if t.strip() and not PESSOAIS.match(t)]
    evolucao, pessoais, dentro = [], [], False
    for linha in texto.splitlines():
        m = PESSOAIS.match(linha)
        if m:
            dentro = True
            if linha[m.end():].strip():
                pessoais.append(linha[m.end():].strip())
            continue
        if dentro and any(linha.strip().startswith(t) for t in outros):
            dentro = False
        (pessoais if dentro else evolucao).append(linha)
    return "\n".join(evolucao).strip(), "\n".join(pessoais).strip()
