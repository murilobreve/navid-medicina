"""Second QA round of the messages and the automations: a first name past a title, the hour as the screens write it,
the charge that says how much and since when (and never a "Pix" with nowhere to pay), what is kept saying the date
instead of "amanhã", a task or questionnaire to someone without the app that doesn't say "está no seu acesso", the
questionnaire's deadline, the team's invite without the psychologist's name twice, and the minute's automations that
open no write transaction when nothing is due. The clock is Monday, 2026-10-05, 13:00 (tests/conftest.py)."""
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import central, db, logic, main

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Dra. Helena Duarte", "crp": "06/445566", "email": "qa2-mensagens@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert r.status_code == 200, r.text
        SLUG["s"] = r.json()["slug"]
        yield c


def paciente(api, nome: str) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def ultima(pid: int, origem: str) -> dict:
    with consultorio():
        return db.row("SELECT * FROM outbox WHERE patient_id = ? AND origem = ? ORDER BY id DESC LIMIT 1", pid, origem)


def test_primeiro_nome_depois_do_titulo():
    assert logic.primeiro_nome("Dra. Helena Duarte") == "Helena"
    assert logic.primeiro_nome("dr Paulo Lima") == "Paulo" and logic.primeiro_nome("Psic. Ana Reis") == "Ana"
    assert logic.primeiro_nome("Draciana Souza") == "Draciana" and logic.primeiro_nome("Dra.") == "Dra."
    assert logic.primeiro_nome("  Bia   Lima ") == "Bia" and logic.primeiro_nome("") == ""


def test_hora_como_as_telas_escrevem():
    ref = datetime(2026, 10, 5, 13, 0)
    assert logic.quando_txt("2026-10-05T19:00", ref) == "hoje às 19h"
    assert logic.quando_txt("2026-10-06T09:30", ref) == "amanhã às 9h30"
    assert logic.quando_txt("2026-10-08T14:05", ref) == "quinta, 08/10 às 14h05"
    assert logic.dia_hora("2026-10-06T09:30") == "terça, 06/10 às 9h30"  # what is kept: a fixed date, the hour as the screens say it


def test_cobranca_diz_o_valor_e_o_vencimento_e_sem_chave_pede_como_pagar(api):
    pid = paciente(api, "Bruna Teles")
    with consultorio(), db.tx() as c:
        cid = c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento) VALUES (?, 'Sessão de 24/09', 180, '2026-09-24')", (pid,)).lastrowid
    api.put("/api/profile", json={"chave_pix": "helena@exemplo.com.br"})
    with consultorio():
        logic.run_automations()
    assert ultima(pid, "cobranca")["texto"] == ("Oi, Bruna. O pagamento de R$ 180 (sessão de 24/09) venceu em 24/09 e ainda está em aberto. "
                                               "Pix de R$ 180 para a chave helena@exemplo.com.br. Se já pagou, pode ignorar esta mensagem.")
    api.put("/api/profile", json={"chave_pix": ""})
    r = api.post(f"/api/charges/{cid}/cobrar", json={"sem_pix": True})
    assert r.status_code == 200
    assert "Me avise como prefere pagar." in r.json()["cobranca"]["texto"] and "Pix" not in r.json()["cobranca"]["texto"]
    assert logic.pix_texto(180) == "Me avise como prefere pagar."
    # the receipt: a session's description inside the sentence, anything else as typed
    with consultorio(), db.tx() as c:
        c.execute("UPDATE charges SET pago_em = '2026-10-01T10:00', descricao = 'Pacote de 4 sessões' WHERE id = ?", (cid,))
    api.post(f"/api/charges/{cid}/recibo", json={})
    assert "referente a Pacote de 4 sessões." in ultima(pid, "recibo")["texto"]


