"""QA of patients and sessions: "Apagar dados" takes the patients' cash-flow entries and the data imports with them; a
questionnaire is done only by its answers; each side's mark on a task is checked against the row inside the
transaction (a stale screen or a click at the same moment changes nothing it shouldn't); the sign-up refuses a birth
date in the future and an e-mail that isn't one; closing the room never makes a second evolution for the session."""
import json

import pytest
from fastapi.testclient import TestClient

from app import central, db, main, transcricao

SLUG: dict[str, str] = {}
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Marina Tavares", "crp": "06/112233", "email": "qa-pacientes@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


@pytest.fixture(scope="module")
def carla(api):
    """A patient with her own access to the app: (id, the patient's client)."""
    pid = api.post("/api/patients", json={"nome": "Carla Mendes", "telefone": "11987654321"}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "carla.qa@exemplo.com.br", "senha": "carla-12345"}).status_code == 200
        yield pid, pac


def tarefa(api, pid: int, tid: int) -> dict:
    return next(t for t in api.get(f"/api/patients/{pid}").json()["tarefas"] if t["id"] == tid)


def test_questionario_so_fecha_respondendo(api, carla):
    pid, pac = carla
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": "GAD-7"}).status_code == 200
    tid = next(t["id"] for t in api.get(f"/api/patients/{pid}").json()["tarefas"] if t["questionario"] == "GAD-7")
    r = pac.patch(f"/api/tasks/{tid}", json={"feita": True})
    assert r.status_code == 409 and r.json()["detail"] == "Responda o questionário para concluir."
    assert api.patch(f"/api/tasks/{tid}", json={"feita": True}).status_code == 409   # nor the psychologist by hand
    t = tarefa(api, pid, tid)
    assert t["feita_em"] is None and t["feita_por"] == ""
    assert pac.get(f"/api/patients/{pid}/espaco").json()["questionarios"] == 1
    # answering is what closes it, and then it stays closed
    assert pac.post(f"/api/patients/{pid}/scales", json={"tipo": "GAD-7", "respostas": [1, 1, 2, 0, 1, 0, 1]}).status_code == 200
    t = tarefa(api, pid, tid)
    assert t["feita_em"] and t["feita_por"] == "pac"
    r = pac.patch(f"/api/tasks/{tid}", json={"feita": False})
    assert r.status_code == 409
    assert tarefa(api, pid, tid)["feita_em"] == t["feita_em"]


def test_questionario_proprio_fala_pelo_nome(api, carla):
    pid, _ = carla
    d = api.post("/api/questionarios", json={"titulo": "Como foi a semana", "escala": "0a3",
                                             "itens": [{"texto": "Quanto o trabalho preocupou?", "tipo": "escala"}]}).json()
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": d["chave"]}).status_code == 200
    t = next(x for x in api.get(f"/api/patients/{pid}").json()["tarefas"] if x["questionario"] == d["chave"])
    assert t["descricao"] == "1 pergunta."
    assert api.get("/api/activity").json()[0]["texto"] == 'Enviou o questionário "Como foi a semana" para Carla.'
    r = api.post(f"/api/patients/{pid}/questionarios", json={"chave": d["chave"]})
    assert r.status_code == 409 and r.json()["detail"] == 'O questionário "Como foi a semana" já está esperando resposta.'


def test_perguntas_do_dia_ate_tres(api, carla):
    pid, _ = carla
    ids = [api.post(f"/api/patients/{pid}/medidas", json={"pergunta": f"Pergunta {i}"}).json()["id"] for i in range(3)]
    assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Quarta"}).status_code == 409
    assert api.patch(f"/api/medidas/{ids[0]}", json={"ativa": False}).status_code == 200
    assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Outra"}).status_code == 200
    assert api.patch(f"/api/medidas/{ids[0]}", json={"ativa": True}).status_code == 409   # three are on again
    assert api.patch(f"/api/medidas/{ids[1]}", json={"ativa": True}).status_code == 200   # one already on stays on


def test_paciente_nao_sobrescreve_a_marca_do_psicologo(api, carla):
    pid, pac = carla
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Caminhar"}).json()["id"]
    assert api.patch(f"/api/tasks/{tid}", json={"feita": True}).status_code == 200
    antes = tarefa(api, pid, tid)
    n_ativ = len(api.get("/api/activity").json())
    # an old screen on the phone: the comment arrives, the mark stays the psychologist's
    assert pac.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "Fiz duas vezes."}).status_code == 200
    t = tarefa(api, pid, tid)
    assert t["feita_por"] == "psi" and t["feita_em"] == antes["feita_em"] and t["resposta"] == "Fiz duas vezes."
    assert len(api.get("/api/activity").json()) == n_ativ                    # no second "Concluiu"
    r = pac.patch(f"/api/tasks/{tid}", json={"feita": False})                 # nor undone by the patient
    assert r.status_code == 409 and tarefa(api, pid, tid)["feita_por"] == "psi"
    assert api.patch(f"/api/tasks/{tid}", json={"feita": False}).status_code == 200   # the psychologist's undo still works
    assert tarefa(api, pid, tid)["feita_em"] is None
    # what the patient finished, the patient may reopen
    outra = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Ler o texto"}).json()["id"]
    assert pac.patch(f"/api/tasks/{outra}", json={"feita": True}).status_code == 200
    assert pac.patch(f"/api/tasks/{outra}", json={"feita": False}).status_code == 200
    assert tarefa(api, pid, outra)["feita_em"] is None


