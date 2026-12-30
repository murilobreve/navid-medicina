"""A documentação de saúde e segurança do trabalho de cada empresa: o PGR (inventário de riscos e plano de ação, NR-1),
o PCMSO (o documento, o planejamento do ano e o relatório analítico, NR-7), os demais documentos com os vencimentos
(LTCAT, laudos, treinamentos), a CAT e a fila de eventos do eSocial (S-2210, S-2220, S-2240) com os prazos.

O PGR é do(a) engenheiro(a) ou técnico(a) de segurança; o PCMSO, do(a) médico(a) responsável; a CAT tem uma parte
clínica (o CID e o diagnóstico) que só quem tem acesso clínico vê."""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Body
from fastapi.responses import Response

from . import db, folhas, normas
from .db import iso
from .ocupacional import (catalogo_exames, empresa_publica, empresa_row, erro, estrutura, exigir, inteiro, pode, registrar, texto_longo,
                          trabalhador_row, txt)

router = APIRouter(prefix="/api")


def hoje() -> date:
    return db.now().date()


# ------------------------------------------------------------------ documentos e vencimentos
def _situacao_doc(d: dict) -> str:
    if d["status"] in ("substituido",):
        return d["status"]
    v = normas.data(d.get("validade"))
    if v and v < hoje():
        return "vencido"
    if v and v <= hoje() + timedelta(days=60):
        return "vencendo"
    return d["status"]


def documento_publico(d: dict) -> dict:
    """The document's own facts. The text written in Navid (dados.secoes, elaborar.py) goes only to the editor's page:
    here, just whether there is one (`elaborado`)."""
    info = normas.DOCUMENTOS_SST.get(d["tipo"], normas.DOCUMENTOS_SST["outro"])
    dados = db.loads(d.get("dados"), {})
    d = {**d, "tem_folha": bool(d.get("folha_emitida"))}
    d.pop("folha_emitida", None)
    return {**d, "dados": {k: v for k, v in dados.items() if k != "secoes"}, "elaborado": bool(dados.get("secoes")), "tipo_nome": info[0],
            "situacao": _situacao_doc(d), "visivel_empresa": bool(d["visivel_empresa"])}


def _perm_doc(tipo: str) -> tuple[str, ...]:
    return ("pgr", "documentos_sst") if tipo == "pgr" else ("pcmso", "documentos_sst") if tipo == "pcmso" else ("documentos_sst", "pgr")


@router.get("/oc/sst/documentos")
def documentos(empresa_id: int | None = None, situacao: str = ""):
    exigir("documentos_sst", "pgr", "pcmso", "empresas_ver", "esocial")
    sql, args = ("SELECT d.*, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM sst_documentos d JOIN empresas e ON e.id = d.empresa_id "
                 "WHERE 1"), []
    if empresa_id:
        sql += " AND d.empresa_id = ?"
        args.append(empresa_id)
    out = [documento_publico(d) for d in db.rows(sql + " ORDER BY COALESCE(d.validade, '9999'), d.id DESC", *args)]
    if situacao:
        out = [d for d in out if d["situacao"] == situacao]
    from . import sst_arquivos
    arquivos = sst_arquivos.por_documento([d["id"] for d in out])
    for d in out:
        d["arquivos"] = arquivos.get(d["id"], [])
    return {"documentos": out, "tipos": [{"chave": k, "nome": v[0], "meses": v[1], "nota": v[3]} for k, v in normas.DOCUMENTOS_SST.items()],
            "status": normas.STATUS_DOC}


def _dados_doc(body: dict, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **body}
    tipo = base.get("tipo")
    if tipo not in normas.DOCUMENTOS_SST:
        erro("Escolha o tipo do documento.")
    emitido = normas.data(base.get("emitido_em"))
    validade = normas.data(base.get("validade")) if base.get("validade") else None
    if not validade and emitido and ("validade" not in body or not body.get("validade")) and (not atual or "emitido_em" in body):
        validade = normas.data(normas.validade_doc(tipo, emitido))
    status = base.get("status") if base.get("status") in normas.STATUS_DOC else ("vigente" if emitido else "elaboracao")
    dados = base.get("dados") if isinstance(base.get("dados"), dict) else db.loads(base.get("dados"), {})
    # the text written in Navid changes only through elaborar.py: this form never carries it, and never erases it
    escrito = {k: v for k, v in db.loads((atual or {}).get("dados"), {}).items() if k == "secoes"}
    return {"tipo": tipo, "titulo": txt(base.get("titulo"), 160) or normas.DOCUMENTOS_SST[tipo][0], "responsavel": txt(base.get("responsavel"), 120),
            "registro": txt(base.get("registro"), 60), "emitido_em": emitido.isoformat() if emitido else None,
            "validade": validade.isoformat() if validade else None, "status": status, "observacao": texto_longo(base.get("observacao"), 2000),
            "dados": db.dumps({**{k: v for k, v in dados.items() if k != "secoes"}, **escrito}), "visivel_empresa": int(bool(base.get("visivel_empresa", True)))}


@router.post("/oc/sst/documentos")
def novo_documento(body: dict = Body(...)):
    exigir(*_perm_doc(body.get("tipo") or ""))
    eid = int(body.get("empresa_id") or 0)
    e = empresa_row(eid)
    d = _dados_doc(body)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO sst_documentos (empresa_id, {', '.join(d)}, criado_em) VALUES (?, {', '.join('?' * len(d))}, ?)",
                        (eid, *d.values(), iso(db.now())))
        registrar(c, f"Registrou o documento {d['titulo']} de {e['razao_social']}.")
    return {"id": cur.lastrowid}


@router.patch("/oc/sst/documentos/{did}")
def editar_documento(did: int, body: dict = Body(...)):
    atual = db.row("SELECT * FROM sst_documentos WHERE id = ?", did)
    if not atual:
        erro("Documento não encontrado.", 404)
    exigir(*_perm_doc(atual["tipo"]))
    d = _dados_doc({k: v for k, v in body.items() if k != "empresa_id"}, atual)
    with db.tx() as c:
        c.execute(f"UPDATE sst_documentos SET {', '.join(k + ' = ?' for k in d)}, atualizado_em = ? WHERE id = ?", (*d.values(), iso(db.now()), did))
        registrar(c, f"Atualizou o documento {d['titulo']}.")
    return {"ok": True}


@router.delete("/oc/sst/documentos/{did}")
def apagar_documento(did: int):
    atual = db.row("SELECT * FROM sst_documentos WHERE id = ?", did)
    if not atual:
        erro("Documento não encontrado.", 404)
    exigir(*_perm_doc(atual["tipo"]))
    with db.tx() as c:
        c.execute("DELETE FROM sst_documentos WHERE id = ?", (did,))
        registrar(c, f"Apagou o documento {atual['titulo']}.")
    return {"ok": True}


# ------------------------------------------------------------------ PGR: inventário de riscos e plano de ação
def _risco_publico(r: dict, cargos: dict, setores: dict) -> dict:
    return {**r, "cargos": db.loads(r["cargos"], []), "cargos_nomes": [cargos[c] for c in db.loads(r["cargos"], []) if c in cargos],
            "setor": setores.get(r["setor_id"], ""), "nivel": normas.nivel_risco(r["probabilidade"], r["severidade"]),
            "tipo_nome": normas.TIPOS_RISCO.get(r["tipo"], (r["tipo"],))[0], "controle_medico": bool(r["controle_medico"])}


