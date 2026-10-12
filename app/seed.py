"""Example consultório: fifteen patients (one on discharge), two months of sessions, notes, questionnaires, tasks and
payments, all dated from today so the overview is alive whenever it is opened. Every name is invented."""

import json
from datetime import date, datetime, time, timedelta

from . import abordagens, db, logic
from .db import iso

TABLES = ["checkins", "retornos", "medida_respostas", "medidas", "planos", "documentos",
          "registros", "activity", "outbox", "automation_runs", "alerts", "moods", "scales", "charges", "tasks", "notes",
          "blocks", "appointments", "waitlist", "patients", "automations", "profile", "meta"]

# the example consultório works with five approaches, so each patient's page shows a different one;
# creating the account with the psychologist's own choice moves everyone into those
ABORDAGENS_EXEMPLO = ["tcc", "psicanalise", "humanista", "sistemica", "contextuais"]
ABORDAGEM = {"Beatriz Andrade": "humanista", "Pedro Alves": "sistemica", "Nádia Freitas": "psicanalise",
             "Otávio Mendes": "contextuais", "Iara Teixeira": "humanista"}

FORMULACAO = {
    "Marina Lopes": {
        "problemas": "Ansiedade antes das reuniões de segunda e insônia inicial. Meta: dormir antes da meia-noite em 5 de 7 noites e apresentar na reunião sem adiar.",
        "crencas_centrais": "Sou incompetente. Se eu errar, vão perceber que não sou boa o suficiente.",
        "crencas_intermediarias": "Se eu não revisar tudo três vezes, vou falhar. Pedir ajuda é mostrar fraqueza.",
        "estrategias": "Revisão excessiva, ficar até tarde, evitar falar nas reuniões.",
        "gatilhos": "Correções do diretor, e-mails no domingo à noite.",
        "plano": "Psicoeducação sobre ansiedade, registro de pensamentos, higiene do sono, experimentos comportamentais na reunião. 16 sessões e reavaliação com o PHQ-9.",
    },
    "Nádia Freitas": {
        "demanda": "Chegou dizendo que a casa ficou grande demais depois que a filha mudou de cidade. Pede para entender por que não consegue parar de arrumar o quarto dela.",
        "significantes": "Arrumar, ficar para trás, a casa da mãe.",
        "direcao": "Sustentar a fala sobre a própria história antes de ser mãe.",
    },
    "Pedro Alves": {
        "composicao": "Pedro e Júlia, casados há 8 anos, um filho de 5. Sessões de casal quinzenais e individuais nas outras semanas.",
        "padroes": "Ela cobra, ele se cala e sai de casa; ela cobra mais. O ciclo aparece nas finanças e nos cuidados com o filho.",
        "hipotese": "O silêncio de Pedro repete o pai na família de origem; a cobrança de Júlia protege o casal de uma distância que os dois temem.",
    },
}

REGISTROS_EXEMPLO = [
    ("Marina Lopes", "rpd", 2, {"situacao": "Domingo à noite, chegou e-mail do diretor pedindo para conversar segunda.",
                                "pensamento": "Ele vai me demitir. Errei a planilha de novo.", "emocao": "Medo",
                                "intensidade": "8", "fez": "Revisei a planilha até 1h da manhã.",
                                "alternativa": "Ele marca conversa toda semana com todo mundo. Na última foi para elogiar."}),
    ("Nádia Freitas", "sonho", 4, {"sonho": "Eu estava na casa da minha mãe, mas os quartos eram da minha casa. Procurava uma chave e a Clara ria lá fora.",
                                    "sentimento": "Saudade e um pouco de raiva", "associacoes": "A chave do portão que a Clara levou quando foi embora."}),
    ("Otávio Mendes", "valores", 1, {"situacao": "Recusaram minha candidatura de novo.", "fisgou": "Ninguém contrata alguém com 45 anos.",
                                     "valor": "Ser exemplo para meus filhos", "escolha": "Levei os meninos à escola e mandei mais duas candidaturas à tarde."}),
]

HORARIOS = {"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": ["12:00", "13:00"]}

