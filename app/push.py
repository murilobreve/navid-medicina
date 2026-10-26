"""The phone's notices (Web Push), sent by Navid itself: no push company in between and no new dependency.

- The browser hands over a subscription: an address at its own push service (Google's for Chrome, Mozilla's, Apple's)
  and two keys. Each notice is encrypted for that one device (RFC 8291, aes128gcm of RFC 8188) and signed with the
  server's VAPID key (RFC 8292): the push service carries bytes it cannot read.
- NAVID_VAPID_PRIVADA (a P-256 private key, the 32 raw bytes in base64url) and NAVID_VAPID_CONTATO (mailto: or https:)
  turn it on; the public key is derived from the private one. `uv run python -m app.push chaves` prints a new pair.
  Without them the feature is off and the screens say so.
- A lock screen never shows anything clinical: a session's time, "a new task", "a payment open", a first name at most.
- Notices are queued inside the transaction that caused them (push_fila, one row per device) and sent by the minute
  loop, outside any transaction. Only the waiting room goes at once, from a thread: a minute late is too late there.
- Every HTTP call goes through _http (the tests replace it)."""

import base64
import functools
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, HTTPException

from . import auth, db, logic
from .db import iso

router = APIRouter(prefix="/api")

RS = 4096            # record size in the aes128gcm header: one record holds the whole notice
POR_CONTA = 10       # devices per account; the oldest goes beyond this
TENTATIVAS = 3       # a push service that is down gets the notice again on the next minutes, then it is dropped
FALHAS_MAX = 10      # a device that fails this many times in a row without saying it is gone (404/410) is dropped
DIA = 24 * 3600
# the browsers' own push services: Chrome and the browsers built on it (fcm.googleapis.com; plain Chromium uses
# jmt17.google.com), Firefox, Edge and Safari. The server POSTs to whatever address a subscription names, so any other is refused
HOSTS = ("fcm.googleapis.com", "android.googleapis.com", ".google.com", ".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com")

DESLIGADO = "Os avisos no celular não estão ligados neste servidor."


# ------------------------------------------------------------------ keys
def b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64d(s: str) -> bytes:
    s = re.sub(r"\s", "", s).replace("+", "-").replace("/", "_").rstrip("=")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _ponto(chave: ec.EllipticCurvePublicKey) -> bytes:
    """The uncompressed point (65 bytes, 0x04 first): how browsers and the RFCs write a P-256 public key."""
    return chave.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


@functools.lru_cache(maxsize=4)
def _chave(raw: str) -> ec.EllipticCurvePrivateKey | None:
    try:
        d = b64d(raw)
        return ec.derive_private_key(int.from_bytes(d, "big"), ec.SECP256R1()) if len(d) == 32 else None
    except ValueError:
        return None


def _privada() -> ec.EllipticCurvePrivateKey | None:
    raw = (os.environ.get("NAVID_VAPID_PRIVADA") or "").strip()
    return _chave(raw) if raw else None


def contato() -> str:
    c = (os.environ.get("NAVID_VAPID_CONTATO") or "").strip()
    return c if c.startswith(("mailto:", "https:")) else ""


def ligado() -> bool:
    return _privada() is not None and bool(contato())


def chave_publica() -> str | None:
    k = _privada()
    return b64(_ponto(k.public_key())) if k and contato() else None


