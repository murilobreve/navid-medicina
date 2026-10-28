"""The agenda beyond sessions: personal events, the money's due dates, requests from the site, and suggestions to
place a new patient (or move one) without any AI: plain scoring over the free time.

- Mapa: everything that holds time between two days (sessions, blocks, events that hold the time, the slot held for a
  request from the site). The free lists, the conflict check and the scoring all read the same one.
- melhores_horarios: each free start gets points and the reasons in plain words.
- remanejamentos: someone needs a fixed time and none is free within what they can; which patient could move.
- sugestoes: what could be better in the agenda, each with what to do about it."""

import hashlib
import json
import re
import threading
import time as _relogio
from collections import Counter
from datetime import date, datetime, time, timedelta
from functools import lru_cache

from fastapi import APIRouter, Body, HTTPException

from . import db, financeiro, logic
from .db import iso, log

router = APIRouter(prefix="/api")

VIVAS = ("agendada", "confirmada", "realizada")          # a session in these holds its time
FUTURAS = ("agendada", "confirmada")
PASSOS = {"semanal": 7, "quinzenal": 14, "mensal": 28}    # the same steps as the sessions' "repetir" (main.FREQUENCIAS)
RESERVA_HORAS = 72                                       # a time asked for on the site is held this long without an answer
PREF_PADRAO = {"max_dia": 8, "pausa_horas": 4, "feriados": True, "ocorrencias": 6}
TIPOS_EVENTO = {"pessoal": "Pessoal", "consultorio": "Da clínica", "lembrete": "Lembrete"}
REPETE = {"": "Não repete", "semanal": "Toda semana", "quinzenal": "A cada 15 dias", "mensal": "Todo mês"}
DIAS = logic.DIAS
DIAS_PLURAL = ["segundas", "terças", "quartas", "quintas", "sextas", "sábados", "domingos"]
UM_DIA = timedelta(days=1)


# ------------------------------------------------------------------ words
def hora_txt(t: datetime | time | str) -> str:
    """14h, 14h30."""
    if isinstance(t, str):
        t = datetime.fromisoformat(t) if len(t) > 5 else datetime.strptime(t, "%H:%M")
    return f"{t.hour}h" + (f"{t.minute:02d}" if t.minute else "")


def ddmm(d: date | datetime | str) -> str:
    s = d if isinstance(d, str) else d.isoformat()
    return f"{s[8:10]}/{s[5:7]}"


def quando(t: datetime | str) -> str:
    """terça, 20/10 às 14h: a fixed date, never "amanhã" (the text may be read later)."""
    t = datetime.fromisoformat(t) if isinstance(t, str) else t
    return f"{DIAS[t.weekday()]}, {ddmm(t)} às {hora_txt(t)}"


def fixo_txt(dia: int, hora: str) -> str:
    """terças às 14h."""
    return f"{DIAS_PLURAL[dia]} às {hora_txt(hora)}"


def art(artigo: str, fixo: str) -> str:
    """"das terças às 14h", "dos sábados às 14h": the article before a fixed time (fixo_txt) agrees with its weekday."""
    if fixo.startswith(("sábados", "domingos")):
        artigo = {"das": "dos", "as": "os", "nas": "nos", "às": "aos"}.get(artigo, artigo)
    return f"{artigo} {fixo}"


def _horas(td: timedelta) -> str:
    """5 horas, 4h50."""
    m = round(td.total_seconds() / 60)
    h, r = divmod(m, 60)
    return f"{h}h{r:02d}" if r else f"{h} {'hora' if h == 1 else 'horas'}"


def primeiro(nome: str) -> str:
    return logic.primeiro_nome(nome or "")


