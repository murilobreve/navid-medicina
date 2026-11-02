"""Taxes for a psychologist in Brazil, kept up to date: the fiscal profile, the Carnê-Leão estimate, INSS, ISS by city,
the 2027 reform (IBS and CBS), the Simples Nacional and the calendar of due dates. Estimates only: the screens say so.

The numbers are the 2026 ones (checked on REVISADO_EM): the monthly income tax table with the reduction of
Lei 15.270/2025, the INSS of the self-employed over the 2026 minimum wage, Anexos III and V of the Simples, the
Lucro Presumido for services and the reduced IBS/CBS rate of LC 214 for psychology (60% off, Anexo III, item 17).

Income is split the way the income tax sees it: what people paid (patients, privately) goes into the Carnê-Leão;
what companies and health plans paid already had tax withheld and goes into the yearly return. The livro-caixa is the
deductible bills paid in the month (cash basis), plus the deductible costs worked out from sessions and payments."""

import calendar
import csv
import hashlib
import io
import json
import math
import re
import unicodedata
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from functools import lru_cache

from fastapi import APIRouter, Body, HTTPException, Response

from . import custos, db, envio, financeiro, jornada
from .db import iso, log

router = APIRouter(prefix="/api")

REVISADO_EM = "2026-10-18"  # the day the rules and numbers below were last checked

MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def _c(v: float) -> float:
    """Cents, rounded half up, the way a tax form rounds (Python's round() goes to even)."""
    return float(Decimal(repr(float(v))).quantize(Decimal("0.01"), ROUND_HALF_UP))


# ------------------------------------------------------------------ income tax, month by month (2026)
# (top of the bracket, rate, amount to deduct): the monthly table, unchanged in 2026
FAIXAS_IRPF = [(2428.80, 0.0, 0.0), (2826.65, 0.075, 182.16), (3751.05, 0.15, 394.16), (4664.68, 0.225, 675.49), (math.inf, 0.275, 908.73)]
DESCONTO_SIMPLIFICADO = 607.20      # the monthly simplified discount: replaces every legal deduction when larger
REDUTOR_ATE = 5000.00               # Lei 15.270/2025: up to this, the reduction takes the tax to zero...
REDUTOR_MAXIMO = 312.89             # ...up to this much
REDUTOR_FIM = 7350.00               # between REDUTOR_ATE and this, the reduction shrinks along a line
REDUTOR_A, REDUTOR_B = 978.62, 0.133145
DARF_MINIMO = 10.00                 # below this no DARF is issued: it adds to the next month's tax
CARNE_LEAO_DESDE = "2025-05"        # the table and the simplified discount above hold from May 2025; before it, other numbers


def irpf_tabela(base: float) -> float:
    """The progressive table over the month's base (income minus deductions)."""
    if base <= 0:
        return 0.0
    for teto, aliquota, deducao in FAIXAS_IRPF:
        if base <= teto:
            return _c(max(0.0, base * aliquota - deducao))
    return 0.0


def redutor(rendimentos: float, imposto: float) -> float:
    """The 2026 reduction (Lei 15.270/2025), worked out over the month's gross taxable income: the whole tax up to
    R$ 5.000 (at most R$ 312,89), a falling amount up to R$ 7.350, nothing above. Never more than the tax itself."""
    if imposto <= 0 or rendimentos > REDUTOR_FIM:
        return 0.0
    if rendimentos <= REDUTOR_ATE:
        return _c(min(imposto, REDUTOR_MAXIMO))
    return _c(max(0.0, min(imposto, REDUTOR_A - REDUTOR_B * rendimentos)))


def irpf_mensal(rendimentos: float, deducoes: float = 0.0, ano: int = 2026) -> dict:
    """The month's income tax: the table over (income - deductions), then the reduction over the gross income (only
    from 2026: in 2025 the same table had no reduction)."""
    rendimentos = max(0.0, rendimentos)
    deducoes = min(max(0.0, deducoes), rendimentos)
    base = rendimentos - deducoes
    tabela = irpf_tabela(base)
    red = redutor(rendimentos, tabela) if ano >= 2026 else 0.0
    return {"rendimentos": _c(rendimentos), "deducoes": _c(deducoes), "base": _c(base), "imposto_tabela": tabela,
            "redutor": red, "imposto": _c(tabela - red)}


def carne_leao_mes(rendimentos: float, livro_caixa: float = 0.0, inss: float = 0.0, desconto: str = "auto",
                   sobra_lc: float = 0.0, ano: int = 2026) -> dict:
    """One month of the Carnê-Leão. The deduction is the livro-caixa plus the INSS paid, or the simplified discount
    (R$ 607,20), whichever `desconto` says ("auto": the larger one). The livro-caixa only deducts up to the month's
    income; what is left over (`sobra_lc` in, `sobra_lc` out) moves to the next months of the same year."""
    lc_total = max(0.0, livro_caixa) + max(0.0, sobra_lc)
    lc_usado = min(lc_total, max(0.0, rendimentos))
    legais = lc_usado + max(0.0, inss)
    if desconto == "simplificado":
        usada, tipo = DESCONTO_SIMPLIFICADO, "simplificado"
    elif desconto == "livro_caixa" or legais >= DESCONTO_SIMPLIFICADO:
        usada, tipo = legais, "livro_caixa"
    else:
        usada, tipo = DESCONTO_SIMPLIFICADO, "simplificado"
    ir = irpf_mensal(rendimentos, usada, ano)
    return {**ir, "livro_caixa": _c(livro_caixa), "lc_usado": _c(lc_usado), "inss": _c(inss), "deducao": tipo,
            "sobra_lc": _c(lc_total - lc_usado)}


# ------------------------------------------------------------------ INSS and ISS
SALARIO_MINIMO = 1621.00
TETO_INSS = 8475.55
# the minimum wage and the INSS ceiling by year: 2025 for months brought by an import, 2026's for the years ahead
INSS_ANO = {2025: (1518.00, 8157.41), 2026: (SALARIO_MINIMO, TETO_INSS)}


def inss_autonomo(plano: str, base: float | None = None, ano: int = 2026) -> float:
    """The self-employed contribution: 20% over a base between the minimum wage and the ceiling, or 11% of the
    minimum (the simplified plan, which only gives retirement by age at one minimum wage)."""
    minimo, teto = INSS_ANO[min(max(ano, 2025), 2026)]
    if plano == "11":
        return _c(0.11 * minimo)
    if plano == "20":
        base = minimo if not base or base <= SALARIO_MINIMO else base  # "on the minimum" means that year's minimum
        return _c(0.20 * min(max(base, minimo), teto))
    return 0.0


def iss_mes(cfg: dict, receita: float) -> float:
    """The month's ISS: exempt, a fixed amount (a month, or a year spread over twelve) or a share of what came in."""
    modo = (cfg or {}).get("modo")
    if modo == "fixo":
        v = float(cfg.get("valor") or 0)
        return _c(v / 12 if cfg.get("periodo") == "ano" else v)
    if modo == "percentual":
        return _c(max(0.0, receita) * float(cfg.get("valor") or 0) / 100)
    return 0.0


# ------------------------------------------------------------------ the reform: IBS and CBS
CBS_REFERENCIA = 9.21   # % the Comitê Gestor's method uses for the CBS; the Senate fixes it by resolution (by 15/12)
IBS_2027 = 0.10         # 0,05% state + 0,05% municipal in 2027 and 2028
AJUSTE_CBS_2027 = 0.10  # ADCT art. 127: the CBS is 0,1 point lower in 2027 and 2028, to make room for that IBS
REDUCAO_SAUDE = 0.60    # LC 214, Anexo III (item 17, NBS 1.2301.98.00): psychology pays 40% of the rates


def aliquota_reforma(cbs: float = CBS_REFERENCIA, ano: int = 2027) -> float:
    """The IBS + CBS a psychology session pays "por fora" (over the price, before credits), in %."""
    ajuste = AJUSTE_CBS_2027 if ano in (2027, 2028) else 0.0
    return round((max(0.0, cbs - ajuste) + IBS_2027) * (1 - REDUCAO_SAUDE), 4)


def cbs_no_preco(preco: float, aliquota: float) -> dict:
    """The session's price under IBS and CBS: keeping today's price, the tax comes out of it; to keep the same
    net, the price goes up by the rate (the tax is charged over the price, "por fora")."""
    t = max(0.0, aliquota) / 100
    imposto = preco * t / (1 + t)
    return {"preco": _c(preco), "aliquota": aliquota, "imposto_no_preco": _c(imposto), "liquido_no_preco": _c(preco - imposto),
            "preco_mesmo_liquido": _c(preco * (1 + t)), "imposto_no_preco_novo": _c(preco * t)}


# ------------------------------------------------------------------ Simples Nacional
# (top of the yearly revenue bracket, nominal rate, amount to deduct)
ANEXO_III = [(180_000, 0.06, 0), (360_000, 0.112, 9_360), (720_000, 0.135, 17_640), (1_800_000, 0.16, 35_640),
             (3_600_000, 0.21, 125_640), (4_800_000, 0.33, 648_000)]
ANEXO_V = [(180_000, 0.155, 0), (360_000, 0.18, 4_500), (720_000, 0.195, 9_900), (1_800_000, 0.205, 17_100),
           (3_600_000, 0.23, 62_100), (4_800_000, 0.305, 540_000)]
# the share of PIS and Cofins inside the DAS, per bracket (LC 123): what the CBS takes over in 2027, and what leaves
# the DAS when the company pays IBS and CBS outside it
PIS_COFINS_III = [0.156, 0.171, 0.166, 0.166, 0.156, 0.195]
PIS_COFINS_V = [0.1715, 0.1715, 0.1815, 0.1915, 0.1715, 0.20]
FATOR_R = 0.28
TETO_SIMPLES = 4_800_000
SUBLIMITE_SIMPLES = 3_600_000


def simples(rbt12: float, receita_mes: float, folha12: float) -> dict:
    """The month's DAS. The Fator R (payroll of the last 12 months over the revenue of the last 12 months) picks the
    annex: 28% or more, Anexo III (from 6%); less, Anexo V (from 15,5%). The effective rate is
    (RBT12 x nominal rate - deduction) / RBT12. In a company's first month (rbt12 0) the month's revenue times
    twelve; in its first year the caller passes the average of the months so far times twelve (_rbt12_meses)."""
    base = rbt12 if rbt12 > 0 else max(0.0, receita_mes) * 12
    fator_r = folha12 / base if base > 0 else 0.0
    anexo = "III" if fator_r >= FATOR_R - 1e-9 else "V"  # exactly 28% counts, floating point or not
    tabela, partes = (ANEXO_III, PIS_COFINS_III) if anexo == "III" else (ANEXO_V, PIS_COFINS_V)
    i = next((k for k, (teto, _, _) in enumerate(tabela) if base <= teto), len(tabela) - 1)
    _, nominal, deducao = tabela[i]
    efetiva = (base * nominal - deducao) / base if base > 0 else nominal
    das = max(0.0, receita_mes) * efetiva
    return {"rbt12": _c(base), "folha12": _c(folha12), "fator_r": round(fator_r, 4), "anexo": anexo, "faixa": i + 1,
            "aliquota_nominal": nominal, "deducao": deducao, "aliquota_efetiva": round(efetiva, 6), "das": _c(das),
            "parte_pis_cofins": partes[i], "folha_28": math.ceil(round(FATOR_R * base / 12 * 100, 4)) / 100, "acima_do_teto": base > TETO_SIMPLES}


def simples_fora_do_das(s: dict, receita_mes: float, cbs: float = CBS_REFERENCIA, ano: int = 2027) -> dict:
    """2027: the company that pays IBS and CBS outside the DAS has the PIS/Cofins share taken off the DAS and pays the
    two new taxes like everyone else (with the 60% reduction, and credits for its clients)."""
    das = s["das"] * (1 - s["parte_pis_cofins"])
    t = aliquota_reforma(cbs, ano) / 100
    return {"das": _c(das), "cbs_ibs": _c(receita_mes * t / (1 + t))}


# ------------------------------------------------------------------ Lucro Presumido (services)
PRESUNCAO = 0.32
ADICIONAL_IRPJ_ACIMA = 20_000   # a month (60 mil a quarter)


def presumido(receita_mes: float, iss_pct: float, ano: int = 2026, cbs: float = CBS_REFERENCIA, meses: int = 1) -> dict:
    """IRPJ 15% of 32% (4,8%) plus 10% over the part of the presumed base above R$ 20 mil a month, CSLL 9% of 32%
    (2,88%), PIS 0,65% and Cofins 3% (from 2027, the CBS and the IBS in their place), and the city's ISS.
    `meses=3` takes a quarter's revenue: the IRPJ is worked out by quarter, its additional over R$ 60 mil of base."""
    r = max(0.0, receita_mes)
    base = PRESUNCAO * r
    irpj = 0.15 * base
    adicional = 0.10 * max(0.0, base - ADICIONAL_IRPJ_ACIMA * meses)
    csll = 0.09 * base
    if ano >= 2027:
        t = aliquota_reforma(cbs, ano) / 100
        pis = cofins = 0.0
        cbs_ibs = r * t / (1 + t)
    else:
        pis, cofins, cbs_ibs = 0.0065 * r, 0.03 * r, 0.0
    iss = r * max(0.0, iss_pct) / 100
    out = {"irpj": _c(irpj), "adicional": _c(adicional), "csll": _c(csll), "pis": _c(pis), "cofins": _c(cofins),
           "cbs_ibs": _c(cbs_ibs), "iss": _c(iss)}
    out["total"] = _c(sum(out.values()))
    return out


# ------------------------------------------------------------------ business days
def pascoa(ano: int) -> date:
    """Easter Sunday (the anonymous Gregorian algorithm): Carnaval, Good Friday and Corpus Christi hang from it."""
    a, b, c = ano % 19, ano // 100, ano % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    lv = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * lv) // 451
    mes = (h + lv - 7 * m + 114) // 31
    dia = (h + lv - 7 * m + 114) % 31 + 1
    return date(ano, mes, dia)


FERIADOS_FIXOS = [(1, 1), (4, 21), (5, 1), (9, 7), (10, 12), (11, 2), (11, 15), (11, 20), (12, 25)]


@lru_cache(maxsize=64)
def feriados(ano: int) -> frozenset:
    """National holidays, Carnaval (Monday and Tuesday), Good Friday and Corpus Christi, and 31/12, when the banks
    don't open to the public: the Receita's calendar moves due dates off all of them."""
    p = pascoa(ano)
    moveis = {p - timedelta(days=48), p - timedelta(days=47), p - timedelta(days=2), p + timedelta(days=60)}
    return frozenset({date(ano, m, d) for m, d in FERIADOS_FIXOS} | moveis | {date(ano, 12, 31)})


def dia_util(d: date) -> bool:
    return d.weekday() < 5 and d not in feriados(d.year)


