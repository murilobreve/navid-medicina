"""Navid Medicina do Trabalho: as empresas clientes da clínica, a estrutura de cada uma (unidades, setores, funções,
os riscos de cada função e a matriz de exames do PCMSO), os colaboradores dessas empresas, os vencimentos dos exames,
a convocação e a importação de planilhas.

Quem pode o quê vem das chaves da equipe (equipe.py): o responsável pela clínica (papel 'psi') pode tudo; cada membro,
o que as suas chaves liberam. Os dados clínicos (triagem, exames, anamnese) ficam em atendimentos.py, com o sigilo de
cada área. A empresa cliente (papel 'empresa') usa as mesmas funções pelo portal (portal_empresa.py), sempre dentro
da própria empresa e das áreas do seu acesso."""

from __future__ import annotations

import base64
import binascii
import re
import urllib.parse
from datetime import date, timedelta

from fastapi import APIRouter, Body, HTTPException

from . import auth, db, equipe, normas
from .db import iso

router = APIRouter(prefix="/api")

MAX_IMPORTACAO = 5000  # linhas de uma planilha de colaboradores


# ------------------------------------------------------------------ quem pode
def eu() -> dict:
    u = auth.eu()
    if not u:
        raise HTTPException(401, "Entre com o seu e-mail e senha.")
    return u


def pode(*perms: str) -> bool:
    """O responsável pela clínica pode tudo; um membro da equipe, o que uma das chaves liberar; a empresa, nada daqui."""
    u = auth.eu()
    if not u or u["papel"] not in ("psi", "equipe"):
        return False
    return u["papel"] == "psi" or any(equipe.pode(p) for p in perms)


def exigir(*perms: str) -> None:
    if not pode(*perms):
        raise HTTPException(403, "Seu acesso não inclui essa área. Peça ao(à) responsável pela clínica.")


def master() -> bool:
    u = auth.eu()
    return bool(u) and u["papel"] == "psi"


def autor() -> str:
    u = auth.eu()
    return (u or {}).get("nome") or "Navid"


def registrar(c, texto: str) -> None:
    """Uma linha no registro do dia, com o nome de quem fez (a empresa, pelo portal, com o nome dela)."""
    u = auth.eu()
    if u and u["papel"] == "empresa":
        nome = db.value("SELECT razao_social FROM empresas WHERE id = (SELECT empresa_id FROM empresa_usuarios WHERE user_id = ?)", u["id"]) or "empresa"
        db.log(c, "empresa", f"{u['nome']} ({nome})", texto)
    else:
        db.log(c, "psi", autor(), texto)


def erro(msg: str, status: int = 422):
    raise HTTPException(status, msg)


def txt(v, n: int = 200) -> str:
    return re.sub(r"[ \t]+", " ", str(v if v is not None else "")).strip()[:n]


def texto_longo(v, n: int = 4000) -> str:
    return str(v if v is not None else "").strip()[:n]


def digitos(v) -> str:
    return re.sub(r"\D", "", str(v or ""))


def data_ou_none(v, nome: str, futuro: bool = True) -> str | None:
    if v in (None, ""):
        return None
    d = normas.data(v)
    if not d:
        erro(f"{nome}: escreva a data como dd/mm/aaaa.")
    if not futuro and d > hoje():
        erro(f"{nome} não pode ser depois de hoje.")
    if d.year < 1900 or d.year > 2100:
        erro(f"{nome}: confira o ano.")
    return d.isoformat()


def hoje() -> date:
    return db.now().date()


def inteiro(v, nome: str, lo: int, hi: int, vazio_ok: bool = True) -> int | None:
    if v in (None, "") and vazio_ok:
        return None
    try:
        n = int(float(str(v).replace(",", ".")))
    except (TypeError, ValueError):
        erro(f"{nome}: escreva um número.")
    if not lo <= n <= hi:
        erro(f"{nome}: escolha um número de {lo} a {hi}.")
    return n


def valor(v, nome: str, vazio_ok: bool = True) -> float | None:
    if v in (None, "") and vazio_ok:
        return None
    try:
        n = round(float(str(v).replace("R$", "").replace(".", "").replace(",", ".")) if isinstance(v, str) and "," in v else float(v), 2)
    except (TypeError, ValueError):
        erro(f"{nome}: escreva um valor em reais.")
    if n < 0 or n > 10_000_000:
        erro(f"{nome}: confira o valor.")
    return n


def email_ok(v) -> str:
    e = txt(v, 160).lower()
    if e and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", e):
        erro("Escreva um e-mail válido.")
    return e


def telefone_ok(v, nome: str = "O telefone") -> str:
    d = digitos(v)
    if d.startswith("55") and len(d) in (12, 13):
        d = d[2:]
    if d and len(d) not in (10, 11):
        erro(f"{nome}: escreva com o DDD (10 ou 11 números).")
    return d


def link_whatsapp(telefone: str, texto: str) -> str | None:
    d = digitos(telefone)
    if len(d) in (10, 11):
        d = "55" + d
    return f"https://wa.me/{d}?text={urllib.parse.quote(texto)}" if len(d) in (12, 13) else None


# ------------------------------------------------------------------ o catálogo de exames
def catalogo_exames() -> list[dict]:
    """Os exames do Navid com o preço e o código da Tabela 27 da clínica, e os exames que a clínica criou."""
    salvos = {r["chave"]: r for r in db.rows("SELECT * FROM exames_catalogo")}
    out = []
    for chave, (nome, grupo, area, preco) in normas.EXAMES.items():
        s = salvos.get(chave) or {}
        out.append({"chave": chave, "nome": nome, "grupo": grupo, "area": area,
                    "preco": s["preco"] if s.get("preco") is not None else preco,
                    "tabela27": s["tabela27"] if s.get("tabela27") is not None and chave in salvos else normas.TABELA27.get(chave, ""),
                    "preparo": s["preparo"] if s.get("preparo") is not None else normas.PREPARO.get(chave, ""),
                    "preparo_padrao": normas.PREPARO.get(chave, ""), "preparo_da_clinica": s.get("preparo") is not None,
                    "ativo": bool(s.get("ativo", 1)), "proprio": False})
    for chave, s in salvos.items():
        if chave not in normas.EXAMES:
            out.append({"chave": chave, "nome": s["nome"], "grupo": s["grupo"] or "outro", "area": s["area"] or "exames",
                        "preco": s["preco"] or 0.0, "tabela27": s["tabela27"] or "", "preparo": s["preparo"] or "", "preparo_padrao": "",
                        "preparo_da_clinica": True, "ativo": bool(s["ativo"]), "proprio": True})
    return out


def exame_info(chave: str) -> dict | None:
    return next((x for x in catalogo_exames() if x["chave"] == chave), None)


def preco_exame(chave: str, contrato: dict | None = None, catalogo: list[dict] | None = None) -> float:
    """O preço de um exame para uma empresa: o do contrato dela, senão o da tabela da clínica."""
    precos = (contrato or {}).get("precos") or {}
    if chave in precos:
        try:
            return float(precos[chave])
        except (TypeError, ValueError):
            pass
    info = next((x for x in (catalogo or catalogo_exames()) if x["chave"] == chave), None)
    return float(info["preco"] or 0) if info else 0.0


@router.get("/oc/catalogo")
def catalogo():
    """Tudo o que as telas precisam para montar os formulários: tipos de exame, riscos, aptidões, documentos, a tabela
    de exames da clínica, os critérios do PGR e as permissões do portal da empresa."""
    from . import portal_empresa  # it builds on this module
    return {
        "tipos_exame": [{"chave": k, "nome": v[0], "esocial": v[1], "quando": normas.QUANDO_EXAME[k]} for k, v in normas.TIPOS_EXAME.items()],
        "status": normas.STATUS_ATENDIMENTO, "situacoes": normas.SITUACOES,
        "tipos_risco": [{"chave": k, "nome": v[0], "cor": v[1]} for k, v in normas.TIPOS_RISCO.items()],
        "aptidoes": normas.APTIDOES, "exposicao": normas.EXPOSICAO, "grupos": normas.GRUPOS, "areas": normas.AREAS_EXAME,
        "probabilidade": normas.PROBABILIDADE, "severidade": normas.SEVERIDADE,
        "niveis": [{"ate": t, "nome": n, "tom": tom, "acao": a} for t, n, tom, a in normas.NIVEIS],
        "hierarquia": normas.HIERARQUIA, "status_acao": normas.STATUS_ACAO, "psicossociais": normas.PSICOSSOCIAIS,
        "documentos": [{"chave": k, "nome": v[0], "meses": v[1], "quem": v[2], "nota": v[3]} for k, v in normas.DOCUMENTOS_SST.items()],
        "status_doc": normas.STATUS_DOC, "motivos_afastamento": normas.MOTIVOS_AFASTAMENTO,
        "esocial": normas.ESOCIAL_EVENTOS, "exames": catalogo_exames(),
        "classes_audio": normas.CLASSES_AUDIO, "evolucao_audio": normas.EVOLUCAO_AUDIO,
        "freq_aerea": normas.FREQ_AEREA, "freq_ossea": normas.FREQ_OSSEA,
        "portal_permissoes": [{"chave": k, "nome": n} for k, n in portal_empresa.PERMISSOES.items()],
    }


@router.put("/oc/catalogo/exames/{chave}")
def mudar_exame_catalogo(chave: str, body: dict = Body(...)):
    """O preço, o código da Tabela 27 do eSocial, o preparo que a guia e o lembrete levam ao colaborador e se o exame
    aparece nas listas; o nome só de um exame da clínica."""
    exigir("configuracoes", "financeiro_caixa", "esocial", "pcmso", "atend_editar")
    atual = exame_info(chave)
    if not atual:
        erro("Exame não encontrado.", 404)
    if set(body) - {"preparo"} and not pode("configuracoes", "financeiro_caixa", "esocial", "pcmso"):
        erro("O seu acesso muda só o preparo do exame; preço, código do eSocial e se aparece ficam com quem cuida deles.", 403)
    salvo = db.row("SELECT preparo FROM exames_catalogo WHERE chave = ?", chave) or {}
    # null (or nothing) goes back to Navid's own text; "" is the clinic saying the exam needs no preparation
    preparo = (None if body["preparo"] is None else texto_longo(body["preparo"], 400)) if "preparo" in body else salvo.get("preparo")
    preco = valor(body["preco"], "O preço") if "preco" in body else atual["preco"]
    t27 = digitos(body["tabela27"])[:4] if "tabela27" in body else atual["tabela27"]
    ativo = int(bool(body["ativo"])) if "ativo" in body else int(atual["ativo"])
    nome = txt(body.get("nome"), 120) if atual["proprio"] and body.get("nome") else atual["nome"]
    with db.tx() as c:
        c.execute("INSERT INTO exames_catalogo (chave, nome, grupo, area, preco, tabela27, ativo, preparo) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                  "ON CONFLICT(chave) DO UPDATE SET nome = excluded.nome, preco = excluded.preco, tabela27 = excluded.tabela27, ativo = excluded.ativo, "
                  "preparo = excluded.preparo",
                  (chave, nome if atual["proprio"] else "", atual["grupo"] if atual["proprio"] else "", atual["area"] if atual["proprio"] else "",
                   preco, t27, ativo, preparo))
        registrar(c, f"Mudou o exame {nome} na tabela da clínica.")
    return exame_info(chave)


