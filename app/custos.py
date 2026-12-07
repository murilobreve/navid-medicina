"""What running the practice costs: rent, the CRP fee, supervision, the accountant, the cleaner, card fees, taxes...
Each cost is either a rule that repeats (every day, every week on some weekdays, every 15 days, every month, every two,
three or six months, once a year, every n days, weeks or months, in installments, per session attended, a share of
what comes in) or a one-off entry. A repeating rule becomes one bill per time it falls due, so each can be adjusted
(the electricity bill is never the same), skipped or marked as paid; per-session and percentage costs are worked out
from the month's sessions and payments. The bills are what the rest of Navid reads: the fluxo de caixa, the agenda's
"Financeiro" strip, the day's list and Gestão.

A rule by month keeps its first and last month (`inicio`, `fim`, "YYYY-MM") and the day of the month; a rule by day or
by week keeps its first and last day too (`inicio_data`, `fim_data`) and, by week, the weekdays (`dias_semana`). Each
bill knows which of its rule it is (`despesas.mes`): the month, or the day for a rule by day, so a bill moved to another
day, paid or skipped is never made again.

`dedutivel` marks what usually goes into the livro-caixa of a psychologist who works as an individual (carnê-leão).
It is only a starting suggestion per category: the psychologist (and their accountant) decides.

`no_fluxo` (on by default) puts the cost in the fluxo de caixa (app/financeiro.py). Off, it stays here, in the month's
total and in Gestão, but the cash flow leaves it out: a cost paid from a personal account, for instance."""

import calendar
import math
import re
import unicodedata
from datetime import date, timedelta

from . import db
from .db import iso

TIPOS = {
    "diaria": "Todo dia",
    "semanal": "Toda semana",
    "quinzenal": "A cada 15 dias",
    "mensal": "Todo mês",
    "bimestral": "A cada 2 meses",
    "trimestral": "A cada 3 meses",
    "semestral": "A cada 6 meses",
    "anual": "Uma vez por ano",
    "intervalo": "Outro intervalo",
    "parcelada": "Em parcelas",
    "avulsa": "Só uma vez",
    "por_sessao": "Por sessão atendida",
    "percentual": "% do que eu recebo",
}
# how each repeating kind steps: (unit, every how many); "intervalo" takes both from the rule ("a cada 3 dias")
PASSO = {"diaria": ("dia", 1), "semanal": ("semana", 1), "quinzenal": ("semana", 2), "mensal": ("mes", 1), "bimestral": ("mes", 2),
         "trimestral": ("mes", 3), "semestral": ("mes", 6), "anual": ("mes", 12), "parcelada": ("mes", 1)}
REPETEM = (*PASSO, "intervalo")
UNIDADES = {"dia": ("dia", "dias", 366), "semana": ("semana", "semanas", 52), "mes": ("mês", "meses", 24)}  # the most n of each
DIAS_SEMANA = ("segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo")
_EM_SQL = ", ".join(f"'{t}'" for t in REPETEM)

# (group, key, name, usually deductible in the livro-caixa, how it usually repeats)
CATEGORIAS: list[tuple[str, str, str, bool, str]] = [
    ("Espaço", "aluguel", "Aluguel da clínica", True, "mensal"),
    ("Espaço", "sublocacao", "Sala por hora ou turno", True, "por_sessao"),
    ("Espaço", "condominio", "Condomínio", True, "mensal"),
    ("Espaço", "iptu", "IPTU", True, "anual"),
    ("Espaço", "energia", "Energia elétrica", True, "mensal"),
    ("Espaço", "agua", "Água", True, "mensal"),
    ("Espaço", "internet", "Internet", True, "mensal"),
    ("Espaço", "telefone", "Telefone e celular", True, "mensal"),
    ("Espaço", "limpeza", "Limpeza e higiene", True, "mensal"),
    ("Espaço", "manutencao", "Manutenção e pequenos reparos", True, "avulsa"),
    ("Espaço", "mobilia", "Móveis, decoração e reforma", False, "avulsa"),
    ("Espaço", "seguro_imovel", "Seguro da clínica", True, "anual"),
    ("Profissão", "crp", "Anuidade do CRP", True, "anual"),
    ("Profissão", "supervisao", "Supervisão clínica", False, "mensal"),
    ("Profissão", "terapia_pessoal", "Terapia ou análise pessoal", False, "mensal"),
    ("Profissão", "cursos", "Cursos, especialização e formação", False, "avulsa"),
    ("Profissão", "eventos", "Congressos e eventos", False, "avulsa"),
    ("Profissão", "livros", "Livros e assinaturas", False, "avulsa"),
    ("Profissão", "testes", "Testes psicológicos e protocolos", True, "avulsa"),
    ("Profissão", "material", "Material de escritório e consumo", True, "avulsa"),
    ("Profissão", "ludico", "Material lúdico (atendimento infantil)", True, "avulsa"),
    ("Profissão", "seguro_prof", "Seguro de responsabilidade profissional", False, "anual"),
    ("Tecnologia", "sistema", "Sistemas e aplicativos", True, "mensal"),
    ("Tecnologia", "video", "Plataforma de vídeo", True, "mensal"),
    ("Tecnologia", "equipamentos", "Computador, câmera e fone", False, "avulsa"),
    ("Tecnologia", "site", "Site, domínio e e-mail", True, "anual"),
    ("Tecnologia", "certificado", "Certificado digital", True, "anual"),
    ("Pessoas", "secretaria", "Secretária ou recepção", True, "mensal"),
    ("Pessoas", "encargos", "Encargos trabalhistas (INSS, FGTS)", True, "mensal"),
    ("Pessoas", "contador", "Contador", True, "mensal"),
    ("Pessoas", "juridico", "Advogado e consultorias", True, "avulsa"),
    ("Impostos e taxas", "carne_leao", "Carnê-leão (Imposto de Renda)", False, "mensal"),
    ("Impostos e taxas", "inss", "INSS como autônomo", False, "mensal"),
    ("Impostos e taxas", "iss", "ISS", False, "mensal"),
    ("Impostos e taxas", "simples", "Simples Nacional (DAS)", False, "percentual"),
    ("Impostos e taxas", "taxas_pagamento", "Taxas de cartão, Pix e boleto", True, "percentual"),
    ("Impostos e taxas", "banco", "Tarifas bancárias", True, "mensal"),
    ("Impostos e taxas", "alvara", "Alvará e taxas da prefeitura", True, "anual"),
    ("Divulgação", "anuncios", "Anúncios (Instagram, Google)", True, "mensal"),
    ("Divulgação", "diretorios", "Diretórios e plataformas de agendamento", True, "mensal"),
    ("Divulgação", "design", "Design, fotos e vídeos", True, "avulsa"),
    ("Divulgação", "impressos", "Cartões e impressos", True, "avulsa"),
    ("Deslocamento", "transporte", "Transporte e combustível", False, "mensal"),
    ("Deslocamento", "estacionamento", "Estacionamento", False, "mensal"),
    ("Outros", "outros", "Outros", False, "avulsa"),
]
NOMES = {k: n for _, k, n, _, _ in CATEGORIAS}
GRUPO = {k: g for g, k, _, _, _ in CATEGORIAS}