# nome, idade, slot (weekday offset from today: 0 = today's weekday), hour, frequency, value, scale, scale history,
# demand, emergency contact, weeks in care, phone
PACIENTES = [
    ("Beatriz Andrade", 41, 0, 8, "semanal", 130, "PHQ-9", [12, 10, 9, 9, 7], "Luto pela perda do pai", "Irmão, Caio, (21) 99104-3388", 22, "(21) 99318-4410"),
    ("Marina Lopes", 29, 0, 10, "semanal", 160, "PHQ-9", [16, 14, 13, 11, 10], "Ansiedade no trabalho e sono", "Mãe, Sônia, (11) 98422-1077", 30, "(11) 98761-2093"),
    ("Thiago Okamoto", 34, 0, 11, "semanal", 160, "GAD-7", [9, 11, 13], "Crises de pânico no trânsito", "Esposa, Akemi, (11) 97310-5520", 8, "(11) 99542-7716"),
    ("João Pedro Siqueira", 22, 0, 14, "semanal", 90, "GAD-7", [14, 12, 12, 10], "TCC e pressão da família", "Mãe, Rosana, (31) 98877-1402", 13, "(31) 99260-3381"),
    ("Camila Ferraz", 37, 0, 16, "quinzenal", 160, "PHQ-9", [9, 8, 8], "Retorno ao trabalho após licença", "Marido, Rui, (11) 99650-2214", 16, "(11) 98113-0452"),
    ("Rafaela Souza", 33, 1, 9, "semanal", 160, "GAD-7", [12, 11, 9], "Ansiedade social", "Amiga, Bruna, (11) 99821-6670", 12, "(11) 97418-2290"),
    ("Otávio Mendes", 45, 1, 15, "semanal", 160, "PHQ-9", [18, 17, 15, 14], "Depressão após demissão", "Esposa, Lúcia, (19) 99712-4458", 18, "(19) 98204-1135"),
    ("Lia Carvalho", 27, 2, 10, "semanal", 140, "GAD-7", [10, 9, 7], "Mudança de cidade e solidão", "Pai, Jorge, (48) 99633-8120", 10, "(48) 99145-0378"),
    ("Pedro Alves", 31, 2, 18, "semanal", 160, "PHQ-9", [11, 10, 10], "Conflitos no casamento", "Irmã, Paula, (11) 98345-2201", 9, "(11) 99387-5514"),
    ("Nádia Freitas", 52, 3, 11, "quinzenal", 160, "PHQ-9", [7, 6, 6], "Síndrome do ninho vazio", "Filha, Clara, (41) 99258-7731", 20, "(41) 98820-6619"),
    ("Gustavo Ribeiro", 38, 4, 9, "semanal", 160, "GAD-7", [15, 14, 14, 13], "Burnout", "Esposa, Vera, (11) 99471-0083", 14, "(11) 99702-3346"),
    ("Iara Teixeira", 24, 4, 14, "semanal", 120, "PHQ-9", [13, 12, 10], "Autoestima e alimentação", "Mãe, Neide, (71) 99184-5530", 11, "(71) 98633-1902"),
]

NOTAS = {
    "Beatriz Andrade": [
        "Trouxe fotos do pai. Primeira sessão em que conseguiu falar do hospital sem interromper.",
        "Relatou culpa por não ter estado presente na última internação. Trabalhamos a diferença entre culpa e saudade.",
        "Voltou a caminhar pela manhã. Combinado escrever uma carta para o pai.",
    ],
    "Marina Lopes": [
        "Primeira semana dormindo antes da meia-noite em 3 de 7 noites. Medo de errar nas entregas aparece antes das reuniões de segunda.",
        "Conversamos sobre a relação com o diretor. Identificou o pensamento de que vai ser demitida a cada correção.",
        "Combinado registrar pensamentos nas manhãs de reunião e manter o diário de humor.",
    ],
    "Thiago Okamoto": [
        "Duas crises na semana, ambas na Marginal. Treinamos respiração diafragmática.",
        "Conseguiu dirigir até o trabalho dois dias usando a respiração. Avaliar encaminhamento para psiquiatra se piorar.",
    ],
    "João Pedro Siqueira": [
        "Conseguiu dividir o TCC em partes. Valor social combinado até a formatura.",
        "Discussão com o pai sobre o concurso. Trabalhamos o que é dele e o que é expectativa da família.",
    ],
    "Camila Ferraz": [
        "Volta ao escritório na semana que vem. Ensaiamos a conversa com a gestora.",
    ],
    "Otávio Mendes": [
        "Recebeu a primeira resposta positiva de entrevista. Ainda dorme até tarde nos dias sem compromisso.",
        "Combinado manter horário fixo para acordar e uma atividade fora de casa por dia.",
    ],
}

HOJE = {
    "Beatriz Andrade": "Falou do aniversário do pai, que seria no sábado. Planejou ir ao cemitério com o irmão. Humor mais estável que nas últimas semanas.",
    "Marina Lopes": "Semana melhor. Dormiu antes da meia-noite em 4 de 7 noites. Ainda trava antes das reuniões com o diretor. Próximo passo: registrar pensamentos nessas manhãs.",
    "Thiago Okamoto": "Três crises na semana, uma em casa. GAD-7 subiu para 18. Pedi consulta com psiquiatra e revisamos o plano de crise com a Akemi. Sessão extra na quinta.",
    "João Pedro Siqueira": "Entregou o capítulo 2 do TCC. Discussão com o pai sobre o concurso: trabalhamos o que é dele e o que é expectativa da família.",
    "Camila Ferraz": "Primeira semana de volta ao escritório. A conversa com a gestora foi melhor do que esperava.",
}

