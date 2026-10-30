"""Automatic WhatsApp messages through Meta's official Cloud API (WhatsApp Business Platform): the session reminders
(24 hours before, with "Confirmar" and "Preciso remarcar", and 1 hour before), a session booked or moved, and an open
payment. Everything else in Automações keeps going to the manual WhatsApp link, with the consultório's own wording.

- One Navid number for every consultório: the template names the consultório, the patient sees Navid's display name.
- Outside the 24-hour window the API takes only approved templates. Their text is fixed here (MODELOS), utility
  category, and created in Meta with `uv run python -m app.whatsapp modelos`. Their wording never carries a clinical word
  ("horário com", never "terapia"): a lock screen, a shared phone.
- A patient gets them only after agreeing: at the invite, in the portal, or the psychologist recording that the patient
  agreed. "SAIR" in the chat stops them for every consultório that wrote to that number.
- The patient's answers come back by the webhook: "Confirmar" confirms the session, "Preciso remarcar" alerts the
  psychologist, any other text becomes an alert too. Delivery statuses show in Automações, Mensagens enviadas.
- Env: NAVID_WHATSAPP_TOKEN (a system user's permanent token), NAVID_WHATSAPP_NUMERO_ID (the phone number id),
  NAVID_WHATSAPP_SEGREDO (the app secret, for the webhook's signature), NAVID_WHATSAPP_VERIFICACAO (the token Meta
  sends when subscribing the webhook), NAVID_WHATSAPP_WABA_ID (only to create the templates). Each consultório also
  turns it on in Configurações, Mensagens.
- Data: register the number with storage in Brazil (`uv run python -m app.whatsapp registrar <PIN>`): Meta keeps the
  messages at rest in Brazil, processing them abroad for up to an hour. Cost: Meta bills each template delivered,
  R$ 0,035 for utility in Brazil (October 2026)."""

import asyncio
import hashlib
import hmac
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import timedelta

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import PlainTextResponse

from . import auth, central, db, logic
from .db import iso

router = APIRouter(prefix="/api")

VERSAO_API = "v26.0"
IDIOMA = "pt_BR"
VALIDADE = timedelta(hours=6)  # a message still queued after this (the server was down) no longer makes sense
POR_MINUTO = 30                # per consultório, so one big queue doesn't hold the minute's automations
SAIR = {"SAIR", "PARAR", "CANCELAR", "STOP", "DESCADASTRAR"}
ORDEM = {"enviando": 0, "enviado": 1, "entregue": 2, "lido": 3}  # a late "delivered" never undoes a "read"

# the templates, as created in Meta: {{n}} are filled in order. A variable can't open or close a template.
MODELOS = {
    "navid_lembrete_24h": {
        "quando": "24 horas antes da sessão",
        "texto": "Olá, {{1}}. Lembrete do seu horário com {{2}}: {{3}}. Você confirma?",
        "exemplo": ["Ana", "Clínica Helena Duarte", "amanhã às 14:00"],
        "botoes": ["Confirmar", "Preciso remarcar"],
    },
    "navid_lembrete_1h": {
        "quando": "1 hora antes da sessão",
        "texto": "Olá, {{1}}. Seu horário com {{2}} começa às {{3}}. Para entrar, abra {{4}} no celular ou no computador.",
        "exemplo": ["Ana", "Clínica Helena Duarte", "14:00", "https://www.navid.com.br/paciente/sessao"],
    },
    "navid_horario_marcado": {
        "quando": "Quando você marca uma sessão",
        "texto": "Olá, {{1}}. Seu horário com {{2}} ficou marcado para {{3}}. Os detalhes estão em {{4}}, no seu acesso.",
        "exemplo": ["Ana", "Clínica Helena Duarte", "terça, 14/10 às 14:00", "https://www.navid.com.br/paciente"],
    },
    "navid_horario_remarcado": {
        "quando": "Quando a sessão muda de horário",
        "texto": "Olá, {{1}}. Seu horário com {{2}} mudou para {{3}}. Os detalhes estão em {{4}}, no seu acesso.",
        "exemplo": ["Ana", "Clínica Helena Duarte", "quinta, 16/10 às 18:00", "https://www.navid.com.br/paciente"],
    },
    "navid_pagamento": {
        "quando": "3 dias depois do vencimento, e quando você cobra",
        "texto": "Olá, {{1}}. Há um pagamento em aberto com {{2}}, de {{3}}. Para pagar pelo Pix, abra {{4}} no seu acesso.",
        "exemplo": ["Ana", "Clínica Helena Duarte", "R$ 180,00", "https://www.navid.com.br/paciente"],
    },
}
BOTOES = {"navid_lembrete_24h": ["confirmar", "remarcar"]}  # the payload each quick reply sends back