def catalogo() -> list[dict]:
    return [{"grupo": g, "chave": k, "nome": n, "dedutivel": d, "tipo": t} for g, k, n, d, t in CATEGORIAS]


# ------------------------------------------------------------------ months ('YYYY-MM')
def mes_de(d: date) -> str:
    return d.isoformat()[:7]


def atual() -> str:
    return mes_de(db.now().date())


def _mes(m: str) -> date:
    return date(int(m[:4]), int(m[5:7]), 1)


def _n(m: str) -> int:
    return int(m[:4]) * 12 + int(m[5:7]) - 1


def soma(m: str, n: int) -> str:
    k = _n(m) + n
    return f"{k // 12:04d}-{k % 12 + 1:02d}"


def _prox(m: str) -> str:
    return soma(m, 1)


def _dia(m: str, dia: int) -> str:
    """The bill's day in that month: the 31st is the last day of a shorter month."""
    fim = calendar.monthrange(int(m[:4]), int(m[5:7]))[1]
    return f"{m}-{min(max(1, dia), fim):02d}"


def valida_mes(m: str | None) -> str:
    m = (m or "").strip()
    try:
        _mes(m)
        if len(m) != 7:
            raise ValueError
    except (ValueError, IndexError):
        raise ValueError("Mês inválido. Use o formato AAAA-MM.")
    return m


def _ultimo_dia(m: str) -> date:
    return date.fromisoformat(_dia(m, 31))


# ------------------------------------------------------------------ how a rule repeats
def passo(r: dict) -> tuple[str, int]:
    """(unit, every how many) of a repeating rule."""
    if r["tipo"] == "intervalo":
        unidade = r.get("unidade") if r.get("unidade") in UNIDADES else "mes"
        return unidade, max(1, int(r.get("a_cada") or 1))
    return PASSO.get(r["tipo"], ("mes", 1))  # per session and percentage: worked out month by month


def por_dia(r: dict) -> bool:
    """Whether the rule goes by days or weeks (its bills keyed by their day) rather than by months."""
    return r["tipo"] in REPETEM and passo(r)[0] != "mes"


def dias_da_semana(r: dict) -> list[int]:
    """The weekdays of a rule by week (Monday is 0): the ones chosen, else its first day's."""
    dias = sorted({int(x) for x in str(r.get("dias_semana") or "").split(",") if x.strip().isdigit() and int(x) < 7})
    if dias:
        return dias
    return [date.fromisoformat(r["inicio_data"]).weekday()] if r.get("inicio_data") else [0]