@router.post("/oc/catalogo/exames")
def criar_exame_catalogo(body: dict = Body(...)):
    exigir("configuracoes", "pcmso")
    nome = txt(body.get("nome"), 120)
    if len(nome) < 3:
        erro("Escreva o nome do exame.")
    grupo = body.get("grupo") if body.get("grupo") in normas.GRUPOS else "outro"
    area = body.get("area") if body.get("area") in normas.AREAS_EXAME else "exames"
    base = "x_" + re.sub(r"[^a-z0-9]+", "_", normas.sem_acento(nome)).strip("_")[:40]
    chave, n = base, 2
    while exame_info(chave):
        chave, n = f"{base}_{n}", n + 1
    with db.tx() as c:
        c.execute("INSERT INTO exames_catalogo (chave, nome, grupo, area, preco, tabela27, ativo, preparo) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
                  (chave, nome, grupo, area, valor(body.get("preco"), "O preço") or 0.0, digitos(body.get("tabela27"))[:4],
                   texto_longo(body.get("preparo"), 400)))
        registrar(c, f"Criou o exame {nome} na tabela da clínica.")
    return exame_info(chave)


# ------------------------------------------------------------------ empresas
TIPOS_INSCRICAO = {"cnpj": 1, "cpf": 2, "caepf": 3, "cno": 4}
PORTES = {"mei": "MEI", "me": "Microempresa", "epp": "Empresa de pequeno porte", "medio": "Médio porte", "grande": "Grande porte"}
STATUS_EMPRESA = {"ativa": "Ativa", "inativa": "Inativa", "proposta": "Proposta"}
MODELOS = {"por_exame": "Por exame realizado", "por_vida": "Mensalidade por colaborador (por vida)", "fixo": "Mensalidade fixa"}


def empresa_row(eid: int) -> dict:
    e = db.row("SELECT * FROM empresas WHERE id = ?", eid)
    if not e:
        erro("Empresa não encontrada.", 404)
    return e


def empresa_publica(e: dict) -> dict:
    out = {**e}
    for k in ("medico_pcmso", "responsavel_pgr", "contrato"):
        out[k] = db.loads(e.get(k), {})
    out["inscricao_fmt"] = normas.cnpj_fmt(e["inscricao"]) if e["inscricao"] else ""
    out["nome"] = e["nome_fantasia"] or e["razao_social"]
    out["grau_sugerido"] = normas.grau_sugerido(e["cnae"])
    return out


def _obj(v, campos: tuple[str, ...], n: int = 120) -> dict:
    v = v if isinstance(v, dict) else {}
    return {k: txt(v.get(k), n) for k in campos if v.get(k) not in (None, "")}


def _contrato(v) -> dict:
    v = v if isinstance(v, dict) else {}
    out: dict = {"modelo": v.get("modelo") if v.get("modelo") in MODELOS else "por_exame"}
    for k in ("valor_vida", "valor_fixo"):
        if v.get(k) not in (None, ""):
            out[k] = valor(v[k], "O valor do contrato")
    out["exames_inclusos"] = bool(v.get("exames_inclusos"))
    out["dia_vencimento"] = inteiro(v.get("dia_vencimento"), "O dia do vencimento", 1, 28) or 10
    for k in ("inicio", "fim"):
        if v.get(k):
            out[k] = data_ou_none(v[k], "A data do contrato")
    precos = {}
    for chave, p in (v.get("precos") or {}).items() if isinstance(v.get("precos"), dict) else []:
        if p not in (None, ""):
            precos[str(chave)[:60]] = valor(p, "O preço do exame")
    out["precos"] = precos
    servicos = []
    for s in (v.get("servicos") or [])[:50] if isinstance(v.get("servicos"), list) else []:
        if not isinstance(s, dict) or not txt(s.get("descricao")):
            continue
        comp = str(s.get("competencia") or "")
        if comp and not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", comp):
            erro("Serviço avulso: escolha o mês como AAAA-MM.")
        servicos.append({"descricao": txt(s["descricao"], 160), "valor": valor(s.get("valor"), "O valor do serviço") or 0.0,
                         "competencia": comp, "recorrente": bool(s.get("recorrente"))})
    out["servicos"] = servicos
    out["esocial"] = v.get("esocial", True) is not False
    out["observacoes"] = texto_longo(v.get("observacoes"), 1000)
    return out


def dados_empresa(body: dict, atual: dict | None = None) -> dict:
    base = {**(atual or {}), **{k: v for k, v in body.items()}}
    out: dict = {}
    out["razao_social"] = txt(base.get("razao_social"), 160)
    if len(out["razao_social"]) < 2:
        erro("Escreva a razão social da empresa.")
    out["nome_fantasia"] = txt(base.get("nome_fantasia"), 120)
    tipo = base.get("tipo_inscricao") or "cnpj"
    if tipo not in TIPOS_INSCRICAO:
        erro("Tipo de inscrição: CNPJ, CPF, CAEPF ou CNO.")
    out["tipo_inscricao"] = tipo
    insc = normas.so_cnpj(base.get("inscricao")) if tipo == "cnpj" else digitos(base.get("inscricao"))
    if insc:
        if tipo == "cnpj" and not normas.cnpj_valido(insc):
            erro("Confira o CNPJ: os dígitos não batem.")
        if tipo == "cpf" and not normas.cpf_valido(insc):
            erro("Confira o CPF: os dígitos não batem.")
        if tipo in ("caepf", "cno") and len(insc) not in (12, 14):
            erro("Confira o número da inscrição.")
        dono = db.value("SELECT id FROM empresas WHERE inscricao = ? AND id != ?", insc, (atual or {}).get("id") or 0)
        if dono:
            erro("Já existe uma empresa com essa inscrição.", 409)
    out["inscricao"] = insc
    out["cnae"] = digitos(base.get("cnae"))[:7]
    gr = inteiro(base.get("grau_risco"), "O grau de risco", 1, 4)
    out["grau_risco"] = gr if gr else (normas.grau_sugerido(out["cnae"]) if "grau_risco" not in body or body.get("grau_risco") in (None, "") else None)
    if atual and "grau_risco" not in body:
        out["grau_risco"] = atual.get("grau_risco")
    out["atividade"] = txt(base.get("atividade"), 300)
    out["porte"] = base.get("porte") if base.get("porte") in PORTES else ""
    out["num_trabalhadores"] = inteiro(base.get("num_trabalhadores"), "O número de colaboradores", 0, 1_000_000)
    for k, n in (("cep", 9), ("logradouro", 160), ("numero", 20), ("complemento", 80), ("bairro", 80), ("cidade", 80)):
        out[k] = txt(base.get(k), n)
    out["cep"] = digitos(out["cep"])[:8]
    out["uf"] = txt(base.get("uf"), 2).upper()
    out["telefone"] = telefone_ok(base.get("telefone"))
    out["email"] = email_ok(base.get("email"))
    out["contato_nome"] = txt(base.get("contato_nome"), 120)
    out["contato_cargo"] = txt(base.get("contato_cargo"), 80)
    out["contato_telefone"] = telefone_ok(base.get("contato_telefone"), "O celular do contato")
    out["contato_email"] = email_ok(base.get("contato_email"))
    out["medico_pcmso"] = db.dumps(_obj(db.loads(base["medico_pcmso"], {}) if isinstance(base.get("medico_pcmso"), str) else base.get("medico_pcmso"),
                                        ("nome", "crm", "uf", "cpf")))
    out["responsavel_pgr"] = db.dumps(_obj(db.loads(base["responsavel_pgr"], {}) if isinstance(base.get("responsavel_pgr"), str) else base.get("responsavel_pgr"),
                                           ("nome", "registro", "conselho", "cpf")))
    contrato = db.loads(base["contrato"], {}) if isinstance(base.get("contrato"), str) else base.get("contrato")
    out["contrato"] = db.dumps(_contrato(contrato))
    out["status"] = base.get("status") if base.get("status") in STATUS_EMPRESA else "ativa"
    out["observacoes"] = texto_longo(base.get("observacoes"), 2000)
    return out


def criar_empresa(body: dict) -> int:
    d = dados_empresa(body)
    agora = iso(db.now())
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO empresas ({', '.join(d)}, criado_em) VALUES ({', '.join('?' * len(d))}, ?)", (*d.values(), agora))
        registrar(c, f"Cadastrou a empresa {d['razao_social']}.")
    return cur.lastrowid


def _contagens() -> dict[int, dict]:
    """Por empresa: colaboradores ativos, atendimentos em aberto e pedidos do portal."""
    out: dict[int, dict] = {}
    for r in db.rows("SELECT empresa_id, SUM(status != 'desligado') ativos, COUNT(*) total FROM trabalhadores GROUP BY empresa_id"):
        out.setdefault(r["empresa_id"], {}).update(ativos=r["ativos"] or 0, total=r["total"] or 0)
    for r in db.rows("SELECT empresa_id, SUM(status = 'solicitado') pedidos, SUM(status IN ('agendado', 'aguardando', 'em_atendimento')) abertos "
                     "FROM atendimentos GROUP BY empresa_id"):
        out.setdefault(r["empresa_id"], {}).update(pedidos=r["pedidos"] or 0, abertos=r["abertos"] or 0)
    return out


@router.get("/oc/empresas")
def listar_empresas(busca: str = "", status: str = ""):
    exigir("empresas_ver", "atend_ver", "atend_editar", "pcmso", "pgr", "documentos_sst", "esocial", "financeiro_ver", "portal_empresas", "exame_clinico")
    sql, args = "SELECT * FROM empresas WHERE 1", []
    if status in STATUS_EMPRESA:
        sql += " AND status = ?"
        args.append(status)
    linhas = db.rows(sql + " ORDER BY COALESCE(NULLIF(nome_fantasia, ''), razao_social) COLLATE NOCASE", *args)
    termo = normas.sem_acento(busca.strip())
    if termo:
        so = normas.so_cnpj(busca)
        linhas = [e for e in linhas if termo in normas.sem_acento(e["razao_social"] + " " + e["nome_fantasia"]) or (len(so) >= 3 and so in e["inscricao"])]
    cont = _contagens()
    sits = situacoes() if linhas else {}
    por_empresa: dict[int, dict] = {}
    for tid, s in sits.items():
        k = por_empresa.setdefault(s["empresa_id"], {"vencidos": 0, "vencendo": 0, "sem_aso": 0, "pendentes": 0})
        if s["situacao"] in ("vencido",):
            k["vencidos"] += 1
        elif s["situacao"] == "vencendo":
            k["vencendo"] += 1
        elif s["situacao"] == "sem_aso":
            k["sem_aso"] += 1
        elif s["situacao"] == "pendente":
            k["pendentes"] += 1
    out = []
    for e in linhas:
        p = empresa_publica(e)
        out.append({"id": e["id"], "nome": p["nome"], "razao_social": e["razao_social"], "nome_fantasia": e["nome_fantasia"],
                     "inscricao_fmt": p["inscricao_fmt"], "cidade": e["cidade"], "uf": e["uf"], "grau_risco": e["grau_risco"], "status": e["status"],
                     "contato_nome": e["contato_nome"], "contato_telefone": e["contato_telefone"], "modelo": p["contrato"].get("modelo"),
                     **{"ativos": 0, "total": 0, "pedidos": 0, "abertos": 0, **cont.get(e["id"], {})},
                     **{"vencidos": 0, "vencendo": 0, "sem_aso": 0, "pendentes": 0, **por_empresa.get(e["id"], {})}})
    return {"empresas": out, "modelos": MODELOS, "portes": PORTES, "status": STATUS_EMPRESA}


