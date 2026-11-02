"""O faturamento das empresas clientes: a fatura de cada mês com os exames realizados (pelo preço do contrato da
empresa ou da tabela da clínica), a mensalidade (por colaborador ativo, "por vida", ou fixa) e os serviços avulsos
(o PGR, o LTCAT, uma palestra).

O dinheiro de cada fatura é um lançamento do fluxo de caixa (financeiro.py): é ele que diz se a fatura foi paga, e
por isso a fatura, o fluxo de caixa, o balanço e os impostos nunca discordam."""

from __future__ import annotations

import calendar
import re
from datetime import date

from fastapi import APIRouter, Body

from . import db, folhas, normas
from .db import iso
from .ocupacional import empresa_row, erro, exigir, link_whatsapp, registrar, texto_longo, txt, valor

router = APIRouter(prefix="/api")

MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def _competencia(v: str | None) -> str:
    if not v:
        hoje = db.now().date()
        y, m = (hoje.year, hoje.month - 1) if hoje.month > 1 else (hoje.year - 1, 12)
        return f"{y}-{m:02d}"
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", str(v)):
        erro("Escolha o mês da fatura (AAAA-MM).")
    return str(v)


def _limites(comp: str) -> tuple[date, date]:
    y, m = map(int, comp.split("-"))
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


def nome_mes(comp: str) -> str:
    y, m = map(int, comp.split("-"))
    return f"{MESES[m - 1]} de {y}"


def itens_previstos(eid: int, comp: str) -> list[dict]:
    """O que entra na fatura do mês: a mensalidade do contrato, cada exame concluído no mês que ainda não foi faturado
    (o exame clínico e os complementares, pelo preço do dia do atendimento) e os serviços avulsos do mês."""
    e = empresa_row(eid)
    ct = db.loads(e["contrato"], {})
    de, ate = _limites(comp)
    itens: list[dict] = []
    if ct.get("modelo") == "por_vida" and ct.get("valor_vida"):
        vidas = db.value("SELECT COUNT(*) FROM trabalhadores WHERE empresa_id = ? AND (admissao IS NULL OR admissao <= ?) "
                         "AND (desligamento IS NULL OR desligamento >= ?)", eid, ate.isoformat(), de.isoformat()) or 0
        itens.append({"descricao": f"Gestão de saúde ocupacional: {vidas} colaborador(es) ativo(s)", "quantidade": vidas,
                      "valor_unitario": float(ct["valor_vida"]), "ref": "mensalidade"})
    if ct.get("modelo") == "fixo" and ct.get("valor_fixo"):
        itens.append({"descricao": f"Mensalidade de {nome_mes(comp)}", "quantidade": 1, "valor_unitario": float(ct["valor_fixo"]), "ref": "mensalidade"})
    inclusos = ct.get("modelo") in ("por_vida", "fixo") and ct.get("exames_inclusos")
    if not inclusos:
        # every exam concluded up to the end of the month and not invoiced yet (one dated in a month already invoiced comes now)
        for a in db.rows("SELECT a.*, t.nome FROM atendimentos a JOIN trabalhadores t ON t.id = a.trabalhador_id WHERE a.empresa_id = ? "
                         "AND a.status = 'concluido' AND a.fatura_id IS NULL AND a.aso_data <= ? ORDER BY a.aso_data, a.id",
                         eid, ate.isoformat()):
            tipo = normas.TIPOS_EXAME[a["tipo"]][0].lower()
            itens.append({"descricao": f"Exame clínico {tipo}: {a['nome']} ({folhas.dmy(a['aso_data'])})", "quantidade": 1,
                          "valor_unitario": float(a["preco"] or 0), "ref": f"atendimento:{a['id']}"})
            for x in db.rows("SELECT nome, preco FROM atendimento_exames WHERE atendimento_id = ? AND status = 'realizado' ORDER BY id", a["id"]):
                itens.append({"descricao": f"{x['nome']}: {a['nome']}", "quantidade": 1, "valor_unitario": float(x["preco"] or 0),
                              "ref": f"atendimento:{a['id']}"})
    for s in ct.get("servicos") or []:
        if s.get("recorrente") or s.get("competencia") == comp:
            itens.append({"descricao": s["descricao"], "quantidade": 1, "valor_unitario": float(s.get("valor") or 0), "ref": "servico"})
    for i in itens:
        i["total"] = round(i["quantidade"] * i["valor_unitario"], 2)
    return itens


