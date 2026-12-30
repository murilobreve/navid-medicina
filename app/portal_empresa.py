"""O portal da empresa cliente: quem contrata a clínica entra com o próprio e-mail (papel 'empresa'), cadastra e
importa os colaboradores, vê quem precisa de exame, pede exames, acompanha cada um até o ASO, baixa os documentos de
SST e as faturas, e responde o que a clínica pede.

O primeiro acesso de cada empresa é o master, convidado pela clínica; o master cria os outros acessos da empresa,
cada um com as suas permissões e restrito às unidades e setores que ele escolher (o RH de uma filial vê só a filial).
A empresa nunca lê dado clínico: do atendimento, só o andamento e a conclusão apto ou inapto, no ASO."""

from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from fastapi import APIRouter, Body, HTTPException, Request, Response

from . import atendimentos, auth, central, db, faturamento, normas, ocupacional, sst, sst_arquivos
from .db import iso
from .ocupacional import empresa_row, erro, exigir, registrar, txt

router = APIRouter(prefix="/api")

CONVITE_DIAS = 7
PERMISSOES = {
    "colaboradores_ver": "Ver os colaboradores e os vencimentos dos exames",
    "colaboradores_editar": "Cadastrar, importar e atualizar colaboradores (admissões, desligamentos, afastamentos)",
    "exames_solicitar": "Pedir e cancelar exames",
    "asos_ver": "Ver os resultados (apto ou inapto) e baixar os ASOs",
    "documentos_ver": "Ver os documentos de SST (PGR, PCMSO, laudos)",
    "financeiro_ver": "Ver as faturas",
    "acessos": "Criar e mudar os acessos da empresa",
}
DEPENDE = {"colaboradores_editar": "colaboradores_ver", "exames_solicitar": "colaboradores_ver"}
# what a company login may call; anything else under /api answers 403 (auth.gate)
ROTAS = [r"/api/me", r"/api/portal(/.*)?", r"/api/conta/senha"]


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def acesso_de(user_id: int) -> dict | None:
    a = db.row("SELECT a.*, u.nome, u.email, u.ultimo_acesso FROM empresa_usuarios a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?", user_id)
    if not a:
        return None
    a["permissoes"] = list(PERMISSOES) if a["master"] else [p for p in db.loads(a["permissoes"], []) if p in PERMISSOES]
    a["setores"] = [int(x) for x in db.loads(a["setores"], []) if str(x).isdigit()]
    a["unidades"] = [int(x) for x in db.loads(a["unidades"], []) if str(x).isdigit()]
    a["master"] = bool(a["master"])
    a["ativo"] = bool(a["ativo"])
    return a


def publico(a: dict) -> dict:
    e = db.row("SELECT razao_social, nome_fantasia FROM empresas WHERE id = ?", a["empresa_id"]) or {}
    return {"empresa_id": a["empresa_id"], "empresa": e.get("nome_fantasia") or e.get("razao_social") or "", "razao_social": e.get("razao_social") or "",
            "master": a["master"], "permissoes": a["permissoes"], "setores": a["setores"], "unidades": a["unidades"], "cargo": a["cargo"]}


def pode_entrar(user_id: int) -> None:
    a = acesso_de(user_id)
    if not a or not a["ativo"]:
        raise HTTPException(403, "Seu acesso ao portal foi desativado. Fale com a clínica ou com o responsável na sua empresa.")
    if db.value("SELECT status FROM empresas WHERE id = ?", a["empresa_id"]) == "inativa":
        raise HTTPException(403, "O portal desta empresa está pausado. Fale com a clínica.")


def eu_portal(perm: str | None = None) -> dict:
    """O acesso de quem chama, pelo portal; 403 para quem não é da empresa ou não tem a permissão."""
    u = auth.eu()
    if not u or u["papel"] != "empresa":
        raise HTTPException(403, "Essa área é do portal da empresa.")
    a = acesso_de(u["id"])
    if not a or not a["ativo"]:
        raise HTTPException(401, "Seu acesso ao portal foi desativado.")
    if perm and perm not in a["permissoes"]:
        raise HTTPException(403, "Seu acesso não inclui essa parte do portal. Fale com o master da sua empresa.")
    return a


def restricao(a: dict) -> dict | None:
    return {"setores": a["setores"], "unidades": a["unidades"]} if (a["setores"] or a["unidades"]) else None


# ------------------------------------------------------------------ o que sai para a empresa
# The company never reads clinical data; the apto or inapto only with "asos_ver", and never the interval a physician
# set for one person (it says something about their health): the dates are enough to call them in time.
def _aso_para(a: dict, aso: dict | None) -> dict | None:
    return aso if not aso or "asos_ver" in a["permissoes"] else {**aso, "conclusao": None}


def _trabalhadores_para(a: dict, lista: list[dict]) -> list[dict]:
    return [{**t, "ultimo_aso": _aso_para(a, t.get("ultimo_aso"))} for t in lista]


def _situacao_para(a: dict, s: dict) -> dict:
    return {**s, "itens": [{k: v for k, v in i.items() if k != "meses"} for i in s.get("itens") or []], "ultimo_aso": _aso_para(a, s.get("ultimo_aso"))}