@router.post("/oc/empresas")
def nova_empresa(body: dict = Body(...)):
    exigir("empresas_editar")
    return {"id": criar_empresa(body)}


def estrutura(eid: int) -> dict:
    """Unidades, setores e funções da empresa, cada função com os seus riscos e a sua matriz de exames."""
    cargos = db.rows("SELECT * FROM empresa_cargos WHERE empresa_id = ? ORDER BY nome COLLATE NOCASE", eid)
    riscos: dict[int, list] = {}
    for r in db.rows("SELECT r.* FROM cargo_riscos r JOIN empresa_cargos c ON c.id = r.cargo_id WHERE c.empresa_id = ? ORDER BY r.id", eid):
        riscos.setdefault(r["cargo_id"], []).append(r)
    catalogo_ = {x["chave"]: x for x in catalogo_exames()}
    exames: dict[int, list] = {}
    for r in db.rows("SELECT x.* FROM cargo_exames x JOIN empresa_cargos c ON c.id = x.cargo_id WHERE c.empresa_id = ? ORDER BY x.id", eid):
        info = catalogo_.get(r["exame"]) or {}
        exames.setdefault(r["cargo_id"], []).append({**r, "nome": info.get("nome") or r["exame"], "area": info.get("area") or "exames",
                                                     "admissional": bool(r["admissional"]), "retorno": bool(r["retorno"]),
                                                     "mudanca": bool(r["mudanca"]), "demissional": bool(r["demissional"])})
    n_trab = {r["cargo_id"]: r["n"] for r in db.rows("SELECT cargo_id, COUNT(*) n FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado' "
                                                       "GROUP BY cargo_id", eid)}
    n_setor = {r["setor_id"]: r["n"] for r in db.rows("SELECT setor_id, COUNT(*) n FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado' "
                                                        "GROUP BY setor_id", eid)}
    return {
        "unidades": db.rows("SELECT * FROM empresa_unidades WHERE empresa_id = ? ORDER BY nome COLLATE NOCASE", eid),
        "setores": [{**s, "trabalhadores": n_setor.get(s["id"], 0)} for s in
                    db.rows("SELECT * FROM empresa_setores WHERE empresa_id = ? ORDER BY nome COLLATE NOCASE", eid)],
        "cargos": [{**c, "aptidoes": db.loads(c["aptidoes"], []), "riscos": riscos.get(c["id"], []), "exames": exames.get(c["id"], []),
                    "trabalhadores": n_trab.get(c["id"], 0)} for c in cargos],
    }


@router.get("/oc/empresas/{eid}")
def ver_empresa(eid: int):
    exigir("empresas_ver", "atend_ver", "atend_editar", "pcmso", "pgr", "documentos_sst", "esocial", "financeiro_ver", "portal_empresas", "exame_clinico")
    e = empresa_publica(empresa_row(eid))
    cont = _contagens().get(eid, {})
    sits = situacoes("t.empresa_id = ?", (eid,))
    resumo = {k: 0 for k in normas.SITUACOES}
    for s in sits.values():
        resumo[s["situacao"]] = resumo.get(s["situacao"], 0) + 1
    out = {**e, **estrutura(eid), "contagens": {"ativos": 0, "total": 0, "pedidos": 0, "abertos": 0, **cont}, "situacoes": resumo,
           "solicitacoes": db.rows("SELECT s.*, t.nome trabalhador FROM empresa_solicitacoes s LEFT JOIN trabalhadores t ON t.id = s.trabalhador_id "
                                   "WHERE s.empresa_id = ? ORDER BY s.status = 'resolvida', s.id DESC LIMIT 100", eid),
           "documentos": db.rows("SELECT id, tipo, titulo, status, emitido_em, validade FROM sst_documentos WHERE empresa_id = ? ORDER BY COALESCE(validade, '9999')", eid),
           "pode": {"editar": pode("empresas_editar"), "financeiro": pode("financeiro_ver"), "portal": pode("portal_empresas"),
                    "pcmso": pode("pcmso"), "pgr": pode("pgr")}}
    if not pode("financeiro_ver", "empresas_editar"):
        out["contrato"] = {"modelo": e["contrato"].get("modelo")}
    return out


@router.patch("/oc/empresas/{eid}")
def editar_empresa(eid: int, body: dict = Body(...)):
    if set(body) - {"medico_pcmso", "responsavel_pgr"}:
        exigir("empresas_editar")
    else:
        exigir("empresas_editar", "pcmso", "pgr")
    atual = empresa_row(eid)
    d = dados_empresa(body, atual)
    with db.tx() as c:
        c.execute(f"UPDATE empresas SET {', '.join(k + ' = ?' for k in d)}, atualizado_em = ? WHERE id = ?", (*d.values(), iso(db.now()), eid))
        registrar(c, f"Atualizou o cadastro da empresa {d['razao_social']}.")
    return ver_empresa(eid)


@router.delete("/oc/empresas/{eid}")
def apagar_empresa(eid: int):
    """Só sem histórico: uma empresa com exames feitos fica inativa (o prontuário guarda 20 anos, NR-7)."""
    exigir("empresas_editar")
    e = empresa_row(eid)
    if (db.value("SELECT 1 FROM atendimentos WHERE empresa_id = ? AND status = 'concluido'", eid) or db.value("SELECT 1 FROM faturas WHERE empresa_id = ?", eid)
            or db.value("SELECT 1 FROM cats WHERE empresa_id = ?", eid) or db.value("SELECT 1 FROM esocial_eventos WHERE empresa_id = ? AND status = 'enviado'", eid)):
        erro("Esta empresa tem exames, faturas, CAT ou eventos enviados ao eSocial: o histórico fica guardado. Marque como inativa.", 409)
    if not master():
        erro("Só o(a) responsável pela clínica apaga uma empresa.", 403)
    emails = [r["email"] for r in db.rows("SELECT u.email FROM users u JOIN empresa_usuarios a ON a.user_id = u.id WHERE a.empresa_id = ?", eid)]
    with db.tx() as c:
        c.execute("DELETE FROM users WHERE id IN (SELECT user_id FROM empresa_usuarios WHERE empresa_id = ?)", (eid,))
        c.execute("DELETE FROM empresas WHERE id = ?", (eid,))
        registrar(c, f"Apagou a empresa {e['razao_social']}.")
    from . import central
    for em in emails:
        central.tirar_conta(em, auth.slug_atual())
    return {"ok": True}


# ------------------------------------------------------------------ a estrutura: unidades, setores, funções
def _da_empresa(tabela: str, rid: int, nome: str) -> dict:
    assert tabela in ("empresa_unidades", "empresa_setores", "empresa_cargos")
    r = db.row(f"SELECT * FROM {tabela} WHERE id = ?", rid)
    if not r:
        erro(f"{nome} não encontrado(a).", 404)
    return r


def _id_da_empresa(tabela: str, rid, eid: int, nome: str) -> int | None:
    if rid in (None, "", 0):
        return None
    try:
        rid = int(rid)
    except (TypeError, ValueError):
        erro(f"{nome}: escolha da lista.")
    if not db.value(f"SELECT 1 FROM {tabela} WHERE id = ? AND empresa_id = ?", rid, eid):
        erro(f"{nome}: escolha um(a) desta empresa.")
    return rid


def criar_unidade(eid: int, body: dict) -> int:
    empresa_row(eid)
    nome = txt(body.get("nome"), 120)
    if not nome:
        erro("Escreva o nome da unidade.")
    with db.tx() as c:
        cur = c.execute("INSERT INTO empresa_unidades (empresa_id, nome, inscricao, endereco, cidade, uf) VALUES (?, ?, ?, ?, ?, ?)",
                        (eid, nome, digitos(body.get("inscricao"))[:14], txt(body.get("endereco"), 200), txt(body.get("cidade"), 80), txt(body.get("uf"), 2).upper()))
        registrar(c, f"Criou a unidade {nome}.")
    return cur.lastrowid


@router.post("/oc/empresas/{eid}/unidades")
def nova_unidade(eid: int, body: dict = Body(...)):
    exigir("empresas_editar")
    return {"id": criar_unidade(eid, body)}


@router.patch("/oc/unidades/{uid}")
def editar_unidade(uid: int, body: dict = Body(...)):
    exigir("empresas_editar")
    u = _da_empresa("empresa_unidades", uid, "Unidade")
    d = {"nome": txt(body.get("nome", u["nome"]), 120) or u["nome"], "inscricao": digitos(body.get("inscricao", u["inscricao"]))[:14],
         "endereco": txt(body.get("endereco", u["endereco"]), 200), "cidade": txt(body.get("cidade", u["cidade"]), 80),
         "uf": txt(body.get("uf", u["uf"]), 2).upper(), "ativa": int(bool(body.get("ativa", u["ativa"])))}
    with db.tx() as c:
        c.execute(f"UPDATE empresa_unidades SET {', '.join(k + ' = ?' for k in d)} WHERE id = ?", (*d.values(), uid))
        registrar(c, f"Atualizou a unidade {d['nome']}.")
    return {"ok": True}


@router.delete("/oc/unidades/{uid}")
def apagar_unidade(uid: int):
    exigir("empresas_editar")
    u = _da_empresa("empresa_unidades", uid, "Unidade")
    if db.value("SELECT 1 FROM trabalhadores WHERE unidade_id = ?", uid):
        erro("Há colaboradores nesta unidade. Mude-os antes, ou desative a unidade.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM empresa_unidades WHERE id = ?", (uid,))
        registrar(c, f"Apagou a unidade {u['nome']}.")
    return {"ok": True}


def criar_setor(eid: int, body: dict) -> int:
    empresa_row(eid)
    nome = txt(body.get("nome"), 120)
    if not nome:
        erro("Escreva o nome do setor.")
    if db.value("SELECT 1 FROM empresa_setores WHERE empresa_id = ? AND nome = ? COLLATE NOCASE", eid, nome):
        erro("Já existe um setor com esse nome.", 409)
    unidade = _id_da_empresa("empresa_unidades", body.get("unidade_id"), eid, "A unidade")
    with db.tx() as c:
        cur = c.execute("INSERT INTO empresa_setores (empresa_id, unidade_id, nome, descricao) VALUES (?, ?, ?, ?)",
                        (eid, unidade, nome, texto_longo(body.get("descricao"), 2000)))
        registrar(c, f"Criou o setor {nome}.")
    return cur.lastrowid


@router.post("/oc/empresas/{eid}/setores")
def novo_setor(eid: int, body: dict = Body(...)):
    exigir("empresas_editar", "pgr")
    return {"id": criar_setor(eid, body)}