def _vencimento(e: dict, comp: str) -> date:
    dia = int(db.loads(e["contrato"], {}).get("dia_vencimento") or 10)
    y, m = map(int, comp.split("-"))
    y, m = (y + (m == 12), m % 12 + 1)
    return date(y, m, min(dia, calendar.monthrange(y, m)[1]))


# ------------------------------------------------------------------ o Pix da fatura (BR Code estático, manual do Banco Central)
def _campo(i: str, v: str) -> str:
    return f"{i}{len(v):02d}{v}"


def _plano(t: str, n: int) -> str:
    return re.sub(r"[^A-Za-z0-9 ]", "", normas.sem_acento(t or "")).upper()[:n].strip()


def _crc16(s: str) -> str:
    crc = 0xFFFF
    for b in s.encode():
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return f"{crc:04X}"


def chave_pix(chave: str) -> str:
    """The key as the Banco Central writes it (web/src/lib/pix.ts does the same): CPF and CNPJ in digits, a phone as
    +55 and digits, e-mail and random key in lower case."""
    t = (chave or "").strip()
    if "@" in t or re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", t):
        return t.lower()
    d = re.sub(r"\D", "", t)
    if t.startswith("+"):
        return "+" + d
    if len(d) == 14:
        return d
    parece_fone = bool(re.search(r"[()\s]", t)) or ("-" in t and "." not in t)
    if len(d) == 11 and normas.cpf_valido(d) and not parece_fone:
        return d
    if len(d) in (10, 11):
        return "+55" + d
    if len(d) in (12, 13) and d.startswith("55"):
        return "+" + d
    return t


def pix_copia_cola(valor: float, txid: str) -> str | None:
    """The invoice's Pix "copia e cola" (static BR Code with the amount), or None without the clinic's Pix key."""
    p = db.row("SELECT chave_pix, nome, nome_consultorio, cidade FROM profile WHERE id = 1") or {}
    if not (p.get("chave_pix") or "").strip():
        return None
    conta = _campo("00", "br.gov.bcb.pix") + _campo("01", chave_pix(p["chave_pix"]))
    payload = (_campo("00", "01") + _campo("26", conta) + _campo("52", "0000") + _campo("53", "986")
               + (_campo("54", f"{valor:.2f}") if valor > 0 else "") + _campo("58", "BR")
               + _campo("59", _plano(p.get("nome_consultorio") or p.get("nome") or "", 25) or "CLINICA")
               + _campo("60", _plano(p.get("cidade") or "", 15) or "BRASIL")
               + _campo("62", _campo("05", re.sub(r"[^A-Za-z0-9]", "", txid)[:25] or "***")) + "6304")
    return payload + _crc16(payload)


def fatura_publica(f: dict) -> dict:
    l = db.row("SELECT pago_em, data FROM lancamentos WHERE id = ?", f["lancamento_id"]) if f["lancamento_id"] else None
    pago = (l or {}).get("pago_em")
    hoje = db.now().date().isoformat()
    situacao = "cancelada" if f["status"] == "cancelada" else "paga" if pago else "atrasada" if f["vencimento"] < hoje else "aberta"
    return {**f, "pago_em": pago, "situacao": situacao, "competencia_nome": nome_mes(f["competencia"]),
            "pix": pix_copia_cola(f["valor"], f"FATURA{f['id']}") if situacao in ("aberta", "atrasada") else None,
            "itens": db.rows("SELECT * FROM fatura_itens WHERE fatura_id = ? ORDER BY id", f["id"])}