def pgr(eid: int) -> dict:
    empresa_row(eid)
    cargos = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_cargos WHERE empresa_id = ?", eid)}
    setores = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_setores WHERE empresa_id = ?", eid)}
    riscos = [_risco_publico(r, cargos, setores) for r in db.rows("SELECT * FROM pgr_riscos WHERE empresa_id = ? ORDER BY setor_id, tipo, id", eid)]
    acoes = db.rows("SELECT a.*, r.agente FROM pgr_acoes a LEFT JOIN pgr_riscos r ON r.id = a.risco_id WHERE a.empresa_id = ? ORDER BY "
                    "a.status = 'concluida', COALESCE(a.prazo, '9999'), a.id", eid)
    for a in acoes:
        a["atrasada"] = a["status"] in ("planejada", "andamento") and bool(a["prazo"]) and a["prazo"] < hoje().isoformat()
        a["hierarquia_nome"] = normas.HIERARQUIA.get(a["hierarquia"], a["hierarquia"])
    niveis = Counter(r["nivel"]["nivel"] for r in riscos)
    doc = db.row("SELECT * FROM sst_documentos WHERE empresa_id = ? AND tipo = 'pgr' ORDER BY COALESCE(emitido_em, '0000') DESC, id DESC LIMIT 1", eid)
    return {"riscos": riscos, "acoes": acoes, "resumo": {"riscos": len(riscos), "por_nivel": dict(niveis),
                                                        "acoes_abertas": sum(a["status"] in ("planejada", "andamento") for a in acoes),
                                                        "acoes_atrasadas": sum(a["atrasada"] for a in acoes)},
            "documento": documento_publico(doc) if doc else None, "cargos": [{"id": k, "nome": v} for k, v in cargos.items()],
            "setores": [{"id": k, "nome": v} for k, v in setores.items()]}


@router.get("/oc/empresas/{eid}/pgr")
def ver_pgr(eid: int):
    exigir("pgr", "pcmso", "documentos_sst", "empresas_ver")
    return pgr(eid)


def _dados_risco(body: dict, eid: int, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **body}
    tipo = base.get("tipo")
    if tipo not in normas.TIPOS_RISCO:
        erro("Escolha o tipo de risco.")
    agente = txt(base.get("agente"), 200)
    if not agente:
        erro("Escreva o perigo ou fator de risco.")
    setor = base.get("setor_id") or None
    if setor and not db.value("SELECT 1 FROM empresa_setores WHERE id = ? AND empresa_id = ?", setor, eid):
        erro("Escolha um setor desta empresa.")
    cargos = base.get("cargos") if isinstance(base.get("cargos"), list) else db.loads(base.get("cargos"), [])
    validos = {r["id"] for r in db.rows("SELECT id FROM empresa_cargos WHERE empresa_id = ?", eid)}
    cargos = [int(c) for c in cargos if str(c).isdigit() and int(c) in validos]
    exposicao = base.get("exposicao") if base.get("exposicao") in normas.EXPOSICAO else "habitual"
    return {"setor_id": setor, "cargos": db.dumps(cargos), "tipo": tipo, "agente": agente, "fonte": txt(base.get("fonte"), 300),
            "lesoes": txt(base.get("lesoes"), 300), "exposicao": exposicao, "medicao": txt(base.get("medicao"), 200), "limite": txt(base.get("limite"), 120),
            "medidas": texto_longo(base.get("medidas"), 1500), "probabilidade": inteiro(base.get("probabilidade"), "A probabilidade", 1, 5),
            "severidade": inteiro(base.get("severidade"), "A severidade", 1, 5), "controle_medico": int(bool(base.get("controle_medico", tipo != "ausencia"))),
            "tabela24": txt(base.get("tabela24") or (normas.AUSENCIA_AGENTE if tipo == "ausencia" else ""), 12)}


@router.post("/oc/empresas/{eid}/pgr/riscos")
def novo_risco(eid: int, body: dict = Body(...)):
    exigir("pgr")
    empresa_row(eid)
    d = _dados_risco(body, eid)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO pgr_riscos (empresa_id, {', '.join(d)}, criado_em) VALUES (?, {', '.join('?' * len(d))}, ?)",
                        (eid, *d.values(), iso(db.now())))
        registrar(c, f"Incluiu no inventário de riscos: {d['agente']}.")
    return {"id": cur.lastrowid}


@router.patch("/oc/pgr/riscos/{rid}")
def editar_risco(rid: int, body: dict = Body(...)):
    exigir("pgr")
    r = db.row("SELECT * FROM pgr_riscos WHERE id = ?", rid)
    if not r:
        erro("Risco não encontrado.", 404)
    d = _dados_risco(body, r["empresa_id"], r)
    with db.tx() as c:
        c.execute(f"UPDATE pgr_riscos SET {', '.join(k + ' = ?' for k in d)}, atualizado_em = ? WHERE id = ?", (*d.values(), iso(db.now()), rid))
        registrar(c, f"Atualizou no inventário de riscos: {d['agente']}.")
    return {"ok": True}


@router.delete("/oc/pgr/riscos/{rid}")
def apagar_risco(rid: int):
    exigir("pgr")
    r = db.row("SELECT * FROM pgr_riscos WHERE id = ?", rid)
    if not r:
        erro("Risco não encontrado.", 404)
    with db.tx() as c:
        c.execute("DELETE FROM pgr_riscos WHERE id = ?", (rid,))
        c.execute("UPDATE cargo_riscos SET pgr_risco_id = NULL WHERE pgr_risco_id = ?", (rid,))
        registrar(c, f"Tirou do inventário de riscos: {r['agente']}.")
    return {"ok": True}


def _dados_acao(body: dict, eid: int, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **body}
    medida = texto_longo(base.get("medida"), 600)
    if len(medida) < 3:
        erro("Escreva a medida.")
    risco = base.get("risco_id") or None
    if risco and not db.value("SELECT 1 FROM pgr_riscos WHERE id = ? AND empresa_id = ?", risco, eid):
        erro("Escolha um risco desta empresa.")
    status = base.get("status") if base.get("status") in normas.STATUS_ACAO else "planejada"
    prazo = normas.data(base.get("prazo"))
    concl = (atual or {}).get("concluida_em")
    if status == "concluida" and not concl:
        concl = hoje().isoformat()
    elif status != "concluida":
        concl = None
    return {"risco_id": risco, "medida": medida, "hierarquia": base.get("hierarquia") if base.get("hierarquia") in normas.HIERARQUIA else "administrativa",
            "responsavel": txt(base.get("responsavel"), 120), "prazo": prazo.isoformat() if prazo else None, "status": status, "concluida_em": concl,
            "acompanhamento": texto_longo(base.get("acompanhamento"), 1000)}


@router.post("/oc/empresas/{eid}/pgr/acoes")
def nova_acao(eid: int, body: dict = Body(...)):
    exigir("pgr")
    empresa_row(eid)
    d = _dados_acao(body, eid)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO pgr_acoes (empresa_id, {', '.join(d)}, criado_em) VALUES (?, {', '.join('?' * len(d))}, ?)",
                        (eid, *d.values(), iso(db.now())))
        registrar(c, f"Incluiu no plano de ação do PGR: {d['medida'][:80]}.")
    return {"id": cur.lastrowid}


@router.patch("/oc/pgr/acoes/{acid}")
def editar_acao(acid: int, body: dict = Body(...)):
    exigir("pgr")
    a = db.row("SELECT * FROM pgr_acoes WHERE id = ?", acid)
    if not a:
        erro("Ação não encontrada.", 404)
    d = _dados_acao(body, a["empresa_id"], a)
    with db.tx() as c:
        c.execute(f"UPDATE pgr_acoes SET {', '.join(k + ' = ?' for k in d)} WHERE id = ?", (*d.values(), acid))
        registrar(c, f"Atualizou o plano de ação do PGR: {d['medida'][:80]}.")
    return {"ok": True}


@router.delete("/oc/pgr/acoes/{acid}")
def apagar_acao(acid: int):
    exigir("pgr")
    if not db.value("SELECT 1 FROM pgr_acoes WHERE id = ?", acid):
        erro("Ação não encontrada.", 404)
    with db.tx() as c:
        c.execute("DELETE FROM pgr_acoes WHERE id = ?", (acid,))
        registrar(c, "Tirou uma ação do plano do PGR.")
    return {"ok": True}


