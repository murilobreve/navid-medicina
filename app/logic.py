"""What the consultório does on its own and the rules every screen shares: a charge's state,
the questionnaires and their scores, the automations and the messages they write.

Nothing leaves this computer: a message the platform "sends" is written to the outbox, so the
psychologist sees exactly what a patient would get once a WhatsApp or e-mail account is connected."""

import json
import math
import time
from datetime import date, datetime, timedelta

from . import abordagens, db
from .db import iso, log

MARCA = "Navid"  # the platform's name, as it signs the automatic entries in the day's record

# ------------------------------------------------------------------ questionnaires
OPCOES = ["Nenhuma vez", "Vários dias", "Mais da metade dos dias", "Quase todos os dias"]

ESCALAS = {
    "PHQ-9": {
        "nome": "PHQ-9",
        "sobre": "Sintomas de depressão",
        "pergunta": "Nas últimas duas semanas, com que frequência você foi incomodado(a) por:",
        "itens": [
            "Pouco interesse ou pouco prazer em fazer as coisas",
            "Sentir-se para baixo, deprimido(a) ou sem perspectiva",
            "Dificuldade para pegar no sono ou permanecer dormindo, ou dormir mais do que de costume",
            "Sentir-se cansado(a) ou com pouca energia",
            "Falta de apetite ou comer demais",
            "Sentir-se mal consigo mesmo(a), ou achar que é um fracasso ou que decepcionou a sua família ou a você mesmo(a)",
            "Dificuldade para se concentrar nas coisas, como ler o jornal ou ver televisão",
            "Lentidão para se movimentar ou falar, a ponto de outras pessoas perceberem, ou o oposto: ficar tão agitado(a) que anda de um lado para o outro muito mais do que de costume",
            "Pensar em se ferir de alguma maneira ou que seria melhor estar morto(a)",
        ],
        "max": 27,
        "faixas": [(4, "mínima"), (9, "leve"), (14, "moderada"), (19, "moderadamente grave"), (27, "grave")],
    },
    "GAD-7": {
        "nome": "GAD-7",
        "sobre": "Sintomas de ansiedade",
        "pergunta": "Nas últimas duas semanas, com que frequência você foi incomodado(a) por:",
        "itens": [
            "Sentir-se nervoso(a), ansioso(a) ou muito tenso(a)",
            "Não ser capaz de impedir ou de controlar as preocupações",
            "Preocupar-se muito com diversas coisas",
            "Dificuldade para relaxar",
            "Ficar tão agitado(a) que se torna difícil permanecer sentado(a)",
            "Ficar facilmente aborrecido(a) ou irritado(a)",
            "Sentir medo como se algo horrível fosse acontecer",
        ],
        "max": 21,
        "faixas": [(4, "mínima"), (9, "leve"), (14, "moderada"), (21, "grave")],
    },
}


def faixa(tipo: str, pontos: int) -> str:
    for teto, nome in ESCALAS[tipo]["faixas"]:
        if pontos <= teto:
            return nome
    return ESCALAS[tipo]["faixas"][-1][1]


