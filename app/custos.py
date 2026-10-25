"""What running the practice costs: rent, the CRP fee, supervision, the accountant, card fees, taxes... Each cost is
either a rule that repeats (every month, once a year, in installments, per session attended, a share of what comes
in) or a one-off entry. Monthly, yearly and installment rules become one bill per month, so each can be adjusted
(the electricity bill is never the same) and marked as paid; per-session and percentage costs are worked out from
the month's sessions and payments.

`dedutivel` marks what usually goes into the livro-caixa of a psychologist who works as an individual (carnê-leão).
It is only a starting suggestion per category: the psychologist (and their accountant) decides.

`no_fluxo` (on by default) puts the cost in the fluxo de caixa (app/financeiro.py). Off, it stays here, in the month's
total and in Gestão, but the cash flow leaves it out: a cost paid from a personal account, for instance."""

import calendar
import math
from datetime import date

from . import db
from .db import iso

TIPOS = {
    "mensal": "Todo mês",
    "anual": "Uma vez por ano",
    "parcelada": "Em parcelas",
    "avulsa": "Só uma vez",
    "por_sessao": "Por sessão atendida",
    "percentual": "% do que eu recebo",
}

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


# ------------------------------------------------------------------ rules become entries
def gerar(ate: str | None = None) -> None:
    """One entry per month for each monthly rule (and per year for yearly ones), up to `ate` (this month by default).
    Entries that already exist, paid or skipped, are left alone."""
    ate = ate or mes_de(db.now().date())
    regras = db.rows("SELECT * FROM custos WHERE tipo IN ('mensal', 'anual', 'parcelada') AND inicio <= ?", ate)
    if not regras:
        return
    agora = iso(db.now())
    with db.tx() as c:
        for r in regras:
            m = r["inicio"]
            fim = min(r["fim"] or ate, ate)
            while m <= fim:
                if r["tipo"] != "anual" or m[5:] == r["inicio"][5:]:
                    c.execute("INSERT OR IGNORE INTO despesas (descricao, categoria, valor, data, custo_id, mes, dedutivel, no_fluxo, criado_em) "
                              "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                              (r["descricao"], r["categoria"], r["valor"], _dia(m, r["dia"]), r["id"], m, r["dedutivel"], r["no_fluxo"], agora))
                m = _prox(m)


def _brl(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")


def _recebido(m: str) -> float:
    """What the month's charges brought in: what a health plan refused (glosa) never came."""
    return db.value("SELECT COALESCE(SUM(valor - COALESCE(glosa, 0)), 0) FROM charges WHERE substr(pago_em, 1, 7) = ? AND cancelada_em IS NULL", m)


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
        lancadas.append({**d, "tipo": r["tipo"] if r else "avulsa", "dedutivel": bool(d["dedutivel"]), "paga": bool(d["paga_em"]),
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
        out["inicio"] = valida_mes(body.get("inicio"))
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
def regras() -> list[dict]:
    agora = atual()
    out = []
    for r in db.rows("SELECT * FROM custos ORDER BY descricao COLLATE NOCASE"):
        out.append({**r, "dedutivel": bool(r["dedutivel"]), "no_fluxo": bool(r["no_fluxo"]), "ativa": not r["fim"] or r["fim"] >= agora,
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
    inicio = _inicio(d.get("inicio") or atual())
    fim = soma(inicio, _parcelas(body) - 1) if d["tipo"] == "parcelada" else None
    with db.tx() as c:
        cur = c.execute("INSERT INTO custos (descricao, categoria, tipo, valor, dia, inicio, fim, dedutivel, no_fluxo, criado_em) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (d["descricao"], d["categoria"], d["tipo"], d["valor"], d.get("dia", 10), inicio, fim, dedutivel, no_fluxo, agora))
        cid = cur.lastrowid
    gerar()
    if body.get("passados_pagos"):
        with db.tx() as c:
            c.execute("UPDATE despesas SET paga_em = data WHERE custo_id = ? AND data < ? AND paga_em IS NULL", (cid, hoje))
    return {"custo_id": cid}


def editar(r: dict, body: dict) -> None:
    """A rule changes from this month on: the bills not paid yet follow it, except a value adjusted by hand (the
    month the electricity bill came higher). How it repeats does not change: end it and create another."""
    d = limpa({k: v for k, v in body.items() if k != "tipo"} | {"_tipo": r["tipo"]}, parcial=True)
    d.pop("data", None)
    novo = {**r, **d}
    novo["inicio"] = _inicio(novo["inicio"]) if "inicio" in d else r["inicio"]
    if r["tipo"] == "parcelada" and ("parcelas" in body or "inicio" in d):
        n = _parcelas(body) if "parcelas" in body else _n(r["fim"]) - _n(r["inicio"]) + 1
        novo["fim"] = soma(novo["inicio"], n - 1)
    agora = atual()
    with db.tx() as c:
        c.execute("UPDATE custos SET descricao = ?, categoria = ?, valor = ?, dia = ?, inicio = ?, fim = ?, dedutivel = ?, no_fluxo = ? WHERE id = ?",
                  (novo["descricao"], novo["categoria"], novo["valor"], novo["dia"], novo["inicio"], novo["fim"], novo["dedutivel"], novo["no_fluxo"], r["id"]))
        if novo["no_fluxo"] != r["no_fluxo"]:  # in or out of the cash flow is about the cost itself: every month follows
            c.execute("UPDATE despesas SET no_fluxo = ? WHERE custo_id = ?", (novo["no_fluxo"], r["id"]))
        c.execute("UPDATE despesas SET descricao = ?, categoria = ?, dedutivel = ? WHERE custo_id = ? AND paga_em IS NULL AND mes >= ?",
                  (novo["descricao"], novo["categoria"], novo["dedutivel"], r["id"], agora))
        c.execute("UPDATE despesas SET valor = ? WHERE custo_id = ? AND paga_em IS NULL AND mes >= ? AND valor = ?",
                  (novo["valor"], r["id"], agora, r["valor"]))
        if novo["dia"] != r["dia"]:
            for b in c.execute("SELECT id, mes FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND mes >= ?", (r["id"], agora)).fetchall():
                c.execute("UPDATE despesas SET data = ? WHERE id = ?", (_dia(b[1], novo["dia"]), b[0]))
        # months that fell out of the rule lose the bills nobody paid
        c.execute("DELETE FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND (mes < ? OR mes > ?)",
                  (r["id"], novo["inicio"], novo["fim"] or "9999-12"))
    gerar()


def encerrar(r: dict, ultimo: str) -> None:
    """The cost stopped: `ultimo` is the last month it counts. The bills after it that were not paid go away."""
    ultimo = valida_mes(ultimo)
    if r["fim"]:
        ultimo = min(ultimo, r["fim"])  # installments do not grow by being ended
    if ultimo < r["inicio"]:
        return apagar(r, so_abertas=True)
    with db.tx() as c:
        c.execute("UPDATE custos SET fim = ? WHERE id = ?", (ultimo, r["id"]))
        c.execute("DELETE FROM despesas WHERE custo_id = ? AND paga_em IS NULL AND mes > ?", (r["id"], ultimo))


def apagar(r: dict, so_abertas: bool = False) -> None:
    """A rule written by mistake goes away with its bills (`so_abertas`: the paid ones stay, as one-offs)."""
    with db.tx() as c:
        c.execute(f"DELETE FROM despesas WHERE custo_id = ?{' AND paga_em IS NULL' if so_abertas else ''}", (r["id"],))
        c.execute("DELETE FROM custos WHERE id = ?", (r["id"],))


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