def levar_riscos(c, eid: int, so: set[int] | None = None, manter: bool = False) -> dict:
    """Os riscos do inventário que pedem controle médico, nas funções expostas (cargo_riscos: a base do PCMSO e do ASO).
    `so`: só estas funções. `manter` (a leitura de um PGR pronto): o que alguém escreveu à mão na função continua, e uma
    função sem nenhum risco no inventário fica como estava, em vez de ganhar "ausência de risco" que ninguém avaliou."""
    por_cargo: dict[int, list] = {}
    avaliados: set[int] = set()
    for r in [dict(r) for r in c.execute("SELECT * FROM pgr_riscos WHERE empresa_id = ? ORDER BY id", (eid,))]:
        alvos = db.loads(r["cargos"], [])
        if not alvos and r["setor_id"]:
            alvos = [k[0] for k in c.execute("SELECT id FROM empresa_cargos WHERE empresa_id = ? AND setor_id = ?", (eid, r["setor_id"]))]
        avaliados |= set(alvos)
        for cid in alvos:
            if r["controle_medico"] and r["tipo"] != "ausencia":
                por_cargo.setdefault(cid, []).append(r)
    cargos = [k[0] for k in c.execute("SELECT id FROM empresa_cargos WHERE empresa_id = ?", (eid,)) if so is None or k[0] in so]
    for cid in cargos:
        lista = por_cargo.get(cid) or []
        extras = []
        if manter:
            if cid not in avaliados:
                continue
            tem = {(r["tipo"], normas.sem_acento(r["agente"])) for r in lista}
            extras = [dict(r) for r in c.execute("SELECT * FROM cargo_riscos WHERE cargo_id = ? AND tipo != 'ausencia' AND pgr_risco_id IS NULL", (cid,))
                      if (r["tipo"], normas.sem_acento(r["agente"])) not in tem]
        c.execute("DELETE FROM cargo_riscos WHERE cargo_id = ?", (cid,))
        if not lista and not extras:
            c.execute("INSERT INTO cargo_riscos (cargo_id, tipo, agente, tabela24) VALUES (?, 'ausencia', ?, ?)",
                      (cid, normas.TIPOS_RISCO["ausencia"][0], normas.AUSENCIA_AGENTE))
        for r in lista:
            c.execute("INSERT INTO cargo_riscos (cargo_id, tipo, agente, fonte, intensidade, tabela24, pgr_risco_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                      (cid, r["tipo"], r["agente"], r["fonte"], r["medicao"], r["tabela24"], r["id"]))
        for r in extras:
            c.execute("INSERT INTO cargo_riscos (cargo_id, tipo, agente, fonte, intensidade, tabela24) VALUES (?, ?, ?, ?, ?, ?)",
                      (cid, r["tipo"], r["agente"], r["fonte"], r["intensidade"], r["tabela24"]))
    return {"funcoes": len(cargos), "com_risco": sum(1 for cid in cargos if por_cargo.get(cid))}


def s2240_da_empresa(eid: int) -> None:
    for t in db.rows("SELECT id FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado'", eid):
        evento_s2240(t["id"])


@router.post("/oc/empresas/{eid}/pgr/aplicar")
def aplicar_pgr(eid: int):
    """Os riscos do inventário que pedem controle médico vão para as funções expostas (a base do PCMSO e do ASO);
    uma função sem nenhum fica com "ausência de risco"."""
    exigir("pgr", "pcmso")
    empresa_row(eid)
    with db.tx() as c:
        r = levar_riscos(c, eid)
        registrar(c, f"Levou os riscos do PGR para as {r['funcoes']} funções da empresa.")
    s2240_da_empresa(eid)
    return {"ok": True, **r}


def _cab_empresa(e: dict) -> str:
    end = ", ".join(x for x in (e["logradouro"], e["numero"], e["bairro"], e["cidade"], e["uf"]) if x)
    return ("<h2>Identificação da empresa</h2><div class=\"grade\">" + folhas.campo("Razão social", e["razao_social"])
            + folhas.campo("CNPJ/CPF/CAEPF", normas.cnpj_fmt(e["inscricao"])) + folhas.campo("CNAE", normas.cnae_fmt(e["cnae"]))
            + folhas.campo("Grau de risco (NR-4)", e["grau_risco"]) + folhas.campo("Endereço", end) + folhas.campo("Atividade", e["atividade"])
            + folhas.campo("Colaboradores ativos", db.value("SELECT COUNT(*) FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado'", e["id"]))
            + "</div>")


@router.get("/oc/empresas/{eid}/pgr/documento")
def documento_pgr(eid: int):
    exigir("pgr", "documentos_sst")
    return pgr_html(eid)


# the parts of the PGR and the PCMSO the system writes from what is registered: the ready-made sheets below and the
# documents written in the drafting space (elaborar.py) use the same ones
def bloco_criterio() -> str:
    return ("<p>O nível de risco é o produto da probabilidade (1 a 5) pela severidade (1 a 5), critério que a "
            "organização escolhe e registra (NR-1, 1.5.4.4.2).</p>"
            + folhas.tabela(["Nota", "Probabilidade", "Severidade"], [[k, normas.PROBABILIDADE[k], normas.SEVERIDADE[k]] for k in range(1, 6)], (0,))
            + folhas.tabela(["Pontos (P × S)", "Nível", "O que fazer"], [[f"até {t}", n, a] for t, n, _, a in normas.NIVEIS]))


def bloco_inventario(p: dict) -> str:
    linhas = [[r["setor"] or "—", r["tipo_nome"], r["agente"], r["fonte"], r["lesoes"], ", ".join(r["cargos_nomes"]) or "—",
               normas.EXPOSICAO.get(r["exposicao"], ""), r["medicao"] + (f" (LT {r['limite']})" if r["limite"] else ""), r["medidas"],
               f"{r['probabilidade'] or '—'} × {r['severidade'] or '—'}", r["nivel"]["nivel"]] for r in p["riscos"]]
    return folhas.tabela(["Setor", "Tipo", "Perigo / fator de risco", "Fonte", "Possíveis lesões", "Funções", "Exposição", "Avaliação",
                          "Medidas existentes", "P × S", "Nível"], linhas, (9,))


def bloco_acoes(p: dict) -> str:
    return folhas.tabela(["Medida", "Hierarquia de controle", "Risco", "Responsável", "Prazo", "Situação"],
                         [[a["medida"], a["hierarquia_nome"], a.get("agente") or "—", a["responsavel"], folhas.dmy(a["prazo"]),
                           normas.STATUS_ACAO.get(a["status"], "")] for a in p["acoes"]])


def _emitida(eid: int, tipo: str, so_visivel: bool = False) -> str:
    """The sheet of the company's current document of this kind, when it was written and issued in the drafting space."""
    return db.value("SELECT folha_emitida FROM sst_documentos WHERE empresa_id = ? AND tipo = ? AND status = 'vigente' AND folha_emitida != '' "
                    f"{'AND visivel_empresa = 1 ' if so_visivel else ''}ORDER BY COALESCE(emitido_em, '0000') DESC, id DESC LIMIT 1", eid, tipo) or ""


def pgr_html(eid: int, so_visivel: bool = False):
    if feita := _emitida(eid, "pgr", so_visivel):
        return folhas.HTMLResponse(feita, headers={"Cache-Control": "no-store"})
    e = empresa_publica(empresa_row(eid))
    p = pgr(eid)
    resp = e["responsavel_pgr"]
    x = folhas.e
    doc = p["documento"] or {}
    corpo = (folhas.cabecalho(f"Emitido em {folhas.dmy(doc.get('emitido_em')) or folhas.dmy(hoje())}")
             + "<h1>PROGRAMA DE GERENCIAMENTO DE RISCOS (PGR)</h1><div class=\"sub\">NR-1, capítulo 1.5: inventário de riscos e plano de ação</div>"
             + _cab_empresa(e)
             + "<h2>Responsável técnico</h2><div class=\"grade\">" + folhas.campo("Nome", resp.get("nome")) + folhas.campo("Registro", " ".join(
                 x_ for x_ in (resp.get("conselho"), resp.get("registro")) if x_)) + folhas.campo("Vigência até", folhas.dmy(doc.get("validade"))) + "</div>"
             + "<h2>Critério de avaliação</h2>" + bloco_criterio()
             + "<h2>Inventário de riscos</h2>" + bloco_inventario(p)
             + "<h2>Plano de ação</h2>" + bloco_acoes(p)
             + "<h2>Revisão</h2><p>" + TEXTO_REVISAO_PGR + "</p>"
             + f'<div class="assinaturas"><div>{x(resp.get("nome", ""))}<br>{x(resp.get("conselho", ""))} {x(resp.get("registro", ""))}</div>'
             + f'<div>{x(e["razao_social"])}<br>Responsável pela organização</div></div>')
    return folhas.pagina(f"PGR {e['razao_social']}", corpo)


TEXTO_REVISAO_PGR = ("A avaliação de riscos é contínua e é revista a cada 2 anos (3 anos com sistema de gestão de SST certificado, "
                     "NR-1, 1.5.4.4.6.1) e quando houver mudança de processo ou organização, medidas inadequadas, acidente ou doença do trabalho, "
                     "mudança na legislação ou pedido justificado dos trabalhadores ou da CIPA.")


# ------------------------------------------------------------------ PCMSO: documento, planejamento e relatório analítico
def planejamento(eid: int, ano: int) -> dict:
    """Os exames previstos no ano, mês a mês, pelos vencimentos de hoje (o periódico clínico e os complementares)."""
    from .ocupacional import situacoes
    meses = {m: Counter() for m in range(1, 13)}
    for s in situacoes("t.empresa_id = ? AND t.status != 'desligado'", (eid,)).values():
        for i in s["itens"]:
            d = normas.data(i["vence_em"])
            if not d:
                continue
            while d.year < ano:
                d = normas.mais_meses(d, max(1, int(i.get("meses") or 12)))
            if d.year == ano:
                meses[d.month][i["nome"]] += 1
    return {"ano": ano, "meses": [{"mes": m, "exames": dict(c), "total": sum(c.values())} for m, c in meses.items()]}


def proximos_meses(eid: int, quantos: int = 12) -> list[tuple[str, Counter]]:
    """Os exames previstos do mês de hoje em diante, com cada repetição no período: o planejamento que vai no PCMSO.
    O que já venceu entra no primeiro mês."""
    from .ocupacional import situacoes
    primeiro = hoje().replace(day=1)
    meses = [normas.mais_meses(primeiro, n) for n in range(quantos)]
    conta = {d: Counter() for d in meses}
    for s in situacoes("t.empresa_id = ? AND t.status != 'desligado'", (eid,)).values():
        for i in s["itens"]:
            d = normas.data(i["vence_em"])
            if not d:
                continue
            d = max(d, hoje())
            while (mes := d.replace(day=1)) <= meses[-1]:
                conta[mes][i["nome"]] += 1
                d = normas.mais_meses(d, max(1, int(i.get("meses") or 12)))
    return [(f"{d.month:02d}/{d.year}", c) for d, c in conta.items()]


@router.get("/oc/empresas/{eid}/pcmso/planejamento")
def ver_planejamento(eid: int, ano: int = 0):
    exigir("pcmso", "empresas_ver")
    empresa_row(eid)
    return planejamento(eid, ano or hoje().year)


def relatorio(eid: int, inicio: str, fim: str) -> dict:
    """O relatório analítico do PCMSO (NR-7, 7.6.2) no período, com a comparação com o período anterior de mesmo tamanho."""
    e = empresa_row(eid)

    def periodo(de: str, ate: str) -> dict:
        atend = db.rows("SELECT * FROM atendimentos WHERE empresa_id = ? AND status = 'concluido' AND aso_data BETWEEN ? AND ?", eid, de, ate)
        ids = [a["id"] for a in atend] or [0]
        marcas = ",".join(str(int(i)) for i in ids)
        exames = db.rows(f"SELECT e.*, a.setor_nome, a.cargo_nome FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id "
                         f"WHERE e.atendimento_id IN ({marcas}) AND e.status = 'realizado'")
        por_tipo = Counter(normas.TIPOS_EXAME[a["tipo"]][0] for a in atend)
        compl = Counter(x["nome"] for x in exames)
        alterados: dict[str, Counter] = {}
        for x in exames:
            if x["resultado"] == "alterado":
                alterados.setdefault(x["nome"], Counter())[x["setor_nome"] or x["cargo_nome"] or "Sem setor"] += 1
        cats = db.rows("SELECT tipo, tipo_cat, afastamento, obito FROM cats WHERE empresa_id = ? AND data_acidente BETWEEN ? AND ?", eid, de, ate)
        return {"inicio": de, "fim": ate, "clinicos": len(atend), "por_tipo": dict(por_tipo), "inaptos": sum(a["conclusao"] == "inapto" for a in atend),
                "complementares": dict(compl), "complementares_total": sum(compl.values()),
                "alterados": {k: {"total": sum(v.values()), "por_setor": dict(v), "realizados": compl.get(k, 0)} for k, v in alterados.items()},
                "cats": {"total": len(cats), "por_tipo": dict(Counter(c["tipo"] for c in cats)), "com_afastamento": sum(c["afastamento"] for c in cats),
                         "obitos": sum(c["obito"] for c in cats)}}
    d0, d1 = normas.data(inicio), normas.data(fim)
    if not d0 or not d1 or d1 < d0:
        erro("Escolha o período do relatório.")
    atual = periodo(d0.isoformat(), d1.isoformat())
    dur = (d1 - d0).days
    antes = periodo((d0 - timedelta(days=dur + 1)).isoformat(), (d0 - timedelta(days=1)).isoformat())
    ativos = db.value("SELECT COUNT(*) FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado'", eid) or 0
    simplificado = (e["grau_risco"] in (1, 2) and ativos <= 25) or (e["grau_risco"] in (3, 4) and ativos <= 10)
    return {"empresa": e["razao_social"], "atual": atual, "anterior": antes, "ativos": ativos, "simplificado": simplificado,
            "nota": ("Empresa de grau de risco 1 ou 2 com até 25 empregados, ou 3 ou 4 com até 10: o relatório pode ter só o número de exames "
                     "clínicos e complementares (NR-7, 7.6.6).") if simplificado else
                    "O relatório deve ser apresentado e discutido com os responsáveis por SST e com a CIPA, quando houver (NR-7, 7.6.5)."}


@router.get("/oc/empresas/{eid}/pcmso/relatorio")
def ver_relatorio(eid: int, inicio: str = "", fim: str = ""):
    exigir("pcmso")
    fim = fim or hoje().isoformat()
    inicio = inicio or (normas.data(fim) - timedelta(days=364)).isoformat()
    return relatorio(eid, inicio, fim)


@router.get("/oc/empresas/{eid}/pcmso/relatorio/folha")
def relatorio_html(eid: int, inicio: str = "", fim: str = ""):
    exigir("pcmso")
    r = ver_relatorio(eid, inicio, fim)
    a, b = r["atual"], r["anterior"]
    def var(x, y):
        return f"{x - y:+d}" if isinstance(x, int) and isinstance(y, int) else ""
    alt = [[k, v["realizados"], v["total"], f"{100 * v['total'] / v['realizados']:.0f}%" if v["realizados"] else "—",
            "; ".join(f"{s}: {n}" for s, n in v["por_setor"].items())] for k, v in a["alterados"].items()]
    corpo = (folhas.cabecalho(f"{folhas.dmy(a['inicio'])} a {folhas.dmy(a['fim'])}")
             + "<h1>RELATÓRIO ANALÍTICO DO PCMSO</h1><div class=\"sub\">NR-7, item 7.6.2</div>" + _cab_empresa(empresa_row(eid))
             + "<h2>a) Exames clínicos</h2>" + folhas.tabela(["Tipo", "Neste período", "Período anterior", "Variação"],
                                                             [[k, v, b["por_tipo"].get(k, 0), var(v, b["por_tipo"].get(k, 0))] for k, v in a["por_tipo"].items()]
                                                             + [["Total", a["clinicos"], b["clinicos"], var(a["clinicos"], b["clinicos"])]], (1, 2, 3))
             + "<h2>b) Exames complementares</h2>" + folhas.tabela(["Exame", "Neste período", "Período anterior"],
                                                                    [[k, v, b["complementares"].get(k, 0)] for k, v in a["complementares"].items()], (1, 2))
             + "<h2>c) Resultados anormais por exame e setor</h2>" + folhas.tabela(["Exame", "Realizados", "Alterados", "%", "Por setor ou função"], alt, (1, 2, 3))
             + "<h2>d) Doenças relacionadas ao trabalho</h2><p>Registradas pelo médico responsável no prontuário e nas CAT (abaixo).</p>"
             + "<h2>e) CAT emitidas</h2>" + folhas.tabela(["Total", "Com afastamento", "Óbitos", "Por tipo"],
                                                          [[a["cats"]["total"], a["cats"]["com_afastamento"], a["cats"]["obitos"],
                                                            ", ".join(f"{k}: {v}" for k, v in a["cats"]["por_tipo"].items()) or "—"]])
             + "<h2>f) Comparação com o relatório anterior</h2><p>Exames clínicos: " + f"{a['clinicos']} (antes {b['clinicos']}); complementares: "
             + f"{a['complementares_total']} (antes {b['complementares_total']}); inaptos: {a['inaptos']} (antes {b['inaptos']}).</p>"
             + "<p><b>Discussão:</b> ________________________________________________________________</p>"
             + f'<p class="pequeno">{folhas.e(r["nota"])}</p>'
             + '<div class="assinaturas"><div>Médico(a) responsável pelo PCMSO</div><div>Data</div></div>')
    return folhas.pagina(f"Relatório analítico {r['empresa']}", corpo)


@router.get("/oc/empresas/{eid}/pcmso/documento")
def documento_pcmso(eid: int):
    exigir("pcmso", "documentos_sst")
    return pcmso_html(eid)


def bloco_riscos_exames(est: dict) -> str:
    """Função por função: os riscos com controle médico, as aptidões e a matriz de exames."""
    x = folhas.e
    setores = {s["id"]: s["nome"] for s in est["setores"]}
    funcoes = ""
    for k in est["cargos"]:
        riscos = "; ".join(r["agente"] if r["tipo"] == "ausencia" else f"{normas.TIPOS_RISCO.get(r['tipo'], (r['tipo'],))[0]}: {r['agente']}"
                           for r in k["riscos"]) or "Não informados"
        meses = normas.meses_clinico(any(r["tipo"] != "ausencia" for r in k["riscos"]), k["periodicidade_clinica"])
        linhas = [["Exame clínico ocupacional", "Sim", f"{meses} meses", "Sim", "Sim", "Sim"]]
        for ex in k["exames"]:
            linhas.append([ex["nome"], "Sim" if ex["admissional"] else "—", f"{ex['periodico_meses']} meses" if ex["periodico_meses"] else "—",
                           "Sim" if ex["retorno"] else "—", "Sim" if ex["mudanca"] else "—", "Sim" if ex["demissional"] else "—"])
        apt = ", ".join(normas.APTIDOES.get(a, a) for a in k["aptidoes"])
        funcoes += (f"<h3>{x(k['nome'])}{' · ' + x(setores.get(k['setor_id'], '')) if k['setor_id'] else ''}</h3>"
                    + (f"<p class=\"pequeno\">{x(k['descricao'])}</p>" if k["descricao"] else "")
                    + f"<div><b>Riscos com controle médico:</b> {x(riscos)}</div>" + (f"<div><b>Aptidões no ASO:</b> {x(apt)}</div>" if apt else "")
                    + folhas.tabela(["Exame", "Admissional", "Periódico", "Retorno", "Mudança de riscos", "Demissional"], linhas))
    return funcoes or "<p>Nenhuma função cadastrada.</p>"


def bloco_planejamento(eid: int) -> str:
    return folhas.tabela(["Mês", "Exames previstos", "Total"],
                         [[m, "; ".join(f"{nome} ({n})" for nome, n in sorted(c.items())) or "—", sum(c.values())] for m, c in proximos_meses(eid)], (2,))


TEXTO_PCMSO_OBJETIVO = ("Proteger e preservar a saúde dos empregados em relação aos riscos ocupacionais identificados e classificados "
                        "no PGR da organização, com o rastreamento e o diagnóstico precoce dos agravos relacionados ao trabalho (NR-7).")
TEXTO_PCMSO_EXAMES = ("Admissional (antes de assumir as atividades); periódico (anual para expostos a riscos com controle médico "
                      "e portadores de doença crônica que aumente a suscetibilidade, bienal para os demais); retorno ao trabalho (antes de reassumir, depois "
                      "de 30 dias ou mais de afastamento por doença ou acidente); mudança de riscos ocupacionais (antes da mudança); demissional (em até 10 "
                      "dias do fim do contrato, dispensável se o último exame clínico foi há menos de 135 dias nos graus de risco 1 e 2 e de 90 dias nos "
                      "graus 3 e 4). Audiometria (Anexo II): na admissão, anual e na demissão.")
TEXTO_PCMSO_PRONTUARIO = ("Os exames ficam no prontuário individual sob responsabilidade do médico, guardado por no mínimo 20 anos "
                          "depois do desligamento (NR-7, 7.6.1.1). A empresa recebe só o ASO, com a conclusão apto ou inapto.")


def pcmso_html(eid: int, so_visivel: bool = False):
    if feita := _emitida(eid, "pcmso", so_visivel):
        return folhas.HTMLResponse(feita, headers={"Cache-Control": "no-store"})
    e = empresa_publica(empresa_row(eid))
    med = e["medico_pcmso"]
    x = folhas.e
    doc = db.row("SELECT * FROM sst_documentos WHERE empresa_id = ? AND tipo = 'pcmso' ORDER BY COALESCE(emitido_em, '0000') DESC, id DESC LIMIT 1", eid) or {}
    corpo = (folhas.cabecalho(f"Vigência: {folhas.dmy(doc.get('emitido_em'))} a {folhas.dmy(doc.get('validade'))}" if doc.get("emitido_em") else "")
             + "<h1>PROGRAMA DE CONTROLE MÉDICO DE SAÚDE OCUPACIONAL (PCMSO)</h1><div class=\"sub\">NR-7</div>" + _cab_empresa(e)
             + "<h2>Médico(a) responsável</h2><div class=\"grade\">" + folhas.campo("Nome", med.get("nome")) + folhas.campo("CRM", f"{med.get('crm', '')}/{med.get('uf', '')}") + "</div>"
             + f"<h2>Objetivo e base</h2><p>{TEXTO_PCMSO_OBJETIVO}</p>"
             + f"<h2>Exames ocupacionais</h2><p>{TEXTO_PCMSO_EXAMES}</p>"
             + "<h2>Riscos e exames por função</h2>" + bloco_riscos_exames(estrutura(eid))
             + "<h2>Planejamento do ano</h2>" + bloco_planejamento(eid)
             + f"<h2>Prontuário e sigilo</h2><p>{TEXTO_PCMSO_PRONTUARIO}</p>"
             + f'<div class="assinaturas"><div>{x(med.get("nome", ""))}<br>CRM {x(med.get("crm", ""))}/{x(med.get("uf", ""))}</div>'
             + f'<div>{x(e["razao_social"])}<br>Responsável pela organização</div></div>')
    return folhas.pagina(f"PCMSO {e['razao_social']}", corpo)


# ------------------------------------------------------------------ CAT
@router.get("/oc/cats")
def listar_cats(empresa_id: int | None = None):
    exigir("documentos_sst", "esocial", "exame_clinico", "pgr")
    sql, args = ("SELECT c.*, t.nome trabalhador, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM cats c "
                 "JOIN trabalhadores t ON t.id = c.trabalhador_id JOIN empresas e ON e.id = c.empresa_id WHERE 1"), []
    if empresa_id:
        sql += " AND c.empresa_id = ?"
        args.append(empresa_id)
    clin = pode("exame_clinico")
    return {"cats": [{**c, "clinico": db.loads(c["clinico"], {}) if clin else None, "afastamento": bool(c["afastamento"]), "obito": bool(c["obito"])}
                     for c in db.rows(sql + " ORDER BY c.data_acidente DESC", *args)]}


def _dados_cat(body: dict, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **body}
    d = normas.data(base.get("data_acidente"))
    if not d or d > hoje():
        erro("Diga a data do acidente (até hoje).")
    out = {"data_acidente": d.isoformat(), "hora": txt(base.get("hora"), 5), "tipo": base.get("tipo") if base.get("tipo") in ("tipico", "trajeto", "doenca") else "tipico",
           "tipo_cat": base.get("tipo_cat") if base.get("tipo_cat") in ("inicial", "reabertura", "obito") else "inicial", "local": txt(base.get("local"), 200),
           "descricao": texto_longo(base.get("descricao"), 2000), "parte_corpo": txt(base.get("parte_corpo"), 120),
           "agente_causador": txt(base.get("agente_causador"), 160), "afastamento": int(bool(base.get("afastamento"))),
           "obito": int(bool(base.get("obito")) or base.get("tipo_cat") == "obito"), "numero": txt(base.get("numero"), 40)}
    em = normas.data(base.get("emitida_em"))
    out["emitida_em"] = em.isoformat() if em else None
    if "clinico" in body:
        if not pode("exame_clinico"):
            erro("A parte clínica da CAT (CID, diagnóstico) é do(a) médico(a).", 403)
        cl = body["clinico"] if isinstance(body["clinico"], dict) else {}
        out["clinico"] = db.dumps({k: txt(cl.get(k), 200) for k in ("cid", "diagnostico", "medico", "crm", "data_atendimento") if cl.get(k)})
    return out


@router.post("/oc/cats")
def nova_cat(body: dict = Body(...)):
    exigir("documentos_sst", "esocial", "exame_clinico")
    t = trabalhador_row(int(body.get("trabalhador_id") or 0))
    d = _dados_cat(body)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO cats (empresa_id, trabalhador_id, {', '.join(d)}, criado_em) VALUES (?, ?, {', '.join('?' * len(d))}, ?)",
                        (t["empresa_id"], t["id"], *d.values(), iso(db.now())))
        registrar(c, f"Registrou a CAT de {t['nome']} ({folhas.dmy(d['data_acidente'])}).")
    evento(evento_="S-2210", empresa_id=t["empresa_id"], trabalhador_id=t["id"], ref=f"cat:{cur.lastrowid}", referencia_em=d["data_acidente"],
           prazo=normas.prazo_esocial("S-2210", d["data_acidente"], obito=bool(d["obito"])))
    return {"id": cur.lastrowid}


