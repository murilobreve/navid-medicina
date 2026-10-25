"""The contract with the patient: a model that follows the CFP's rules, filled in with the consultório's and the
patient's own data, sent for acceptance by hand (or on sign-up, when the psychologist turns that on), and accepted
in the patient's app with the date, time, version and network address kept next to the exact text accepted.

The model is plain text with {campos} and blocks that show only when they apply:
[[online]]...[[/online]], [[presencial]]...[[/presencial]], [[menor]]...[[/menor]], [[adulto]]...[[/adulto]],
[[convenio]]...[[/convenio]] and [[particular]]...[[/particular]].

Contract for other fronts: pendente(pid) is the contract waiting for the patient (or None); enviar(c, pid, via)
sends one; ao_cadastrar(c, pid) is what a new patient triggers."""

import hashlib
import json
import os
import re
from datetime import date

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import Response

from . import auth, contrato_folha, db, ia, jornada, logic
from .auth import own_patient, paciente
from .db import iso, log

router = APIRouter(prefix="/api")

MODELO = """CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS

1. As partes
Psicólogo(a): {nome_psicologo}, inscrito(a) no Conselho Regional de Psicologia sob o número CRP {crp}, responsável por {nome_consultorio}[[presencial]], com endereço em {endereco_consultorio}[[/presencial]]. Contato: {telefone_psicologo}, {email_psicologo}.
Paciente: {nome_paciente}. CPF: {cpf_paciente}. Nascimento: {nascimento_paciente}. Endereço: {endereco_paciente}. Contato: {telefone_paciente}.
[[menor]]Responsável legal: {responsavel_nome}. CPF: {responsavel_cpf}. Contrata o atendimento e aceita este contrato em nome do(a) paciente, menor de idade.[[/menor]]

2. O que é contratado
Atendimento psicológico (psicoterapia), um serviço de saúde voltado ao cuidado e ao bem-estar psicológico do(a) paciente, conduzido de acordo com o Código de Ética Profissional do Psicólogo e as resoluções do Conselho Federal de Psicologia (CFP). A psicoterapia não promete resultados: o processo é construído em conjunto, e o(a) paciente pode perguntar sobre o método e o andamento do trabalho a qualquer momento.

3. Modalidade
Os atendimentos são {modalidade}.
[[online]]As sessões online acontecem por {plataforma_online}, com áudio e vídeo, em ambiente reservado dos dois lados, de preferência com fones de ouvido. Nenhuma sessão é gravada. Se a conexão cair, o(a) psicólogo(a) tenta retomar pelo mesmo link; se não for possível em até 10 minutos, entra em contato pelo WhatsApp para continuar por telefone ou repor o tempo perdido, sem custo a mais. O atendimento online segue a Resolução CFP 09/2024 e tem as mesmas regras éticas do presencial.[[/online]]
[[presencial]]As sessões presenciais acontecem em {endereco_consultorio}.[[/presencial]]

4. Duração e frequência
Cada sessão dura {duracao_sessao} minutos, com frequência {frequencia}, no dia e horário combinados. Um atraso do(a) paciente não estende o horário final da sessão. A frequência pode mudar de comum acordo, conforme o andamento do trabalho.

5. Honorários e pagamento
[[particular]]O valor de cada sessão é {valor_sessao}, pago por {forma_pagamento}, {dia_pagamento}.[[/particular]][[convenio]]O atendimento é coberto pelo convênio {convenio}, nas regras do plano. O que o plano não cobrir é combinado antes, por escrito.[[/convenio]] O valor é reajustado {reajuste}, com aviso de pelo menos 30 dias.
Os recibos são emitidos pelo Receita Saúde, da Receita Federal, no CPF de quem paga, e valem para a declaração do Imposto de Renda.

6. Faltas, cancelamentos e remarcações
Desmarcar ou remarcar com pelo menos {antecedencia_cancelamento} de antecedência não tem custo. Com menos tempo, ou numa falta sem aviso, a sessão é cobrada, porque o horário ficou reservado para o(a) paciente. Situações de força maior, como doença ou emergência, são conversadas caso a caso. Quando o(a) psicólogo(a) precisar desmarcar, avisa o quanto antes e oferece outro horário, sem cobrança. Férias e recessos são combinados com antecedência.

7. Sigilo
O que é dito nas sessões é sigiloso, como determinam os artigos 9º e 10 do Código de Ética Profissional do Psicólogo. O sigilo só pode ser quebrado, no limite do estritamente necessário, diante de risco grave à vida ou à integridade do(a) paciente ou de outras pessoas, ou quando a lei obriga, como na comunicação de suspeita de violência contra criança, adolescente, pessoa idosa ou mulher. Sempre que possível, o(a) paciente é avisado(a) antes. Conversas com familiares, escola, médicos ou outros profissionais só acontecem com a autorização do(a) paciente.
[[menor]]No atendimento de criança ou adolescente, os responsáveis recebem só as informações necessárias para o cuidado, sem expor o conteúdo das sessões, conforme o Estatuto da Criança e do Adolescente (ECA) e o Código de Ética.[[/menor]]

8. Prontuário e documentos
O(a) psicólogo(a) mantém o registro documental dos atendimentos (prontuário), conforme as Resoluções CFP 01/2009 e 06/2019, guardado com sigilo por no mínimo 5 anos. O(a) paciente tem direito de acesso às informações do seu registro e pode pedir declarações, atestados, relatórios ou laudos, emitidos conforme as normas do CFP.

9. Comunicação entre as sessões
O WhatsApp {telefone_psicologo} e o aplicativo da clínica servem para assuntos administrativos: horários, pagamentos e documentos. As mensagens são respondidas {prazo_resposta}. Os assuntos da terapia são tratados nas sessões.

10. Situações de crise e emergência
A psicoterapia não é um serviço de urgência. Numa crise ou situação de risco, procure ajuda imediata: CVV, ligue 188 (24 horas, ligação gratuita); SAMU, ligue 192; ou vá ao pronto-socorro mais próximo. Contato de emergência informado pelo(a) paciente: {contato_emergencia}.

11. Proteção de dados (LGPD)
Os dados pessoais e de saúde do(a) paciente são dados sensíveis, protegidos pela Lei Geral de Proteção de Dados (Lei 13.709/2018). Eles são usados só para prestar o atendimento, emitir recibos e cumprir obrigações legais e éticas, e ficam guardados com segurança pelo prazo exigido. A clínica usa o Navid, uma plataforma de psicologia, para agenda, prontuário, pagamentos e sessões online; o Navid trata os dados como operador, com acesso restrito e criptografia. Transcrição de sessões e ferramentas de inteligência artificial só são usadas com um consentimento específico do(a) paciente, que pode ser retirado a qualquer momento. O(a) paciente pode pedir acesso, correção ou informações sobre os seus dados, e revogar consentimentos, falando com o(a) psicólogo(a).

12. Encerramento
O(a) paciente pode encerrar o atendimento quando quiser, de preferência conversando sobre isso numa sessão. O(a) psicólogo(a) pode encerrar quando entender que o trabalho não está sendo útil ou por outro motivo justo, avisando com {aviso_encerramento} de antecedência sempre que possível e indicando outros profissionais quando for o caso. Sessões feitas e não pagas continuam devidas.

13. Vigência e foro
Este contrato vale a partir do aceite e por tempo indeterminado, enquanto durar o atendimento. Mudanças nas condições são feitas numa versão nova, enviada para aceite. Fica eleito o foro da comarca de {foro} para resolver qualquer questão sobre este contrato.

14. Aceite eletrônico
[[adulto]]O(a) paciente declara que leu, entendeu e aceita este contrato.[[/adulto]][[menor]]O(a) responsável legal declara que leu, entendeu e aceita este contrato em nome do(a) paciente.[[/menor]] O aceite feito no aplicativo da clínica fica registrado com data, hora, versão do contrato e o endereço de rede (IP) de onde foi feito, e vale como assinatura eletrônica (Lei 14.063/2020).

{cidade}, {data_hoje}."""
# The model's earlier wordings, the same clauses: a text equal to one of them is the model itself, and a contract
# sent with it is not out of date only because the model was reworded (no new acceptance asked for that).
_NAVID_ANTES = ("A clínica usa o Navid, uma plataforma de psicologia, para agenda, prontuário, pagamentos e sessões online; o Navid trata os dados como operador",
                "A clínica usa a Navid Plataforma de Psicologia para agenda, prontuário, pagamentos e sessões online; a plataforma trata os dados como operadora")
