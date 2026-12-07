"""O lado comercial e de relacionamento da clínica com as empresas, como nas ferramentas do mercado: a proposta de
serviços para quem ainda não é cliente (a partir do contrato e da tabela de preços), e o relatório de vencimentos
que a clínica manda ao RH (quem precisa de exame nos próximos dias), também no portal da empresa."""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter

from . import db, folhas, normas, ocupacional
from .ocupacional import MODELOS, catalogo_exames, empresa_row, erro, exigir, hoje, preco_exame

router = APIRouter(prefix="/api")

ESCOPO = [
    ("Exames ocupacionais", "Admissional, periódico, retorno ao trabalho, mudança de riscos e demissional (NR-7), com o ASO."),
    ("Exames complementares", "Os que o PCMSO pede para cada função: audiometria, acuidade visual, laboratório, imagem, ECG, EEG, espirometria e outros."),
    ("Avaliação psicossocial", "Para as funções que pedem (trabalho em altura, espaço confinado, eletricidade) e a critério do médico."),
    ("PCMSO", "O programa com os exames de cada função, o planejamento anual e o relatório analítico, com médico do trabalho responsável."),
    ("PGR", "O inventário de riscos e o plano de ação da NR-1, incluindo os fatores de risco psicossociais, com engenheiro ou técnico de segurança."),
    ("Portal da empresa", "O RH cadastra e importa os colaboradores, pede e marca exames, acompanha os vencimentos e baixa os ASOs e as faturas."),
]


def _vidas(e: dict) -> int:
    ativos = db.value("SELECT COUNT(*) FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado'", e["id"]) or 0
    return ativos or int(e["num_trabalhadores"] or 0)


def _exames_da_proposta(eid: int) -> list[str]:
    """Os exames da matriz do PCMSO da empresa; sem matriz ainda, os mais comuns."""
    da_matriz = [r["exame"] for r in db.rows("SELECT DISTINCT x.exame FROM cargo_exames x JOIN empresa_cargos c ON c.id = x.cargo_id "
                                             "WHERE c.empresa_id = ? AND c.ativo = 1", eid)]
    return ["clinico"] + [x for x in (da_matriz or ["audiometria", "acuidade_visual", "hemograma", "glicemia", "ecg", "espirometria"]) if x != "clinico"]


def proposta_html(eid: int, validade_dias: int = 30):
    e = empresa_row(eid)
    ct = db.loads(e["contrato"], {})
    modelo = ct.get("modelo") or "por_exame"
    vidas = _vidas(e)
    cat = {x["chave"]: x for x in catalogo_exames()}
    x = folhas.e
    hoje_ = hoje()
    linhas = [[cat[k]["nome"], folhas.reais(preco_exame(k, ct, list(cat.values())))] for k in _exames_da_proposta(eid) if k in cat]
    if modelo == "por_vida" and not ct.get("valor_vida") or modelo == "fixo" and not ct.get("valor_fixo"):
        valores = (f"<p><b>{MODELOS[modelo]}:</b> valor a combinar.</p>"
                   + ("<p>Os exames estão incluídos na mensalidade.</p>" if ct.get("exames_inclusos") else "<p>Os exames são cobrados à parte, pela tabela abaixo.</p>"))
    elif modelo == "por_vida":
        valores = (f"<p><b>Mensalidade por colaborador ativo:</b> {folhas.reais(ct['valor_vida'])}"
                   + (f" × {vidas} colaborador(es) = <b>{folhas.reais(float(ct['valor_vida']) * vidas)}</b> por mês" if vidas else "") + ".</p>"
                   + ("<p>Os exames estão incluídos na mensalidade.</p>" if ct.get("exames_inclusos") else "<p>Os exames são cobrados à parte, pela tabela abaixo.</p>"))
    elif modelo == "fixo":
        valores = (f"<p><b>Mensalidade fixa:</b> {folhas.reais(ct['valor_fixo'])} por mês.</p>"
                   + ("<p>Os exames estão incluídos na mensalidade.</p>" if ct.get("exames_inclusos") else "<p>Os exames são cobrados à parte, pela tabela abaixo.</p>"))
    else:
        valores = "<p>Cobrança <b>por exame realizado</b>, pela tabela abaixo, numa fatura mensal.</p>"
    servicos = [s for s in ct.get("servicos") or [] if s.get("descricao")]
    corpo = (folhas.cabecalho(f"Proposta nº {e['id']}-{hoje_.strftime('%y%m%d')}<br>{folhas.dmy(hoje_)}")
             + "<h1>PROPOSTA DE SERVIÇOS DE SAÚDE E SEGURANÇA DO TRABALHO</h1>"
             + f'<div class="sub">Válida até {folhas.dmy(hoje_ + timedelta(days=validade_dias))}</div>'
             + "<h2>Para</h2><div class=\"grade\">" + folhas.campo("Empresa", e["razao_social"]) + folhas.campo("CNPJ", normas.cnpj_fmt(e["inscricao"]))
             + folhas.campo("Contato", e["contato_nome"]) + folhas.campo("Colaboradores", vidas or "a informar")
             + folhas.campo("Grau de risco (NR-4)", e["grau_risco"] or "a confirmar pelo CNAE") + folhas.campo("Modelo", MODELOS.get(modelo, "")) + "</div>"
             + "<h2>O que a clínica faz pela sua empresa</h2>" + folhas.tabela(["Serviço", "Como"], [[a, b] for a, b in ESCOPO]
                                                                                + ([["eSocial SST", "Os eventos S-2210, S-2220 e S-2240 preparados no prazo."]]
                                                                                   if ct.get("esocial", True) is not False else []))
             + "<h2>Valores</h2>" + valores + folhas.tabela(["Exame", "Valor"], linhas, (1,))
             + (("<h2>Serviços avulsos</h2>" + folhas.tabela(["Serviço", "Valor"], [[s["descricao"], folhas.reais(s.get("valor"))] for s in servicos], (1,)))
                if servicos else "")
             + "<h2>Condições</h2><div>"
             + f"Fatura mensal com vencimento no dia {int(ct.get('dia_vencimento') or 10)} do mês seguinte, com os exames do mês; pagamento por Pix ou "
               "transferência. O ASO sai assim que os exames do colaborador ficam prontos. Os exames complementares seguem a tabela da clínica "
               "na data do atendimento.</div>"
             + (f"<div style=\"margin-top:6px\">{x(ct['observacoes'])}</div>" if ct.get("observacoes") else "")
             + f'<div class="assinaturas"><div>{x(folhas.clinica()["nome"])}</div><div>{x(e["razao_social"])}<br>De acordo em ____/____/______</div></div>'
             + "<footer>Proposta sem valor de contrato até a assinatura. Os exames e a periodicidade de cada função saem do PCMSO, "
               "feito a partir dos riscos do PGR.</footer>")
    return folhas.pagina(f"Proposta {e['nome_fantasia'] or e['razao_social']}", corpo)