# the prontuário of the older sessions, in turn; the last session of Gustavo and of Iara stays without
# a note, so the overview shows the end-of-day list
GENERICAS = [
    "Retomamos o tema da sessão anterior. Trouxe exemplos da semana e combinamos observar quando o desconforto aparece.",
    "Semana mais tranquila. Revisamos o que ajudou e o que ficou difícil.",
    "Trouxe uma situação do trabalho. Exploramos o que sentiu e o que gostaria de ter feito diferente.",
    "Sessão sem intercorrências. Seguimos o plano combinado na semana passada.",
]
SEM_NOTA = {"Gustavo Ribeiro", "Iara Teixeira"}

# before the session (how the person arrives, 0 to 10, and what they want to bring)
CHECKINS = {
    "Marina Lopes": (5, "A reunião de segunda. E queria contar que dormi melhor."),
    "Thiago Okamoto": (3, "Tive uma crise em casa, não só no trânsito."),
    "Camila Ferraz": (6, "A primeira semana de volta e a conversa com a gestora."),
    "Lucas Menezes": (4, "Não sei bem por onde começar. Acho que pelo sono."),
    "Rafaela Souza": (7, "Consegui pedir o café no balcão duas vezes!"),
}

# after the session: felt heard, worked on what matters (0 to 10), comment; the newest last
RETORNOS = {
    "Marina Lopes": [(7, 8, ""), (8, 8, ""), (8, 9, ""), (9, 9, "Gostei de ensaiar a reunião.")],
    "Beatriz Andrade": [(9, 9, ""), (10, 9, ""), (10, 10, "Obrigada por me deixar falar do meu pai sem pressa.")],
    "João Pedro Siqueira": [(8, 7, ""), (8, 5, "Senti que ficamos muito no TCC e pouco na conversa com meu pai.")],
    "Thiago Okamoto": [(9, 8, "")],
    "Otávio Mendes": [(8, 8, ""), (9, 8, "")],
}

PLANO_OTAVIO = {
    "sinais": "Ficar na cama depois das 10h. Parar de responder mensagens. Pensar que sou um peso para a Lúcia e os meninos.",
    "estrategias": "Levantar e tomar banho. Caminhar até a padaria. Escrever três coisas que fiz no dia, mesmo pequenas.",
    "distracoes": "Levar os meninos ao futebol. Ir à casa do meu irmão. Ouvir o jogo no rádio.",
    "contatos": [{"nome": "Lúcia (esposa)", "telefone": "(19) 99712-4458"}, {"nome": "Marcos (irmão)", "telefone": "(19) 98833-2016"}],
    "profissionais": "Psiquiatra, Dr. Henrique: (19) 3254-8890. Pronto-socorro mais perto: UPA do Centro.",
    "ambiente": "Os remédios ficam com a Lúcia, que me entrega a dose de cada dia.",
    "razoes": "Ver os meninos crescerem. A pescaria que prometi ao Davi. Voltar a trabalhar com o que eu sei fazer.",
}

CARTA_SOFIA = ("Sofia, foi bonito acompanhar o seu caminho nesses meses. Você chegou dizendo que não conseguia sair de casa sem um nó "
               "no estômago, e hoje volta a dirigir, a encontrar as amigas e a planejar a viagem para Paraty.\n\n"
               "O que funcionou é seu: a respiração, a escada de situações que você subiu degrau por degrau, o caderno. "
               "Se algum dia o nó voltar, releia as suas anotações antes de qualquer coisa.\n\n"
               "Se precisar, a porta continua aberta.")

TAREFAS = [
    ("Marina Lopes", "Diário de humor", "Registre como está, de 0 a 10, uma vez por dia.", 2, None),
    ("Marina Lopes", "Registro de pensamentos", "Nas manhãs de reunião: situação, pensamento, emoção e o que fez.", 6, 3),
    ("Thiago Okamoto", "Respiração 4-6, duas vezes ao dia", "Inspire em 4 tempos, solte em 6. Cinco minutos.", 7, 6),
    ("Beatriz Andrade", "Carta para o pai", "Escreva o que gostaria de ter dito. Não precisa mostrar.", 7, 2),
    ("João Pedro Siqueira", "Registro de pensamentos", "Quando a vontade de adiar o TCC aparecer.", 7, None),
    ("Otávio Mendes", "Ação comprometida da semana", "Levar os filhos à escola e mandar uma candidatura por dia.", 5, None),
    ("Rafaela Souza", "Exposição gradual", "Pedir um café no balcão, sem aplicativo, duas vezes.", 6, 1),
    ("Gustavo Ribeiro", "Diário de sono", "Hora de deitar, de dormir e de acordar.", 4, None),
]


