"""Sending the verification codes, the account notices and the consultórios' receipts (logic.emails_da_fila): e-mail by
SMTP (the standard library) and SMS by Twilio's REST API (urllib).

- E-mail: NAVID_SMTP_HOST, NAVID_SMTP_PORT (587 with STARTTLS, 465 with SSL), NAVID_SMTP_USER, NAVID_SMTP_PASS and
  NAVID_SMTP_FROM.
- SMS: NAVID_TWILIO_SID, NAVID_TWILIO_TOKEN and NAVID_TWILIO_FROM (a number like +5511..., or a Messaging Service, MG...).
- Without them, the message goes to the server's log and the call answers False: on one's own computer the code is read
  there. NAVID_CODIGOS_NA_TELA=1 (a test server only) also shows the codes on the screen.
- NAVID_2FA=0 turns the codes off (development and the older tests). NAVID_SMS=0 turns only the SMS off (a pilot without
  Twilio): the e-mail carries every code. Every variable is read at call time, so a test can change it with monkeypatch.
- On Fly (FLY_APP_NAME) a code never goes to the log, even with no e-mail service set up: logs are read by more people
  and kept longer than a code lives."""

import base64
import html as _html
import json
import os
import re
import smtplib
import ssl
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

TIMEOUT = 8  # seconds: a slow mail server must not hold the sign-up for long


def _env(k: str) -> str:
    return (os.environ.get(k) or "").strip()


def dois_fatores() -> bool:
    """The e-mail and phone codes, on unless NAVID_2FA=0."""
    return _env("NAVID_2FA") != "0"


def sms_ligado() -> bool:
    """Codes by SMS too, unless NAVID_SMS=0. On the server only with Twilio set up: the sign-up never promises an SMS
    that can't go out (on one's own computer the code shows in the log)."""
    return _env("NAVID_SMS") != "0" and (bool(_env("NAVID_TWILIO_SID")) or not _env("FLY_APP_NAME"))


def email_ligado() -> bool:
    """E-mails go out: on the server only with SMTP set up (on one's own computer the code shows in the log)."""
    return bool(_env("NAVID_SMTP_HOST")) or not _env("FLY_APP_NAME")


def codigos_na_tela() -> bool:
    return _env("NAVID_CODIGOS_NA_TELA") == "1"


def status() -> dict:
    return {"email": bool(_env("NAVID_SMTP_HOST")),
            "sms": bool(_env("NAVID_TWILIO_SID") and _env("NAVID_TWILIO_TOKEN") and _env("NAVID_TWILIO_FROM"))}


# ------------------------------------------------------------------ what the screens show of where the code went
def mascara_email(email: str) -> str:
    """rafael@exemplo.com.br -> r***@exemplo.com.br"""
    nome, _, dom = (email or "").partition("@")
    return f"{nome[:1]}***@{dom}" if dom else "***"


def mascara_celular(celular: str) -> str:
    """11987654321 -> (11) *****-4321"""
    d = re.sub(r"\D", "", celular or "")
    return f"({d[:2]}) *****-{d[-4:]}" if len(d) >= 10 else "***"


# ------------------------------------------------------------------ sending
def _log(canal: str, para: str, texto: str, motivo: str = "") -> None:
    """The server's log, when a message didn't go out. With no e-mail or SMS service set up (one's own computer, a test
    server) the code itself, so whoever runs it can pass it on. When a service is set up and the sending failed,
    only why: a valid code in the production logs would be a second factor anyone reading them could use."""
    if motivo or _env("FLY_APP_NAME"):
        print(f"[código] {canal} para {para} não saiu ({motivo or 'serviço não configurado'})")
        return
    m = re.search(r"\b\d{6}\b", texto)
    print(f"[código] {canal} para {para}: {m.group(0) if m else ' '.join(texto.split())}")


