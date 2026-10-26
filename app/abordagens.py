"""The approaches a consultório can work with, and what each one changes in the platform.

The psychologist picks one or more when creating the consultório (and can change them in
Configurações). Every patient is seen in one of them; that patient's approach decides:

- notas: the headings offered to start a prontuário entry (and in the session room)
- formulacao: the fields of the case formulation on the patient's page
- tarefas: the ready-made tasks to send between sessions (`registro` links a task to a form)
- registros: the forms the patient fills in on their phone (thought record, dream diary...)
- roteiro: the checklist beside the session room (empty: no fixed structure)
- anamnese: the extra questions in the patient's first form
- recursos: what is switched on for that patient (monthly questionnaire, mood diary, tasks,
  follow-up after 21 days, the "time to close" warning in the room and the check-in before the
  session)
- medidas: suggested questions of the patient's own, answered on the phone once a day

Everything here is a starting point: the psychologist writes over any template, sends any task,
and can still send a questionnaire to anyone. Nothing here is a clinical rule."""

from . import wiki

REGISTROS = {
    "rpd": {
        "nome": "Registro de pensamentos",
        "intro": "Quando sentir uma emoção forte, anote o que aconteceu. Não precisa ser bonito.",
        "campos": [
            ("situacao", "O que estava acontecendo?", "texto"),
            ("pensamento", "O que passou pela sua cabeça?", "texto"),
            ("emocao", "O que sentiu?", "linha"),
            ("intensidade", "Quão forte, de 0 a 10?", "0a10"),
            ("fez", "O que você fez?", "texto"),
            ("alternativa", "Existe outra forma de ver a situação?", "texto"),
        ],
    },
    "abc": {
        "nome": "Registro ABC",
        "intro": "Anote cada vez que o comportamento combinado acontecer, o mais perto possível da hora.",
        "campos": [
            ("antes", "O que aconteceu antes?", "texto"),
            ("comportamento", "O que você fez?", "texto"),
            ("depois", "O que aconteceu depois?", "texto"),
            ("vezes", "Quantas vezes aconteceu hoje?", "linha"),
        ],
    },
    "sonho": {
        "nome": "Diário de sonhos",
        "intro": "Ao acordar, escreva o que lembrar, mesmo em pedaços. Os detalhes somem rápido.",
        "campos": [
            ("sonho", "O sonho", "texto"),
            ("sentimento", "Como você se sentiu ao acordar?", "linha"),
            ("associacoes", "O que vem à cabeça quando pensa nele?", "texto"),
        ],
    },
    "imagens": {
        "nome": "Imagens e símbolos",
        "intro": "Uma imagem que apareceu, num sonho, num desenho ou durante o dia. Escreva ou descreva o desenho.",
        "campos": [
            ("imagem", "A imagem", "texto"),
            ("dialogo", "O que surgiu quando você ficou com ela?", "texto"),
        ],
    },
    "awareness": {
        "nome": "Diário de awareness",
        "intro": "Pare um minuto e observe como você está agora.",
        "campos": [
            ("corpo", "O que você percebe no corpo?", "texto"),
            ("sente", "O que sente?", "linha"),
            ("precisa", "Do que você precisa neste momento?", "texto"),
        ],
    },
    "valores": {
        "nome": "Escolhas e valores",
        "intro": "Para os momentos difíceis da semana: o que te puxou e o que você escolheu fazer.",
        "campos": [
            ("situacao", "A situação", "texto"),
            ("fisgou", "O pensamento ou sentimento que te fisgou", "texto"),
            ("valor", "O que importa para você nessa situação?", "linha"),
            ("escolha", "O que você escolheu fazer?", "texto"),
        ],
    },
    "frequencia": {
        "nome": "Registro de frequência",
        "intro": "No fim do dia, conte quantas vezes o comportamento combinado aconteceu. É a contagem que mostra a mudança.",
        "campos": [
            ("vezes", "Quantas vezes aconteceu hoje?", "linha"),
            ("duracao", "Quanto tempo durou, mais ou menos?", "linha"),
            ("quando", "Em que momentos ou situações?", "texto"),
        ],
    },
    "familia": {
        "nome": "Observar um padrão",
        "intro": "Quando a situação combinada se repetir em casa, observe como cada um participa.",
        "campos": [
            ("situacao", "O que aconteceu?", "texto"),
            ("quem", "Quem fez o quê, e como cada um reagiu?", "texto"),
            ("repete", "O que pareceu se repetir?", "texto"),
        ],
    },
    "livre": {
        "nome": "Diário",
        "intro": "Um espaço seu para escrever o que quiser levar para a sessão.",
        "campos": [("texto", "O que você quer registrar?", "texto")],
    },
}