@router.patch("/oc/cats/{cid}")
def editar_cat(cid: int, body: dict = Body(...)):
    exigir("documentos_sst", "esocial", "exame_clinico")
    atual = db.row("SELECT * FROM cats WHERE id = ?", cid)
    if not atual:
        erro("CAT não encontrada.", 404)
    d = _dados_cat(body, atual)
    with db.tx() as c:
        c.execute(f"UPDATE cats SET {', '.join(k + ' = ?' for k in d)} WHERE id = ?", (*d.values(), cid))
        registrar(c, "Atualizou uma CAT.")
    novo = {**atual, **d}  # the accident's day or a death changes the S-2210's deadline; already sent, it becomes a rectification
    evento(evento_="S-2210", empresa_id=atual["empresa_id"], trabalhador_id=atual["trabalhador_id"], ref=f"cat:{cid}", referencia_em=novo["data_acidente"],
           prazo=normas.prazo_esocial("S-2210", novo["data_acidente"], obito=bool(novo["obito"])), retificar=any(atual[k] != v for k, v in d.items()))
    return {"ok": True}


@router.delete("/oc/cats/{cid}")
def apagar_cat(cid: int):
    exigir("documentos_sst", "esocial")
    if not db.value("SELECT 1 FROM cats WHERE id = ?", cid):
        erro("CAT não encontrada.", 404)
    if db.value("SELECT 1 FROM esocial_eventos WHERE ref = ? AND status = 'enviado'", f"cat:{cid}"):
        erro("Esta CAT já foi enviada ao eSocial: para corrigir, edite (o Navid prepara a retificação); para anular, use a exclusão (S-3000) "
             "no software de transmissão.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM esocial_eventos WHERE ref = ? AND status = 'pendente'", (f"cat:{cid}",))
        c.execute("DELETE FROM cats WHERE id = ?", (cid,))
        registrar(c, "Apagou uma CAT registrada por engano.")
    return {"ok": True}


