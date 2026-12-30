"""Os atendimentos ocupacionais: o pedido (da empresa, pelo portal, ou da clínica), a agenda e a fila do dia, a ficha
de cada atendimento com a parte de cada profissional (recepção, triagem de enfermagem, exames complementares,
audiometria, avaliação psicossocial, exame clínico) e a conclusão no ASO.

O sigilo segue o que a clínica combinou: o(a) médico(a) vê o prontuário inteiro; a enfermagem vê a ficha aberta (do
atendimento que está acontecendo), nunca a de um atendimento concluído; a fonoaudiologia vê e lança as audiometrias
(com as anteriores, para comparar com a de referência); a psicologia, as avaliações psicossociais; a recepção, o
financeiro, a engenharia e a empresa cliente leem no máximo "apto" ou "inapto"."""

from __future__ import annotations

import secrets
import time
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Body, HTTPException, Request

from . import auth, central, db, folhas, normas
from .db import iso
from .ocupacional import (catalogo_exames, dentro, empresa_row, erro, exigir, inteiro, pode, preco_exame, registrar, texto_longo,
                          trabalhador_row, txt)

router = APIRouter(prefix="/api")

EDITAVEIS = ("agendado", "aguardando", "em_atendimento")  # onde os profissionais lançam a sua parte
EM_ABERTO = ("solicitado", "agendado", "aguardando", "em_atendimento")
ETAPAS = {"pedido": "Pedido da empresa", "agendado": "Agendado", "recepcao": "Recepção", "triagem": "Triagem", "exames": "Exames complementares",
          "medico": "Exame clínico", "aso": "ASO a entregar", "entregue": "ASO entregue", "faltou": "Não compareceu", "cancelado": "Cancelado"}


# ------------------------------------------------------------------ o que cada um vê
def atendimento_row(aid: int) -> dict:
    a = db.row("SELECT * FROM atendimentos WHERE id = ?", aid)
    if not a:
        erro("Atendimento não encontrado.", 404)
    return a


def aberta(a: dict) -> bool:
    return a["status"] in normas.ABERTOS


def acesso(a: dict) -> dict:
    """O que a pessoa pode ver e lançar neste atendimento."""
    total = pode("exame_clinico")
    enf = pode("triagem") and aberta(a)
    editavel = a["status"] in EDITAVEIS
    return {
        "ver": total or enf or pode("atend_ver", "atend_editar", "aso_emitir", "audiometria", "psicossocial", "exames_lancar"),
        "triagem_ver": total or enf, "triagem_editar": (total or pode("triagem")) and aberta(a),
        "clinico_ver": total or enf, "clinico_editar": total and editavel,
        "areas_ver": {"medico": total or enf, "fono": total or pode("audiometria") or enf, "psicologo": total or pode("psicossocial"),
                      "enfermagem": total or enf, "exames": total or pode("exames_lancar") or enf},
        "areas_editar": {"medico": total and editavel, "fono": (total or pode("audiometria")) and editavel,
                         "psicologo": pode("psicossocial") and editavel, "enfermagem": (total or pode("triagem")) and editavel,
                         "exames": (total or pode("exames_lancar")) and editavel},
        "agenda": pode("atend_editar"), "concluir": total and editavel, "reabrir": total and a["status"] == "concluido",
        "aso": pode("aso_emitir", "exame_clinico", "atend_editar") and a["status"] == "concluido",
    }


def _registrar_clinico(a: dict, texto: str) -> None:
    """Um membro da equipe abriu dados clínicos: uma linha no histórico (Configurações, Equipe), uma por meia hora."""
    q = db.quem.get()
    if not q or q.get("papel") != "equipe":
        return
    agora = db.now(seconds=True)
    if db.value("SELECT 1 FROM historico WHERE user_id = ? AND acao = 'clinico' AND texto = ? AND quando >= ?", q["user_id"], texto,
                (agora - timedelta(minutes=30)).isoformat(timespec="seconds")):
        return
    with db.tx() as c:
        c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, ip) VALUES (?, ?, ?, 'equipe', 'clinico', ?, ?)",
                  (agora.isoformat(timespec="seconds"), q["user_id"], q["nome"], texto, q.get("ip", "")))


def etapa(a: dict, exames: list[dict]) -> str:
    st = a["status"]
    if st == "solicitado":
        return "pedido"
    if st in ("agendado", "faltou", "cancelado"):
        return st
    if st == "concluido":
        return "entregue" if a["aso_entregue_em"] else "aso"
    if not a["triagem_em"]:
        return "triagem" if a["chegada_em"] else "recepcao"
    if any(e["status"] == "pendente" for e in exames):
        return "exames"
    return "medico"


# ------------------------------------------------------------------ criar (pela clínica, pelo portal, pela Íris)
def _riscos_do_cargo(cid: int | None) -> list[dict]:
    if not cid:
        return []
    return [{k: r[k] for k in ("tipo", "agente", "fonte", "intensidade") if r[k]}
            for r in db.rows("SELECT tipo, agente, fonte, intensidade FROM cargo_riscos WHERE cargo_id = ? ORDER BY id", cid)]


def _funcao(cargo: dict | None, anterior: str = "") -> str:
    """The function as it was on the day, for the ASO: its CBO and what it does; on a change of risks, the one before."""
    return db.dumps({k: v for k, v in {**{k: (cargo or {}).get(k) for k in ("cbo", "descricao")}, "anterior": anterior}.items() if v})


def exames_planejados(t: dict, tipo: str, cargo_id: int | None, quando: date) -> list[str]:
    """Os exames complementares que a matriz do PCMSO da função pede para este tipo de exame (no periódico, os que
    vencem até 30 dias depois do dia marcado; no demissional, a audiometria de até 120 dias antes vale)."""
    matriz = db.rows("SELECT * FROM cargo_exames WHERE cargo_id = ?", cargo_id) if cargo_id else []
    if tipo == "periodico":
        from .ocupacional import situacao_de
        s = situacao_de(t["id"])
        vencem = {i["exame"] for i in s.get("itens") or [] if i["exame"] != "clinico" and normas.data(i["vence_em"]) <= quando + timedelta(days=30)}
        feitos = {r["exame"] for r in db.rows("SELECT DISTINCT e.exame FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id "
                                                "WHERE a.trabalhador_id = ? AND e.status = 'realizado'", t["id"])}
        return [m["exame"] for m in matriz if m["periodico_meses"] > 0 and (m["exame"] in vencem or m["exame"] not in feitos)]
    campo = {"admissional": "admissional", "retorno": "retorno", "mudanca": "mudanca", "demissional": "demissional"}.get(tipo)
    if not campo:
        return []
    out = [m["exame"] for m in matriz if m[campo]]
    if tipo == "demissional" and "audiometria" in out:
        fim = normas.data(t["desligamento"]) or quando
        ultima = db.value("SELECT MAX(COALESCE(e.data, a.aso_data)) FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id "
                          "WHERE a.trabalhador_id = ? AND e.exame = 'audiometria' AND e.status = 'realizado'", t["id"])
        if ultima and 0 <= (fim - normas.data(ultima)).days <= normas.AUDIOMETRIA_DEMISSIONAL_DIAS:
            out.remove("audiometria")
    return out


def criar(tid: int, tipo: str, *, agendado_para: str | None = None, agora: bool = False, origem: str = "clinica", observacao: str = "",
          novo_cargo_id=None, exames: list | None = None, restricao: dict | None = None, vagas: int | None = None) -> int:
    """`vagas`: the places of the time the portal booked (recepcao.horarios), counted again inside the write."""
    t = trabalhador_row(tid)
    if not dentro(t, restricao):
        erro("Colaborador não encontrado.", 404)
    if tipo not in normas.TIPOS_EXAME:
        erro("Tipo de exame: admissional, periódico, retorno ao trabalho, mudança de riscos, monitoração pontual ou demissional.")
    if t["status"] == "desligado" and tipo != "demissional":
        erro(f"{t['nome']} está desligado(a): só o exame demissional.")
    nome_tipo = normas.TIPOS_EXAME[tipo][0].lower()
    if db.value(f"SELECT 1 FROM atendimentos WHERE trabalhador_id = ? AND tipo = ? AND status IN ({', '.join('?' * len(EM_ABERTO))})",
                tid, tipo, *EM_ABERTO):
        erro(f"Já existe um exame {nome_tipo} em aberto para {t['nome']}.", 409)
    cargo_id = t["cargo_id"]
    if tipo == "mudanca" and novo_cargo_id:
        cargo_id = int(novo_cargo_id)
        if not db.value("SELECT 1 FROM empresa_cargos WHERE id = ? AND empresa_id = ?", cargo_id, t["empresa_id"]):
            erro("A nova função precisa ser desta empresa.")
    cargo = db.row("SELECT c.*, s.nome setor FROM empresa_cargos c LEFT JOIN empresa_setores s ON s.id = c.setor_id WHERE c.id = ?", cargo_id) if cargo_id else None
    setor_nome = (db.value("SELECT nome FROM empresa_setores WHERE id = ?", t["setor_id"]) if t["setor_id"] else "") or (cargo or {}).get("setor") or ""
    marcado = None
    if agendado_para:
        try:
            marcado = datetime.fromisoformat(str(agendado_para)[:16])
        except ValueError:
            erro("Escreva o dia e a hora do exame.")
        if marcado.date() < db.now().date() - timedelta(days=1):
            erro("Esse dia já passou.")
    agora_dt = db.now()
    quando = marcado.date() if marcado else agora_dt.date()
    planejados = exames_planejados(t, tipo, cargo_id, quando)
    catalogo_ = {x["chave"]: x for x in catalogo_exames()}
    for ex in exames or []:
        if ex in catalogo_ and ex != "clinico" and ex not in planejados:
            planejados.append(ex)
    contrato = db.loads(empresa_row(t["empresa_id"])["contrato"], {})
    status = "aguardando" if agora else "agendado" if marcado else "solicitado"
    with db.tx() as c:
        if vagas is not None and marcado and (c.execute("SELECT COUNT(*) FROM atendimentos WHERE substr(agendado_para, 1, 16) = ? AND status IN "
                                                         "('agendado', 'aguardando', 'em_atendimento', 'concluido')",
                                                         (marcado.isoformat(timespec="minutes"),)).fetchone()[0] or 0) >= vagas:
            erro("Esse horário não tem mais vaga. Escolha outro.", 409)
        cur = c.execute(
            "INSERT INTO atendimentos (trabalhador_id, empresa_id, tipo, status, origem, solicitado_por, solicitado_em, observacao_empresa, agendado_para, "
            "chegada_em, setor_nome, cargo_nome, cargo_id, novo_cargo_id, riscos, aptidoes_pedidas, preco, criado_em, funcao) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (tid, t["empresa_id"], tipo, status, origem, auth.eu()["nome"] if auth.eu() else "", iso(agora_dt), texto_longo(observacao, 1000),
             marcado.isoformat(timespec="minutes") if marcado else None, iso(agora_dt) if agora else None, setor_nome, (cargo or {}).get("nome") or "",
             cargo_id, int(novo_cargo_id) if tipo == "mudanca" and novo_cargo_id else None, db.dumps(_riscos_do_cargo(cargo_id)),
             (cargo or {}).get("aptidoes") or "[]", preco_exame("clinico", contrato, list(catalogo_.values())), iso(agora_dt),
             _funcao(cargo, (db.value("SELECT nome FROM empresa_cargos WHERE id = ?", t["cargo_id"]) or "") if tipo == "mudanca" and cargo_id != t["cargo_id"] else "")))
        aid = cur.lastrowid
        for ex in planejados:
            info = catalogo_.get(ex) or {"nome": ex, "area": "exames"}
            c.execute("INSERT OR IGNORE INTO atendimento_exames (atendimento_id, exame, nome, area, preco) VALUES (?, ?, ?, ?, ?)",
                      (aid, ex, info["nome"], info["area"], preco_exame(ex, contrato, list(catalogo_.values()))))
        quando_txt = f" para {marcado.strftime('%d/%m às %H:%M')}" if marcado else " (chegou agora)" if agora else ""
        registrar(c, f"{'Pediu' if origem == 'portal' else 'Marcou'} o exame {nome_tipo} de {t['nome']}{quando_txt}.")
    return aid


