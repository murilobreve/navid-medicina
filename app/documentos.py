"""The written documents a psychologist issues for a patient, as the Conselho Federal de Psicologia lists them
(Resolução CFP nº 06/2019): declaração, atestado psicológico, relatório (psicológico and multiprofissional), laudo
psicológico (the result of an avaliação psicológica, Resolução CFP nº 31/2022) and parecer psicológico; plus the
letter of referral (encaminhamento), the proof of payment and a free letter, which the resolution does not regulate.

Each kind has a ready model in the contract's format (app/contrato.py: plain text with {campos} and [[blocos]]), filled
with the consultório's and the patient's data, the short instructions of how it must be written, and the few blanks the
psychologist types (finalidade, who asked, who receives it). A psychologist with a model of their own keeps it here
(documento_modelos), brought by the AI or written in the editor. The AI's draft from the patient's record lives in
app/documentos_ia.py. Issuing keeps the final text (no codes) in `documentos`, on the letterhead to print, save as PDF
or download in Word (app/contrato_folha.py)."""

import json
import re
from collections import Counter
from datetime import date, datetime

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import Response

from . import abordagens, auth, contrato, contrato_folha, db, equipe, ia, logic, push
from .auth import paciente
from .db import iso, log

router = APIRouter(prefix="/api")

MAX_TEXTO = 30000
NORMA = "Resolução CFP nº 06/2019"

# ------------------------------------------------------------------ the fields
# chave: (rótulo, grupo, dica). The groups are the contract's (the editor shows them the same way).
VARIAVEIS: dict[str, tuple[str, str, str]] = {
    "nome_psicologo": ("Seu nome", "consultorio", ""),
    "crp": ("CRP", "consultorio", "06/123456"),
    "nome_consultorio": ("Nome da clínica", "consultorio", ""),
    "endereco_consultorio": ("Endereço da clínica", "consultorio", ""),
    "telefone_psicologo": ("WhatsApp da clínica", "consultorio", "11987654321"),
    "email_psicologo": ("E-mail profissional", "consultorio", ""),
    "cidade": ("Cidade", "consultorio", "São Paulo"),
    "nome_paciente": ("Nome do paciente", "paciente", ""),
    "nome_civil": ("Nome civil do paciente", "paciente", ""),
    "primeiro_nome": ("Primeiro nome do paciente", "paciente", ""),
    "cpf_paciente": ("CPF do paciente", "paciente", ""),
    "nascimento_paciente": ("Nascimento do paciente", "paciente", ""),
    "idade_paciente": ("Idade do paciente", "paciente", ""),
    "endereco_paciente": ("Endereço do paciente", "paciente", ""),
    "responsavel_nome": ("Responsável legal", "paciente", ""),
    "responsavel_cpf": ("CPF do responsável", "paciente", ""),
    "finalidade": ("Finalidade", "campo", "apresentação no trabalho"),
    "solicitante": ("Quem pediu o documento", "campo", "o(a) próprio(a) paciente"),
    "assunto": ("Assunto", "campo", "a indicação de psicoterapia para o caso"),
    "destinatario": ("Para quem vai", "campo", "Dra. Helena Costa, psiquiatra"),
    "data_inicio": ("Início do acompanhamento", "sistema", ""),
    "dias_horarios": ("Dias e horários das sessões", "sistema", ""),
    "sessoes_realizadas": ("Sessões realizadas", "sistema", ""),
    "frequencia": ("Frequência", "sistema", ""),
    "duracao_sessao": ("Duração da sessão", "sistema", ""),
    "modalidade_atendimento": ("Modalidade", "sistema", ""),
    "abordagem": ("Abordagem", "sistema", ""),
    "equipe": ("Equipe", "sistema", ""),
    "valor_recebido": ("Valor recebido", "sistema", ""),
    "sessoes_pagas": ("Sessões pagas", "sistema", ""),
    "dias_pagos": ("Dias das sessões pagas", "sistema", ""),
    "data_hoje": ("Data de hoje", "sistema", ""),
}
BLOCOS = {"menor": "Só para paciente menor de idade", "adulto": "Só para paciente maior de idade",
          "online": "Só no atendimento online", "presencial": "Só no atendimento presencial",
          "cpf": "Só quando o paciente tem CPF no cadastro", "nome_social": "Só quando o paciente tem nome social"}

GERAIS = [
    "Linguagem técnica, clara, impessoal e objetiva.",
    "Só o necessário para a finalidade: o sigilo vale também no papel (arts. 9º e 10 do Código de Ética).",
    "Diga para quem é e para que serve o documento.",
    "Nada sem fundamentação técnica, nem sobre o que você não avaliou.",
    "Use o nome social do atendido, quando houver.",
    "Páginas numeradas e rubricadas, e a última com local, data, assinatura e CRP.",
    "Entregue de preferência numa entrevista devolutiva. Guarde uma cópia por no mínimo 5 anos (o Navid guarda a que você emitir).",
]

