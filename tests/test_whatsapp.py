"""The automatic WhatsApp reminders through Meta's official API: only to patients who agreed, only the approved
templates, and the answers coming back by the signed webhook. Nothing here goes to the network."""
import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from app import central, db, logic, main, whatsapp

SENHA = "senha-do-zap-1"
SEGREDO = "segredo-do-app"


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:
        yield c


@pytest.fixture
def meta(monkeypatch, app_):
    """Server configured, and every call to the Graph API caught here: [(method, path, body)]."""
    monkeypatch.setenv("NAVID_WHATSAPP_TOKEN", "token-de-teste")
    monkeypatch.setenv("NAVID_WHATSAPP_NUMERO_ID", "1065")
    monkeypatch.setenv("NAVID_WHATSAPP_SEGREDO", SEGREDO)
    monkeypatch.setenv("NAVID_WHATSAPP_VERIFICACAO", "verifica-123")
    chamadas: list[tuple[str, str, dict]] = []

    def falso(metodo, caminho, corpo=None):
        chamadas.append((metodo, caminho, corpo))
        if corpo and corpo.get("type") == "template":
            return 200, {"messages": [{"id": f"wamid.{len(chamadas)}"}]}
        return 200, {}
    monkeypatch.setattr(whatsapp, "_http", falso)
    return chamadas


def _consultorio(email: str) -> tuple[TestClient, str, int, int]:
    """A consultório with WhatsApp on, a patient (with phone) and a session tomorrow at 10h."""
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Zé Lima", "email": email, "senha": SENHA, "abordagens": ["tcc"],
                                                    "nome_consultorio": "Espaço Zé Lima"})
    assert r.status_code == 200, r.text
    slug = r.json()["slug"]
    assert c.put("/api/whatsapp", json={"ligado": True}).json()["ligado"] is True
    pid = c.post("/api/patients", json={"nome": "Carla Souza", "telefone": "(11) 98765-4321", "demanda": "Ansiedade"}).json()["id"]
    r = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T10:00"})
    assert r.status_code == 200, r.text
    return c, slug, pid, r.json()["ids"][0]


def _minuto(slug: str) -> int:
    with db.usar(central.caminho(slug)):
        logic.run_automations()
        return whatsapp.enviar_fila(slug)


def _webhook(c: TestClient, dados: dict, segredo: str = SEGREDO):
    corpo = json.dumps(dados).encode()
    sig = "sha256=" + hmac.new(segredo.encode(), corpo, hashlib.sha256).hexdigest()
    return c.post("/api/whatsapp/webhook", content=corpo, headers={"content-type": "application/json", "x-hub-signature-256": sig})


def _valor(**v) -> dict:
    return {"object": "whatsapp_business_account", "entry": [{"id": "waba", "changes": [{"field": "messages", "value": {"messaging_product": "whatsapp", **v}}]}]}


