"""A equipe do consultório: recepcionista, secretário(a), estagiário(a)... people who work with the psychologist.

- The psychologist (papel 'psi') is the master: the only one who invites, changes, deactivates and removes members,
  and who sees the plan and the team and erases the data. Each member is a user with papel 'equipe' and a row in
  colaboradores: their função and the switches they have (PERMISSOES), grouped by area of the app.
- Clinical data (CLINICO_TEXTO) is never part of a função: the psychologist turns it on by hand, for every patient
  or only some (an estagiário(a) under supervision), after confirming the responsibility (Código de Ética, art. 6º, b).
- The server enforces it, not the screens: auth.gate asks permitido() for every request of a member, and every
  /api route is classified in ROTAS (tests/test_equipe.py fails when a new route is not). Routes shared with the
  psychologist (the patient, the agenda, the day's list) take the clinical fields out with the filtrar_* helpers.
- Each member accepts the confidentiality term (TERMO) before using the app, again when it changes; logins, clinical
  data opened and changes go to the history (historico), which the psychologist reads in Configurações, Equipe.

Next phase (not built): psychologists working in the consultório with their own patients and agendas. That is a new
função with its own rows in colaboradores and an owner column on patients and appointments; the rules here stay."""

import hashlib
import json
import re
import secrets
from datetime import timedelta

from fastapi import APIRouter, Body, HTTPException, Request, Response

from . import auth, central, db, logic
from .db import iso

router = APIRouter(prefix="/api")

CONVITE_DIAS = 7
VISTO_MINUTOS = 30  # a member opening the same patient's clinical data again within this time is one line in the history

FUNCOES = {
    # medicina do trabalho: cada profissional da clínica na sua área (o sigilo de cada uma fica em atendimentos.py)
    "medico": "Médico(a) do trabalho",
    "enfermagem": "Enfermeiro(a) do trabalho",
    "tec_enfermagem": "Técnico(a) de enfermagem",
    "fono": "Fonoaudiólogo(a)",
    "psicologo": "Psicólogo(a)",
    "engenharia": "Engenheiro(a) ou técnico(a) de segurança do trabalho",
    "administrativo": "Gestão administrativa",
    "recepcionista": "Recepcionista",
    "secretario": "Secretário(a)",
    "assistente": "Assistente administrativo(a)",
    "estagiario": "Estagiário(a) de psicologia",
    "financeiro": "Auxiliar financeiro(a)",
    "outro": "Outro(a)",
}

# the switches, by area: (chave, rótulo, dica)
AREAS: list[tuple[str, str, list[tuple[str, str, str]]]] = [
    ("agenda", "Agenda", [
        ("agenda_ver", "Ver a agenda", "Os dias, os horários e o nome de cada paciente."),
        ("agenda_editar", "Marcar, remarcar e desmarcar sessões", "Inclui bloqueios e compromissos na agenda."),
        ("agenda_confirmar", "Confirmar sessões e mandar mensagens pelo WhatsApp", "Pelas Pendências do dia."),
    ]),
    ("pacientes", "Pacientes", [
        ("pacientes_ver", "Ver contato e cadastro administrativo", "Telefone, e-mail, endereço, CPF, convênio e contrato. Nunca o prontuário."),
        ("pacientes_editar", "Cadastrar e editar o cadastro", "Inclui o convite para o acesso do paciente."),
    ]),
    ("espera", "Lista de espera e pedidos do site", [
        ("espera", "Ver e responder a lista de espera e os pedidos do site", ""),
    ]),
    ("financeiro", "Financeiro", [
        ("financeiro_ver", "Ver cobranças e recebimentos", ""),
        ("financeiro_cobrar", "Registrar pagamentos e enviar cobranças", "Inclui convênios e lotes."),
        ("financeiro_caixa", "Custos, fluxo de caixa, tributos e gestão", "Inclui o Receita Saúde e os números da Gestão."),
    ]),
    ("empresas", "Empresas clientes e colaboradores", [
        ("empresas_ver", "Ver empresas, colaboradores e vencimentos", "Cadastro, unidades, setores, funções, contratos e a situação dos exames. Nunca resultado de exame."),
        ("empresas_editar", "Cadastrar e editar empresas e colaboradores", "Inclui importar planilhas, convocar para exames e pedir dados às empresas."),
        ("portal_empresas", "Acessos do portal das empresas", "Liberar, mudar e desativar o login de cada empresa."),
    ]),
    ("atendimentos", "Atendimentos (agenda e fila do dia)", [
        ("atend_ver", "Ver a agenda e a fila do dia", "Quem vem, o tipo de exame e a etapa. Do resultado, só apto ou inapto."),
        ("atend_editar", "Marcar, receber e encaminhar", "Inclui os pedidos de exame que as empresas fazem pelo portal."),
        ("aso_emitir", "Imprimir e entregar o ASO", ""),
    ]),
    ("clinico_oc", "Áreas clínicas (cada profissional na sua)", [
        ("triagem", "Triagem de enfermagem", "Sinais vitais, medidas e acuidade visual, com acesso à ficha aberta: nunca a um atendimento concluído."),
        ("exames_lancar", "Lançar exames complementares", "Laboratório, imagem, ECG, EEG, espirometria e outros."),
        ("audiometria", "Audiometria", "Lançar os limiares e ver as audiometrias anteriores do colaborador (para comparar com a de referência)."),
        ("psicossocial", "Avaliação psicossocial", "A avaliação e o histórico das avaliações psicossociais do colaborador."),
        ("exame_clinico", "Exame clínico e prontuário (médico)", "Anamnese ocupacional, exame físico, todo o prontuário ocupacional e a conclusão do ASO."),
    ]),
    ("sst", "Saúde e segurança do trabalho", [
        ("pcmso", "PCMSO e relatório analítico", "A matriz de exames por função, o documento do PCMSO e o relatório anual."),
        ("pgr", "PGR e riscos", "Inventário de riscos, plano de ação e o documento do PGR."),
        ("documentos_sst", "Documentos de SST e CAT", "LTCAT, laudos, treinamentos e os vencimentos; o registro da CAT."),
        ("esocial", "eSocial (S-2210, S-2220, S-2240)", "A fila de eventos com os prazos e o rascunho do XML."),
    ]),
    ("documentos", "Documentos administrativos", [
        ("documentos_adm", "Declaração de comparecimento e comprovante de pagamento", "Os documentos clínicos ficam no acesso clínico."),
    ]),
    ("mensagens", "Mensagens e automações", [
        ("mensagens", "Ver as mensagens enviadas e mudar textos e automações", ""),
    ]),
    ("site", "Site e divulgação", [
        ("site", "Editar o site, os artigos, os posts e a aparência", ""),
    ]),
    ("configuracoes", "Configurações da clínica", [
        ("configuracoes", "Mudar horários, valores, contrato e Pix", "A equipe, o plano e os dados da clínica ficam só com você."),
    ]),
]
PERMISSOES = [k for _, _, itens in AREAS for k, _, _ in itens]
# a switch that does something needs the one that shows it
DEPENDE = {"agenda_editar": "agenda_ver", "agenda_confirmar": "agenda_ver", "pacientes_editar": "pacientes_ver",
           "financeiro_cobrar": "financeiro_ver", "financeiro_caixa": "financeiro_ver", "documentos_adm": "pacientes_ver",
           "empresas_editar": "empresas_ver", "portal_empresas": "empresas_ver", "atend_editar": "atend_ver", "aso_emitir": "atend_ver",
           "triagem": "atend_ver", "exames_lancar": "atend_ver", "audiometria": "atend_ver", "psicossocial": "atend_ver", "exame_clinico": "atend_ver"}