# ------------------------------------------------------------------ the kinds, in the order of the tabs
_FIM = "\n\n{cidade}, {data_hoje}."
TIPOS: dict[str, dict] = {
    "declaracao": {
        "nome": "Declaração", "titulo": "Declaração", "campos": ["finalidade"], "ia": False, "visivel": True, "norma": NORMA,
        "modelo": "DECLARAÇÃO\n\n"
                  "Declaro, para fins de {finalidade}, que {nome_paciente}[[cpf]], CPF {cpf_paciente},[[/cpf]] está em acompanhamento psicológico "
                  "comigo desde {data_inicio}, com frequência {frequencia}, em sessões de {duracao_sessao} minutos, {dias_horarios}, em atendimento "
                  "{modalidade_atendimento}.[[menor]] O acompanhamento é feito com a autorização de {responsavel_nome}, responsável legal.[[/menor]]" + _FIM,
        "resumo": "Informa fatos do atendimento: que a pessoa compareceu ou está em acompanhamento, desde quando, em que dias e horários e em "
                  "que condições. Não traz nada clínico.",
        "itens": ["Título", "Nome completo ou nome social do atendido", "Finalidade", "Informações do atendimento: início, dias, horários e período",
                  "Local e data", "Assinatura com nome e CRP"],
        "cuidados": ["É vedado registrar sintomas, situações ou estados psicológicos, diagnóstico ou CID. Para isso existe o atestado psicológico."],
    },
    "atestado": {
        "nome": "Atestado", "titulo": "Atestado psicológico", "campos": ["finalidade"], "ia": True, "visivel": False, "norma": NORMA,
        "modelo": "ATESTADO PSICOLÓGICO\n\n"
                  "Atesto, para fins de {finalidade}, que {nome_paciente}[[cpf]], CPF {cpf_paciente},[[/cpf]] está em acompanhamento psicológico comigo desde "
                  "{data_inicio} e, com base na avaliação psicológica realizada, apresenta [completar: de forma sucinta, a condição, o estado ou o "
                  "funcionamento psicológico que justifica o atestado], o que [completar: justifica o afastamento das atividades por X dias, a partir de "
                  "DD/MM/AAAA, ou indica a aptidão, ou não, para a atividade].\n\n"
                  "[completar: o CID, só se for necessário e com a autorização do(a) atendido(a). Se não for usar, apague esta linha.]\n\n"
                  "Este atestado não pode ser usado para fim diferente do indicado, tem caráter sigiloso e é extrajudicial." + _FIM,
        "resumo": "Certifica, com base numa avaliação ou num diagnóstico psicológico, uma condição, um estado ou um funcionamento psicológico. "
                  "Serve para justificar faltas ou impedimentos, dizer se a pessoa está apta ou não para uma atividade, ou pedir afastamento ou dispensa.",
        "itens": ["Título", "Nome completo ou nome social do atendido", "Finalidade",
                  "Descrição sucinta das condições psicológicas que justificam o atestado", "Local e data", "Assinatura com nome e CRP"],
        "cuidados": ["O CID só entra quando for necessário e com a autorização do atendido.",
                     "Você pode dizer, no fim, que o documento não serve para outro fim, é sigiloso e extrajudicial.",
                     "Atestar só o que você avaliou."],
    },
    "relatorio": {
        "nome": "Relatório", "titulo": "Relatório psicológico", "campos": ["solicitante", "finalidade"], "ia": True, "visivel": False, "norma": NORMA,
        "modelo": "RELATÓRIO PSICOLÓGICO\n\n"
                  "1. Identificação\n"
                  "Autor(a): {nome_psicologo}, psicólogo(a), CRP {crp}.\n"
                  "Interessado(a): {solicitante}.\n"
                  "Assunto: {finalidade}.\n"
                  "Atendido(a): {nome_paciente}[[menor]], representado(a) por {responsavel_nome}, responsável legal[[/menor]].\n\n"
                  "2. Descrição da demanda\n"
                  "[completar: o motivo da busca pelo atendimento, quem encaminhou e o que se pretende com este relatório.]\n\n"
                  "3. Procedimento\n"
                  "O acompanhamento psicológico começou em {data_inicio}, com {sessoes_realizadas} até esta data, frequência {frequencia} e atendimento "
                  "{modalidade_atendimento}. Referencial teórico: {abordagem}. [completar: os recursos técnicos usados, como entrevistas, escalas e "
                  "outras pessoas ouvidas.]\n\n"
                  "4. Análise\n"
                  "[completar: a análise do que foi observado, fundamentada no referencial teórico, só com o necessário para a finalidade.]\n\n"
                  "5. Conclusão\n"
                  "[completar: a síntese do trabalho, os encaminhamentos e as orientações.]" + _FIM,
        "resumo": "Comunica a sua atuação num processo de trabalho, como a psicoterapia. Não precisa ser resultado de uma avaliação psicológica.",
        "itens": ["1. Identificação: título, seu nome e CRP, quem pediu, a finalidade e o nome do atendido", "2. Descrição da demanda",
                  "3. Procedimento: recursos técnicos, número de encontros, pessoas ouvidas e referencial teórico", "4. Análise",
                  "5. Conclusão, com encaminhamentos e orientações"],
        "cuidados": ["A entrevista devolutiva é obrigatória: entregue o relatório numa conversa com o atendido ou o responsável.",
                     "Rubrique as páginas e assine a última, com local, data e CRP."],
    },
    "multiprofissional": {
        "nome": "Relatório multiprofissional", "titulo": "Relatório multiprofissional", "campos": ["solicitante", "finalidade"], "ia": True,
        "visivel": False, "norma": NORMA, "equipe": True,
        "modelo": "RELATÓRIO MULTIPROFISSIONAL\n\n"
                  "1. Identificação\n"
                  "Autores: {nome_psicologo}, psicólogo(a), CRP {crp}; {equipe}.\n"
                  "Interessado(a): {solicitante}.\n"
                  "Assunto: {finalidade}.\n"
                  "Atendido(a): {nome_paciente}[[menor]], representado(a) por {responsavel_nome}, responsável legal[[/menor]].\n\n"
                  "2. Descrição da demanda\n"
                  "[completar: o motivo do atendimento pela equipe e o que se pretende com este relatório.]\n\n"
                  "3. Procedimento\n"
                  "Psicologia: acompanhamento desde {data_inicio}, com {sessoes_realizadas} até esta data, frequência {frequencia}. Referencial teórico: "
                  "{abordagem}. [completar: os recursos técnicos usados.]\n"
                  "[completar: o procedimento de cada profissional da equipe, na sua área.]\n\n"
                  "4. Análise\n"
                  "Psicologia: [completar: só o necessário para o trabalho da equipe.]\n"
                  "[completar: a análise de cada profissional da equipe, na sua área.]\n\n"
                  "5. Conclusão\n"
                  "[completar: a conclusão da equipe, com os encaminhamentos e as orientações.]" + _FIM,
        "resumo": "O relatório feito com outros profissionais da equipe. Cada um escreve e assina a parte da sua área.",
        "itens": ["1. Identificação, com todos os profissionais e os seus registros", "2. Descrição da demanda", "3. Procedimento", "4. Análise",
                  "5. Conclusão, com encaminhamentos e orientações"],
        "cuidados": ["Você preserva o sigilo: na parte da Psicologia, só o necessário para o trabalho da equipe.",
                     "Cada profissional assina na linha com o seu nome e registro."],
    },
    "laudo": {
        "nome": "Laudo (avaliação psicológica)", "titulo": "Laudo psicológico", "campos": ["solicitante", "finalidade"], "ia": True, "visivel": False,
        "norma": "Resoluções CFP nº 06/2019 e nº 31/2022",
        "modelo": "LAUDO PSICOLÓGICO\n\n"
                  "1. Identificação\n"
                  "Autor(a): {nome_psicologo}, psicólogo(a), CRP {crp}.\n"
                  "Interessado(a): {solicitante}.\n"
                  "Assunto: {finalidade}.\n"
                  "Avaliado(a): {nome_paciente}, {idade_paciente}[[menor]], representado(a) por {responsavel_nome}, responsável legal[[/menor]].\n\n"
                  "2. Descrição da demanda\n"
                  "[completar: o motivo do pedido de avaliação psicológica, quem pediu e o que se quer saber.]\n\n"
                  "3. Procedimento\n"
                  "A avaliação psicológica foi feita em [completar: número] encontros, entre [completar: as datas], em atendimento "
                  "{modalidade_atendimento}. Recursos usados: [completar: entrevistas, observação, testes psicológicos com parecer favorável no SATEPSI "
                  "(nome, autor e edição), escalas e outras fontes]. Pessoas ouvidas: [completar: quem, ou somente o(a) avaliado(a)].\n\n"
                  "4. Análise\n"
                  "[completar: a análise dos resultados, integrando as fontes, fundamentada e em linguagem técnica clara.]\n\n"
                  "5. Conclusão\n"
                  "[completar: o resultado da avaliação, com o diagnóstico ou as hipóteses quando couber, o prognóstico, os encaminhamentos e as "
                  "sugestões.]\n\n"
                  "6. Referências\n"
                  "[completar: as referências dos testes e da literatura usados.]" + _FIM,
        "resumo": "É o resultado de um processo de avaliação psicológica. A avaliação psicológica não é um documento: é o processo (entrevistas, "
                  "observação, testes e outras fontes), e o laudo é onde você registra o resultado.",
        "itens": ["1. Identificação", "2. Descrição da demanda", "3. Procedimento: instrumentos, número de encontros e pessoas ouvidas",
                  "4. Análise, fundamentada e em linguagem técnica clara",
                  "5. Conclusão: diagnóstico ou hipóteses, prognóstico quando couber, encaminhamentos e sugestões",
                  "6. Referências, obrigatórias, no fim ou em nota de rodapé"],
        "cuidados": ["Para avaliar, use só testes psicológicos com parecer favorável no SATEPSI (Resolução CFP nº 31/2022).",
                     "As escalas do Navid, como PHQ-9 e GAD-7, são fontes complementares, não testes do SATEPSI.",
                     "A entrevista devolutiva é obrigatória."],
    },
    "parecer": {
        "nome": "Parecer", "titulo": "Parecer psicológico", "campos": ["solicitante", "assunto"], "ia": True, "visivel": False, "norma": NORMA,
        "modelo": "PARECER PSICOLÓGICO\n\n"
                  "1. Identificação\n"
                  "Parecerista: {nome_psicologo}, psicólogo(a), CRP {crp}.\n"
                  "Autor(a) da consulta: {solicitante}.\n"
                  "Assunto: {assunto}.\n\n"
                  "2. Descrição da demanda\n"
                  "[completar: a questão apresentada para o parecer e os documentos analisados.]\n\n"
                  "3. Análise\n"
                  "[completar: a análise da questão, fundamentada na literatura científica, no Código de Ética e nas normas da profissão.]\n\n"
                  "4. Conclusão\n"
                  "[completar: o seu posicionamento sobre a questão.]\n\n"
                  "5. Referências\n"
                  "[completar: as referências usadas.]" + _FIM,
        "resumo": "Responde por escrito a uma consulta sobre uma questão do campo da Psicologia. Não é resultado de avaliação nem de atendimento: "
                  "você analisa a questão e os documentos como parecerista.",
        "itens": ["1. Identificação: você como parecerista, com CRP, quem fez a consulta e o assunto",
                  "2. Descrição da demanda: a questão e os documentos analisados", "3. Análise, fundamentada na literatura, na ética e nas normas",
                  "4. Conclusão: o seu posicionamento sobre a questão", "5. Referências"],
        "cuidados": ["Responda só ao que foi perguntado.", "Sobre o seu próprio paciente, em geral o relatório ou o laudo serve melhor."],
    },
    "encaminhamento": {
        "nome": "Encaminhamento", "titulo": "Encaminhamento", "campos": ["destinatario"], "ia": True, "visivel": False,
        "norma": "Código de Ética Profissional do Psicólogo",
        "modelo": "ENCAMINHAMENTO\n\n"
                  "Para: {destinatario}.\n\n"
                  "Encaminho {nome_paciente}[[menor]], acompanhado(a) por {responsavel_nome}, responsável legal,[[/menor]] em acompanhamento psicológico "
                  "comigo desde {data_inicio}, para [completar: avaliação psiquiátrica, avaliação neurológica ou o atendimento do serviço].\n\n"
                  "Motivo do encaminhamento: [completar: o motivo, só com as informações necessárias para o atendimento e com a autorização do(a) "
                  "paciente.]\n\n"
                  "Fico à disposição para conversar sobre o caso, com a autorização do(a) paciente, pelo telefone {telefone_psicologo} ou pelo e-mail "
                  "{email_psicologo}." + _FIM,
        "resumo": "Carta para o profissional ou o serviço que vai receber a pessoa. Não é uma das modalidades da Resolução CFP nº 06/2019, mas segue "
                  "as mesmas regras de sigilo.",
        "itens": ["Para quem vai", "Motivo do encaminhamento", "Só as informações necessárias, com a autorização do paciente",
                  "O seu contato para conversar sobre o caso", "Local, data, assinatura e CRP"],
        "cuidados": ["Combine o encaminhamento com o paciente antes e registre no prontuário.", "Nada do conteúdo das sessões além do necessário."],
    },
    "comprovante": {
        "nome": "Comprovante de pagamento", "titulo": "Comprovante de pagamento", "campos": [], "ia": False, "visivel": True, "norma": "",
        "mes": True,
        "modelo": "COMPROVANTE DE PAGAMENTO\n\n"
                  "Declaro que recebi de {nome_paciente}[[cpf]], CPF {cpf_paciente},[[/cpf]] a quantia de {valor_recebido}, referente a {sessoes_pagas} de "
                  "psicoterapia em atendimento {modalidade_atendimento}, nos dias {dias_pagos}." + _FIM,
        "resumo": "Comprova o pagamento das sessões de um mês, por exemplo para o reembolso do plano de saúde. Para o Imposto de Renda, o recibo "
                  "que vale é o do Receita Saúde (Financeiro, Receita Saúde).",
        "itens": ["Quem pagou e o CPF", "Valor, número de sessões e dias", "Local, data, assinatura e CRP"],
        "cuidados": [],
    },
    "carta": {
        "nome": "Carta", "titulo": "Carta", "campos": [], "ia": False, "visivel": False, "norma": "",
        "modelo": "{primeiro_nome},\n\n[completar: o texto da carta.]" + _FIM,
        "resumo": "Uma carta livre para o paciente. Para mandar a outro profissional, use a aba Encaminhamento.",
        "itens": [],
        "cuidados": ["Começa guardada só com você. Marque se o paciente deve ver."],
    },
}
LEGADOS = {"prontuario": "Prontuário psicológico"}  # issued elsewhere (Patient.tsx), with its own text
COMPLETAR = re.compile(r"\[completar[^\]]*\]", re.I)
# what a declaração may not say (Resolução CFP 06/2019): symptoms, psychological states, a diagnosis, the CID
CLINICO = re.compile(r"\b(CID(?:[- ]?1[01])?|diagn[óo]stic\w*|transtorno\w*|sintoma\w*|s[íi]ndrome\w*|depress\w*|ansiedade|ansios[oa]s?|"
                     r"[A-Z]\d{2}\.\d)\b", re.I)