_MODELO_ANTERIOR = MODELO.replace(*_NAVID_ANTES)
MODELOS_ANTES = (_MODELO_ANTERIOR.replace("aplicativo da clínica", "aplicativo do consultório").replace("A clínica usa a Navid", "O consultório usa a Navid"),
                 _MODELO_ANTERIOR)


def e_o_modelo(texto: str) -> bool:
    t = (texto or "").strip()
    return t == MODELO.strip() or any(t == m.strip() for m in MODELOS_ANTES)

# chave: (rótulo, grupo, dica). grupo "consultorio" comes from the profile, "campo" is typed in Configurações,
# "paciente" from the patient's record, "sistema" is worked out.
VARIAVEIS: dict[str, tuple[str, str, str]] = {
    "nome_psicologo": ("Seu nome", "consultorio", ""),
    "crp": ("CRP", "consultorio", "Região e número, por exemplo 06/123456"),
    "nome_consultorio": ("Nome da clínica", "consultorio", ""),
    "endereco_consultorio": ("Endereço da clínica", "consultorio", "Rua, número, bairro, cidade e estado"),
    "telefone_psicologo": ("WhatsApp da clínica", "consultorio", "(11) 98765-4321"),
    "email_psicologo": ("E-mail profissional", "consultorio", ""),
    "cidade": ("Cidade", "consultorio", "São Paulo"),
    "modalidade": ("Modalidade", "consultorio", ""),
    "plataforma_online": ("Plataforma online", "consultorio", ""),
    "duracao_sessao": ("Duração da sessão", "consultorio", ""),
    "antecedencia_cancelamento": ("Antecedência para desmarcar", "consultorio", "24 horas"),
    "foro": ("Foro (comarca)", "campo", "São Paulo/SP"),
    "reajuste": ("Reajuste do valor", "campo", "uma vez por ano, em janeiro, pelo IPCA"),
    "aviso_encerramento": ("Aviso antes de encerrar", "campo", "15 dias"),
    "prazo_resposta": ("Prazo para responder mensagens", "campo", "em até 1 dia útil, em horário comercial"),
    "nome_paciente": ("Nome do paciente", "paciente", ""),
    "cpf_paciente": ("CPF do paciente", "paciente", ""),
    "nascimento_paciente": ("Nascimento do paciente", "paciente", ""),
    "endereco_paciente": ("Endereço do paciente", "paciente", ""),
    "telefone_paciente": ("WhatsApp do paciente", "paciente", ""),
    "email_paciente": ("E-mail do paciente", "paciente", ""),
    "responsavel_nome": ("Responsável legal", "paciente", ""),
    "responsavel_cpf": ("CPF do responsável", "paciente", ""),
    "contato_emergencia": ("Contato de emergência", "paciente", ""),
    "valor_sessao": ("Valor da sessão", "paciente", ""),
    "frequencia": ("Frequência", "paciente", ""),
    "forma_pagamento": ("Forma de pagamento", "paciente", ""),
    "dia_pagamento": ("Dia do pagamento", "paciente", ""),
    "convenio": ("Convênio", "paciente", ""),
    "data_hoje": ("Data de hoje", "sistema", ""),
}
CAMPOS = [k for k, v in VARIAVEIS.items() if v[1] == "campo"]
# what the profile may leave blank and the contract page lets the psychologist fill in, only for the contract
SUPRE = ("nome_psicologo", "crp", "nome_consultorio", "endereco_consultorio", "telefone_psicologo", "email_psicologo", "cidade")
LEGADO = {"duracao": "duracao_sessao", "psicologo": "nome_psicologo"}  # the words of the first, short contract
BLOCOS = ("online", "presencial", "menor", "adulto", "convenio", "particular")
# how the editor names each block (pages/ContratoModelo.tsx): the psychologist never sees the [[codes]]
ROTULOS_BLOCOS = {"menor": "Só para paciente menor de idade", "adulto": "Só para paciente maior de idade",
                  "online": "Só no atendimento online", "presencial": "Só no atendimento presencial",
                  "particular": "Só para paciente particular", "convenio": "Só para paciente de convênio"}