PADRAO = {
    "medico": ["empresas_ver", "atend_ver", "atend_editar", "aso_emitir", "triagem", "exames_lancar", "audiometria", "psicossocial", "exame_clinico", "pcmso",
               "esocial", "documentos_sst"],
    "enfermagem": ["empresas_ver", "atend_ver", "atend_editar", "triagem", "exames_lancar", "aso_emitir"],
    "tec_enfermagem": ["atend_ver", "triagem"],
    "fono": ["atend_ver", "audiometria"],
    "psicologo": ["atend_ver", "psicossocial"],
    "engenharia": ["empresas_ver", "pgr", "documentos_sst", "esocial"],
    "administrativo": ["empresas_ver", "empresas_editar", "portal_empresas", "atend_ver", "atend_editar", "aso_emitir", "documentos_sst",
                       "financeiro_ver", "financeiro_cobrar", "financeiro_caixa", "mensagens", "site"],
    "recepcionista": ["agenda_ver", "agenda_editar", "agenda_confirmar", "pacientes_ver", "pacientes_editar", "espera",
                      "empresas_ver", "empresas_editar", "atend_ver", "atend_editar", "aso_emitir"],
    "secretario": ["agenda_ver", "agenda_editar", "agenda_confirmar", "pacientes_ver", "pacientes_editar", "espera",
                   "financeiro_ver", "financeiro_cobrar", "documentos_adm", "mensagens",
                   "empresas_ver", "empresas_editar", "portal_empresas", "atend_ver", "atend_editar", "aso_emitir"],
    "assistente": ["agenda_ver", "pacientes_ver", "pacientes_editar", "financeiro_ver", "financeiro_cobrar", "financeiro_caixa",
                   "documentos_adm", "mensagens"],
    "estagiario": ["agenda_ver", "pacientes_ver"],
    "financeiro": ["pacientes_ver", "financeiro_ver", "financeiro_cobrar", "financeiro_caixa", "documentos_adm", "empresas_ver"],
    "outro": ["agenda_ver"],
}

CLINICO_TEXTO = ("Prontuário, evoluções, anotações da sessão, transcrições, anamnese, formulação do caso, escalas e questionários, "
                 "registros do paciente, documentos clínicos (atestado, relatório, laudo, parecer, encaminhamento), "
                 "plano de segurança e tarefas com as respostas.")
CLINICO_AVISO = ("Pelo Código de Ética do Psicólogo (art. 6º, b), você orienta quem trabalha com você sobre o sigilo e responde pelo uso "
                 "que essa pessoa fizer das informações. Libere só para quem precisa para o trabalho, como um(a) estagiário(a) sob a "
                 "sua supervisão, e de preferência só para os pacientes que essa pessoa acompanha.")
DOCS_ADM = ("declaracao", "comprovante")  # documentos.TIPOS that say nothing clinical

TERMO_VERSAO = 1
TERMO = [
    "Vou trabalhar na clínica com acesso a dados pessoais de pacientes, como nome, contato e agenda, e só ao que o(a) "
    "responsável pela clínica liberar para a minha função.",
    "Guardo sigilo sobre tudo o que eu souber pelo trabalho aqui, inclusive sobre quem é paciente da clínica, durante "
    "e depois do meu vínculo.",
    "Uso os dados só para as tarefas da minha função. Não copio, não fotografo, não encaminho e não comento nada fora da clínica.",
    "Não procuro dados clínicos. Se o acesso clínico for liberado para mim, sigo as orientações do(a) psicólogo(a) responsável "
    "sobre sigilo (Código de Ética do Psicólogo, art. 6º, b).",
    "Meu acesso é pessoal: não empresto a senha e saio do Navid quando uso um aparelho que não é meu.",
    "Sei que os meus acessos e as minhas alterações ficam registrados e que o(a) responsável pode consultá-los.",
    "Sigo a Lei Geral de Proteção de Dados (Lei 13.709/2018). Se eu perceber um vazamento ou um acesso indevido, aviso o(a) "
    "responsável no mesmo dia.",
]


# Navid Medicina do Trabalho: the same commitments in the words of an occupational clinic (the version is the same
# number: a clinic has one kind or the other)
TERMO_OC = [
    "Vou trabalhar na clínica com acesso a dados pessoais dos colaboradores das empresas clientes, como nome, CPF, contato, "
    "função e exames marcados, e só ao que o(a) responsável pela clínica liberar para a minha função.",
    "Guardo sigilo sobre tudo o que eu souber pelo trabalho aqui, inclusive sobre quem fez exame na clínica, durante e depois "
    "do meu vínculo.",
    "Uso os dados só para as tarefas da minha função. Não copio, não fotografo, não encaminho e não comento nada fora da "
    "clínica, nem com a empresa do colaborador.",
    "Não procuro dados clínicos fora da minha área. Resultado de exame e prontuário são sigilo médico (Código de Ética Médica, "
    "art. 73): à empresa vai só o apto ou inapto do ASO.",
    "Meu acesso é pessoal: não empresto a senha e saio do Navid quando uso um aparelho que não é meu.",
    "Sei que os meus acessos e as minhas alterações ficam registrados e que o(a) responsável pode consultá-los.",
    "Sigo a Lei Geral de Proteção de Dados (Lei 13.709/2018). Se eu perceber um vazamento ou um acesso indevido, aviso o(a) "
    "responsável no mesmo dia.",
]


def termo_texto() -> list[str]:
    return TERMO_OC if db.value("SELECT ramo FROM profile WHERE id = 1") == "medicina_trabalho" else TERMO


# ------------------------------------------------------------------ who is calling
def colaborador(user_id: int) -> dict | None:
    """The member's row, inside the consultório's file."""
    m = db.row("SELECT u.id, u.nome, u.email, u.criado_em, u.ultimo_acesso, c.* FROM users u JOIN colaboradores c ON c.user_id = u.id "
               "WHERE u.id = ? AND u.papel = 'equipe'", user_id)
    if m:
        m["permissoes"] = [k for k in db.loads(m["permissoes"], []) if k in PERMISSOES]
        m["pacientes"] = [int(x) for x in db.loads(m["pacientes"], []) if str(x).isdigit()]
    return m


def funcao_nome(m: dict) -> str:
    return (m.get("funcao_outra") or "").strip() or FUNCOES["outro"] if m["funcao"] == "outro" else FUNCOES.get(m["funcao"], FUNCOES["outro"])


def funcao_na_frase(m: dict) -> str:
    """The função inside a sentence ("como recepcionista"); an acronym stays as written."""
    f = funcao_nome(m)
    return f if f[1:2].isupper() else f[:1].lower() + f[1:]


def publico(m: dict) -> dict:
    """What the member's own screens need: the switches, the clinical access and the term."""
    return {"funcao": m["funcao"], "funcao_nome": funcao_nome(m), "permissoes": m["permissoes"], "clinico": m["clinico"],
            "pacientes": m["pacientes"], "termo_pendente": m["termo_versao"] < TERMO_VERSAO}


def _membro() -> dict | None:
    """The member calling (auth.gate put the switches in the session), or None for the psychologist or a patient."""
    u = auth.eu()
    return u.get("equipe") if u and u["papel"] == "equipe" else None


def eh_membro() -> bool:
    return _membro() is not None


def pode(perm: str) -> bool:
    """The psychologist can do everything; a patient none of this; a member, what their switches allow."""
    u = auth.eu()
    if not u or u["papel"] == "psi":
        return True
    m = u.get("equipe")
    return bool(m) and perm in m["permissoes"]


def ve_clinico(pid: int | None = None) -> bool:
    """Clinical data of this patient (pid) or of every patient (None). The patient's own data follows the patient's rules."""
    u = auth.eu()
    if not u or u["papel"] == "psi":
        return True
    m = u.get("equipe")
    if not m:
        return u["papel"] == "pac" and pid is not None and u.get("patient_id") == pid
    return m["clinico"] == "todos" or (m["clinico"] == "alguns" and pid is not None and pid in m["pacientes"])


# what a message says about the patient: the clinical ones (a task's title, a questionnaire, the follow-up after an
# absence or a discharge) and the money ones (what is owed or paid)
ORIGENS_CLINICAS = ("tarefa", "questionario", "followup", "alta", "contrato")
ORIGENS_DINHEIRO = ("cobranca", "recibo")


def ve_mensagem(origem: str, pid: int | None) -> bool:
    """Whether this member may see a message: the same rule as the screens it speaks of (Pendências, Automações)."""
    if not eh_membro():
        return True
    if origem in ORIGENS_DINHEIRO and not pode("financeiro_ver"):
        return False
    return not (origem in ORIGENS_CLINICAS and not ve_clinico(pid))


def algum_clinico() -> bool:
    u = auth.eu()
    if not u or u["papel"] == "psi":
        return True
    m = u.get("equipe")
    return bool(m) and m["clinico"] in ("todos", "alguns")


def exigir(perm: str) -> None:
    if not pode(perm):
        raise HTTPException(403, "Seu acesso não inclui essa área. Peça ao(à) responsável pela clínica.")


def exigir_clinico(pid: int | None) -> None:
    if not ve_clinico(pid):
        raise HTTPException(403, "Os dados clínicos ficam com o(a) psicólogo(a). Peça ao(à) responsável se precisar.")