DIAS_PLURAL = ["segundas-feiras", "terças-feiras", "quartas-feiras", "quintas-feiras", "sextas-feiras", "sábados", "domingos"]


# ------------------------------------------------------------------ the models
def modelos_proprios() -> dict[str, str]:
    return {r["tipo"]: r["texto"] for r in db.rows("SELECT tipo, texto FROM documento_modelos")}


def modelo(tipo: str, proprios: dict | None = None) -> str:
    proprios = proprios if proprios is not None else modelos_proprios()
    return (proprios.get(tipo) or "").strip() or TIPOS[tipo]["modelo"]


def _tipo(tipo) -> str:
    if tipo not in TIPOS:
        raise HTTPException(422, "Tipo de documento desconhecido.")
    return tipo


def rotulos() -> dict:
    return {"rotulos": {**{k: v[0] for k, v in VARIAVEIS.items()}, "duracao": "Duração da sessão", "psicologo": "Seu nome"}, "blocos": BLOCOS}


def catalogo() -> dict:
    proprios = modelos_proprios()
    return {"tipos": [{"chave": k, "nome": t["nome"], "titulo": t["titulo"], "ia": t["ia"], "visivel": t["visivel"], "equipe": bool(t.get("equipe")),
                       "mes": bool(t.get("mes")), "campos": [{"chave": c, "rotulo": VARIAVEIS[c][0], "dica": VARIAVEIS[c][2]} for c in t["campos"]],
                       "modelo": modelo(k, proprios), "padrao": t["modelo"], "proprio": bool((proprios.get(k) or "").strip()),
                       "instrucoes": {"resumo": t["resumo"], "itens": t["itens"], "cuidados": t["cuidados"], "norma": t["norma"]}}
                      for k, t in TIPOS.items()],
            "gerais": GERAIS, "variaveis": [{"chave": k, "rotulo": r, "grupo": g} for k, (r, g, _) in VARIAVEIS.items()],
            **rotulos(), "ia": ia.configurada(), "ia_prontuario": ia.configurada("documento"), "so_brasil": ia.clinica_desligada()}