def jwt(aud: str, agora: float | None = None) -> str:
    """The VAPID token (RFC 8292): ES256 over the push service's origin, valid for 12 hours (24 at most), with the contact."""
    k = _privada()
    if k is None:
        raise RuntimeError(DESLIGADO)
    cab = b64(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    corpo = b64(json.dumps({"aud": aud, "exp": int((agora or time.time()) + 12 * 3600), "sub": contato()}, separators=(",", ":")).encode())
    r, s = decode_dss_signature(k.sign(f"{cab}.{corpo}".encode(), ec.ECDSA(hashes.SHA256())))
    return f"{cab}.{corpo}.{b64(r.to_bytes(32, 'big') + s.to_bytes(32, 'big'))}"


def _origem(endpoint: str) -> str:
    u = urllib.parse.urlsplit(endpoint)
    return f"{u.scheme}://{u.netloc}"


# ------------------------------------------------------------------ encryption
def _hmac(chave: bytes, dados: bytes) -> bytes:
    return hmac.new(chave, dados, hashlib.sha256).digest()


def cifrar(texto: bytes, ua_publica: bytes, auth_segredo: bytes, sal: bytes | None = None,
           efemera: ec.EllipticCurvePrivateKey | None = None) -> bytes:
    """One notice for one device (RFC 8291 section 3, RFC 8188): a new salt and a new server key for every message.
    A test passes the RFC's own salt and key to compare the bytes with Appendix A."""
    sal = sal or secrets.token_bytes(16)
    efemera = efemera or ec.generate_private_key(ec.SECP256R1())
    as_publica = _ponto(efemera.public_key())
    segredo = efemera.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_publica))
    # HKDF with one block of output is a single HMAC per step (the info ends in 0x01)
    ikm = _hmac(_hmac(auth_segredo, segredo), b"WebPush: info\x00" + ua_publica + as_publica + b"\x01")
    prk = _hmac(sal, ikm)
    cek = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    cifrado = AESGCM(cek).encrypt(nonce, texto + b"\x02", None)  # 0x02: the last (and only) record, no padding
    return sal + RS.to_bytes(4, "big") + bytes([len(as_publica)]) + as_publica + cifrado


# ------------------------------------------------------------------ sending
def _http(method: str, url: str, headers: dict, body: bytes) -> int:
    """The push service's status code; 0 when it didn't answer."""
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except (OSError, ValueError, http.client.HTTPException):  # no answer, or one that isn't HTTP: try again later
        return 0


def _enviar(insc: dict, dados: dict, ttl: int, urgencia: str) -> int:
    try:
        corpo = cifrar(json.dumps(dados, ensure_ascii=False).encode(), b64d(insc["p256dh"]), b64d(insc["auth"]))
    except ValueError:  # keys that are not a point on the curve: this device can't be reached
        return 400
    cab = {"TTL": str(max(0, ttl)), "Urgency": urgencia, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
           "Authorization": f"vapid t={jwt(_origem(insc['endpoint']))}, k={chave_publica()}"}
    if re.fullmatch(r"[A-Za-z0-9_-]{1,32}", dados.get("tag") or ""):
        cab["Topic"] = dados["tag"]  # a newer notice with the same topic replaces one the phone hasn't fetched yet
    return _http("POST", insc["endpoint"], cab, corpo)


def _resultado(insc_id: int, status: int) -> str:
    """ok, fora (the device is gone and its subscription deleted), tentar (later) or desistir (this notice only)."""
    with db.tx() as c:
        if 200 <= status < 300:
            c.execute("UPDATE push_inscricoes SET ultimo_ok = ?, falhas = 0 WHERE id = ?", (iso(db.now()), insc_id))
            return "ok"
        if status in (404, 410):
            c.execute("DELETE FROM push_inscricoes WHERE id = ?", (insc_id,))
            return "fora"
        c.execute("UPDATE push_inscricoes SET falhas = falhas + 1 WHERE id = ?", (insc_id,))
        if (c.execute("SELECT falhas FROM push_inscricoes WHERE id = ?", (insc_id,)).fetchone() or (0,))[0] >= FALHAS_MAX:
            c.execute("DELETE FROM push_inscricoes WHERE id = ?", (insc_id,))
            return "fora"
    return "tentar" if status == 0 or status == 429 or status >= 500 else "desistir"


def _dados(titulo: str, corpo: str, url: str, tag: str) -> dict:
    return {"title": titulo[:80], "body": corpo[:240], "url": url if url.startswith("/") else "/", "tag": tag}