def ultimo_dia_util(ano: int, mes: int) -> date:
    d = date(ano, mes, calendar.monthrange(ano, mes)[1])
    while not dia_util(d):
        d -= timedelta(days=1)
    return d


def proximo_dia_util(d: date) -> date:
    """The day itself, or the next business day: INSS of the self-employed, DAS."""
    while not dia_util(d):
        d += timedelta(days=1)
    return d


def dia_util_anterior(d: date) -> date:
    """The day itself, or the business day before: the companies' payroll contributions, PIS and Cofins."""
    while not dia_util(d):
        d -= timedelta(days=1)
    return d


def _dia_do_mes(ano: int, mes: int, dia: int) -> date:
    return date(ano, mes, min(max(1, dia), calendar.monthrange(ano, mes)[1]))


def _seguinte(m: str) -> tuple[int, int]:
    s = custos.soma(m, 1)
    return int(s[:4]), int(s[5:])


def _nome_mes(m: str, ref: str) -> str:
    nome = MESES[int(m[5:]) - 1]
    return nome if m[:4] == ref[:4] else f"{nome} de {m[:4]}"


# ------------------------------------------------------------------ the fiscal profile
PERFIS = {"pf": "Pessoa física (CPF)", "pf_2027": "Pessoa física, contribuinte de IBS e CBS a partir de 2027",
          "simples": "Empresa no Simples Nacional", "presumido": "Empresa no Lucro Presumido"}
# cpf and registro: the psychologist's own, for the Receita Saúde file (the CPF that enters the Carnê-Leão; the council
# registration only matters with more than one active there)
PADRAO = {"perfil": "pf", "municipio": "", "uf": "", "cnpj": "", "cpf": "", "registro": "", "desconto": "auto", "folha_mensal": 0.0,
          "iss": {"modo": "isento", "valor": 0.0, "periodo": "mes", "dia": 10, "mes": 2},
          "inss": {"plano": "20", "base": SALARIO_MINIMO},
          "simples": {"dentro_das": True}}


def perfil() -> dict:
    """The saved fiscal profile over the defaults: an individual (CPF), ISS exempt, INSS at 20% of the minimum wage."""
    p = db.row("SELECT fiscal, cidade, end_uf FROM profile WHERE id = 1") or {}
    salvo = db.loads(p.get("fiscal"), {})
    out = json.loads(json.dumps(PADRAO))
    if not salvo and db.value("SELECT ramo FROM profile WHERE id = 1") == "medicina_trabalho":
        out["perfil"] = "simples"  # Navid Medicina do Trabalho: a clinic bills companies as a company (PJ)
    if isinstance(salvo, dict):
        for k, v in salvo.items():
            if k in out and isinstance(out[k], dict):
                if isinstance(v, dict):
                    out[k].update({kk: vv for kk, vv in v.items() if kk in out[k]})
            elif k in out:
                out[k] = v
    out["municipio"] = out["municipio"] or (p.get("cidade") or "").strip()
    out["uf"] = out["uf"] or (p.get("end_uf") or "").strip()
    return out


def e_pf(f: dict) -> bool:
    return f["perfil"] in ("pf", "pf_2027")


def _doc(s) -> str:
    return re.sub(r"[^0-9A-Za-z]", "", str(s or "")).upper()


def cnpj_valido(v: str) -> bool:
    """A CNPJ's check digits, numeric or the alphanumeric one issued since July 2026 (each character counts as its
    ASCII code minus 48)."""
    s = _doc(v)
    if not re.fullmatch(r"[0-9A-Z]{12}[0-9]{2}", s) or len(set(s)) == 1:
        return False
    vals = [ord(ch) - 48 for ch in s]
    for n, pesos in ((12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]), (13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])):
        r = sum(a * b for a, b in zip(vals[:n], pesos)) % 11
        if vals[n] != (0 if r < 2 else 11 - r):
            return False
    return True


def cnpj_formatado(v: str) -> str:
    s = _doc(v)
    return f"{s[:2]}.{s[2:5]}.{s[5:8]}/{s[8:12]}-{s[12:]}" if len(s) == 14 else ""


def _num(v, nome: str, lo: float, hi: float) -> float:
    """A number from the screen ("1.234,56" too), inside its range, or a message saying which field and why."""
    try:
        n = float(str(v).replace(".", "").replace(",", ".") if isinstance(v, str) and "," in v else v)
    except (TypeError, ValueError):
        raise HTTPException(422, f"{nome}: escreva um número.") from None
    if not math.isfinite(n) or not lo <= n <= hi:
        faixa = f"{_brl(lo)} e {_brl(hi)}" if hi >= 100 else f"{lo:g} e {hi:g}".replace(".", ",")
        raise HTTPException(422, f"{nome} precisa ficar entre {faixa}.")
    return round(n, 2)


def valida_perfil(body: dict) -> dict:
    """The profile the screen sent, checked field by field, over the one saved."""
    if not isinstance(body, dict):
        raise HTTPException(422, "Perfil fiscal inválido.")
    f = perfil()
    if "perfil" in body:
        if body["perfil"] not in PERFIS:
            raise HTTPException(422, "Escolha como você atende: pessoa física ou empresa.")
        f["perfil"] = body["perfil"]
    if "municipio" in body:
        f["municipio"] = re.sub(r"\s+", " ", str(body["municipio"] or "")).strip()[:80]
    if "uf" in body:
        uf = str(body["uf"] or "").strip().upper()
        if uf and not re.fullmatch(r"[A-Z]{2}", uf):
            raise HTTPException(422, "O estado é a sigla de duas letras, por exemplo SP.")
        f["uf"] = uf
    if "cnpj" in body:
        cnpj = _doc(body["cnpj"])
        if cnpj and not cnpj_valido(cnpj):
            raise HTTPException(422, "Esse CNPJ não confere. Confira os números.")
        f["cnpj"] = cnpj
    if "cpf" in body:
        bruto = str(body["cpf"] or "").strip()
        cpf = re.sub(r"\D", "", bruto)
        if (bruto and not cpf) or re.search(r"[^\d.\-\s]", bruto) or (cpf and not jornada.cpf_valido(cpf)):
            raise HTTPException(422, "Esse CPF não confere. Confira os números.")
        f["cpf"] = cpf
    if "registro" in body:
        reg = str(body["registro"] or "").strip()
        if len(reg) > 15:
            raise HTTPException(422, "O registro profissional tem no máximo 15 caracteres.")
        if reg and not re.fullmatch(r"[A-Za-z0-9/.-]+", reg):
            raise HTTPException(422, "No registro profissional, use só letras, números, barra, ponto e hífen.")
        f["registro"] = reg
    if "desconto" in body:
        if body["desconto"] not in ("auto", "livro_caixa", "simplificado"):
            raise HTTPException(422, "Escolha como deduzir no Carnê-Leão.")
        f["desconto"] = body["desconto"]
    if "folha_mensal" in body:
        f["folha_mensal"] = _num(body["folha_mensal"] or 0, "O pró-labore com os salários", 0, 10_000_000)
    if "iss" in body:
        iss = {**f["iss"], **(body["iss"] if isinstance(body["iss"], dict) else {})}
        if iss.get("modo") not in ("isento", "fixo", "percentual"):
            raise HTTPException(422, "Escolha como a prefeitura cobra o ISS.")
        if iss["modo"] == "fixo":
            iss["valor"] = _num(iss.get("valor"), "O ISS fixo", 0.01, 100_000)
            if iss.get("periodo") not in ("mes", "ano"):
                raise HTTPException(422, "O ISS fixo é por mês ou por ano.")
        elif iss["modo"] == "percentual":
            iss["valor"] = _num(iss.get("valor"), "A alíquota do ISS", 2, 5)
        else:
            iss["valor"] = 0.0
        iss["dia"] = int(_num(iss.get("dia") or 10, "O dia do vencimento do ISS", 1, 31))
        iss["mes"] = int(_num(iss.get("mes") or 2, "O mês do ISS anual", 1, 12))
        f["iss"] = {k: iss[k] for k in PADRAO["iss"]}
    if "inss" in body:
        inss = {**f["inss"], **(body["inss"] if isinstance(body["inss"], dict) else {})}
        if inss.get("plano") not in ("20", "11", "nenhum"):
            raise HTTPException(422, "Escolha como você contribui para o INSS.")
        inss["base"] = _num(inss.get("base") or SALARIO_MINIMO, "A base do INSS", SALARIO_MINIMO, TETO_INSS) if inss["plano"] == "20" else SALARIO_MINIMO
        f["inss"] = {k: inss[k] for k in PADRAO["inss"]}
    if "simples" in body and isinstance(body["simples"], dict) and "dentro_das" in body["simples"]:
        f["simples"] = {"dentro_das": bool(body["simples"]["dentro_das"])}
    return f


# ------------------------------------------------------------------ what each month brought in and can deduct
LC_FORA = ("inss", "carne_leao")  # the INSS is its own deduction, and the income tax itself never is one


def _de_empresa(l: dict) -> bool:
    """Income from a company or a health plan: marked so on the entry, or with a CNPJ, or with tax withheld (only a
    company withholds). Its tax was already withheld at source: it goes in the yearly return, never the Carnê-Leão."""
    return (l.get("pagador_tipo") == "pj" or len(_doc(l.get("pagador_doc"))) == 14 or (l.get("retido") or 0) > 0
            or l.get("origem") == "convenio" or bool(l.get("convenio_id")))


# the same test in SQL, for the Receita Saúde lists: a patient's payment made by a company gets no receipt there
_DE_PESSOA = "{t}pagador_tipo != 'pj' AND length({t}pagador_doc) != 14 AND {t}retido = 0"


def mes_fiscal(m: str, previsto: bool = False) -> dict:
    """Month m the way the income tax sees it: received from people (pf), from companies and plans (pj, with what they
    withheld), from abroad, the livro-caixa and the INSS paid. `previsto` adds what is still expected in the month
    (open charges, unpaid deductible bills): the estimate of a month that has not ended."""
    pf = db.value("SELECT COALESCE(SUM(valor), 0) FROM charges WHERE substr(pago_em, 1, 7) = ? AND cancelada_em IS NULL "
                  "AND convenio_id IS NULL", m)
    pj = retido = exterior = 0.0
    # what each plan withheld is kept on the payment (financeiro.retido_hoje): a later change of its rate changes no past month
    for r in db.rows("SELECT valor, glosa, retido FROM charges WHERE substr(pago_em, 1, 7) = ? AND cancelada_em IS NULL AND convenio_id IS NOT NULL", m):
        pj += max(0.0, r["valor"] - (r["glosa"] or 0))
        retido += r["retido"] or 0
    for l in db.rows("SELECT valor, origem, categoria, pagador_doc, pagador_tipo, convenio_id, retido FROM lancamentos "
                     "WHERE tipo = 'entrada' AND substr(pago_em, 1, 7) = ?", m):
        if l["categoria"] == "exterior":
            exterior += l["valor"]
        elif _de_empresa(l):
            pj += l["valor"]
            retido += l["retido"] or 0
        else:
            pf += l["valor"]
    fora = ", ".join(f"'{k}'" for k in LC_FORA)
    lc = db.value(f"SELECT COALESCE(SUM(valor), 0) FROM despesas WHERE pulada = 0 AND dedutivel = 1 AND substr(paga_em, 1, 7) = ? "
                  f"AND categoria NOT IN ({fora})", m)
    lc += db.value(f"SELECT COALESCE(SUM(valor), 0) FROM lancamentos WHERE tipo = 'saida' AND dedutivel = 1 AND substr(pago_em, 1, 7) = ? "
                   f"AND categoria NOT IN ({fora})", m)
    lc += sum(c["valor"] for c in custos.calculados(m) if c["dedutivel"] and c["categoria"] not in LC_FORA)
    inss = db.value("SELECT COALESCE(SUM(valor), 0) FROM despesas WHERE pulada = 0 AND categoria = 'inss' AND substr(paga_em, 1, 7) = ?", m)
    inss += db.value("SELECT COALESCE(SUM(valor), 0) FROM lancamentos WHERE tipo = 'saida' AND categoria = 'inss' AND substr(pago_em, 1, 7) = ?", m)
    out = {"mes": m, "pf": _c(pf), "pj": _c(pj), "retido": _c(retido), "exterior": _c(exterior), "livro_caixa": _c(lc), "inss_pago": _c(inss)}
    if previsto:
        out["previsto_pf"] = _c(db.value("SELECT COALESCE(SUM(valor), 0) FROM charges WHERE pago_em IS NULL AND cancelada_em IS NULL "
                                         "AND convenio_id IS NULL AND substr(vencimento, 1, 7) = ?", m))
        out["previsto_lc"] = _c(db.value(f"SELECT COALESCE(SUM(valor), 0) FROM despesas WHERE pulada = 0 AND dedutivel = 1 AND paga_em IS NULL "
                                         f"AND substr(data, 1, 7) = ? AND categoria NOT IN ({fora})", m))
    return out


def receitas_por_mes(de: str, ate: str) -> dict[str, float]:
    """Everything received each month between two months (sessions net of what plans refused, and other income)."""
    out: dict[str, float] = {}
    for r in db.rows("SELECT substr(pago_em, 1, 7) m, SUM(valor - COALESCE(glosa, 0)) v FROM charges WHERE cancelada_em IS NULL "
                     "AND substr(pago_em, 1, 7) BETWEEN ? AND ? GROUP BY m", de, ate):
        out[r["m"]] = out.get(r["m"], 0.0) + (r["v"] or 0)
    for r in db.rows("SELECT substr(pago_em, 1, 7) m, SUM(valor) v FROM lancamentos WHERE tipo = 'entrada' "
                     "AND substr(pago_em, 1, 7) BETWEEN ? AND ? GROUP BY m", de, ate):
        out[r["m"]] = out.get(r["m"], 0.0) + (r["v"] or 0)
    return {k: _c(v) for k, v in out.items()}


def _registrados(categoria: str, vencimentos: dict[str, str]) -> dict[str, dict]:
    """Taxes of a category already in the fluxo de caixa (or among the costs), by competence. `vencimentos`:
    {competencia: due day}. An outgoing of the fluxo is tied to its tax as the calendar ties it (_marcar_lancados); a
    bill in Custos, by the month of its due day."""
    itens = _marcar_lancados([{"categoria": categoria, "competencia": m, "data": d} for m, d in vencimentos.items()])
    out = {i["competencia"]: {"lancado": i["lancado"], "pago": i["pago"]} for i in itens}
    do_mes = {d[:7]: m for m, d in vencimentos.items()}
    for r in db.rows("SELECT data, paga_em FROM despesas WHERE pulada = 0 AND categoria = ?", categoria):
        if r["data"][:7] in do_mes:
            o = out[do_mes[r["data"][:7]]]
            o["lancado"], o["pago"] = True, o["pago"] or bool(r["paga_em"])
    return out


