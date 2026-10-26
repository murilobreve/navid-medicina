"""Navid's plan: a free month without a card (the account confirms an e-mail and a phone), then the Plano Básico.
The codes that confirm the e-mail and the phone, and the second step when a psychologist enters from a new device.

- Sign-up: /auth/cadastro/iniciar checks the form and sends one code to the e-mail and another by SMS;
  /auth/cadastro/confirmar takes both; /auth/criar-consultorio (auth.py) then requires that confirmed sign-up, and the
  phone is kept in central.celulares: one free month per phone.
- Login: a psychologist's right password from a device not trusted yet answers {"segundo_fator": true} instead of a
  session (auth.entrar); /auth/entrar/codigo takes the code, and "confiar" trusts the device for 30 days. With the
  authenticator app on (autenticador.py) nothing is sent: the app's code, or a recovery code ("metodo": "app"). The
  admin with a password of its own gets the code by e-mail; patients have no second step yet.
- NAVID_SMS=0: no SMS at all (a pilot without Twilio). The sign-up confirms the e-mail only, and login codes go by e-mail.
- Codes are six digits, kept only as hashes, valid for 15 minutes, five tries each.
- The plan: /plano (where it stands, the payments, Navid's Pix) and /plano/paguei (the team confirms in the admin area)."""

import hashlib
import hmac
import math
import os
import re
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Body, HTTPException, Request, Response

from . import auth, autenticador, central, db, envio

router = APIRouter(prefix="/api")

CODIGO_MINUTOS = 15
MAX_TENTATIVAS = 5
ESPERA_REENVIO = 60        # seconds before new codes can be asked for
MAX_CODIGOS = 6            # codes per channel for one sign-up or login; after that it starts over
CADASTRO_HORAS = 24        # a confirmed sign-up waits this long for the approaches step
COOKIE_APARELHO = "navid_aparelho"
APARELHO_DIAS = 30
MESES = (1, 3, 6, 12)      # what can be paid at once
POR_DESTINO_DIA = 8        # codes one e-mail or one phone receives in 24 hours for each purpose anyone can ask for
POR_ENTRADA_DIA = 20       # login codes, which only the right password asks for: a count of their own
ERROS_POR_DESTINO = 15     # wrong codes for one e-mail or phone in an hour, across all its codes and networks


