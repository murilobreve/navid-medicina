"""As regras da medicina do trabalho que o Navid Medicina do Trabalho aplica, num lugar só e sem banco de dados:
os exames da NR-7, a periodicidade, a audiometria do Anexo II, o PGR da NR-1, os prazos do eSocial e o catálogo de
exames complementares. Tudo aqui é função pura (o mesmo dado de entrada dá sempre a mesma resposta), para testar sem
servidor (tests/test_normas.py).

O que é norma e o que é sugestão fica dito em cada lugar: o médico responsável pelo PCMSO decide os exames e as
periodicidades de cada função; o Navid só calcula, lembra e mostra a fonte."""

from __future__ import annotations

import calendar
import re
import unicodedata
from datetime import date, datetime, timedelta
from xml.sax.saxutils import escape

# ------------------------------------------------------------------ os exames ocupacionais (NR-7, item 7.5.6)
# chave: (rótulo, código tpExameOcup do eSocial S-2220)
TIPOS_EXAME: dict[str, tuple[str, int]] = {
    "admissional": ("Admissional", 0),
    "periodico": ("Periódico", 1),
    "retorno": ("Retorno ao trabalho", 2),
    "mudanca": ("Mudança de riscos ocupacionais", 3),
    "monitoracao": ("Monitoração pontual", 4),
    "demissional": ("Demissional", 9),
}
# o que cada tipo pede e quando (para a tela e para o guia)
QUANDO_EXAME = {
    "admissional": "Antes de o empregado assumir as atividades.",
    "periodico": "Anual para expostos a riscos do PGR que pedem controle médico e para portadores de doença crônica que aumente a "
                 "suscetibilidade a esses riscos (ou menos, a critério do médico); a cada dois anos para os demais.",
    "retorno": "Antes de reassumir as funções, quando ficou afastado 30 dias ou mais por doença ou acidente, ocupacional ou não.",
    "mudanca": "Antes da data da mudança, adequando o controle médico aos novos riscos.",
    "monitoracao": "Exames de monitoração fora dos demais casos (por exemplo, um indicador biológico pedido pelo médico).",
    "demissional": "Em até 10 dias contados do término do contrato. Pode ser dispensado se o último exame clínico ocupacional foi há "
                   "menos de 135 dias (graus de risco 1 e 2) ou de 90 dias (graus de risco 3 e 4).",
}

STATUS_ATENDIMENTO = {
    "solicitado": "Pedido da empresa",
    "agendado": "Agendado",
    "aguardando": "Na recepção",
    "em_atendimento": "Em atendimento",
    "concluido": "Concluído",
    "faltou": "Não compareceu",
    "cancelado": "Cancelado",
}
ABERTOS = ("aguardando", "em_atendimento")  # a ficha aberta: a enfermagem vê enquanto ela está assim

CONCLUSOES = {"apto": "Apto", "inapto": "Inapto"}

# aptidões para atividades específicas, que vão no ASO quando a NR pede (NR-7, item 7.5.19.2)
APTIDOES = {
    "altura": "Trabalho em altura (NR-35)",
    "confinado": "Espaço confinado (NR-33)",
    "eletricidade": "Serviços em eletricidade (NR-10)",
    "movimentacao": "Operação de empilhadeira e equipamentos de movimentação de carga (NR-11)",
    "maquinas": "Operação de máquinas e equipamentos (NR-12)",
    "direcao": "Direção de veículos da empresa",
    "alimentos": "Manipulação de alimentos",
    "brigada": "Brigada de emergência",
    "radiacao": "Exposição a radiações ionizantes",
    "hiperbarico": "Trabalho sob condições hiperbáricas (NR-7, Anexo IV)",
}

# a anamnese ocupacional (só o médico vê): perguntas de sim ou não com o detalhe de cada uma, e os textos livres
ANAMNESE_PERGUNTAS = [
    ("hipertensao", "Pressão alta"), ("diabetes", "Diabetes"), ("cardiaca", "Doença do coração, dor no peito ou palpitações"),
    ("epilepsia", "Epilepsia, convulsões ou desmaios"), ("tontura", "Tonturas, labirintite ou vertigem"),
    ("respiratoria", "Asma, bronquite ou outra doença pulmonar"), ("coluna", "Dor ou problema de coluna"),
    ("ler_dort", "Dor ou lesão por esforço repetitivo (LER/DORT)"), ("audicao", "Perda de audição ou zumbido"),
    ("visao", "Problema de visão (usa óculos ou lentes?)"), ("pele", "Doença de pele ou alergia de contato"),
    ("renal", "Doença dos rins ou do fígado"), ("infecciosa", "Hepatite, tuberculose ou outra doença infecciosa"),
    ("hernia", "Hérnia ou varizes"), ("cirurgia", "Cirurgias ou internações"), ("fratura", "Fraturas ou acidentes graves"),
    ("medicamentos", "Usa remédio de uso contínuo"), ("alergia", "Alergia a medicamentos"),
    ("tabagismo", "Fuma"), ("alcool", "Bebe álcool com frequência"), ("substancias", "Usa outras substâncias"),
    ("atividade_fisica", "Pratica atividade física"),
    ("altura_medo", "Medo de altura ou de lugares fechados"), ("sono", "Problemas de sono ou sonolência durante o dia"),
    ("saude_mental", "Acompanhamento de saúde mental"), ("inss", "Já foi afastado pelo INSS"),
    ("acidente_trabalho", "Já teve acidente de trabalho"), ("doenca_ocupacional", "Já teve doença relacionada ao trabalho"),
    ("gestacao", "Gestação atual (quando se aplica)"),
]
# as perguntas na ordem em que se conversa; o que não estiver em nenhum grupo aparece no fim
ANAMNESE_GRUPOS = [
    ("Trabalho", ["acidente_trabalho", "doenca_ocupacional", "inss"]),
    ("Doenças e sintomas", ["hipertensao", "diabetes", "cardiaca", "epilepsia", "tontura", "respiratoria", "renal", "infecciosa"]),
    ("Movimento, sentidos e pele", ["coluna", "ler_dort", "hernia", "fratura", "audicao", "visao", "pele"]),
    ("Sono, emoções e medos", ["sono", "saude_mental", "altura_medo"]),
    ("Remédios, alergias e cirurgias", ["medicamentos", "alergia", "cirurgia"]),
    ("Hábitos", ["tabagismo", "alcool", "substancias", "atividade_fisica"]),
    ("Gestação", ["gestacao"]),
]
ANAMNESE_TEXTOS = [
    ("queixa", "Queixas atuais"), ("historia_ocupacional", "História ocupacional (empresas, funções e exposições anteriores)"),
    ("antecedentes_pessoais", "Antecedentes pessoais"), ("antecedentes_familiares", "Antecedentes familiares"),
    ("habitos", "Hábitos de vida (atividade física, alimentação, sono)"), ("vacinas", "Vacinas"), ("observacoes", "Outras observações"),
    # depois do exame físico: a avaliação do(a) médico(a), que nunca vai ao ASO
    ("avaliacao", "Avaliação (hipóteses, CID)"), ("conduta", "Conduta, orientações e encaminhamentos"),
]
EPI_USO = {"sim": "Usa sempre", "as_vezes": "Usa às vezes", "nao": "Não usa", "nao_se_aplica": "A função não pede"}
MAO_DOMINANTE = {"direita": "Direita", "esquerda": "Esquerda", "ambas": "As duas"}
# o que olhar com mais atenção em cada exposição: (palavras do agente ou da aptidão, perguntas, sistemas do exame físico)
FOCO_CLINICO: list[tuple[tuple[str, ...], list[str], list[str]]] = [
    (("ruido",), ["audicao", "tontura", "hipertensao"], ["ouvidos"]),
    (("poeira", "silica", "fumo metalico", "fumos", "asbesto", "amianto", "gases", "vapores", "madeira"), ["respiratoria", "tabagismo"], ["respiratorio"]),
    (("solvente", "tolueno", "xileno", "hexano", "benzeno", "chumbo", "mercurio", "agrotox", "organofosforado"),
     ["renal", "pele", "alcool"], ["neurologico", "pele", "abdome"]),
    (("quimic", "oleo", "graxa", "cimento", "produto de limpeza", "domissanitario"), ["pele", "respiratoria"], ["pele", "respiratorio"]),
    (("vibrac",), ["ler_dort", "coluna"], ["membros_superiores", "coluna"]),
    (("calor", "frio"), ["hipertensao", "cardiaca", "renal"], ["cardiovascular", "pele"]),
    (("biologic", "sangue", "perfurocortante"), ["infecciosa", "pele"], ["pele"]),
    (("postura", "repetitiv", "peso", "carga", "ergonom", "levantamento", "digitacao", "esforco"), ["coluna", "ler_dort", "hernia"],
     ["coluna", "membros_superiores", "membros_inferiores"]),
    (("altura", "confinado", "eletric"), ["altura_medo", "tontura", "epilepsia", "cardiaca", "diabetes", "hipertensao", "sono"],
     ["neurologico", "cardiovascular", "psiquico"]),
    (("empilhadeira", "motorista", "direcao", "condutor", "maquinas", "prensa"), ["visao", "sono", "epilepsia", "alcool", "substancias"], ["olhos", "neurologico"]),
    (("psicossocia", "metas", "assedio", "estresse", "sobrecarga"), ["saude_mental", "sono"], ["psiquico"]),
    (("radiac", "ionizante"), ["infecciosa", "gestacao"], ["pele"]),
]


