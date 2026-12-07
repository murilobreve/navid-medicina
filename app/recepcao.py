"""A recepção da clínica de medicina do trabalho, como nas ferramentas do mercado: o painel de chamada da sala de
espera (a TV chama o colaborador pelo primeiro nome e a inicial do sobrenome para a sala certa), a guia de
encaminhamento com o preparo de cada exame, o lembrete do exame pelo WhatsApp e os horários que as empresas marcam
sozinhas pelo portal (as vagas de cada horário)."""

from __future__ import annotations

import secrets
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Body, HTTPException

from . import atendimentos, auth, central, db, folhas, normas
from .db import iso
from .ocupacional import catalogo_exames, empresa_row, erro, exigir, hoje, link_whatsapp, registrar, trabalhador_row, txt

router = APIRouter(prefix="/api")

# quem trabalha na fila: chama, imprime a guia e vê o painel
FILA = ("atend_ver", "atend_editar", "triagem", "audiometria", "psicossocial", "exames_lancar", "exame_clinico", "aso_emitir")
SALAS_PADRAO = ["Recepção", "Triagem", "Audiometria", "Coleta e exames", "Consultório 1"]
NA_CLINICA = ("aguardando", "em_atendimento")


# ------------------------------------------------------------------ o painel de chamada
def salas() -> list[str]:
    s = db.loads(db.value("SELECT oc_salas FROM profile WHERE id = 1"), []) or []
    return [x for x in s if isinstance(x, str) and x.strip()] or list(SALAS_PADRAO)


def _link_painel() -> str | None:
    token = db.value("SELECT oc_painel_token FROM profile WHERE id = 1") or ""
    return f"/c/{auth.slug_atual()}/painel/{token}" if token else None


def chamadas_do_dia(limite: int = 30) -> list[dict]:
    return db.rows("SELECT c.id, c.atendimento_id, c.nome, c.sala, c.chamado_por, c.chamado_em FROM oc_chamadas c "
                   "WHERE substr(c.chamado_em, 1, 10) = ? ORDER BY c.id DESC LIMIT ?", hoje().isoformat(), limite)


@router.get("/oc/painel-chamada")
def ver_painel():
    exigir(*FILA)
    return {"salas": salas(), "link": _link_painel(), "chamadas": chamadas_do_dia(),
            "nota": "A TV mostra só o primeiro nome e a inicial do sobrenome (LGPD). Abra o link do painel no navegador da TV da sala de espera."}


@router.put("/oc/painel-chamada")
def mudar_painel(body: dict = Body(...)):
    """{salas: [nomes]}: as salas que a recepção e os profissionais escolhem ao chamar."""
    exigir("atend_editar", "configuracoes")
    lista = [txt(x, 40) for x in (body.get("salas") if isinstance(body.get("salas"), list) else [])]
    lista = list(dict.fromkeys(x for x in lista if x))[:20]
    if not lista:
        erro("Escreva pelo menos uma sala.")
    with db.tx() as c:
        c.execute("UPDATE profile SET oc_salas = ? WHERE id = 1", (db.dumps(lista),))
        registrar(c, "Mudou as salas do painel de chamada.")
    return ver_painel()


@router.post("/oc/painel-chamada/link")
def novo_link_painel():
    """Um link novo para a TV (o anterior para de funcionar)."""
    exigir("atend_editar", "configuracoes")
    with db.tx() as c:
        c.execute("UPDATE profile SET oc_painel_token = ? WHERE id = 1", (secrets.token_urlsafe(18),))
        registrar(c, "Gerou um link novo para o painel de chamada.")
    return ver_painel()


@router.post("/oc/chamadas")
def chamar(body: dict = Body(...)):
    """{atendimento_id, sala}: chama o colaborador na TV da sala de espera."""
    exigir(*FILA)
    a = atendimentos.atendimento_row(int(body.get("atendimento_id") or 0))
    if a["status"] not in NA_CLINICA:
        erro("Registre a chegada antes de chamar: o colaborador precisa estar na clínica.", 409)
    sala = txt(body.get("sala"), 40) or salas()[0]
    t = trabalhador_row(a["trabalhador_id"])
    nome = normas.nome_painel(t["nome"])
    agora = iso(db.now())
    with db.tx() as c:
        cid = c.execute("INSERT INTO oc_chamadas (atendimento_id, nome, sala, chamado_por, chamado_em) VALUES (?, ?, ?, ?, ?)",
                        (a["id"], nome, sala, (auth.eu() or {}).get("nome") or "", agora)).lastrowid
    return {"id": cid, "atendimento_id": a["id"], "nome": nome, "sala": sala, "chamado_em": agora}