# ------------------------------------------------------------------ eSocial: a fila dos eventos de SST
def _contrato_esocial(eid: int) -> bool:
    return db.loads(db.value("SELECT contrato FROM empresas WHERE id = ?", eid), {}).get("esocial", True) is not False


def evento(*, evento_: str, empresa_id: int, trabalhador_id: int | None, ref: str, referencia_em: str, prazo: date, retificar: bool = False) -> None:
    """Põe (ou atualiza, enquanto não foi enviado) um evento na fila, quando a clínica envia o eSocial da empresa. Um
    evento já enviado que mudou (a data, um ASO reaberto e concluído de novo, uma CAT corrigida) vira uma retificação
    na fila, ligada ao enviado (o recibo dele vai no XML)."""
    if not _contrato_esocial(empresa_id):
        return
    ex = db.row("SELECT * FROM esocial_eventos WHERE evento = ? AND ref = ?", evento_, ref)
    if ex and ex["status"] == "enviado":
        reaberto = ex["observacao"].startswith("Reaberto")
        if not (retificar or reaberto or ex["referencia_em"] != referencia_em):
            return
        prazo_r = max(prazo, hoje())  # a correction goes as soon as possible
        with db.tx() as c:
            pend = c.execute("SELECT id FROM esocial_eventos WHERE retifica_id = ? AND status = 'pendente'", (ex["id"],)).fetchone()
            if pend:
                c.execute("UPDATE esocial_eventos SET referencia_em = ?, prazo = ? WHERE id = ?", (referencia_em, prazo_r.isoformat(), pend["id"]))
            else:
                n = (c.execute("SELECT COUNT(*) FROM esocial_eventos WHERE retifica_id = ?", (ex["id"],)).fetchone()[0] or 0) + 1
                c.execute("INSERT INTO esocial_eventos (evento, empresa_id, trabalhador_id, ref, referencia_em, prazo, observacao, retifica_id, criado_em) "
                          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                          (evento_, empresa_id, trabalhador_id, f"{ref}:ret:{n}", referencia_em, prazo_r.isoformat(),
                           f"Retificação do evento enviado (recibo {ex['recibo'] or 'sem número anotado'}): os dados mudaram depois do envio.",
                           ex["id"], iso(db.now())))
            if reaberto:
                c.execute("UPDATE esocial_eventos SET observacao = 'Retificado: veja a retificação na fila.' WHERE id = ?", (ex["id"],))
        return
    with db.tx() as c:
        c.execute("INSERT INTO esocial_eventos (evento, empresa_id, trabalhador_id, ref, referencia_em, prazo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?) "
                  "ON CONFLICT(evento, ref) DO UPDATE SET referencia_em = excluded.referencia_em, prazo = excluded.prazo, observacao = '' "
                  "WHERE esocial_eventos.status = 'pendente'",
                  (evento_, empresa_id, trabalhador_id, ref, referencia_em, prazo.isoformat(), iso(db.now())))