def exigir_documento(tipo: str, pid: int | None) -> None:
    """A document of this kind for this patient: an administrative one with its switch, any other with clinical access."""
    if tipo in DOCS_ADM and pode("documentos_adm"):
        return
    exigir_clinico(pid)


def pode_entrar(user_id: int) -> None:
    """At login, once the password matched: a deactivated member hears it."""
    m = colaborador(user_id)
    if not m or not m["ativo"]:
        raise HTTPException(403, "Seu acesso a esta clínica foi desativado. Fale com o(a) responsável pela clínica.")


# ------------------------------------------------------------------ the routes, classified
# Each rule is a tuple of alternatives; any one that holds lets the request through:
#   "todos"            any member (what every screen needs, with nothing clinical in it)
#   "master"           only the psychologist (never a member)
#   ("p", chave...)    a member with one of these switches
#   ("c", origem)      clinical access to the patient the request touches: "pac" reads it from the path (?P<pid>),
#                      a table name finds it from the row's id (?P<id>); None: clinical access to every patient
#   ("c_algum",)       some clinical access (the route checks the patient itself: the patient comes in the body)
#   ("doc",)           a document (?P<id>): an administrative one with documentos_adm, else clinical access to its patient
#   ("modelo",)        a document's model (?P<tipo>): administrative with documentos_adm, else some clinical access
#   ("alerta",)        an alert (?P<id>) the member can see (filtrar_alertas)
TODOS, MASTER = "todos", "master"
VER_PAC = ("p", "pacientes_ver")
EDITAR_PAC = ("p", "pacientes_editar")
AGENDA = ("p", "agenda_ver")
MARCAR = ("p", "agenda_editar")
CONFIRMAR = ("p", "agenda_confirmar")
ESPERA = ("p", "espera")
FIN = ("p", "financeiro_ver")
COBRAR = ("p", "financeiro_cobrar")
CAIXA = ("p", "financeiro_caixa")
DOCS = ("p", "documentos_adm")
MSG = ("p", "mensagens")
SITE = ("p", "site")
CONFIG = ("p", "configuracoes")
CPAC = ("c", "pac")
OC = ("p", "empresas_ver", "empresas_editar", "portal_empresas", "atend_ver", "atend_editar", "aso_emitir", "triagem", "exames_lancar",
      "audiometria", "psicossocial", "exame_clinico", "pcmso", "pgr", "documentos_sst", "esocial", "financeiro_ver", "financeiro_cobrar",
      "financeiro_caixa", "configuracoes")
PID = r"(?P<pid>\d+)"
ID = r"(?P<id>\d+)"
S = r"[^/]+"