def _atendimentos_para(a: dict, ats: list[dict]) -> list[dict]:
    return ats if "asos_ver" in a["permissoes"] else [{**x, "conclusao": None} for x in ats]


def _solicitacoes_para(a: dict, linhas: list[dict]) -> list[dict]:
    """The clinic's requests: someone restricted to some areas sees only the ones about the workers there."""
    r = restricao(a)
    if not r:
        return linhas
    dentro = {t["id"] for t in db.rows("SELECT id, setor_id, unidade_id FROM trabalhadores WHERE empresa_id = ?", a["empresa_id"]) if ocupacional.dentro(t, r)}
    return [x for x in linhas if x["trabalhador_id"] in dentro]


def _permissoes(v, teto: list[str] | None = None) -> list[str]:
    ps = [p for p in (v if isinstance(v, list) else []) if p in PERMISSOES and (teto is None or p in teto)]
    for p, precisa in DEPENDE.items():
        if p in ps and precisa not in ps:
            ps.append(precisa)
    return ps


def _areas(v, eid: int, tabela: str, teto: list[int] | None = None) -> list[int]:
    assert tabela in ("empresa_setores", "empresa_unidades")
    validos = {r["id"] for r in db.rows(f"SELECT id FROM {tabela} WHERE empresa_id = ?", eid)}
    out = [int(x) for x in (v if isinstance(v, list) else []) if str(x).isdigit() and int(x) in validos]
    if teto:  # quem está restrito só dá acesso dentro das suas áreas
        out = [x for x in out if x in teto] or list(teto)
    return out


# ------------------------------------------------------------------ convites e acessos
def _convite_resposta(uid: int, nome: str, token: str, expira: str, empresa: str) -> dict:
    slug = auth.slug_atual()
    clinica = (db.value("SELECT COALESCE(NULLIF(nome_consultorio, ''), nome) FROM profile WHERE id = 1") or "a clínica").strip()
    texto = (f"Oi, {nome.split(' ')[0]}. A {clinica} liberou o seu acesso ao portal da {empresa}, para cadastrar os colaboradores, pedir "
             f"exames e acompanhar os ASOs. Crie a sua senha neste link, que vale por {CONVITE_DIAS} dias: {{link}}")
    return {"id": uid, "token": token, "slug": slug, "caminho": f"/c/{slug}/empresa/{token}", "expira_em": expira, "mensagem": texto}


def _novo_convite(c, uid: int) -> tuple[str, str]:
    token = secrets.token_urlsafe(24)
    expira = iso(db.now() + timedelta(days=CONVITE_DIAS))
    c.execute("UPDATE empresa_usuarios SET convite = ?, convite_expira = ? WHERE user_id = ?", (_h(token), expira, uid))
    return token, expira


