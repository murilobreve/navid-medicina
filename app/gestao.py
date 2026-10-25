"""The practice as a business: money, sessions, no-shows, how full the week is and who is drifting away, for a period
of whole months. Everything comes from the consultório's own sessions, charges and patients; nothing is estimated
from outside data."""

import json
import math
from datetime import date, datetime, time, timedelta

from . import custos, db, financeiro
from .db import iso

PERIODOS = {"3": 3, "6": 6, "12": 12}
LIMITE_SEMANA = 25  # sessions a week that most practices sustain without wearing the psychologist out
OCUPA = ("realizada", "faltou", "agendada", "confirmada")  # a no-show still took the hour


def _mes_inicio(d: date, atras: int) -> date:
    y, m = d.year, d.month - atras
    while m <= 0:
        m += 12
        y -= 1
    return date(y, m, 1)


def _mes_fim(d: date) -> date:
    prox = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
    return prox - timedelta(days=1)


def _hm(s: str, padrao: str) -> time:
    try:
        h, m = (s or padrao).split(":")
        return time(int(h), int(m))
    except (ValueError, AttributeError):
        h, m = padrao.split(":")
        return time(int(h), int(m))


def _sobreposicao(a0: datetime, a1: datetime, b0: datetime, b1: datetime) -> float:
    return max(0.0, (min(a1, b1) - max(a0, b0)).total_seconds() / 3600)


def _capacidade(horarios: dict, de: date, ate: date, blocos: list[dict]) -> float:
    """Working hours in the agenda between two days, minus lunch and blocked time."""
    dias = set(horarios.get("dias") or [])
    ini, fim = _hm(horarios.get("inicio"), "08:00"), _hm(horarios.get("fim"), "18:00")
    pausa = horarios.get("intervalo") or []
    total = 0.0
    d = de
    while d <= ate:
        if d.weekday() in dias:
            j0, j1 = datetime.combine(d, ini), datetime.combine(d, fim)
            horas = max(0.0, (j1 - j0).total_seconds() / 3600)
            if len(pausa) == 2:
                horas -= _sobreposicao(j0, j1, datetime.combine(d, _hm(pausa[0], "12:00")), datetime.combine(d, _hm(pausa[1], "13:00")))
            for b in blocos:
                horas -= _sobreposicao(j0, j1, datetime.fromisoformat(b["inicio"]), datetime.fromisoformat(b["fim"]))
            total += max(0.0, horas)
        d += timedelta(days=1)
    return total