def email(destino: str, assunto: str, texto: str, html: str | None = None, de: str = "Navid", responder: str = "") -> bool:
    """texto: what every mail app shows; html: the same message laid out, for the apps that read it (mensagem).
    de: the name the inbox shows (a consultório's receipt carries its own); responder: where a reply goes."""
    if not status()["email"]:
        _log("e-mail", mascara_email(destino), texto)
        return False
    porta = int(_env("NAVID_SMTP_PORT") or 587)
    remetente = _env("NAVID_SMTP_FROM") or _env("NAVID_SMTP_USER")
    msg = EmailMessage()
    msg["Subject"] = assunto
    msg["From"] = remetente if "<" in remetente else formataddr((de, remetente))
    msg["To"] = destino
    if "@" in responder:
        msg["Reply-To"] = responder
    msg["Message-ID"] = make_msgid(domain=remetente.rpartition("@")[2].strip("> ") or None)
    msg.set_content(texto)
    if html:
        msg.add_alternative(html, subtype="html")
    try:
        ctx = ssl.create_default_context()
        if porta == 465:
            s = smtplib.SMTP_SSL(_env("NAVID_SMTP_HOST"), porta, timeout=TIMEOUT, context=ctx)
        else:
            s = smtplib.SMTP(_env("NAVID_SMTP_HOST"), porta, timeout=TIMEOUT)
        with s:
            if porta != 465:
                s.starttls(context=ctx)
            if _env("NAVID_SMTP_USER"):
                s.login(_env("NAVID_SMTP_USER"), _env("NAVID_SMTP_PASS"))
            s.send_message(msg)
        return True
    except (OSError, smtplib.SMTPException) as e:
        # the team can still read the code here and help whoever is waiting for it
        _log("e-mail", mascara_email(destino), texto, repr(e))
        return False


# ------------------------------------------------------------------ the account e-mails, laid out
RODAPE = "A equipe do Navid nunca pede a sua senha nem os seus códigos."


ASSINATURA = "Navid · Medicina do Trabalho"


def html_conta(titulo: str, paragrafos: list[str], codigo: str | None = None) -> str:
    """One account e-mail as a small page: Navid's signature on a petrol band, the title, the code in large type in its
    own box when there is one, the paragraphs. Tables and inline styles only, no images, no SVG: mail apps strip the rest.
    The colours are the brand's (petrol #0E2A30 / #0E6B80, the amber light #F5B301 only as the small mark)."""
    e = _html.escape
    fonte = "Arial, Helvetica, sans-serif"
    bloco = (f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px"><tr>'
             f'<td style="padding:12px 20px;background:#F1F3F2;border:1px solid #D3DAD8;border-radius:8px;'
             f'font:700 30px/1.1 {fonte};letter-spacing:8px;color:#0E2A30">{e(codigo)}</td></tr></table>'
             if codigo else "")
    corpo = "".join(f'<p style="margin:0 0 14px">{e(p)}</p>' for p in paragrafos)
    return (f'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="color-scheme" content="light">'
            f'<title>{e(titulo)}</title></head><body style="margin:0;padding:24px 12px;background:#F1F3F2">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">'
            f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FCFDFC;'
            f'border:1px solid #D3DAD8;border-radius:10px;border-collapse:separate;overflow:hidden">'
            f'<tr><td style="padding:16px 28px;background:#0E2A30;border-radius:10px 10px 0 0">'
            f'<table role="presentation" cellpadding="0" cellspacing="0"><tr>'
            f'<td style="font:700 22px/1 {fonte};letter-spacing:-0.5px;color:#FFFFFF">navid</td>'
            f'<td style="padding:0 0 0 7px;vertical-align:top"><table role="presentation" cellpadding="0" cellspacing="0"><tr>'
            f'<td width="8" height="8" style="width:8px;height:8px;background:#F5B301;border-radius:4px;font-size:0;line-height:0">&nbsp;</td>'
            f'</tr></table></td>'
            f'<td style="padding:0 0 0 12px;font:600 11px/1 {fonte};letter-spacing:1.5px;text-transform:uppercase;color:#A9C4C9">'
            f'Medicina do Trabalho</td></tr></table></td></tr>'
            f'<tr><td style="padding:26px 28px 10px;font:15px/1.55 {fonte};color:#15262A">'
            f'<h1 style="margin:0 0 14px;font:700 20px/1.3 {fonte};color:#0E2A30">{e(titulo)}</h1>{bloco}{corpo}</td></tr>'
            f'<tr><td style="padding:14px 28px 22px;border-top:1px solid #E3E8E6;font:12px/1.5 {fonte};color:#55625F">'
            f'<span style="color:#0E6B80;font-weight:700">{e(ASSINATURA)}</span><br>{e(RODAPE)}</td></tr>'
            f'</table></td></tr></table></body></html>')