_ROTAS: list[tuple[str, str, tuple]] = [
    # who is here, and catalogs with nothing of anyone in them
    ("GET", r"/api/me", (TODOS,)),
    ("GET", r"/api/meu-acesso", (TODOS,)),
    ("POST", r"/api/meu-acesso/termo", (TODOS,)),
    ("GET", r"/api/scales", (TODOS,)),
    ("GET", rf"/api/cep/{S}", (TODOS,)),
    ("GET", r"/api/abordagens/consultorio", (TODOS,)),
    ("GET", rf"/api/abordagens/{S}/wiki", (TODOS,)),
    ("GET", r"/api/mensagens", (TODOS,)),
    ("GET", r"/api/documentos/tipos", (TODOS,)),
    ("GET", r"/api/overview", (TODOS,)),                 # main.overview takes out what the member can't see
    ("GET", r"/api/profile", (TODOS,)),                  # without the Google account, and the tax profile without the cash switch
    ("GET", r"/api/alerts", (TODOS,)),                   # filtrar_alertas
    ("POST", rf"/api/alerts/{ID}/resolver", (("alerta",),)),
    ("GET", r"/api/pendencias", (TODOS,)),               # pendencias.do_dia leaves out the areas the member can't see
    ("POST", r"/api/pendencias/(marcar|adiar)", (TODOS,)),
    ("*", r"/api/secretaria(/.*)?", (TODOS,)),  # secretaria.py checks each thing against the switches

    # the psychologist's own: the team, the plan, the data, the address, the Google account, the AI credits
    ("*", r"/api/colaboradores(/.*)?", (MASTER,)),
    ("*", r"/api/plano(/.*)?", (MASTER,)),
    ("*", r"/api/ia/(cotas|compras)", (MASTER,)),
    ("*", r"/api/dominio/.*", (MASTER,)),
    ("*", r"/api/migracoes(/.*)?", (MASTER,)),
    ("POST", r"/api/reset", (MASTER,)),
    ("GET", r"/api/exportar", (MASTER,)),              # every record of the clinic in one file (exportar.py)
    ("*", r"/api/endereco(/disponivel)?", (MASTER,)),
    ("*", r"/api/google/.*", (MASTER,)),
    ("*", r"/api/transcricao", (MASTER,)),               # turning transcripts on is the psychologist's term to accept
    ("*", r"/api/afazeres(/\d+)?", (MASTER,)),           # the psychologist's own items on the day's list
    ("GET", r"/api/activity", (("c", None),)),           # the day's record names what each patient did
    ("*", rf"/api/registros/{ID}", (MASTER,)),           # the patient's own records: only their app changes them

    # patients
    ("GET", r"/api/patients", (VER_PAC, AGENDA, FIN, ESPERA)),  # names for the agenda and the money; main.list_patients filters
    ("POST", r"/api/patients", (EDITAR_PAC,)),
    # only the psychologist excludes (or archives) a patient and sees the archived ones (exclusao.py)
    ("GET", r"/api/patients/arquivados", (MASTER,)),
    ("GET", rf"/api/patients/{PID}/exclusao", (MASTER,)),
    ("DELETE", rf"/api/patients/{PID}", (MASTER,)),
    ("POST", rf"/api/patients/{PID}/desarquivar", (MASTER,)),
    ("GET", rf"/api/patients/{PID}", (CPAC, VER_PAC)),   # clinical first: opening it with clinical access goes to the history
    ("PATCH", rf"/api/patients/{PID}", (EDITAR_PAC, CPAC)),  # main.patch_patient keeps the clinical fields for clinical access
    ("POST", rf"/api/patients/{PID}/convite", (EDITAR_PAC,)),
    ("GET", rf"/api/patients/{PID}/convite", (EDITAR_PAC,)),  # the invite link waiting, to send again
    ("DELETE", rf"/api/patients/{PID}/acesso", (EDITAR_PAC,)),
    ("GET", rf"/api/patients/{PID}/contrato(/folha|/word)?", (VER_PAC,)),
    ("PUT", rf"/api/patients/{PID}/contrato", (EDITAR_PAC,)),
    ("POST", rf"/api/patients/{PID}/contrato/enviar", (EDITAR_PAC,)),
    ("POST", rf"/api/patients/{PID}/contrato/aceitar", (MASTER,)),  # the patient accepts in their app
    ("GET", rf"/api/patients/{PID}/whatsapp", (VER_PAC, CONFIRMAR, COBRAR)),
    ("GET", rf"/api/patients/{PID}/reembolso", (FIN,)),
    ("POST", rf"/api/patients/{PID}/documentos(/previa)?", (DOCS, CPAC)),  # documentos.py checks the kind
    ("GET", rf"/api/patients/{PID}/documentos/material", (CPAC,)),
    ("POST", rf"/api/patients/{PID}/documentos/ia", (CPAC,)),
    ("GET", rf"/api/documentos/{ID}(/folha|/word|/pdf)?", (("doc",),)),
    ("PATCH", rf"/api/documentos/{ID}", (("doc",),)),
    ("PUT", rf"/api/documentos/modelos/(?P<tipo>{S})", (("modelo",),)),
    ("POST", rf"/api/documentos/modelos/(?P<tipo>{S})/importar", (("modelo",),)),
    # clinical, always
    ("GET", rf"/api/patients/{PID}/espaco", (CPAC,)),
    ("GET", rf"/api/patients/{PID}/pulso", (CPAC,)),
    ("POST", rf"/api/patients/{PID}/(notes|moods|scales|registros|registros/lidos|medidas|medidas/respostas|questionarios)", (CPAC,)),
    ("POST", rf"/api/patients/{PID}/transcricao/consentimento", (CPAC,)),
    ("GET", rf"/api/patients/{PID}/prontuario/montar", (CPAC,)),
    ("PUT", rf"/api/patients/{PID}/plano", (CPAC,)),
    ("*", rf"/api/notes/{ID}(/versoes|/anexos(/\d+)?|/ia)?", (("c", "notes"),)),  # the files of a record are clinical (manuscrito.py)
    ("GET", r"/api/tasks", (("c", None),)),
    ("POST", r"/api/tasks", (("c_algum",),)),            # main.create_task checks the patient
    ("*", rf"/api/tasks/{ID}", (("c", "tasks"),)),
    ("*", rf"/api/transcricoes/{ID}(/audio|/trechos|/ia)?", (("c", "transcricoes"),)),
    ("PATCH", rf"/api/medidas/{ID}", (("c", "medidas"),)),
    ("GET", r"/api/questionarios/escalas", (("c_algum",),)),
    ("*", r"/api/questionarios(/\d+)?", (("c_algum",),)),
    ("POST", rf"/api/appointments/{ID}/(iniciar|encerrar|retomar|transcricao|checkin)", (("c", "appointments"),)),

    # agenda
    ("GET", r"/api/appointments", (AGENDA,)),
    ("POST", r"/api/appointments", (MARCAR,)),
    ("POST", r"/api/appointments/agora", (MARCAR,)),  # a session starting now (the room asks for clinical access)
    ("GET", rf"/api/appointments/{ID}/exclusao", (MARCAR,)),
    ("DELETE", rf"/api/appointments/{ID}", (MARCAR,)),
    ("GET", rf"/api/appointments/{ID}", (AGENDA, ("c", "appointments"))),  # main.get_appointment takes out the clinical part
    ("PATCH", rf"/api/appointments/{ID}", (MARCAR, CONFIRMAR, ("c", "appointments"))),  # main.patch_appointment checks what changes
    ("POST", rf"/api/appointments/{ID}/lembrete", (CONFIRMAR,)),
    ("GET", rf"/api/appointments/{ID}/meet", (AGENDA,)),
    ("PUT|POST", rf"/api/appointments/{ID}/meet", (MARCAR,)),
    ("POST", r"/api/blocks", (MARCAR,)),
    ("DELETE", rf"/api/blocks/{ID}", (MARCAR,)),
    ("GET", r"/api/livres", (AGENDA,)),
    ("GET", r"/api/eventos(/\d+)?", (AGENDA,)),
    ("POST", r"/api/eventos", (MARCAR,)),
    ("PUT|DELETE", rf"/api/eventos/{ID}", (MARCAR,)),
    ("GET", r"/api/agenda/(semana|marcos|sugestoes|melhores|encaixe)", (AGENDA,)),
    ("GET", r"/api/agenda/preferencias", (AGENDA,)),
    ("PUT", r"/api/agenda/preferencias", (CONFIG,)),
    ("POST", r"/api/agenda/(conferir|mover-serie|renovar)", (MARCAR,)),
    ("POST", rf"/api/agenda/sugestoes/{S}/(dispensar|proposta)", (MARCAR,)),
    ("GET", r"/api/agenda/pedidos", (ESPERA,)),
    ("POST", rf"/api/agenda/pedidos/{ID}/(confirmar|recusar|oferecer)", (ESPERA,)),
    ("GET", r"/api/waitlist", (ESPERA,)),
    ("POST", r"/api/waitlist", (ESPERA,)),
    ("POST", rf"/api/waitlist/{ID}/(agendar|cadastrar|contatado)", (ESPERA,)),
    ("PATCH", rf"/api/waitlist/{ID}", (ESPERA,)),
    ("DELETE", rf"/api/waitlist/{ID}", (ESPERA,)),
    ("POST", rf"/api/outbox/{ID}/enviada", (CONFIRMAR, MSG)),

    # money
    ("GET", r"/api/(finance|charges|cobrancas|financeiro/resumo|financeiro/catalogo|convenios/faturamento)", (FIN,)),
    ("GET", r"/api/convenios", (FIN, VER_PAC, ESPERA)),  # the patient's sign-up (and the waiting list's) lists the health plans
    ("POST", r"/api/charges", (COBRAR,)),
    ("PATCH", rf"/api/charges/{ID}", (COBRAR,)),
    ("POST", rf"/api/charges/{ID}/{S}", (COBRAR,)),
    ("POST", r"/api/cobrancas/(cobrar-tudo|receber)", (COBRAR,)),
    ("POST", rf"/api/convenios/{ID}/(lote|pagamento)", (COBRAR,)),
    ("GET", rf"/api/convenios/{ID}/lote\.csv", (COBRAR,)),
    ("POST", r"/api/comprovantes", (COBRAR, CAIXA)),
    ("GET", rf"/api/comprovantes/{S}", (FIN,)),
    ("POST", r"/api/convenios", (CAIXA,)),
    ("PUT|DELETE", rf"/api/convenios/{ID}", (CAIXA,)),
    ("GET", r"/api/(fluxo|fluxo\.csv|custos|gestao|receita)", (CAIXA,)),
    ("PUT", r"/api/fluxo/saldo-inicial", (CAIXA,)),
    ("*", r"/api/custos(/\d+)?(/encerrar)?", (CAIXA,)),
    ("*", rf"/api/despesas/{ID}", (CAIXA,)),
    ("*", r"/api/lancamentos(/\d+)?(/pagar)?", (CAIXA,)),
    ("PATCH", rf"/api/charges/{ID}/receita", (CAIXA,)),
    ("*", r"/api/tributos/.*", (CAIXA,)),

    # messages, site, settings
    ("GET", r"/api/(automations|outbox)", (MSG,)),
    ("PATCH", rf"/api/automations/{S}", (MSG,)),
    ("PUT", r"/api/profile", (CONFIG, MSG, SITE)),       # main.put_profile keeps only what each switch changes
    ("*", r"/api/contrato(/enviar-todos|/folha|/word|/previa|/ia/importar)?", (CONFIG,)),
    ("*", r"/api/video", (CONFIG,)),
    ("*", r"/api/questionario-inicial", (CONFIG,)),
    ("GET", r"/api/busca", (SITE,)),
    ("*", r"/api/(site|fotos|artigos|personalizar|equipe)(/.*)?", (SITE,)),  # /api/equipe: the team shown on the site
    ("POST", r"/api/posts/celular", (SITE,)),

    # the member's own account and phone: the authenticator app (autenticador.py) and the notices (push.py)
    ("*", r"/api/conta/2fa(/iniciar|/ativar|/recuperacao|/desativar)?", (TODOS,)),
    ("POST", r"/api/conta/senha", (TODOS,)),
    ("*", r"/api/conta/aparelhos(/[0-9a-z-]+)?", (TODOS,)),  # where one's own account is open (plano.py)
    ("GET", r"/api/push/chave", (TODOS,)),
    ("POST", r"/api/push/(inscricao|teste)", (TODOS,)),
    ("DELETE", r"/api/push/inscricao", (TODOS,)),
    # the automatic WhatsApp (whatsapp.py): the consultório's switch with the messages; a patient's agreement with the sign-up
    ("GET", r"/api/whatsapp", (MSG, CONFIG)),
    ("PUT", r"/api/whatsapp", (MSG,)),
    ("POST", rf"/api/patients/{PID}/whatsapp", (EDITAR_PAC,)),
    # invoices (nfse.py): issuing goes with charging; the company, its certificate and a cancellation stay with the psychologist
    ("GET", r"/api/nfse/cobrancas", (FIN,)),
    ("GET", rf"/api/patients/{PID}/notas-fiscais", (FIN,)),
    ("POST", r"/api/nfse/emitir", (COBRAR,)),
    ("POST", rf"/api/nfse/notas/{ID}/atualizar", (COBRAR,)),
    ("*", r"/api/nfse(/certificado|/cep/[^/]+)?", (MASTER,)),
    ("POST", rf"/api/nfse/notas/{ID}/cancelar", (MASTER,)),
    # the Pix automático (asaas.py): the psychologist's own Asaas account; a charge's Pix goes with charging
    ("GET", r"/api/asaas", (FIN,)),
    ("POST", r"/api/asaas/(conectar|desconectar)", (MASTER,)),
    ("GET", rf"/api/charges/{ID}/pix", (COBRAR,)),
    # the agenda as a calendar subscription (calendario.py): the whole agenda, the psychologist's own link
    ("*", r"/api/calendario", (MASTER,)),

    # medicina do trabalho: what any member reads (catalogs, the day's numbers filtered by area, the guide), and the rest
    # by the occupational switches; each route checks its own switch again (ocupacional.exigir) and each clinical part
    # its area (atendimentos.acesso)
    ("GET", r"/api/oc/(catalogo|painel|pendencias|guia)", (TODOS,)),
    ("*", r"/api/oc/.*", (OC,)),
    # the client company's portal is the company's own (papel 'empresa', auth.gate); never a member's
    ("*", r"/api/portal(/.*)?", (MASTER,)),
]
ROTAS = [(frozenset(ms.split("|")) if ms != "*" else None, re.compile(p), regra) for ms, p, regra in _ROTAS]
# what a member may call before accepting the term
SEM_TERMO = re.compile(r"/api/(me|meu-acesso(/termo)?)")
_TABELAS = {"notes", "tasks", "transcricoes", "medidas", "appointments"}