@router.get("/c/{slug}/painel/{token}")
def painel_publico(slug: str, token: str):
    """A TV da sala de espera (sem login: o link é a chave). Só o primeiro nome e a inicial do sobrenome."""
    slug = central.canonico(slug) or slug
    try:
        with auth._no_consultorio(slug):
            certo = db.value("SELECT oc_painel_token FROM profile WHERE id = 1") or ""
            if not certo or not secrets.compare_digest(certo, token):
                raise HTTPException(404, "Este link do painel não vale mais. Peça o link novo à recepção.")
            m = auth.marca()
            return {"clinica": m.get("nome_consultorio") or "", "marca": m, "agora": iso(db.now()),
                    "chamadas": [{"id": c["id"], "nome": c["nome"], "sala": c["sala"], "hora": c["chamado_em"][11:16]}
                                 for c in chamadas_do_dia(8)]}
    except HTTPException:
        raise
    except Exception:  # an unknown clinic: the same answer as a wrong link
        raise HTTPException(404, "Este link do painel não vale mais. Peça o link novo à recepção.") from None


# ------------------------------------------------------------------ a guia de encaminhamento
def _exames_da_guia(aid: int) -> list[dict]:
    cat = {x["chave"]: x for x in catalogo_exames()}
    linhas = [{"nome": "Exame clínico ocupacional", "preparo": cat.get("clinico", {}).get("preparo", "")}]
    for x in db.rows("SELECT exame, nome FROM atendimento_exames WHERE atendimento_id = ? AND status = 'pendente' ORDER BY id", aid):
        linhas.append({"nome": x["nome"], "preparo": (cat.get(x["exame"]) or {}).get("preparo", "")})
    return linhas


def _onde() -> tuple[str, str]:
    c = folhas.clinica()
    return c["endereco"], c["telefone"]


def guia_html(aid: int):
    """A guia que o colaborador leva (ou que o RH manda ao candidato): quem é, o exame, o que fazer antes de cada um,
    onde e quando. Nada de resultado."""
    a = atendimentos.atendimento_row(aid)
    if a["status"] not in ("solicitado", "agendado", "aguardando", "em_atendimento"):
        erro("A guia é para um exame que ainda vai acontecer.", 409)
    t = trabalhador_row(a["trabalhador_id"])
    e = empresa_row(a["empresa_id"])
    x = folhas.e
    quando = (f"{folhas.dmy(a['agendado_para'])} às {a['agendado_para'][11:16]}" if a["agendado_para"]
              else "A clínica avisa o dia e o horário" if a["status"] == "solicitado" else "Por ordem de chegada")
    endereco, telefone = _onde()
    exames = _exames_da_guia(aid)
    corpo = (folhas.cabecalho(f"Guia nº {a['id']}<br>{folhas.dmy(db.now().date())}")
             + "<h1>GUIA DE ENCAMINHAMENTO PARA EXAME OCUPACIONAL</h1>"
             + f'<div class="sub">{x(normas.TIPOS_EXAME[a["tipo"]][0])}</div>'
             + "<h2>Colaborador(a)</h2><div class=\"grade\">" + folhas.campo("Nome", t["nome"]) + folhas.campo("CPF", normas.cpf_fmt(t["cpf"]))
             + folhas.campo("Nascimento", folhas.dmy(t["nascimento"])) + folhas.campo("Função", a["cargo_nome"])
             + folhas.campo("Empresa", e["razao_social"]) + folhas.campo("CNPJ", normas.cnpj_fmt(e["inscricao"])) + "</div>"
             + "<h2>Quando e onde</h2><div class=\"grade\">" + folhas.campo("Data e horário", quando)
             + folhas.campo("Endereço", endereco) + folhas.campo("Telefone", telefone) + "</div>"
             + "<h2>Exames e preparo</h2>" + folhas.tabela(["Exame", "O que fazer antes"], [[l["nome"], l["preparo"] or "Sem preparo."] for l in exames])
             + "<h2>Leve no dia</h2><div>Documento oficial com foto; óculos ou lentes, se usar; a lista dos remédios que toma e exames recentes, "
               "se tiver.</div>"
             + (f"<div style=\"margin-top:8px\"><b>Observação da empresa:</b> {x(a['observacao_empresa'])}</div>" if a["observacao_empresa"] else "")
             + "<footer>Esta guia não traz resultado de exame. O resultado fica no prontuário, sob sigilo médico; a empresa recebe o ASO, "
               "com apto ou inapto.</footer>")
    return folhas.pagina(f"Guia {t['nome']}", corpo)