def avisar(c, user_id: int, titulo: str, corpo: str, url: str = "/", tag: str = "", ttl: int = DIA, urgencia: str = "normal") -> int:
    """Queue a notice for every device of one account, inside the caller's transaction. A newer one with the same tag
    replaces the one still waiting. Nothing is queued while the feature is off."""
    if not ligado():
        return 0
    d = _dados(titulo, corpo, url, tag)
    ids = [r[0] for r in c.execute("SELECT id FROM push_inscricoes WHERE user_id = ?", (user_id,)).fetchall()]
    for i in ids:
        if tag:
            c.execute("DELETE FROM push_fila WHERE inscricao_id = ? AND tag = ?", (i, tag))
        c.execute("INSERT INTO push_fila (inscricao_id, titulo, corpo, url, tag, ttl, urgencia, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                  (i, d["title"], d["body"], d["url"], tag, ttl, urgencia, iso(db.now())))
    return len(ids)


def drenar(limite: int = 100) -> int:
    """The minute loop, inside one consultório: send what is queued, network first and then each result in a short
    transaction of its own. Returns how many devices took a notice."""
    if not db.value("SELECT 1 FROM push_fila LIMIT 1"):
        return 0
    if not ligado():  # turned off meanwhile: nothing old goes out by surprise when it comes back
        with db.tx() as c:
            c.execute("DELETE FROM push_fila")
        return 0
    agora, feitos, sumiram = db.now(), 0, set()
    for f in db.rows("SELECT f.*, i.endpoint, i.p256dh, i.auth FROM push_fila f JOIN push_inscricoes i ON i.id = f.inscricao_id "
                     "ORDER BY f.id LIMIT ?", limite):
        if f["inscricao_id"] in sumiram:  # gone a moment ago: its rows went with it
            continue
        resta = f["ttl"] - int((agora - datetime.fromisoformat(f["criado_em"])).total_seconds())
        r = "desistir" if resta <= 0 else _resultado(f["inscricao_id"], _enviar(f, _dados(f["titulo"], f["corpo"], f["url"], f["tag"]), resta, f["urgencia"]))
        if r == "fora":
            sumiram.add(f["inscricao_id"])
        with db.tx() as c:
            if r == "tentar" and f["tentativas"] + 1 < TENTATIVAS:
                c.execute("UPDATE push_fila SET tentativas = tentativas + 1 WHERE id = ?", (f["id"],))
            else:
                c.execute("DELETE FROM push_fila WHERE id = ?", (f["id"],))
        feitos += r == "ok"
    return feitos


def enviar_agora(user_ids: list[int], dados: dict, ttl: int, urgencia: str = "normal", endpoint: str | None = None) -> list[str]:
    """Right away, outside any transaction (the waiting room, the test button): the result for each device."""
    if not ligado() or not user_ids:
        return []
    q = f"SELECT * FROM push_inscricoes WHERE user_id IN ({', '.join('?' * len(user_ids))})" + (" AND endpoint = ?" if endpoint else "")
    return [_resultado(i["id"], _enviar(i, dados, ttl, urgencia)) for i in db.rows(q, *user_ids, *([endpoint] if endpoint else []))]


# ------------------------------------------------------------------ what notifies
def _titulo(c=None) -> str:
    """The consultório's name, as the patient knows it (auth.marca); `c` inside a transaction."""
    q = "SELECT nome_consultorio, nome FROM profile WHERE id = 1"
    p = c.execute(q).fetchone() if c is not None else db.row(q)
    return ((p["nome_consultorio"] or "").strip() or (p["nome"] or "").strip() or "Navid") if p else "Navid"


# what a patient's lock screen shows for each kind of message, whatever the WhatsApp text says: never anything clinical
PACIENTE = {
    "tarefa": ("Você tem uma tarefa nova", "/paciente/tarefas"),
    "questionario": ("Você tem uma tarefa nova", "/paciente/questionarios"),
    "contrato": ("Há um documento para você ler e aceitar", "/paciente"),
    "documento": ("Há um documento novo para você", "/paciente/documentos"),
    "cobranca": ("Há um pagamento em aberto", "/paciente/pagamentos"),
}


def ao_paciente(c, patient_id: int, origem: str, inicio: str | None = None, aid: int | None = None, em_breve: bool = False) -> int:
    """Called by logic.enviar (and for a new document): the same message as a notice on the patient's phone, when they
    turned it on. A reminder says the time; every other kind only that something is waiting."""
    if not ligado() or (origem not in PACIENTE and not (origem == "lembrete" and inicio)):
        return 0
    u = c.execute("SELECT id FROM users WHERE patient_id = ? AND papel = 'pac'", (patient_id,)).fetchone()
    if not u:
        return 0
    if origem == "lembrete":
        falta = int((datetime.fromisoformat(inicio) - db.now()).total_seconds())
        corpo = f"Sua sessão começa às {inicio[11:16]}" if em_breve else f"Sua sessão é {logic.quando_txt(inicio)}"
        slug = (c.execute("SELECT valor FROM meta WHERE chave = 'slug'").fetchone() or [""])[0]
        para = f"/paciente/sessao/{aid}" if aid else "/paciente"
        return avisar(c, u[0], _titulo(c), corpo, f"{para}?c={slug}" if slug else para, f"sessao-{aid}" if aid else "sessao",
                      max(300, min(falta, DIA)), "high" if em_breve else "normal")
    corpo, url = PACIENTE[origem]
    return avisar(c, u[0], _titulo(c), corpo, url, origem)


def ao_psicologo(c, titulo: str, corpo: str, url: str, tag: str = "") -> int:
    """Queue a notice for the consultório's psychologist (the request from the public page, a payment the patient informed)."""
    if not ligado():
        return 0
    return sum(avisar(c, r[0], titulo, corpo, url, tag) for r in c.execute("SELECT id FROM users WHERE papel = 'psi'").fetchall())


_salas: dict[str, float] = {}
_salas_lock = threading.Lock()
SALA_INTERVALO = 300


def sala_espera(slug: str, arq, aid: int) -> threading.Thread | None:
    """The patient's socket joined and the psychologist is not in the room (sala.py): tell the psychologist now, from a
    thread of its own while the socket goes on. Once every 5 minutes per session, so a connection that drops and comes
    back doesn't ring the phone again."""
    if not ligado():
        return None
    chave, agora = f"{slug}:{aid}", time.monotonic()
    with _salas_lock:
        for k in [k for k, t in _salas.items() if agora - t >= SALA_INTERVALO]:
            del _salas[k]
        if chave in _salas:
            return None
        _salas[chave] = agora
    t = threading.Thread(target=_sala_espera, args=(arq, aid), daemon=True, name="aviso-sala")
    t.start()
    return t


def _sala_espera(arq, aid: int) -> None:
    try:
        with db.usar(arq):
            a = db.row("SELECT p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", aid)
            psis = [r["id"] for r in db.rows("SELECT id FROM users WHERE papel = 'psi'")]
            if a:
                enviar_agora(psis, _dados("Sala de espera", f"{logic.primeiro_nome(a['nome'])} chegou e está esperando você.", f"/sala/{aid}", f"sala-{aid}"),
                             600, "high")
    except Exception as e:  # noqa: BLE001 - a notice that fails never touches the call
        print("aviso da sala de espera:", repr(e))


# ------------------------------------------------------------------ routes
def _inscricao(body: dict) -> tuple[str, str, str]:
    """endpoint, p256dh and auth of a PushSubscription (its toJSON()), checked."""
    endpoint = str(body.get("endpoint") or "").strip()
    keys = body.get("keys") if isinstance(body.get("keys"), dict) else {}
    u = urllib.parse.urlsplit(endpoint)
    host = (u.hostname or "").lower()
    if (u.scheme != "https" or u.netloc.lower() != host or len(endpoint) > 1000
            or not any(host == h or (h.startswith(".") and host.endswith(h)) for h in HOSTS)):
        raise HTTPException(422, "Este navegador usa um serviço de avisos que o Navid não conhece. Tente pelo Chrome, Firefox, Edge ou Safari.")
    try:
        p256dh, segredo = b64d(str(keys.get("p256dh") or "")), b64d(str(keys.get("auth") or ""))
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), p256dh)
    except ValueError:
        p256dh, segredo = b"", b""
    if len(p256dh) != 65 or len(segredo) != 16:
        raise HTTPException(422, "As chaves deste aparelho vieram incompletas. Desative e ative de novo.")
    return endpoint, b64(p256dh), b64(segredo)