@router.get("/oc/empresas/{eid}/proposta")
def proposta(eid: int, validade: int = 30):
    exigir("empresas_editar", "financeiro_cobrar")
    if not 1 <= validade <= 180:
        erro("A validade da proposta: de 1 a 180 dias.")
    return proposta_html(eid, validade)


# ------------------------------------------------------------------ o relatório de vencimentos para o RH
def vencimentos_html(eid: int, dias: int = 60, restricao: dict | None = None):
    """Quem precisa de exame na empresa: sem ASO, vencido, com retorno, mudança ou demissional pendente, e quem vence
    nos próximos dias. Só datas e situações: nada de resultado."""
    e = empresa_row(eid)
    limite = (hoje() + timedelta(days=dias)).isoformat()
    lista = [t for t in ocupacional.lista_trabalhadores(eid, restricao=restricao)
             if t["situacao"] in ("vencido", "sem_aso", "pendente", "vencendo") or (t["proximo"] and t["proximo"] <= limite and t["situacao"] == "em_dia")]
    ordem = {"vencido": 0, "pendente": 1, "sem_aso": 2, "vencendo": 3, "em_dia": 4}
    lista.sort(key=lambda t: (ordem.get(t["situacao"], 5), t["proximo"] or "", t["nome"]))
    nomes = {"vencido": "Vencido", "pendente": "Pendente", "sem_aso": "Sem ASO", "vencendo": "Vence em 30 dias", "em_dia": "Vence no período"}

    def oque(t: dict) -> str:
        if t["vencidos"]:
            return ", ".join(t["vencidos"])
        if t["pendencias"]:
            return t["pendencias"][0]["texto"]
        return f"Próximo exame em {folhas.dmy(t['proximo'])}" if t["proximo"] else ""
    linhas = [[t["nome"], f"{t['setor']} · {t['cargo']}".strip(" ·"), nomes.get(t["situacao"], ""), folhas.dmy(t["proximo"]), oque(t),
               "Marcado" if t["em_aberto"] else ""] for t in lista]
    corpo = (folhas.cabecalho(f"{folhas.dmy(hoje())}")
             + "<h1>RELATÓRIO DE VENCIMENTOS DE EXAMES</h1>"
             + f'<div class="sub">{folhas.e(e["razao_social"])} · próximos {dias} dias</div>'
             + folhas.tabela(["Colaborador", "Setor e função", "Situação", "Data", "O que falta", "Exame"], linhas)
             + f'<p class="pequeno">{len(lista)} colaborador(es). Quem já tem exame marcado aparece como "Marcado".</p>'
             + "<footer>O relatório traz só datas e situações; resultados de exames ficam no prontuário, sob sigilo médico.</footer>")
    return folhas.pagina(f"Vencimentos {e['nome_fantasia'] or e['razao_social']}", corpo)


@router.get("/oc/empresas/{eid}/vencimentos")
def vencimentos(eid: int, dias: int = 60):
    exigir("empresas_ver", "atend_editar")
    if not 1 <= dias <= 365:
        erro("O período: de 1 a 365 dias.")
    return vencimentos_html(eid, dias)