def painel(periodo: str = "6") -> dict:
    meses = PERIODOS.get(periodo, 6)
    agora = db.now()
    hoje = agora.date()
    de = _mes_inicio(hoje, meses - 1)
    ate = _mes_fim(hoje)
    de_s, ate_s, agora_s = de.isoformat(), ate.isoformat() + "T23:59", iso(agora)

    perfil = db.row("SELECT horarios, metas, valor_sessao FROM profile WHERE id = 1") or {}
    custos.gerar()
    horarios = db.loads(perfil.get("horarios"), {})
    metas = db.loads(perfil.get("metas"), {})
    limite = int(metas.get("sessoes_semana") or LIMITE_SEMANA)

    # ---------------------------------------------------------------- money
    # the Financeiro's rules (app/financeiro.py): what a health plan refused (glosa) never came in, and a plan's session
    # that did not happen is neither expected nor late (it waits in Cobrança, under the plan's missed sessions)
    # each number grouped by month in one query; the period's totals are their sums (no payment is after today)
    ontem_s = (hoje - timedelta(days=1)).isoformat()
    rec, prev = financeiro.recebido_por_mes(de_s, ate.isoformat()), financeiro.previsto_por_mes(de_s, ate.isoformat())
    recebido, previsto = round(sum(rec.values()), 2), round(sum(prev.values()), 2)
    pagas = db.value("SELECT COUNT(*) FROM charges WHERE pago_em >= ? AND pago_em <= ?", de_s, agora_s)
    atrasado = financeiro.em_aberto(ontem_s)
    mes0 = hoje.replace(day=1).isoformat()
    recebido_mes = rec.get(mes0[:7], 0.0)
    a_receber_mes = financeiro.em_aberto(ate.isoformat(), mes0)

    # ---------------------------------------------------------------- sessions
    st_mes: dict[str, dict[str, int]] = {}  # month -> status -> sessions, for the period and for each month below
    for r in db.rows("SELECT substr(inicio, 1, 7) m, status, COUNT(*) n FROM appointments WHERE inicio >= ? AND inicio <= ? GROUP BY m, status",
                     de_s, agora_s):
        st_mes.setdefault(r["m"], {})[r["status"]] = r["n"]
    st: dict[str, int] = {}
    for s in st_mes.values():
        for k, n in s.items():
            st[k] = st.get(k, 0) + n
    futuras = db.value("SELECT COUNT(*) FROM appointments WHERE status IN ('agendada', 'confirmada') AND inicio > ? AND inicio <= ?",
                       agora_s, ate_s)
    realizadas, faltas = st.get("realizada", 0), st.get("faltou", 0)

    # how full the agenda was, from the first day of the period until today
    blocos = db.rows("SELECT inicio, fim FROM blocks WHERE fim >= ? AND inicio <= ?", de_s, agora_s)
    capacidade = _capacidade(horarios, de, hoje, blocos)
    ocupadas = (db.value(f"SELECT COALESCE(SUM(duracao), 0) FROM appointments WHERE status IN ({','.join('?' * len(OCUPA))}) "
                         "AND inicio >= ? AND inicio <= ?", *OCUPA, de_s, agora_s) or 0) / 60

    # this week and the next, against the limit the psychologist set
    seg = hoje - timedelta(days=hoje.weekday())
    def na_semana(ini: date) -> int:
        return db.value(f"SELECT COUNT(*) FROM appointments WHERE status IN ({','.join('?' * len(OCUPA))}) AND inicio >= ? AND inicio < ?",
                        *OCUPA, ini.isoformat(), (ini + timedelta(days=7)).isoformat())

    # when in the week the sessions happen: weekday x hour
    mapa: dict[tuple[int, int], int] = {}
    for r in db.rows(f"SELECT inicio FROM appointments WHERE status IN ({','.join('?' * len(OCUPA))}) AND inicio >= ? AND inicio <= ?",
                     *OCUPA, de_s, ate_s):
        t = datetime.fromisoformat(r["inicio"])
        mapa[(t.weekday(), t.hour)] = mapa.get((t.weekday(), t.hour), 0) + 1
    h0, h1 = _hm(horarios.get("inicio"), "08:00").hour, _hm(horarios.get("fim"), "18:00").hour
    horas = sorted({h for _, h in mapa} | set(range(h0, max(h0 + 1, h1))))
    dias = sorted(set(horarios.get("dias") or []) | {d for d, _ in mapa})

    # ---------------------------------------------------------------- month by month
    # each number in one query grouped by month (it was one query per number per month)
    gastos = custos.totais(de_s[:7], ate.isoformat()[:7])
    novos_mes = {r["m"]: r["n"] for r in db.rows(
        "SELECT substr(desde, 1, 7) m, COUNT(*) n FROM patients WHERE desde >= ? AND desde <= ? GROUP BY m", de_s, ate_s)}
    altas_mes = {r["m"]: r["n"] for r in db.rows(
        "SELECT substr(alta_em, 1, 7) m, COUNT(*) n FROM patients WHERE alta_em >= ? AND alta_em <= ? GROUP BY m", de_s, ate_s)}
    serie = []
    for i in range(meses - 1, -1, -1):
        m = _mes_inicio(hoje, i).isoformat()[:7]
        s = st_mes.get(m, {})
        serie.append({
            "mes": m,
            "recebido": rec.get(m, 0.0), "previsto": prev.get(m, 0.0),
            "realizadas": s.get("realizada", 0), "faltas": s.get("faltou", 0),
            "custos": gastos.get(m, 0.0),
            "novos": novos_mes.get(m, 0),
            "altas": altas_mes.get(m, 0),
        })

    # ---------------------------------------------------------------- patients
    ativos = db.value("SELECT COUNT(*) FROM patients WHERE status = 'ativo'")
    novos = db.value("SELECT COUNT(*) FROM patients WHERE desde >= ? AND desde <= ?", de_s, agora_s)
    altas = db.value("SELECT COUNT(*) FROM patients WHERE alta_em >= ? AND alta_em <= ?", de_s, agora_s)
    corte = iso(agora - timedelta(days=30))
    # active, a session once but none in the last 30 days, and nothing booked: the ones to call before they are lost
    sumidos = db.rows(
        "SELECT * FROM (SELECT p.id, p.nome, (SELECT MAX(inicio) FROM appointments a WHERE a.patient_id = p.id AND a.status = 'realizada') ultima "
        "FROM patients p WHERE p.status = 'ativo' "
        "AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.status IN ('agendada', 'confirmada') AND a.inicio > ?)) "
        "WHERE ultima IS NOT NULL AND ultima < ? ORDER BY ultima LIMIT 12", agora_s, corte)
    # registered, never seen and nothing booked: a first session to set, not someone drifting away. A session whose time
    # passed with nothing recorded is not "no first session": it is one to register (the day's list asks for it)
    sem_primeira = db.rows(
        "SELECT p.id, p.nome, p.desde FROM patients p WHERE p.status = 'ativo' "
        "AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.status IN ('realizada', 'agendada', 'confirmada') "
        "                AND (a.status = 'realizada' OR a.inicio <= ?)) "
        "AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.status IN ('agendada', 'confirmada') AND a.inicio > ?) "
        "ORDER BY p.desde DESC, p.id DESC LIMIT 12", agora_s, agora_s)
    faltosos = db.rows(
        "SELECT p.id, p.nome, COUNT(*) faltas FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE a.status = 'faltou' AND a.inicio >= ? AND a.inicio <= ? GROUP BY p.id HAVING COUNT(*) >= 2 ORDER BY faltas DESC, p.nome LIMIT 12",
        de_s, agora_s)
    # the sessions done per patient who had one: counted once, not grouped patient by patient (twice as fast)
    media_sessoes = db.value("SELECT COUNT(*) * 1.0 / COUNT(DISTINCT patient_id) FROM appointments WHERE status = 'realizada'") or 0

    # ---------------------------------------------------------------- costs and what is left
    gasto = round(sum(m["custos"] for m in serie), 2)
    ticket = round(recebido / pagas, 2) if pagas else 0
    mes_atual = custos.atual()
    custos_mes = serie[-1]["custos"] if serie else 0
    realizadas_mes = db.value("SELECT COUNT(*) FROM appointments WHERE status = 'realizada' AND inicio >= ? AND inicio <= ?", mes0, agora_s)

    return {
        "periodo": periodo if periodo in PERIODOS else "6", "de": de_s, "ate": ate.isoformat(),
        "dinheiro": {
            "recebido": recebido, "previsto": previsto, "atrasado": atrasado,
            "ticket_medio": ticket,
            "recebido_mes": recebido_mes, "a_receber_mes": a_receber_mes,
            "meta_mes": metas.get("receita_mensal") or None,
            "custos": gasto, "lucro": round(recebido - gasto, 2),
            "margem": round((recebido - gasto) / recebido, 3) if recebido else None,
            "custo_por_sessao": round(gasto / realizadas, 2) if realizadas else None,
            "custos_mes": custos_mes, "lucro_mes": round(recebido_mes - custos_mes, 2), "realizadas_mes": realizadas_mes,
            "equilibrio": custos.equilibrio(mes_atual, ticket or float(perfil.get("valor_sessao") or 0)),
            "tem_custos": bool(db.value("SELECT EXISTS (SELECT 1 FROM custos) OR EXISTS (SELECT 1 FROM despesas)")),
        },
        "categorias": custos.por_categoria(de_s[:7], mes_atual),
        "sessoes": {
            "realizadas": realizadas, "faltas": faltas, "canceladas": st.get("cancelada", 0), "futuras": futuras,
            "taxa_faltas": round(faltas / (realizadas + faltas), 3) if realizadas + faltas else 0,
            "horas_atendidas": round(ocupadas, 1), "horas_disponiveis": round(capacidade, 1),
            "ocupacao": round(min(ocupadas / capacidade, 1.0), 3) if capacidade else 0,
            "semana": na_semana(seg), "proxima_semana": na_semana(seg + timedelta(days=7)), "limite_semana": limite,
        },
        "mapa": {"dias": dias, "horas": horas, "celulas": [{"dia": d, "hora": h, "n": n} for (d, h), n in sorted(mapa.items())]},
        "serie": serie,
        "pacientes": {
            "ativos": ativos, "novos": novos, "altas": altas, "media_sessoes": round(media_sessoes, 1),
            "sumidos": [{"id": r["id"], "nome": r["nome"], "ultima": r["ultima"]} for r in sumidos],
            "sem_primeira": [{"id": r["id"], "nome": r["nome"], "desde": r["desde"]} for r in sem_primeira],
            "faltosos": [{"id": r["id"], "nome": r["nome"], "faltas": r["faltas"]} for r in faltosos],
        },
    }


def valida_metas(metas) -> str:
    """The goals the psychologist sets for the practice, checked and stored as JSON."""
    if not isinstance(metas, dict) or set(metas) - {"receita_mensal", "sessoes_semana"}:
        raise ValueError("Meta desconhecida.")
    out = {}
    # a number or nothing (null clears the goal): text is refused by name, never saved as "no goal"
    if metas.get("receita_mensal") not in (None, ""):
        v = metas["receita_mensal"]
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            raise ValueError("A meta de receita precisa ser um valor em reais, como 12.000.")
        if not 0 < v <= 10_000_000:
            raise ValueError("A meta de receita precisa estar entre R$ 1 e R$ 10 milhões.")
        out["receita_mensal"] = round(float(v), 2)
    if metas.get("sessoes_semana") not in (None, ""):
        n = metas["sessoes_semana"]
        if isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) or n != int(n):
            raise ValueError("O limite de sessões por semana precisa ser um número inteiro, como 25.")
        if not 1 <= n <= 60:
            raise ValueError("O limite de sessões por semana precisa estar entre 1 e 60.")
        out["sessoes_semana"] = int(n)
    return json.dumps(out)