NAO_INFORMADO = "não informado"
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
FREQ = {"semanal": "semanal", "quinzenal": "quinzenal", "mensal": "mensal (a cada 4 semanas)"}
FORMAS = {"pix": "Pix", "dinheiro": "dinheiro", "debito": "cartão de débito", "credito": "cartão de crédito"}
MAX_TEXTO = 20000

EXEMPLOS = {
    "adulto": {"id": None, "nome": "Ana Clara Ribeiro", "cpf": "52998224725", "nascimento": "1994-03-12", "telefone": "11987654321",
               "email": "ana.ribeiro@exemplo.com.br", "endereco": "Rua das Acácias, 120, ap. 34, Pinheiros, São Paulo/SP", "frequencia": "semanal",
               "forma_pagamento": "pix", "dia_pagamento": "cada_sessao", "contato_emergencia": "Marta Ribeiro (Mãe), 11987654321",
               "responsavel_nome": "", "responsavel_cpf": "", "tipo": "particular", "modalidade": "", "contrato_texto": ""},
    "menor": {"id": None, "nome": "Pedro Henrique Alves", "cpf": "", "nascimento": "2014-08-20", "telefone": "11987654321",
              "email": "", "endereco": "Rua das Acácias, 120, ap. 34, Pinheiros, São Paulo/SP", "frequencia": "semanal",
              "forma_pagamento": "pix", "dia_pagamento": "10", "contato_emergencia": "Carla Alves (Mãe), 11987654321",
              "responsavel_nome": "Carla Alves", "responsavel_cpf": "52998224725", "tipo": "particular", "modalidade": "", "contrato_texto": ""},
}


# ------------------------------------------------------------------ the profile's side
def _perfil() -> dict:
    return db.row("SELECT * FROM profile WHERE id = 1") or {}


def campos_salvos(p: dict | None = None) -> dict:
    p = p if p is not None else _perfil()
    v = db.loads(p.get("contrato_campos"), {})
    return {k: str(x) for k, x in v.items() if k in VARIAVEIS} if isinstance(v, dict) else {}


def modelo(p: dict | None = None) -> str:
    p = p if p is not None else _perfil()
    t = (p.get("contrato_texto") or "").strip()
    return MODELO if not t or e_o_modelo(t) else t


def _modalidade_consultorio(p: dict) -> str:
    from . import meusite  # late: meusite pulls in the site's machinery
    return meusite.modalidade(p)


def _modalidade(p: dict, pac: dict) -> str:
    """online | presencial | ambos, for this patient: the consultório's, narrowed by what the patient chose."""
    m = _modalidade_consultorio(p)
    if m == "ambos" and pac.get("modalidade") in ("online", "presencial"):
        return pac["modalidade"]
    return m


def _endereco_consultorio(p: dict) -> str:
    rua, bairro = (p.get("end_logradouro") or "").strip(), (p.get("end_bairro") or "").strip()
    if not rua:
        return ""
    cidade = "/".join(x for x in ((p.get("cidade") or "").strip(), (p.get("end_uf") or "").strip()) if x)
    cep = re.sub(r"\D", "", p.get("end_cep") or "")
    return ", ".join(x for x in (rua, bairro, cidade, f"CEP {cep[:5]}-{cep[5:]}" if len(cep) == 8 else "") if x)


def _telefone(t: str) -> str:
    d = re.sub(r"\D", "", t or "")
    return f"({d[:2]}) {d[2:7]}-{d[7:]}" if len(d) == 11 else (t or "").strip()


def _data(d: str | None) -> str:
    try:
        x = date.fromisoformat((d or "")[:10])
    except ValueError:
        return ""
    return f"{x.day:02d}/{x.month:02d}/{x.year}"


def _plataforma() -> str:
    from . import video
    if video.config()["video"] == "meet":
        return "Google Meet, com o link enviado pelo aplicativo da clínica"
    return "sala de vídeo do Navid, aberta pelo navegador, com conexão criptografada"


def _idade(nasc: str | None) -> int | None:
    try:
        n = date.fromisoformat(nasc) if nasc else None
    except ValueError:
        return None
    if not n:
        return None
    h = db.now().date()
    return h.year - n.year - ((h.month, h.day) < (n.month, n.day))


def menor(pac: dict) -> bool:
    i = _idade(pac.get("nascimento"))
    return i is not None and i < 18


