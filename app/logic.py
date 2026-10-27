"""What the consultório does on its own and the rules every screen shares: a charge's state,
the questionnaires and their scores, the automations and the messages they write.

A message the platform prepares is written to the outbox. Navid's WhatsApp (whatsapp.py) sends the reminders and
charges of the patients who agreed, and the server's e-mail (emails_da_fila) the receipts; everything else, and all of
it on a server without them, goes from the psychologist's own WhatsApp or e-mail (Pendências, Automações, Mensagens)."""

import json
import math
import os
import re
import time
from datetime import date, datetime, timedelta

from . import abordagens, db, envio, questionarios
from .db import iso, log

MARCA = "Navid"  # the platform's name, as it signs the automatic entries in the day's record

# ------------------------------------------------------------------ questionnaires
# the two that can follow a patient over time (sent every 4 weeks, the trajectory, the "piora" alert);
# every other questionnaire, ready or the psychologist's own, is in questionarios.py
ESCALAS = {k: questionarios.PRONTOS[k] for k in ("PHQ-9", "GAD-7")}


def faixa(tipo: str, pontos: int) -> str:
    return questionarios.faixa(tipo, pontos)


# ------------------------------------------------------------------ confirming the sessions by hand
# When the psychologist sends the confirmation from the day's list: on the day, the day before, or the day before only
# for morning sessions (before noon), so nobody gets the message at 7am for an 8am session.
CONFIRMAR = {"dia": "No dia da sessão", "vespera": "Um dia antes", "manha": "Sessões da manhã um dia antes, as outras no dia"}
CONFIRMAR_PADRAO = "manha"


def confirmar_quando() -> str:
    v = db.value("SELECT confirmar_quando FROM profile WHERE id = 1")
    return v if v in CONFIRMAR else CONFIRMAR_PADRAO


def confirma_na_vespera(inicio: str, regra: str | None = None) -> bool:
    """Whether the session starting at `inicio` is confirmed the day before."""
    regra = regra or confirmar_quando()
    return regra == "vespera" or (regra == "manha" and int(inicio[11:13]) < 12)


# ------------------------------------------------------------------ automations
# Each rule says what really happens: the message is prepared, and who sends it depends on the server (automacoes()).
AUTOMACOES = [
    ("lembrete", "Lembrete antes da sessão", "Fica pronto 24 horas e 1 hora antes, para você enviar pelo seu WhatsApp. A confirmação aparece nas Pendências do dia."),
    ("escala", "Aviso de piora", "Quando o PHQ-9 ou o GAD-7 sobe 4 pontos ou mais desde a última resposta, ou o humor registrado é 3 ou menos."),
    ("questionario", "Questionário a cada 4 semanas", "Põe o PHQ-9 ou o GAD-7 no acesso do paciente quando a última resposta tem mais de 28 dias, com uma mensagem pronta para avisar."),
    ("cobranca", "Cobrança de atraso", "Fica pronta 3 dias depois do vencimento, com o Pix, para você enviar pelas Pendências."),
    ("recibo", "Comprovante de pagamento", "Fica pronto quando o pagamento é registrado, para você enviar por e-mail ou WhatsApp em Mensagens. Não substitui o recibo do Receita Saúde, que é o que vale no Imposto de Renda."),
    ("espera", "Lista de espera", "Quando uma sessão é desmarcada, prepara a mensagem que oferece o horário à primeira pessoa da lista e avisa você."),
    ("followup", "Mensagem para quem está sem sessão", "Prepara uma mensagem para quem está sem sessão há 21 dias e sem nada marcado, e avisa você."),
    ("trajetoria", "Melhora abaixo do esperado", "Aviso quando, depois de 6 semanas, o questionário do paciente caiu menos de 20% desde a primeira resposta. Monitorar e conversar sobre o processo ajuda quem não está melhorando."),
    ("pedido", "Resposta a quem pede horário", "Prepara a resposta para quem deixa o contato pela sua página: o pedido chegou e você responde em breve."),
    ("alta", "Contato depois da alta", "Prepara uma mensagem 3 meses depois da alta, só para quem aceitou ser procurado."),
    ("receita", "Lembrete do Receita Saúde", "No começo do mês, avisa quantos recibos do mês anterior ainda faltam emitir no Receita Saúde."),
]
# with Navid's WhatsApp on (whatsapp.py) or the server's e-mail set up (envio.py), these go out by themselves
AUTOMACOES_ZAP = {
    "lembrete": "Sai sozinho pelo WhatsApp do Navid 24 horas e 1 hora antes, com o botão para confirmar, para quem aceitou. Para os outros, fica pronto para você enviar.",
    "cobranca": "Sai sozinha pelo WhatsApp do Navid 3 dias depois do vencimento, para quem aceitou. Para os outros, fica pronta com o Pix nas Pendências.",
}
AUTOMACAO_EMAIL = ("recibo", "Sai por e-mail quando o pagamento é registrado. Sem e-mail no cadastro, fica em Mensagens para você enviar. "
                             "Não substitui o recibo do Receita Saúde, que é o que vale no Imposto de Renda.")
# the messages each rule prepares (Configurações, Mensagens): the rules show them and link to them
MENSAGENS_DA_REGRA = {"lembrete": ["lembrete24", "lembrete1h"], "questionario": ["questionario_mes"], "cobranca": ["cobranca"], "recibo": ["recibo"],
                      "espera": ["espera"], "followup": ["followup"], "pedido": ["pedido"], "alta": ["alta"]}


def automacoes() -> list[tuple[str, str, str]]:
    """The rules, each saying how its message leaves on this server."""
    from . import whatsapp  # it imports this module
    zap = whatsapp.ligado()
    out = []
    for k, t, d in AUTOMACOES:
        if zap and k in AUTOMACOES_ZAP:
            d = AUTOMACOES_ZAP[k]
        elif k == AUTOMACAO_EMAIL[0] and envio.status()["email"]:
            d = AUTOMACAO_EMAIL[1]
        out.append((k, t, d))
    return out


def ligada(chave: str) -> bool:
    v = db.value("SELECT ligada FROM automations WHERE chave = ?", chave)
    return bool(v) if v is not None else True


def ja_avisada(c, aid: int, inicio: datetime) -> None:
    """The booking (or the new time) was just told to the patient, with the way in: a reminder due within the day (or
    the hour) would only repeat it, so it is counted as gone."""
    falta = inicio - db.now()
    if falta <= timedelta(hours=24):
        once(c, f"lembrete24:{aid}")
    if falta <= timedelta(minutes=70):
        once(c, f"lembrete1h:{aid}")


