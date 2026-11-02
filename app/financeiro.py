"""The money of the consultório beyond the sessions' charges: the fluxo de caixa (what came in and went out, day by
day, week by week, month by month), income from health plans and elsewhere, and the overview's numbers.

Nothing here is stored twice. A movement of the fluxo is worked out when asked, from where the money already lives:
- charges (`charges`): every session and every one-off charge of a patient; a health plan pays the ones with convenio_id;
- `lancamentos`: income that is not a patient's charge (a talk, supervision given, a lump sum from a plan) and outgoings
  that are not a cost of the practice (taxes, what the psychologist takes for themselves);
- the costs (`despesas`, made by custos.gerar) that are in the fluxo (`no_fluxo`), and the costs worked out from the
  month's sessions and payments (per session, a percentage), as one outgoing on the month's last day.

For other modules: `movimentos(de, ate)` gives the list the fluxo shows, `saldo(dia)` the balance at the end of a day
(None while the psychologist hasn't said how much there was to start with)."""

import base64
import binascii
import calendar
import csv
import io
import re
import secrets
import unicodedata
from datetime import date, timedelta

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import Response

from . import auth, custos, db, exclusao, imagem, jornada, logic
from .db import iso, log

router = APIRouter(prefix="/api")

# how a payment came in; "link" is a payment link the psychologist made elsewhere (no gateway here)
FORMAS = {"pix": "Pix", "dinheiro": "Dinheiro", "debito": "Cartão de débito", "credito": "Cartão de crédito",
          "transferencia": "Transferência", "link": "Link de pagamento", "convenio": "Convênio"}

# income from "Outra fonte"
ENTRADAS = {"medicina_trabalho": "Medicina do trabalho (faturas das empresas)", "palestra": "Palestra ou workshop", "supervisao": "Supervisão dada", "aula": "Aula ou curso", "laudo": "Avaliação ou laudo",
            "sublocacao": "Sublocação da sala", "outro": "Outra entrada"}
# outgoings that are not a cost of the practice: (name, usually deductible in the livro-caixa)
SAIDAS = {
    "imposto": {"carne_leao": ("DARF do carnê-leão", False), "inss": ("INSS", False), "das": ("DAS do Simples Nacional", False),
                "iss": ("ISS", False), "encargos": ("Encargos trabalhistas (INSS, FGTS)", True), "taxa": ("Taxas e anuidades", True),
                "outro": ("Outro imposto", False)},
    "retirada": {"retirada": ("Retirada para mim", False)},
    "outro": {"outro": ("Outra saída", False)},
}
# taxes of one month each: one typed by hand says which month it pays (lancamentos.competencia), so the tax calendar
# marks that due date as paid, never the next one because the payment came late (tributos._marcar_lancados)
COM_COMPETENCIA = {"carne_leao", "inss", "das", "iss"}
ORIGENS = {"paciente": "Pacientes", "convenio": "Convênios", "externo": "Outras fontes",
           "custo": "Custos da clínica", "imposto": "Impostos e taxas", "retirada": "Retiradas", "outro": "Outras saídas"}
PERIODOS = ("dia", "semana", "mes")
REPETIR_MAX = 24


def _me() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


def _r(v: float) -> float:
    return round(v + 0.0, 2)


def _erro(msg: str, status: int = 422):
    raise HTTPException(status, msg)


def _data(v, nome: str = "A data") -> date:
    try:
        return date.fromisoformat(str(v or "")[:10])
    except ValueError:
        _erro(f"{nome}: use uma data válida.")


def _valor(v, nome: str = "O valor", minimo: float = 0.01, maximo: float = 10_000_000, reais: bool = True) -> float:
    try:
        n = float(str(v).replace(",", ".")) if v not in (None, "") else None
    except ValueError:
        n = None
    if n is None:
        _erro(f"{nome}: escreva um número.")
    fmt = logic.reais if reais else (lambda x: f"{x:g}".replace(".", ","))
    if n < minimo:
        _erro(f"{nome} precisa ser maior que zero." if minimo == 0.01 else f"{nome} não pode ser menor que {fmt(minimo)}.")
    if n > maximo:
        _erro(f"{nome} não pode passar de {fmt(maximo)}.")
    return round(n, 2)


def _texto(v, n: int = 120) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def _norm(s: str) -> str:
    return unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()


def cnpj_valido(cnpj: str) -> bool:
    d = re.sub(r"\D", "", cnpj or "")
    if len(d) != 14 or d == d[0] * 14:
        return False

    def dv(base: str, pesos: list[int]) -> int:
        r = sum(int(x) * p for x, p in zip(base, pesos)) % 11
        return 0 if r < 2 else 11 - r
    p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    return dv(d[:12], p1) == int(d[12]) and dv(d[:13], [6] + p1) == int(d[13])


def documento(v) -> str:
    """A CPF or CNPJ, digits only, checked; '' when none."""
    d = re.sub(r"\D", "", str(v or ""))
    if not d:
        return ""
    if len(d) == 11 and jornada.cpf_valido(d) or len(d) == 14 and cnpj_valido(d):
        return d
    _erro("Esse CPF ou CNPJ não confere. Confira os números.")


def doc_formatado(d: str) -> str:
    if len(d) == 11:
        return jornada.cpf_formatado(d)
    if len(d) == 14:
        return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"
    return ""


# ------------------------------------------------------------------ periods
def intervalo(periodo: str, dia: date) -> tuple[date, date]:
    """A day, the week it is in (Monday to Sunday) or its calendar month."""
    if periodo == "dia":
        return dia, dia
    if periodo == "semana":
        seg = dia - timedelta(days=dia.weekday())
        return seg, seg + timedelta(days=6)
    return dia.replace(day=1), dia.replace(day=calendar.monthrange(dia.year, dia.month)[1])


def _periodo(periodo: str, data: str) -> tuple[str, date, date, date]:
    periodo = periodo if periodo in PERIODOS else "mes"
    dia = _data(data, "A data do período") if data else db.now().date()
    de, ate = intervalo(periodo, dia)
    return periodo, dia, de, ate


def _faixa(de: str, ate: str) -> tuple[date, date]:
    d0, d1 = _data(de, "O começo do período"), _data(ate, "O fim do período")
    if d1 < d0:
        _erro("O fim do período vem antes do começo.")
    if (d1 - d0).days > 400:
        _erro("Escolha um período de até um ano.")
    return d0, d1


def _ultimo_dia(m: str) -> date:
    return date(int(m[:4]), int(m[5:7]), calendar.monthrange(int(m[:4]), int(m[5:7]))[1])


# ------------------------------------------------------------------ the movements
def nome_categoria(tipo: str, origem: str, categoria: str) -> str:
    if tipo == "entrada":
        if origem == "externo":
            return ENTRADAS.get(categoria) or "Outra entrada"
        return "Convênio" if origem == "convenio" else "Paciente"
    if origem in SAIDAS:
        return SAIDAS[origem].get(categoria, (ORIGENS[origem],))[0]
    return custos.NOMES.get(categoria, categoria or "Outros")


def _nota_sessao(status: str | None, ch: dict | None = None) -> str:
    """A session charged although it did not happen: the patient missed it, or called it off too late (only when the
    cancellation kept the charge: a paid session called off by the psychologist is credit for the next one)."""
    ch = ch or {}
    if ch.get("credito"):
        return "crédito para a próxima sessão"
    if status == "faltou":
        return "falta"
    return "desmarcada em cima da hora" if status == "cancelada" and ch.get("mantida") else ""


# a plan's charge for a session that did not happen (missed, or called off too late) and is not paid: the plan will not
# pay it, so it is no money to expect. It waits in the billing's "Faltas" until the psychologist charges the patient or
# cancels it. (SQL over charges `ch` joined with appointments `ap`.)
_SEM_CONVENIO = "(ch.convenio_id IS NOT NULL AND ch.pago_em IS NULL AND COALESCE(ap.status, '') IN ('faltou', 'cancelada'))"


def retencao(liquido: float, pct: float | None) -> float:
    """What a health plan keeps of a payment (a tax withheld, as tributos counts it)."""
    return _r(max(0.0, liquido) * (pct or 0) / 100)


def retido_hoje(c, ch: dict, glosa: float = 0.0) -> float:
    """What the plan withholds of this charge paid now, at its rate today (nothing for a patient's charge). It is kept on
    the charge (charges.retido) when the payment is registered: a later change of the rate leaves past payments, and
    the bank balance, alone."""
    if not ch.get("convenio_id"):
        return 0.0
    cv = c.execute("SELECT retencao FROM convenios WHERE id = ?", (ch["convenio_id"],)).fetchone()
    return retencao(ch["valor"] - glosa, cv[0] if cv else 0)


def _situacao(pago: bool, data: str, hoje: str) -> str:
    return "realizado" if pago else ("atrasado" if data < hoje else "previsto")