@router.get("/oc/atendimentos/{aid}/guia")
def guia(aid: int):
    exigir(*FILA)
    return guia_html(aid)


# ------------------------------------------------------------------ o lembrete do exame
def texto_lembrete(a: dict) -> str:
    t = trabalhador_row(a["trabalhador_id"])
    e = empresa_row(a["empresa_id"])
    clinica = folhas.clinica()
    endereco, _ = _onde()
    quando = ""
    if a["agendado_para"]:
        d = datetime.fromisoformat(a["agendado_para"])
        dia = "hoje" if d.date() == hoje() else "amanhã" if d.date() == hoje() + timedelta(days=1) else f"dia {d.strftime('%d/%m')}"
        quando = f" {dia} às {d.strftime('%H:%M')}"
    preparos = [f"- {l['nome']}: {l['preparo']}" for l in _exames_da_guia(a["id"]) if l["preparo"] and l["nome"] != "Exame clínico ocupacional"]
    return (f"Olá, {t['nome'].split(' ')[0]}! Aqui é da {clinica['nome']}. Seu exame {normas.TIPOS_EXAME[a['tipo']][0].lower()} pela "
            f"{e['nome_fantasia'] or e['razao_social']} está marcado{quando}." + (f" Endereço: {endereco}." if endereco else "")
            + (" Antes do exame:\n" + "\n".join(preparos) + "\n" if preparos else " ")
            + "Leve um documento oficial com foto. Se não puder vir, responda esta mensagem para remarcar.")


def lembretes(dia: date) -> list[dict]:
    out = []
    for a in atendimentos.lista(dia=dia.isoformat(), status="agendado"):
        if not a["agendado_para"] or a["agendado_para"][:10] != dia.isoformat():
            continue
        row = atendimentos.atendimento_row(a["id"])
        out.append({"atendimento_id": a["id"], "nome": a["nome"], "empresa": a["empresa"], "tipo_nome": a["tipo_nome"], "agendado_para": a["agendado_para"],
                    "telefone": a["telefone"], "lembrete_em": row["lembrete_em"]})
    return sorted(out, key=lambda x: (x["agendado_para"], x["nome"]))  # in the day's order


@router.get("/oc/lembretes")
def ver_lembretes(dia: str = ""):
    """Os exames marcados de um dia (padrão: amanhã), para mandar o lembrete com o preparo."""
    exigir("atend_editar", "atend_ver")
    d = normas.data(dia) or hoje() + timedelta(days=1)
    return {"dia": d.isoformat(), "lembretes": lembretes(d)}


@router.post("/oc/lembretes")
def mandar_lembrete(body: dict = Body(...)):
    """{atendimento_id}: o texto do lembrete com o preparo, o link do WhatsApp, e a marca de enviado."""
    exigir("atend_editar")
    a = atendimentos.atendimento_row(int(body.get("atendimento_id") or 0))
    if a["status"] not in ("agendado", "solicitado"):
        erro("O lembrete é para um exame marcado que ainda não aconteceu.", 409)
    t = trabalhador_row(a["trabalhador_id"])
    texto = texto_lembrete(a)
    with db.tx() as c:
        c.execute("UPDATE atendimentos SET lembrete_em = ? WHERE id = ?", (iso(db.now()), a["id"]))
        registrar(c, f"Mandou o lembrete do exame de {t['nome']}.")
    return {"mensagem": texto, "telefone": t["telefone"], "whatsapp": link_whatsapp(t["telefone"], texto) if t["telefone"] else None}


# ------------------------------------------------------------------ os horários que as empresas marcam pelo portal
AGENDA_PADRAO = {"ligada": False, "dias": [0, 1, 2, 3, 4], "periodos": [{"inicio": "07:30", "fim": "11:00"}, {"inicio": "13:30", "fim": "16:30"}],
                 "intervalo": 15, "vagas": 2, "antecedencia_horas": 12, "dias_a_frente": 30}


def _hm(v, padrao: str) -> str:
    s = str(v or "")
    try:
        datetime.strptime(s, "%H:%M")
        return s
    except ValueError:
        return padrao


def agenda_config() -> dict:
    salvo = db.loads(db.value("SELECT oc_agenda FROM profile WHERE id = 1"), {}) or {}
    return {**AGENDA_PADRAO, **{k: v for k, v in salvo.items() if k in AGENDA_PADRAO}}