def valores(p: dict, pac: dict, campos: dict | None = None) -> dict[str, str]:
    """Every {campo} for this patient. Empty means missing."""
    campos = campos if campos is not None else campos_salvos(p)
    hoje = db.now().date()
    m = _modalidade(p, pac)
    nome = (p.get("nome") or "").strip()
    horas = int(p.get("antecedencia_cancelamento") or 0)
    dia = str(pac.get("dia_pagamento") or "")
    cv = ""
    if pac.get("tipo") == "convenio":
        cv = (db.value("SELECT nome FROM convenios WHERE id = ?", pac["convenio_id"]) if pac.get("convenio_id") else "") or pac.get("convenio") or ""
    valor = pac.get("valor") or p.get("valor_sessao") or 0
    v = {
        "nome_psicologo": nome,
        "crp": (p.get("crp") or "").strip(),
        "nome_consultorio": (p.get("nome_consultorio") or "").strip() or (f"clínica de {nome}" if nome else ""),
        "endereco_consultorio": _endereco_consultorio(p),
        "telefone_psicologo": _telefone(p.get("telefone") or ""),
        "email_psicologo": (p.get("email") or "").strip(),
        "cidade": (p.get("cidade") or "").strip(),
        "modalidade": {"online": "online, por vídeo", "presencial": "presenciais",
                       "ambos": "online, por vídeo, ou presenciais, conforme o combinado para cada sessão"}[m],
        "plataforma_online": _plataforma(),
        "duracao_sessao": str(p.get("duracao") or 50),
        "antecedencia_cancelamento": f"{horas} horas" if horas else "",
        "nome_paciente": (pac.get("nome") or "").strip(),
        "cpf_paciente": jornada.cpf_formatado(pac.get("cpf") or ""),
        "nascimento_paciente": _data(pac.get("nascimento")),
        "endereco_paciente": (pac.get("endereco") or "").strip(),
        "telefone_paciente": _telefone(pac.get("telefone") or ""),
        "email_paciente": (pac.get("email") or "").strip(),
        "responsavel_nome": (pac.get("responsavel_nome") or "").strip(),
        "responsavel_cpf": jornada.cpf_formatado(pac.get("responsavel_cpf") or ""),
        "contato_emergencia": (pac.get("contato_emergencia") or "").strip(),
        "valor_sessao": logic.reais(float(valor)) if valor else "",
        "frequencia": FREQ.get(pac.get("frequencia") or "", ""),
        "forma_pagamento": FORMAS.get(pac.get("forma_pagamento") or "", ""),
        "dia_pagamento": "no dia de cada sessão" if dia == "cada_sessao" else (f"até o dia {dia} de cada mês" if dia.isdigit() else ""),
        "convenio": cv,
        "data_hoje": f"{hoje.day} de {MESES[hoje.month - 1]} de {hoje.year}",
    }
    for k in CAMPOS:
        v[k] = (campos.get(k) or "").strip()
    for k in SUPRE:  # typed on the contract page when the profile has nothing
        if not v[k]:
            v[k] = (campos.get(k) or "").strip()
    # the first contract's words
    v["duracao"] = v["duracao_sessao"]
    v["psicologo"] = nome or "seu psicólogo"
    v["antecedencia"] = str(horas)
    v["_modalidade"] = m
    return v


def montar(texto: str, v: dict[str, str], pac: dict, casos: dict[str, bool] | None = None) -> list[dict]:
    """The text in pieces: {"t": text} and {"v": campo, "t": value, "falta": bool}. Blocks that do not apply go away.
    `casos`: the blocks of another model (app/documentos.py) and whether each one applies."""
    m = v.get("_modalidade", "online")
    ok = {"online": m in ("online", "ambos"), "presencial": m in ("presencial", "ambos"), "menor": menor(pac), "adulto": not menor(pac),
          "convenio": pac.get("tipo") == "convenio", "particular": pac.get("tipo") != "convenio", **(casos or {})}
    t, antes = texto, None
    while t != antes:  # from the inside out: a block inside another one
        antes = t
        t = re.sub(r"\[\[(\w+)\]\]((?:(?!\[\[\w+\]\]).)*?)\[\[/\1\]\]", lambda x: x.group(2) if ok.get(x.group(1), True) else "", t, flags=re.S)
    t = re.sub(r"[ \t]+\n", "\n", t)
    t = re.sub(r"\n{3,}", "\n\n", t).strip()
    out: list[dict] = []
    for i, parte in enumerate(re.split(r"\{(\w+)\}", t)):
        if i % 2 == 0:
            if parte:
                out.append({"t": parte})
        elif parte in v and not parte.startswith("_"):
            chave = LEGADO.get(parte, parte)
            out.append({"v": chave, "t": v[parte], "falta": not v[parte]})
        else:  # a {word} the psychologist made up stays as written
            out.append({"t": "{" + parte + "}"})
    return out


# what a blank reads like in the text the patient accepts, where "não informado" would break the sentence
# ("pago por {forma_pagamento}, {dia_pagamento}."); the screen still lists them as missing
SEM_VALOR = {"forma_pagamento": "forma a combinar", "dia_pagamento": "em data a combinar"}


def texto_final(pecas: list[dict]) -> str:
    return "".join(x["t"] if not x.get("falta") else SEM_VALOR.get(x.get("v", ""), NAO_INFORMADO) for x in pecas)


def faltam(pecas: list[dict]) -> list[dict]:
    vistos: dict[str, dict] = {}
    for x in pecas:
        if x.get("falta") and x["v"] not in vistos:
            r, g, d = VARIAVEIS.get(x["v"], (x["v"], "campo", ""))
            vistos[x["v"]] = {"chave": x["v"], "rotulo": r, "grupo": g, "dica": d}
    return list(vistos.values())


def _do_consultorio(lista: list[dict]) -> list[dict]:
    return [f for f in lista if f["grupo"] in ("consultorio", "campo")]


def _paciente(pid: int) -> dict:
    pac = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not pac:
        raise HTTPException(404, "Paciente não encontrado.")
    return pac


def para_paciente(pac: dict, p: dict | None = None) -> list[dict]:
    p = p if p is not None else _perfil()
    texto = _texto_base(pac, p)
    return montar(texto, valores(p, pac), pac)


# ------------------------------------------------------------------ the patient's side
def pendente(pid: int) -> dict | None:
    return db.row("SELECT * FROM contratos WHERE patient_id = ? AND aceito_em IS NULL AND cancelado_em IS NULL ORDER BY id DESC LIMIT 1", pid)


def aceitos(pid: int) -> list[dict]:
    return db.rows("SELECT id, versao, texto, enviado_em, aceito_em, aceito_por, menor FROM contratos WHERE patient_id = ? AND aceito_em IS NOT NULL "
                   "ORDER BY aceito_em DESC, id DESC", pid)