def evento_s2220(aid: int) -> None:
    a = db.row("SELECT a.*, t.admissao FROM atendimentos a JOIN trabalhadores t ON t.id = a.trabalhador_id WHERE a.id = ?", aid)
    if not a or a["status"] != "concluido":
        return
    adm = a["admissao"] if a["tipo"] == "admissional" else None
    evento(evento_="S-2220", empresa_id=a["empresa_id"], trabalhador_id=a["trabalhador_id"], ref=f"atendimento:{aid}", referencia_em=a["aso_data"],
           prazo=normas.prazo_esocial("S-2220", a["aso_data"], admissao=adm))


def evento_s2240(tid: int) -> None:
    """As condições ambientais do trabalhador: na admissão e a cada mudança de função ou dos riscos dela."""
    t = db.row("SELECT * FROM trabalhadores WHERE id = ?", tid)
    if not t or t["status"] == "desligado" or not t["cargo_id"]:
        return
    # a new event when the agents the S-2240 reports change (an ergonomic or accident risk alone stays in the PGR)
    assinatura = "|".join(f"{r['tipo']}:{r['agente']}" for r in _agentes_s2240(t["cargo_id"])["agentes"] if r["tipo"] != "ausencia") or "sem riscos"
    chave = f"trabalhador:{tid}:{t['cargo_id']}:{hashlib.sha1(assinatura.encode()).hexdigest()[:8]}"
    ultimo = db.value("SELECT ref FROM esocial_eventos WHERE evento = 'S-2240' AND trabalhador_id = ? AND status != 'dispensado' AND retifica_id IS NULL "
                      "ORDER BY id DESC LIMIT 1", tid)
    if ultimo and (ultimo == chave or ultimo.startswith(chave + ":")):
        return  # the same function and the same agents as the last condition informed
    ref = chave if not db.value("SELECT 1 FROM esocial_eventos WHERE evento = 'S-2240' AND ref = ?", chave) else f"{chave}:{hoje().isoformat()}"
    # a new hire counts from the admission; someone who already worked there when the clinic took over (or a change), from today
    adm = normas.data(t["admissao"])
    primeiro = not db.value("SELECT 1 FROM esocial_eventos WHERE evento = 'S-2240' AND trabalhador_id = ?", tid)
    inicio = adm.isoformat() if primeiro and adm and adm >= hoje() - timedelta(days=45) else hoje().isoformat()
    evento(evento_="S-2240", empresa_id=t["empresa_id"], trabalhador_id=tid, ref=ref, referencia_em=inicio, prazo=normas.prazo_esocial("S-2240", inicio))