def reset(modo: str = "exemplo", slug: str | None = None) -> None:
    """Fill (or empty) the consultório's file. Its address (the slug) survives."""
    slug = slug or db.value("SELECT valor FROM meta WHERE chave = 'slug'")
    with db.tx() as c:
        for t in TABLES:
            c.execute(f"DELETE FROM {t}")
        horarios = dict(HORARIOS, dias=list(HORARIOS["dias"]))
        hoje = db.now().weekday()
        if modo == "exemplo" and hoje not in horarios["dias"]:
            horarios["dias"].append(hoje)  # opened on a weekend: the example day is today, so today is a working day
        c.execute("INSERT INTO profile (id, horarios, chave_pix, abordagens, mostrar_horarios) VALUES (1, ?, '', ?, ?)",
                  (json.dumps(horarios), json.dumps(ABORDAGENS_EXEMPLO if modo == "exemplo" else ["tcc"]), int(modo == "exemplo")))
        for chave, _, _ in logic.AUTOMACOES:
            c.execute("INSERT INTO automations (chave, ligada) VALUES (?, 1)", (chave,))
        c.execute("INSERT INTO meta (chave, valor) VALUES ('modo', ?)", (modo,))
        if slug:
            c.execute("INSERT INTO meta (chave, valor) VALUES ('slug', ?)", (slug,))
        if modo == "exemplo":
            _exemplo(c)
    if modo == "exemplo":
        logic.run_automations()


def ensure() -> None:
    if db.value("SELECT COUNT(*) FROM profile") == 0:
        reset("exemplo")
    elif db.value("SELECT 1 FROM patients WHERE abordagem = '' LIMIT 1"):
        # a consultório from before the approaches: everyone starts in the main one
        with db.tx() as c:
            logic.definir_abordagens(c, logic.abordagens_do_consultorio())


def _at(d: date, h: int, m: int = 0) -> datetime:
    return datetime.combine(d, time(h, m))


