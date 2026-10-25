"""What the QA before the pilot found in the journeys: a charge never claims to have gone when nothing went out,
Pendências stops offering messages that no longer hold, and a cancellation reaches the other side."""
from fastapi.testclient import TestClient

from app import central, db, logic, main

SENHA = "senha-lancamento-1"


def _consultorio(email: str):
    c = TestClient(main.app)
    assert c.post("/api/auth/criar-consultorio", json={"nome": "Nina Prado", "email": email, "senha": SENHA}).status_code == 200
    slug = c.get("/api/auth/estado").json()["user"]["slug"]
    pid = c.post("/api/patients", json={"nome": "Ivo Lemos", "telefone": "11987650003"}).json()["id"]
    return c, slug, pid


def _pendencias(c) -> list[dict]:
    return [i for g in c.get("/api/pendencias", params={"todos": True}).json()["grupos"] for i in g["itens"]]


def test_cobrar_sem_whatsapp_automatico_abre_o_do_psicologo(monkeypatch):
    monkeypatch.delenv("NAVID_WHATSAPP_TOKEN", raising=False)
    with TestClient(main.app):
        c, slug, pid = _consultorio("nina.cobra@exemplo.com.br")
        aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-09-28T10:00"}).json()["ids"][0]
        with db.usar(central.caminho(slug)):
            cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
        r = c.post(f"/api/charges/{cid}/cobrar", json={"manual": True, "sem_pix": True}).json()  # no Pix key here: a plain reminder
        assert r["cobranca"]["automatico"] is False and r["cobranca"]["telefone"] == "11987650003"
        assert r["cobranca"]["texto"].startswith("Oi, Ivo.")  # the text the psychologist's WhatsApp opens with
        with db.usar(central.caminho(slug)):
            assert db.value("SELECT enviada_em FROM outbox WHERE origem = 'cobranca' AND patient_id = ?", pid)  # not asked again
        linha = next(i for i in _pendencias(c) if i["chave"] == f"cobranca:p{pid}")
        assert linha["feita"] is True and "Cobrança enviada hoje" in linha["texto"]


def test_lembrete_automatico_de_cobranca_ainda_nao_enviado_nao_conta(monkeypatch):
    monkeypatch.delenv("NAVID_WHATSAPP_TOKEN", raising=False)
    with TestClient(main.app):
        c, slug, pid = _consultorio("nina.auto@exemplo.com.br")
        c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-09-21T10:00"})
        with db.usar(central.caminho(slug)):
            logic.run_automations()  # 3 days late: the automation writes the charge message
            assert db.value("SELECT COUNT(*) FROM outbox WHERE origem = 'cobranca' AND patient_id = ?", pid) == 1
        itens = _pendencias(c)
        linha = next(i for i in itens if i["chave"] == f"cobranca:p{pid}")
        assert linha["feita"] is False and "falta enviar" in linha["texto"]
        # no Pix key here: the plain reminder, which the charge accepts
        assert linha["acao"]["tipo"] == "whatsapp" and linha["acao"]["corpo"] == {"manual": True, "sem_pix": True}
        assert any(i["chave"].startswith("mensagem:") and "Ivo" in i["titulo"] for i in itens)


def test_pendencias_nao_oferecem_mensagem_que_nao_vale_mais(monkeypatch):
    monkeypatch.delenv("NAVID_WHATSAPP_TOKEN", raising=False)
    with TestClient(main.app):
        c, slug, pid = _consultorio("nina.velha@exemplo.com.br")
        aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-08T10:00"}).json()["ids"][0]
        with db.usar(central.caminho(slug)):
            marcada = db.value("SELECT id FROM outbox WHERE origem = 'agenda' AND patient_id = ?", pid)
        assert any(i["chave"] == f"mensagem:{marcada}" for i in _pendencias(c))
        c.patch(f"/api/appointments/{aid}", json={"status": "cancelada"})
        itens = _pendencias(c)
        assert not any(i["chave"] == f"mensagem:{marcada}" for i in itens)  # "ficou marcada" for a session called off
        # the psychologist called it off: the patient's message is there to send instead
        with db.usar(central.caminho(slug)):
            aviso = db.row("SELECT id, texto FROM outbox WHERE assunto = 'Sessão desmarcada' AND patient_id = ?", pid)
        assert aviso and "foi desmarcada" in aviso["texto"] and any(i["chave"] == f"mensagem:{aviso['id']}" for i in itens)


def test_paciente_que_desmarca_avisa_o_psicologo():
    with TestClient(main.app):
        c, slug, pid = _consultorio("nina.aviso@exemplo.com.br")
        aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-09T10:00"}).json()["ids"][0]
        tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
        pac = TestClient(main.app)
        assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "ivo.lemos@exemplo.com.br", "senha": SENHA}).status_code == 200
        assert pac.patch(f"/api/appointments/{aid}", json={"status": "cancelada"}).status_code == 200
        assert any("Ivo desmarcou a sessão" == a["titulo"] for a in c.get("/api/alerts").json())


def test_configuracoes_recusam_chave_pix_crp_e_email_que_nao_servem():
    """What goes on documents and into the patients' Pix code is checked when saved."""
    with TestClient(main.app):
        c, _, _ = _consultorio("nina.perfil@exemplo.com.br")
        for campo, ruim in (("chave_pix", "???"), ("chave_pix", "12345"), ("crp", "abc"), ("email", "nina@")):
            assert c.put("/api/profile", json={campo: ruim}).status_code == 422, (campo, ruim)
        for chave in ("529.982.247-25", "(11) 98765-4321", "+55 11 98765-4321", "12.345.678/0001-95", "nina@exemplo.com.br",
                      "123e4567-e89b-12d3-a456-426614174000"):
            assert c.put("/api/profile", json={"chave_pix": chave}).status_code == 200, chave
        assert c.put("/api/profile", json={"crp": "06/123456", "email": "Nina@Exemplo.com.br"}).status_code == 200
        perfil = c.get("/api/profile").json()
        assert perfil["crp"] == "06/123456" and perfil["email"] == "nina@exemplo.com.br"