def _ultimo(pid: int) -> dict | None:
    return db.row("SELECT * FROM contratos WHERE patient_id = ? AND cancelado_em IS NULL ORDER BY id DESC LIMIT 1", pid)


def _texto_base(pac: dict, p: dict) -> str:
    t = (pac.get("contrato_texto") or "").strip()
    return MODELO if t and e_o_modelo(t) else t or modelo(p)


def assinatura(pac: dict, p: dict, texto: str | None = None) -> str:
    """What this patient's contract is made of (the text it starts from and the blanks typed in Configurações):
    a contract sent with another one is out of date. The patient's own data changing doesn't count."""
    texto = texto if texto is not None else _texto_base(pac, p)
    usados = set(re.findall(r"\{(\w+)\}", texto))
    campos = {k: v for k, v in campos_salvos(p).items() if k in usados}
    return hashlib.sha256((texto + "\x00" + json.dumps(campos, sort_keys=True)).encode()).hexdigest()[:32]


def desatualizado(row: dict | None, pac: dict, p: dict) -> bool:
    """A newer model (or a change made only for this patient) after this one was sent."""
    if not row:
        return False
    if row.get("assinatura"):
        if row["assinatura"] == assinatura(pac, p):
            return False
        # sent with an earlier wording of the model, the model still in use: the same contract
        return not (_texto_base(pac, p) == MODELO and row["assinatura"] in {assinatura(pac, p, m) for m in MODELOS_ANTES})
    return int(row.get("versao") or 1) < int(p.get("contrato_versao") or 1)


def situacao(pac: dict, p: dict | None = None) -> dict:
    p = p if p is not None else _perfil()
    pid = pac["id"]
    ult = _ultimo(pid)
    pend = pendente(pid)
    aceito = db.row("SELECT * FROM contratos WHERE patient_id = ? AND aceito_em IS NOT NULL ORDER BY aceito_em DESC, id DESC LIMIT 1", pid)
    if pend:
        estado = "enviado"
    elif aceito:
        estado = "aceito"
    elif pac.get("contrato_aceito_em"):
        estado = "aceito_antes"  # accepted before contracts were kept with their text
    else:
        estado = "nao_enviado"
    return {"estado": estado, "pendente": _publico(pend), "aceito": _publico(aceito), "antigo_em": pac.get("contrato_aceito_em"),
            "desatualizado": estado == "aceito_antes" and bool(p.get("contrato_em") and pac["contrato_aceito_em"] < p["contrato_em"])
            or desatualizado(aceito if estado == "aceito" else pend if estado == "enviado" else None, pac, p),
            "ultimo_id": ult["id"] if ult else None}


def _publico(r: dict | None) -> dict | None:
    if not r:
        return None
    return {k: r[k] for k in ("id", "versao", "texto", "enviado_em", "via", "aceito_em", "aceito_por", "aceito_ip", "menor", "ajustado")}


def enviar(c, pid: int, via: str = "manual", avisar: bool = True) -> dict:
    """Puts the patient's contract, as it reads today, in their app for acceptance. The one still waiting is replaced."""
    p = _perfil()
    pac = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not pac:
        raise HTTPException(404, "Paciente não encontrado.")
    if pac["status"] == "alta":
        raise HTTPException(422, f"{pac['nome']} está de alta. Retome o atendimento para enviar o contrato.")
    pecas = para_paciente(pac, p)
    falta = _do_consultorio(faltam(pecas))
    if falta:
        raise HTTPException(422, "Antes de enviar, complete no contrato: " + ", ".join(_minuscula(f["rotulo"]) for f in falta) + ".")
    agora = iso(db.now())
    c.execute("UPDATE contratos SET cancelado_em = ? WHERE patient_id = ? AND aceito_em IS NULL AND cancelado_em IS NULL", (agora, pid))
    cur = c.execute("INSERT INTO contratos (patient_id, versao, texto, enviado_em, via, menor, ajustado, assinatura) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (pid, int(p.get("contrato_versao") or 1), texto_final(pecas), agora, via, int(menor(pac)), int(bool((pac.get("contrato_texto") or "").strip())),
                     assinatura(pac, p)))
    if avisar:
        logic.enviar(c, pid, "WhatsApp", logic.assunto("contrato"), logic.texto("contrato", pac["nome"], sem_acesso=not logic.tem_acesso(pid)), "contrato")
    log(c, "psi", logic.psicologo(), f"Enviou o contrato para {pac['nome']} aceitar." if via != "automatico"
        else f"O contrato foi enviado para {pac['nome']} aceitar junto com o cadastro.")
    return {"id": cur.lastrowid}


def _minuscula(rotulo: str) -> str:
    """"Foro (comarca)" -> "foro (comarca)", but "CRP", "CPF do paciente" and "WhatsApp do consultório" stay."""
    w = rotulo.split(" ")[0]
    return rotulo if w.isupper() or any(ch.isupper() for ch in w[1:]) else rotulo[:1].lower() + rotulo[1:]


def ao_cadastrar(c, pid: int) -> bool:
    """A new patient: with the automatic sending on, the contract goes along with the sign-up (its message already
    says the contract is in the app). When the contract still has blanks it waits, and the page says why."""
    if not int(_perfil().get("contrato_auto") or 0):
        return False
    try:
        enviar(c, pid, "automatico", avisar=False)
    except HTTPException:
        return False
    return True