def _h(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def _hc(ref: str, codigo: str) -> str:
    """A code's hash, tied to what it unlocks: the same six digits elsewhere hash differently."""
    return _h(f"{ref}:{codigo}")


def _agora() -> datetime:
    return db.now(seconds=True)


def _s(d: datetime) -> str:
    return d.isoformat(timespec="seconds")  # to the second: the wait between two requests is a minute


# ------------------------------------------------------------------ phones
def celular(valor) -> str | None:
    """A Brazilian mobile with its area code as 11 digits (11987654321), also from +55 (11) 98765-4321; else None."""
    from .main import DDDS  # the patients' list of area codes (main imports this module)
    d = re.sub(r"\D", "", str(valor or ""))
    if len(d) == 13 and d.startswith("55"):
        d = d[2:]
    return d if re.fullmatch(r"\d\d9\d{8}", d) and int(d[:2]) in DDDS else None


def _celular_valido(valor) -> str:
    c = celular(valor)
    if not c:
        raise HTTPException(422, "Escreva o celular com DDD, por exemplo (11) 98765-4321.")
    return c


def celular_usado(c: str) -> bool:
    return bool(central._q("SELECT 1 FROM celulares WHERE celular = ?", c))


def celular_do_psi(email: str) -> str | None:
    """Where the login code goes by SMS: the phone confirmed at sign-up, else the consultório's WhatsApp
    (consultórios from before the codes). A member of the team: their own mobile, if the psychologist wrote it,
    never the consultório's (that one is the psychologist's). Inside the consultório's file."""
    membro = db.row("SELECT c.telefone FROM users u JOIN colaboradores c ON c.user_id = u.id WHERE u.email = ? AND u.papel = 'equipe'", email)
    if membro is not None:
        return celular(membro["telefone"])
    r = central._q("SELECT celular FROM celulares WHERE email = ? ORDER BY verificado_em DESC LIMIT 1", email.lower())
    return r[0][0] if r else celular(db.value("SELECT telefone FROM profile WHERE id = 1"))


def _slug_psi(email: str) -> str | None:
    """The consultório of whoever logs in with a code: the psychologist, or a member of a team (equipe.py)."""
    r = central._q("SELECT slug FROM contas WHERE email = ? AND papel IN ('psi', 'equipe') ORDER BY papel = 'psi' DESC", email.lower())
    return r[0][0] if r else None


# ------------------------------------------------------------------ codes
def _novo_codigo(finalidade: str, canal: str, destino: str, ref: str) -> str:
    codigo = f"{secrets.randbelow(10**6):06d}"
    agora = _agora()
    central._w("INSERT INTO codigos (finalidade, canal, destino, codigo, ref, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
               finalidade, canal, destino, _hc(ref, codigo), ref, _s(agora), _s(agora + timedelta(minutes=CODIGO_MINUTOS)))
    return codigo


def _ultimos(ref: str, finalidade: str) -> dict[str, dict]:
    """The newest code of each channel (a new one replaces the one before)."""
    return {r["canal"]: dict(r) for r in central._q("SELECT * FROM codigos WHERE ref = ? AND finalidade = ? ORDER BY id", ref, finalidade)}


def _erros_recentes(destino: str) -> int:
    return central._q("SELECT COALESCE(SUM(tentativas), 0) FROM codigos WHERE destino = ? AND criado_em > ?",
                      destino, _s(_agora() - timedelta(hours=1)))[0][0]


def _conferir(r: dict, codigo, qual: str = "") -> str | None:
    """None when the code is right (it is then used up); otherwise what to tell the person. A wrong one counts."""
    if r["usado_em"]:
        return None
    if r["expira_em"] <= _s(_agora()):
        return f"O código{qual} venceu. Peça um código novo."
    codigo = re.sub(r"\D", "", str(codigo or ""))
    if len(codigo) != 6:
        return f"Digite os 6 números do código{qual}."
    if _erros_recentes(r["destino"]) >= ERROS_POR_DESTINO:
        return f"Muitas tentativas com o código{qual}. Espere uma hora e peça um código novo."
    # the try is counted before the comparison, guarded in the UPDATE: requests in parallel never get more than five
    if not central._n("UPDATE codigos SET tentativas = tentativas + 1 WHERE id = ? AND tentativas < ? AND usado_em IS NULL",
                      r["id"], MAX_TENTATIVAS):
        return f"Muitas tentativas com o código{qual}. Peça um código novo."
    if not hmac.compare_digest(_hc(r["ref"], codigo), r["codigo"]):
        if r["tentativas"] + 1 >= MAX_TENTATIVAS:
            return f"O código{qual} não confere, e as tentativas acabaram. Peça um código novo."
        return f"O código{qual} não confere. Confira e tente de novo."
    if not central._n("UPDATE codigos SET usado_em = ? WHERE id = ? AND usado_em IS NULL", _s(_agora()), r["id"]):
        return f"O código{qual} já foi usado. Peça um código novo."
    return None


def _rede(request: Request) -> str:
    """The network a request came from: an IPv4 address's /24 (an IPv6 one is already its /64, auth._ip)."""
    ip = auth._ip(request)
    partes = ip.split(".")
    return ".".join(partes[:3]) + ".0/24" if len(partes) == 4 else ip


def _espera(segundos: float) -> str:
    """'12 minutos', '3 horas': how long until what was refused can be asked for again."""
    m = max(1, math.ceil(segundos / 60))
    if m < 60:
        return f"{m} minuto{'s' if m > 1 else ''}"
    h = math.ceil(m / 60)
    return f"{h} hora{'s' if h > 1 else ''}"


def _cota_destino(canal: str, destino: str, finalidade: str) -> None:
    """However the codes are asked for (new sign-ups, resending, logins, from any network), one e-mail or one phone
    gets a few a day for each purpose: nobody can flood someone's phone with our SMS, nor run up the bill. What anyone
    can ask for without the password (a sign-up, a forgotten password, an invite) never uses up the login's codes."""
    grupo = ("entrar", "admin") if finalidade in ("entrar", "admin") else (finalidade,)
    n, primeiro = central._q(f"SELECT COUNT(*), MIN(criado_em) FROM codigos WHERE canal = ? AND destino = ? AND criado_em > ? "
                             f"AND finalidade IN ({', '.join('?' * len(grupo))})",
                             canal, destino, _s(_agora() - timedelta(hours=24)), *grupo)[0]
    if n >= (POR_ENTRADA_DIA if "entrar" in grupo else POR_DESTINO_DIA):
        # the oldest code of the day leaves the count first: then one more can go
        falta = _espera((datetime.fromisoformat(primeiro) + timedelta(hours=24) - _agora()).total_seconds())
        para = "esse e-mail" if canal == "email" else "esse celular"
        if "entrar" in grupo:
            raise HTTPException(429, f"Já mandamos muitos códigos de entrada para {para}. Tente de novo em {falta}. Com o aplicativo "
                                     "autenticador (Configurações, Segurança), o código não depende do e-mail.")
        raise HTTPException(429, f"Já mandamos muitos códigos para {para}. Tente de novo em {falta}.")
    if canal == "celular":
        limite = int(os.environ.get("NAVID_SMS_POR_HORA") or 300)
        if central._q("SELECT COUNT(*) FROM codigos WHERE canal = 'celular' AND criado_em > ?", _s(_agora() - timedelta(hours=1)))[0][0] >= limite:
            print(f"[código] limite de {limite} SMS por hora atingido: novos SMS esperam")
            raise HTTPException(429, "Muitos pedidos agora. Tente de novo daqui a pouco.")


def _pode_reenviar(ultimos: dict[str, dict], ref: str, finalidade: str) -> None:
    if not ultimos:
        raise HTTPException(410, "Este pedido venceu. Comece de novo.")
    mais_novo = max(r["criado_em"] for r in ultimos.values())
    if mais_novo > _s(_agora() - timedelta(seconds=ESPERA_REENVIO)):
        raise HTTPException(429, "Espere um minuto para pedir um código novo.")
    # within the last hour: the oldest code leaves the count first, and the screen says when that is
    n, primeiro = central._q("SELECT COUNT(*), MIN(criado_em) FROM codigos WHERE ref = ? AND finalidade = ? AND criado_em > ?",
                             ref, finalidade, _s(_agora() - timedelta(hours=1)))[0]
    if n >= MAX_CODIGOS * len(ultimos):
        falta = _espera((datetime.fromisoformat(primeiro) + timedelta(hours=1) - _agora()).total_seconds())
        raise HTTPException(429, f"Você já pediu muitos códigos. Tente de novo em {falta}.")


def _vencer(ref: str, finalidade: str, canal: str) -> None:
    """A new code was asked for: the one before stops working."""
    central._w("UPDATE codigos SET expira_em = ? WHERE ref = ? AND finalidade = ? AND canal = ? AND usado_em IS NULL",
               _s(_agora()), ref, finalidade, canal)


def _mandar(canal: str, destino: str, codigo: str, para: str) -> bool:
    """para: 'cadastro' (confirming the e-mail or the phone) or 'entrar'."""
    acao = "entrar no Navid" if para == "entrar" else ("confirmar o seu e-mail no Navid" if canal == "email" else "confirmar o seu celular no Navid")
    if canal == "email":
        return envio.mensagem(destino, f"{codigo} é o seu código do Navid", f"O seu código para {acao}", [
            f"Ele vale por {CODIGO_MINUTOS} minutos. Digite na tela em que você pediu.",
            "Se não foi você que pediu, pode ignorar este e-mail: nada muda na sua conta."], codigo)
    return envio.sms(destino, f"Navid: o seu código para {acao} é {codigo}. Vale por {CODIGO_MINUTOS} minutos. Não passe para ninguém.")


# ------------------------------------------------------------------ sign-up: the e-mail and the phone, confirmed
def _form_cadastro(body: dict) -> tuple[str, str]:
    """The first step's checks, the same criar-consultorio makes, so a mistake shows before any code goes out."""
    codigo = os.environ.get("NAVID_CODIGO_CADASTRO")
    if codigo and (body.get("codigo") or "").strip() != codigo:
        raise HTTPException(403, "Código de cadastro inválido. Peça o código a quem administra este Navid.")
    email = auth._valida(body.get("email", ""), body.get("senha", ""), (body.get("nome") or "").strip())
    cel = _celular_valido(body.get("celular"))
    if body.get("termos") is not True:
        raise HTTPException(422, "Para criar a clínica, aceite os Termos de Uso e a Política de Privacidade.")
    if central.psi_existe(email):
        raise HTTPException(409, "Já existe uma clínica com esse e-mail. Entre com ela.")
    if central.tem_conta(email):  # a patient's or a team's: never which, that would tell who is in therapy
        raise HTTPException(409, auth.EMAIL_USADO)
    if envio.sms_ligado() and celular_usado(cel):
        raise HTTPException(409, "Este celular já foi usado no mês grátis de outra clínica. Entre com a sua conta ou fale com a equipe do Navid.")
    return email, cel


@router.post("/auth/cadastro/iniciar")
def cadastro_iniciar(request: Request, body: dict = Body(...)):
    ip = f"cadastro|{auth._ip(request)}"
    auth._limite(ip)  # before the checks too: trying e-mails or phones one by one to see which are taken counts
    try:
        email, cel = _form_cadastro(body)
    except HTTPException as e:
        if e.status_code == 409:
            auth._falhou(ip)
        raise
    if not envio.dois_fatores():
        return {"dois_fatores": False}
    # each one sends an SMS: limited per e-mail, phone, address and its whole network, counted before anything goes out
    auth._reservar(f"cadastro|{email}", f"cadastro|{cel}", ip, f"cadastro|{_rede(request)}")
    token = secrets.token_urlsafe(24)
    ref = _h(token)
    sms = envio.sms_ligado()
    with db._lock:  # the day's count and the new codes together: requests in parallel see each other
        _cota_destino("email", email, "cadastro")
        if sms:
            _cota_destino("celular", cel, "cadastro")
        codigos = {"email": _novo_codigo("cadastro", "email", email, ref)}
        if sms:
            codigos["celular"] = _novo_codigo("cadastro", "celular", cel, ref)
    enviado = {"email": _mandar("email", email, codigos["email"], "cadastro"),
               "sms": _mandar("celular", cel, codigos["celular"], "cadastro") if sms else None}
    return {"dois_fatores": True, "cadastro": token, "email": envio.mascara_email(email), "celular": envio.mascara_celular(cel) if sms else None,
            "sms": sms, "enviado": enviado, "espera": ESPERA_REENVIO, **({"codigos": codigos} if envio.codigos_na_tela() else {})}


@router.post("/auth/cadastro/confirmar")
def cadastro_confirmar(request: Request, body: dict = Body(...)):
    chave = f"codigo|{auth._ip(request)}"
    auth._limite(chave)
    ultimos = _ultimos(_h(str(body.get("cadastro") or "")), "cadastro")
    if set(ultimos) not in ({"email", "celular"}, {"email"}):  # {"email"}: started with NAVID_SMS=0
        raise HTTPException(410, "Este cadastro venceu. Comece de novo.")
    erros = [e for e in (_conferir(ultimos["email"], body.get("codigo_email"), " do e-mail"),
                         _conferir(ultimos["celular"], body.get("codigo_celular"), " do celular") if "celular" in ultimos else None) if e]
    if erros:
        _falhou_se_errou(chave, erros)
        raise HTTPException(422, " ".join(erros))
    return {"ok": True}


def _falhou_se_errou(chave: str, erros: list[str]) -> None:
    if any("não confere" in e for e in erros):
        auth._falhou(chave)


@router.post("/auth/cadastro/reenviar")
def cadastro_reenviar(request: Request, body: dict = Body(...)):
    auth._limite(f"cadastro|{auth._ip(request)}")
    ref = _h(str(body.get("cadastro") or ""))
    ultimos = _ultimos(ref, "cadastro")
    _pode_reenviar(ultimos, ref, "cadastro")
    pendentes = {canal: r for canal, r in ultimos.items() if not r["usado_em"]}  # a confirmed one gets nothing new
    auth._reservar(f"cadastro|{auth._ip(request)}", f"cadastro|{_rede(request)}", *(f"cadastro|{r['destino']}" for r in pendentes.values()))
    enviado, codigos = {"email": None, "sms": None}, {}
    with db._lock:
        _pode_reenviar(_ultimos(ref, "cadastro"), ref, "cadastro")  # again, now that no other request can get in between
        for canal, r in pendentes.items():
            _cota_destino(canal, r["destino"], "cadastro")
        for canal, r in pendentes.items():
            _vencer(ref, "cadastro", canal)
            codigos[canal] = _novo_codigo("cadastro", canal, r["destino"], ref)
    for canal, r in pendentes.items():
        enviado["email" if canal == "email" else "sms"] = _mandar(canal, r["destino"], codigos[canal], "cadastro")
    return {"enviado": enviado, "espera": ESPERA_REENVIO, **({"codigos": codigos} if envio.codigos_na_tela() else {})}


def celular_do_cadastro(body: dict, email: str) -> str | None:
    """criar-consultorio: with the codes on, the sign-up must have confirmed this e-mail and this phone, and the phone
    must not have had a free month yet. With them off (development), the phone is optional. Returns the phone."""
    cel = celular(body.get("celular"))
    if not envio.dois_fatores():
        if body.get("celular") and not cel:
            _celular_valido(body.get("celular"))
        return cel
    cel = _celular_valido(body.get("celular"))
    ref = _h(str(body.get("cadastro") or ""))
    # what this sign-up was sent (the e-mail, and the phone unless it started with NAVID_SMS=0), all of it confirmed
    canais = {r[0] for r in central._q("SELECT DISTINCT canal FROM codigos WHERE ref = ? AND finalidade = 'cadastro'", ref)}
    confirmados = {r[0] for r in central._q(
        "SELECT canal FROM codigos WHERE ref = ? AND finalidade = 'cadastro' AND usado_em > ? "
        "AND ((canal = 'email' AND destino = ?) OR (canal = 'celular' AND destino = ?))",
        ref, _s(_agora() - timedelta(hours=CADASTRO_HORAS)), email, cel)}
    if "email" not in confirmados or confirmados != canais:
        raise HTTPException(403, "Confirme o seu e-mail e o seu celular antes de criar a clínica.")
    if "celular" in canais and celular_usado(cel):
        raise HTTPException(409, "Este celular já foi usado no mês grátis de outra clínica. Entre com a sua conta ou fale com a equipe do Navid.")
    return cel


def celular_confirmado(cel: str | None, email: str, slug: str) -> None:
    """The consultório was created: its phone had its free month (a phone confirmed by SMS only)."""
    if cel and envio.dois_fatores() and envio.sms_ligado():
        central._w("INSERT OR IGNORE INTO celulares (celular, email, slug, verificado_em) VALUES (?, ?, ?, ?)",
                   cel, email.lower(), slug, db.iso(db.now()))


# ------------------------------------------------------------------ login: the second step on a new device
def aparelho_confiavel(request: Request, email: str) -> bool:
    t = request.cookies.get(COOKIE_APARELHO)
    return bool(t) and bool(central._q("SELECT 1 FROM dispositivos WHERE token = ? AND email = ? AND expira_em > ?",
                                       _h(t), email.lower(), db.iso(db.now())))


def _enviar_entrar(email: str, cel: str | None, codigo: str) -> dict:
    return {"email": _mandar("email", email, codigo, "entrar"), "sms": _mandar("celular", cel, codigo, "entrar") if cel else None}


def _marcar_admin(ref: str, email: str) -> None:
    """The admin's own password matched too: the admin area opens with the same second step (entrar_codigo)."""
    agora = _agora()
    central._w("INSERT INTO codigos (finalidade, canal, destino, codigo, ref, criado_em, expira_em) VALUES ('admin', 'marca', ?, '', ?, ?, ?)",
               email, ref, _s(agora), _s(agora + timedelta(minutes=CODIGO_MINUTOS)))


def _pendente(login, email: str, finalidade: str) -> dict | None:
    """The code of a login this browser already started (`login`, its token) for this e-mail, while it still works."""
    r = _ultimos(_h(str(login)), finalidade).get("email") if login else None
    if r and r["destino"] == email and not r["usado_em"] and r["expira_em"] > _s(_agora()) and r["tentativas"] < MAX_TENTATIVAS:
        return r
    return None


def segundo_fator(request: Request, email: str, uid: int | None = None, admin: bool = False, login=None) -> dict | None:
    """auth.entrar, once a password matched: None when no second step is needed (codes off, or a trusted device);
    otherwise the answer that asks for it.
    - uid: the psychologist (inside the consultório's file). With the authenticator app on, the app's code, always
      (the person turned it on); else one code to the e-mail and the phone.
    - uid None, admin: the built-in admin alone, by the admin's own password: a code to the e-mail.
    - admin with uid: the same password opens the admin area too, after the psychologist's step.
    - login: the token of a login this browser started a moment ago ("Voltar", then "Entrar" again): while its code
      still works the same one stands, nothing new is sent and the day's count stays."""
    if aparelho_confiavel(request, email):
        return None
    token = secrets.token_urlsafe(24)
    ref = _h(token)
    if uid is not None and autenticador.ativo(uid):
        agora = _agora()
        central._w("INSERT INTO codigos (finalidade, canal, destino, codigo, ref, criado_em, expira_em) VALUES ('entrar', 'app', ?, '', ?, ?, ?)",
                   email, ref, _s(agora), _s(agora + timedelta(minutes=CODIGO_MINUTOS)))
        if admin:
            _marcar_admin(ref, email)
        return {"segundo_fator": True, "metodo": "app", "login": token, "email": envio.mascara_email(email), "celular": None, "espera": 0}
    if not envio.dois_fatores():
        return None
    cel = celular_do_psi(email) if uid is not None and envio.sms_ligado() else None
    if r := _pendente(login, email, "entrar" if uid is not None else "admin"):
        if uid is not None and admin:
            _marcar_admin(r["ref"], email)
        passou = (_agora() - datetime.fromisoformat(r["criado_em"])).total_seconds()
        return {"segundo_fator": True, "metodo": "email", "login": str(login), "email": envio.mascara_email(email),
                "celular": envio.mascara_celular(cel) if cel else None, "mesmo": True, "espera": max(0, ESPERA_REENVIO - int(passou))}
    auth._reservar(f"codigo-entrar|{email}")
    with db._lock, auth.bloqueio_registrado(request, email):
        _cota_destino("email", email, "entrar")
        codigo = _novo_codigo("entrar" if uid is not None else "admin", "email", email, ref)
    if uid is not None and admin:
        _marcar_admin(ref, email)
    enviado = _enviar_entrar(email, cel, codigo)
    return {"segundo_fator": True, "metodo": "email", "login": token, "email": envio.mascara_email(email),
            "celular": envio.mascara_celular(cel) if cel else None,
            "enviado": enviado, "espera": ESPERA_REENVIO, **({"codigo": codigo} if envio.codigos_na_tela() else {})}


def _pedido(ref: str) -> tuple[dict | None, bool]:
    """The pending login's code (the app's, or the one sent by e-mail) and whether it opens the admin area too."""
    entrar, adm = _ultimos(ref, "entrar"), _ultimos(ref, "admin")
    r = entrar.get("app") or entrar.get("email") or adm.get("email")
    marca = adm.get("marca")
    admin = bool(r) and (r["finalidade"] == "admin" or bool(marca and not marca["usado_em"] and marca["expira_em"] > _s(_agora())))
    return r, admin


def _conferir_app(r: dict, slug: str, codigo) -> str | None:
    """The authenticator app's code (or a recovery code) for a pending login, with the same limits as a sent code."""
    if r["expira_em"] <= _s(_agora()):
        return "Este pedido venceu. Entre de novo com o e-mail e a senha."
    if _erros_recentes(r["destino"]) >= ERROS_POR_DESTINO:
        return "Muitas tentativas com o código. Espere uma hora e tente de novo."
    if not central._n("UPDATE codigos SET tentativas = tentativas + 1 WHERE id = ? AND tentativas < ? AND usado_em IS NULL",
                      r["id"], MAX_TENTATIVAS):
        return "Muitas tentativas com o código. Entre de novo com o e-mail e a senha."
    with auth._no_consultorio(slug):
        uid = db.value("SELECT id FROM users WHERE email = ? AND papel IN ('psi', 'equipe')", r["destino"])
        ok = bool(uid) and autenticador.conferir(uid, codigo)
        usado = not ok and bool(uid) and autenticador.ja_usado(uid, codigo)
    if not ok:
        if r["tentativas"] + 1 >= MAX_TENTATIVAS:
            return "O código não confere, e as tentativas acabaram. Entre de novo com o e-mail e a senha."
        return autenticador.USADO if usado else "O código não confere. Digite o código que o aplicativo mostra agora, ou um código de recuperação."
    if not central._n("UPDATE codigos SET usado_em = ? WHERE id = ? AND usado_em IS NULL", _s(_agora()), r["id"]):
        return "O código já foi usado. Entre de novo com o e-mail e a senha."
    return None


@router.post("/auth/entrar/codigo")
def entrar_codigo(request: Request, response: Response, body: dict = Body(...)):
    chave = f"codigo|{auth._ip(request)}"
    ref = _h(str(body.get("login") or ""))
    r, admin = _pedido(ref)
    with auth.bloqueio_registrado(request, (r or {}).get("destino", "")):
        auth._limite(chave)
    if not r or r["usado_em"]:
        raise HTTPException(410, "Este código não vale mais. Entre de novo com o e-mail e a senha.")
    # the admin alone (finalidade 'admin') never opens a consultório, even one under the same e-mail
    email, slug = r["destino"], (_slug_psi(r["destino"]) if r["finalidade"] == "entrar" else None)
    if r["finalidade"] == "entrar" and not slug:
        raise HTTPException(410, "Este código não vale mais. Entre de novo com o e-mail e a senha.")
    erro = _conferir_app(r, slug, body.get("codigo")) if r["canal"] == "app" else _conferir(r, body.get("codigo"))
    if erro:
        _falhou_se_errou(chave, [erro])
        # the right password and a wrong code: the strongest sign of a leaked password, so the access log keeps it
        auth.acesso_registrado(request, email, slug or "", "", False, motivo="codigo")
        raise HTTPException(422, erro)
    if slug:
        with auth._no_consultorio(slug):
            u = db.row("SELECT id, papel FROM users WHERE email = ? AND papel IN ('psi', 'equipe')", email)
            if not u:
                raise HTTPException(410, "Este código não vale mais. Entre de novo com o e-mail e a senha.")
            if u["papel"] == "equipe":
                from . import equipe  # it imports auth, which imports this module
                equipe.pode_entrar(u["id"])
            auth._entrar(response, request, u["id"], slug)
            auth.historico_entrada(request, u["id"])
        auth.acesso_registrado(request, email, slug, u["papel"], True)
    if admin:
        central._w("UPDATE codigos SET usado_em = ? WHERE ref = ? AND finalidade = 'admin' AND canal = 'marca'", _s(_agora()), ref)
        auth.cookie_admin(response, request, email)
        if not slug:
            auth.acesso_registrado(request, email, "", "admin", True)
    if body.get("confiar"):
        token = secrets.token_urlsafe(32)
        agora = db.now()
        central._w("INSERT INTO dispositivos (token, email, criado_em, expira_em) VALUES (?, ?, ?, ?)",
                   _h(token), email.lower(), db.iso(agora), db.iso(agora + timedelta(days=APARELHO_DIAS)))
        response.set_cookie(COOKIE_APARELHO, token, max_age=APARELHO_DIAS * 86400, httponly=True, samesite="lax",
                            secure=auth._https(request), path="/")
    return {"ok": True, "papel": u["papel"] if slug else "admin", "slug": slug}


# ------------------------------------------------------------------ an invite's e-mail, confirmed
_SEM_EMAIL: dict[str, datetime] = {}  # an invite's code whose e-mail did not go out: the account may be made without it
SEM_EMAIL_MINUTOS = 30


def convite_confirmado(request: Request, convite: str, email: str, codigo, pular: bool = False) -> dict | None:
    """A patient's or a team member's invite makes the account only once the e-mail answers, so "Esqueci a senha" and
    the login codes reach the person. Without "codigo" one goes to the e-mail (asking again sends a new one) and this
    returns what the screen shows; with it, None when it is right. convite: the consultório and the invite's token.
    The same e-mail again within the minute ("Corrigir o e-mail" without changing it): the code sent stands ("mesmo").
    The e-mail never stands between a patient and the account: with no e-mail service there is no code, and when the code's
    e-mail failed `pular` makes the account all the same (the link itself came from the psychologist)."""
    if not envio.dois_fatores() or not envio.email_ligado():
        return None
    ref = _h(f"convite:{convite}:{email}")
    if pular:
        quando = _SEM_EMAIL.get(ref)
        if quando and (_agora() - quando).total_seconds() < SEM_EMAIL_MINUTOS * 60:
            return None
        raise HTTPException(422, "Digite o código que mandamos para o seu e-mail.")
    if not str(codigo or "").strip():
        auth._reservar(f"convite|{email}", f"convite|{auth._ip(request)}")
        with db._lock:
            if ultimos := _ultimos(ref, "convite"):
                r = ultimos.get("email")
                passou = (_agora() - datetime.fromisoformat(r["criado_em"])).total_seconds() if r else ESPERA_REENVIO
                if r and not r["usado_em"] and r["expira_em"] > _s(_agora()) and passou < ESPERA_REENVIO:
                    return {"confirmar": True, "email": envio.mascara_email(email), "minutos": CODIGO_MINUTOS,
                            "espera": ESPERA_REENVIO - int(passou), "mesmo": True}
                _pode_reenviar(ultimos, ref, "convite")
            _cota_destino("email", email, "convite")
            _vencer(ref, "convite", "email")
            novo = _novo_codigo("convite", "email", email, ref)
        enviado = _mandar("email", email, novo, "cadastro")
        if enviado is False:
            _SEM_EMAIL[ref] = _agora()
        else:
            _SEM_EMAIL.pop(ref, None)
        return {"confirmar": True, "email": envio.mascara_email(email), "minutos": CODIGO_MINUTOS, "espera": ESPERA_REENVIO,
                "enviado": enviado, **({"codigo": novo} if envio.codigos_na_tela() else {})}
    chave = f"convite-codigo|{auth._ip(request)}"
    auth._limite(chave)
    r = _ultimos(ref, "convite").get("email")
    if not r or r["usado_em"]:  # _conferir lets a used code through
        auth._falhou(chave)
        raise HTTPException(410, "Este código não vale mais. Peça um código novo.")
    erro = _conferir(r, codigo)
    if erro:
        _falhou_se_errou(chave, [erro])
        raise HTTPException(422, erro)
    return None


# ------------------------------------------------------------------ a forgotten password
@router.post("/auth/senha/pedir")
def senha_pedir(request: Request, tarefas: BackgroundTasks, body: dict = Body(...)):
    """"Esqueci a senha": a code to the e-mail. The answer is the same whether the e-mail has an account or not, so the
    screen never tells who is a patient where; the e-mail goes after the answer, so neither does the time it takes."""
    email = (body.get("email") or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(422, "Escreva o seu e-mail.")
    auth._reservar(f"senha|{email}", f"senha-ip|{auth._ip(request)}")
    token = secrets.token_urlsafe(24)
    resposta = {"ok": True, "pedido": token, "email": envio.mascara_email(email), "minutos": CODIGO_MINUTOS, "espera": ESPERA_REENVIO}
    if central.tem_conta(email):
        with db._lock:
            try:
                _cota_destino("email", email, "senha")
            except HTTPException:  # the day's codes went out already: the same answer, so it still tells no one who has an account
                return resposta
            codigo = _novo_codigo("senha", "email", email, _h(token))
        tarefas.add_task(envio.mensagem, email, f"{codigo} é o código para criar uma senha nova", "O seu código para criar uma senha nova", [
            f"Ele vale por {CODIGO_MINUTOS} minutos. Digite na tela de \"Esqueci a senha\".",
            "Se não foi você que pediu, ignore este e-mail: a sua senha continua a mesma."], codigo)
        if envio.codigos_na_tela():
            resposta["codigo"] = codigo
    return resposta


@router.post("/auth/senha/trocar")
def senha_trocar(request: Request, body: dict = Body(...)):
    """The code and the new password: the password changes in every consultório of that e-mail, every login of the
    person ends and the trusted devices are forgotten. A second step (the app, a code) still applies to the next login."""
    chave = f"senha-codigo|{auth._ip(request)}"
    auth._limite(chave)
    r = _ultimos(_h(str(body.get("pedido") or "")), "senha").get("email")
    if not r or r["usado_em"]:  # _conferir lets a used code through (the login checks it first): so does this
        auth._falhou(chave)
        raise HTTPException(410, "Este pedido não vale mais. Peça um código novo.")
    senha = body.get("senha") or ""
    email = auth._valida(r["destino"], senha)  # a weak password is refused before the code is spent
    erro = _conferir(r, body.get("codigo"))
    if erro:
        _falhou_se_errou(chave, [erro])
        raise HTTPException(422, erro)
    novo = auth.hash_senha(senha)
    for slug in central.consultorios_do_email(email):
        with auth._no_consultorio(slug), db.tx() as c:
            ids = [x[0] for x in c.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchall()]
            c.execute("UPDATE users SET senha = ? WHERE email = ?", (novo, email))
            c.executemany("DELETE FROM auth_sessions WHERE user_id = ?", [(i,) for i in ids])
    central._w("DELETE FROM dispositivos WHERE email = ?", email)
    envio.aviso_conta(email, "senha_codigo")
    return {"ok": True}


@router.post("/auth/entrar/reenviar")
def entrar_reenviar(request: Request, body: dict = Body(...)):
    ip = f"codigo-reenviar|{auth._ip(request)}"
    ref = _h(str(body.get("login") or ""))
    r, _ = _pedido(ref)
    with auth.bloqueio_registrado(request, (r or {}).get("destino", "")):
        auth._limite(ip)
    if r and r["canal"] == "app":
        raise HTTPException(409, "O código vem do aplicativo autenticador: abra o aplicativo e use o código que aparece agora.")
    fin = r["finalidade"] if r else "entrar"
    ultimos = {k: v for k, v in _ultimos(ref, fin).items() if k == "email"}
    _pode_reenviar(ultimos, ref, fin)
    r = ultimos["email"]
    slug = _slug_psi(r["destino"]) if fin == "entrar" else None
    if r["usado_em"] or (fin == "entrar" and not slug):
        raise HTTPException(410, "Este código não vale mais. Entre de novo com o e-mail e a senha.")
    auth._reservar(ip, f"codigo-entrar|{r['destino']}")
    with db._lock, auth.bloqueio_registrado(request, r["destino"]):
        _pode_reenviar({k: v for k, v in _ultimos(ref, fin).items() if k == "email"}, ref, fin)
        _cota_destino("email", r["destino"], fin)
        _vencer(ref, fin, "email")
        codigo = _novo_codigo(fin, "email", r["destino"], ref)
    cel = None
    if slug and envio.sms_ligado():
        with auth._no_consultorio(slug):
            cel = celular_do_psi(r["destino"])
    return {"enviado": _enviar_entrar(r["destino"], cel, codigo), "espera": ESPERA_REENVIO,
            **({"codigo": codigo} if envio.codigos_na_tela() else {})}


# ------------------------------------------------------------------ the plan
def _pix() -> dict | None:
    chave = (os.environ.get("NAVID_PIX_CHAVE") or "").strip()
    if not chave:
        return None
    return {"chave": chave, "nome": (os.environ.get("NAVID_PIX_NOME") or "Navid").strip(), "cidade": (os.environ.get("NAVID_PIX_CIDADE") or "Sao Paulo").strip()}


@router.get("/plano")
def ver_plano():
    """Where the plan stands, what was paid, and how to pay (Navid's Pix, or the team's WhatsApp)."""
    slug = auth.eu()["slug"]
    pagamentos = [dict(r) for r in central._q(
        "SELECT id, valor, meses, status, informado_em, resolvido_em, observacao FROM pagamentos WHERE slug = ? ORDER BY id DESC LIMIT 24", slug)]
    return {**central.assinatura(slug), "slug": slug, "pagamentos": pagamentos, "pix": _pix(), "meses": list(MESES),
            "suporte": re.sub(r"\D", "", os.environ.get("NAVID_SUPORTE_WHATSAPP") or "")}


@router.post("/plano/paguei")
def paguei(body: dict = Body(...)):
    """The psychologist says the Pix went out; the team confirms it in the admin area (central.resolver_pagamento)."""
    slug = auth.eu()["slug"]
    try:
        meses = int(body.get("meses") or 1)
    except (TypeError, ValueError):
        meses = 0
    if meses not in MESES:
        raise HTTPException(422, "Escolha 1, 3, 6 ou 12 meses.")
    a = central.assinatura(slug)
    if a["isento"]:
        raise HTTPException(409, "Esta clínica não paga o plano. Nada a fazer aqui.")
    if a["pagamento_informado"] or central.informar_pagamento(slug, meses, (body.get("observacao") or "").strip()) is None:
        raise HTTPException(409, "Você já avisou um pagamento. A equipe confirma em até 1 dia útil.")
    with db.tx() as c:
        db.log(c, "psi", auth.eu()["nome"], f"Avisou o pagamento do Plano Básico ({meses} {'mês' if meses == 1 else 'meses'}).")
    return ver_plano()


# ------------------------------------------------------------------ one's own devices: where the account is open, the trusted ones, the logins
def _eu_conta() -> dict:
    u = auth.eu()
    if not u or u["papel"] not in ("psi", "equipe"):
        raise HTTPException(403, "Essa área é só do psicólogo e da equipe.")
    return u


def _aparelho(agente: str) -> str:
    """'Chrome no Windows', from the browser's user agent ('' when it says nothing known)."""
    a = agente or ""
    nav = next((n for rx, n in (("Edg/", "Edge"), ("OPR/|Opera", "Opera"), ("SamsungBrowser", "Samsung Internet"), ("Firefox/|FxiOS", "Firefox"),
                                ("Chrome/|CriOS", "Chrome"), ("Safari/", "Safari")) if re.search(rx, a)), "")
    so = next((n for rx, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Macintosh|Mac OS X", "Mac"),
                               ("CrOS", "Chromebook"), ("Linux", "Linux")) if re.search(rx, a)), "")
    return f"{nav} no {so}" if nav and so else nav or so


def _token_atual(request: Request) -> str:
    ck = auth._cookie(request.cookies.get(auth.COOKIE))
    return _h(ck[1]) if ck else ""


@router.get("/conta/aparelhos")
def meus_aparelhos(request: Request):
    """Where the account is open now (each login matched to its line in central.acessos, which knows the browser and
    the network), how many devices skip the code, and the latest logins, the failed ones too."""
    u = _eu_conta()
    email, slug, atual, agora = u["email"].lower(), u["slug"], _token_atual(request), db.iso(db.now())
    acessos = [dict(r) for r in central._q("SELECT quando, slug, ok, ip, agente FROM acessos WHERE email = ? ORDER BY id DESC LIMIT 300", email)]
    livres = [a for a in reversed(acessos) if a["ok"] and a["slug"] == slug]  # the oldest first, each one opened one session

    sessoes = []
    for s in db.rows("SELECT token, criado_em FROM auth_sessions WHERE user_id = ? AND expira_em > ? ORDER BY criado_em, rowid", u["id"], agora):
        # the login that opened it: the same consultório, at that minute or the next one
        fim = db.iso(datetime.fromisoformat(s["criado_em"]) + timedelta(minutes=2))
        a = next((a for a in livres if s["criado_em"] <= a["quando"][:16] < fim), None)
        if a:
            livres.remove(a)
        sessoes.append({"id": s["token"][:16], "desde": s["criado_em"], "atual": s["token"] == atual,
                        "aparelho": _aparelho(a["agente"]) if a else "", "rede": a["ip"] if a else ""})
    sessoes = [s for s in sessoes if s["atual"]] + sorted((s for s in sessoes if not s["atual"]), key=lambda s: s["desde"], reverse=True)
    confiaveis = central._q("SELECT COUNT(*) FROM dispositivos WHERE email = ? AND expira_em > ?", email, agora)[0][0]
    entradas = [{"quando": a["quando"], "ok": bool(a["ok"]), "aparelho": _aparelho(a["agente"]), "rede": a["ip"]} for a in acessos[:10]]
    return {"sessoes": sessoes, "confiaveis": confiaveis, "este_confiavel": aparelho_confiavel(request, email), "entradas": entradas}


@router.delete("/conta/aparelhos/{sid}")
def sair_de_um(sid: str, request: Request):
    """One other device leaves the account at once (its next click asks for the login)."""
    u = _eu_conta()
    if not re.fullmatch(r"[0-9a-f]{16}", sid):
        raise HTTPException(404, "Esse aparelho já tinha saído da conta.")
    if _token_atual(request).startswith(sid):
        raise HTTPException(409, "Este é o aparelho que você está usando. Para sair dele, use Sair, no menu.")
    with db.tx() as c:
        n = c.execute("DELETE FROM auth_sessions WHERE user_id = ? AND substr(token, 1, 16) = ?", (u["id"], sid)).rowcount
    if not n:
        raise HTTPException(404, "Esse aparelho já tinha saído da conta.")
    auth.historico_entrada(request, u["id"], "saiu", "Tirou outro aparelho da conta.")
    return meus_aparelhos(request)


@router.post("/conta/aparelhos/sair-dos-outros")
def sair_dos_outros(request: Request):
    """Every other device leaves the account, in every consultório of the e-mail, and the trusted ones ask for the code
    again; this browser stays in (a lost phone, without changing the password)."""
    u = _eu_conta()
    email, atual = u["email"].lower(), _token_atual(request)
    n = 0
    for slug in central.consultorios_do_email(email):
        with auth._no_consultorio(slug), db.tx() as c:
            ids = [x[0] for x in c.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchall()]
            n += sum(c.execute("DELETE FROM auth_sessions WHERE user_id = ? AND token != ?", (i, atual)).rowcount for i in ids)
    este = request.cookies.get(COOKIE_APARELHO)
    central._w("DELETE FROM dispositivos WHERE email = ? AND token != ?", email, _h(este) if este else "")
    auth.historico_entrada(request, u["id"], "saiu", f"Tirou da conta todos os outros aparelhos ({n}).")
    return meus_aparelhos(request)