ABORDAGENS = {
    "tcc": {
        "nome": "Terapia Cognitivo-Comportamental",
        "curto": "TCC",
        "resumo": "Sessões estruturadas, metas, registro de pensamentos e tarefas entre as sessões.",
        "notas": ["Humor e ponte com a última sessão: ", "Revisão da tarefa: ", "Agenda da sessão: ",
                  "Pensamentos e crenças trabalhados: ", "Técnica usada: ", "Tarefa combinada: "],
        "formulacao": [
            ("problemas", "Problemas e metas", "O que a pessoa quer mudar, em termos que dê para acompanhar."),
            ("crencas_centrais", "Crenças centrais", "Sobre si, os outros e o mundo."),
            ("crencas_intermediarias", "Regras e pressupostos", "Se... então..., eu deveria..."),
            ("estrategias", "Estratégias compensatórias", ""),
            ("gatilhos", "Situações que disparam", ""),
            ("plano", "Plano de tratamento", "Técnicas previstas e por quanto tempo."),
        ],
        "tarefas": [
            ("Registro de pensamentos", "Quando sentir uma emoção forte: situação, pensamento, emoção e o que fez.", "rpd"),
            ("Diário de humor", "Registre como está, de 0 a 10, uma vez por dia.", None),
            ("Agenda de atividades", "Planeje uma atividade prazerosa ou importante por dia e anote se fez.", None),
            ("Exposição gradual", "O passo da semana, combinado na sessão.", None),
            ("Diário de sono", "Hora de deitar, de dormir e de acordar.", None),
            ("Respiração 4-6, duas vezes ao dia", "Inspire em 4 tempos, solte em 6. Cinco minutos.", None),
        ],
        "registros": ["rpd", "livre"],
        "roteiro": ["Checar o humor e o questionário", "Ponte com a sessão anterior", "Combinar a agenda",
                    "Revisar a tarefa", "Trabalhar os itens da agenda", "Combinar a nova tarefa", "Resumo e retorno do paciente"],
        "anamnese": [("ab_metas", "O que você gostaria que fosse diferente ao final da terapia?")],
        "medidas": [
            ("Quanto você acreditou no pensamento que mais incomodou hoje?", "nada", "totalmente"),
            ("Quanto você fez do que tinha planejado hoje?", "nada", "tudo"),
        ],
        "recursos": {"questionarios": True, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "psicanalise": {
        "nome": "Psicanálise",
        "curto": "Psicanálise",
        "resumo": "Associação livre e escuta. Sem tarefas, questionários ou cronômetro por padrão.",
        "notas": ["Material trazido: ", "Sonhos: ", "Repetições e atos falhos: ", "Transferência: ",
                  "Intervenções: ", "Notas pessoais (contratransferência): "],
        "formulacao": [
            ("demanda", "Queixa e demanda", "O que trouxe e o que pede à análise."),
            ("estrutura", "Hipótese diagnóstica", "Estrutural ou clínica, provisória."),
            ("transferencia", "Lugar na transferência", ""),
            ("significantes", "Significantes e temas que retornam", ""),
            ("direcao", "Direção do tratamento", ""),
        ],
        "tarefas": [("Anotar sonhos, se quiser", "Ao acordar, escreva o que lembrar. Traga para a sessão se fizer sentido.", "sonho")],
        "registros": ["sonho", "livre"],
        "roteiro": [],
        "anamnese": [("ab_agora", "O que fez você procurar análise agora?")],
        "medidas": [
            ("Como foi o seu dia?", "muito difícil", "muito bom"),
        ],
        "recursos": {"questionarios": False, "humor": False, "tarefas": False, "followup": False, "aviso_tempo": False, "checkin": False},
    },
    "humanista": {
        "nome": "Abordagem Centrada na Pessoa",
        "curto": "Centrada na Pessoa",
        "resumo": "A relação, a experiência e o ritmo da pessoa. Diário livre, sem metas impostas.",
        "notas": ["Como chegou: ", "O que trouxe e o sentido que tem para a pessoa: ", "Sentimentos expressos: ",
                  "Momentos marcantes da relação: ", "Movimentos percebidos: "],
        "formulacao": [
            ("autoimagem", "Como a pessoa se vê", ""),
            ("incongruencias", "Incongruências entre a experiência e o autoconceito", ""),
            ("busca", "O que busca", ""),
            ("recursos", "Recursos e potências", ""),
            ("relacao", "Cuidados na relação terapêutica", ""),
        ],
        "tarefas": [
            ("Diário livre", "Escreva quando quiser sobre o que está vivendo.", "livre"),
            ("Uma carta que não precisa ser enviada", "Para alguém, ou para você mesmo. Só se fizer sentido.", None),
        ],
        "registros": ["livre"],
        "roteiro": ["Acolher como chegou", "Acompanhar o que é importante para a pessoa", "Como sai hoje"],
        "anamnese": [("ab_espera", "O que você espera desse espaço?")],
        "medidas": [
            ("Como você se sentiu consigo hoje?", "muito mal", "muito bem"),
        ],
        "recursos": {"questionarios": False, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "sistemica": {
        "nome": "Terapia Sistêmica",
        "curto": "Sistêmica",
        "resumo": "Casais e famílias: padrões relacionais, genograma e quem participa de cada sessão.",
        "notas": ["Quem participou: ", "Padrão relacional observado: ", "Perguntas circulares e respostas: ",
                  "O que surgiu no genograma: ", "Combinados para casa: "],
        "formulacao": [
            ("composicao", "Composição familiar e quem vem às sessões", ""),
            ("genograma", "Genograma: pontos importantes", "Três gerações, rupturas, alianças, segredos."),
            ("padroes", "Padrões que se repetem", ""),
            ("ciclo", "Momento do ciclo de vida da família", ""),
            ("hipotese", "Hipótese sistêmica", ""),
            ("objetivos", "Objetivos combinados com a família", ""),
        ],
        "tarefas": [
            ("Observar um padrão", "Quando a situação combinada se repetir, observe como cada um participa.", "familia"),
            ("Conversa combinada em família", "A conversa ensaiada na sessão, no dia e hora combinados.", None),
            ("Montar o genograma juntos", "Avós, tios, quem mora com quem. Tragam o desenho.", None),
        ],
        "registros": ["familia", "livre"],
        "roteiro": ["Quem veio hoje", "Como cada um chegou", "Explorar o padrão da semana", "Perguntas circulares", "Combinado para casa"],
        "anamnese": [("ab_familia", "Quem mora com você e quem você gostaria que participasse das sessões?")],
        "medidas": [
            ("Como foi a convivência em casa hoje?", "muito difícil", "muito boa"),
        ],
        "recursos": {"questionarios": False, "humor": False, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "gestalt": {
        "nome": "Gestalt-terapia",
        "curto": "Gestalt",
        "resumo": "Aqui e agora, awareness e experimentos durante a sessão.",
        "notas": ["Aqui e agora: ", "Awareness (corpo, emoção, pensamento): ", "Experimento proposto: ",
                  "Contato e interrupções: ", "Situações inacabadas: "],
        "formulacao": [
            ("figura", "O que é figura agora", "O que pede atenção."),
            ("inacabadas", "Situações inacabadas", ""),
            ("interrupcoes", "Formas de interromper o contato", ""),
            ("suportes", "Suportes e recursos", ""),
            ("direcao", "Direção do trabalho", ""),
        ],
        "tarefas": [
            ("Diário de awareness", "Uma vez por dia, pare um minuto: corpo, sentimento e do que precisa.", "awareness"),
            ("Escrever o que ficou sem dizer", "Para alguém que não está aqui. Traga para a sessão.", None),
        ],
        "registros": ["awareness", "livre"],
        "roteiro": ["Como chega, no corpo e na emoção", "O que é figura hoje", "Experimento", "O que fica de awareness"],
        "anamnese": [("ab_momento", "Como você está chegando, neste momento da sua vida?")],
        "medidas": [
            ("Quanto você percebeu o que sentia, na hora em que sentia?", "nada", "muito"),
        ],
        "recursos": {"questionarios": False, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "contextuais": {
        "nome": "Terapias contextuais (ACT, DBT, FAP)",
        "curto": "ACT e DBT",
        "resumo": "Aceitação, valores e ação comprometida; habilidades e prática de atenção plena.",
        "notas": ["Valores em jogo: ", "Esquiva e fusão observadas: ", "Exercício de aceitação ou desfusão: ",
                  "Habilidade treinada: ", "Ação comprometida da semana: "],
        "formulacao": [
            ("valores", "Valores", "O que importa, em cada área da vida."),
            ("esquivas", "Esquivas experienciais", "O que a pessoa evita sentir ou pensar, e a que custo."),
            ("fusao", "Pensamentos com que se funde", ""),
            ("acoes", "Ações comprometidas", ""),
            ("habilidades", "Habilidades a treinar", "Atenção plena, tolerância ao mal-estar, regulação emocional, efetividade interpessoal."),
        ],
        "tarefas": [
            ("Escolhas e valores", "Nos momentos difíceis: o que te fisgou e o que você escolheu fazer.", "valores"),
            ("Atenção plena, 5 minutos por dia", "Respiração, ou uma atividade feita com atenção total.", None),
            ("Ação comprometida da semana", "O passo combinado na sessão, na direção do que importa.", None),
            ("Diário de humor", "Registre como está, de 0 a 10, uma vez por dia.", None),
        ],
        "registros": ["valores", "livre"],
        "roteiro": ["Prática breve de atenção plena", "Revisar a semana e as ações", "Trabalhar valores, aceitação ou desfusão",
                    "Combinar a ação da semana"],
        "anamnese": [("ab_importa", "O que é importante para você na vida, mesmo que esteja difícil agora?")],
        "medidas": [
            ("Quanto você agiu de acordo com o que importa para você hoje?", "nada", "totalmente"),
            ("Quanto você lutou contra pensamentos ou sentimentos difíceis hoje?", "nada", "o dia todo"),
        ],
        "recursos": {"questionarios": True, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "junguiana": {
        "nome": "Psicologia Analítica",
        "curto": "Junguiana",
        "resumo": "Sonhos, imagens e símbolos. Diário de sonhos no celular do paciente.",
        "notas": ["Sonhos trazidos: ", "Imagens e símbolos: ", "Amplificações: ", "Complexos em cena: ", "Transferência: "],
        "formulacao": [
            ("tipologia", "Atitude e funções predominantes", ""),
            ("complexos", "Complexos em evidência", ""),
            ("imagens", "Sonhos e imagens recorrentes", ""),
            ("momento", "Momento do processo", ""),
            ("direcao", "Direção do trabalho", ""),
        ],
        "tarefas": [
            ("Diário de sonhos", "Ao acordar, escreva o que lembrar, mesmo em pedaços.", "sonho"),
            ("Imaginação ativa", "Desenhe ou escreva uma imagem que apareceu e fique um tempo com ela.", "imagens"),
        ],
        "registros": ["sonho", "imagens", "livre"],
        "roteiro": [],
        "anamnese": [("ab_sonhos", "Você costuma lembrar dos seus sonhos? Algum se repete?")],
        "medidas": [
            ("Você lembrou de algum sonho hoje?", "nenhum", "muito vívido"),
        ],
        "recursos": {"questionarios": False, "humor": False, "tarefas": True, "followup": True, "aviso_tempo": False, "checkin": False},
    },
    "comportamental": {
        # B. F. Skinner's radical behaviorism as the Brazilian clinic practises it (Terapia Analítico-Comportamental, TAC). The
        # short name is the whole name: "Comportamental" alone read as a part of the TCC. The key stays, for the data.
        "nome": "Análise do Comportamento (behaviorismo radical de Skinner)",
        "curto": "Análise do Comportamento",
        "resumo": "Terapia analítico-comportamental, de B. F. Skinner: análise funcional, metas observáveis, linha de base, "
                  "registros ABC e de frequência.",
        "notas": ["Comportamento-alvo (como aparece e com que frequência): ", "Antecedentes (quando, onde, com quem): ",
                  "Consequências (o que vem depois e o que mantém): ", "Função (reforço positivo, reforço negativo, esquiva): ",
                  "Dados dos registros e da linha de base: ", "Comportamento na sessão e relação terapêutica: ",
                  "Intervenção (modelagem, reforço diferencial, treino, exposição): ", "Combinado para a semana: "],
        "formulacao": [
            ("queixa", "Queixa em termos comportamentais", "O que a pessoa faz, diz, pensa ou sente, em que situações e com que frequência."),
            ("alvos", "Comportamentos-alvo", "Excessos e déficits, descritos de forma observável."),
            ("funcional", "Análise funcional e contingências mantenedoras", "Antecedente, resposta e consequência: o que mantém o comportamento hoje."),
            ("historia_reforco", "História de reforçamento", "Como esse repertório foi aprendido: família, escola, relações, regras recebidas."),
            ("repertorio", "Repertório e reforçadores disponíveis", "O que a pessoa já sabe fazer, o que falta e o que é reforçador para ela."),
            ("motivacionais", "Variáveis motivacionais", "Privação, sono, cansaço, saúde, uso de substâncias: o que muda o valor das consequências."),
            ("metas", "Metas comportamentais", "Operacionalizadas: o que, quanto e em que situação, de um jeito que dê para contar."),
            ("linha_base", "Linha de base", "Frequência, duração ou intensidade antes da intervenção."),
            ("plano", "Plano de intervenção", "Procedimentos previstos: modelagem, reforço diferencial, ativação, treino de habilidades, exposição."),
            ("alta", "Critério de alta", "A mudança observável que mostra que o combinado foi alcançado."),
        ],
        "tarefas": [
            ("Registro ABC", "A cada vez que o comportamento acontecer: o que veio antes, o que você fez e o que veio depois.", "abc"),
            ("Registro de frequência", "No fim do dia, anote quantas vezes o comportamento combinado aconteceu e quanto durou.", "frequencia"),
            ("Agenda de atividades reforçadoras", "Uma atividade prazerosa ou importante por dia, combinada na sessão. Anote se fez e como foi.", None),
            ("Exposição gradual", "O passo da semana, combinado na sessão, ficando na situação até o tempo combinado.", None),
            ("Treino da habilidade combinada", "Pratique a habilidade ensaiada na sessão (pedir, recusar, puxar conversa) e anote como foi.", None),
        ],
        "registros": ["abc", "frequencia", "livre"],
        "roteiro": ["Revisar os registros da semana e a linha de base", "Análise funcional de um episódio", "Observar o comportamento na sessão",
                    "Treino, ensaio ou modelagem", "Combinar a tarefa e o registro da semana"],
        "anamnese": [("ab_mudar", "Que comportamento seu você gostaria de mudar, e em que situações ele acontece?"),
                     ("ab_depois", "O que costuma acontecer logo depois? E o que mudaria na sua vida se isso fosse diferente?")],
        "medidas": [
            ("Quantas vezes o comportamento combinado aconteceu hoje?", "nenhuma", "10 ou mais"),
            ("Quanto você fez das atividades combinadas hoje?", "nada", "tudo"),
        ],
        "recursos": {"questionarios": True, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": True, "checkin": True},
    },
    "socio_historica": {
        "nome": "Psicologia Sócio-Histórica",
        "curto": "Sócio-Histórica",
        "resumo": "A pessoa na sua história e nas suas relações sociais: sentidos, atividade e condições de vida.",
        "notas": ["Contexto e condições de vida: ", "Sentidos e significados trazidos: ", "Atividade e relações: ",
                  "Mediações trabalhadas: ", "Movimentos do processo: "],
        "formulacao": [
            ("historia", "História de vida e inserção social", "Família, trabalho, escola, território, classe, gênero e raça."),
            ("sentidos", "Sentidos e significados", "Como a pessoa significa o que vive."),
            ("atividade", "Atividade e relações", "O que faz no dia a dia e com quem."),
            ("mediacoes", "Mediações e contradições", ""),
            ("direcao", "Direção do trabalho", ""),
        ],
        "tarefas": [
            ("Linha da vida", "Escreva os momentos que marcaram a sua história e o que acontecia em volta.", None),
            ("Registro livre da semana", "Anote uma situação que mexeu com você e o que ela teve a ver com o lugar onde vive, trabalha ou estuda.", "livre"),
        ],
        "registros": ["livre"],
        "roteiro": [],
        "anamnese": [("ab_contexto", "Como é o seu dia a dia hoje: casa, trabalho ou estudo, e as pessoas com quem convive?")],
        "medidas": [],
        "recursos": {"questionarios": False, "humor": True, "tarefas": True, "followup": True, "aviso_tempo": False, "checkin": True},
    },
}

PADRAO = "tcc"


def valida(chaves) -> list[str]:
    """The psychologist's list, cleaned: known keys only, no repeats, in the order given."""
    out: list[str] = []
    for k in chaves or []:
        if k in ABORDAGENS and k not in out:
            out.append(k)
    return out


def do_consultorio(perfil_abordagens: str | None) -> list[str]:
    import json
    try:
        lista = valida(json.loads(perfil_abordagens or "[]"))
    except ValueError:
        lista = []
    return lista or [PADRAO]


def formulacao_completa(chave: str | None, form: dict) -> list[dict]:
    """The case formulation as written: the approach's own fields, then what was written under another approach (a patient
    whose approach changed), labelled as that approach named it. Nothing written is ever left out of a screen or a file."""
    atual = [{"chave": c, "rotulo": r, "valor": str(form.get(c) or "").strip(), "outra": ""} for c, r, _ in ABORDAGENS[chave if chave in ABORDAGENS else PADRAO]["formulacao"]]
    vistas = {f["chave"] for f in atual}
    rotulos = {}
    for a in ABORDAGENS.values():
        for c, r, _ in a["formulacao"]:
            rotulos.setdefault(c, (r, a["curto"]))
    outras = [{"chave": k, "rotulo": rotulos.get(k, (k, ""))[0], "valor": str(v or "").strip(), "outra": rotulos.get(k, ("", ""))[1]}
              for k, v in (form or {}).items() if k not in vistas and str(v or "").strip()]
    return atual + outras


def config(chave: str | None) -> dict:
    """Everything a screen needs for one patient's approach, with the registro forms spelled out."""
    k = chave if chave in ABORDAGENS else PADRAO
    a = ABORDAGENS[k]
    return {
        "chave": k,
        "nome": a["nome"],
        "curto": a["curto"],
        "resumo": a["resumo"],
        "notas": a["notas"],
        "formulacao": [{"chave": c, "rotulo": r, "dica": d} for c, r, d in a["formulacao"]],
        "tarefas": [{"titulo": t, "descricao": d, "registro": r} for t, d, r in a["tarefas"]],
        "registros": [{"chave": r, "nome": REGISTROS[r]["nome"], "intro": REGISTROS[r]["intro"],
                       "campos": [{"chave": c, "rotulo": l, "tipo": t} for c, l, t in REGISTROS[r]["campos"]]}
                      for r in a["registros"]],
        "roteiro": a["roteiro"],
        "anamnese": [{"chave": c, "rotulo": r} for c, r in a["anamnese"]],
        "recursos": a["recursos"],
        "medidas": [{"pergunta": q, "rotulo_min": lo, "rotulo_max": hi} for q, lo, hi in a["medidas"]],
        "wiki": wiki.tem(k),
    }


def catalogo() -> list[dict]:
    return [{"chave": k, "nome": a["nome"], "curto": a["curto"], "resumo": a["resumo"], "recursos": a["recursos"], "wiki": wiki.tem(k),
             "exemplos": {"tarefas": [t for t, _, _ in a["tarefas"]][:3], "registros": [REGISTROS[r]["nome"] for r in a["registros"]],
                          "formulacao": [r for _, r, _ in a["formulacao"]][:3]}}
            for k, a in ABORDAGENS.items()]


def com_recurso(recurso: str) -> list[str]:
    return [k for k, a in ABORDAGENS.items() if a["recursos"][recurso]]


CAMPO_MAX = {"texto": 20000}  # characters of a field: a free text (a diary, a dream) runs long; a line or a 0 to 10 is short
CAMPO_MAX_PADRAO = 4000


def campo_max(tipo_campo: str) -> int:
    return CAMPO_MAX.get(tipo_campo, CAMPO_MAX_PADRAO)


def registro_valido(chave_abordagem: str, tipo: str, campos: dict) -> dict:
    """Only this approach's forms, only their fields, as text."""
    if tipo not in ABORDAGENS.get(chave_abordagem, ABORDAGENS[PADRAO])["registros"]:
        raise ValueError(f"registro {tipo} fora da abordagem")
    limpos = {c: str(campos.get(c, "")).strip()[:campo_max(t)] for c, _, t in REGISTROS[tipo]["campos"]}
    if not any(limpos.values()):
        raise ValueError("registro vazio")
    return limpos