def lista(empresa_id: int | None = None, situacao: str = "") -> list[dict]:
    sql, args = ("SELECT f.*, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM faturas f JOIN empresas e ON e.id = f.empresa_id WHERE 1"), []
    if empresa_id:
        sql += " AND f.empresa_id = ?"
        args.append(empresa_id)
    out = [fatura_publica(f) for f in db.rows(sql + " ORDER BY f.competencia DESC, f.id DESC LIMIT 500", *args)]
    return [f for f in out if not situacao or f["situacao"] == situacao]


@router.get("/oc/faturas")
def listar(empresa_id: int | None = None, situacao: str = ""):
    exigir("financeiro_ver")
    todas = lista(empresa_id)
    faturas = [f for f in todas if not situacao or f["situacao"] == situacao]
    # o que ainda não foi faturado: o mês passado de cada empresa ativa com algo a cobrar
    comp = _competencia(None)
    a_faturar = []
    for e in db.rows("SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas WHERE status = 'ativa'"):
        if empresa_id and e["id"] != empresa_id:
            continue
        if db.value("SELECT 1 FROM faturas WHERE empresa_id = ? AND competencia = ? AND status != 'cancelada'", e["id"], comp):
            continue
        itens = itens_previstos(e["id"], comp)
        if itens:
            a_faturar.append({"empresa_id": e["id"], "empresa": e["nome"], "competencia": comp, "competencia_nome": nome_mes(comp),
                              "itens": len(itens), "total": round(sum(i["total"] for i in itens), 2)})
    return {"faturas": faturas, "a_faturar": a_faturar,
            # the totals of every invoice, whatever the filter
            "resumo": {"abertas": round(sum(f["valor"] for f in todas if f["situacao"] == "aberta"), 2),
                       "atrasadas": round(sum(f["valor"] for f in todas if f["situacao"] == "atrasada"), 2),
                       "pagas": round(sum(f["valor"] for f in todas if f["situacao"] == "paga"), 2)}}


@router.post("/oc/faturas/previa")
def previa(body: dict = Body(...)):
    exigir("financeiro_ver")
    eid = int(body.get("empresa_id") or 0)
    e = empresa_row(eid)
    comp = _competencia(body.get("competencia"))
    itens = itens_previstos(eid, comp)
    return {"empresa": e["razao_social"], "competencia": comp, "competencia_nome": nome_mes(comp), "itens": itens,
            "total": round(sum(i["total"] for i in itens), 2), "vencimento": _vencimento(e, comp).isoformat(),
            "ja_existe": bool(db.value("SELECT 1 FROM faturas WHERE empresa_id = ? AND competencia = ? AND status != 'cancelada'", eid, comp))}