@router.patch("/oc/setores/{sid}")
def editar_setor(sid: int, body: dict = Body(...)):
    exigir("empresas_editar", "pgr")
    s = _da_empresa("empresa_setores", sid, "Setor")
    nome = txt(body.get("nome", s["nome"]), 120) or s["nome"]
    if db.value("SELECT 1 FROM empresa_setores WHERE empresa_id = ? AND nome = ? COLLATE NOCASE AND id != ?", s["empresa_id"], nome, sid):
        erro("Já existe um setor com esse nome.", 409)
    unidade = _id_da_empresa("empresa_unidades", body.get("unidade_id", s["unidade_id"]), s["empresa_id"], "A unidade")
    with db.tx() as c:
        c.execute("UPDATE empresa_setores SET nome = ?, unidade_id = ?, descricao = ?, ativo = ? WHERE id = ?",
                  (nome, unidade, texto_longo(body.get("descricao", s["descricao"]), 2000), int(bool(body.get("ativo", s["ativo"]))), sid))
        registrar(c, f"Atualizou o setor {nome}.")
    return {"ok": True}


@router.delete("/oc/setores/{sid}")
def apagar_setor(sid: int):
    exigir("empresas_editar", "pgr")
    s = _da_empresa("empresa_setores", sid, "Setor")
    if db.value("SELECT 1 FROM trabalhadores WHERE setor_id = ?", sid):
        erro("Há colaboradores neste setor. Mude-os antes, ou desative o setor.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM empresa_setores WHERE id = ?", (sid,))
        registrar(c, f"Apagou o setor {s['nome']}.")
    return {"ok": True}


def _aptidoes(v) -> list[str]:
    return [a for a in (v if isinstance(v, list) else []) if a in normas.APTIDOES]


def criar_cargo(eid: int, body: dict) -> int:
    empresa_row(eid)
    nome = txt(body.get("nome"), 120)
    if not nome:
        erro("Escreva o nome da função.")
    setor = _id_da_empresa("empresa_setores", body.get("setor_id"), eid, "O setor")
    if db.value("SELECT 1 FROM empresa_cargos WHERE empresa_id = ? AND nome = ? COLLATE NOCASE AND COALESCE(setor_id, 0) = ?", eid, nome, setor or 0):
        erro("Já existe essa função neste setor.", 409)
    with db.tx() as c:
        cur = c.execute("INSERT INTO empresa_cargos (empresa_id, setor_id, nome, cbo, descricao, ghe, aptidoes, periodicidade_clinica) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (eid, setor, nome, digitos(body.get("cbo"))[:6], texto_longo(body.get("descricao"), 3000), txt(body.get("ghe"), 60),
                         db.dumps(_aptidoes(body.get("aptidoes"))),
                         inteiro(body.get("periodicidade_clinica"), "A periodicidade", 1, 24) if pode("pcmso") else None))
        registrar(c, f"Criou a função {nome}.")
    return cur.lastrowid


@router.post("/oc/empresas/{eid}/cargos")
def novo_cargo(eid: int, body: dict = Body(...)):
    exigir("empresas_editar", "pgr", "pcmso")
    return {"id": criar_cargo(eid, body)}


@router.patch("/oc/cargos/{cid}")
def editar_cargo(cid: int, body: dict = Body(...)):
    exigir("empresas_editar", "pgr", "pcmso")
    k = _da_empresa("empresa_cargos", cid, "Função")
    if "periodicidade_clinica" in body:
        exigir("pcmso")
    setor = _id_da_empresa("empresa_setores", body.get("setor_id", k["setor_id"]), k["empresa_id"], "O setor")
    d = {"nome": txt(body.get("nome", k["nome"]), 120) or k["nome"], "setor_id": setor, "cbo": digitos(body.get("cbo", k["cbo"]))[:6],
         "descricao": texto_longo(body.get("descricao", k["descricao"]), 3000), "ghe": txt(body.get("ghe", k["ghe"]), 60),
         "aptidoes": db.dumps(_aptidoes(body["aptidoes"])) if "aptidoes" in body else k["aptidoes"],
         "periodicidade_clinica": inteiro(body["periodicidade_clinica"], "A periodicidade", 1, 24) if "periodicidade_clinica" in body else k["periodicidade_clinica"],
         "ativo": int(bool(body.get("ativo", k["ativo"])))}
    with db.tx() as c:
        c.execute(f"UPDATE empresa_cargos SET {', '.join(x + ' = ?' for x in d)} WHERE id = ?", (*d.values(), cid))
        registrar(c, f"Atualizou a função {d['nome']}.")
    return {"ok": True}


@router.delete("/oc/cargos/{cid}")
def apagar_cargo(cid: int):
    exigir("empresas_editar", "pgr", "pcmso")
    k = _da_empresa("empresa_cargos", cid, "Função")
    if db.value("SELECT 1 FROM trabalhadores WHERE cargo_id = ?", cid):
        erro("Há colaboradores nesta função. Mude-os antes, ou desative a função.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM empresa_cargos WHERE id = ?", (cid,))
        registrar(c, f"Apagou a função {k['nome']}.")
    return {"ok": True}


def definir_riscos(cid: int, riscos: list) -> None:
    k = _da_empresa("empresa_cargos", cid, "Função")
    linhas = []
    for r in (riscos or [])[:60]:
        if not isinstance(r, dict):
            continue
        tipo = r.get("tipo")
        if tipo not in normas.TIPOS_RISCO:
            erro("Tipo de risco: físico, químico, biológico, ergonômico, acidente, psicossocial ou ausência de risco.")
        agente = txt(r.get("agente"), 160) or (normas.TIPOS_RISCO["ausencia"][0] if tipo == "ausencia" else "")
        if not agente:
            erro("Escreva o agente ou o fator de risco.")
        linhas.append((cid, tipo, agente, txt(r.get("fonte"), 200), txt(r.get("intensidade"), 120),
                       txt(r.get("tabela24") or (normas.AUSENCIA_AGENTE if tipo == "ausencia" else ""), 12), r.get("pgr_risco_id")))
    with db.tx() as c:
        c.execute("DELETE FROM cargo_riscos WHERE cargo_id = ?", (cid,))
        c.executemany("INSERT INTO cargo_riscos (cargo_id, tipo, agente, fonte, intensidade, tabela24, pgr_risco_id) VALUES (?, ?, ?, ?, ?, ?, ?)", linhas)
        registrar(c, f"Atualizou os riscos da função {k['nome']} ({len(linhas)}).")


@router.put("/oc/cargos/{cid}/riscos")
def riscos_do_cargo(cid: int, body: dict = Body(...)):
    exigir("pgr", "pcmso", "empresas_editar")
    definir_riscos(cid, body.get("riscos"))
    from . import sst  # the workers of this function: a new S-2240 when the agents it reports changed
    for t in db.rows("SELECT id FROM trabalhadores WHERE cargo_id = ? AND status != 'desligado'", cid):
        sst.evento_s2240(t["id"])
    return {"ok": True}