def movimentos(de: date, ate: date, todos: bool = False) -> list[dict]:
    """Every movement of money from `de` to `ate` (both included), in date order. A paid one is on the day it was paid,
    an open one on its due day. `todos`: the costs and entries kept out of the fluxo too (marked no_fluxo False).

    Each: {id ("c12" charge, "l5" lançamento, "d9" bill, "k3-2026-10" worked-out cost), fonte, ref (the row's id), tipo
    (entrada | saida), origem, categoria, nome_categoria, descricao, quem, patient_id, convenio_id, valor (what moved, net
    of what a plan refused or a company kept), bruto, retido, glosa, data, vencimento, situacao (realizado | previsto |
    atrasado), dedutivel, forma, no_fluxo, link}."""
    a, b = de.isoformat(), ate.isoformat()
    hoje = db.now().date().isoformat()
    out: list[dict] = []
    for ch in db.rows(
            "SELECT ch.*, p.nome, cv.nome convenio_nome, cv.retencao, ap.status sessao_status FROM charges ch JOIN patients p ON p.id = ch.patient_id "
            "LEFT JOIN convenios cv ON cv.id = ch.convenio_id LEFT JOIN appointments ap ON ap.id = ch.appointment_id "
            f"WHERE ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO} AND ((ch.pago_em >= ? AND ch.pago_em < ?) "
            "OR (ch.pago_em IS NULL AND ch.vencimento BETWEEN ? AND ?))", a, _ate_o_fim(b), a, b):
        pago = bool(ch["pago_em"])
        data = ch["pago_em"][:10] if pago else ch["vencimento"]
        conv = ch["convenio_id"] is not None
        glosa = ch["glosa"] if pago and conv else 0
        # what the plan keeps (a tax withheld) never reaches the bank, as with a company's entry: a payment keeps what
        # was withheld on its day (a later change of the plan's rate leaves it alone), an open one expects today's rate
        retido = (ch["retido"] if pago else retencao(ch["valor"], ch["retencao"])) if conv else 0
        nota = _nota_sessao(ch["sessao_status"], ch)
        out.append({"id": f"c{ch['id']}", "fonte": "cobranca", "ref": ch["id"], "tipo": "entrada", "origem": "convenio" if conv else "paciente",
                    "categoria": "sessao" if ch["appointment_id"] else "avulsa",
                    "nome_categoria": (ch["convenio_nome"] or "Convênio") if conv else ("Sessão" if ch["appointment_id"] else "Cobrança avulsa"),
                    "descricao": ch["descricao"] + (f" ({nota})" if nota else ""), "quem": ch["nome"], "patient_id": ch["patient_id"],
                    "convenio_id": ch["convenio_id"], "valor": _r(ch["valor"] - glosa - retido), "bruto": ch["valor"], "retido": retido, "glosa": glosa,
                    "data": data, "vencimento": ch["vencimento"], "situacao": _situacao(pago, data, hoje), "dedutivel": False,
                    "forma": ch["forma"] or "", "no_fluxo": True, "link": f"/pacientes/{ch['patient_id']}?aba=financeiro"})
    fora = "" if todos else "l.no_fluxo = 1 AND "
    for l in db.rows(
            "SELECT l.*, p.nome paciente, cv.nome convenio FROM lancamentos l LEFT JOIN patients p ON p.id = l.patient_id "
            f"LEFT JOIN convenios cv ON cv.id = l.convenio_id WHERE {fora}((l.pago_em IS NOT NULL AND substr(l.pago_em, 1, 10) BETWEEN ? AND ?) "
            "OR (l.pago_em IS NULL AND l.data BETWEEN ? AND ?))", a, b, a, b):
        pago = bool(l["pago_em"])
        data = l["pago_em"][:10] if pago else l["data"]
        retido = l["retido"] if l["tipo"] == "entrada" else 0
        quem = (l["paciente"] if l["origem"] == "paciente" else l["convenio"] if l["origem"] == "convenio" else "") or l["pagador"]
        out.append({"id": f"l{l['id']}", "fonte": "lancamento", "ref": l["id"], "tipo": l["tipo"], "origem": l["origem"], "categoria": l["categoria"],
                    "nome_categoria": nome_categoria(l["tipo"], l["origem"], l["categoria"]), "descricao": l["descricao"], "quem": quem or "",
                    "patient_id": l["patient_id"], "convenio_id": l["convenio_id"], "valor": _r(l["valor"] - retido), "bruto": l["valor"],
                    "retido": retido, "glosa": 0, "data": data, "vencimento": l["data"], "situacao": _situacao(pago, data, hoje),
                    "dedutivel": bool(l["dedutivel"]), "forma": "", "no_fluxo": bool(l["no_fluxo"]), "serie": l["serie"], "link": ""})
    agora = custos.atual()
    custos.gerar(max(agora, min(custos.mes_de(ate), custos.soma(agora, 12))))  # next months' bills exist before they are listed
    for d in db.rows(
            "SELECT d.*, c.no_fluxo regra_no_fluxo FROM despesas d LEFT JOIN custos c ON c.id = d.custo_id WHERE d.pulada = 0 AND "
            "((d.paga_em IS NOT NULL AND substr(d.paga_em, 1, 10) BETWEEN ? AND ?) OR (d.paga_em IS NULL AND d.data BETWEEN ? AND ?))", a, b, a, b):
        dentro = bool(d["no_fluxo"]) and d["regra_no_fluxo"] != 0
        if not dentro and not todos:
            continue
        pago = bool(d["paga_em"])
        data = d["paga_em"][:10] if pago else d["data"]
        out.append({"id": f"d{d['id']}", "fonte": "despesa", "ref": d["id"], "tipo": "saida", "origem": "custo", "categoria": d["categoria"],
                    "nome_categoria": custos.NOMES.get(d["categoria"], d["categoria"]), "descricao": d["descricao"], "quem": "",
                    "patient_id": None, "convenio_id": None, "valor": d["valor"], "bruto": d["valor"], "retido": 0, "glosa": 0, "data": data,
                    "vencimento": d["data"], "situacao": _situacao(pago, data, hoje), "dedutivel": bool(d["dedutivel"]), "forma": "",
                    "no_fluxo": dentro, "link": f"/financeiro?aba=custos&mes={d['data'][:7]}"})
    # per-session and percentage costs: one outgoing on the month's last day, paid once the month is over
    fora_regras = {r["id"] for r in db.rows("SELECT id FROM custos WHERE no_fluxo = 0")}
    m, ultimo = custos.mes_de(de), custos.mes_de(ate)
    while m <= ultimo:
        fim = _ultimo_dia(m)
        if de <= fim <= ate:
            for k in custos.calculados(m):
                dentro = k["custo_id"] not in fora_regras
                if k["valor"] <= 0 or (not dentro and not todos):
                    continue
                dia = fim.isoformat()
                out.append({"id": f"k{k['custo_id']}-{m}", "fonte": "calculado", "ref": k["custo_id"], "tipo": "saida", "origem": "custo",
                            "categoria": k["categoria"], "nome_categoria": k["nome_categoria"], "descricao": k["descricao"], "base": k["base"],
                            "quem": "", "patient_id": None, "convenio_id": None, "valor": k["valor"], "bruto": k["valor"], "retido": 0, "glosa": 0,
                            "data": dia, "vencimento": dia, "situacao": "realizado" if dia < hoje else "previsto", "dedutivel": k["dedutivel"],
                            "forma": "", "no_fluxo": dentro, "link": f"/financeiro?aba=custos&mes={m}"})
        m = custos.soma(m, 1)
    ordem = {"cobranca": 0, "lancamento": 1, "despesa": 2, "calculado": 3}
    out.sort(key=lambda x: (x["data"], x["tipo"] != "entrada", ordem[x["fonte"]], x["ref"]))
    return out


def _liquido(movs: list[dict]) -> float:
    return sum(m["valor"] if m["tipo"] == "entrada" else -m["valor"] for m in movs if m["situacao"] == "realizado")


def saldo_inicial() -> dict | None:
    p = db.row("SELECT saldo_inicial, saldo_inicial_em FROM profile WHERE id = 1")
    return {"valor": p["saldo_inicial"], "em": p["saldo_inicial_em"]} if p and p["saldo_inicial_em"] else None


def saldo(dia: date) -> float | None:
    """What was in the bank at the end of `dia`: the starting balance the psychologist gave and everything that moved
    since (or, for a day before it, minus what moved in between). None without a starting balance."""
    cfg = saldo_inicial()
    if not cfg:
        return None
    em = date.fromisoformat(cfg["em"])
    if dia >= em:
        return _r(cfg["valor"] + _liquido(movimentos(em, dia)))
    return _r(cfg["valor"] - (_liquido(movimentos(dia + timedelta(days=1), em - timedelta(days=1))) if (em - dia).days > 1 else 0))


def saldo_previsto(dia: date) -> float | None:
    """What will be in the bank at the end of `dia` (today or later) if everything still open up to it comes in and goes
    out, the late ones too: today's balance plus what is expected. None without a starting balance."""
    cfg = saldo_inicial()
    if not cfg:
        return None
    em = date.fromisoformat(cfg["em"])
    return _r(cfg["valor"] + sum(m["valor"] if m["tipo"] == "entrada" else -m["valor"] for m in movimentos(em, dia))) if dia >= em else saldo(dia)


def fluxo_dados(de: date, ate: date) -> dict:
    """The fluxo of a period: its movements, each day (and week) summed, the totals, and where the money came from and
    went. `acumulado` is the period's running result (what was realized); `projetado`, from today on, adds what is
    expected; `saldo` is the bank balance when the starting one is known, else the running result."""
    movs = movimentos(de, ate)
    hoje = db.now().date()
    cfg = saldo_inicial()
    base = saldo(de - timedelta(days=1)) if cfg else None
    por_dia: dict[str, list[dict]] = {}
    for m in movs:
        por_dia.setdefault(m["data"], []).append(m)
    dias, acum, proj, vencido = [], 0.0, 0.0, 0.0
    for i in range((ate - de).days + 1):
        d = de + timedelta(days=i)
        ms = por_dia.get(d.isoformat(), [])
        soma = lambda tipo, real: sum(m["valor"] for m in ms if m["tipo"] == tipo and (m["situacao"] == "realizado") == real)
        e, s, pe, ps = soma("entrada", True), soma("saida", True), soma("entrada", False), soma("saida", False)
        acum += e - s
        proj += e - s + (pe - ps if d >= hoje else 0)
        # what fell due before today and did not move is still expected: the projection takes it from today on
        if d < hoje:
            vencido += pe - ps
        elif vencido:
            proj, vencido = proj + vencido, 0.0
        dias.append({"data": d.isoformat(), "entrou": _r(e), "saiu": _r(s), "previsto_entrar": _r(pe), "previsto_sair": _r(ps),
                     "acumulado": _r(acum), "projetado": _r(proj) if d >= hoje else None, "saldo": _r((base or 0) + acum) if cfg else _r(acum)})
    semanas: list[dict] = []
    for x in dias:
        d = date.fromisoformat(x["data"])
        seg = (d - timedelta(days=d.weekday())).isoformat()
        if not semanas or semanas[-1]["semana"] != seg:
            semanas.append({"semana": seg, "de": x["data"], "entrou": 0.0, "saiu": 0.0, "previsto_entrar": 0.0, "previsto_sair": 0.0})
        w = semanas[-1]
        w["ate"] = x["data"]
        for k in ("entrou", "saiu", "previsto_entrar", "previsto_sair"):
            w[k] = _r(w[k] + x[k])
        w.update(acumulado=x["acumulado"], projetado=x["projetado"], saldo=x["saldo"])
    real = [m for m in movs if m["situacao"] == "realizado"]
    aberto = [m for m in movs if m["situacao"] != "realizado"]
    tot = lambda lista, tipo, sit=None: _r(sum(m["valor"] for m in lista if m["tipo"] == tipo and (sit is None or m["situacao"] == sit)))
    entrou, saiu = tot(real, "entrada"), tot(real, "saida")
    pe, ps = tot(aberto, "entrada"), tot(aberto, "saida")
    final = _r((base or 0) + entrou - saiu) if cfg else _r(entrou - saiu)
    por_origem = []
    for k in ("paciente", "convenio", "externo"):
        v = _r(sum(m["valor"] for m in real if m["tipo"] == "entrada" and m["origem"] == k))
        p = _r(sum(m["valor"] for m in aberto if m["tipo"] == "entrada" and m["origem"] == k))
        if v or p:
            por_origem.append({"origem": k, "nome": ORIGENS[k], "valor": v, "previsto": p})
    cats: dict[str, dict] = {}
    for m in movs:
        if m["tipo"] != "saida":
            continue
        chave = m["categoria"] if m["origem"] == "custo" else f"{m['origem']}:{m['categoria']}"
        c = cats.setdefault(chave, {"categoria": chave, "nome": m["nome_categoria"], "origem": m["origem"], "valor": 0.0, "previsto": 0.0})
        c["valor" if m["situacao"] == "realizado" else "previsto"] += m["valor"]
    por_categoria = sorted(({**c, "valor": _r(c["valor"]), "previsto": _r(c["previsto"])} for c in cats.values()),
                           key=lambda c: -(c["valor"] + c["previsto"]))
    return {
        "de": de.isoformat(), "ate": ate.isoformat(), "hoje": hoje.isoformat(),
        "saldo_inicial": base, "tem_saldo": bool(cfg), "saldo_config": cfg,
        "movimentos": movs, "dias": dias, "semanas": semanas,
        "totais": {"entrou": entrou, "saiu": saiu, "resultado": _r(entrou - saiu), "previsto_entrar": pe, "previsto_sair": ps,
                   "atrasado_entrar": tot(aberto, "entrada", "atrasado"), "atrasado_sair": tot(aberto, "saida", "atrasado"),
                   "saldo_final": final, "saldo_previsto": _r(final + pe - ps),
                   # the bank at the end of a period not over yet: today's balance and what is expected, never today's alone
                   "saldo_previsto_fim": saldo_previsto(ate) if cfg and ate >= hoje else None},
        "por_origem": por_origem, "por_categoria": por_categoria,
        "tem_cadastro": bool(db.value("SELECT 1 FROM custos UNION SELECT 1 FROM despesas UNION SELECT 1 FROM lancamentos LIMIT 1")),
    }


