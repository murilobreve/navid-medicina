"""A visão geral da clínica de medicina do trabalho: os números do dia, a fila de hoje por etapa e as pendências do
dia de cada área (o que vence, o que falta, o que espera alguém), cada pessoa vendo só as das suas áreas. E o guia
de medicina do trabalho."""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta

from fastapi import APIRouter

from . import atendimentos, db, faturamento, guia_ocupacional, normas, ocupacional, sst
from .ocupacional import pode

router = APIRouter(prefix="/api")


def _n(n: int, um: str, varios: str) -> str:
    """"1 colaborador esperando", "3 colaboradores esperando": the count with the words in the right number."""
    return f"{n} {um if n == 1 else varios}"


def _item(chave: str, grupo: str, titulo: str, detalhe: str = "", link: str = "", tom: str = "warn", n: int | None = None) -> dict:
    return {"chave": chave, "grupo": grupo, "titulo": titulo, "detalhe": detalhe, "link": link, "tom": tom, "n": n}


def pendencias() -> list[dict]:
    """O que pede alguém hoje, por área. Cada item leva à tela onde se resolve."""
    hoje = db.now().date()
    h = hoje.isoformat()
    out: list[dict] = []
    if pode("atend_ver", "atend_editar", "exame_clinico", "triagem"):
        fila = atendimentos.lista(dia=h)
        etapas = Counter(a["etapa"] for a in fila)
        if etapas.get("agendado"):
            out.append(_item("fila:agendado", "Hoje na clínica", _n(etapas['agendado'], "agendado para hoje ainda não chegou", "agendados para hoje ainda não chegaram"),
                             "Registre a chegada ou a falta.", "/atendimentos", "outline", etapas["agendado"]))
        for et, frase, tom in (("recepcao", "na recepção", "brand"), ("triagem", "esperando a triagem", "brand"),
                               ("exames", "com exames complementares pendentes", "warn"), ("medico", "esperando o exame clínico", "brand")):
            if etapas.get(et):
                out.append(_item(f"fila:{et}", "Hoje na clínica", _n(etapas[et], "colaborador", "colaboradores") + f" {frase}", "", "/atendimentos", tom,
                                 etapas[et]))
        aso = [a for a in atendimentos.lista(status="concluido", limite=300) if not a["aso_entregue_em"] and a["aso_data"]
               and normas.data(a["aso_data"]) >= hoje - timedelta(days=30)]
        if aso and pode("aso_emitir", "atend_editar"):
            out.append(_item("aso:entregar", "Hoje na clínica", _n(len(aso), "ASO pronto para entregar", "ASOs prontos para entregar"),
                             ", ".join(a["nome"] for a in aso[:4]), "/atendimentos", "warn", len(aso)))
    if pode("atend_editar"):
        amanha = (hoje + timedelta(days=1)).isoformat()
        sem_lembrete = db.value("SELECT COUNT(*) FROM atendimentos WHERE status = 'agendado' AND substr(agendado_para, 1, 10) = ? AND lembrete_em IS NULL",
                                amanha) or 0
        if sem_lembrete:
            out.append(_item("lembretes", "Hoje na clínica", _n(sem_lembrete, "exame marcado para amanhã sem lembrete", "exames marcados para amanhã sem lembrete"),
                             "Mande o lembrete com o preparo (jejum, repouso auditivo) pelo WhatsApp.", "/atendimentos?aba=lembretes", "brand",
                             sem_lembrete))
        pedidos = atendimentos.lista(status="solicitado")
        if pedidos:
            out.append(_item("pedidos", "Exames e convocações", _n(len(pedidos), "pedido de exame das empresas para agendar", "pedidos de exame das empresas para agendar"),
                             ", ".join(f"{p['nome']} ({p['empresa']})" for p in pedidos[:3]), "/atendimentos?aba=pedidos", "bad", len(pedidos)))
    if pode("empresas_ver", "atend_editar"):
        sits = ocupacional.situacoes(*ocupacional.acompanhados())
        por: dict[str, Counter] = {}
        for s in sits.values():
            por.setdefault(s["situacao"], Counter())[s["empresa_id"]] += 1
        nomes = {r["id"]: r["nome"] for r in db.rows("SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas")}
        for sit, frase, tom in (("vencido", "com exame vencido", "bad"), ("pendente", "com retorno, mudança ou demissional pendente", "bad"),
                                ("sem_aso", "sem ASO (admissional)", "warn"), ("vencendo", "com exame vencendo em 30 dias", "warn")):
            c = por.get(sit)
            if c:
                n = sum(c.values())
                emp = ", ".join(f"{nomes.get(e, '')} ({k})" for e, k in c.most_common(3))
                out.append(_item(f"venc:{sit}", "Exames e convocações", _n(n, "colaborador", "colaboradores") + f" {frase}", emp,
                                 f"/colaboradores?situacao={sit}", tom, n))
        resp = db.value("SELECT COUNT(*) FROM empresa_solicitacoes WHERE status = 'respondida'") or 0
        if resp:
            out.append(_item("solicitacoes", "Dados das empresas", _n(resp, "pedido de dados respondido pela empresa", "pedidos de dados respondidos pelas empresas"), "Confira e marque como resolvido.",
                             "/empresas", "brand", resp))
        faltam = db.value("SELECT COUNT(*) FROM trabalhadores WHERE status != 'desligado' AND (cpf = '' OR nascimento IS NULL OR cargo_id IS NULL)") or 0
        if faltam:
            out.append(_item("dados:colaboradores", "Dados das empresas", _n(faltam, "colaborador", "colaboradores") + " sem CPF, nascimento ou função",
                             "Sem eles não sai o ASO nem o eSocial. Peça pelo portal ou complete.", "/colaboradores?situacao=dados", "outline", faltam))
        sem = db.rows("SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas WHERE status = 'ativa' AND (grau_risco IS NULL OR inscricao = '')")
        if sem:
            out.append(_item("dados:empresas", "Dados das empresas", _n(len(sem), "empresa", "empresas") + " sem CNPJ ou grau de risco", ", ".join(s["nome"] for s in sem[:4]),
                             "/empresas", "outline", len(sem)))
    if pode("pcmso"):
        sem_med = db.rows("SELECT COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas WHERE status = 'ativa' AND medico_pcmso IN ('{}', '')")
        if sem_med:
            out.append(_item("pcmso:medico", "Documentos e PGR", _n(len(sem_med), "empresa", "empresas") + " sem médico responsável pelo PCMSO", ", ".join(s["nome"] for s in sem_med[:4]),
                             "/empresas", "outline", len(sem_med)))
        sem_matriz = db.value("SELECT COUNT(*) FROM empresa_cargos c WHERE c.ativo = 1 AND NOT EXISTS (SELECT 1 FROM cargo_exames x WHERE x.cargo_id = c.id) "
                              "AND EXISTS (SELECT 1 FROM cargo_riscos r WHERE r.cargo_id = c.id AND r.tipo != 'ausencia')") or 0
        if sem_matriz:
            out.append(_item("pcmso:matriz", "Documentos e PGR", _n(sem_matriz, "função", "funções") + " com riscos e sem exames no PCMSO", "Use Sugerir exames na função.",
                             "/empresas", "warn", sem_matriz))
    if pode("documentos_sst", "pgr", "pcmso"):
        docs = [sst.documento_publico(d) for d in db.rows("SELECT d.*, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) empresa FROM sst_documentos d "
                                                           "JOIN empresas e ON e.id = d.empresa_id WHERE d.status != 'substituido'")]
        for sit, frase, tom in (("vencido", "vencidos", "bad"), ("vencendo", "vencendo em 60 dias", "warn")):
            ds = [d for d in docs if d["situacao"] == sit]
            if ds:
                out.append(_item(f"docs:{sit}", "Documentos e PGR", _n(len(ds), "documento", "documentos") + f" de SST {frase if len(ds) > 1 else frase.replace('vencidos', 'vencido')}",
                                 ", ".join(f"{d['tipo_nome'].split(':')[0]} {d['empresa']}" for d in ds[:3]), "/sst", tom, len(ds)))
    if pode("pgr"):
        atrasadas = db.value("SELECT COUNT(*) FROM pgr_acoes WHERE status IN ('planejada', 'andamento') AND prazo IS NOT NULL AND prazo < ?", h) or 0
        if atrasadas:
            out.append(_item("pgr:acoes", "Documentos e PGR", _n(atrasadas, "ação do plano do PGR atrasada", "ações do plano do PGR atrasadas"), "", "/sst?aba=pgr", "warn", atrasadas))
    if pode("esocial"):
        evs = [sst._evento_publico(v) for v in db.rows("SELECT * FROM esocial_eventos WHERE status = 'pendente'")]
        atras = [v for v in evs if v["situacao"] == "atrasado"]
        urg = [v for v in evs if v["situacao"] == "urgente"]
        if atras:
            out.append(_item("esocial:atrasado", "eSocial", _n(len(atras), "evento", "eventos") + " do eSocial com prazo vencido", ", ".join(sorted({v['evento'] for v in atras})),
                             "/esocial", "bad", len(atras)))
        if urg:
            out.append(_item("esocial:urgente", "eSocial", _n(len(urg), "evento do eSocial vence", "eventos do eSocial vencem") + " em até 5 dias", ", ".join(sorted({v['evento'] for v in urg})),
                             "/esocial", "warn", len(urg)))
    if pode("financeiro_ver"):
        dados = faturamento.listar()
        if dados["a_faturar"]:
            n = len(dados["a_faturar"])
            out.append(_item("faturas:gerar", "Financeiro", _n(n, "empresa", "empresas") + f" com fatura de {dados['a_faturar'][0]['competencia_nome']} para gerar",
                             ", ".join(f"{x['empresa']}" for x in dados["a_faturar"][:3]), "/financeiro?aba=faturamento", "warn", n))
        atras = [f for f in dados["faturas"] if f["situacao"] == "atrasada"]
        if atras:
            out.append(_item("faturas:atraso", "Financeiro", _n(len(atras), "fatura em atraso", "faturas em atraso"), ", ".join(f["empresa"] for f in atras[:3]),
                             "/financeiro?aba=faturamento", "bad", len(atras)))
    return out


