"""The authenticator app as a psychologist's second step (TOTP, RFC 6238): Google Authenticator, Microsoft
Authenticator, 1Password, Bitwarden... Nothing is sent, so it costs nothing and works when the e-mail doesn't arrive.

- Turning it on: /conta/2fa/iniciar asks for the password again and answers the secret (a QR code on the screen);
  /conta/2fa/ativar takes the first code from the app and answers ten recovery codes, shown once. The other logins of
  this account and its trusted devices stop working.
- With it on, a login from a device not trusted yet asks for the app's code instead of sending one (plano.segundo_fator).
  A recovery code works once, in its place, for a lost phone.
- Kept in the consultório's own file (users.totp_*): the secret encrypted by the master key outside the database
  (transcricao._mestra), the recovery codes as hashes only, and the last step used, so a code read over someone's
  shoulder doesn't open a second login.
- Lost the phone and the recovery codes: the team turns it off from the terminal (app.trocar_senha --sem-app)."""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import struct
import time
import urllib.parse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, HTTPException, Request

from . import auth, central, db, envio, transcricao
from .db import iso

router = APIRouter(prefix="/api")

PASSO = 30          # seconds each code lasts
DIGITOS = 6
JANELA = 1          # one step before and after: a phone whose clock is a little off still works
N_RECUPERACAO = 10
_LETRAS = "abcdefghjkmnpqrstuvwxyz23456789"  # no 0/o, 1/l/i: read from paper without doubt
USADO = "Esse código de recuperação já foi usado. Use outro da lista, ou o código que o aplicativo mostra agora."

_agora = time.time  # the tests move the clock here


# ------------------------------------------------------------------ TOTP
def novo_segredo() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _chave(segredo: str) -> bytes:
    return base64.b32decode(segredo + "=" * (-len(segredo) % 8))


def _hotp(segredo: str, contador: int) -> str:
    h = hmac.new(_chave(segredo), struct.pack(">Q", contador), hashlib.sha1).digest()
    o = h[-1] & 0x0F
    return f"{(struct.unpack('>I', h[o:o + 4])[0] & 0x7FFFFFFF) % 10 ** DIGITOS:0{DIGITOS}d}"