def foco_clinico(textos: list[str]) -> dict:
    """{perguntas: {chave: [agentes]}, sistemas: {chave: [agentes]}}: o que os riscos da função pedem para olhar."""
    out: dict[str, dict[str, list[str]]] = {"perguntas": {}, "sistemas": {}}
    for t in textos:
        limpo = sem_acento(t)
        for chaves, perguntas, sistemas in FOCO_CLINICO:
            if any(k in limpo for k in chaves):
                for campo, itens in (("perguntas", perguntas), ("sistemas", sistemas)):
                    for i in itens:
                        if t not in out[campo].setdefault(i, []):
                            out[campo][i].append(t)
    return out


EXAME_FISICO = [
    ("estado_geral", "Estado geral"), ("pele", "Pele e mucosas"), ("cabeca_pescoco", "Cabeça e pescoço"), ("olhos", "Olhos"),
    ("ouvidos", "Ouvidos (otoscopia)"), ("respiratorio", "Aparelho respiratório"), ("cardiovascular", "Aparelho cardiovascular"),
    ("abdome", "Abdome"), ("membros_superiores", "Membros superiores"), ("membros_inferiores", "Membros inferiores"),
    ("coluna", "Coluna vertebral"), ("neurologico", "Neurológico (equilíbrio, Romberg, coordenação)"), ("psiquico", "Estado mental"),
]
PARECER_PSICOSSOCIAL = {"favoravel": "Favorável", "favoravel_ressalvas": "Favorável com recomendações", "desfavoravel": "Desfavorável"}
INSTRUMENTOS_PSICOSSOCIAIS = ["Entrevista psicológica", "Questionário de fatores psicossociais", "Teste de atenção", "Escala de ansiedade",
                              "Avaliação de percepção de risco", "Inventário de personalidade", "Outro instrumento"]


# ------------------------------------------------------------------ riscos (NR-1 / PGR)
# chave: (rótulo, cor do mapa de riscos)
TIPOS_RISCO: dict[str, tuple[str, str]] = {
    "fisico": ("Físico", "#2E9E5B"),
    "quimico": ("Químico", "#D64545"),
    "biologico": ("Biológico", "#8A5A2B"),
    "ergonomico": ("Ergonômico", "#D9A400"),
    "acidente": ("Acidente / mecânico", "#2F6FD6"),
    "psicossocial": ("Psicossocial", "#7B4FD0"),
    "ausencia": ("Ausência de risco que peça controle médico", "#8A94A6"),
}
EXPOSICAO = {"habitual": "Habitual e permanente", "intermitente": "Intermitente", "eventual": "Eventual"}

PROBABILIDADE = {1: "Rara", 2: "Improvável", 3: "Possível", 4: "Provável", 5: "Quase certa"}
SEVERIDADE = {1: "Leve", 2: "Baixa", 3: "Moderada", 4: "Grave", 5: "Gravíssima"}
# o nível de risco do produto probabilidade × severidade. A NR-1 deixa a organização escolher o critério (item 1.5.4.4.2):
# este é o padrão do Navid, escrito no documento do PGR para quem lê saber como foi classificado
NIVEIS = [(4, "Baixo", "ok", "Aceitável: manter as medidas e acompanhar."),
          (9, "Moderado", "warn", "Melhorar as medidas em prazo definido."),
          (16, "Alto", "bad", "Prioridade: medidas de controle no curto prazo."),
          (25, "Crítico", "bad", "Intolerável: agir já; avaliar parar a atividade.")]

HIERARQUIA = {
    "eliminacao": "Eliminação do perigo",
    "substituicao": "Substituição",
    "engenharia": "Controle de engenharia / proteção coletiva (EPC)",
    "administrativa": "Medida administrativa ou de organização do trabalho",
    "epi": "Equipamento de proteção individual (EPI)",
}
STATUS_ACAO = {"planejada": "Planejada", "andamento": "Em andamento", "concluida": "Concluída", "cancelada": "Cancelada"}

# fatores de risco psicossociais mais citados nos guias (NR-1 com a Portaria MTE 1.419/2024 e a ISO 45003): um ponto de
# partida para o inventário, nunca uma lista fechada
PSICOSSOCIAIS = [
    "Metas excessivas ou inalcançáveis",
    "Jornadas extensas, horas extras frequentes ou falta de pausas",
    "Ritmo intenso e pressão de tempo",
    "Baixa autonomia e pouco controle sobre o próprio trabalho",
    "Papéis e responsabilidades pouco claros",
    "Falta de apoio da liderança ou dos colegas",
    "Assédio moral ou sexual e outras formas de violência no trabalho",
    "Conflitos interpessoais frequentes",
    "Trabalho isolado ou solitário",
    "Contato com situações traumáticas, agressões ou público hostil",
    "Insegurança no emprego e mudanças organizacionais mal conduzidas",
    "Pouco reconhecimento e recompensa",
    "Sobrecarga mental ou trabalho monótono",
    "Teletrabalho sem direito à desconexão",
]


def nivel_risco(probabilidade: int | None, severidade: int | None) -> dict:
    """{pontos, nivel, tom, acao} do critério padrão; sem os dois números, nada a classificar."""
    if not probabilidade or not severidade:
        return {"pontos": None, "nivel": "Sem avaliação", "tom": "outline", "acao": "Avalie probabilidade e severidade."}
    p = max(1, min(5, int(probabilidade))) * max(1, min(5, int(severidade)))
    for teto, nome, tom, acao in NIVEIS:
        if p <= teto:
            return {"pontos": p, "nivel": nome, "tom": tom, "acao": acao}
    return {"pontos": p, "nivel": NIVEIS[-1][1], "tom": "bad", "acao": NIVEIS[-1][3]}