def _agentes_s2240(cargo_id: int | None) -> dict:
    """The S-2240 reports the harmful agents of Tabela 24 (physical, chemical and biological, the codes the PGR gave
    them); ergonomic and accident risks stay in the PGR. Without any agent, the absence code 09.01.001."""
    riscos = db.rows("SELECT tipo, agente, intensidade, tabela24 FROM cargo_riscos WHERE cargo_id = ? ORDER BY id", cargo_id) if cargo_id else []
    agentes = [r for r in riscos if r["tipo"] in ("fisico", "quimico", "biologico") or (r["tabela24"] and r["tipo"] not in ("ausencia", "ergonomico", "acidente"))]
    if not agentes:
        agentes = [{"tipo": "ausencia", "agente": "Ausência de agente nocivo", "intensidade": "", "tabela24": normas.AUSENCIA_AGENTE}]
    return {"agentes": agentes, "outros_riscos": [r["agente"] for r in riscos if r not in agentes and r["tipo"] != "ausencia"]}


def _evento_publico(ev: dict) -> dict:
    p = normas.data(ev["prazo"])
    dias = (p - hoje()).days if p else None
    return {**ev, "evento_nome": normas.ESOCIAL_EVENTOS.get(ev["evento"], ev["evento"]), "dias": dias,
            "situacao": ev["status"] if ev["status"] != "pendente" else ("atrasado" if dias is not None and dias < 0 else "urgente" if dias is not None and dias <= 5 else "pendente")}


@router.get("/oc/esocial")
def fila_esocial(status: str = "pendente", empresa_id: int | None = None, evento_: str = ""):
    exigir("esocial")
    sql, args = ("SELECT v.*, t.nome trabalhador, t.cpf, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM esocial_eventos v "
                 "JOIN empresas e ON e.id = v.empresa_id LEFT JOIN trabalhadores t ON t.id = v.trabalhador_id WHERE 1"), []
    if status in ("pendente", "enviado", "dispensado"):
        sql += " AND v.status = ?"
        args.append(status)
    if empresa_id:
        sql += " AND v.empresa_id = ?"
        args.append(empresa_id)
    if evento_ in normas.ESOCIAL_EVENTOS:
        sql += " AND v.evento = ?"
        args.append(evento_)
    eventos = [_evento_publico(v) for v in db.rows(sql + " ORDER BY v.status != 'pendente', v.prazo, v.id", *args)]
    sem_codigo = [x["nome"] for x in catalogo_exames() if x["ativo"] and x["chave"] != "clinico" and not x["tabela27"]
                  and db.value("SELECT 1 FROM atendimento_exames WHERE exame = ? AND status = 'realizado'", x["chave"])]
    return {"eventos": eventos, "tipos": normas.ESOCIAL_EVENTOS, "sem_codigo": sem_codigo,
            "nota": "O Navid prepara os eventos, os prazos e os rascunhos. Para transmitir pela empresa, a clínica usa a procuração eletrônica "
                    "do perfil \"eSocial – Grupo SST\" no e-CAC (o manual do eSocial não aceita a clínica guardar o certificado do cliente), "
                    "no software de transmissão."}


@router.post("/oc/esocial/{vid}/{acao}")
def acao_esocial(vid: int, acao: str, body: dict = Body(default={})):
    exigir("esocial")
    ev = db.row("SELECT * FROM esocial_eventos WHERE id = ?", vid)
    if not ev:
        erro("Evento não encontrado.", 404)
    if acao == "enviado":
        sets, args = "status = 'enviado', recibo = ?, enviado_em = ?", (txt(body.get("recibo"), 60), iso(db.now()))
    elif acao == "dispensar":
        sets, args = "status = 'dispensado', observacao = ?", (txt(body.get("motivo"), 300) or "Dispensado",)
    elif acao == "pendente":
        sets, args = "status = 'pendente', recibo = '', enviado_em = NULL, observacao = ''", ()
    else:
        erro("Ação desconhecida.", 404)
    with db.tx() as c:
        c.execute(f"UPDATE esocial_eventos SET {sets} WHERE id = ?", (*args, vid))
        registrar(c, f"Marcou o {ev['evento']} como {'enviado' if acao == 'enviado' else 'dispensado' if acao == 'dispensar' else 'pendente'}.")
    return {"ok": True}