def test_decide_pela_linha_dentro_da_transacao(api, carla, monkeypatch):
    """The screen's read is stale: the patient finished the task between it and the psychologist's click."""
    pid, pac = carla
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Diário de sono"}).json()["id"]
    with consultorio():
        velha = main._tarefa(tid)                                            # pending, as the psychologist's screen saw it
    assert pac.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "Fiz 3 vezes."}).status_code == 200
    monkeypatch.setattr(main, "_tarefa", lambda _tid: dict(velha))
    r = api.delete(f"/api/tasks/{tid}")
    assert r.status_code == 409 and r.json()["detail"] == "Esta tarefa já foi feita e fica no histórico."
    api.patch(f"/api/tasks/{tid}", json={"feita": True})                     # marking it does nothing either
    monkeypatch.undo()
    t = tarefa(api, pid, tid)
    assert t["feita_por"] == "pac" and t["resposta"] == "Fiz 3 vezes."
    assert not any(a["texto"].startswith('Cancelou "Diário de sono"') or a["texto"].startswith('Marcou "Diário de sono"')
                   for a in api.get("/api/activity").json())
    # the psychologist's undo, with a screen that still shows their own mark
    tid2 = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Respirar"}).json()["id"]
    assert api.patch(f"/api/tasks/{tid2}", json={"feita": True}).status_code == 200
    with consultorio():
        velha2 = main._tarefa(tid2)
        with db.tx() as c:                                                   # meanwhile it became the patient's
            c.execute("UPDATE tasks SET feita_por = 'pac' WHERE id = ?", (tid2,))
    monkeypatch.setattr(main, "_tarefa", lambda _tid: dict(velha2))
    assert api.patch(f"/api/tasks/{tid2}", json={"feita": False}).status_code == 409
    monkeypatch.undo()
    assert tarefa(api, pid, tid2)["feita_em"] is not None


def test_registro_e_humor_concluem_como_paciente(api, carla):
    pid, pac = carla
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Registro de pensamentos"}).json()["id"]
    assert pac.post(f"/api/patients/{pid}/registros", json={"tipo": "rpd", "campos": {"situacao": "Reunião de segunda"}}).status_code == 200
    t = tarefa(api, pid, tid)
    assert t["feita_em"] and t["feita_por"] == "pac"


def test_cadastro_recusa_nascimento_futuro_e_email_ruim(api):
    base = {"nome": "Ana Beatriz Lima", "telefone": "11987654321"}
    r = api.post("/api/patients", json={**base, "nascimento": "2031-01-01"})
    assert r.status_code == 422 and "nascimento" in r.json()["detail"]
    r = api.post("/api/patients", json={**base, "nascimento": "1990-02-31"})
    assert r.status_code == 422 and r.json()["detail"] == "Confira a data de nascimento."
    r = api.post("/api/patients", json={**base, "email": "ana@"})
    assert r.status_code == 422 and r.json()["detail"] == "Confira o e-mail do paciente."
    r = api.post("/api/patients", json={**base, "nome": "Ana " + "x" * 300, "nascimento": "1994-03-12", "email": " ana@exemplo.com.br "})
    assert r.status_code == 200
    p = api.get(f"/api/patients/{r.json()['id']}").json()
    assert len(p["nome"]) == 120 and p["email"] == "ana@exemplo.com.br" and p["nascimento"] == "1994-03-12"
    pid = r.json()["id"]
    r = api.patch(f"/api/patients/{pid}", json={"nascimento": "2027-05-01"})
    assert r.status_code == 422
    assert api.patch(f"/api/patients/{pid}", json={"nascimento": ""}).json()["nascimento"] is None
    assert api.patch(f"/api/patients/{pid}", json={"email": "sem arroba"}).status_code == 422


def _sessao(api, pid: int, inicio: str) -> int:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "forcar": True})
    assert r.status_code == 200, r.text
    aid = r.json()["ids"][0]
    assert api.post(f"/api/appointments/{aid}/iniciar", json={}).status_code == 200
    return aid