def once(c, chave: str) -> bool:
    """True the first time a key is seen: each reminder, charge or follow-up goes out once."""
    if c.execute("SELECT 1 FROM automation_runs WHERE chave = ?", (chave,)).fetchone():
        return False
    c.execute("INSERT INTO automation_runs (chave, quando) VALUES (?, ?)", (chave, iso(db.now())))
    return True


_TITULOS = {"dr", "dra", "psi", "psic", "prof", "profa", "profª", "me", "ma", "sr", "sra", "srª"}


def primeiro_nome(nome: str) -> str:
    """The first name, past a title written before it ("Dra. Helena Duarte" -> "Helena")."""
    p = (nome or "").split()
    return p[1] if len(p) > 1 and p[0].rstrip(".").lower() in _TITULOS else (p[0] if p else "")


def psicologo() -> str:
    nome = db.value("SELECT nome FROM profile WHERE id = 1") or ""
    return nome.strip() or "quem atende você"


# The messages the consultório sends. The psychologist rewrites any of them (Configurações, Mensagens);
# the {words} in braces are filled in for each patient.
MENSAGENS = {
    "convite": ("Convite para criar o acesso", "Quando você gera o link de acesso de um paciente",
                # the link on a line of its own (WhatsApp shows it whole); what it is for and what it asks, before it
                "Oi, {nome}! Aqui é {psicologo}. As nossas sessões por vídeo acontecem no espaço de {consultorio}. Crie a sua conta "
                "por este link (leva 2 minutos: você usa o seu e-mail e cria uma senha):\n{link}\nO link vale por 7 dias."),
    "cadastro": ("Boas-vindas", "Quando um paciente é cadastrado",
                 "Oi, {nome}. Boas-vindas ao espaço de {consultorio}. Em seguida mando o link para você criar o seu acesso, com o questionário inicial para preencher e o contrato para aceitar antes da primeira sessão."),
    "contrato": ("Contrato para aceitar", "Quando você envia o contrato",
                 "Oi, {nome}. {Psicologo} enviou o contrato de atendimento para você ler e aceitar. Ele está no seu acesso e leva poucos minutos."),
    "marcada": ("Sessão marcada", "Quando você marca uma sessão",
                "Oi, {nome}. Sua sessão com {psicologo} ficou para {quando}."),
    # sent by hand from the psychologist's own WhatsApp: no "reply 1 or 2" (that is the automatic template's, whatsapp.py)
    "lembrete24": ("Lembrete da sua sessão", "24 horas antes da sessão",
                   "Oi, {nome}. Passando para lembrar da nossa sessão {quando}. Pode me confirmar por aqui?"),
    "lembrete1h": ("Sua sessão começa em 1 hora", "1 hora antes da sessão",
                   "Oi, {nome}. Sua sessão com {psicologo} é hoje às {hora}. Na hora, toque aqui para entrar:\n{link}\nA sala de espera abre 10 minutos antes."),
    "tarefa": ("Nova tarefa", "Quando você envia uma tarefa",
               "Oi, {nome}. {Psicologo} enviou uma tarefa: {titulo}. Ela está no seu acesso."),
    "questionario": ("Novo questionário", "Quando você envia um questionário",
                     "Oi, {nome}. {Psicologo} enviou um questionário para você responder: {questionario}. Ele está no seu acesso e leva poucos minutos."),
    "questionario_mes": ("Questionário do mês", "A cada 4 semanas, para quem responde o PHQ-9 ou o GAD-7",
                         "Oi, {nome}. Quando puder, responda o questionário do mês no seu acesso. Leva 2 minutos."),
    "cobranca": ("Pagamento em aberto", "3 dias depois do vencimento, e quando você cobra",
                 "Oi, {nome}. O pagamento de {valor} ({descricao}) venceu em {vencimento} e ainda está em aberto. {pix} Se já pagou, pode ignorar esta mensagem."),
    "recibo": ("Comprovante de pagamento", "Quando um pagamento é registrado",
               "Recebi de {paciente} a quantia de {valor}, referente à {descricao}. {assinatura}. "
               "O recibo para o Imposto de Renda é emitido pelo Receita Saúde."),
    "espera": ("Abriu um horário", "Quando uma sessão é desmarcada, para a primeira pessoa da lista de espera",
               "Oi, {nome}. Abriu um horário {quando} com {psicologo}. Quer ficar com ele?"),
    "followup": ("Como você está?", "Para quem está sem sessão há 21 dias",
                 "Oi, {nome}. Faz um tempo desde a nossa última sessão e queria saber como você está. Se quiser voltar, é só responder esta mensagem."),
    "pedido": ("Recebi o seu contato", "Quando alguém deixa o contato pela sua página",
               "Oi, {nome}. Aqui é {psicologo}, recebi o seu contato pela minha página. Respondo por aqui para combinarmos um horário."),
    "alta": ("Notícias depois da alta", "3 meses depois da alta, para quem aceitou",
             "Oi, {nome}. Faz três meses que encerramos o nosso processo e queria saber como você está. Se quiser conversar, é só responder."),
}
CONVITE_PRESENCIAL = MENSAGENS["convite"][2].replace("As nossas sessões por vídeo acontecem no espaço de {consultorio}.",
                                                      "No espaço de {consultorio} ficam os nossos horários e o que eu enviar para você.")
# the welcome promises only what is on its way: the questionário inicial when it is on, the contract when it goes
CADASTRO_SEM = "Oi, {nome}. Boas-vindas ao espaço de {consultorio}. Em seguida mando o link para você criar o seu acesso"
CADASTRO_FIM = {(True, True): MENSAGENS["cadastro"][2].removeprefix(CADASTRO_SEM),
                (True, False): ", com o questionário inicial para preencher antes da primeira sessão.",
                (False, True): ", com o contrato para ler e aceitar antes da primeira sessão.",
                (False, False): ", onde ficam as suas sessões."}
# a receipt for something other than a session ("Pacote de 4 sessões"): no crase
RECIBO_OUTRO = MENSAGENS["recibo"][2].replace("referente à", "referente a")
CAMPOS_MSG = {"nome": "primeiro nome do paciente", "psicologo": "seu nome", "consultorio": "nome da clínica",
              "quando": "dia e hora da sessão", "hora": "hora da sessão", "titulo": "nome da tarefa", "questionario": "nome do questionário",
              "descricao": "descrição da cobrança", "pix": "valor e chave Pix", "link": "o link do convite",
              "paciente": "nome completo do paciente", "valor": "valor pago ou cobrado", "vencimento": "dia do vencimento",
              "assinatura": "seu nome e CRP"}