def regra(metodo: str, caminho: str):
    """(match, alternatives) of the first rule for this request, or None: not classified (a member gets 403)."""
    metodo = "GET" if metodo == "HEAD" else metodo
    for ms, padrao, alts in ROTAS:
        if (ms is None or metodo in ms) and (m := padrao.fullmatch(caminho)):
            return m, alts
    return None


def sem_termo(metodo: str, caminho: str) -> bool:
    return bool(SEM_TERMO.fullmatch(caminho))


def _paciente_de(tabela: str, rid: int) -> int | None:
    assert tabela in _TABELAS
    return db.value(f"SELECT patient_id FROM {tabela} WHERE id = ?", rid)


def _alternativa(a, m: re.Match) -> tuple[bool, int | None]:
    if a == TODOS:
        return True, None
    if a == MASTER:
        return False, None
    if a[0] == "p":
        return any(pode(k) for k in a[1:]), None
    if a[0] == "c":
        if a[1] is None:
            return ve_clinico(None), None
        pid = int(m["pid"]) if a[1] == "pac" else _paciente_de(a[1], int(m["id"]))
        if pid is None:  # a row that doesn't exist: the route itself answers 404
            return algum_clinico(), None
        return ve_clinico(pid), pid
    if a[0] == "c_algum":
        return algum_clinico(), None
    if a[0] == "doc":
        d = db.row("SELECT tipo, patient_id FROM documentos WHERE id = ?", int(m["id"]))
        if not d:
            return algum_clinico() or pode("documentos_adm"), None
        if d["tipo"] in DOCS_ADM and pode("documentos_adm"):
            return True, None
        return ve_clinico(d["patient_id"]), d["patient_id"]
    if a[0] == "modelo":
        return (pode("documentos_adm") if m["tipo"] in DOCS_ADM else algum_clinico()), None
    if a[0] == "alerta":
        al = db.row("SELECT * FROM alerts WHERE id = ?", int(m["id"]))
        return (not al or alerta_visivel(al)), None
    raise ValueError(a)


def permitido(metodo: str, caminho: str) -> tuple[bool, int | None]:
    """Whether the member calling may make this request, and the patient whose clinical data it opens (for the history)."""
    achou = regra(metodo, caminho)
    if not achou:
        return False, None
    m, alts = achou
    for a in alts:
        ok, pid = _alternativa(a, m)
        if ok:
            return True, pid if isinstance(a, tuple) and a[0] in ("c", "doc") else None
    return False, None


def registrar_visto(pid: int, metodo: str, caminho: str) -> None:
    """A member opened (or changed) a patient's clinical data: one line in the history, not one per screen refresh."""
    q = db.quem.get()
    if not q:
        return
    nome = db.value("SELECT nome FROM patients WHERE id = ?", pid) or "paciente"
    agora = db.now(seconds=True)
    if metodo == "GET" and db.value("SELECT 1 FROM historico WHERE user_id = ? AND patient_id = ? AND acao = 'clinico' AND quando >= ?",
                                    q["user_id"], pid, (agora - timedelta(minutes=VISTO_MINUTOS)).isoformat(timespec="seconds")):
        return
    texto = f"Abriu dados clínicos de {nome}." if metodo == "GET" else f"Mexeu em dados clínicos de {nome}."
    if metodo != "GET":
        q["registrado"] = True
    with db.tx() as c:
        c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, patient_id, ip) VALUES (?, ?, ?, 'equipe', 'clinico', ?, ?, ?)",
                  (agora.isoformat(timespec="seconds"), q["user_id"], q["nome"], texto, pid, q.get("ip", "")))


# what a member's change the route itself did not write in the history says there: where it was, by whom and when
ESCRITA_AREAS = ((("/api/appointments", "/api/agenda", "/api/blocks", "/api/eventos"), "Mexeu na agenda"),
                 (("/api/waitlist",), "Mexeu na lista de espera"),
                 (("/api/patients",), "Mexeu no cadastro de pacientes"),
                 (("/api/charges", "/api/cobrancas", "/api/convenios", "/api/despesas", "/api/lancamentos", "/api/custos",
                   "/api/financeiro", "/api/notas"), "Mexeu no financeiro"),
                 (("/api/outbox",), "Mexeu nas mensagens"),
                 (("/api/documentos",), "Mexeu nos documentos"),
                 (("/api/profile", "/api/meusite", "/api/personalizar"), "Mexeu nas configurações"),
                 (("/api/oc",), "Mexeu na medicina do trabalho"))
# one's own account, the day's list and the alerts: nothing of the clinic changes
SEM_HISTORICO = ("/api/auth/", "/api/conta/", "/api/push/", "/api/meu-acesso", "/api/pendencias/", "/api/alerts/", "/api/secretaria")


def registrar_escrita(caminho: str) -> None:
    q = db.quem.get()
    if not q or q.get("registrado") or caminho.startswith(SEM_HISTORICO):
        return
    frase = next((f for prefixos, f in ESCRITA_AREAS if caminho.startswith(prefixos)), "Fez uma alteração")
    pid = int(m[1]) if (m := re.match(r"/api/patients/(\d+)", caminho)) else None
    nome = db.value("SELECT nome FROM patients WHERE id = ?", pid) if pid else None
    with db.tx() as c:
        c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, patient_id, ip) VALUES (?, ?, ?, 'equipe', 'alteracao', ?, ?, ?)",
                  (db.now(seconds=True).isoformat(timespec="seconds"), q["user_id"], q["nome"],
                   f"{frase}{f' ({nome})' if nome else ''}.", pid if nome else None, q.get("ip", "")))


# ------------------------------------------------------------------ what shared routes leave out
def alerta_visivel(a: dict) -> bool:
    """An alert by where it leads: the agenda, the money and the waiting list are administrative; the others (risk,
    a questionnaire, a low feedback, a patient drifting away) are about the patient's care."""
    link = a.get("link") or ""
    if link.startswith("/agenda"):
        return pode("agenda_ver")
    if link.startswith("/financeiro"):
        return pode("financeiro_ver")
    if link.startswith("/pacientes?aba=espera"):
        return pode("espera")
    return ve_clinico(a.get("patient_id"))


def filtrar_alertas(lista: list[dict]) -> list[dict]:
    return lista if not eh_membro() else [a for a in lista if alerta_visivel(a)]


def _sessao_admin(a: dict) -> dict:
    """A session as the agenda shows it to someone without clinical access: no notes typed in the room, no demand."""
    for k in ("rascunho", "rascunho_copiado", "demanda", "escala"):
        if k in a:
            a[k] = ""
    return a


def filtrar_sessoes(lista: list[dict]) -> list[dict]:
    if not eh_membro():
        return lista
    return [a if ve_clinico(a.get("patient_id")) else _sessao_admin(a) for a in lista]


def filtrar_sessao(a: dict) -> dict:
    """One session (main.get_appointment): its clinical companions go away without clinical access to the patient."""
    if not eh_membro() or ve_clinico(a["patient_id"]):
        return a
    _sessao_admin(a)
    a.update({"notas": [], "tarefas": [], "escala_pontos": [], "humor": [], "checkin": None, "medidas": [],
              "tem_plano": False, "transcricao": {"motivo": "Sem acesso clínico.", "motivo_meet": "Sem acesso clínico.", "motor": "", "via": "",
                                                   "id": None, "ativa": False, "servidor": False, "trechos": 0, "ia": None}})
    a["contato_emergencia"] = a.get("contato_emergencia") if pode("pacientes_ver") else ""
    return a


