"""The day's checklist: what the patients, the money and the agenda ask of the psychologist today, plus their
own items.

Each automatic item is worked out from the data every time, with a stable key ("evolucao:123", "cobranca:p45"...).
Marking one done or putting it off is kept per day in pendencias_marcas: done, it stays crossed out that day and
comes back the next one if its reason is still there; put off, it leaves today and comes back tomorrow. What the
action itself solves (the bill paid, the evolution written) simply stops being an item.

Contract for other fronts: do_dia(dia) is what GET /api/pendencias answers; contagem(dia) is {total, feitas}."""

import calendar
import json
import re
import time
from datetime import date, datetime, timedelta
from urllib.parse import quote

from fastapi import APIRouter, Body, HTTPException

from . import agenda, asaas, custos, db, envio, equipe, financeiro, logic, questionarios, tributos, whatsapp
from .db import iso

router = APIRouter(prefix="/api")

GRUPOS = [("agenda", "Agenda"), ("pacientes", "Pacientes"), ("financeiro", "Financeiro"), ("meus", "Meus itens")]
LINK_GRUPO = {"agenda": "/agenda", "pacientes": "/pacientes", "financeiro": "/financeiro", "meus": ""}
PRIORIDADES = ("alta", "media", "baixa")
REPETE = {"": "Não repete", "diaria": "Todo dia", "semanal": "Toda semana", "mensal": "Todo mês"}
LIMITE = 25                  # items on the list; past it, each group says "e mais N"
MAX_COBRANCAS = 5            # patients owing, one line each; the others in one line that opens Cobrança
MAX_CPF = 3
MAX_SEM_REGISTRO = 5         # past sessions with nothing recorded, one line each; the others in one line
ADIANTE = 60                 # how far ahead a day can be planned
UMA_VEZ = ("escala",)        # seen once is enough: a mark on any day keeps it done
CHAVE = re.compile(r"[a-z_]{1,30}(:[A-Za-z0-9:_.-]{1,80})?")
UM_DIA = timedelta(days=1)


# ------------------------------------------------------------------ words
def _primeiro(nome: str) -> str:
    return logic.primeiro_nome(nome or "")


def _ddmm(d: date | str) -> str:
    return agenda.ddmm(d)


def _hora(t: str) -> str:
    """'15:00' -> '15h'."""
    return agenda.hora_txt(t[11:16] if len(t) > 5 else t)


def _rel(d: date, ref: date) -> str:
    """hoje, amanhã, ontem, or 'sexta, 02/10'."""
    k = (d - ref).days
    if k == 0:
        return "hoje"
    if k == 1:
        return "amanhã"
    if k == -1:
        return "ontem"
    return f"{agenda.DIAS[d.weekday()]}, {_ddmm(d)}"


def _plural(n: int, um: str, varios: str) -> str:
    return f"{n} {um if n == 1 else varios}"


def _minus(s: str) -> str:
    """'Conta de energia' -> 'conta de energia' inside a sentence; 'DARF de outubro' and 'IPTU' stay as they are."""
    return s[0].lower() + s[1:] if len(s) > 1 and s[0].isupper() and s[1].islower() else s


def _juntar(itens: list[str], maximo: int = 4) -> str:
    """'Ana, Bia e Caio'; past `maximo`, 'Ana, Bia, Caio e mais 3'."""
    if len(itens) > maximo:
        return ", ".join(itens[:maximo - 1]) + f" e mais {len(itens) - maximo + 1}"
    return itens[0] if len(itens) == 1 else ", ".join(itens[:-1]) + " e " + itens[-1]