def _valida_agenda(body: dict) -> dict:
    atual = agenda_config()
    out = dict(atual)
    if "ligada" in body:
        out["ligada"] = bool(body["ligada"])
    if "dias" in body:
        out["dias"] = sorted({int(d) for d in body["dias"] if str(d).isdigit() and 0 <= int(d) <= 6}) if isinstance(body["dias"], list) else atual["dias"]
    if "periodos" in body:
        ps = []
        for p in (body["periodos"] if isinstance(body["periodos"], list) else [])[:4]:
            if not isinstance(p, dict):
                continue
            ini, fim = _hm(p.get("inicio"), ""), _hm(p.get("fim"), "")
            if not ini or not fim or fim <= ini:
                erro("Cada período precisa de um início antes do fim, como 07:30 e 11:00.")
            ps.append({"inicio": ini, "fim": fim})
        out["periodos"] = ps
    for k, lo, hi, nome in (("intervalo", 5, 120, "O intervalo entre horários"), ("vagas", 1, 30, "As vagas de cada horário"),
                            ("antecedencia_horas", 0, 168, "A antecedência"), ("dias_a_frente", 1, 120, "Até quantos dias à frente")):
        if k in body:
            try:
                n = int(body[k])
            except (TypeError, ValueError):
                erro(f"{nome}: escreva um número.")
            if not lo <= n <= hi:
                erro(f"{nome}: de {lo} a {hi}.")
            out[k] = n
    if out["ligada"] and (not out["dias"] or not out["periodos"]):
        erro("Para as empresas marcarem, escolha os dias e pelo menos um período.")
    return out


@router.get("/oc/agenda-config")
def ver_agenda_config():
    exigir(*FILA)
    return agenda_config()


@router.put("/oc/agenda-config")
def mudar_agenda_config(body: dict = Body(...)):
    exigir("atend_editar", "configuracoes")
    cfg = _valida_agenda(body)
    with db.tx() as c:
        c.execute("UPDATE profile SET oc_agenda = ? WHERE id = 1", (db.dumps(cfg),))
        registrar(c, "Mudou os horários que as empresas marcam pelo portal." if cfg["ligada"] else "Mudou a agenda das empresas (desligada).")
    return cfg


def _feriado(d: date) -> bool:
    from .tributos import feriados  # the national holidays (Easter's included)
    return d in feriados(d.year)


def horarios(de: date, dias: int = 7, cfg: dict | None = None) -> list[dict]:
    """Os horários de cada dia com as vagas livres: [{dia, horarios: [{hora, livres}]}]. Fora dos dias, dos períodos,
    dos feriados nacionais e da antecedência, nada."""
    cfg = cfg or agenda_config()
    limite = (db.now() + timedelta(hours=cfg["antecedencia_horas"])).replace(tzinfo=None)  # the clinic's wall clock
    ultimo = hoje() + timedelta(days=cfg["dias_a_frente"])
    fim = min(de + timedelta(days=max(1, min(dias, 31)) - 1), ultimo)
    ocupados: dict[str, int] = {}
    for r in db.rows("SELECT substr(agendado_para, 1, 16) h, COUNT(*) n FROM atendimentos WHERE status IN ('agendado', 'aguardando', 'em_atendimento', "
                     "'concluido') AND substr(agendado_para, 1, 10) BETWEEN ? AND ? GROUP BY h", de.isoformat(), fim.isoformat()):
        ocupados[r["h"]] = r["n"]
    out = []
    d = de
    while d <= fim:
        if d.weekday() in cfg["dias"] and not _feriado(d):
            hs = []
            for p in cfg["periodos"]:
                h = datetime.combine(d, datetime.strptime(p["inicio"], "%H:%M").time())
                ate = datetime.combine(d, datetime.strptime(p["fim"], "%H:%M").time())
                while h < ate:
                    if h > limite:
                        chave = h.strftime("%Y-%m-%dT%H:%M")
                        hs.append({"hora": h.strftime("%H:%M"), "quando": chave, "livres": max(0, cfg["vagas"] - ocupados.get(chave, 0))})
                    h += timedelta(minutes=cfg["intervalo"])
            if hs:
                out.append({"dia": d.isoformat(), "horarios": hs})
        d += timedelta(days=1)
    return out


def vaga_livre(quando: str) -> bool:
    try:
        alvo = datetime.fromisoformat(str(quando)[:16])
    except ValueError:
        return False
    for dia in horarios(alvo.date(), 1):
        for h in dia["horarios"]:
            if h["quando"] == alvo.strftime("%Y-%m-%dT%H:%M"):
                return h["livres"] > 0
    return False


@router.get("/oc/horarios")
def ver_horarios(de: str = "", dias: int = 7):
    exigir(*FILA)
    return {"config": agenda_config(), "dias": horarios(normas.data(de) or hoje(), dias)}