def filtrar_paciente(p: dict) -> dict:
    """A patient's page for a member: the clinical part only with clinical access to this patient, the money only with
    the financial switch. `acesso_clinico` tells the screens which tabs to show."""
    if not eh_membro():
        p["acesso_clinico"] = True
        return p
    clin = ve_clinico(p["id"])
    if not clin:
        p.update({"notas": [], "tarefas": [], "escalas": [], "humor": [], "registros": [], "checkins": [], "medidas": [],
                  "plano": None, "formulacao": {}, "formulacao_outras": [], "anamnese": {}, "demanda": "", "trajetoria": None, "questionarios_sugeridos": [],
                  "alta_mensagem": "", "escala": ""})  # the questionnaire followed says something clinical too (as the list blanks it)
        if p.get("questionario_inicial"):  # the answers are clinical; whether it is on is not
            p["questionario_inicial"] = {**p["questionario_inicial"], "respostas": []}
        p["alertas"] = [a for a in p["alertas"] if alerta_visivel(a)]
        p["documentos"] = [d for d in p["documentos"] if d["tipo"] in DOCS_ADM] if pode("documentos_adm") else []
        p["sessoes"] = [_sessao_admin(a) for a in p["sessoes"]]
        t = p.get("transcricao") or {}
        p["transcricao"] = {"disponivel": False, "autorizada": bool(t.get("autorizada")), "autorizada_em": None, "via": None,
                            "termo_novo": False, "termo": "", "agora": [], "lista": []}
    if not pode("financeiro_ver"):
        p["cobrancas"] = []
    if not (pode("mensagens") or pode("agenda_confirmar")):
        p["mensagens"] = []
    if not pode("pacientes_ver"):  # reached with clinical access only: the care, not the sign-up
        for k in ("cpf", "responsavel_cpf", "endereco", "rua", "numero", "complemento", "bairro", "cep", "carteirinha"):
            if k in p:
                p[k] = ""
    p["acesso_clinico"] = clin
    return p


def filtrar_lista(pacs: list[dict]) -> list[dict]:
    """The list of patients (main.list_patients): names and the administrative columns; the clinical ones (demand,
    questionnaire, its points, new records, the alert) only with clinical access to each patient."""
    if not eh_membro():
        return pacs
    fin = pode("financeiro_ver")
    for p in pacs:
        if not ve_clinico(p["id"]):
            p.update({"demanda": "", "escala": "", "pontos": [], "fora_trajetoria": False, "alerta": None, "registros_novos": 0,
                      "tarefas_pendentes": 0, "tarefas_atrasadas": 0})
        if not fin:
            p["em_aberto"] = 0
    return pacs


PERFIL_FISCAL = ("fiscal", "metas", "saldo_inicial", "saldo_inicial_em")


def filtrar_perfil(p: dict) -> dict:
    """The consultório's profile for a member: never the connected Google account; the tax data with the cash switch."""
    if not eh_membro():
        return p
    p = {**p, "google": "{}"}
    if not pode("financeiro_caixa"):
        p.update({"fiscal": "{}", "metas": {}, "saldo_inicial": 0, "saldo_inicial_em": None})
    return p


# what each switch lets a member change in PUT /api/profile (main.put_profile); the rest of the body is left out
PERFIL_CAMPOS = {
    "configuracoes": {"telefone", "valor_sessao", "duracao", "chave_pix", "cidade", "antecedencia_cancelamento", "antecedencia_agendamento",
                      "horarios", "contrato_texto", "confirmar_quando"},
    "mensagens": {"mensagens", "confirmar_quando"},
    "site": {"nome_consultorio", "apresentacao", "boas_vindas", "cor", "cor_escura", "foto", "foto_tipo", "foto_psi", "instagram",
             "aceitando", "mostrar_whatsapp", "titulo_prof", "mostrar_horarios", "end_logradouro", "end_bairro", "end_uf", "end_cep",
             "mostrar_endereco", "seo_titulo", "seo_descricao", "estilo"},
}


def corpo_do_perfil(body: dict) -> dict:
    if not eh_membro():
        return body
    pode_mudar = set().union(*(campos for k, campos in PERFIL_CAMPOS.items() if pode(k)))
    return {k: v for k, v in body.items() if k in pode_mudar}


# the patient's fields that are about the care, not the sign-up (main.patch_patient, main.create_patient)
PACIENTE_CLINICO = ("demanda", "escala", "abordagem", "formulacao", "anamnese", "status", "alta_mensagem",
                    "alta_followup", "alta_desmarcar")


def corpo_do_paciente(pid: int | None, body: dict) -> dict:
    """What a member may change in a patient: the sign-up with pacientes_editar, the care with clinical access."""
    if not eh_membro():
        return body
    clin = ve_clinico(pid) if pid is not None else ve_clinico(None)
    cad = pode("pacientes_editar")
    return {k: v for k, v in body.items() if (clin if k in PACIENTE_CLINICO else cad)}


# ------------------------------------------------------------------ the master's screen: the team
def _uid(uid: int) -> dict:
    m = colaborador(uid)
    if not m:
        raise HTTPException(404, "Essa pessoa não está na equipe.")
    return m


def _permissoes(v) -> list[str]:
    if not isinstance(v, list) or any(k not in PERMISSOES for k in v):
        raise HTTPException(422, "Permissão desconhecida.")
    ks = set(v)
    ks |= {DEPENDE[k] for k in ks if k in DEPENDE}
    return [k for k in PERMISSOES if k in ks]


def _funcao(body: dict) -> tuple[str, str]:
    f = str(body.get("funcao") or "")
    if f not in FUNCOES:
        raise HTTPException(422, "Escolha a função.")
    outra = re.sub(r"\s+", " ", str(body.get("funcao_outra") or "")).strip()[:60] if f == "outro" else ""
    return f, outra


def _nome(v) -> str:
    n = re.sub(r"\s+", " ", str(v or "")).strip()[:120]
    if not n:
        raise HTTPException(422, "Escreva o nome da pessoa.")
    return n


def _telefone(v) -> str:
    s = str(v or "").strip()
    if not s:
        return ""
    from . import main  # the same mobile rule as the patients' (main imports this module)
    return main.celular(s, "O celular")


def _status(m: dict) -> str:
    if not m["ativo"]:
        return "desativado"
    # never created a password: still an invite, also when its link was cancelled (deactivated) or expired
    return "convite" if m["senha_vazia"] else "ativo"


def _linha(m: dict) -> dict:
    return {"id": m["id"], "nome": m["nome"], "email": m["email"], "funcao": m["funcao"], "funcao_outra": m["funcao_outra"],
            "funcao_nome": funcao_nome(m), "telefone": m["telefone"], "permissoes": m["permissoes"], "clinico": m["clinico"],
            "pacientes": m["pacientes"], "clinico_em": m["clinico_em"], "status": _status(m), "ultimo_acesso": m["ultimo_acesso"],
            "convidado_em": m["convidado_em"], "convite_expira": m["convite_expira"] if m["convite"] else None,
            "desativado_em": m["desativado_em"], "termo_em": m["termo_em"] if m["termo_versao"] >= TERMO_VERSAO else None,
            "sessoes": m["sessoes"], "registro": m.get("registro") or "", "registro_uf": m.get("registro_uf") or ""}


def _membros() -> list[dict]:
    out = []
    for r in db.rows("SELECT u.id FROM users u JOIN colaboradores c ON c.user_id = u.id ORDER BY c.ativo DESC, u.nome"):
        m = colaborador(r["id"])
        m["senha_vazia"] = db.value("SELECT senha = '!' FROM users WHERE id = ?", m["id"])
        m["sessoes"] = db.value("SELECT COUNT(*) FROM auth_sessions WHERE user_id = ? AND expira_em > ?", m["id"], iso(db.now())) or 0
        out.append(_linha(m))
    return out


def _historico(c, acao: str, texto: str, patient_id: int | None = None) -> None:
    q = db.quem.get() or {}
    c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, patient_id, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
              (db.now(seconds=True).isoformat(timespec="seconds"), q.get("user_id"), q.get("nome") or logic.psicologo(), q.get("papel") or "psi",
               acao, texto, patient_id, q.get("ip", "")))


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _novo_convite(c, uid: int) -> tuple[str, str]:
    token = secrets.token_urlsafe(24)
    expira = iso(db.now() + timedelta(days=CONVITE_DIAS))
    c.execute("UPDATE colaboradores SET convite = ?, convite_expira = ? WHERE user_id = ?", (_h(token), expira, uid))
    return token, expira