# ------------------------------------------------------------------ o catálogo de exames
# chave: (nome, grupo, área de quem lança, preço sugerido em R$)
# área: medico (exame clínico), fono (audiometria), psicologo (psicossocial), enfermagem (triagem/acuidade),
# exames (complementares lançados por quem a clínica liberar: laboratório, imagem, ECG...)
GRUPOS = {
    "clinico": "Exame clínico", "audiologico": "Audiológico", "oftalmologico": "Oftalmológico", "respiratorio": "Respiratório",
    "imagem": "Imagem", "cardiologico": "Cardiológico", "neurologico": "Neurológico", "laboratorial": "Laboratorial",
    "indicador": "Indicador biológico (NR-7, Anexo I)", "toxicologico": "Toxicológico", "psicossocial": "Psicossocial", "outro": "Outro",
}
AREAS_EXAME = {"medico": "Médico(a)", "fono": "Fonoaudiologia", "psicologo": "Psicologia", "enfermagem": "Enfermagem", "exames": "Exames complementares"}
EXAMES: dict[str, tuple[str, str, str, float]] = {
    "clinico": ("Exame clínico ocupacional", "clinico", "medico", 60.0),
    "audiometria": ("Audiometria tonal ocupacional", "audiologico", "fono", 45.0),
    "imitanciometria": ("Imitanciometria", "audiologico", "fono", 45.0),
    "acuidade_visual": ("Acuidade visual", "oftalmologico", "enfermagem", 20.0),
    "teste_cores": ("Teste de cores (Ishihara)", "oftalmologico", "enfermagem", 20.0),
    "espirometria": ("Espirometria", "respiratorio", "exames", 60.0),
    "rx_torax_oit": ("Radiografia de tórax (padrão OIT)", "imagem", "exames", 80.0),
    "rx_coluna": ("Radiografia de coluna lombossacra", "imagem", "exames", 80.0),
    "ecg": ("Eletrocardiograma (ECG)", "cardiologico", "exames", 50.0),
    "eeg": ("Eletroencefalograma (EEG)", "neurologico", "exames", 90.0),
    "hemograma": ("Hemograma completo com plaquetas", "laboratorial", "exames", 15.0),
    "glicemia": ("Glicemia de jejum", "laboratorial", "exames", 10.0),
    "gama_gt": ("Gama GT", "laboratorial", "exames", 12.0),
    "tgo_tgp": ("TGO e TGP", "laboratorial", "exames", 15.0),
    "creatinina": ("Creatinina", "laboratorial", "exames", 10.0),
    "lipidograma": ("Colesterol total e frações, triglicerídeos", "laboratorial", "exames", 25.0),
    "parasitologico": ("Parasitológico de fezes", "laboratorial", "exames", 15.0),
    "coprocultura": ("Coprocultura", "laboratorial", "exames", 30.0),
    "anti_hbs": ("Anti-HBs (resposta à vacina da hepatite B)", "laboratorial", "exames", 35.0),
    "chumbo_sangue": ("Chumbo no sangue", "indicador", "exames", 60.0),
    "ortocresol": ("o-Cresol na urina (tolueno)", "indicador", "exames", 60.0),
    "metil_hipuricos": ("Ácidos metil-hipúricos na urina (xilenos)", "indicador", "exames", 60.0),
    "hexanodiona": ("2,5-Hexanodiona na urina (n-hexano)", "indicador", "exames", 60.0),
    "mercurio_urina": ("Mercúrio na urina", "indicador", "exames", 60.0),
    "colinesterase": ("Atividade da acetilcolinesterase eritrocitária", "indicador", "exames", 45.0),
    "ttma": ("Ácido trans,trans-mucônico na urina (benzeno)", "indicador", "exames", 70.0),
    "toxicologico": ("Exame toxicológico de larga janela de detecção", "toxicologico", "exames", 150.0),
    "psicossocial": ("Avaliação psicossocial", "psicossocial", "psicologo", 90.0),
}
EXAMES_ORDEM = list(EXAMES)
# o preparo que a guia de encaminhamento e o lembrete levam ao colaborador; a clínica muda cada um na tabela de exames
# (o laboratório parceiro pode pedir outro). Texto curto, para o colaborador ler no celular.
PREPARO: dict[str, str] = {
    "clinico": "Leve um documento oficial com foto. Se usa remédios ou tem exames recentes, leve a lista ou os exames.",
    "audiometria": "Repouso auditivo de pelo menos 14 horas (NR-7, Anexo II): desde a véspera, evite barulho forte (máquinas sem "
                   "protetor, fone de ouvido alto, shows). Se estiver gripado ou com dor ou secreção no ouvido, avise a clínica antes.",
    "imitanciometria": "Feita junto com a audiometria: siga o mesmo repouso auditivo de 14 horas.",
    "acuidade_visual": "Se usa óculos ou lentes de contato, leve-os.",
    "teste_cores": "Se usa óculos, leve-os.",
    "espirometria": "Não fume nas 2 horas antes e evite café, chá, chocolate e bebida alcoólica nas 6 horas antes; não faça refeição "
                    "pesada logo antes e vá com roupa confortável. Se usa remédio de inalar (bombinha), pergunte à clínica se deve "
                    "suspender antes do exame.",
    "rx_torax_oit": "Sem preparo. No dia, tire brincos, colares e peças com metal; avise se houver chance de gravidez.",
    "rx_coluna": "Sem preparo. No dia, tire brincos, colares e peças com metal; avise se houver chance de gravidez.",
    "ecg": "Sem preparo. Vá com roupa fácil de abrir na frente e não passe creme ou óleo no peito no dia.",
    "eeg": "Vá com o cabelo lavado e seco, sem gel, creme, mousse ou laquê. Tome os remédios de costume, salvo outra orientação, "
           "e tire as lentes de contato.",
    "hemograma": "Em geral sem jejum (alguns laboratórios pedem 3 horas). Evite exercício pesado antes da coleta.",
    "glicemia": "Jejum de 8 a 14 horas (água pode).",
    "gama_gt": "Jejum de 3 horas. Evite bebida alcoólica nos 3 dias antes.",
    "tgo_tgp": "Jejum de 3 horas.",
    "creatinina": "Jejum de 3 horas.",
    "lipidograma": "Jejum não é obrigatório (consenso brasileiro de 2016), a não ser que o médico ou o laboratório peça.",
    "parasitologico": "Colete as fezes em frasco limpo, sem urina e sem contato com o vaso, e entregue em até 12 horas (ou 24 horas na "
                      "geladeira). Não use laxante oleoso nem contraste nos 2 dias antes.",
    "coprocultura": "Colete no frasco com meio de transporte que o laboratório entrega e siga o prazo de entrega dele. Avise se tomou "
                    "antibiótico nos últimos dias.",
    "anti_hbs": "Sem preparo.",
    "chumbo_sangue": "Sem preparo: a coleta pode ser em qualquer horário.",
    "ortocresol": "Coleta de urina no fim da jornada de trabalho (NR-7, Anexo I). A clínica confirma o dia e o horário.",
    "metil_hipuricos": "Coleta de urina no fim da jornada de trabalho (NR-7, Anexo I). A clínica confirma o dia e o horário.",
    "hexanodiona": "Coleta de urina no fim da jornada, no último dia de trabalho da semana (NR-7, Anexo I). A clínica confirma o dia.",
    "mercurio_urina": "Siga o dia e o horário de coleta que a clínica indicar (a NR-7 define o momento de cada indicador).",
    "colinesterase": "Siga o dia e o horário de coleta que a clínica indicar (a NR-7 define o momento de cada indicador).",
    "ttma": "Coleta de urina no fim da jornada de trabalho (NR-7, Anexo I). A clínica confirma o dia e o horário.",
    "toxicologico": "Sem preparo. O cabelo precisa ter pelo menos 3 cm (ou pelos do corpo); cabelo tingido ou com química é aceito. "
                    "Leve documento oficial com foto e as receitas dos remédios controlados que usa.",
    "psicossocial": "Durma bem na noite anterior. Se usa óculos, leve-os.",
}


def nome_painel(nome: str) -> str:
    """O nome que o painel da sala de espera mostra: o primeiro nome e a inicial do último sobrenome (\"Gustavo T.\")."""
    partes = [p for p in (nome or "").split() if p]
    if not partes:
        return ""
    return partes[0] + (f" {partes[-1][0].upper()}." if len(partes) > 1 else "")
# eSocial, Tabela 27 (procedimentos diagnósticos), leiaute S-1.3: o código de cada exame que o S-2220 leva. Vem
# preenchido para os mais comuns; a clínica confere e completa na tabela de exames (Configurações)
TABELA27 = {"clinico": "0295", "audiometria": "0281", "imitanciometria": "0755", "acuidade_visual": "0296", "teste_cores": "0298",
            "hemograma": "0693", "glicemia": "0658", "gama_gt": "0652", "creatinina": "0456", "lipidograma": "0426", "parasitologico": "0974",
            "coprocultura": "0472", "anti_hbs": "0704", "chumbo_sangue": "0385", "ortocresol": "0951", "metil_hipuricos": "0116",
            "hexanodiona": "0029", "mercurio_urina": "0850", "colinesterase": "0068", "ttma": "0130", "ecg": "0530", "eeg": "0536",
            "espirometria": "1057", "rx_torax_oit": "1415", "rx_coluna": "1075", "psicossocial": "0300"}
AUDIOMETRIA_DEMISSIONAL_DIAS = 120  # Anexo II, 4.1.1: na demissão, vale a audiometria de até 120 dias antes do fim do contrato