def codigo(segredo: str, quando: float | None = None) -> str:
    """The code the app shows now (or at `quando`)."""
    return _hotp(segredo, int((_agora() if quando is None else quando) // PASSO))


def _passo_do_codigo(segredo: str, cod: str) -> int | None:
    agora = int(_agora() // PASSO)
    for p in range(agora - JANELA, agora + JANELA + 1):
        if hmac.compare_digest(_hotp(segredo, p), cod):
            return p
    return None


def uri(segredo: str, email: str) -> str:
    """What the QR code carries: the app shows "Navid (e-mail)" beside the codes."""
    emissor = (os.environ.get("NAVID_2FA_EMISSOR") or "Navid").strip()
    rotulo = urllib.parse.quote(f"{emissor}:{email}")
    return f"otpauth://totp/{rotulo}?" + urllib.parse.urlencode(
        {"secret": segredo, "issuer": emissor, "algorithm": "SHA1", "digits": DIGITOS, "period": PASSO})


# ------------------------------------------------------------------ the secret at rest, and the recovery codes
def _cifrar(segredo: str, uid: int) -> str:
    nonce = secrets.token_bytes(12)
    return base64.b64encode(nonce + AESGCM(transcricao._mestra()).encrypt(nonce, segredo.encode(), f"navid:totp:{uid}".encode())).decode()


def _decifrar(guardado: str, uid: int) -> str:
    bruto = base64.b64decode(guardado)
    return AESGCM(transcricao._mestra()).decrypt(bruto[:12], bruto[12:], f"navid:totp:{uid}".encode()).decode()


def _limpo(cod) -> str:
    return re.sub(r"[^a-z0-9]", "", str(cod or "").lower())


def _hash_rec(cod: str) -> str:
    return hashlib.sha256(f"navid:recuperacao:{_limpo(cod)}".encode()).hexdigest()


def _novos_rec() -> list[str]:
    return ["-".join("".join(secrets.choice(_LETRAS) for _ in range(4)) for _ in range(2)) for _ in range(N_RECUPERACAO)]


# ------------------------------------------------------------------ inside the consultório's file
def _u(uid: int) -> dict:
    return db.row("SELECT id, email, senha, papel, totp_segredo, totp_pendente, totp_desde, totp_passo, totp_recuperacao "
                  "FROM users WHERE id = ?", uid) or {}


def ativo(uid: int) -> bool:
    return bool(db.value("SELECT totp_segredo != '' FROM users WHERE id = ?", uid))


def estado(uid: int) -> dict:
    u = _u(uid)
    return {"ativo": bool(u.get("totp_segredo")), "desde": u.get("totp_desde"),
            "recuperacao": len(db.loads(u.get("totp_recuperacao"), [])) if u.get("totp_segredo") else 0}


def conferir(uid: int, cod) -> bool:
    """The app's six digits (each step once) or one of the recovery codes (each once). Used by the login."""
    u = _u(uid)
    if not u.get("totp_segredo"):
        return False
    d = re.sub(r"\D", "", str(cod or ""))
    if len(d) == DIGITOS and len(_limpo(cod)) == DIGITOS:
        p = _passo_do_codigo(_decifrar(u["totp_segredo"], uid), d)
        if p is None:
            return False
        with db.tx() as c:  # guarded in the UPDATE: the same code twice, even at once, opens one login
            return bool(c.execute("UPDATE users SET totp_passo = ? WHERE id = ? AND totp_passo < ?", (p, uid, p)).rowcount)
    h = _hash_rec(cod)
    with db.tx() as c:
        lista = db.loads(c.execute("SELECT totp_recuperacao FROM users WHERE id = ?", (uid,)).fetchone()[0], [])
        if len(_limpo(cod)) != 8 or not any(hmac.compare_digest(h, x) for x in lista):
            return False
        usados = db.loads(c.execute("SELECT totp_rec_usados FROM users WHERE id = ?", (uid,)).fetchone()[0], [])
        c.execute("UPDATE users SET totp_recuperacao = ?, totp_rec_usados = ? WHERE id = ?",
                  (json.dumps([x for x in lista if x != h]), json.dumps(usados + [h]), uid))
        db.log(c, "psi", u["email"], "Entrou com um código de recuperação do aplicativo autenticador.")
    return True


def ja_usado(uid: int, cod) -> bool:
    """A recovery code of the current set that already opened a login: the screens say so instead of "não confere"."""
    if len(_limpo(cod)) != 8:
        return False
    h = _hash_rec(cod)
    return any(hmac.compare_digest(h, x) for x in db.loads(db.value("SELECT totp_rec_usados FROM users WHERE id = ?", uid), []))


def desligar(uid: int) -> None:
    with db.tx() as c:
        c.execute("UPDATE users SET totp_segredo = '', totp_pendente = '', totp_desde = NULL, totp_recuperacao = '[]', totp_rec_usados = '[]' "
                  "WHERE id = ?", (uid,))


# ------------------------------------------------------------------ routes (the psychologist, logged in)
def _eu() -> dict:
    u = auth.eu()
    if not u or u["papel"] not in ("psi", "equipe"):  # the psychologist and the team (equipe.py), whose login also asks for it
        raise HTTPException(403, "Essa área é só do psicólogo e da equipe.")
    return u


def _senha(u: dict, senha) -> None:
    chave = f"senha-2fa|{u['email']}"
    auth._limite(chave)
    if not auth.confere_senha(str(senha or ""), _u(u["id"])["senha"]):
        auth._falhou(chave)
        raise HTTPException(403, "A senha não confere.")


def _codigo_atual(u: dict, cod) -> None:
    chave = f"codigo-2fa|{u['email']}"
    auth._limite(chave)
    if not conferir(u["id"], cod):
        auth._falhou(chave)
        if ja_usado(u["id"], cod):
            raise HTTPException(422, USADO)
        raise HTTPException(422, "O código não confere. Use o código que o aplicativo mostra agora, ou um de recuperação.")


@router.get("/conta/2fa")
def ver():
    return {**estado(_eu()["id"]), "email_codigo": envio.dois_fatores()}


@router.post("/conta/2fa/iniciar")
def iniciar(body: dict = Body(...)):
    """The password again (a session left open on someone else's computer can't swap the app), then a new secret,
    waiting for its first code. With the app already on, this is the way to move it to a new phone."""
    u = _eu()
    _senha(u, body.get("senha"))
    segredo = novo_segredo()
    with db.tx() as c:
        c.execute("UPDATE users SET totp_pendente = ? WHERE id = ?", (_cifrar(segredo, u["id"]), u["id"]))
    return {"segredo": segredo, "uri": uri(segredo, u["email"])}


@router.post("/conta/2fa/ativar")
def ativar(request: Request, body: dict = Body(...)):
    u = _eu()
    chave = f"codigo-2fa|{u['email']}"
    auth._limite(chave)
    pendente = _u(u["id"]).get("totp_pendente")
    if not pendente:
        raise HTTPException(409, "Comece de novo: leia o QR code com o aplicativo.")
    segredo = _decifrar(pendente, u["id"])
    p = _passo_do_codigo(segredo, re.sub(r"\D", "", str(body.get("codigo") or "")))
    if p is None:
        auth._falhou(chave)
        raise HTTPException(422, "O código não confere. Confira se o horário do celular está automático e digite o código que aparece agora.")
    rec = _novos_rec()
    atual = auth._cookie(request.cookies.get(auth.COOKIE))
    fica = hashlib.sha256(atual[1].encode()).hexdigest() if atual else ""
    with db.tx() as c:
        c.execute("UPDATE users SET totp_segredo = ?, totp_pendente = '', totp_desde = ?, totp_passo = ?, totp_recuperacao = ?, totp_rec_usados = '[]' "
                  "WHERE id = ?",
                  (_cifrar(segredo, u["id"]), iso(db.now()), p, json.dumps([_hash_rec(x) for x in rec]), u["id"]))
        # whoever had this account open somewhere else enters again, now with the app
        c.execute("DELETE FROM auth_sessions WHERE user_id = ? AND token != ?", (u["id"], fica))
        db.log(c, "psi", u["nome"], "Ligou o aplicativo autenticador para entrar no Navid.")
    central._w("DELETE FROM dispositivos WHERE email = ?", u["email"].lower())
    envio.aviso_conta(u["email"], "app_ligado")
    return {**estado(u["id"]), "codigos": rec}


@router.post("/conta/2fa/recuperacao")
def nova_recuperacao(body: dict = Body(...)):
    """Ten new recovery codes; the old ones stop working."""
    u = _eu()
    if not ativo(u["id"]):
        raise HTTPException(409, "Ligue o aplicativo autenticador primeiro.")
    _senha(u, body.get("senha"))
    rec = _novos_rec()
    with db.tx() as c:
        c.execute("UPDATE users SET totp_recuperacao = ?, totp_rec_usados = '[]' WHERE id = ?", (json.dumps([_hash_rec(x) for x in rec]), u["id"]))
        db.log(c, "psi", u["nome"], "Gerou códigos de recuperação novos do aplicativo autenticador.")
    return {**estado(u["id"]), "codigos": rec}


@router.post("/conta/2fa/desativar")
def desativar(body: dict = Body(...)):
    """The password and a code: without the app, a new device gets the code by e-mail again (when it's on)."""
    u = _eu()
    if not ativo(u["id"]):
        return estado(u["id"])
    _senha(u, body.get("senha"))
    _codigo_atual(u, body.get("codigo"))
    desligar(u["id"])
    with db.tx() as c:
        db.log(c, "psi", u["nome"], "Desligou o aplicativo autenticador.")
    envio.aviso_conta(u["email"], "app_desligado")
    return estado(u["id"])