# ------------------------------------------------------------------ the values, for one patient
def _paciente(pid: int) -> dict:
    pac = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not pac:
        raise HTTPException(404, "Paciente não encontrado.")
    return pac


def _hora(h: str) -> str:
    return f"{int(h[:2])}h" + (h[3:5] if h[3:5] != "00" else "")


def dias_horarios(pid: int) -> str:
    """"às terças-feiras, às 19h e aos sábados, às 8h": the weekday and time the sessions keep (the last ten, kept or
    coming). The article agrees with each weekday, as in agenda._nos_dias."""
    r = db.rows("SELECT inicio FROM appointments WHERE patient_id = ? AND status IN ('realizada', 'agendada', 'confirmada') "
                "ORDER BY inicio DESC LIMIT 10", pid)
    vezes = Counter((datetime.fromisoformat(a["inicio"]).weekday(), a["inicio"][11:16]) for a in r)
    if not vezes:
        return ""
    usados = [k for k, n in vezes.most_common() if n >= 2][:3] or [vezes.most_common(1)[0][0]]
    partes = [f"{'aos' if d >= 5 else 'às'} {DIAS_PLURAL[d]}, às {_hora(h)}" for d, h in sorted(usados)]
    return partes[0] if len(partes) == 1 else ", ".join(partes[:-1]) + " e " + partes[-1]