@router.get("/oc/pendencias")
def ver_pendencias():
    return {"pendencias": pendencias()}


@router.get("/oc/painel")
def painel():
    hoje = db.now().date().isoformat()
    fila = atendimentos.lista(dia=hoje) if pode("atend_ver", "atend_editar", "exame_clinico", "triagem", "audiometria", "psicossocial", "exames_lancar") else []
    kpis = {"hoje": len([a for a in fila if a["status"] not in ("cancelado",)]),
            "aguardando": sum(a["status"] in ("aguardando", "em_atendimento") for a in fila),
            "concluidos": sum(a["status"] == "concluido" and a["aso_data"] == hoje for a in fila)}
    # the time from arrival to the ASO today, in minutes (the market's "tempo de atendimento")
    tempos = [(datetime.fromisoformat(a["concluido_em"][:16]) - datetime.fromisoformat(a["chegada_em"][:16])).total_seconds() / 60 for a in fila
              if a["status"] == "concluido" and a["chegada_em"] and a["concluido_em"] and a["concluido_em"][:10] == hoje and a["concluido_em"] > a["chegada_em"]]
    kpis["tempo_medio"] = round(sum(tempos) / len(tempos)) if tempos else None
    if pode("empresas_ver", "atend_editar", "atend_ver"):
        kpis["empresas"] = db.value("SELECT COUNT(*) FROM empresas WHERE status = 'ativa'") or 0
        kpis["colaboradores"] = db.value("SELECT COUNT(*) FROM trabalhadores WHERE status != 'desligado'") or 0
        sits = Counter(s["situacao"] for s in ocupacional.situacoes(*ocupacional.acompanhados()).values())
        kpis["vencidos"] = sits.get("vencido", 0) + sits.get("pendente", 0)
        kpis["vencendo"] = sits.get("vencendo", 0)
        kpis["sem_aso"] = sits.get("sem_aso", 0)
    if pode("atend_editar"):
        kpis["pedidos"] = db.value("SELECT COUNT(*) FROM atendimentos WHERE status = 'solicitado'") or 0
    if pode("esocial"):
        kpis["esocial"] = db.value("SELECT COUNT(*) FROM esocial_eventos WHERE status = 'pendente'") or 0
    if pode("financeiro_ver"):
        kpis["a_receber"] = round(db.value("SELECT COALESCE(SUM(l.valor), 0) FROM faturas f JOIN lancamentos l ON l.id = f.lancamento_id "
                                           "WHERE f.status != 'cancelada' AND l.pago_em IS NULL") or 0, 2)
    return {"hoje": hoje, "agora": db.now().isoformat(timespec="minutes"), "kpis": kpis, "fila": fila, "pendencias": pendencias(),
            "etapas": atendimentos.ETAPAS}


@router.get("/oc/guia")
def guia():
    return {"secoes": guia_ocupacional.secoes()}