def definir_exames(cid: int, exames: list) -> None:
    k = _da_empresa("empresa_cargos", cid, "Função")
    cat = {x["chave"] for x in catalogo_exames()}
    linhas, vistos = [], set()
    for x in (exames or [])[:60]:
        if not isinstance(x, dict) or x.get("exame") not in cat or x["exame"] in vistos or x["exame"] == "clinico":
            continue
        vistos.add(x["exame"])
        linhas.append((cid, x["exame"], int(bool(x.get("admissional", True))), inteiro(x.get("periodico_meses"), "A periodicidade", 0, 60) or 0,
                       int(bool(x.get("retorno"))), int(bool(x.get("mudanca", True))), int(bool(x.get("demissional"))), txt(x.get("observacao"), 300)))
    with db.tx() as c:
        c.execute("DELETE FROM cargo_exames WHERE cargo_id = ?", (cid,))
        c.executemany("INSERT INTO cargo_exames (cargo_id, exame, admissional, periodico_meses, retorno, mudanca, demissional, observacao) "
                      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", linhas)
        registrar(c, f"Atualizou os exames do PCMSO da função {k['nome']} ({len(linhas)}).")


@router.put("/oc/cargos/{cid}/exames")
def exames_do_cargo(cid: int, body: dict = Body(...)):
    """A matriz do PCMSO de uma função: cada exame complementar, em que exames ocupacionais entra e a periodicidade."""
    exigir("pcmso")
    definir_exames(cid, body.get("exames"))
    if "periodicidade_clinica" in body:
        editar_cargo(cid, {"periodicidade_clinica": body["periodicidade_clinica"]})
    return {"ok": True}


@router.get("/oc/cargos/{cid}/sugestoes")
def sugestoes_do_cargo(cid: int):
    """Os exames que os agentes de risco e as aptidões da função costumam pedir, com a fonte de cada um."""
    exigir("pcmso", "pgr", "empresas_ver")
    k = _da_empresa("empresa_cargos", cid, "Função")
    agentes = [r["agente"] + " " + r["fonte"] for r in db.rows("SELECT agente, fonte FROM cargo_riscos WHERE cargo_id = ?", cid)]
    expostos = db.value("SELECT COUNT(*) FROM cargo_riscos WHERE cargo_id = ? AND tipo != 'ausencia'", cid) or 0
    return {"sugestoes": normas.sugerir_exames(agentes + [k["nome"], k["descricao"]], db.loads(k["aptidoes"], [])),
            "periodicidade_clinica": normas.meses_clinico(expostos > 0, k["periodicidade_clinica"]),
            "regra": "NR-7: exame clínico a cada 12 meses para expostos a riscos que pedem controle médico, a cada 24 para os demais."}


# ------------------------------------------------------------------ colaboradores (os trabalhadores das empresas)
STATUS_TRAB = {"ativo": "Ativo", "afastado": "Afastado", "desligado": "Desligado"}


def trabalhador_row(tid: int) -> dict:
    t = db.row("SELECT * FROM trabalhadores WHERE id = ?", tid)
    if not t:
        erro("Colaborador não encontrado.", 404)
    return t


def dentro(t: dict, restricao: dict | None) -> bool:
    """Se o colaborador está nas áreas de um acesso do portal ({setores, unidades}; listas vazias: todas)."""
    if not restricao:
        return True
    s, u = restricao.get("setores") or [], restricao.get("unidades") or []
    return (not s or t.get("setor_id") in s) and (not u or t.get("unidade_id") in u)


def _achar_ou_criar(c, tabela: str, eid: int, nome: str, extra: dict | None = None) -> int:
    assert tabela in ("empresa_setores", "empresa_cargos", "empresa_unidades")
    alvo = normas.sem_acento(" ".join(nome.split()))  # "Producao" and "Produção", "Acougueiro" and "Açougueiro" are the same
    for r in c.execute(f"SELECT id, nome FROM {tabela} WHERE empresa_id = ?", (eid,)).fetchall():
        if normas.sem_acento(" ".join(r["nome"].split())) == alvo:
            return r["id"]
    campos = {"empresa_id": eid, "nome": nome, **(extra or {})}
    return c.execute(f"INSERT INTO {tabela} ({', '.join(campos)}) VALUES ({', '.join('?' * len(campos))})", tuple(campos.values())).lastrowid


def dados_trabalhador(body: dict, eid: int, atual: dict | None = None) -> dict:
    """Os campos do colaborador, conferidos. setor e cargo podem vir pelo nome (criados se não existirem)."""
    base = {**(atual or {}), **body}
    d: dict = {}
    d["nome"] = txt(base.get("nome"), 160)
    if len(d["nome"]) < 3:
        erro("Escreva o nome completo do colaborador.")
    cpf = digitos(base.get("cpf"))
    if cpf:
        if not normas.cpf_valido(cpf):
            erro(f"Confira o CPF de {d['nome']}: os dígitos não batem.")
        if db.value("SELECT 1 FROM trabalhadores WHERE empresa_id = ? AND cpf = ? AND id != ?", eid, cpf, (atual or {}).get("id") or 0):
            erro(f"Já existe um colaborador com o CPF {normas.cpf_fmt(cpf)} nesta empresa.", 409)
    d["cpf"] = cpf
    d["nascimento"] = data_ou_none(base.get("nascimento"), "A data de nascimento", futuro=False)
    if d["nascimento"]:
        anos = normas.idade(d["nascimento"], hoje())
        if anos is not None and not 14 <= anos <= 100:
            erro("Confira a data de nascimento (a idade ficou fora de 14 a 100 anos).")
    sexo = normas.sem_acento(str(base.get("sexo") or ""))[:1].upper()
    d["sexo"] = sexo if sexo in ("M", "F") else ""
    d["matricula"] = txt(base.get("matricula"), 30)
    d["admissao"] = data_ou_none(base.get("admissao"), "A data de admissão")
    d["desligamento"] = data_ou_none(base.get("desligamento"), "A data de desligamento")
    if d["admissao"] and d["desligamento"] and d["desligamento"] < d["admissao"]:
        erro("O desligamento não pode ser antes da admissão.")
    d["unidade_id"] = _id_da_empresa("empresa_unidades", base.get("unidade_id"), eid, "A unidade")
    d["setor_id"] = _id_da_empresa("empresa_setores", base.get("setor_id"), eid, "O setor")
    d["cargo_id"] = _id_da_empresa("empresa_cargos", base.get("cargo_id"), eid, "A função")
    d["_setor_nome"] = txt(body.get("setor"), 120) if not body.get("setor_id") else ""
    if d["cargo_id"] and not d["setor_id"] and not d["_setor_nome"]:  # the function's own setor, when none was said
        d["setor_id"] = db.value("SELECT setor_id FROM empresa_cargos WHERE id = ?", d["cargo_id"])
    d["_cargo_nome"] = txt(body.get("cargo"), 120) if not body.get("cargo_id") else ""
    d["_unidade_nome"] = txt(body.get("unidade"), 120) if not body.get("unidade_id") else ""
    st = base.get("status") or "ativo"
    if st not in STATUS_TRAB:
        erro("Situação: ativo, afastado ou desligado.")
    if d["desligamento"] and normas.data(d["desligamento"]) <= hoje() and "status" not in body:
        st = "desligado"
    d["status"] = st
    d["telefone"] = telefone_ok(base.get("telefone"), "O celular do colaborador")
    d["email"] = email_ok(base.get("email"))
    d["pcd"] = int(bool(base.get("pcd")))
    d["observacoes"] = texto_longo(base.get("observacoes"), 1000)
    return d


def _gravar_estrutura(c, eid: int, d: dict) -> dict:
    """setor, função e unidade escritos pelo nome viram os da empresa (criados quando não existem)."""
    d = dict(d)
    if d.pop("_unidade_nome", ""):
        d["unidade_id"] = _achar_ou_criar(c, "empresa_unidades", eid, d.get("_unidade_nome_v") or "")
    un = d.pop("_unidade_nome_v", None)
    if d.get("_setor_nome"):
        d["setor_id"] = _achar_ou_criar(c, "empresa_setores", eid, d["_setor_nome"], {"unidade_id": d.get("unidade_id")})
    if d.get("_cargo_nome"):
        d["cargo_id"] = _achar_ou_criar(c, "empresa_cargos", eid, d["_cargo_nome"], {"setor_id": d.get("setor_id")})
    d.pop("_setor_nome", None)
    d.pop("_cargo_nome", None)
    del un
    return d


def criar_trabalhador(eid: int, body: dict, origem: str = "clinica", restricao: dict | None = None) -> int:
    e = empresa_row(eid)
    d = dados_trabalhador(body, eid)
    agora = iso(db.now())
    with db.tx() as c:
        unidade_nome = d.get("_unidade_nome")
        if unidade_nome:
            d["unidade_id"] = _achar_ou_criar(c, "empresa_unidades", eid, unidade_nome)
        d.pop("_unidade_nome", None)
        d = _gravar_estrutura(c, eid, d)
        if not dentro(d, restricao):
            erro("Esse setor ou unidade fica fora do seu acesso.", 403)
        # the same CPF twice in one company, checked again inside the write (two saves at once would both pass the first check)
        if d.get("cpf") and c.execute("SELECT 1 FROM trabalhadores WHERE empresa_id = ? AND cpf = ?", (eid, d["cpf"])).fetchone():
            erro("Já existe um colaborador com este CPF nesta empresa.", 409)
        cur = c.execute(f"INSERT INTO trabalhadores ({', '.join(d)}, empresa_id, origem, criado_em) VALUES ({', '.join('?' * len(d))}, ?, ?, ?)",
                        (*d.values(), eid, origem, agora))
        tid = cur.lastrowid
        registrar(c, f"Cadastrou {d['nome']} em {e['nome_fantasia'] or e['razao_social']}.")
    from . import sst  # it builds on this module
    sst.evento_s2240(tid)
    return tid


def atualizar_trabalhador(tid: int, body: dict, restricao: dict | None = None) -> None:
    t = trabalhador_row(tid)
    if not dentro(t, restricao):
        erro("Colaborador não encontrado.", 404)
    if "proximo_meses" in body:
        if not pode("exame_clinico"):
            erro("Só o(a) médico(a) define a periodicidade de um colaborador.", 403)
    d = dados_trabalhador(body, t["empresa_id"], t)
    mudou_cargo = False
    with db.tx() as c:
        unidade_nome = d.get("_unidade_nome")
        if unidade_nome:
            d["unidade_id"] = _achar_ou_criar(c, "empresa_unidades", t["empresa_id"], unidade_nome)
        d.pop("_unidade_nome", None)
        d = _gravar_estrutura(c, t["empresa_id"], d)
        if not dentro(d, restricao):
            erro("Esse setor ou unidade fica fora do seu acesso.", 403)
        if "proximo_meses" in body:
            d["proximo_meses"] = inteiro(body["proximo_meses"], "A periodicidade", 1, 24)
        mudou_cargo = d.get("cargo_id") != t["cargo_id"]
        c.execute(f"UPDATE trabalhadores SET {', '.join(k + ' = ?' for k in d)}, atualizado_em = ? WHERE id = ?", (*d.values(), iso(db.now()), tid))
        registrar(c, f"Atualizou o cadastro de {d['nome']}.")
    if mudou_cargo:
        from . import sst
        sst.evento_s2240(tid)


def trabalhador_publico(t: dict, nomes: dict | None = None) -> dict:
    """O cadastro administrativo (nada clínico) com os nomes da empresa, do setor e da função."""
    nomes = nomes or {}
    return {**{k: v for k, v in t.items() if k != "proximo_meses"}, "cpf_fmt": normas.cpf_fmt(t["cpf"]) if t["cpf"] else "",
            "idade": normas.idade(t["nascimento"], hoje()),
            "empresa": nomes.get("empresa") or db.value("SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) FROM empresas WHERE id = ?", t["empresa_id"]),
            "setor": nomes.get("setor", db.value("SELECT nome FROM empresa_setores WHERE id = ?", t["setor_id"]) if t["setor_id"] else ""),
            "cargo": nomes.get("cargo", db.value("SELECT nome FROM empresa_cargos WHERE id = ?", t["cargo_id"]) if t["cargo_id"] else ""),
            "unidade": nomes.get("unidade", db.value("SELECT nome FROM empresa_unidades WHERE id = ?", t["unidade_id"]) if t["unidade_id"] else "")}


# ------------------------------------------------------------------ a situação de cada um: o próximo exame e o que falta
def situacoes(onde: str = "1", args: tuple = ()) -> dict[int, dict]:
    """A situação (normas.proximos_exames) dos colaboradores que `onde` escolhe (sobre o alias t de trabalhadores),
    calculada de uma vez: poucas consultas para a empresa inteira."""
    sincronizar_afastados()
    trab = db.rows(f"SELECT t.* FROM trabalhadores t WHERE {onde}", *args)
    if not trab:
        return {}
    filtro = f"(SELECT t.id FROM trabalhadores t WHERE {onde})"
    expostos = {r["cargo_id"]: r["n"] for r in db.rows(
        f"SELECT cargo_id, COUNT(*) n FROM cargo_riscos WHERE tipo != 'ausencia' AND cargo_id IN (SELECT t.cargo_id FROM trabalhadores t WHERE {onde}) "
        "GROUP BY cargo_id", *args)}
    cargos = {r["id"]: r for r in db.rows(f"SELECT id, periodicidade_clinica FROM empresa_cargos WHERE id IN (SELECT t.cargo_id FROM trabalhadores t WHERE {onde})", *args)}
    catalogo_ = {x["chave"]: x["nome"] for x in catalogo_exames()}
    matriz: dict[int, list] = {}
    for r in db.rows(f"SELECT * FROM cargo_exames WHERE cargo_id IN (SELECT t.cargo_id FROM trabalhadores t WHERE {onde})", *args):
        matriz.setdefault(r["cargo_id"], []).append({**r, "nome": catalogo_.get(r["exame"], r["exame"])})
    concl: dict[int, list] = {}
    for r in db.rows(f"SELECT trabalhador_id, tipo, aso_data data, conclusao, cargo_id, proximo_meses FROM atendimentos "
                     f"WHERE status = 'concluido' AND trabalhador_id IN {filtro}", *args):
        concl.setdefault(r["trabalhador_id"], []).append(r)
    feitos: dict[int, list] = {}
    for r in db.rows(f"SELECT a.trabalhador_id, e.exame, COALESCE(e.data, a.aso_data, substr(a.chegada_em, 1, 10)) data FROM atendimento_exames e "
                     f"JOIN atendimentos a ON a.id = e.atendimento_id WHERE e.status = 'realizado' AND a.trabalhador_id IN {filtro}", *args):
        feitos.setdefault(r["trabalhador_id"], []).append(r)
    afast: dict[int, list] = {}
    for r in db.rows(f"SELECT * FROM afastamentos WHERE trabalhador_id IN {filtro}", *args):
        afast.setdefault(r["trabalhador_id"], []).append(r)
    graus = {r["id"]: r["grau_risco"] for r in db.rows("SELECT id, grau_risco FROM empresas")}
    dia = hoje()
    out = {}
    for t in trab:
        cargo = cargos.get(t["cargo_id"]) or {}
        s = normas.proximos_exames(status=t["status"], admissao=t["admissao"], expostos=expostos.get(t["cargo_id"], 0) > 0,
                                   meses_definidos=min([m for m in (t["proximo_meses"], cargo.get("periodicidade_clinica")) if m] or [0]) or None,
                                   matriz=matriz.get(t["cargo_id"], []),
                                   atendimentos=concl.get(t["id"], []), exames_feitos=feitos.get(t["id"], []), afastamentos=afast.get(t["id"], []),
                                   desligamento=t["desligamento"], grau_risco=graus.get(t["empresa_id"]), cargo_atual=t["cargo_id"], hoje=dia)
        out[t["id"]] = {**s, "empresa_id": t["empresa_id"]}
    return out


def acompanhados() -> tuple[str, tuple]:
    """Who the clinic follows (over the alias t): everyone not dismissed, and whoever left recently, while the
    demissional may be due."""
    return "(t.status != 'desligado' OR t.desligamento >= ?)", ((hoje() - timedelta(days=normas.DEMISSIONAL_JANELA)).isoformat(),)


def situacao_de(tid: int) -> dict:
    return situacoes("t.id = ?", (tid,)).get(tid) or {"situacao": "em_dia", "itens": [], "pendencias": [], "proximo": None, "ultimo_aso": None}


def lista_trabalhadores(empresa_id: int | None = None, busca: str = "", situacao: str = "", status: str = "",
                        restricao: dict | None = None, limite: int = 2000) -> list[dict]:
    onde, args = ["1"], []
    if empresa_id:
        onde.append("t.empresa_id = ?")
        args.append(empresa_id)
    if status in STATUS_TRAB:
        onde.append("t.status = ?")
        args.append(status)
    elif status != "todos":
        w, a = acompanhados()
        onde.append(w)
        args += list(a)
    w = " AND ".join(onde)
    sits = situacoes(w, tuple(args))
    nomes_emp = {r["id"]: r["nome"] for r in db.rows("SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas")}
    setores = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_setores")}
    cargos = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_cargos")}
    unidades = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_unidades")}
    termo, so = normas.sem_acento(busca.strip()), digitos(busca)
    # the exam already asked for or booked: whoever has one is not called again
    abertos = {r["trabalhador_id"]: r for r in db.rows(
        f"SELECT trabalhador_id, id, tipo, status, COALESCE(agendado_para, chegada_em, solicitado_em) quando FROM atendimentos "
        f"WHERE status IN ('solicitado', 'agendado', 'aguardando', 'em_atendimento') AND trabalhador_id IN (SELECT t.id FROM trabalhadores t WHERE {w}) "
        f"ORDER BY quando DESC", *args)}
    out = []
    for t in db.rows(f"SELECT t.* FROM trabalhadores t WHERE {w} ORDER BY t.nome COLLATE NOCASE", *args):
        if not dentro(t, restricao):
            continue
        if termo and termo not in normas.sem_acento(t["nome"] + " " + t["matricula"]) and not (so and len(so) >= 3 and so in t["cpf"]):
            continue
        s = sits.get(t["id"]) or {}
        if t["status"] == "desligado" and status not in ("desligado", "todos") and s.get("situacao") != "pendente":
            continue  # the recently dismissed stay on the list only while the demissional is due
        if situacao and s.get("situacao") != situacao and not (situacao == "atencao" and s.get("situacao") in ("vencido", "vencendo", "sem_aso", "pendente")) \
                and not (situacao == "urgente" and s.get("situacao") in ("vencido", "pendente")) \
                and not (situacao == "dados" and not (t["cpf"] and t["nascimento"] and t["cargo_id"])):
            continue
        out.append({"id": t["id"], "nome": t["nome"], "cpf_fmt": normas.cpf_fmt(t["cpf"]) if t["cpf"] else "", "matricula": t["matricula"],
                    "empresa_id": t["empresa_id"], "empresa": nomes_emp.get(t["empresa_id"], ""), "setor_id": t["setor_id"], "setor": setores.get(t["setor_id"], ""),
                    "cargo_id": t["cargo_id"], "cargo": cargos.get(t["cargo_id"], ""), "unidade_id": t["unidade_id"], "unidade": unidades.get(t["unidade_id"], ""),
                    "status": t["status"], "admissao": t["admissao"], "desligamento": t["desligamento"], "telefone": t["telefone"],
                    "convocado_em": t["convocado_em"], "situacao": s.get("situacao"), "proximo": s.get("proximo"),
                    "ultimo_aso": s.get("ultimo_aso"), "pendencias": s.get("pendencias") or [],
                    "vencidos": [i["nome"] for i in s.get("itens") or [] if i["situacao"] == "vencido"],
                    "em_aberto": {k: abertos[t["id"]][k] for k in ("id", "tipo", "status", "quando")} if t["id"] in abertos else None,
                    "faltam_dados": [x for x, ok in (("CPF", t["cpf"]), ("nascimento", t["nascimento"]), ("função", t["cargo_id"])) if not ok]})
        if len(out) >= limite:
            break
    return out


@router.get("/oc/trabalhadores")
def listar_trabalhadores(empresa_id: int | None = None, busca: str = "", situacao: str = "", status: str = ""):
    exigir("empresas_ver", "atend_ver", "atend_editar", "exame_clinico", "triagem", "audiometria", "psicossocial", "exames_lancar", "esocial", "pgr", "pcmso",
           "documentos_sst")
    return {"trabalhadores": lista_trabalhadores(empresa_id, busca, situacao, status)}


@router.post("/oc/trabalhadores")
def novo_trabalhador(body: dict = Body(...)):
    exigir("empresas_editar", "atend_editar")
    eid = int(body.get("empresa_id") or 0)
    if not eid:
        erro("Escolha a empresa do colaborador.")
    return {"id": criar_trabalhador(eid, body)}


@router.patch("/oc/trabalhadores/{tid}")
def editar_trabalhador(tid: int, body: dict = Body(...)):
    if set(body) == {"proximo_meses"}:
        exigir("exame_clinico")
    else:
        exigir("empresas_editar", "atend_editar")
    atualizar_trabalhador(tid, body)
    return {"ok": True}


@router.delete("/oc/trabalhadores/{tid}")
def apagar_trabalhador(tid: int):
    """Só um cadastro sem exames (feito por engano). Com histórico, fica: marque como desligado."""
    exigir("empresas_editar")
    t = trabalhador_row(tid)
    if db.value("SELECT 1 FROM atendimentos WHERE trabalhador_id = ? AND status NOT IN ('cancelado', 'solicitado')", tid):
        erro("Este colaborador tem exames: o prontuário fica guardado por 20 anos depois do desligamento (NR-7). Marque como desligado.", 409)
    if db.value("SELECT 1 FROM cats WHERE trabalhador_id = ?", tid) or db.value("SELECT 1 FROM esocial_eventos WHERE trabalhador_id = ? AND status = 'enviado'", tid):
        erro("Este colaborador tem CAT ou eventos enviados ao eSocial: o histórico fica guardado. Marque como desligado.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM trabalhadores WHERE id = ?", (tid,))
        registrar(c, f"Apagou o cadastro de {t['nome']}.")
    return {"ok": True}


def afastar(tid: int, body: dict, restricao: dict | None = None) -> int:
    t = trabalhador_row(tid)
    if not dentro(t, restricao):
        erro("Colaborador não encontrado.", 404)
    inicio = data_ou_none(body.get("inicio"), "O início do afastamento")
    if not inicio:
        erro("Diga quando o afastamento começou.")
    fim = data_ou_none(body.get("fim"), "O fim do afastamento")
    if fim and fim < inicio:
        erro("O fim do afastamento não pode ser antes do início.")
    motivo = body.get("motivo") if body.get("motivo") in normas.MOTIVOS_AFASTAMENTO else "doenca"
    with db.tx() as c:
        cur = c.execute("INSERT INTO afastamentos (trabalhador_id, inicio, fim, motivo, observacao, informado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (tid, inicio, fim, motivo, txt(body.get("observacao"), 300), autor(), iso(db.now())))
        registrar(c, f"Registrou o afastamento de {t['nome']} desde {normas.data(inicio).strftime('%d/%m/%Y')}.")
    sincronizar_afastados(tid)
    return cur.lastrowid


def sincronizar_afastados(tid: int | None = None) -> None:
    """The status follows the absences' dates: afastado while one is going on today, ativo once it ended (the return
    exam then shows as pending) or before it starts. Only what changes is written."""
    h = hoje().isoformat()
    filtro, args = ("AND t.id = ?", (tid,)) if tid else ("", ())
    em_curso = "EXISTS (SELECT 1 FROM afastamentos f WHERE f.trabalhador_id = t.id AND f.inicio <= ? AND (f.fim IS NULL OR f.fim >= ?))"
    voltar = [r["id"] for r in db.rows(f"SELECT t.id FROM trabalhadores t WHERE t.status = 'afastado' AND NOT {em_curso} {filtro}", h, h, *args)]
    afastar_ = [r["id"] for r in db.rows(f"SELECT t.id FROM trabalhadores t WHERE t.status = 'ativo' AND {em_curso} {filtro}", h, h, *args)]
    if not voltar and not afastar_:
        return
    with db.tx() as c:
        c.executemany("UPDATE trabalhadores SET status = 'ativo', atualizado_em = ? WHERE id = ? AND status = 'afastado'", [(iso(db.now()), i) for i in voltar])
        c.executemany("UPDATE trabalhadores SET status = 'afastado', atualizado_em = ? WHERE id = ? AND status = 'ativo'", [(iso(db.now()), i) for i in afastar_])


@router.post("/oc/trabalhadores/{tid}/afastamentos")
def novo_afastamento(tid: int, body: dict = Body(...)):
    exigir("empresas_editar", "atend_editar")
    return {"id": afastar(tid, body)}


def mudar_afastamento(aid: int, body: dict, restricao: dict | None = None, empresa_id: int | None = None) -> None:
    """Em geral, para dizer quando acabou: com o fim, o colaborador volta a ativo. `empresa_id` e `restricao`: pelo
    portal, só os da empresa e das áreas de quem pede."""
    a = db.row("SELECT f.*, t.nome, t.empresa_id, t.setor_id, t.unidade_id FROM afastamentos f JOIN trabalhadores t ON t.id = f.trabalhador_id "
               "WHERE f.id = ?", aid)
    if not a or (empresa_id and a["empresa_id"] != empresa_id) or not dentro(a, restricao):
        erro("Afastamento não encontrado.", 404)
    fim = data_ou_none(body.get("fim"), "O fim do afastamento") if "fim" in body else a["fim"]
    if fim and fim < a["inicio"]:
        erro("O fim do afastamento não pode ser antes do início.")
    with db.tx() as c:
        c.execute("UPDATE afastamentos SET fim = ?, observacao = ? WHERE id = ?", (fim, txt(body.get("observacao", a["observacao"]), 300), aid))
        if fim and normas.data(fim) <= hoje():  # the day it ends is the day back (the return exam shows as pending when due)
            c.execute("UPDATE trabalhadores SET status = 'ativo', atualizado_em = ? WHERE id = ? AND status = 'afastado'", (iso(db.now()), a["trabalhador_id"]))
        registrar(c, f"Registrou a volta de {a['nome']} ao trabalho." if fim and not a["fim"] else "Atualizou um afastamento.")


@router.patch("/oc/afastamentos/{aid}")
def editar_afastamento(aid: int, body: dict = Body(...)):
    exigir("empresas_editar", "atend_editar")
    mudar_afastamento(aid, body)
    return {"ok": True}


@router.delete("/oc/afastamentos/{aid}")
def apagar_afastamento(aid: int):
    exigir("empresas_editar")
    a = db.row("SELECT trabalhador_id FROM afastamentos WHERE id = ?", aid)
    if not a:
        erro("Afastamento não encontrado.", 404)
    with db.tx() as c:
        c.execute("DELETE FROM afastamentos WHERE id = ?", (aid,))
        registrar(c, "Apagou um afastamento registrado por engano.")
    sincronizar_afastados(a["trabalhador_id"])
    return {"ok": True}


def desligar(tid: int, quando, restricao: dict | None = None) -> dict:
    """A empresa avisa o desligamento: o Navid diz se o demissional pode ser dispensado (NR-7, 7.5.11)."""
    t = trabalhador_row(tid)
    if not dentro(t, restricao):
        erro("Colaborador não encontrado.", 404)
    d = data_ou_none(quando, "A data do desligamento")
    if not d:
        erro("Diga a data do desligamento.")
    grau = db.value("SELECT grau_risco FROM empresas WHERE id = ?", t["empresa_id"])
    ultimo = db.value("SELECT MAX(aso_data) FROM atendimentos WHERE trabalhador_id = ? AND status = 'concluido' AND tipo != 'demissional'", tid)
    r = normas.demissional(grau, normas.data(ultimo) if ultimo else None, normas.data(d))
    with db.tx() as c:
        c.execute("UPDATE trabalhadores SET desligamento = ?, status = CASE WHEN ? <= ? THEN 'desligado' ELSE status END, atualizado_em = ? WHERE id = ?",
                  (d, d, hoje().isoformat(), iso(db.now()), tid))
        registrar(c, f"Registrou o desligamento de {t['nome']} em {normas.data(d).strftime('%d/%m/%Y')}.")
    return r


@router.post("/oc/trabalhadores/{tid}/desligar")
def desligar_trabalhador(tid: int, body: dict = Body(...)):
    exigir("empresas_editar", "atend_editar")
    return desligar(tid, body.get("data"))


# ------------------------------------------------------------------ vencimentos e convocação
@router.get("/oc/vencimentos")
def vencimentos(empresa_id: int | None = None, situacao: str = "atencao"):
    """Quem precisa de exame: sem ASO, vencido, vence em 30 dias, ou com retorno, mudança ou demissional pendente."""
    exigir("empresas_ver", "atend_ver", "atend_editar")
    lista = lista_trabalhadores(empresa_id, situacao=situacao or "atencao")
    ordem = {"vencido": 0, "pendente": 1, "sem_aso": 2, "vencendo": 3}
    lista.sort(key=lambda x: (ordem.get(x["situacao"], 9), x["proximo"] or "0000"))
    return {"trabalhadores": lista}


def mensagem_convocacao(e: dict, pessoas: list[dict]) -> str:
    clinica = db.row("SELECT nome_consultorio, nome, telefone FROM profile WHERE id = 1") or {}
    nome_c = clinica.get("nome_consultorio") or clinica.get("nome") or "a clínica"
    linhas = []
    for p in pessoas[:60]:
        # what is overdue and what is pending (a change of function, a return), both: the message is all the company reads
        partes = ([", ".join(p["vencidos"]) + " (vencido)"] if p["vencidos"] else []) + [x["texto"].rstrip(".") for x in p["pendencias"]]
        o_que = "; ".join(partes) or normas.SITUACOES.get(p["situacao"] or "", "")
        quando = f" (vence {normas.data(p['proximo']).strftime('%d/%m')})" if p.get("proximo") and p["situacao"] == "vencendo" else ""
        linhas.append(f"- {p['nome']}: {o_que}{quando}")
    resto = f"\n(e mais {len(pessoas) - 60})" if len(pessoas) > 60 else ""
    contato = (e.get("contato_nome") or "").split(" ")[0]
    return (f"Olá{', ' + contato if contato else ''}! Aqui é da {nome_c}. Estes colaboradores da {e['nome_fantasia'] or e['razao_social']} "
            f"precisam fazer exames ocupacionais:\n" + "\n".join(linhas) + resto +
            "\n\nPodemos agendar? É só responder com os melhores dias ou pedir pelo portal da empresa.")


@router.post("/oc/empresas/{eid}/convocar")
def convocar(eid: int, body: dict = Body(default={})):
    """A mensagem para o contato da empresa com quem precisa de exame (ou só os `ids` escolhidos), e a marca de
    convocado em cada um."""
    exigir("empresas_editar", "atend_editar")
    e = empresa_row(eid)
    pessoas = [p for p in lista_trabalhadores(eid, situacao="atencao") if not p["em_aberto"]]
    ids = {int(x) for x in body.get("ids") or [] if str(x).isdigit()}
    if ids:
        pessoas = [p for p in pessoas if p["id"] in ids]
    if not pessoas:
        erro("Ninguém desta empresa precisa de exame agora (quem já tem exame pedido ou marcado fica de fora).")
    texto = mensagem_convocacao(e, pessoas)
    if not body.get("previa"):  # previa: true shows the message without recording a convocation nobody sent
        with db.tx() as c:
            c.executemany("UPDATE trabalhadores SET convocado_em = ? WHERE id = ?", [(iso(db.now()), p["id"]) for p in pessoas])
            registrar(c, f"Convocou {len(pessoas)} colaborador(es) de {e['nome_fantasia'] or e['razao_social']} para exames.")
    tel = e["contato_telefone"] or e["telefone"]
    return {"mensagem": texto, "telefone": tel, "whatsapp": link_whatsapp(tel, texto) if tel else None,
            "email": e["contato_email"] or e["email"], "convocados": len(pessoas)}


FRASE_CONVOCACAO = {"admissional": "o exame admissional", "retorno": "o exame de retorno ao trabalho", "afastado": "o exame de retorno ao trabalho",
                    "mudanca": "o exame de mudança de riscos", "demissional": "o exame demissional"}


@router.post("/oc/trabalhadores/{tid}/convocar")
def convocar_um(tid: int, body: dict = Body(default={})):
    exigir("empresas_editar", "atend_editar")
    t = trabalhador_row(tid)
    e = empresa_row(t["empresa_id"])
    p = next((x for x in lista_trabalhadores(t["empresa_id"], status="todos") if x["id"] == tid), None)
    clinica = db.row("SELECT nome_consultorio, nome FROM profile WHERE id = 1") or {}
    nome_c = clinica.get("nome_consultorio") or clinica.get("nome") or "a clínica"
    if p and p["vencidos"]:
        nomes = [x[:1].lower() + x[1:] for x in p["vencidos"]]
        o_que = "os exames vencidos: " + (", ".join(nomes[:-1]) + " e " + nomes[-1] if len(nomes) > 1 else nomes[0])
    elif p and p["pendencias"]:
        o_que = FRASE_CONVOCACAO.get(p["pendencias"][0]["tipo"], "o exame ocupacional")
    else:
        o_que = "o exame ocupacional"
    texto = (f"Olá, {t['nome'].split(' ')[0]}! Aqui é da {nome_c}, a clínica de medicina do trabalho da {e['nome_fantasia'] or e['razao_social']}. "
             f"Está na hora de fazer {o_que}. Qual o melhor dia para você vir?")
    if not body.get("previa"):
        with db.tx() as c:
            c.execute("UPDATE trabalhadores SET convocado_em = ? WHERE id = ?", (iso(db.now()), tid))
            registrar(c, f"Convocou {t['nome']} para exame.")
    return {"mensagem": texto, "telefone": t["telefone"], "whatsapp": link_whatsapp(t["telefone"], texto) if t["telefone"] else None}


# ------------------------------------------------------------------ pedidos de dados à empresa
@router.post("/oc/empresas/{eid}/solicitacoes")
def nova_solicitacao(eid: int, body: dict = Body(...)):
    """O que a clínica precisa da empresa (a descrição de uma função, o CPF de alguém): aparece no portal dela."""
    exigir("empresas_editar", "pgr", "pcmso", "atend_editar")
    empresa_row(eid)
    texto = texto_longo(body.get("texto"), 1000)
    if len(texto) < 5:
        erro("Escreva o que a clínica precisa.")
    tid = body.get("trabalhador_id")
    if tid and not db.value("SELECT 1 FROM trabalhadores WHERE id = ? AND empresa_id = ?", tid, eid):
        erro("Esse colaborador não é desta empresa.")
    with db.tx() as c:
        cur = c.execute("INSERT INTO empresa_solicitacoes (empresa_id, trabalhador_id, texto, criado_por, criado_em) VALUES (?, ?, ?, ?, ?)",
                        (eid, tid or None, texto, autor(), iso(db.now())))
        registrar(c, "Pediu dados à empresa pelo portal.")
    return {"id": cur.lastrowid}


@router.patch("/oc/solicitacoes/{sid}")
def mudar_solicitacao(sid: int, body: dict = Body(...)):
    exigir("empresas_editar", "pgr", "pcmso", "atend_editar")
    s = db.row("SELECT * FROM empresa_solicitacoes WHERE id = ?", sid)
    if not s:
        erro("Pedido não encontrado.", 404)
    st = body.get("status")
    if st not in ("aberta", "resolvida"):
        erro("Situação: aberta ou resolvida.")
    with db.tx() as c:
        c.execute("UPDATE empresa_solicitacoes SET status = ? WHERE id = ?", (st, sid))
        registrar(c, f"Marcou um pedido de dados à empresa como {'resolvido' if st == 'resolvida' else 'aberto'}.")
    return {"ok": True}


# ------------------------------------------------------------------ importar colaboradores de uma planilha
SINONIMOS = {
    "nome": ("nome", "nome completo", "colaborador", "funcionario", "empregado", "trabalhador", "nome do colaborador", "nome do funcionario"),
    "cpf": ("cpf", "cpf do colaborador", "documento"),
    "nascimento": ("nascimento", "data de nascimento", "dt nascimento", "data nascimento", "dt nasc", "nasc", "data nasc"),
    "sexo": ("sexo", "genero"),
    "admissao": ("admissao", "data de admissao", "dt admissao", "data admissao", "admitido em", "data de entrada"),
    "matricula": ("matricula", "matricula esocial", "registro", "re", "chapa", "n matricula", "no matricula", "numero da matricula"),
    "setor": ("setor", "departamento", "area", "lotacao", "centro de custo", "secao"),
    "cargo": ("cargo", "funcao", "ocupacao", "cargo funcao", "cargo/funcao"),
    "unidade": ("unidade", "filial", "estabelecimento", "obra", "loja", "local"),
    "telefone": ("telefone", "celular", "whatsapp", "fone", "contato"),
    "email": ("email", "e mail", "e-mail"),
    "desligamento": ("desligamento", "demissao", "data de desligamento", "data demissao", "data de demissao"),
}
CAMPOS_IMPORT = {"nome": "Nome", "cpf": "CPF", "nascimento": "Nascimento", "sexo": "Sexo", "admissao": "Admissão", "matricula": "Matrícula",
                 "setor": "Setor", "cargo": "Função", "unidade": "Unidade", "telefone": "Celular", "email": "E-mail", "desligamento": "Desligamento"}


def _chave_titulo(t: str) -> str:
    return re.sub(r"[^a-z0-9/ ]+", " ", normas.sem_acento(t)).strip()


def _mapa(colunas: list[str]) -> dict[str, int]:
    """Each field's column: the exact titles first (a real "Matrícula" wins over "Matrícula anterior"), then titles that
    start with a long synonym ("Data de admissão no cargo")."""
    out: dict[str, int] = {}
    titulos = [_chave_titulo(c) for c in colunas]
    for exato in (True, False):
        for campo, sins in SINONIMOS.items():
            if campo in out:
                continue
            for j, t in enumerate(titulos):
                if j in out.values():
                    continue
                if (t in sins) if exato else any(t.startswith(s + " ") for s in sins if len(s) > 3):
                    out[campo] = j
                    break
    return out


def _celula(v) -> str:
    if v is None:
        return ""
    if hasattr(v, "isoformat"):
        return v.isoformat()[:10]
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def ler_planilha(body: dict) -> dict:
    """{colunas, linhas} da maior tabela do arquivo enviado (base64) ou do texto colado do Excel."""
    from . import migracao_ler as L
    if isinstance(body.get("arquivo"), dict):
        nome = txt(body["arquivo"].get("nome"), 200) or "planilha.csv"
        try:
            bruto = base64.b64decode(str(body["arquivo"].get("dados") or "").split(",")[-1], validate=False)
        except (binascii.Error, ValueError):
            erro("Não consegui ler o arquivo enviado.")
    elif body.get("texto"):
        nome, bruto = "colado.txt", str(body["texto"]).encode()
    else:
        erro("Envie a planilha ou cole as linhas.")
    if len(bruto) > 10 * 1024 * 1024:
        erro("A planilha passou de 10 MB. Divida em partes menores.")
    try:
        lido = L.ler(nome, bruto)
    except L.ErroLeitura as ex:
        erro(str(ex))
    tabelas = [t for t in lido.get("tabelas") or [] if t.get("linhas")]
    if not tabelas:
        erro("Não achei uma tabela nesse arquivo.")
    t = max(tabelas, key=lambda x: len(x["linhas"]))
    return {"colunas": t["colunas"], "linhas": t["linhas"][:MAX_IMPORTACAO + 1], "avisos": lido.get("avisos") or []}


def importar_previa(eid: int, body: dict, restricao: dict | None = None) -> dict:
    """Cada linha lida, conferida: o que entra, o que atualiza um cadastro (mesmo CPF ou matrícula) e o que tem erro.
    Nada é gravado aqui."""
    empresa_row(eid)
    p = ler_planilha(body)
    mapa = {k: int(v) for k, v in (body.get("mapa") or {}).items() if k in SINONIMOS and str(v).lstrip("-").isdigit() and int(v) >= 0} or _mapa(p["colunas"])
    if "nome" not in mapa:
        erro("Não achei a coluna do nome. Diga qual é (mapa) ou ponha um título como Nome na primeira linha.")
    existentes = db.rows("SELECT id, cpf, matricula, nome, setor_id, unidade_id FROM trabalhadores WHERE empresa_id = ?", eid)
    por_cpf = {r["cpf"]: r["id"] for r in existentes if r["cpf"]}
    por_mat = {r["matricula"].lower(): r["id"] for r in existentes if r["matricula"]}
    cpfs_de = {r["id"]: r["cpf"] for r in existentes}
    fora_row = {r["id"]: r for r in existentes}
    nomes_existentes = {normas.sem_acento(r["nome"]) for r in existentes}
    vistas_mat: set[str] = set()
    setores = {normas.sem_acento(r["nome"]): r for r in db.rows("SELECT id, nome FROM empresa_setores WHERE empresa_id = ?", eid)}
    linhas, vistos_cpf = [], set()
    for n, bruta in enumerate(p["linhas"][:MAX_IMPORTACAO], start=1):
        dados = {campo: _celula(bruta[j]) if j < len(bruta) else "" for campo, j in mapa.items()}
        erros, avisos = [], []
        if len(dados.get("nome", "")) < 3:
            erros.append("Sem nome.")
        cpf = digitos(dados.get("cpf"))
        if cpf and len(cpf) < 11 and len(cpf) >= 9:
            cpf = cpf.zfill(11)  # o Excel come os zeros da frente
        if cpf and not normas.cpf_valido(cpf):
            erros.append("CPF com dígitos que não batem.")
        elif cpf in vistos_cpf:
            erros.append("CPF repetido na planilha.")
        if cpf:
            vistos_cpf.add(cpf)
            dados["cpf"] = cpf
        for campo, nome_campo in (("nascimento", "Nascimento"), ("admissao", "Admissão"), ("desligamento", "Desligamento")):
            if dados.get(campo):
                d = normas.data(dados[campo])
                if not d:
                    erros.append(f"{nome_campo} ilegível: {dados[campo]}.")
                else:
                    dados[campo] = d.isoformat()
        if dados.get("telefone"):
            tel = digitos(dados["telefone"])
            if tel.startswith("55") and len(tel) in (12, 13):
                tel = tel[2:]
            if len(tel) not in (10, 11):
                avisos.append("Celular sem DDD: ficou de fora.")
                tel = ""
            dados["telefone"] = tel
        if dados.get("email") and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", dados["email"]):
            avisos.append("E-mail ilegível: ficou de fora.")
            dados["email"] = ""
        if not dados.get("cargo"):
            avisos.append("Sem função: os exames do PCMSO dependem dela.")
        if restricao and restricao.get("setores"):
            s = setores.get(normas.sem_acento(dados.get("setor") or ""))
            if not s or s["id"] not in restricao["setores"]:
                erros.append("Setor fora do seu acesso.")
        alvo = por_cpf.get(cpf) if cpf else None
        if not alvo and dados.get("matricula"):
            pela_mat = por_mat.get(dados["matricula"].lower())
            # the same matrícula with another CPF is another person (or a column that is not the matrícula): never merged
            if pela_mat and cpf and cpfs_de.get(pela_mat) and cpfs_de[pela_mat] != cpf:
                erros.append(f"Matrícula {dados['matricula']} já é de outra pessoa (outro CPF).")
            else:
                alvo = pela_mat
        if dados.get("matricula"):
            mat = dados["matricula"].lower()
            if mat in vistas_mat:
                erros.append(f"Matrícula {dados['matricula']} repetida na planilha.")
            vistas_mat.add(mat)
        if alvo and restricao and not dentro(fora_row.get(alvo) or {}, restricao):
            erros.append("CPF de alguém fora do seu acesso.")  # never says who, nor "atualizar"
            alvo = None
        if not cpf and not dados.get("matricula") and normas.sem_acento(dados.get("nome", "")) in nomes_existentes:
            avisos.append("Sem CPF nem matrícula, e já existe alguém com este nome: confira se não é repetido.")
        linhas.append({"n": n, "dados": dados, "erros": erros, "avisos": avisos, "acao": "atualizar" if alvo else "novo", "trabalhador_id": alvo})
    ok = [l for l in linhas if not l["erros"]]
    return {"colunas": p["colunas"], "mapa": mapa, "campos": CAMPOS_IMPORT, "linhas": linhas, "avisos": p["avisos"] +
            ([f"Só as primeiras {MAX_IMPORTACAO} linhas entram."] if len(p["linhas"]) > MAX_IMPORTACAO else []),
            "resumo": {"total": len(linhas), "novos": sum(l["acao"] == "novo" for l in ok), "atualizar": sum(l["acao"] == "atualizar" for l in ok),
                       "com_erro": len(linhas) - len(ok)}}


def importar_confirmar(eid: int, body: dict, origem: str = "importacao", restricao: dict | None = None) -> dict:
    """Grava as linhas conferidas (as que a tela mandou de volta): cria os novos, atualiza pelo CPF ou matrícula, e
    cria os setores e as funções que ainda não existem."""
    empresa_row(eid)
    criados, atualizados, falhas = 0, 0, []
    for i, l in enumerate((body.get("linhas") or [])[:MAX_IMPORTACAO]):
        dados = l.get("dados") if isinstance(l, dict) and isinstance(l.get("dados"), dict) else l
        if not isinstance(dados, dict):
            continue
        dados = {k: v for k, v in dados.items() if k in SINONIMOS and v not in (None, "")}
        try:
            cpf = digitos(dados.get("cpf"))
            alvo = db.value("SELECT id FROM trabalhadores WHERE empresa_id = ? AND cpf = ?", eid, cpf) if cpf else None
            if not alvo and dados.get("matricula"):
                r = db.row("SELECT id, cpf FROM trabalhadores WHERE empresa_id = ? AND matricula = ? COLLATE NOCASE", eid, dados["matricula"])
                if r and cpf and r["cpf"] and r["cpf"] != cpf:
                    erro(f"Matrícula {dados['matricula']} já é de outra pessoa (outro CPF).")
                alvo = r["id"] if r else None
            if alvo:
                atualizar_trabalhador(alvo, dados, restricao)
                atualizados += 1
            else:
                criar_trabalhador(eid, dados, origem, restricao)
                criados += 1
        except HTTPException as ex:
            falhas.append({"linha": (l.get("n") if isinstance(l, dict) else None) or i + 1, "nome": dados.get("nome", ""), "erro": ex.detail})
    with db.tx() as c:
        registrar(c, f"Importou colaboradores: {criados} novos, {atualizados} atualizados.")
    return {"criados": criados, "atualizados": atualizados, "falhas": falhas}


@router.post("/oc/importar/previa")
def previa_importacao(body: dict = Body(...)):
    exigir("empresas_editar")
    return importar_previa(int(body.get("empresa_id") or 0), body)


@router.post("/oc/importar/confirmar")
def confirmar_importacao(body: dict = Body(...)):
    exigir("empresas_editar")
    return importar_confirmar(int(body.get("empresa_id") or 0), body)


def importar_empresas(body: dict) -> dict:
    """Empresas de uma planilha (razão social, CNPJ, CNAE, cidade, contato): cria as que não existem pelo CNPJ."""
    p = ler_planilha(body)
    sins = {"razao_social": ("razao social", "empresa", "nome", "cliente", "nome da empresa"), "nome_fantasia": ("nome fantasia", "fantasia"),
            "inscricao": ("cnpj", "cnpj/cpf", "inscricao", "documento"), "cnae": ("cnae",), "grau_risco": ("grau de risco", "grau", "gr"),
            "cidade": ("cidade", "municipio"), "uf": ("uf", "estado"), "telefone": ("telefone", "fone"), "email": ("email", "e mail"),
            "contato_nome": ("contato", "responsavel", "nome do contato"), "contato_telefone": ("celular", "whatsapp", "telefone do contato"),
            "contato_email": ("email do contato",)}
    titulos = [_chave_titulo(c) for c in p["colunas"]]
    mapa = {}
    for campo, ss in sins.items():
        for j, t in enumerate(titulos):
            if j not in mapa.values() and t in ss:
                mapa[campo] = j
                break
    if "razao_social" not in mapa:
        erro("Não achei a coluna com o nome da empresa (Razão social).")
    criadas, existentes, falhas, vistas = 0, 0, [], set()
    for n, l in enumerate(p["linhas"][:2000], start=1):
        d = {k: _celula(l[j]) if j < len(l) else "" for k, j in mapa.items()}
        doc = normas.so_cnpj(d.get("inscricao"))
        if doc and (doc in vistas or db.value("SELECT 1 FROM empresas WHERE inscricao = ?", doc)):
            existentes += 1
            continue
        vistas.add(doc)
        if len(doc) == 11:
            d["tipo_inscricao"] = "cpf"
        try:
            dados_empresa(dict(d))  # the same checks as the creation, also in the preview: the problems show before confirming
            if body.get("confirmar"):
                criar_empresa(d)
            criadas += 1
        except HTTPException as ex:
            falhas.append({"linha": n, "nome": d.get("razao_social", ""), "erro": ex.detail})
    return {"criadas": criadas, "existentes": existentes, "falhas": falhas, "confirmado": bool(body.get("confirmar"))}


@router.post("/oc/importar/empresas")
def importar_empresas_rota(body: dict = Body(...)):
    """Sem `confirmar`, só confere; com `confirmar: true`, grava."""
    exigir("empresas_editar")
    return importar_empresas(body)
