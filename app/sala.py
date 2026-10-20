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
import time
import urllib.parse
import urllib.request

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from . import auth, db, push

router = APIRouter()

# who is in each room right now: "slug:appointment" -> {"psi": socket, "pac": socket}. One machine, kept in memory.
_salas: dict[str, dict[str, WebSocket]] = {}
_lock = asyncio.Lock()
RELAY = {"oferta", "resposta", "ice", "encerrar", "midia", "reiniciar", "transcricao"}  # reiniciar: the patient asks for a fresh offer;
# transcricao: the patient's screen shows, the whole time, that the session is being transcribed
MAX_MSG = 64 * 1024  # an offer is a few KB; anything much larger is not a call


def _turn_cloudflare() -> list[dict]:
    """Credentials of Cloudflare's TURN for this one person, valid for 6 hours (a patient never holds a permanent
    password). Without an answer the call still tries straight between the two devices."""
    req = urllib.request.Request(
        f"https://rtc.live.cloudflare.com/v1/turn/keys/{os.environ['NAVID_TURN_CLOUDFLARE_ID']}/credentials/generate-ice-servers",
        data=json.dumps({"ttl": 6 * 3600}).encode(), method="POST",
        headers={"Authorization": f"Bearer {os.environ.get('NAVID_TURN_CLOUDFLARE_TOKEN', '')}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            ice = json.loads(r.read()).get("iceServers") or []
    except (OSError, ValueError) as e:
        print("TURN da Cloudflare:", repr(e))
        return []
    ice = ice if isinstance(ice, list) else [ice]
    for s in ice:  # browsers block port 53: that URL only makes the call wait for its timeout
        if isinstance(s.get("urls"), list):
            s["urls"] = [u for u in s["urls"] if not u.split("?")[0].endswith(":53")]
    return [s for s in ice if s.get("username")]  # the STUN entry is already in the list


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


def _quem(arq, token: str, aid: int):
    with db.usar(arq):
        u = auth.user_da_sessao(token)
        a = db.row("SELECT id, patient_id, inicio, status, encerrada_em FROM appointments WHERE id = ?", aid)
        hoje = db.now().date().isoformat()
    return u, a, hoje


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
    u, a, hoje = await asyncio.to_thread(_quem, arq, token, aid)
    if not u or not a:
        await _recusar(ws, 4401 if not u else 4404)
        return
    papel = u["papel"]
    if papel == "pac" and (u["patient_id"] != a["patient_id"] or a["inicio"][:10] != hoje or a["status"] in ("cancelada", "faltou")):
        await _recusar(ws, 4403)  # a patient enters only their own session, on its day
        return
    await ws.accept()
    chave, outro = f"{slug}:{aid}", ("pac" if papel == "psi" else "psi")
    async with _lock:
        sala_ = _salas.setdefault(chave, {})
        velho = sala_.get(papel)
        sala_[papel] = ws
        presente = outro in sala_
    if velho is not None:  # the same person opened the room in another tab: the newest one stays
        try:
            await velho.close(code=4000)
        except Exception:
            pass
    if papel == "pac" and not presente:
        push.sala_espera(slug, arq, aid)  # the psychologist's phone, from a thread: the socket doesn't wait for it
    ice = await asyncio.to_thread(ice_servers, f"{slug}-{papel}")  # Cloudflare's TURN is a call over the network
    await _enviar(ws, {"tipo": "estado", "papel": papel, "outro": presente, "ice": ice})
    if presente:
        await _enviar(_salas.get(chave, {}).get(outro), {"tipo": "chegou", "papel": papel})
    try:
        while True:
            texto = await ws.receive_text()
            if len(texto) > MAX_MSG:
                continue
            try:
                msg = json.loads(texto)
            except ValueError:
                continue
            if isinstance(msg, dict) and msg.get("tipo") in RELAY:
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


def em_chamada() -> int:
    """How many rooms are open now (for the health check)."""
    return len(_salas)