# the words each message really fills, besides {nome}, {psicologo}, {Psicologo} and {consultorio}: what Configurações
# offers, previews and accepts for it (a word another message has would reach the patient as typed, braces and all)
PALAVRAS_MSG = {"convite": {"link"}, "marcada": {"quando", "hora"}, "lembrete24": {"quando", "hora"}, "lembrete1h": {"quando", "hora", "link"},
                "tarefa": {"titulo"}, "questionario": {"questionario"}, "questionario_mes": {"questionario"},
                "cobranca": {"descricao", "pix", "valor", "vencimento"}, "recibo": {"paciente", "valor", "descricao", "assinatura"},
                "espera": {"quando"}}
PALAVRAS_SEMPRE = {"nome", "psicologo", "Psicologo", "consultorio"}


def palavras_da(chave: str) -> set[str]:
    return PALAVRAS_SEMPRE | PALAVRAS_MSG.get(chave, set())


def palavras_estranhas(chave: str, texto_: str) -> list[str]:
    """The known {words} a message's text uses that this message never fills (another message's {quando} would look
    filled in the preview and reach the patient in braces). A word the psychologist made up stays as written, as before."""
    conhecidas = set(CAMPOS_MSG) | PALAVRAS_SEMPRE
    return sorted({w for w in re.findall(r"\{(\w+)\}", texto_ or "") if w in conhecidas and w not in palavras_da(chave)})


# what the app holds for the patient, said to someone who has not created the access yet (the invite comes apart)
SEM_ACESSO = {
    "tarefa": "Oi, {nome}. {Psicologo} enviou uma tarefa: {titulo}. Ela aparece no app quando você criar o seu acesso pelo convite.",
    "questionario": "Oi, {nome}. {Psicologo} enviou um questionário para você responder: {questionario}. Ele aparece no app quando você criar o seu acesso pelo convite e leva poucos minutos.",
    "contrato": "Oi, {nome}. {Psicologo} enviou o contrato de atendimento para você ler e aceitar. Ele aparece no app quando você criar o seu acesso pelo convite.",
}

class _Lacuna(dict):
    def __missing__(self, k):  # a {word} the psychologist made up stays as written
        return "{" + k + "}"


def texto(chave: str, nome: str, sem_acesso: bool = False, pid: int | None = None, padrao: str | None = None, **v) -> str:
    """The consultório's own wording for a message, or the default. `sem_acesso`: the patient has no access yet, so the
    default never says the task, questionnaire or contract "is in the app". `pid`: the patient, for a default that
    depends on them (the welcome); `padrao`: another default for this one message."""
    proprio = db.loads(db.value("SELECT mensagens FROM profile WHERE id = 1"), {}).get(chave, "").strip()
    psi = psicologo()
    # without a name of its own, the clinic is the psychologist ("Aqui é {consultorio}.")
    consultorio = (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip() or psi
    campos = _Lacuna(nome=primeiro_nome(nome), psicologo=psi, Psicologo=psi[0].upper() + psi[1:], consultorio=consultorio, **v)
    modelo = proprio or padrao or (SEM_ACESSO[chave] if sem_acesso and chave in SEM_ACESSO else padrao_msg(chave, pid))
    try:
        return modelo.format_map(campos)
    except (ValueError, IndexError):  # a stray brace in the text: send it as written
        return modelo


def presencial(pid: int) -> bool:
    """This patient's sessions happen at the consultório (contrato._modalidade: the consultório's way, narrowed by what
    the patient chose): their messages carry the address, never a video room."""
    from . import contrato  # late: it builds on this module
    p = db.row("SELECT modalidade, mostrar_endereco, end_logradouro FROM profile WHERE id = 1") or {}
    return contrato._modalidade(p, db.row("SELECT modalidade FROM patients WHERE id = ?", pid) or {}) == "presencial"


def endereco_consultorio() -> str:
    from . import contrato  # late: it builds on this module
    return contrato._endereco_consultorio(db.row("SELECT end_logradouro, end_bairro, cidade, end_uf, end_cep FROM profile WHERE id = 1") or {})


def com_link_da_sessao(texto_: str, pid: int, aid: int, convite: str | None = None) -> str:
    """The way into the session at the end of a message the psychologist sends by hand: the room's link, or, for a
    patient with no account yet, the link to create it (the room is reached through it). A text with {link} already has
    it; a text of the psychologist's own without it gets it on a line of its own. `convite`: an invite link made before
    (booking a session makes one); otherwise only one already open is used, never inviting on its own. A session at
    the consultório (`presencial`) gets the address instead."""
    from . import auth, whatsapp  # late: they build on this module
    if presencial(pid):
        onde = endereco_consultorio()
        texto_ = texto_.replace("{link}", onde)
        return texto_ if not onde or onde in texto_ else f"{texto_}\nEndereço: {onde}"
    if convite is None and not db.value("SELECT 1 FROM users WHERE patient_id = ?", pid) \
            and db.value("SELECT 1 FROM invites WHERE patient_id = ? AND usado_em IS NULL AND expira_em > ?", pid, iso(db.now())):
        convite = auth.link_convite(pid)  # the open one: nothing is written
    slug = auth.slug_atual()
    sala = f"{whatsapp._base(slug)}/paciente/sessao/{aid}?c={slug}"
    if convite:
        texto_ = texto_.replace("{link}", convite).replace(sala, convite)
        return texto_ if convite in texto_ else f"{texto_}\nPara entrar nas sessões, crie antes o seu acesso por este link (vale 7 dias):\n{convite}"
    texto_ = texto_.replace("{link}", sala)
    return texto_ if sala in texto_ else f"{texto_}\nNo dia, você entra na sala por este link:\n{sala}"


def padrao_msg(chave: str, pid: int | None = None) -> str:
    """Navid's own text for a message. The welcome names the questionário inicial only when it is on, and the contract
    only when it is waiting for the patient (`pid`) or, said in general, when it goes by itself with the sign-up."""
    if chave == "cadastro":
        from . import contrato, questionario_inicial  # late: they build on this module
        vai = bool(contrato.pendente(pid)) if pid else bool(db.value("SELECT contrato_auto FROM profile WHERE id = 1"))
        return CADASTRO_SEM + CADASTRO_FIM[(questionario_inicial.ativo(), vai)]
    if chave == "convite":  # "por vídeo" only where every session is
        from . import meusite  # late: it builds on this module
        if meusite.modalidade(db.row("SELECT modalidade, mostrar_endereco, end_logradouro FROM profile WHERE id = 1") or {}) != "online":
            return CONVITE_PRESENCIAL
    return MENSAGENS[chave][2]


def assunto(chave: str) -> str:
    return MENSAGENS[chave][0]


def tem_acesso(pid: int) -> bool:
    """The patient created the access to the app (auth.acesso says more)."""
    return bool(db.value("SELECT 1 FROM users WHERE patient_id = ?", pid))


def enviar(c, patient_id: int | None, canal: str, assunto: str, texto: str, origem: str, para: str = "", dados: dict | None = None,
           aviso: dict | None = None) -> None:
    """`para` names who gets it when that person is not a patient yet (someone on the waiting list). `dados` names the
    WhatsApp template and what it is about ({"modelo": ..., "aid": ...}): whatsapp.py sends it by itself when the
    consultório turned that on and the patient agreed; the text here stays for the manual link.
    The patient's phone also gets a notice, with a generic text of its own, when they turned notices on (push.py);
    `aviso` carries what that text needs (the session a reminder is about)."""
    if patient_id is not None and c.execute("SELECT 1 FROM patients WHERE id = ? AND status = 'arquivado'", (patient_id,)).fetchone():
        return  # an archived patient (exclusao.py) gets nothing more from the clinic
    c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, para, dados) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
              (patient_id, canal, assunto, texto, origem, iso(db.now()), para, json.dumps(dados or {})))
    if patient_id is not None:
        from . import push  # it imports auth, which imports this module
        push.ao_paciente(c, patient_id, origem, **(aviso or {}))