# ------------------------------------------------------------------ automations
AUTOMACOES = [
    ("lembrete", "Lembrete antes da sessão", "WhatsApp 24 horas e 1 hora antes, com o link da sala e o botão para confirmar."),
    ("escala", "Aviso de piora", "Quando o PHQ-9 ou o GAD-7 sobe 4 pontos ou mais desde a última resposta, ou o humor registrado é 3 ou menos."),
    ("questionario", "Questionário a cada 4 semanas", "Envia o PHQ-9 ou o GAD-7 do paciente quando a última resposta tem mais de 28 dias."),
    ("cobranca", "Cobrança de atraso", "Mensagem com o Pix 3 dias depois do vencimento."),
    ("recibo", "Comprovante de pagamento", "Enviado por e-mail quando o pagamento é registrado. Não substitui o recibo do Receita Saúde, que é o que vale no Imposto de Renda."),
    ("espera", "Lista de espera", "Quando uma sessão é desmarcada, oferece o horário para a primeira pessoa da lista."),
    ("followup", "Follow-up de quem sumiu", "Mensagem para quem está sem sessão há 21 dias e sem nada marcado."),
    ("trajetoria", "Melhora abaixo do esperado", "Aviso quando, depois de 6 semanas, o questionário do paciente caiu menos de 20% desde a primeira resposta. Monitorar e conversar sobre o processo ajuda quem não está melhorando."),
    ("pedido", "Resposta a quem pede horário", "Mensagem para quem deixa o contato pela sua página: o pedido chegou e você responde em breve."),
    ("alta", "Contato depois da alta", "Mensagem 3 meses depois da alta, só para quem aceitou ser procurado."),
    ("receita", "Lembrete do Receita Saúde", "No começo do mês, avisa quantos recibos do mês anterior ainda faltam emitir no Receita Saúde."),
]


def ligada(chave: str) -> bool:
    v = db.value("SELECT ligada FROM automations WHERE chave = ?", chave)
    return bool(v) if v is not None else True


def once(c, chave: str) -> bool:
    """True the first time a key is seen: each reminder, charge or follow-up goes out once."""
    if c.execute("SELECT 1 FROM automation_runs WHERE chave = ?", (chave,)).fetchone():
        return False
    c.execute("INSERT INTO automation_runs (chave, quando) VALUES (?, ?)", (chave, iso(db.now())))
    return True


def primeiro_nome(nome: str) -> str:
    return (nome or "").split(" ")[0]


def psicologo() -> str:
    nome = db.value("SELECT nome FROM profile WHERE id = 1") or ""
    return nome.strip() or "seu psicólogo"


# The messages the consultório sends. The psychologist rewrites any of them (Configurações, Mensagens);
# the {words} in braces are filled in for each patient.
MENSAGENS = {
    "convite": ("Convite para o consultório online", "Quando você gera o link de acesso de um paciente",
                "Oi, {nome}. Este é o link para criar o seu acesso ao {consultorio}: {link} Ele vale por 7 dias e funciona uma vez."),
    "cadastro": ("Boas-vindas", "Quando um paciente é cadastrado",
                 "Oi, {nome}. Aqui está o seu acesso ao consultório online de {psicologo}: a anamnese e o contrato de atendimento online estão lá para você preencher antes da primeira sessão."),
    "marcada": ("Sessão marcada", "Quando você marca uma sessão",
                "Oi, {nome}. Sua sessão com {psicologo} ficou para {quando}. O link da sala chega no lembrete."),
    "lembrete24": ("Lembrete da sua sessão", "24 horas antes da sessão",
                   "Oi, {nome}. Lembrete da sua sessão com {psicologo} {quando}. Responda 1 para confirmar ou 2 para remarcar."),
    "lembrete1h": ("Sua sessão começa em 1 hora", "1 hora antes da sessão",
                   "Oi, {nome}. Sua sessão com {psicologo} é às {hora}. A sala de espera abre 10 minutos antes, pelo link do seu acesso."),
    "tarefa": ("Nova tarefa", "Quando você envia uma tarefa",
               "Oi, {nome}. {Psicologo} enviou uma tarefa: {titulo}. Ela está no seu acesso."),
    "cobranca": ("Pagamento em aberto", "3 dias depois do vencimento, e quando você cobra",
                 "Oi, {nome}. A {descricao} ficou em aberto. {pix} Se já pagou, pode ignorar esta mensagem."),
    "followup": ("Como você está?", "Para quem está sem sessão há 21 dias",
                 "Oi, {nome}. Faz um tempo desde a nossa última sessão e queria saber como você está. Se quiser voltar, é só responder esta mensagem."),
    "pedido": ("Recebi o seu contato", "Quando alguém deixa o contato pela sua página",
               "Oi, {nome}. Aqui é {psicologo}, recebi o seu contato pela minha página. Respondo por aqui para combinarmos um horário."),
    "alta": ("Como você está?", "3 meses depois da alta, para quem aceitou",
             "Oi, {nome}. Faz três meses que encerramos o nosso processo e queria saber como você está. Se quiser conversar, é só responder."),
}
CAMPOS_MSG = {"nome": "primeiro nome do paciente", "psicologo": "seu nome", "consultorio": "nome do consultório",
              "quando": "dia e hora da sessão", "hora": "hora da sessão", "titulo": "nome da tarefa",
              "descricao": "a cobrança", "pix": "valor e chave Pix", "link": "o link do convite"}