def aceitar_legado(c, pid: int, request: Request | None) -> str:
    """PATCH {contrato: true} from the first version of the app: accepts the one waiting, or today's text."""
    pend = pendente(pid)
    if not pend:
        pac, p = db.row("SELECT * FROM patients WHERE id = ?", pid), _perfil()
        cur = c.execute("INSERT INTO contratos (patient_id, versao, texto, enviado_em, via, menor, ajustado, assinatura) VALUES (?, ?, ?, ?, 'app', ?, ?, ?)",
                        (pid, int(p.get("contrato_versao") or 1), texto_final(para_paciente(pac, p)), iso(db.now()), int(menor(pac)),
                         int(bool((pac.get("contrato_texto") or "").strip())), assinatura(pac, p)))
        pend = {"id": cur.lastrowid}
    quando = db.now(seconds=True).isoformat(timespec="seconds")  # later than an edit made the same minute
    nome = db.value("SELECT nome FROM patients WHERE id = ?", pid) or ""
    c.execute("UPDATE contratos SET aceito_em = ?, aceito_por = ?, aceito_ip = ?, aceito_agente = ? WHERE id = ?",
              (quando, nome, _ip(request) if request else "", _agente(request) if request else "", pend["id"]))
    return quando


def _ip(request: Request) -> str:
    """The full address, kept as evidence of the acceptance (auth._ip groups IPv6 networks for the attempt limits)."""
    if os.environ.get("FLY_APP_NAME"):
        return (request.headers.get("fly-client-ip") or "")[:64]
    return (request.client.host if request.client else "")[:64]


def _agente(request: Request) -> str:
    return (request.headers.get("user-agent") or "")[:300]


def nova_versao(p: dict) -> int:
    """The model's number after a change: it only moves once some contract went out with the current one."""
    v = int(p.get("contrato_versao") or 1)
    return v + 1 if db.value("SELECT 1 FROM contratos WHERE versao = ?", v) else v


def modelo_mudou(c, reenviar: bool) -> int:
    """The model changed: a new version. With `reenviar` (or the automatic sending on) everyone active who already
    had a contract gets the new one to accept. Returns how many."""
    p = db.row("SELECT * FROM profile WHERE id = 1") or {}
    n = 0
    if not (reenviar or int(p.get("contrato_auto") or 0)):
        return 0
    for r in c.execute("SELECT id FROM patients WHERE status = 'ativo' AND (contrato_aceito_em IS NOT NULL OR id IN (SELECT patient_id FROM contratos)) "
                       "AND contrato_texto = ''").fetchall():
        try:
            enviar(c, r[0], "automatico" if not reenviar else "manual")
            n += 1
        except HTTPException:
            pass
    return n


def _resumo_pacientes(p: dict) -> dict:
    ativos = db.rows("SELECT * FROM patients WHERE status = 'ativo'")
    est = [situacao(a, p) for a in ativos]
    return {"ativos": len(ativos), "aceitaram": len([s for s in est if s["estado"] in ("aceito", "aceito_antes") and not s["desatualizado"]]),
            "aguardando": len([s for s in est if s["estado"] == "enviado" and not s["desatualizado"]]),
            "faltam": len([s for s in est if s["estado"] == "nao_enviado" or s["desatualizado"]])}


def estado_modelo() -> dict:
    p = _perfil()
    campos = campos_salvos(p)
    pecas = montar(modelo(p), valores(p, EXEMPLOS["adulto"], campos), EXEMPLOS["adulto"])
    falta = {f["chave"] for f in _do_consultorio(faltam(pecas))}
    # the short form: the contract's own blanks, and what the profile leaves empty (asked only while missing, or once typed here)
    pedir = [k for k in CAMPOS] + [k for k in SUPRE if k in falta or campos.get(k)]
    return {"texto": modelo(p), "padrao": MODELO, "proprio": modelo(p) != MODELO, "campos": campos,
            "pedir": [{"chave": k, "rotulo": VARIAVEIS[k][0], "dica": VARIAVEIS[k][2], "falta": k in falta} for k in pedir],
            "faltam": sorted(falta, key=list(VARIAVEIS).index), "auto": bool(int(p.get("contrato_auto") or 0)),
            "versao": int(p.get("contrato_versao") or 1), "atualizado_em": p.get("contrato_em"),
            "variaveis": [{"chave": k, "rotulo": r, "grupo": g} for k, (r, g, _) in VARIAVEIS.items()],
            **rotulos(), "ia": ia.configurada(),
            "pacientes": _resumo_pacientes(p)}


# ------------------------------------------------------------------ endpoints: the model
@router.get("/contrato")
def get_contrato():
    return estado_modelo()


def _limpar_campos(v) -> dict:
    if not isinstance(v, dict):
        raise HTTPException(422, "Os campos do contrato vieram num formato inesperado.")
    return {k: re.sub(r"\s+", " ", str(x or "")).strip()[:200] for k, x in v.items() if k in CAMPOS or k in SUPRE}


@router.put("/contrato")
def put_contrato(body: dict = Body(...)):
    p = _perfil()
    sets: dict = {}
    if "texto" in body:
        t = str(body["texto"] or "").strip()
        if len(t) > MAX_TEXTO:
            raise HTTPException(422, "O contrato ficou longo demais. Tente encurtar algumas cláusulas.")
        if e_o_modelo(t):
            t = ""  # the model itself (or an earlier wording of it): it follows the Navid's updates
        if t != (p.get("contrato_texto") or "").strip():
            sets["contrato_texto"] = t
    if "campos" in body:
        novos = {k: v for k, v in _limpar_campos(body["campos"]).items() if v}
        if novos != {k: v for k, v in campos_salvos(p).items() if v}:
            sets["contrato_campos"] = json.dumps(novos, ensure_ascii=False)
    mudou = bool(sets)
    if "auto" in body:
        sets["contrato_auto"] = int(bool(body["auto"]))
    if not sets:
        return estado_modelo()
    with db.tx() as c:
        if mudou:
            sets["contrato_em"] = iso(db.now())
            sets["contrato_versao"] = nova_versao(p)
        c.execute(f"UPDATE profile SET {', '.join(k + ' = ?' for k in sets)} WHERE id = 1", tuple(sets.values()))
        if mudou:
            log(c, "psi", logic.psicologo(), "Atualizou o modelo de contrato.")
        elif "contrato_auto" in sets:
            log(c, "psi", logic.psicologo(), "Ligou o envio automático do contrato." if sets["contrato_auto"] else "Desligou o envio automático do contrato.")
    return estado_modelo()


