"""The agenda as a calendar subscription (RFC 5545): a private link the psychologist adds to Google Agenda, the iPhone
or Outlook, which fetch it again on their own. Read-only: nothing comes back from those calendars.

- The link is /api/agenda/<slug>/<token>.ics and public (calendar servers carry no login). The token is 32 random
  bytes; only its sha256 is kept (meta 'calendario'), so the link is shown once, when it is made. Making a new one or
  revoking it kills the old one. A wrong token answers 404 like a missing consultório: nothing says which part failed.
- Those calendars live on Google's and Apple's servers, so a session carries nothing clinical: "Sessão", plus the
  patient's initials (the default) or first name if the psychologist chose so, and a link back to Navid (behind the
  login). Events and blocks are the psychologist's own: their title and place go, their notes never do.
- Times go in UTC (...Z) instead of a VTIMEZONE block: every calendar shows them in the viewer's zone, and a
  hand-written VTIMEZONE would go stale if Brazil brought daylight saving back, while tzdata here follows it."""

import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Body, HTTPException, Request, Response

from . import agenda, auth, central, db
from .db import iso, log

router = APIRouter(prefix="/api")

ANTES, DEPOIS = 30, 120                      # days in the feed: a month back, four months ahead
TITULOS = ("sessao", "iniciais", "nome")     # how a session is named: "Sessão", "Sessão · A. C.", "Sessão · Ana"
TOKEN = re.compile(r"[A-Za-z0-9_-]{40,64}")  # secrets.token_urlsafe(32) gives 43
NAO_ACHADO = "Não encontrado."
PARTICULAS = {"da", "das", "de", "do", "dos", "e", "di", "du", "van", "von"}


# ------------------------------------------------------------------ the link's token never reaches the logs
_MASCARA = re.compile(r"(/api/agenda/[a-z0-9-]+/)[A-Za-z0-9_-]+(?=\.ics)")


class _SemToken(logging.Filter):
    """uvicorn's access log writes every path, and this token opens the agenda: it is masked there."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(_MASCARA.sub(r"\1***", a) if isinstance(a, str) else a for a in record.args)
        return True


logging.getLogger("uvicorn.access").addFilter(_SemToken())


# ------------------------------------------------------------------ how a session is named
def iniciais(nome: str) -> str:
    """"Ana Clara Ribeiro" gives "A. R.": the first and the last name, never the middle ones nor "de", "da"."""
    partes = [p for p in re.split(r"\s+", nome or "") if p and p.lower() not in PARTICULAS and p[0].isalpha()]
    if not partes:
        return ""
    return " ".join(f"{p[0].upper()}." for p in (partes[:1] + partes[-1:] if len(partes) > 1 else partes))


def titulo_sessao(nome: str, modo: str) -> str:
    quem = ""
    if modo == "iniciais":
        quem = iniciais(nome)
    elif modo == "nome":
        quem = ((nome or "").split() or [""])[0]
    return f"Sessão · {quem}" if quem else "Sessão"


# ------------------------------------------------------------------ RFC 5545
def _texto(s: str) -> str:
    """A TEXT value (3.3.11): backslash, semicolon, comma and line breaks escaped; other control characters out."""
    s = re.sub(r"\r\n?", "\n", str(s or ""))
    s = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", s)
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _dobrar(linha: str) -> str:
    """At most 75 octets per line (3.1); the rest on lines that start with a space, never splitting a UTF-8 character."""
    partes, atual, n, limite = [], [], 0, 75
    for ch in linha:
        b = len(ch.encode())
        if n + b > limite:
            partes.append("".join(atual))
            atual, n, limite = [], 0, 74  # the leading space takes one octet
        atual.append(ch)
        n += b
    partes.append("".join(atual))
    return "\r\n ".join(partes)


def _utc(t: datetime) -> str:
    """A time of the consultório's clock (db.TZ) in UTC."""
    return t.replace(tzinfo=db.TZ).astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _segunda(d: date) -> str:
    return (d - timedelta(days=d.weekday())).isoformat()