def alertar(c, tipo: str, titulo: str, texto: str, patient_id: int | None = None, link: str = "") -> None:
    c.execute("INSERT INTO alerts (tipo, titulo, texto, patient_id, link, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
              (tipo, titulo, texto, patient_id, link, iso(db.now())))


RISCO_EMAIL_MINUTOS = 30  # at most one e-mail of risk alerts per half hour: what comes in between goes in the next one


def riscos_por_email() -> None:
    """A risk alert also goes to the psychologist's e-mail, for when Navid isn't open. Only that there is one: who and
    what stay inside Navid, since an inbox shows on other screens and keeps everything for years. Each alert once."""
    agora = db.now()
    novos = [r["id"] for r in db.rows("SELECT id FROM alerts WHERE tipo = 'risco' AND email_em IS NULL AND resolvido_em IS NULL "
                                       "AND criado_em > ?", iso(agora - timedelta(days=1)))]
    ultimo = db.value("SELECT MAX(email_em) FROM alerts")
    if not novos or (ultimo and ultimo > iso(agora - timedelta(minutes=RISCO_EMAIL_MINUTOS))):
        return
    with db.tx() as c:  # marked first: a mail server that fails never repeats it every minute (the alert stays on the screen)
        c.executemany("UPDATE alerts SET email_em = ? WHERE id = ?", [(iso(agora), i) for i in novos])
    principal = (os.environ.get("NAVID_HOST_PRINCIPAL") or "").strip().lower()
    titulo = "Há um aviso de atenção na sua clínica" if len(novos) == 1 else f"Há {len(novos)} avisos de atenção na sua clínica"
    for email in [r["email"] for r in db.rows("SELECT email FROM users WHERE papel = 'psi'")]:
        envio.mensagem(email, "Um aviso no Navid pede a sua atenção", titulo, [
            "Um paciente registrou algo no Navid que pede a sua atenção.",
            f"Entre no Navid{f' (https://{principal})' if principal else ''}: o aviso está no alto das pendências, na tela inicial.",
            "Por sigilo, este e-mail não diz quem é nem o que foi registrado."])


def hhmm(s: str) -> str:
    return s[11:16]


DIAS = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"]


def quando_txt(inicio: str, ref: datetime | None = None) -> str:
    """"hoje às 14:00", "amanhã às 14:00": only for text made the moment it is shown or sent. Text that is kept (the
    log, the outbox, an alert) says the date with dia_hora(), or it lies the next day."""
    d = datetime.fromisoformat(inicio)
    ref = ref or db.now()
    if d.date() == ref.date():
        dia = "hoje"
    elif d.date() == (ref + timedelta(days=1)).date():
        dia = "amanhã"
    else:
        dia = f"{DIAS[d.weekday()]}, {d.day:02d}/{d.month:02d}"
    return f"{dia} às {hora_txt(d)}"


def hora_txt(d: datetime) -> str:
    """14h, 14h30: the hour as every screen says it."""
    return f"{d.hour}h" + (f"{d.minute:02d}" if d.minute else "")


SEM_PIX = "Me avise como prefere pagar."  # a charge's message without a Pix key: never a "Pix" with nowhere to pay


def pix_da_cobranca(valor: float, pid: int) -> str:
    """The Pix in a charge's message. With Asaas on, the charge's own Pix, which confirms by itself, is in the patient's
    space (asked there, never over the network from here); else the consultório's static key."""
    from . import asaas, auth, whatsapp  # late: they build on this module
    if asaas.ligado():
        slug = auth.slug_atual()
        link = auth.convite_aberto(pid) or f"{whatsapp._base(slug)}/paciente?c={slug}"
        return f"O Pix desta cobrança está no seu acesso e se confirma sozinho:\n{link}\n"
    return pix_texto(valor)


def pix_texto(valor: float) -> str:
    chave = db.value("SELECT chave_pix FROM profile WHERE id = 1") or ""
    return f"Pix de {reais(valor)} para a chave {chave}." if chave else SEM_PIX


def trocar_chave_pix(c, antes: str, depois: str) -> int:
    """The charge messages nobody sent yet carry the Pix as it was written: a new key goes into them, and a removed one
    leaves "Me avise como prefere pagar" (never a key that no longer receives). How many changed."""
    def pix(valor: float, chave: str) -> str:
        return f"Pix de {reais(valor)} para a chave {chave}." if chave else SEM_PIX
    n = 0
    for o in c.execute("SELECT o.id, o.texto, ch.valor FROM outbox o JOIN charges ch ON ch.id = json_extract(o.dados, '$.charge_id') "
                       "WHERE o.origem = 'cobranca' AND o.enviada_em IS NULL").fetchall():
        velho = pix(o["valor"], antes)
        if velho in o["texto"]:
            c.execute("UPDATE outbox SET texto = ? WHERE id = ?", (o["texto"].replace(velho, pix(o["valor"], depois)), o["id"]))
            n += 1
    return n