# ------------------------------------------------------------------ national holidays
def _pascoa(ano: int) -> date:
    """Easter Sunday (the anonymous Gregorian computus)."""
    a, (b, c) = ano % 19, divmod(ano, 100)
    d, e = divmod(b, 4)
    g = (b - (b + 8) // 25 + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l_ = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l_) // 451
    mes, dia = divmod(h + l_ - 7 * m + 114, 31)
    return date(ano, mes, dia + 1)


@lru_cache(maxsize=32)
def _feriados_ano(ano: int) -> dict[date, str]:
    p = _pascoa(ano)
    return {date(ano, 1, 1): "Confraternização Universal", p - timedelta(days=48): "Carnaval", p - timedelta(days=47): "Carnaval",
            p - timedelta(days=2): "Sexta-feira Santa", date(ano, 4, 21): "Tiradentes", date(ano, 5, 1): "Dia do Trabalho",
            p + timedelta(days=60): "Corpus Christi", date(ano, 9, 7): "Independência do Brasil", date(ano, 10, 12): "Nossa Senhora Aparecida",
            date(ano, 11, 2): "Finados", date(ano, 11, 15): "Proclamação da República", date(ano, 11, 20): "Dia da Consciência Negra",
            date(ano, 12, 25): "Natal"}


def feriado(d: date) -> str | None:
    """The national holiday on that day (Carnaval and Corpus Christi count: most practices close), or None."""
    return _feriados_ano(d.year).get(d)


def feriados(de: date, ate: date) -> list[tuple[date, str]]:
    out = []
    for ano in range(de.year, ate.year + 1):
        out += [(d, n) for d, n in _feriados_ano(ano).items() if de <= d <= ate]
    return sorted(out)


# ------------------------------------------------------------------ the psychologist's choices
def preferencias() -> dict:
    p = db.loads(db.value("SELECT agenda_pref FROM profile WHERE id = 1"), {})
    p = p if isinstance(p, dict) else {}
    return {**PREF_PADRAO, **{k: v for k, v in p.items() if k in PREF_PADRAO}}


def _hm(s, padrao: time | None) -> time | None:
    try:
        h, m = str(s).split(":")[:2]
        return time(int(h), int(m))
    except (ValueError, TypeError):
        return padrao


class Expediente:
    """The working hours: which weekdays, from when to when the last session ends, lunch, and the grid of starts."""

    def __init__(self):
        p = db.row("SELECT horarios, duracao, antecedencia_agendamento FROM profile WHERE id = 1") or {}
        h = db.loads(p.get("horarios"), {}) or {}
        h = h if isinstance(h, dict) else {}
        self.dias = {int(d) for d in (h.get("dias") or []) if str(d).isdigit() and 0 <= int(d) <= 6}
        self.inicio = _hm(h.get("inicio"), time(8))
        self.fim = _hm(h.get("fim"), time(20))
        iv = h.get("intervalo") or []
        alm = (_hm(iv[0], None), _hm(iv[1], None)) if isinstance(iv, list) and len(iv) == 2 else None
        self.almoco = alm if alm and None not in alm and alm[0] < alm[1] else None
        self.dur = int(p.get("duracao") or 50)
        self.passo = logic.passo_agenda(self.dur)
        self.antecedencia = max(2, int(p.get("antecedencia_agendamento") or 24))

    def no_almoco(self, t: datetime, dur: int | None = None) -> bool:
        if not self.almoco:
            return False
        a0, a1 = datetime.combine(t.date(), self.almoco[0]), datetime.combine(t.date(), self.almoco[1])
        return t < a1 and a0 < t + timedelta(minutes=dur or self.dur)

    def inicios(self, d: date) -> list[datetime]:
        """Every start of the grid on a working day, lunch left out."""
        if d.weekday() not in self.dias:
            return []
        t, fim = datetime.combine(d, self.inicio), datetime.combine(d, self.fim)
        out = []
        while t + timedelta(minutes=self.dur) <= fim:
            if not self.no_almoco(t):
                out.append(t)
            t += timedelta(minutes=self.passo)
        return out

    def capacidade(self, d: date) -> float:
        """Working hours of the day, in hours, without lunch."""
        if d.weekday() not in self.dias:
            return 0.0
        h = (datetime.combine(d, self.fim) - datetime.combine(d, self.inicio)).total_seconds() / 3600
        if self.almoco:
            h -= (datetime.combine(d, self.almoco[1]) - datetime.combine(d, self.almoco[0])).total_seconds() / 3600
        return max(0.0, h)


# ------------------------------------------------------------------ what holds time
class Item:
    """One thing on the agenda: a session, a block, an event that holds the time or a slot held for a request."""
    __slots__ = ("ini", "fim", "tipo", "ref", "patient_id", "nome", "forte", "status", "frequencia")

    def __init__(self, ini, fim, tipo, ref=None, patient_id=None, nome="", forte=True, status="", frequencia=""):
        self.ini, self.fim, self.tipo, self.ref = ini, fim, tipo, ref
        self.patient_id, self.nome, self.forte, self.status, self.frequencia = patient_id, nome, forte, status, frequencia


def reserva_ate(w: dict) -> datetime:
    """A request's slot is held for 72 hours after it arrived, or after the psychologist last answered it, and never past
    the time asked for (a hold that outlasts the session's start means nothing)."""
    base = max(w.get("criado_em") or "", w.get("contatado_em") or "")
    ate = datetime.fromisoformat(base) + timedelta(hours=RESERVA_HORAS)
    return min(ate, datetime.fromisoformat(w["horario"])) if w.get("horario") else ate


def reservas(agora: datetime | None = None) -> list[dict]:
    """The slots held right now for requests from the site: the time still ahead and the hold not expired."""
    agora = agora or db.now()
    out = []
    for w in db.rows("SELECT id, nome, telefone, horario, criado_em, contatado_em, tipo, frequencia, patient_id FROM waitlist "
                     "WHERE horario IS NOT NULL AND horario > ?", iso(agora)):
        try:
            ate = reserva_ate(w)
        except ValueError:
            continue
        if ate > agora:
            out.append({**w, "reserva_ate": iso(ate)})
    return out


def horizonte(n_oc: int, inicio_dias: int = 28) -> int:
    """Days a map must cover to check `n_oc` repeats at the longest step (every 4 weeks) of a time starting in the next
    `inicio_dias`: past the map's end nothing is found, and a taken date would read as free."""
    return max(26 * 7, inicio_dias + PASSOS["mensal"] * int(n_oc) + 7)


class Mapa:
    """Everything that holds time between two days, read once. Sessions and blocks are firm; an event that holds the
    time and a held request can be overridden by the psychologist (never by a patient or the site)."""

    def __init__(self, de: date, ate: date, agora: datetime | None = None):
        self.agora = agora or db.now()
        self.de, self.ate = de, ate
        self.exp = Expediente()
        self.pref = preferencias()
        self.por_dia: dict[date, list[Item]] = {}
        self.sessoes: list[Item] = []
        for a in db.rows("SELECT a.id, a.patient_id, a.inicio, a.duracao, a.status, a.encerrada_em, p.nome, p.frequencia FROM appointments a "
                         "JOIN patients p ON p.id = a.patient_id WHERE a.status IN ('agendada', 'confirmada', 'realizada') "
                         "AND a.inicio >= ? AND a.inicio < ? ORDER BY a.inicio", (de - UM_DIA).isoformat(), (ate + UM_DIA * 2).isoformat()):
            ini = datetime.fromisoformat(a["inicio"])
            fim = ini + timedelta(minutes=a["duracao"] or self.exp.dur)
            if a["status"] == "realizada" and a["encerrada_em"]:
                # ended before its time (even a minute in, or before its booked hour): the rest of it is free, for a
                # next session right away
                enc = datetime.fromisoformat(a["encerrada_em"]).replace(second=0)
                if enc < fim:
                    fim = max(enc, ini)
            it = Item(ini, fim, "sessao", a["id"], a["patient_id"], a["nome"], True, a["status"], a["frequencia"])
            self.sessoes.append(it)
            self._guardar(it)
        for b in db.rows("SELECT id, inicio, fim, motivo FROM blocks WHERE fim >= ? AND inicio < ?", de.isoformat(), (ate + UM_DIA * 2).isoformat()):
            try:
                self._guardar(Item(datetime.fromisoformat(b["inicio"]), datetime.fromisoformat(b["fim"]), "bloqueio", b["id"], nome=b["motivo"] or ""))
            except ValueError:
                continue
        for o in ocorrencias(de - UM_DIA, ate + UM_DIA):
            if o["bloqueia"]:
                ini, fim = limites(o)
                self._guardar(Item(ini, fim, "evento", o["id"], nome=o["titulo"], forte=False, status=o["tipo"]))
        for r in reservas(self.agora):
            ini = datetime.fromisoformat(r["horario"])
            if de - UM_DIA <= ini.date() <= ate + UM_DIA:
                self._guardar(Item(ini, ini + timedelta(minutes=self.exp.dur), "pedido", r["id"], r.get("patient_id"), r["nome"], forte=False))

    def _guardar(self, it: Item) -> None:
        d = max(it.ini.date(), self.de - UM_DIA)
        ultimo = min((it.fim - timedelta(minutes=1)).date(), self.ate + UM_DIA)
        while d <= ultimo:
            self.por_dia.setdefault(d, []).append(it)
            d += UM_DIA

    def sobre(self, ini: datetime, fim: datetime, ignorar=frozenset(), ignorar_pedido: int | None = None, tipos=None) -> list[Item]:
        """What overlaps [ini, fim). `ignorar`: session ids that don't count (the one being moved, a series leaving)."""
        out, vistos = [], set()
        d = ini.date()
        while d <= (fim - timedelta(minutes=1)).date():
            for it in self.por_dia.get(d, ()):
                if id(it) in vistos:
                    continue
                vistos.add(id(it))
                if not (it.ini < fim and ini < it.fim):
                    continue
                if it.tipo == "sessao" and it.ref in ignorar:
                    continue
                if it.tipo == "pedido" and it.ref == ignorar_pedido:
                    continue
                if tipos and it.tipo not in tipos:
                    continue
                out.append(it)
            d += UM_DIA
        return out

    def livre(self, t: datetime, dur: int | None = None, **kw) -> bool:
        return not self.sobre(t, t + timedelta(minutes=dur or self.exp.dur), **kw)

    def sessoes_do_dia(self, d: date, ignorar=frozenset()) -> list[Item]:
        return sorted((s for s in self.por_dia.get(d, ()) if s.tipo == "sessao" and s.ini.date() == d and s.ref not in ignorar),
                      key=lambda s: s.ini)

    def serie_livre(self, t: datetime, passo: int, n: int, dur: int | None = None, **kw) -> tuple[bool, list[tuple[date, str]]]:
        """Free at t and at the next n-1 repeats. A repeat on a holiday doesn't count against it (that one is skipped
        when the series is booked); the holidays are returned to be mentioned."""
        fer = []
        for k in range(n):
            o = t + timedelta(days=passo * k)
            nome = feriado(o.date()) if self.pref["feriados"] else None
            if nome and k:
                fer.append((o.date(), nome))
                continue
            if not self.livre(o, dur, **kw):
                return False, fer
        return True, fer


def _livres_no_mapa(m: Mapa, agora: datetime, dias: int, minimo_horas: float, feriados_fora: bool, dur: int | None = None,
                    **kw) -> list[datetime]:
    """`dur`: a session longer (or shorter) than the usual one: it must fit whole, before the end of the day and the lunch."""
    cedo = agora + timedelta(hours=minimo_horas)
    out = []
    for i in range(dias + 1):
        d = agora.date() + timedelta(days=i)
        if feriados_fora and feriado(d):
            continue
        fim_dia = datetime.combine(d, m.exp.fim)
        out += [t for t in m.exp.inicios(d) if t >= cedo and m.livre(t, dur, **kw)
                and (not dur or (t + timedelta(minutes=dur) <= fim_dia and not m.exp.no_almoco(t, dur)))]
    return out


def livres(dias: int = 14, minimo_horas: float = 0, ignorar: int | None = None, de: datetime | None = None,
           feriados: bool = False, ignorar_pedido: int | None = None, dur: int | None = None) -> list[str]:
    """Every free start in the working hours of the next days (logic.horarios_livres): no session, no block, no event
    that holds the time, no slot held for a request, not at lunch, not sooner than `minimo_horas`. `feriados`: leave
    the holidays out when the psychologist chose so (the public page and the patients). `dur`: the length of the
    session being moved, when it isn't the usual one (a patient moving a 90-minute session)."""
    agora = de or db.now()
    m = Mapa(agora.date(), agora.date() + timedelta(days=dias), agora)
    ts = _livres_no_mapa(m, agora, dias, minimo_horas, feriados and m.pref["feriados"], dur=dur,
                         ignorar={ignorar} if ignorar else frozenset(), ignorar_pedido=ignorar_pedido)
    return [iso(t) for t in ts]


def livres_recorrentes(dias: int = 14, minimo_horas: float = 0, frequencia: str = "semanal", ocorrencias_n: int | None = None,
                       feriados: bool = True) -> list[str]:
    """The free starts of the next days that stay free at the next repeats too: a fixed time someone can keep."""
    agora = db.now()
    passo = PASSOS.get(frequencia, 7)
    n = max(2, int(ocorrencias_n or preferencias()["ocorrencias"]))
    m = Mapa(agora.date(), agora.date() + timedelta(days=dias + passo * n), agora)
    ts = _livres_no_mapa(m, agora, dias, minimo_horas, feriados and m.pref["feriados"])
    return [iso(t) for t in ts if m.serie_livre(t, passo, n)[0]]


def conflito(inicio: datetime, dur: int, ignorar: int | None = None, ignorar_pedido: int | None = None,
             forcar: bool = False, forcar_firme: bool = False) -> tuple[str, bool] | None:
    """The reason a session can't go at `inicio`, and whether it is firm (another session, a block) or something the
    psychologist may book over anyway (an event that holds the time, a slot held for a request): `forcar` books over it.
    `forcar_firme`: the psychologist saw the warning and books over everything, another session and a block too (the
    agenda only warns: two sessions at the same time are their call)."""
    if forcar_firme:
        return None
    m = Mapa(inicio.date(), (inicio + timedelta(minutes=dur)).date())
    achados = m.sobre(inicio, inicio + timedelta(minutes=dur), ignorar={ignorar} if ignorar else frozenset(), ignorar_pedido=ignorar_pedido)
    for it in achados:
        if it.tipo == "sessao":
            return f"Já existe a sessão de {it.nome} às {it.ini.strftime('%H:%M')} nesse horário.", True
    for it in achados:
        if it.tipo == "bloqueio":
            return f"O horário está bloqueado ({it.nome or 'bloqueio'}).", True
    if forcar:
        return None
    for it in achados:
        if it.tipo == "evento":
            return f"Nesse horário você tem {it.nome} ({TIPOS_EVENTO.get(it.status, 'evento').lower()}). Para marcar mesmo assim, confirme.", False
    for it in achados:
        if it.tipo == "pedido":
            return f"Esse horário está reservado para o pedido de {it.nome}, pela sua página. Para marcar mesmo assim, confirme.", False
    return None


# ------------------------------------------------------------------ availability
_DIA_RX = r"\b(segunda|seg|ter[çc]a|ter|quarta|qua|quinta|qui|sexta|sex|s[áa]bado|s[áa]b|domingo|dom)(?:s|-feiras?)?\b"
_HORA_RX = r"(\d{1,2})(?:\s?h(?:\s?\d{2})?|:\d{2})?"
# "ter" and "dom" are also words ("para não ter que sair", "o dom"): they read as days only beside another day, in a
# list ("ter e quinta", "seg, ter", "ter-sex") or next to another short one ("ter qui", "ter a qui")
_DIA_AMBIGUO = {"ter", "dom"}
_LISTA_RX = r"\.?\s*(?:[-/]|,?\s*(?:e|ou)\b|,)\s*"
_JUNTO_RX = r"\.?\s*(?:(?:a|à|ao|até)\b)?\s*"
# the period written right after a stretch of hours: "das 8 às 10 da noite"
_PERIODO_RX = r"(?:,? (?:da|de|à|a|na|pela) (noite|tarde|manh[ãa]))?"


def _sem_falsos_dias(s: str) -> str:
    """The text with the "ter" (the verb) and "dom" that are not days blanked out: a loose one, with no day next to
    it. "ter a quinta" and "ter quinta" are "to have Thursday": only a short day joins it without a comma or "e"."""
    ms = list(re.finditer(_DIA_RX, s))
    fora = []
    for i, m in enumerate(ms):
        if m.group(1) not in _DIA_AMBIGUO:
            continue
        vizinhos = [(ms[i - 1], s[ms[i - 1].end():m.start()])] if i else []
        vizinhos += [(ms[i + 1], s[m.end():ms[i + 1].start()])] if i + 1 < len(ms) else []
        if not any(re.fullmatch(_LISTA_RX, entre) or (re.fullmatch(_JUNTO_RX, entre) and len(v.group(1)) == 3) for v, entre in vizinhos):
            fora.append(m)
    for m in reversed(fora):
        s = s[:m.start()] + "_" * (m.end() - m.start()) + s[m.end():]
    return s


def _dia_txt(tok: str) -> int:
    for pre, d in (("seg", 0), ("ter", 1), ("qua", 2), ("qui", 3), ("sex", 4), ("sáb", 5), ("sab", 5), ("dom", 6)):
        if tok.startswith(pre):
            return d
    return 0


def ler_preferencia(texto: str) -> dict[int, set[int]] | None:
    """What someone wrote ("terça ou quinta, à noite", "de segunda a sexta, das 18h às 21h", "depois das 18h") as
    weekdays and starting hours. A stretch of days counts every day in it; a stretch of hours, every hour a session can
    start in it ("das 18h às 21h": 18, 19 and 20). None when nothing in it reads as a day or a time: then it says
    nothing about availability."""
    s = _sem_falsos_dias(re.sub(r"\s+", " ", (texto or "").lower()))
    if not s.strip():
        return None
    dias: set[int] = set()
    # "segunda a sexta", "de terça até quinta", "seg-sex" (also round the week: "sexta a segunda")
    for m in re.finditer(_DIA_RX + r"\s*(?:a|à|ao|até|-)\s*" + _DIA_RX, s):
        a, b = _dia_txt(m.group(1)), _dia_txt(m.group(2))
        dias |= {(a + k) % 7 for k in range((b - a) % 7 + 1)}
    sem_faixas = re.sub(_DIA_RX + r"\s*(?:a|à|ao|até|-)\s*" + _DIA_RX, " ", s)
    dias |= {_dia_txt(m.group(1)) for m in re.finditer(_DIA_RX, sem_faixas)}
    if re.search(r"fins? de semana|final de semana", s):
        dias |= {5, 6}
    if re.search(r"dias? (?:de semana|[úu]teis)|durante a semana", s):
        dias |= {0, 1, 2, 3, 4}
    if "qualquer dia" in s:
        dias |= set(range(7))
    horas: set[int] = set()
    # stretches of hours first: "das 9h às 12h", "entre 14 e 17h", "18h-21h"; their numbers are not loose hours. With
    # the evening or the afternoon ("das 8 às 10 da noite", or "à noite, entre 7 e 9"), small numbers are p.m.
    so_tarde = bool(re.search(r"noite|tarde", s)) and "manh" not in s
    faixas = (r"\bd[ao]s? " + _HORA_RX + r" ?(?:às|as|à|a|até) (?:[àa]s )?" + _HORA_RX,
              r"\bentre (?:[àa]s )?" + _HORA_RX + r" e (?:[àa]s )?" + _HORA_RX,
              r"\b(\d{1,2}) ?h? ?- ?(\d{1,2}) ?h\b",
              r"\b(\d{1,2}) ?h(?: ?\d{2})? (?:às|as|até) (\d{1,2}) ?h")
    for rx in faixas:
        rx += _PERIODO_RX  # the period that comes with the stretch is the stretch's, not a whole evening
        for m in re.finditer(rx, s):
            a, b = int(m.group(1)), int(m.group(2))
            per = m.group(3)
            sem_h = not re.search(r"\d ?(?:h|:)", m.group(0))
            if b <= 12 and (per in ("noite", "tarde") or (not per and so_tarde and sem_h)):
                a = a + 12 if a < 12 else a
                b = b + 12 if b < 12 or a > 12 else b  # "das 8 às 12 da noite": until midnight
            if a < b <= 24:
                horas |= set(range(a, b))
        s = re.sub(rx, " ", s)
    if "manh" in s:
        horas |= set(range(6, 12))
    if "tarde" in s:
        horas |= set(range(12, 18))
    if "noite" in s:
        horas |= set(range(18, 23))
    if "almo" in s:
        horas |= {12, 13}
    filtro = None
    if m := re.search(r"(?:depois|ap[óo]s|a partir) d?[aeo]?s? ?(\d{1,2})", s):
        filtro = set(range(int(m.group(1)), 23))
    if m := re.search(r"antes d[aeo]s? ?(\d{1,2})", s):
        f = set(range(6, int(m.group(1))))
        filtro = f if filtro is None else filtro & f
    for m in re.finditer(r"(?<!depois das )(?<!antes das )(?<!partir das )\b(\d{1,2}) ?(?:h(?: ?\d{2})?|:\d{2})(?!\w)", s):
        if not filtro:
            horas.add(int(m.group(1)))
    if filtro is not None:
        horas = (horas & filtro) if horas else filtro
    horas = {h for h in horas if 6 <= h <= 22}
    if not dias and not horas:
        return None
    return {d: set(horas or range(6, 23)) for d in (dias or range(7))}


def disponibilidade(v) -> dict[int, set[int]] | None:
    """The sign-up's availability ({"0": [18, 19]}, as JSON or a dict) or a preference written in words."""
    if v is None:
        return None
    if isinstance(v, str):
        s = v.strip()
        if not s:
            return None
        if not s.startswith("{"):
            return ler_preferencia(s)
        v = db.loads(s, {})
    if not isinstance(v, dict):
        return None
    out: dict[int, set[int]] = {}
    for k, hs in v.items():
        if str(k).isdigit() and 0 <= int(k) <= 6 and isinstance(hs, (list, set, tuple, frozenset)):
            hh = {int(h) for h in hs if str(h).isdigit()}
            if hh:
                out[int(k)] = hh
    return out or None


def dentro(disp: dict[int, set[int]] | None, t: datetime) -> bool:
    return bool(disp) and t.hour in disp.get(t.weekday(), ())


def disp_json(disp: dict[int, set[int]] | None) -> dict[str, list[int]]:
    return {str(k): sorted(v) for k, v in sorted((disp or {}).items())}


def _juntar(itens: list[str]) -> str:
    return itens[0] if len(itens) == 1 else ", ".join(itens[:-1]) + " e " + itens[-1]


def _nos_dias(dias: list[int]) -> str:
    """"às terças e quintas", "aos sábados", "às segundas e aos domingos": the article agrees with each weekday."""
    fem, masc = [DIAS_PLURAL[d] for d in dias if d < 5], [DIAS_PLURAL[d] for d in dias if d >= 5]
    return " e ".join(p for p in (("às " + _juntar(fem)) if fem else "", ("aos " + _juntar(masc)) if masc else "") if p)


def disp_txt(disp: dict[int, set[int]] | None) -> str:
    """"às segundas e terças, das 12h às 18h", "qualquer dia, das 18h às 22h": the availability in a short line, the
    days with the same hours together. The hours stored are when a session can start; the line says the stretch of
    time, as the sign-up shows it (starts at 18h and 19h: "das 18h às 20h")."""
    if not disp:
        return ""
    grupos: dict[tuple, list[int]] = {}
    for d in sorted(disp):
        if disp[d]:
            grupos.setdefault(tuple(sorted(disp[d])), []).append(d)
    partes = []
    for hs, dias in grupos.items():
        faixas, i = [], 0
        while i < len(hs):
            j = i
            while j + 1 < len(hs) and hs[j + 1] == hs[j] + 1:
                j += 1
            faixas.append(f"das {hs[i]}h às {hs[j] + 1}h")
            i = j + 1
        quando_dias = ("qualquer dia" if len(dias) == 7 else "de segunda a sexta" if dias == [0, 1, 2, 3, 4] else _nos_dias(dias))
        partes.append(f"{quando_dias}, {_juntar(faixas)}")
    return "; ".join(partes)


# ------------------------------------------------------------------ each patient's fixed time
def horario_fixo(pid: int, agora: datetime | None = None) -> dict | None:
    """The weekday and time a patient usually comes: the most common among the next sessions (or the last 4 when
    there are fewer than 2 ahead), with the frequency of the sign-up. `recorrente`: it repeats (2 or more there)."""
    agora = agora or db.now()
    p = db.row("SELECT frequencia FROM patients WHERE id = ?", pid)
    if not p:
        return None
    prox = [r["inicio"] for r in db.rows("SELECT inicio FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') "
                                         "AND inicio > ? ORDER BY inicio LIMIT 8", pid, iso(agora))]
    base, fonte = list(prox), "proximas"
    if len(base) < 2:
        base += [r["inicio"] for r in db.rows("SELECT inicio FROM appointments WHERE patient_id = ? AND status IN ('realizada', 'faltou', "
                                              "'agendada', 'confirmada') AND inicio <= ? ORDER BY inicio DESC LIMIT 4", pid, iso(agora))]
        fonte = "ultimas"
    if not base:
        return None
    (dia, hora), n = Counter((datetime.fromisoformat(s).weekday(), s[11:16]) for s in base).most_common(1)[0]
    ultima = db.value("SELECT MAX(inicio) FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio > ?",
                      pid, iso(agora))
    return {"dia": dia, "hora": hora, "frequencia": p["frequencia"], "fonte": fonte, "n": n, "recorrente": n >= 2,
            "texto": fixo_txt(dia, hora), "proxima": prox[0] if prox else None, "ultima": ultima}


def proxima_no_fixo(m: Mapa, fx: dict, depois: datetime, ignorar=frozenset()) -> datetime | None:
    """The first free start at a patient's fixed weekday and time after `depois`, within the map."""
    hora = _hm(fx["hora"], None)
    if hora is None:
        return None
    d = depois.date()
    for _ in range(70):
        if d.weekday() == fx["dia"]:
            t = datetime.combine(d, hora)
            if t > depois and not (m.pref["feriados"] and feriado(d)) and m.livre(t, ignorar=ignorar):
                return t
        d += UM_DIA
        if d > m.ate:
            break
    return None


# ------------------------------------------------------------------ the best times
def _pontuar(m: Mapa, t: datetime, dur: int, *, disp, fixo, nome: str, recorrente: bool, frequencia: str, n_oc: int,
             fer: list, ignorar, hoje: date) -> dict | None:
    pts, motivos, avisos = 0, [], []
    fim = t + timedelta(minutes=dur)
    dia = m.sessoes_do_dia(t.date(), ignorar)
    if len(dia) + 1 > int(m.pref["max_dia"]):
        return None  # the day already has the most sessions the psychologist wants
    cheio = timedelta(minutes=dur)
    if fixo and t.weekday() == fixo["dia"] and t.strftime("%H:%M") == fixo["hora"]:
        pts += 60
        motivos.append(f"No horário de sempre de {nome} ({fixo['texto']})" if nome else f"No horário de sempre ({fixo['texto']})")
    if disp:
        if dentro(disp, t):
            pts += 40
            motivos.append(f"Dentro da disponibilidade de {nome}" if nome else "Dentro da disponibilidade da pessoa")
        else:
            pts -= 40
            avisos.append("Fora da disponibilidade informada")
    antes = max((s for s in dia if s.fim <= t), key=lambda s: s.fim, default=None)
    depois = min((s for s in dia if s.ini >= fim), key=lambda s: s.ini, default=None)
    colado_antes = antes is not None and t - antes.fim < cheio
    colado_depois = depois is not None and depois.ini - fim < cheio
    if colado_antes and colado_depois:
        pts += 45
        motivos.append(f"Ocupa o intervalo vago entre as sessões das {hora_txt(antes.ini)} e das {hora_txt(depois.ini)}")
    elif colado_antes:
        pts += 25
        motivos.append(f"Logo depois da sessão das {hora_txt(antes.ini)}, sem deixar intervalo vago")
    elif colado_depois:
        pts += 25
        motivos.append(f"Logo antes da sessão das {hora_txt(depois.ini)}, sem deixar intervalo vago")
    passo = timedelta(minutes=m.exp.passo)
    for viz, meio in ((antes, t - passo), (depois, t + passo)):
        if viz is None:
            continue
        vao = (t - viz.fim) if viz is antes else (viz.ini - fim)
        if cheio <= vao < cheio + passo and not m.exp.no_almoco(meio) and m.livre(meio, ignorar=ignorar):
            pts -= 20
            avisos.append(f"Deixa as {hora_txt(meio)} vazias entre duas sessões")
    # the longest stretch without a pause that this session would be part of
    pausa = int(m.pref["pausa_horas"] or 0)
    if pausa:
        ri, rf = None, None
        for a, b in sorted([(s.ini, s.fim) for s in dia] + [(t, fim)]):
            if rf is None or a - rf >= cheio:
                if ri is not None and ri <= t < rf:
                    break
                ri, rf = a, b
            else:
                rf = max(rf, b)
        if ri is not None and rf - ri > timedelta(hours=pausa):
            pts -= 30
            avisos.append(f"Ficam {_horas(rf - ri)} seguidas sem pausa")
    # balance between the days: the lighter the day, the better
    semana0 = t.date() - timedelta(days=t.weekday())
    contagens = [len(m.sessoes_do_dia(semana0 + timedelta(days=i), ignorar)) for i in range(7)
                 if i in m.exp.dias and semana0 + timedelta(days=i) >= hoje]
    pts += max(0, int(m.pref["max_dia"]) - len(dia)) * 3
    # an empty week has no lighter day: every slot would carry the same reason, which says nothing
    if contagens and max(contagens) > 0 and len(dia) <= min(contagens) and len(dia) < int(m.pref["max_dia"]) // 2 and not (colado_antes or colado_depois):
        motivos.append("Dia mais leve da semana" + (f" ({len(dia)} {'sessão' if len(dia) == 1 else 'sessões'})" if dia else ", sem sessões ainda"))
    if recorrente:
        pts += 20
        unidade = {"semanal": "semanas", "quinzenal": "quinzenas", "mensal": "vezes, a cada 4 semanas"}.get(frequencia, "semanas")
        motivos.append(f"Livre nas próximas {n_oc} {unidade}")
        avisos += [f"{ddmm(d)} é feriado ({n})" for d, n in fer[:2]]
        if frequencia == "quinzenal":
            par = m.sobre(t + timedelta(days=7), fim + timedelta(days=7), tipos={"sessao"})
            if any(s.frequencia == "quinzenal" and s.ini == t + timedelta(days=7) for s in par):
                pts += 20
                motivos.append("Divide o horário com outro paciente quinzenal, sem deixar semanas vazias")
    else:
        dias_ate = (t.date() - hoje).days
        pts += max(0, 14 - dias_ate)
        if dias_ate <= 2:
            motivos.append("Ainda hoje" if dias_ate == 0 else "Já amanhã" if dias_ate == 1 else "Daqui a 2 dias")
    if m.exp.almoco:
        a0, a1 = datetime.combine(t.date(), m.exp.almoco[0]), datetime.combine(t.date(), m.exp.almoco[1])
        if not (a0 - passo < fim <= a0 or a1 <= t < a1 + passo):
            pts += 4
            if len(motivos) < 2:
                motivos.append("Longe do almoço")
    return {"inicio": iso(t), "pontos": pts, "motivos": motivos[:4], "avisos": avisos[:3], "texto": quando(t),
            "fixo": fixo_txt(t.weekday(), t.strftime("%H:%M")) if recorrente else None}


def melhores_horarios(duracao: int | None = None, semanas: int = 2, preferencia=None, recorrente: bool = False,
                      frequencia: str = "semanal", paciente: int | None = None, *, n: int = 5, minimo_horas: float = 0,
                      ocorrencias_n: int | None = None, mapa: Mapa | None = None, ignorar: int | None = None,
                      ignorar_pedido: int | None = None, estrito: bool = False, nome: str = "", inicio_min: date | None = None,
                      evitar: frozenset[str] | set[str] = frozenset()) -> list[dict]:
    """The n best free starts of the next `semanas`, each with its points and reasons. `recorrente`: free at the next
    `ocorrencias_n` repeats at `frequencia`, one result per weekday and time. `preferencia`: availability (the sign-up's
    or words); without it, the patient's own. `estrito`: only inside it. `evitar`: starts already offered to someone
    else, left out (they don't take the day's place either)."""
    agora = db.now()
    pref = preferencias()
    passo = PASSOS.get(frequencia, 7)
    n_oc = max(2, int(ocorrencias_n or pref["ocorrencias"])) if recorrente else 1
    janela = max(1, int(semanas)) * 7
    base = max(agora.date(), inicio_min) if inicio_min else agora.date()  # the window starts here (a week ahead, to move a session in it)
    m = mapa or Mapa(agora.date(), base + timedelta(days=janela + (passo * n_oc if recorrente else 0) + 1), agora)
    dur = int(duracao or m.exp.dur)
    p = db.row("SELECT id, nome, disponibilidade FROM patients WHERE id = ?", paciente) if paciente else None
    disp = disponibilidade(preferencia) if preferencia is not None else (disponibilidade(p["disponibilidade"]) if p else None)
    fixo = horario_fixo(paciente, agora) if p else None
    nome = nome or (primeiro(p["nome"]) if p else "")
    ign = {ignorar} if ignorar else frozenset()
    cedo = agora + timedelta(hours=minimo_horas)
    if inicio_min:
        cedo = max(cedo, datetime.combine(inicio_min, time()))
    cands, vistos = [], set()
    for i in range(janela + 1):
        d = base + timedelta(days=i)
        if d > m.ate:
            break
        if pref["feriados"] and feriado(d):
            continue
        for t in m.exp.inicios(d):
            if t < cedo or (recorrente and (t.weekday(), t.time()) in vistos) or (evitar and iso(t) in evitar):
                continue
            if estrito and disp and not dentro(disp, t):
                continue
            if not m.livre(t, dur, ignorar=ign, ignorar_pedido=ignorar_pedido):
                continue
            fer: list = []
            if recorrente:
                ok, fer = m.serie_livre(t, passo, n_oc, dur, ignorar=ign, ignorar_pedido=ignorar_pedido)
                if not ok:
                    continue
                vistos.add((t.weekday(), t.time()))
            r = _pontuar(m, t, dur, disp=disp, fixo=fixo, nome=nome, recorrente=recorrente, frequencia=frequencia, n_oc=n_oc,
                         fer=fer, ignorar=ign, hoje=agora.date())
            if r:
                cands.append(r)
    cands.sort(key=lambda r: (-r["pontos"], r["inicio"]))
    out, por = [], Counter()
    for r in cands:  # some variety: at most two on the same day (or weekday, for a fixed time)
        k = datetime.fromisoformat(r["inicio"]).weekday() if recorrente else r["inicio"][:10]
        if por[k] >= 2:
            continue
        por[k] += 1
        out.append(r)
        if len(out) >= n:
            break
    return out


# ------------------------------------------------------------------ moving patients to fit someone who needs a fixed time
def _semana(d: date) -> date:
    return d - timedelta(days=d.weekday())


def moviveis(m: Mapa) -> list[dict]:
    """Patients whose fixed time could be offered to move: in care for more than a month, with a series ahead at
    their fixed time and nothing in the next 2 days (no one is asked to change right before a session)."""
    agora, hoje = m.agora, m.agora.date()
    out = []
    for p in db.rows("SELECT id, nome, telefone, frequencia, disponibilidade, desde FROM patients WHERE status = 'ativo' ORDER BY nome"):
        fx = horario_fixo(p["id"], agora)
        if not fx or not fx["recorrente"]:
            continue
        primeira = db.value("SELECT MIN(inicio) FROM appointments WHERE patient_id = ? AND status IN ('realizada', 'faltou', 'agendada', 'confirmada')", p["id"])
        if min(p["desde"] or "9999", (primeira or "9999")[:10]) > (hoje - timedelta(days=30)).isoformat():
            continue  # the first month: the time is part of getting started
        if db.value("SELECT 1 FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio > ? AND inicio <= ?",
                    p["id"], iso(agora), iso(agora + timedelta(hours=48))):
            continue
        serie = [s for s in m.sessoes if s.patient_id == p["id"] and s.status in FUTURAS and s.ini > agora
                 and s.ini.weekday() == fx["dia"] and s.ini.strftime("%H:%M") == fx["hora"]]
        if not serie:
            continue
        out.append({"id": p["id"], "nome": p["nome"], "telefone": p["telefone"], "frequencia": p["frequencia"] if p["frequencia"] in PASSOS else "semanal",
                    "fixo": fx, "disp": disponibilidade(p["disponibilidade"]), "serie": serie})
    return out


def _mudanca(m: Mapa, pac: dict, dia: int, hora: time, desde: date, n_oc: int, ocupar: set) -> dict | None:
    """Pac's series moved to (dia, hora) from the first session whose new date is on or after `desde`: the move and
    the next repeats, when all of them are free (pac's own sessions leaving don't count)."""
    for s in pac["serie"]:
        novo = datetime.combine(s.ini.date() + timedelta(days=dia - s.ini.weekday()), hora)
        if novo.date() < desde:
            continue
        sai = frozenset(x.ref for x in pac["serie"] if x.ini >= s.ini)
        passo = PASSOS[pac["frequencia"]]
        ocs = [novo + timedelta(days=passo * k) for k in range(n_oc)]
        for o in ocs:
            if o in ocupar or not m.exp.inicios(o.date()) or (m.pref["feriados"] and feriado(o.date())):
                if o in ocupar:
                    return None
                continue
            if not m.livre(o, ignorar=sai):
                return None
        return {"de": s.ini, "para": novo, "ocs": ocs, "sai": sai}
    return None


def _destino(m: Mapa, pac: dict, desde: date, n_oc: int, ocupar: set, evitar: tuple[int, str]) -> dict | None:
    """The best fixed time for pac to move to: inside their availability (or, without one, any free time to confirm
    with them), the series free, close to where they are now and next to other sessions."""
    melhor = None
    ref = desde + timedelta(days=14)
    for dia in sorted(m.exp.dias):
        for t in m.exp.inicios(_semana(ref) + timedelta(days=dia)):
            if (dia, t.strftime("%H:%M")) == evitar:
                continue
            if pac["disp"] and not dentro(pac["disp"], t):
                continue
            mud = _mudanca(m, pac, dia, t.time(), desde, n_oc, ocupar)
            if not mud:
                continue
            fx = pac["fixo"]
            pts = (8 if dia == fx["dia"] else 0) - abs(t.hour - int(fx["hora"][:2])) + (20 if pac["disp"] else 0)
            dia_s = m.sessoes_do_dia(mud["para"].date(), mud["sai"])
            if any(abs((s.fim - mud["para"]).total_seconds()) < 3600 or abs((mud["para"] + timedelta(minutes=m.exp.dur) - s.ini).total_seconds()) < 3600 for s in dia_s):
                pts += 10
            if len(dia_s) + 1 > int(m.pref["max_dia"]):
                continue
            if melhor is None or pts > melhor["pts"]:
                melhor = {**mud, "pts": pts, "dia": dia, "hora": t.strftime("%H:%M")}
    return melhor


def _passo_mover(pac: dict, mud: dict, de_txt: str, para_txt: str, chave: str, psi: str) -> dict:
    confirmar = not pac["disp"]
    texto = (f"Oi, {primeiro(pac['nome'])}. Aqui é {psi}. Estou reorganizando a agenda: você conseguiria passar as nossas sessões "
             f"{art('das', de_txt)} para {art('as', para_txt)}, a partir de {ddmm(mud['para'])}? Se não der, tudo bem, seguimos como está.")
    return {"modo": "serie", "patient_id": pac["id"], "nome": pac["nome"], "telefone": pac["telefone"],
            "de_inicio": iso(mud["de"]), "para_inicio": iso(mud["para"]), "a_partir": mud["de"].date().isoformat(),
            "de_txt": de_txt, "para_txt": para_txt, "confirmar": confirmar, "texto_whatsapp": texto,
            "proposta_em": db.value("SELECT valor FROM meta WHERE chave = ?", f"agenda:proposta:{chave}:{pac['id']}")}


def remanejamentos(disp: dict[int, set[int]] | None, frequencia: str = "semanal", nome: str = "", chave: str = "",
                   mapa: Mapa | None = None, limite: int = 3, excluir: int | None = None) -> list[dict]:
    """Someone (Y) needs a fixed time inside `disp` and none is free: which current patient (X) could move to another
    fixed time of their own, freeing theirs for Y. One move first; when none works, two (X goes to Z's time, Z to a free
    one). Patients with availability on record come first; without it the move says "confirme com X". Every change
    starts 7 days ahead or more."""
    if not disp:
        return []
    agora = db.now()
    pref = preferencias()
    n_oc = max(2, int(pref["ocorrencias"]))
    passo_y = PASSOS.get(frequencia, 7)
    m = mapa or Mapa(agora.date(), agora.date() + timedelta(days=horizonte(n_oc)), agora)
    desde = agora.date() + timedelta(days=7)
    pacs = [p for p in moviveis(m) if p["id"] != excluir]
    psi = logic.psicologo()
    quem = nome if nome == "alguém novo" else primeiro(nome) or "a pessoa"

    def livre_para_y(t0: datetime, sai: frozenset) -> bool:
        for k in range(n_oc):
            o = t0 + timedelta(days=passo_y * k)
            if m.pref["feriados"] and feriado(o.date()) and k:
                continue
            if not m.livre(o, ignorar=sai):
                return False
        return True

    opcoes = []
    destinos: dict[int, dict | None] = {}
    for x in pacs:
        sx = x["fixo"]
        hx = _hm(sx["hora"], None)
        if hx is None or hx.hour not in disp.get(sx["dia"], ()):
            continue
        if x["id"] not in destinos:
            destinos[x["id"]] = _destino(m, x, desde, n_oc, set(), (sx["dia"], sx["hora"]))
        dx = destinos[x["id"]]
        if dx and livre_para_y(dx["de"], dx["sai"]):
            de_txt, para_txt = fixo_txt(sx["dia"], sx["hora"]), fixo_txt(dx["dia"], dx["hora"])
            opcoes.append({"movimentos": 1, "confirmar": int(not x["disp"]), "pts": dx["pts"],
                           "titulo": f"Mover {primeiro(x['nome'])} {art('das', de_txt)} para {art('as', para_txt)} libera {art('as', de_txt)} para {quem}",
                           "passos": [_passo_mover(x, dx, de_txt, para_txt, chave, psi)],
                           "destino": {"inicio": iso(dx["de"]), "texto": fixo_txt(sx["dia"], sx["hora"]), "quando": quando(dx["de"])}})
    if not opcoes:
        # two moves: X takes Z's time (inside X's availability), Z goes to a free one
        for x in pacs:
            sx = x["fixo"]
            hx = _hm(sx["hora"], None)
            if hx is None or hx.hour not in disp.get(sx["dia"], ()) or not x["disp"]:
                continue
            for z in pacs:
                sz = z["fixo"]
                hz = _hm(sz["hora"], None)
                if z["id"] == x["id"] or hz is None or hz.hour not in x["disp"].get(sz["dia"], ()) or (sz["dia"], sz["hora"]) == (sx["dia"], sx["hora"]):
                    continue
                if z["id"] not in destinos:
                    destinos[z["id"]] = _destino(m, z, desde, n_oc, set(), (sz["dia"], sz["hora"]))
                dz = destinos[z["id"]]
                if not dz:
                    continue
                # X into Z's time, only from when Z has left it
                mx = None
                for s in x["serie"]:
                    novo = datetime.combine(s.ini.date() + timedelta(days=sz["dia"] - s.ini.weekday()), hz)
                    if novo.date() < max(desde, dz["de"].date()):
                        continue
                    sai = frozenset(v.ref for v in x["serie"] if v.ini >= s.ini) | dz["sai"]
                    ocs = [novo + timedelta(days=PASSOS[x["frequencia"]] * k) for k in range(n_oc)]
                    if all((m.pref["feriados"] and feriado(o.date()) and k) or m.livre(o, ignorar=sai) for k, o in enumerate(ocs)):
                        mx = {"de": s.ini, "para": novo, "ocs": ocs, "sai": frozenset(v.ref for v in x["serie"] if v.ini >= s.ini)}
                    break
                if not mx or any(o in set(mx["ocs"]) for o in dz["ocs"]) or not livre_para_y(mx["de"], mx["sai"] | dz["sai"]):
                    continue
                tz_de, tz_para = fixo_txt(sz["dia"], sz["hora"]), fixo_txt(dz["dia"], dz["hora"])
                tx_de = fixo_txt(sx["dia"], sx["hora"])
                opcoes.append({"movimentos": 2, "confirmar": int(not z["disp"]), "pts": dz["pts"],
                               "titulo": f"Mover {primeiro(z['nome'])} {art('das', tz_de)} para {art('as', tz_para)}, e {primeiro(x['nome'])} {art('das', tx_de)} "
                                         f"para {art('as', tz_de)}, libera {art('as', tx_de)} para {quem}",
                               "passos": [_passo_mover(z, dz, tz_de, tz_para, chave, psi), _passo_mover(x, mx, tx_de, tz_de, chave, psi)],
                               "destino": {"inicio": iso(mx["de"]), "texto": tx_de, "quando": quando(mx["de"])}})
                if len(opcoes) >= limite * 3:
                    break
    opcoes.sort(key=lambda o: (o["movimentos"], o["confirmar"], -o["pts"]))
    vistos, out = set(), []
    for o in opcoes:  # one option per patient asked to move first
        k = o["passos"][0]["patient_id"]
        if k in vistos:
            continue
        vistos.add(k)
        out.append({k2: v for k2, v in o.items() if k2 != "pts"})
        if len(out) >= limite:
            break
    return out


# ------------------------------------------------------------------ events (app's own table: eventos)
def _parse_ini(s: str) -> datetime:
    return datetime.fromisoformat(s if len(s) > 10 else f"{s}T00:00")


def _mais_meses(d: date, k: int) -> date | None:
    """The same day k months later; None when that month doesn't have it (an event on the 31st skips shorter months)."""
    y, mth = divmod(d.month - 1 + k, 12)
    try:
        return d.replace(year=d.year + y, month=mth + 1)
    except ValueError:
        return None


def limites(o: dict) -> tuple[datetime, datetime]:
    """An occurrence as [start, end): a whole-day event takes its days from midnight to midnight."""
    if o["dia_todo"]:
        return _parse_ini(o["inicio"]), _parse_ini(o["fim"] or o["inicio"]) + UM_DIA
    ini = _parse_ini(o["inicio"])
    return ini, datetime.fromisoformat(o["fim"]) if o.get("fim") and len(o["fim"]) > 10 else ini + timedelta(hours=1)


def _expandir(ev: dict, de: date, ate: date) -> list[dict]:
    ini = _parse_ini(ev["inicio"])
    if ev["dia_todo"]:
        ultimo = date.fromisoformat((ev["fim"] or ev["inicio"])[:10])
        dur = timedelta(days=(ultimo - ini.date()).days + 1)
    else:
        fim = datetime.fromisoformat(ev["fim"]) if ev.get("fim") and len(ev["fim"]) > 10 else ini + timedelta(hours=1)
        dur = fim - ini
    excecoes = set(db.loads(ev.get("excecoes"), []) or [])
    rep = ev.get("repete") or ""
    ate_rep = date.fromisoformat(ev["repete_ate"][:10]) if ev.get("repete_ate") else None
    out, k = [], 0
    if rep in ("semanal", "quinzenal"):
        passo = 7 if rep == "semanal" else 14
        k = max(0, ((de - ini.date()).days - dur.days) // passo - 1)
    elif rep == "mensal":
        k = max(0, (de.year - ini.year) * 12 + de.month - ini.month - 2)
    for _ in range(800):
        if rep in ("semanal", "quinzenal"):
            o = ini + timedelta(days=(7 if rep == "semanal" else 14) * k)
        elif rep == "mensal":
            dd = _mais_meses(ini.date(), k)
            if dd is None:
                k += 1
                continue
            o = datetime.combine(dd, ini.time())
        else:
            o = ini
        if o.date() > ate or (ate_rep and o.date() > ate_rep):
            break
        if o + dur > datetime.combine(de, time()) and o.date().isoformat() not in excecoes:
            f = o + dur
            out.append({"id": ev["id"], "chave": f"{ev['id']}:{o.date().isoformat()}", "data": o.date().isoformat(),
                        "titulo": ev["titulo"], "tipo": ev["tipo"], "dia_todo": bool(ev["dia_todo"]), "bloqueia": bool(ev["bloqueia"]),
                        "inicio": o.date().isoformat() if ev["dia_todo"] else iso(o),
                        "fim": (f - UM_DIA).date().isoformat() if ev["dia_todo"] else iso(f),
                        "repete": rep, "repete_ate": ev.get("repete_ate"), "local": ev.get("local") or "", "notas": ev.get("notas") or "",
                        "serie_inicio": ev["inicio"]})
        if not rep:
            break
        k += 1
    return out


def ocorrencias(de: date, ate: date) -> list[dict]:
    """Every event between two days, repeats expanded here (only the first is stored)."""
    out = []
    for ev in db.rows("SELECT * FROM eventos WHERE substr(inicio, 1, 10) <= ? AND (repete != '' OR substr(COALESCE(fim, inicio), 1, 10) >= ?) "
                      "AND (repete_ate IS NULL OR repete_ate >= ?)", ate.isoformat(), de.isoformat(), de.isoformat()):
        try:
            out += _expandir(ev, de, ate)
        except (ValueError, TypeError):
            continue
    return sorted(out, key=lambda o: (o["inicio"], o["id"]))


def _evento(body: dict) -> dict:
    """An event as it is stored, checked."""
    titulo = re.sub(r"\s+", " ", str(body.get("titulo") or "")).strip()[:120]
    if not titulo:
        raise HTTPException(422, "Dê um nome ao evento.")
    tipo = body.get("tipo") or "pessoal"
    if tipo not in TIPOS_EVENTO:
        raise HTTPException(422, "Tipo de evento: pessoal, da clínica ou lembrete.")
    dia_todo = bool(body.get("dia_todo"))
    try:
        if dia_todo:
            ini = date.fromisoformat(str(body.get("inicio") or "")[:10])
            fim = date.fromisoformat(str(body.get("fim") or "")[:10]) if body.get("fim") else ini
            if fim < ini:
                raise HTTPException(422, "O último dia precisa ser depois do primeiro.")
            inicio_s, fim_s = ini.isoformat(), fim.isoformat()
            dia0 = ini
        else:
            ini_t = datetime.fromisoformat(str(body.get("inicio") or ""))
            fim_t = datetime.fromisoformat(str(body["fim"])) if body.get("fim") else ini_t + timedelta(hours=1)
            if fim_t <= ini_t:
                raise HTTPException(422, "O fim precisa ser depois do começo.")
            if fim_t.date() != ini_t.date() and fim_t != datetime.combine(ini_t.date() + UM_DIA, time()):
                raise HTTPException(422, "Um evento com horário começa e termina no mesmo dia. Para vários dias, marque Dia todo.")
            inicio_s, fim_s = iso(ini_t), iso(fim_t)
            dia0 = ini_t.date()
        repete = body.get("repete") or ""
        if repete not in REPETE:
            raise HTTPException(422, "Repetição: toda semana, a cada 15 dias ou todo mês.")
        ate = date.fromisoformat(str(body["repete_ate"])[:10]) if repete and body.get("repete_ate") else None
    except ValueError:
        raise HTTPException(422, "Confira o dia e o horário do evento.") from None
    if ate and ate < dia0:
        raise HTTPException(422, "A repetição precisa terminar depois do primeiro dia.")
    bloqueia = body["bloqueia"] if body.get("bloqueia") is not None else tipo != "lembrete"
    return {"titulo": titulo, "tipo": tipo, "inicio": inicio_s, "fim": fim_s, "dia_todo": int(dia_todo), "bloqueia": int(bool(bloqueia)),
            "repete": repete, "repete_ate": ate.isoformat() if ate else None,
            "local": str(body.get("local") or "").strip()[:160], "notas": str(body.get("notas") or "").strip()[:2000]}


def _sessoes_sob(ev: dict, semanas: int = 8) -> list[dict]:
    """Sessions already booked over an event that holds the time (the next weeks): the screen warns about them."""
    if not ev["bloqueia"]:
        return []
    hoje = db.now().date()
    out = []
    for o in _expandir({**ev, "id": 0, "excecoes": ev.get("excecoes", "[]")}, hoje, hoje + timedelta(weeks=semanas)):
        a, b = limites(o)
        for s in db.rows("SELECT a.id, a.inicio, a.duracao, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                         "WHERE a.status IN ('agendada', 'confirmada') AND a.inicio >= ? AND a.inicio < ?", (a.date() - UM_DIA).isoformat(), (b.date() + UM_DIA).isoformat()):
            si = datetime.fromisoformat(s["inicio"])
            if si < b and a < si + timedelta(minutes=s["duracao"]):
                out.append({"id": s["id"], "inicio": s["inicio"], "nome": s["nome"]})
    return out


@router.get("/eventos")
def listar_eventos(de: str, ate: str):
    return ocorrencias(date.fromisoformat(de[:10]), date.fromisoformat(ate[:10]))


def _ev(eid: int) -> dict:
    ev = db.row("SELECT * FROM eventos WHERE id = ?", eid)
    if not ev:
        raise HTTPException(404, "Evento não encontrado.")
    return ev


@router.get("/eventos/{eid}")
def ler_evento(eid: int):
    ev = _ev(eid)
    return {**ev, "dia_todo": bool(ev["dia_todo"]), "bloqueia": bool(ev["bloqueia"]), "excecoes": db.loads(ev.get("excecoes"), [])}


@router.post("/eventos")
def criar_evento(body: dict = Body(...)):
    e = _evento(body)
    with db.tx() as c:
        cur = c.execute("INSERT INTO eventos (titulo, tipo, inicio, fim, dia_todo, bloqueia, repete, repete_ate, local, notas, criado_em) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", (*e.values(), iso(db.now())))
        log(c, "psi", _me(), f"Pôs na agenda: {e['titulo']}, {_quando_evento(e)}.")
    return {"id": cur.lastrowid, "sessoes": _sessoes_sob(e)}


def _mover_dias(s: str, k: int) -> str:
    """A start or end (a day, or a day and time) k days later, the time kept."""
    d = (date.fromisoformat(s[:10]) + timedelta(days=k)).isoformat()
    return d + s[10:]


@router.put("/eventos/{eid}")
def editar_evento(eid: int, body: dict = Body(...)):
    """An event that repeats, opened on one of its days (`dia`, what the form shows), changes as `escopo` says:
    "todos" the whole series (a day moved on the form moves every repeat by as many days), "dia" only that day (it
    leaves the series and becomes an event of its own) or "seguintes" that day and the next ones (the series ends the
    day before and a new one starts there, with what the form says)."""
    antes = _ev(eid)
    e = _evento(body)
    escopo = body.get("escopo") or "todos"
    if escopo not in ("todos", "dia", "seguintes"):
        raise HTTPException(422, "Escolha se muda só este dia, este e os próximos ou todos.")
    try:
        dia = date.fromisoformat(str(body["dia"])[:10]) if body.get("dia") and antes["repete"] else None
    except ValueError:
        raise HTTPException(422, "Confira o dia do evento.") from None
    ini0 = _parse_ini(antes["inicio"]).date()
    if escopo == "seguintes" and dia and dia <= ini0:
        escopo = "todos"  # from the first day on is the whole series
    excecoes = sorted(set(db.loads(antes.get("excecoes"), []) or []))
    with db.tx() as c:
        if dia and escopo == "dia":
            c.execute("UPDATE eventos SET excecoes = ? WHERE id = ?", (json.dumps(sorted(set(excecoes) | {dia.isoformat()})), eid))
            novo = {**e, "repete": "", "repete_ate": None}
        elif dia and escopo == "seguintes":
            k = (date.fromisoformat(e["inicio"][:10]) - dia).days
            c.execute("UPDATE eventos SET repete_ate = ?, excecoes = ? WHERE id = ?",
                      ((dia - UM_DIA).isoformat(), json.dumps([x for x in excecoes if x < dia.isoformat()]), eid))
            novo = {**e, "excecoes": json.dumps([_mover_dias(x, k) for x in excecoes if x >= dia.isoformat()])}
        else:
            if dia:  # the form shows the day clicked, not the series' first one: the series moves by as much as that day did
                k = (date.fromisoformat(e["inicio"][:10]) - dia).days
                e = {**e, "inicio": _mover_dias(e["inicio"], (ini0 - dia).days), "fim": _mover_dias(e["fim"], (ini0 - dia).days)}
                if k:
                    e["excecoes"] = json.dumps([_mover_dias(x, k) for x in excecoes])
            c.execute(f"UPDATE eventos SET {', '.join(k + ' = ?' for k in e)} WHERE id = ?", (*e.values(), eid))
            log(c, "psi", _me(), f"Mudou o evento {antes['titulo']} da agenda.")
            return {"id": eid, "sessoes": _sessoes_sob({**e, "excecoes": e.get("excecoes", antes.get("excecoes"))})}
        cols = list(novo)
        nid = c.execute(f"INSERT INTO eventos ({', '.join(cols)}, criado_em) VALUES ({', '.join('?' for _ in cols)}, ?)",
                        (*novo.values(), iso(db.now()))).lastrowid
        log(c, "psi", _me(), f"Mudou o evento {antes['titulo']} " + (f"só em {ddmm(dia)}." if escopo == "dia" else f"a partir de {ddmm(dia)}."))
    return {"id": nid, "sessoes": _sessoes_sob({**novo, "excecoes": novo.get("excecoes", "[]")})}


@router.delete("/eventos/{eid}")
def apagar_evento(eid: int, dia: str = "", seguintes: bool = False):
    """Without `dia`, the whole event (every repeat); with it, only that day's repeat, or (`seguintes`) that day's and the next ones."""
    ev = _ev(eid)
    with db.tx() as c:
        if dia and ev["repete"] and seguintes and date.fromisoformat(dia[:10]) > _parse_ini(ev["inicio"]).date():
            c.execute("UPDATE eventos SET repete_ate = ? WHERE id = ?", ((date.fromisoformat(dia[:10]) - UM_DIA).isoformat(), eid))
            log(c, "psi", _me(), f"Tirou {ev['titulo']} da agenda a partir de {ddmm(dia)}.")
        elif dia and ev["repete"] and not seguintes:
            exc = sorted(set(db.loads(ev.get("excecoes"), []) or []) | {date.fromisoformat(dia[:10]).isoformat()})
            c.execute("UPDATE eventos SET excecoes = ? WHERE id = ?", (json.dumps(exc), eid))
            log(c, "psi", _me(), f"Tirou {ev['titulo']} de {ddmm(dia)} da agenda.")
        else:
            c.execute("DELETE FROM eventos WHERE id = ?", (eid,))
            log(c, "psi", _me(), f"Tirou {ev['titulo']} da agenda.")
    return {"ok": True}


def _quando_evento(e: dict) -> str:
    rep = {"semanal": ", toda semana", "quinzenal": ", a cada 15 dias", "mensal": ", todo mês"}.get(e["repete"], "")
    if e["dia_todo"]:
        return (f"{ddmm(e['inicio'])}" if e["fim"] == e["inicio"] else f"de {ddmm(e['inicio'])} a {ddmm(e['fim'])}") + rep
    return quando(e["inicio"]) + rep


def _me() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


# ------------------------------------------------------------------ the money's dates on the agenda
def marcos(de: date, ate: date) -> list[dict]:
    """What the money asks for on each day: bills to pay (and those the cost rules will make), entries expected,
    the health plans' payments, the taxes (tributos.vencimentos) and the national holidays. Each source that fails
    (another part of the app still being built) just leaves its items out."""
    out: list[dict] = []
    de_s, ate_s = de.isoformat(), ate.isoformat()
    try:
        for d in db.rows("SELECT id, descricao, valor, data, custo_id, mes FROM despesas WHERE paga_em IS NULL AND pulada = 0 "
                         "AND data >= ? AND data <= ? ORDER BY data", de_s, ate_s):
            out.append({"data": d["data"][:10], "tipo": "conta", "titulo": f"Vence: {d['descricao']}", "valor": d["valor"],
                        "detalhe": "Conta a pagar", "link": "/financeiro?aba=custos", "chave": f"despesa:{d['id']}"})
        from . import custos
        # the bills the rules will make and have not made yet: any repetition (every day, some weekdays, every 2 months...).
        # A bill made already counts by which of its rule it is (its month, or its day), even if it was moved or skipped
        geradas = {(r["custo_id"], r["mes"]) for r in db.rows("SELECT custo_id, mes FROM despesas WHERE custo_id IS NOT NULL AND mes >= ? AND mes <= ?",
                                                                de_s[:7], ate_s + "~")}
        for r in db.rows(f"SELECT * FROM custos WHERE tipo IN ({custos._EM_SQL}) AND inicio <= ? AND (fim IS NULL OR fim >= ?)", ate_s[:7], de_s[:7]):
            if custos.por_dia(r) and not r["inicio_data"]:
                continue
            for chave, dia in custos.ocorrencias(r, de, ate):
                if (r["id"], chave) not in geradas:
                    out.append({"data": dia.isoformat(), "tipo": "conta", "titulo": f"Vence: {r['descricao']}", "valor": r["valor"],
                                "detalhe": f"Conta a pagar (prevista, {custos.descrever(r)})", "link": "/financeiro?aba=custos",
                                "chave": f"custo:{r['id']}:{chave}"})
    except Exception:  # noqa: BLE001 - the costs' tables of an older file: no bills on the agenda
        pass
    try:
        for lc in db.rows("SELECT id, tipo, origem, descricao, valor, data FROM lancamentos WHERE pago_em IS NULL AND data >= ? AND data <= ? "
                          "ORDER BY data", de_s, ate_s):
            entra = lc["tipo"] == "entrada"
            imposto = lc["origem"] == "imposto"
            out.append({"data": lc["data"][:10], "tipo": "entrada" if entra else "imposto" if imposto else "conta",
                        "titulo": f"{'Entra' if entra else 'Imposto' if imposto else 'Vence'}: {lc['descricao']}", "valor": lc["valor"],
                        "detalhe": "Entrada prevista" if entra else "Saída prevista", "link": "/financeiro?aba=fluxo", "chave": f"lancamento:{lc['id']}"})
    except Exception:  # noqa: BLE001
        pass
    try:
        grupos: dict[tuple, dict] = {}
        # the charge already keeps the day the plan pays: the session plus the plan's term, and after the batch is sent,
        # the sending day plus the term (financeiro); the cash flow reads the same date and the same value, less what
        # the plan withholds. A missed session or one cancelled late is never paid by the plan (financeiro keeps it
        # under "Faltas e desmarcadas"): not expected here
        for ch in financeiro.convenio_esperado():
            dia = ch["vencimento"][:10]
            if de_s <= dia <= ate_s:
                g = grupos.setdefault((ch["convenio_id"], dia), {"nome": ch["nome"], "n": 0, "valor": 0.0})
                g["n"] += 1
                g["valor"] += ch["liquido"]
        for (cid, dia), g in grupos.items():
            out.append({"data": dia, "tipo": "entrada", "titulo": f"Convênio {g['nome']}: {g['n']} {'sessão' if g['n'] == 1 else 'sessões'}",
                        "valor": round(g["valor"], 2), "detalhe": "Pagamento previsto do convênio", "link": "/financeiro?aba=cobranca",
                        "chave": f"convenio:{cid}:{dia}"})
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import tributos
        venc = getattr(tributos, "vencimentos", None)
        if callable(venc):
            for v in venc(de, ate) or []:
                if v.get("lancado"):
                    continue  # already in the fluxo de caixa: its outgoing is on the day (and, once paid, nothing is)
                dia = v["data"].isoformat() if isinstance(v.get("data"), date) else str(v.get("data") or "")[:10]
                if de_s <= dia <= ate_s:
                    out.append({"data": dia, "tipo": "imposto", "titulo": str(v.get("titulo") or "Imposto"), "valor": v.get("valor"),
                                "detalhe": str(v.get("detalhe") or ""), "link": v.get("link") or "/financeiro?aba=tributos",
                                "chave": f"tributo:{v.get('tipo') or ''}:{dia}:{v.get('titulo')}"})
    except Exception:  # noqa: BLE001 - the taxes part answers for itself; the agenda goes on without it
        pass
    for d, nome in feriados(de, ate):
        out.append({"data": d.isoformat(), "tipo": "feriado", "titulo": f"Feriado: {nome}", "valor": None, "detalhe": "Feriado nacional",
                    "link": "", "chave": f"feriado:{d.isoformat()}"})
    ordem = {"feriado": 0, "imposto": 1, "conta": 2, "entrada": 3}
    return sorted(out, key=lambda x: (x["data"], ordem.get(x["tipo"], 9), x["titulo"]))


def _marcos_visiveis(lista: list[dict]) -> list[dict]:
    """The money's dates only for a member of the team with the cash switch (equipe.py); the holidays for everyone."""
    from . import equipe
    return lista if equipe.pode("financeiro_caixa") else [m for m in lista if not (m.get("link") or "").startswith("/financeiro")]


@router.get("/agenda/marcos")
def rota_marcos(de: str, ate: str):
    return _marcos_visiveis(marcos(date.fromisoformat(de[:10]), date.fromisoformat(ate[:10])))


# ------------------------------------------------------------------ requests from the site
FREQ_TXT = {"semanal": "Horário fixo toda semana", "quinzenal": "A cada 15 dias", "mensal": "A cada 4 semanas", "unica": "Só a primeira conversa"}


def _digitos(fone: str) -> str:
    n = re.sub(r"\D", "", fone or "")
    return n[2:] if len(n) in (12, 13) and n.startswith("55") else n


def pacientes_pelo_telefone(fone: str) -> list[dict]:
    """Every patient whose WhatsApp is this number (same area code and last 8 digits: with or without the 9 in front),
    the ones in care first. A family can share one number (a parent's)."""
    n = _digitos(fone)
    if len(n) < 10:
        return []
    return [{"id": p["id"], "nome": p["nome"], "status": p["status"]}
            for p in db.rows("SELECT id, nome, telefone, status FROM patients WHERE status != 'arquivado' ORDER BY status = 'ativo' DESC, nome")
            if len(t := _digitos(p["telefone"])) >= 10 and t[:2] == n[:2] and t[-8:] == n[-8:]]


def paciente_pelo_telefone(fone: str) -> int | None:
    """The one patient whose WhatsApp is this number; None when no record has it or more than one does (then the
    psychologist says who it is). A number typed on the page points to a record, it never proves who typed it: the
    screens say so. The answer never leaves the server."""
    achados = pacientes_pelo_telefone(fone)
    return achados[0]["id"] if len(achados) == 1 else None


def _tipo_pedido(w: dict) -> tuple[str, str]:
    """('novo'|'recorrente', the line the screens show)."""
    if w.get("tipo") == "recorrente":
        return "recorrente", "Sessão extra" if w.get("frequencia") == "unica" else "Novo horário fixo"
    return "novo", FREQ_TXT.get(w.get("frequencia") or "", "Primeira conversa")


def pedidos_pendentes(alternativas: bool = False) -> list[dict]:
    """The requests that came through the site and wait for the psychologist: who, what kind, the time asked for and
    whether it is still held. Contract for the day's list (pendências): `link` opens them."""
    agora = db.now()
    out = []
    m = None
    for w in db.rows("SELECT w.*, p.nome paciente_nome, p.status paciente_status FROM waitlist w LEFT JOIN patients p ON p.id = w.patient_id "
                     "WHERE w.origem = 'pagina' ORDER BY w.criado_em, w.id"):
        tipo, txt = _tipo_pedido(w)
        x = {"id": w["id"], "nome": w["nome"], "telefone": w["telefone"], "tipo": tipo, "frequencia": w.get("frequencia") or "",
             "pedido": txt, "patient_id": w["patient_id"] if w.get("paciente_nome") else None, "paciente_nome": w.get("paciente_nome"),
             "horario": w["horario"], "criado_em": w["criado_em"], "contatado_em": w["contatado_em"], "mensagem": w["mensagem"],
             "preferencia": w["preferencia"], "link": f"/agenda?aba=pedidos&p={w['id']}", "reserva_ate": None, "reservado": False,
             "passou": bool(w["horario"] and w["horario"] <= iso(agora)), "livre": None, "motivo": None, "serie_livre": None,
             # who the number matches on record (none, one, or a family sharing it): the psychologist confirms who it is
             "candidatos": [{"id": c["id"], "nome": c["nome"]} for c in pacientes_pelo_telefone(w["telefone"])] if tipo == "recorrente" else []}
        if w["horario"] and not x["passou"]:
            ate = reserva_ate(w)
            x["reserva_ate"], x["reservado"] = iso(ate), ate > agora
            dur = int(db.value("SELECT duracao FROM profile WHERE id = 1") or 50)
            conf = conflito(datetime.fromisoformat(w["horario"]), dur, ignorar_pedido=w["id"])
            x["livre"], x["motivo"] = conf is None, conf[0] if conf else None
            recorrente = (w.get("frequencia") or "") in PASSOS
            if x["livre"] and recorrente:
                n_oc = int(preferencias()["ocorrencias"])
                if m is None:
                    m = Mapa(agora.date(), agora.date() + timedelta(days=horizonte(n_oc)), agora)
                ok, _ = m.serie_livre(datetime.fromisoformat(w["horario"]), PASSOS[w["frequencia"]], n_oc, ignorar_pedido=w["id"])
                x["serie_livre"] = ok
        if alternativas:
            x["alternativas"] = _alternativas(w, agora)
            x["texto_oferta"] = _texto_oferta(w, x["alternativas"]) if x["alternativas"] else None
            x["texto_recusa"] = _texto_recusa(w)
        out.append(x)
    return out


def _texto_oferta(w: dict, alts: list[dict]) -> str:
    """Three other times, written for the psychologist's own WhatsApp."""
    pedido = f"O horário de {quando(w['horario'])} não vai dar, mas tenho estes" if w.get("horario") else "Tenho estes horários"
    fixo = (w.get("frequencia") or "") in PASSOS
    opcoes = "; ".join((x["fixo"] + f", começando em {ddmm(x['inicio'])}") if fixo and x.get("fixo") else x["texto"] for x in alts)
    return f"Oi, {primeiro(w['nome'])}. Aqui é {logic.psicologo()}, recebi o seu pedido pela minha página. {pedido}: {opcoes}. Algum serve para você?"


def _texto_recusa(w: dict) -> str:
    return (f"Oi, {primeiro(w['nome'])}. Aqui é {logic.psicologo()}. Agradeço o contato. No momento não consigo te atender "
            "nesse horário. Se quiser, me diga outros dias e horários que servem.")


def _alternativas(w: dict, agora: datetime, n: int = 3) -> list[dict]:
    freq = w.get("frequencia") or ""
    recorrente = freq in PASSOS
    pid = w["patient_id"] if w.get("paciente_nome") else None
    pref = None
    dados = db.loads(w.get("dados"), {}) or {}
    if dados.get("disponibilidade"):
        pref = dados["disponibilidade"]
    elif (w.get("preferencia") or "").strip():
        pref = w["preferencia"]
    exp = Expediente()
    r = melhores_horarios(semanas=2, preferencia=pref, recorrente=recorrente, frequencia=freq if recorrente else "semanal",
                          paciente=pid, n=n + 1, minimo_horas=exp.antecedencia if not pid else 2, ignorar_pedido=w["id"],
                          nome=primeiro(w["nome"]))
    return [x for x in r if x["inicio"] != w["horario"]][:n]


def _resolver_alertas(c, w: dict) -> None:
    c.execute("UPDATE alerts SET resolvido_em = ? WHERE resolvido_em IS NULL AND (titulo LIKE ? OR titulo LIKE ? OR titulo = ?)",
              (iso(db.now()), f"{w['nome']} quer marcar%", f"{w['nome']} pediu%", f"Horário oferecido para {w['nome']}"))


def _pedido(wid: int) -> dict:
    w = db.row("SELECT * FROM waitlist WHERE id = ?", wid)
    if not w:
        raise HTTPException(404, "Esse pedido não está mais na lista.")
    return w


@router.get("/agenda/pedidos")
def rota_pedidos():
    return pedidos_pendentes(alternativas=True)


@router.post("/agenda/pedidos/{wid}/confirmar")
def confirmar_pedido(wid: int, body: dict = Body(default={})):
    """Yes to a request: someone new becomes a patient with the first session (or the series, by the frequency they
    asked for); a patient gets the extra session, or their fixed time moves to the new one."""
    from . import main
    w = _pedido(wid)
    inicio = body.get("inicio") or w["horario"]
    if not inicio:
        raise HTTPException(422, "Escolha o dia e a hora da sessão.")
    forcar = bool(body.get("forcar"))
    pid = body.get("patient_id") or w.get("patient_id")  # "Já sou paciente" with a number on no record: the psychologist says who
    pid = int(pid) if pid and db.value("SELECT 1 FROM patients WHERE id = ?", int(pid)) else None
    # or says it is someone new after all (a slip on the page, a relative with no record): signed up like a first time
    novo = bool(body.get("novo")) and not pid and w.get("tipo") == "recorrente"
    if not pid and w.get("tipo") == "recorrente" and not novo:
        raise HTTPException(409, f"{w['nome']} disse que já é paciente, mas o WhatsApp não bate com nenhum cadastro. "
                                 "Escolha quem é, ou cadastre como pessoa nova, antes de confirmar.")
    if body.get("simular") and (not pid or (w.get("frequencia") or "") == "unica"):
        return {"feriados": []}  # only moving a fixed time is simulated; nothing else changes here
    if not pid:
        freq = w.get("frequencia") or ""
        repetir = int(body.get("repetir") or (12 if freq in PASSOS else 1))
        r = main.book_waitlist(wid, {"inicio": inicio, "repetir": repetir, "forcar": forcar, "novo": novo})
        with db.tx() as c:
            _resolver_alertas(c, w)
        return {**r, "novo": True}
    try:
        t = datetime.fromisoformat(str(inicio))
    except ValueError:
        raise HTTPException(422, "Confira o dia e a hora da sessão.") from None
    if (w.get("frequencia") or "") == "unica":
        r = main.create_appointment({"patient_id": pid, "inicio": inicio, "waitlist_id": wid, "repetir": 1, "forcar": forcar})
    else:
        fx = horario_fixo(pid)
        # from the week of the time asked for, only the sessions still ahead (as mover_serie moves them): the first one
        # lands exactly on the time asked for; one earlier today that is not closed yet stays where it was
        serie = db.rows("SELECT inicio FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio >= ? "
                        "AND inicio > ? AND iniciada_em IS NULL ORDER BY inicio", pid, _semana(t.date()).isoformat(), iso(db.now()))
        serie = [s for s in serie if fx and datetime.fromisoformat(s["inicio"]).weekday() == fx["dia"] and s["inicio"][11:16] == fx["hora"]]
        if fx and fx["recorrente"] and serie:
            if body.get("simular"):  # what the move would do, said before confirming (the holidays left without a session)
                return mover_serie({"patient_id": pid, "de_inicio": serie[0]["inicio"], "para_inicio": inicio, "forcar": True, "waitlist_id": wid, "simular": True})
            r = mover_serie({"patient_id": pid, "de_inicio": serie[0]["inicio"], "para_inicio": inicio, "forcar": forcar, "waitlist_id": wid})
            with db.tx() as c:
                c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
                logic.retirar_ofertas(c, wid)
        else:
            if body.get("simular"):
                return {"feriados": []}
            r = main.create_appointment({"patient_id": pid, "inicio": inicio, "waitlist_id": wid, "repetir": int(body.get("repetir") or 12),
                                         "forcar": forcar, "pular_feriados": bool(preferencias()["feriados"])})
    with db.tx() as c:
        _resolver_alertas(c, w)
    return {**r, "patient_id": pid, "novo": False}


@router.post("/agenda/pedidos/{wid}/recusar")
def recusar_pedido(wid: int):
    """No to a request: it leaves the list and the time it held is free again. The text to tell the person comes back."""
    w = _pedido(wid)
    with db.tx() as c:
        c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
        logic.retirar_ofertas(c, wid)
        _resolver_alertas(c, w)
        log(c, "psi", _me(), f"Recusou o pedido de {w['nome']} pela página" + (f" ({logic.dia_hora(w['horario'])})." if w["horario"] else "."))
    return {"ok": True, "texto_whatsapp": _texto_recusa(w), "telefone": w["telefone"]}


@router.post("/agenda/pedidos/{wid}/oferecer")
def oferecer_outros(wid: int):
    """"Oferecer outros horários": the text with three options, for the psychologist's own WhatsApp. Counts as an answer."""
    w = _pedido(wid)
    alts = _alternativas(w, db.now())
    if not alts:
        raise HTTPException(409, "Não achei outros horários livres nas próximas duas semanas.")
    texto = _texto_oferta(w, alts)
    with db.tx() as c:
        c.execute("UPDATE waitlist SET contatado_em = COALESCE(contatado_em, ?) WHERE id = ?", (iso(db.now()), wid))
        log(c, "psi", _me(), f"Ofereceu outros horários para {w['nome']}.")
    return {"texto_whatsapp": texto, "telefone": w["telefone"], "opcoes": alts}


# ------------------------------------------------------------------ moving a series, renewing it
def mover_serie(body: dict) -> dict:
    """The patient said yes to a new fixed time: every session ahead in the series (same weekday and time as
    `de_inicio`, from `a_partir`) moves by the same shift, the unpaid charges follow, the reminders go out again
    and the patient gets one message with the new time. A date whose new time falls on a holiday, when the
    psychologist leaves holidays out, has no session that week, as when a series is booked ("Pular os feriados"): it
    is called off with its unpaid charge, comes back in `feriados` and the message says it.
    `simular`: only what would happen (the screen says it before confirming), nothing changes."""
    pid = int(body["patient_id"])
    p = db.row("SELECT id, nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    try:
        de, para = datetime.fromisoformat(str(body["de_inicio"])), datetime.fromisoformat(str(body["para_inicio"]))
        a_partir = date.fromisoformat(str(body.get("a_partir") or de.date().isoformat())[:10])
    except (KeyError, ValueError):
        raise HTTPException(422, "Confira o horário de agora e o novo.") from None
    agora = db.now()
    if para <= agora:
        raise HTTPException(422, "O novo horário precisa ser daqui para a frente.")
    delta = para - de
    serie = [s for s in db.rows("SELECT id, inicio, duracao FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') "
                                "AND iniciada_em IS NULL AND inicio >= ? AND inicio > ? ORDER BY inicio", pid, a_partir.isoformat(), iso(agora))
             if datetime.fromisoformat(s["inicio"]).weekday() == de.weekday() and s["inicio"][11:16] == de.strftime("%H:%M")]
    if not serie:
        raise HTTPException(404, f"Nenhuma sessão de {p['nome']} {fixo_txt(de.weekday(), de.strftime('%H:%M'))} a partir de {ddmm(a_partir)}.")
    ids = frozenset(s["id"] for s in serie)
    ultimo = datetime.fromisoformat(serie[-1]["inicio"]) + delta
    m = Mapa(min(a_partir, para.date()), ultimo.date() + UM_DIA, agora)
    fer = {s["id"]: {"inicio": iso(novo), "feriado": nome} for s in serie
           if m.pref["feriados"] and (nome := feriado((novo := datetime.fromisoformat(s["inicio"]) + delta).date()))}
    if len(fer) == len(serie):
        raise HTTPException(409, f"Todas as datas no novo horário caem em feriado: {', '.join(ddmm(f['inicio']) for f in list(fer.values())[:3])}.")
    problemas, avisos = [], []
    wid = int(body["waitlist_id"]) if body.get("waitlist_id") else None  # a patient's own request for this new time
    for s in serie:
        novo = datetime.fromisoformat(s["inicio"]) + delta
        if s["id"] in fer:
            continue
        achados = m.sobre(novo, novo + timedelta(minutes=s["duracao"]), ignorar=ids, ignorar_pedido=wid)
        firmes = [it for it in achados if it.forte]
        if firmes:
            it = firmes[0]
            problemas.append(f"{ddmm(novo)} ({'sessão com ' + it.nome if it.tipo == 'sessao' else 'bloqueado'})")
        elif achados and not body.get("forcar"):
            avisos.append(f"{ddmm(novo)} ({achados[0].nome})")
    if problemas:
        raise HTTPException(409, f"Não dá para mudar: {', '.join(problemas[:3])} já {'está ocupado' if len(problemas) == 1 else 'estão ocupados'}.")
    if avisos:
        raise HTTPException(409, f"O novo horário cai em {', '.join(avisos[:3])}. Para mudar mesmo assim, confirme.")
    de_txt, para_txt = fixo_txt(de.weekday(), de.strftime("%H:%M")), fixo_txt(para.weekday(), para.strftime("%H:%M"))
    primeira = datetime.fromisoformat(next(s for s in serie if s["id"] not in fer)["inicio"]) + delta
    movidas = len(serie) - len(fer)
    if body.get("simular"):
        return {"movidas": movidas, "primeira": iso(primeira), "feriados": list(fer.values())}
    with db.tx() as c:
        for s in serie:
            novo = datetime.fromisoformat(s["inicio"]) + delta
            c.execute("UPDATE appointments SET inicio = ?, status = ?, confirmada_em = NULL, confirmada_por = '', lembrete_enviado_em = NULL WHERE id = ?",
                      (iso(novo), "cancelada" if s["id"] in fer else "agendada", s["id"]))
            if s["id"] in fer:
                c.execute("UPDATE charges SET cancelada_em = ?, pela_sessao = 1 WHERE appointment_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                          "AND informado_em IS NULL", (iso(agora), s["id"]))
                c.execute("UPDATE charges SET credito = 1 WHERE appointment_id = ? AND pago_em IS NOT NULL AND convenio_id IS NULL", (s["id"],))
            c.execute("DELETE FROM automation_runs WHERE chave IN (?, ?)", (f"lembrete24:{s['id']}", f"lembrete1h:{s['id']}"))
            logic.descartar_da_sessao(c, s["id"])  # a reminder or "marcada" not sent yet would give the old time
            c.execute("UPDATE charges SET descricao = ? WHERE appointment_id = ? AND descricao LIKE 'Sessão de %'", (f"Sessão de {novo.strftime('%d/%m')}", s["id"]))
            c.execute("UPDATE charges SET vencimento = ? WHERE appointment_id = ? AND pago_em IS NULL AND enviado_em IS NULL",
                      (novo.date().isoformat(), s["id"]))  # one billed to the plan keeps the batch's due day
            # a plan pays after its own term, as when a single session is rescheduled
            c.execute("UPDATE charges SET vencimento = date(vencimento, '+' || (SELECT prazo_dias FROM convenios WHERE id = charges.convenio_id) || ' days') "
                      "WHERE appointment_id = ? AND pago_em IS NULL AND enviado_em IS NULL AND convenio_id IN (SELECT id FROM convenios)", (s["id"],))
        feriados_txt = _juntar([f"{ddmm(f['inicio'])} ({f['feriado']})" for f in fer.values()]) if fer else ""
        log(c, "psi", _me(), f"Mudou o horário fixo de {p['nome']} {art('das', de_txt)} para {art('as', para_txt)}, a partir de {ddmm(primeira)} "
                             f"({movidas} {'sessão' if movidas == 1 else 'sessões'})." + (f" Sem sessão no feriado: {feriados_txt}." if fer else ""))
        logic.enviar(c, pid, "WhatsApp", "Novo horário das sessões",
                     f"Oi, {primeiro(p['nome'])}. Combinado: a partir de {quando(primeira)}, as nossas sessões passam para {art('as', para_txt)}."
                     + (f" {'Nos feriados de' if len(fer) > 1 else 'No feriado de'} {feriados_txt}, não temos sessão." if fer else ""), "agenda")
        aviso = _aviso_manual(c, pid)
        c.execute("DELETE FROM meta WHERE chave LIKE ? ", (f"agenda:proposta:%:{pid}",))
    return {"movidas": movidas, "ids": sorted(ids), "primeira": iso(primeira), "feriados": list(fer.values()), "aviso": aviso}


def _aviso_manual(c, pid: int) -> dict:
    """The message just queued for the patient, for the psychologist's own WhatsApp (no template sends it by itself):
    the same shape as main._aviso_paciente."""
    o = c.execute("SELECT id, texto FROM outbox WHERE patient_id = ? ORDER BY id DESC LIMIT 1", (pid,)).fetchone()
    p = c.execute("SELECT nome, telefone FROM patients WHERE id = ?", (pid,)).fetchone()
    return {"automatico": False, "texto": o["texto"] if o else "", "telefone": p["telefone"] or "", "outbox_id": o["id"] if o else None, "nome": p["nome"]}


@router.post("/agenda/mover-serie")
def rota_mover_serie(body: dict = Body(...)):
    return mover_serie(body)


def _renovacao(m: Mapa, pid: int, fx: dict, n: int) -> dict | None:
    """The next n sessions after the last one booked at the fixed time: which dates are free and which ones fall out."""
    if not fx or not fx.get("ultima"):
        return None
    passo = PASSOS.get(fx["frequencia"], 7)
    hora = _hm(fx["hora"], None)
    ult = datetime.fromisoformat(fx["ultima"])
    base = datetime.combine(ult.date(), hora) if ult.weekday() == fx["dia"] else None
    if base is None:
        d = ult.date() + UM_DIA
        while d.weekday() != fx["dia"]:
            d += UM_DIA
        base = datetime.combine(d, hora) - timedelta(days=passo)
    datas, fora = [], []
    for k in range(1, n + 1):
        t = base + timedelta(days=passo * k)
        nome_f = feriado(t.date()) if m.pref["feriados"] else None
        achados = m.sobre(t, t + timedelta(minutes=m.exp.dur))
        if nome_f:
            fora.append({"inicio": iso(t), "motivo": nome_f})
        elif achados:
            it = achados[0]
            fora.append({"inicio": iso(t), "motivo": {"sessao": f"sessão com {it.nome}", "bloqueio": "horário bloqueado", "evento": it.nome,
                                                       "pedido": f"reservado para {it.nome}"}[it.tipo]})
        else:
            datas.append(iso(t))
    return {"datas": datas, "fora": fora, "primeira": iso(base + timedelta(days=passo))}


@router.post("/agenda/renovar")
def renovar(body: dict = Body(...)):
    """More sessions of the same series, after the last one booked: the dates with a conflict (or a holiday, when the
    psychologist leaves those out) are skipped and listed."""
    from . import main
    pid = int(body["patient_id"])
    n = max(1, min(int(body.get("n") or 12), 26))
    fx = horario_fixo(pid)
    if not fx or not fx.get("ultima"):
        raise HTTPException(409, "Esse paciente não tem uma série marcada para renovar. Marque pela agenda.")
    agora = db.now()
    ult = max(agora.date(), datetime.fromisoformat(fx["ultima"]).date())
    m = Mapa(agora.date(), ult + timedelta(days=PASSOS.get(fx["frequencia"], 7) * (n + 1) + 7), agora)
    r = _renovacao(m, pid, fx, n)
    if not r or not r["datas"]:
        raise HTTPException(409, "Nenhuma das próximas datas está livre nesse horário.")
    passo = PASSOS.get(fx["frequencia"], 7)
    primeira = datetime.fromisoformat(r["datas"][0])
    ultima_alvo = datetime.fromisoformat(r["primeira"]) + timedelta(days=passo * (n - 1))
    repetir = (ultima_alvo - primeira).days // passo + 1
    res = main.create_appointment({"patient_id": pid, "inicio": r["datas"][0], "repetir": repetir, "pular_feriados": bool(m.pref["feriados"])})
    return {**res, "fora": r["fora"]}


# ------------------------------------------------------------------ the suggestions
def _dispensadas() -> set[str]:
    agora = iso(db.now())
    return {r["chave"][len("agenda:dispensa:"):] for r in db.rows("SELECT chave, valor FROM meta WHERE chave LIKE 'agenda:dispensa:%'") if r["valor"] > agora}


def _sug(chave, tipo, titulo, texto, prioridade, **kw) -> dict:
    return {"chave": chave, "tipo": tipo, "titulo": titulo, "texto": texto, "prioridade": int(prioridade),
            "impacto": "alto" if prioridade >= 70 else "medio" if prioridade >= 45 else "baixo", "acoes": [], **kw}


def _pac(p: dict) -> dict:
    return {"id": p["id"], "nome": p["nome"], "telefone": p.get("telefone") or ""}


def ocupacao(m: Mapa, de: date, ate: date) -> dict:
    """How full the days are against the working hours (lunch, blocks and events that hold the time left out)."""
    cap = ocup = 0.0
    por_dia = []
    for i in range((ate - de).days + 1):
        d = de + timedelta(days=i)
        c = m.exp.capacidade(d)
        if not c:
            continue
        j0, j1 = datetime.combine(d, m.exp.inicio), datetime.combine(d, m.exp.fim)
        fora = 0.0
        for it in {id(x): x for x in m.por_dia.get(d, ()) if x.tipo in ("bloqueio", "evento")}.values():
            fora += max(0.0, (min(it.fim, j1) - max(it.ini, j0)).total_seconds() / 3600)
        sess = m.sessoes_do_dia(d)
        h = sum((s.fim - s.ini).total_seconds() for s in sess) / 3600
        cap += max(0.0, c - fora)
        ocup += h
        por_dia.append({"data": d.isoformat(), "dia": d.weekday(), "sessoes": len(sess), "horas": round(h, 2), "capacidade": round(max(0.0, c - fora), 2)})
    return {"de": de.isoformat(), "ate": ate.isoformat(), "capacidade": round(cap, 1), "ocupadas": round(ocup, 1),
            "pct": round(ocup / cap, 3) if cap else 0.0, "por_dia": por_dia, "max_dia": int(m.pref["max_dia"])}


def _livres_fixos(m: Mapa, agora: datetime) -> list[datetime]:
    """The weekly fixed times free for the next repeats, starting in the next 7 days."""
    out = []
    for i in range(8):
        d = agora.date() + timedelta(days=i)
        for t in m.exp.inicios(d):
            if t > agora and m.livre(t) and m.serie_livre(t, 7, int(m.pref["ocorrencias"]))[0]:
                out.append(t)
    vistos, uniq = set(), []
    for t in sorted(out):
        if (t.weekday(), t.time()) not in vistos:
            vistos.add((t.weekday(), t.time()))
            uniq.append(t)
    return uniq


_cache: dict[str, tuple] = {}
_travas: dict[str, threading.Lock] = {}
_CACHE_SEGUNDOS = 600


def _assinatura() -> str:
    """Changes whenever something the suggestions read changes: the sessions (times, states, lengths), blocks, events,
    the waiting list, the patients (frequency, availability), the dismissed and proposed ones and the working hours;
    and every 10 minutes ("ainda hoje", "daqui a 2 dias" move with the clock). The day's record is not part of it: a
    reminder sent or a note saved leaves the suggestions as they were."""
    desde = (db.now().date() - timedelta(days=180)).isoformat()
    r = db.row(
        "SELECT (SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM appointments) n, "
        "(SELECT group_concat(x, ',') FROM (SELECT id || inicio || status || duracao || patient_id x FROM appointments WHERE inicio >= ? ORDER BY id)) s, "
        "(SELECT group_concat(x, ',') FROM (SELECT id || inicio || fim || motivo x FROM blocks WHERE fim >= ? ORDER BY id)) b, "
        "(SELECT group_concat(x, ',') FROM (SELECT id || inicio || COALESCE(fim, '') || repete || COALESCE(repete_ate, '') || excecoes || bloqueia "
        "  || dia_todo || tipo || titulo x FROM eventos ORDER BY id)) e, "
        "(SELECT group_concat(x, ',') FROM (SELECT id || COALESCE(horario, '') || COALESCE(contatado_em, '') || tipo || frequencia || preferencia "
        "  || COALESCE(patient_id, '') || dados || nome || telefone x FROM waitlist ORDER BY id)) w, "
        "(SELECT group_concat(x, ',') FROM (SELECT id || status || frequencia || disponibilidade || desde || nome || telefone x FROM patients ORDER BY id)) p, "
        "(SELECT group_concat(chave || valor, ',') FROM meta WHERE chave LIKE 'agenda:%') m, "
        "(SELECT COALESCE(horarios, '') || COALESCE(agenda_pref, '') || COALESCE(duracao, '') || COALESCE(mostrar_horarios, '') "
        "  || COALESCE(aceitando, '') || COALESCE(nome, '') FROM profile WHERE id = 1) f", desde, desde) or {}
    return hashlib.blake2b(repr((tuple(r.values()), iso(db.now())[:15])).encode(), digest_size=16).hexdigest()


def sugestoes(usar_cache: bool = True) -> dict:
    """Everything that could be better in the agenda, the most useful first, without the ones dismissed in the last 14 days.
    Worked out once at a time per consultório: a request that arrives while it is being worked out gets the previous
    answer (or waits for this one, when there is none yet)."""
    chave_cache = str(db.db_path())
    ass = _assinatura()
    feito = _cache.get(chave_cache)
    if usar_cache and feito and feito[0] == ass and _relogio.monotonic() - feito[1] < _CACHE_SEGUNDOS:
        return feito[2]
    trava = _travas.setdefault(chave_cache, threading.Lock())
    if not trava.acquire(blocking=not (usar_cache and feito)):
        return feito[2]
    try:
        feito = _cache.get(chave_cache)
        if usar_cache and feito and feito[0] == ass and _relogio.monotonic() - feito[1] < _CACHE_SEGUNDOS:
            return feito[2]
        r = _calcular_sugestoes()
        _cache[chave_cache] = (ass, _relogio.monotonic(), r)
        return r
    finally:
        trava.release()


def _calcular_sugestoes() -> dict:
    agora = db.now()
    hoje = agora.date()
    pref = preferencias()
    n_oc = int(pref["ocorrencias"])
    # far enough for every check below: 12 more monthly sessions after a series ending in 3 weeks, n_oc repeats
    m = Mapa(hoje, hoje + timedelta(days=max(30 * 7, horizonte(n_oc), 21 + PASSOS["mensal"] * 12 + 7)), agora)
    psi = logic.psicologo()
    dur = m.exp.dur
    out: list[dict] = []
    pacientes = {p["id"]: p for p in db.rows("SELECT id, nome, telefone, frequencia, disponibilidade, desde, status FROM patients")}
    fixos = {pid: horario_fixo(pid, agora) for pid, p in pacientes.items() if p["status"] == "ativo"}

    # ---------------------------------------------------------------- conflicts on the next 4 weeks
    limite = agora + timedelta(weeks=4)
    vistos_par = set()
    oferecidos: set[str] = set()
    for s in m.sessoes:
        if s.status not in FUTURAS or not (agora < s.ini <= limite):
            continue
        p = pacientes.get(s.patient_id) or {}
        nome_f = feriado(s.ini.date()) if pref["feriados"] else None
        sobre = [it for it in m.sobre(s.ini, s.fim) if it is not s and not (it.tipo == "sessao" and it.ref == s.ref)]
        problema = None
        for it in sobre:
            if it.tipo == "sessao":
                par = tuple(sorted((s.ref, it.ref)))
                if par in vistos_par:
                    continue
                vistos_par.add(par)
                problema = ("sessao", f"Duas sessões ao mesmo tempo: {primeiro(s.nome)} e {primeiro(it.nome)}, {quando(s.ini)}",
                            "Uma delas precisa mudar de horário.")
            elif it.tipo == "evento":
                problema = ("evento", f"A sessão de {primeiro(s.nome)} coincide com o evento {it.nome}", f"{quando(s.ini).capitalize()}. O evento ocupa esse horário.")
            elif it.tipo == "bloqueio":
                problema = ("bloqueio", f"A sessão de {primeiro(s.nome)} está num horário bloqueado", f"{quando(s.ini).capitalize()}: {it.nome or 'bloqueio'}.")
            if problema:
                break
        if not problema and nome_f:
            problema = ("feriado", f"A sessão de {primeiro(s.nome)} cai no feriado", f"{quando(s.ini).capitalize()} é {nome_f}.")
        if not problema:
            continue
        # other times in the same week (the patient's availability first); a time already offered to another conflict
        # comes only when the week has no other, so two sessions of the same batch aren't sent to the same slot
        def na_semana(evitar: set[str]) -> list[dict]:
            return [o for o in melhores_horarios(semanas=1, paciente=s.patient_id, n=8, ignorar=s.ref, mapa=m, minimo_horas=2,
                                                 inicio_min=_semana(s.ini.date()), evitar=evitar)
                    if _semana(date.fromisoformat(o["inicio"][:10])) == _semana(s.ini.date())]
        opcoes = na_semana(oferecidos)[:3]
        if len(opcoes) < 3 and oferecidos:
            opcoes += [o for o in na_semana(set()) if o["inicio"] in oferecidos][:3 - len(opcoes)]
        oferecidos |= {o["inicio"] for o in opcoes[:2]}
        sug = _sug(f"conflito:{s.ref}:{problema[0]}", "conflito", problema[1], problema[2], 95 - (s.ini.date() - hoje).days,
                   paciente=_pac(p) if p else None, sessao={"id": s.ref, "inicio": iso(s.ini)}, opcoes=opcoes)
        # first ask the patient (one of the times, or another that week), then move: the screen confirms before moving
        sug["acoes"] = []
        if p.get("telefone"):
            horas = " ou ".join(o["texto"] for o in opcoes[:2])
            texto = (f"Oi, {primeiro(s.nome)}. Aqui é {psi}. Vou precisar mudar a nossa sessão de {quando(s.ini)}. "
                     + (f"Você consegue {horas}?" if horas else "Você teria outro horário nessa semana?"))
            sug["acoes"].append({"tipo": "whatsapp", "rotulo": f"Propor a {primeiro(s.nome)} pelo WhatsApp", "telefone": p["telefone"], "texto": texto})
        sug["acoes"] += [{"tipo": "remarcar", "rotulo": f"Passar para {o['texto']}", "appointment_id": s.ref, "inicio": o["inicio"]} for o in opcoes[:2]]
        sug["acoes"].append({"tipo": "abrir", "rotulo": "Ver na agenda", "link": f"/agenda?semana={_semana(s.ini.date()).isoformat()}&sessao={s.ref}"})
        out.append(sug)

    # ---------------------------------------------------------------- series about to end, and patients with nothing ahead
    for pid, fx in fixos.items():
        p = pacientes[pid]
        if fx and fx["recorrente"] and fx["ultima"]:
            ult = datetime.fromisoformat(fx["ultima"])
            faltam = (ult.date() - hoje).days
            if 0 <= faltam <= 21:
                ren = _renovacao(m, pid, fx, 12)
                if ren and ren["datas"]:
                    n_ok = len(ren["datas"])
                    semanal = fx["frequencia"] not in ("quinzenal", "mensal")
                    cada = "" if semanal else (" a cada 15 dias" if fx["frequencia"] == "quinzenal" else " a cada 4 semanas")
                    texto = f"A última sessão marcada é {quando(ult)}. " + (
                        "As próximas 12 datas estão livres." if not ren["fora"] else
                        f"{n_ok} das próximas 12 estão livres; " + ("fica" if len(ren["fora"]) == 1 else "ficam") + " de fora "
                        + _juntar([f"{ddmm(f['inicio'])} ({f['motivo']})" for f in ren["fora"][:3]]) + ".")
                    sug = _sug(f"serie:{pid}:{ult.date().strftime('%Y%m%d')}", "serie",
                               f"Renovar a série de {primeiro(p['nome'])} (mais {n_ok} {fixo_txt(fx['dia'], fx['hora'])})" if semanal else
                               f"Renovar a série de {primeiro(p['nome'])} (mais {n_ok} sessões, {fixo_txt(fx['dia'], fx['hora'])}{cada})", texto,
                               85 - faltam, paciente=_pac(p), datas=ren["datas"], fora=ren["fora"])
                    sug["acoes"] = [{"tipo": "renovar", "rotulo": f"Renovar {n_ok} {'sessão' if n_ok == 1 else 'sessões'}", "patient_id": pid, "n": 12}]
                    out.append(sug)
        tem_futura = any(s.patient_id == pid and s.status in FUTURAS and s.ini > agora for s in m.sessoes)
        if not tem_futura and p["status"] == "ativo":
            ultima = db.value("SELECT MAX(inicio) FROM appointments WHERE patient_id = ? AND status IN ('realizada', 'faltou') AND inicio <= ?", pid, iso(agora))
            opcoes = melhores_horarios(semanas=2, paciente=pid, n=3, mapa=m, minimo_horas=2)
            if fx:  # the fixed time first, when it is free
                t = proxima_no_fixo(m, fx, agora + timedelta(hours=2))
                if t and all(o["inicio"] != iso(t) for o in opcoes):
                    opcoes = [{"inicio": iso(t), "pontos": 999, "motivos": [f"No horário de sempre ({fx['texto']})"], "avisos": [], "texto": quando(t), "fixo": fx["texto"]}] + opcoes[:2]
            dias = (hoje - datetime.fromisoformat(ultima).date()).days if ultima else None
            foi = "hoje" if dias == 0 else "ontem" if dias == 1 else f"há {dias} dias"
            texto = ((f"A última sessão foi {foi}." + (f" O horário de costume: {fx['texto']}." if fx else ""))
                     if ultima else "Ainda não tem nenhuma sessão marcada.")
            sug = _sug(f"semproxima:{pid}", "semproxima", f"{primeiro(p['nome'])} está sem próxima sessão", texto,
                       75 if ultima and dias is not None and dias <= 21 else 62, paciente=_pac(p), opcoes=opcoes)
            sug["acoes"] = [{"tipo": "marcar", "rotulo": f"Marcar {o['texto']}", "patient_id": pid, "inicio": o["inicio"]} for o in opcoes[:3]]
            out.append(sug)

    # ---------------------------------------------------------------- the waiting list against fixed times free
    # someone already in care who asked through the page is not waiting for a first place: Pedidos do site answers them
    espera = [w for w in db.rows("SELECT * FROM waitlist ORDER BY criado_em, id") if w.get("tipo") != "recorrente" and not w.get("patient_id")]
    reservados = {r["id"] for r in reservas(agora)}
    ofertas: set[tuple] = set()  # (waitlist id, time, weekday) already offered above: a hole there is not suggested again
    for w in espera:
        if w["id"] in reservados:
            continue  # a request holding its time: the Pedidos tab answers it
        dados = db.loads(w.get("dados"), {}) or {}
        disp = disponibilidade(dados.get("disponibilidade")) or disponibilidade(w.get("preferencia") or "")
        if not disp:
            continue
        freq = dados.get("frequencia") if dados.get("frequencia") in PASSOS else (w.get("frequencia") if w.get("frequencia") in PASSOS else "semanal")
        dias_lista = (hoje - datetime.fromisoformat(w["criado_em"]).date()).days
        na_lista = (f"{w['nome']} entrou na lista de espera hoje" if dias_lista <= 0 else
                    f"{w['nome']} está na lista de espera há {dias_lista} {'dia' if dias_lista == 1 else 'dias'}") + f" e pode {disp_txt(disp)}"
        achados = melhores_horarios(semanas=2, preferencia=disp, recorrente=True, frequencia=freq, n=3, mapa=m, estrito=True,
                                    minimo_horas=24, nome=primeiro(w["nome"]))
        if achados:
            o = achados[0]
            t = datetime.fromisoformat(o["inicio"])
            texto_zap = (f"Oi, {primeiro(w['nome'])}. Aqui é {psi}. Abriu um horário fixo: {fixo_txt(t.weekday(), t.strftime('%H:%M'))}, "
                         f"começando em {ddmm(t)}. Quer ficar com ele?")
            sug = _sug(f"espera:{w['id']}:{t.strftime('%w%H%M')}", "espera", f"Oferecer {DIAS[t.weekday()]} às {hora_txt(t)} para {primeiro(w['nome'])}",
                       f"{na_lista}. O horário {art('das', fixo_txt(t.weekday(), t.strftime('%H:%M')))} fica livre nas próximas {n_oc} "
                       f"{'semanas' if freq == 'semanal' else 'vezes'}.",
                       70 + min(10, dias_lista // 3), espera={"id": w["id"], "nome": w["nome"], "telefone": w["telefone"]}, opcoes=achados)
            sug["acoes"] = [{"tipo": "whatsapp", "rotulo": "Oferecer pelo WhatsApp", "telefone": w["telefone"], "texto": texto_zap, "waitlist_id": w["id"]},
                            {"tipo": "espera", "rotulo": f"Marcar {primeiro(w['nome'])}: {fixo_txt(t.weekday(), t.strftime('%H:%M'))}", "waitlist_id": w["id"],
                             "inicio": o["inicio"], "repetir": 12}]
            out.append(sug)
            ofertas |= {(w["id"], x["inicio"][11:16], datetime.fromisoformat(x["inicio"]).weekday()) for x in achados}
        else:
            chave = f"remanejar:w{w['id']}"
            ops = remanejamentos(disp, freq, w["nome"], chave, mapa=m, limite=2)
            if ops:
                o = ops[0]
                sug = _sug(chave, "remanejar", o["titulo"],
                           f"{na_lista}, mas nenhum horário fixo está livre aí. " + ("Mais de um paciente muda: proponha um de cada vez." if o["movimentos"] > 1 else ""),
                           66 - 4 * (o["movimentos"] - 1) - 4 * o["confirmar"], espera={"id": w["id"], "nome": w["nome"], "telefone": w["telefone"]},
                           passos=o["passos"], destino={**o["destino"], "waitlist_id": w["id"], "nome": w["nome"], "repetir": 12}, outras=ops[1:])
                out.append(sug)

    # ---------------------------------------------------------------- holes, full days and days without a pause (2 weeks)
    moveis = {x["id"]: x for x in moviveis(m)}
    buracos: dict[tuple, list] = {}
    for i in range(1, 15):
        d = hoje + timedelta(days=i)
        dia = m.sessoes_do_dia(d)
        for a, b in zip(dia, dia[1:]):
            vao = b.ini - a.fim
            meio = b.ini - timedelta(minutes=m.exp.passo)
            if timedelta(minutes=dur) <= vao < timedelta(minutes=dur + m.exp.passo) and meio >= a.fim and not m.exp.no_almoco(meio) and m.livre(meio):
                buracos.setdefault((meio.weekday(), meio.strftime("%H:%M")), []).append((meio, a, b))
        if len(dia) > int(pref["max_dia"]) or _sem_pausa(dia, dur, int(pref["pausa_horas"] or 0)):
            sug = _dia_cheio(m, d, dia, moveis, pref, psi)
            if sug:
                out.append(sug)
    for (wd, hh), lista in buracos.items():
        meio, a, b = lista[0]
        toda = len(lista) > 1
        sug = _buraco(m, meio, a, b, toda, moveis, espera, reservados, psi, n_oc, ofertas)
        if sug:
            out.append(sug)

    # ---------------------------------------------------------------- two fortnightly patients sharing one time
    quinz = [x for x in moveis.values() if x["frequencia"] == "quinzenal"]
    for a in quinz:
        for b in quinz:
            if a["id"] >= b["id"] or (a["fixo"]["dia"], a["fixo"]["hora"]) == (b["fixo"]["dia"], b["fixo"]["hora"]):
                continue
            sug = _quinzenais(m, a, b, psi) or _quinzenais(m, b, a, psi)
            if sug:
                out.append(sug)

    # ---------------------------------------------------------------- missed sessions at the same time
    for pid, p in pacientes.items():
        if p["status"] != "ativo":
            continue
        ult6 = db.rows("SELECT inicio, status FROM appointments WHERE patient_id = ? AND status IN ('realizada', 'faltou') AND inicio <= ? "
                       "ORDER BY inicio DESC LIMIT 6", pid, iso(agora))
        faltas = [x for x in ult6 if x["status"] == "faltou"]
        if len(faltas) >= 2:
            slots = Counter((datetime.fromisoformat(x["inicio"]).weekday(), x["inicio"][11:16]) for x in faltas)
            (wd, hh), k = slots.most_common(1)[0]
            if k >= 2:
                opcoes = melhores_horarios(semanas=2, paciente=pid, recorrente=True, frequencia=p["frequencia"] if p["frequencia"] in PASSOS else "semanal",
                                           n=3, mapa=m, minimo_horas=24)
                texto_zap = (f"Oi, {primeiro(p['nome'])}. Aqui é {psi}. Tenho percebido que o horário {art('das', fixo_txt(wd, hh))} tem ficado difícil. "
                             "Quer conversar sobre outro horário fixo?")
                sug = _sug(f"faltas:{pid}:{wd}{hh.replace(':', '')}", "faltas", f"{primeiro(p['nome'])} faltou {k} das últimas {len(ult6)} sessões",
                           f"As faltas foram {art('nas', fixo_txt(wd, hh))}. Vale conversar sobre outro horário.", 48 + 4 * k, paciente=_pac(p), opcoes=opcoes)
                sug["acoes"] = [{"tipo": "whatsapp", "rotulo": "Conversar pelo WhatsApp", "telefone": p["telefone"], "texto": texto_zap}]
                out.append(sug)

    # ---------------------------------------------------------------- how full the week is
    seg = _semana(hoje)
    ocup = ocupacao(m, max(hoje, seg), seg + timedelta(days=6))
    prox = ocupacao(m, seg + timedelta(days=7), seg + timedelta(days=13))
    fixos_livres = _livres_fixos(m, agora)
    perfil = db.row("SELECT mostrar_horarios, aceitando FROM profile WHERE id = 1") or {}
    if prox["capacidade"] and prox["pct"] < 0.7 and len(fixos_livres) >= 3 and not perfil.get("mostrar_horarios"):
        texto = (f"A próxima semana está {round(prox['pct'] * 100)}% ocupada e há {len(fixos_livres)} horários livres toda semana. "
                 "Com os horários à mostra na sua página, quem chega já escolhe um, e você confirma com um clique.")
        sug = _sug(f"ocupacao:{(seg + timedelta(days=7)).strftime('%Y%m%d')}", "ocupacao", "Mostrar seus horários livres no site", texto, 35)
        sug["acoes"] = ([{"tipo": "perfil", "rotulo": "Mostrar os horários na página", "campos": {"mostrar_horarios": True}}] if perfil.get("aceitando", 1)
                        else [{"tipo": "abrir", "rotulo": "Abrir Link na bio", "link": "/divulgacao?aba=bio"}])
        out.append(sug)

    fora = _dispensadas()
    lista = sorted((s for s in out if s["chave"] not in fora), key=lambda s: -s["prioridade"])
    unicas, vistas = [], set()
    for s in lista:
        if s["chave"] not in vistas:
            vistas.add(s["chave"])
            unicas.append(s)
    return {"sugestoes": unicas, "ocupacao": ocup, "proxima_semana": prox, "fixos_livres": [iso(t) for t in fixos_livres],
            "preferencias": pref, "dispensadas": len(fora), "agora": iso(agora)}


def _sem_pausa(dia: list[Item], dur: int, horas: int) -> tuple[datetime, datetime] | None:
    if not horas:
        return None
    ri = rf = None
    for s in dia:
        if rf is None or s.ini - rf >= timedelta(minutes=dur):
            if ri is not None and rf - ri > timedelta(hours=horas):
                return ri, rf
            ri, rf = s.ini, s.fim
        else:
            rf = max(rf, s.fim)
    return (ri, rf) if ri is not None and rf - ri > timedelta(hours=horas) else None


def _passo_sessao(s: Item, t: datetime, telefone: str, psi: str, confirmar: bool) -> dict:
    texto = (f"Oi, {primeiro(s.nome)}. Aqui é {psi}. Você conseguiria passar a nossa sessão de {quando(s.ini)} para {quando(t)}? "
             "Se não der, tudo bem, mantemos como está.")
    return {"modo": "sessao", "patient_id": s.patient_id, "nome": s.nome, "telefone": telefone, "appointment_id": s.ref,
            "de_inicio": iso(s.ini), "para_inicio": iso(t), "de_txt": quando(s.ini), "para_txt": quando(t), "confirmar": confirmar,
            "texto_whatsapp": texto, "proposta_em": None}


def _dia_cheio(m: Mapa, d: date, dia: list[Item], moveis: dict, pref: dict, psi: str) -> dict | None:
    """A day over the limit (or a long stretch without a pause): one session that could go to a lighter day of the
    same week, inside that patient's availability."""
    excesso = len(dia) > int(pref["max_dia"])
    corrida = _sem_pausa(dia, m.exp.dur, int(pref["pausa_horas"] or 0))
    titulo = (f"{DIAS[d.weekday()].capitalize()}, {ddmm(d)} tem {len(dia)} sessões" if excesso
              else f"{DIAS[d.weekday()].capitalize()}, {ddmm(d)} tem {_horas(corrida[1] - corrida[0])} seguidas sem pausa")
    texto = (f"O seu máximo é {pref['max_dia']} por dia." if excesso else
             f"Das {hora_txt(corrida[0])} às {hora_txt(corrida[1])}. Uma pausa a cada {pref['pausa_horas']} horas ajuda a chegar inteiro na última sessão.")
    candidatos = dia if excesso else [s for s in dia if corrida[0] <= s.ini < corrida[1]]
    seg = _semana(d)
    melhor = None
    for s in candidatos:
        pac = moveis.get(s.patient_id)
        disp = pac["disp"] if pac else disponibilidade(db.value("SELECT disponibilidade FROM patients WHERE id = ?", s.patient_id))
        if not disp:
            continue
        for i in range(7):
            alvo = seg + timedelta(days=i)
            if alvo == d or alvo <= m.agora.date() + timedelta(days=1):
                continue
            n_alvo = len(m.sessoes_do_dia(alvo))
            if n_alvo + 1 > int(pref["max_dia"]) - 1:
                continue
            for t in m.exp.inicios(alvo):
                if dentro(disp, t) and m.livre(t) and not (pref["feriados"] and feriado(alvo)):
                    pts = (len(dia) - n_alvo) * 3 + (10 if any(abs((x.fim - t).total_seconds()) < 3600 for x in m.sessoes_do_dia(alvo)) else 0)
                    if melhor is None or pts > melhor[0]:
                        melhor = (pts, s, t)
    if not melhor:
        return None
    _, s, t = melhor
    tel = db.value("SELECT telefone FROM patients WHERE id = ?", s.patient_id) or ""
    return _sug(f"cheio:{d.strftime('%Y%m%d')}", "cheio", titulo,
                texto + f" Passar {primeiro(s.nome)} para {quando(t)} deixa o dia mais leve, dentro da disponibilidade de {primeiro(s.nome)}.",
                58, passos=[_passo_sessao(s, t, tel, psi, False)])


def _buraco(m: Mapa, meio: datetime, a: Item, b: Item, toda: bool, moveis: dict, espera: list, reservados: set, psi: str, n_oc: int,
            ofertas: set) -> dict | None:
    """One empty time between two sessions: a neighbour who could move into it (closing it without opening another),
    or someone on the waiting list who can come then."""
    quando_txt = fixo_txt(meio.weekday(), meio.strftime("%H:%M")) if toda else quando(meio)
    titulo_base = (f"Intervalo vago toda semana: {DIAS_PLURAL[meio.weekday()]}, das {hora_txt(meio)} às {hora_txt(b.ini)}" if toda
                   else f"Intervalo vago {quando(meio)}, entre {primeiro(a.nome)} e {primeiro(b.nome)}")
    # someone waiting who can come then, every week
    for w in espera:
        if w["id"] in reservados or (w["id"], meio.strftime("%H:%M"), meio.weekday()) in ofertas:
            continue
        dados = db.loads(w.get("dados"), {}) or {}
        disp = disponibilidade(dados.get("disponibilidade")) or disponibilidade(w.get("preferencia") or "")
        if disp and dentro(disp, meio) and m.serie_livre(meio, 7, n_oc)[0]:
            texto_zap = f"Oi, {primeiro(w['nome'])}. Aqui é {psi}. Abriu um horário: {fixo_txt(meio.weekday(), meio.strftime('%H:%M'))}, começando em {ddmm(meio)}. Quer ficar com ele?"
            sug = _sug(f"buraco:{meio.strftime('%w%H%M')}:w{w['id']}", "buraco", titulo_base,
                       f"{w['nome']}, da lista de espera, pode nesse horário. Oferecer ocupa o intervalo vago e traz alguém novo.", 60,
                       espera={"id": w["id"], "nome": w["nome"], "telefone": w["telefone"]})
            sug["acoes"] = [{"tipo": "whatsapp", "rotulo": f"Oferecer a {primeiro(w['nome'])}", "telefone": w["telefone"], "texto": texto_zap, "waitlist_id": w["id"]},
                            {"tipo": "espera", "rotulo": f"Marcar {primeiro(w['nome'])}", "waitlist_id": w["id"], "inicio": iso(meio), "repetir": 12}]
            return sug
    # a neighbour moving into it: b one slot earlier (nothing right after b) or a one slot later (nothing right before a)
    dia = m.sessoes_do_dia(meio.date())
    for viz, outro_lado in ((b, [s for s in dia if timedelta(0) <= s.ini - b.fim < timedelta(minutes=m.exp.dur)]),
                            (a, [s for s in dia if timedelta(0) <= a.ini - s.fim < timedelta(minutes=m.exp.dur)])):
        if outro_lado:
            continue  # moving it would open another hole
        pac = moveis.get(viz.patient_id)
        if not pac or not pac["disp"] or not dentro(pac["disp"], meio):
            continue
        fx = pac["fixo"]
        if toda and viz.ini.weekday() == fx["dia"] and viz.ini.strftime("%H:%M") == fx["hora"]:
            mud = _mudanca(m, pac, meio.weekday(), meio.time(), m.agora.date() + timedelta(days=7), n_oc, set())
            if not mud:
                continue
            de_txt, para_txt = fixo_txt(fx["dia"], fx["hora"]), fixo_txt(meio.weekday(), meio.strftime("%H:%M"))
            return _sug(f"buraco:{meio.strftime('%w%H%M')}:p{pac['id']}", "buraco", titulo_base,
                        f"Mover {primeiro(pac['nome'])} {art('das', de_txt)} para {art('as', para_txt)} ocupa o intervalo vago toda semana, dentro da disponibilidade de {primeiro(pac['nome'])}.",
                        52, passos=[_passo_mover(pac, mud, de_txt, para_txt, f"buraco:{meio.strftime('%w%H%M')}:p{pac['id']}", psi)])
        if not toda and viz.ini > m.agora + timedelta(days=2):
            return _sug(f"buraco:{meio.strftime('%Y%m%d%H%M')}:s{viz.ref}", "buraco", titulo_base,
                        f"Passar a sessão de {primeiro(viz.nome)} de {quando(viz.ini)} para {quando(meio)} ocupa o intervalo vago, dentro da disponibilidade de {primeiro(viz.nome)}.",
                        40, passos=[_passo_sessao(viz, meio, pac["telefone"], psi, False)])
    return None


def _quinzenais(m: Mapa, a: dict, b: dict, psi: str) -> dict | None:
    """b (fortnightly) could come at a's time in the weeks a doesn't: b's own time is then free every week."""
    n = 4
    sa, sb = a["fixo"], b["fixo"]
    ha = _hm(sa["hora"], None)
    if ha is None:
        return None
    desde = m.agora.date() + timedelta(days=7)
    mud = _mudanca(m, {**b, "frequencia": "quinzenal"}, sa["dia"], ha, desde, n, set())
    if not mud:
        return None
    # b's time must be empty in the other weeks too, or nothing is gained
    livre_sempre = all(m.livre(x.ini + timedelta(days=7), ignorar=mud["sai"]) for x in b["serie"][:3])
    if not livre_sempre:
        return None
    if b["disp"] and not dentro(b["disp"], mud["para"]):
        return None
    de_txt, para_txt = fixo_txt(sb["dia"], sb["hora"]), fixo_txt(sa["dia"], sa["hora"])
    chave = f"quinzenal:{a['id']}:{b['id']}"
    return _sug(chave, "quinzenal", f"{primeiro(a['nome'])} e {primeiro(b['nome'])} podem dividir {art('as', para_txt)}",
                f"{primeiro(a['nome'])} e {primeiro(b['nome'])} vêm a cada 15 dias, em semanas alternadas. Com {primeiro(b['nome'])} {art('nas', para_txt)}, {art('as', de_txt)} ficam livres toda semana "
                "para um paciente novo.", 42 - (0 if b["disp"] else 6), passos=[_passo_mover(b, mud, de_txt, para_txt, chave, psi)])


def sugestoes_resumo() -> list[dict]:
    """Contract for the day's list (pendências): the suggestions as short items, the most useful first."""
    return [{"chave": s["chave"], "titulo": s["titulo"], "texto": s["texto"], "link": f"/agenda?aba=sugestoes&s={s['chave']}",
             "prioridade": s["prioridade"]} for s in sugestoes()["sugestoes"]]


@router.get("/agenda/sugestoes")
def rota_sugestoes():
    from .main import _Json  # late: main imports this module. A long answer, written as JSON in this thread
    return _Json(sugestoes())


@router.post("/agenda/sugestoes/{chave}/dispensar")
def dispensar(chave: str):
    if not re.fullmatch(r"[a-z]+:[A-Za-z0-9:_-]{1,80}", chave):
        raise HTTPException(422, "Sugestão desconhecida.")
    with db.tx() as c:
        c.execute("INSERT INTO meta (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
                  (f"agenda:dispensa:{chave}", iso(db.now() + timedelta(days=14))))
        c.execute("DELETE FROM meta WHERE chave LIKE 'agenda:dispensa:%' AND valor < ?", (iso(db.now()),))
    return {"ok": True}


@router.post("/agenda/sugestoes/{chave}/proposta")
def registrar_proposta(chave: str, body: dict = Body(...)):
    """The psychologist opened WhatsApp with the proposal for this patient: the suggestion shows "proposto"."""
    if not re.fullmatch(r"[a-z]+:[A-Za-z0-9:_-]{1,80}", chave):
        raise HTTPException(422, "Sugestão desconhecida.")
    pid = int(body["patient_id"])
    nome = db.value("SELECT nome FROM patients WHERE id = ?", pid)
    if not nome:
        raise HTTPException(404, "Paciente não encontrado.")
    with db.tx() as c:
        c.execute("INSERT INTO meta (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
                  (f"agenda:proposta:{chave}:{pid}", iso(db.now())))
        log(c, "psi", _me(), f"Propôs a {nome} uma mudança de horário pelo WhatsApp.")
    return {"ok": True}


# ------------------------------------------------------------------ where to fit someone
@router.get("/agenda/melhores")
def rota_melhores(patient_id: int | None = None, waitlist_id: int | None = None, recorrente: bool = False, frequencia: str = "",
                  semanas: int = 2, n: int = 5, ignorar: int | None = None, perto: str = ""):
    """The best times for a patient, someone on the waiting list or anyone (none of them): with the fixed time first.
    `perto` (a day): from the week of that day on, not from today: a session two weeks ahead moves near its own date."""
    agora = db.now()
    try:
        inicio_min = max(agora.date(), _semana(date.fromisoformat(perto[:10]))) if perto else None
    except ValueError:
        inicio_min = None
    pref, nome, freq = None, "", frequencia
    fx = None
    if patient_id:
        p = db.row("SELECT nome, frequencia, disponibilidade FROM patients WHERE id = ?", patient_id)
        if not p:
            raise HTTPException(404, "Paciente não encontrado.")
        freq = freq or p["frequencia"]
        fx = horario_fixo(patient_id, agora)
    elif waitlist_id:
        w = _pedido(waitlist_id)
        dados = db.loads(w.get("dados"), {}) or {}
        pref = dados.get("disponibilidade") or (w.get("preferencia") or None)
        nome = primeiro(w["nome"])
        freq = freq or (dados.get("frequencia") if dados.get("frequencia") in PASSOS else w.get("frequencia") or "semanal")
    freq = freq if freq in PASSOS else "semanal"
    semanas = max(1, min(int(semanas), 6))
    base = inicio_min or agora.date()
    m = Mapa(agora.date(), base + timedelta(days=semanas * 7 + PASSOS[freq] * int(preferencias()["ocorrencias"]) + 7), agora)
    lista = melhores_horarios(semanas=semanas, preferencia=pref, recorrente=recorrente, frequencia=freq, paciente=patient_id,
                              n=max(1, min(int(n), 10)), mapa=m, ignorar=ignorar, nome=nome, ignorar_pedido=waitlist_id, inicio_min=inicio_min)
    depois = max(agora, datetime.combine(inicio_min, time())) if inicio_min else agora
    prox_fixo = proxima_no_fixo(m, fx, depois, ignorar={ignorar} if ignorar else frozenset()) if fx else None
    return {"melhores": lista, "fixo": {**fx, "proxima_livre": iso(prox_fixo) if prox_fixo else None} if fx else None, "frequencia": freq}


@router.get("/agenda/encaixe")
def encaixe(patient_id: int | None = None, waitlist_id: int | None = None, frequencia: str = "", disponibilidade_json: str = ""):
    """Where someone with a fixed time fits: the free fixed times inside what they can and, when there is none, which
    patients could move to make room (remanejamento)."""
    agora = db.now()
    nome, disp, freq, chave = "alguém novo", None, frequencia, "remanejar:novo"
    if patient_id:
        p = db.row("SELECT nome, frequencia, disponibilidade FROM patients WHERE id = ?", patient_id)
        if not p:
            raise HTTPException(404, "Paciente não encontrado.")
        nome, disp, freq, chave = p["nome"], disponibilidade(p["disponibilidade"]), freq or p["frequencia"], f"remanejar:p{patient_id}"
    elif waitlist_id:
        w = _pedido(waitlist_id)
        dados = db.loads(w.get("dados"), {}) or {}
        nome, chave = w["nome"], f"remanejar:w{waitlist_id}"
        disp = disponibilidade(dados.get("disponibilidade")) or disponibilidade(w.get("preferencia") or "")
        freq = freq or (dados.get("frequencia") if dados.get("frequencia") in PASSOS else w.get("frequencia") or "semanal")
    if disponibilidade_json:
        disp = disponibilidade(disponibilidade_json) or disp
    freq = freq if freq in PASSOS else "semanal"
    m = Mapa(agora.date(), agora.date() + timedelta(days=horizonte(preferencias()["ocorrencias"])), agora)
    lista = melhores_horarios(semanas=2, preferencia=disp_json(disp) if disp else None, recorrente=True, frequencia=freq,
                              paciente=None, n=5, mapa=m, estrito=bool(disp), minimo_horas=24, nome="" if nome == "alguém novo" else primeiro(nome))
    ops = remanejamentos(disp, freq, nome, chave, mapa=m, excluir=patient_id) if disp and not lista else []
    return {"nome": nome, "disponibilidade": disp_json(disp), "disponibilidade_txt": disp_txt(disp), "frequencia": freq,
            "melhores": lista, "remanejamentos": ops, "chave": chave}


@router.post("/agenda/conferir")
def conferir(body: dict = Body(...)):
    """Before booking: each date of the series and what is there. `firme`: it will be skipped; otherwise the psychologist
    may book over it (an event, a held request); a holiday is skipped only when asked. `frequencia`: the step the screen
    picked, as POST /appointments takes it (otherwise the patient's own)."""
    pid = int(body["patient_id"]) if body.get("patient_id") else None
    inicio = datetime.fromisoformat(str(body["inicio"]))
    p = db.row("SELECT frequencia, nome FROM patients WHERE id = ?", pid) if pid else None
    exp = Expediente()
    dur = int(body.get("duracao") or exp.dur)
    repetir = max(1, min(int(body.get("repetir") or 1), 26))
    if body.get("frequencia") and str(body["frequencia"]) not in PASSOS:
        raise HTTPException(422, "Escolha a frequência: toda semana, a cada 2 semanas ou a cada 4 semanas.")
    passo = PASSOS.get(body.get("frequencia") or (p or {}).get("frequencia") or "semanal", 7)
    m = Mapa(inicio.date(), inicio.date() + timedelta(days=passo * repetir + 1))
    datas = []
    for i in range(repetir):
        t = inicio + timedelta(days=passo * i)
        achados = m.sobre(t, t + timedelta(minutes=dur), ignorar={int(body["ignorar"])} if body.get("ignorar") else frozenset(),
                          ignorar_pedido=int(body["waitlist_id"]) if body.get("waitlist_id") else None)
        firmes = [it for it in achados if it.forte]
        it = firmes[0] if firmes else (achados[0] if achados else None)
        motivo = None
        if it:
            motivo = {"sessao": f"sessão com {it.nome} às {it.ini.strftime('%H:%M')}", "bloqueio": f"bloqueado ({it.nome or 'bloqueio'})",
                      "evento": f"{it.nome}", "pedido": f"reservado para o pedido de {it.nome}"}[it.tipo]
        no_expediente = (t.weekday() in m.exp.dias and m.exp.inicio <= t.time() and not m.exp.no_almoco(t, dur)
                         and t + timedelta(minutes=dur) <= datetime.combine(t.date(), m.exp.fim))
        datas.append({"inicio": iso(t), "tipo": it.tipo if it else None, "motivo": motivo, "firme": bool(it and it.forte),
                      "feriado": feriado(t.date()), "fora_do_expediente": not no_expediente})
    return {"datas": datas, "feriados_fora": bool(preferencias()["feriados"]), "ja_tem": _ja_tem(pid, inicio, passo, repetir, body.get("ignorar"), datas),
            "zap_auto": _zap_auto(pid)}


def _zap_auto(pid: int | None) -> bool:
    """Navid's WhatsApp sends this patient's agenda messages by itself (whatsapp.py); otherwise they wait for the
    psychologist's own WhatsApp, and the screens say so."""
    from . import whatsapp
    p = db.row("SELECT telefone, wa_autorizado_em, wa_saiu_em FROM patients WHERE id = ?", pid) if pid else None
    return bool(p) and whatsapp.ligado() and whatsapp.autorizado(p) and bool(whatsapp.telefone(p["telefone"]))


def _ja_tem(pid: int | None, inicio: datetime, passo: int, repetir: int, ignorar, datas: list[dict]) -> dict | None:
    """The patient's own sessions ahead in the weeks the new one (or the series) covers, and their fixed time: booking
    16h when they already come at 15h is either an extra session or a change of fixed time, and the screen asks which."""
    if not pid:
        return None
    agora = db.now()
    de = max(_semana(inicio.date()), agora.date())
    ate = _semana((inicio + timedelta(days=passo * (repetir - 1))).date()) + timedelta(days=7)
    novas = {d["inicio"] for d in datas}
    outras = [{"id": s["id"], "inicio": s["inicio"]} for s in db.rows(
        "SELECT id, inicio FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio >= ? AND inicio < ? "
        "AND inicio > ? ORDER BY inicio", pid, de.isoformat(), ate.isoformat(), iso(agora))
        if s["id"] != (int(ignorar) if ignorar else None) and s["inicio"] not in novas]
    if not outras:
        return None
    fx = horario_fixo(pid, agora)
    no_fixo = [o for o in outras if fx and fx["recorrente"] and datetime.fromisoformat(o["inicio"]).weekday() == fx["dia"]
               and o["inicio"][11:16] == fx["hora"]]
    mesmo_fixo = bool(fx) and inicio.weekday() == fx["dia"] and inicio.strftime("%H:%M") == fx["hora"]
    return {"outras": outras, "fixo": fx["texto"] if fx and fx["recorrente"] and not mesmo_fixo else None,
            "de_inicio": no_fixo[0]["inicio"] if no_fixo and not mesmo_fixo else None}


# ------------------------------------------------------------------ the week on one screen
def _resumo() -> dict:
    pend = db.value("SELECT COUNT(*) FROM waitlist WHERE origem = 'pagina'") or 0
    try:
        sug = sugestoes()["sugestoes"]
    except Exception as e:  # noqa: BLE001 - the week still shows if a suggestion breaks
        print("sugestões da agenda:", repr(e))
        sug = []
    return {"pedidos": pend, "sugestoes": len(sug), "top": [{"chave": s["chave"], "titulo": s["titulo"]} for s in sug[:3]]}


@router.get("/agenda/semana")
def semana(inicio: str, fim: str, resumo: bool = False):
    """The week grid in one answer: sessions and blocks (as /appointments), the events, the money's dates, the slots
    held for requests, and how many requests and suggestions wait. `resumo`: only those counts (the tabs' numbers
    on the other tabs of the agenda), without building the week."""
    from . import main
    if resumo:
        return {"resumo": _resumo()}
    de, ate = date.fromisoformat(inicio[:10]), date.fromisoformat(fim[:10])
    if (ate - de).days > 62:
        raise HTTPException(422, "Peça no máximo dois meses de cada vez.")
    base = main.list_appointments(de.isoformat(), ate.isoformat())
    dur = int(db.value("SELECT duracao FROM profile WHERE id = 1") or 50)
    res = []
    for r in reservas():
        if de.isoformat() <= r["horario"][:10] <= ate.isoformat():
            tipo, txt = _tipo_pedido(r)
            res.append({"id": r["id"], "nome": r["nome"], "inicio": r["horario"], "fim": iso(datetime.fromisoformat(r["horario"]) + timedelta(minutes=dur)),
                        "tipo": tipo, "pedido": txt, "reserva_ate": r["reserva_ate"]})
    return {**base, "eventos": ocorrencias(de, ate), "marcos": _marcos_visiveis(marcos(de, ate)), "reservas": res, "resumo": _resumo()}


@router.get("/agenda/preferencias")
def ler_preferencias():
    return preferencias()


@router.put("/agenda/preferencias")
def salvar_preferencias(body: dict = Body(...)):
    p = preferencias()
    try:
        if "max_dia" in body:
            p["max_dia"] = int(body["max_dia"])
            if not 1 <= p["max_dia"] <= 16:
                raise ValueError
        if "pausa_horas" in body:
            p["pausa_horas"] = int(body["pausa_horas"] or 0)
            if p["pausa_horas"] and not 2 <= p["pausa_horas"] <= 8:
                raise ValueError
        if "ocorrencias" in body:
            p["ocorrencias"] = int(body["ocorrencias"])
            if not 3 <= p["ocorrencias"] <= 12:
                raise ValueError
    except (TypeError, ValueError):
        raise HTTPException(422, "Confira os números: até 16 sessões por dia, pausa de 2 a 8 horas, de 3 a 12 semanas.") from None
    if "feriados" in body:
        p["feriados"] = bool(body["feriados"])
    with db.tx() as c:
        c.execute("UPDATE profile SET agenda_pref = ? WHERE id = 1", (json.dumps(p),))
        log(c, "psi", _me(), "Ajustou como a agenda sugere horários.")
    return p