# The consultório's own contract, when the psychologist writes one (Configurações, Atendimento).
CONTRATO_PADRAO = ("As sessões são por vídeo, com {duracao} minutos, em ambiente reservado dos dois lados. O que é dito fica em sigilo, "
                   "salvo risco à sua vida ou à de outra pessoa. Desmarcações com menos de {antecedencia} horas de antecedência são cobradas. "
                   "Seus dados ficam guardados por {psicologo} pelo prazo que o Conselho Federal de Psicologia exige.")


def contrato() -> tuple[str, str | None]:
    """The contract as the patient reads it, and when it last changed (a newer one is accepted again)."""
    p = db.row("SELECT contrato_texto, contrato_em, duracao, antecedencia_cancelamento FROM profile WHERE id = 1") or {}
    base = (p.get("contrato_texto") or "").strip() or CONTRATO_PADRAO
    v = _Lacuna(psicologo=psicologo(), duracao=p.get("duracao") or 50, antecedencia=p.get("antecedencia_cancelamento") or 0)
    try:
        return base.format_map(v), p.get("contrato_em")
    except (ValueError, IndexError):
        return base, p.get("contrato_em")


class _Lacuna(dict):
    def __missing__(self, k):  # a {word} the psychologist made up stays as written
        return "{" + k + "}"


def texto(chave: str, nome: str, **v) -> str:
    """The consultório's own wording for a message, or the default."""
    proprio = db.loads(db.value("SELECT mensagens FROM profile WHERE id = 1"), {}).get(chave, "").strip()
    psi = psicologo()
    consultorio = (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip() or f"consultório online de {psi}"
    campos = _Lacuna(nome=primeiro_nome(nome), psicologo=psi, Psicologo=psi[0].upper() + psi[1:], consultorio=consultorio, **v)
    try:
        return (proprio or MENSAGENS[chave][2]).format_map(campos)
    except (ValueError, IndexError):  # a stray brace in the text: send it as written
        return proprio or MENSAGENS[chave][2]


def assunto(chave: str) -> str:
    return MENSAGENS[chave][0]


def enviar(c, patient_id: int | None, canal: str, assunto: str, texto: str, origem: str, para: str = "") -> None:
    """`para` names who gets it when that person is not a patient yet (someone on the waiting list)."""
    c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, para) VALUES (?, ?, ?, ?, ?, ?, ?)",
              (patient_id, canal, assunto, texto, origem, iso(db.now()), para))


def alertar(c, tipo: str, titulo: str, texto: str, patient_id: int | None = None, link: str = "") -> None:
    c.execute("INSERT INTO alerts (tipo, titulo, texto, patient_id, link, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
              (tipo, titulo, texto, patient_id, link, iso(db.now())))


def hhmm(s: str) -> str:
    return s[11:16]


DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]


def quando_txt(inicio: str, ref: datetime | None = None) -> str:
    d = datetime.fromisoformat(inicio)
    ref = ref or db.now()
    if d.date() == ref.date():
        dia = "hoje"
    elif d.date() == (ref + timedelta(days=1)).date():
        dia = "amanhã"
    else:
        dia = f"{DIAS[d.weekday()]}, {d.day:02d}/{d.month:02d}"
    return f"{dia} às {d.strftime('%H:%M')}"