# ------------------------------------------------------------------ Carnê-Leão, the year month by month
def carne_leao(ano: int, f: dict | None = None) -> dict:
    """Each month of the year: income from people and from companies, the livro-caixa, the INSS, the base, the table,
    the 2026 reduction, what is due and the DARF (code 0190, due on the last business day of the next month).
    A tax under R$ 10 issues no DARF: it is added to the next month's, and what is left in December goes to the
    yearly return."""
    f = f or perfil()
    hoje = db.now().date()
    atual = custos.mes_de(hoje)
    registros = _registrados("carne_leao", {f"{ano}-{i:02d}": ultimo_dia_util(*_seguinte(f"{ano}-{i:02d}")).isoformat() for i in range(1, 13)})
    plano = inss_autonomo(f["inss"]["plano"], f["inss"]["base"], ano)
    sobra_lc = acumulado = 0.0
    meses = []
    for i in range(1, 13):
        m = f"{ano}-{i:02d}"
        venc = ultimo_dia_util(*_seguinte(m))
        linha: dict = {"mes": m, "vencimento": venc.isoformat()}
        if m > atual:
            meses.append({**linha, "situacao": "futuro"})
            continue
        d = mes_fiscal(m)
        inss, inss_estimado = d["inss_pago"], False
        if not inss and plano and (d["pf"] or d["pj"] or d["exterior"]):
            inss, inss_estimado = plano, True  # nothing paid on record: the plan's amount, as if paid on time
        cl = carne_leao_mes(d["pf"] + d["exterior"], d["livro_caixa"], inss, f["desconto"], sobra_lc, ano)
        sobra_lc = cl["sobra_lc"]
        a_pagar = _c(cl["imposto"] + acumulado)
        darf = a_pagar if a_pagar >= DARF_MINIMO else 0.0
        anterior, acumulado = acumulado, (0.0 if darf else a_pagar)
        reg = registros.get(m, {})
        if m == atual:
            situacao = "em_andamento"
        elif darf:
            situacao = "pago" if reg.get("pago") else ("vencido" if venc < hoje else "a_pagar")
        elif acumulado:
            situacao = "acumula"
        else:
            situacao = "sem_imposto"
        meses.append({**linha, **d, **cl, "inss_estimado": inss_estimado, "acumulado_anterior": _c(anterior), "darf": darf,
                      "acumula": _c(acumulado), "situacao": situacao, "lancado": bool(reg.get("lancado")), "pago": bool(reg.get("pago"))})
    feitos = [x for x in meses if x["situacao"] != "futuro"]
    tot = {k: _c(sum(x.get(k, 0) for x in feitos)) for k in ("pf", "pj", "retido", "exterior", "livro_caixa", "inss", "imposto_tabela", "redutor", "imposto", "darf")}
    return {"ano": ano, "meses": meses, "totais": tot, "perfil": f["perfil"], "desconto": f["desconto"],
            "para_declaracao": _c(acumulado) if ano < hoje.year else 0.0}


# ------------------------------------------------------------------ companies: DAS and Presumido for a month
def _primeira_receita() -> str | None:
    """The first month with money in ("YYYY-MM"), None when nothing came in yet."""
    datas = [d for d in (db.value("SELECT MIN(substr(pago_em, 1, 7)) FROM charges WHERE pago_em IS NOT NULL AND cancelada_em IS NULL"),
                         db.value("SELECT MIN(substr(pago_em, 1, 7)) FROM lancamentos WHERE tipo = 'entrada' AND pago_em IS NOT NULL")) if d]
    return min(datas) if datas else None


def _rbt12_meses(m: str) -> tuple[float, int]:
    """The Simples' RBT12 for month m and the months it stands on. With less than 12 months of revenue on record
    before m (a company starting, LC 123 art. 18 §2), the average of those months times twelve; with none, 0 (the
    month's own revenue times twelve, in simples())."""
    soma = sum(receitas_por_mes(custos.soma(m, -12), custos.soma(m, -1)).values())
    primeira = _primeira_receita()
    if not primeira or primeira >= m:
        return 0.0, 0
    n = min(12, (int(m[:4]) - int(primeira[:4])) * 12 + int(m[5:]) - int(primeira[5:]))
    return _c(soma * 12 / n), n


def _rbt12(m: str) -> float:
    return _rbt12_meses(m)[0]


def _inss_prolabore(f: dict, folha: float) -> dict:
    """With a company, the partner's INSS (11% of the pró-labore, up to the ceiling) and, in the Presumido, the
    company's 20% (in the Simples it is inside the DAS)."""
    socio = 0.11 * min(folha, TETO_INSS) if folha > 0 else 0.0
    empresa = 0.20 * folha if f["perfil"] == "presumido" else 0.0
    return {"socio": _c(socio), "empresa": _c(empresa), "total": _c(socio + empresa)}


def _iss_pj(f: dict) -> float:
    return float(f["iss"]["valor"]) if f["iss"]["modo"] == "percentual" else 2.0


# ------------------------------------------------------------------ estimates for months that have not ended
class _Estimativas:
    """What the calendar shows as the value of a tax still to come: closed months from the data, this month from what
    is in and what is expected, later months from the average of the last three closed ones."""

    def __init__(self, f: dict):
        self.f = f
        self.hoje = db.now().date()
        self.atual = custos.mes_de(self.hoje)
        self._cl: dict[int, dict] = {}
        self._media: dict | None = None
        self._mes: dict[str, dict] = {}
        self._adiante: dict[str, dict | None] = {}

    def cl(self, ano: int) -> dict:
        if ano not in self._cl:
            self._cl[ano] = carne_leao(ano, self.f)
        return self._cl[ano]

    def media(self) -> dict:
        if self._media is None:
            ds = [mes_fiscal(custos.soma(self.atual, -k)) for k in (1, 2, 3)]
            self._media = {k: sum(d[k] for d in ds) / 3 for k in ("pf", "pj", "exterior", "livro_caixa")}
            self._media["total"] = self._media["pf"] + self._media["pj"] + self._media["exterior"]
        return self._media

    def mes(self, m: str) -> dict:
        """Income and livro-caixa for month m: real when closed, the larger of real (with what is expected) and the
        recent average otherwise."""
        if m not in self._mes:
            if m < self.atual:
                d = mes_fiscal(m)
                self._mes[m] = {"pf": d["pf"] + d["exterior"], "pj": d["pj"], "livro_caixa": d["livro_caixa"], "conhecido": True}
            else:
                md = self.media()
                d = mes_fiscal(m, previsto=True) if m == self.atual else None
                pf = (d["pf"] + d["exterior"] + d["previsto_pf"]) if d else 0.0
                pj = d["pj"] if d else 0.0
                lc = (d["livro_caixa"] + d["previsto_lc"]) if d else 0.0
                self._mes[m] = {"pf": max(pf, md["pf"] + md["exterior"]), "pj": max(pj, md["pj"]), "livro_caixa": max(lc, md["livro_caixa"]),
                                "conhecido": bool(md["total"] or pf or pj)}
        return self._mes[m]

    def _cl_adiante(self, m: str) -> dict | None:
        """Month m (this one or later) of the Carnê-Leão, chained from the last closed month of the same year: a tax
        under R$ 10 carried over and the livro-caixa left over come along; both start again in January."""
        if m not in self._adiante:
            ano, anterior = int(m[:4]), custos.soma(m, -1)
            if m[5:] == "01":
                acum = sobra = 0.0
            elif anterior < self.atual:
                c = self.cl(ano)["meses"][int(anterior[5:]) - 1]
                acum, sobra = c["acumula"], c["sobra_lc"]
            else:
                p = self._cl_adiante(anterior)
                acum, sobra = (p["acumula"], p["sobra_lc"]) if p else (0.0, 0.0)
            x = self.mes(m)
            if not x["conhecido"]:
                self._adiante[m] = None
            else:
                plano = inss_autonomo(self.f["inss"]["plano"], self.f["inss"]["base"], ano)
                c = carne_leao_mes(x["pf"], x["livro_caixa"], plano, self.f["desconto"], sobra, ano)
                a_pagar = _c(c["imposto"] + acum)
                darf = a_pagar if a_pagar >= DARF_MINIMO else 0.0
                self._adiante[m] = {"darf": darf, "acumula": 0.0 if darf else a_pagar, "sobra_lc": c["sobra_lc"]}
        return self._adiante[m]

    def darf(self, m: str) -> float | None:
        if m < CARNE_LEAO_DESDE:
            return None  # another table back then: the Carnê-Leão Web has the number
        if m < self.atual:
            return self.cl(int(m[:4]))["meses"][int(m[5:]) - 1]["darf"]
        p = self._cl_adiante(m)
        return p["darf"] if p else None

    def receita(self, m: str) -> float:
        x = self.mes(m)
        return x["pf"] + x["pj"]

    def rbt12(self, m: str) -> float:
        """The RBT12 of month m, the months not closed yet by their estimate."""
        if m <= self.atual:
            return _rbt12(m)
        ini = custos.soma(m, -12)
        soma = sum(receitas_por_mes(ini, custos.soma(self.atual, -1)).values()) if ini < self.atual else 0.0
        k = max(ini, self.atual)
        while k < m:
            soma += self.receita(k)
            k = custos.soma(k, 1)
        primeira = min(_primeira_receita() or self.atual, self.atual)
        n = min(12, (int(m[:4]) - int(primeira[:4])) * 12 + int(m[5:]) - int(primeira[5:]))
        return _c(soma * 12 / n) if n > 0 else 0.0

    def das(self, m: str) -> float | None:
        x = self.mes(m)
        if not x["conhecido"]:
            return None
        s = simples(self.rbt12(m), self.receita(m), float(self.f["folha_mensal"]) * 12)
        if m >= "2027-01" and not self.f["simples"]["dentro_das"]:
            return simples_fora_do_das(s, self.receita(m))["das"]
        return s["das"]


def darf_previsto(f: dict | None = None) -> float | None:
    """This month's DARF if what is expected comes in (or, when larger, the recent months' average): the calendar's
    value, shown beside the one until today so the two never read as a contradiction. None for a company."""
    f = f or perfil()
    if not e_pf(f):
        return None
    est = _Estimativas(f)
    return est.darf(est.atual)


def _com_previsto(meses: list[dict], f: dict | None = None) -> list[dict]:
    """The month in progress of a Carnê-Leão list gets its projected DARF (darf_previsto)."""
    for x in meses:
        if x.get("situacao") == "em_andamento":
            x["darf_previsto"] = darf_previsto(f)
    return meses


# ------------------------------------------------------------------ the calendar
LINK = {"resumo": "/financeiro?aba=tributos", "receita": "/financeiro?aba=receita",
        "carne": "/financeiro?aba=tributos&secao=carne-leao", "simulador": "/financeiro?aba=tributos&secao=simulador",
        "calendario": "/financeiro?aba=tributos&secao=calendario", "contador": "/financeiro?aba=tributos&secao=contador",
        "entenda": "/financeiro?aba=tributos&secao=entenda"}

# the reform's dates (from the owner's text); who they concern: everyone, individuals (pf) or the Simples
REFORMA = [
    ("2026-10-01", "NFS-e com IBS e CBS", "A NFS-e com os campos de IBS e CBS passa a ser obrigatória para a maioria dos serviços. "
     "Até 31/12, a nota sem esses campos ainda não é rejeitada.", "todos", False),
    ("2026-10-30", "Simples: IBS e CBS fora do DAS", "Último dia para a empresa do Simples optar por recolher IBS e CBS fora do DAS "
     "de janeiro a junho de 2027.", "simples", False),
    ("2026-11-01", "Sistema do CNPJ técnico para pessoa física", "Previsto para novembro de 2026, sem dia marcado: a inscrição "
     "simplificada no CNPJ, só de cadastro, para quem vai apurar IBS e CBS. Não é abrir empresa.", "pf", True),
    ("2026-11-03", "Simples: abre o prazo para cancelar a opção", "De 3/11 a 20/12 dá para cancelar a opção de recolher IBS e CBS "
     "fora do DAS.", "simples", False),
    ("2026-12-15", "Senado: alíquota da CBS", "Prazo da resolução do Senado que fixa a alíquota da CBS. As estimativas de 2027 "
     "usam cerca de 9,21%.", "todos", False),
    ("2026-12-20", "Simples: último dia para cancelar a opção", "Último dia para cancelar a opção de recolher IBS e CBS fora do DAS.",
     "simples", False),
    ("2026-12-31", "Último dia da NFS-e sem IBS e CBS", "Até hoje, a nota sem os campos de IBS e CBS ainda não é rejeitada. "
     "Optantes do Simples só passam a preencher esses campos em 1º/01/2027.", "todos", False),
    ("2027-01-01", "CBS passa a ser cobrada", "PIS e Cofins acabam, a CBS é cobrada e o IBS entra a 0,1%. Começam o CNPJ cadastral e "
     "o documento fiscal da pessoa física contribuinte, e a NFS-e para pessoa física em São Paulo.", "todos", False),
]
ORDEM_TIPO = {"darf": 0, "das": 1, "inss": 2, "iss": 3, "dmed": 4, "irpf": 5, "receita_saude": 6, "reforma": 7}