def descricao_msg(descricao: str) -> str:
    """A charge's description inside a sentence: "Sessão de 24/10" reads "sessão de 24/10"; anything else as typed."""
    return descricao[:1].lower() + descricao[1:] if re.match(r"sess[ãa]o\b", descricao, re.I) else descricao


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
    """Everything due now, once. Called every minute and by the overview when the last run is old. What is due is read
    first, and the write transaction opens only when something is (most minutes nothing is); once() inside it still
    guards each item. The trajectory (every questionnaire answered) and the Receita Saúde count are looked at once a day."""
    _ultima[str(db.db_path())] = time.monotonic()
    agora = db.now()
    hoje, mes = agora.date().isoformat(), agora.date().isoformat()[:7]
    # a session already confirmed gets the hour-before reminder only: the day-before one asks to confirm it
    lembretes = db.rows(
        "SELECT a.id, a.inicio, p.id pid, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE (a.status = 'agendada' OR (a.status = 'confirmada' AND a.inicio <= ?)) AND a.inicio > ? AND a.inicio <= ? "
        "AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.chave = (CASE WHEN a.inicio <= ? THEN 'lembrete1h:' ELSE 'lembrete24:' END) || a.id)",
        iso(agora + timedelta(minutes=60)), iso(agora), iso(agora + timedelta(hours=24)), iso(agora + timedelta(minutes=60))) if ligada("lembrete") else []
    cobrancas = db.rows(
        "SELECT ch.id, ch.valor, ch.descricao, ch.vencimento, p.id pid, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id "
        "WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.cobrado_em IS NULL AND ch.informado_em IS NULL AND ch.convenio_id IS NULL "
        "AND ch.vencimento <= ?",
        (agora - timedelta(days=3)).date().isoformat()) if ligada("cobranca") else []
    followups = []
    if ligada("followup"):
        onde, ks = _filtro("followup")  # psicanálise and others leave the absence to the patient
        followups = db.rows(
            "SELECT * FROM (SELECT p.id, p.nome, MAX(a.inicio) ultima FROM patients p JOIN appointments a ON a.patient_id = p.id AND a.status = 'realizada' "
            f"WHERE p.status = 'ativo' AND {onde} AND NOT EXISTS (SELECT 1 FROM appointments f WHERE f.patient_id = p.id "
            "AND f.status IN ('agendada', 'confirmada') AND f.inicio > ?) GROUP BY p.id HAVING MAX(a.inicio) < ?) q "
            "WHERE NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.chave = 'followup:' || q.id || ':' || substr(q.ultima, 1, 10))",
            *ks, iso(agora), iso(agora - timedelta(days=21)))
    questionarios_mes = []
    if ligada("questionario"):
        onde, ks = _filtro("questionarios")  # only approaches that measure with questionnaires
        questionarios_mes = db.rows(
            f"SELECT p.id, p.nome, p.escala FROM patients p WHERE p.status = 'ativo' AND {onde} "
            # four weeks into the work: never a depression questionnaire the day after the first session
            "AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND a.status = 'realizada' AND a.inicio <= ?) "
            "AND NOT EXISTS (SELECT 1 FROM scales s WHERE s.patient_id = p.id AND s.data > ?) "
            "AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.patient_id = p.id AND t.feita_em IS NULL AND t.questionario != '') "
            "AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.chave = 'questionario:' || p.id || ':' || ?) "
            # still coming: a session in the last five weeks or one ahead (a patient away gets the follow-up, not a
            # questionnaire the same minute), and an account to answer it in
            "AND EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND ((a.status = 'realizada' AND a.inicio >= ?) "
            "            OR (a.status IN ('agendada', 'confirmada') AND a.inicio > ?))) "
            "AND EXISTS (SELECT 1 FROM users u WHERE u.patient_id = p.id AND u.papel = 'pac')",
            *ks, iso(agora - timedelta(days=28)), (agora - timedelta(days=28)).date().isoformat(), mes, iso(agora - timedelta(days=35)), iso(agora))
    altas = db.rows("SELECT id, nome FROM patients WHERE status = 'alta' AND alta_followup_em IS NOT NULL AND alta_followup_em <= ? "
                    "AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.chave = 'alta:' || patients.id)", hoje) if ligada("alta") else []
    diario = not db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"dia:{hoje}")
    fora: list[tuple[dict, dict]] = []
    if diario and ligada("trajetoria"):
        onde, ks = _filtro("questionarios")
        pac = {r["id"]: r for r in db.rows(f"SELECT p.id, p.nome, p.escala FROM patients p WHERE p.status = 'ativo' AND {onde}", *ks)}
        medidas: dict[int, list] = {}
        for e in db.rows("SELECT s.patient_id, s.data, s.pontos FROM scales s JOIN patients p ON p.id = s.patient_id AND s.tipo = p.escala ORDER BY s.data, s.id"):
            if e["patient_id"] in pac:
                medidas.setdefault(e["patient_id"], []).append((e["data"], e["pontos"]))
        for pid, lista in medidas.items():
            t = trajetoria(lista)
            if t and not db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"trajetoria:{pid}:{mes}"):
                fora.append((pac[pid], t))
    mes_ant = (agora.date().replace(day=1) - timedelta(days=1)).isoformat()[:7]
    faltam = 0
    if diario and ligada("receita") and not db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"receita:{mes_ant}"):
        faltam = db.value("SELECT COUNT(*) FROM charges WHERE substr(pago_em, 1, 7) = ? AND receita_em IS NULL AND cancelada_em IS NULL "
                          "AND convenio_id IS NULL", mes_ant)
    if not (lembretes or cobrancas or followups or questionarios_mes or altas or fora or faltam or diario):
        return 0
    feitos = 0
    with db.tx() as c:
        if diario:
            once(c, f"dia:{hoje}")
        for a in lembretes:
            ini = datetime.fromisoformat(a["inicio"])
            faltam_min = ini - agora
            if faltam_min <= timedelta(minutes=60):
                # at the consultório there is no room to open: the reminder of the day before was the one
                if once(c, f"lembrete1h:{a['id']}") and not presencial(a["pid"]):
                    enviar(c, a["pid"], "WhatsApp", assunto("lembrete1h"),
                           com_link_da_sessao(texto("lembrete1h", a["nome"], hora=hora_txt(ini), quando=dia_hora(a["inicio"])), a["pid"], a["id"]), "lembrete",
                           dados={"modelo": "navid_lembrete_1h", "aid": a["id"], "inicio": a["inicio"]}, aviso={"inicio": a["inicio"], "aid": a["id"], "em_breve": True})
                    log(c, "auto", MARCA, f"Preparou o lembrete de 1 hora de {a['nome']}.")
                    feitos += 1
            elif once(c, f"lembrete24:{a['id']}"):
                enviar(c, a["pid"], "WhatsApp", assunto("lembrete24"),
                       texto("lembrete24", a["nome"], quando=dia_hora(a["inicio"]), hora=hora_txt(ini)), "lembrete",
                       dados={"modelo": "navid_lembrete_24h", "aid": a["id"], "inicio": a["inicio"]}, aviso={"inicio": a["inicio"], "aid": a["id"]})
                log(c, "auto", MARCA, f"Preparou o lembrete de {a['nome']}: sessão de {dia_hora(a['inicio'])}.")
                feitos += 1

        for ch in cobrancas:
            # guarded in the UPDATE: read before the transaction, a charge another run just made is not made again
            if not c.execute("UPDATE charges SET cobrado_em = ? WHERE id = ? AND cobrado_em IS NULL", (iso(agora), ch["id"])).rowcount:
                continue
            enviar(c, ch["pid"], "WhatsApp", assunto("cobranca"),
                   texto("cobranca", ch["nome"], descricao=descricao_msg(ch["descricao"]), pix=pix_da_cobranca(ch["valor"], ch["pid"]),
                         valor=reais(ch["valor"]), vencimento=fmt_dia(ch["vencimento"])), "cobranca",
                   dados={"modelo": "navid_pagamento", "charge_id": ch["id"]})
            log(c, "auto", MARCA, f"Preparou a cobrança com Pix para {ch['nome']}: {reais(ch['valor'])}, vencida em {fmt_dia(ch['vencimento'])}.")
            feitos += 1

        for p in followups:
            if once(c, f"followup:{p['id']}:{p['ultima'][:10]}"):
                dias = (agora - datetime.fromisoformat(p["ultima"])).days
                enviar(c, p["id"], "WhatsApp", assunto("followup"), texto("followup", p["nome"]), "followup")
                log(c, "auto", MARCA, f"Preparou a mensagem para {p['nome']}, sem sessão há {dias} dias.")
                # Pendências shows a message for three days; Automações, Mensagens, until it is sent (and sending it closes this)
                alertar(c, "aviso", f"{p['nome']} está sem sessão há {dias} dias",
                        "A mensagem perguntando como a pessoa está ficou pronta: envie em Automações, Mensagens. Se ela responder, marque um horário na agenda.",
                        p["id"], ALERTA_MENSAGEM)
                feitos += 1

        for p in questionarios_mes:
            if once(c, f"questionario:{p['id']}:{mes}"):
                c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em, questionario) VALUES (?, ?, ?, ?, ?)",
                          (p["id"], f"Responder {p['escala']}", ESCALAS[p["escala"]]["sobre"] + ", leva 2 minutos.", iso(agora), p["escala"]))
                enviar(c, p["id"], "WhatsApp", assunto("questionario_mes"), texto("questionario_mes", p["nome"], questionario=p["escala"]), "questionario")
                log(c, "auto", MARCA, f"Pôs o {p['escala']} no acesso de {p['nome']}.")
                feitos += 1

        for p, t in fora:
            if once(c, f"trajetoria:{p['id']}:{mes}"):
                alertar(c, "aviso", f"{p['nome']} está melhorando menos que o esperado",
                        f"O {p['escala']} foi de {t['inicio']} para {t['atual']} em {t['semanas']} semanas, menos de 20% de queda. "
                        "Vale conversar sobre o processo, rever a formulação e os objetivos, ou pensar num encaminhamento.", p["id"], f"/pacientes/{p['id']}?aba=medidas")
                feitos += 1

        for p in altas:
            if once(c, f"alta:{p['id']}"):
                enviar(c, p["id"], "WhatsApp", assunto("alta"), texto("alta", p["nome"]), "alta")
                log(c, "auto", MARCA, f"Preparou a mensagem de 3 meses depois da alta para {p['nome']}.")
                alertar(c, "ok", f"Três meses da alta de {p['nome']}", "A mensagem perguntando como a pessoa está ficou pronta: envie em Automações, Mensagens.", p["id"], ALERTA_MENSAGEM)
                feitos += 1

        if faltam and once(c, f"receita:{mes_ant}"):
            alertar(c, "aviso", f"{faltam} {'recibo' if faltam == 1 else 'recibos'} de {MESES[int(mes_ant[5:]) - 1]} para emitir no Receita Saúde",
                    "Desde 2025, o recibo que vale no Imposto de Renda do paciente é o do Receita Saúde, no aplicativo da Receita Federal. "
                    "Os dados de cada um estão prontos para copiar no Financeiro.", None, "/financeiro?aba=receita")
            feitos += 1
    return feitos