def gerar(eid: int, comp: str, vencimento=None, extras: list | None = None, observacao: str = "") -> int:
    e = empresa_row(eid)
    comp = _competencia(comp)
    if db.value("SELECT 1 FROM faturas WHERE empresa_id = ? AND competencia = ? AND status != 'cancelada'", eid, comp):
        erro(f"A fatura de {nome_mes(comp)} desta empresa já existe.", 409)
    itens = itens_previstos(eid, comp)
    for x in (extras or [])[:30]:
        if isinstance(x, dict) and txt(x.get("descricao")):
            v = valor(x.get("valor"), "O valor do item") or 0.0
            itens.append({"descricao": txt(x["descricao"], 160), "quantidade": 1, "valor_unitario": v, "total": v, "ref": "servico"})
    if not itens:
        erro(f"Nada a faturar em {nome_mes(comp)} para esta empresa.")
    total = round(sum(i["total"] for i in itens), 2)
    venc = normas.data(vencimento) or _vencimento(e, comp)
    agora = iso(db.now())
    nome = e["nome_fantasia"] or e["razao_social"]
    with db.tx() as c:
        # checked again inside the write: two clicks at once must not make two invoices (and two entries in the cash flow)
        if c.execute("SELECT 1 FROM faturas WHERE empresa_id = ? AND competencia = ? AND status != 'cancelada'", (eid, comp)).fetchone():
            erro(f"A fatura de {nome_mes(comp)} desta empresa já existe.", 409)
        presos = [i for i in itens if i["ref"].startswith("atendimento:")]
        if presos and c.execute(f"SELECT 1 FROM atendimentos WHERE fatura_id IS NOT NULL AND id IN "
                                f"({','.join(str(int(i['ref'].split(':')[1])) for i in presos)})").fetchone():
            erro("Algum exame desta fatura acabou de entrar em outra. Gere de novo.", 409)
        lid = c.execute("INSERT INTO lancamentos (tipo, origem, categoria, descricao, valor, data, pagador, pagador_doc, pagador_tipo, no_fluxo, criado_em) "
                        "VALUES ('entrada', 'externo', 'medicina_trabalho', ?, ?, ?, ?, ?, 'pj', 1, ?)",
                        (f"Fatura de {nome_mes(comp)}: {nome}", total, venc.isoformat(), e["razao_social"], e["inscricao"], agora)).lastrowid
        fid = c.execute("INSERT INTO faturas (empresa_id, competencia, vencimento, valor, lancamento_id, observacao, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (eid, comp, venc.isoformat(), total, lid, texto_longo(observacao, 1000), agora)).lastrowid
        c.executemany("INSERT INTO fatura_itens (fatura_id, descricao, quantidade, valor_unitario, total, ref) VALUES (?, ?, ?, ?, ?, ?)",
                      [(fid, i["descricao"], i["quantidade"], i["valor_unitario"], i["total"], i["ref"]) for i in itens])
        ids = {int(i["ref"].split(":")[1]) for i in itens if i["ref"].startswith("atendimento:")}
        if ids:
            c.execute(f"UPDATE atendimentos SET fatura_id = ? WHERE id IN ({','.join(str(i) for i in ids)})", (fid,))
        registrar(c, f"Gerou a fatura de {nome_mes(comp)} de {nome}: {folhas.reais(total)}.")
    return fid


@router.post("/oc/faturas")
def nova(body: dict = Body(...)):
    exigir("financeiro_cobrar")
    return {"id": gerar(int(body.get("empresa_id") or 0), body.get("competencia"), body.get("vencimento"), body.get("extras"), body.get("observacao") or "")}


def fatura_row(fid: int) -> dict:
    f = db.row("SELECT f.*, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM faturas f JOIN empresas e ON e.id = f.empresa_id WHERE f.id = ?", fid)
    if not f:
        erro("Fatura não encontrada.", 404)
    return f


@router.get("/oc/faturas/{fid}")
def ver(fid: int):
    exigir("financeiro_ver")
    return fatura_publica(fatura_row(fid))


def mensagem(f: dict) -> str:
    clinica = folhas.clinica()
    pix = f.get("pix") if "pix" in f else fatura_publica(f).get("pix")
    return (f"Olá! Aqui é da {clinica['nome']}. A fatura de {nome_mes(f['competencia'])} da {f['empresa']} ficou em {folhas.reais(f['valor'])}, "
            f"com vencimento em {folhas.dmy(f['vencimento'])}. Os itens estão no portal da empresa, em Faturas."
            + (f" Para pagar pelo Pix, use este código copia e cola:\n{pix}\n" if pix else " ") + "Obrigado!")


@router.post("/oc/faturas/{fid}/{acao}")
def acao(fid: int, acao: str, body: dict = Body(default={})):
    f = fatura_row(fid)
    exigir("financeiro_cobrar")
    if f["status"] == "cancelada" and acao != "reabrir":
        erro("Esta fatura foi cancelada.", 409)
    out: dict = {}
    with db.tx() as c:
        if acao == "pagar":
            dia = normas.data(body.get("pago_em")) or db.now().date()
            if dia > db.now().date():
                erro("A data do pagamento não pode ser depois de hoje.")
            c.execute("UPDATE lancamentos SET pago_em = ? WHERE id = ?", (dia.isoformat(), f["lancamento_id"]))
            registrar(c, f"Registrou o pagamento da fatura de {nome_mes(f['competencia'])} de {f['empresa']}.")
        elif acao == "desfazer":
            c.execute("UPDATE lancamentos SET pago_em = NULL WHERE id = ?", (f["lancamento_id"],))
            registrar(c, f"Desfez o pagamento da fatura de {nome_mes(f['competencia'])} de {f['empresa']}.")
        elif acao == "cancelar":
            if db.value("SELECT pago_em FROM lancamentos WHERE id = ?", f["lancamento_id"]):
                erro("Esta fatura já foi paga: desfaça o pagamento antes de cancelar, para o dinheiro sair do fluxo de caixa junto.", 409)
            c.execute("UPDATE faturas SET status = 'cancelada' WHERE id = ?", (fid,))
            c.execute("DELETE FROM lancamentos WHERE id = ? AND pago_em IS NULL", (f["lancamento_id"],))
            c.execute("UPDATE atendimentos SET fatura_id = NULL WHERE fatura_id = ?", (fid,))
            registrar(c, f"Cancelou a fatura de {nome_mes(f['competencia'])} de {f['empresa']}.")
        elif acao == "enviar":
            c.execute("UPDATE faturas SET enviada_em = ? WHERE id = ?", (iso(db.now()), fid))
            e = empresa_row(f["empresa_id"])
            tel = e["contato_telefone"] or e["telefone"]
            texto = mensagem(f)
            out = {"mensagem": texto, "telefone": tel, "whatsapp": link_whatsapp(tel, texto) if tel else None, "email": e["contato_email"] or e["email"]}
            registrar(c, f"Enviou a fatura de {nome_mes(f['competencia'])} para {f['empresa']}.")
        else:
            erro("Ação desconhecida.", 404)
    return {**fatura_publica(fatura_row(fid)), **out}


def folha_fatura(fid: int):
    f = fatura_publica(fatura_row(fid))
    e = empresa_row(f["empresa_id"])
    corpo = (folhas.cabecalho(f"Fatura nº {f['id']}<br>{f['competencia_nome']}")
             + f"<h1>FATURA DE SERVIÇOS DE SAÚDE OCUPACIONAL</h1><div class=\"sub\">Competência: {folhas.e(f['competencia_nome'])}</div>"
             + "<h2>Cliente</h2><div class=\"grade\">" + folhas.campo("Razão social", e["razao_social"]) + folhas.campo("CNPJ/CPF", normas.cnpj_fmt(e["inscricao"]))
             + folhas.campo("Vencimento", folhas.dmy(f["vencimento"])) + folhas.campo("Situação", {"paga": f"Paga em {folhas.dmy(f['pago_em'])}", "aberta": "Em aberto",
                                                                                                    "atrasada": "Em atraso", "cancelada": "Cancelada"}[f["situacao"]]) + "</div>"
             + "<h2>Itens</h2>" + folhas.tabela(["Descrição", "Qtd.", "Valor unitário", "Total"],
                                                [[i["descricao"], f"{i['quantidade']:g}", folhas.reais(i["valor_unitario"]), folhas.reais(i["total"])] for i in f["itens"]]
                                                + [[folhas.Html("<b>Total</b>"), "", "", folhas.Html(f"<b>{folhas.reais(f['valor'])}</b>")]], (1, 2, 3))
             + (f"<p>{folhas.e(f['observacao'])}</p>" if f["observacao"] else "")
             + (('<h2>Pague com Pix</h2><div style="display:flex;gap:14px;align-items:center">' + folhas.qr_svg(f["pix"], "QR code do Pix da fatura")
                 + f'<div class="pequeno">Abra o app do banco, escolha Pix, Ler QR code, ou use o código copia e cola:<br>'
                   f'<span style="word-break:break-all;font-family:monospace">{folhas.e(f["pix"])}</span></div></div>') if f.get("pix") else "")
             + "<footer>Este demonstrativo não substitui a nota fiscal de serviço.</footer>")
    return folhas.pagina(f"Fatura {f['competencia_nome']} {e['razao_social']}", corpo)


@router.get("/oc/faturas/{fid}/folha")
def folha(fid: int):
    exigir("financeiro_ver")
    return folha_fatura(fid)