# sugestões de exames por agente ou atividade, para montar a matriz do PCMSO. Cada uma diz de onde vem: o que é da NR-7
# vem com o item; o resto é prática usual e fica a critério do médico responsável pelo PCMSO.
# (palavras que reconhecem o agente no texto do risco, rótulo, [(exame, admissional, meses do periódico, demissional)], fonte)
SUGESTOES: list[tuple[tuple[str, ...], str, list[tuple[str, bool, int, bool]], str]] = [
    (("ruido",), "Ruído", [("audiometria", True, 12, True)],
     "NR-7, Anexo II: na admissão, a cada ano (comparando com a de referência) e na demissão; na demissão vale a audiometria feita até 120 "
     "dias antes do fim do contrato."),
    (("silica", "poeira mineral", "poeiras minerais", "asbesto", "amianto", "carvao mineral"), "Poeiras minerais",
     [("rx_torax_oit", True, 24, False), ("espirometria", True, 24, False)],
     "NR-7, Anexo III: radiografia de tórax padrão OIT e espirometria; a periodicidade depende do agente e do tempo de exposição (confira o quadro do Anexo III)."),
    (("benzeno",), "Benzeno", [("hemograma", True, 6, True), ("ttma", False, 6, False)],
     "Vigilância da saúde dos expostos ao benzeno: hemograma com plaquetas (semestral é o usual). Confirme com o médico responsável."),
    (("chumbo",), "Chumbo inorgânico", [("chumbo_sangue", True, 6, False), ("hemograma", True, 12, False)],
     "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("tolueno",), "Tolueno", [("ortocresol", False, 6, False)], "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("xileno",), "Xilenos", [("metil_hipuricos", False, 6, False)], "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("hexano",), "n-Hexano", [("hexanodiona", False, 6, False)], "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("mercurio",), "Mercúrio", [("mercurio_urina", True, 6, False)], "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("organofosforado", "carbamato", "agrotox", "praguicida", "defensivo"), "Organofosforados e carbamatos",
     [("colinesterase", True, 6, False)], "NR-7, Anexo I: indicador biológico (confira o quadro do Anexo I)."),
    (("altura", "nr-35", "nr35"), "Trabalho em altura",
     [("ecg", True, 12, False), ("glicemia", True, 12, False), ("acuidade_visual", True, 12, False), ("psicossocial", True, 12, False)],
     "NR-35: exame voltado às condições que possam causar mal súbito e queda, considerando os fatores psicossociais. Exames usuais, a critério do médico."),
    (("confinado", "nr-33", "nr33"), "Espaço confinado",
     [("ecg", True, 12, False), ("glicemia", True, 12, False), ("espirometria", True, 12, False), ("acuidade_visual", True, 12, False),
      ("psicossocial", True, 12, False)],
     "NR-33: exames específicos para a função, incluindo os fatores de risco psicossociais. Exames usuais, a critério do médico."),
    (("eletric", "nr-10", "nr10"), "Eletricidade",
     [("ecg", True, 12, False), ("acuidade_visual", True, 12, False), ("glicemia", True, 12, False)],
     "NR-10: aptidão registrada no ASO. Exames usuais, a critério do médico."),
    (("empilhadeira", "movimentacao", "ponte rolante", "guindaste", "nr-11", "nr11"), "Movimentação de cargas",
     [("acuidade_visual", True, 12, False), ("ecg", True, 12, False), ("psicossocial", True, 24, False)],
     "Prática usual para operadores (NR-11), a critério do médico."),
    (("motorista", "direcao", "condutor"), "Direção de veículos",
     [("acuidade_visual", True, 12, False), ("toxicologico", True, 0, True)],
     "CLT, art. 168, §6º: exame toxicológico do motorista profissional na admissão e no desligamento. Acuidade visual é prática usual."),
    (("alimento", "cozinha", "copa", "refeicao"), "Manipulação de alimentos",
     [("parasitologico", True, 12, False), ("coprocultura", True, 12, False)], "Prática usual para manipuladores de alimentos, a critério do médico."),
    (("biologico", "sangue", "material biologico", "perfurocortante", "saude"), "Agentes biológicos (serviços de saúde)",
     [("anti_hbs", True, 0, False), ("hemograma", True, 12, False)], "NR-32: vacinação e controle da imunização (anti-HBs). Demais a critério do médico."),
    (("radiac", "ionizante", "raio-x", "raios x"), "Radiações ionizantes", [("hemograma", True, 6, False)],
     "NR-7, Anexo V e normas da CNEN. Hemograma é o usual; confirme com o médico responsável."),
    (("psicossocial", "estresse", "assedio", "metas", "burnout"), "Fatores psicossociais", [("psicossocial", False, 24, False)],
     "NR-1 (Portaria MTE 1.419/2024): os fatores psicossociais entram no PGR. A avaliação individual fica a critério do médico."),
]


def sem_acento(s: str) -> str:
    return unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()


def sugerir_exames(agentes: list[str], aptidoes: list[str] | None = None) -> list[dict]:
    """Os exames sugeridos para uma função pelos agentes dos seus riscos (texto livre) e pelas aptidões que ela pede.
    Um exame sugerido por mais de um motivo fica com o menor intervalo e com todos os motivos."""
    textos = [sem_acento(a) for a in agentes if a] + [sem_acento(APTIDOES.get(k, k)) for k in (aptidoes or [])]
    por_exame: dict[str, dict] = {}
    for chaves, rotulo, exames, fonte in SUGESTOES:
        if not any(any(ch in t for ch in chaves) for t in textos):
            continue
        for ex, adm, meses, dem in exames:
            s = por_exame.get(ex)
            if not s:
                por_exame[ex] = {"exame": ex, "nome": EXAMES[ex][0], "admissional": adm, "periodico_meses": meses, "demissional": dem,
                                 "retorno": False, "mudanca": adm, "motivos": [rotulo], "fontes": [fonte]}
                continue
            s["admissional"] = s["admissional"] or adm
            s["mudanca"] = s["mudanca"] or adm
            s["demissional"] = s["demissional"] or dem
            if meses and (not s["periodico_meses"] or meses < s["periodico_meses"]):
                s["periodico_meses"] = meses
            if rotulo not in s["motivos"]:
                s["motivos"].append(rotulo)
                s["fontes"].append(fonte)
    return sorted(por_exame.values(), key=lambda s: EXAMES_ORDEM.index(s["exame"]))


def rotulos_da_funcao(agentes: list[str], aptidoes: list[str] | None = None) -> list[str]:
    """Os agentes e as atividades da função, sem dizer duas vezes a mesma coisa: "Eletricidade (NR-10)" nos riscos já diz
    a aptidão "Serviços em eletricidade (NR-10)"."""
    out = [a for a in agentes if a]
    ditos = [sem_acento(a) for a in out]
    for k in aptidoes or []:
        nome = APTIDOES.get(k, k)
        t = sem_acento(nome)
        nr = re.search(r"nr-?\s*(\d+)", t)
        if any(t.split(" (")[0] in d or (nr and re.search(rf"nr-?\s*{nr[1]}\b", d)) for d in ditos):
            continue
        out.append(nome)
    return out


def motivos_dos_exames(agentes: list[str], aptidoes: list[str] | None = None) -> dict[str, list[str]]:
    """{exame: os agentes e as atividades da função que costumam pedir este exame}, para o ASO e a ficha dizerem o porquê."""
    out: dict[str, list[str]] = {}
    for rotulo in rotulos_da_funcao(agentes, aptidoes):
        t = sem_acento(rotulo)
        for chaves, _, exames, _ in SUGESTOES:
            if any(ch in t for ch in chaves):
                for ex, *_r in exames:
                    if rotulo not in out.setdefault(ex, []):
                        out[ex].append(rotulo)
    return out


# ------------------------------------------------------------------ datas
def mais_meses(d: date, n: int) -> date:
    k = d.year * 12 + d.month - 1 + n
    y, m = divmod(k, 12)
    return date(y, m + 1, min(d.day, calendar.monthrange(y, m + 1)[1]))


def data(v) -> date | None:
    """Uma data de qualquer jeito que costuma vir: date, datetime, 'AAAA-MM-DD', 'DD/MM/AAAA', 'DD/MM/AA', 'DD-MM-AAAA'."""
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = str(v).strip()
    if m := re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?", s):
        y, mo, d = map(int, m.groups())
    elif m := re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})", s):
        d, mo, y = map(int, m.groups())
        if y < 100:
            y += 2000 if y <= (date.today().year % 100) + 1 else 1900
    else:
        return None
    try:
        return date(y, mo, d)
    except ValueError:
        return None


def idade(nascimento, em: date) -> int | None:
    n = data(nascimento)
    if not n:
        return None
    return em.year - n.year - ((em.month, em.day) < (n.month, n.day))


# ------------------------------------------------------------------ periodicidade (NR-7, item 7.5.8)
JANELA_DIAS = 30  # "vencendo": vence nos próximos 30 dias


def meses_clinico(expostos: bool, definido: int | None = None) -> int:
    """O intervalo do exame clínico periódico: o que o médico definiu para o empregado ou para a função, nunca maior
    que a regra da NR-7 (7.5.8: 12 meses para expostos a riscos que pedem controle médico, 24 para os demais); o médico
    só encurta."""
    teto = 12 if expostos else 24
    if definido and definido > 0:
        return min(int(definido), teto)
    return teto


def situacao_de(vence_em: date | None, hoje: date, janela: int = JANELA_DIAS) -> str:
    if vence_em is None:
        return "em_dia"
    if vence_em < hoje:
        return "vencido"
    if vence_em <= hoje + timedelta(days=janela):
        return "vencendo"
    return "em_dia"


SITUACOES = {"sem_aso": "Sem ASO", "vencido": "Vencido", "vencendo": "Vence em breve", "em_dia": "Em dia",
             "pendente": "Exame pendente", "desligado": "Desligado", "afastado": "Afastado"}