def mensagem(destino: str, assunto: str, titulo: str, paragrafos: list[str], codigo: str | None = None) -> bool:
    """An account e-mail (a code, a password changed, an alert): the text and the laid-out version together."""
    texto = "\n\n".join([titulo] + ([f"Código: {codigo}"] if codigo else []) + paragrafos + [f"{ASSINATURA}. {RODAPE}"])
    return email(destino, assunto, texto, html_conta(titulo, paragrafos, codigo))


def sms(celular: str, texto: str) -> bool:
    """celular: Brazilian, with the area code (11987654321); +55 goes in front."""
    d = re.sub(r"\D", "", celular or "")
    if not status()["sms"]:
        _log("SMS", mascara_celular(d), texto)
        return False
    sid, de = _env("NAVID_TWILIO_SID"), _env("NAVID_TWILIO_FROM")
    campos = {"To": "+" + (d if d.startswith("55") and len(d) > 11 else "55" + d), "Body": texto}
    campos["MessagingServiceSid" if de.startswith("MG") else "From"] = de
    req = urllib.request.Request(
        f"https://api.twilio.com/2010-04-01/Accounts/{urllib.parse.quote(sid)}/Messages.json",
        data=urllib.parse.urlencode(campos).encode(), method="POST",
        headers={"Authorization": "Basic " + base64.b64encode(f"{sid}:{_env('NAVID_TWILIO_TOKEN')}".encode()).decode(),
                 "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return 200 <= r.status < 300
    except urllib.error.HTTPError as e:
        try:
            motivo = json.loads(e.read() or b"{}").get("message") or e.reason
        except ValueError:
            motivo = e.reason
        _log("SMS", mascara_celular(d), texto, f"Twilio {e.code}: {motivo}")
    except OSError as e:
        _log("SMS", mascara_celular(d), texto, repr(e))
    return False


# ------------------------------------------------------------------ notices: something changed in the account
SE_NAO_FOI = "Se não foi você, crie uma senha nova agora em \"Esqueci a senha\", na tela de entrada do Navid."
AVISOS = {
    "senha": ("A senha da sua conta no Navid foi trocada", "A sua senha foi trocada",
              ["A senha da sua conta no Navid acabou de ser trocada, de dentro da conta. Os outros aparelhos em que ela "
               "estava aberta saíram e entram de novo com a senha nova."]),
    "senha_codigo": ("A senha da sua conta no Navid foi trocada", "A sua senha foi trocada",
                     ["A senha da sua conta no Navid acabou de ser trocada com um código de \"Esqueci a senha\". "
                      "Todos os aparelhos saíram da conta e entram de novo com a senha nova."]),
    "app_ligado": ("Aplicativo autenticador ligado na sua conta do Navid", "O aplicativo autenticador foi ligado",
                   ["Ao entrar de um aparelho novo, o Navid passa a pedir o código que aparece no aplicativo.",
                    "Guarde os códigos de recuperação em um lugar seguro: eles abrem a conta se você perder o celular."]),
    "app_desligado": ("Aplicativo autenticador desligado na sua conta do Navid", "O aplicativo autenticador foi desligado",
                      ["Ao entrar de um aparelho novo, o Navid não pede mais o código do aplicativo."]),
}
_avisos = ThreadPoolExecutor(max_workers=2, thread_name_prefix="aviso")


def aviso_conta(destino: str, tipo: str) -> None:
    """So that a change the account's owner didn't make doesn't go unseen. In the background: a slow mail server never
    holds the screen, and a notice that didn't go out never undoes the change."""
    assunto, titulo, paragrafos = AVISOS[tipo]
    _avisos.submit(mensagem, destino, assunto, titulo, paragrafos + [SE_NAO_FOI])