def test_o_que_fica_guardado_diz_a_data(api):
    pid = paciente(api, "Caio Lemos")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T10:00"}).json()["ids"][0]
    # with no account yet, the way in goes with it: the link to create the account (never "the link comes later")
    primeira = ultima(pid, "agenda")["texto"]
    assert primeira.startswith("Oi, Caio. Sua sessão com Dra. Helena Duarte ficou para terça, 06/10 às 10h.\nPara entrar nas sessões, crie antes o seu acesso")
    convite = primeira.rsplit("\n", 1)[1]
    assert "/convite/" in convite
    api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-07T15:00", "forcar": True})
    # the first message was never sent: it goes away, and the patient gets one "marcada" with the new time
    with consultorio():
        agenda = [r["texto"] for r in db.rows("SELECT texto FROM outbox WHERE patient_id = ? AND origem = 'agenda'", pid)]
    assert agenda == ["Oi, Caio. Sua sessão com Dra. Helena Duarte ficou para quarta, 07/10 às 15h.\n"
                      f"Para entrar nas sessões, crie antes o seu acesso por este link (vale 7 dias):\n{convite}"]  # the same link
    with consultorio():
        textos = [r["texto"] for r in db.rows("SELECT texto FROM activity ORDER BY id DESC LIMIT 3")]
    assert any("de terça, 06/10 às 10h para quarta, 07/10 às 15h" in t for t in textos) and not any("amanhã" in t for t in textos)
    # once sent, a new time is a "remarcada"
    api.post(f"/api/outbox/{ultima(pid, 'agenda')['id']}/enviada", json={})
    api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-08T15:00", "forcar": True})
    assert ultima(pid, "agenda")["texto"].startswith("Oi, Caio. Sua sessão foi remarcada para quinta, 08/10 às 15h.\nPara entrar nas sessões")


def test_tarefa_e_questionario_para_quem_nao_tem_o_app(api):
    pid = paciente(api, "Davi Rocha")
    assert api.post("/api/tasks", json={"patient_id": pid, "titulo": "Registro de pensamentos"}).status_code == 200
    assert ultima(pid, "tarefa")["texto"] == ("Oi, Davi. Dra. Helena Duarte enviou uma tarefa: Registro de pensamentos. "
                                             "Ela aparece no app quando você criar o seu acesso pelo convite.")
    # with the deadline in the same request, like a task's
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": "GAD-7", "prazo": "2026-10-01"}).status_code == 422
    r = api.post(f"/api/patients/{pid}/questionarios", json={"chave": "GAD-7", "prazo": "2026-10-12"})
    assert r.status_code == 200
    with consultorio():
        assert db.value("SELECT prazo FROM tasks WHERE id = ?", r.json()["id"]) == "2026-10-12"
    assert "aparece no app quando você criar o seu acesso" in ultima(pid, "questionario")["texto"]
    # with the app: the usual text
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "davi.qa2@exemplo.com.br", "senha": "davi-123456"}).status_code == 200
    api.post("/api/tasks", json={"patient_id": pid, "titulo": "Diário de sono"})
    assert ultima(pid, "tarefa")["texto"].endswith("Ela está no seu acesso.")


def test_convite_da_equipe_sem_repetir_quem_convidou(api):
    r = api.post("/api/colaboradores", json={"nome": "Lia Recepção", "email": "lia.qa2@exemplo.com.br", "funcao": "recepcionista"}).json()
    assert r["mensagem"].startswith("Oi, Lia. Dra. Helena Duarte chamou você para a equipe da clínica no Navid, como recepcionista.")
    api.put("/api/profile", json={"nome_consultorio": "Clínica Duarte"})
    r = api.post(f"/api/colaboradores/{r['id']}/convite", json={}).json()
    assert "chamou você para a equipe de Clínica Duarte no Navid" in r["mensagem"]
    api.put("/api/profile", json={"nome_consultorio": ""})