@router.post("/oc/atendimentos")
def novo_atendimento(body: dict = Body(...)):
    """{trabalhador_id, tipo, agendado_para (AAAA-MM-DDTHH:MM) ou agora: true, novo_cargo_id (mudança), exames: [chaves a mais]}"""
    exigir("atend_editar")
    tid = int(body.get("trabalhador_id") or 0)
    if not tid:
        erro("Escolha o colaborador.")
    aid = criar(tid, body.get("tipo") or "", agendado_para=body.get("agendado_para"), agora=bool(body.get("agora")),
                observacao=body.get("observacao") or "", novo_cargo_id=body.get("novo_cargo_id"), exames=body.get("exames") or [])
    return {"id": aid}


# ------------------------------------------------------------------ a agenda e a fila
def lista(*, dia: str | None = None, de: str | None = None, ate: str | None = None, status: str | None = None, empresa_id: int | None = None,
          trabalhador_id: int | None = None, restricao: dict | None = None, limite: int = 800) -> list[dict]:
    onde, args = ["1"], []
    if dia:
        # the day's queue: booked or arrived that day, the ASO dated that day, and whoever is still in the clinic
        onde.append("(substr(a.agendado_para, 1, 10) = ? OR substr(a.chegada_em, 1, 10) = ? OR (a.status = 'concluido' AND a.aso_data = ?) "
                    "OR a.status IN ('aguardando', 'em_atendimento'))")
        args += [dia, dia, dia]
    if de and ate:
        onde.append("(substr(COALESCE(a.agendado_para, a.chegada_em, a.solicitado_em), 1, 10) BETWEEN ? AND ?)")
        args += [de, ate]
    if status:
        sts = [s for s in status.split(",") if s in normas.STATUS_ATENDIMENTO]
        if sts:
            onde.append(f"a.status IN ({', '.join('?' * len(sts))})")
            args += sts
    if empresa_id:
        onde.append("a.empresa_id = ?")
        args.append(empresa_id)
    if trabalhador_id:
        onde.append("a.trabalhador_id = ?")
        args.append(trabalhador_id)
    linhas = db.rows(f"SELECT a.*, t.nome, t.cpf, t.setor_id t_setor, t.unidade_id t_unidade, t.telefone, "
                     f"COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM atendimentos a JOIN trabalhadores t ON t.id = a.trabalhador_id "
                     f"JOIN empresas e ON e.id = a.empresa_id WHERE {' AND '.join(onde)} "
                     f"ORDER BY COALESCE(a.agendado_para, a.chegada_em, a.solicitado_em) DESC LIMIT {int(limite)}", *args)
    exames: dict[int, list] = {}
    if linhas:
        ids = ",".join(str(int(l["id"])) for l in linhas)
        for e in db.rows(f"SELECT id, atendimento_id, exame, nome, area, status FROM atendimento_exames WHERE atendimento_id IN ({ids}) ORDER BY id"):
            exames.setdefault(e["atendimento_id"], []).append(e)
    out = []
    for a in linhas:
        if restricao and not dentro({"setor_id": a["t_setor"], "unidade_id": a["t_unidade"]}, restricao):
            continue
        ex = exames.get(a["id"], [])
        out.append({"id": a["id"], "trabalhador_id": a["trabalhador_id"], "nome": a["nome"], "cpf_fmt": normas.cpf_fmt(a["cpf"]) if a["cpf"] else "",
                    "telefone": a["telefone"], "empresa_id": a["empresa_id"], "empresa": a["empresa"], "tipo": a["tipo"],
                    "tipo_nome": normas.TIPOS_EXAME.get(a["tipo"], (a["tipo"],))[0], "status": a["status"],
                    "status_nome": normas.STATUS_ATENDIMENTO.get(a["status"], a["status"]), "etapa": etapa(a, ex),
                    "etapa_nome": ETAPAS.get(etapa(a, ex), ""), "origem": a["origem"], "agendado_para": a["agendado_para"], "chegada_em": a["chegada_em"],
                    "concluido_em": a["concluido_em"], "solicitado_em": a["solicitado_em"], "observacao_empresa": a["observacao_empresa"],
                    "cargo_nome": a["cargo_nome"], "setor_nome": a["setor_nome"], "conclusao": a["conclusao"] if a["status"] == "concluido" else None,
                    "aso_numero": a["aso_numero"], "aso_data": a["aso_data"], "aso_entregue_em": a["aso_entregue_em"],
                    "exames": [{"nome": e["nome"], "status": e["status"], "area": e["area"]} for e in ex],
                    "pendentes": sum(e["status"] == "pendente" for e in ex)})
    return out


@router.get("/oc/atendimentos")
def listar(dia: str = "", de: str = "", ate: str = "", status: str = "", empresa_id: int | None = None, trabalhador_id: int | None = None):
    exigir("atend_ver", "atend_editar", "triagem", "audiometria", "psicossocial", "exames_lancar", "exame_clinico", "aso_emitir")
    for v in (dia, de, ate):
        if v and not normas.data(v):
            erro("Escreva a data como AAAA-MM-DD.")
    return {"atendimentos": lista(dia=dia or None, de=de or None, ate=ate or None, status=status or None, empresa_id=empresa_id,
                                  trabalhador_id=trabalhador_id),
            "etapas": ETAPAS, "hoje": db.now().date().isoformat()}


# ------------------------------------------------------------------ a ficha
def _exame_publico(e: dict, ver: bool) -> dict:
    base = {k: e[k] for k in ("id", "exame", "nome", "area", "status", "data")}
    if not ver:
        return base
    return {**base, "resultado": e["resultado"], "valores": db.loads(e["valores"], {}), "laudo": e["laudo"], "referencia": bool(e["referencia"]),
            "responsavel": e["responsavel"], "registro": e["registro"], "lancado_em": e["lancado_em"]}


def audiometrias_do(tid: int, ate_id: int | None = None) -> list[dict]:
    """As audiometrias realizadas do colaborador, em ordem, com a referência de cada uma (Anexo II, 5.5)."""
    linhas = db.rows("SELECT e.*, a.aso_data, a.tipo FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id "
                     "WHERE a.trabalhador_id = ? AND e.exame = 'audiometria' AND e.status = 'realizado' ORDER BY COALESCE(e.data, a.aso_data), e.id", tid)
    for l in linhas:
        l["valores"] = db.loads(l["valores"], {})
    refs = normas.referencias(linhas)
    out = []
    for l, r in zip(linhas, refs):
        out.append({"id": l["id"], "atendimento_id": l["atendimento_id"], "data": l["data"] or l["aso_data"], "tipo": l["tipo"],
                    "valores": l["valores"], "laudo": l["laudo"], "referencia_id": linhas[r]["id"] if r is not None else None,
                    "classificacao": (l["valores"] or {}).get("classificacao") or {}})
        if ate_id and l["id"] == ate_id:
            break
    return out


def _agentes(riscos: list[dict]) -> list[str]:
    return [r["agente"] for r in riscos if r["tipo"] != "ausencia"]


def _clinico_anterior(a: dict) -> dict | None:
    """The last concluded exam's anamnesis, so the physician starts from it instead of asking everything again."""
    x = db.row("SELECT * FROM atendimentos WHERE trabalhador_id = ? AND id != ? AND status = 'concluido' AND clinico_em IS NOT NULL ORDER BY aso_data DESC, id DESC LIMIT 1",
               a["trabalhador_id"], a["id"])
    return {"data": x["aso_data"], "tipo_nome": normas.TIPOS_EXAME[x["tipo"]][0], "anamnese": db.loads(x["anamnese"], {}),
            "exame_fisico": db.loads(x["exame_fisico"], {})} if x else None