def test_encerrar_junta_a_sala_a_evolucao_que_ja_existe(api, carla):
    pid, _ = carla
    # a draft opened in the prontuário during the session: the room's notes join it, still a draft
    aid = _sessao(api, pid, "2026-10-05T09:00")
    assert api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": aid, "texto": "Começo pelo prontuário."}).status_code == 200
    assert api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": aid}).status_code == 409
    assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Escrito na sala."}).json()["nota"] is True
    notas = [n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid]
    assert len(notas) == 1 and notas[0]["rascunho"] == 1 and notas[0]["texto"] == "Começo pelo prontuário.\n\nEscrito na sala."
    # one already finished: the room's text goes in as an edit, the finished text stays in the history
    aid2 = _sessao(api, pid, "2026-10-05T10:00")
    nid = api.post(f"/api/patients/{pid}/notes", json={"appointment_id": aid2, "texto": "Evolução final."}).json()["id"]
    api.post(f"/api/appointments/{aid2}/encerrar", json={"nota": "Mais da sala."})
    notas = [n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid2]
    assert len(notas) == 1 and notas[0]["texto"] == "Evolução final.\n\nMais da sala." and notas[0]["editada_em"]
    assert [v["texto"] for v in api.get(f"/api/notes/{nid}/versoes").json()] == ["Evolução final."]
    # with nothing written beforehand the room's notes are the evolution, finished
    aid3 = _sessao(api, pid, "2026-10-05T11:00")
    api.post(f"/api/appointments/{aid3}/encerrar", json={"nota": "Só da sala."})
    n3 = [n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid3]
    assert len(n3) == 1 and n3[0]["rascunho"] == 0 and n3[0]["finalizada_em"]


def test_rascunho_com_ia_sem_autorizacao_diz_o_motivo(api, carla, monkeypatch):
    pid, pac = carla
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    assert api.put("/api/transcricao", json={"ativa": True, "aceito": True, "ia": True}).status_code == 200
    aid = _sessao(api, pid, "2026-10-05T14:00")
    sala = api.get(f"/api/appointments/{aid}").json()
    assert sala["transcricao"]["ia"]["motivo"] == "Sem a autorização do paciente em vigor, a IA não lê a transcrição."
    assert pac.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True}).status_code == 200
    assert api.get(f"/api/appointments/{aid}").json()["transcricao"]["ia"]["motivo"] is None
    with consultorio():
        with db.tx() as c:                                                   # an authorization from before the Meet terms
            c.execute("UPDATE consentimentos SET versao = '2026-01-01' WHERE patient_id = ?", (pid,))
        assert transcricao.consentimento(pid)
    assert "renovar" in api.get(f"/api/appointments/{aid}").json()["transcricao"]["ia"]["motivo"]


def test_apagar_dados_leva_lancamentos_importacoes_e_comprovantes():
    with TestClient(main.app) as api:
        r = api.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/223344", "email": "qa-pacientes-reset@exemplo.com.br",
                                                          "senha": "senha-forte-1", "abordagens": ["tcc"]})
        slug = r.json()["slug"]
        pid = api.post("/api/patients", json={"nome": "Ana Beatriz Lima", "telefone": "11987654321"}).json()["id"]
        comp = api.post("/api/comprovantes", json={"dados": PNG}).json()["id"]
        r = api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "paciente", "patient_id": pid, "valor": 300, "data": "2026-10-05",
                                               "descricao": "Pacote de sessões Ana", "pagador": "Ana Beatriz Lima", "pagador_doc": "52998224725",
                                               "pago": True, "comprovante": comp})
        assert r.status_code == 200, r.text
        # a cost and its receipt are the consultório's: they stay
        comp_custo = api.post("/api/comprovantes", json={"dados": PNG}).json()["id"]
        with db.usar(central.caminho(slug)):
            with db.tx() as c:
                c.execute("INSERT INTO migracoes (criado_em, atualizado_em) VALUES ('2026-10-05T10:00', '2026-10-05T10:00')")
                mid = c.execute("SELECT MAX(id) FROM migracoes").fetchone()[0]
                c.execute("INSERT INTO migracao_itens (migracao_id, tabela, linha_id) VALUES (?, 'patients', ?)", (mid, str(pid)))
                c.execute("INSERT INTO migracao_arquivos (migracao_id, nome, tipo, bytes, hash, criado_em) VALUES (?, 'pacientes.csv', 'csv', 10, 'h', '2026-10-05')", (mid,))
                c.execute("INSERT INTO despesas (descricao, categoria, valor, data, comprovante, criado_em) VALUES ('Aluguel', 'aluguel', 900, '2026-10-05', ?, '2026-10-05')", (comp_custo,))
        assert api.get("/api/financeiro/resumo").json()["kpis"]["entrou"] >= 300
        assert api.post("/api/reset", json={"confirmar": "APAGAR", "senha": "senha-forte-1"}).status_code == 200
        with db.usar(central.caminho(slug)):
            for t in ("patients", "lancamentos", "migracoes", "migracao_itens", "migracao_arquivos"):
                assert db.value(f"SELECT COUNT(*) FROM {t}") == 0, t
            assert not db.value("SELECT 1 FROM imagens WHERE id = ?", comp)
            assert db.value("SELECT 1 FROM imagens WHERE id = ?", comp_custo)
            assert db.value("SELECT COUNT(*) FROM despesas") == 1
            assert json.dumps(db.rows("SELECT * FROM activity")).count("52998224725") == 0
        assert api.get("/api/financeiro/resumo").json()["kpis"]["entrou"] == 0