@router.get("/push/chave")
def chave():
    """The server's public key, for this browser's subscription; null while the feature is off."""
    return {"ligado": ligado(), "chave": chave_publica()}


@router.post("/push/inscricao")
def inscrever(body: dict = Body(...)):
    """This device, for the account that is in it (psychologist or patient)."""
    if not ligado():
        raise HTTPException(503, DESLIGADO)
    u = auth.eu()
    endpoint, p256dh, segredo = _inscricao(body)
    with db.tx() as c:
        # a browser that was another account's in this consultório (a shared tablet): what was waiting for that one stays
        c.execute("DELETE FROM push_fila WHERE inscricao_id IN (SELECT id FROM push_inscricoes WHERE endpoint = ? AND user_id != ?)", (endpoint, u["id"]))
        c.execute("INSERT INTO push_inscricoes (user_id, endpoint, p256dh, auth, criado_em) VALUES (?, ?, ?, ?, ?) "
                  "ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, falhas = 0",
                  (u["id"], endpoint, p256dh, segredo, iso(db.now())))
        for (i,) in c.execute("SELECT id FROM push_inscricoes WHERE user_id = ? ORDER BY criado_em DESC, id DESC LIMIT -1 OFFSET ?",
                              (u["id"], POR_CONTA)).fetchall():
            c.execute("DELETE FROM push_inscricoes WHERE id = ?", (i,))
    return {"ok": True}