def vencimentos(de: date, ate: date) -> list[dict]:
    """The tax calendar between two days (both included), for this consultório's fiscal profile. Each item is
    {data, titulo, detalhe, valor (estimated, or None), tipo ("darf" | "inss" | "das" | "iss" | "dmed" | "irpf" |
    "reforma" | "receita_saude"), link}, plus categoria (the Custos category the tax goes under in the fluxo de
    caixa), competencia ("YYYY-MM", for monthly taxes), aproximada (a date without a set day), and lancado / pago
    (already in the fluxo de caixa, where it is a bill of its own; and paid there).
    Other fronts call it (the agenda shows the day's dates, pendências warns): keep the signature."""
    f = perfil()
    est = _Estimativas(f)
    ref = est.atual
    out: list[dict] = []

    def add(d: date, titulo: str, detalhe: str, valor: float | None, tipo: str, link: str, categoria: str = "", competencia: str = "",
            aproximada: bool = False) -> None:
        if de <= d <= ate:
            out.append({"data": d.isoformat(), "titulo": titulo, "detalhe": detalhe, "valor": None if valor is None else _c(valor),
                        "tipo": tipo, "link": link, "categoria": categoria, "competencia": competencia, "aproximada": aproximada})

    pf = e_pf(f)
    folha = float(f["folha_mensal"] or 0)
    iss = f["iss"]
    m, fim = custos.soma(custos.mes_de(de), -3), custos.mes_de(ate)
    while m <= fim:
        ano, mes = int(m[:4]), int(m[5:])
        sa, sm = _seguinte(m)
        nome = _nome_mes(m, ref)
        if pf:
            venc = ultimo_dia_util(sa, sm)
            if de <= venc <= ate:
                valor = est.darf(m)
                # the month in progress has two numbers: what came in until today, and with what is expected
                ate_hoje = est.cl(ano)["meses"][mes - 1]["darf"] if m == ref and m >= CARNE_LEAO_DESDE else None
                if valor is None or valor >= DARF_MINIMO:
                    detalhe = ("Código 0190, gerado no Carnê-Leão Web. " + (
                        "Antes de maio de 2025 a tabela era outra: confira o valor no Carnê-Leão Web." if m < CARNE_LEAO_DESDE else
                        "Estimativa pelo que entrou no mês." if m < ref else
                        f"Até hoje, {_brl(ate_hoje or 0)}. O valor ao lado é se entrar o previsto: as sessões marcadas ou, se for maior, "
                        "a média dos últimos três meses." if valor is not None and ate_hoje is not None else
                        "Estimativa com o que já entrou, o que está marcado e a média dos últimos meses." if valor is not None else
                        "O valor depende do que você receber de pacientes no mês."))
                    add(venc, f"DARF do Carnê-Leão de {nome}", detalhe, valor, "darf", LINK["carne"], "carne_leao", m)
                    if ate_hoje is not None and out and out[-1]["competencia"] == m and out[-1]["tipo"] == "darf":
                        out[-1]["ate_hoje"] = ate_hoje
            plano = inss_autonomo(f["inss"]["plano"], f["inss"]["base"], ano)
            if plano:
                cod = "1163" if f["inss"]["plano"] == "11" else "1007"
                add(proximo_dia_util(date(sa, sm, 15)), f"INSS de {nome}", f"Guia do contribuinte individual, código {cod}. "
                    "Vence no dia 15; sem expediente bancário, no dia útil seguinte.", plano, "inss", LINK["resumo"], "inss", m)
            pend = _pendentes_mes(m) if m <= ref else 0
            if m >= ref or pend:  # an old month with every receipt issued has nothing to remind
                detalhe = (f"{pend} {'pagamento' if pend == 1 else 'pagamentos'} de pacientes ainda sem recibo." if pend else
                           "Um recibo por pagamento, inclusive por parcela, com o CPF de quem pagou e de quem foi atendido.")
                add(ultimo_dia_util(ano, mes), f"Receita Saúde de {nome}", detalhe, None, "receita_saude", LINK["receita"], "", m)
        else:
            if f["perfil"] == "simples":
                add(proximo_dia_util(date(sa, sm, 20)), f"DAS do Simples de {nome}", "Apuração no PGDAS-D. Vence no dia 20; sem expediente "
                    "bancário, no dia útil seguinte.", est.das(m), "das", LINK["simulador"], "simples", m)
            if folha > 0:
                inss = _inss_prolabore(f, folha)
                add(dia_util_anterior(date(sa, sm, 20)), f"INSS do pró-labore de {nome}", "Pela DCTFWeb. Vence no dia 20; sem expediente "
                    "bancário, no dia útil anterior.", inss["total"], "inss", LINK["simulador"], "encargos", m)
            if f["perfil"] == "presumido":
                if m < "2027-01":
                    r = est.receita(m)
                    add(dia_util_anterior(date(sa, sm, 25)), f"PIS e Cofins de {nome}", "DARF da empresa. Vence no dia 25; sem expediente "
                        "bancário, no dia útil anterior. Em 2027 dão lugar à CBS.", _c(0.0365 * r) if est.mes(m)["conhecido"] else None,
                        "darf", LINK["simulador"], "impostos", m)
                if mes in (3, 6, 9, 12):
                    # worked out over the quarter: the additional 10% only on the base above R$ 60 mil of the three months
                    p = presumido(sum(est.receita(custos.soma(m, -k)) for k in (2, 1, 0)), 0, meses=3)
                    valor = p["irpj"] + p["adicional"] + p["csll"] if est.mes(m)["conhecido"] else None
                    add(ultimo_dia_util(sa, sm), f"IRPJ e CSLL do {mes // 3}º trimestre", "Lucro Presumido: 32% da receita como base. Dá para "
                        "dividir em três quotas.", valor, "darf", LINK["simulador"], "impostos", m)
        if iss["modo"] == "fixo" and iss["periodo"] == "mes":
            add(proximo_dia_util(_dia_do_mes(ano, mes, iss["dia"])), f"ISS de {nome}", "Valor fixo da prefeitura. Confira o dia no "
                "carnê ou no site da prefeitura.", iss_mes(iss, 0), "iss", LINK["resumo"], "iss", m)
        if iss["modo"] == "percentual" and f["perfil"] != "simples":
            conhecido = est.mes(m)["conhecido"]
            add(proximo_dia_util(_dia_do_mes(sa, sm, iss["dia"])), f"ISS de {nome}", f"{_pct(iss['valor'])} sobre o que entrou. "
                "Confira o dia no site da prefeitura.", iss_mes(iss, est.receita(m)) if conhecido else None, "iss", LINK["resumo"], "iss", m)
        m = custos.soma(m, 1)
    for y in range(de.year, ate.year + 1):
        if iss["modo"] == "fixo" and iss["periodo"] == "ano":
            add(proximo_dia_util(_dia_do_mes(y, iss["mes"], iss["dia"])), f"ISS de {y}", "Valor fixo anual da prefeitura. Muitas "
                "prefeituras dividem em parcelas: confira no carnê.", float(iss["valor"]), "iss", LINK["resumo"], "iss")
        add(ultimo_dia_util(y, 5), f"Declaração do Imposto de Renda {y}", f"Ano-base {y - 1}. O prazo costuma terminar no último "
            "dia útil de maio: confira a data do ano, que a Receita divulga no começo de cada ano.", None, "irpf", LINK["entenda"])
        if not pf:
            add(ultimo_dia_util(y, 2), f"DMED {y}", f"Os recebimentos de {y - 1} de pessoas físicas, por CPF de quem pagou. Entrega "
                "da empresa e dos equiparados.", None, "dmed", LINK["contador"])
    grupo = "pf" if pf else f["perfil"]
    for d, titulo, detalhe, publico, aprox in REFORMA:
        if publico in ("todos", grupo):
            add(date.fromisoformat(d), titulo, detalhe, None, "reforma", LINK["entenda"], aproximada=aprox)
    out.sort(key=lambda x: (x["data"], ORDEM_TIPO.get(x["tipo"], 9)))
    return _marcar_lancados(out)


def _pendentes_mes(m: str) -> int:
    """Patients' payments in month m still without their Receita Saúde receipt."""
    return (db.value("SELECT COUNT(*) FROM charges WHERE substr(pago_em, 1, 7) = ? AND receita_em IS NULL AND cancelada_em IS NULL "
                     "AND convenio_id IS NULL", m)
            + db.value("SELECT COUNT(*) FROM lancamentos WHERE tipo = 'entrada' AND origem = 'paciente' AND patient_id IS NOT NULL "
                       "AND receita_em IS NULL AND substr(pago_em, 1, 7) = ? AND " + _DE_PESSOA.format(t=""), m))


def _pct(v: float, casas: int = 2) -> str:
    s = f"{v:.{casas}f}".rstrip("0").rstrip(".")
    return s.replace(".", ",") + "%"