def test_automacoes_sem_nada_a_fazer_nao_abrem_transacao(api, monkeypatch):
    with consultorio():
        logic.run_automations()   # today's look at the whole history (trajectory, Receita Saúde) is done
        aberturas = []
        tx = db.tx

        def contar():
            aberturas.append(1)
            return tx()
        monkeypatch.setattr(db, "tx", contar)
        assert logic.run_automations() == 0
        assert aberturas == []
        # something due (a session within 24 hours): the transaction opens, and the reminder goes once
        monkeypatch.setattr(db, "tx", tx)
    pid = paciente(api, "Elisa Prado")
    with consultorio(), db.tx() as c:
        aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-06T09:00', 50, 'agendada')", (pid,)).lastrowid
    with consultorio():
        assert logic.run_automations() >= 1
        assert logic.run_automations() == 0
        assert db.value("SELECT COUNT(*) FROM outbox WHERE origem = 'lembrete' AND json_extract(dados, '$.aid') = ?", aid) == 1


def test_mensagens_a_mao_levam_o_caminho_da_sala(api):
    """What the psychologist sends by hand carries the way into the session: the room's link once the patient has an
    account, the open invite before that; the psychologist's own text with {link} gets it in its place."""
    pid = paciente(api, "Rita Prado")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-08T10:00"}).json()["ids"][0]
    with consultorio():
        convite = logic.com_link_da_sessao("Oi.", pid, aid)
        assert "/convite/" in convite and "crie antes o seu acesso" in convite
        with db.tx() as c:
            c.execute("INSERT INTO users (email, nome, senha, papel, patient_id, criado_em) VALUES ('rita@exemplo.com.br', 'Rita', 'x', 'pac', ?, '2026-10-01')", (pid,))
        sala = logic.com_link_da_sessao(logic.texto("lembrete1h", "Rita Prado", hora="10h"), pid, aid)
        slug = db.value("SELECT valor FROM meta WHERE chave = 'slug'")
        assert sala.splitlines()[1].endswith(f"/paciente/sessao/{aid}?c={slug}") and "{link}" not in sala
        assert logic.com_link_da_sessao("Até amanhã.", pid, aid).endswith(f"\nNo dia, você entra na sala por este link:\n{sala.splitlines()[1]}")


def test_marcar_em_cima_da_hora_nao_repete_o_aviso_e_confirmada_nao_e_perguntada(api):
    """Booked for later today, the "marcada" already says the time and the way in: no reminder the same minute. A
    session confirmed gets only the hour-before reminder (the day-before one asks to confirm it)."""
    hoje = paciente(api, "Tito Hoje")
    api.post("/api/appointments", json={"patient_id": hoje, "inicio": "2026-10-05T15:00", "forcar": True})  # now is 13:00
    conf = paciente(api, "Vera Confirmada")
    aid = api.post("/api/appointments", json={"patient_id": conf, "inicio": "2026-10-06T10:00", "forcar": True}).json()["ids"][0]
    api.patch(f"/api/appointments/{aid}", json={"status": "confirmada"})
    with consultorio():
        logic.run_automations()
        assert not db.value("SELECT 1 FROM outbox WHERE patient_id = ? AND origem = 'lembrete'", hoje)
        assert not db.value("SELECT 1 FROM outbox WHERE patient_id = ? AND origem = 'lembrete'", conf)


def test_um_lembrete_um_estado_e_o_botao_de_um_lembrete_antigo(api):
    """The day-before reminder sent from Pendências is sent in Automações too, and the other way round; a reminder
    keeps the time it spoke of."""
    pid = paciente(api, "Ivo Lembrado")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T11:00", "forcar": True}).json()["ids"][0]
    with consultorio(), db.tx() as c:
        c.execute("DELETE FROM automation_runs WHERE chave = ?", (f"lembrete24:{aid}",))
    with consultorio():
        logic.run_automations()
        o = db.row("SELECT id, dados FROM outbox WHERE patient_id = ? AND origem = 'lembrete'", pid)
    assert db.loads(o["dados"], {})["inicio"] == "2026-10-06T11:00"
    assert api.post(f"/api/appointments/{aid}/lembrete", json={}).status_code == 200
    with consultorio():
        assert db.value("SELECT enviada_em FROM outbox WHERE id = ?", o["id"])
        c2 = db.row("SELECT lembrete_enviado_em FROM appointments WHERE id = ?", aid)
    assert c2["lembrete_enviado_em"]
