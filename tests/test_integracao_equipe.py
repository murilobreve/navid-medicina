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


def test_horario_livre_vai_para_quem_pode_e_sai_com_quem_deixa_a_lista():
    c, slug = _psi("espera-integracao@exemplo.com.br", "Marta Leme")
    pa = c.post("/api/patients", json={"nome": "Ana Quarta", "telefone": "11987654321"}).json()["id"]
    pb = c.post("/api/patients", json={"nome": "Bento Quinta", "telefone": "11987654322"}).json()["id"]
    pc = c.post("/api/patients", json={"nome": "Cris Junto", "telefone": "11987654323"}).json()["id"]
    c.post("/api/waitlist", json={"nome": "Bia Noite", "telefone": "11955550001", "preferencia": "à noite"})
    lista = c.post("/api/waitlist", json={"nome": "Caio Manhã", "telefone": "11955550002", "preferencia": "quarta ou quinta de manhã"}).json()
    caio = next(w["id"] for w in lista if w["nome"] == "Caio Manhã")
    a = c.post("/api/appointments", json={"patient_id": pa, "inicio": "2026-10-07T10:00", "repetir": 1}).json()["ids"][0]
    assert c.patch(f"/api/appointments/{a}", json={"status": "cancelada"}).status_code == 200
    ofertas = _ler(slug, "SELECT para, dados FROM outbox WHERE origem = 'espera'")
    assert [o["para"] for o in ofertas] == ["Caio Manhã"]  # Bia came first, but only in the evening
    # a time someone else still holds is offered to nobody
    b = c.post("/api/appointments", json={"patient_id": pb, "inicio": "2026-10-08T10:00", "repetir": 1}).json()["ids"][0]
    _sql(slug, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-08T10:30', 50, 'agendada')", pc)  # an old overlap
    assert c.patch(f"/api/appointments/{b}", json={"status": "cancelada"}).status_code == 200
    assert not _ler(slug, "SELECT 1 FROM alerts WHERE titulo LIKE 'Outro horário livre%'")
    assert len(_ler(slug, "SELECT 1 FROM outbox WHERE origem = 'espera'")) == 1
    # Caio taken off the list: the offer waiting to be sent goes, and so does its alert
    assert c.delete(f"/api/waitlist/{caio}").status_code == 200
    assert not _ler(slug, "SELECT 1 FROM outbox WHERE origem = 'espera'")
    assert not _ler(slug, "SELECT 1 FROM alerts WHERE link LIKE ? AND resolvido_em IS NULL", f"/pacientes?aba=espera&w={caio}&%")


def test_toda_mudanca_da_equipe_fica_no_historico():
    c, slug = _psi("historico-integracao@exemplo.com.br", "Sara Nunes")
    pid = c.post("/api/patients", json={"nome": "Téo Campos", "telefone": "11987654321"}).json()["id"]
    cid = _sql(slug, "INSERT INTO charges (patient_id, valor, vencimento, descricao) VALUES (?, 200, '2026-10-01', 'Sessão de 01/10')", pid)
    w = c.post("/api/waitlist", json={"nome": "Lu Espera", "telefone": "11955550003"}).json()[0]["id"]
    _, token = _convidar(c, slug, "rui.fin@exemplo.com.br", "outro", permissoes=["financeiro_cobrar", "espera"])
    m = _entrar_membro(slug, token, "rui.fin@exemplo.com.br")
    # the route says what changed, from what to what
    assert m.patch(f"/api/charges/{cid}", json={"valor": 150}).status_code == 200
    hist = [h["texto"] for h in _ler(slug, "SELECT texto FROM historico WHERE papel = 'equipe' ORDER BY id")]
    assert "Mudou na cobrança de Téo Campos (Sessão de 01/10) o valor de R$ 200 para R$ 150." in hist
    # a route that writes nothing of its own still leaves where, who and when
    antes = len(hist)
    assert m.post(f"/api/waitlist/{w}/contatado", json={}).status_code == 200
    hist = _ler(slug, "SELECT nome, texto FROM historico WHERE papel = 'equipe' ORDER BY id")
    assert len(hist) == antes + 1 and hist[-1]["texto"] == "Mexeu na lista de espera." and hist[-1]["nome"] == "Lia Recepção"
    # one's own day list is not a change of the clinic; a refused change is not in it either
    assert m.patch(f"/api/charges/{cid}", json={"valor": -1}).status_code == 422
    assert len(_ler(slug, "SELECT 1 FROM historico WHERE papel = 'equipe'")) == antes + 1
