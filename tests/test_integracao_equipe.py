"""How the clinic's settings and its team meet the rest: a new Pix key reaching the charges still waiting, a member's
change named in the history and told to the psychologist, the waiting list's offers and the in-person sessions."""
import json

from fastapi.testclient import TestClient

from app import central, db, main
from tests.test_equipe import SENHA, _convidar, _entrar_membro


def _psi(email: str, nome: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    assert c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA}).status_code == 200
    return c, c.get("/api/auth/estado").json()["user"]["slug"]


def _sql(slug: str, q: str, *args):
    with db.usar(central.caminho(slug)), db.tx() as t:
        return t.execute(q, args).lastrowid


def _ler(slug: str, q: str, *args):
    with db.usar(central.caminho(slug)):
        return db.rows(q, *args)


def test_chave_pix_nova_chega_nas_cobrancas_que_esperam_e_a_psicologa_sabe():
    c, slug = _psi("pix-integracao@exemplo.com.br", "Renata Pires")
    assert c.put("/api/profile", json={"chave_pix": "renata@exemplo.com.br"}).status_code == 200
    pid = c.post("/api/patients", json={"nome": "Otávio Lima", "telefone": "11987654321"}).json()["id"]
    cid = _sql(slug, "INSERT INTO charges (patient_id, valor, vencimento, descricao) VALUES (?, 180, '2026-09-30', 'Sessão de 30/09')", pid)
    texto = "Oi, Otávio! Pix de R$ 180 para a chave renata@exemplo.com.br. Obrigada."
    dados = json.dumps({"modelo": "navid_pagamento", "charge_id": cid})
    espera = _sql(slug, "INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Pagamento', ?, 'cobranca', '2026-10-05T10:00', ?)",
                  pid, texto, dados)
    saiu = _sql(slug, "INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados, enviada_em) VALUES (?, 'WhatsApp', 'Pagamento', ?, 'cobranca', '2026-10-01T10:00', ?, '2026-10-01T10:00')",
                pid, texto, dados)
    # a member with the settings switch changes the key
    _, token = _convidar(c, slug, "lia.pix@exemplo.com.br", "outro", permissoes=["configuracoes"])
    m = _entrar_membro(slug, token, "lia.pix@exemplo.com.br")
    assert m.put("/api/profile", json={"chave_pix": "11987654321"}).status_code == 200
    textos = {o["id"]: o["texto"] for o in _ler(slug, "SELECT id, texto FROM outbox WHERE id IN (?, ?)", espera, saiu)}
    assert "para a chave 11987654321." in textos[espera] and "renata@" not in textos[espera]
    assert textos[saiu] == texto  # what already went out stays as it went
    alerta = _ler(slug, "SELECT * FROM alerts WHERE titulo = 'A chave Pix mudou'")
    assert len(alerta) == 1 and "Lia Recepção" in alerta[0]["texto"] and alerta[0]["link"] == "/configuracoes?aba=pagamentos"
    hist = [h["texto"] for h in _ler(slug, "SELECT texto FROM activity WHERE tipo = 'equipe' ORDER BY id")]
    assert any("a chave Pix" in h for h in hist), hist
    # the psychologist removing the key: the message asks how to pay, never names a key that no longer receives
    assert c.put("/api/profile", json={"chave_pix": ""}).status_code == 200
    novo = _ler(slug, "SELECT texto FROM outbox WHERE id = ?", espera)[0]["texto"]
    assert "Me avise como prefere pagar." in novo and "chave" not in novo
    assert len(_ler(slug, "SELECT * FROM alerts WHERE titulo = 'A chave Pix mudou'")) == 1  # her own change: no alert


def test_presencial_leva_o_endereco_e_nunca_uma_sala():
    from app import logic
    c, slug = _psi("presencial-integracao@exemplo.com.br", "Helena Duarte")
    _sql(slug, "UPDATE profile SET modalidade = 'presencial', end_logradouro = 'Rua das Flores, 120', end_bairro = 'Centro', "
               "cidade = 'Campinas', end_uf = 'SP', end_cep = '13010000'")
    pid = c.post("/api/patients", json={"nome": "Diego Rocha", "telefone": "11987654321"}).json()["id"]
    conv = c.post(f"/api/patients/{pid}/convite", json={}).json()
    assert "por vídeo" not in conv["mensagem"] and "ficam os nossos horários" in conv["mensagem"]
    aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T13:40", "forcar": True}).json()["ids"][0]
    marcada = _ler(slug, "SELECT texto FROM outbox WHERE patient_id = ? AND origem = 'agenda'", pid)[0]["texto"]
    assert "Endereço: Rua das Flores, 120, Centro, Campinas/SP, CEP 13010-000" in marcada
    assert "/paciente/sessao/" not in marcada and "/convite/" not in marcada
    # an hour before, no "toque aqui para entrar": the reminder of the day before was the one
    _sql(slug, "DELETE FROM automation_runs WHERE chave LIKE 'lembrete%'")
    with db.usar(central.caminho(slug)):
        logic.run_automations()
        assert db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"lembrete1h:{aid}")
        assert not db.rows("SELECT 1 FROM outbox WHERE patient_id = ? AND origem = 'lembrete'", pid)
    # the patient's space shows the address; the room only where the consultório also sees people by video
    with db.usar(central.caminho(slug)):
        from app.main import _onde
        assert _onde(pid) == {"endereco": "Rua das Flores, 120, Centro, Campinas/SP, CEP 13010-000", "video": False}
        _sql(slug, "UPDATE profile SET modalidade = 'ambos'")
        _sql(slug, "UPDATE patients SET modalidade = 'presencial' WHERE id = ?", pid)
        assert _onde(pid)["video"] is True
        _sql(slug, "UPDATE patients SET modalidade = 'online' WHERE id = ?", pid)
        assert _onde(pid) is None and "/convite/" in logic.com_link_da_sessao("Oi.", pid, aid)  # online again: the way in (an account first)