def proximos_exames(*, status: str, admissao, expostos: bool, meses_definidos: int | None, matriz: list[dict],
                    atendimentos: list[dict], exames_feitos: list[dict], afastamentos: list[dict], desligamento=None,
                    grau_risco: int | None = None, cargo_atual: int | None = None, hoje: date, janela: int = JANELA_DIAS) -> dict:
    """A situação de um empregado: o próximo exame clínico, cada exame complementar da matriz do PCMSO com o seu
    vencimento, e o que está pendente (admissional, retorno, mudança de riscos, demissional).

    atendimentos: os concluídos, [{tipo, data (do ASO), conclusao, cargo_id, proximo_meses}]
    exames_feitos: [{exame, data}] realizados (de qualquer atendimento)
    matriz: [{exame, nome, admissional, periodico_meses, retorno, mudanca, demissional}] da função atual
    afastamentos: [{inicio, fim, motivo}]"""
    concl = sorted([a for a in atendimentos if data(a.get("data"))], key=lambda a: data(a["data"]))
    clinicos = [a for a in concl if a["tipo"] != "demissional"]
    ultimo = concl[-1] if concl else None
    pend: list[dict] = []
    itens: list[dict] = []
    if status == "desligado":
        # dismissed: still pending while the demissional is due (NR-7, 7.5.11: up to 10 days after the end of the contract)
        dem = data(desligamento)
        if dem and hoje <= dem + timedelta(days=DEMISSIONAL_JANELA) and not any(a["tipo"] == "demissional" for a in concl):
            d = demissional(grau_risco, data(clinicos[-1]["data"]) if clinicos else None, dem)
            if not d["dispensavel"]:
                return {"situacao": "pendente", "proximo": d["prazo"], "itens": [], "ultimo_aso": _aso(ultimo),
                        "pendencias": [{"tipo": "demissional", "texto": d["texto"], "prazo": d["prazo"]}]}
        return {"situacao": "desligado", "proximo": None, "itens": [], "pendencias": [], "ultimo_aso": _aso(ultimo)}
    adm = data(admissao)
    # admissional: nenhum ASO ainda
    if not clinicos:
        prazo = adm or hoje
        pend.append({"tipo": "admissional", "texto": "Exame admissional antes de começar as atividades.", "prazo": prazo.isoformat()})
    # retorno: afastamento de 30 dias ou mais por doença ou acidente (NR-7, 7.5.9), sem exame de retorno depois dele
    for af in afastamentos:
        ini, fim = data(af.get("inicio")), data(af.get("fim"))
        if not ini or af.get("motivo") not in MOTIVOS_RETORNO:
            continue
        dias = ((fim or hoje) - ini).days + (1 if fim else 0)
        feito = any(a["tipo"] == "retorno" and data(a["data"]) >= ini for a in concl)
        if feito:
            continue
        if dias >= 30 and (fim is None or fim >= hoje - timedelta(days=60)):
            pend.append({"tipo": "retorno", "texto": f"Exame de retorno ao trabalho antes de reassumir (afastado {dias} dias).",
                         "prazo": (fim or hoje).isoformat()})
        elif fim is None and dias >= 15:
            pend.append({"tipo": "afastado", "texto": f"Afastado há {dias} dias: com 30 dias ou mais, o retorno pede exame.",
                         "prazo": (ini + timedelta(days=30)).isoformat()})
    # mudança de riscos: a função mudou depois do último ASO e os riscos podem ter mudado
    if clinicos and cargo_atual and clinicos[-1].get("cargo_id") and clinicos[-1]["cargo_id"] != cargo_atual:
        pend.append({"tipo": "mudanca", "texto": "A função mudou desde o último ASO: exame de mudança de riscos antes da mudança.",
                     "prazo": hoje.isoformat()})
    # demissional
    dem = data(desligamento)
    if dem and not any(a["tipo"] == "demissional" for a in concl):
        d = demissional(grau_risco, data(clinicos[-1]["data"]) if clinicos else None, dem)
        if not d["dispensavel"]:
            pend.append({"tipo": "demissional", "texto": d["texto"], "prazo": d["prazo"]})
    # o periódico clínico
    if clinicos:
        base = data(clinicos[-1]["data"])
        # the interval the physician set last (kept on the worker, and changed there later) comes before the one of the ASO
        meses = meses_clinico(expostos, meses_definidos or clinicos[-1].get("proximo_meses"))
        vence = mais_meses(base, meses)
        itens.append({"exame": "clinico", "nome": "Exame clínico periódico", "ultimo": base.isoformat(), "vence_em": vence.isoformat(),
                      "meses": meses, "situacao": situacao_de(vence, hoje, janela)})
        # os complementares com periodicidade na matriz
        for m in matriz:
            meses_m = int(m.get("periodico_meses") or 0)
            if meses_m <= 0:
                continue
            feitos = sorted(d for e in exames_feitos if e["exame"] == m["exame"] and (d := data(e.get("data"))))
            if feitos:
                vence_m = mais_meses(feitos[-1], meses_m)
            elif m.get("admissional"):
                vence_m = base  # pedido na admissão e nunca feito: já devia ter sido
            else:  # só no periódico (um indicador biológico a cada 6 meses): o primeiro vence um período depois do início
                vence_m = mais_meses(data(admissao) or data(clinicos[0]["data"]), meses_m)
            itens.append({"exame": m["exame"], "nome": m.get("nome") or EXAMES.get(m["exame"], (m["exame"],))[0],
                          "ultimo": feitos[-1].isoformat() if feitos else None, "vence_em": vence_m.isoformat(), "meses": meses_m,
                          "situacao": situacao_de(vence_m, hoje, janela)})
    vencs = [data(i["vence_em"]) for i in itens]
    proximo = min(vencs) if vencs else None
    if status == "afastado":
        situacao = "afastado"
    elif not clinicos:
        situacao = "sem_aso"
    elif any(i["situacao"] == "vencido" for i in itens):
        situacao = "vencido"
    elif any(p["tipo"] in ("retorno", "mudanca", "demissional") for p in pend):
        situacao = "pendente"
    elif any(i["situacao"] == "vencendo" for i in itens):
        situacao = "vencendo"
    else:
        situacao = "em_dia"
    return {"situacao": situacao, "proximo": proximo.isoformat() if proximo else None, "itens": itens, "pendencias": pend,
            "ultimo_aso": _aso(ultimo)}


def _aso(a: dict | None) -> dict | None:
    return {"data": a["data"], "tipo": a["tipo"], "conclusao": a.get("conclusao")} if a else None


MOTIVOS_AFASTAMENTO = {"doenca": "Doença", "acidente_trabalho": "Acidente de trabalho", "doenca_ocupacional": "Doença ocupacional",
                       "acidente": "Acidente fora do trabalho", "maternidade": "Licença-maternidade", "outro": "Outro motivo"}
MOTIVOS_RETORNO = ("doenca", "acidente_trabalho", "doenca_ocupacional", "acidente")


DEMISSIONAL_JANELA = 40  # days after the dismissal a pending demissional is still shown (the 10 of the NR and a month to catch up)


def demissional(grau_risco: int | None, ultimo_clinico: date | None, desligamento: date) -> dict:
    """NR-7, 7.5.11: o demissional em até 10 dias do fim do contrato, dispensável se o último exame clínico ocupacional
    foi há menos de 135 dias (graus 1 e 2) ou de 90 dias (graus 3 e 4). Sem o grau, vale o prazo mais curto."""
    limite = 135 if grau_risco in (1, 2) else 90
    prazo = (desligamento + timedelta(days=10)).isoformat()
    if ultimo_clinico is None:
        return {"dispensavel": False, "limite": limite, "prazo": prazo, "texto": "Exame demissional em até 10 dias do fim do contrato."}
    dias = (desligamento - ultimo_clinico).days
    if 0 <= dias < limite:
        return {"dispensavel": True, "limite": limite, "prazo": prazo, "dias": dias,
                "texto": f"O demissional pode ser dispensado: o último exame clínico foi há {dias} dias (menos de {limite})."}
    return {"dispensavel": False, "limite": limite, "prazo": prazo, "dias": dias,
            "texto": f"Exame demissional em até 10 dias do fim do contrato (o último exame foi há {dias} dias)."}


# ------------------------------------------------------------------ audiometria (NR-7, Anexo II)
FREQ_AEREA = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000]  # 250 Hz é opcional; as demais são as do Anexo II
FREQ_OBRIGATORIAS = [500, 1000, 2000, 3000, 4000, 6000, 8000]
FREQ_OSSEA = [500, 1000, 2000, 3000, 4000]
ALTAS = (3000, 4000, 6000)
BAIXAS = (500, 1000, 2000)
CLASSES_AUDIO = {
    "aceitavel": "Limiares dentro dos limites aceitáveis",
    "sugestivo": "Sugestivo de perda auditiva induzida por níveis de pressão sonora elevados (PAINPSE)",
    "nao_sugestivo": "Alterado, não sugestivo de PAINPSE",
    "incompleto": "Faltam limiares para classificar",
}
EVOLUCAO_AUDIO = {
    "referencia": "Exame de referência",
    "estavel": "Sem mudança significativa em relação à referência",
    "desencadeamento": "Indicativo de desencadeamento de PAINPSE",
    "agravamento": "Indicativo de agravamento de PAINPSE",
    "piora": "Piora em relação à referência (avaliar a causa)",
}


def _limiares(orelha: dict | None) -> dict[int, float]:
    """{freq: dB} só com os números válidos; aceita chaves em texto (vindas do JSON)."""
    out = {}
    for k, v in (orelha or {}).items():
        try:
            f, n = int(k), float(v)
        except (TypeError, ValueError):
            continue
        if f in FREQ_AEREA and -10 <= n <= 130:
            out[f] = n
    return out


def classificar_orelha(aerea: dict | None) -> str:
    """Anexo II: aceitável (todos os limiares ≤ 25 dB), sugestivo de PAINPSE (3, 4 e/ou 6 kHz acima de 25 e piores
    que as outras frequências testadas) ou alterado não sugestivo."""
    t = _limiares(aerea)
    if any(f not in t for f in FREQ_OBRIGATORIAS):
        return "incompleto"
    if all(v <= 25 for v in t.values()):
        return "aceitavel"
    altas = [t[f] for f in ALTAS]
    outras = [v for f, v in t.items() if f not in ALTAS]
    if max(altas) > 25 and max(altas) > max(outras):
        return "sugestivo"
    return "nao_sugestivo"