def _rascunho(body: dict) -> tuple[dict, dict, str, dict]:
    """(profile, patient, text, blanks) of the contract as it would read with what is not saved yet: for one of the
    examples or a real patient."""
    p = _perfil()
    texto = str(body.get("texto") or "").strip() or modelo(p)
    if len(texto) > MAX_TEXTO:
        raise HTTPException(422, "O contrato ficou longo demais. Tente encurtar algumas cláusulas.")
    campos = {**campos_salvos(p), **_limpar_campos(body.get("campos") or {})}
    if body.get("patient_id"):
        pac = _paciente(int(body["patient_id"]))
        if body.get("proprio") and (pac.get("contrato_texto") or "").strip() and not body.get("texto"):
            texto = pac["contrato_texto"]
    else:
        pac = EXEMPLOS["menor" if body.get("exemplo") == "menor" else "adulto"]
    return p, pac, texto, campos


@router.post("/contrato/previa")
def previa(body: dict = Body(...)):
    p, pac, texto, campos = _rascunho(body)
    pecas = montar(texto, valores(p, pac, campos), pac)
    return {"pecas": pecas, "faltam": faltam(pecas), "menor": menor(pac)}


@router.post("/contrato/folha")
def folha_rascunho(body: dict = Body(...)):
    """The model's preview on paper, to print or save as PDF (what is not saved yet included)."""
    p, pac, texto, campos = _rascunho(body)
    v = valores(p, pac, campos)
    return _folha(montar(texto, v, pac), v, p, pac)


@router.post("/contrato/word")
def word_rascunho(body: dict = Body(...)):
    return _word(folha_rascunho(body))


@router.post("/contrato/enviar-todos")
def enviar_todos():
    """Everyone active who has not accepted the current version and has nothing waiting from it."""
    p = _perfil()
    falta = estado_modelo()["faltam"]
    if falta:
        raise HTTPException(422, "Antes de enviar, complete no contrato: " + ", ".join(_minuscula(VARIAVEIS[k][0]) for k in falta) + ".")
    enviados, sem = 0, 0
    with db.tx() as c:
        for pac in db.rows("SELECT * FROM patients WHERE status = 'ativo' ORDER BY nome"):
            s = situacao(pac, p)
            if s["estado"] in ("aceito", "aceito_antes", "enviado") and not s["desatualizado"]:
                continue
            try:
                enviar(c, pac["id"], "todos")
                enviados += 1
            except HTTPException:  # a text of their own with a blank: it waits for the psychologist, on their page
                sem += 1
    return {"enviados": enviados, "pulados": sem, **estado_modelo()}


# ------------------------------------------------------------------ endpoints: one patient
def rotulos() -> dict:
    """The names the editor shows instead of the codes: every {campo} (the first contract's words too) and every block."""
    return {"rotulos": {**{k: v[0] for k, v in VARIAVEIS.items()}, "duracao": "Duração da sessão", "psicologo": "Seu nome",
                        "antecedencia": "Horas de antecedência para desmarcar"}, "blocos": ROTULOS_BLOCOS}


def _do_paciente(pid: int) -> dict:
    p = _perfil()
    pac = _paciente(pid)
    pecas = para_paciente(pac, p)
    lista = db.rows("SELECT id, versao, enviado_em, via, aceito_em, aceito_por, aceito_ip, cancelado_em, menor, ajustado, texto FROM contratos "
                    "WHERE patient_id = ? ORDER BY id DESC", pid)
    return {"pecas": pecas, "faltam": faltam(pecas), "faltam_consultorio": _do_consultorio(faltam(pecas)), "menor": menor(pac),
            "ajustado": bool((pac.get("contrato_texto") or "").strip()), "texto_proprio": pac.get("contrato_texto") or "", "modelo": modelo(p),
            "versao_modelo": int(p.get("contrato_versao") or 1), "situacao": situacao(pac, p), "historico": lista,
            "auto": bool(int(p.get("contrato_auto") or 0)), **rotulos()}


@router.get("/patients/{pid}/contrato")
def get_contrato_paciente(pid: int):
    return _do_paciente(pid)


@router.put("/patients/{pid}/contrato")
def put_contrato_paciente(pid: int, body: dict = Body(...)):
    """A change made only for this patient. An empty text goes back to the model."""
    pac = _paciente(pid)
    t = str(body.get("texto") or "").strip()
    if len(t) > MAX_TEXTO:
        raise HTTPException(422, "O contrato ficou longo demais. Tente encurtar algumas cláusulas.")
    if t == modelo().strip():
        t = ""
    if t != (pac.get("contrato_texto") or "").strip():
        with db.tx() as c:
            c.execute("UPDATE patients SET contrato_texto = ? WHERE id = ?", (t, pid))
            log(c, "psi", logic.psicologo(), f"Ajustou o contrato de {pac['nome']}." if t else f"Voltou o contrato de {pac['nome']} ao modelo.")
    return _do_paciente(pid)


@router.post("/patients/{pid}/contrato/enviar")
def enviar_paciente(pid: int):
    _paciente(pid)
    with db.tx() as c:
        enviar(c, pid, "manual")
    return _do_paciente(pid)