def _env(k: str) -> str:
    return (os.environ.get(k) or "").strip()


def configurado() -> bool:
    return bool(_env("NAVID_WHATSAPP_TOKEN") and _env("NAVID_WHATSAPP_NUMERO_ID"))


def ligado() -> bool:
    """This consultório chose to send them (inside its file)."""
    return configurado() and bool(db.value("SELECT whatsapp_auto FROM profile WHERE id = 1"))


# ------------------------------------------------------------------ the API
def _http(metodo: str, caminho: str, corpo: dict | None = None) -> tuple[int, dict]:
    """The one call to Meta's Graph API (tests replace it). Answers (HTTP status, JSON); 0 when the network failed."""
    req = urllib.request.Request(
        f"https://graph.facebook.com/{VERSAO_API}/{caminho}", method=metodo,
        data=json.dumps(corpo).encode() if corpo is not None else None,
        headers={"Authorization": f"Bearer {_env('NAVID_WHATSAPP_TOKEN')}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}
    except OSError as e:
        return 0, {"error": {"message": repr(e)}}


def _erro(r: dict) -> str:
    e = r.get("error") or {}
    return str((e.get("error_data") or {}).get("details") or e.get("message") or "sem resposta")[:300]


def telefone(valor: str | None) -> str | None:
    """The number as the API wants it (country code and digits): 11987654321 -> 5511987654321; +351... stays."""
    v = (valor or "").strip()
    d = re.sub(r"\D", "", v)
    if v.startswith("+") and 8 <= len(d) <= 15:
        return d
    if len(d) in (10, 11):
        return "55" + d
    if d.startswith("55") and len(d) in (12, 13):
        return d
    return None


def _chave(tel: str | None) -> str:
    """One key for a Brazilian mobile with or without its ninth digit: WhatsApp answers from either form."""
    d = re.sub(r"\D", "", tel or "")
    if d.startswith("55") and len(d) == 13 and d[4] == "9":
        return d[:4] + d[5:]
    return d


def _limpo(s: str) -> str:
    """A template variable takes no line breaks, tabs or long runs of spaces."""
    return re.sub(r"\s+", " ", str(s or "")).strip()[:200] or "-"


def _base(slug: str) -> str:
    principal = _env("NAVID_HOST_PRINCIPAL")
    if principal:
        return f"https://{principal}"
    if auth.dominio():
        return f"https://{slug}.{auth.dominio()}"
    if _env("FLY_APP_NAME"):
        return f"https://{_env('FLY_APP_NAME')}.fly.dev"
    return "http://localhost:8000"


def mandar_modelo(tel: str, modelo: str, parametros: list[str]) -> tuple[bool, str]:
    """(ok, the message id or why it didn't go)."""
    comps = [{"type": "body", "parameters": [{"type": "text", "text": _limpo(p)} for p in parametros]}]
    for i, payload in enumerate(BOTOES.get(modelo, [])):
        comps.append({"type": "button", "sub_type": "quick_reply", "index": str(i), "parameters": [{"type": "payload", "payload": payload}]})
    st, r = _http("POST", f"{_env('NAVID_WHATSAPP_NUMERO_ID')}/messages", {
        "messaging_product": "whatsapp", "recipient_type": "individual", "to": tel, "type": "template",
        "template": {"name": modelo, "language": {"code": IDIOMA}, "components": comps}})
    ids = r.get("messages") or []
    if 200 <= st < 300 and ids and ids[0].get("id"):
        return True, ids[0]["id"]
    return False, _erro(r)


def responder(tel: str, texto: str) -> None:
    """A free-form answer, possible only while the patient's own message keeps the 24-hour window open."""
    _http("POST", f"{_env('NAVID_WHATSAPP_NUMERO_ID')}/messages",
          {"messaging_product": "whatsapp", "recipient_type": "individual", "to": tel, "type": "text", "text": {"body": texto}})


# ------------------------------------------------------------------ the patient's agreement
def autorizado(p: dict) -> bool:
    em, saiu = p.get("wa_autorizado_em"), p.get("wa_saiu_em")
    return bool(em) and not (saiu and saiu >= em)


def estado_paciente(p: dict) -> dict:
    return {"disponivel": ligado(), "autorizado": autorizado(p), "autorizado_em": p.get("wa_autorizado_em"),
            "por": p.get("wa_autorizado_por") or "", "saiu_em": p.get("wa_saiu_em")}


def autorizar(c, pid: int, sim: bool, por: str) -> None:
    """por: paciente (the portal or the invite) or psicologo (the patient agreed in person)."""
    agora = iso(db.now(seconds=True))
    if sim:
        c.execute("UPDATE patients SET wa_autorizado_em = ?, wa_autorizado_por = ? WHERE id = ?", (agora, por, pid))
    else:
        c.execute("UPDATE patients SET wa_saiu_em = ? WHERE id = ?", (agora, pid))


# ------------------------------------------------------------------ the queue (the minute loop, inside a consultório's file)
def _consultorio() -> str:
    p = db.row("SELECT nome, nome_consultorio FROM profile WHERE id = 1") or {}
    return (p.get("nome_consultorio") or "").strip() or (p.get("nome") or "").strip() or "sua clínica"


def _parametros(modelo: str, d: dict, nome: str, slug: str, pid: int | None = None) -> list[str] | None:
    """The template's variables from what is true now; None when the message no longer makes sense (the session was
    cancelled or has passed, the charge was paid). A patient with no account yet gets the open invite as the link: the
    portal's address would only show them a login they can't pass."""
    primeiro, consultorio = logic.primeiro_nome(nome), _consultorio()
    convite = auth.convite_aberto(pid) if pid else None
    if modelo == "navid_pagamento":
        ch = db.row("SELECT valor, pago_em, cancelada_em, informado_em FROM charges WHERE id = ?", d.get("charge_id"))
        if not ch or ch["pago_em"] or ch["cancelada_em"] or ch["informado_em"]:  # informed: it waits for the psychologist to check
            return None
        return [primeiro, consultorio, logic.reais(ch["valor"]), convite or _base(slug) + f"/paciente?c={slug}"]
    a = db.row("SELECT inicio, status FROM appointments WHERE id = ?", d.get("aid"))
    if not a or a["status"] not in ("agendada", "confirmada") or a["inicio"] <= iso(db.now()):
        return None
    if modelo == "navid_lembrete_1h":
        # straight to the session's room; ?c= says the clinic (a patient of two, a browser that never logged in)
        return [primeiro, consultorio, logic.hhmm(a["inicio"]), convite or _base(slug) + f"/paciente/sessao/{d['aid']}?c={slug}"]
    if modelo == "navid_lembrete_24h":
        return [primeiro, consultorio, logic.quando_txt(a["inicio"])]
    return [primeiro, consultorio, logic.quando_txt(a["inicio"]), convite or _base(slug) + f"/paciente?c={slug}"]


def _marcar(oid: int, status: str, erro: str = "", wa_id: str | None = None) -> None:
    with db.tx() as c:
        c.execute("UPDATE outbox SET wa_status = ?, wa_erro = ?, wa_id = COALESCE(?, wa_id), wa_em = ? WHERE id = ?",
                  (status, erro[:300], wa_id, iso(db.now(seconds=True)), oid))


def enviar_fila(slug: str) -> int:
    """What the automations queued with a template (logic.enviar's `dados`), sent to the patients who agreed."""
    if not ligado():
        return 0
    feitos = 0
    linhas = db.rows("SELECT o.id, o.dados, o.patient_id, p.nome, p.telefone, p.wa_autorizado_em, p.wa_saiu_em FROM outbox o "
                     "JOIN patients p ON p.id = o.patient_id WHERE o.wa_status = '' AND o.dados LIKE '%\"modelo\"%' AND o.quando >= ? AND p.status != 'arquivado' "
                     "ORDER BY o.id LIMIT ?", iso(db.now() - VALIDADE), POR_MINUTO)
    for o in linhas:
        d = db.loads(o["dados"], {})
        modelo = d.get("modelo")
        if modelo not in MODELOS:
            continue
        if not autorizado(o):
            _marcar(o["id"], "sem_autorizacao")
            continue
        tel = telefone(o["telefone"])
        if not tel:
            _marcar(o["id"], "falhou", "Telefone do paciente incompleto: confira o cadastro.")
            continue
        params = _parametros(modelo, d, o["nome"], slug, o["patient_id"])
        if params is None:
            _marcar(o["id"], "vencido")
            continue
        _marcar(o["id"], "enviando")  # a crash after the call never sends it twice
        ok, r = mandar_modelo(tel, modelo, params)
        if ok:
            _marcar(o["id"], "enviado", wa_id=r)
            central._w("INSERT OR REPLACE INTO whatsapp_msgs (wamid, slug, outbox_id, chave, criado_em) VALUES (?, ?, ?, ?, ?)",
                       r, slug, o["id"], _chave(tel), iso(db.now(seconds=True)))
            feitos += 1
        else:
            _marcar(o["id"], "falhou", r)
    return feitos


# ------------------------------------------------------------------ what comes back (the webhook)
def _origem(wamid: str | None):
    r = central._q("SELECT slug, outbox_id FROM whatsapp_msgs WHERE wamid = ?", wamid or "")
    if not r:
        return None
    arq = central.caminho(r[0][0])
    return (r[0][0], arq, r[0][1]) if arq else None


def _status(s: dict) -> None:
    o = _origem(s.get("id"))
    if not o:
        return
    novo = {"sent": "enviado", "delivered": "entregue", "read": "lido", "failed": "falhou"}.get(s.get("status") or "")
    if not novo:
        return
    with db.usar(o[1]):
        atual = db.value("SELECT wa_status FROM outbox WHERE id = ?", o[2]) or ""
        if novo != "falhou" and ORDEM.get(novo, 0) <= ORDEM.get(atual, -1):
            return
        erros = s.get("errors") or [{}]
        _marcar(o[2], novo, _erro({"error": erros[0]}) if novo == "falhou" else "")


def _do_lembrete(o) -> tuple[dict, dict] | None:
    """The patient and the session a reminder was about."""
    with db.usar(o[1]):
        r = db.row("SELECT o.dados, p.id pid, p.nome FROM outbox o JOIN patients p ON p.id = o.patient_id WHERE o.id = ?", o[2])
        if not r:
            return None
        d = db.loads(r["dados"], {})
        a = db.row("SELECT id, inicio, status FROM appointments WHERE id = ?", d.get("aid")) if d.get("aid") else None
        if a and d.get("inicio") and d["inicio"] != a["inicio"]:
            a = {**a, "mudou": True}  # the reminder spoke of another time: its buttons no longer apply
        return r, (a or {})


def _botao(m: dict, tel: str) -> None:
    o = _origem((m.get("context") or {}).get("id"))
    if not o:
        return
    achado = _do_lembrete(o)
    if not achado:
        return
    r, a = achado
    payload = ((m.get("button") or {}).get("payload") or "").lower()
    primeiro = logic.primeiro_nome(r["nome"])
    with db.usar(o[1]):
        consultorio = _consultorio()
        quando = logic.quando_txt(a["inicio"]) if a.get("inicio") else ""  # the answer, sent now
        dia = logic.dia_hora(a["inicio"]) if a.get("inicio") else ""      # what is kept (the log, the alert)
        futura = bool(a) and not a.get("mudou") and a["status"] in ("agendada", "confirmada") and a["inicio"] > iso(db.now())
        with db.tx() as c:
            if payload == "confirmar" and futura:
                c.execute("UPDATE appointments SET status = 'confirmada', confirmada_em = COALESCE(confirmada_em, ?), confirmada_por = 'pac' "
                          "WHERE id = ? AND status = 'agendada'", (iso(db.now()), a["id"]))
                db.log(c, "pac", primeiro, f"Confirmou pelo WhatsApp a sessão de {dia}.")
                texto = f"Confirmado, {primeiro}. Até {quando}."
            elif payload == "remarcar" and futura:
                logic.alertar(c, "aviso", f"{primeiro} pediu para remarcar", f"Respondeu ao lembrete da sessão de {dia} pelo WhatsApp.",
                              r["pid"], "/agenda")
                db.log(c, "pac", primeiro, f"Pediu pelo WhatsApp para remarcar a sessão de {dia}.")
                texto = (f"Certo, {primeiro}. {consultorio} vai falar com você para combinar outro horário. "
                         f"Se preferir, remarque no seu acesso: {_base(o[0])}/paciente")
            else:
                texto = f"Esse horário já mudou. Veja o que está marcado no seu acesso: {_base(o[0])}/paciente"
    responder(tel, texto)


def _sair(tel: str) -> None:
    chave = _chave(tel)
    slugs = [r[0] for r in central._q("SELECT DISTINCT slug FROM whatsapp_msgs WHERE chave = ?", chave)]
    for slug in slugs:
        arq = central.caminho(slug)
        if not arq:
            continue
        with db.usar(arq):
            for p in db.rows("SELECT id, nome, telefone FROM patients WHERE wa_autorizado_em IS NOT NULL"):
                if _chave(telefone(p["telefone"])) == chave:
                    with db.tx() as c:
                        autorizar(c, p["id"], False, "paciente")
                        db.log(c, "pac", logic.primeiro_nome(p["nome"]), "Pediu para não receber mais lembretes pelo WhatsApp.")
    responder(tel, "Pronto. Você não vai mais receber lembretes por este número. Para voltar, ligue os lembretes no seu acesso.")


def _texto(m: dict, tel: str) -> None:
    """Any other message: an alert for the psychologist (the newest consultório that wrote to this number), and one
    answer a day saying this number only sends reminders."""
    chave = _chave(tel)
    r = central._q("SELECT slug, outbox_id FROM whatsapp_msgs WHERE chave = ? ORDER BY criado_em DESC LIMIT 1", chave)
    if not r:
        return
    arq = central.caminho(r[0][0])
    if not arq:
        return
    corpo = ((m.get("text") or {}).get("body") or "").strip()[:500]
    with db.usar(arq):
        p = db.row("SELECT p.id, p.nome FROM outbox o JOIN patients p ON p.id = o.patient_id WHERE o.id = ?", r[0][1])
        if not p:
            return
        consultorio = _consultorio()
        with db.tx() as c:
            logic.alertar(c, "aviso", f"{logic.primeiro_nome(p['nome'])} respondeu no WhatsApp", corpo or "(mensagem sem texto)", p["id"], f"/pacientes/{p['id']}")
    hoje = db.now().date().isoformat()
    ja = central._q("SELECT respondido_em FROM whatsapp_contatos WHERE chave = ?", chave)
    if not ja or (ja[0][0] or "")[:10] != hoje:
        central._w("INSERT OR REPLACE INTO whatsapp_contatos (chave, respondido_em) VALUES (?, ?)", chave, iso(db.now(seconds=True)))
        responder(tel, f"Este número só envia lembretes. Sua mensagem foi repassada para {consultorio}. "
                       "Em emergência, ligue 188 (CVV) ou 192 (SAMU).")


def processar(dados: dict) -> None:
    for entrada in dados.get("entry") or []:
        for mudanca in entrada.get("changes") or []:
            v = mudanca.get("value") or {}
            for s in v.get("statuses") or []:
                _status(s)
            for m in v.get("messages") or []:
                tel = m.get("from") or ""
                if m.get("type") == "button":
                    _botao(m, tel)
                elif m.get("type") == "text" and ((m.get("text") or {}).get("body") or "").strip().upper() in SAIR:
                    _sair(tel)
                elif m.get("type") == "text":
                    _texto(m, tel)


@router.get("/whatsapp/webhook")
def verificar(request: Request):
    """Meta subscribing the webhook: it sends back the challenge when the verify token matches."""
    q = request.query_params
    esperado = _env("NAVID_WHATSAPP_VERIFICACAO")
    if q.get("hub.mode") == "subscribe" and esperado and hmac.compare_digest(q.get("hub.verify_token") or "", esperado):
        return PlainTextResponse(q.get("hub.challenge") or "")
    raise HTTPException(403, "Token de verificação inválido.")


@router.post("/whatsapp/webhook")
async def receber(request: Request):
    corpo = await request.body()
    segredo = _env("NAVID_WHATSAPP_SEGREDO")
    assinatura = request.headers.get("x-hub-signature-256") or ""
    if not segredo or not hmac.compare_digest(assinatura, "sha256=" + hmac.new(segredo.encode(), corpo, hashlib.sha256).hexdigest()):
        raise HTTPException(401, "Assinatura inválida.")
    try:
        dados = json.loads(corpo or b"{}")
    except ValueError:
        return {"ok": True}
    await asyncio.to_thread(processar, dados)  # answered quickly; Meta retries what isn't acknowledged
    return {"ok": True}


# ------------------------------------------------------------------ the screens
@router.get("/whatsapp")
def ver():
    """Configurações, Mensagens: whether the server can send, whether this consultório sends, and this month's count."""
    mes = db.now().strftime("%Y-%m")
    contagem = dict((r["wa_status"], r["n"]) for r in db.rows(
        "SELECT wa_status, COUNT(*) n FROM outbox WHERE wa_status != '' AND substr(quando, 1, 7) = ? GROUP BY wa_status", mes))
    pac = db.row("SELECT COUNT(*) total, SUM(CASE WHEN wa_autorizado_em IS NOT NULL AND (wa_saiu_em IS NULL OR wa_saiu_em < wa_autorizado_em) "
                 "THEN 1 ELSE 0 END) autorizados FROM patients WHERE status = 'ativo'") or {}
    return {"servidor": configurado(), "ligado": bool(db.value("SELECT whatsapp_auto FROM profile WHERE id = 1")),
            "mes": contagem, "pacientes": pac.get("total") or 0, "autorizados": pac.get("autorizados") or 0,
            "modelos": [{"nome": k, "quando": v["quando"], "previa": _previa(v), "botoes": v.get("botoes", [])} for k, v in MODELOS.items()]}


def _previa(m: dict) -> str:
    """The template as Marina would get it from this consultório."""
    valores = ["Marina", _consultorio(), *m["exemplo"][2:]]
    return re.sub(r"\{\{(\d)\}\}", lambda x: valores[int(x.group(1)) - 1], m["texto"])


@router.put("/whatsapp")
def mudar(body: dict = Body(...)):
    if body.get("ligado") and not configurado():
        raise HTTPException(409, "O WhatsApp automático ainda não foi configurado neste servidor. Fale com a equipe do Navid.")
    with db.tx() as c:
        c.execute("UPDATE profile SET whatsapp_auto = ? WHERE id = 1", (int(bool(body.get("ligado"))),))
        db.log(c, "psi", logic.psicologo(), "Ligou os lembretes automáticos no WhatsApp." if body.get("ligado") else "Desligou os lembretes automáticos no WhatsApp.")
    return ver()


@router.post("/patients/{pid}/whatsapp")
def autorizacao(pid: int, body: dict = Body(...)):
    """The patient (portal) or the psychologist (the patient agreed in person) turns the reminders on or off."""
    auth.own_patient(pid)
    p = db.row("SELECT id, nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    sim = bool(body.get("autorizado"))
    por = "paciente" if auth.paciente() is not None else "psicologo"
    with db.tx() as c:
        autorizar(c, pid, sim, por)
        if por == "paciente":
            db.log(c, "pac", logic.primeiro_nome(p["nome"]), "Ligou os lembretes pelo WhatsApp." if sim else "Desligou os lembretes pelo WhatsApp.")
        else:
            db.log(c, "psi", logic.psicologo(), (f"Registrou que {p['nome']} aceitou receber lembretes pelo WhatsApp." if sim
                                                 else f"Desligou os lembretes pelo WhatsApp de {p['nome']}."))
    return estado_paciente(db.row("SELECT * FROM patients WHERE id = ?", pid))


# ------------------------------------------------------------------ the team, from the terminal
def _cli() -> None:
    """uv run python -m app.whatsapp modelos       creates the templates in Meta (needs NAVID_WHATSAPP_WABA_ID)
    uv run python -m app.whatsapp registrar PIN   registers the number with its messages stored in Brazil"""
    if sys.argv[1:2] == ["modelos"]:
        for nome, m in MODELOS.items():
            comps = [{"type": "BODY", "text": m["texto"], "example": {"body_text": [m["exemplo"]]}}]
            if m.get("botoes"):
                comps.append({"type": "BUTTONS", "buttons": [{"type": "QUICK_REPLY", "text": b} for b in m["botoes"]]})
            st, r = _http("POST", f"{_env('NAVID_WHATSAPP_WABA_ID')}/message_templates",
                          {"name": nome, "language": IDIOMA, "category": "UTILITY", "components": comps})
            print(nome, "ok" if 200 <= st < 300 else f"erro {st}: {_erro(r)}", r.get("status", ""))
    elif sys.argv[1:2] == ["registrar"] and len(sys.argv) == 3:
        numero = _env("NAVID_WHATSAPP_NUMERO_ID")
        st, r = _http("POST", f"{numero}/register", {"messaging_product": "whatsapp", "pin": sys.argv[2]})
        print("registrado" if 200 <= st < 300 else f"erro {st}: {_erro(r)}")
        # since v21 the storage region is its own setting, no longer part of the registration
        st, r = _http("POST", f"{numero}/settings",
                      {"storage_configuration": {"status": "ENABLED", "data_localization_region": "BR"}})
        print("mensagens guardadas no Brasil" if 200 <= st < 300 else f"armazenamento no Brasil: erro {st}: {_erro(r)}")
    else:
        print(_cli.__doc__)


if __name__ == "__main__":
    _cli()