def test_so_vai_para_quem_aceitou(meta):
    c, slug, pid, aid = _consultorio("zap-aceite@exemplo.com.br")
    assert _minuto(slug) == 0 and meta == []  # no agreement yet: nothing goes out
    with db.usar(central.caminho(slug)):
        assert {r["wa_status"] for r in db.rows("SELECT wa_status FROM outbox WHERE dados LIKE '%modelo%'")} == {"sem_autorizacao"}
    # the psychologist records that the patient agreed
    assert c.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True}).json()["autorizado"] is True
    assert c.get(f"/api/patients/{pid}").json()["whatsapp"]["por"] == "psicologo"
    with db.usar(central.caminho(slug)), db.tx() as cx:  # the reminder of tomorrow again, now with the agreement
        cx.execute("DELETE FROM meta WHERE chave LIKE 'once:%' OR chave LIKE 'lembrete%'")
        cx.execute("DELETE FROM outbox")
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto do consultório", "lembrete", dados={"modelo": "navid_lembrete_24h", "aid": aid})
    assert _minuto(slug) >= 1
    envio = next(b for _, _, b in meta if b and b.get("type") == "template" and b["template"]["name"] == "navid_lembrete_24h")
    assert envio["to"] == "5511987654321"
    corpo = envio["template"]["components"][0]["parameters"]
    assert [p["text"] for p in corpo] == ["Carla", "Espaço Zé Lima", "amanhã às 10h"]
    assert [b["parameters"][0]["payload"] for b in envio["template"]["components"][1:]] == ["confirmar", "remarcar"]
    assert "terapia" not in json.dumps(envio).lower()  # no clinical word on the lock screen
    # the hour before: the link opens that session's room, in that clinic
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_1h", "aid": aid})
    _minuto(slug)
    uma = next(b for _, _, b in meta if b and b.get("type") == "template" and b["template"]["name"] == "navid_lembrete_1h")
    # Carla has no account yet: the link is her open invite (the portal would only show a login she can't pass)
    assert f"/c/{slug}/convite/" in uma["template"]["components"][0]["parameters"][3]["text"]
    with db.usar(central.caminho(slug)), db.tx() as cx:  # with the account made, the session's own room
        cx.execute("INSERT INTO users (email, nome, senha, papel, patient_id, criado_em) VALUES ('carla@exemplo.com.br', 'Carla', 'x', 'pac', ?, '2026-10-01')", (pid,))
        cx.execute("DELETE FROM automation_runs WHERE chave LIKE 'lembrete1h:%'")
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_1h", "aid": aid})
    _minuto(slug)
    uma = [b for _, _, b in meta if b and b.get("type") == "template" and b["template"]["name"] == "navid_lembrete_1h"][-1]
    assert uma["template"]["components"][0]["parameters"][3]["text"].endswith(f"/paciente/sessao/{aid}?c={slug}")
    with db.usar(central.caminho(slug)):
        o = db.row("SELECT wa_status, wa_id FROM outbox WHERE dados LIKE '%navid_lembrete_24h%'")
    assert o["wa_status"] == "enviado" and central._q("SELECT slug FROM whatsapp_msgs WHERE wamid = ?", o["wa_id"])[0][0] == slug
    assert c.get("/api/outbox").json()[0]["wa_status"] in ("enviado", "sem_autorizacao", "vencido")


def test_webhook_assinado_status_e_botoes(meta, app_):
    c, slug, pid, aid = _consultorio("zap-webhook@exemplo.com.br")
    c.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True})
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_24h", "aid": aid})
    _minuto(slug)
    with db.usar(central.caminho(slug)):
        wamid = db.value("SELECT wa_id FROM outbox WHERE dados LIKE '%navid_lembrete_24h%' AND wa_id IS NOT NULL")
    # Meta subscribing, a forged call and a real one
    assert app_.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "verifica-123", "hub.challenge": "42"}).text == "42"
    assert app_.get("/api/whatsapp/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "outro", "hub.challenge": "42"}).status_code == 403
    assert _webhook(app_, _valor(statuses=[{"id": wamid, "status": "read"}]), segredo="falso").status_code == 401
    assert _webhook(app_, _valor(statuses=[{"id": wamid, "status": "read"}])).status_code == 200
    assert _webhook(app_, _valor(statuses=[{"id": wamid, "status": "delivered"}])).status_code == 200  # late: never undoes "read"
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT wa_status FROM outbox WHERE wa_id = ?", wamid) == "lido"
    # "Confirmar" confirms the session and answers in the open window
    n = len(meta)
    msg = {"from": "5511987654321", "id": "wamid.in1", "type": "button", "context": {"id": wamid}, "button": {"payload": "confirmar", "text": "Confirmar"}}
    assert _webhook(app_, _valor(messages=[msg])).status_code == 200
    with db.usar(central.caminho(slug)):
        assert db.row("SELECT status, confirmada_por FROM appointments WHERE id = ?", aid) == {"status": "confirmada", "confirmada_por": "pac"}
        assert db.value("SELECT confirmada_em FROM appointments WHERE id = ?", aid)
    assert meta[n][2]["type"] == "text" and meta[n][2]["text"]["body"].startswith("Confirmado, Carla.")
    # "Preciso remarcar" becomes an alert for the psychologist
    msg = {**msg, "id": "wamid.in2", "button": {"payload": "remarcar", "text": "Preciso remarcar"}}
    _webhook(app_, _valor(messages=[msg]))
    assert any("pediu para remarcar" in a["titulo"] for a in c.get("/api/alerts").json())


def test_sair_desliga_e_texto_vira_aviso(meta, app_):
    c, slug, pid, aid = _consultorio("zap-sair@exemplo.com.br")
    c.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True})
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_24h", "aid": aid})
    _minuto(slug)
    # an answer from the number without its ninth digit still finds the patient
    _webhook(app_, _valor(messages=[{"from": "551187654321", "id": "wamid.t1", "type": "text", "text": {"body": "Oi, posso levar meu filho?"}}]))
    assert any("respondeu no WhatsApp" in a["titulo"] and "filho" in a["texto"] for a in c.get("/api/alerts").json())
    _webhook(app_, _valor(messages=[{"from": "5511987654321", "id": "wamid.t2", "type": "text", "text": {"body": " sair "}}]))
    assert c.get(f"/api/patients/{pid}").json()["whatsapp"]["autorizado"] is False
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_1h", "aid": aid})
    n = len([b for _, _, b in meta if b and b.get("type") == "template"])
    _minuto(slug)
    assert len([b for _, _, b in meta if b and b.get("type") == "template"]) == n  # no template after SAIR