def convidar(eid: int, body: dict, por: str, teto: dict | None = None) -> dict:
    """Um acesso novo ao portal da empresa. `teto`: o acesso de quem convida, pelo portal (não dá mais do que tem)."""
    e = empresa_row(eid)
    nome = txt(body.get("nome"), 120)
    if len(nome) < 3:
        erro("Escreva o nome da pessoa.")
    email = ocupacional.email_ok(body.get("email"))
    if not email:
        erro("Escreva o e-mail da pessoa.")
    if db.value("SELECT 1 FROM users WHERE email = ?", email) or central.tem_conta(email):
        erro("Esse e-mail já tem uma conta no Navid. Use outro e-mail.", 409)
    master = bool(body.get("master")) and (teto is None or teto["master"])
    if teto is None and not db.value("SELECT 1 FROM empresa_usuarios WHERE empresa_id = ? AND master = 1", eid):
        master = True  # o primeiro acesso de uma empresa é o master
    perms = list(PERMISSOES) if master else _permissoes(body.get("permissoes") or ["colaboradores_ver", "exames_solicitar", "asos_ver"],
                                                       None if teto is None else teto["permissoes"])
    setores = [] if master else _areas(body.get("setores"), eid, "empresa_setores", (teto or {}).get("setores"))
    unidades = [] if master else _areas(body.get("unidades"), eid, "empresa_unidades", (teto or {}).get("unidades"))
    agora = iso(db.now())
    with db.tx() as c:
        uid = c.execute("INSERT INTO users (email, nome, senha, papel, criado_em) VALUES (?, ?, '!', 'empresa', ?)", (email, nome, agora)).lastrowid
        c.execute("INSERT INTO empresa_usuarios (user_id, empresa_id, master, permissoes, setores, unidades, cargo, convidado_em, convidado_por) "
                  "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                  (uid, eid, int(master), db.dumps(perms), db.dumps(setores), db.dumps(unidades), txt(body.get("cargo"), 80), agora, por))
        token, expira = _novo_convite(c, uid)
        registrar(c, f"Liberou o portal da empresa {e['razao_social']} para {nome}{' (master)' if master else ''}.")
    central.conta(email, auth.slug_atual(), "empresa")
    return _convite_resposta(uid, nome, token, expira, e["nome_fantasia"] or e["razao_social"])


def acessos(eid: int) -> list[dict]:
    setores = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_setores WHERE empresa_id = ?", eid)}
    unidades = {r["id"]: r["nome"] for r in db.rows("SELECT id, nome FROM empresa_unidades WHERE empresa_id = ?", eid)}
    out = []
    for r in db.rows("SELECT user_id FROM empresa_usuarios WHERE empresa_id = ? ORDER BY master DESC, user_id", eid):
        a = acesso_de(r["user_id"])
        out.append({"id": a["user_id"], "nome": a["nome"], "email": a["email"], "cargo": a["cargo"], "master": a["master"], "ativo": a["ativo"],
                    "permissoes": a["permissoes"], "setores": a["setores"], "unidades": a["unidades"],
                    "areas": [setores[s] for s in a["setores"] if s in setores] + [unidades[u] for u in a["unidades"] if u in unidades],
                    "pendente": bool(a["convite"]) and not str(a["convite"]).startswith("usado:"), "convite_expira": a["convite_expira"],
                    "ultimo_acesso": a["ultimo_acesso"], "convidado_por": a["convidado_por"]})
    return out


def _do_acesso(uid: int, eid: int | None = None) -> dict:
    a = acesso_de(uid)
    if not a or (eid and a["empresa_id"] != eid):
        erro("Acesso não encontrado.", 404)
    return a


def _dentro_do_teto(alvo: dict, teto: dict) -> bool:
    """Whether someone with access management (teto) may act on this access: never the master, never someone who sees
    areas beyond theirs."""
    if alvo["master"]:
        return False
    return not any(teto[k] and (not alvo[k] or any(x not in teto[k] for x in alvo[k])) for k in ("setores", "unidades"))


def _confere_teto(alvo: dict, teto: dict, permissoes_tambem: bool = False) -> None:
    if alvo["master"]:
        erro("O acesso master só muda pela clínica.", 403)
    if not _dentro_do_teto(alvo, teto):
        erro("Esse acesso vê áreas fora do seu: só o master da empresa muda.", 403)
    if permissoes_tambem and not teto["master"] and any(p not in teto["permissoes"] for p in alvo["permissoes"]):
        erro("Esse acesso tem permissões que o seu não tem: só o master da empresa muda.", 403)


def mudar_acesso(uid: int, body: dict, teto: dict | None = None, eid: int | None = None) -> None:
    a = _do_acesso(uid, eid)
    if teto is not None:
        _confere_teto(a, teto)
    sets, args = [], []
    if "ativo" in body:
        sets.append("ativo = ?")
        args.append(int(bool(body["ativo"])))
    if "master" in body and teto is None:
        sets.append("master = ?")
        args.append(int(bool(body["master"])))
    if "permissoes" in body:
        novas = _permissoes(body["permissoes"], None if teto is None else teto["permissoes"])
        if teto is not None:  # what the editor does not have, they neither give nor take away
            novas = _permissoes(novas + [p for p in a["permissoes"] if p not in teto["permissoes"]])
        sets.append("permissoes = ?")
        args.append(db.dumps(novas))
    if "setores" in body:
        sets.append("setores = ?")
        args.append(db.dumps(_areas(body["setores"], a["empresa_id"], "empresa_setores", (teto or {}).get("setores"))))
    if "unidades" in body:
        sets.append("unidades = ?")
        args.append(db.dumps(_areas(body["unidades"], a["empresa_id"], "empresa_unidades", (teto or {}).get("unidades"))))
    if "cargo" in body:
        sets.append("cargo = ?")
        args.append(txt(body["cargo"], 80))
    if not sets:
        return
    with db.tx() as c:
        c.execute(f"UPDATE empresa_usuarios SET {', '.join(sets)} WHERE user_id = ?", (*args, uid))
        if "ativo" in body and not body["ativo"]:
            c.execute("DELETE FROM auth_sessions WHERE user_id = ?", (uid,))
        registrar(c, f"Mudou o acesso de {a['nome']} ao portal da empresa.")


def tirar_acesso(uid: int, teto: dict | None = None, eid: int | None = None) -> None:
    a = _do_acesso(uid, eid)
    if teto is not None:
        if a["master"]:
            erro("O acesso master só sai pela clínica.", 403)
        _confere_teto(a, teto, permissoes_tambem=True)
    with db.tx() as c:
        c.execute("DELETE FROM users WHERE id = ?", (uid,))
        registrar(c, f"Tirou o acesso de {a['nome']} ao portal da empresa.")
    central.tirar_conta(a["email"], auth.slug_atual())


def novo_link(uid: int, eid: int | None = None) -> dict:
    a = _do_acesso(uid, eid)
    e = empresa_row(a["empresa_id"])
    with db.tx() as c:
        token, expira = _novo_convite(c, uid)
        c.execute("UPDATE users SET senha = '!' WHERE id = ? AND senha = '!'", (uid,))
        registrar(c, f"Gerou um link novo de acesso ao portal para {a['nome']}.")
    return _convite_resposta(uid, a["nome"], token, expira, e["nome_fantasia"] or e["razao_social"])


# pela clínica
@router.get("/oc/empresas/{eid}/acessos")
def ver_acessos(eid: int):
    exigir("portal_empresas")
    empresa_row(eid)
    return {"acessos": acessos(eid), "permissoes": PERMISSOES}


@router.post("/oc/empresas/{eid}/acessos")
def novo_acesso(eid: int, body: dict = Body(...)):
    exigir("portal_empresas")
    return convidar(eid, body, ocupacional.autor())


@router.patch("/oc/empresa-acessos/{uid}")
def editar_acesso(uid: int, body: dict = Body(...)):
    exigir("portal_empresas")
    mudar_acesso(uid, body)
    return {"ok": True}


@router.post("/oc/empresa-acessos/{uid}/convite")
def link_acesso(uid: int):
    exigir("portal_empresas")
    return novo_link(uid)


@router.delete("/oc/empresa-acessos/{uid}")
def apagar_acesso(uid: int):
    exigir("portal_empresas")
    tirar_acesso(uid)
    return {"ok": True}


# o convite, antes de entrar
def _convite(token: str) -> dict:
    r = db.row("SELECT user_id FROM empresa_usuarios WHERE convite = ? AND convite_expira > ? AND ativo = 1", _h(token), iso(db.now()))
    if not r:
        if db.value("SELECT 1 FROM empresa_usuarios WHERE convite = ?", "usado:" + _h(token)):
            raise HTTPException(410, "Você já criou a sua senha por este link. Entre com o seu e-mail.")
        raise HTTPException(404, "Este link não vale mais. Peça um link novo à clínica ou ao responsável na sua empresa.")
    return acesso_de(r["user_id"])


@router.get("/c/{slug}/empresa/{token}")
def ver_convite(slug: str, token: str):
    with auth._no_consultorio(central.canonico(slug) or slug):
        a = _convite(token)
        e = empresa_row(a["empresa_id"])
        return {"nome": a["nome"], "email": a["email"], "empresa": e["nome_fantasia"] or e["razao_social"], "master": a["master"],
                "clinica": db.value("SELECT COALESCE(NULLIF(nome_consultorio, ''), nome) FROM profile WHERE id = 1"), "marca": auth.marca()}


@router.post("/c/{slug}/empresa/{token}")
def aceitar_convite(slug: str, token: str, request: Request, response: Response, body: dict = Body(...)):
    """{senha, termo: true}: a senha e o compromisso de usar o portal só para o trabalho da empresa."""
    auth._limite(f"empresa-convite|{auth._ip(request)}")
    slug = central.canonico(slug) or slug
    with auth._no_consultorio(slug):
        a = _convite(token)
        auth._valida(a["email"], body.get("senha", ""))
        if body.get("termo") is not True:
            raise HTTPException(422, "Leia e marque que aceita o compromisso de sigilo.")
        with db.tx() as c:
            c.execute("UPDATE users SET senha = ? WHERE id = ?", (auth.hash_senha(body["senha"]), a["user_id"]))
            c.execute("UPDATE empresa_usuarios SET convite = 'usado:' || convite, convite_expira = NULL WHERE user_id = ?", (a["user_id"],))
            c.execute("DELETE FROM auth_sessions WHERE user_id = ?", (a["user_id"],))
            db.log(c, "empresa", a["nome"], "Criou a senha do portal da empresa pelo link de acesso.")
        central.conta(a["email"], slug, "empresa")
        auth._entrar(response, request, a["user_id"], slug)
    auth.acesso_registrado(request, a["email"], slug, "empresa", True)
    return {"ok": True, "papel": "empresa"}


TERMO = ("Uso o portal só para o trabalho da minha empresa com a clínica. Os dados dos colaboradores são pessoais (LGPD): não copio, "
         "não repasso e não uso para outro fim. Os resultados dos exames são sigilosos: a empresa recebe só o ASO, com apto ou inapto.")


# ------------------------------------------------------------------ o portal
@router.get("/portal/inicio")
def inicio():
    a = eu_portal()
    eid = a["empresa_id"]
    e = ocupacional.empresa_publica(empresa_row(eid))
    r = restricao(a)
    pode = set(a["permissoes"])
    out: dict = {"empresa": {"nome": e["nome"], "razao_social": e["razao_social"], "inscricao_fmt": e["inscricao_fmt"], "grau_risco": e["grau_risco"],
                             "contato_nome": e["contato_nome"]},
                 "acesso": publico(a), "termo": TERMO, "agora": iso(db.now())}
    if "colaboradores_ver" in pode:
        lista = ocupacional.lista_trabalhadores(eid, restricao=r)
        cont = {k: 0 for k in normas.SITUACOES}
        for t in lista:
            cont[t["situacao"]] = cont.get(t["situacao"], 0) + 1
        atencao = [t for t in lista if t["situacao"] in ("vencido", "sem_aso", "pendente", "vencendo")]
        out["colaboradores"] = {"total": len(lista), "situacoes": cont, "atencao": _trabalhadores_para(a, atencao[:12]), "atencao_total": len(atencao),
                                "faltam_dados": sum(1 for t in lista if t["faltam_dados"])}
    if pode & {"colaboradores_ver", "exames_solicitar", "asos_ver"}:
        ats = _atendimentos_para(a, atendimentos.lista(empresa_id=eid, restricao=r, limite=500))
        abertos = [x for x in ats if x["status"] in atendimentos.EM_ABERTO]
        out["exames"] = {"em_aberto": abertos[:20], "em_aberto_total": len(abertos), "concluidos": [x for x in ats if x["status"] == "concluido"][:10]}
    if "documentos_ver" in pode:
        out["documentos"] = [{k: d[k] for k in ("id", "tipo", "tipo_nome", "titulo", "emitido_em", "validade", "situacao")}
                             for d in (sst.documento_publico(x) for x in db.rows("SELECT * FROM sst_documentos WHERE empresa_id = ? AND visivel_empresa = 1", eid))]
    if "financeiro_ver" in pode and not r:
        out["faturas"] = [f for f in faturamento.lista(eid) if f["situacao"] in ("aberta", "atrasada")]
    out["solicitacoes"] = _solicitacoes_para(a, db.rows("SELECT * FROM empresa_solicitacoes WHERE empresa_id = ? AND status = 'aberta' ORDER BY id DESC", eid))
    return out


@router.get("/portal/catalogo")
def catalogo():
    eu_portal()
    return {"tipos_exame": [{"chave": k, "nome": v[0], "quando": normas.QUANDO_EXAME[k]} for k, v in normas.TIPOS_EXAME.items() if k != "monitoracao"],
            "situacoes": normas.SITUACOES, "status": normas.STATUS_ATENDIMENTO, "motivos_afastamento": normas.MOTIVOS_AFASTAMENTO,
            "permissoes": PERMISSOES, "etapas": atendimentos.ETAPAS, "campos_importacao": ocupacional.CAMPOS_IMPORT}


@router.get("/portal/estrutura")
def estrutura():
    a = eu_portal()
    est = ocupacional.estrutura(a["empresa_id"])
    r = restricao(a) or {}
    setores = [s for s in est["setores"] if not r.get("setores") or s["id"] in r["setores"]]
    ids = {s["id"] for s in setores}
    return {"unidades": [u for u in est["unidades"] if not r.get("unidades") or u["id"] in r["unidades"]],
            "setores": [{k: s[k] for k in ("id", "nome", "descricao", "unidade_id", "trabalhadores")} for s in setores],
            "cargos": [{k: c[k] for k in ("id", "nome", "cbo", "descricao", "setor_id", "trabalhadores")} for c in est["cargos"]
                       if not r.get("setores") or c["setor_id"] in ids or c["setor_id"] is None]}


@router.post("/portal/setores")
def novo_setor(body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    if a["setores"]:
        erro("Seu acesso é restrito a alguns setores: peça ao master para criar um setor.", 403)
    return {"id": ocupacional.criar_setor(a["empresa_id"], body)}


@router.post("/portal/cargos")
def novo_cargo(body: dict = Body(...)):
    """A função com a descrição das atividades: é dela que a clínica tira os riscos e os exames."""
    a = eu_portal("colaboradores_editar")
    setor = int(body["setor_id"]) if str(body.get("setor_id") or "").isdigit() else None
    if a["setores"] and setor not in a["setores"]:
        erro("Escolha um setor do seu acesso.", 403)
    return {"id": ocupacional.criar_cargo(a["empresa_id"], {**{k: body.get(k) for k in ("nome", "cbo", "descricao")}, "setor_id": setor})}


@router.get("/portal/colaboradores")
def colaboradores(busca: str = "", situacao: str = "", status: str = ""):
    a = eu_portal("colaboradores_ver")
    return {"trabalhadores": _trabalhadores_para(a, ocupacional.lista_trabalhadores(a["empresa_id"], busca, situacao, status, restricao=restricao(a)))}


@router.get("/portal/colaboradores/{tid}")
def colaborador(tid: int):
    a = eu_portal("colaboradores_ver")
    t = ocupacional.trabalhador_row(tid)
    if t["empresa_id"] != a["empresa_id"] or not ocupacional.dentro(t, restricao(a)):
        erro("Colaborador não encontrado.", 404)
    out = {**ocupacional.trabalhador_publico(t), "situacao": _situacao_para(a, ocupacional.situacao_de(tid)),
           "afastamentos": db.rows("SELECT id, inicio, fim, motivo FROM afastamentos WHERE trabalhador_id = ? ORDER BY inicio DESC", tid)}
    out.pop("proximo_meses", None)  # o intervalo que o médico definiu diz algo de saúde: a empresa vê só a data
    if set(a["permissoes"]) & {"asos_ver", "exames_solicitar"}:
        out["atendimentos"] = _atendimentos_para(a, atendimentos.lista(trabalhador_id=tid))
    return out


@router.post("/portal/colaboradores")
def novo_colaborador(body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    return {"id": ocupacional.criar_trabalhador(a["empresa_id"], {k: v for k, v in body.items() if k not in ("empresa_id", "proximo_meses")}, "portal",
                                                restricao(a))}


def _do_portal(tid: int, a: dict) -> dict:
    t = ocupacional.trabalhador_row(tid)
    if t["empresa_id"] != a["empresa_id"] or not ocupacional.dentro(t, restricao(a)):
        erro("Colaborador não encontrado.", 404)
    return t


@router.patch("/portal/colaboradores/{tid}")
def editar_colaborador(tid: int, body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    _do_portal(tid, a)
    ocupacional.atualizar_trabalhador(tid, {k: v for k, v in body.items() if k not in ("empresa_id", "proximo_meses")}, restricao(a))
    return {"ok": True}


@router.post("/portal/colaboradores/{tid}/desligar")
def desligar(tid: int, body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    _do_portal(tid, a)
    return ocupacional.desligar(tid, body.get("data"), restricao(a))


@router.post("/portal/colaboradores/{tid}/afastamentos")
def afastar(tid: int, body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    _do_portal(tid, a)
    return {"id": ocupacional.afastar(tid, body, restricao(a))}


@router.patch("/portal/afastamentos/{fid}")
def encerrar_afastamento(fid: int, body: dict = Body(...)):
    """A volta ao trabalho: {fim}. Afastamento de 30 dias ou mais por doença ou acidente pede o exame de retorno antes."""
    a = eu_portal("colaboradores_editar")
    ocupacional.mudar_afastamento(fid, {k: body[k] for k in ("fim", "observacao") if k in body}, restricao(a), a["empresa_id"])
    return {"ok": True}


@router.post("/portal/importar/previa")
def importar_previa(body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    return ocupacional.importar_previa(a["empresa_id"], body, restricao(a))


@router.post("/portal/importar/confirmar")
def importar_confirmar(body: dict = Body(...)):
    a = eu_portal("colaboradores_editar")
    return ocupacional.importar_confirmar(a["empresa_id"], body, "portal", restricao(a))


@router.get("/portal/atendimentos")
def exames(status: str = ""):
    a = eu_portal()
    if not set(a["permissoes"]) & {"colaboradores_ver", "exames_solicitar", "asos_ver"}:
        erro("Seu acesso não inclui os exames.", 403)
    ats = atendimentos.lista(empresa_id=a["empresa_id"], status=status or None, restricao=restricao(a))
    if "asos_ver" not in a["permissoes"]:
        for x in ats:
            x["conclusao"] = None
    return {"atendimentos": ats}


@router.post("/portal/atendimentos")
def pedir_exame(body: dict = Body(...)):
    """O pedido de exame: a clínica marca o dia (a data_preferida vai junto, como observação)."""
    a = eu_portal("exames_solicitar")
    tid = int(body.get("trabalhador_id") or 0)
    _do_portal(tid, a)
    obs = txt(body.get("observacao"), 600)
    if body.get("data_preferida"):
        d = normas.data(body["data_preferida"])
        if d:
            obs = (f"Prefere {d.strftime('%d/%m/%Y')}. " + obs).strip()
    if body.get("tipo") == "mudanca" and body.get("novo_cargo_id"):
        if not db.value("SELECT 1 FROM empresa_cargos WHERE id = ? AND empresa_id = ?", body["novo_cargo_id"], a["empresa_id"]):
            erro("Escolha a nova função entre as da empresa.")
    marcado = None
    if body.get("agendado_para"):  # a time the clinic opened to the companies (recepcao.horarios): booked straight away
        from . import recepcao
        if not recepcao.agenda_config()["ligada"]:
            erro("A clínica marca o dia: peça o exame sem horário e diga a data que prefere.", 409)
        if not recepcao.vaga_livre(body["agendado_para"]):
            erro("Esse horário não tem mais vaga. Escolha outro.", 409)
        marcado = str(body["agendado_para"])[:16]
    aid = atendimentos.criar(tid, body.get("tipo") or "", origem="portal", observacao=obs, novo_cargo_id=body.get("novo_cargo_id"), restricao=restricao(a),
                             agendado_para=marcado, vagas=recepcao_vagas() if marcado else None)
    return {"id": aid, "agendado_para": marcado}


@router.get("/portal/vencimentos")
def relatorio_vencimentos(dias: int = 60):
    """O relatório de vencimentos para imprimir: quem precisa de exame nas áreas de quem pede."""
    from . import comercial
    a = eu_portal("colaboradores_ver")
    if not 1 <= dias <= 365:
        erro("O período: de 1 a 365 dias.")
    return comercial.vencimentos_html(a["empresa_id"], dias, restricao(a))


@router.get("/portal/psicossocial")
def pesquisas_psicossociais():
    """As pesquisas de fatores psicossociais da empresa (NR-1): o link para distribuir, a participação e o resultado
    somado, que só aparece com respostas suficientes por grupo."""
    from . import psicossocial
    a = eu_portal("documentos_ver")
    if a["setores"] or a["unidades"]:
        erro("O resultado da pesquisa é da empresa toda: fica com quem não tem acesso restrito.", 403)
    return {"pesquisas": [psicossocial.publica(p) for p in db.rows("SELECT * FROM psico_pesquisas WHERE empresa_id = ? ORDER BY id DESC",
                                                                  a["empresa_id"])]}


def recepcao_vagas() -> int:
    from . import recepcao
    return recepcao.agenda_config()["vagas"]


@router.get("/portal/horarios")
def horarios(de: str = "", dias: int = 7):
    """Os horários com vaga que a clínica abriu para as empresas marcarem (vazio quando ela marca pelo pedido)."""
    from . import recepcao
    eu_portal("exames_solicitar")
    cfg = recepcao.agenda_config()
    if not cfg["ligada"]:
        return {"ligada": False, "dias": []}
    return {"ligada": True, "dias": recepcao.horarios(normas.data(de) or ocupacional.hoje(), dias, cfg),
            "ate": (ocupacional.hoje() + ocupacional.timedelta(days=cfg["dias_a_frente"])).isoformat(),  # the last day the clinic opens
            "endereco": recepcao.folhas.clinica()["endereco"]}


@router.post("/portal/atendimentos/{aid}/cancelar")
def cancelar_exame(aid: int, body: dict = Body(default={})):
    a = eu_portal("exames_solicitar")
    at = atendimentos.atendimento_row(aid)
    _do_portal(at["trabalhador_id"], a)
    if at["status"] not in ("solicitado", "agendado"):
        erro("Esse exame já começou ou terminou: fale com a clínica.", 409)
    with db.tx() as c:
        c.execute("UPDATE atendimentos SET status = 'cancelado', motivo_cancelamento = ?, atualizado_em = ? WHERE id = ?",
                  (txt(body.get("motivo"), 300) or "Cancelado pela empresa", iso(db.now()), aid))
        registrar(c, "Cancelou um pedido de exame pelo portal.")
    return {"ok": True}


@router.get("/portal/atendimentos/{aid}/aso")
def aso(aid: int, request: Request):
    a = eu_portal("asos_ver")
    at = atendimentos.atendimento_row(aid)
    _do_portal(at["trabalhador_id"], a)
    return atendimentos.aso_html(aid, base=atendimentos.busca_base(request))


@router.get("/portal/atendimentos/{aid}/guia")
def guia(aid: int):
    """A guia de encaminhamento que o RH manda ao colaborador ou ao candidato: os exames e o preparo, sem resultado."""
    from . import recepcao  # it builds on atendimentos, like this module
    a = eu_portal()
    if not set(a["permissoes"]) & {"exames_solicitar", "colaboradores_ver"}:
        erro("Seu acesso não inclui os exames.", 403)
    at = atendimentos.atendimento_row(aid)
    _do_portal(at["trabalhador_id"], a)
    return recepcao.guia_html(aid)


@router.get("/portal/documentos")
def documentos():
    a = eu_portal("documentos_ver")
    docs = [sst.documento_publico(d) for d in db.rows("SELECT * FROM sst_documentos WHERE empresa_id = ? AND visivel_empresa = 1 ORDER BY COALESCE(validade, '9999')",
                                                       a["empresa_id"])]
    arquivos = sst_arquivos.por_documento([d["id"] for d in docs if _baixa(d)])
    return {"documentos": [{**{k: d[k] for k in ("id", "tipo", "tipo_nome", "titulo", "responsavel", "registro", "emitido_em", "validade", "situacao", "observacao")},
                            "folha": _baixa(d) and d["tem_folha"],
                            "arquivos": [{k: x[k] for k in ("id", "nome", "tipo", "bytes", "paginas", "assinado", "assinado_por", "assinado_em")}
                                         for x in arquivos.get(d["id"], [])]}
                           for d in docs],
            "tem_pgr": bool(_liberado(a["empresa_id"], "pgr")), "tem_pcmso": bool(_liberado(a["empresa_id"], "pcmso"))}


def _baixa(d: dict) -> bool:
    """The files of a released document go to the company once it left the drafting (a draft's files are the clinic's)
    and unless it is about one person (sst_arquivos.SENSIVEIS)."""
    return bool(d["visivel_empresa"]) and d["status"] != "elaboracao" and d["tipo"] not in sst_arquivos.SENSIVEIS


def _documento_do_portal(did: int) -> dict:
    a = eu_portal("documentos_ver")
    d = db.row("SELECT * FROM sst_documentos WHERE id = ? AND empresa_id = ?", did, a["empresa_id"])
    if not d or not _baixa(d):
        erro("Esse documento ainda não foi liberado pela clínica.", 404)
    return d


@router.get("/portal/documentos/{did}/folha")
def folha_do_documento(did: int):
    """A document written and issued in Navid, as it was issued."""
    from . import elaborar
    return elaborar.folha_emitida(_documento_do_portal(did))


@router.get("/portal/documentos/{did}/arquivos/{fid}")
def arquivo_do_documento(did: int, fid: int, baixar: int = 0):
    return sst_arquivos.responder(fid, _documento_do_portal(did)["id"], bool(baixar))


def _liberado(eid: int, tipo: str):
    """The PGR or the PCMSO opens in the portal once the clinic released a current one (sst_documentos)."""
    return db.value("SELECT 1 FROM sst_documentos WHERE empresa_id = ? AND tipo = ? AND visivel_empresa = 1 AND status = 'vigente'", eid, tipo)


@router.get("/portal/documentos/{qual}")
def documento(qual: str):
    a = eu_portal("documentos_ver")
    if qual == "pgr" and _liberado(a["empresa_id"], "pgr"):
        return sst.pgr_html(a["empresa_id"], so_visivel=True)
    if qual == "pcmso" and _liberado(a["empresa_id"], "pcmso"):
        return sst.pcmso_html(a["empresa_id"], so_visivel=True)
    erro("Esse documento ainda não foi liberado pela clínica.", 404)


def _sem_restricao(a: dict, o_que: str) -> None:
    if restricao(a):
        erro(f"{o_que} são da empresa toda: ficam com quem não tem acesso restrito a setores ou unidades.", 403)


@router.get("/portal/faturas")
def faturas():
    a = eu_portal("financeiro_ver")
    _sem_restricao(a, "As faturas")  # their items name the workers and exams of every area
    return {"faturas": faturamento.lista(a["empresa_id"])}


@router.get("/portal/faturas/{fid}/folha")
def fatura(fid: int):
    a = eu_portal("financeiro_ver")
    _sem_restricao(a, "As faturas")
    if faturamento.fatura_row(fid)["empresa_id"] != a["empresa_id"]:
        erro("Fatura não encontrada.", 404)
    return faturamento.folha_fatura(fid)


@router.get("/portal/solicitacoes")
def solicitacoes():
    a = eu_portal()
    return {"solicitacoes": _solicitacoes_para(a, db.rows("SELECT s.*, t.nome trabalhador FROM empresa_solicitacoes s LEFT JOIN trabalhadores t "
                                                          "ON t.id = s.trabalhador_id WHERE s.empresa_id = ? ORDER BY s.status = 'resolvida', s.id DESC "
                                                          "LIMIT 100", a["empresa_id"]))}


@router.post("/portal/solicitacoes/{sid}/responder")
def responder(sid: int, body: dict = Body(...)):
    a = eu_portal()
    s = db.row("SELECT * FROM empresa_solicitacoes WHERE id = ? AND empresa_id = ?", sid, a["empresa_id"])
    if not s or not _solicitacoes_para(a, [s]):
        erro("Pedido não encontrado.", 404)
    resposta = ocupacional.texto_longo(body.get("resposta"), 2000)
    if not resposta:
        erro("Escreva a resposta.")
    with db.tx() as c:
        c.execute("UPDATE empresa_solicitacoes SET resposta = ?, status = 'respondida', respondido_por = ?, respondido_em = ? WHERE id = ?",
                  (resposta, auth.eu()["nome"], iso(db.now()), sid))
        registrar(c, "Respondeu um pedido de dados da clínica.")
    return {"ok": True}


@router.get("/portal/acessos")
def portal_acessos():
    a = eu_portal("acessos")
    lista = acessos(a["empresa_id"])
    if restricao(a):  # someone restricted to some areas sees only the accesses inside them
        lista = [x for x in lista if x["id"] == a["user_id"] or _dentro_do_teto(x, a)]
    return {"acessos": lista, "permissoes": {k: v for k, v in PERMISSOES.items() if k in a["permissoes"]}}


@router.post("/portal/acessos")
def portal_novo_acesso(body: dict = Body(...)):
    a = eu_portal("acessos")
    return convidar(a["empresa_id"], {**body, "master": False}, a["nome"], teto=a)


@router.patch("/portal/acessos/{uid}")
def portal_mudar_acesso(uid: int, body: dict = Body(...)):
    a = eu_portal("acessos")
    if uid == a["user_id"]:
        erro("Seu próprio acesso muda pelo master ou pela clínica.", 403)
    mudar_acesso(uid, {k: v for k, v in body.items() if k != "master"}, teto=a, eid=a["empresa_id"])
    return {"ok": True}


@router.post("/portal/acessos/{uid}/convite")
def portal_link(uid: int):
    """A new invite link. It also replaces the password of whoever opens it: never for the master or for someone wider
    than the person asking, and once the password exists, only the master generates one (a reset)."""
    a = eu_portal("acessos")
    if uid == a["user_id"]:
        erro("Para trocar a sua senha, use Minha conta.", 403)
    alvo = _do_acesso(uid, a["empresa_id"])
    _confere_teto(alvo, a, permissoes_tambem=True)
    criou_senha = str(alvo["convite"] or "").startswith("usado:") or (db.value("SELECT senha FROM users WHERE id = ?", uid) or "!") != "!"
    if criou_senha and not a["master"]:
        erro("Essa pessoa já criou a senha. Um link novo troca a senha dela: só o master da empresa ou a clínica gera.", 403)
    return novo_link(uid, a["empresa_id"])


@router.delete("/portal/acessos/{uid}")
def portal_tirar_acesso(uid: int):
    a = eu_portal("acessos")
    if uid == a["user_id"]:
        erro("Você não pode tirar o próprio acesso.", 403)
    tirar_acesso(uid, teto=a, eid=a["empresa_id"])
    return {"ok": True}