@router.post("/patients/{pid}/contrato/aceitar")
def aceitar(pid: int, request: Request, body: dict = Body(...)):
    """The patient (or, for a minor, the legal guardian) accepts the contract waiting in the app."""
    own_patient(pid)
    if paciente() is None:
        raise HTTPException(403, "Quem aceita o contrato é o paciente, pelo acesso dele.")
    pend = pendente(pid)
    if not pend:
        raise HTTPException(409, "Não há contrato esperando o seu aceite.")
    if body.get("id") is not None and int(body["id"]) != pend["id"]:
        raise HTTPException(409, "O contrato foi atualizado enquanto você lia. Leia a versão nova antes de aceitar.")
    pac = _paciente(pid)
    por = pac["nome"]
    if pend["menor"]:
        resp = re.sub(r"\s+", " ", str(body.get("responsavel_nome") or "")).strip()[:120]
        if len(resp) < 3:
            raise HTTPException(422, "Escreva o nome completo do responsável legal que está aceitando.")
        por = f"{resp} (responsável legal)"
    quando = db.now(seconds=True).isoformat(timespec="seconds")
    with db.tx() as c:
        texto = pend["texto"]
        if pend["menor"]:  # sent before the guardian was in the record: the text accepted names who accepted it
            texto = texto.replace(f"Responsável legal: {NAO_INFORMADO}.", f"Responsável legal: {por.replace(' (responsável legal)', '')}.")
        c.execute("UPDATE contratos SET aceito_em = ?, aceito_por = ?, aceito_ip = ?, aceito_agente = ?, texto = ? WHERE id = ?",
                  (quando, por, _ip(request), _agente(request), texto, pend["id"]))
        c.execute("UPDATE patients SET contrato_aceito_em = ? WHERE id = ?", (quando, pid))
        if pend["menor"] and not (pac.get("responsavel_nome") or "").strip():
            c.execute("UPDATE patients SET responsavel_nome = ? WHERE id = ?", (por.replace(" (responsável legal)", ""), pid))
        log(c, "pac", logic.primeiro_nome(pac["nome"]), "Aceitou o contrato de atendimento." if not pend["menor"]
            else "O responsável aceitou o contrato de atendimento.")
    return {"ok": True, "aceito_em": quando}


# ------------------------------------------------------------------ on paper: print, PDF and Word (app/contrato_folha.py)
def _cabecalho(v: dict, p: dict) -> dict:
    nome, crp = v.get("nome_psicologo") or "", v.get("crp") or ""
    prof = (p.get("titulo_prof") or "").strip()
    quem = f"{prof} {nome}".strip() if prof and nome and not nome.lower().startswith(prof.lower()) else nome
    consultorio = v.get("nome_consultorio") or nome or "Clínica"
    return {"consultorio": consultorio,
            "linha": ", ".join(x for x in (quem if nome != consultorio else prof or "Psicologia", f"CRP {crp}" if crp else "") if x),
            "contato": "   ".join(x for x in (v.get("email_psicologo"), v.get("telefone_psicologo"), v.get("endereco_consultorio") or v.get("cidade")) if x)}


def _assinaturas(v: dict, p: dict, pac: dict, de_menor: bool, aceito_por: str = "") -> list[dict]:
    crp = v.get("crp") or ""
    psi = {"nome": v.get("nome_psicologo") or "", "papel": ", ".join(x for x in ((p.get("titulo_prof") or "").strip() or "Psicólogo(a)", f"CRP {crp}" if crp else "") if x)}
    nome = (pac.get("nome") or "").strip()
    if de_menor:
        resp = aceito_por.replace(" (responsável legal)", "") if aceito_por else (pac.get("responsavel_nome") or "").strip()
        cpf = jornada.cpf_formatado(pac.get("responsavel_cpf") or "")
        return [psi, {"nome": resp, "papel": f"Responsável legal por {nome}" + (f", CPF {cpf}" if cpf else "")}]
    cpf = jornada.cpf_formatado(pac.get("cpf") or "")
    return [psi, {"nome": nome, "papel": "Paciente" + (f", CPF {cpf}" if cpf else "")}]


def _folha(pecas: list[dict], v: dict, p: dict, pac: dict, row: dict | None = None) -> dict:
    aceite, quando = "", db.now().date()
    if row:
        quando = date.fromisoformat(row["enviado_em"][:10])
        if row.get("aceito_em"):
            ip = row.get("aceito_ip") or ""
            aceite = (f"Aceito eletronicamente no aplicativo da clínica por {row['aceito_por']}, em {_data(row['aceito_em'])} às "
                      f"{row['aceito_em'][11:16]}, versão {row['versao']} do contrato{f', do endereço de rede {ip}' if ip else ''}.")
    cidade = v.get("cidade") or ""
    data = f"{cidade + ', ' if cidade else ''}{quando.day} de {MESES[quando.month - 1]} de {quando.year}."
    de_menor = bool(row["menor"]) if row else menor(pac)
    return contrato_folha.folha(pecas, _cabecalho(v, p), _assinaturas(v, p, pac, de_menor, (row or {}).get("aceito_por") or ""), aceite, data,
                                f"contrato {pac.get('nome')}" if pac.get("id") else "contrato modelo")


def _folha_paciente(pid: int, cid: int | None) -> dict:
    """The patient's contract as it reads today (only the psychologist) or one that was sent: the patient reads the
    ones they accepted and the one waiting for them."""
    own_patient(pid)
    p, pac = _perfil(), _paciente(pid)
    v = valores(p, pac)
    if cid is None:
        if paciente() is not None:
            raise HTTPException(404, "Contrato não encontrado.")
        return _folha(para_paciente(pac, p), v, p, pac)
    row = db.row("SELECT * FROM contratos WHERE id = ? AND patient_id = ?", cid, pid)
    if not row or (paciente() is not None and not (row["aceito_em"] or not row["cancelado_em"])):
        raise HTTPException(404, "Contrato não encontrado.")
    return _folha([{"t": row["texto"]}], v, p, pac, row)


def _word(f: dict) -> Response:
    return Response(contrato_folha.docx(f), media_type=contrato_folha.MIME,
                    headers={"Content-Disposition": f'attachment; filename="{f["arquivo"]}"', "Cache-Control": "no-store"})


@router.get("/patients/{pid}/contrato/folha")
def folha_paciente(pid: int, id: int | None = None):
    return _folha_paciente(pid, id)


@router.get("/patients/{pid}/contrato/word")
def word_paciente(pid: int, id: int | None = None):
    return _word(_folha_paciente(pid, id))