def dados_s2220(aid: int) -> dict:
    a = db.row("SELECT * FROM atendimentos WHERE id = ?", aid)
    t = trabalhador_row(a["trabalhador_id"])
    e = empresa_row(a["empresa_id"])
    codigos = {x["chave"]: x["tabela27"] for x in catalogo_exames()}
    exames = []
    for x in db.rows("SELECT * FROM atendimento_exames WHERE atendimento_id = ? AND status = 'realizado' ORDER BY data, id", aid):
        v = db.loads(x["valores"], {})
        cls = v.get("classificacao") or {}
        ind = cls.get("ind_result") if x["exame"] == "audiometria" else (1 if x["resultado"] == "normal" else 2 if x["resultado"] == "alterado" else None)
        exames.append({"data": x["data"], "codigo": codigos.get(x["exame"]) or "", "obs": x["nome"] if not codigos.get(x["exame"]) else "",
                       "ord": cls.get("ord_exame") if x["exame"] == "audiometria" else None, "ind": ind, "nome": x["nome"]})
    med = db.loads(e["medico_pcmso"], {})
    return {"tp_insc": {"cnpj": 1, "cpf": 2, "caepf": 3, "cno": 4}.get(e["tipo_inscricao"], 1), "inscricao": e["inscricao"], "cpf": t["cpf"],
            "matricula": t["matricula"], "tipo": a["tipo"], "data_aso": a["aso_data"], "conclusao": a["conclusao"], "autoriza_resultado": bool(a["autoriza_resultado"]),
            "exames": exames, "medico": db.loads(a["medico"], {}), "responsavel": {"nome": med.get("nome"), "crm": med.get("crm"), "uf": med.get("uf"), "cpf": med.get("cpf")}}


def _xml_s2220(ev: dict) -> tuple[str, str, list[str]]:
    """(the file's name, the XML draft, what is missing) of a pending S-2220. The exams' results (indResult) only for
    the physician, and only with the worker's authorization."""
    d = dados_s2220(int(ev["ref"].split(":")[1]))
    if not pode("exame_clinico"):
        d["autoriza_resultado"] = False
    if ev.get("retifica_id"):
        d["retificar_recibo"] = db.value("SELECT recibo FROM esocial_eventos WHERE id = ?", ev["retifica_id"]) or ""
    faltam = [x for x, ok in (("CPF do colaborador", d["cpf"]), ("inscrição da empresa", d["inscricao"]), ("CRM do médico", (d["medico"] or {}).get("crm")),
                              ("matrícula do colaborador (a mesma do S-2200 da empresa)", d["matricula"])) if not ok] \
        + [f"código da Tabela 27 de {x['nome']}" for x in d["exames"] if not x["codigo"]] \
        + (["o eSocial identifica o empregador pelo CNPJ ou CPF: a empresa está cadastrada com CAEPF ou CNO"] if d["tp_insc"] in (3, 4) else []) \
        + (["o número do recibo do evento que esta retificação corrige"] if ev.get("retifica_id") and not d.get("retificar_recibo") else [])
    xml = normas.xml_s2220(d, sequencial=ev["id"] % 100000, agora=db.now())
    if faltam:
        xml = xml.replace("?>", "?>\n<!-- Atenção, falta: " + "; ".join(faltam) + " -->", 1)
    nome = f"S-2220-{normas.cpf_fmt(d['cpf']).replace('.', '').replace('-', '') or ev['id']}-{d['data_aso']}.xml"
    return nome, xml, faltam


@router.get("/oc/esocial/{vid}/xml")
def xml_evento(vid: int):
    """O rascunho do XML do S-2220 para conferir e transmitir pelo software do eSocial (sem assinatura)."""
    exigir("esocial")
    ev = db.row("SELECT * FROM esocial_eventos WHERE id = ?", vid)
    if not ev:
        erro("Evento não encontrado.", 404)
    if ev["evento"] != "S-2220":
        erro("O Navid gera o rascunho do XML do S-2220. Os dados do S-2210 e do S-2240 ficam na tela para o software de transmissão.", 409)
    if not db.value("SELECT 1 FROM atendimentos WHERE id = ?", int(ev["ref"].split(":")[1])):
        erro("O atendimento deste evento foi apagado: dispense o evento.", 409)
    nome, xml, _ = _xml_s2220(ev)
    return Response(xml, media_type="application/xml", headers={"Content-Disposition": f'attachment; filename="{nome}"', "Cache-Control": "no-store"})


@router.get("/oc/esocial-lote")
def lote_esocial(empresa_id: int | None = None):
    """Os rascunhos do S-2220 pendentes num ZIP, para importar de uma vez no software de transmissão, com um LEIA-ME
    do que falta em cada um (como o "eSocial em lote" das ferramentas do mercado)."""
    import io
    import zipfile
    exigir("esocial")
    sql, args = "SELECT * FROM esocial_eventos WHERE evento = 'S-2220' AND status = 'pendente'", []
    if empresa_id:
        sql += " AND empresa_id = ?"
        args.append(empresa_id)
    evs = [v for v in db.rows(sql + " ORDER BY prazo, id", *args) if db.value("SELECT 1 FROM atendimentos WHERE id = ?", int(v["ref"].split(":")[1]))]
    if not evs:
        erro("Nenhum S-2220 pendente para baixar.", 404)
    buf = io.BytesIO()
    linhas = ["Rascunhos do S-2220 (leiaute S-1.3) gerados pelo Navid, sem assinatura.",
              "Confira e transmita pelo software do eSocial com o certificado digital da empresa ou a procuração eletrônica.", ""]
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        usados: set[str] = set()
        for ev in evs:
            nome, xml, faltam = _xml_s2220(ev)
            if nome in usados:
                nome = nome.replace(".xml", f"-{ev['id']}.xml")
            usados.add(nome)
            z.writestr(nome, xml)
            linhas.append(f"{nome}: prazo {folhas.dmy(ev['prazo'])}" + (f"; falta {', '.join(faltam)}" if faltam else ""))
        z.writestr("LEIA-ME.txt", "\r\n".join(linhas) + "\r\n")
    with db.tx() as c:
        registrar(c, f"Baixou {len(evs)} rascunho(s) do S-2220 em lote.")
    return Response(buf.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="eSocial-S-2220-{db.now().date().isoformat()}.zip"', "Cache-Control": "no-store"})


@router.get("/oc/esocial/{vid}")
def ver_evento(vid: int):
    """Os dados do evento, para conferir ou digitar no software de transmissão."""
    exigir("esocial")
    ev = db.row("SELECT * FROM esocial_eventos WHERE id = ?", vid)
    if not ev:
        erro("Evento não encontrado.", 404)
    out = _evento_publico(ev)
    out["trabalhador"] = db.value("SELECT nome FROM trabalhadores WHERE id = ?", ev["trabalhador_id"]) if ev["trabalhador_id"] else ""
    out["empresa"] = db.value("SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) FROM empresas WHERE id = ?", ev["empresa_id"]) or ""
    tipo, rid = ev["ref"].split(":")[0], int(ev["ref"].split(":")[1])
    if ev["evento"] == "S-2220" and not db.value("SELECT 1 FROM atendimentos WHERE id = ?", rid):
        out["dados"] = None
        out["aviso"] = "O atendimento deste evento foi apagado: dispense o evento."
    elif ev["evento"] == "S-2220":
        out["dados"] = dados_s2220(rid)
        if not out["dados"]["autoriza_resultado"] or not pode("exame_clinico"):  # a result is clinical: the physician's
            for x in out["dados"]["exames"]:
                x["ind"] = None
    elif ev["evento"] == "S-2240":
        t = trabalhador_row(rid)
        out["dados"] = {"cpf": t["cpf"], "matricula": t["matricula"], "inicio": ev["referencia_em"],
                        "setor": db.value("SELECT nome FROM empresa_setores WHERE id = ?", t["setor_id"]) if t["setor_id"] else "",
                        "funcao": db.value("SELECT nome FROM empresa_cargos WHERE id = ?", t["cargo_id"]) if t["cargo_id"] else "",
                        "atividades": db.value("SELECT descricao FROM empresa_cargos WHERE id = ?", t["cargo_id"]) if t["cargo_id"] else "",
                        **_agentes_s2240(t["cargo_id"]),
                        "responsavel": db.loads(db.value("SELECT responsavel_pgr FROM empresas WHERE id = ?", t["empresa_id"]), {})}
    elif tipo == "cat":
        c = db.row("SELECT * FROM cats WHERE id = ?", rid) or {}
        out["dados"] = {k: v for k, v in c.items() if k != "clinico"}
        if pode("exame_clinico"):
            out["dados"]["clinico"] = db.loads(c.get("clinico"), {})
    return out