def _cargo_do_exame(a: dict, cargo_id: int | None = None) -> dict | None:
    cid = cargo_id or (a["novo_cargo_id"] if a["tipo"] == "mudanca" and a["novo_cargo_id"] else a["cargo_id"]) \
        or db.value("SELECT cargo_id FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
    return db.row("SELECT c.*, s.nome setor FROM empresa_cargos c LEFT JOIN empresa_setores s ON s.id = c.setor_id WHERE c.id = ? AND c.empresa_id = ?",
                  cid, a["empresa_id"]) if cid else None


def funcao_mudou(a: dict) -> list[str]:
    """What the function says today and this atendimento, opened before, does not: the ASO prints what is in the atendimento."""
    k = _cargo_do_exame(a)
    if not k:
        return []
    out = []
    chave = lambda rs: {(r["tipo"], r["agente"]) for r in rs}  # noqa: E731
    agora, antes = chave(_riscos_do_cargo(k["id"])), chave(db.loads(a["riscos"], []))
    if agora != antes:
        novos, saiu = [x[1] for x in sorted(agora - antes)], [x[1] for x in sorted(antes - agora)]
        out.append("Riscos: " + "; ".join(x for x in (f"entrou {', '.join(novos)}" if novos else "", f"saiu {', '.join(saiu)}" if saiu else "") if x) + ".")
    if set(db.loads(k["aptidoes"], [])) != set(db.loads(a["aptidoes_pedidas"], [])):
        out.append("As aptidões que a função pede são outras.")
    if k["nome"] != a["cargo_nome"]:
        out.append(f"Função: {k['nome']}.")
    tem = {r["exame"] for r in db.rows("SELECT exame FROM atendimento_exames WHERE atendimento_id = ?", a["id"])}
    faltam = [x["nome"] for x in catalogo_exames() if x["chave"] in exames_do_pcmso(a, k["id"]) - tem]
    if faltam:
        out.append("Exames do PCMSO que não estão aqui: " + ", ".join(faltam) + ".")
    return out


@router.post("/oc/atendimentos/{aid}/atualizar-funcao")
def atualizar_funcao(aid: int, body: dict = Body(default={})):
    """Leva para o atendimento aberto a função como está hoje na empresa: riscos, aptidões, descrição e os exames do
    PCMSO que faltam (nenhum exame sai). {cargo_id}: escolhe a função de quem estava sem."""
    exigir("atend_editar", "exame_clinico")
    a = atendimento_row(aid)
    if a["status"] not in EM_ABERTO:
        erro("Este atendimento já terminou: o ASO fica como foi emitido.", 409)
    escolhido = None
    if body.get("cargo_id"):
        if a["cargo_id"]:
            erro("O colaborador já tem função. Mude no cadastro dele, ou marque um exame de mudança de riscos.", 409)
        escolhido = int(body["cargo_id"])
    k = _cargo_do_exame(a, escolhido)
    if not k:
        erro("Escolha uma função desta empresa.")
    contrato = db.loads(empresa_row(a["empresa_id"])["contrato"], {})
    info = {x["chave"]: x for x in catalogo_exames()}
    with db.tx() as c:
        if escolhido:
            c.execute("UPDATE trabalhadores SET cargo_id = ?, setor_id = COALESCE(setor_id, ?) WHERE id = ?", (k["id"], k["setor_id"], a["trabalhador_id"]))
        c.execute("UPDATE atendimentos SET cargo_id = COALESCE(cargo_id, ?), cargo_nome = ?, setor_nome = CASE WHEN setor_nome = '' THEN ? ELSE setor_nome END, "
                  "riscos = ?, aptidoes_pedidas = ?, funcao = ?, atualizado_em = ? WHERE id = ?",
                  (k["id"], k["nome"], k["setor"] or "", db.dumps(_riscos_do_cargo(k["id"])), k["aptidoes"] or "[]", _funcao(k, db.loads(a["funcao"], {}).get("anterior") or ""),
                   iso(db.now()), aid))
        tem = {r[0] for r in c.execute("SELECT exame FROM atendimento_exames WHERE atendimento_id = ?", (aid,))}
        for ex in sorted(exames_do_pcmso(a, k["id"]) - tem):
            x = info.get(ex) or {"nome": ex, "area": "exames"}
            c.execute("INSERT OR IGNORE INTO atendimento_exames (atendimento_id, exame, nome, area, preco) VALUES (?, ?, ?, ?, ?)",
                      (aid, ex, x["nome"], x["area"], preco_exame(ex, contrato)))
        registrar(c, f"Atualizou a função e os riscos do atendimento pela função {k['nome']}.")
    return ficha(aid)


def ficha(aid: int) -> dict:
    a = atendimento_row(aid)
    ac = acesso(a)
    if not ac["ver"]:
        erro("Seu acesso não inclui esse atendimento.", 403)
    t = trabalhador_row(a["trabalhador_id"])
    e = empresa_row(a["empresa_id"])
    exames = db.rows("SELECT * FROM atendimento_exames WHERE atendimento_id = ? ORDER BY id", aid)
    pcmso = exames_do_pcmso(a)
    aberto = a["status"] not in ("concluido", "cancelado")
    riscos = db.loads(a["riscos"], [])
    porque = normas.motivos_dos_exames(_agentes(riscos), db.loads(a["aptidoes_pedidas"], []))
    out = {k: a[k] for k in ("id", "trabalhador_id", "empresa_id", "tipo", "status", "origem", "solicitado_por", "solicitado_em", "observacao_empresa",
                             "agendado_para", "chegada_em", "concluido_em", "setor_nome", "cargo_nome", "cargo_id", "novo_cargo_id", "aso_numero",
                             "aso_data", "aso_entregue_em", "motivo_cancelamento", "autoriza_resultado")}
    out.update({"tipo_nome": normas.TIPOS_EXAME[a["tipo"]][0], "status_nome": normas.STATUS_ATENDIMENTO.get(a["status"], a["status"]),
                "etapa": etapa(a, exames), "riscos": db.loads(a["riscos"], []), "aptidoes_pedidas": db.loads(a["aptidoes_pedidas"], []),
                "conclusao": a["conclusao"] if a["status"] == "concluido" or ac["clinico_ver"] else None,
                "aptidoes": db.loads(a["aptidoes"], {}) if a["status"] == "concluido" or ac["clinico_ver"] else {},
                "observacoes_aso": a["observacoes_aso"], "medico": db.loads(a["medico"], {}), "proximo_meses": a["proximo_meses"] if ac["clinico_ver"] else None,
                "trabalhador": {"nome": t["nome"], "cpf_fmt": normas.cpf_fmt(t["cpf"]) if t["cpf"] else "", "nascimento": t["nascimento"],
                                "idade": normas.idade(t["nascimento"], db.now().date()), "sexo": t["sexo"], "matricula": t["matricula"],
                                "telefone": t["telefone"], "admissao": t["admissao"], "status": t["status"]},
                "empresa": {"nome": e["nome_fantasia"] or e["razao_social"], "razao_social": e["razao_social"], "inscricao_fmt": normas.cnpj_fmt(e["inscricao"]),
                            "grau_risco": e["grau_risco"], "medico_pcmso": db.loads(e["medico_pcmso"], {})},
                "exames": [{**_exame_publico(x, ac["areas_ver"].get(x["area"], False)), "do_pcmso": x["exame"] in pcmso, "motivos": porque.get(x["exame"], [])}
                           for x in exames], "acesso": ac, "funcao": db.loads(a["funcao"], {}), "funcao_mudou": funcao_mudou(a) if aberto else [],
                "falta_para_concluir": falta_para_concluir(a, exames) if a["status"] not in ("concluido", "cancelado") else [],
                "alertas": alertas_da_ficha(a, e) if a["status"] not in ("concluido", "cancelado") and ac["clinico_ver"] else []})
    if ac["triagem_ver"]:
        out.update({"triagem": db.loads(a["triagem"], {}), "triagem_por": a["triagem_por"], "triagem_em": a["triagem_em"]})
    if ac["clinico_ver"]:
        out.update({"anamnese": db.loads(a["anamnese"], {}), "exame_fisico": db.loads(a["exame_fisico"], {}), "clinico_por": a["clinico_por"],
                    "clinico_em": a["clinico_em"], "foco": normas.foco_clinico(normas.rotulos_da_funcao(_agentes(riscos), db.loads(a["aptidoes_pedidas"], []))),
                    "anterior": _clinico_anterior(a) if ac["clinico_editar"] and aberto else None})
    # the earlier audiometries come from closed atendimentos: the physician and the audiology, never the nursing of the open ficha
    if ac["areas_ver"]["fono"] and pode("audiometria", "exame_clinico") and any(x["exame"] == "audiometria" for x in exames):
        out["audiometrias"] = audiometrias_do(a["trabalhador_id"])
    if ac["clinico_ver"] or any(ac["areas_ver"][k] for k in ("fono", "psicologo")):
        _registrar_clinico(a, f"Abriu a ficha do atendimento de {t['nome']}.")
    out["novo_cargo_nome"] = db.value("SELECT nome FROM empresa_cargos WHERE id = ?", a["novo_cargo_id"]) if a["novo_cargo_id"] else ""
    out["formularios"] = {"anamnese": normas.ANAMNESE_PERGUNTAS, "anamnese_grupos": normas.ANAMNESE_GRUPOS, "anamnese_textos": normas.ANAMNESE_TEXTOS,
                          "epi": normas.EPI_USO, "mao": normas.MAO_DOMINANTE, "exame_fisico": normas.EXAME_FISICO,
                          "parecer_psicossocial": normas.PARECER_PSICOSSOCIAL, "instrumentos": normas.INSTRUMENTOS_PSICOSSOCIAIS}
    return out


@router.get("/oc/atendimentos/{aid}")
def ver(aid: int):
    exigir("atend_ver", "atend_editar", "triagem", "audiometria", "psicossocial", "exames_lancar", "exame_clinico", "aso_emitir")
    return ficha(aid)


@router.patch("/oc/atendimentos/{aid}")
def editar(aid: int, body: dict = Body(...)):
    """Remarcar (agendado_para), a observação, o tipo enquanto nada foi lançado, e a autorização do colaborador para o
    resultado dos exames ir ao eSocial."""
    exigir("atend_editar")
    a = atendimento_row(aid)
    sets, args = [], []
    if "agendado_para" in body:
        if a["status"] not in ("solicitado", "agendado", "faltou"):
            erro("Só dá para remarcar um exame que ainda não começou.")
        try:
            quando = datetime.fromisoformat(str(body["agendado_para"])[:16])
        except ValueError:
            erro("Escreva o dia e a hora do exame.")
        if quando.date() < db.now().date():
            erro("Esse dia já passou.")
        sets += ["agendado_para = ?", "status = 'agendado'"]
        args.append(quando.isoformat(timespec="minutes"))
    if "observacao_empresa" in body:
        sets.append("observacao_empresa = ?")
        args.append(texto_longo(body["observacao_empresa"], 1000))
    if "autoriza_resultado" in body:
        sets.append("autoriza_resultado = ?")
        args.append(int(bool(body["autoriza_resultado"])))
    if "tipo" in body:
        if body["tipo"] not in normas.TIPOS_EXAME:
            erro("Tipo de exame inválido.")
        if a["triagem_em"] or a["clinico_em"] or a["status"] not in ("solicitado", "agendado", "aguardando", "faltou"):
            erro("O atendimento já começou ou terminou: o tipo não muda mais.", 409)
        sets.append("tipo = ?")
        args.append(body["tipo"])
    if not sets:
        return ficha(aid)
    with db.tx() as c:
        c.execute(f"UPDATE atendimentos SET {', '.join(sets)}, atualizado_em = ? WHERE id = ?", (*args, iso(db.now()), aid))
        nome = db.value("SELECT nome FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
        registrar(c, f"Atualizou o atendimento de {nome}.")
    return ficha(aid)


ACOES = {
    "chegou": (("agendado", "solicitado", "faltou"), "aguardando", "Registrou a chegada de {nome}."),
    "faltou": (("agendado",), "faltou", "Registrou que {nome} não compareceu."),
    "cancelar": (("solicitado", "agendado", "aguardando", "faltou"), "cancelado", "Cancelou o exame de {nome}."),
    "reabrir": (("concluido", "cancelado", "faltou"), None, "Reabriu o atendimento de {nome}."),
    "entregar": (("concluido",), "concluido", "Registrou a entrega do ASO de {nome}."),
}


# ------------------------------------------------------------------ cada profissional na sua parte
def _numero(v, lo: float, hi: float, nome: str) -> float | None:
    if v in (None, ""):
        return None
    try:
        n = float(str(v).replace(",", "."))
    except ValueError:
        erro(f"{nome}: escreva um número.")
    if not lo <= n <= hi:
        erro(f"{nome}: confira o valor ({lo:g} a {hi:g}).")
    return n


def _quem_lanca() -> tuple[str, str]:
    """O nome e o registro profissional (CRM, CRFa, CRP) de quem está lançando."""
    u = auth.eu() or {}
    if u.get("papel") == "equipe":
        m = db.row("SELECT registro, registro_uf FROM colaboradores WHERE user_id = ?", u["id"]) or {}
        reg = " ".join(x for x in (m.get("registro") or "", m.get("registro_uf") or "") if x)
        return u.get("nome") or "", reg
    p = db.row("SELECT nome, crp, end_uf FROM profile WHERE id = 1") or {}
    return p.get("nome") or u.get("nome") or "", " ".join(x for x in (p.get("crp") or "", p.get("end_uf") or "") if x)


@router.put("/oc/atendimentos/{aid}/triagem")
def triagem(aid: int, body: dict = Body(...)):
    """Sinais vitais, medidas e acuidade visual, lançados pela enfermagem com a ficha aberta."""
    a = atendimento_row(aid)
    if not acesso(a)["triagem_editar"]:
        if a["status"] not in normas.ABERTOS:
            erro("A triagem é lançada com o colaborador na clínica (registre a chegada antes).", 409)
        erro("Seu acesso não inclui a triagem.", 403)
    t: dict = {}
    for k, lo, hi, nome in (("pa_sistolica", 50, 260, "Pressão sistólica"), ("pa_diastolica", 30, 160, "Pressão diastólica"),
                            ("fc", 30, 220, "Frequência cardíaca"), ("fr", 6, 60, "Frequência respiratória"), ("temperatura", 33, 42, "Temperatura"),
                            ("spo2", 50, 100, "Saturação"), ("peso", 25, 300, "Peso"), ("altura", 120, 230, "Altura (cm)"),
                            ("cintura", 40, 200, "Circunferência abdominal"), ("glicemia", 20, 600, "Glicemia capilar")):
        n = _numero(body.get(k), lo, hi, nome)
        if n is not None:
            t[k] = n
    if t.get("peso") and t.get("altura"):
        t["imc"] = round(t["peso"] / (t["altura"] / 100) ** 2, 1)
    for k in ("acuidade_od", "acuidade_oe", "acuidade_ao"):
        if body.get(k):
            t[k] = txt(body[k], 12)
    t["correcao"] = bool(body.get("correcao"))
    for k, n in (("queixa", 500), ("observacoes", 1000), ("alergias", 300), ("medicamentos", 500)):
        if body.get(k):
            t[k] = texto_longo(body[k], n)
    nome, reg = _quem_lanca()
    agora = iso(db.now())
    with db.tx() as c:
        c.execute("UPDATE atendimentos SET triagem = ?, triagem_por = ?, triagem_em = ?, status = 'em_atendimento', atualizado_em = ? WHERE id = ?",
                  (db.dumps(t), nome, agora, agora, aid))
        if any(k in t for k in ("acuidade_od", "acuidade_oe")):
            # the values go in as they are typed; the exam counts as done once its result (normal or alterado) is said
            res = body.get("acuidade_resultado") if body.get("acuidade_resultado") in ("normal", "alterado") else ""
            c.execute("UPDATE atendimento_exames SET valores = ?, responsavel = ?, registro = ?, lancado_em = ?, "
                      "resultado = CASE WHEN ? != '' THEN ? ELSE resultado END, "
                      "status = CASE WHEN ? != '' OR resultado != '' THEN 'realizado' ELSE status END, "
                      "data = CASE WHEN ? != '' OR resultado != '' THEN ? ELSE data END WHERE atendimento_id = ? AND exame = 'acuidade_visual'",
                      (db.dumps({k: t[k] for k in ("acuidade_od", "acuidade_oe", "acuidade_ao", "correcao") if k in t}), nome, reg, agora,
                       res, res, res, res, db.now().date().isoformat(), aid))
        tn = db.value("SELECT nome FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
        registrar(c, f"Lançou a triagem de {tn}.")
    return ficha(aid)


@router.post("/oc/atendimentos/{aid}/exames")
def incluir_exame(aid: int, body: dict = Body(...)):
    exigir("atend_editar", "exame_clinico", "exames_lancar")
    a = atendimento_row(aid)
    if a["status"] not in EM_ABERTO:
        erro("Este atendimento já terminou.", 409)
    chave = str(body.get("exame") or "")
    info = next((x for x in catalogo_exames() if x["chave"] == chave), None)
    if not info or chave == "clinico":
        erro("Escolha um exame da tabela da clínica.")
    contrato = db.loads(empresa_row(a["empresa_id"])["contrato"], {})
    with db.tx() as c:
        if c.execute("SELECT 1 FROM atendimento_exames WHERE atendimento_id = ? AND exame = ?", (aid, chave)).fetchone():
            erro("Esse exame já está no atendimento.", 409)
        cur = c.execute("INSERT INTO atendimento_exames (atendimento_id, exame, nome, area, preco) VALUES (?, ?, ?, ?, ?)",
                        (aid, chave, info["nome"], info["area"], preco_exame(chave, contrato)))
        registrar(c, f"Incluiu {info['nome']} no atendimento.")
    return {"id": cur.lastrowid}


def _exame(eid: int) -> tuple[dict, dict]:
    e = db.row("SELECT * FROM atendimento_exames WHERE id = ?", eid)
    if not e:
        erro("Exame não encontrado.", 404)
    return e, atendimento_row(e["atendimento_id"])


def _valores_audiometria(v: dict) -> dict:
    """Os limiares conferidos (de -10 a 120 dB, de 5 em 5) e os dados do exame que o Anexo II pede no resultado."""
    out: dict = {}
    for lado in ("od", "oe"):
        o = (v.get(lado) or {}) if isinstance(v.get(lado), dict) else {}
        lado_out = {}
        for via, freqs in (("aerea", normas.FREQ_AEREA), ("ossea", normas.FREQ_OSSEA)):
            vals = {}
            for f in freqs:
                x = (o.get(via) or {}).get(str(f), (o.get(via) or {}).get(f)) if isinstance(o.get(via), dict) else None
                if x in (None, ""):
                    continue
                n = _numero(x, -10, 120, f"{'OD' if lado == 'od' else 'OE'} {f} Hz")
                vals[str(f)] = int(round(n))
            lado_out[via] = vals
        out[lado] = lado_out
    out["repouso_horas"] = _numero(v.get("repouso_horas"), 0, 240, "Repouso auditivo")
    for k, n in (("meatoscopia_od", 120), ("meatoscopia_oe", 120), ("audiometro", 120), ("observacoes", 1000)):
        if v.get(k):
            out[k] = txt(v[k], n)
    if v.get("aferido_em"):
        d = normas.data(v["aferido_em"])
        if not d:
            erro("A data da aferição do audiômetro: escreva como dd/mm/aaaa.")
        out["aferido_em"] = d.isoformat()
    for k in ("lrf_od", "lrf_oe", "iprf_od", "iprf_oe"):
        if v.get(k) not in (None, ""):
            out[k] = _numero(v[k], -10, 120 if k.startswith("lrf") else 100, k.upper())
    return out


@router.patch("/oc/atendimento-exames/{eid}")
def lancar_exame(eid: int, body: dict = Body(...)):
    """O resultado de um exame complementar, por quem é da área dele. A audiometria é classificada pelo Anexo II da
    NR-7 e comparada com a de referência; o laudo vem pronto e o(a) fonoaudiólogo(a) pode completar."""
    e, a = _exame(eid)
    ac = acesso(a)
    status = body.get("status", e["status"])
    so_dispensa = status == "dispensado" and set(body) <= {"status", "laudo"}
    if not ac["areas_editar"].get(e["area"]) and not (so_dispensa and ac["clinico_editar"]):
        if a["status"] not in EDITAVEIS:
            erro("Este atendimento não está aberto: peça ao(à) médico(a) para reabrir.", 409)
        erro("Seu acesso não inclui lançar esse exame.", 403)
    if status not in ("pendente", "realizado", "dispensado"):
        erro("Situação do exame: pendente, realizado ou dispensado.")
    nome, reg = _quem_lanca()
    d: dict = {"status": status, "responsavel": nome if status != "pendente" else "", "registro": reg if status != "pendente" else "",
               "lancado_em": iso(db.now()) if status != "pendente" else None}
    d["data"] = (normas.data(body.get("data")) or db.now().date()).isoformat() if status == "realizado" else None
    if d["data"] and normas.data(d["data"]) > db.now().date():
        erro("A data do exame não pode ser depois de hoje.")
    valores = body.get("valores") if isinstance(body.get("valores"), dict) else db.loads(e["valores"], {})
    resultado = body.get("resultado", e["resultado"]) if body.get("resultado", e["resultado"]) in ("normal", "alterado", "") else ""
    laudo = texto_longo(body.get("laudo", e["laudo"]), 4000)
    referencia = 0
    if e["exame"] == "audiometria" and status == "realizado":
        valores = _valores_audiometria(valores)
        antes = {k: v for k, v in db.loads(e["valores"], {}).items() if k != "classificacao"}
        mudou = antes != valores or e["data"] != d["data"]
        anteriores = [x for x in audiometrias_do(a["trabalhador_id"]) if x["id"] != eid and (x["data"] or "") <= d["data"]]
        refs = normas.referencias(anteriores + [{"valores": valores}])
        ref = anteriores[refs[-1]]["valores"] if refs and refs[-1] is not None else None
        r = normas.laudo_audiometria(valores, ref)
        if r["resultado"] == "":
            erro("Faltam limiares da via aérea (500 a 8.000 Hz) em uma das orelhas.")
        valores["classificacao"] = {"od": r["orelhas"]["od"], "oe": r["orelhas"]["oe"], "ord_exame": r["ord_exame"], "ind_result": r["ind_result"],
                                    "avisos": r["avisos"], "referencia_id": anteriores[refs[-1]]["id"] if ref else None}
        if "resultado" not in body:
            resultado = r["resultado"]
        if not body.get("laudo") and ("laudo" in body or mudou or not e["laudo"]):
            laudo = r["texto"]
        evols = {o.get("evolucao") for o in r["orelhas"].values()}
        referencia = int(r["ord_exame"] == 1 or bool(evols & {"desencadeamento", "agravamento"}))
    elif e["exame"] == "psicossocial" and status == "realizado":
        parecer = valores.get("parecer")
        if parecer not in normas.PARECER_PSICOSSOCIAL:
            erro("Escolha o parecer da avaliação psicossocial.")
        valores = {"parecer": parecer, "instrumentos": [x for x in valores.get("instrumentos") or [] if x in normas.INSTRUMENTOS_PSICOSSOCIAIS],
                   "fatores": texto_longo(valores.get("fatores"), 2000), "recomendacoes": texto_longo(valores.get("recomendacoes"), 2000)}
        if "resultado" not in body:
            resultado = "alterado" if parecer == "desfavoravel" else "normal"
    if status == "realizado" and not resultado:
        erro("Diga se o resultado foi normal ou alterado.")
    with db.tx() as c:
        c.execute("UPDATE atendimento_exames SET status = ?, data = ?, resultado = ?, valores = ?, laudo = ?, referencia = ?, responsavel = ?, registro = ?, "
                  "lancado_em = ? WHERE id = ?",
                  (status, d["data"], resultado if status == "realizado" else "", db.dumps(valores), laudo, referencia, d["responsavel"], d["registro"],
                   d["lancado_em"], eid))
        if a["status"] == "aguardando" and status != "pendente":
            c.execute("UPDATE atendimentos SET status = 'em_atendimento', atualizado_em = ? WHERE id = ?", (iso(db.now()), a["id"]))
        tn = db.value("SELECT nome FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
        registrar(c, f"{'Dispensou' if status == 'dispensado' else 'Lançou'} {e['nome']} de {tn}.")
    return ficha(a["id"])


@router.delete("/oc/atendimento-exames/{eid}")
def tirar_exame(eid: int):
    exigir("atend_editar", "exame_clinico")
    e, a = _exame(eid)
    if a["status"] not in EM_ABERTO:
        erro("Este atendimento já terminou: peça ao(à) médico(a) para reabrir.", 409)
    if e["exame"] in exames_do_pcmso(a) and not pode("exame_clinico"):
        erro("Esse exame é pedido pelo PCMSO da empresa: só o(a) médico(a) tira ou dispensa.", 403)
    if e["status"] != "pendente":
        erro("Esse exame já foi lançado: marque como dispensado, se não vale.", 409)
    with db.tx() as c:
        c.execute("DELETE FROM atendimento_exames WHERE id = ?", (eid,))
        registrar(c, f"Tirou {e['nome']} do atendimento.")
    return ficha(a["id"])


@router.put("/oc/atendimentos/{aid}/clinico")
def clinico(aid: int, body: dict = Body(...)):
    """A anamnese ocupacional e o exame físico (só o médico)."""
    a = atendimento_row(aid)
    if not acesso(a)["clinico_editar"]:
        erro("Só o(a) médico(a) lança o exame clínico, com o atendimento aberto.", 403)
    perguntas = {k for k, _ in normas.ANAMNESE_PERGUNTAS}
    an = body.get("anamnese") if isinstance(body.get("anamnese"), dict) else {}
    anamnese = {"respostas": {k: bool(v) for k, v in (an.get("respostas") or {}).items() if k in perguntas},
                "detalhes": {k: texto_longo(v, 500) for k, v in (an.get("detalhes") or {}).items() if k in perguntas and v}}
    for k, _ in normas.ANAMNESE_TEXTOS:
        if an.get(k):
            anamnese[k] = texto_longo(an[k], 3000)
    if an.get("epi_uso") in normas.EPI_USO:
        anamnese["epi_uso"] = an["epi_uso"]
    if an.get("mao_dominante") in normas.MAO_DOMINANTE:
        anamnese["mao_dominante"] = an["mao_dominante"]
    for k in ("epi_quais", "outro_trabalho"):
        if an.get(k):
            anamnese[k] = txt(an[k], 300)
    empregos = [{k: txt(x.get(k), 160) for k in ("empresa", "funcao", "tempo", "exposicao")} for x in (an.get("empregos") if isinstance(an.get("empregos"), list) else [])[:12]
                if isinstance(x, dict)]
    if empregos := [x for x in empregos if any(x.values())]:
        anamnese["empregos"] = empregos
    ef = body.get("exame_fisico") if isinstance(body.get("exame_fisico"), dict) else {}
    exame_fisico = {}
    for k, _ in normas.EXAME_FISICO:
        x = ef.get(k)
        if isinstance(x, dict):
            exame_fisico[k] = {"normal": bool(x.get("normal", True)), "texto": texto_longo(x.get("texto"), 1000)}
    if ef.get("observacoes"):
        exame_fisico["observacoes"] = texto_longo(ef["observacoes"], 2000)
    nome, _ = _quem_lanca()
    agora = iso(db.now())
    with db.tx() as c:
        c.execute("UPDATE atendimentos SET anamnese = ?, exame_fisico = ?, clinico_por = ?, clinico_em = ?, status = 'em_atendimento', "
                  "chegada_em = COALESCE(chegada_em, ?), atualizado_em = ? WHERE id = ?",
                  (db.dumps(anamnese), db.dumps(exame_fisico), nome, agora, agora, agora, aid))
        tn = db.value("SELECT nome FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
        registrar(c, f"Lançou o exame clínico de {tn}.")
    return ficha(aid)


def _medico_padrao() -> dict:
    u = auth.eu() or {}
    if u.get("papel") == "equipe":
        m = db.row("SELECT registro, registro_uf FROM colaboradores WHERE user_id = ?", u["id"]) or {}
        reg = m.get("registro") or ""
        return {"nome": u.get("nome") or "", "crm": normas.crm_numero(reg), "uf": normas.crm_uf(reg, m.get("registro_uf") or "")}
    p = db.row("SELECT nome, crp, end_uf FROM profile WHERE id = 1") or {}
    return {"nome": p.get("nome") or "", "crm": normas.crm_numero(p.get("crp")), "uf": normas.crm_uf(p.get("crp"), p.get("end_uf") or "")}


def falta_para_concluir(a: dict, exames: list[dict] | None = None) -> list[str]:
    """What still stands between the ficha and the ASO: the worker in the clinic, the clinical exam recorded, every
    exam launched or dispensed."""
    out = []
    if a["status"] not in ("aguardando", "em_atendimento"):
        out.append("Registre a chegada do colaborador." if a["status"] in ("solicitado", "agendado", "faltou") else "Este atendimento não está aberto.")
    if not a["clinico_em"]:
        out.append("Lance o exame clínico (anamnese e exame físico).")
    exames = exames if exames is not None else db.rows("SELECT nome, status FROM atendimento_exames WHERE atendimento_id = ?", a["id"])
    faltam = [x["nome"] for x in exames if x["status"] == "pendente"]
    if faltam:
        out.append("Faltam exames: " + ", ".join(faltam) + ". Lance o resultado ou marque como dispensado.")
    return out


def alertas_da_ficha(a: dict, e: dict) -> list[str]:
    """What the physician should know before signing the ASO."""
    out = []
    riscos = db.loads(a["riscos"], [])
    if not riscos:
        out.append("A função não tem riscos cadastrados no PGR: o ASO sai com os riscos \"não informados\". Cadastre os riscos da função "
                   "(ou a ausência deles) na empresa.")
    if not (db.loads(e["medico_pcmso"], {}) or {}).get("nome") and (e["grau_risco"] or 0) >= 1:
        out.append("A empresa não tem médico responsável pelo PCMSO cadastrado: o ASO sai com \"Não há\" nesse campo.")
    if not a["cargo_nome"]:
        out.append("O colaborador está sem função: o ASO pede a função (NR-7, 7.5.19.1).")
    if not db.value("SELECT cpf FROM trabalhadores WHERE id = ?", a["trabalhador_id"]):
        out.append("O colaborador está sem CPF: o ASO pede o CPF (NR-7, 7.5.19.1).")
    return out


def exames_do_pcmso(a: dict, cargo_id: int | None = None) -> set[str]:
    """The exams the company's PCMSO asks for this kind of exam (the ones only the physician removes)."""
    t = trabalhador_row(a["trabalhador_id"])
    quando = normas.data(a["agendado_para"]) or db.now().date()
    return set(exames_planejados(t, a["tipo"], cargo_id or a["novo_cargo_id"] if a["tipo"] == "mudanca" and a["novo_cargo_id"] else a["cargo_id"], quando))


def concluir(aid: int, body: dict) -> dict:
    """A conclusão (apto ou inapto), as aptidões que a função pede, as observações do ASO (sem diagnóstico) e o
    intervalo do próximo periódico: o ASO ganha número, o S-2220 entra na fila do eSocial."""
    exigir("exame_clinico")
    a = atendimento_row(aid)
    falta = falta_para_concluir(a)
    if falta:
        erro(" ".join(falta), 409)
    conclusao = body.get("conclusao")
    if conclusao not in normas.CONCLUSOES:
        erro("Diga se o colaborador está apto ou inapto para a função.")
    pedidas = db.loads(a["aptidoes_pedidas"], [])
    aptidoes = {}
    for k in pedidas:
        v = (body.get("aptidoes") or {}).get(k) if isinstance(body.get("aptidoes"), dict) else None
        aptidoes[k] = v if v in ("apto", "inapto") else ("inapto" if conclusao == "inapto" else "apto")
    medico = {**_medico_padrao(), **{k: txt(v, 80) for k, v in (body.get("medico") or {}).items() if k in ("nome", "crm", "uf") and v}}
    medico["uf"] = normas.crm_uf(medico.get("crm"), medico.get("uf") or "")
    medico["crm"] = normas.crm_numero(medico.get("crm"))
    if not medico.get("nome") or not medico.get("crm"):
        erro("Falta o nome e o CRM de quem examinou (cadastre o CRM em Configurações, Equipe, ou escreva aqui).")
    dia = normas.data(body.get("data")) or db.now().date()
    if dia > db.now().date():
        erro("A data do ASO não pode ser depois de hoje.")
    proximo = inteiro(body.get("proximo_meses"), "O próximo periódico", 1, 24)
    agora = iso(db.now())
    t = trabalhador_row(a["trabalhador_id"])
    with db.tx() as c:
        numero = a["aso_numero"] or (c.execute("SELECT COALESCE(MAX(aso_numero), 0) + 1 FROM atendimentos").fetchone()[0])
        # the PCMSO physician of the day goes with the ASO: a reprint years later shows who it was then
        pcmso = db.value("SELECT medico_pcmso FROM empresas WHERE id = ?", a["empresa_id"]) or "{}"
        c.execute("UPDATE atendimentos SET status = 'concluido', conclusao = ?, aptidoes = ?, observacoes_aso = ?, proximo_meses = ?, medico = ?, "
                  "aso_numero = ?, aso_data = ?, concluido_em = ?, atualizado_em = ?, medico_pcmso = ?, "
                  "aso_codigo = CASE WHEN aso_codigo = '' THEN ? ELSE aso_codigo END WHERE id = ?",
                  (conclusao, db.dumps(aptidoes), txt(body.get("observacoes_aso"), 600), proximo, db.dumps(medico), numero, dia.isoformat(), agora,
                   agora, pcmso, novo_codigo(), aid))
        if proximo:
            c.execute("UPDATE trabalhadores SET proximo_meses = ? WHERE id = ?", (proximo, t["id"]))
        if a["tipo"] == "admissional" and t["status"] != "desligado":
            c.execute("UPDATE trabalhadores SET status = 'ativo' WHERE id = ?", (t["id"],))
        if a["tipo"] == "retorno":
            c.execute("UPDATE trabalhadores SET status = 'ativo' WHERE id = ?", (t["id"],))
            c.execute("UPDATE afastamentos SET fim = ? WHERE trabalhador_id = ? AND fim IS NULL", ((dia - timedelta(days=1)).isoformat(), t["id"]))
        if a["tipo"] == "mudanca" and a["novo_cargo_id"]:
            c.execute("UPDATE trabalhadores SET cargo_id = ?, setor_id = COALESCE((SELECT setor_id FROM empresa_cargos WHERE id = ?), setor_id) WHERE id = ?",
                      (a["novo_cargo_id"], a["novo_cargo_id"], t["id"]))
        if a["tipo"] == "demissional" and t["desligamento"] and normas.data(t["desligamento"]) <= dia:
            c.execute("UPDATE trabalhadores SET status = 'desligado' WHERE id = ?", (t["id"],))
        registrar(c, f"Concluiu o exame {normas.TIPOS_EXAME[a['tipo']][0].lower()} de {t['nome']}: ASO nº {numero}.")
    from . import sst
    sst.evento_s2220(aid)
    if a["tipo"] == "mudanca" and a["novo_cargo_id"]:
        sst.evento_s2240(t["id"])
    return ficha(aid)


# ------------------------------------------------------------------ o prontuário do colaborador
@router.get("/oc/trabalhadores/{tid}")
def prontuario(tid: int):
    """O cadastro, a situação dos exames e os atendimentos (para todos com acesso); o histórico clínico de cada área
    só para quem é dela (o médico vê tudo)."""
    exigir("empresas_ver", "atend_ver", "atend_editar", "exame_clinico", "audiometria", "psicossocial", "triagem", "exames_lancar")
    from .ocupacional import situacao_de, trabalhador_publico
    t = trabalhador_row(tid)
    total = pode("exame_clinico")
    sit = situacao_de(tid)
    if not total and t["proximo_meses"]:  # an interval the physician set for this person says something about their health
        sit = {**sit, "itens": [{k: v for k, v in i.items() if not (i["exame"] == "clinico" and k == "meses")} for i in sit["itens"]]}
    out = {**trabalhador_publico(t), "situacao": sit,
           "afastamentos": db.rows("SELECT * FROM afastamentos WHERE trabalhador_id = ? ORDER BY inicio DESC", tid),
           "atendimentos": lista(trabalhador_id=tid), "acesso": {"clinico": total, "audiometria": total or pode("audiometria"),
                                                                "psicossocial": total or pode("psicossocial"), "editar": pode("empresas_editar", "atend_editar")},
           "cats": db.rows("SELECT id, data_acidente, tipo, tipo_cat, afastamento, obito FROM cats WHERE trabalhador_id = ? ORDER BY data_acidente DESC", tid)}
    if out["acesso"]["audiometria"]:
        out["audiometrias"] = audiometrias_do(tid)
    if out["acesso"]["psicossocial"]:
        out["psicossociais"] = [{"id": r["id"], "data": r["data"], "resultado": r["resultado"], "valores": db.loads(r["valores"], {}), "laudo": r["laudo"],
                                 "responsavel": r["responsavel"]} for r in db.rows(
            "SELECT e.* FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id WHERE a.trabalhador_id = ? AND e.exame = 'psicossocial' "
            "AND e.status = 'realizado' ORDER BY e.data DESC", tid)]
    if total:
        hist = []
        for a in db.rows("SELECT * FROM atendimentos WHERE trabalhador_id = ? AND status IN ('concluido', 'em_atendimento') ORDER BY COALESCE(aso_data, chegada_em) DESC", tid):
            hist.append({"id": a["id"], "tipo": a["tipo"], "tipo_nome": normas.TIPOS_EXAME[a["tipo"]][0], "data": a["aso_data"] or (a["chegada_em"] or "")[:10],
                         "conclusao": a["conclusao"], "triagem": db.loads(a["triagem"], {}), "anamnese": db.loads(a["anamnese"], {}),
                         "exame_fisico": db.loads(a["exame_fisico"], {}), "observacoes_aso": a["observacoes_aso"], "medico": db.loads(a["medico"], {}),
                         "exames": [_exame_publico(x, True) for x in db.rows("SELECT * FROM atendimento_exames WHERE atendimento_id = ? ORDER BY id", a["id"])]})
        out["historico"] = hist
        out["proximo_meses"] = t["proximo_meses"]
    if total or out["acesso"]["audiometria"] or out["acesso"]["psicossocial"]:
        _registrar_clinico({"id": 0}, f"Abriu o prontuário ocupacional de {t['nome']}.")
    return out


# ------------------------------------------------------------------ as folhas: ASO, laudo da audiometria, prontuário
CODIGO_LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # without 0/O and 1/I, which a person reading it could mix up


def novo_codigo() -> str:
    """The ASO's authenticity code (10 symbols, about 10^15 possibilities): its QR opens the clinic's verification page."""
    return "".join(secrets.choice(CODIGO_LETRAS) for _ in range(10))


def codigo_do_aso(aid: int) -> str:
    """The ASO's code; an ASO concluded before the codes existed gets one now."""
    cod = db.value("SELECT aso_codigo FROM atendimentos WHERE id = ?", aid) or ""
    if not cod:
        cod = novo_codigo()
        with db.tx() as c:
            c.execute("UPDATE atendimentos SET aso_codigo = ? WHERE id = ? AND aso_codigo = ''", (cod, aid))
        cod = db.value("SELECT aso_codigo FROM atendimentos WHERE id = ?", aid)
    return cod


def link_verificacao(base: str, codigo: str) -> str:
    return f"{base.rstrip('/')}/c/{auth.slug_atual()}/aso/{codigo}"


RISCO_NAO_INFORMADO = "Riscos ocupacionais não informados no PGR da empresa para esta função."
RISCO_AUSENTE = "Ausência de perigos ou fatores de risco que necessitem de controle médico previsto no PCMSO."


def _riscos_do_aso(riscos: list[dict]) -> str:
    """Each group of risk and its hazards, one line per group. Nothing assessed is not the same as "no risk" (NR-7, 7.5.19.1 c)."""
    if not riscos:
        return f"<div>{RISCO_NAO_INFORMADO}</div>"
    por_tipo: dict[str, list] = {}
    for r in riscos:
        if r["tipo"] != "ausencia" and r["agente"] not in por_tipo.setdefault(r["tipo"], []):
            por_tipo[r["tipo"]].append(r["agente"])
    if not any(por_tipo.values()):
        return f"<div>{RISCO_AUSENTE}</div>"
    return folhas.tabela(["Tipo de risco", "Perigos ou fatores de risco"],
                         [[normas.TIPOS_RISCO.get(k, (k,))[0], "; ".join(por_tipo[k])] for k in normas.TIPOS_RISCO if por_tipo.get(k)])


def aso_html(aid: int, aviso: str | None = None, base: str | None = None, previa: dict | None = None):
    """The ASO to print. `base` (the address the clinic is opened at): the QR code and the address that check the
    ASO is authentic, as the market's systems print it. `previa`: the conclusion as it is being filled (conclusao,
    aptidoes, observacoes_aso, medico, data), to look at the sheet before issuing it."""
    a = atendimento_row(aid)
    if previa is not None:
        medico = {**_medico_padrao(), **{k: txt(v, 80) for k, v in (previa.get("medico") or {}).items() if k in ("nome", "crm", "uf") and v}}
        pedidas = db.loads(a["aptidoes_pedidas"], [])
        a = {**a, "conclusao": previa.get("conclusao") if previa.get("conclusao") in normas.CONCLUSOES else None, "aso_numero": a["aso_numero"] or "a gerar",
             "aso_data": (normas.data(previa.get("data")) or db.now().date()).isoformat(), "observacoes_aso": txt(previa.get("observacoes_aso"), 600),
             "medico": db.dumps(medico), "medico_pcmso": "{}",
             "aptidoes": db.dumps({k: v for k, v in (previa.get("aptidoes") if isinstance(previa.get("aptidoes"), dict) else {}).items() if k in pedidas})}
        base = None
    elif a["status"] != "concluido":
        erro("O ASO sai quando o exame é concluído.", 409)
    t = trabalhador_row(a["trabalhador_id"])
    e = empresa_row(a["empresa_id"])
    e_ = folhas.e
    exames = db.rows("SELECT exame, nome, data, status FROM atendimento_exames WHERE atendimento_id = ? AND status = 'realizado' ORDER BY data, id", aid)
    riscos = db.loads(a["riscos"], [])
    medico = db.loads(a["medico"], {})
    pcmso = db.loads(a["medico_pcmso"], {}) or db.loads(e["medico_pcmso"], {})
    aptidoes = db.loads(a["aptidoes"], {})
    funcao = db.loads(a["funcao"], {})
    tipos = "".join(f'<span style="margin-right:14px;white-space:nowrap"><span class="x">{"X" if k == a["tipo"] else "&nbsp;"}</span>{e_(v[0])}</span>'
                    for k, v in normas.TIPOS_EXAME.items())
    porque = normas.motivos_dos_exames(_agentes(riscos), db.loads(a["aptidoes_pedidas"], []))
    linhas_ex = ([["Exame clínico ocupacional", folhas.dmy(a["aso_data"]), "Todos os exames ocupacionais"]]
                 + [[x["nome"], folhas.dmy(x["data"]), "; ".join(porque.get(x["exame"], [])) or "PCMSO da empresa"] for x in exames])
    apt_html = ""
    if aptidoes:
        apt_html = "<h2>Aptidão para atividades específicas</h2><div class=\"grade\">" + "".join(
            f'<div class="linha-apt"><span>{e_(normas.APTIDOES.get(k, k))}</span><b class="{"ok" if v == "apto" else "bad"}">{"Apto" if v == "apto" else "Inapto"}</b></div>'
            for k, v in aptidoes.items()) + "</div>"
    conclusao = (f'<div class="conclusao"><span class="x">{"X" if a["conclusao"] == "apto" else "&nbsp;"}</span><b>APTO</b> para a função'
                 f'<span style="margin-left:40px"><span class="x">{"X" if a["conclusao"] == "inapto" else "&nbsp;"}</span><b>INAPTO</b> para a função</span></div>')
    nasc = f"{folhas.dmy(t['nascimento'])} ({normas.idade(t['nascimento'], normas.data(a['aso_data']))} anos)" if normas.data(t["nascimento"]) else ""
    corpo = (folhas.cabecalho(f"ASO nº {a['aso_numero']}<br>{folhas.dmy(a['aso_data'])}")
             + "<h1>ATESTADO DE SAÚDE OCUPACIONAL (ASO)</h1><div class=\"sub\">NR-7, item 7.5.19</div>"
             + "<h2>Empresa</h2><div class=\"grade\">" + folhas.campo("Razão social", e["razao_social"])
             + folhas.campo({"cnpj": "CNPJ", "cpf": "CPF", "caepf": "CAEPF", "cno": "CNO"}.get(e["tipo_inscricao"], "Inscrição"), normas.cnpj_fmt(e["inscricao"])) + "</div>"
             + "<h2>Colaborador(a) e função</h2><div class=\"grade tres\">" + folhas.campo("Nome completo", t["nome"]) + folhas.campo("CPF", normas.cpf_fmt(t["cpf"]))
             + folhas.campo("Nascimento", nasc)
             + folhas.campo("Função" if a["tipo"] != "mudanca" else "Nova função", a["cargo_nome"] + (f" (CBO {funcao['cbo']})" if funcao.get("cbo") else ""))
             + folhas.campo("Setor", a["setor_nome"]) + folhas.campo("Matrícula", t["matricula"]) + (folhas.campo("Função anterior", funcao["anterior"]) if funcao.get("anterior") else "") + "</div>"
             + (f'<div class="pequeno"><b>Atividades:</b> {e_(_resumo(funcao["descricao"], 400))}</div>' if funcao.get("descricao") else "")
             + f"<h2>Tipo de exame</h2><div>{tipos}</div>"
             + f"<h2>Perigos ou fatores de risco (PGR) com controle médico</h2>{_riscos_do_aso(riscos)}"
             + "<h2>Exames realizados</h2>" + folhas.tabela(["Exame", "Data", "Relacionado a"], linhas_ex)
             + apt_html + "<h2>Conclusão</h2>" + conclusao
             + (f"<div><b>Observações:</b> {e_(a['observacoes_aso'])}</div>" if a["observacoes_aso"] else "")
             + "<div class=\"grade\" style=\"margin-top:12px\">"
             + folhas.campo("Médico(a) responsável pelo PCMSO", f"{pcmso.get('nome', '')} {_crm(pcmso)}" if pcmso.get("nome") else "Não há")
             + folhas.campo("Médico(a) examinador(a)", f"{medico.get('nome', '')} {_crm(medico)}") + "</div>"
             + f'<div class="assinaturas"><div>{e_(medico.get("nome", ""))}<br>{e_(_crm(medico))} · {folhas.dmy(a["aso_data"])}</div>'
             + f'<div>{e_(t["nome"])}<br>Recebi a minha via em ____/____/______</div></div>'
             + (_bloco_autenticidade(link_verificacao(base, codigo_do_aso(aid)), codigo_do_aso(aid)) if base else "")
             + "<footer>O ASO não traz diagnóstico: o resultado dos exames fica no prontuário, sob sigilo médico (LGPD, dados de saúde). "
             + "A empresa guarda este atestado; o prontuário fica guardado por 20 anos depois do desligamento (NR-7).</footer>")
    if previa is not None:
        aviso = "Prévia do ASO, sem valor: ainda não foi emitido. Confira a função, os riscos e os exames antes de concluir."
    return folhas.pagina(f"ASO {a['aso_numero']} {t['nome']}", corpo, **({"aviso": aviso} if aviso is not None else {}))


def _resumo(t: str, n: int) -> str:
    t = " ".join((t or "").split())
    return t if len(t) <= n else t[:n].rsplit(" ", 1)[0] + "..."


_previas: dict[str, tuple[float, str | None, int, dict]] = {}   # {chave: (quando, clínica, atendimento, conclusão)}: minutos, só na memória


@router.post("/oc/atendimentos/{aid}/aso/previa")
def previa_do_aso(aid: int, body: dict = Body(default={})):
    """The ASO as it would come out now, with the conclusion being filled (the physician's screen, before issuing).
    Answers the address of the sheet, good for a few minutes: what is being written never goes in the address."""
    exigir("exame_clinico")
    atendimento_row(aid)
    agora = time.monotonic()
    for k in [k for k, v in list(_previas.items()) if agora - v[0] > 600] + list(_previas)[:-200]:
        _previas.pop(k, None)
    chave = secrets.token_urlsafe(16)
    _previas[chave] = (agora, auth.slug_atual(), aid, {k: body.get(k) for k in ("conclusao", "aptidoes", "observacoes_aso", "medico", "data")})
    return {"caminho": f"/oc/atendimentos/{aid}/aso/previa/{chave}"}


@router.get("/oc/atendimentos/{aid}/aso/previa/{chave}")
def abrir_previa(aid: int, chave: str):
    exigir("exame_clinico")
    p = _previas.get(chave)
    if not p or p[1:3] != (auth.slug_atual(), aid) or time.monotonic() - p[0] > 600:
        erro("Esta prévia venceu. Peça outra na ficha do atendimento.", 404)
    return aso_html(aid, previa=p[3])


# ------------------------------------------------------------------ a ficha impressa
def _opcoes(opcoes: list[tuple[str, bool]]) -> str:
    return "".join(f'<span><span class="x">{"X" if marcada else "&nbsp;"}</span>{folhas.e(rotulo)}</span>' for rotulo, marcada in opcoes)


def _tabela_ficha(cab: tuple[str, str, str], grupos: list[tuple[str, list[tuple[str, str, str]]]]) -> str:
    """Uma linha por pergunta (o texto, as opções marcadas e o espaço do detalhe), com o assunto como uma linha da mesma
    tabela: as colunas ficam alinhadas e cabe mais em cada página."""
    x = folhas.e
    linhas = "".join((f'<tr class="g"><td colspan="3">{x(g)}</td></tr>' if g else "")
                     + "".join(f'<tr><td>{x(q)}</td><td class="o">{op}</td><td>{x(d)}</td></tr>' for q, op, d in itens) for g, itens in grupos if itens)
    return (f'<table class="form"><colgroup><col style="width:42%"><col style="width:{"26" if len(cab[1]) > 8 else "17"}%"><col></colgroup>'
            f'<thead><tr>{"".join(f"<th>{x(c)}</th>" for c in cab)}</tr></thead><tbody>{linhas}</tbody></table>')


def _vazio(altura: int = 18) -> folhas.Html:
    return folhas.Html(f'<span style="display:inline-block;height:{altura}px"></span>')


@router.get("/oc/atendimentos/{aid}/ficha")
def ficha_impressa(aid: int, branco: int = 0):
    """A ficha clínica para imprimir: preenchida (só o médico, faz parte do prontuário) ou em branco, com os dados do
    colaborador, da função e dos riscos, para preencher à mão."""
    a = atendimento_row(aid)
    if branco:
        exigir("atend_ver", "atend_editar", "exame_clinico", "triagem")
    elif not pode("exame_clinico"):
        erro("A ficha preenchida faz parte do prontuário: só o(a) médico(a) abre.", 403)
    t = trabalhador_row(a["trabalhador_id"])
    emp = empresa_row(a["empresa_id"])
    x = folhas.e
    if not branco:
        _registrar_clinico(a, f"Abriu a ficha clínica de {t['nome']} para imprimir.")
    tr = {} if branco else db.loads(a["triagem"], {})
    an = {} if branco else db.loads(a["anamnese"], {})
    ef = {} if branco else db.loads(a["exame_fisico"], {})
    funcao = db.loads(a["funcao"], {})
    dia = a["aso_data"] or (a["chegada_em"] or a["agendado_para"] or "")[:10]
    linha = lambda v: v if v not in (None, "") else (_vazio() if branco else "—")  # noqa: E731
    num = lambda v: f"{v:g}".replace(".", ",") if isinstance(v, (int, float)) else ""  # noqa: E731
    respostas, detalhes = an.get("respostas") or {}, an.get("detalhes") or {}
    rotulos = dict(normas.ANAMNESE_PERGUNTAS)
    perguntas = _tabela_ficha(("Pergunta", "Resposta", "Detalhe"), [
        (g, [(rotulos[k], _opcoes([("Sim", respostas.get(k) is True), ("Não", respostas.get(k) is False)]), detalhes.get(k) or "") for k in ks])
        for g, ks in normas.ANAMNESE_GRUPOS])
    escolha = lambda k, opcoes: folhas.Html(f'<span class="opcoes">{_opcoes([(v, False) for v in opcoes.values()])}</span>') if branco else opcoes.get(an.get(k), "")  # noqa: E731
    empregos = [[j.get(k) or "—" for k in ("empresa", "funcao", "tempo", "exposicao")] for j in an.get("empregos") or []] or ([[_vazio()] * 4] * 3 if branco else [])
    textos = {**dict(normas.ANAMNESE_TEXTOS), "historia_ocupacional": "Outras exposições e observações do trabalho"}

    def bloco(k):
        if an.get(k):
            return f'<div class="todo"><h3>{x(textos[k])}</h3><p style="white-space:pre-line">{x(an[k])}</p></div>'
        return f'<div><h3>{x(textos[k])}</h3><div class="escrever"{' style="height:96px"' if k in ("avaliacao", "conduta") else ""}></div></div>' if branco else ""
    blocos = lambda *ks: f'<div class="blocos">{"".join(bloco(k) for k in ks)}</div>'  # noqa: E731
    fisico = []
    for k, nome in normas.EXAME_FISICO:
        v = ef.get(k) or {}
        if branco or v:
            normal = bool(v) and v.get("normal", True)
            fisico.append((nome, _opcoes([("Sem alterações", normal), ("Alterado", bool(v) and not normal)]), v.get("texto") or ""))
    exames = db.rows("SELECT nome, status, data, resultado FROM atendimento_exames WHERE atendimento_id = ? ORDER BY id", aid)
    med = db.loads(a["medico"], {}) or ({} if branco else {"nome": a["clinico_por"]})
    pa = f"{num(tr.get('pa_sistolica'))}/{num(tr.get('pa_diastolica'))} mmHg" if tr.get("pa_sistolica") else ""
    corpo = (folhas.cabecalho(folhas.dmy(dia)) + "<h1>FICHA CLÍNICA OCUPACIONAL</h1>"
             + f'<div class="sub">{x(normas.TIPOS_EXAME[a["tipo"]][0])} · documento sigiloso, parte do prontuário médico</div>'
             + "<h2>Identificação</h2><div class=\"grade\">" + folhas.campo("Nome", t["nome"]) + folhas.campo("CPF", normas.cpf_fmt(t["cpf"]))
             + folhas.campo("Nascimento", f"{folhas.dmy(t['nascimento'])} ({normas.idade(t['nascimento'], normas.data(dia) or db.now().date())} anos)" if normas.data(t["nascimento"]) else "")
             + folhas.campo("Empresa", emp["razao_social"]) + folhas.campo("Função", a["cargo_nome"] + (f" (CBO {funcao['cbo']})" if funcao.get("cbo") else ""))
             + folhas.campo("Setor", a["setor_nome"]) + folhas.campo("Admissão", folhas.dmy(t["admissao"])) + folhas.campo("Telefone", normas.telefone_fmt(t["telefone"])) + "</div>"
             + (f'<div class="pequeno"><b>Atividades:</b> {x(_resumo(funcao["descricao"], 400))}</div>' if funcao.get("descricao") else "")
             + "<h2>Riscos da função</h2>" + _riscos_do_aso(db.loads(a["riscos"], []))
             + "<h2>Triagem</h2>" + folhas.tabela(["Pressão", "FC (bpm)", "FR (irpm)", "Temp. (°C)", "SpO₂ (%)", "Peso (kg)"],
                                                  [[linha(pa), linha(num(tr.get("fc"))), linha(num(tr.get("fr"))), linha(num(tr.get("temperatura"))), linha(num(tr.get("spo2"))), linha(num(tr.get("peso")))]])
             + folhas.tabela(["Altura (cm)", "IMC", "Cintura (cm)", "Glicemia", "Acuidade OD", "Acuidade OE"],
                             [[linha(num(tr.get("altura"))), linha(num(tr.get("imc"))), linha(num(tr.get("cintura"))), linha(num(tr.get("glicemia"))), linha(tr.get("acuidade_od")), linha(tr.get("acuidade_oe"))]])
             + "".join(f"<div><b>{r}:</b> {x(tr[k])}</div>" for k, r in (("queixa", "Queixa"), ("alergias", "Alergias"), ("medicamentos", "Remédios"), ("observacoes", "Observações")) if tr.get(k))
             + "<h2>História ocupacional</h2>" + folhas.tabela(["Empresa", "Função", "Tempo", "Exposição"], empregos)
             + "<div class=\"grade\">" + folhas.campo("Uso de EPI", escolha("epi_uso", normas.EPI_USO) if branco else " · ".join(v for v in (escolha("epi_uso", normas.EPI_USO), an.get("epi_quais")) if v))
             + folhas.campo("Mão dominante", escolha("mao_dominante", normas.MAO_DOMINANTE))
             + folhas.campo("Quais EPI", " ") * bool(branco) + folhas.campo("Outro trabalho atual", an.get("outro_trabalho") or (" " if branco else "")) + "</div>"
             + blocos("historia_ocupacional", "queixa")
             + "<h2>Perguntas</h2>" + perguntas
             + blocos("antecedentes_pessoais", "antecedentes_familiares", "habitos", "vacinas", *(() if branco else ("observacoes",)))
             + "<h2>Exame físico</h2>" + _tabela_ficha(("Sistema", "Resultado", "Descrição"), [("", fisico)])
             + (f"<div><b>Observações:</b> {x(ef['observacoes'])}</div>" if ef.get("observacoes") else "")
             + "<h2>Exames complementares</h2>" + folhas.tabela(["Exame", "Data", "Resultado"], [[q["nome"], linha(folhas.dmy(q["data"])), linha(
                 "" if branco else "Dispensado" if q["status"] == "dispensado" else {"normal": "Normal", "alterado": "Alterado"}.get(q["resultado"], "Pendente"))] for q in exames])
             + blocos("avaliacao", "conduta")
             + (f'<h2>Conclusão</h2><div class="conclusao"><b>{x(normas.CONCLUSOES[a["conclusao"]].upper())}</b> para a função</div>'
                if not branco and a["status"] == "concluido" and a["conclusao"] else "")
             + '<p class="pequeno">Declaro que as informações que dei sobre a minha saúde e o meu histórico são verdadeiras.</p>'
             + f'<div class="assinaturas"><div>{x(t["nome"])}</div><div>{x(med.get("nome") or "Médico(a) examinador(a)")}<br>{x(_crm(med))}</div></div>')
    return folhas.pagina(f"Ficha clínica {t['nome']}", corpo)


def _crm(m: dict) -> str:
    """"CRM 123456/SP" once, whatever was typed ("CRM 123456", "CRM-SP 123456")."""
    n = normas.crm_numero(m.get("crm"))
    uf = normas.crm_uf(m.get("crm"), m.get("uf") or "")
    return f"CRM {n}/{uf}" if n and uf else f"CRM {n}" if n else ""


def _bloco_autenticidade(link: str, codigo: str) -> str:
    return ('<div class="autentica">'
            + folhas.qr_svg(link, "QR code para conferir a autenticidade do ASO")
            + f'<div class="pequeno"><b>Confira a autenticidade deste ASO</b><br>Aponte a câmera para o código ou acesse {folhas.e(link)}'
              f'<br>Código: <b class="codigo">{folhas.e(codigo)}</b></div></div>')


@router.get("/oc/atendimentos/{aid}/aso")
def aso(aid: int, request: Request):
    exigir("aso_emitir", "exame_clinico", "atend_ver", "atend_editar")
    return aso_html(aid, base=busca_base(request))


def busca_base(request: Request) -> str:
    from .busca import _base  # the address this clinic was opened at (its own domain, the subdomain or the app's)
    return _base(request)


def _mascarar_cpf(cpf: str) -> str:
    d = "".join(ch for ch in cpf or "" if ch.isdigit())
    return f"***.{d[3:6]}.{d[6:9]}-**" if len(d) == 11 else ""


@router.get("/c/{slug}/aso/{codigo}")
def verificar_aso(slug: str, codigo: str, request: Request):
    """The ASO's public check (the QR on the printed ASO): its number, date, kind, company, the worker's first name
    and part of the CPF, the conclusion and the examining physician. Nothing else of the exam."""
    chave = f"aso-verificar|{auth._ip(request)}"
    auth._limite(chave)  # codes tried that do not exist, from one address: 10 in the window, then a pause
    cod = "".join(ch for ch in codigo.upper() if ch in CODIGO_LETRAS)[:10]
    with auth._no_consultorio(central.canonico(slug) or slug):
        a = db.row("SELECT * FROM atendimentos WHERE aso_codigo = ? AND status = 'concluido'", cod) if len(cod) == 10 else None
        if not a:
            auth._falhou(chave)
            raise HTTPException(404, "Não achamos um ASO com este código. Confira o código impresso ou fale com a clínica.")
        t = trabalhador_row(a["trabalhador_id"])
        e = empresa_row(a["empresa_id"])
        med = db.loads(a["medico"], {})
        return {"valido": True, "numero": a["aso_numero"], "data": a["aso_data"], "tipo": normas.TIPOS_EXAME[a["tipo"]][0], "conclusao": a["conclusao"],
                "colaborador": normas.nome_painel(t["nome"]), "cpf": _mascarar_cpf(t["cpf"]), "funcao": a["cargo_nome"],
                "empresa": e["razao_social"], "empresa_inscricao": normas.cnpj_fmt(e["inscricao"]),
                "medico": {"nome": med.get("nome", ""), "crm": med.get("crm", ""), "uf": med.get("uf", "")},
                "clinica": folhas.clinica()["nome"], "marca": auth.marca()}


def _rotulo(k: str) -> str:
    """A value's name on the printed result: the first letter up, the rest as typed (VEF1, CVF, pH)."""
    t = k.replace("_", " ").strip()
    return t[:1].upper() + t[1:]


@router.get("/oc/atendimento-exames/{eid}/laudo")
def laudo(eid: int):
    """O resultado de um exame para imprimir; a audiometria com os dois audiogramas e o conteúdo do Anexo II (3.5)."""
    e, a = _exame(eid)
    if not acesso(a)["areas_ver"].get(e["area"]):
        erro("Seu acesso não inclui esse exame.", 403)
    t = trabalhador_row(a["trabalhador_id"])
    _registrar_clinico(a, f"Abriu o resultado de {e['nome']} de {t['nome']} para imprimir.")
    emp = empresa_row(a["empresa_id"])
    v = db.loads(e["valores"], {})
    x = folhas.e
    ident = ("<div class=\"grade\">" + folhas.campo("Nome", t["nome"]) + folhas.campo("CPF", normas.cpf_fmt(t["cpf"]))
             + folhas.campo("Idade", normas.idade(t["nascimento"], normas.data(e["data"]) or db.now().date())) + folhas.campo("Função", a["cargo_nome"])
             + folhas.campo("Empresa", emp["razao_social"]) + folhas.campo("CNPJ/CPF", normas.cnpj_fmt(emp["inscricao"])) + "</div>")
    if e["exame"] == "audiometria":
        cls = v.get("classificacao") or {}
        linhas = []
        for lado, nome in (("od", "Orelha direita"), ("oe", "Orelha esquerda")):
            ae = (v.get(lado) or {}).get("aerea") or {}
            linhas.append([nome + " (aérea)"] + [ae.get(str(f), "") for f in normas.FREQ_AEREA])
            os_ = (v.get(lado) or {}).get("ossea") or {}
            if os_:
                linhas.append([nome + " (óssea)"] + [os_.get(str(f), "") if f in normas.FREQ_OSSEA else "" for f in normas.FREQ_AEREA])
        classes = "".join(f"<div><b>{'Orelha direita' if lado == 'od' else 'Orelha esquerda'}:</b> {x((cls.get(lado) or {}).get('classe_nome', ''))}"
                          + (f" · {x((cls.get(lado) or {}).get('evolucao_nome', ''))}" if (cls.get(lado) or {}).get("evolucao") else "") + "</div>"
                          for lado in ("od", "oe"))
        corpo = (folhas.cabecalho(folhas.dmy(e["data"])) + "<h1>AUDIOMETRIA TONAL OCUPACIONAL</h1>"
                 + f'<div class="sub">NR-7, Anexo II · {"Exame de referência (inicial)" if cls.get("ord_exame") == 1 else "Exame sequencial"}</div>'
                 + "<h2>Identificação</h2>" + ident
                 + "<h2>Condições do exame</h2><div class=\"grade\">" + folhas.campo("Repouso auditivo", f"{v['repouso_horas']:g} horas".replace(".", ",") if v.get("repouso_horas") is not None else "")
                 + folhas.campo("Meatoscopia", f"OD: {v.get('meatoscopia_od', '—')} · OE: {v.get('meatoscopia_oe', '—')}")
                 + folhas.campo("Audiômetro", v.get("audiometro", "")) + folhas.campo("Última aferição acústica", folhas.dmy(v.get("aferido_em"))) + "</div>"
                 + "<h2>Audiograma</h2><div class=\"audios\"><div><b>Orelha direita</b>" + folhas.audiograma_svg(v.get("od") or {}, "od") + "</div>"
                 + "<div><b>Orelha esquerda</b>" + folhas.audiograma_svg(v.get("oe") or {}, "oe") + "</div></div>"
                 + '<p class="legenda">Direita: O vermelho (aérea), &lt; (óssea). Esquerda: X azul (aérea), &gt; (óssea). Faixa verde: até 25 dB(NA).</p>'
                 + folhas.tabela(["Hz"] + [str(f) for f in normas.FREQ_AEREA], linhas)
                 + f"<h2>Interpretação (Anexo II)</h2>{classes}" + "".join(f'<div class="pequeno">{x(m)}</div>' for m in cls.get("avisos") or [])
                 + (f"<p>{x(e['laudo'])}</p>" if e["laudo"] else "")
                 + f'<div class="assinaturas"><div>{x(e["responsavel"])}<br>{x(e["registro"])}</div><div></div></div>')
        return folhas.pagina(f"Audiometria {t['nome']}", corpo)
    corpo = (folhas.cabecalho(folhas.dmy(e["data"])) + f"<h1>{x(e['nome'].upper())}</h1>" + "<h2>Identificação</h2>" + ident
             + f"<h2>Resultado</h2><p><b>{'Normal' if e['resultado'] == 'normal' else 'Alterado' if e['resultado'] == 'alterado' else ''}</b></p>"
             + "".join(f"<div><b>{x(_rotulo(k))}:</b> {x(val if not isinstance(val, list) else ', '.join(map(str, val)))}</div>"
                       for k, val in v.items() if k != "classificacao" and val not in (None, "", []))
             + (f"<p>{x(e['laudo'])}</p>" if e["laudo"] else "")
             + f'<div class="assinaturas"><div>{x(e["responsavel"])}<br>{x(e["registro"])}</div><div></div></div>')
    return folhas.pagina(f"{e['nome']} {t['nome']}", corpo)


# the generic one last: /oc/atendimentos/{aid}/exames and the others above it are routes of their own
@router.post("/oc/atendimentos/{aid}/{acao}")
def acao(aid: int, acao: str, body: dict = Body(default={})):
    if acao == "concluir":
        return concluir(aid, body)
    if acao not in ACOES:
        erro("Ação desconhecida.", 404)
    a = atendimento_row(aid)
    if acao == "reabrir" and a["status"] == "concluido":
        exigir("exame_clinico")
    elif acao == "entregar":
        exigir("aso_emitir", "atend_editar", "exame_clinico")
    else:
        exigir("atend_editar")
    de, para, frase = ACOES[acao]
    if a["status"] not in de:
        erro(f"Este atendimento está {normas.STATUS_ATENDIMENTO.get(a['status'], a['status']).lower()}: não dá para fazer isso agora.", 409)
    agora = iso(db.now())
    with db.tx() as c:
        if acao == "chegou":
            c.execute("UPDATE atendimentos SET status = 'aguardando', chegada_em = ?, agendado_para = COALESCE(agendado_para, ?), atualizado_em = ? WHERE id = ?",
                      (agora, agora, agora, aid))
        elif acao == "reabrir":
            # a missed or cancelled exam comes back only when no other exam of the same kind is open for the person
            if a["status"] != "concluido" and c.execute(
                    f"SELECT 1 FROM atendimentos WHERE trabalhador_id = ? AND tipo = ? AND id != ? AND status IN ({', '.join('?' * len(EM_ABERTO))})",
                    (a["trabalhador_id"], a["tipo"], aid, *EM_ABERTO)).fetchone():
                erro("Já existe outro exame desse tipo em aberto para este colaborador: use aquele.", 409)
            novo = "em_atendimento" if a["status"] == "concluido" else "agendado"
            c.execute("UPDATE atendimentos SET status = ?, concluido_em = NULL, motivo_cancelamento = '', atualizado_em = ? WHERE id = ?", (novo, agora, aid))
            # already sent: concluding again prepares the rectification (sst.evento)
            c.execute("UPDATE esocial_eventos SET observacao = 'Reaberto depois de enviado: ao concluir de novo, o Navid prepara a retificação.' "
                      "WHERE ref = ? AND status = 'enviado'", (f"atendimento:{aid}",))
            c.execute("UPDATE esocial_eventos SET observacao = 'O atendimento foi reaberto: confira antes de enviar.' WHERE ref = ? AND status = 'pendente'",
                      (f"atendimento:{aid}",))
        elif acao == "entregar":
            c.execute("UPDATE atendimentos SET aso_entregue_em = ?, atualizado_em = ? WHERE id = ?", (agora, agora, aid))
        else:
            c.execute("UPDATE atendimentos SET status = ?, motivo_cancelamento = ?, atualizado_em = ? WHERE id = ?",
                      (para, txt(body.get("motivo"), 300) if acao == "cancelar" else a["motivo_cancelamento"], agora, aid))
        nome = db.value("SELECT nome FROM trabalhadores WHERE id = ?", a["trabalhador_id"])
        registrar(c, frase.format(nome=nome))
    return ficha(aid)