def _media(t: dict[int, float], freqs) -> float:
    return sum(t[f] for f in freqs) / len(freqs)


def comparar_orelha(referencia: dict | None, sequencial: dict | None) -> dict:
    """A evolução de uma orelha entre o exame de referência e o sequencial, pelos critérios do Anexo II:
    desencadeamento (os dois exames com todos os limiares ≤ 25): média de 3, 4 e 6 kHz piora 10 dB ou mais, ou uma
    dessas frequências piora 15 dB ou mais; agravamento (referência já sugestiva de PAINPSE): média de 0,5, 1 e 2 kHz
    ou de 3, 4 e 6 kHz piora 10 dB ou mais, ou uma frequência isolada piora 15 dB ou mais."""
    r, s = _limiares(referencia), _limiares(sequencial)
    if any(f not in r or f not in s for f in FREQ_OBRIGATORIAS):
        return {"evolucao": None, "motivos": ["Faltam limiares para comparar."]}
    cr, cs = classificar_orelha(referencia), classificar_orelha(sequencial)
    dif = {f: s[f] - r[f] for f in FREQ_OBRIGATORIAS}
    d_altas = _media(s, ALTAS) - _media(r, ALTAS)
    d_baixas = _media(s, BAIXAS) - _media(r, BAIXAS)
    motivos = []
    if cr == "aceitavel":
        # 5.3 e 5.3.1: a referência com todos os limiares até 25 dB; o sequencial pode ou não passar de 25
        if d_altas >= 10:
            motivos.append(f"A média de 3, 4 e 6 kHz piorou {d_altas:.1f} dB (10 ou mais).")
        piores = [f for f in ALTAS if dif[f] >= 15]
        if piores:
            motivos.append("Piora de 15 dB ou mais em " + ", ".join(_khz(f) for f in piores) + ".")
        if motivos:
            if cs == "sugestivo":
                motivos.append("O exame sequencial passou a ser sugestivo de PAINPSE.")
            return {"evolucao": "desencadeamento", "motivos": motivos}
        if cs != "aceitavel":
            return {"evolucao": "piora", "motivos": ["O exame saiu dos limites aceitáveis sem chegar aos critérios de desencadeamento: avaliar."]}
        return {"evolucao": "estavel", "motivos": []}
    if cr == "sugestivo":
        if d_baixas >= 10:
            motivos.append(f"A média de 0,5, 1 e 2 kHz piorou {d_baixas:.1f} dB (10 ou mais).")
        if d_altas >= 10:
            motivos.append(f"A média de 3, 4 e 6 kHz piorou {d_altas:.1f} dB (10 ou mais).")
        piores = [f for f in FREQ_OBRIGATORIAS if dif[f] >= 15]
        if piores:
            motivos.append("Piora de 15 dB ou mais em " + ", ".join(_khz(f) for f in piores) + ".")
        return {"evolucao": "agravamento" if motivos else "estavel", "motivos": motivos}
    # referência alterada sem padrão de PAINPSE: o Anexo II não traz critério; uma piora de 15 dB é apontada
    piores = [f for f in FREQ_OBRIGATORIAS if dif[f] >= 15]
    if piores:
        return {"evolucao": "piora", "motivos": ["Piora de 15 dB ou mais em " + ", ".join(_khz(f) for f in piores) + "."]}
    return {"evolucao": "estavel", "motivos": []}


def _khz(f: int) -> str:
    return f"{f / 1000:g} kHz".replace(".", ",")


def referencias(exames: list[dict]) -> list[int | None]:
    """Para cada audiometria (em ordem de data, com os `valores`), o índice do exame de referência com que ela se compara
    (None: ela mesma é a referência inicial). Anexo II, 5.5: a referência fica até um sequencial mostrar desencadeamento
    ou agravamento; esse sequencial passa a ser a nova referência."""
    out: list[int | None] = []
    ref = None
    for i, x in enumerate(exames):
        if ref is None:
            out.append(None)
            ref = i
            continue
        out.append(ref)
        v, r = x.get("valores") or {}, exames[ref].get("valores") or {}
        evols = {comparar_orelha((r.get(l) or {}).get("aerea"), (v.get(l) or {}).get("aerea"))["evolucao"] for l in ("od", "oe")}
        if evols & {"desencadeamento", "agravamento"}:
            ref = i
    return out


def laudo_audiometria(valores: dict, referencia: dict | None = None) -> dict:
    """O laudo de uma audiometria: a classe de cada orelha, a evolução em relação ao exame de referência (quando há),
    o resultado para o eSocial (indResult: 1 normal, 2 alterado, 3 estável, 4 agravamento; ordExame: 1 inicial,
    2 sequencial) e as médias. `valores`: {od: {aerea: {500: 15, ...}, ossea: {...}}, oe: {...}, repouso_horas, ...}."""
    out: dict = {"orelhas": {}, "avisos": []}
    for lado in ("od", "oe"):
        aerea = (valores.get(lado) or {}).get("aerea") or {}
        t = _limiares(aerea)
        cls = classificar_orelha(aerea)
        o = {"classe": cls, "classe_nome": CLASSES_AUDIO[cls]}
        if all(f in t for f in BAIXAS):
            o["media_baixas"] = round(_media(t, BAIXAS), 1)
        if all(f in t for f in ALTAS):
            o["media_altas"] = round(_media(t, ALTAS), 1)
        if referencia:
            comp = comparar_orelha((referencia.get(lado) or {}).get("aerea"), aerea)
            o["evolucao"] = comp["evolucao"]
            o["evolucao_nome"] = EVOLUCAO_AUDIO.get(comp["evolucao"] or "", "")
            o["motivos"] = comp["motivos"]
        if cls != "aceitavel" and cls != "incompleto":
            ossea = _limiares((valores.get(lado) or {}).get("ossea"))
            if not ossea:
                out["avisos"].append(f"{'Orelha direita' if lado == 'od' else 'Orelha esquerda'}: com limiares acima de 25 dB, "
                                     "o Anexo II pede a via óssea (500 a 4.000 Hz).")
        out["orelhas"][lado] = o
    rep = valores.get("repouso_horas")
    try:
        if rep not in (None, "") and float(rep) < 14:
            out["avisos"].append("O repouso auditivo foi menor que 14 horas (Anexo II): o exame pode não refletir o limiar real.")
    except (TypeError, ValueError):
        pass
    classes = [o["classe"] for o in out["orelhas"].values()]
    evols = [o.get("evolucao") for o in out["orelhas"].values()]
    out["ord_exame"] = 2 if referencia else 1
    if "incompleto" in classes:
        out["resultado"], out["ind_result"] = "", None
    elif not referencia:
        normal = all(c == "aceitavel" for c in classes)
        out["resultado"], out["ind_result"] = ("normal", 1) if normal else ("alterado", 2)
    elif "agravamento" in evols:
        out["resultado"], out["ind_result"] = "alterado", 4
    elif "desencadeamento" in evols or "piora" in evols:
        out["resultado"], out["ind_result"] = "alterado", 2
    elif all(c == "aceitavel" for c in classes):
        out["resultado"], out["ind_result"] = "normal", 1
    else:
        out["resultado"], out["ind_result"] = "alterado", 3  # alterado e estável
    partes = []
    for lado, nome in (("od", "Orelha direita"), ("oe", "Orelha esquerda")):
        o = out["orelhas"][lado]
        frase = f"{nome}: {_minuscula(o['classe_nome'])}"
        if o.get("evolucao") and o["evolucao"] != "estavel":
            frase += f"; {_minuscula(o['evolucao_nome'])}"
        partes.append(frase + ".")
    out["texto"] = " ".join(partes)
    return out


def _minuscula(t: str) -> str:
    """The first letter in lower case, the acronyms (PAINPSE) as they are."""
    return t[:1].lower() + t[1:]