def _data(d: str | None) -> str:
    return contrato._data(d)


def _equipe(lista) -> list[dict]:
    if not isinstance(lista, list):
        return []
    out = []
    for x in lista[:8]:
        if isinstance(x, dict):
            e = {k: re.sub(r"\s+", " ", str(x.get(k) or "")).strip()[:120] for k in ("nome", "profissao", "registro")}
            if e["nome"]:
                out.append(e)
    return out


def _equipe_texto(eq: list[dict]) -> str:
    """"Ana Lima, psiquiatra, CRM 12345; e Rui Melo, fonoaudiólogo"."""
    nomes = [", ".join(x for x in (e["nome"], e["profissao"], e["registro"]) if x) for e in eq]
    if len(nomes) <= 1:
        return "".join(nomes)
    return "; ".join(nomes[:-1]) + "; e " + nomes[-1]


def _pagamentos(pid: int, mes: str) -> dict[str, str]:
    if not re.fullmatch(r"\d{4}-\d{2}", mes or ""):
        return {"valor_recebido": "", "sessoes_pagas": "", "dias_pagos": ""}
    pagos = db.rows("SELECT valor, vencimento FROM charges WHERE patient_id = ? AND substr(pago_em, 1, 7) = ? AND cancelada_em IS NULL "
                    "ORDER BY vencimento", pid, mes)
    if not pagos:
        return {"valor_recebido": "", "sessoes_pagas": "", "dias_pagos": ""}
    dias = ", ".join(f"{c['vencimento'][8:10]}/{c['vencimento'][5:7]}" for c in pagos)
    n = len(pagos)
    return {"valor_recebido": logic.reais(sum(float(c["valor"]) for c in pagos)), "sessoes_pagas": f"{n} sessão" if n == 1 else f"{n} sessões",
            "dias_pagos": f"{dias} de {contrato.MESES[int(mes[5:]) - 1]} de {mes[:4]}"}


def limpar_campos(v) -> dict[str, str]:
    if not isinstance(v, dict):
        return {}
    return {k: re.sub(r"\s+", " ", str(x or "")).strip()[:300] for k, x in v.items() if k in VARIAVEIS and k != "data_hoje"}