ALERTA_MENSAGEM = "/automacoes?aba=mensagens"  # an alert about a message waiting to be sent: marking it sent closes it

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


def horarios_livres(dias: int = 14, minimo_horas: float = 0, ignorar: int | None = None, de: datetime | None = None,
                    feriados: bool = False, ignorar_pedido: int | None = None, dur: int | None = None) -> list[str]:
    """Every free start in the working hours of the next days: no session, no block, no event that holds the time,
    no slot held for a request from the site, not at lunch, not sooner than `minimo_horas` from now. `feriados`: leave
    out the national holidays when the psychologist chose so. `dur`: the length of the session being moved, when it
    isn't the usual one. The same list feeds the public page, the patient's rescheduling and the "free this week"
    post; the agenda's map (agenda.Mapa) decides what holds time."""
    from . import agenda  # it imports this module
    return agenda.livres(dias, minimo_horas, ignorar=ignorar, de=de, feriados=feriados, ignorar_pedido=ignorar_pedido, dur=dur)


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
        c.execute("DELETE FROM automation_runs WHERE ((chave LIKE 'lembrete%' OR chave LIKE 'dia:%') AND quando < ?) "
                  "OR (chave LIKE 'questionario:%' AND quando < ?)", (iso(agora - timedelta(days=30)), iso(agora - timedelta(days=62))))
        # transcripts whose period ended (the psychologist chose it when turning them on)
        c.execute("DELETE FROM transcricoes WHERE apagar_em IS NOT NULL AND apagar_em < ?", (iso(agora),))
        c.execute("INSERT INTO meta (chave, valor) VALUES ('limpeza', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor", (hoje,))
    from . import exclusao  # it builds on this module
    exclusao.apagar_vencidos()  # archived patients past their 5 years, only with NAVID_APAGAR_ARQUIVADOS=1
    with db.trava():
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
    """A fixed date for text that stays (an alert, the log): "quinta, 15/10 às 14h", never "amanhã"."""
    d = datetime.fromisoformat(inicio)
    return f"{DIAS[d.weekday()]}, {d.day:02d}/{d.month:02d} às {hora_txt(d)}"


# ------------------------------------------------------------------ events that trigger rules
def depois_da_escala(c, patient_id: int, nome: str, tipo: str, pontos: int, respostas: list[int]) -> None:
    anterior = c.execute(
        "SELECT pontos FROM scales WHERE patient_id = ? AND tipo = ? ORDER BY data DESC, id DESC LIMIT 1 OFFSET 1",
        (patient_id, tipo),
    ).fetchone()
    # item 9 of the PHQ-9 is about self-harm: always alert, whatever the automations say
    if tipo == "PHQ-9" and len(respostas) == 9 and respostas[8] > 0:
        alertar(c, "risco", f"{nome} marcou o item 9 do PHQ-9",
                "Pensamentos de se ferir. Entre em contato hoje e revise o plano de segurança.", patient_id, f"/pacientes/{patient_id}")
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
    from . import nfse  # it imports this module: loaded on first use
    nfse.na_fila(c, charge_id)  # with "emitir sozinha" on: queued here, sent by the minute loop (no network call in this transaction)