# ------------------------------------------------------------------ riscos psicossociais (NR-1): a pesquisa anônima
# Os fatores de risco psicossociais relacionados ao trabalho que o guia do MTE descreve para o GRO/PGR, cada um com a
# severidade que o Navid sugere na matriz (a equipe de SST ajusta no inventário). chave: (nome, severidade 1 a 5)
FATORES_PSICOSSOCIAIS: dict[str, tuple[str, int]] = {
    "sobrecarga": ("Excesso de demandas no trabalho (sobrecarga)", 3),
    "subcarga": ("Baixa demanda no trabalho (subcarga)", 3),
    "controle": ("Baixo controle no trabalho/falta de autonomia", 3),
    "suporte": ("Falta de suporte/apoio no trabalho", 3),
    "relacionamentos": ("Maus relacionamentos no local de trabalho", 3),
    "assedio": ("Assédio de qualquer natureza no trabalho", 4),
    "papel": ("Baixa clareza de papel/função", 3),
    "reconhecimento": ("Baixas recompensas e reconhecimento", 3),
    "justica": ("Baixa justiça organizacional", 3),
    "mudancas": ("Má gestão de mudanças organizacionais", 3),
    "violencia": ("Eventos violentos ou traumáticos", 4),
    "comunicacao": ("Trabalho em condições de difícil comunicação", 3),
    "isolamento": ("Trabalho remoto e isolado", 3),
}
# as afirmações da pesquisa (quanto mais frequente, maior o risco), escritas pelo Navid para quem não é da área
ITENS_PSICOSSOCIAIS: list[tuple[str, str, str]] = [
    ("s1", "sobrecarga", "Tenho mais trabalho do que consigo fazer no meu horário."),
    ("s2", "sobrecarga", "Preciso trabalhar em ritmo muito acelerado ou com prazos apertados."),
    ("b1", "subcarga", "Passo boa parte do dia sem tarefas, ou com tarefas que não usam o que eu sei fazer."),
    ("c1", "controle", "Não posso decidir como fazer o meu trabalho nem a ordem das tarefas."),
    ("c2", "controle", "Mudam o meu trabalho sem me ouvir."),
    ("a1", "suporte", "Quando preciso, não consigo ajuda ou orientação da minha chefia."),
    ("a2", "suporte", "Quando preciso, não consigo ajuda dos colegas."),
    ("r1", "relacionamentos", "Há brigas, grosserias ou clima tenso entre as pessoas no meu trabalho."),
    ("h1", "assedio", "Sou humilhado(a), ameaçado(a), xingado(a) ou exposto(a) ao ridículo no trabalho."),
    ("h2", "assedio", "Recebo comentários, convites ou contato de cunho sexual que não quero, no trabalho."),
    ("p1", "papel", "Não sei bem o que esperam de mim no trabalho."),
    ("p2", "papel", "Recebo ordens ou pedidos que se contradizem."),
    ("q1", "reconhecimento", "O meu esforço e o meu trabalho não são reconhecidos."),
    ("j1", "justica", "As decisões sobre escalas, folgas, promoções ou punições não são justas nem explicadas."),
    ("m1", "mudancas", "Mudanças no trabalho acontecem sem explicação ou sem preparo da equipe."),
    ("v1", "violencia", "No trabalho, passo por agressões, assaltos, ameaças do público ou situações traumáticas."),
    ("o1", "comunicacao", "As informações de que preciso para trabalhar não chegam, ou chegam tarde ou confusas."),
    ("i1", "isolamento", "Trabalho sozinho(a) ou isolado(a), sem contato com colegas ou com a chefia, a maior parte do tempo."),
]
ESCALA_PSICOSSOCIAL = ["Nunca", "Raramente", "Às vezes", "Muitas vezes", "Sempre"]  # 0 a 4
# os agravos que o guia do MTE liga a cada fator (o que vai em "possíveis lesões ou agravos" no inventário do PGR)
AGRAVOS_PSICOSSOCIAIS = {"sobrecarga": "Transtornos mentais; distúrbios osteomusculares (DORT)", "controle": "Transtornos mentais; DORT",
                         "mudancas": "Transtornos mentais; DORT", "isolamento": "Transtornos mentais; fadiga"}
MINIMO_PSICOSSOCIAL = 5  # respostas que um grupo precisa para o resultado aparecer (anonimato)


def probabilidade_psicossocial(pontos: float) -> int:
    """A probabilidade (1 a 5) da matriz do PGR pela pontuação do fator (0 a 100: quanto maior, mais exposição)."""
    return 1 if pontos < 20 else 2 if pontos < 40 else 3 if pontos < 60 else 4 if pontos < 80 else 5


def resultado_psicossocial(respostas: list[dict]) -> dict:
    """{fator: {pontos 0-100, probabilidade, severidade, nivel, n}} das respostas ({item: 0..4})."""
    por_item = {i: f for i, f, _ in ITENS_PSICOSSOCIAIS}
    soma: dict[str, list[float]] = {}
    for r in respostas:
        por_fator: dict[str, list[int]] = {}
        for item, v in r.items():
            if item in por_item and isinstance(v, int) and 0 <= v <= 4:
                por_fator.setdefault(por_item[item], []).append(v)
        for f, vs in por_fator.items():
            soma.setdefault(f, []).append(sum(vs) / len(vs))
    out = {}
    for f, (nome, sev) in FATORES_PSICOSSOCIAIS.items():
        vs = soma.get(f) or []
        if not vs:
            continue
        pontos = round(100 * (sum(vs) / len(vs)) / 4, 1)
        prob = probabilidade_psicossocial(pontos)
        out[f] = {"nome": nome, "pontos": pontos, "probabilidade": prob, "severidade": sev, "nivel": nivel_risco(prob, sev), "n": len(vs)}
    return out


# ------------------------------------------------------------------ documentos de SST
# chave: (nome, meses de validade usual ou None quando não há prazo fixo, quem costuma fazer, observação)
DOCUMENTOS_SST: dict[str, tuple[str, int | None, str, str]] = {
    "pgr": ("PGR: Programa de Gerenciamento de Riscos (NR-1)", 24, "engenharia",
            "Revisão a cada 2 anos (3 com sistema de gestão certificado) e sempre que mudar o processo, houver acidente ou a medição pedir."),
    "pcmso": ("PCMSO: Programa de Controle Médico de Saúde Ocupacional (NR-7)", 12, "medico",
              "Planejamento anual com o relatório analítico; atualizar quando o PGR mudar."),
    "ltcat": ("LTCAT: Laudo Técnico das Condições Ambientais do Trabalho", None, "engenharia",
              "Base do PPP e do S-2240; atualizar quando as condições mudarem."),
    "insalubridade": ("Laudo de insalubridade (NR-15)", None, "engenharia", ""),
    "periculosidade": ("Laudo de periculosidade (NR-16)", None, "engenharia", ""),
    "aet": ("AET: Análise Ergonômica do Trabalho (NR-17)", None, "engenharia", ""),
    "aep": ("AEP: Avaliação Ergonômica Preliminar (NR-17)", None, "engenharia", ""),
    "psicossocial_org": ("Avaliação dos fatores de risco psicossociais (NR-1)", 24, "psicologo",
                         "Entra no inventário de riscos do PGR."),
    "treinamento_nr35": ("Treinamento de trabalho em altura (NR-35)", 24, "engenharia", "Periódico a cada 2 anos."),
    "treinamento_nr33": ("Capacitação em espaço confinado (NR-33)", 12, "engenharia", "Periódica anual."),
    "treinamento_nr10": ("Treinamento de segurança em eletricidade (NR-10)", 24, "engenharia", "Reciclagem a cada 2 anos."),
    "cipa": ("CIPA: eleição e treinamento (NR-5)", 12, "engenharia", "Mandato de 1 ano."),
    "ppp": ("PPP: Perfil Profissiográfico Previdenciário (eletrônico, pelo eSocial)", None, "engenharia", ""),
    "laudo_pcd": ("Laudo caracterizador de deficiência", None, "medico", ""),
    "outro": ("Outro documento", None, "", ""),
}
STATUS_DOC = {"elaboracao": "Em elaboração", "vigente": "Vigente", "vencido": "Vencido", "substituido": "Substituído"}


def validade_doc(tipo: str, emitido) -> str | None:
    meses = DOCUMENTOS_SST.get(tipo, (None, None))[1]
    d = data(emitido)
    return mais_meses(d, meses).isoformat() if d and meses else None


# ------------------------------------------------------------------ eSocial (eventos de SST)
ESOCIAL_EVENTOS = {
    "S-2210": "Comunicação de Acidente de Trabalho (CAT)",
    "S-2220": "Monitoramento da Saúde do Trabalhador (ASO)",
    "S-2240": "Condições Ambientais do Trabalho: agentes nocivos",
}
ESOCIAL_VERSAO = "v_S_01_03_00"  # o leiaute S-1.3; muda aqui quando a Receita publicar outro
AUSENCIA_AGENTE = "09.01.001"     # Tabela 24: ausência de agente nocivo ou de atividades previstas no Anexo IV do Decreto 3.048/1999


def dia_15_seguinte(d) -> date:
    d = data(d)
    return date(d.year + (d.month == 12), d.month % 12 + 1, 15)


def _feriado(d: date) -> bool:
    from .tributos import feriados  # the national holidays (fixed, Carnaval, Good Friday, Corpus Christi)
    return d in feriados(d.year)


def proximo_dia_util(d: date) -> date:
    d = d + timedelta(days=1)
    while d.weekday() >= 5 or _feriado(d):
        d += timedelta(days=1)
    return d


def dia_util(d: date) -> date:
    """O próprio dia, ou o primeiro dia útil depois dele (fins de semana e feriados nacionais)."""
    while d.weekday() >= 5 or _feriado(d):
        d += timedelta(days=1)
    return d


def cnae_fmt(v) -> str:
    """"2511000" como o IBGE escreve: "2511-0/00"."""
    d = _so_digitos(v)
    return f"{d[:4]}-{d[4]}/{d[5:7]}" if len(d) == 7 else str(v or "")