def valores(p: dict, pac: dict, campos: dict | None = None, mes: str = "", equipe: list | None = None) -> dict[str, str]:
    """Every {campo} of the documents for this patient. Empty means missing. `campos`: what the psychologist typed,
    which also fills what the records leave blank."""
    v = contrato.valores(p, pac)
    pid = pac.get("id")
    social = (pac.get("nome_social") or "").strip()
    nome = (pac.get("nome") or "").strip()
    i = contrato._idade(pac.get("nascimento"))
    m = v["_modalidade"]
    inicio = db.value("SELECT MIN(inicio) FROM appointments WHERE patient_id = ? AND status = 'realizada'", pid) if pid else None
    feitas = int(db.value("SELECT COUNT(*) FROM appointments WHERE patient_id = ? AND status = 'realizada'", pid) or 0) if pid else 0
    v.update({
        "nome_paciente": social or nome, "nome_civil": nome, "primeiro_nome": logic.primeiro_nome(social or nome) if (social or nome) else "",
        "idade_paciente": "" if i is None else f"{i} {'ano' if i == 1 else 'anos'}",
        "finalidade": "", "solicitante": "", "assunto": "", "destinatario": "",
        "data_inicio": _data(inicio or pac.get("desde")),
        "dias_horarios": dias_horarios(pid) if pid else "",
        "sessoes_realizadas": "" if not feitas else ("1 sessão realizada" if feitas == 1 else f"{feitas} sessões realizadas"),
        "modalidade_atendimento": {"online": "online", "presencial": "presencial", "ambos": "online e presencial"}[m],
        "abordagem": abordagens.config(pac.get("abordagem"))["nome"] if pid else "",
        "equipe": _equipe_texto(_equipe(equipe or [])),
        **(_pagamentos(pid, mes) if pid else {"valor_recebido": "", "sessoes_pagas": "", "dias_pagos": ""}),
    })
    for k, x in limpar_campos(campos or {}).items():
        if x:
            v[k] = x
    return v


def casos(v: dict) -> dict[str, bool]:
    return {"cpf": bool(v.get("cpf_paciente")), "nome_social": v.get("nome_paciente") != v.get("nome_civil")}


def montar(texto: str, v: dict, pac: dict) -> list[dict]:
    return contrato.montar(texto, v, pac, casos(v))


def faltam(pecas: list[dict]) -> list[dict]:
    vistos: dict[str, dict] = {}
    for x in pecas:
        if x.get("falta") and x["v"] not in vistos:
            r, g, d = VARIAVEIS.get(x["v"], contrato.VARIAVEIS.get(x["v"], (x["v"], "campo", "")))
            vistos[x["v"]] = {"chave": x["v"], "rotulo": r, "grupo": g, "dica": d}
    return list(vistos.values())


def a_completar(texto: str) -> list[str]:
    return [m.group(0) for m in COMPLETAR.finditer(texto)]


def _rascunho(pid: int, body: dict) -> tuple[dict, dict, str, dict, list]:
    p = contrato._perfil()
    pac = _paciente(pid)
    tipo = _tipo(body.get("tipo"))
    texto = str(body.get("texto") or "").strip() or modelo(tipo)
    if len(texto) > MAX_TEXTO:
        raise HTTPException(422, "O documento ficou longo demais. Tente encurtar.")
    eq = _equipe(body.get("equipe")) if TIPOS[tipo].get("equipe") else []
    v = valores(p, pac, body.get("campos"), str(body.get("mes") or ""), eq)
    return p, pac, texto, v, eq


# ------------------------------------------------------------------ endpoints: the models
@router.get("/documentos/tipos")
def get_tipos():
    return catalogo()


@router.put("/documentos/modelos/{tipo}")
def put_modelo(tipo: str, body: dict = Body(...)):
    """The psychologist's own model of this kind; an empty text (or the Navid's own) goes back to the Navid's."""
    _tipo(tipo)
    t = str(body.get("texto") or "").strip()
    if len(t) > MAX_TEXTO:
        raise HTTPException(422, "O modelo ficou longo demais. Tente encurtar.")
    with db.tx() as c:
        if not t or t == TIPOS[tipo]["modelo"].strip():
            c.execute("DELETE FROM documento_modelos WHERE tipo = ?", (tipo,))
            log(c, "psi", logic.psicologo(), f"Voltou ao modelo do Navid de {TIPOS[tipo]['titulo'].lower()}.")
        else:
            c.execute("INSERT INTO documento_modelos (tipo, texto, atualizado_em) VALUES (?, ?, ?) "
                      "ON CONFLICT(tipo) DO UPDATE SET texto = excluded.texto, atualizado_em = excluded.atualizado_em", (tipo, t, iso(db.now())))
            log(c, "psi", logic.psicologo(), f"Salvou o próprio modelo de {TIPOS[tipo]['titulo'].lower()}.")
    return catalogo()


# ------------------------------------------------------------------ endpoints: one patient
@router.post("/patients/{pid}/documentos/previa")
def previa(pid: int, body: dict = Body(...)):
    equipe.exigir_documento(str(body.get("tipo") or ""), pid)
    _, pac, texto, v, _ = _rascunho(pid, body)
    pecas = montar(texto, v, pac)
    return {"pecas": pecas, "faltam": faltam(pecas), "completar": a_completar(contrato.texto_final(pecas)), "menor": contrato.menor(pac)}


def _conferir(tipo: str, texto: str) -> None:
    """What the CFP's rules forbid, before anything is issued."""
    pend = a_completar(texto)
    if pend:
        raise HTTPException(422, f"Ainda {'tem 1 trecho' if len(pend) == 1 else f'tem {len(pend)} trechos'} para completar no texto, marcado"
                                 f"{'' if len(pend) == 1 else 's'} com [completar]. Escreva ou apague antes de emitir.")
    if tipo == "declaracao":
        achou = sorted({m.group(0) for m in CLINICO.finditer(texto)}, key=str.lower)
        if achou:
            raise HTTPException(422, "A declaração não pode trazer sintomas, estados psicológicos, diagnóstico nem CID (Resolução CFP nº 06/2019). "
                                     f"Tire do texto: {', '.join(achou[:5])}. Se precisar, use o atestado psicológico.")