def _convite_resposta(m: dict, token: str, expira: str) -> dict:
    slug = auth.slug_atual()
    caminho = f"/c/{slug}/equipe/{token}"
    # a clinic with no name of its own: "a equipe de Helena Duarte" would repeat who invited
    proprio = (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip()
    onde = f"para a equipe de {proprio}" if proprio else "para a equipe da clínica"
    texto = (f"Oi, {logic.primeiro_nome(m['nome'])}. {logic.psicologo()} chamou você {onde} no Navid, como "
             f"{funcao_na_frase(m)}. Crie a sua senha neste link, que vale por {CONVITE_DIAS} dias: {{link}}")
    return {"id": m["id"], "token": token, "slug": slug, "caminho": caminho, "expira_em": expira, "mensagem": texto}


def catalogo() -> dict:
    return {"funcoes": [{"chave": k, "nome": v, "padrao": PADRAO[k]} for k, v in FUNCOES.items()],
            "areas": [{"chave": a, "nome": n, "itens": [{"chave": k, "rotulo": r, "dica": d} for k, r, d in itens]} for a, n, itens in AREAS],
            "depende": DEPENDE, "clinico": {"texto": CLINICO_TEXTO, "aviso": CLINICO_AVISO},
            "termo": {"versao": TERMO_VERSAO, "texto": termo_texto()}}


@router.get("/colaboradores")
def listar():
    return {"membros": _membros(), **catalogo(),
            "pacientes": db.rows("SELECT id, nome, status FROM patients WHERE status != 'arquivado' ORDER BY status = 'ativo' DESC, nome")}


@router.post("/colaboradores")
def convidar(body: dict = Body(...)):
    """{nome, email, funcao, funcao_outra?, telefone?, permissoes?} -> the invite link to send. The person creates their
    own password from it. One e-mail, one account in the whole Navid: a psychologist's, a patient's or another team's
    e-mail can't be used."""
    nome = _nome(body.get("nome"))
    email = str(body.get("email") or "").strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 200:
        raise HTTPException(422, "Escreva um e-mail válido.")
    funcao, outra = _funcao(body)
    perms = _permissoes(body["permissoes"]) if "permissoes" in body else PADRAO[funcao]
    tel = _telefone(body.get("telefone"))
    if db.value("SELECT 1 FROM users WHERE email = ?", email) or central.tem_conta(email):
        raise HTTPException(409, "Esse e-mail já tem uma conta no Navid, de psicólogo(a), de paciente ou de outra equipe. Use outro e-mail.")
    agora = iso(db.now())
    with db.tx() as c:
        uid = c.execute("INSERT INTO users (email, nome, senha, papel, criado_em) VALUES (?, ?, '!', 'equipe', ?)", (email, nome, agora)).lastrowid
        c.execute("INSERT INTO colaboradores (user_id, funcao, funcao_outra, telefone, permissoes, convidado_em, registro, registro_uf) "
                  "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                  (uid, funcao, outra, tel, json.dumps(perms), agora, re.sub(r"\s+", " ", str(body.get("registro") or "")).strip()[:30],
                   re.sub(r"[^A-Za-z]", "", str(body.get("registro_uf") or "")).upper()[:2]))
        token, expira = _novo_convite(c, uid)
        m = {"id": uid, "nome": nome, "funcao": funcao, "funcao_outra": outra}
        _historico(c, "equipe", f"Convidou {nome} para a equipe, como {funcao_na_frase(m)}.")
    central.conta(email, auth.slug_atual(), "equipe")
    return _convite_resposta(m, token, expira)


@router.patch("/colaboradores/{uid}")
def editar(uid: int, body: dict = Body(...)):
    """Name, função, phone, switches and clinical access. Turning clinical access on needs `confirmar`: the screen showed
    the psychologist's responsibility first."""
    m = _uid(uid)
    sets: dict = {}
    mudou: list[str] = []
    if "nome" in body:
        sets["nome"] = _nome(body["nome"])
    if "funcao" in body:
        sets["funcao"], sets["funcao_outra"] = _funcao(body)
    if "telefone" in body:
        sets["telefone"] = _telefone(body["telefone"])
    if "registro" in body:  # CRM, CRFa, CRP, CREA: vai no ASO, nos laudos e no eSocial
        sets["registro"] = re.sub(r"\s+", " ", str(body["registro"] or "")).strip()[:30]
    if "registro_uf" in body:
        sets["registro_uf"] = re.sub(r"[^A-Za-z]", "", str(body["registro_uf"] or "")).upper()[:2]
    if "permissoes" in body:
        novas = _permissoes(body["permissoes"])
        if novas != m["permissoes"]:
            sets["permissoes"] = json.dumps(novas)
            ligou = [k for k in novas if k not in m["permissoes"]]
            tirou = [k for k in m["permissoes"] if k not in novas]
            rot = {k: r for _, _, itens in AREAS for k, r, _ in itens}
            mudou.append("; ".join(x for x in (("ligou " + ", ".join(rot[k].lower() for k in ligou)) if ligou else "",
                                                ("desligou " + ", ".join(rot[k].lower() for k in tirou)) if tirou else "") if x))
    if "clinico" in body or "pacientes" in body:
        clin = str(body.get("clinico", m["clinico"]) or "")
        if clin not in ("", "todos", "alguns"):
            raise HTTPException(422, "Acesso clínico: nenhum, todos os pacientes ou alguns.")
        pacs = body.get("pacientes", m["pacientes"])
        if not isinstance(pacs, list) or not all(str(x).isdigit() for x in pacs):
            raise HTTPException(422, "Escolha os pacientes da lista.")
        pacs = sorted({int(x) for x in pacs})
        if pacs and len(db.rows(f"SELECT id FROM patients WHERE id IN ({', '.join('?' * len(pacs))})", *pacs)) != len(pacs):
            raise HTTPException(422, "Algum paciente escolhido não está mais no cadastro.")
        if clin == "alguns" and not pacs:
            raise HTTPException(422, "Escolha pelo menos um paciente, ou deixe o acesso clínico desligado.")
        pacs = pacs if clin == "alguns" else []
        amplia = (clin and not m["clinico"]) or (clin == "todos" and m["clinico"] != "todos") or (clin == "alguns" and set(pacs) - set(m["pacientes"]))
        if amplia and not body.get("confirmar"):
            raise HTTPException(409, CLINICO_AVISO)
        if clin != m["clinico"] or pacs != m["pacientes"]:
            sets.update({"clinico": clin, "pacientes": json.dumps(pacs), "clinico_em": iso(db.now()) if clin else None})
            if not clin:
                mudou.append("desligou o acesso clínico")
            elif clin == "todos":
                mudou.append("liberou o acesso clínico a todos os pacientes")
            else:
                nomes = [r["nome"] for r in db.rows(f"SELECT nome FROM patients WHERE id IN ({', '.join('?' * len(pacs))}) ORDER BY nome", *pacs)]
                mudou.append("liberou o acesso clínico a " + ", ".join(nomes))
    if not sets:
        return _linha_de(uid)
    with db.tx() as c:
        if "nome" in sets:
            c.execute("UPDATE users SET nome = ? WHERE id = ?", (sets.pop("nome"), uid))
        if sets:
            c.execute(f"UPDATE colaboradores SET {', '.join(k + ' = ?' for k in sets)} WHERE user_id = ?", (*sets.values(), uid))
        nome = c.execute("SELECT nome FROM users WHERE id = ?", (uid,)).fetchone()[0]
        _historico(c, "equipe", f"Mudou o acesso de {nome}: " + "; ".join(x for x in mudou if x) + "." if mudou else f"Atualizou os dados de {nome}.")
    return _linha_de(uid)


def _linha_de(uid: int) -> dict:
    return next(x for x in _membros() if x["id"] == uid)


@router.post("/colaboradores/{uid}/convite")
def reenviar(uid: int):
    """A new link: for someone who never came in, or to create a new password (the old one keeps working until then)."""
    m = _uid(uid)
    if not m["ativo"]:
        raise HTTPException(409, "Reative o acesso antes de mandar um link novo.")
    with db.tx() as c:
        token, expira = _novo_convite(c, uid)
        _historico(c, "equipe", f"Gerou um link novo de acesso para {m['nome']}.")
    return _convite_resposta(m, token, expira)


def _derrubar(c, uid: int) -> int:
    return c.execute("DELETE FROM auth_sessions WHERE user_id = ?", (uid,)).rowcount