def telefone_fmt(v) -> str:
    """"19988887777" como se lê: "(19) 98888-7777"."""
    d = _so_digitos(v)
    if d.startswith("55") and len(d) in (12, 13):
        d = d[2:]
    if len(d) == 11:
        return f"({d[:2]}) {d[2:7]}-{d[7:]}"
    if len(d) == 10:
        return f"({d[:2]}) {d[2:6]}-{d[6:]}"
    return str(v or "")


def crm_numero(v) -> str:
    """Só os números do CRM ("CRM-SP 123.456" vira "123456"), como o eSocial pede em nrCRM."""
    return _so_digitos(v)


def crm_uf(v, padrao: str = "") -> str:
    """A UF escrita junto do CRM ("CRM-SP 123456", "123456/SP"), senão a dada."""
    m = re.search(r"\b([A-Za-z]{2})\b", re.sub(r"(?i)\bcrm\b", " ", str(v or "")))
    return (m.group(1) if m else padrao or "").upper()[:2]


def prazo_esocial(evento: str, quando, obito: bool = False, admissao=None) -> date:
    """S-2220: até o dia 15 do mês seguinte ao do ASO (no admissional, ao da admissão, quando ela vem depois).
    S-2240: até o dia 15 do mês seguinte ao início da condição (admissão ou mudança). S-2210: até o primeiro dia útil
    seguinte ao acidente; no óbito, de imediato. Um prazo que cai em fim de semana passa para o dia útil seguinte."""
    d = data(quando)
    if evento == "S-2210":
        return d if obito else proximo_dia_util(d)
    adm = data(admissao)
    if evento == "S-2220" and adm and adm > d:
        d = adm
    return dia_util(dia_15_seguinte(d))


def _so_digitos(v) -> str:
    return re.sub(r"\D", "", str(v or ""))


def xml_s2220(dados: dict, sequencial: int = 1, agora: datetime | None = None) -> str:
    """O rascunho do S-2220 (evtMonit) de um ASO, no leiaute S-1.3, SEM assinatura: para conferir e transmitir pelo
    software do eSocial da empresa ou da clínica (que assina com o certificado digital da empresa ou com a procuração
    eletrônica do perfil SST). O indResult (o resultado de cada exame) só vai com a autorização do trabalhador, pelo
    sigilo médico. `dados`: {tp_insc, inscricao, cpf, matricula, cod_categ, tipo, data_aso, conclusao, autoriza_resultado,
    exames: [{data, codigo, obs, ord, ind}], medico: {nome, crm, uf}, responsavel: {nome, crm, uf, cpf}}"""
    agora = agora or datetime.now()
    tp = int(dados.get("tp_insc") or 1)
    insc = so_cnpj(dados.get("inscricao")) if tp == 1 else _so_digitos(dados.get("inscricao"))
    raiz = insc[:8] if tp == 1 else insc
    ident = f"ID{tp}{raiz.ljust(14, '0')[:14]}{agora:%Y%m%d%H%M%S}{sequencial:05d}"
    x = lambda tag, v: f"<{tag}>{escape(str(v))}</{tag}>" if v not in (None, "") else ""
    # an employee is identified by the matrícula of the S-2200; codCateg is only for workers without a bond (TSVE)
    vinc = x("cpfTrab", _so_digitos(dados.get("cpf"))) + (x("matricula", dados.get("matricula")) if dados.get("matricula")
                                                          else x("codCateg", dados.get("cod_categ")) if dados.get("cod_categ")
                                                          else "<matricula></matricula>")
    exames = ""
    clinico = {"data": dados.get("data_aso"), "codigo": TABELA27.get("clinico", "0295"), "obs": "", "ord": None, "ind": None}
    for e in [clinico] + list(dados.get("exames") or []):
        exames += ("<exame>" + x("dtExm", e.get("data")) + x("procRealizado", e.get("codigo")) + x("obsProc", (e.get("obs") or "")[:999])
                   + x("ordExame", e.get("ord")) + (x("indResult", e.get("ind")) if dados.get("autoriza_resultado") else "") + "</exame>")
    med = dados.get("medico") or {}
    resp = dados.get("responsavel") or {}
    tipo = TIPOS_EXAME.get(dados.get("tipo") or "", ("", 1))[1]
    return (f'<?xml version="1.0" encoding="UTF-8"?>\n<eSocial xmlns="http://www.esocial.gov.br/schema/evt/evtMonit/{ESOCIAL_VERSAO}">'
            f'<evtMonit Id="{ident}">'
            "<ideEvento>" + (f"<indRetif>2</indRetif>{x('nrRecibo', dados['retificar_recibo'])}" if dados.get("retificar_recibo") else "<indRetif>1</indRetif>")
            + "<tpAmb>" + str(dados.get("tp_amb") or 1) + "</tpAmb><procEmi>1</procEmi>"
            "<verProc>NavidMT-1.0</verProc></ideEvento>"
            f"<ideEmpregador><tpInsc>{tp}</tpInsc><nrInsc>{raiz}</nrInsc></ideEmpregador>"
            f"<ideVinculo>{vinc}</ideVinculo>"
            f"<exMedOcup><tpExameOcup>{tipo}</tpExameOcup><aso>" + x("dtAso", dados.get("data_aso"))
            + x("resAso", 1 if dados.get("conclusao") == "apto" else 2) + exames
            + "<medico>" + x("nmMed", med.get("nome")) + x("nrCRM", crm_numero(med.get("crm"))) + x("ufCRM", (med.get("uf") or "").upper()) + "</medico>"
            "</aso>" + ("<respMonit>" + x("cpfResp", _so_digitos(resp.get("cpf"))) + x("nmResp", resp.get("nome")) + x("nrCRM", crm_numero(resp.get("crm")))
                        + x("ufCRM", (resp.get("uf") or "").upper()) + "</respMonit>" if resp.get("nome") else "")
            + "</exMedOcup></evtMonit></eSocial>\n")


# ------------------------------------------------------------------ documentos de identificação
def cpf_valido(cpf: str) -> bool:
    d = _so_digitos(cpf)
    if len(d) != 11 or d == d[0] * 11:
        return False
    for n in (9, 10):
        s = sum(int(d[i]) * (n + 1 - i) for i in range(n))
        if (s * 10 % 11) % 10 != int(d[n]):
            return False
    return True


def so_cnpj(v) -> str:
    """O CNPJ só com letras e números, em maiúsculas: o numérico de sempre ou o alfanumérico (12 letras ou números e
    2 dígitos verificadores, emitido a partir de 2026)."""
    return re.sub(r"[^A-Za-z0-9]", "", str(v or "")).upper()


def cnpj_valido(cnpj: str) -> bool:
    d = so_cnpj(cnpj)
    if not re.fullmatch(r"[A-Z0-9]{12}\d{2}", d) or d == d[0] * 14:
        return False

    def dv(base: str, pesos: list[int]) -> int:
        r = sum((ord(x) - 48) * p for x, p in zip(base, pesos)) % 11
        return 0 if r < 2 else 11 - r
    p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    return dv(d[:12], p1) == int(d[12]) and dv(d[:13], [6] + p1) == int(d[13])


def cpf_fmt(v) -> str:
    d = _so_digitos(v)
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}" if len(d) == 11 else str(v or "")


def cnpj_fmt(v) -> str:
    d = so_cnpj(v)
    if len(d) == 14:
        return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"
    return cpf_fmt(d) if len(d) == 11 and d.isdigit() else str(v or "")


# o grau de risco pela divisão do CNAE (os dois primeiros dígitos), o mais comum em cada uma (NR-4, Anexo I). Só uma
# sugestão para a tela: o grau certo é o da subclasse no quadro da NR-4.
GRAU_POR_DIVISAO = {
    **{d: 3 for d in ("01", "02", "03")}, **{d: 4 for d in ("05", "06", "07", "08", "09")},
    **{d: 3 for d in ("10", "11", "12", "13", "14", "15", "16", "17", "18", "20", "21", "22", "25", "26", "27", "28", "29", "30", "31", "32", "33")},
    **{d: 4 for d in ("19", "23", "24")},
    **{d: 3 for d in ("35", "36", "37", "38", "39")}, **{d: 4 for d in ("41", "42", "43")},
    **{d: 2 for d in ("45", "46", "47")}, **{d: 3 for d in ("49", "50", "51", "52", "53")}, **{d: 2 for d in ("55", "56")},
    **{d: 1 for d in ("58", "59", "60", "61", "62", "63", "64", "65", "66", "68", "69", "70", "71", "72", "73", "74", "75", "77",
                      "78", "79", "80", "82", "84", "85", "90", "91", "93", "94", "95", "96", "97", "99")},
    "81": 3, "86": 3, "87": 3, "88": 2,
}


def grau_sugerido(cnae: str) -> int | None:
    d = _so_digitos(cnae)
    return GRAU_POR_DIVISAO.get(d[:2]) if len(d) >= 2 else None