def pix_texto(valor: float) -> str:
    chave = db.value("SELECT chave_pix FROM profile WHERE id = 1") or ""
    return f"Pix de {reais(valor)}" + (f" para a chave {chave}." if chave else ".")


def reais(v: float) -> str:
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return "R$ " + (s[:-3] if s.endswith(",00") else s)


_ultima: dict[str, float] = {}  # time.monotonic() of the last run, per consultório file


def em_dia(segundos: float = 30) -> None:
    """Run the automations unless they ran in the last few seconds (the overview asks every 30 s per open tab)."""
    if time.monotonic() - _ultima.get(str(db.db_path()), 0.0) >= segundos:
        run_automations()


def esquecer_ultima() -> None:
    _ultima.pop(str(db.db_path()), None)


def run_automations() -> int:
    """Everything due now, once. Called every minute and by the overview when the last run is old."""
    _ultima[str(db.db_path())] = time.monotonic()
    agora = db.now()
    feitos = 0
    with db.tx() as c:
        if ligada("lembrete"):
            for a in c.execute(
                "SELECT a.id, a.inicio, p.id pid, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                "WHERE a.status IN ('agendada', 'confirmada') AND a.inicio > ? AND a.inicio <= ?",
                (iso(agora), iso(agora + timedelta(hours=24))),
            ).fetchall():
                ini = datetime.fromisoformat(a["inicio"])
                faltam = ini - agora
                if faltam <= timedelta(minutes=60):
                    if once(c, f"lembrete1h:{a['id']}"):
                        enviar(c, a["pid"], "WhatsApp", assunto("lembrete1h"),
                               texto("lembrete1h", a["nome"], hora=ini.strftime("%H:%M"), quando=quando_txt(a["inicio"], agora)), "lembrete")
                        log(c, "auto", MARCA, f"Lembrete de 1 hora enviado para {a['nome']}.")
                        feitos += 1
                elif once(c, f"lembrete24:{a['id']}"):
                    enviar(c, a["pid"], "WhatsApp", assunto("lembrete24"),
                           texto("lembrete24", a["nome"], quando=quando_txt(a["inicio"], agora), hora=ini.strftime("%H:%M")), "lembrete")
                    log(c, "auto", MARCA, f"Lembrete enviado para {a['nome']}: sessão {quando_txt(a['inicio'], agora)}.")
                    feitos += 1

        if ligada("cobranca"):
            limite = (agora - timedelta(days=3)).date().isoformat()
            for ch in c.execute(
                "SELECT ch.id, ch.valor, ch.descricao, ch.vencimento, p.id pid, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id "
                "WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.cobrado_em IS NULL AND ch.vencimento <= ?",
                (limite,),
            ).fetchall():
                c.execute("UPDATE charges SET cobrado_em = ? WHERE id = ?", (iso(agora), ch["id"]))
                enviar(c, ch["pid"], "WhatsApp", assunto("cobranca"),
                       texto("cobranca", ch["nome"], descricao=ch["descricao"].lower(), pix=pix_texto(ch["valor"])), "cobranca")
                log(c, "auto", MARCA, f"Cobrança com Pix enviada para {ch['nome']}: {reais(ch['valor'])}, vencida em {fmt_dia(ch['vencimento'])}.")
                feitos += 1

        if ligada("followup"):
            corte = iso(agora - timedelta(days=21))
            onde, ks = _filtro("followup")  # psicanálise and others leave the absence to the patient
            for p in c.execute(
                "SELECT p.id, p.nome, MAX(a.inicio) ultima FROM patients p JOIN appointments a ON a.patient_id = p.id AND a.status = 'realizada' "
                f"WHERE p.status = 'ativo' AND {onde} AND NOT EXISTS (SELECT 1 FROM appointments f WHERE f.patient_id = p.id "
                "AND f.status IN ('agendada', 'confirmada') AND f.inicio > ?) GROUP BY p.id HAVING MAX(a.inicio) < ?",
                (*ks, iso(agora), corte),
            ).fetchall():
                if once(c, f"followup:{p['id']}:{p['ultima'][:10]}"):
                    dias = (agora - datetime.fromisoformat(p["ultima"])).days
                    enviar(c, p["id"], "WhatsApp", assunto("followup"), texto("followup", p["nome"]), "followup")
                    log(c, "auto", MARCA, f"Follow-up enviado para {p['nome']}, sem sessão há {dias} dias.")
                    alertar(c, "aviso", f"{p['nome']} está sem sessão há {dias} dias",
                            "O follow-up foi enviado. Se a pessoa responder, marque um horário na agenda.", p["id"], f"/pacientes/{p['id']}")
                    feitos += 1

        if ligada("questionario"):
            corte = (agora - timedelta(days=28)).date().isoformat()
            onde, ks = _filtro("questionarios")  # only approaches that measure with questionnaires
            for p in c.execute(
                f"SELECT p.id, p.nome, p.escala FROM patients p WHERE p.status = 'ativo' AND {onde} "
                "AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.status = 'realizada') "
                "AND NOT EXISTS (SELECT 1 FROM scales s WHERE s.patient_id = p.id AND s.data > ?) "
                "AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.patient_id = p.id AND t.feita_em IS NULL AND t.titulo LIKE 'Responder %')",
                (*ks, corte),
            ).fetchall():
                if once(c, f"questionario:{p['id']}:{agora.date().isoformat()[:7]}"):
                    c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em) VALUES (?, ?, ?, ?)",
                              (p["id"], f"Responder {p['escala']}", ESCALAS[p["escala"]]["sobre"] + ", leva 2 minutos.", iso(agora)))
                    enviar(c, p["id"], "WhatsApp", "Questionário do mês",
                           f"Oi, {primeiro_nome(p['nome'])}. Quando puder, responda o questionário do mês no seu acesso. Leva 2 minutos.", "questionario")
                    log(c, "auto", MARCA, f"{p['escala']} enviado para {p['nome']}.")
                    feitos += 1

        if ligada("trajetoria"):
            onde, ks = _filtro("questionarios")
            pac = {r["id"]: r for r in c.execute(f"SELECT p.id, p.nome, p.escala FROM patients p WHERE p.status = 'ativo' AND {onde}", ks).fetchall()}
            medidas: dict[int, list] = {}
            for e in c.execute("SELECT s.patient_id, s.data, s.pontos FROM scales s JOIN patients p ON p.id = s.patient_id AND s.tipo = p.escala ORDER BY s.data, s.id"):
                if e["patient_id"] in pac:
                    medidas.setdefault(e["patient_id"], []).append((e["data"], e["pontos"]))
            for pid, lista in medidas.items():
                t = trajetoria(lista)
                if t and once(c, f"trajetoria:{pid}:{agora.date().isoformat()[:7]}"):
                    p = pac[pid]
                    alertar(c, "aviso", f"{p['nome']} está melhorando menos que o esperado",
                            f"O {p['escala']} foi de {t['inicio']} para {t['atual']} em {t['semanas']} semanas, menos de 20% de queda. "
                            "Vale conversar sobre o processo, rever a formulação e os objetivos, ou pensar num encaminhamento.", pid, f"/pacientes/{pid}?aba=medidas")
                    feitos += 1

        if ligada("alta"):
            for p in c.execute("SELECT id, nome FROM patients WHERE status = 'alta' AND alta_followup_em IS NOT NULL AND alta_followup_em <= ?",
                               (agora.date().isoformat(),)).fetchall():
                if once(c, f"alta:{p['id']}"):
                    enviar(c, p["id"], "WhatsApp", assunto("alta"), texto("alta", p["nome"]), "alta")
                    log(c, "auto", MARCA, f"Mensagem de 3 meses depois da alta enviada para {p['nome']}.")
                    alertar(c, "ok", f"Três meses da alta de {p['nome']}", "A mensagem perguntando como a pessoa está foi enviada.", p["id"], f"/pacientes/{p['id']}")
                    feitos += 1

        if ligada("receita"):
            mes_ant = (agora.date().replace(day=1) - timedelta(days=1)).isoformat()[:7]
            faltam = c.execute("SELECT COUNT(*) FROM charges WHERE substr(pago_em, 1, 7) = ? AND receita_em IS NULL AND cancelada_em IS NULL",
                               (mes_ant,)).fetchone()[0]
            if faltam and once(c, f"receita:{mes_ant}"):
                alertar(c, "aviso", f"{faltam} {'recibo' if faltam == 1 else 'recibos'} de {MESES[int(mes_ant[5:]) - 1]} para emitir no Receita Saúde",
                        "Desde 2025, o recibo que vale no Imposto de Renda do paciente é o do Receita Saúde, no aplicativo da Receita Federal. "
                        "Os dados de cada um estão prontos para copiar no Financeiro.", None, "/financeiro?aba=receita")
                feitos += 1
    return feitos


MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]


def trajetoria(medidas: list[tuple[str, int]]) -> dict | None:
    """A simple, open rule for "not on track": 6 weeks or more since the first answer, a first answer at
    moderate or above (10+), and less than 20% fall since then. It is a reminder to look, not a prediction."""
    if len(medidas) < 3:
        return None
    (d0, p0), (d1, p1) = medidas[0], medidas[-1]
    semanas = (date.fromisoformat(d1) - date.fromisoformat(d0)).days // 7
    if semanas >= 6 and p0 >= 10 and p1 > p0 * 0.8:
        return {"inicio": p0, "atual": p1, "semanas": semanas}
    return None


def passo_agenda(dur: int) -> int:
    """Minutes between the starts of two sessions: the hour for sessions up to 50 minutes."""
    return 60 if dur <= 50 else int(math.ceil((dur + 10) / 30) * 30)


def horarios_livres(dias: int = 14, minimo_horas: float = 0, ignorar: int | None = None, de: datetime | None = None) -> list[str]:
    """Every free start in the working hours of the next days: no session, no block, not at lunch,
    not sooner than `minimo_horas` from now. The same list feeds the public page, the patient's
    rescheduling and the "free this week" post."""
    p = db.row("SELECT horarios, duracao FROM profile WHERE id = 1") or {}
    h = db.loads(p.get("horarios"), {}) or {}
    dur = int(p.get("duracao") or 50)
    passo = passo_agenda(dur)
    agora = de or db.now()
    cedo = agora + timedelta(hours=minimo_horas)
    fim_janela = agora.date() + timedelta(days=dias)
    ocupado = [(datetime.fromisoformat(a["inicio"]), datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"]))
               for a in db.rows("SELECT id, inicio, duracao FROM appointments WHERE status IN ('agendada', 'confirmada', 'realizada') "
                                "AND inicio >= ? AND inicio < ?", agora.date().isoformat(), (fim_janela + timedelta(days=1)).isoformat())
               if a["id"] != ignorar]
    ocupado += [(datetime.fromisoformat(b["inicio"]), datetime.fromisoformat(b["fim"]))
                for b in db.rows("SELECT inicio, fim FROM blocks WHERE fim >= ? AND inicio < ?", agora.date().isoformat(), (fim_janela + timedelta(days=1)).isoformat())]
    hm = lambda d, s: datetime.combine(d, datetime.strptime(s, "%H:%M").time())
    out: list[str] = []
    for i in range(dias + 1):
        dia = agora.date() + timedelta(days=i)
        if dia.weekday() not in h.get("dias", []):
            continue
        t, fim = hm(dia, h.get("inicio", "08:00")), hm(dia, h.get("fim", "20:00"))
        almoco = [hm(dia, x) for x in h.get("intervalo") or []]
        while t + timedelta(minutes=dur) <= fim:
            s_fim = t + timedelta(minutes=dur)
            livre = t >= cedo and not (len(almoco) == 2 and t < almoco[1] and almoco[0] < s_fim)
            if livre and not any(a < s_fim and t < b for a, b in ocupado):
                out.append(iso(t))
            t += timedelta(minutes=passo)
    return out


def limpeza() -> bool:
    """Once a day: drop what only grows and nobody reads any more. The prontuário, sessions,
    payments and questionnaires are never touched (CFP: at least 5 years)."""
    agora = db.now()
    hoje = agora.date().isoformat()
    if db.value("SELECT valor FROM meta WHERE chave = 'limpeza'") == hoje:
        return False
    with db.tx() as c:
        c.execute("DELETE FROM outbox WHERE quando < ?", (iso(agora - timedelta(days=180)),))
        c.execute("DELETE FROM activity WHERE quando < ?", (iso(agora - timedelta(days=365)),))
        c.execute("DELETE FROM alerts WHERE resolvido_em IS NOT NULL AND resolvido_em < ?", (iso(agora - timedelta(days=180)),))
        # reminders are for one session and questionnaires for one month: their keys can go once that is over
        c.execute("DELETE FROM automation_runs WHERE (chave LIKE 'lembrete%' AND quando < ?) OR (chave LIKE 'questionario:%' AND quando < ?)",
                  (iso(agora - timedelta(days=30)), iso(agora - timedelta(days=62))))
        # transcripts whose period ended (the psychologist chose it when turning them on)
        c.execute("DELETE FROM transcricoes WHERE apagar_em IS NOT NULL AND apagar_em < ?", (iso(agora),))
        c.execute("INSERT INTO meta (chave, valor) VALUES ('limpeza', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", (hoje,))
    db.connect().execute("PRAGMA optimize")
    return True


def abordagens_do_consultorio() -> list[str]:
    return abordagens.do_consultorio(db.value("SELECT abordagens FROM profile WHERE id = 1"))


def definir_abordagens(c, lista: list[str]) -> list[str]:
    """The consultório's approaches (the first is the main one). A patient in an approach that is no
    longer offered, or in none, moves to the main one: every patient always has one of the list."""
    lista = abordagens.valida(lista) or [abordagens.PADRAO]
    nomes = ", ".join(abordagens.ABORDAGENS[k]["curto"] for k in lista)
    c.execute("UPDATE profile SET abordagens = ?, abordagem = ? WHERE id = 1", (json.dumps(lista), nomes))
    c.execute(f"UPDATE patients SET abordagem = ? WHERE abordagem NOT IN ({', '.join('?' * len(lista))})", (lista[0], *lista))
    return lista


def _filtro(recurso: str) -> tuple[str, list[str]]:
    """SQL for "the patient's approach has this resource switched on"."""
    ks = abordagens.com_recurso(recurso) or ["-"]
    return f"p.abordagem IN ({', '.join('?' * len(ks))})", ks


def fmt_dia(d: str) -> str:
    return f"{d[8:10]}/{d[5:7]}"


def dia_hora(inicio: str) -> str:
    """A fixed date for text that stays (an alert, the log): "quinta, 15/10 às 14:00", never "amanhã"."""
    d = datetime.fromisoformat(inicio)
    return f"{DIAS[d.weekday()]}, {d.day:02d}/{d.month:02d} às {d.strftime('%H:%M')}"


# ------------------------------------------------------------------ events that trigger rules
def depois_da_escala(c, patient_id: int, nome: str, tipo: str, pontos: int, respostas: list[int]) -> None:
    anterior = c.execute(
        "SELECT pontos FROM scales WHERE patient_id = ? AND tipo = ? ORDER BY data DESC, id DESC LIMIT 1 OFFSET 1",
        (patient_id, tipo),
    ).fetchone()
    # item 9 of the PHQ-9 is about self-harm: always alert, whatever the automations say
    if tipo == "PHQ-9" and len(respostas) == 9 and respostas[8] > 0:
        alertar(c, "risco", f"{nome} marcou o item 9 do PHQ-9",
                "Pensamentos de se ferir. Entre em contato hoje e revise o plano de crise.", patient_id, f"/pacientes/{patient_id}")
    if anterior and ligada("escala") and pontos - anterior["pontos"] >= 4:
        alertar(c, "risco", f"{tipo} de {primeiro_nome(nome)} subiu {pontos - anterior['pontos']} pontos",
                f"Foi de {anterior['pontos']} para {pontos} ({faixa(tipo, pontos)}). Vale olhar antes da próxima sessão.",
                patient_id, f"/pacientes/{patient_id}")


def depois_do_humor(c, patient_id: int, nome: str, valor: int) -> None:
    if valor <= 3 and ligada("escala"):  # whatever the approach: a very low mood is always worth a look
        alertar(c, "risco", f"{primeiro_nome(nome)} registrou humor {valor} de 10",
                f"Registrado às {db.now().strftime('%H:%M')}. Vale um contato antes da próxima sessão.", patient_id, f"/pacientes/{patient_id}")


def depois_do_pagamento(c, charge_id: int) -> None:
    ch = c.execute("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.id = ?", (charge_id,)).fetchone()
    if ch and ligada("recibo") and not ch["recibo_em"]:
        emitir_recibo(c, ch, "auto")


def emitir_recibo(c, ch, tipo: str) -> None:
    c.execute("UPDATE charges SET recibo_em = ? WHERE id = ?", (iso(db.now()), ch["id"]))
    prof = c.execute("SELECT nome, crp FROM profile WHERE id = 1").fetchone()
    quem = (prof["nome"] or "Psicólogo(a)") + (f", CRP {prof['crp']}" if prof["crp"] else "")
    enviar(c, ch["patient_id"], "E-mail", "Comprovante de pagamento",
           f"Recebi de {ch['nome']} a quantia de {reais(ch['valor'])}, referente à {ch['descricao'].lower()}. {quem}. "
           "O recibo para o Imposto de Renda é emitido pelo Receita Saúde.", "recibo")
    log(c, tipo, MARCA if tipo == "auto" else (prof["nome"] or "Psicólogo"), f"Comprovante enviado para {ch['nome']} ({reais(ch['valor'])}).")


def depois_do_cancelamento(c, appt) -> None:
    if not ligada("espera"):
        return
    w = c.execute("SELECT * FROM waitlist ORDER BY criado_em, id LIMIT 1").fetchone()
    if not w:
        return
    enviar(c, None, "WhatsApp", "Abriu um horário",
           f"Oi, {primeiro_nome(w['nome'])}. Abriu um horário {quando_txt(appt['inicio'])} com {psicologo()}. Quer ficar com ele?", "espera")
    log(c, "auto", MARCA, f"Ofereceu o horário de {quando_txt(appt['inicio'])} para {w['nome']}, da lista de espera.")
    alertar(c, "ok", f"Horário oferecido para {w['nome']}",
            f"Abriu {quando_txt(appt['inicio'])}. Se a pessoa aceitar, marque pela lista de espera.", None, f"/pacientes?aba=espera&w={w['id']}&h={appt['inicio']}")


# ------------------------------------------------------------------ charges
def charge_status(ch: dict, hoje: str | None = None) -> str:
    hoje = hoje or db.now().date().isoformat()
    if ch.get("cancelada_em"):
        return "cancelada"
    if ch.get("pago_em"):
        return "pago"
    if ch["vencimento"] < hoje:
        return "atrasado"
    return "pendente"