def _exemplo(c) -> None:
    agora = db.now()
    hoje = agora.date()
    ids: dict[str, int] = {}

    def patient(nome, idade, telefone, demanda, contato, freq, valor, escala, semanas, status="ativo"):
        nasc = date(hoje.year - idade, 3 + (len(nome) % 9), 1 + (len(nome) * 7) % 27).isoformat()
        cpf = "" if nome in ("Camila Ferraz", "Iara Teixeira") else _cpf(sum(ord(ch) * (i + 7) for i, ch in enumerate(nome)))
        email = nome.lower().split(" ")[0] + "." + nome.lower().split(" ")[-1] + "@exemplo.com.br"
        email = email.translate(str.maketrans("áâãéêíóôõúç", "aaaeeiooouc"))
        cur = c.execute(
            "INSERT INTO patients (nome, nascimento, telefone, email, contato_emergencia, demanda, frequencia, valor, escala, status, desde, contrato_aceito_em, anamnese, abordagem, formulacao, cpf) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (nome, nasc, telefone, email, contato, demanda, freq, valor, escala, status,
             (hoje - timedelta(weeks=semanas)).isoformat(), iso(_at(hoje - timedelta(weeks=semanas, days=2), 20)),
             json.dumps({"queixa": demanda, "medicacao": "Nenhuma" if idade % 3 else "Sertralina 50 mg",
                         "acompanhamento": "Não" if idade % 2 else "Psiquiatra particular", "como_chegou": "Indicação"}),
             ABORDAGEM.get(nome, "tcc"), json.dumps(FORMULACAO.get(nome, {})), cpf))
        ids[nome] = cur.lastrowid
        return cur.lastrowid

    sessoes: dict[str, list] = {}  # nome -> [(inicio, status, id)]

    def appt(pid, inicio, status, valor=None, desc_pagto="sessão", pago_atraso=0, primeira=False, nota=None):
        cur = c.execute(
            "INSERT INTO appointments (patient_id, inicio, duracao, status, primeira, confirmada_em, iniciada_em, encerrada_em) VALUES (?, ?, 50, ?, ?, ?, ?, ?)",
            (pid, iso(inicio), status, int(primeira),
             iso(inicio - timedelta(hours=20)) if status in ("confirmada", "realizada") else None,
             iso(inicio) if status == "realizada" else None,
             iso(inicio + timedelta(minutes=50)) if status == "realizada" else None))
        aid = cur.lastrowid
        if valor is not None:
            pago = None
            if status == "realizada" and pago_atraso is not None:
                pago = iso(inicio + timedelta(hours=1, days=pago_atraso))
            # the Receita Saúde receipt: done for what was paid until a week ago, the rest is on the list
            receita = iso(datetime.fromisoformat(pago) + timedelta(days=1)) if pago and datetime.fromisoformat(pago) < agora - timedelta(days=7) else None
            c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, pago_em, recibo_em, cancelada_em, receita_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                      (pid, aid, f"Sessão de {inicio.strftime('%d/%m')}", valor, inicio.date().isoformat(), pago, pago,
                       iso(inicio - timedelta(days=2)) if status == "cancelada" else None, receita))
        if status == "realizada" and inicio.date() >= hoje - timedelta(days=14):
            nome_p = c.execute("SELECT nome FROM patients WHERE id = ?", (pid,)).fetchone()["nome"]
            c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando) VALUES (?, 'WhatsApp', 'Lembrete da sua sessão', ?, 'lembrete', ?)",
                      (pid, f"Oi, {nome_p.split(' ')[0]}. Lembrete da sua sessão amanhã às {inicio.strftime('%H:%M')}. Responda 1 para confirmar ou 2 para remarcar.",
                       iso(inicio - timedelta(hours=24))))
            if valor is not None and pago_atraso is not None:
                c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando) VALUES (?, 'E-mail', 'Recibo de atendimento psicológico', ?, 'recibo', ?)",
                          (pid, f"Recebi de {nome_p} a quantia de {logic.reais(valor)}, referente à sessão de {inicio.strftime('%d/%m')}.",
                           iso(inicio + timedelta(hours=1, days=pago_atraso))))
        if nota:
            c.execute("INSERT INTO notes (patient_id, appointment_id, data, texto, criada_em) VALUES (?, ?, ?, ?, ?)",
                      (pid, aid, inicio.date().isoformat(), nota, iso(inicio + timedelta(minutes=55))))
        nome_s = c.execute("SELECT nome FROM patients WHERE id = ?", (pid,)).fetchone()["nome"]
        sessoes.setdefault(nome_s, []).append((inicio, status, aid))
        return aid

    for (nome, idade, off, hora, freq, valor, escala, hist, demanda, contato, semanas, tel) in PACIENTES:
        pid = patient(nome, idade, tel, demanda, contato, freq, valor, escala, semanas)
        # the slot's day: today, or the off-th working day after today
        dia0 = _dia_util(hoje, off)
        passo = 14 if freq == "quinzenal" else 7
        notas = NOTAS.get(nome, [])
        semanas_atras = min(semanas, 9)
        k = -(semanas_atras * 7 // passo)
        while True:
            d = dia0 + timedelta(days=k * passo)
            if d > hoje + timedelta(days=21):
                break
            inicio = _at(d, hora)
            if d < hoje - timedelta(days=semanas * 7):
                k += 1
                continue
            # João missed paying last week's session; Marina pays today's after the session
            if inicio + timedelta(minutes=50) <= agora:
                atraso = 0
                if nome == "João Pedro Siqueira" and hoje - timedelta(days=8) <= d < hoje:
                    atraso = None
                if nome == "Marina Lopes" and d == hoje:
                    atraso = None
                nota = None
                if d == hoje:
                    nota = HOJE.get(nome, "Sessão sem intercorrências. Seguimos o plano combinado na semana passada.")
                else:
                    atras = -(-(hoje - d).days // passo)
                    if 1 <= atras <= len(notas):
                        nota = notas[len(notas) - atras]
                    elif not (nome in SEM_NOTA and atras == 1):
                        nota = GENERICAS[(atras + len(nome)) % len(GENERICAS)]
                appt(pid, inicio, "realizada", valor, pago_atraso=atraso, nota=nota)
            elif inicio <= agora:
                appt(pid, inicio, "confirmada", valor)
            else:
                confirmada = (d - hoje).days <= 1 and nome != "Beatriz Andrade"
                appt(pid, inicio, "confirmada" if confirmada else "agendada", valor)
            k += 1
        # questionnaire history, one every two weeks, the last one 3 to 9 days ago
        for i, pts in enumerate(hist):
            dd = hoje - timedelta(days=3 + (len(hist) - 1 - i) * 14 + (len(nome) % 6))
            resp = _respostas(escala, pts)
            c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, ?, ?, ?, ?)",
                      (pid, escala, pts, json.dumps(resp), dd.isoformat()))

    # Ana Clara: last session 22 days ago, nothing booked (the follow-up goes out)
    ana = patient("Ana Clara Ribeiro", 30, "(11) 98720-4415", "Ansiedade e decisões de carreira", "Mãe, Teresa, (11) 99130-2257",
                  "semanal", 160, "GAD-7", 20)
    for w in (43, 36, 29, 22):
        appt(ana, _at(hoje - timedelta(days=w), 18), "realizada", 160)
    c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', 9, ?, ?)",
              (ana, json.dumps(_respostas("GAD-7", 9)), (hoje - timedelta(days=29)).isoformat()))

    # Lucas: first session today at 19h, the intake form already in
    lucas = patient("Lucas Menezes", 26, "(11) 99045-8812", "Insônia e procrastinação desde a mudança de cidade",
                    "Irmã, Paula, (11) 98013-6645", "semanal", 160, "GAD-7", 0)
    appt(lucas, _at(hoje, 19), "confirmada" if _at(hoje, 19) > agora else "realizada", 160, primeira=True,
         nota=None if _at(hoje, 19) > agora else "Primeira consulta. Acorda às 4h e não volta a dormir.")
    c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', 11, ?, ?)",
              (lucas, json.dumps(_respostas("GAD-7", 11)), hoje.isoformat()))

    for nome, titulo, desc, dias, feita in TAREFAS:
        c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em, feita_em) VALUES (?, ?, ?, ?, ?)",
                  (ids[nome], titulo, desc, iso(_at(hoje - timedelta(days=dias), 11)),
                   iso(_at(hoje - timedelta(days=feita), 21)) if feita is not None else None))

    for i, v in enumerate([5, 6, 5, 7, 6]):
        c.execute("INSERT INTO moods (patient_id, valor, texto, criado_em) VALUES (?, ?, ?, ?)",
                  (ids["Marina Lopes"], v, ["", "Reunião difícil", "", "Dormi melhor", ""][i], iso(_at(hoje - timedelta(days=5 - i), 8, 30))))

    # Thiago answered the GAD-7 this morning: 13 to 18
    th = ids["Thiago Okamoto"]
    c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', 18, ?, ?)",
              (th, json.dumps(_respostas("GAD-7", 18)), hoje.isoformat()))
    logic.depois_da_escala(c, th, "Thiago Okamoto", "GAD-7", 18, _respostas("GAD-7", 18))

    for nome, tipo, dias, campos in REGISTROS_EXEMPLO:
        c.execute("INSERT INTO registros (patient_id, tipo, campos, criado_em, lido_em) VALUES (?, ?, ?, ?, ?)",
                  (ids[nome], tipo, json.dumps(campos), iso(_at(hoje - timedelta(days=dias), 22)),
                   None if dias <= 2 else iso(_at(hoje - timedelta(days=dias - 1), 9))))

    logic.alertar(c, "ok", "A anamnese do Lucas chegou", "Primeira consulta hoje às 19h. A ficha já está em Pacientes.", lucas, f"/pacientes/{lucas}")

    for nome, tel, pref, dias in [("Helena Prado", "(11) 99652-3378", "Segunda ou terça à tarde", 12), ("Rodrigo Nunes", "(11) 98471-9026", "Depois das 18h", 5)]:
        c.execute("INSERT INTO waitlist (nome, telefone, preferencia, criado_em) VALUES (?, ?, ?, ?)", (nome, tel, pref, iso(_at(hoje - timedelta(days=dias), 10))))

    _jornada(c, ids, sessoes, agora)

    c.execute("INSERT INTO blocks (inicio, fim, motivo) VALUES (?, ?, 'Supervisão')",
              (iso(_at(hoje + timedelta(days=3), 15)), iso(_at(hoje + timedelta(days=3), 17))))

    # today's record so far
    for h, m, tipo, autor, texto in [
        (7, 45, "pac", "Lucas", "Preencheu a anamnese e aceitou o contrato de atendimento online."),
        (7, 55, "pac", "Beatriz", "Confirmou a sessão pelo WhatsApp."),
        (9, 20, "pac", "Marina", "Registrou humor 6 de 10."),
        (10, 55, "pac", "Thiago", "Respondeu o GAD-7: 18 pontos."),
    ]:
        quando = _at(hoje, h, m)
        if quando <= agora:
            db.log(c, tipo, autor, texto, quando)