def ocorrencias(r: dict, desde: date, ate: date) -> list[tuple[str, date]]:
    """(which bill, its day) of each time a repeating rule falls due from `desde` to `ate`, both included."""
    unidade, n = passo(r)
    out: list[tuple[str, date]] = []
    if unidade == "mes":
        k = max(0, -(-(_n(mes_de(desde)) - _n(r["inicio"])) // n))  # the first step not before desde's month
        while True:
            m = soma(r["inicio"], k * n)
            if (r["fim"] and m > r["fim"]) or m > mes_de(ate):
                return out
            dia = date.fromisoformat(_dia(m, r["dia"]))
            if desde <= dia <= ate:
                out.append((m, dia))
            k += 1
    ini = date.fromisoformat(r["inicio_data"])
    limite = min(ate, date.fromisoformat(r["fim_data"])) if r.get("fim_data") else ate
    comeco = max(desde, ini)
    if unidade == "dia":
        d = ini + timedelta(days=-(-(comeco - ini).days // n) * n)
        while d <= limite:
            out.append((d.isoformat(), d))
            d += timedelta(days=n)
        return out
    # by week: the first day's week (from Monday), then every n weeks, on its weekdays, never before the first day
    semana0 = ini - timedelta(days=ini.weekday())
    dias = dias_da_semana(r)
    k = (comeco - semana0).days // 7 // n
    while (s := semana0 + timedelta(weeks=k * n)) <= limite:
        for wd in dias:
            d = s + timedelta(days=wd)
            if comeco <= d <= limite:
                out.append((d.isoformat(), d))
        k += 1
    return out


def _plural_dia(wd: int) -> str:
    return DIAS_SEMANA[wd] + "s" if wd < 5 else ("sábados", "domingos")[wd - 5]


def _dias_txt(dias: list[int]) -> str:
    """"na sexta", "no sábado", "às segundas e quintas"."""
    if len(dias) == 1:
        return f"{'no' if dias[0] >= 5 else 'na'} {DIAS_SEMANA[dias[0]]}"
    nomes = [_plural_dia(d) for d in dias]
    return "às " + ", ".join(nomes[:-1]) + " e " + nomes[-1]


def descrever(r: dict) -> str:
    """How a rule repeats, as people say it: "toda sexta", "a cada 3 dias", "todo mês, dia 10", "a cada 2 meses, dia 5"."""
    t = r["tipo"]
    if t == "avulsa":
        return "só uma vez"
    if t == "por_sessao":
        return "por sessão atendida"
    if t == "percentual":
        return "% do que entra"
    unidade, n = passo(r)
    if unidade == "dia":
        return "todo dia" if n == 1 else f"a cada {n} dias"
    if unidade == "semana":
        dias = dias_da_semana(r)
        if n == 1:
            return ("todo " if dias[0] >= 5 else "toda ") + DIAS_SEMANA[dias[0]] if len(dias) == 1 else "toda semana, " + _dias_txt(dias)
        return ("a cada 15 dias" if n == 2 else f"a cada {n} semanas") + ", " + _dias_txt(dias)
    dia = f"dia {r['dia']}"
    if t == "parcelada":
        partes = _n(r["fim"]) - _n(r["inicio"]) + 1 if r.get("fim") else 0
        return f"em {partes} parcelas, {dia}" if partes else f"em parcelas, {dia}"
    if n == 12:
        return f"todo ano, {r['dia']:02d}/{r['inicio'][5:7]}"
    return f"todo mês, {dia}" if n == 1 else f"a cada {n} meses, {dia}"


# ------------------------------------------------------------------ rules become entries
def gerar(ate: str | None = None) -> None:
    """One bill for each time a repeating rule falls due, up to the end of the month `ate` (this month by default).
    Bills that already exist, paid, moved or skipped, are left alone. A rule by month is walked from its first month
    (a first month moved earlier fills its months); a rule by day, from its last bill on (there are many)."""
    ate = ate or mes_de(db.now().date())
    regras = db.rows(f"SELECT * FROM custos WHERE tipo IN ({_EM_SQL}) AND inicio <= ?", ate)
    if not regras:
        return
    ultimos = {r["custo_id"]: r["m"] for r in db.rows("SELECT custo_id, MAX(mes) m FROM despesas WHERE custo_id IS NOT NULL GROUP BY custo_id")}
    fim, agora = _ultimo_dia(ate), iso(db.now())
    with db.tx() as c:
        for r in regras:
            if por_dia(r):
                if not r["inicio_data"]:
                    continue
                ult = ultimos.get(r["id"])
                desde = max(date.fromisoformat(r["inicio_data"]), date.fromisoformat(ult) if ult and len(ult) == 10 else date.min)
            else:
                desde = _mes(r["inicio"])
            for chave, dia in ocorrencias(r, desde, fim):
                c.execute("INSERT OR IGNORE INTO despesas (descricao, categoria, valor, data, custo_id, mes, dedutivel, no_fluxo, criado_em) "
                          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                          (r["descricao"], r["categoria"], r["valor"], dia.isoformat(), r["id"], chave, r["dedutivel"], r["no_fluxo"], agora))


def _brl(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")


def _recebido(m: str) -> float:
    """What the month's charges brought in: what a health plan refused (glosa) never came."""
    sessoes = db.value("SELECT COALESCE(SUM(valor - COALESCE(glosa, 0)), 0) FROM charges WHERE substr(pago_em, 1, 7) = ? AND cancelada_em IS NULL", m)
    faturas = db.value("SELECT COALESCE(SUM(valor), 0) FROM lancamentos WHERE categoria = 'medicina_trabalho' AND substr(pago_em, 1, 7) = ?", m)
    return (sessoes or 0) + (faturas or 0)


def _realizadas(m: str) -> int:
    return db.value("SELECT COUNT(*) FROM appointments WHERE status = 'realizada' AND substr(inicio, 1, 7) = ?", m)


def calculados(m: str) -> list[dict]:
    """Per-session and percentage costs, worked out from the month's sessions and payments."""
    out = []
    regras = db.rows("SELECT * FROM custos WHERE tipo IN ('por_sessao', 'percentual') AND inicio <= ? AND (fim IS NULL OR fim >= ?) "
                     "ORDER BY id", m, m)
    if not regras:
        return out
    sessoes, recebido = _realizadas(m), _recebido(m)
    for r in regras:
        if r["tipo"] == "por_sessao":
            valor, base = r["valor"] * sessoes, f"{sessoes} {'sessão' if sessoes == 1 else 'sessões'} x {_brl(r['valor'])}"
        else:
            valor, base = r["valor"] / 100 * recebido, f"{r['valor']:g}".replace(".", ",") + f"% de {_brl(recebido)}"
        out.append({"custo_id": r["id"], "descricao": r["descricao"], "categoria": r["categoria"], "tipo": r["tipo"],
                    "nome_categoria": NOMES.get(r["categoria"], r["categoria"]),
                    "valor": round(valor, 2), "base": base, "dedutivel": bool(r["dedutivel"]), "no_fluxo": bool(r["no_fluxo"])})
    return out


def _lancadas(m: str) -> list[dict]:
    return db.rows("SELECT * FROM despesas WHERE pulada = 0 AND substr(data, 1, 7) = ? ORDER BY data, id", m)


def total_mes(m: str) -> float:
    return round(sum(d["valor"] for d in _lancadas(m)) + sum(c["valor"] for c in calculados(m)), 2)


def totais(de: str, ate: str) -> dict[str, float]:
    """total_mes() of each month from `de` to `ate` ("YYYY-MM"): the bills in one query (Gestão asked month by month);
    the costs worked out from the sessions only when some rule makes them."""
    out = {r["m"]: r["v"] for r in db.rows("SELECT substr(data, 1, 7) m, SUM(valor) v FROM despesas WHERE pulada = 0 AND data >= ? AND data < ? "
                                           "GROUP BY m", de + "-01", soma(ate, 1) + "-01")}
    if db.value("SELECT 1 FROM custos WHERE tipo IN ('por_sessao', 'percentual') LIMIT 1"):
        m = de
        while m <= ate:
            out[m] = out.get(m, 0) + sum(c["valor"] for c in calculados(m))
            m = soma(m, 1)
    return {k: round(v, 2) for k, v in out.items()}


def _parcela(regra: dict | None, mes: str | None) -> str:
    if not regra or regra["tipo"] != "parcelada" or not mes or not regra["fim"]:
        return ""
    return f"{_n(mes) - _n(regra['inicio']) + 1} de {_n(regra['fim']) - _n(regra['inicio']) + 1}"


def do_mes(m: str) -> dict:
    """Everything the month cost: bills (from rules or one-off) and the costs worked out from sessions and payments.
    A month up to a year ahead gets its bills too, so the psychologist can see what is coming."""
    agora = atual()
    gerar(m if agora < m <= soma(agora, 12) else agora)
    regras = {r["id"]: r for r in db.rows("SELECT * FROM custos")}
    hoje = db.now().date().isoformat()
    lancadas = []
    for d in _lancadas(m):
        r = regras.get(d["custo_id"])
        lancadas.append({**d, "tipo": r["tipo"] if r else "avulsa", "repeticao": descrever(r) if r else "só uma vez",
                         "dedutivel": bool(d["dedutivel"]), "paga": bool(d["paga_em"]),
                         "no_fluxo": bool(d["no_fluxo"]) and (not r or bool(r["no_fluxo"])),
                         "vencida": not d["paga_em"] and d["data"] < hoje, "parcela": _parcela(r, d["mes"]),
                         "nome_categoria": NOMES.get(d["categoria"], d["categoria"])})
    calc = calculados(m)
    total = sum(d["valor"] for d in lancadas) + sum(c["valor"] for c in calc)
    dedutivel = sum(d["valor"] for d in lancadas if d["dedutivel"]) + sum(c["valor"] for c in calc if c["dedutivel"])
    return {
        "mes": m, "lancadas": lancadas, "calculados": calc,
        "total": round(total, 2), "dedutivel": round(dedutivel, 2),
        "a_pagar": round(sum(d["valor"] for d in lancadas if not d["paga"]), 2),
        "vencido": round(sum(d["valor"] for d in lancadas if d["vencida"]), 2),
        "recebido": _recebido(m), "realizadas": _realizadas(m),
        "total_anterior": total_mes(soma(m, -1)),
    }


def por_categoria(de: str, ate: str) -> list[dict]:
    soma: dict[str, float] = {}
    m = de
    while m <= ate:
        for d in _lancadas(m):
            soma[d["categoria"]] = soma.get(d["categoria"], 0) + d["valor"]
        for c in calculados(m):
            soma[c["categoria"]] = soma.get(c["categoria"], 0) + c["valor"]
        m = _prox(m)
    return sorted(({"categoria": k, "nome": NOMES.get(k, k), "grupo": GRUPO.get(k, "Outros"), "valor": round(v, 2)}
                   for k, v in soma.items() if v > 0), key=lambda x: -x["valor"])


def equilibrio(m: str, ticket: float) -> dict:
    """How many sessions the month needs to pay for itself: fixed costs over what each session leaves after the
    per-session and percentage costs."""
    fixos = sum(d["valor"] for d in _lancadas(m))
    regras = db.rows("SELECT tipo, valor FROM custos WHERE tipo IN ('por_sessao', 'percentual') AND inicio <= ? AND (fim IS NULL OR fim >= ?)", m, m)
    por_sessao = sum(r["valor"] for r in regras if r["tipo"] == "por_sessao")
    pct = sum(r["valor"] for r in regras if r["tipo"] == "percentual") / 100
    sobra = ticket * (1 - pct) - por_sessao
    sessoes = 0 if fixos <= 0 else (math.ceil(fixos / sobra) if ticket > 0 and sobra > 0 else None)
    return {"fixos": round(fixos, 2), "sobra_por_sessao": round(sobra, 2), "sessoes": sessoes}


# ------------------------------------------------------------------ input
def _sem_acento(t: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn").lower()


def _semana(v) -> list[int]:
    """Weekdays as numbers (Monday is 0): [4], "sexta", "segunda e quinta", ["seg", "qua"], "0,3"."""
    itens = v if isinstance(v, (list, tuple)) else re.split(r"[,;/]|\s+e\s+|\s+", str(v or ""))
    out = set()
    for x in itens:
        t = re.sub(r"[- ]?feiras?$", "", _sem_acento(str(x)).strip()).rstrip("s")
        if not t:
            continue
        if t.isdigit() and int(t) < 7:
            out.add(int(t))
            continue
        # the whole name or its start ("sex", "qua"), plural or with "-feira"
        achado = next((i for i, nome in enumerate(DIAS_SEMANA) if _sem_acento(nome) == t or (len(t) >= 3 and _sem_acento(nome).startswith(t))), None)
        if achado is None:
            raise ValueError(f"Dia da semana que não entendi: {x}. Use segunda, terça, quarta, quinta, sexta, sábado ou domingo.")
        out.add(achado)
    if not out:
        raise ValueError("Escolha pelo menos um dia da semana.")
    return sorted(out)


def _mes_ou_dia(v, nome: str) -> str:
    """A month (AAAA-MM) or a day (AAAA-MM-DD), as it came."""
    t = str(v or "").strip()[:10]
    try:
        if len(t) == 10:
            date.fromisoformat(t)
            return t
        return valida_mes(t)
    except ValueError:
        raise ValueError(f"{nome}: use AAAA-MM ou AAAA-MM-DD.") from None


def _numero(v, nome: str, minimo: float, maximo: float) -> float:
    try:
        n = float(str(v).replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(f"{nome} precisa ser um número.")
    if not minimo <= n <= maximo:
        raise ValueError(f"{nome} precisa estar entre {minimo:g} e {maximo:g}.")
    return round(n, 2)


def limpa(body: dict, parcial: bool = False) -> dict:
    """The fields of a cost rule or entry, checked. `parcial`: only what was sent (an edit)."""
    out: dict = {}
    if not parcial or "descricao" in body:
        out["descricao"] = str(body.get("descricao") or "").strip()[:120]
        if not out["descricao"]:
            raise ValueError("Escreva o que é o custo.")
    if not parcial or "categoria" in body:
        if body.get("categoria") not in NOMES:
            raise ValueError("Escolha uma categoria.")
        out["categoria"] = body["categoria"]
    if not parcial or "tipo" in body:
        if body.get("tipo") not in TIPOS:
            raise ValueError("Escolha como o custo se repete.")
        out["tipo"] = body["tipo"]
    tipo = out.get("tipo") or body.get("_tipo")
    if not parcial or "valor" in body:
        if tipo == "percentual":
            out["valor"] = _numero(body.get("valor"), "A porcentagem", 0.01, 100)
        else:
            out["valor"] = _numero(body.get("valor"), "O valor", 0.01, 10_000_000)
    if "dia" in body:
        out["dia"] = int(_numero(body.get("dia") or 10, "O dia do vencimento", 1, 31))
    if "inicio" in body:
        out["inicio"] = _mes_ou_dia(body.get("inicio"), "O início")
    if "ate" in body and body.get("ate"):
        out["ate"] = _mes_ou_dia(body.get("ate"), "O fim")
    if "unidade" in body:
        if body.get("unidade") not in UNIDADES:
            raise ValueError("A cada quantos o quê: dias, semanas ou meses.")
        out["unidade"] = body["unidade"]
    if "a_cada" in body:
        v = body.get("a_cada")
        out["a_cada"] = int(_numero(1 if v in (None, "") else v, "O intervalo", 1, UNIDADES[out.get("unidade") or body.get("_unidade") or "dia"][2]))
    if "dias_semana" in body:
        out["dias_semana"] = ",".join(str(d) for d in _semana(body.get("dias_semana")))
    if "data" in body:
        d = str(body.get("data") or "")
        try:
            date.fromisoformat(d)
        except ValueError:
            raise ValueError("Data inválida.")
        out["data"] = d
    if "dedutivel" in body:
        out["dedutivel"] = int(bool(body["dedutivel"]))
    if "no_fluxo" in body:
        out["no_fluxo"] = int(bool(body["no_fluxo"]))
    return out


# ------------------------------------------------------------------ the rules, as the screen lists and changes them
def ativa(r: dict) -> bool:
    if r.get("fim_data"):
        return r["fim_data"] >= db.now().date().isoformat()
    return not r["fim"] or r["fim"] >= atual()


def regras() -> list[dict]:
    out = []
    for r in db.rows("SELECT * FROM custos ORDER BY descricao COLLATE NOCASE"):
        out.append({**r, "dedutivel": bool(r["dedutivel"]), "no_fluxo": bool(r["no_fluxo"]), "ativa": ativa(r), "repeticao": descrever(r),
                    "por_dia": por_dia(r), "dias_semana": dias_da_semana(r) if por_dia(r) and passo(r)[0] == "semana" else [],
                    "nome_categoria": NOMES.get(r["categoria"], r["categoria"]), "grupo": GRUPO.get(r["categoria"], "Outros"),
                    "parcelas": _n(r["fim"]) - _n(r["inicio"]) + 1 if r["tipo"] == "parcelada" and r["fim"] else None})
    return sorted(out, key=lambda r: (not r["ativa"], r["grupo"], r["descricao"].lower()))


def _parcelas(body: dict) -> int:
    return int(_numero(body.get("parcelas"), "O número de parcelas", 2, 120))


def _inicio(m: str) -> str:
    agora = atual()
    if not soma(agora, -120) <= m <= soma(agora, 24):
        raise ValueError("O mês de início precisa estar entre dez anos atrás e dois anos à frente.")
    return m


def _agenda(d: dict, tipo: str) -> dict:
    """The rule's schedule from what was sent (`d`, checked by limpa): its first and last month, the day of the month,
    and for a rule by day its first and last day, step and weekdays."""
    hoje = db.now().date()
    r = {"tipo": tipo, "unidade": d.get("unidade", "") if tipo == "intervalo" else "", "a_cada": d.get("a_cada", 1) if tipo == "intervalo" else 1}
    if tipo == "intervalo" and not r["unidade"]:
        raise ValueError("Diga a cada quantos dias, semanas ou meses.")
    inicio, ate = d.get("inicio"), d.get("ate")
    if passo(r)[0] != "mes":
        ini = date.fromisoformat(inicio) if inicio and len(inicio) == 10 else (_mes(inicio) if inicio else hoje)
        if not hoje - timedelta(days=3660) <= ini <= hoje + timedelta(days=730):
            raise ValueError("O início precisa estar entre dez anos atrás e dois anos à frente.")
        fim = (date.fromisoformat(ate) if len(ate) == 10 else _ultimo_dia(ate)) if ate else None
        if fim and fim < ini:
            raise ValueError("O fim vem antes do início.")
        dias = d.get("dias_semana") or (str(ini.weekday()) if passo(r)[0] == "semana" else "")
        return {**r, "dia": ini.day, "inicio": mes_de(ini), "fim": mes_de(fim) if fim else None, "inicio_data": ini.isoformat(),
                "fim_data": fim.isoformat() if fim else None, "dias_semana": dias if passo(r)[0] == "semana" else ""}
    dia = d.get("dia")
    if inicio and len(inicio) == 10:  # a day given for a rule by month: its month, and its day when none came
        quando = date.fromisoformat(inicio)
        dia = dia or quando.day
        inicio = mes_de(quando) if quando.day <= dia else _prox(mes_de(quando))
    inicio = _inicio(inicio or atual())
    fim = (ate[:7] if ate else None)
    if tipo == "parcelada":
        fim = soma(inicio, int(d.get("_parcelas") or 2) - 1)
    if fim and fim < inicio:
        raise ValueError("O fim vem antes do início.")
    return {**r, "dia": int(dia or 10), "inicio": inicio, "fim": fim, "inicio_data": None, "fim_data": None, "dias_semana": ""}


def criar(body: dict) -> dict:
    """A one-off bill, or a rule (and its bills up to this month). Bills already due can be created as paid: someone
    starting to use the app writes down the rent they have been paying all along."""
    d = limpa(body)
    padrao = next(c[3] for c in CATEGORIAS if c[1] == d["categoria"])
    dedutivel = d.get("dedutivel", int(padrao))
    no_fluxo = d.get("no_fluxo", 1)
    agora, hoje = iso(db.now()), db.now().date().isoformat()
    if d["tipo"] == "avulsa":
        data = d.get("data") or hoje
        paga = bool(body.get("paga", data <= hoje))
        # a past one-off written down as paid was paid on its day (the fluxo puts it there), unless the screen says when
        paga_em = (_paga_em(body, data) if body.get("paga_em") or data >= hoje else data) if paga else None
        with db.tx() as c:
            cur = c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, dedutivel, no_fluxo, comprovante, criado_em) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (d["descricao"], d["categoria"], d["valor"], data, paga_em, dedutivel, no_fluxo,
                             body.get("comprovante") or None, agora))
        return {"despesa_id": cur.lastrowid}
    if d["tipo"] == "parcelada":
        d["_parcelas"] = _parcelas(body)
    a = _agenda(d, d["tipo"])
    with db.tx() as c:
        cur = c.execute("INSERT INTO custos (descricao, categoria, tipo, valor, dia, inicio, fim, dedutivel, no_fluxo, unidade, a_cada, dias_semana, "
                        "inicio_data, fim_data, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (d["descricao"], d["categoria"], d["tipo"], d["valor"], a["dia"], a["inicio"], a["fim"], dedutivel, no_fluxo,
                         a["unidade"], a["a_cada"], a["dias_semana"], a["inicio_data"], a["fim_data"], agora))
        cid = cur.lastrowid
    gerar()
    if body.get("passados_pagos"):
        with db.tx() as c:
            c.execute("UPDATE despesas SET paga_em = data WHERE custo_id = ? AND data < ? AND paga_em IS NULL", (cid, hoje))
    return {"custo_id": cid}


AGENDA = ("tipo", "unidade", "a_cada", "dias_semana")  # how a rule repeats: changing it starts a new rule from that day on


def _muda_agenda(r: dict, body: dict) -> bool:
    if body.get("tipo") and body["tipo"] != r["tipo"]:
        return True
    if por_dia(r) and body.get("inicio") and str(body["inicio"])[:10] != r["inicio_data"]:
        return True
    if "dias_semana" in body and por_dia(r) and _semana(body["dias_semana"]) != dias_da_semana(r):
        return True
    if not por_dia(r) and passo(r)[1] > 1 and body.get("inicio") and str(body["inicio"])[:7] != r["inicio"]:
        return True  # every 2, 3, 6 or 12 months: another first month is another cadence
    return r["tipo"] == "intervalo" and any(k in body and str(body[k]) != str(r[k]) for k in ("unidade", "a_cada"))


def editar(r: dict, body: dict) -> dict | None:
    """A rule changes from this month on (by day: from today on): the bills not paid yet follow it, except a value
    adjusted by hand (the month the electricity bill came higher). A new way of repeating (weekly instead of monthly,
    other weekdays) ends this rule the day before `a_partir_de` (today by default) and starts another one that day:
    the bills already paid stay with the old one. Returns {"custo_id": the new rule} then."""
    if _muda_agenda(r, body):
        return {"custo_id": trocar(r, body)}
    d = limpa({k: v for k, v in body.items() if k not in ("tipo", *AGENDA, "a_partir_de")} | {"_tipo": r["tipo"]}, parcial=True)
    d.pop("data", None)
    novo = {**r, **{k: v for k, v in d.items() if k in r}}
    hoje = db.now().date().isoformat()
    if por_dia(r):
        if "ate" in d:
            encerrar(r, d["ate"])
        novo.update(inicio=r["inicio"], dia=r["dia"])
    else:
        novo["inicio"] = _inicio(d["inicio"][:7]) if "inicio" in d else r["inicio"]
        if r["tipo"] == "parcelada" and ("parcelas" in body or "inicio" in d):
            n = _parcelas(body) if "parcelas" in body else _n(r["fim"]) - _n(r["inicio"]) + 1
            novo["fim"] = soma(novo["inicio"], n - 1)
        elif "ate" in d:
            novo["fim"] = d["ate"][:7]
    agora = atual()
    # the bills that follow the rule: by month, this month's on; by day, today's on
    seguem, desde = ("mes >= ?", agora) if not por_dia(r) else ("data >= ?", hoje)
    with db.tx() as c:
        c.execute("UPDATE custos SET descricao = ?, categoria = ?, valor = ?, dia = ?, inicio = ?, fim = ?, dedutivel = ?, no_fluxo = ? WHERE id = ?",
                  (novo["descricao"], novo["categoria"], novo["valor"], novo["dia"], novo["inicio"], novo["fim"], novo["dedutivel"], novo["no_fluxo"], r["id"]))
        if novo["no_fluxo"] != r["no_fluxo"]:  # in or out of the cash flow is about the cost itself: every month follows
            c.execute("UPDATE despesas SET no_fluxo = ? WHERE custo_id = ?", (novo["no_fluxo"], r["id"]))
        c.execute(f"UPDATE despesas SET descricao = ?, categoria = ?, dedutivel = ? WHERE custo_id = ? AND paga_em IS NULL AND {seguem}",
                  (novo["descricao"], novo["categoria"], novo["dedutivel"], r["id"], desde))
        c.execute(f"UPDATE despesas SET valor = ? WHERE custo_id = ? AND paga_em IS NULL AND {seguem} AND valor = ?",
                  (novo["valor"], r["id"], desde, r["valor"]))
        if not por_dia(r):
            if novo["dia"] != r["dia"]:
                for b in c.execute("SELECT id, mes FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND mes >= ?", (r["id"], agora)).fetchall():
                    c.execute("UPDATE despesas SET data = ? WHERE id = ?", (_dia(b[1], novo["dia"]), b[0]))
            # months that fell out of the rule lose the bills nobody paid (by step: a rule every 2 months keeps its own)
            c.execute("DELETE FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND (mes < ? OR mes > ?)",
                      (r["id"], novo["inicio"], novo["fim"] or "9999-12"))
    gerar()
    return None


def trocar(r: dict, body: dict) -> int:
    """A new way of repeating from a day on (`a_partir_de`, else `inicio`, else today): this rule ends the day before and
    another starts, with what changed and the rest as it was."""
    hoje = db.now().date()
    quando = str(body.get("a_partir_de") or (body.get("inicio") if str(body.get("inicio") or "")[:10].count("-") == 2 else "") or hoje.isoformat())[:10]
    try:
        desde = date.fromisoformat(quando)
    except ValueError:
        raise ValueError("A partir de quando: use AAAA-MM-DD.") from None
    base = {"descricao": r["descricao"], "categoria": r["categoria"], "valor": r["valor"], "dedutivel": bool(r["dedutivel"]),
            "no_fluxo": bool(r["no_fluxo"]), "tipo": r["tipo"], "dia": r["dia"]}
    if r["tipo"] == "intervalo":
        base.update(unidade=r["unidade"], a_cada=r["a_cada"])
    if por_dia(r) and passo(r)[0] == "semana":
        base["dias_semana"] = dias_da_semana(r)
    novo = {**base, **{k: v for k, v in body.items() if k not in ("a_partir_de",)}, "inicio": desde.isoformat()}
    if novo["tipo"] not in REPETEM:
        raise ValueError("Para virar um gasto de uma vez só, encerre este e registre o gasto.")
    if novo["tipo"] != "intervalo":
        novo.pop("unidade", None)
        novo.pop("a_cada", None)
    if PASSO.get(novo["tipo"], ("", 0))[0] != "semana" and not (novo["tipo"] == "intervalo" and novo.get("unidade") == "semana"):
        novo.pop("dias_semana", None)
    # the old rule ends the day before (by month: the month before, unless this month's bill is already behind)
    if por_dia(r):
        encerrar(r, (desde - timedelta(days=1)).isoformat())
    else:
        m = mes_de(desde)
        encerrar(r, m if _dia(m, r["dia"]) < desde.isoformat() else soma(m, -1))
    return criar(novo)["custo_id"]


def encerrar(r: dict, ultimo: str) -> None:
    """The cost stopped: `ultimo` is the last month it counts (AAAA-MM), or for a rule by day the last day (AAAA-MM-DD;
    a month means its last day). The bills after it that were not paid go away."""
    if por_dia(r):
        u = _mes_ou_dia(ultimo, "O último dia")
        fim = date.fromisoformat(u) if len(u) == 10 else _ultimo_dia(u)
        if r["fim_data"]:
            fim = min(fim, date.fromisoformat(r["fim_data"]))
        if fim < date.fromisoformat(r["inicio_data"]):
            return apagar(r, so_abertas=True)
        with db.tx() as c:
            c.execute("UPDATE custos SET fim_data = ?, fim = ? WHERE id = ?", (fim.isoformat(), mes_de(fim), r["id"]))
            c.execute("DELETE FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND mes > ?", (r["id"], fim.isoformat()))
        return None
    ultimo = valida_mes(str(ultimo or "")[:7])
    if r["fim"]:
        ultimo = min(ultimo, r["fim"])  # installments do not grow by being ended
    if ultimo < r["inicio"]:
        return apagar(r, so_abertas=True)
    with db.tx() as c:
        c.execute("UPDATE custos SET fim = ? WHERE id = ?", (ultimo, r["id"]))
        c.execute("DELETE FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND mes > ?", (r["id"], ultimo))
    return None


def apagar(r: dict, so_abertas: bool = False) -> None:
    """A rule written by mistake goes away with its bills (`so_abertas`: the paid ones stay, as one-offs)."""
    with db.tx() as c:
        c.execute(f"DELETE FROM despesas WHERE custo_id = ?{' AND paga_em IS NULL' if so_abertas else ''}", (r["id"],))
        c.execute("DELETE FROM custos WHERE id = ?", (r["id"],))


def proximas(r: dict, n: int = 3) -> list[str]:
    """The next days a rule falls due, from today (for a card to show before the yes)."""
    hoje = db.now().date()
    return [d.isoformat() for _, d in ocorrencias(r, hoje, hoje + timedelta(days=800))[:n]]


def _paga_em(body: dict, data: str) -> str:
    """When a bill was paid: the day the screen says (`paga_em`, never ahead of today), else now."""
    agora = db.now()
    dia = str(body.get("paga_em") or "")[:10]
    try:
        quando = date.fromisoformat(dia) if dia else None
    except ValueError:
        raise ValueError("Data do pagamento inválida.")
    if quando is None or quando == agora.date():
        return iso(agora)
    if quando > agora.date():
        raise ValueError("A data do pagamento não pode ser depois de hoje.")
    return quando.isoformat()


def editar_despesa(d: dict, body: dict) -> None:
    campos = limpa({k: v for k, v in body.items() if k in ("descricao", "categoria", "valor", "data", "dedutivel", "no_fluxo")} | {"_tipo": "avulsa"},
                   parcial=True)
    if "paga" in body:
        campos["paga_em"] = (d["paga_em"] or _paga_em(body, d["data"])) if body["paga"] else None
    if "comprovante" in body:
        campos["comprovante"] = body["comprovante"] or None
    if "pulada" in body and d["custo_id"]:  # "Não houve neste mês" undone: the month's bill is back
        campos["pulada"] = int(bool(body["pulada"]))
    if campos:
        with db.tx() as c:
            c.execute(f"UPDATE despesas SET {', '.join(f'{k} = ?' for k in campos)} WHERE id = ?", (*campos.values(), d["id"]))


def remover_despesa(d: dict) -> None:
    """A one-off goes away; a month's bill from a rule is skipped, so it is not created again (the month the rent
    was waived)."""
    with db.tx() as c:
        if d["custo_id"]:
            c.execute("UPDATE despesas SET pulada = 1 WHERE id = ?", (d["id"],))
        else:
            c.execute("DELETE FROM despesas WHERE id = ?", (d["id"],))