@router.get("/fluxo")
def fluxo(de: str = "", ate: str = ""):
    if not de and not ate:
        _, _, d0, d1 = _periodo("mes", "")
    else:
        d0, d1 = _faixa(de, ate)
    from .main import _Json  # late: main imports this module. A long list, written as JSON in this thread
    return _Json(fluxo_dados(d0, d1))


def _csv_texto(s: str) -> str:
    s = str(s or "")
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s  # a spreadsheet never runs a typed formula


def _br(v: float) -> str:
    return f"{v:.2f}".replace(".", ",")


@router.get("/fluxo.csv")
def fluxo_csv(de: str = "", ate: str = ""):
    """The period's movements for a spreadsheet: semicolons and decimal commas, UTF-8 with BOM (Excel in Portuguese)."""
    d0, d1 = _faixa(de, ate) if de or ate else _periodo("mes", "")[2:]
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    # the value is what moved in the bank; what a company or a plan kept (a tax withheld) and what a plan refused go
    # beside it, for the livro-caixa
    w.writerow(["Data", "Tipo", "Situação", "Origem", "Categoria", "Descrição", "Quem", "Valor (R$)", "Dedutível", "Retido (R$)", "Glosa (R$)"])
    nomes_sit = {"realizado": "Realizado", "previsto": "Previsto", "atrasado": "Atrasado"}
    for m in movimentos(d0, d1):
        d = m["data"]
        w.writerow([f"{d[8:10]}/{d[5:7]}/{d[:4]}", "Entrada" if m["tipo"] == "entrada" else "Saída", nomes_sit[m["situacao"]],
                    ORIGENS.get(m["origem"], m["origem"]), _csv_texto(m["nome_categoria"]), _csv_texto(m["descricao"]), _csv_texto(m["quem"]),
                    _br(m["valor"] if m["tipo"] == "entrada" else -m["valor"]), "Sim" if m["dedutivel"] else "",
                    _br(m["retido"]) if m["retido"] else "", _br(m["glosa"]) if m["glosa"] else ""])
    nome = f"fluxo-de-caixa-{d0.isoformat()}-a-{d1.isoformat()}.csv"
    return Response(("﻿" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{nome}"'})


@router.put("/fluxo/saldo-inicial")
def definir_saldo_inicial(body: dict = Body(...)):
    """'Quanto havia em caixa em DD/MM': the balance at the start of that day. {valor: null} forgets it."""
    if body.get("valor") in (None, "") and not body.get("em"):
        with db.tx() as c:
            c.execute("UPDATE profile SET saldo_inicial = 0, saldo_inicial_em = NULL WHERE id = 1")
        return {"ok": True, "saldo_config": None}
    valor = _valor(body.get("valor"), "O saldo", -10_000_000, 10_000_000)
    em = _data(body.get("em"), "A data do saldo")
    if em > db.now().date():
        _erro("A data do saldo não pode ser depois de hoje.")
    with db.tx() as c:
        c.execute("UPDATE profile SET saldo_inicial = ?, saldo_inicial_em = ? WHERE id = 1", (valor, em.isoformat()))
        log(c, "psi", _me(), f"Informou o saldo em caixa de {em.strftime('%d/%m/%Y')}: {logic.reais(valor)}.")
    return {"ok": True, "saldo_config": saldo_inicial()}


# ------------------------------------------------------------------ the overview of a period
def _cobranca_sql() -> str:
    return ("SELECT ch.*, p.nome, p.telefone, p.carteirinha, cv.nome convenio_nome, ap.status sessao_status, substr(ap.inicio, 1, 10) sessao_em "
            "FROM charges ch JOIN patients p ON p.id = ch.patient_id LEFT JOIN convenios cv ON cv.id = ch.convenio_id "
            "LEFT JOIN appointments ap ON ap.id = ch.appointment_id ")


def linha_cobranca(ch: dict, hoje: str | None = None) -> dict:
    """A charge as the screens show it: its state, and what the session was (missed, called off too late)."""
    ch = dict(ch)
    ch["status"] = logic.charge_status(ch, hoje)
    ch["nota"] = _nota_sessao(ch.get("sessao_status"), ch) if ch.get("appointment_id") else ""
    ch["forma_nome"] = FORMAS.get(ch.get("forma") or "", "")
    # the plan will not pay it (see _SEM_CONVENIO): charge the patient or cancel
    ch["sem_convenio"] = bool(ch.get("convenio_id") and not ch.get("pago_em") and not ch.get("cancelada_em")
                              and ch.get("sessao_status") in ("faltou", "cancelada"))
    return ch


# ------------------------------------------------------------------ the numbers other screens show
# The Visão geral, the Gestão, the agenda and the day's list read the charges' money from here, so a plan's refusal
# (glosa), what it withholds or a session it will not pay (_SEM_CONVENIO) never counts in one screen and not in another.
_ABERTA = f"ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO}"
_COM_SESSAO = "FROM charges ch LEFT JOIN appointments ap ON ap.id = ch.appointment_id "


def _ate_o_fim(dia: str) -> str:
    """For `pago_em < ?`: after any time of that day, so the range uses the charges_pago index (also a 31st that a shorter
    month lacks, compared as text like before)."""
    return dia + "~"


def recebido(de: str, ate: str) -> float:
    """What the charges paid from day `de` to day `ate` (both included) brought in: what a plan refused (glosa) never
    came. What a plan withholds is a tax paid for the psychologist: it counts, as in Cobrança."""
    return _r(db.value("SELECT COALESCE(SUM(valor - glosa), 0) FROM charges WHERE cancelada_em IS NULL AND pago_em >= ? AND pago_em < ?",
                       de, _ate_o_fim(ate)) or 0)


def recebido_por_mes(de: str, ate: str) -> dict[str, float]:
    """recebido() of each month from day `de` to day `ate`, in one query: {"2026-10": 3200.0, ...}; a month with none is left out."""
    return {r["m"]: _r(r["v"]) for r in db.rows(
        "SELECT substr(pago_em, 1, 7) m, SUM(valor - glosa) v FROM charges WHERE cancelada_em IS NULL AND pago_em >= ? AND pago_em < ? GROUP BY m",
        de, _ate_o_fim(ate))}


def previsto(de: str, ate: str) -> float:
    """What the charges due from `de` to `ate` (days, both included) were to bring, paid or not: none cancelled, and no
    plan's session the plan will not pay."""
    return _r(db.value(f"SELECT COALESCE(SUM(ch.valor), 0) {_COM_SESSAO}WHERE ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO} "
                       "AND ch.vencimento BETWEEN ? AND ?", de, ate) or 0)


def previsto_por_mes(de: str, ate: str) -> dict[str, float]:
    """previsto() of each month from day `de` to day `ate`, in one query; a month with none is left out."""
    return {r["m"]: _r(r["v"]) for r in db.rows(
        f"SELECT substr(ch.vencimento, 1, 7) m, SUM(ch.valor) v {_COM_SESSAO}WHERE ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO} "
        "AND ch.vencimento BETWEEN ? AND ? GROUP BY m", de, ate)}


def em_aberto(ate: str, de: str = "") -> float:
    """The open charges due up to `ate` (from `de` when given; days, both included), as Cobrança bills them: neither
    paid nor cancelled, and no plan's session the plan will not pay."""
    return _r(db.value(f"SELECT COALESCE(SUM(ch.valor), 0) {_COM_SESSAO}WHERE {_ABERTA} AND ch.vencimento BETWEEN ? AND ?", de, ate) or 0)


def a_receber(hoje: str) -> dict:
    """What is to come in up to `hoje` and, of it, what is late, as it will reach the bank: the open charges less what
    each plan withholds, and the entries of the fluxo not received yet. The "A receber" of the Financeiro and of the
    Visão geral: {a_receber, atrasado}."""
    abertas = db.rows(f"SELECT ch.valor, ch.vencimento, cv.retencao {_COM_SESSAO}LEFT JOIN convenios cv ON cv.id = ch.convenio_id "
                      f"WHERE {_ABERTA} AND ch.vencimento <= ?", hoje)
    liquido = [(c["vencimento"], c["valor"] - retencao(c["valor"], c["retencao"])) for c in abertas]  # as movimentos() expects them
    l = db.row("SELECT COALESCE(SUM(CASE WHEN data <= ? THEN valor - retido END), 0) a_receber, COALESCE(SUM(CASE WHEN data < ? THEN valor - retido END), 0) atrasado "
               "FROM lancamentos WHERE tipo = 'entrada' AND pago_em IS NULL AND no_fluxo = 1", hoje, hoje)
    return {"a_receber": _r(sum(v for _, v in liquido) + l["a_receber"]), "atrasado": _r(sum(v for d, v in liquido if d < hoje) + l["atrasado"])}


def convenio_esperado(enviados: bool = False) -> list[dict]:
    """The plans' charges still to be paid by them: open, and no session the plan will not pay. Each with its plan
    (convenio_id, nome, prazo_dias) and `liquido`, what will reach the bank (less what the plan withholds at today's
    rate, the fluxo's number). `enviados`: only the ones in a batch already sent."""
    out = db.rows(f"SELECT ch.id, ch.valor, ch.vencimento, ch.enviado_em, cv.id convenio_id, cv.nome, cv.prazo_dias, cv.retencao {_COM_SESSAO}"
                  f"JOIN convenios cv ON cv.id = ch.convenio_id WHERE {_ABERTA}" + (" AND ch.enviado_em IS NOT NULL" if enviados else "")
                  + " ORDER BY ch.vencimento, ch.id")
    for ch in out:
        ch["liquido"] = _r(ch["valor"] - retencao(ch["valor"], ch["retencao"]))
    return out


@router.get("/financeiro/resumo")
def resumo(periodo: str = "mes", data: str = ""):
    """Everything the Financeiro overview shows, for a day, a week or a month."""
    periodo, dia, de, ate = _periodo(periodo, data)
    f = fluxo_dados(de, ate)
    agora = db.now()
    hoje = agora.date().isoformat()
    semana = (agora.date() + timedelta(days=7)).isoformat()
    # the charges as they are billed (the Cobrança card); beside the fluxo's numbers, what will reach the bank (a_receber)
    abertas = db.row(
        "SELECT COALESCE(SUM(CASE WHEN ch.vencimento < ? THEN ch.valor END), 0) atrasado, COUNT(CASE WHEN ch.vencimento < ? THEN 1 END) n_atrasadas, "
        "COALESCE(SUM(CASE WHEN ch.vencimento > ? AND ch.vencimento <= ? THEN ch.valor END), 0) proximos, "
        f"COUNT(CASE WHEN ch.vencimento > ? AND ch.vencimento <= ? THEN 1 END) n_proximos {_COM_SESSAO}WHERE {_ABERTA}",
        hoje, hoje, hoje, semana, hoje, semana)
    receber = a_receber(hoje)
    antigas = [linha_cobranca(c, hoje) for c in db.rows(
        _cobranca_sql() + f"WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.vencimento < ? AND NOT {_SEM_CONVENIO} ORDER BY ch.vencimento, ch.id LIMIT 3", hoje)]
    for c in antigas:
        c["dias"] = (agora.date() - date.fromisoformat(c["vencimento"])).days
    custos.gerar(custos.soma(custos.atual(), 1))  # next month's bills are "próximas" too
    vistos: set[int] = set()
    contas = []
    for d in db.rows("SELECT id, descricao, categoria, valor, data, custo_id FROM despesas WHERE pulada = 0 AND paga_em IS NULL AND data >= ? "
                     "ORDER BY data, id LIMIT 24", (agora.date() - timedelta(days=60)).isoformat()):
        if d["custo_id"] is not None and d["custo_id"] in vistos:
            continue  # one line per cost: its oldest bill still open (the overdue one, else the next)
        if d["custo_id"] is not None:
            vistos.add(d["custo_id"])
        contas.append(d)
        if len(contas) == 3:
            break
    for d in contas:
        d["vencida"] = d["data"] < hoje
        d["nome_categoria"] = custos.NOMES.get(d["categoria"], d["categoria"])
    t = f["totais"]
    return {
        "periodo": periodo, "data": dia.isoformat(), "de": f["de"], "ate": f["ate"], "hoje": hoje,
        "kpis": {"entrou": t["entrou"], "previsto_entrar": _r(t["entrou"] + t["previsto_entrar"]), "saiu": t["saiu"],
                 "previsto_sair": _r(t["saiu"] + t["previsto_sair"]), "sobrou": t["resultado"],
                 "a_receber": receber["a_receber"], "atrasado": receber["atrasado"]},
        "grafico": {"dias": f["dias"], "semanas": f["semanas"], "totais": t, "tem_dados": bool(f["movimentos"])},
        "tem_cadastro": f["tem_cadastro"], "tem_saldo": f["tem_saldo"],
        "saldo_hoje": saldo(agora.date()) if f["tem_saldo"] else None,
        "por_origem": f["por_origem"], "por_categoria": f["por_categoria"],
        "cobranca": {"n_atrasadas": abertas["n_atrasadas"], "atrasado": abertas["atrasado"], "antigas": antigas,
                     "proximos": abertas["proximos"], "n_proximos": abertas["n_proximos"],
                     "n_avisados": db.value("SELECT COUNT(*) FROM charges WHERE informado_em IS NOT NULL AND pago_em IS NULL AND cancelada_em IS NULL")},
        "contas": contas,
        # a day has no chart: its movements instead (the first ones; the fluxo has them all)
        "movimentos": f["movimentos"][:8] if periodo == "dia" else [], "n_movimentos": len(f["movimentos"]),
        "chave_pix": db.value("SELECT chave_pix FROM profile WHERE id = 1") or "",
    }


# ------------------------------------------------------------------ charges: the list, the debtors, the actions
@router.get("/cobrancas")
def cobrancas(filtro: str = "aberto", busca: str = "", limite: int = 150):
    """The charges by filter (Em aberto includes the next 7 days), the count and sum of each filter, the numbers of the
    tab, and who owes, by patient."""
    agora = db.now()
    hoje = agora.date().isoformat()
    semana = (agora.date() + timedelta(days=7)).isoformat()
    filtro = filtro if filtro in ("aberto", "atrasadas", "pagas", "todas") else "aberto"
    todas = [linha_cobranca(c, hoje) for c in db.rows(
        _cobranca_sql() + f"WHERE ch.vencimento <= ? OR ch.pago_em IS NOT NULL OR {_SEM_CONVENIO} ORDER BY ch.vencimento DESC, ch.id DESC", semana)]
    q = _norm(busca.strip())
    if q:
        todas = [c for c in todas if q in _norm(c["nome"]) or q in _norm(c["convenio_nome"] or "") or q in _norm(c["descricao"])]
    abertas = sorted((c for c in todas if c["status"] in ("pendente", "atrasado") and not c["sem_convenio"]), key=lambda c: (c["vencimento"], c["id"]))
    grupos = {"aberto": abertas, "atrasadas": [c for c in abertas if c["status"] == "atrasado"],
              "pagas": sorted((c for c in todas if c["status"] == "pago"), key=lambda c: (c["pago_em"], c["id"]), reverse=True), "todas": todas}
    soma = lambda lista: _r(sum(c["valor"] - (c["glosa"] if c["status"] == "pago" else 0) for c in lista if c["status"] != "cancelada"))
    # a cancelled charge is listed under Todas, but neither counted nor summed with the others
    contagens = {k: {"n": len([c for c in v if c["status"] != "cancelada"]), "total": soma(v)} for k, v in grupos.items()}
    contagens["todas"]["canceladas"] = len(grupos["todas"]) - contagens["todas"]["n"]
    limite = max(1, min(limite, 5000))
    # the tab's numbers are the whole consultório's, whatever the search
    k = db.row(
        "SELECT COALESCE(SUM(CASE WHEN ch.pago_em IS NULL AND ch.vencimento <= ? THEN ch.valor END), 0) em_aberto, "
        "COALESCE(SUM(CASE WHEN ch.pago_em IS NULL AND ch.vencimento < ? THEN ch.valor END), 0) em_atraso, "
        "COALESCE(SUM(CASE WHEN substr(ch.pago_em, 1, 7) = ? THEN ch.valor - ch.glosa END), 0) recebido_mes, "
        "COALESCE(SUM(CASE WHEN ch.vencimento >= ? AND ch.vencimento < ? THEN ch.valor END), 0) faturado_90, "
        "COALESCE(SUM(CASE WHEN ch.pago_em IS NULL AND ch.vencimento >= ? AND ch.vencimento < ? THEN ch.valor END), 0) atrasado_90 "
        f"FROM charges ch LEFT JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO}",
        semana, hoje, hoje[:7], (agora.date() - timedelta(days=90)).isoformat(), hoje, (agora.date() - timedelta(days=90)).isoformat(), hoje)
    pix = db.value("SELECT chave_pix FROM profile WHERE id = 1") or ""
    devedores: dict[int, dict] = {}
    # what a patient said they paid is not owed until the psychologist checks it (avisados, below)
    for c in db.rows(_cobranca_sql() + "WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL AND ch.informado_em IS NULL "
                     "AND ch.vencimento < ? ORDER BY ch.vencimento, ch.id", hoje):
        d = devedores.setdefault(c["patient_id"], {"patient_id": c["patient_id"], "nome": c["nome"], "telefone": c["telefone"], "total": 0.0,
                                                   "n": 0, "mais_antiga": c["vencimento"], "ids": [], "cobrado_em": c["cobrado_em"]})
        d["total"] = _r(d["total"] + c["valor"])
        d["n"] += 1
        d["ids"].append(c["id"])
        d["cobrado_em"] = max(d["cobrado_em"] or "", c["cobrado_em"] or "") or None
    for d in devedores.values():
        d["dias"] = (agora.date() - date.fromisoformat(d["mais_antiga"])).days
        d["mensagem"] = mensagem_devedor(d["nome"], d["n"], d["total"], d["mais_antiga"], pix)
    # what patients said they paid, waiting for the psychologist to find it in the bank (informar)
    avisados = [linha_cobranca(c, hoje) for c in db.rows(
        _cobranca_sql() + "WHERE ch.informado_em IS NOT NULL AND ch.pago_em IS NULL AND ch.cancelada_em IS NULL ORDER BY ch.informado_em, ch.id")]
    return {
        "filtro": filtro, "busca": busca, "contagens": contagens, "linhas": logic.com_recibo_enviado(grupos[filtro][:limite]),
        "total_linhas": len(grupos[filtro]), "avisados": logic.com_recibo_enviado(avisados),
        "kpis": {"em_aberto": k["em_aberto"], "em_atraso": k["em_atraso"], "recebido_mes": _r(k["recebido_mes"]),
                 "inadimplencia": _r(k["atrasado_90"] / k["faturado_90"]) if k["faturado_90"] else 0.0,
                 "faturado_90": k["faturado_90"], "atrasado_90": k["atrasado_90"]},
        "devedores": sorted(devedores.values(), key=lambda d: (-d["total"], d["nome"])),
        "chave_pix": pix, "hoje": hoje,
    }


SEM_PIX = logic.SEM_PIX
descricao_msg = logic.descricao_msg


def mensagem_devedor(nome: str, n: int, total: float, desde: str, pix: str) -> str:
    if n == 1:
        aberto = f"O pagamento da sessão de {logic.fmt_dia(desde)}, de {logic.reais(total)}, está em aberto."
    else:
        aberto = f"O pagamento de {n} sessões, desde {logic.fmt_dia(desde)}, está em aberto: {logic.reais(total)} ao todo."
    como = (f"Dá para pagar {'tudo de uma vez ' if n > 1 else ''}pelo Pix de {logic.reais(total)} para a chave {pix}." if pix else SEM_PIX)
    return f"Oi, {logic.primeiro_nome(nome)}. {aberto} {como} Se já pagou, pode desconsiderar esta mensagem."


@router.post("/cobrancas/cobrar-tudo")
def cobrar_tudo(body: dict = Body(...)):
    """Everything a patient owes in one message, sent from the psychologist's own WhatsApp: the screen opens it with this
    text; here the charges are marked as collected."""
    pid = int(body.get("patient_id") or 0)
    p = db.row("SELECT id, nome, telefone FROM patients WHERE id = ?", pid)
    if not p:
        _erro("Paciente não encontrado.", 404)
    hoje = db.now().date().isoformat()
    abertas = db.rows("SELECT id, valor, vencimento FROM charges WHERE patient_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                      "AND convenio_id IS NULL AND informado_em IS NULL AND vencimento < ? ORDER BY vencimento", pid, hoje)
    if not abertas:
        _erro("Não há nada em atraso para esse paciente.", 409)
    total = _r(sum(c["valor"] for c in abertas))
    with db.tx() as c:
        c.executemany("UPDATE charges SET cobrado_em = ? WHERE id = ?", [(iso(db.now()), x["id"]) for x in abertas])
        # the charge messages the automations left for this patient are covered by this one (Pendências stops asking)
        c.execute("UPDATE outbox SET enviada_em = COALESCE(enviada_em, ?) WHERE patient_id = ? AND origem = 'cobranca'", (iso(db.now()), pid))
        log(c, "psi", _me(), f"Cobrou de {p['nome']} tudo o que estava em atraso ({logic.reais(total)}) pelo WhatsApp.")
    return {"total": total, "n": len(abertas), "telefone": p["telefone"],
            "mensagem": mensagem_devedor(p["nome"], len(abertas), total, abertas[0]["vencimento"], db.value("SELECT chave_pix FROM profile WHERE id = 1") or "")}


def _quando_pago(v) -> str:
    """When a payment came in: today now, or a past day the screen gave."""
    agora = db.now()
    if not v:
        return iso(agora)
    d = _data(v, "A data do recebimento")
    if d > agora.date():
        _erro("A data do recebimento não pode ser depois de hoje.")
    return iso(agora) if d == agora.date() else f"{d.isoformat()}T12:00"


def forma(v, padrao: str = "") -> str:
    v = str(v or padrao or "")
    if v and v not in FORMAS:
        _erro("Forma de pagamento: Pix, dinheiro, cartão de débito, cartão de crédito, transferência ou link de pagamento.")
    return v


def pagar(c, ch: dict, body: dict, quem: str = "psi") -> None:
    """Marks a charge paid (main.charge_action 'pagar'): when, how, and for a plan's session what it refused (glosa)."""
    quando = _quando_pago(body.get("pago_em")) if quem == "psi" else iso(db.now())
    f = forma(body.get("forma"), "convenio" if ch.get("convenio_id") else ("pix" if quem == "pac" else ""))
    glosa, motivo = 0.0, ""
    if ch.get("convenio_id") and body.get("glosa") not in (None, "", 0, "0"):
        glosa = _valor(body.get("glosa"), "A glosa", 0, ch["valor"])
        motivo = _texto(body.get("glosa_motivo"), 200)
    c.execute("UPDATE charges SET pago_em = ?, forma = ?, glosa = ?, glosa_motivo = ?, retido = ? WHERE id = ?",
              (quando, f, glosa, motivo, retido_hoje(c, ch, glosa), ch["id"]))


def receber(c, ch: dict, body: dict, quem: str, autor: str) -> None:
    """A charge paid, with the day's record and the receipt: the psychologist's "Recebi" (main.charge_action, also
    confirming what the patient informed) and the Pix automático (asaas.py, quem 'auto'). Each payment comes through
    here once."""
    pagar(c, ch, body, quem)
    fechar_aviso(c, ch["id"])
    if quem == "auto":
        texto = f"Recebeu {logic.reais(ch['valor'])} de {ch['nome']} pelo Pix automático."
    else:
        como = FORMAS.get(c.execute("SELECT forma FROM charges WHERE id = ?", (ch["id"],)).fetchone()[0], "")
        texto = (f"{'Pagou' if quem == 'pac' else 'Registrou o pagamento de'} {logic.reais(ch['valor'])}" + (f" via {como.lower()}" if como else "")
                 + (f" de {ch['nome']}." if quem == "psi" else "."))
    log(c, quem, autor, texto)
    if ch["convenio_id"] is None:  # the plan's payment is no receipt for the patient
        logic.depois_do_pagamento(c, ch["id"])


# ------------------------------------------------------------------ "Avisar que paguei": the patient says, the psychologist confirms
def _link_aviso(cid: int) -> str:
    return f"/financeiro?aba=cobranca&avisou={cid}"


def fechar_aviso(c, cid: int) -> None:
    """The alert of a payment the patient informed is done: confirmed, not found, or the charge cancelled."""
    c.execute("UPDATE alerts SET resolvido_em = ? WHERE link = ? AND resolvido_em IS NULL", (iso(db.now()), _link_aviso(cid)))


def informar(c, ch: dict, desfazer: bool = False) -> str | None:
    """The patient's "Avisar que paguei": the charge keeps open, marked as informed, and the psychologist gets an alert
    to check the bank. No payment, receipt, cash-flow or tax entry until they confirm it with "Recebi". `desfazer`: the
    patient takes it back while it is not confirmed. Returns informado_em."""
    primeiro = logic.primeiro_nome(ch["nome"])
    if desfazer:
        if ch.get("informado_em"):
            c.execute("UPDATE charges SET informado_em = NULL WHERE id = ?", (ch["id"],))
            fechar_aviso(c, ch["id"])
            log(c, "pac", primeiro, f"Desfez o aviso de pagamento de {logic.reais(ch['valor'])} ({ch['descricao']}).")
        return None
    if ch.get("informado_em"):
        return ch["informado_em"]  # told once: no second alert
    agora = iso(db.now())
    c.execute("UPDATE charges SET informado_em = ? WHERE id = ?", (agora, ch["id"]))
    logic.alertar(c, "aviso", f"{primeiro} avisou que pagou {logic.reais(ch['valor'])} por Pix: confirme o recebimento",
                  f"{ch['descricao']}. Confira no extrato do banco e, na Cobrança, toque em Confirmar recebimento ou em Não encontrei.",
                  ch["patient_id"], _link_aviso(ch["id"]))
    log(c, "pac", primeiro, f"Avisou que pagou {logic.reais(ch['valor'])} ({ch['descricao']}).")
    from . import push  # it imports auth, which imports logic: loaded on first use
    push.ao_psicologo(c, "Pagamento informado", f"{primeiro} avisou que pagou pelo Pix. Confira no banco e confirme o recebimento.",
                      "/financeiro?aba=cobranca", f"pagamento-{ch['patient_id']}")  # one notice per patient: the newest replaces the others
    return agora


def nao_encontrei(c, ch: dict) -> None:
    """The psychologist didn't find the payment the patient informed: the charge is open as before, and the patient's
    phone says there is a payment open."""
    if ch["pago_em"] or ch["cancelada_em"] or not ch.get("informado_em"):
        _erro("Essa cobrança não tem aviso de pagamento para conferir.", 409)
    c.execute("UPDATE charges SET informado_em = NULL WHERE id = ?", (ch["id"],))
    fechar_aviso(c, ch["id"])
    log(c, "psi", _me(), f"Não encontrou o pagamento que {ch['nome']} avisou ({logic.reais(ch['valor'])}, {ch['descricao']}).")
    from . import push
    push.ao_paciente(c, ch["patient_id"], "cobranca")


def desfazer(c, ch: dict) -> None:
    """A payment registered by mistake: the charge is open again, with its value from before a package split it, without
    a plan's refusal and without the receipts of that payment (the real one gets its own): the comprovante nobody sent
    yet goes away. The patient's "Avisar que paguei" was answered by that payment, so it doesn't come back either."""
    valor = ch.get("valor_original") if ch.get("valor_original") is not None else ch["valor"]
    c.execute("UPDATE charges SET pago_em = NULL, forma = '', glosa = 0, glosa_motivo = '', retido = 0, valor = ?, valor_original = NULL, "
              "recibo_em = NULL, receita_em = NULL, informado_em = NULL WHERE id = ?", (valor, ch["id"]))
    c.execute("DELETE FROM outbox WHERE origem = 'recibo' AND json_extract(dados, '$.recibo') = ? AND enviada_em IS NULL "
              "AND COALESCE(json_extract(dados, '$.email'), '') NOT IN ('enviando', 'enviado')", (ch["id"],))
    volta = f" Ela volta a valer {logic.reais(valor)}." if abs(valor - ch["valor"]) >= 0.01 else ""
    log(c, "psi", _me(), f"Desfez o recebimento de {logic.reais(ch['valor'])} de {ch['nome']} ({ch['descricao']}).{volta}")
    from . import nfse  # nfse imports tributos, which imports this module: loaded on first use
    nfse.ao_desfazer(c, ch)  # a note still queued goes away; an authorized one is announced, to be cancelled
    if ch.get("receita_em"):
        logic.alertar(c, "aviso", "Cancele o recibo no Receita Saúde",
                      f"O recebimento de {logic.reais(ch['valor'])} de {ch['nome']} ({ch['descricao']}) foi desfeito, mas o recibo já tinha sido "
                      "emitido no Receita Saúde. Cancele esse recibo no app da Receita Federal.", ch["patient_id"], "/financeiro?aba=receita")


def para_o_paciente(c, ch: dict) -> None:
    """A plan's session the plan will not pay (missed, called off too late, refused before billing) charged to the
    patient instead: a private charge at the patient's value, due today, with the Pix and the reminders of any other."""
    if ch["convenio_id"] is None or ch["pago_em"] or ch["cancelada_em"]:
        _erro("Só uma sessão do convênio ainda em aberto pode passar para o paciente.", 409)
    p = c.execute("SELECT valor FROM patients WHERE id = ?", (ch["patient_id"],)).fetchone()
    valor = p["valor"] if p and (p["valor"] or 0) > 0 else ch["valor"]
    c.execute("UPDATE charges SET convenio_id = NULL, enviado_em = NULL, guia = '', valor = ?, vencimento = ?, cobrado_em = NULL WHERE id = ?",
              (valor, db.now().date().isoformat(), ch["id"]))
    log(c, "psi", _me(), f"Passou a cobrança de {ch['nome']} ({ch['descricao']}) do convênio para o paciente: {logic.reais(valor)}.")


@router.post("/cobrancas/receber")
def receber_varias(body: dict = Body(...)):
    """Several charges of one patient paid at once: a package of sessions (one amount for N sessions, split among them)
    or everything that was owed."""
    ids = [int(x) for x in (body.get("ids") or [])][:60]
    if not ids:
        _erro("Escolha as sessões que esse pagamento quita.")
    chs = db.rows(f"SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.id IN ({', '.join('?' * len(ids))}) "
                  "ORDER BY ch.vencimento, ch.id", *ids)
    if len(chs) != len(set(ids)) or len({c["patient_id"] for c in chs}) != 1:
        _erro("Escolha cobranças de um paciente só.")
    if any(c["pago_em"] or c["cancelada_em"] or c["convenio_id"] for c in chs):
        _erro("Alguma dessas cobranças já foi paga, cancelada ou é do convênio.", 409)
    soma = _r(sum(c["valor"] for c in chs))
    total = _valor(body.get("total"), "O valor recebido") if body.get("total") not in (None, "") else soma
    quando, f = _quando_pago(body.get("pago_em")), forma(body.get("forma"))
    # one amount for N sessions: each session gets its share (the last one the cents left over)
    partes = [round(total / len(chs), 2)] * len(chs)
    partes[-1] = _r(total - sum(partes[:-1]))
    pacote = abs(total - soma) >= 0.01
    with db.tx() as c:
        for ch, v in zip(chs, partes):
            # a package keeps each session's value from before the split: undoing the payment brings it back
            c.execute("UPDATE charges SET pago_em = ?, forma = ?, valor = ?, valor_original = CASE WHEN ? THEN COALESCE(valor_original, valor) "
                      "ELSE valor_original END WHERE id = ?", (quando, f, v if pacote else ch["valor"], int(pacote), ch["id"]))
        nome = chs[0]["nome"]
        log(c, "psi", _me(), f"Registrou o pagamento de {len(chs)} {'sessão' if len(chs) == 1 else 'sessões'} de {nome} de uma vez: {logic.reais(total)}"
            + (f" via {FORMAS[f].lower()}." if f else "."))
        for ch in chs:
            fechar_aviso(c, ch["id"])
            logic.depois_do_pagamento(c, ch["id"])
    return {"ok": True, "n": len(chs), "total": total}


@router.post("/charges")
def nova_cobranca(body: dict = Body(...)):
    """A charge outside the sessions: a session not on the agenda, a report, a package. `repetir`: every month, N times."""
    pid = int(body.get("patient_id") or 0)
    p = db.row("SELECT id, nome, status FROM patients WHERE id = ?", pid)
    if not p:
        _erro("Escolha o paciente.")
    exclusao.recusar_arquivado(p)
    descricao = _texto(body.get("descricao")) or "Sessão avulsa"
    valor = _valor(body.get("valor"))
    venc = _data(body.get("vencimento") or db.now().date().isoformat(), "A data")
    n = int(_valor(body.get("repetir") or 1, "O número de meses", 1, REPETIR_MAX, reais=False))
    pago = bool(body.get("pago"))
    quando = _quando_pago(body.get("pago_em")) if pago else None
    f = forma(body.get("forma")) if pago else ""
    ids = []
    with db.tx() as c:
        for i in range(n):
            d = _mais_meses(venc, i)
            cur = c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em, forma) VALUES (?, ?, ?, ?, ?, ?)",
                            (pid, descricao, valor, d.isoformat(), quando if i == 0 else None, f if i == 0 else ""))
            ids.append(cur.lastrowid)
        log(c, "psi", _me(), f"Registrou uma cobrança para {p['nome']}: {descricao}, {logic.reais(valor)}" + (f", por {n} meses." if n > 1 else "."))
        if pago:
            logic.depois_do_pagamento(c, ids[0])
    return {"ids": ids}


@router.patch("/charges/{cid}")
def editar_cobranca(cid: int, body: dict = Body(...)):
    """The plan's guide number, and the description or value of a charge not paid yet."""
    ch = db.row("SELECT * FROM charges WHERE id = ?", cid)
    if not ch:
        _erro("Cobrança não encontrada.", 404)
    sets: dict = {}
    if "guia" in body:
        sets["guia"] = _texto(body.get("guia"), 40)
    if "descricao" in body:
        sets["descricao"] = _texto(body.get("descricao")) or ch["descricao"]
    if "valor" in body:
        if ch["pago_em"]:
            _erro("Essa cobrança já foi paga. Desfaça o recebimento antes de mudar o valor.", 409)
        sets["valor"] = _valor(body.get("valor"))
    if sets:
        # what changed, from what to what: a value lowered or a description rewritten is in the history by name
        mudou = [f"o valor de {logic.reais(ch['valor'])} para {logic.reais(sets['valor'])}" if "valor" in sets and abs(sets["valor"] - ch["valor"]) >= 0.005 else "",
                 f"a descrição para \"{sets['descricao']}\"" if sets.get("descricao", ch["descricao"]) != ch["descricao"] else "",
                 "o número da guia" if sets.get("guia", ch["guia"] or "") != (ch["guia"] or "") else ""]
        mudou = [m for m in mudou if m]
        with db.tx() as c:
            c.execute(f"UPDATE charges SET {', '.join(k + ' = ?' for k in sets)} WHERE id = ?", (*sets.values(), cid))
            if mudou:
                nome = db.value("SELECT nome FROM patients WHERE id = ?", ch["patient_id"]) or "paciente"
                log(c, "psi", _me(), f"Mudou na cobrança de {nome} ({ch['descricao']}) " + ", ".join(mudou) + ".")
    return logic.com_recibo_enviado([linha_cobranca(db.row(_cobranca_sql() + "WHERE ch.id = ?", cid))])[0]


# ------------------------------------------------------------------ lançamentos: income and outgoings outside sessions and costs
def _mais_meses(d: date, n: int) -> date:
    k = d.year * 12 + d.month - 1 + n
    y, m = divmod(k, 12)
    return date(y, m + 1, min(d.day, calendar.monthrange(y, m + 1)[1]))


def _lancamento(lid: int) -> dict:
    l = db.row("SELECT * FROM lancamentos WHERE id = ?", lid)
    if not l:
        _erro("Lançamento não encontrado.", 404)
    return l


def _campos_lancamento(body: dict, atual: dict | None = None) -> dict:
    """The fields of an entry, checked. `atual`: the entry being changed (only what was sent changes)."""
    base = {**(atual or {}), **body}
    tipo = base.get("tipo")
    if tipo not in ("entrada", "saida"):
        _erro("Diga se é uma entrada ou uma saída.")
    origem = base.get("origem") or ("externo" if tipo == "entrada" else "outro")
    if tipo == "entrada" and origem not in ("externo", "convenio", "paciente") or tipo == "saida" and origem not in SAIDAS:
        _erro("De onde veio (ou para onde foi) esse dinheiro?")
    categoria = base.get("categoria") or ""
    if tipo == "entrada" and origem == "externo":
        categoria = categoria if categoria in ENTRADAS else "outro"
    elif tipo == "entrada":
        categoria = origem
    elif categoria not in SAIDAS[origem]:
        categoria = next(iter(SAIDAS[origem])) if len(SAIDAS[origem]) == 1 else "outro"
    out = {"tipo": tipo, "origem": origem, "categoria": categoria}
    out["descricao"] = _texto(base.get("descricao")) or nome_categoria(tipo, origem, categoria)
    out["valor"] = _valor(base.get("valor"))
    out["data"] = _data(base.get("data"), "A data").isoformat()
    out["patient_id"] = out["convenio_id"] = None
    if origem == "paciente":
        out["patient_id"] = int(base.get("patient_id") or 0) or None
        if not out["patient_id"] or not db.value("SELECT 1 FROM patients WHERE id = ?", out["patient_id"]):
            _erro("Escolha o paciente.")
    if origem == "convenio":
        out["convenio_id"] = int(base.get("convenio_id") or 0) or None
        if not out["convenio_id"] or not db.value("SELECT 1 FROM convenios WHERE id = ?", out["convenio_id"]):
            _erro("Escolha o convênio.")
    out["pagador"] = _texto(base.get("pagador"), 120) if tipo == "entrada" else ""
    out["pagador_doc"] = documento(base.get("pagador_doc")) if tipo == "entrada" else ""
    out["retido"] = _valor(base.get("retido") or 0, "O imposto retido", 0, out["valor"]) if tipo == "entrada" else 0
    # who paid, a person or a company: a company's income already had tax withheld and stays out of the Carnê-Leão
    # (app/tributos.py), even without its CNPJ; when not said, a CNPJ or a withholding means a company
    pt = base.get("pagador_tipo")
    if tipo != "entrada":
        pt = ""
    elif origem == "convenio":
        pt = "pj"
    elif pt not in ("pf", "pj"):
        pt = "pj" if len(out["pagador_doc"]) == 14 or out["retido"] > 0 else "pf"
    if any(k in body for k in ("pagador_tipo", "pagador_doc", "retido")):  # an old entry changed elsewhere is not blocked
        if pt == "pj" and len(out["pagador_doc"]) == 11:
            _erro("Para empresa, informe o CNPJ (ou deixe em branco).")
        if pt == "pf" and (len(out["pagador_doc"]) == 14 or out["retido"] > 0):
            _erro("CNPJ e imposto retido são de empresa. Marque que quem pagou foi uma empresa.")
    out["pagador_tipo"] = pt
    out["competencia"] = ""
    if tipo == "saida" and origem == "imposto" and categoria in COM_COMPETENCIA:
        out["competencia"] = str(base.get("competencia") or "").strip()
        if out["competencia"] and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", out["competencia"]):
            _erro("Mês de competência: escolha um mês válido.")
    padrao = SAIDAS[origem][categoria][1] if tipo == "saida" else False
    out["dedutivel"] = int(bool(base.get("dedutivel", padrao))) if tipo == "saida" and origem != "retirada" else 0
    out["no_fluxo"] = int(bool(base.get("no_fluxo", True)))
    out["observacao"] = str(base.get("observacao") or "").strip()[:1000]
    out["comprovante"] = _comprovante_id(base.get("comprovante"))
    return out


def _pago_em_dia(v) -> str | None:
    if not v:
        return None
    d = _data(v, "A data do pagamento")
    if d > db.now().date():
        _erro("A data do pagamento não pode ser depois de hoje.")
    return d.isoformat()


def _lancamento_saida(l: dict) -> dict:
    return {**l, "dedutivel": bool(l["dedutivel"]), "no_fluxo": bool(l["no_fluxo"]), "nome_categoria": nome_categoria(l["tipo"], l["origem"], l["categoria"]),
            "pede_competencia": l["tipo"] == "saida" and l["origem"] == "imposto" and l["categoria"] in COM_COMPETENCIA and not l["tributo"],
            "pagador_doc_fmt": doc_formatado(l["pagador_doc"]),
            "na_serie": db.value("SELECT COUNT(*) FROM lancamentos WHERE serie = ? AND serie != ''", l["serie"]) or 1,
            "depois": db.value("SELECT COUNT(*) FROM lancamentos WHERE serie = ? AND serie != '' AND (data > ? OR (data = ? AND id > ?))",
                               l["serie"], l["data"], l["data"], l["id"]) or 0}


@router.get("/lancamentos/{lid}")
def ver_lancamento(lid: int):
    return _lancamento_saida(_lancamento(lid))


@router.post("/lancamentos")
def criar_lancamento(body: dict = Body(...)):
    """An entry, or one per month for `repetir` months (sharing a `serie`); only the first can be already paid."""
    d = _campos_lancamento(body)
    n = int(_valor(body.get("repetir") or 1, "O número de meses", 1, REPETIR_MAX, reais=False))
    pago_em = _pago_em_dia(body.get("pago_em") or (db.now().date().isoformat() if body.get("pago") else None))
    serie = secrets.token_hex(6) if n > 1 else ""
    ids = []
    with db.tx() as c:
        for i in range(n):
            linha = {**d, "data": _mais_meses(date.fromisoformat(d["data"]), i).isoformat(), "pago_em": pago_em if i == 0 else None,
                     "serie": serie, "criado_em": iso(db.now()), "competencia": custos.soma(d["competencia"], i) if d["competencia"] else ""}
            cur = c.execute(f"INSERT INTO lancamentos ({', '.join(linha)}) VALUES ({', '.join('?' * len(linha))})", tuple(linha.values()))
            ids.append(cur.lastrowid)
        log(c, "psi", _me(), f"Registrou {'uma entrada' if d['tipo'] == 'entrada' else 'uma saída'} no fluxo de caixa: {d['descricao']}, "
            f"{logic.reais(d['valor'])}" + (f", por {n} meses." if n > 1 else "."))
    return {"ids": ids, "serie": serie}


@router.put("/lancamentos/{lid}")
def editar_lancamento(lid: int, body: dict = Body(...), escopo: str = "este"):
    """`escopo`: "este" changes this entry only; "proximos" carries the change (except dates and payment) to the later
    entries of the same series."""
    l = _lancamento(lid)
    d = _campos_lancamento({k: v for k, v in body.items() if k not in ("tipo", "serie", "id", "criado_em")}, l)
    pago_em = _pago_em_dia(body["pago_em"]) if "pago_em" in body else l["pago_em"]
    with db.tx() as c:
        c.execute(f"UPDATE lancamentos SET {', '.join(k + ' = ?' for k in d)}, pago_em = ? WHERE id = ?", (*d.values(), pago_em, lid))
        n = 0
        if escopo == "proximos" and l["serie"]:
            comum = {k: v for k, v in d.items() if k not in ("data", "comprovante", "competencia")}  # each month keeps its own
            cur = c.execute(f"UPDATE lancamentos SET {', '.join(k + ' = ?' for k in comum)} WHERE serie = ? AND (data > ? OR (data = ? AND id > ?))",
                            (*comum.values(), l["serie"], l["data"], l["data"], lid))
            n = cur.rowcount
        log(c, "psi", _me(), f"Mudou o lançamento {d['descricao']}" + (f" e os {n} seguintes." if n else "."))
    return {"ok": True, "seguintes": n}


@router.delete("/lancamentos/{lid}")
def apagar_lancamento(lid: int, escopo: str = "este"):
    """This entry, or ("proximos") this one and the later ones of its series that were not paid."""
    l = _lancamento(lid)
    if db.value("SELECT 1 FROM faturas WHERE lancamento_id = ? AND status != 'cancelada'", lid):
        raise HTTPException(409, "Este lançamento é de uma fatura de empresa: cancele a fatura em Financeiro, Faturas das empresas.")
    with db.tx() as c:
        c.execute("DELETE FROM lancamentos WHERE id = ?", (lid,))
        n = 0
        if escopo == "proximos" and l["serie"]:
            n = c.execute("DELETE FROM lancamentos WHERE serie = ? AND pago_em IS NULL AND (data > ? OR (data = ? AND id > ?))",
                          (l["serie"], l["data"], l["data"], lid)).rowcount
        log(c, "psi", _me(), f"Apagou o lançamento {l['descricao']}" + (f" e os {n} seguintes." if n else "."))
    return {"ok": True, "seguintes": n}


@router.post("/lancamentos/{lid}/pagar")
def pagar_lancamento(lid: int, body: dict = Body(default={})):
    """Received or paid on `pago_em` (today when not given); `{pago_em: null}` undoes it."""
    l = _lancamento(lid)
    if "pago_em" in body and body["pago_em"] is None:
        quando = None
    else:
        quando = _pago_em_dia(body.get("pago_em") or db.now().date().isoformat())
    with db.tx() as c:
        c.execute("UPDATE lancamentos SET pago_em = ? WHERE id = ?", (quando, lid))
        log(c, "psi", _me(), f"{'Marcou' if quando else 'Desmarcou'} {l['descricao']} como {'recebido' if l['tipo'] == 'entrada' else 'pago'}.")
    return {"ok": True, "pago_em": quando}


@router.get("/financeiro/catalogo")
def catalogo():
    """What the entry and outgoing forms offer."""
    return {
        "entradas": [{"chave": k, "nome": v} for k, v in ENTRADAS.items()],
        "saidas": {o: [{"chave": k, "nome": n, "dedutivel": d, "competencia": o == "imposto" and k in COM_COMPETENCIA} for k, (n, d) in cats.items()]
                   for o, cats in SAIDAS.items()},
        "custos": custos.catalogo(), "tipos_custo": [{"chave": k, "nome": v} for k, v in custos.TIPOS.items() if k not in ("por_sessao", "percentual")],
        "formas": [{"chave": k, "nome": v} for k, v in FORMAS.items() if k != "convenio"],
        "convenios": convenios(),
        "pacientes": db.rows("SELECT id, nome, tipo, convenio_id FROM patients WHERE status = 'ativo' ORDER BY nome COLLATE NOCASE"),
    }


# ------------------------------------------------------------------ receipts of payments (a photo or a PDF), for the livro-caixa
COMPROVANTE_MAX = 1_400_000


def _comprovante_id(v) -> str | None:
    if not v:
        return None
    if not isinstance(v, str) or not db.value("SELECT 1 FROM imagens WHERE id = ? AND papel = 'comprovante'", v):
        _erro("O comprovante não foi encontrado. Envie de novo.")
    return v


def _tipo_arquivo(dados: bytes) -> str | None:
    if dados[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if dados[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if dados[:4] == b"RIFF" and dados[8:12] == b"WEBP":
        return "image/webp"
    if dados[:5] == b"%PDF-":
        return "application/pdf"
    return None


@router.post("/comprovantes")
def enviar_comprovante(body: dict = Body(...)):
    """A receipt as a data URL. It lives with the consultório's images ("comprovante": never on the public page)."""
    m = re.fullmatch(r"data:[a-z/+.-]+;base64,([A-Za-z0-9+/=\s]+)", str(body.get("dados") or ""))
    if not m:
        _erro("Envie o comprovante como foto (JPG, PNG) ou PDF.")
    try:
        dados = base64.b64decode(m.group(1), validate=False)
    except (binascii.Error, ValueError):
        _erro("Não deu para ler esse arquivo. Tente outro.")
    dados = imagem.para_jpeg(dados) or dados  # an iPhone's photo (HEIC) kept as a JPEG
    mime = _tipo_arquivo(dados)
    if not mime:
        _erro("O comprovante precisa ser uma foto (JPG, PNG, WebP) ou um PDF.")
    if len(dados) > COMPROVANTE_MAX:
        _erro("O arquivo passou de 1,4 MB. Tente uma foto menor.")
    iid = secrets.token_urlsafe(12)
    with db.tx() as c:
        c.execute("INSERT INTO imagens (id, papel, mime, dados, bytes, criado_em) VALUES (?, 'comprovante', ?, ?, ?, ?)",
                  (iid, mime, dados, len(dados), iso(db.now())))
    return {"id": iid, "mime": mime, "url": f"/api/comprovantes/{iid}"}


@router.get("/comprovantes/{iid}")
def ver_comprovante(iid: str):
    r = db.row("SELECT mime, dados FROM imagens WHERE id = ? AND papel = 'comprovante'", iid)
    if not r:
        _erro("Comprovante não encontrado.", 404)
    return Response(r["dados"], media_type=r["mime"], headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


# ------------------------------------------------------------------ health plans
# a plan's session that can be billed: done, or already past and never marked as missed or called off
_FATURAVEL = "(ap.status = 'realizada' OR (ap.status IN ('agendada', 'confirmada') AND ap.inicio < ?))"


def _faturavel(x: dict, agora: str) -> bool:
    return x["sessao_status"] in ("realizada", None) or (x["sessao_status"] in ("agendada", "confirmada") and (x["sessao_inicio"] or "") < agora)


def convenios() -> list[dict]:
    hoje = db.now().date().isoformat()
    out = []
    for cv in db.rows("SELECT * FROM convenios ORDER BY ativo DESC, nome COLLATE NOCASE"):
        cv["ativo"] = bool(cv["ativo"])
        cv["pacientes"] = db.value("SELECT COUNT(*) FROM patients WHERE convenio_id = ? AND tipo = 'convenio' AND status = 'ativo'", cv["id"]) or 0
        cv["a_enviar"] = db.value("SELECT COUNT(*) FROM charges ch JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.convenio_id = ? "
                                  f"AND {_FATURAVEL} AND ch.enviado_em IS NULL AND ch.pago_em IS NULL AND ch.cancelada_em IS NULL", cv["id"], iso(db.now())) or 0
        devido = (f"FROM charges ch LEFT JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.convenio_id = ? AND ch.pago_em IS NULL "
                  f"AND ch.cancelada_em IS NULL AND NOT {_SEM_CONVENIO}")
        cv["aguardando"] = db.value(f"SELECT COALESCE(SUM(ch.valor), 0) {devido} AND ch.enviado_em IS NOT NULL", cv["id"]) or 0
        cv["atrasado"] = db.value(f"SELECT COALESCE(SUM(ch.valor), 0) {devido} AND ch.vencimento < ?", cv["id"], hoje) or 0
        cv["faltas"] = db.value("SELECT COUNT(*) FROM charges ch JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.convenio_id = ? "
                                f"AND ch.cancelada_em IS NULL AND {_SEM_CONVENIO}", cv["id"]) or 0
        cv["cnpj_fmt"] = doc_formatado(cv["cnpj"])
        out.append(cv)
    return out


def _convenio(cid: int) -> dict:
    cv = db.row("SELECT * FROM convenios WHERE id = ?", cid)
    if not cv:
        _erro("Convênio não encontrado.", 404)
    return cv


def _campos_convenio(body: dict, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **body}
    out = {"nome": _texto(base.get("nome"), 80)}
    if not out["nome"]:
        _erro("Escreva o nome do convênio.")
    if db.value("SELECT 1 FROM convenios WHERE nome = ? COLLATE NOCASE AND id != ?", out["nome"], (atual or {}).get("id", 0)):
        _erro("Já existe um convênio com esse nome.", 409)
    ans = re.sub(r"\D", "", str(base.get("registro_ans") or ""))
    if ans and len(ans) != 6:
        _erro("O registro na ANS tem 6 números.")
    out["registro_ans"] = ans
    cnpj = re.sub(r"\D", "", str(base.get("cnpj") or ""))
    if cnpj and not cnpj_valido(cnpj):
        _erro("Esse CNPJ não confere. Confira os números.")
    out["cnpj"] = cnpj
    out["valor_sessao"] = _valor(base.get("valor_sessao") or 0, "O valor por sessão", 0, 100_000)
    out["prazo_dias"] = int(_valor(base.get("prazo_dias") if base.get("prazo_dias") not in (None, "") else 30, "O prazo de pagamento", 0, 180, reais=False))
    out["retencao"] = _valor(base.get("retencao") or 0, "A retenção", 0, 100, reais=False)
    out["observacao"] = str(base.get("observacao") or "").strip()[:500]
    out["ativo"] = int(bool(base.get("ativo", True)))
    return out


@router.get("/convenios")
def listar_convenios():
    return convenios()


@router.post("/convenios")
def criar_convenio(body: dict = Body(...)):
    d = _campos_convenio(body)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO convenios ({', '.join(d)}, criado_em) VALUES ({', '.join('?' * len(d))}, ?)", (*d.values(), iso(db.now())))
        log(c, "psi", _me(), f"Cadastrou o convênio {d['nome']}.")
    return {"id": cur.lastrowid, **d}


@router.put("/convenios/{cid}")
def editar_convenio(cid: int, body: dict = Body(...)):
    cv = _convenio(cid)
    d = _campos_convenio(body, cv)
    with db.tx() as c:
        c.execute(f"UPDATE convenios SET {', '.join(k + ' = ?' for k in d)} WHERE id = ?", (*d.values(), cid))
        if d["nome"] != cv["nome"]:  # the patients keep the plan's name beside its id
            c.execute("UPDATE patients SET convenio = ? WHERE convenio_id = ?", (d["nome"], cid))
        log(c, "psi", _me(), f"Atualizou o convênio {d['nome']}.")
    return {"ok": True}


@router.delete("/convenios/{cid}")
def apagar_convenio(cid: int):
    cv = _convenio(cid)
    if db.value("SELECT 1 FROM charges WHERE convenio_id = ? UNION SELECT 1 FROM patients WHERE convenio_id = ? UNION "
                "SELECT 1 FROM lancamentos WHERE convenio_id = ? LIMIT 1", cid, cid, cid):
        _erro("Esse convênio já tem pacientes ou sessões. Desative em vez de apagar: o histórico fica.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM convenios WHERE id = ?", (cid,))
        log(c, "psi", _me(), f"Apagou o convênio {cv['nome']}.")
    return {"ok": True}


def convenio_do_paciente(p: dict) -> dict | None:
    """The active plan that pays this patient's sessions, if any."""
    if p.get("tipo") != "convenio" or not p.get("convenio_id"):
        return None
    return db.row("SELECT * FROM convenios WHERE id = ? AND ativo = 1", p["convenio_id"])


def cobranca_da_sessao(p: dict, dia: date, cv: dict | None) -> tuple[float, str, int | None]:
    """A session's charge: (value, due day, plan). A plan pays its own value (the patient's when it has none) after its
    payment term."""
    if not cv:
        return p["valor"], dia.isoformat(), None
    return (cv["valor_sessao"] if cv["valor_sessao"] > 0 else p["valor"]), (dia + timedelta(days=cv["prazo_dias"])).isoformat(), cv["id"]


def cadastro_convenio(body: dict, out: dict) -> dict:
    """The plan fields of a patient's sign-up (main._cadastro): the plan chosen among the registered ones, kept by id
    and by name, and the card number. A private patient has neither."""
    tipo = out.get("tipo", body.get("tipo"))
    if "tipo" in out and tipo == "particular":
        return {"convenio_id": None, "carteirinha": ""}
    extra: dict = {}
    if "convenio_id" in body:
        cid = body.get("convenio_id")
        if cid in (None, "", 0):
            extra["convenio_id"], extra["convenio"] = None, ""
        else:
            cv = db.row("SELECT id, nome FROM convenios WHERE id = ?", int(cid))
            if not cv:
                _erro("Esse convênio não está cadastrado.")
            extra["convenio_id"], extra["convenio"] = cv["id"], cv["nome"]
    elif tipo == "convenio" and body.get("convenio"):  # from the waiting list, where only the name was kept
        cid = db.value("SELECT id FROM convenios WHERE nome = ? COLLATE NOCASE", str(body["convenio"]).strip())
        if cid:
            extra["convenio_id"] = cid
    if "carteirinha" in body:
        extra["carteirinha"] = re.sub(r"[^0-9A-Za-z.\- ]", "", str(body.get("carteirinha") or "")).strip()[:40]
    return extra


def reajustar_cobrancas(c, pid: int) -> None:
    """The patient became (or stopped being) a plan's: the charges of sessions still to come, not paid nor billed, follow."""
    p = c.execute("SELECT * FROM patients WHERE id = ?", (pid,)).fetchone()
    cv = None
    if p and p["tipo"] == "convenio" and p["convenio_id"]:
        cv = c.execute("SELECT * FROM convenios WHERE id = ? AND ativo = 1", (p["convenio_id"],)).fetchone()
    for ch in c.execute("SELECT ch.id, ap.inicio FROM charges ch JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.patient_id = ? "
                        "AND ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.enviado_em IS NULL AND ap.inicio > ? "
                        "AND ap.status IN ('agendada', 'confirmada')", (pid, iso(db.now()))).fetchall():
        valor, venc, cid = cobranca_da_sessao(dict(p), date.fromisoformat(ch["inicio"][:10]), dict(cv) if cv else None)
        c.execute("UPDATE charges SET valor = ?, vencimento = ?, convenio_id = ? WHERE id = ?", (valor, venc, cid, ch["id"]))


def _mes(v: str) -> str:
    try:
        return custos.valida_mes(v) if v else custos.atual()
    except ValueError as e:
        _erro(str(e))


def _sessoes_convenio(mes: str, cid: int | None = None) -> list[dict]:
    q = ("SELECT ch.*, p.nome, p.carteirinha, ap.status sessao_status, ap.inicio sessao_inicio, substr(COALESCE(ap.inicio, ch.vencimento), 1, 10) sessao_em "
         "FROM charges ch JOIN patients p ON p.id = ch.patient_id LEFT JOIN appointments ap ON ap.id = ch.appointment_id "
         "WHERE ch.convenio_id IS NOT NULL AND ch.cancelada_em IS NULL AND substr(COALESCE(ap.inicio, ch.vencimento), 1, 7) = ?")
    args: list = [mes]
    if cid:
        q += " AND ch.convenio_id = ?"
        args.append(cid)
    return [linha_cobranca(r) for r in db.rows(q + " ORDER BY sessao_em, p.nome COLLATE NOCASE, ch.id", *args)]


@router.get("/convenios/faturamento")
def faturamento(mes: str = ""):
    """A month of each plan: the sessions done and not billed yet, the ones billed and waiting for payment, the paid ones
    and what the plan refused (glosas). Missed sessions apart: plans do not pay them."""
    m = _mes(mes)
    linhas = _sessoes_convenio(m)
    agora = iso(db.now())
    out = []
    for cv in convenios():
        ls = [x for x in linhas if x["convenio_id"] == cv["id"]]
        if not ls and not cv["ativo"]:
            continue
        grupo = lambda f: [x for x in ls if f(x)]
        a_enviar = grupo(lambda x: not x["pago_em"] and not x["enviado_em"] and _faturavel(x, agora))
        enviados = grupo(lambda x: not x["pago_em"] and x["enviado_em"] and not x["sem_convenio"])
        pagos = grupo(lambda x: x["pago_em"])
        out.append({**cv, "a_enviar": a_enviar, "enviados": enviados, "pagos": pagos,
                    # missed, or called off too late: the plan does not pay; the patient does, or nobody
                    "faltas": grupo(lambda x: x["sem_convenio"]),
                    "por_vir": len(grupo(lambda x: not _faturavel(x, agora) and x["sessao_status"] in ("agendada", "confirmada"))),
                    "glosas": [x for x in pagos if x["glosa"] > 0],
                    "total_a_enviar": _r(sum(x["valor"] for x in a_enviar)), "total_enviado": _r(sum(x["valor"] for x in enviados)),
                    "total_pago": _r(sum(x["valor"] - x["glosa"] - x["retido"] for x in pagos)),
                    "total_retido": _r(sum(x["retido"] for x in pagos)),
                    "total_glosa": _r(sum(x["glosa"] for x in pagos))})
    # months with something still to do, so an older batch (or a missed session nobody decided on) is not forgotten
    pend = db.rows("SELECT substr(COALESCE(ap.inicio, ch.vencimento), 1, 7) mes, "
                   f"SUM(CASE WHEN ch.enviado_em IS NULL AND NOT {_SEM_CONVENIO} THEN 1 ELSE 0 END) a_enviar, "
                   f"SUM(CASE WHEN ch.enviado_em IS NOT NULL AND NOT {_SEM_CONVENIO} THEN 1 ELSE 0 END) enviados, "
                   f"SUM(CASE WHEN {_SEM_CONVENIO} THEN 1 ELSE 0 END) faltas FROM charges ch LEFT JOIN appointments ap ON ap.id = ch.appointment_id "
                   f"WHERE ch.convenio_id IS NOT NULL AND ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND (ap.status IS NULL OR {_FATURAVEL} "
                   "OR ap.status IN ('faltou', 'cancelada')) GROUP BY mes ORDER BY mes", agora)
    return {"mes": m, "atual": custos.atual(), "convenios": out, "glosas_total": _r(sum(c["total_glosa"] for c in out)),
            "meses_pendentes": [p for p in pend if p["mes"] != m]}


@router.post("/convenios/{cid}/lote")
def enviar_lote(cid: int, body: dict = Body(...)):
    """The batch went to the plan: the sessions are marked as billed, with their guide numbers, and the payment is expected
    `prazo_dias` from today."""
    cv = _convenio(cid)
    ids = [int(x) for x in (body.get("ids") or [])]
    if not ids:
        _erro("Escolha as sessões do lote.")
    guias = {int(k): _texto(v, 40) for k, v in (body.get("guias") or {}).items()}
    chs = db.rows(f"SELECT id FROM charges WHERE convenio_id = ? AND pago_em IS NULL AND cancelada_em IS NULL AND id IN ({', '.join('?' * len(ids))})",
                  cid, *ids)
    if len(chs) != len(set(ids)):
        _erro("Alguma dessas sessões não é desse convênio ou já foi paga.", 409)
    hoje = db.now().date()
    venc = (hoje + timedelta(days=cv["prazo_dias"])).isoformat()
    with db.tx() as c:
        for ch in chs:
            c.execute("UPDATE charges SET enviado_em = ?, vencimento = ? WHERE id = ?", (iso(db.now()), venc, ch["id"]))
            if ch["id"] in guias:
                c.execute("UPDATE charges SET guia = ? WHERE id = ?", (guias[ch["id"]], ch["id"]))
        log(c, "psi", _me(), f"Enviou um lote de {len(chs)} {'sessão' if len(chs) == 1 else 'sessões'} para o convênio {cv['nome']}.")
    return {"ok": True, "n": len(chs), "vencimento": venc}


@router.post("/convenios/{cid}/pagamento")
def pagamento_convenio(cid: int, body: dict = Body(...)):
    """The plan paid: the day and, per session, what it refused (glosa) and why. The sessions are marked paid."""
    cv = _convenio(cid)
    itens = body.get("itens") or []
    if not itens:
        _erro("Escolha as sessões que o convênio pagou.")
    quando = _quando_pago(body.get("data"))
    ids = [int(i.get("id") or 0) for i in itens]
    if len(ids) != len(set(ids)):
        _erro("Cada sessão só pode aparecer uma vez no pagamento.")
    chs = {r["id"]: r for r in db.rows(f"SELECT * FROM charges WHERE convenio_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                                       f"AND id IN ({', '.join('?' * len(ids))})", cid, *ids)}
    if len(chs) != len(set(ids)):
        _erro("Alguma dessas sessões não é desse convênio ou já foi paga.", 409)
    total = glosado = retido = 0.0
    with db.tx() as c:
        for i in itens:
            ch = chs[int(i["id"])]
            glosa = _valor(i.get("glosa") or 0, "A glosa", 0, ch["valor"])
            motivo = _texto(i.get("motivo") or i.get("glosa_motivo"), 200)
            if glosa > 0 and not motivo:
                _erro("Escreva o motivo de cada glosa: ele ajuda no recurso ao convênio.")
            r = retencao(ch["valor"] - glosa, cv["retencao"])
            c.execute("UPDATE charges SET pago_em = ?, forma = 'convenio', glosa = ?, glosa_motivo = ?, retido = ?, enviado_em = COALESCE(enviado_em, ?) "
                      "WHERE id = ?", (quando, glosa, motivo, r, iso(db.now()), ch["id"]))
            total += ch["valor"] - glosa - r  # what reached the bank
            glosado += glosa
            retido += r
        detalhes = [f"{logic.reais(glosado)} de glosa" if glosado else "", f"{logic.reais(retido)} retidos" if retido else ""]
        log(c, "psi", _me(), f"Registrou o pagamento do convênio {cv['nome']}: {logic.reais(total)} por {len(itens)} "
            f"{'sessão' if len(itens) == 1 else 'sessões'}" + (f", com {' e '.join(d for d in detalhes if d)}." if glosado or retido else "."))
    return {"ok": True, "total": _r(total), "glosa": _r(glosado), "retido": _r(retido)}


@router.get("/convenios/{cid}/lote.csv")
def lote_csv(cid: int, mes: str = ""):
    """The month's sessions of a plan, to type into its portal: date, patient, card, guide and value. (Each plan's TISS
    XML is not made here.)"""
    cv = _convenio(cid)
    m = _mes(mes)
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow(["Data da sessão", "Paciente", "Carteirinha", "Guia", "Valor (R$)", "Situação"])
    agora = iso(db.now())
    for x in _sessoes_convenio(m, cid):
        if x["pago_em"] or not _faturavel(x, agora):
            continue
        d = x["sessao_em"]
        w.writerow([f"{d[8:10]}/{d[5:7]}/{d[:4]}", _csv_texto(x["nome"]), _csv_texto(x["carteirinha"]), _csv_texto(x["guia"]), _br(x["valor"]),
                    f"Enviada em {x['enviado_em'][8:10]}/{x['enviado_em'][5:7]}" if x["enviado_em"] else "A enviar"])
    slug = re.sub(r"[^a-z0-9]+", "-", _norm(cv["nome"])).strip("-") or "convenio"
    return Response(("﻿" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="lote-{slug}-{m}.csv"'})


# ------------------------------------------------------------------ the report a patient sends to their plan for a refund
@router.get("/patients/{pid}/reembolso")
def reembolso(pid: int, de: str = "", ate: str = ""):
    """The sessions a private patient paid in a period, with what the plan asks for a refund: patient and CPF, each
    session's date and value, and the psychologist's name, CRP and signature."""
    p = db.row("SELECT id, nome, cpf, responsavel_nome, responsavel_cpf FROM patients WHERE id = ?", pid)
    if not p:
        _erro("Paciente não encontrado.", 404)
    hoje = db.now().date()
    d0, d1 = _faixa(de, ate) if de or ate else (hoje.replace(day=1), hoje)
    sessoes = db.rows(
        "SELECT ch.id, ch.descricao, ch.valor, ch.pago_em, ch.forma, substr(COALESCE(ap.inicio, ch.vencimento), 1, 10) data "
        "FROM charges ch LEFT JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.patient_id = ? AND ch.pago_em IS NOT NULL "
        "AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL AND COALESCE(ap.status, '') NOT IN ('cancelada', 'faltou') AND ch.credito = 0 "
        "AND substr(COALESCE(ap.inicio, ch.vencimento), 1, 10) BETWEEN ? AND ? "
        "ORDER BY data, ch.id", pid, d0.isoformat(), d1.isoformat())
    for s in sessoes:
        s["forma_nome"] = FORMAS.get(s["forma"] or "", "")
    perfil = db.row("SELECT nome, crp, titulo_prof, email, telefone, cidade FROM profile WHERE id = 1") or {}
    return {"de": d0.isoformat(), "ate": d1.isoformat(), "hoje": hoje.isoformat(),
            "paciente": {**p, "cpf": jornada.cpf_formatado(p["cpf"]), "responsavel_cpf": jornada.cpf_formatado(p["responsavel_cpf"])},
            "sessoes": sessoes, "total": _r(sum(s["valor"] for s in sessoes)), "assinatura": perfil, "marca": auth.marca()}