@router.delete("/push/inscricao")
def desinscrever(body: dict = Body(default={})):
    """This device stops getting notices (also while the feature is off, to clean up)."""
    u = auth.eu()
    with db.tx() as c:
        n = c.execute("DELETE FROM push_inscricoes WHERE endpoint = ? AND user_id = ?", (str(body.get("endpoint") or ""), u["id"])).rowcount
    return {"ok": True, "removidas": n}


@router.post("/push/teste")
def teste(body: dict = Body(...)):
    """A notice to this device now, to see that it arrives."""
    if not ligado():
        raise HTTPException(503, DESLIGADO)
    u = auth.eu()
    endpoint = str(body.get("endpoint") or "")
    if not db.value("SELECT 1 FROM push_inscricoes WHERE endpoint = ? AND user_id = ?", endpoint, u["id"]):
        raise HTTPException(404, "Este aparelho não está com os avisos ligados. Ative de novo.")
    auth._reservar(f"push-teste|{u['slug']}|{u['id']}")
    pac = u["papel"] == "pac"
    titulo = _titulo() if pac else "Navid"
    r = enviar_agora([u["id"]], _dados(titulo, "Teste: os avisos chegam neste aparelho.", "/paciente" if pac else "/configuracoes?aba=atendimento", "teste"),
                     300, endpoint=endpoint)
    if r != ["ok"]:
        raise HTTPException(502, "Este aparelho não recebe mais avisos. Ative de novo." if r == ["fora"]
                            else "O serviço de avisos do navegador não respondeu. Tente de novo em alguns minutos.")
    return {"ok": True}


# ------------------------------------------------------------------ uv run python -m app.push chaves
def _chaves() -> None:
    k = ec.generate_private_key(ec.SECP256R1())
    print("NAVID_VAPID_PRIVADA=" + b64(k.private_numbers().private_value.to_bytes(32, "big")))
    print("NAVID_VAPID_CONTATO=mailto:contato@seudominio.com.br")
    print()
    print("Chave pública (o servidor calcula sozinho a partir da privada): " + b64(_ponto(k.public_key())))
    print("Guarde a privada como segredo (fly secrets set ...). Trocar a chave desliga os avisos de todos os aparelhos até cada um ativar de novo.")


if __name__ == "__main__":
    if sys.argv[1:] != ["chaves"]:
        print("Uso: uv run python -m app.push chaves")
        sys.exit(2)
    _chaves()