def _brl(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", " ").replace(".", ",").replace(" ", ".")


# ------------------------------------------------------------------ warnings
IMPOSTO_MINIMO = 600_000
DIVIDENDOS_MES = 50_000
NANOEMPREENDEDOR = 40_500


def alertas(f: dict | None = None) -> list[dict]:
    """What deserves a look: the yearly minimum tax, dividends over R$ 50 mil, the Simples' limits, the
    nanoempreendedor reading, payments with no CPF for the receipt."""
    f = f or perfil()
    hoje = db.now().date()
    atual = custos.mes_de(hoje)
    out = []
    doze = sum(receitas_por_mes(custos.soma(atual, -11), atual).values())
    if doze > IMPOSTO_MINIMO:
        out.append({"nivel": "aviso", "titulo": "Receita acima de R$ 600 mil em 12 meses",
                    "texto": f"Nos últimos 12 meses entraram {_brl(doze)}. Desde 2026 há um imposto mínimo para quem recebe mais de "
                             "R$ 600 mil por ano. Vale conversar com o contador.", "link": LINK["entenda"]})
    if not e_pf(f):
        for r in db.rows("SELECT substr(COALESCE(pago_em, data), 1, 7) m, COALESCE(NULLIF(pagador_doc, ''), NULLIF(pagador, ''), '') quem, "
                         "SUM(valor) v FROM lancamentos WHERE tipo = 'saida' AND origem = 'retirada' AND COALESCE(pago_em, data) >= ? "
                         "GROUP BY m, quem HAVING SUM(valor) > ? ORDER BY m DESC", custos.soma(atual, -11) + "-01", DIVIDENDOS_MES):
            out.append({"nivel": "aviso", "titulo": f"Retiradas acima de R$ 50 mil em {_nome_mes(r['m'], atual)}",
                        "texto": f"Saíram {_brl(r['v'])} para a mesma pessoa no mês. Desde janeiro de 2026, dividendos acima de R$ 50 mil "
                                 "por mês da mesma empresa para a mesma pessoa têm retenção de 10%.", "link": "/financeiro?aba=fluxo"})
        if f["perfil"] == "simples":
            rbt = _rbt12(custos.soma(atual, 1))
            if rbt > TETO_SIMPLES:
                out.append({"nivel": "aviso", "titulo": "Receita acima do teto do Simples", "texto": f"Os últimos 12 meses somam {_brl(rbt)}, "
                            "acima de R$ 4,8 milhões. Fale com o contador sobre a saída do Simples.", "link": LINK["simulador"]})
            elif rbt > SUBLIMITE_SIMPLES:
                out.append({"nivel": "aviso", "titulo": "Perto do teto do Simples", "texto": f"Os últimos 12 meses somam {_brl(rbt)}. Acima de "
                            "R$ 3,6 milhões o ISS sai do DAS, e o teto é R$ 4,8 milhões.", "link": LINK["simulador"]})
            elif rbt > 0:
                s = simples(rbt, 0, float(f["folha_mensal"]) * 12)
                if s["anexo"] == "V":
                    out.append({"nivel": "info", "titulo": "Fator R abaixo de 28%", "texto": f"Com pró-labore e salários de "
                                f"{_brl(s['folha_28'])} por mês, a empresa chega aos 28% e passa para o Anexo III, a partir de 6%.",
                                "link": LINK["simulador"]})
    elif 0 < doze < NANOEMPREENDEDOR and _registros_desde() <= custos.soma(atual, -11):  # a year on record, not a new account
        out.append({"nivel": "info", "titulo": "Receita abaixo de R$ 40,5 mil em 12 meses",
                    "texto": "É o limite do nanoempreendedor. A leitura predominante é que psicólogo, com profissão regulamentada, não se "
                             "enquadra; há quem entenda que fica dispensado mesmo assim. Para planejar, trate-se como contribuinte de IBS e "
                             "CBS a partir de 2027.", "link": LINK["entenda"]})
    sem_cpf = db.value("SELECT COUNT(DISTINCT p.id) FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.pago_em IS NOT NULL "
                       "AND ch.receita_em IS NULL AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL AND p.cpf = '' AND p.responsavel_cpf = ''")
    if sem_cpf and e_pf(f):
        out.append({"nivel": "aviso", "titulo": f"{sem_cpf} {'paciente' if sem_cpf == 1 else 'pacientes'} sem CPF",
                    "texto": "O recibo do Receita Saúde precisa do CPF de quem pagou. Complete no cadastro.", "link": LINK["receita"]})
    return out


def _registros_desde() -> str:
    """The first month with money on record ("9999-99" when none): a year of totals only means something after a year."""
    datas = [d for d in (db.value("SELECT MIN(substr(pago_em, 1, 7)) FROM charges WHERE pago_em IS NOT NULL"),
                         db.value("SELECT MIN(substr(pago_em, 1, 7)) FROM lancamentos WHERE pago_em IS NOT NULL")) if d]
    return min(datas) if datas else "9999-99"


# ------------------------------------------------------------------ the month's summary
def resumo(mes: str | None = None) -> dict:
    """This month's taxes for the profile, the next dates and what deserves a look."""
    f = perfil()
    hoje = db.now().date()
    atual = custos.mes_de(hoje)
    m = mes if mes and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", mes) else atual
    d = mes_fiscal(m)
    recebido = _c(d["pf"] + d["pj"] + d["exterior"])
    itens: list[dict] = []
    extra: dict = {}
    ano = int(m[:4])
    if e_pf(f):
        cl = carne_leao(ano, f)["meses"][int(m[5:]) - 1]
        if cl["situacao"] != "futuro" and m >= CARNE_LEAO_DESDE:  # before it, another table: see the Carnê-Leão Web
            ded = "desconto simplificado" if cl["deducao"] == "simplificado" else "livro-caixa e INSS"
            itens.append({"chave": "carne_leao", "nome": "Carnê-Leão (DARF 0190)", "valor": cl["imposto"],
                          "detalhe": f"Base de {_brl(cl['base'])}, com {ded}" + (f", e redutor de {_brl(cl['redutor'])}" if cl["redutor"] else "")})
            extra["carne_leao"] = cl
        plano = inss_autonomo(f["inss"]["plano"], f["inss"]["base"], ano)
        if plano:
            itens.append({"chave": "inss", "nome": "INSS", "valor": plano,
                          "detalhe": "11% do salário mínimo" if f["inss"]["plano"] == "11" else f"20% sobre {_brl(_c(plano / 0.20))}"})
        iss = iss_mes(f["iss"], recebido)
        if f["iss"]["modo"] != "isento":
            itens.append({"chave": "iss", "nome": "ISS", "valor": iss, "detalhe": _iss_texto(f["iss"])})
        if f["perfil"] == "pf_2027" and m >= "2027-01":
            t = aliquota_reforma(CBS_REFERENCIA, int(m[:4]))
            itens.append({"chave": "cbs_ibs", "nome": "CBS e IBS", "valor": _c(recebido * t / 100 / (1 + t / 100)),
                          "detalhe": f"{_pct(t)} sobre o preço, antes de créditos"})
    elif f["perfil"] == "simples":
        s = simples(_rbt12(m), recebido, float(f["folha_mensal"]) * 12)
        extra["simples"] = s
        if m >= "2027-01" and not f["simples"]["dentro_das"]:
            fora = simples_fora_do_das(s, recebido, CBS_REFERENCIA, int(m[:4]))
            itens.append({"chave": "das", "nome": "DAS do Simples", "valor": fora["das"], "detalhe": f"Anexo {s['anexo']}, sem a parte que vira CBS"})
            itens.append({"chave": "cbs_ibs", "nome": "CBS e IBS fora do DAS", "valor": fora["cbs_ibs"], "detalhe": "Antes de créditos"})
        else:
            itens.append({"chave": "das", "nome": "DAS do Simples", "valor": s["das"],
                          "detalhe": f"Anexo {s['anexo']}, alíquota efetiva de {_pct(s['aliquota_efetiva'] * 100)}"})
    else:
        # the ISS as the profile says: a share of the revenue, a fixed amount (as in the calendar) or exempt
        percentual = f["iss"]["modo"] == "percentual"
        p = presumido(recebido, float(f["iss"]["valor"]) if percentual else 0.0, ano)
        if not percentual:
            p["iss"] = iss_mes(f["iss"], recebido)
        # the IRPJ's additional is worked out over the quarter, as the calendar does (above R$ 60 mil of the three months'
        # base): each month carries its share of it, by what came in, so the three months add up to the quarter's DARF
        inicio = custos.soma(m, -((int(m[5:]) - 1) % 3))  # the quarter's first month
        trimestre = [custos.soma(inicio, k) for k in range(3)]
        est = _Estimativas(f)
        receitas = [recebido if x == m else est.receita(x) for x in trimestre]
        soma = sum(receitas)
        p["adicional"] = _c(presumido(soma, 0, ano, meses=3)["adicional"] * recebido / soma) if soma > 0 else 0.0
        p["total"] = _c(sum(v for k, v in p.items() if k != "total"))
        extra["presumido"] = p
        itens.append({"chave": "irpj", "nome": "IRPJ e CSLL", "valor": _c(p["irpj"] + p["adicional"] + p["csll"]),
                      "detalhe": "Sobre 32% da receita. O adicional é do trimestre, dividido pelo que entrou em cada mês" if p["adicional"]
                      else "Sobre 32% da receita"})
        if p["cbs_ibs"]:
            itens.append({"chave": "cbs_ibs", "nome": "CBS e IBS", "valor": p["cbs_ibs"], "detalhe": "No lugar de PIS e Cofins, antes de créditos"})
        else:
            itens.append({"chave": "pis_cofins", "nome": "PIS e Cofins", "valor": _c(p["pis"] + p["cofins"]), "detalhe": "0,65% e 3% da receita"})
        if f["iss"]["modo"] != "isento":
            itens.append({"chave": "iss", "nome": "ISS", "valor": p["iss"], "detalhe": _iss_texto(f["iss"])})
    if not e_pf(f) and float(f["folha_mensal"] or 0) > 0:
        inss = _inss_prolabore(f, float(f["folha_mensal"]))
        itens.append({"chave": "inss", "nome": "INSS do pró-labore", "valor": inss["total"],
                      "detalhe": "11% do sócio" + (" e 20% da empresa" if inss["empresa"] else "")})
    total = _c(sum(i["valor"] for i in itens))
    if "carne_leao" in extra and m == atual:
        extra["darf_previsto"] = darf_previsto(f)
    proximas = vencimentos(hoje, hoje + timedelta(days=150))[:4]
    # the last 12 months, for the card on the CNPJ técnico: on which side of the nanoempreendedor's R$ 40,5 mil
    doze = _c(sum(receitas_por_mes(custos.soma(atual, -11), atual).values()))
    return {"mes": m, "atual": atual, "perfil": f, "perfil_nome": PERFIS[f["perfil"]], **d, "recebido": recebido, "itens": itens, "total": total,
            "proporcao": round(total / recebido, 4) if recebido else None, "proximas": proximas, "receita_12m": doze,
            "alertas": alertas(f), "receita_pendentes": _pendentes_contagem(), **extra}


def _iss_texto(iss: dict) -> str:
    if iss["modo"] == "fixo":
        return f"Fixo, {_brl(float(iss['valor']))} por {'ano' if iss['periodo'] == 'ano' else 'mês'}"
    if iss["modo"] == "percentual":
        return f"{_pct(float(iss['valor']))} sobre o que entrou"
    return "Isento"


def chave_tributo(categoria: str, competencia: str, data: str) -> str:
    """What ties a calendar date to the outgoing it put in the fluxo de caixa (lancamentos.tributo)."""
    return f"{categoria}:{competencia}:{data}"


# fluxo categories that name a single tax of one month: an outgoing of one of these typed by hand is the tax of the month
# it says (lancamentos.competencia) or, without one, the tax due on its very day ("Encargos" and "Outro imposto" could be
# anything, so only the calendar's own count there)
UM_SO = financeiro.COM_COMPETENCIA


def _marcar_lancados(itens: list[dict]) -> list[dict]:
    """Each due date says whether it is already in the fluxo de caixa (and paid), and with what value: the outgoing
    the calendar put there (proprio: launching again updates it), or one of the same single tax typed by hand for the
    same competence, or (without one) on the due day itself. Never by the month of its date alone: August's DARF paid
    late in October is not September's, which still falls due."""
    proprios: dict[str, dict] = {}
    manuais: dict[tuple, dict] = {}
    for r in db.rows("SELECT categoria, data, valor, pago_em, tributo, competencia FROM lancamentos WHERE tipo = 'saida' AND origem = 'imposto'"):
        if r["tributo"]:
            o = proprios.setdefault(r["tributo"], {"pago": False, "valor": 0.0})
        elif r["categoria"] in UM_SO:
            # (category, "YYYY-MM") when the month was said, else (category, "YYYY-MM-DD"): the two never collide
            o = manuais.setdefault((r["categoria"], r["competencia"] or r["data"][:10]), {"pago": False, "valor": 0.0})
        else:
            continue
        o["pago"] = o["pago"] or bool(r["pago_em"])
        o["valor"] += r["valor"]
    for i in itens:
        i["lancado"] = i["pago"] = i["proprio"] = False
        i["valor_lancado"] = None
        if not i.get("categoria"):
            continue
        cat = NO_FLUXO.get(i["categoria"], i["categoria"])
        o = proprios.get(chave_tributo(i["categoria"], i.get("competencia") or "", i["data"]))
        i["proprio"] = o is not None
        if not o and cat in UM_SO:
            o = (manuais.get((cat, i["competencia"])) if i.get("competencia") else None) or manuais.get((cat, i["data"]))
        if o:
            i["lancado"], i["pago"], i["valor_lancado"] = True, o["pago"], _c(o["valor"])
    return itens


# ------------------------------------------------------------------ simulator
def _media_recente() -> dict:
    atual = custos.atual()
    ds = [mes_fiscal(custos.soma(atual, -k)) for k in (1, 2, 3)]
    return {"faturamento": _c(sum(d["pf"] + d["pj"] + d["exterior"] for d in ds) / 3), "despesas": _c(sum(d["livro_caixa"] for d in ds) / 3)}


def simular(faturamento: float, despesas: float, folha: float, contador: float = 0.0, iss_pj: float = 2.0,
            cbs: float = CBS_REFERENCIA, f: dict | None = None) -> dict:
    """The same month under each regime, today and in 2027: the taxes, the effective rate and what is left
    (revenue - expenses - taxes - the company's accountant). Highlights the lowest cost of each year."""
    f = f or perfil()
    fat, desp, folha = max(0.0, faturamento), max(0.0, despesas), max(0.0, folha)
    t27 = aliquota_reforma(cbs, 2027)
    cbs_mes = _c(fat * t27 / 100 / (1 + t27 / 100))
    inss_pf = inss_autonomo(f["inss"]["plano"], f["inss"]["base"]) if fat > 0 else 0.0
    iss_pf = iss_mes(f["iss"], fat) if e_pf(f) else 0.0
    cl = carne_leao_mes(fat, desp, inss_pf, f["desconto"])
    regimes: list[dict] = []

    def reg(chave: str, nome: str, ano: int, itens: list[tuple[str, float]], pj: bool, nota: str = "") -> None:
        itens = [(n, _c(v)) for n, v in itens if v]
        imposto = _c(sum(v for _, v in itens))
        custo_contador = _c(contador) if pj else 0.0
        regimes.append({"chave": chave, "nome": nome, "ano": ano, "itens": [{"nome": n, "valor": v} for n, v in itens], "imposto": imposto,
                        "contador": custo_contador, "efetivo": round(imposto / fat, 4) if fat else 0.0,
                        "liquido": _c(fat - desp - imposto - custo_contador), "nota": nota})

    pf_itens = [("Carnê-Leão", cl["imposto"]), ("INSS", inss_pf), ("ISS", iss_pf)]
    reg("pf", "Pessoa física (CPF)", 2026, pf_itens, False)

    def pj_pessoal(fl: float, presumido_: bool) -> list[tuple[str, float]]:
        socio = 0.11 * min(fl, TETO_INSS) if fl > 0 else 0.0
        ir = irpf_mensal(fl, max(socio, DESCONTO_SIMPLIFICADO))["imposto"] if fl > 0 else 0.0
        out = [("INSS do sócio (11%)", socio), ("IR do pró-labore", ir)]
        if presumido_:
            out.append(("INSS da empresa (20%)", 0.20 * fl))
        return out

    s = simples(fat * 12, fat, folha * 12)
    nome_s = f"Simples Nacional, Anexo {s['anexo']}"
    reg("simples", nome_s, 2026, [(f"DAS ({_pct(s['aliquota_efetiva'] * 100)})", s["das"])] + pj_pessoal(folha, False), True,
        f"Fator R de {_pct(s['fator_r'] * 100, 1)}, com pró-labore de {_brl(folha)}.")
    s28 = None
    if s["anexo"] == "V" and fat > 0:
        folha28 = s["folha_28"]  # the pró-labore that reaches 28% of this revenue, to the cent
        s28 = simples(fat * 12, fat, folha28 * 12)
        reg("simples_28", "Simples Nacional, Anexo III", 2026,
            [(f"DAS ({_pct(s28['aliquota_efetiva'] * 100)})", s28["das"])] + pj_pessoal(folha28, False), True,
            f"Com pró-labore de {_brl(folha28)}, o Fator R chega a 28%: mais INSS e IR no pró-labore, menos DAS.")
    p26 = presumido(fat, iss_pj, 2026)
    reg("presumido", "Lucro Presumido", 2026, [("IRPJ", p26["irpj"] + p26["adicional"]), ("CSLL", p26["csll"]), ("PIS e Cofins", p26["pis"] + p26["cofins"]),
                                               ("ISS", p26["iss"])] + pj_pessoal(folha, True), True)
    reg("pf_2027", "Pessoa física contribuinte", 2027, pf_itens + [("CBS e IBS", cbs_mes)], False, "Mantendo os preços de hoje.")
    reg("simples_dentro", f"{nome_s}, dentro do DAS", 2027, [(f"DAS ({_pct(s['aliquota_efetiva'] * 100)})", s["das"])] + pj_pessoal(folha, False), True,
        "IBS e CBS dentro do DAS: a CBS ocupa a parte do PIS e da Cofins.")
    fora = simples_fora_do_das(s, fat, cbs)
    reg("simples_fora", f"{nome_s}, fora do DAS", 2027, [("DAS sem a parte da CBS", fora["das"]), ("CBS e IBS", fora["cbs_ibs"])] + pj_pessoal(folha, False),
        True, "IBS e CBS fora do DAS: só costuma compensar quando quem paga é empresa e aproveita o crédito.")
    if s28:
        folha28 = s["folha_28"]
        reg("simples_28_dentro", "Simples Nacional, Anexo III, dentro do DAS", 2027,
            [(f"DAS ({_pct(s28['aliquota_efetiva'] * 100)})", s28["das"])] + pj_pessoal(folha28, False), True,
            f"Com pró-labore de {_brl(folha28)}, o Fator R chega a 28%.")
    p27 = presumido(fat, iss_pj, 2027, cbs)
    reg("presumido_2027", "Lucro Presumido", 2027, [("IRPJ", p27["irpj"] + p27["adicional"]), ("CSLL", p27["csll"]), ("CBS e IBS", p27["cbs_ibs"]),
                                                    ("ISS", p27["iss"])] + pj_pessoal(folha, True), True, "CBS e IBS no lugar de PIS e Cofins.")
    menores = {}
    for ano in (2026, 2027):
        doano = [r for r in regimes if r["ano"] == ano]
        menor = min(doano, key=lambda r: (r["imposto"] + r["contador"], r["chave"]))
        menor["menor"] = True
        menores[ano] = menor["chave"]
    for r in regimes:
        r.setdefault("menor", False)
    return {"entrada": {"faturamento": _c(fat), "despesas": _c(desp), "folha": _c(folha), "contador": _c(contador), "iss": iss_pj, "cbs": cbs},
            "regimes": regimes, "menores": menores, "aliquota_2027": t27,
            "fator_r": {"fator_r": s["fator_r"], "anexo": s["anexo"], "folha_28": s["folha_28"], "aliquota_efetiva": s["aliquota_efetiva"]},
            "carne_leao": cl}


# ------------------------------------------------------------------ Receita Saúde: one receipt per payment
def _linha_receita_ch(r: dict) -> dict:
    pac_cpf = jornada.cpf_formatado(r["cpf"])
    resp_cpf = jornada.cpf_formatado(r["responsavel_cpf"])
    pagador = (r["responsavel_nome"] or "Responsável") if resp_cpf else r["nome"]
    return {"fonte": "cobranca", "id": r["id"], "valor": r["valor"], "descricao": r["descricao"], "pago_em": r["pago_em"], "receita_em": r["receita_em"],
            "patient_id": r["patient_id"], "nome": r["nome"], "cpf": pac_cpf, "responsavel_nome": r["responsavel_nome"], "responsavel_cpf": resp_cpf,
            "pagador_nome": pagador, "pagador_cpf": resp_cpf or pac_cpf, "beneficiario_nome": r["nome"], "beneficiario_cpf": pac_cpf,
            "outro_pagador": bool(resp_cpf), "falta_cpf": not (resp_cpf or pac_cpf)}


def _linha_receita_l(r: dict) -> dict:
    pac_cpf = jornada.cpf_formatado(r["cpf"])
    doc = jornada.cpf_formatado(r["pagador_doc"])
    resp_cpf = jornada.cpf_formatado(r["responsavel_cpf"])
    pag_cpf = doc or resp_cpf or pac_cpf
    pag_nome = r["pagador"] or ((r["responsavel_nome"] or "Responsável") if resp_cpf and not doc else r["nome"])
    return {"fonte": "lancamento", "id": r["id"], "valor": r["valor"], "descricao": r["descricao"], "pago_em": r["pago_em"], "receita_em": r["receita_em"],
            "patient_id": r["patient_id"], "nome": r["nome"], "cpf": pac_cpf, "responsavel_nome": r["responsavel_nome"], "responsavel_cpf": resp_cpf,
            "pagador_nome": pag_nome, "pagador_cpf": pag_cpf, "beneficiario_nome": r["nome"], "beneficiario_cpf": pac_cpf,
            "outro_pagador": pag_cpf != pac_cpf and bool(pag_cpf), "falta_cpf": not pag_cpf}


_DE_CH = "FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.pago_em IS NOT NULL AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL "
_DE_L = ("FROM lancamentos l JOIN patients p ON p.id = l.patient_id WHERE l.tipo = 'entrada' AND l.origem = 'paciente' "
         "AND l.pago_em IS NOT NULL AND " + _DE_PESSOA.format(t="l.") + " ")
_SEL_CH = "SELECT ch.id, ch.valor, ch.descricao, ch.pago_em, ch.receita_em, p.id patient_id, p.nome, p.cpf, p.responsavel_nome, p.responsavel_cpf " + _DE_CH
_SEL_L = ("SELECT l.id, l.valor, l.descricao, l.pago_em, l.receita_em, l.pagador, l.pagador_doc, p.id patient_id, p.nome, p.cpf, p.responsavel_nome, "
          "p.responsavel_cpf " + _DE_L)


def receita_linhas(mes: str | None = None, pendentes: bool = False) -> list[dict]:
    """Patients' payments that need a Receita Saúde receipt: a month's, or every one still without it."""
    filtro_ch, filtro_l, args = "", "", []
    if mes:
        filtro_ch, filtro_l, args = "AND substr(ch.pago_em, 1, 7) = ? ", "AND substr(l.pago_em, 1, 7) = ? ", [mes]
    if pendentes:
        filtro_ch += "AND ch.receita_em IS NULL "
        filtro_l += "AND l.receita_em IS NULL "
    linhas = [_linha_receita_ch(r) for r in db.rows(_SEL_CH + filtro_ch + "ORDER BY ch.pago_em, ch.id", *args)]
    linhas += [_linha_receita_l(r) for r in db.rows(_SEL_L + filtro_l + "ORDER BY l.pago_em, l.id", *args)]
    return sorted(linhas, key=lambda x: (x["pago_em"], x["fonte"], x["id"]))


def _pendentes_contagem(antes: str = "") -> int:
    """The payments still without a Receita Saúde receipt (the rows receita_linhas(pendentes=True) would build), counted;
    `antes`: only those paid before that day or month ("2026-10")."""
    ate, args = ("AND pago_em < ? ", [antes]) if antes else ("", [])
    return (db.value("SELECT COUNT(*) FROM charges WHERE pago_em IS NOT NULL AND receita_em IS NULL AND cancelada_em IS NULL AND convenio_id IS NULL "
                     + ate, *args)
            + db.value("SELECT COUNT(*) FROM lancamentos WHERE tipo = 'entrada' AND origem = 'paciente' AND patient_id IS NOT NULL "
                       "AND pago_em IS NOT NULL AND receita_em IS NULL AND " + _DE_PESSOA.format(t="") + " " + ate, *args))


# ------------------------------------------------------------------ CSV for the accountant
def _celula(v) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "sim" if v else "não"
    if isinstance(v, (int, float)):
        return f"{v:.2f}".replace(".", ",")
    s = str(v)
    # a name typed as =SOMA(...) must stay text in the spreadsheet
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


def _data_br(s: str | None) -> str:
    return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if s and len(s) >= 10 else ""


def _csv(nome: str, cabecalho: list[str], linhas: list[list]) -> Response:
    """A CSV the way Brazilian spreadsheets open it: semicolons, decimal comma, UTF-8 with BOM."""
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow(cabecalho)
    w.writerows([[_celula(v) for v in linha] for linha in linhas])
    return Response("﻿" + buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{nome}"', "Cache-Control": "no-store"})


def _periodo(de: str | None, ate: str | None) -> tuple[str, str]:
    hoje = db.now().date()
    try:
        a = date.fromisoformat(de) if de else date(hoje.year, 1, 1)
        b = date.fromisoformat(ate) if ate else hoje
    except ValueError:
        raise HTTPException(422, "Use datas no formato AAAA-MM-DD.") from None
    if b < a:
        raise HTTPException(422, "A data final vem antes da inicial.")
    if (b - a).days > 3 * 366:
        raise HTTPException(422, "Escolha um período de até três anos.")
    return a.isoformat(), b.isoformat()


def _recebimentos(de: str, ate: str) -> list[dict]:
    out = []
    for r in db.rows("SELECT ch.*, p.nome, p.cpf, p.responsavel_nome, p.responsavel_cpf, cv.nome convenio_nome, cv.cnpj convenio_cnpj "
                     "FROM charges ch JOIN patients p ON p.id = ch.patient_id LEFT JOIN convenios cv ON cv.id = ch.convenio_id "
                     "WHERE ch.cancelada_em IS NULL AND substr(ch.pago_em, 1, 10) BETWEEN ? AND ? ORDER BY ch.pago_em, ch.id", de, ate):
        if r["convenio_id"]:
            pagador, doc, tipo, retido = r["convenio_nome"] or "Convênio", cnpj_formatado(r["convenio_cnpj"]), "PJ", r["retido"] or 0.0
        else:
            resp = jornada.cpf_formatado(r["responsavel_cpf"])
            pagador = (r["responsavel_nome"] or "Responsável") if resp else r["nome"]
            doc, tipo, retido = resp or jornada.cpf_formatado(r["cpf"]), "PF", 0.0
        out.append({"data": r["pago_em"][:10], "descricao": r["descricao"], "paciente": r["nome"], "pagador": pagador, "doc": doc, "tipo": tipo,
                    "valor": r["valor"], "glosa": r["glosa"] or 0.0, "retido": _c(retido), "forma": r["forma"] or "", "recibo": (r["receita_em"] or "")[:10],
                    "origem": "Sessão"})
    for l in db.rows("SELECT l.*, p.nome FROM lancamentos l LEFT JOIN patients p ON p.id = l.patient_id WHERE l.tipo = 'entrada' "
                     "AND substr(l.pago_em, 1, 10) BETWEEN ? AND ? ORDER BY l.pago_em, l.id", de, ate):
        d = _doc(l["pagador_doc"])
        tipo = "Exterior" if l["categoria"] == "exterior" else "PJ" if _de_empresa(l) else "PF"  # as mes_fiscal sorts them
        out.append({"data": l["pago_em"][:10], "descricao": l["descricao"], "paciente": l["nome"] or "", "pagador": l["pagador"] or l["nome"] or "",
                    "doc": cnpj_formatado(d) if len(d) == 14 else jornada.cpf_formatado(d), "tipo": tipo, "valor": l["valor"], "glosa": 0.0,
                    "retido": l["retido"] or 0.0, "forma": "", "recibo": (l["receita_em"] or "")[:10], "origem": "Lançamento"})
    return sorted(out, key=lambda x: x["data"])


def _despesas(de: str, ate: str) -> list[dict]:
    out = [{"data": d["data"], "pago_em": (d["paga_em"] or "")[:10], "descricao": d["descricao"], "categoria": custos.NOMES.get(d["categoria"], d["categoria"]),
            "valor": d["valor"], "dedutivel": bool(d["dedutivel"]), "comprovante": bool(d["comprovante"]), "origem": "Custos"}
           for d in db.rows("SELECT * FROM despesas WHERE pulada = 0 AND paga_em IS NOT NULL AND substr(paga_em, 1, 10) BETWEEN ? AND ? "
                            "ORDER BY paga_em, id", de, ate)]
    m = de[:7]
    while m <= ate[:7]:
        for c in custos.calculados(m):
            out.append({"data": f"{m}-01", "pago_em": "", "descricao": f"{c['descricao']} ({c['base']})", "categoria": c["nome_categoria"],
                        "valor": c["valor"], "dedutivel": c["dedutivel"], "comprovante": False, "origem": "Calculado no mês"})
        m = custos.soma(m, 1)
    for l in db.rows("SELECT * FROM lancamentos WHERE tipo = 'saida' AND origem NOT IN ('imposto', 'retirada') AND pago_em IS NOT NULL "
                     "AND substr(pago_em, 1, 10) BETWEEN ? AND ? ORDER BY pago_em, id", de, ate):
        out.append({"data": l["data"], "pago_em": l["pago_em"][:10], "descricao": l["descricao"], "categoria": financeiro.nome_categoria(l["tipo"], l["origem"], l["categoria"]),
                    "valor": l["valor"], "dedutivel": bool(l["dedutivel"]), "comprovante": bool(l["comprovante"]), "origem": "Fluxo de caixa"})
    return sorted(out, key=lambda x: (x["pago_em"] or x["data"]))


def _recibos(de: str, ate: str) -> list[dict]:
    return [x for x in receita_linhas() if x["receita_em"] and de <= x["pago_em"][:10] <= ate]


def _dmed(ano: int) -> list[dict]:
    """The year's payments from people, by who paid and who was seen: what the DMED asks for each responsible."""
    grupos: dict[tuple, dict] = {}
    nasc = {r["id"]: r["nascimento"] for r in db.rows("SELECT id, nascimento FROM patients")}
    for x in receita_linhas():
        if x["pago_em"][:4] != str(ano):
            continue
        k = (x["pagador_cpf"] or f"sem-{x['pagador_nome']}", x["beneficiario_cpf"] if x["outro_pagador"] else "", x["patient_id"])
        g = grupos.setdefault(k, {"responsavel_cpf": x["pagador_cpf"], "responsavel_nome": x["pagador_nome"],
                                  "beneficiario_cpf": x["beneficiario_cpf"] if x["outro_pagador"] else "",
                                  "beneficiario_nome": x["beneficiario_nome"] if x["outro_pagador"] else "",
                                  "beneficiario_nascimento": (nasc.get(x["patient_id"]) or "") if x["outro_pagador"] else "",
                                  "valor": 0.0, "pagamentos": 0, "patient_id": x["patient_id"], "falta_cpf": x["falta_cpf"]})
        g["valor"] += x["valor"]
        g["pagamentos"] += 1
    return sorted(({**g, "valor": _c(g["valor"])} for g in grupos.values()), key=lambda g: (g["responsavel_nome"].lower(), g["beneficiario_nome"].lower()))


# ------------------------------------------------------------------ the consultório's checklist (CFP and LGPD)
def regulatorio() -> dict:
    hoje = db.now().date()
    p = db.row("SELECT contrato_texto, contrato_em FROM profile WHERE id = 1") or {}
    contrato_em = p.get("contrato_em")
    ativos = db.rows("SELECT id, nome, contrato_aceito_em, cpf, responsavel_cpf, tipo FROM patients WHERE status = 'ativo' ORDER BY nome")
    sem_contrato = [a for a in ativos if not a["contrato_aceito_em"] or (contrato_em and a["contrato_aceito_em"] < contrato_em)]
    sem_cpf = [a for a in ativos if a["tipo"] != "convenio" and not a["cpf"] and not a["responsavel_cpf"]]
    sem_nota = db.rows("SELECT a.id, a.inicio, p.id patient_id, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                       "WHERE a.status = 'realizada' AND a.inicio >= ? AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.appointment_id = a.id) "
                       "ORDER BY a.inicio DESC", (hoje - timedelta(days=30)).isoformat())
    pessoas = lambda xs: [{"id": x["id"], "nome": x["nome"]} for x in xs[:6]]  # noqa: E731
    itens = [
        {"chave": "dois_fatores", "ok": envio.dois_fatores(), "titulo": "Verificação em duas etapas",
         "texto": "Ao entrar de um aparelho novo, um código chega no seu e-mail e no celular." if envio.dois_fatores()
         else "Desligada neste servidor. Na versão publicada ela fica sempre ligada.", "link": None},
        {"chave": "contrato", "ok": True, "titulo": "Contrato do atendimento online",
         "texto": (f"Seu texto, de {_data_br(contrato_em)}." if (p.get("contrato_texto") or "").strip() and contrato_em
                   else "Vale o texto padrão do Navid. Confira se ele diz o que você combina com os pacientes."),
         "link": "/configuracoes?aba=contrato"},
        {"chave": "aceites", "ok": not sem_contrato, "titulo": "Pacientes com o contrato aceito",
         "texto": (f"Todos os {len(ativos)} pacientes ativos aceitaram a versão atual." if not sem_contrato and ativos else
                   "Nenhum paciente ativo ainda." if not ativos else
                   f"{len(sem_contrato)} de {len(ativos)} ainda não aceitaram a versão atual. Eles aceitam pelo celular antes da próxima sessão."),
         "pessoas": pessoas(sem_contrato), "link": "/pacientes"},
        {"chave": "prontuario", "ok": not sem_nota, "titulo": "Prontuário em dia",
         "texto": ("Todas as sessões dos últimos 30 dias têm evolução." if not sem_nota else
                   f"{len(sem_nota)} {'sessão' if len(sem_nota) == 1 else 'sessões'} dos últimos 30 dias sem evolução."),
         "pessoas": [{"id": x["patient_id"], "nome": x["nome"]} for x in list({x["patient_id"]: x for x in sem_nota}.values())[:6]], "link": "/pacientes"},
        {"chave": "cpf", "ok": not sem_cpf, "titulo": "CPF para o Receita Saúde",
         "texto": "Todos os pacientes particulares ativos têm CPF." if not sem_cpf else
                  f"{len(sem_cpf)} {'paciente particular sem CPF' if len(sem_cpf) == 1 else 'pacientes particulares sem CPF'}, nem do responsável.",
         "pessoas": pessoas(sem_cpf), "link": "/pacientes"},
        {"chave": "transcricao", "ok": True, "titulo": "Transcrições criptografadas",
         "texto": "O texto das sessões é cifrado (AES-256) antes de ser guardado e se apaga no prazo que você escolher.",
         "link": "/configuracoes?aba=transcricao"},
        {"chave": "registro", "ok": True, "titulo": "Registro de atividade",
         "texto": "O que acontece na clínica fica registrado, com dia e hora.", "link": "/automacoes?aba=registro"},
    ]
    return {"itens": itens, "pendentes": len([i for i in itens if not i["ok"]])}


# ------------------------------------------------------------------ Receita Saúde: the month's file for the Carnê-Leão Web
# Many receipts at once: Carnê-Leão Web, Escrituração, Importar Escrituração. The layout is the Receita Federal's own
# (manual do Receita Saúde 2.1, question 24; the "Formato do arquivo de Escrituração" page of the Carnê-Leão manual;
# the model file in escrituracao-carne-leao.zip, October 2025): one line per receipt, 16 fields separated by
# semicolons, no header, up to 1,000 lines, every payment in the same year. The model files are ISO-8859-1 with CRLF
# between lines and none after the last, so this one is too. The Carnê-Leão adds every line it is given (the same file
# twice issues every receipt twice): only payments not marked as issued go in.
LOTE_MAX = 1000
LOTE_RENDIMENTO = "R01.001.001"     # income from self-employed work: fixed for receipts
LOTE_OCUPACAO = "255"               # psicólogo, in the Carnê-Leão's table of occupations
_SO_LATIN1 = str.maketrans({"\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2026": "..."})


def _so_digitos(s) -> str:
    return re.sub(r"\D", "", str(s or ""))


def _latin1(s: str) -> str:
    """Only what ISO-8859-1 prints: "ã" stays, a curly quote turns straight, an emoji or a line break goes."""
    out = []
    for ch in re.sub(r"\s+", " ", str(s or "")).translate(_SO_LATIN1):
        o = ord(ch)
        if 32 <= o < 127 or 160 <= o < 256:
            out.append(ch)
        else:
            out.append("".join(b for b in unicodedata.normalize("NFKD", ch) if 32 <= ord(b) < 127))
    return "".join(out)


def _lote_descricao(x: dict, sessoes: dict[int, str]) -> str:
    """What the receipt says was paid for: the session and its day, as in the Receita's own example, or the payment's
    description. At most 255 characters, and never a semicolon (it would move every field after it)."""
    dia = sessoes.get(x["id"]) if x["fonte"] == "cobranca" else None
    texto = f"Sessão de psicoterapia de {_data_br(dia)}" if dia else \
        re.sub(r"^sess[aã]o\b", "Sessão de psicoterapia", (x["descricao"] or "").strip(), flags=re.I) or "Atendimento psicológico"
    return re.sub(r" {2,}", " ", _latin1(texto).replace(";", ",")).strip()[:255]


def _lote(mes: str) -> tuple[dict, str]:
    """Month m's file: the payments in it, those that can't go yet with how to fix each, and a key of the file's
    content, so the screen downloads exactly what it showed and marks afterwards exactly what was downloaded."""
    f = perfil()
    cpf_prof, registro = _so_digitos(f.get("cpf")), f.get("registro") or ""
    sessoes = {r["id"]: r["inicio"][:10] for r in db.rows(
        "SELECT ch.id, a.inicio FROM charges ch JOIN appointments a ON a.id = ch.appointment_id WHERE substr(ch.pago_em, 1, 7) = ?", mes)}
    itens, fora, linhas = [], [], []
    for x in receita_linhas(mes, pendentes=True):
        pag, ben = _so_digitos(x["pagador_cpf"]), _so_digitos(x["beneficiario_cpf"])
        cadastro = f"/pacientes/{x['patient_id']}?aba=cadastro"
        do_paciente = pag in (_so_digitos(x["cpf"]), _so_digitos(x["responsavel_cpf"]))
        item = {"fonte": x["fonte"], "id": x["id"], "patient_id": x["patient_id"], "nome": x["beneficiario_nome"],
                "pagador_nome": x["pagador_nome"], "valor": x["valor"], "pago_em": x["pago_em"]}
        if not pag:
            erro = ("Falta o CPF de quem pagou.", "No cadastro, preencha o CPF do paciente ou, se outra pessoa paga, o nome e o CPF do responsável.", cadastro)
        elif not jornada.cpf_valido(pag):
            erro = ("O CPF de quem pagou não confere.", "Confira os números." if do_paciente else "Confira o CPF de quem pagou no lançamento do fluxo de caixa.",
                    cadastro if do_paciente else "/financeiro?aba=fluxo")
        elif not ben:
            erro = ("Falta o CPF de quem foi atendido.", "A Receita pede o CPF do paciente mesmo quando outra pessoa paga. Preencha no cadastro dele.", cadastro)
        elif not jornada.cpf_valido(ben):
            erro = ("O CPF de quem foi atendido não confere.", "Confira os números no cadastro do paciente.", cadastro)
        elif _c(x["valor"]) <= 0:
            erro = ("Pagamento sem valor.", "O recibo precisa de um valor maior que zero. Confira a cobrança.", "/financeiro?aba=cobranca")
        elif len(itens) >= LOTE_MAX:
            erro = ("Passou de 1.000 linhas, o limite de um arquivo.", "Importe este arquivo, marque como emitidos e baixe de novo: os que faltam vêm no próximo.", "")
        else:
            erro = None
        if erro:
            fora.append({**item, "motivo": erro[0], "como": erro[1], "link": erro[2]})
            continue
        itens.append(item)
        linhas.append(";".join([_data_br(x["pago_em"]), LOTE_RENDIMENTO, LOTE_OCUPACAO, f"{_c(x['valor']):.2f}".replace(".", ","), "",
                                _lote_descricao(x, sessoes), "PF", pag, ben, "", "", "", "", "S", cpf_prof, registro]))
    conteudo = "\r\n".join(linhas)
    chave = hashlib.sha256(conteudo.encode("latin-1")).hexdigest()[:16] if linhas else ""
    return ({"mes": mes, "itens": itens, "fora": fora, "total": _c(sum(i["valor"] for i in itens)), "cpf": cpf_prof, "registro": registro,
             "chave": chave, "limite": LOTE_MAX}, conteudo)


# ------------------------------------------------------------------ routes
def _mes_param(mes: str | None) -> str | None:
    if mes is None or mes == "":
        return None
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", mes):
        raise HTTPException(422, "Mês inválido. Use o formato AAAA-MM.")
    return mes


def _ano_param(ano: int | None) -> int:
    hoje = db.now().date()
    a = ano or hoje.year
    if not 2000 <= a <= hoje.year + 1:
        raise HTTPException(422, "Ano fora do intervalo.")
    return a


def _ano_carne_leao(ano: int | None) -> int:
    """The Carnê-Leão here follows the 2026 rules (the table and the Lei 15.270 reduction): no year before it."""
    a = _ano_param(ano)
    if a < 2026:
        raise HTTPException(422, "As contas do Carnê-Leão aqui seguem as regras de 2026. Para anos anteriores, confira no Carnê-Leão Web.")
    return a


@router.get("/tributos/perfil")
def ver_perfil():
    f = perfil()
    return {"perfil": f, "perfis": PERFIS, "cnpj_formatado": cnpj_formatado(f["cnpj"]), "salario_minimo": SALARIO_MINIMO,
            "teto_inss": TETO_INSS, "desconto_simplificado": DESCONTO_SIMPLIFICADO, "revisado_em": REVISADO_EM,
            "valor_sessao": db.value("SELECT valor_sessao FROM profile WHERE id = 1") or 0}


@router.put("/tributos/perfil")
def salvar_perfil(body: dict = Body(...)):
    f = valida_perfil(body)
    with db.tx() as c:
        c.execute("UPDATE profile SET fiscal = ? WHERE id = 1", (json.dumps(f, ensure_ascii=False),))
        log(c, "psi", (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo",
            f"Atualizou o perfil fiscal: {PERFIS[f['perfil']].lower()}.")
    return ver_perfil()


@router.get("/tributos/resumo")
def ver_resumo(mes: str | None = None):
    return resumo(_mes_param(mes))


@router.get("/tributos/carne-leao")
def ver_carne_leao(ano: int | None = None):
    r = carne_leao(_ano_carne_leao(ano))
    _com_previsto(r["meses"])
    return r


@router.get("/tributos/livro-caixa")
def ver_livro_caixa(mes: str):
    """One month in detail: the payments from people and from companies, and the deductible expenses."""
    m = _mes_param(mes) or custos.atual()
    if m < CARNE_LEAO_DESDE:
        raise HTTPException(422, "Antes de maio de 2025 a tabela do Carnê-Leão era outra. Confira esse mês no Carnê-Leão Web.")
    ultimo = f"{m}-{calendar.monthrange(int(m[:4]), int(m[5:]))[1]:02d}"
    rec = _recebimentos(f"{m}-01", ultimo)
    fora = ", ".join(f"'{k}'" for k in LC_FORA)
    desp = [{**d, "nome_categoria": custos.NOMES.get(d["categoria"], d["categoria"]), "fonte": "custos"}
            for d in db.rows(f"SELECT id, descricao, categoria, valor, data, paga_em, comprovante FROM despesas WHERE pulada = 0 AND dedutivel = 1 "
                             f"AND substr(paga_em, 1, 7) = ? AND categoria NOT IN ({fora}) ORDER BY paga_em, id", m)]
    desp += [{**d, "paga_em": d["pago_em"], "nome_categoria": financeiro.nome_categoria("saida", d["origem"], d["categoria"]), "fonte": "fluxo"}
             for d in db.rows(f"SELECT id, descricao, origem, categoria, valor, data, pago_em, comprovante FROM lancamentos WHERE tipo = 'saida' AND dedutivel = 1 "
                              f"AND substr(pago_em, 1, 7) = ? AND categoria NOT IN ({fora}) ORDER BY pago_em, id", m)]
    calc = [c for c in custos.calculados(m) if c["dedutivel"] and c["categoria"] not in LC_FORA]
    cl = _com_previsto([carne_leao(int(m[:4]))["meses"][int(m[5:]) - 1]])[0]
    return {"mes": m, "carne_leao": cl, "recebimentos": rec, "despesas": desp, "calculados": calc}


@router.get("/tributos/carne-leao.csv")
def carne_leao_csv(ano: int | None = None):
    a = _ano_carne_leao(ano)
    cl = carne_leao(a)
    sit = {"pago": "Pago", "a_pagar": "A pagar", "vencido": "Vencido", "acumula": "Abaixo de R$ 10, acumula", "sem_imposto": "Sem imposto",
           "em_andamento": "Mês em andamento", "futuro": ""}
    linhas = [[MESES[int(x["mes"][5:]) - 1], x.get("pf"), x.get("exterior"), x.get("pj"), x.get("retido"), x.get("livro_caixa"), x.get("inss"),
               ("Simplificado" if x.get("deducao") == "simplificado" else "Livro-caixa e INSS") if "deducao" in x else "", x.get("deducoes"),
               x.get("base"), x.get("imposto_tabela"), x.get("redutor"), x.get("imposto"), x.get("darf"), _data_br(x["vencimento"]), sit[x["situacao"]]]
              for x in cl["meses"]]
    return _csv(f"navid-carne-leao-{a}.csv", ["Mês", "Recebido de pessoas físicas", "Do exterior", "Recebido de empresas e convênios", "Retido na fonte",
                                             "Livro-caixa", "INSS", "Dedução usada", "Valor deduzido", "Base de cálculo", "Imposto pela tabela",
                                             "Redutor (Lei 15.270/2025)", "Imposto devido", "DARF 0190", "Vencimento", "Situação"], linhas)


@router.get("/tributos/simulador")
def ver_simulador(faturamento: float | None = None, despesas: float | None = None, folha: float | None = None, contador: float = 0,
                  iss: float | None = None, cbs: float = CBS_REFERENCIA, preco: float | None = None):
    f = perfil()
    media = _media_recente()
    padrao = {"faturamento": media["faturamento"], "despesas": media["despesas"],
              "folha": float(f["folha_mensal"]) if float(f["folha_mensal"] or 0) > 0 else SALARIO_MINIMO, "iss": _iss_pj(f), "cbs": CBS_REFERENCIA,
              "preco": float(db.value("SELECT valor_sessao FROM profile WHERE id = 1") or 0)}
    def chk(v, nome, lo, hi, p):
        return p if v is None else _num(v, nome, lo, hi)
    fat = chk(faturamento, "O faturamento", 0, 10_000_000, padrao["faturamento"])
    desp = chk(despesas, "As despesas", 0, 10_000_000, padrao["despesas"])
    fl = chk(folha, "O pró-labore", 0, 10_000_000, padrao["folha"])
    ctd = chk(contador, "O contador", 0, 1_000_000, 0)
    iss_pj = chk(iss, "O ISS", 0, 5, padrao["iss"])
    cbs_ref = chk(cbs, "A CBS de referência", 0, 30, CBS_REFERENCIA)
    pr = chk(preco, "O preço da sessão", 0, 100_000, padrao["preco"])
    out = simular(fat, desp, fl, ctd, iss_pj, cbs_ref, f)
    out["padrao"] = padrao
    out["preco"] = cbs_no_preco(pr, out["aliquota_2027"])
    out["perfil"] = f
    if not e_pf(f):
        atual = custos.atual()
        d = mes_fiscal(atual)
        recebido = d["pf"] + d["pj"] + d["exterior"]
        rbt12, n = _rbt12_meses(atual)
        out["empresa"] = {**simples(rbt12, recebido, float(f["folha_mensal"]) * 12), "mes": atual, "recebido_mes": _c(recebido), "rbt12_meses": n}
    return out


@router.get("/tributos/calendario")
def ver_calendario(de: str | None = None, ate: str | None = None):
    hoje = db.now().date()
    try:
        a = date.fromisoformat(de) if de else hoje
        b = date.fromisoformat(ate) if ate else hoje + timedelta(days=365)
    except ValueError:
        raise HTTPException(422, "Use datas no formato AAAA-MM-DD.") from None
    if b < a or (b - a).days > 3 * 366:
        raise HTTPException(422, "Escolha um período de até três anos.")
    return {"de": a.isoformat(), "ate": b.isoformat(), "hoje": hoje.isoformat(), "itens": vencimentos(a, b)}


CATEGORIAS_IMPOSTO = {"carne_leao", "inss", "iss", "simples", "encargos", "impostos"}
# the fluxo de caixa names a few of these its own way (financeiro.SAIDAS["imposto"])
NO_FLUXO = {"simples": "das", "impostos": "outro"}


@router.post("/tributos/lancar")
def lancar(body: dict = Body(...)):
    """A tax from the calendar into the fluxo de caixa, as an expected outgoing (paid there when it is paid). One per
    tax, competence and due date (lancamentos.tributo): launching again changes the value of the one the calendar put
    there. An outgoing typed by hand is never touched, even with the same category and day."""
    try:
        d = date.fromisoformat(str(body.get("data") or ""))
    except ValueError:
        raise HTTPException(422, "Data inválida.") from None
    original = str(body.get("categoria") or "")
    if original not in CATEGORIAS_IMPOSTO:
        raise HTTPException(422, "Esse imposto não vai para o fluxo de caixa.")
    competencia = str(body.get("competencia") or "")
    if competencia and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", competencia):
        raise HTTPException(422, "Mês de competência inválido.")
    categoria = NO_FLUXO.get(original, original)
    chave = chave_tributo(original, competencia, d.isoformat())
    titulo = re.sub(r"\s+", " ", str(body.get("titulo") or "")).strip()[:120]
    if not titulo:
        raise HTTPException(422, "Escreva o que é o imposto.")
    valor = _num(body.get("valor"), "O valor", 0.01, 10_000_000)
    agora = iso(db.now())
    with db.tx() as c:
        ja = c.execute("SELECT id, pago_em FROM lancamentos WHERE tipo = 'saida' AND origem = 'imposto' AND tributo = ?", (chave,)).fetchone()
        if ja and ja["pago_em"]:
            raise HTTPException(409, "Esse imposto já foi pago no fluxo de caixa.")
        if ja:
            c.execute("UPDATE lancamentos SET valor = ?, descricao = ? WHERE id = ?", (valor, titulo, ja["id"]))
            lid = ja["id"]
        else:
            lid = c.execute("INSERT INTO lancamentos (tipo, origem, categoria, descricao, valor, data, tributo, criado_em) "
                            "VALUES ('saida', 'imposto', ?, ?, ?, ?, ?, ?)", (categoria, titulo, valor, d.isoformat(), chave, agora)).lastrowid
        log(c, "psi", (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo",
            f"Lançou no fluxo de caixa: {titulo}, {_brl(valor)} para {_data_br(d.isoformat())}.")
    return {"ok": True, "id": lid}


@router.get("/tributos/contador")
def ver_contador(de: str | None = None, ate: str | None = None):
    a, b = _periodo(de, ate)
    rec, desp = _recebimentos(a, b), _despesas(a, b)
    lanc = db.value("SELECT COUNT(*) FROM lancamentos WHERE substr(COALESCE(pago_em, data), 1, 10) BETWEEN ? AND ?", a, b)
    return {"de": a, "ate": b,
            "recebimentos": {"n": len(rec), "total": _c(sum(r["valor"] - r["glosa"] for r in rec)),
                             "pf": _c(sum(r["valor"] for r in rec if r["tipo"] == "PF")), "pj": _c(sum(r["valor"] - r["glosa"] for r in rec if r["tipo"] == "PJ")),
                             "sem_doc": len([r for r in rec if not r["doc"]])},
            "despesas": {"n": len(desp), "total": _c(sum(d["valor"] for d in desp)), "dedutivel": _c(sum(d["valor"] for d in desp if d["dedutivel"]))},
            "lancamentos": {"n": lanc}, "recibos": {"n": len(_recibos(a, b))}}


@router.get("/tributos/exportar.csv")
def exportar(de: str | None = None, ate: str | None = None, tipo: str = "recebimentos"):
    a, b = _periodo(de, ate)
    sufixo = f"{a}-a-{b}.csv"
    if tipo == "recebimentos":
        rows = _recebimentos(a, b)
        return _csv(f"navid-recebimentos-{sufixo}", ["Data do pagamento", "Descrição", "Paciente", "Quem pagou", "CPF ou CNPJ de quem pagou",
                                                     "Pessoa física ou jurídica", "Valor", "Glosa", "Retido na fonte", "Forma", "Recibo Receita Saúde em", "Origem"],
                    [[_data_br(r["data"]), r["descricao"], r["paciente"], r["pagador"], r["doc"], r["tipo"], r["valor"], r["glosa"], r["retido"], r["forma"],
                      _data_br(r["recibo"]), r["origem"]] for r in rows])
    if tipo == "despesas":
        rows = _despesas(a, b)
        return _csv(f"navid-despesas-{sufixo}", ["Data", "Pago em", "Descrição", "Categoria", "Valor", "Dedutível no livro-caixa", "Tem comprovante", "Origem"],
                    [[_data_br(r["data"]), _data_br(r["pago_em"]), r["descricao"], r["categoria"], r["valor"], r["dedutivel"], r["comprovante"], r["origem"]]
                     for r in rows])
    if tipo == "lancamentos":
        rows = db.rows("SELECT l.*, p.nome paciente, cv.nome convenio FROM lancamentos l LEFT JOIN patients p ON p.id = l.patient_id "
                       "LEFT JOIN convenios cv ON cv.id = l.convenio_id WHERE substr(COALESCE(l.pago_em, l.data), 1, 10) BETWEEN ? AND ? "
                       "ORDER BY COALESCE(l.pago_em, l.data), l.id", a, b)
        def doc(s):
            d = _doc(s)
            return cnpj_formatado(d) if len(d) == 14 else jornada.cpf_formatado(d)
        return _csv(f"navid-lancamentos-{sufixo}", ["Data", "Pago em", "Entrada ou saída", "Origem", "Categoria", "Descrição", "Valor", "Paciente", "Convênio",
                                                    "Pagador", "CPF ou CNPJ", "Retido na fonte", "Dedutível", "Observação"],
                    [[_data_br(r["data"]), _data_br(r["pago_em"]), "Entrada" if r["tipo"] == "entrada" else "Saída", financeiro.ORIGENS.get(r["origem"], r["origem"]),
                      financeiro.nome_categoria(r["tipo"], r["origem"], r["categoria"]), r["descricao"], r["valor"], r["paciente"] or "", r["convenio"] or "", r["pagador"],
                      doc(r["pagador_doc"]), r["retido"], bool(r["dedutivel"]), r["observacao"]] for r in rows])
    if tipo == "recibos":
        rows = _recibos(a, b)
        return _csv(f"navid-recibos-receita-saude-{sufixo}", ["Data do pagamento", "Valor", "Quem pagou", "CPF de quem pagou", "Paciente (beneficiário)",
                                                              "CPF do paciente", "Descrição", "Recibo emitido em"],
                    [[_data_br(r["pago_em"]), r["valor"], r["pagador_nome"], r["pagador_cpf"], r["beneficiario_nome"], r["beneficiario_cpf"], r["descricao"],
                      _data_br(r["receita_em"])] for r in rows])
    raise HTTPException(422, "Escolha recebimentos, despesas, lançamentos ou recibos.")


@router.get("/tributos/dmed")
def ver_dmed(ano: int | None = None):
    a = _ano_param(ano or db.now().year - 1)
    g = _dmed(a)
    return {"ano": a, "prazo": ultimo_dia_util(a + 1, 2).isoformat(), "responsaveis": len({x["responsavel_cpf"] or x["responsavel_nome"] for x in g}),
            "linhas": len(g), "total": _c(sum(x["valor"] for x in g)), "sem_cpf": [{"patient_id": x["patient_id"], "nome": x["responsavel_nome"]} for x in g if x["falta_cpf"]]}


@router.get("/tributos/dmed.csv")
def dmed_csv(ano: int | None = None):
    a = _ano_param(ano or db.now().year - 1)
    return _csv(f"navid-dmed-{a}.csv", ["CPF do responsável pelo pagamento", "Nome do responsável", "CPF do beneficiário", "Nome do beneficiário",
                                       "Nascimento do beneficiário", f"Valor pago em {a}", "Pagamentos", "Observação"],
                [[x["responsavel_cpf"], x["responsavel_nome"], x["beneficiario_cpf"], x["beneficiario_nome"], _data_br(x["beneficiario_nascimento"]),
                  x["valor"], str(x["pagamentos"]), "Falta o CPF" if x["falta_cpf"] else ""] for x in _dmed(a)])


@router.get("/tributos/receita")
def ver_receita(mes: str | None = None):
    m = _mes_param(mes) or custos.atual()
    linhas = receita_linhas(m)
    return {"mes": m, "linhas": linhas, "faltam": len([x for x in linhas if not x["receita_em"]]),
            "sem_cpf": len({x["patient_id"] for x in linhas if x["falta_cpf"]})}


@router.get("/tributos/receita-pendentes")
def ver_receita_pendentes(mes: str | None = None, limite: int = 50, depois: int = 0, apos: str = ""):
    """The payments still without a Receita Saúde receipt, of every month: the summary (how many and how much each month,
    who lacks a CPF) worked out in the database, and the payments themselves a page at a time, oldest first: `limite`
    of them from the `depois`-th on, of one month with `mes`. `apos` ("pago_em|fonte|id" of the last one shown): the
    next page starts right after it, however many were ticked meanwhile ("Mostrar mais" asks only for the next 50). A
    busy practice that never ticks receipts has thousands; the CSV (receita-pendentes.csv) keeps the whole list."""
    m = _mes_param(mes)
    limite, depois = max(0, min(limite, 500)), max(0, depois)
    cursor = apos.split("|") if apos.count("|") == 2 and apos.rsplit("|", 1)[1].isdigit() else None
    meses: dict[str, int] = {}
    valores: dict[str, float] = {}
    for de, t in ((_DE_CH, "ch"), (_DE_L, "l")):
        for r in db.rows(f"SELECT substr({t}.pago_em, 1, 7) m, COUNT(*) n, SUM({t}.valor) v {de}AND {t}.receita_em IS NULL GROUP BY m"):
            meses[r["m"]] = meses.get(r["m"], 0) + r["n"]
            valores[r["m"]] = _c(valores.get(r["m"], 0) + r["v"])
    # who lacks a CPF: one line per patient (and payer of an entry), not per payment
    sem: dict[int, str] = {}
    for r in db.rows("SELECT DISTINCT p.id, p.nome, p.cpf, p.responsavel_cpf " + _DE_CH + "AND ch.receita_em IS NULL"):
        if not (jornada.cpf_formatado(r["responsavel_cpf"]) or jornada.cpf_formatado(r["cpf"])):
            sem[r["id"]] = r["nome"]
    for r in db.rows("SELECT DISTINCT p.id, p.nome, p.cpf, p.responsavel_cpf, l.pagador_doc " + _DE_L + "AND l.receita_em IS NULL"):
        if not (jornada.cpf_formatado(r["pagador_doc"]) or jornada.cpf_formatado(r["responsavel_cpf"]) or jornada.cpf_formatado(r["cpf"])):
            sem[r["id"]] = r["nome"]
    filtro_ch, filtro_l, args = "AND ch.receita_em IS NULL ", "AND l.receita_em IS NULL ", []
    if m:
        filtro_ch, filtro_l, args = filtro_ch + "AND substr(ch.pago_em, 1, 7) = ? ", filtro_l + "AND substr(l.pago_em, 1, 7) = ? ", [m]
    args_ch, args_l = list(args), list(args)
    if cursor:  # after (pago_em, fonte, id), in the order the list is shown
        filtro_ch += "AND (ch.pago_em, 'cobranca', ch.id) > (?, ?, ?) "
        filtro_l += "AND (l.pago_em, 'lancamento', l.id) > (?, ?, ?) "
        args_ch += [cursor[0], cursor[1], int(cursor[2])]
        args_l += [cursor[0], cursor[1], int(cursor[2])]
        depois = 0
    ate = depois + limite
    linhas = [_linha_receita_ch(r) for r in db.rows(_SEL_CH + filtro_ch + "ORDER BY ch.pago_em, ch.id LIMIT ?", *args_ch, ate)] if ate else []
    linhas += [_linha_receita_l(r) for r in db.rows(_SEL_L + filtro_l + "ORDER BY l.pago_em, l.id LIMIT ?", *args_l, ate)] if ate else []
    linhas = sorted(linhas, key=lambda x: (x["pago_em"], x["fonte"], x["id"]))[depois:ate]
    total = sum(meses.values())
    from .main import _Json  # late: main imports this module. A long list, written as JSON in this thread
    return _Json({"total": total, "valor": _c(sum(valores.values())), "meses": meses, "valores": valores, "mes": m,
                  "linhas": linhas, "total_linhas": meses.get(m, 0) if m else total, "depois": depois,
                  "sem_cpf": len(sem), "sem_cpf_pacientes": [{"patient_id": k, "nome": v} for k, v in sorted(sem.items(), key=lambda x: x[1])]})


@router.get("/tributos/receita-pendentes.csv")
def receita_pendentes_csv():
    """The receipts still to issue, with everything the Receita Saúde form asks: for whoever issues them by proxy."""
    return _csv("navid-receita-saude-sem-recibo.csv", ["Data do pagamento", "Valor", "Quem pagou", "CPF de quem pagou", "Paciente (beneficiário)",
                                                       "CPF do paciente", "Descrição"],
                [[_data_br(x["pago_em"]), x["valor"], x["pagador_nome"], x["pagador_cpf"] or "Falta o CPF", x["beneficiario_nome"], x["beneficiario_cpf"],
                  x["descricao"]] for x in receita_linhas(pendentes=True)])


@router.get("/tributos/receita-lote")
def ver_receita_lote(mes: str | None = None):
    return _lote(_mes_param(mes) or custos.atual())[0]


@router.get("/tributos/receita-lote.csv")
def receita_lote_csv(mes: str | None = None, chave: str = ""):
    """The file to import in the Carnê-Leão Web. `chave`: the one the screen showed; a list that changed meanwhile is
    refused, so the payments marked afterwards are the ones in the file."""
    m = _mes_param(mes) or custos.atual()
    lote, conteudo = _lote(m)
    if not lote["cpf"]:
        raise HTTPException(409, "Preencha o seu CPF, o mesmo que você usa para entrar no Carnê-Leão. Ele vai em cada linha do arquivo.")
    if not lote["itens"]:
        raise HTTPException(409, f"Nenhum pagamento de {_nome_mes(m, custos.atual())} pronto para o arquivo.")
    if chave and chave != lote["chave"]:
        raise HTTPException(409, "A lista mudou desde que a tela abriu. Confira de novo e baixe outra vez.")
    return Response(conteudo.encode("latin-1"), media_type="text/csv; charset=iso-8859-1",
                    headers={"Content-Disposition": f'attachment; filename="receita-saude-{m}.csv"', "Cache-Control": "no-store"})


@router.post("/tributos/receita-lote/emitidos")
def marcar_lote(body: dict = Body(...)):
    """After the import: the payments that were in the file, marked as issued, so the next file doesn't carry them
    again. Only those still waiting in that month's file are touched."""
    m = _mes_param(body.get("mes"))
    if not m:
        raise HTTPException(422, "Mês inválido. Use o formato AAAA-MM.")
    try:
        pedidos = {(str(i["fonte"]), int(i["id"])) for i in body.get("itens") or []}
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "A lista de pagamentos veio num formato inesperado.") from None
    marcar = [(i["fonte"], i["id"]) for i in _lote(m)[0]["itens"] if (i["fonte"], i["id"]) in pedidos]
    agora = iso(db.now())
    with db.tx() as c:
        for fonte, i in marcar:
            c.execute(f"UPDATE {'charges' if fonte == 'cobranca' else 'lancamentos'} SET receita_em = ? WHERE id = ? AND receita_em IS NULL", (agora, i))
        if marcar:
            log(c, "psi", (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo",
                f"Marcou {len(marcar)} {'recibo' if len(marcar) == 1 else 'recibos'} do Receita Saúde de {_nome_mes(m, custos.atual())} "
                f"como {'emitido' if len(marcar) == 1 else 'emitidos'} pelo arquivo do Carnê-Leão.")
    return {"marcados": len(marcar)}


@router.patch("/tributos/lancamentos/{lid}/receita")
def marcar_receita_lancamento(lid: int, body: dict = Body(...)):
    """The Receita Saúde receipt of a patient's payment entered in the fluxo de caixa (the sessions' own use
    PATCH /api/charges/{id}/receita)."""
    if not db.value("SELECT 1 FROM lancamentos WHERE id = ? AND tipo = 'entrada' AND pago_em IS NOT NULL", lid):
        raise HTTPException(404, "Pagamento não encontrado.")
    with db.tx() as c:
        c.execute("UPDATE lancamentos SET receita_em = ? WHERE id = ?", (iso(db.now()) if body.get("emitido") else None, lid))
    return {"ok": True}


@router.get("/tributos/regulatorio")
def ver_regulatorio():
    return regulatorio()


@router.get("/tributos/comprovante/{iid}")
def ver_comprovante(iid: str):
    """The receipt attached to a deductible expense, for the livro-caixa."""
    usado = db.value("SELECT 1 FROM despesas WHERE comprovante = ?", iid) or db.value("SELECT 1 FROM lancamentos WHERE comprovante = ?", iid)
    r = db.row("SELECT mime, dados FROM imagens WHERE id = ?", iid) if usado else None
    if not r:
        raise HTTPException(404, "Comprovante não encontrado.")
    return Response(r["dados"], media_type=r["mime"], headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
                                                               "Content-Disposition": "inline"})