def _jornada(c, ids: dict[str, int], sessoes: dict[str, list], agora: datetime) -> None:
    """What the patient does between sessions: check-ins, returns, daily questions, the safety plan,
    a document, someone who asked for a time on the public page and a patient who had her discharge."""
    hoje = agora.date()
    for nome, (chegada, trazer) in CHECKINS.items():
        for inicio, status, aid in sessoes.get(nome, []):
            # today's sessions, and tomorrow's when the check-in is already open (24 hours before)
            if inicio.date() == hoje or agora < inicio <= agora + timedelta(hours=24):
                feito = inicio - timedelta(hours=14) if inicio <= agora else max(inicio - timedelta(hours=24), min(agora - timedelta(minutes=30), inicio - timedelta(hours=14)))
                c.execute("INSERT INTO checkins (appointment_id, patient_id, chegada, trazer, criado_em) VALUES (?, ?, ?, ?, ?)",
                          (aid, ids[nome], chegada, trazer, iso(feito)))
                break

    for nome, lista in RETORNOS.items():
        feitas = [(i, aid) for i, st, aid in sessoes.get(nome, []) if st == "realizada" and i.date() < hoje]
        for (inicio, aid), (ouvido, importante, comentario) in zip(feitas[-len(lista):], lista):
            c.execute("INSERT INTO retornos (appointment_id, patient_id, ouvido, importante, comentario, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
                      (aid, ids[nome], ouvido, importante, comentario, iso(inicio + timedelta(hours=3))))
            if min(ouvido, importante) <= 6:
                c.execute("INSERT INTO alerts (tipo, titulo, texto, patient_id, link, criado_em) VALUES ('aviso', ?, ?, ?, ?, ?)",
                          (f"Retorno de {nome.split(' ')[0]} sobre a sessão de {logic.fmt_dia(inicio.date().isoformat())}",
                           f"Nota baixa em trabalhar no que importa: {importante} de 10. Comentário: \"{comentario}\" Vale abrir esse assunto na próxima sessão.",
                           ids[nome], f"/pacientes/{ids[nome]}", iso(inicio + timedelta(hours=3))))

    # daily questions: Marina's beliefs loosen and her plans happen more; Otávio's values come back
    for nome, dias, curvas in [("Marina Lopes", 21, [(8, -4), (3, 4)]), ("Otávio Mendes", 14, [(4, 3), (8, -3)])]:
        sugestoes = abordagens.ABORDAGENS[ABORDAGEM.get(nome, "tcc")]["medidas"]
        for k, ((pergunta, rmin, rmax), (inicio, delta)) in enumerate(zip(sugestoes, curvas)):
            mid = c.execute("INSERT INTO medidas (patient_id, pergunta, rotulo_min, rotulo_max, criada_em) VALUES (?, ?, ?, ?, ?)",
                            (ids[nome], pergunta, rmin, rmax, iso(_at(hoje - timedelta(days=dias + 1), 15)))).lastrowid
            for i in range(dias):
                if (i * 7 + k * 3 + len(nome)) % 9 == 0:
                    continue  # a few days without an answer, like real life
                d = hoje - timedelta(days=dias - 1 - i)
                if d == hoje and agora.hour < 21:
                    continue
                v = round(inicio + delta * i / max(1, dias - 1) + ((i * 5 + k) % 3 - 1))
                c.execute("INSERT INTO medida_respostas (medida_id, data, valor, criado_em) VALUES (?, ?, ?, ?)",
                          (mid, d.isoformat(), max(0, min(10, v)), iso(_at(d, 21, 10))))

    c.execute("INSERT INTO planos (patient_id, campos, atualizado_em, atualizado_por, versao) VALUES (?, ?, ?, 'psi', 1)",
              (ids["Otávio Mendes"], json.dumps(PLANO_OTAVIO), iso(_at(hoje - timedelta(days=6), 16))))

    joao = ids["João Pedro Siqueira"]
    desde = c.execute("SELECT desde FROM patients WHERE id = ?", (joao,)).fetchone()["desde"]
    c.execute("INSERT INTO documentos (patient_id, tipo, titulo, texto, visivel, criado_em) VALUES (?, 'declaracao', 'Declaração de acompanhamento', ?, 1, ?)",
              (joao, f"Declaro, para os devidos fins, que João Pedro Siqueira está em acompanhamento psicológico comigo desde "
                     f"{logic.fmt_dia(desde)}/{desde[:4]}, com sessões semanais de 50 minutos, em atendimento online.\n\n"
                     "Esta declaração foi emitida a pedido do interessado, para apresentar à coordenação do curso.",
               iso(_at(hoje - timedelta(days=9), 17))))

    # Bianca saw a post, opened the link in the bio and asked for one of the free times
    livres = logic.horarios_livres(14, 24)
    if livres:
        horario = livres[min(3, len(livres) - 1)]
        criado = agora - timedelta(hours=3)
        c.execute("INSERT INTO waitlist (nome, telefone, preferencia, criado_em, origem, mensagem, horario) VALUES (?, ?, '', ?, 'pagina', ?, ?)",
                  ("Bianca Reis", "(11) 99283-6604", iso(criado), "Vi o post sobre ansiedade e queria começar.", horario))
        c.execute("INSERT INTO alerts (tipo, titulo, texto, link, criado_em) VALUES ('ok', ?, ?, '/pacientes?aba=espera', ?)",
                  (f"Bianca Reis quer marcar uma conversa ({logic.dia_hora(horario)})",
                   f"Chegou pela página do consultório (link na bio). Está na lista de espera com o WhatsApp. Pediu {logic.dia_hora(horario)}: "
                   "confirme na lista de espera e a sessão fica marcada.", iso(criado)))
        c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, para) VALUES (NULL, 'WhatsApp', ?, ?, 'pedido', ?, 'Bianca Reis')",
                  (logic.assunto("pedido"), "Oi, Bianca. Recebi o seu contato pela minha página. Respondo por aqui para combinarmos um horário.", iso(criado)))

    # Sofia had her discharge three weeks ago, with a letter and the three-month message scheduled
    sofia = c.execute(
        "INSERT INTO patients (nome, nascimento, telefone, email, contato_emergencia, demanda, frequencia, valor, escala, status, desde, contrato_aceito_em, "
        "anamnese, abordagem, formulacao, cpf, alta_em, alta_mensagem, alta_followup_em) VALUES (?, ?, ?, ?, ?, ?, 'semanal', 160, 'GAD-7', 'alta', ?, ?, ?, 'tcc', '{}', ?, ?, ?, ?)",
        ("Sofia Martins", date(hoje.year - 35, 6, 14).isoformat(), "(11) 98204-7731", "sofia.martins@exemplo.com.br", "Irmã, Lara, (11) 99877-3420",
         "Ansiedade para dirigir e sair de casa", (hoje - timedelta(weeks=26)).isoformat(), iso(_at(hoje - timedelta(weeks=26, days=2), 20)),
         json.dumps({"queixa": "Ansiedade para dirigir e sair de casa", "medicacao": "Nenhuma", "acompanhamento": "Não", "como_chegou": "Instagram"}),
         _cpf(735102), iso(_at(hoje - timedelta(days=21), 19)), CARTA_SOFIA, (hoje - timedelta(days=21) + timedelta(days=90)).isoformat())).lastrowid
    for w in range(24, 2, -1):
        inicio = _at(hoje - timedelta(weeks=w), 18)
        aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status, confirmada_em, iniciada_em, encerrada_em) VALUES (?, ?, 50, 'realizada', ?, ?, ?)",
                        (sofia, iso(inicio), iso(inicio - timedelta(hours=20)), iso(inicio), iso(inicio + timedelta(minutes=50)))).lastrowid
        pago = iso(inicio + timedelta(hours=1))
        c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, pago_em, recibo_em, receita_em) VALUES (?, ?, ?, 160, ?, ?, ?, ?)",
                  (sofia, aid, f"Sessão de {inicio.strftime('%d/%m')}", inicio.date().isoformat(), pago, pago, iso(inicio + timedelta(days=1))))
        c.execute("INSERT INTO notes (patient_id, appointment_id, data, texto, criada_em) VALUES (?, ?, ?, ?, ?)",
                  (sofia, aid, inicio.date().isoformat(), GENERICAS[w % len(GENERICAS)] if w > 3 else
                   "Última sessão. Revisamos o caminho desde o início e o plano para manter o que funcionou. Alta combinada.", iso(inicio + timedelta(minutes=55))))
    for i, pts in enumerate([15, 12, 9, 7, 5, 4]):
        c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', ?, ?, ?)",
                  (sofia, pts, json.dumps(_respostas("GAD-7", pts)), (hoje - timedelta(weeks=24 - i * 4)).isoformat()))


def _cpf(n: int) -> str:
    """A CPF that passes the check digits, made up from a number: the examples never use a real one."""
    d = [int(x) for x in f"{(n * 7919) % 10**9:09d}"]
    if len(set(d)) == 1:
        d[0] = (d[0] + 1) % 10
    for k in (10, 11):
        s = sum(v * (k - i) for i, v in enumerate(d))
        d.append(0 if s * 10 % 11 == 10 else s * 10 % 11)
    return "".join(map(str, d))


def _dia_util(d: date, k: int) -> date:
    while k > 0:
        d += timedelta(days=1)
        if d.weekday() < 5:
            k -= 1
    return d


def _respostas(tipo: str, pontos: int) -> list[int]:
    n = len(logic.ESCALAS[tipo]["itens"])
    base = [0] * n
    i = 0
    while sum(base) < pontos:
        # the last PHQ-9 item stays at 0 in the examples
        if not (tipo == "PHQ-9" and i % n == 8) and base[i % n] < 3:
            base[i % n] += 1
        i += 1
    return base