def ics(slug: str, base: str, agora: datetime | None = None) -> str:
    """The whole calendar, from ANTES days ago to DEPOIS days ahead. Called inside the consultório's file."""
    agora = agora or db.now(seconds=True)
    de, ate = agora.date() - timedelta(days=ANTES), agora.date() + timedelta(days=DEPOIS)
    p = db.row("SELECT nome, nome_consultorio, duracao, calendario_titulo FROM profile WHERE id = 1") or {}
    modo = p.get("calendario_titulo") if p.get("calendario_titulo") in TITULOS else "iniciais"
    nome_cal = (p.get("nome_consultorio") or "").strip() or (p.get("nome") or "").strip() or "Navid"
    stamp, dominio = _utc(agora), f"{slug}.navid"
    linhas = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Navid//Agenda//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
              f"X-WR-CALNAME:{_texto(nome_cal)}", f"X-WR-TIMEZONE:{db.TZ.key}",
              "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"]

    def evento(uid: str, quando: list[str], titulo: str, url: str, descricao: str, *, status: str = "CONFIRMED", local: str = "",
               livre: bool = False) -> None:
        linhas.extend(["BEGIN:VEVENT", f"UID:{uid}@{dominio}", f"DTSTAMP:{stamp}", *quando, f"SUMMARY:{_texto(titulo)}", f"STATUS:{status}",
                       f"TRANSP:{'TRANSPARENT' if livre else 'OPAQUE'}"])
        if local:
            linhas.append(f"LOCATION:{_texto(local)}")
        linhas.extend([f"URL:{url}", f"DESCRIPTION:{_texto(descricao)}", "END:VEVENT"])

    # every session, cancelled ones flagged so the calendars take them off; the length is the session's own (the
    # profile's when it has none)
    dur = int(p.get("duracao") or 50)
    for a in db.rows("SELECT a.id, a.inicio, a.duracao, a.status, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                     "WHERE a.inicio >= ? AND a.inicio < ? ORDER BY a.inicio, a.id", de.isoformat(), (ate + timedelta(days=1)).isoformat()):
        try:
            ini = datetime.fromisoformat(a["inicio"])
        except ValueError:
            continue
        url = f"{base}/agenda?semana={_segunda(ini.date())}&sessao={a['id']}"
        evento(f"sessao-{a['id']}", [f"DTSTART:{_utc(ini)}", f"DTEND:{_utc(ini + timedelta(minutes=a['duracao'] or dur))}"],
               titulo_sessao(a["nome"], modo), url, f"Abrir no Navid: {url}", status="CANCELLED" if a["status"] == "cancelada" else "CONFIRMED")

    # the psychologist's own events, repeats expanded the way the agenda shows them (exceptions, months without the day)
    for o in agenda.ocorrencias(de, ate):
        url = f"{base}/agenda?semana={_segunda(date.fromisoformat(o['data']))}"
        if o["dia_todo"]:
            quando = [f"DTSTART;VALUE=DATE:{o['inicio'].replace('-', '')}",
                      f"DTEND;VALUE=DATE:{(date.fromisoformat(o['fim']) + timedelta(days=1)).strftime('%Y%m%d')}"]
        else:
            ini, fim = agenda.limites(o)
            quando = [f"DTSTART:{_utc(ini)}", f"DTEND:{_utc(fim)}"]
        evento(f"evento-{o['id']}-{o['data'].replace('-', '')}", quando, o["titulo"], url, f"Na agenda do Navid: {url}",
               local=o.get("local") or "", livre=not o["bloqueia"])

    for b in db.rows("SELECT id, inicio, fim, motivo FROM blocks WHERE fim > ? AND inicio < ? ORDER BY inicio, id",
                     de.isoformat(), (ate + timedelta(days=1)).isoformat()):
        try:
            ini, fim = datetime.fromisoformat(b["inicio"]), datetime.fromisoformat(b["fim"])
        except ValueError:
            continue
        url = f"{base}/agenda?semana={_segunda(ini.date())}"
        evento(f"bloqueio-{b['id']}", [f"DTSTART:{_utc(ini)}", f"DTEND:{_utc(fim)}"], b["motivo"] or "Bloqueado", url, f"Na agenda do Navid: {url}")

    linhas.append("END:VCALENDAR")
    return "".join(_dobrar(l) + "\r\n" for l in linhas)


# ------------------------------------------------------------------ the link
def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _salvo() -> dict:
    s = db.loads(db.value("SELECT valor FROM meta WHERE chave = 'calendario'"), {})
    return s if isinstance(s, dict) else {}


def _estado() -> dict:
    s = _salvo()
    modo = db.value("SELECT calendario_titulo FROM profile WHERE id = 1")
    return {"ativo": bool(s.get("hash")), "criado_em": s.get("criado_em"), "titulo": modo if modo in TITULOS else "iniciais"}


def _base(request: Request) -> str:
    return f"{'https' if auth._https(request) else request.url.scheme}://{request.headers.get('host') or request.url.netloc}"


@router.get("/calendario")
def ver():
    return _estado()


@router.post("/calendario")
def criar():
    """A new private link; the one before stops working at once. The token is in this answer and nowhere else."""
    token = secrets.token_urlsafe(32)
    novo = not _salvo().get("hash")
    with db.tx() as c:
        c.execute("INSERT INTO meta (chave, valor) VALUES ('calendario', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
                  (json.dumps({"hash": _hash(token), "criado_em": iso(db.now())}),))
        log(c, "psi", agenda._me(), "Criou o link da agenda para o Google Agenda e o celular." if novo
            else "Gerou um link novo da agenda para o Google Agenda e o celular. O anterior parou de funcionar.")
    return {**_estado(), "caminho": f"/api/agenda/{auth.slug_atual()}/{token}.ics"}


@router.delete("/calendario")
def revogar():
    with db.tx() as c:
        if c.execute("DELETE FROM meta WHERE chave = 'calendario'").rowcount:
            log(c, "psi", agenda._me(), "Desligou o link da agenda para o Google Agenda e o celular.")
    return _estado()


@router.put("/calendario")
def preferir(body: dict = Body(...)):
    modo = body.get("titulo")
    if modo not in TITULOS:
        raise HTTPException(422, "Escolha como a sessão aparece: só Sessão, com as iniciais ou com o primeiro nome.")
    with db.tx() as c:
        c.execute("UPDATE profile SET calendario_titulo = ? WHERE id = 1", (modo,))
    return _estado()


@router.api_route("/agenda/{slug}/{token}.ics", methods=["GET", "HEAD"])
def feed(slug: str, token: str, request: Request):
    """Public (auth.PUBLICO): the calendar servers fetch it without a login. The token is the only key."""
    arq = central.caminho(slug)
    if not arq or not TOKEN.fullmatch(token):
        raise HTTPException(404, NAO_ACHADO)
    with db.usar(arq):
        h = _salvo().get("hash") or ""
        if not h or not hmac.compare_digest(h, _hash(token)):
            raise HTTPException(404, NAO_ACHADO)
        corpo = ics(central.canonico(slug) or slug, _base(request))
    return Response(corpo, media_type="text/calendar; charset=utf-8",
                    headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Content-Disposition": 'inline; filename="agenda.ics"'})