@router.post("/colaboradores/{uid}/desativar")
def desativar(uid: int):
    """At once: every session of the person ends, the account and the history stay."""
    m = _uid(uid)
    with db.tx() as c:
        c.execute("UPDATE colaboradores SET ativo = 0, desativado_em = ?, convite = NULL WHERE user_id = ?", (iso(db.now()), uid))
        _derrubar(c, uid)
        _historico(c, "equipe", f"Desativou o acesso de {m['nome']}.")
    return _linha_de(uid)


@router.post("/colaboradores/{uid}/reativar")
def reativar(uid: int):
    """Back in. Someone who never created a password had the invite cancelled when deactivated: a new link comes with
    the answer, for the screen to show it at once."""
    m = _uid(uid)
    nunca = db.value("SELECT senha = '!' FROM users WHERE id = ?", uid) == 1
    with db.tx() as c:
        c.execute("UPDATE colaboradores SET ativo = 1, desativado_em = NULL WHERE user_id = ?", (uid,))
        _historico(c, "equipe", f"Reativou o acesso de {m['nome']}.")
        convite = _novo_convite(c, uid) if nunca else None
    return {**_linha_de(uid), **({"convite": _convite_resposta(m, *convite)} if convite else {})}


@router.post("/colaboradores/{uid}/sair")
def sair_de_tudo(uid: int):
    m = _uid(uid)
    with db.tx() as c:
        n = _derrubar(c, uid)
        _historico(c, "equipe", f"Encerrou as sessões de {m['nome']} em todos os aparelhos.")
    return {"ok": True, "sessoes": n}


@router.delete("/colaboradores/{uid}")
def remover(uid: int):
    """The account goes away (the e-mail is free again); what the person did stays in the history under their name."""
    m = _uid(uid)
    with db.tx() as c:
        c.execute("DELETE FROM users WHERE id = ?", (uid,))
        _historico(c, "equipe", f"Removeu {m['nome']} ({funcao_nome(m)}) da equipe.")
    central.tirar_conta(m["email"], auth.slug_atual())
    return {"ok": True}


ACOES = {"entrou": "Entradas e saídas", "saiu": "Entradas e saídas", "senha": "Entradas e saídas", "clinico": "Dados clínicos abertos", "alteracao": "Alterações",
         "equipe": "Equipe", "termo": "Termo de confidencialidade"}


@router.get("/colaboradores/historico")
def historico(pessoa: int | None = None, acao: str = "", antes: int | None = None, limite: int = 100):
    """Who did what and when, newest first. `pessoa`: one user (the psychologist or a member); `acao`: entradas (logins
    and logouts), clinico, alteracao, equipe or termo; `antes`: the next page (the last id seen)."""
    onde, args = [], []
    if pessoa:
        onde.append("user_id = ?")
        args.append(pessoa)
    if acao == "entradas":
        onde.append("acao IN ('entrou', 'saiu', 'senha')")
    elif acao in ACOES:
        onde.append("acao = ?")
        args.append(acao)
    if antes:
        onde.append("id < ?")
        args.append(antes)
    n = max(1, min(int(limite), 300))
    itens = db.rows(f"SELECT * FROM historico {'WHERE ' + ' AND '.join(onde) if onde else ''} ORDER BY id DESC LIMIT ?", *args, n + 1)
    pessoas = db.rows("SELECT user_id, nome, papel, MAX(quando) ultimo FROM historico WHERE user_id IS NOT NULL GROUP BY user_id ORDER BY papel = 'psi' DESC, nome")
    return {"itens": itens[:n], "mais": len(itens) > n, "pessoas": pessoas}


# ------------------------------------------------------------------ the member's own
@router.get("/meu-acesso")
def meu_acesso():
    u = auth.eu() or {}
    if u.get("papel") != "equipe":
        raise HTTPException(404, "Isso é do acesso da equipe.")
    m = colaborador(u["id"])
    return {**publico(m), "nome": m["nome"], "email": m["email"], "termo": {"versao": TERMO_VERSAO, "texto": termo_texto()},
            "termo_em": m["termo_em"], "psicologo": logic.psicologo(), **catalogo()}


def _aceitar_termo(c, uid: int, ip: str) -> None:
    c.execute("UPDATE colaboradores SET termo_versao = ?, termo_em = ?, termo_ip = ? WHERE user_id = ?",
              (TERMO_VERSAO, db.now(seconds=True).isoformat(timespec="seconds"), ip, uid))


@router.post("/meu-acesso/termo")
def aceitar_termo(request: Request, body: dict = Body(...)):
    u = auth.eu() or {}
    if u.get("papel") != "equipe":
        raise HTTPException(404, "Isso é do acesso da equipe.")
    if body.get("aceito") is not True:
        raise HTTPException(422, "Marque que leu e aceita o termo.")
    with db.tx() as c:
        _aceitar_termo(c, u["id"], auth._ip_curto(request))
        _historico(c, "termo", f"Aceitou o termo de confidencialidade (versão {TERMO_VERSAO}).")
    return {"ok": True}


# ------------------------------------------------------------------ the invite, before logging in
def _convite(token: str) -> dict:
    r = db.row("SELECT user_id FROM colaboradores WHERE convite = ? AND convite_expira > ? AND ativo = 1", _h(token), iso(db.now()))
    if not r:
        if db.value("SELECT 1 FROM colaboradores WHERE convite = ? AND ativo = 1", "usado:" + _h(token)):
            raise HTTPException(410, "Você já criou a sua senha por este link. Entre com o seu e-mail.")
        raise HTTPException(404, "Este link não vale mais. Peça um link novo a quem convidou você.")
    return colaborador(r["user_id"])


@router.get("/c/{slug}/equipe/{token}")
def ver_convite(slug: str, token: str):
    with auth._no_consultorio(slug):
        m = _convite(token)
        return {"nome": m["nome"], "email": m["email"], "funcao": funcao_na_frase(m), "psicologo": logic.psicologo(), "marca": auth.marca(),
                "senha_nova": db.value("SELECT senha != '!' FROM users WHERE id = ?", m["id"]) == 1,
                "termo": {"versao": TERMO_VERSAO, "texto": termo_texto()}, "termo_aceito": m["termo_versao"] >= TERMO_VERSAO}


@router.post("/c/{slug}/equipe/{token}")
def aceitar_convite(slug: str, token: str, request: Request, response: Response, body: dict = Body(...)):
    """{senha, termo: true}: the password (a new one, when the link was sent for that) and the confidentiality term.
    Every other session of the person ends, and this browser comes in."""
    auth._limite(f"equipe-convite|{auth._ip(request)}")
    slug = central.canonico(slug) or slug  # a link sent before the clinic changed its address
    with auth._no_consultorio(slug):
        m = _convite(token)
        auth._valida(m["email"], body.get("senha", ""))
        termo = m["termo_versao"] >= TERMO_VERSAO
        if not termo and body.get("termo") is not True:
            raise HTTPException(422, "Leia e marque que aceita o termo de confidencialidade.")
        from . import plano  # the codes live there (it imports auth)
        if pede := plano.convite_confirmado(request, f"{slug}:{token}", m["email"], body.get("codigo"), body.get("pular") is True):
            return pede
        ip = auth._ip_curto(request)
        quem = db.quem.set({"user_id": m["id"], "nome": m["nome"], "papel": "equipe", "ip": ip})
        try:
            with db.tx() as c:
                c.execute("UPDATE users SET senha = ? WHERE id = ?", (auth.hash_senha(body["senha"]), m["id"]))
                # kept as used, so opening the link again says the password exists instead of "expired"
                c.execute("UPDATE colaboradores SET convite = 'usado:' || convite, convite_expira = NULL WHERE user_id = ?", (m["id"],))
                _derrubar(c, m["id"])
                if not termo:
                    _aceitar_termo(c, m["id"], ip)
                    _historico(c, "termo", f"Aceitou o termo de confidencialidade (versão {TERMO_VERSAO}).")
                _historico(c, "equipe", "Criou a senha pelo link de acesso.")
                central.conta(m["email"], slug, "equipe")  # inside: refused, the password and the link stay as they were
        finally:
            db.quem.reset(quem)
        auth._entrar(response, request, m["id"], slug)
        auth.historico_entrada(request, m["id"])
    auth.acesso_registrado(request, m["email"], slug, "equipe", True)
    return {"ok": True}