def emitir_recibo(c, ch, tipo: str) -> None:
    """The payment receipt, written to the outbox: the minute loop e-mails it when the server has e-mail and the patient
    an address (emails_da_fila); otherwise it waits in Automações, Mensagens, for the psychologist to send."""
    c.execute("UPDATE charges SET recibo_em = ? WHERE id = ?", (iso(db.now()), ch["id"]))
    prof = c.execute("SELECT nome, crp FROM profile WHERE id = 1").fetchone()
    quem = (prof["nome"] or "Psicólogo(a)") + (f", CRP {prof['crp']}" if prof["crp"] else "")
    descricao = descricao_msg(ch["descricao"])
    enviar(c, ch["patient_id"], "E-mail", assunto("recibo"),
           texto("recibo", ch["nome"], paciente=ch["nome"], valor=reais(ch["valor"]), descricao=descricao, assinatura=quem,
                 padrao=None if descricao.startswith("sessão") else RECIBO_OUTRO), "recibo",
           dados={"recibo": ch["id"]})  # not "charge_id": that one means "drop it once the charge is paid" (pendencias, whatsapp)
    email = c.execute("SELECT email FROM patients WHERE id = ?", (ch["patient_id"],)).fetchone()
    vai = envio.status()["email"] and "@" in ((email[0] if email else "") or "")
    log(c, tipo, MARCA if tipo == "auto" else (prof["nome"] or "Psicólogo"),
        f"Comprovante para {ch['nome']} ({reais(ch['valor'])}): " + ("sai por e-mail em seguida." if vai else "pronto para enviar, em Automações, Mensagens."))


def recibos_enviados(charge_ids: list[int]) -> dict[int, str]:
    """When each charge's receipt really went out (the server's e-mail, or the psychologist marked it sent): what the
    screens need before saying "recibo enviado". A receipt only written to the outbox is not in it."""
    if not charge_ids:
        return {}
    return {int(r["cid"]): r["em"] for r in db.rows(
        f"SELECT json_extract(dados, '$.recibo') cid, MAX(enviada_em) em FROM outbox WHERE origem = 'recibo' AND enviada_em IS NOT NULL "
        f"AND json_extract(dados, '$.recibo') IN ({', '.join('?' * len(charge_ids))}) GROUP BY cid", *charge_ids)}


def com_recibo_enviado(cobrancas: list[dict]) -> list[dict]:
    """Each charge with recibo_enviado_em (None until its receipt went out): "comprovante enviado" only then, "pronto para
    enviar" while it waits in Automações, Mensagens (recibo_em alone)."""
    enviados = recibos_enviados([c["id"] for c in cobrancas if c.get("recibo_em")])
    for c in cobrancas:
        c["recibo_enviado_em"] = enviados.get(c["id"])
    return cobrancas


EMAIL_POR_MINUTO = 20
EMAIL_VALIDADE = timedelta(days=3)    # an old one (the server's e-mail set up later) is not sent out of the blue
EMAIL_TENTATIVAS = 3                  # a mail server that refused is tried again, half an hour apart
EMAIL_INTERVALO = timedelta(minutes=30)


def emails_da_fila() -> int:
    """The e-mails the automations wrote (the receipts), sent by the server's mail when there is one, to the patient's
    address. One that didn't go stays in Mensagens with the reason (no address in the cadastro, the mail server refused)
    for the psychologist to send; it goes by itself once the address is filled in, or at the next try. Marked before the
    call, so a crash in the middle never sends one twice."""
    if not envio.status()["email"]:
        return 0
    agora = db.now()
    vale, args = mensagem_vale(agora)  # a receipt whose payment was undone never goes
    linhas = db.rows("SELECT o.id, o.assunto, o.texto, o.dados, p.email FROM outbox o JOIN patients p ON p.id = o.patient_id "
                     "WHERE o.canal = 'E-mail' AND o.enviada_em IS NULL AND o.quando >= ? AND p.status != 'arquivado' AND (json_extract(o.dados, '$.email') IS NULL "
                     "  OR (json_extract(o.dados, '$.email') = 'sem_email' AND p.email LIKE '%@%') "
                     "  OR (json_extract(o.dados, '$.email') = 'falhou' AND json_extract(o.dados, '$.email_tentativas') < ? "
                     f"      AND json_extract(o.dados, '$.email_em') < ?)) AND {vale} ORDER BY o.id LIMIT ?",
                     iso(agora - EMAIL_VALIDADE), EMAIL_TENTATIVAS, iso(agora - EMAIL_INTERVALO), *args, EMAIL_POR_MINUTO)
    if not linhas:
        return 0
    prof = db.row("SELECT nome, nome_consultorio, email FROM profile WHERE id = 1") or {}
    de = (prof.get("nome_consultorio") or "").strip() or (prof.get("nome") or "").strip() or "Navid"
    feitos = 0
    for o in linhas:
        d = db.loads(o["dados"], {})
        destino = (o["email"] or "").strip()
        if "@" not in destino:
            _email_marcar(o["id"], {**d, "email": "sem_email"})
            continue
        d = {**d, "email_tentativas": int(d.get("email_tentativas") or 0) + 1, "email_em": iso(db.now(seconds=True))}
        _email_marcar(o["id"], {**d, "email": "enviando"})
        ok = envio.email(destino, o["assunto"], o["texto"], de=de, responder=(prof.get("email") or "").strip())
        _email_marcar(o["id"], {**d, "email": "enviado" if ok else "falhou"}, enviada=ok)
        feitos += ok
    return feitos


# A prepared message that no longer holds: about a session called off, recorded or already begun (a cancellation notice:
# the session put back or its time gone; an offer to the waiting list: the time taken back or gone), a charge paid,
# called off or that the patient said they paid, a receipt whose payment was undone, a task already done. Pendências and
# Mensagens never offer one to send, and the server's e-mail never sends it.
_VALE = ("NOT EXISTS (SELECT 1 FROM appointments a WHERE a.id = json_extract({o}.dados, '$.aid') "
         "            AND (a.status NOT IN ('agendada', 'confirmada') OR a.inicio <= ?)) "
         "AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.id IN (json_extract({o}.dados, '$.desmarcada'), json_extract({o}.dados, '$.vaga')) "
         "            AND (a.status != 'cancelada' OR a.inicio <= ?)) "
         "AND NOT EXISTS (SELECT 1 FROM charges ch WHERE ch.id = json_extract({o}.dados, '$.charge_id') "
         "            AND (ch.pago_em IS NOT NULL OR ch.cancelada_em IS NOT NULL OR ch.informado_em IS NOT NULL)) "
         "AND NOT EXISTS (SELECT 1 FROM charges ch WHERE ch.id = json_extract({o}.dados, '$.recibo') AND (ch.pago_em IS NULL OR ch.cancelada_em IS NOT NULL)) "
         "AND ({o}.origem NOT IN ('tarefa', 'questionario') OR EXISTS (SELECT 1 FROM tasks t WHERE t.patient_id = {o}.patient_id AND t.feita_em IS NULL))")