@router.post("/patients/{pid}/documentos")
def novo_documento(pid: int, body: dict = Body(...)):
    """Issues a document. The screen sends the model being edited (`modelo`, with its fields) and the text is filled in
    here; `texto` is a text already final (the record, Patient.tsx, and the first version of this screen)."""
    pac = _paciente(pid)
    tipo = body.get("tipo")
    if tipo not in TIPOS and tipo not in LEGADOS:
        raise HTTPException(422, "Tipo de documento desconhecido.")
    equipe.exigir_documento(tipo, pid)  # a member: the declaration and the receipt with their switch, the rest clinical
    eq: list = []
    if "modelo" in body and tipo in TIPOS:
        _, pac, texto, v, eq = _rascunho(pid, {**body, "texto": body.get("modelo")})
        pecas = montar(texto, v, pac)
        falta = faltam(pecas)
        if falta:
            raise HTTPException(422, "Antes de emitir, preencha: " + ", ".join(contrato._minuscula(f["rotulo"]) for f in falta) + ".")
        texto = contrato.texto_final(pecas).strip()
    else:
        texto = str(body.get("texto") or "").strip()[:400000 if tipo == "prontuario" else MAX_TEXTO]
    if not texto:
        raise HTTPException(422, "Escreva o texto do documento.")
    if tipo in TIPOS:
        _conferir(tipo, texto)
    nome_tipo = TIPOS[tipo]["titulo"] if tipo in TIPOS else LEGADOS[tipo]
    titulo = (str(body.get("titulo") or "").strip() or nome_tipo)[:120]
    visivel = int(bool(body.get("visivel", TIPOS[tipo]["visivel"] if tipo in TIPOS else False)))
    # a new version of a document issued before (a wrong date, a name): the old one stays, annulled, pointing to this one
    antigo = None
    if body.get("substitui"):
        if not str(body["substitui"]).isdigit():
            raise HTTPException(422, "O documento a substituir não foi encontrado.")
        antigo = db.row("SELECT * FROM documentos WHERE id = ? AND patient_id = ?", int(body["substitui"]), pid)
        if not antigo:
            raise HTTPException(404, "O documento a substituir não foi encontrado.")
        equipe.exigir_documento(antigo["tipo"], pid)  # a declaration's switch does not annul a report
        if db.loads(antigo.get("extra"), {}).get("anulado_em"):
            raise HTTPException(409, "Esse documento já foi anulado.")
        eq = eq or _equipe(db.loads(antigo.get("extra"), {}).get("equipe"))
    extra = {**({"equipe": eq} if eq else {}), **({"substitui": antigo["id"]} if antigo else {})}
    agora = iso(db.now())
    with db.tx() as c:
        cur = c.execute("INSERT INTO documentos (patient_id, tipo, titulo, texto, visivel, criado_em, extra) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (pid, tipo, titulo, texto, visivel, agora, json.dumps(extra, ensure_ascii=False)))
        log(c, "psi", logic.psicologo(), f"Emitiu {nome_tipo.lower()} para {pac['nome']}." + (" A versão anterior ficou anulada." if antigo else ""))
        if antigo:
            _anular(c, antigo, f"Substituído pela versão de {_data(agora[:10])}.", substituto=cur.lastrowid)
        if visivel:  # only what the patient can open: the notice never names the document
            push.ao_paciente(c, pid, "documento")
    return {"id": cur.lastrowid}


def _anular(c, d: dict, motivo: str, substituto: int | None = None) -> None:
    """Annulled, never deleted: the CFP asks for the copy to be kept (5 years). It leaves the patient's app."""
    extra = {**db.loads(d.get("extra"), {}), "anulado_em": iso(db.now()), "anulado_motivo": motivo[:500]}
    if substituto:
        extra["substituido_por"] = substituto
    c.execute("UPDATE documentos SET visivel = 0, extra = ? WHERE id = ?", (json.dumps(extra, ensure_ascii=False), d["id"]))


def _estado(d: dict) -> dict:
    """What a document's extra says about its life: annulled (when, why), what it replaced and what replaced it."""
    e = db.loads(d.get("extra"), {})
    ligados = [x for x in (e.get("substitui"), e.get("substituido_por")) if x]
    datas = {r["id"]: r["criado_em"] for r in db.rows(f"SELECT id, criado_em FROM documentos WHERE id IN ({', '.join('?' * len(ligados))})", *ligados)} if ligados else {}
    return {"anulado_em": e.get("anulado_em"), "anulado_motivo": e.get("anulado_motivo", ""),
            "substitui": {"id": e["substitui"], "criado_em": datas[e["substitui"]]} if e.get("substitui") in datas else None,
            "substituido_por": {"id": e["substituido_por"], "criado_em": datas[e["substituido_por"]]} if e.get("substituido_por") in datas else None}


def com_estado(lista: list[dict]) -> list[dict]:
    """The patient's list of documents (jornada.documentos_do_paciente) with what became of each one."""
    extras = {r["id"]: r for r in db.rows(f"SELECT id, extra FROM documentos WHERE id IN ({', '.join('?' * len(lista))})", *[d["id"] for d in lista])} if lista else {}
    return [{**d, **_estado(extras.get(d["id"], {}))} for d in lista]


@router.patch("/documentos/{did}")
def mudar_documento(did: int, body: dict = Body(...)):
    """Shown to the patient or kept with the psychologist (`visivel`), or annulled with its reason (`anular`, `motivo`).
    The text of an issued document never changes: a correction is a new version (POST with `substitui`)."""
    if paciente() is not None:
        raise HTTPException(403, "Só o psicólogo muda um documento.")
    d = _documento(did)
    if db.loads(d.get("extra"), {}).get("anulado_em"):
        raise HTTPException(409, "Esse documento foi anulado e fica como está.")
    nome = (TIPOS.get(d["tipo"], {}).get("titulo") or d["titulo"]).lower()
    with db.tx() as c:
        if body.get("anular"):
            motivo = re.sub(r"\s+", " ", str(body.get("motivo") or "")).strip()
            if not motivo:
                raise HTTPException(422, "Escreva o motivo da anulação. Ele fica guardado com o documento.")
            _anular(c, d, motivo)
            log(c, "psi", logic.psicologo(), f"Anulou {nome} de {d['paciente']} emitido em {_data(d['criado_em'][:10])}: {motivo[:200]}")
        elif "visivel" in body:
            visivel = int(bool(body["visivel"]))
            c.execute("UPDATE documentos SET visivel = ? WHERE id = ?", (visivel, did))
            log(c, "psi", logic.psicologo(), f"{'Mostrou' if visivel else 'Ocultou'} {nome} de {d['paciente']} {'no' if visivel else 'do'} app do paciente.")
            if visivel and not d["visivel"]:
                push.ao_paciente(c, d["patient_id"], "documento")
    return ver_documento(did)


def _documento(did: int) -> dict:
    d = db.row("SELECT d.*, p.nome paciente FROM documentos d JOIN patients p ON p.id = d.patient_id WHERE d.id = ?", did)
    if not d or (paciente() is not None and (paciente() != d["patient_id"] or not d["visivel"])):
        raise HTTPException(404, "Documento não encontrado.")
    return d


@router.get("/documentos/{did}")
def ver_documento(did: int):
    d = _documento(did)
    perfil = db.row("SELECT nome, crp, titulo_prof, email, telefone, cidade FROM profile WHERE id = 1") or {}
    return {**d, **(_estado(d) if paciente() is None else {}), "marca": auth.marca(), "assinatura": perfil}


def folha_documento(did: int) -> dict:
    """The document issued, on the letterhead: its title, the numbered items as headings, the place and date, the
    psychologist's signature with the CRP, and the team's for a team's report."""
    d = _documento(did)
    p, pac = contrato._perfil(), _paciente(d["patient_id"])
    v = contrato.valores(p, pac)
    quando = date.fromisoformat(d["criado_em"][:10])
    cidade = v.get("cidade") or ""
    data = f"{cidade + ', ' if cidade else ''}{quando.day} de {contrato.MESES[quando.month - 1]} de {quando.year}."
    crp = v.get("crp") or ""
    assina = [{"nome": v.get("nome_psicologo") or "", "papel": ", ".join(x for x in ((p.get("titulo_prof") or "").strip() or "Psicólogo(a)",
                                                                                     f"CRP {crp}" if crp else "") if x)}]
    for e in _equipe(db.loads(d.get("extra"), {}).get("equipe")):
        assina.append({"nome": e["nome"], "papel": ", ".join(x for x in (e["profissao"], e["registro"]) if x)})
    titulo = (TIPOS.get(d["tipo"], {}).get("titulo") or d["titulo"]).upper()
    f = contrato_folha.folha([{"t": d["texto"]}], contrato._cabecalho(v, p), assina, "", data, f"{d['titulo']} {d['paciente']}", titulo)
    return {**f, "id": d["id"], "tipo": d["tipo"], "criado_em": d["criado_em"]}


@router.get("/documentos/{did}/folha")
def folha(did: int):
    return folha_documento(did)


def _folha_para_baixar(did: int) -> dict:
    f = folha_documento(did)
    vida = _estado(_documento(did))
    if vida["anulado_em"]:  # the copy kept says it no longer holds, as the screen and the print do
        f["blocos"] = [{"tipo": "clausula", "pecas": [{"t": f"DOCUMENTO ANULADO EM {_data(vida['anulado_em'])}"}]},
                       {"tipo": "p", "pecas": [{"t": f"Motivo: {vida['anulado_motivo']}"}]}, *f["blocos"]]
        f["arquivo"] = f["arquivo"].replace(".docx", "-anulado.docx")
    return f


@router.get("/documentos/{did}/word")
def word(did: int):
    f = _folha_para_baixar(did)
    return Response(contrato_folha.docx(f), media_type=contrato_folha.MIME,
                    headers={"Content-Disposition": f'attachment; filename="{f["arquivo"]}"', "Cache-Control": "no-store"})


def pdf_documento(did: int) -> tuple[bytes, str]:
    """The document issued as a PDF on the letterhead, and its file name."""
    f = _folha_para_baixar(did)
    return contrato_folha.pdf(f), f["arquivo"].replace(".docx", ".pdf")


@router.get("/documentos/{did}/pdf")
def baixar_pdf(did: int, ver: int = 0):
    """`ver`: opens in the browser's own reader instead of downloading."""
    dados, nome = pdf_documento(did)
    return Response(dados, media_type="application/pdf",
                    headers={"Content-Disposition": f'{"inline" if ver else "attachment"}; filename="{nome}"', "Cache-Control": "no-store"})