def _segunda(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _item(chave: str, grupo: str, titulo: str, texto: str = "", link: str = "", prioridade: str = "media", hora: str | None = None,
          patient_id: int | None = None, acao: dict | None = None, feita: bool = False, **extra) -> dict:
    # sozinha: done by what happened (charged today, the event is over), not by a check: it can't be unchecked
    return {"chave": chave, "grupo": grupo, "titulo": titulo, "texto": texto, "link": link, "prioridade": prioridade, "hora": hora,
            "patient_id": patient_id, "acao": acao, "auto": True, "feita": feita, "sozinha": feita, **extra}


def _link(rotulo: str, url: str) -> dict:
    return {"rotulo": rotulo, "tipo": "link", "url": url}


def _post(rotulo: str, url: str, corpo: dict | None = None, ok: str = "", metodo: str = "POST") -> dict:
    return {"rotulo": rotulo, "tipo": "post", "url": url, "corpo": corpo or {}, "metodo": metodo, "ok": ok}


def _whatsapp(rotulo: str, telefone: str, texto: str, url: str = "", corpo: dict | None = None) -> dict:
    """Opens the psychologist's own WhatsApp with the text; `url` (when given) is called too, to record it."""
    return {"rotulo": rotulo, "tipo": "whatsapp", "telefone": telefone, "texto": texto, "url": url, "corpo": corpo or {}}


def _email(rotulo: str, email: str, assunto: str, texto: str, url: str = "") -> dict:
    """Opens the psychologist's own e-mail with the message ready (`href`, a mailto: link); `url` records it as sent."""
    href = f"mailto:{quote(email, safe='@')}?subject={quote(assunto)}&body={quote(texto)}"
    return {"rotulo": rotulo, "tipo": "email", "email": email, "assunto": assunto, "texto": texto, "href": href, "url": url, "corpo": {}}


def _copiar(rotulo: str, texto: str) -> dict:
    """Copies the text, to send it some other way."""
    return {"rotulo": rotulo, "tipo": "copiar", "texto": texto}


# ------------------------------------------------------------------ agenda
def _confirmar(a: dict, d: date, agora: datetime) -> dict:
    """A session to confirm: the message goes from the psychologist's own WhatsApp, and "Já confirmou" marks it."""
    hoje = agora.date()
    ini = datetime.fromisoformat(a["inicio"])
    hora, nome = ini.strftime("%H:%M"), a["nome"]
    dia_sessao = ini.date()
    perto = dia_sessao == hoje and ini - agora <= timedelta(hours=3)
    enviada = bool(a["lembrete_enviado_em"] or a["wa_enviado"])
    texto = ("Primeira sessão, " if a["primeira"] else "Sessão ") + f"{_rel(dia_sessao, hoje)} às {_hora(hora)}. " + \
        ("Lembrete enviado pelo WhatsApp do Navid, falta a resposta." if a["wa_enviado"] and not a["lembrete_enviado_em"]
         else "Mensagem enviada, falta a resposta." if enviada else "Ainda sem confirmação.")
    msg = logic.texto("lembrete24", nome, quando=logic.quando_txt(a["inicio"], agora), hora=logic.hora_txt(ini))
    na_agenda = f"/agenda?semana={_segunda(dia_sessao).isoformat()}&sessao={a['id']}"
    return _item(f"sessao:{a['id']}", "agenda", f"Confirmar a sessão de {nome}", texto, na_agenda, "alta" if perto else "media",
                 hora if dia_sessao == d else None, a["patient_id"],
                 _whatsapp("Enviar de novo" if enviada else "Enviar confirmação", a["telefone"], msg, f"/appointments/{a['id']}/lembrete"),
                 acao2=_post("Já confirmou", f"/appointments/{a['id']}", {"status": "confirmada"}, "Sessão confirmada.", "PATCH"))


SQL_SESSOES = ("SELECT a.id, a.patient_id, a.inicio, a.duracao, a.status, a.primeira, a.iniciada_em, a.lembrete_enviado_em, p.nome, p.telefone, "
               "EXISTS (SELECT 1 FROM outbox o WHERE json_extract(o.dados, '$.aid') = a.id AND o.wa_status IN ('enviado', 'entregue', 'lido')) wa_enviado "
               "FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.inicio >= ? AND a.inicio < ? "
               "AND a.status IN ('agendada', 'confirmada') ORDER BY a.inicio")


def _sessoes(d: date, agora: datetime) -> list[dict]:
    """The day's sessions that ask for something: a confirmation, a first consultation to prepare, or a time that
    passed with nothing recorded. The next day's sessions confirmed the day before (logic.confirma_na_vespera) are
    confirmed from this list too."""
    hoje = agora.date()
    regra = logic.confirmar_quando()
    out = []
    for a in db.rows(SQL_SESSOES, d.isoformat(), (d + UM_DIA).isoformat()):
        if a["iniciada_em"]:
            continue  # in the room now: the session card handles it
        ini = datetime.fromisoformat(a["inicio"])
        fim = ini + timedelta(minutes=a["duracao"])
        hora, nome, pid = ini.strftime("%H:%M"), a["nome"], a["patient_id"]
        na_agenda = f"/agenda?semana={_segunda(d).isoformat()}&sessao={a['id']}"
        chave = f"sessao:{a['id']}"
        if fim <= agora:
            out.append(_item(chave, "agenda", f"Registrar a sessão de {nome}", f"Era às {_hora(hora)}. Diga se aconteceu ou se {_primeiro(nome)} faltou.",
                             na_agenda, "media", hora, pid, _link("Abrir na agenda", na_agenda)))
        elif ini <= agora:
            continue  # starting now
        elif a["status"] == "agendada":
            out.append(_confirmar(a, d, agora))  # due today, or late when it was for yesterday
        elif a["primeira"]:
            cad = f"/pacientes/{pid}?aba=cadastro"
            out.append(_item(chave, "agenda", f"Primeira sessão de {nome}",
                             f"{_rel(d, hoje).capitalize()} às {_hora(hora)}. Vale ler o cadastro antes de começar.", cad, "media", hora, pid,
                             _link("Ver cadastro", cad)))
    for a in db.rows(SQL_SESSOES, (d + UM_DIA).isoformat(), (d + 2 * UM_DIA).isoformat()):
        if a["status"] == "agendada" and logic.confirma_na_vespera(a["inicio"], regra):
            out.append(_confirmar(a, d, agora))
    return out


def _sem_registro(d: date, agora: datetime) -> list[dict]:
    """Sessions of the last two weeks (before today) whose time passed with nothing recorded: they stay on today's list
    until marked as done, missed or cancelled, instead of vanishing at midnight. Past MAX_SEM_REGISTRO, one line."""
    hoje = agora.date()
    sessoes = [a for a in db.rows(SQL_SESSOES, (hoje - timedelta(days=14)).isoformat(), hoje.isoformat()) if not a["iniciada_em"]]
    sessoes.reverse()  # the most recent first: the one still fresh in memory
    out = []
    for a in sessoes[:MAX_SEM_REGISTRO]:
        dia = date.fromisoformat(a["inicio"][:10])
        nome, quando = a["nome"], _rel(dia, hoje)
        na_agenda = f"/agenda?semana={_segunda(dia).isoformat()}&sessao={a['id']}"
        out.append(_item(f"sessao:{a['id']}", "agenda", f"Registrar a sessão de {nome} ({quando})",
                         f"Era {quando}{',' if ',' in quando else ''} às {_hora(a['inicio'])}. Diga se aconteceu ou se {_primeiro(nome)} faltou.",
                         na_agenda, "alta", None, a["patient_id"], _link("Abrir na agenda", na_agenda)))
    resto = sessoes[MAX_SEM_REGISTRO:]
    if resto:
        dia = date.fromisoformat(resto[-1]["inicio"][:10])
        na_agenda = f"/agenda?semana={_segunda(dia).isoformat()}"
        nomes = list(dict.fromkeys(_primeiro(a["nome"]) for a in resto))
        out.append(_item("sem_registro:outras", "agenda", f"Mais {_plural(len(resto), 'sessão', 'sessões')} sem registro",
                         f"{_juntar(nomes)}. A mais antiga foi em {_ddmm(dia)}.", na_agenda, "alta", acao=_link("Abrir na agenda", na_agenda)))
    return out


def _mensagens(d: date, agora: datetime) -> list[dict]:
    """What the automations wrote and nobody sent yet: a patient's message or the offer to someone on the waiting list
    goes from the psychologist's own WhatsApp, a receipt by e-mail. The reminders have lines of their own (the
    confirmation); what Navid's WhatsApp or the server's e-mail sent or is sending (whatsapp.py, logic.emails_da_fila) is
    not asked again, nor what no longer holds (logic.mensagem_vale). A member of the team without the money's switch
    doesn't get the charges and receipts, which say what each patient owes or paid."""
    out = []
    # with the server's e-mail on, a receipt not tried yet goes by itself in the next minute: only one that could not go
    na_fila = "AND json_extract(o.dados, '$.email') IS NOT NULL " if envio.status()["email"] else ""
    sem_dinheiro = "AND o.origem NOT IN ('cobranca', 'recibo') " if equipe.eh_membro() and not equipe.pode("financeiro_ver") else ""
    vale, args = logic.mensagem_vale(agora)
    for m in db.rows("SELECT o.id, o.patient_id, o.canal, o.origem, o.assunto, o.texto, json_extract(o.dados, '$.waitlist_id') espera, "
                     "COALESCE(p.nome, o.para) nome, COALESCE(NULLIF(p.telefone, ''), json_extract(o.dados, '$.telefone')) telefone, p.email "
                     "FROM outbox o LEFT JOIN patients p ON p.id = o.patient_id "
                     # the day-before reminder has its own line (the confirmation); the hour-before one, with the room's link, is listed
                     f"WHERE o.enviada_em IS NULL AND COALESCE(p.status, '') != 'arquivado' AND (o.origem NOT IN ('lembrete', 'pedido') OR json_extract(o.dados, '$.modelo') = 'navid_lembrete_1h') {sem_dinheiro}"
                     "AND ((o.canal = 'WhatsApp' AND o.wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')) "
                     f"     OR (o.canal = 'E-mail' AND COALESCE(json_extract(o.dados, '$.email'), '') NOT IN ('enviando', 'enviado') {na_fila})) "
                     f"AND {vale} AND o.quando >= ? ORDER BY o.quando, o.id", *args, iso(agora - timedelta(days=3))):
        if not equipe.ve_mensagem(m["origem"], m["patient_id"]):  # a task's title, a questionnaire: clinical access only
            continue
        resumo = m["texto"] if len(m["texto"]) <= 140 else m["texto"][:137].rstrip() + "..."
        link = f"/pacientes?aba=espera&w={m['espera']}" if m["espera"] else ""
        titulo = f"Mandar para {m['nome'] or 'a lista de espera'}: {_minus(m['assunto'])}"
        if m["canal"] == "E-mail":
            out.append(_item(f"mensagem:{m['id']}", "pacientes", titulo, resumo, link, "media", None, m["patient_id"],
                             _email("Enviar por e-mail", m["email"] or "", m["assunto"], m["texto"], f"/outbox/{m['id']}/enviada"),
                             acao2=_copiar("Copiar texto", m["texto"])))
        else:
            out.append(_item(f"mensagem:{m['id']}", "pacientes", titulo, resumo, link, "media", None, m["patient_id"],
                             _whatsapp("Enviar pelo WhatsApp", m["telefone"] or "", m["texto"], f"/outbox/{m['id']}/enviada")))
    return out


def _eventos(d: date, agora: datetime) -> list[dict]:
    """The psychologist's own events of the day (repeats expanded by the agenda). One that already ended is done;
    a reminder waits for the check."""
    out = []
    for o in agenda.ocorrencias(d, d):
        if o["dia_todo"]:
            if not (o["inicio"][:10] <= d.isoformat() <= o["fim"][:10]):
                continue
            hora, texto = None, "O dia todo"
            passou = False
        else:
            if o["inicio"][:10] != d.isoformat():
                continue
            hora = o["inicio"][11:16]
            texto = f"Das {_hora(o['inicio'])} às {_hora(o['fim'])}"
            passou = datetime.fromisoformat(o["fim"]) <= agora and o["tipo"] != "lembrete"
        if o.get("local"):
            texto += f", {o['local']}"
        link = f"/agenda?semana={_segunda(d).isoformat()}"
        out.append(_item(f"evento:{o['chave']}", "agenda", o["titulo"], texto + ".", link, "media" if o["tipo"] == "lembrete" else "baixa",
                         hora, None, None, passou))
    return out


def _pedidos(d: date, agora: datetime) -> list[dict]:
    """Requests from the site still without an answer (agenda.pedidos_pendentes)."""
    out = []
    for p in agenda.pedidos_pendentes():
        if p["contatado_em"]:
            continue
        nome = p["paciente_nome"] or p["nome"]
        texto = p["pedido"]
        if p["horario"] and not p["passou"]:
            texto += f", {agenda.quando(p['horario'])}"
        texto += "."
        if p["reservado"] and p["reserva_ate"]:
            # the hold never outlasts the time asked for (agenda.reserva_ate): ending there, it needs no second date
            texto += f" O horário fica guardado até {agenda.quando(p['reserva_ate'])}." if p["reserva_ate"][:16] < (p["horario"] or "")[:16] else " O horário fica guardado até lá."
        out.append(_item(f"pedido:{p['id']}", "agenda", f"Responder o pedido de {nome}", texto, p["link"], "alta" if p["reservado"] else "media",
                         None, p["patient_id"], _link("Responder", p["link"])))
    return out


SUGESTOES_JUNTAS = {  # several suggestions of one kind in one line: (title, text after the names)
    "conflito": ("{n} sessões precisam de outro horário", "A agenda já separou opções na mesma semana."),
    "serie": ("Renovar a série de {n} pacientes", "As últimas sessões marcadas estão chegando."),
    "semproxima": ("{n} pacientes sem próxima sessão", "A agenda sugere horários para cada um."),
}


def _sugestoes(d: date, agora: datetime) -> list[dict]:
    """The agenda's high-impact suggestions (agenda.sugestoes): a conflict, a series ending, someone without a next
    session. Several of one kind become one line."""
    por: dict[str, list[dict]] = {}
    for s in agenda.sugestoes()["sugestoes"]:
        if s["prioridade"] >= 70 and s["tipo"] in SUGESTOES_JUNTAS:  # the waiting list and the gaps stay in Sugestões
            por.setdefault(s["tipo"], []).append(s)
    out = []
    for tipo, lista in por.items():
        prio = "alta" if max(s["prioridade"] for s in lista) >= 85 else "media"
        if len(lista) == 1:
            for s in lista:
                link = f"/agenda?aba=sugestoes&s={s['chave']}"
                out.append(_item(f"sugestao:{s['chave']}", "agenda", s["titulo"], s["texto"], link, prio, patient_id=(s.get("paciente") or {}).get("id"),
                                 acao=_link("Ver sugestão", link)))
            continue
        nomes = list(dict.fromkeys(_primeiro((s.get("paciente") or {}).get("nome", "")) for s in lista if s.get("paciente")))
        titulo, depois = SUGESTOES_JUNTAS[tipo]
        texto = (_juntar(nomes) + ". " if nomes else "") + depois
        out.append(_item(f"sugestao:{tipo}", "agenda", titulo.format(n=len(lista)), texto, "/agenda?aba=sugestoes", prio,
                         acao=_link("Ver sugestões", "/agenda?aba=sugestoes")))
    return out


# ------------------------------------------------------------------ patients
def _evolucoes(d: date, agora: datetime) -> list[dict]:
    """Sessions of the last two weeks that happened and have no finished evolution, one item each."""
    hoje = agora.date()
    out = []
    for a in db.rows("SELECT a.id, a.inicio, a.patient_id, p.nome, EXISTS (SELECT 1 FROM notes n WHERE n.appointment_id = a.id) rascunho "
                     "FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.status = 'realizada' AND a.inicio >= ? AND a.inicio <= ? AND p.status != 'arquivado' "
                     "AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.appointment_id = a.id AND n.rascunho = 0) ORDER BY a.inicio DESC LIMIT 15",
                     (hoje - timedelta(days=14)).isoformat(), iso(agora)):
        dia = date.fromisoformat(a["inicio"][:10])
        quando = _rel(dia, hoje)
        texto = f"Sessão de {quando}" + (f" às {_hora(a['inicio'])}" if (hoje - dia).days <= 1 else "") + "."
        if a["rascunho"]:
            texto += " O rascunho já foi começado."
        link = f"/pacientes/{a['patient_id']}?aba=prontuario"
        out.append(_item(f"evolucao:{a['id']}", "pacientes", f"Escrever a evolução de {a['nome']}", texto, link,
                         "alta" if (hoje - dia).days >= 3 else "media", None, a["patient_id"], _link("Escrever", link)))
    return out


def _registros(d: date, agora: datetime) -> list[dict]:
    """What the patients wrote and the psychologist has not read yet, one line per patient."""
    from . import abordagens
    hoje = agora.date()
    out = []
    for r in db.rows("SELECT r.patient_id, p.nome, COUNT(*) n, MIN(r.criado_em) desde, GROUP_CONCAT(DISTINCT r.tipo) tipos FROM registros r "
                     "JOIN patients p ON p.id = r.patient_id WHERE r.lido_em IS NULL AND r.privado = 0 AND p.status != 'arquivado' GROUP BY r.patient_id ORDER BY desde"):
        nomes = [abordagens.REGISTROS.get(t, {}).get("nome", "Registro") for t in (r["tipos"] or "").split(",") if t]
        texto = ", ".join(dict.fromkeys(nomes))
        texto = (texto[:1].upper() + texto[1:] if texto else "Registro") + f". Chegou {_rel(date.fromisoformat(r['desde'][:10]), hoje)}."
        link = f"/pacientes/{r['patient_id']}?aba=registros"
        titulo = f"Ler o registro de {r['nome']}" if r["n"] == 1 else f"Ler {r['n']} registros de {r['nome']}"
        out.append(_item(f"registros:{r['patient_id']}", "pacientes", titulo, texto, link, "baixa", None, r["patient_id"], _link("Ler", link)))
    return out


def _tarefas(d: date, agora: datetime) -> list[dict]:
    """Tasks past their deadline (tasks.prazo), one line per patient."""
    hoje = agora.date().isoformat()
    por: dict[int, dict] = {}
    for t in db.rows("SELECT t.id, t.titulo, t.prazo, t.patient_id, p.nome FROM tasks t JOIN patients p ON p.id = t.patient_id "
                     "WHERE t.feita_em IS NULL AND t.prazo IS NOT NULL AND t.prazo < ? AND p.status = 'ativo' ORDER BY t.prazo, t.id", hoje):
        por.setdefault(t["patient_id"], {"nome": t["nome"], "itens": []})["itens"].append(t)
    out = []
    for pid, g in por.items():
        its = g["itens"]
        n = len(its)
        if n == 1:
            texto = f"“{its[0]['titulo']}”, prazo {_ddmm(its[0]['prazo'])}."
        else:
            texto = ", ".join(f"“{t['titulo']}”" for t in its[:2]) + (f" e mais {n - 2}" if n > 2 else "") + f". A mais antiga venceu em {_ddmm(its[0]['prazo'])}."
        link = f"/pacientes/{pid}?aba=tarefas"
        titulo = f"Tarefa atrasada de {g['nome']}" if n == 1 else f"{n} tarefas atrasadas de {g['nome']}"
        out.append(_item(f"tarefas:{pid}", "pacientes", titulo, texto, link, "baixa", None, pid, _link("Ver tarefas", link)))
    return out


MAX_ESCALAS = 4


def _escalas(d: date, agora: datetime) -> list[dict]:
    """Questionnaires answered in the last days, one line per patient, to look at the results. Looking once is enough:
    the line's key is the latest answer, so a new one makes a new line."""
    hoje = agora.date()
    por: dict[int, dict] = {}
    for s in db.rows("SELECT s.id, s.tipo, s.pontos, s.data, s.patient_id, p.nome FROM scales s JOIN patients p ON p.id = s.patient_id "
                     "WHERE s.data >= ? AND p.status != 'arquivado' ORDER BY s.data DESC, s.id DESC LIMIT 40", (hoje - timedelta(days=3)).isoformat()):
        g = por.setdefault(s["patient_id"], {"nome": s["nome"], "ultima": s["id"], "data": s["data"], "escalas": {}})
        g["escalas"].setdefault(s["tipo"], s)  # the latest of each questionnaire
    if len(por) > MAX_ESCALAS:
        ultima = max(g["ultima"] for g in por.values())
        nomes = [_primeiro(g["nome"]) for g in por.values()]
        return [_item(f"escala:varios:{ultima}", "pacientes", f"{len(por)} pacientes responderam questionários",
                      f"{_juntar(nomes)}. Os resultados estão na aba Medidas de cada um.", "/pacientes", "baixa", acao=_link("Ver pacientes", "/pacientes"))]
    out = []
    for pid, g in por.items():
        partes, nomes = [], []
        for tipo, s in g["escalas"].items():
            q = questionarios.definicao(tipo) or {"nome": tipo, "max": 0}
            nomes.append(q["nome"])
            if q.get("max"):
                antes = db.value("SELECT pontos FROM scales WHERE patient_id = ? AND tipo = ? AND (data < ? OR (data = ? AND id < ?)) "
                                 "ORDER BY data DESC, id DESC LIMIT 1", pid, tipo, s["data"], s["data"], s["id"])
                faixa = questionarios.faixa(tipo, s["pontos"], q)
                partes.append((f"{q['nome']}: " if len(g["escalas"]) > 1 else "") + f"{s['pontos']} pontos" + (f", {faixa}" if faixa else "")
                              + (f" (antes, {antes})" if antes is not None else ""))
            else:
                partes.append(f"{q['nome']}: respostas abertas" if len(g["escalas"]) > 1 else "Respostas abertas para ler")
        quando = _rel(date.fromisoformat(g["data"]), hoje).capitalize()
        link = f"/pacientes/{pid}?aba=medidas"
        out.append(_item(f"escala:{g['ultima']}", "pacientes", f"{g['nome']} respondeu {_juntar(['o ' + n for n in nomes])}",
                         f"{quando}. " + "; ".join(partes) + ".",
                         link, "baixa", None, pid, _link("Ver resultado", link)))
    return out


def _aniversarios(d: date, agora: datetime) -> list[dict]:
    hoje = agora.date()
    dias = [d.strftime("%m-%d")]
    if d.month == 2 and d.day == 28 and not calendar.isleap(d.year):
        dias.append("02-29")  # born on 29/02: celebrated on the 28th
    out = []
    psi = logic.psicologo()
    for p in db.rows(f"SELECT id, nome, telefone, nascimento FROM patients WHERE status = 'ativo' AND nascimento IS NOT NULL "
                     f"AND substr(nascimento, 6, 5) IN ({', '.join('?' * len(dias))}) ORDER BY nome", *dias):
        try:
            idade = d.year - date.fromisoformat(p["nascimento"][:10]).year
        except ValueError:
            continue
        texto = f"Faz {idade} anos {_rel(d, hoje)}." if idade > 0 else f"Aniversário {_rel(d, hoje)}."
        msg = (f"Oi, {_primeiro(p['nome'])}. Passando para desejar um feliz aniversário. Que o seu dia seja bom. Um abraço, {psi}.")
        acao = _whatsapp("Mandar parabéns", p["telefone"], msg) if d == hoje and p["telefone"] else None
        out.append(_item(f"aniversario:{p['id']}:{d.year}", "pacientes", f"Aniversário de {p['nome']}", texto, f"/pacientes/{p['id']}", "baixa",
                         None, p["id"], acao))
    return out


def _contratos(d: date, agora: datetime) -> list[dict]:
    """Who has a session that day or the next and has not accepted the contract (or its newest version). The contract
    goes out by hand unless the psychologist turned on the automatic sending: the item says which step is missing."""
    hoje = agora.date()
    contrato_em = db.value("SELECT contrato_em FROM profile WHERE id = 1")
    desde = iso(agora) if d == hoje else d.isoformat()
    out = []
    for p in db.rows("SELECT p.id, p.nome, p.contrato_aceito_em, MIN(a.inicio) inicio, EXISTS (SELECT 1 FROM users u WHERE u.patient_id = p.id) acesso, "
                     "EXISTS (SELECT 1 FROM contratos k WHERE k.patient_id = p.id AND k.aceito_em IS NULL AND k.cancelado_em IS NULL "
                     "AND (? IS NULL OR k.enviado_em >= ? OR p.contrato_texto != '')) enviado "
                     "FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.status IN ('agendada', 'confirmada') AND a.inicio >= ? "
                     "AND a.inicio < ? AND (p.contrato_aceito_em IS NULL OR (? IS NOT NULL AND p.contrato_aceito_em < ? AND p.contrato_texto = '')) "
                     "GROUP BY p.id ORDER BY inicio",
                     contrato_em, contrato_em, desde, (d + 2 * UM_DIA).isoformat(), contrato_em, contrato_em):
        ini = datetime.fromisoformat(p["inicio"])
        quando = f"Sessão {_rel(ini.date(), hoje)} às {_hora(p['inicio'])}. "
        link = f"/pacientes/{p['id']}?aba=cadastro&contrato=1"
        acao = _link("Abrir contrato", link)
        edita = equipe.pode("pacientes_editar")  # a member who only sees patients opens it and passes it on (a 403 otherwise)
        convite = "envie o convite" if edita else "peça a quem edita o cadastro para enviar o convite"
        if not p["enviado"]:
            quando += "O contrato ainda não foi enviado"
            quando += f", e {_primeiro(p['nome'])} ainda não tem acesso ao app: {convite} também." if not p["acesso"] else "."
            if edita:
                acao = _post("Enviar contrato", f"/patients/{p['id']}/contrato/enviar", {}, f"Contrato enviado para {_primeiro(p['nome'])}.")
        elif p["acesso"]:
            quando += f"O contrato está no acesso de {_primeiro(p['nome'])} para aceitar."
        else:
            quando += f"{_primeiro(p['nome'])} ainda não tem acesso ao app: {convite} para o aceite chegar antes."
        titulo = f"Contrato de {p['nome']} sem aceite" if not p["contrato_aceito_em"] else f"Contrato novo para {p['nome']} aceitar"
        out.append(_item(f"contrato:{p['id']}", "pacientes", titulo, quando, link, "alta" if ini.date() == d else "media", None, p["id"], acao))
    return out


def _cpfs(d: date, agora: datetime) -> list[dict]:
    """Patients who paid and have no CPF (theirs or the payer's): the Receita Saúde receipt can't be made."""
    if not tributos.e_pf(tributos.perfil()):
        return []
    sem = db.rows("SELECT DISTINCT p.id, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.pago_em IS NOT NULL "
                  "AND ch.receita_em IS NULL AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL AND p.cpf = '' AND p.responsavel_cpf = '' "
                  "ORDER BY p.nome")
    if len(sem) > MAX_CPF:
        nomes = ", ".join(_primeiro(p["nome"]) for p in sem[:4]) + (f" e mais {len(sem) - 4}" if len(sem) > 4 else "")
        link = tributos.LINK["receita"]
        if not equipe.pode("financeiro_caixa"):  # the Receita Saúde screen is the cash's: the others find them in Pacientes
            link = "/pacientes"
        return [_item("cpf:varios", "pacientes", f"Falta o CPF de {len(sem)} pacientes", f"{nomes}. Sem ele, o recibo do Receita Saúde não sai.",
                      link, "media", acao=_link("Ver quem" if link != "/pacientes" else "Abrir os pacientes", link))]
    out = []
    for p in sem:
        link = f"/pacientes/{p['id']}?aba=cadastro"
        # a member who only reads patients can't save the cadastro: they see it and pass the CPF on
        edita = equipe.pode("pacientes_editar")
        out.append(_item(f"cpf:{p['id']}", "pacientes", f"Falta o CPF de {p['nome']}", "Sem ele, o recibo do Receita Saúde não sai. "
                         + ("Peça e complete o cadastro." if edita else "Peça o CPF e passe para quem edita o cadastro."),
                         link, "media", None, p["id"], _link("Completar cadastro" if edita else "Ver o cadastro", link)))
    return out


# ------------------------------------------------------------------ money
def _cobrancas(d: date, agora: datetime) -> list[dict]:
    """Patients with sessions past due, one line each: how much, how many, since when. Charged today (by the
    psychologist, or the automatic reminder once it really went out), the line is done for the day."""
    hoje = agora.date()
    por: dict[int, dict] = {}
    for ch in db.rows("SELECT ch.id, ch.valor, ch.descricao, ch.vencimento, ch.cobrado_em, ch.appointment_id, p.id pid, p.nome, p.telefone, "
                      "p.wa_autorizado_em, p.wa_saiu_em FROM charges ch "
                      "JOIN patients p ON p.id = ch.patient_id WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL "
                      # what the patient said they paid waits for the psychologist to find it in the bank, not for a charge
                      "AND ch.informado_em IS NULL AND ch.vencimento < ? ORDER BY ch.vencimento, ch.id", hoje.isoformat()):
        g = por.setdefault(ch["pid"], {"nome": ch["nome"], "telefone": ch["telefone"], "ids": [], "total": 0.0, "desde": ch["vencimento"],
                                       "cobrado": "", "sessoes": True, "descricao": ch["descricao"],
                                       "zap_auto": whatsapp.ligado() and whatsapp.autorizado(ch) and bool(whatsapp.telefone(ch["telefone"]))})
        g["ids"].append(ch["id"])
        g["total"] += ch["valor"]
        g["cobrado"] = max(g["cobrado"], ch["cobrado_em"] or "")
        g["sessoes"] = g["sessoes"] and bool(ch["appointment_id"])
    grupos = sorted(por.items(), key=lambda kv: (-kv[1]["total"], kv[1]["nome"]))
    pix = db.value("SELECT chave_pix FROM profile WHERE id = 1") or ""
    # no Pix key and no Asaas: the message asks how the patient prefers to pay, and the button says "Enviar lembrete"
    sem_pix = not pix and bool(grupos) and not asaas.ligado()
    vale, vale_args = logic.mensagem_vale(agora)
    out = []
    for pid, g in grupos[:MAX_COBRANCAS]:
        n = len(g["ids"])
        dias = (hoje - date.fromisoformat(g["desde"])).days
        coisa = _plural(n, "sessão", "sessões") if g["sessoes"] else _plural(n, "cobrança", "cobranças")
        # the automatic reminder writes the message; until someone sends it (or Navid's WhatsApp did), it isn't charged.
        # Only one _mensagens still offers, about a charge of this line: a dispensed or older one is not "pronta"
        falta_enviar = bool(db.value("SELECT 1 FROM outbox o WHERE o.patient_id = ? AND o.origem = 'cobranca' AND o.enviada_em IS NULL "
                                     "AND o.wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido') AND o.quando >= ? "
                                     f"AND json_extract(o.dados, '$.charge_id') IN ({', '.join('?' * n)}) AND {vale}",
                                     pid, iso(agora - timedelta(days=3)), *g["ids"], *vale_args))
        hoje_cobrado = g["cobrado"][:10] == hoje.isoformat() and not falta_enviar
        texto = f"Em atraso desde {_ddmm(g['desde'])}, há {_plural(dias, 'dia', 'dias')}."
        if falta_enviar:
            texto += " A mensagem de cobrança está pronta: falta enviar."
        elif hoje_cobrado:
            texto += " Cobrança enviada hoje."
        elif g["cobrado"]:
            texto += f" Cobrado em {_ddmm(g['cobrado'])}."
        primeiro = _primeiro(g["nome"])
        rotulo = "Enviar lembrete" if sem_pix else "Cobrar via Pix"
        if n == 1 and g["zap_auto"]:  # Navid's WhatsApp sends it (whatsapp.py)
            acao = _post(rotulo, f"/charges/{g['ids'][0]}/cobrar", {"sem_pix": True} if sem_pix else {}, f"Cobrança enviada para {primeiro}.")
        elif n == 1 and g["telefone"]:  # from the psychologist's own WhatsApp, with the message the charge would send
            acao = _whatsapp(rotulo, g["telefone"], logic.texto("cobranca", g["nome"], descricao=financeiro.descricao_msg(g["descricao"] or ""),
                                                                pix=logic.pix_da_cobranca(round(g["total"], 2), pid), valor=logic.reais(round(g["total"], 2)),
                                                                vencimento=logic.fmt_dia(g["desde"])),
                             f"/charges/{g['ids'][0]}/cobrar", {"manual": True, **({"sem_pix": True} if sem_pix else {})})
        elif g["telefone"]:
            acao = _whatsapp("Cobrar tudo", g["telefone"], financeiro.mensagem_devedor(g["nome"], n, round(g["total"], 2), g["desde"], pix),
                             "/cobrancas/cobrar-tudo", {"patient_id": pid})
        else:
            acao = _link("Ver cobranças", f"/pacientes/{pid}?aba=financeiro")
        out.append(_item(f"cobranca:p{pid}", "financeiro", f"Cobrar {g['nome']}: {logic.reais(g['total'])}, {coisa}", texto,
                         f"/pacientes/{pid}?aba=financeiro", "alta" if dias > 14 else "media", None, pid, acao, hoje_cobrado,
                         **({"sem_pix": True} if sem_pix else {})))
    resto = grupos[MAX_COBRANCAS:]
    if resto:
        total = sum(g["total"] for _, g in resto)
        out.append(_item("cobranca:outros", "financeiro", f"Mais {_plural(len(resto), 'paciente', 'pacientes')} com sessões em atraso",
                         f"Somam {logic.reais(total)}. A mensagem de cada um junta tudo num Pix só.", "/financeiro?aba=cobranca", "media",
                         acao=_link("Abrir Cobrança", "/financeiro?aba=cobranca")))
    return out


def _vence(data: str, d: date, hoje: date) -> tuple[str, str]:
    """(prioridade, texto) of a due date."""
    dia = date.fromisoformat(data[:10])
    if dia < hoje:
        return "alta", f"Venceu em {_ddmm(dia)}."
    if dia == hoje:
        return "alta", "Vence hoje."
    return ("alta" if dia == d else "media"), f"Vence {_rel(dia, hoje)}."


def _contas(d: date, agora: datetime) -> list[dict]:
    """Bills to pay (the costs' months and outgoings in the fluxo) due by two days from the day, and those overdue."""
    hoje = agora.date()
    ate = d + 2 * UM_DIA
    custos.gerar(custos.mes_de(ate))  # this month's rent exists before anyone opens Custos
    de = (hoje - timedelta(days=60)) if d == hoje else d
    out = []
    for c in db.rows("SELECT id, descricao, valor, data FROM despesas WHERE paga_em IS NULL AND pulada = 0 AND data >= ? AND data <= ? ORDER BY data, id",
                     de.isoformat(), ate.isoformat()):
        prio, quando = _vence(c["data"], d, hoje)
        out.append(_item(f"conta:{c['id']}", "financeiro", f"Pagar {_minus(c['descricao'])}", f"{logic.reais(c['valor'])}. {quando}",
                         f"/financeiro?aba=custos&mes={c['data'][:7]}", prio,
                         acao=_post("Paguei", f"/despesas/{c['id']}", {"paga": True}, "Conta marcada como paga.", "PUT")))
    for l in db.rows("SELECT id, descricao, valor, data, origem FROM lancamentos WHERE tipo = 'saida' AND pago_em IS NULL AND data >= ? AND data <= ? "
                     "ORDER BY data, id", de.isoformat(), ate.isoformat()):
        prio, quando = _vence(l["data"], d, hoje)
        out.append(_item(f"saida:{l['id']}", "financeiro", f"Pagar {_minus(l['descricao'])}", f"{logic.reais(l['valor'])}. {quando}", "/financeiro?aba=fluxo",
                         prio, acao=_post("Paguei", f"/lancamentos/{l['id']}/pagar", {}, "Marcado como pago.")))
    return out


def _entradas(d: date, agora: datetime) -> list[dict]:
    """Money expected that day (entries of the fluxo and the health plans' payments): check that it came in."""
    hoje = agora.date()
    de = (hoje - timedelta(days=30)) if d == hoje else d
    out = []
    for l in db.rows("SELECT l.id, l.descricao, l.valor, l.retido, l.data, l.pagador, p.nome paciente, cv.nome convenio FROM lancamentos l "
                     "LEFT JOIN patients p ON p.id = l.patient_id LEFT JOIN convenios cv ON cv.id = l.convenio_id "
                     "WHERE l.tipo = 'entrada' AND l.pago_em IS NULL AND l.data >= ? AND l.data <= ? ORDER BY l.data, l.id", de.isoformat(), d.isoformat()):
        dia = date.fromisoformat(l["data"][:10])
        quem = l["paciente"] or l["convenio"] or l["pagador"]
        valor = logic.reais(l["valor"] - (l["retido"] or 0))
        texto = f"{valor} previstos para {_rel(dia, hoje)}" + (f", de {quem}" if quem else "") + "."
        out.append(_item(f"entrada:{l['id']}", "financeiro", f"Conferir se entrou: {l['descricao']}", texto, "/financeiro?aba=fluxo",
                         "media" if dia < hoje else "baixa", acao=_post("Recebi", f"/lancamentos/{l['id']}/pagar", {}, "Entrada marcada como recebida.")))
    grupos: dict[tuple[int, date], dict] = {}
    # what the fluxo de caixa expects from the plans (financeiro.convenio_esperado): no missed session, which the plan
    # does not pay, and what reaches the bank, less what the plan withholds
    for ch in financeiro.convenio_esperado(enviados=True):
        # the same date the agenda shows (agenda.marcos): the batch sent, plus the plan's payment term. Today's list
        # keeps a payment expected on an earlier day and not registered yet: it is still to check
        dia = date.fromisoformat(ch["enviado_em"][:10]) + timedelta(days=int(ch["prazo_dias"] or 30))
        if de <= dia <= d:
            g = grupos.setdefault((ch["convenio_id"], dia), {"nome": ch["nome"], "n": 0, "valor": 0.0})
            g["n"] += 1
            g["valor"] += ch["liquido"]
    for (cid, dia), g in sorted(grupos.items(), key=lambda kv: (kv[0][1], kv[1]["nome"])):
        out.append(_item(f"convenio:{cid}:{dia.isoformat()}", "financeiro", f"Conferir o pagamento do convênio {g['nome']}",
                         f"{_plural(g['n'], 'sessão', 'sessões')}, {logic.reais(g['valor'])} previstos para {_rel(dia, hoje)}.", "/financeiro?aba=cobranca",
                         "media" if dia < hoje else "baixa", acao=_link("Registrar pagamento", "/financeiro?aba=cobranca")))
    return out


IMPOSTOS_S = 300  # the taxes' estimate (the carnê-leão of the year) is worked out again at most every 5 minutes...
_impostos_feitos: dict[tuple, tuple] = {}


def _vencimentos(d: date) -> list[dict]:
    """...or as soon as a payment, a bill, the fluxo or the tax profile changes: the list asks every 30 seconds per open
    tab, and a practice with years of sessions takes a tenth of a second to add up the year."""
    base = tuple(db.row("SELECT (SELECT COUNT(*) FROM charges WHERE pago_em IS NOT NULL) pagos, (SELECT MAX(pago_em) FROM charges) ultimo, "
                        "(SELECT COUNT(*) || ':' || COUNT(paga_em) || ':' || TOTAL(valor) FROM despesas) contas, "
                        "(SELECT COUNT(*) || ':' || COUNT(pago_em) || ':' || TOTAL(valor) FROM lancamentos) fluxo, "
                        "(SELECT COUNT(*) || ':' || MAX(id) FROM appointments) sessoes, (SELECT fiscal FROM profile WHERE id = 1) fiscal").values())
    chave = (str(db.db_path()), d.isoformat(), db.now().date().isoformat())
    feito = _impostos_feitos.get(chave)
    if feito and feito[0] == base and time.monotonic() - feito[1] < IMPOSTOS_S:
        return feito[2]
    lista = tributos.vencimentos(d, d + timedelta(days=5))
    if len(_impostos_feitos) > 256:
        _impostos_feitos.clear()
    _impostos_feitos[chave] = (base, time.monotonic(), lista)
    return lista


def _impostos(d: date, agora: datetime) -> list[dict]:
    """Taxes due within five days (tributos.vencimentos). One already in the fluxo de caixa is a bill there instead."""
    hoje = agora.date()
    out = []
    for v in _vencimentos(d):
        if v["tipo"] in ("reforma", "receita_saude") or v.get("aproximada"):
            continue  # the reform's dates are news, not bills; the Receita Saúde has its own line
        if v.get("lancado"):
            continue
        dia = date.fromisoformat(v["data"])
        texto = f"Vence {_rel(dia, hoje)}." + (f" Estimativa: {logic.reais(v['valor'])}." if v.get("valor") else "")
        out.append(_item(f"{v['tipo']}:{v.get('competencia') or v['data']}", "financeiro", v["titulo"], texto, v["link"],
                         "alta" if (dia - hoje).days <= 2 else "media", acao=_link("Ver", v["link"])))
    return out


def _receita(d: date, agora: datetime) -> list[dict]:
    """The Receita Saúde receipts still to issue, in one line, with the month's deadline when it is close."""
    if not tributos.e_pf(tributos.perfil()):
        return []
    n = tributos._pendentes_contagem()  # counted in the database: a practice that never ticks receipts has thousands
    if not n:
        return []
    hoje = agora.date()
    antigos = tributos._pendentes_contagem(antes=hoje.isoformat()[:7])
    prazo = tributos.ultimo_dia_util(hoje.year, hoje.month)
    texto = "Os dados de cada pagamento estão prontos para copiar."
    if antigos:
        prio = "alta"
        texto += f" {_plural(antigos, 'é de mês anterior', 'são de meses anteriores')}: o prazo já passou."
    elif (prazo - hoje).days <= 5:
        prio = "alta"
        texto += f" O prazo deste mês termina {_rel(prazo, hoje)}." if (prazo - hoje).days <= 1 else f" O prazo deste mês termina em {_ddmm(prazo)}."
    else:
        prio = "media"
    link = tributos.LINK["receita"]
    return [_item("receita", "financeiro", f"Emitir {_plural(n, 'recibo', 'recibos')} no Receita Saúde", texto, link, prio, acao=_link("Emitir", link))]


def _lotes(d: date, agora: datetime) -> list[dict]:
    """Sessions of past months done through a health plan and not billed yet: the batch to send."""
    out = []
    for r in db.rows("SELECT ch.convenio_id cid, cv.nome, substr(COALESCE(ap.inicio, ch.vencimento), 1, 7) mes, COUNT(*) n, SUM(ch.valor) total "
                     "FROM charges ch JOIN convenios cv ON cv.id = ch.convenio_id LEFT JOIN appointments ap ON ap.id = ch.appointment_id "
                     "WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.enviado_em IS NULL "
                     "AND (ap.status IS NULL OR ap.status = 'realizada' OR (ap.status IN ('agendada', 'confirmada') AND ap.inicio < ?)) "
                     "AND substr(COALESCE(ap.inicio, ch.vencimento), 1, 7) < ? GROUP BY cid, mes ORDER BY mes, cv.nome",
                     iso(agora), agora.date().isoformat()[:7]):
        nome_mes = tributos.MESES[int(r["mes"][5:]) - 1]
        out.append(_item(f"lote:{r['cid']}:{r['mes']}", "financeiro", f"Enviar o lote de {nome_mes} para {r['nome']}",
                         f"{_plural(r['n'], 'sessão', 'sessões')}, {logic.reais(r['total'])}. O convênio só paga depois do envio.",
                         "/financeiro?aba=cobranca", "media", acao=_link("Abrir convênios", "/financeiro?aba=cobranca")))
    return out


# today's list has everything; a day ahead (planning) only what belongs to that day
FONTES_DO_DIA = [_sessoes, _eventos, _aniversarios, _contratos, _contas, _entradas, _impostos]
FONTES_DE_HOJE = [_sem_registro, _mensagens, _pedidos, _sugestoes, _evolucoes, _registros, _tarefas, _escalas, _cpfs, _cobrancas, _receita, _lotes]
# what a member of the team sees of the day (equipe.py): each source by the switch of its area. The clinical ones
# (None) only with clinical access, and then only the lines of the patients it covers
PERMISSAO = {_sessoes: "agenda_confirmar", _sem_registro: "agenda_confirmar", _mensagens: "agenda_confirmar", _eventos: "agenda_ver", _sugestoes: "agenda_ver",
             _pedidos: "espera", _aniversarios: "pacientes_ver", _contratos: "pacientes_ver", _cpfs: "pacientes_ver",
             _cobrancas: "financeiro_cobrar", _lotes: "financeiro_cobrar", _contas: "financeiro_caixa", _entradas: "financeiro_caixa",
             _impostos: "financeiro_caixa", _receita: "financeiro_caixa",
             _evolucoes: None, _registros: None, _tarefas: None, _escalas: None}


def _fontes(lista: list) -> list:
    if not equipe.eh_membro():
        return lista
    return [f for f in lista if (equipe.algum_clinico() if PERMISSAO[f] is None else equipe.pode(PERMISSAO[f]))]


def _visivel(fonte, i: dict) -> bool:
    return PERMISSAO.get(fonte, "") is not None or equipe.ve_clinico(i.get("patient_id"))


def _trazidos(d: date, agora: datetime, ja: set[str]) -> list[dict]:
    """What was put off on the day before d and is not on d's list by itself: an event, a birthday or a session to
    confirm belong to their own day, and a line of today shows on tomorrow's list (planning) only this way. Each is
    worked out again for the day it came from (pendencias_marcas.origem), so putting it off again carries it on."""
    hoje = agora.date()
    ontem = d - UM_DIA
    por_dia: dict[date, set[str]] = {}
    for r in db.rows("SELECT chave, COALESCE(origem, dia) origem FROM pendencias_marcas WHERE dia = ? AND estado = 'adiada' "
                     "AND chave NOT LIKE 'afazer:%'", ontem.isoformat()):
        try:
            o = date.fromisoformat(r["origem"])
        except (TypeError, ValueError):
            continue
        if r["chave"] not in ja and hoje - timedelta(days=14) <= o <= ontem:
            por_dia.setdefault(o, set()).add(r["chave"])
    out = []
    for o, chaves in por_dia.items():
        for fonte in _fontes(FONTES_DO_DIA + (FONTES_DE_HOJE if o == hoje else [])):
            try:
                itens = [i for i in fonte(o, agora) if _visivel(fonte, i)]
            except Exception as e:  # noqa: BLE001 - as in do_dia
                print(f"pendências: {fonte.__name__} falhou: {e!r}")
                continue
            for i in itens:
                if i["chave"] in chaves and i["chave"] not in ja and not i["feita"]:
                    ja.add(i["chave"])
                    i["texto"] = (i["texto"] + " " if i["texto"] else "") + f"Adiado de {_rel(ontem, hoje)}."
                    i["hora"] = None   # its hour was on another day
                    i["origem"] = o.isoformat()
                    out.append(i)
    return out


# ------------------------------------------------------------------ the psychologist's own items
def _ultimo_dia(y: int, m: int) -> int:
    return calendar.monthrange(y, m)[1]


def ocorre(af: dict, d: date) -> bool:
    """Whether a repeating item falls on day d (from its first day on)."""
    ini = date.fromisoformat((af["dia"] or af["criado_em"])[:10])
    if d < ini:
        return False
    rep = af["repete"]
    if rep == "diaria":
        return True
    if rep == "semanal":
        return (d - ini).days % 7 == 0
    if rep == "mensal":
        return d.day == min(ini.day, _ultimo_dia(d.year, d.month))
    return False


def _afazer_publico(af: dict) -> dict:
    return {k: af[k] for k in ("id", "titulo", "dia", "hora", "grupo", "patient_id", "link", "notas", "repete", "feita_em", "criado_em")} | {
        "paciente": af.get("paciente")}


def _meu_item(af: dict, chave: str, texto: str, prioridade: str, feita: bool) -> dict:
    link = af["link"] or (f"/pacientes/{af['patient_id']}" if af["patient_id"] else "")
    return {"chave": chave, "grupo": af["grupo"], "titulo": af["titulo"], "texto": texto, "link": link, "prioridade": prioridade,
            "hora": af["hora"], "patient_id": af["patient_id"], "paciente": af.get("paciente"), "acao": None, "auto": False, "feita": feita,
            "sozinha": False, "afazer": _afazer_publico(af)}


def _meus(d: date, hoje: date, adiados: list[dict]) -> list[dict]:
    """Own items of day d: one-offs of that day (and, on today's list, those not done from earlier days and those
    without a date), and each repeating one on its days. A repeating day put off comes back the next day."""
    ontem = d - UM_DIA
    lista = db.rows("SELECT a.*, p.nome paciente FROM afazeres a LEFT JOIN patients p ON p.id = a.patient_id "
                    "WHERE a.repete != '' OR a.feita_em IS NULL OR a.feita_em >= ? OR a.dia = ? ORDER BY COALESCE(a.hora, '99'), a.id",
                    (hoje - UM_DIA).isoformat(), d.isoformat())
    marcas = {r["chave"]: r["estado"] for r in db.rows("SELECT chave, estado FROM pendencias_marcas WHERE dia = ? AND chave LIKE 'afazer:%'", d.isoformat())}
    trazidas: dict[int, list[str]] = {}   # repeating days put off yesterday: id -> their days
    for r in db.rows("SELECT chave FROM pendencias_marcas WHERE dia = ? AND estado = 'adiada' AND chave LIKE 'afazer:%:%'", ontem.isoformat()):
        _, i, x = r["chave"].split(":", 2)
        trazidas.setdefault(int(i), []).append(x)
    out = []
    for af in lista:
        notas = (af["notas"] or "").strip()
        if not af["repete"]:
            chave = f"afazer:{af['id']}"
            if af["feita_em"]:
                feito = date.fromisoformat(af["feita_em"][:10])
                dono = max(date.fromisoformat(af["dia"]), feito) if af["dia"] else feito
                if dono == d:
                    out.append(_meu_item(af, chave, notas, "media", True))
                continue
            if marcas.get(chave) == "adiada":
                adiados.append({"chave": chave, "titulo": af["titulo"]})
                continue
            if af["dia"]:
                dia = date.fromisoformat(af["dia"])
                if dia == d:
                    out.append(_meu_item(af, chave, notas, "media", False))
                elif dia < d and d == hoje:
                    out.append(_meu_item(af, chave, f"Desde {_ddmm(dia)}." + (f" {notas}" if notas else ""), "alta", False))
            elif d == hoje:
                out.append(_meu_item(af, chave, notas, "media", False))
            continue
        # a day put off joins the next one; when the item falls on that day anyway, it is the same line
        x = d.isoformat() if ocorre(af, d) else max(trazidas.get(af["id"], [""]))
        if not x:
            continue
        chave = f"afazer:{af['id']}:{x}"
        if marcas.get(chave) == "adiada":
            adiados.append({"chave": chave, "titulo": af["titulo"]})
            continue
        feita_em = db.value("SELECT dia FROM pendencias_marcas WHERE chave = ? AND estado = 'feita'", chave)
        if feita_em and feita_em != d.isoformat():
            continue  # a day put off and then done on another day
        texto = REPETE[af["repete"]] + "." + (f" Adiado de {_ddmm(x)}." if x != d.isoformat() else "") + (f" {notas}" if notas else "")
        out.append(_meu_item(af, chave, texto, "media", bool(feita_em)))
    return out


# ------------------------------------------------------------------ the day
def _ordem(i: dict) -> tuple:
    """High priority first (by time, when it has one), then what has a time in the day, then the rest."""
    if i["prioridade"] == "alta":
        return (0, i["hora"] or "99:99", 0)
    if i["hora"]:
        return (1, i["hora"], PRIORIDADES.index(i["prioridade"]))
    return (2, "", PRIORIDADES.index(i["prioridade"]))


def _hoje() -> date:
    return db.now().date()


def do_dia(dia: date | None = None, todos: bool = False) -> dict:
    """The checklist of a day (today by default): {dia, total, feitas, grupos: [{chave, nome, itens, total, feitas, mais,
    link}], adiados}. `todos`: every item, past the limit of the list."""
    agora = db.now()
    hoje = agora.date()
    d = dia or hoje
    fontes = _fontes(FONTES_DO_DIA + (FONTES_DE_HOJE if d == hoje else []))
    itens: list[dict] = []
    for fonte in fontes:
        try:
            itens += [i for i in fonte(d, agora) if _visivel(fonte, i)]
        except Exception as e:  # noqa: BLE001 - one part of the app failing leaves its lines out, never the whole list
            print(f"pendências: {fonte.__name__} falhou: {e!r}")
    itens += _trazidos(d, agora, {i["chave"] for i in itens})
    marcas = {r["chave"]: r["estado"] for r in db.rows("SELECT chave, estado FROM pendencias_marcas WHERE dia = ?", d.isoformat())}
    vistas = {r["chave"]: r["dia"] for r in db.rows(
        "SELECT chave, MIN(dia) dia FROM pendencias_marcas WHERE estado = 'feita' AND (" + " OR ".join("chave LIKE ?" for _ in UMA_VEZ) + ") GROUP BY chave",
        *[f"{p}:%" for p in UMA_VEZ])}
    adiados: list[dict] = []
    lista: list[dict] = []
    vistos_chaves: set[str] = set()
    for i in itens:
        if i["chave"] in vistos_chaves:
            continue
        vistos_chaves.add(i["chave"])
        estado = marcas.get(i["chave"])
        if estado == "adiada":
            adiados.append({"chave": i["chave"], "titulo": i["titulo"]})
            continue
        if i["chave"] in vistas and vistas[i["chave"]] < d.isoformat():
            continue  # looked at on an earlier day
        if estado == "feita":
            i["feita"] = True
        lista.append(i)
    if not equipe.eh_membro():  # the psychologist's own items stay theirs
        lista += _meus(d, hoje, adiados)
    lista.sort(key=_ordem)
    mostrar = lista
    if not todos:
        # the psychologist's own items keep up to half the list: one just added never hides in "e mais N" under a long day
        meus = [i for i in lista if not i["auto"]]
        mostrar = [i for i in lista if i["auto"]][:max(LIMITE - len(meus), LIMITE // 2)]
        mostrar += meus[:LIMITE - len(mostrar)]
    ids = {id(i) for i in mostrar}
    grupos = []
    for g, nome in GRUPOS:
        todos_g = [i for i in lista if i["grupo"] == g]
        grupos.append({"chave": g, "nome": nome, "itens": [i for i in todos_g if id(i) in ids], "total": len(todos_g),
                       "feitas": sum(1 for i in todos_g if i["feita"]), "mais": sum(1 for i in todos_g if id(i) not in ids), "link": LINK_GRUPO[g]})
    escolhido = db.value("SELECT confirmar_quando FROM profile WHERE id = 1") in logic.CONFIRMAR
    return {"dia": d.isoformat(), "hoje": hoje.isoformat(), "total": len(lista), "feitas": sum(1 for i in lista if i["feita"]),
            "mais": len(lista) - len(mostrar), "grupos": grupos, "adiados": adiados,
            "confirmar": {"quando": logic.confirmar_quando(), "escolhido": escolhido,
                          "opcoes": [{"chave": k, "nome": v} for k, v in logic.CONFIRMAR.items()]}}


def contagem(dia: date | None = None) -> dict:
    """{total, feitas} of a day's list (today by default)."""
    r = do_dia(dia, todos=True)
    return {"total": r["total"], "feitas": r["feitas"]}


# ------------------------------------------------------------------ routes
def _data(v, nome: str = "O dia") -> date:
    try:
        return date.fromisoformat(str(v)[:10])
    except (TypeError, ValueError):
        raise HTTPException(422, f"{nome}: escolha uma data válida.") from None


def _dia_lista(v) -> date:
    hoje = _hoje()
    d = _data(v) if v else hoje
    if d < hoje:
        raise HTTPException(422, "A lista mostra hoje e os dias que vêm.")
    if d > hoje + timedelta(days=ADIANTE):
        raise HTTPException(422, f"Dá para planejar até {ADIANTE} dias à frente.")
    return d


def _dia_marca(v) -> date:
    """The day of a mark: today, a day ahead, or yesterday (a screen left open past midnight)."""
    hoje = _hoje()
    d = _data(v) if v else hoje
    if not hoje - UM_DIA <= d <= hoje + timedelta(days=ADIANTE):
        raise HTTPException(422, "Esse dia não está na lista.")
    return d


def _chave(v) -> str:
    s = str(v or "")
    if not CHAVE.fullmatch(s):
        raise HTTPException(422, "Item desconhecido.")
    return s


def _afazer(aid: int) -> dict:
    af = db.row("SELECT * FROM afazeres WHERE id = ?", aid)
    if not af:
        raise HTTPException(404, "Esse item não está mais na lista.")
    return af


def _id_afazer(chave: str) -> tuple[int, str | None] | None:
    """'afazer:5' -> (5, None); 'afazer:5:2026-10-05' (a day of a repeating one) -> (5, '2026-10-05')."""
    m = re.fullmatch(r"afazer:(\d+)(?::(\d{4}-\d{2}-\d{2}))?", chave)
    return (int(m.group(1)), m.group(2)) if m else None


PASSOS = ("importar", "horarios", "pix", "camera", "todos")   # the Visão geral's first steps that can be skipped ("todos": the whole card)


def passos_feitos() -> list[str]:
    """The first steps the psychologist skipped or said were already right (main.overview)."""
    return [p for p in db.loads(db.value("SELECT valor FROM meta WHERE chave = 'primeiros_passos'"), []) if p in PASSOS]


def _passo(passo: str, feito: bool) -> dict:
    if equipe.eh_membro():
        raise HTTPException(403, "Os primeiros passos são do psicólogo responsável.")
    if passo not in PASSOS:
        raise HTTPException(422, "Passo desconhecido.")
    feitos = [p for p in passos_feitos() if p != passo] + ([passo] if feito else [])
    with db.tx() as c:
        c.execute("INSERT INTO meta (chave, valor) VALUES ('primeiros_passos', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
                  (json.dumps(feitos),))
    return {"ok": True}


def _limpar_marcas(c) -> None:
    c.execute("DELETE FROM pendencias_marcas WHERE dia < ?", ((_hoje() - timedelta(days=120)).isoformat(),))


@router.get("/pendencias")
def ver_pendencias(dia: str = "", todos: bool = False):
    from .main import _Json  # late: main imports this module. Written as JSON in this thread, not in the event loop
    return _Json(do_dia(_dia_lista(dia), todos))


@router.post("/pendencias/marcar")
def marcar(body: dict = Body(...)):
    """{chave, dia, feita}: an item done (or not) on that day. "passo:<nome>": a first step of the Visão geral skipped."""
    chave = _chave(body.get("chave"))
    feita = bool(body.get("feita", True))
    if chave.startswith("passo:"):
        return _passo(chave[6:], feita)
    d = _dia_marca(body.get("dia"))
    agora = iso(db.now())
    proprio = _id_afazer(chave)
    with db.tx() as c:
        if proprio and proprio[1] is None:
            af = _afazer(proprio[0])
            if af["repete"]:
                raise HTTPException(422, "Esse item se repete: marque o dia dele.")
            c.execute("UPDATE afazeres SET feita_em = ? WHERE id = ?", (agora if feita else None, af["id"]))
            c.execute("DELETE FROM pendencias_marcas WHERE chave = ?", (chave,))
        else:
            if proprio:
                _afazer(proprio[0])
            if feita:
                c.execute("INSERT INTO pendencias_marcas (chave, dia, estado, em) VALUES (?, ?, 'feita', ?) "
                          "ON CONFLICT(chave, dia) DO UPDATE SET estado = 'feita', em = excluded.em", (chave, d.isoformat(), agora))
            else:
                c.execute("DELETE FROM pendencias_marcas WHERE chave = ? AND (dia = ? OR estado = 'feita')", (chave, d.isoformat()))
        _limpar_marcas(c)
    return {"ok": True}


@router.post("/pendencias/adiar")
def adiar(body: dict = Body(...)):
    """{chave, dia, origem?}: out of that day's list, back the next day. A one-off own item with a date moves to the
    next day. `origem`: the day of an item brought from an earlier day (the item says it). `desfazer`: back on the
    list."""
    chave, d = _chave(body.get("chave")), _dia_marca(body.get("dia"))
    origem = _data(body["origem"], "A origem") if body.get("origem") else d
    if not d - timedelta(days=14) <= origem <= d:
        origem = d
    amanha = d + UM_DIA
    proprio = _id_afazer(chave)
    with db.tx() as c:
        if body.get("desfazer"):
            c.execute("DELETE FROM pendencias_marcas WHERE chave = ? AND dia = ? AND estado = 'adiada'", (chave, d.isoformat()))
            return {"ok": True}
        if proprio and proprio[1] is None:
            af = _afazer(proprio[0])
            if af["feita_em"]:
                raise HTTPException(409, "Esse item já foi feito.")
            if af["dia"] and not af["repete"]:
                c.execute("UPDATE afazeres SET dia = ? WHERE id = ?", (amanha.isoformat(), af["id"]))
                return {"ok": True, "para": amanha.isoformat()}
        elif proprio:
            _afazer(proprio[0])
        c.execute("INSERT INTO pendencias_marcas (chave, dia, estado, em, origem) VALUES (?, ?, 'adiada', ?, ?) "
                  "ON CONFLICT(chave, dia) DO UPDATE SET estado = 'adiada', em = excluded.em, origem = excluded.origem",
                  (chave, d.isoformat(), iso(db.now()), origem.isoformat()))
        _limpar_marcas(c)
    return {"ok": True, "para": amanha.isoformat()}


def _campos(body: dict, atual: dict | None = None) -> dict:
    """An own item as it is stored, checked. With `atual`, only what the body brings changes."""
    def tem(k: str) -> bool:
        return atual is None or k in body

    out: dict = {}
    if tem("titulo"):
        titulo = re.sub(r"\s+", " ", str(body.get("titulo") or "")).strip()[:160]
        if not titulo:
            raise HTTPException(422, "Escreva o que precisa ser feito.")
        out["titulo"] = titulo
    if tem("dia"):
        v = body.get("dia")
        if v:
            d = _data(v)
            if d < _hoje() and (atual is None or d.isoformat() != atual.get("dia")):
                raise HTTPException(422, "Escolha hoje ou um dia que ainda vem.")
            out["dia"] = d.isoformat()
        else:
            out["dia"] = None
    if tem("hora"):
        v = str(body.get("hora") or "").strip()
        if v and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
            raise HTTPException(422, "A hora vai no formato 14:30.")
        out["hora"] = v or None
    if tem("patient_id"):
        v = body.get("patient_id")
        if v in (None, "", 0):
            out["patient_id"] = None
        else:
            try:
                pid = int(v)
            except (TypeError, ValueError):
                raise HTTPException(422, "Escolha o paciente da lista.") from None
            if not db.value("SELECT 1 FROM patients WHERE id = ?", pid):
                raise HTTPException(422, "Esse paciente não está no cadastro.")
            out["patient_id"] = pid
    if tem("grupo"):
        g = str(body.get("grupo") or "meus")
        if g not in dict(GRUPOS):
            raise HTTPException(422, "Grupo: agenda, pacientes, financeiro ou meus itens.")
        out["grupo"] = g
    if tem("link"):
        v = str(body.get("link") or "").strip()[:300]
        if v and (not v.startswith("/") or v.startswith("//")):
            raise HTTPException(422, "O link precisa ser de uma tela do Navid.")
        out["link"] = v
    if tem("notas"):
        out["notas"] = str(body.get("notas") or "").strip()[:1000]
    if tem("repete"):
        r = str(body.get("repete") or "")
        if r not in REPETE:
            raise HTTPException(422, "Repetir: todo dia, toda semana ou todo mês.")
        out["repete"] = r
    rep = out["repete"] if "repete" in out else (atual or {}).get("repete", "")
    dia = out["dia"] if "dia" in out else (atual or {}).get("dia")
    if rep and not dia:
        out["dia"] = _hoje().isoformat()  # a repeat starts somewhere: today when no day was given
    return out


@router.get("/afazeres")
def listar_afazeres():
    """The own items not done, and those done in the last 30 days."""
    return [_afazer_publico(a) for a in db.rows(
        "SELECT a.*, p.nome paciente FROM afazeres a LEFT JOIN patients p ON p.id = a.patient_id WHERE a.feita_em IS NULL OR a.feita_em >= ? "
        "ORDER BY a.feita_em IS NOT NULL, COALESCE(a.dia, '9999'), COALESCE(a.hora, '99'), a.id", (_hoje() - timedelta(days=30)).isoformat())]


@router.post("/afazeres")
def criar_afazer(body: dict = Body(...)):
    f = _campos(body)
    with db.tx() as c:
        cur = c.execute(f"INSERT INTO afazeres ({', '.join(f)}, criado_em) VALUES ({', '.join('?' * len(f))}, ?)", (*f.values(), iso(db.now())))
    return {"id": cur.lastrowid}


@router.put("/afazeres/{aid}")
def editar_afazer(aid: int, body: dict = Body(...)):
    atual = _afazer(aid)
    f = _campos(body, atual)
    if f:
        with db.tx() as c:
            c.execute(f"UPDATE afazeres SET {', '.join(k + ' = ?' for k in f)} WHERE id = ?", (*f.values(), aid))
    return {"ok": True}


@router.delete("/afazeres/{aid}")
def apagar_afazer(aid: int):
    _afazer(aid)
    with db.tx() as c:
        c.execute("DELETE FROM afazeres WHERE id = ?", (aid,))
        c.execute("DELETE FROM pendencias_marcas WHERE chave = ? OR chave LIKE ?", (f"afazer:{aid}", f"afazer:{aid}:%"))
    return {"ok": True}


@router.post("/appointments/{aid}/lembrete")
def lembrete_enviado(aid: int):
    """The confirmation went from the psychologist's WhatsApp: the line says it is waiting for the answer."""
    a = db.row("SELECT a.id, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", aid)
    if not a:
        raise HTTPException(404, "Sessão não encontrada.")
    with db.tx() as c:
        c.execute("UPDATE appointments SET lembrete_enviado_em = ? WHERE id = ?", (iso(db.now()), aid))
        # the same reminder waiting in Automações, Mensagens: one confirmation, one state
        c.execute("UPDATE outbox SET enviada_em = COALESCE(enviada_em, ?) WHERE origem = 'lembrete' AND json_extract(dados, '$.aid') = ? "
                  "AND json_extract(dados, '$.modelo') = 'navid_lembrete_24h' AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')",
                  (iso(db.now()), aid))
    return {"ok": True}


@router.post("/outbox/{oid}/enviada")
def mensagem_enviada(oid: int):
    o = db.row("SELECT origem, patient_id, dados FROM outbox WHERE id = ?", oid)
    if not o:
        raise HTTPException(404, "Mensagem não encontrada.")
    d = db.loads(o["dados"], {})
    with db.tx() as c:
        c.execute("UPDATE outbox SET enviada_em = COALESCE(enviada_em, ?) WHERE id = ?", (iso(db.now()), oid))
        # the day-before reminder sent from here is the confirmation Pendências asks for: the session says it went
        if d.get("modelo") == "navid_lembrete_24h" and d.get("aid"):
            c.execute("UPDATE appointments SET lembrete_enviado_em = COALESCE(lembrete_enviado_em, ?) WHERE id = ?", (iso(db.now()), d["aid"]))
        # the alert that said this message was waiting (the follow-up, three months after the discharge) is done
        if o["origem"] in ("followup", "alta") and o["patient_id"]:
            c.execute("UPDATE alerts SET resolvido_em = ? WHERE patient_id = ? AND link = ? AND resolvido_em IS NULL",
                      (iso(db.now()), o["patient_id"], logic.ALERTA_MENSAGEM))
    return {"ok": True}