def mensagem_vale(agora: datetime, o: str = "o") -> tuple[str, list]:
    """The SQL (on the outbox as `o`) and its arguments for "this message still holds" (_VALE)."""
    return "(" + _VALE.format(o=o) + ")", [iso(agora), iso(agora)]


def descartar_da_sessao(c, aid: int) -> list[str]:
    """A session moved: the messages about its time that nobody sent yet (marked, moved, the reminders) would give the
    patient the old date, so they go. Returns the WhatsApp templates of those dropped (dados.modelo)."""
    rs = c.execute("SELECT id, json_extract(dados, '$.modelo') modelo FROM outbox WHERE json_extract(dados, '$.aid') = ? "
                   "AND origem IN ('agenda', 'lembrete') AND enviada_em IS NULL AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')",
                   (aid,)).fetchall()
    c.executemany("DELETE FROM outbox WHERE id = ?", [(r["id"],) for r in rs])
    return [r["modelo"] or "" for r in rs]


def _email_marcar(oid: int, dados: dict, enviada: bool = False) -> None:
    with db.tx() as c:
        c.execute("UPDATE outbox SET dados = ?, enviada_em = CASE WHEN ? THEN ? ELSE enviada_em END WHERE id = ?",
                  (json.dumps(dados), int(enviada), iso(db.now(seconds=True)), oid))


def depois_do_cancelamento(c, appt) -> None:
    """The time a cancellation freed, offered to the first person on the waiting list who can come then (the days and
    hours they gave; none given, any time). Never a time someone else took meanwhile, nor to a request from the page
    that already asked for a time of its own (the agenda's Pedidos answers those)."""
    if not ligada("espera"):
        return
    from . import agenda  # late: it builds on this module
    ini = datetime.fromisoformat(appt["inicio"])
    fim = iso(ini + timedelta(minutes=int(appt.get("duracao") or 50)))
    if c.execute("SELECT 1 FROM appointments WHERE id != ? AND status IN ('agendada', 'confirmada') AND inicio < ? "
                 "AND strftime('%Y-%m-%dT%H:%M', inicio, '+' || duracao || ' minutes') > ?", (appt["id"], fim, appt["inicio"])).fetchone():
        return
    w = None
    for x in c.execute("SELECT * FROM waitlist WHERE NOT (origem = 'pagina' AND horario IS NOT NULL) ORDER BY criado_em, id").fetchall():
        disp = agenda.disponibilidade((db.loads(x["dados"], {}) or {}).get("disponibilidade")) or agenda.disponibilidade(x["preferencia"] or "")
        if disp is None or agenda.dentro(disp, ini):
            w = x
            break
    if not w:
        return
    quando = dia_hora(appt["inicio"])  # kept in the outbox and the log: a fixed date, never "amanhã"
    # an offer to this person still waiting to be sent: no second message (three cancellations made three offers to
    # the same person); the psychologist hears of the new time and can add it to the one waiting
    if c.execute("SELECT 1 FROM outbox WHERE origem = 'espera' AND json_extract(dados, '$.waitlist_id') = ? AND enviada_em IS NULL "
                 "AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')", (w["id"],)).fetchone():
        log(c, "auto", MARCA, f"Abriu {quando}; {w['nome']}, da lista de espera, já tem uma oferta esperando para ser enviada.")
        alertar(c, "ok", f"Outro horário livre: {quando}",
                f"{w['nome']} já tem uma oferta esperando em Automações, Mensagens. Se fizer sentido, ofereça este horário junto.",
                None, f"/pacientes?aba=espera&w={w['id']}&h={appt['inicio']}")
        return
    # `vaga`, not `aid`: the session is cancelled, which would drop the offer; undoing the cancellation takes it back
    enviar(c, None, "WhatsApp", assunto("espera"), texto("espera", w["nome"], quando=quando), "espera",
           para=w["nome"], dados={"telefone": w["telefone"], "waitlist_id": w["id"], "vaga": appt["id"]})
    log(c, "auto", MARCA, f"Preparou a mensagem que oferece o horário de {quando} para {w['nome']}, da lista de espera.")
    alertar(c, "ok", f"Horário oferecido para {w['nome']}",
            f"Abriu {quando}. A mensagem está pronta em Automações, Mensagens. Se a pessoa aceitar, marque pela lista de espera.",
            None, f"/pacientes?aba=espera&w={w['id']}&h={appt['inicio']}")


def retirar_ofertas(c, wid: int) -> None:
    """Someone leaves the waiting list (booked, signed up, taken off it): the offers to them nobody sent yet go, with
    the alerts about them (a time offered to someone no longer waiting)."""
    c.execute("DELETE FROM outbox WHERE origem = 'espera' AND json_extract(dados, '$.waitlist_id') = ? AND enviada_em IS NULL "
              "AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')", (wid,))
    c.execute("UPDATE alerts SET resolvido_em = ? WHERE link LIKE ? AND resolvido_em IS NULL", (iso(db.now()), f"/pacientes?aba=espera&w={wid}&%"))


def previa_campos() -> dict:
    """What fills the messages for the example patient, Marina: the rules' previews and Configurações, Mensagens (which
    previews the text being typed) say the same date, Pix and signature as the real message would."""
    amanha = (db.now() + timedelta(days=1)).replace(hour=14, minute=0)
    venceu = (db.now() - timedelta(days=3)).date().isoformat()  # the automatic charge goes 3 days after the due day
    prof = db.row("SELECT nome, crp, valor_sessao FROM profile WHERE id = 1") or {}
    quem = (prof.get("nome") or "Psicólogo(a)") + (f", CRP {prof['crp']}" if prof.get("crp") else "")
    valor = prof.get("valor_sessao") or 160
    return {"quando": dia_hora(iso(amanha)), "hora": hora_txt(amanha), "questionario": "PHQ-9", "titulo": "Registro de pensamentos",
            "descricao": f"sessão de {fmt_dia(venceu)}", "vencimento": fmt_dia(venceu), "pix": pix_texto(valor), "paciente": "Marina Souza",
            "valor": reais(valor), "assinatura": quem}


def previa_msg(chave: str) -> str:
    """A message as Marina would get it now, in the consultório's own wording (the rules show it)."""
    # only the words this message really fills: the preview never shows a date the message itself would leave as {quando}
    return texto(chave, "Marina Souza", **{k: v for k, v in {**previa_campos(), "link": ""}.items() if k in palavras_da(chave)})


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