def test_sessao_desmarcada_nao_recebe_lembrete_e_paciente_controla_o_seu(meta):
    c, slug, pid, aid = _consultorio("zap-vencido@exemplo.com.br")
    c.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True})
    with db.usar(central.caminho(slug)), db.tx() as cx:
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_24h", "aid": aid})
        cx.execute("UPDATE appointments SET status = 'cancelada' WHERE id = ?", (aid,))
    _minuto(slug)
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT wa_status FROM outbox WHERE dados LIKE '%navid_lembrete_24h%'") == "vencido"
    # the patient's own switch, through the invite and the portal
    outro = c.post("/api/patients", json={"nome": "Davi Rocha", "telefone": "11912345678", "demanda": "Luto"}).json()["id"]
    tok = c.post(f"/api/patients/{outro}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "davi-zap@exemplo.com.br", "senha": SENHA, "whatsapp": True}).status_code == 200
    assert pac.get(f"/api/patients/{outro}").json()["whatsapp"] == {**pac.get(f"/api/patients/{outro}").json()["whatsapp"], "autorizado": True, "por": "convite"}
    assert pac.post(f"/api/patients/{outro}/whatsapp", json={"autorizado": False}).json()["autorizado"] is False
    assert pac.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True}).status_code == 403  # someone else's


def test_desligado_sem_servidor(monkeypatch, app_):
    monkeypatch.delenv("NAVID_WHATSAPP_TOKEN", raising=False)
    c = TestClient(main.app)
    c.post("/api/auth/criar-consultorio", json={"nome": "Sem Zap", "email": "zap-off@exemplo.com.br", "senha": SENHA})
    assert c.get("/api/whatsapp").json()["servidor"] is False
    assert c.put("/api/whatsapp", json={"ligado": True}).status_code == 409
    assert whatsapp.telefone("11987654321") == "5511987654321" and whatsapp.telefone("+351 912 345 678") == "351912345678"
    assert whatsapp.telefone("1234") is None and whatsapp._chave("5511987654321") == whatsapp._chave("551187654321")


def test_pendencias_nao_pedem_o_que_o_whatsapp_ja_mandou(meta):
    c, slug, pid, aid = _consultorio("zap-pendencias@exemplo.com.br")
    c.post(f"/api/patients/{pid}/whatsapp", json={"autorizado": True})
    with db.usar(central.caminho(slug)), db.tx() as cx:
        cx.execute("UPDATE profile SET confirmar_quando = 'vespera' WHERE id = 1")  # tomorrow's session is confirmed today
        logic.enviar(cx, pid, "WhatsApp", "Lembrete", "texto", "lembrete", dados={"modelo": "navid_lembrete_24h", "aid": aid})
    _minuto(slug)  # the reminder and the "horário marcado" both go by Navid's number
    itens = [i for g in c.get("/api/pendencias", params={"todos": True}).json()["grupos"] for i in g["itens"]]
    sessao = next(i for i in itens if i["chave"] == f"sessao:{aid}")
    assert "Lembrete enviado pelo WhatsApp do Navid" in sessao["texto"]
    with db.usar(central.caminho(slug)):
        marcada = db.value("SELECT id FROM outbox WHERE origem = 'agenda' AND wa_status = 'enviado'")
    assert marcada and not any(i["chave"] == f"mensagem:{marcada}" for i in itens)  # nothing to send by hand again
