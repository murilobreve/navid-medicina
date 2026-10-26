"""Tasks and questionnaires inside the patient: sent, followed, marked done by whom did it, cancelled out of the patient's
app; questionnaires known by their column and announced like tasks; the daily questions set by the psychologist; and the
platform's name, "Navid Plataforma de Psicologia", everywhere it is spoken of."""
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import central, db, logic, main, seed

RAIZ = Path(__file__).resolve().parent.parent
SLUG: dict[str, str] = {}
NOME = "Navid Plataforma de Psicologia"


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Moura", "crp": "06/112233", "email": "pacientes@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


@pytest.fixture(scope="module")
def ana(api):
    """A patient with her own access to the app: (id, the patient's client)."""
    pid = api.post("/api/patients", json={"nome": "Ana Beatriz Lima", "telefone": "11987654321"}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "ana.lima@exemplo.com.br", "senha": "ana-12345"}).status_code == 200
        yield pid, pac


def ultima_atividade(api) -> dict:
    return api.get("/api/activity").json()[0]


def test_cancelar_tira_do_app_do_paciente(api, ana):
    pid, pac = ana
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Caminhar 20 minutos", "descricao": "Três vezes na semana."}).json()["id"]
    assert [t["id"] for t in pac.get(f"/api/patients/{pid}").json()["tarefas"]] == [tid]
    assert pac.get(f"/api/patients/{pid}/espaco").json()["tarefas"] == 1
    assert pac.delete(f"/api/tasks/{tid}").status_code == 403                      # only the psychologist cancels
    assert api.delete(f"/api/tasks/{tid}").json() == {"ok": True}
    assert pac.get(f"/api/patients/{pid}").json()["tarefas"] == []                 # gone from the app at once
    assert pac.get(f"/api/patients/{pid}/espaco").json()["tarefas"] == 0
    r = pac.patch(f"/api/tasks/{tid}", json={"feita": True})                       # a screen still open on the phone
    assert r.status_code == 404 and r.json()["detail"] == "Esta tarefa não está mais na sua lista."
    a = ultima_atividade(api)
    assert a["tipo"] == "psi" and a["texto"].startswith('Cancelou "Caminhar 20 minutos"')
    # the old way (PATCH with apagar) works too now, and a done task stays as history
    outra = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Ler um capítulo"}).json()["id"]
    assert api.patch(f"/api/tasks/{outra}", json={"apagar": True}).status_code == 200
    assert api.delete(f"/api/tasks/{outra}").status_code == 404
    feita = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Diário de sono"}).json()["id"]
    assert pac.patch(f"/api/tasks/{feita}", json={"feita": True, "resposta": "Fiz quase todos os dias."}).status_code == 200
    assert api.delete(f"/api/tasks/{feita}").status_code == 409
    assert pac.patch(f"/api/tasks/{feita}", json={"apagar": True}).status_code == 200  # the patient's PATCH ignores it
    assert any(t["id"] == feita for t in api.get(f"/api/patients/{pid}").json()["tarefas"])


def test_psicologo_marca_feita_em_nome_proprio(api, ana):
    pid, pac = ana
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Respiração 4-6"}).json()["id"]
    assert api.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "inventada"}).status_code == 200
    t = next(x for x in api.get(f"/api/patients/{pid}").json()["tarefas"] if x["id"] == tid)
    assert t["feita_em"] and t["feita_por"] == "psi" and t["resposta"] == ""     # the psychologist never writes the patient's answer
    a = ultima_atividade(api)
    assert a["tipo"] == "psi" and a["autor"] == "Clara Moura" and a["texto"] == 'Marcou "Respiração 4-6" de Ana Beatriz Lima como feita.'
    assert not any(x["tipo"] == "pac" and "Respiração" in x["texto"] for x in api.get("/api/activity").json())
    assert api.patch(f"/api/tasks/{tid}", json={"feita": False}).status_code == 200  # a mark of one's own can be undone
    t = next(x for x in api.get(f"/api/patients/{pid}").json()["tarefas"] if x["id"] == tid)
    assert t["feita_em"] is None and t["feita_por"] == ""
    # what the patient did stays theirs
    assert pac.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "Ajudou antes de dormir."}).status_code == 200
    t = next(x for x in api.get(f"/api/patients/{pid}").json()["tarefas"] if x["id"] == tid)
    assert t["feita_por"] == "pac" and t["resposta"] == "Ajudou antes de dormir."
    assert ultima_atividade(api)["tipo"] == "pac"
    assert api.patch(f"/api/tasks/{tid}", json={"feita": False}).status_code == 409


def test_prazo(api, ana):
    pid, pac = ana
    hoje = db.now().date().isoformat()                                            # 2026-10-05 in the tests
    assert api.post("/api/tasks", json={"patient_id": pid, "titulo": "x", "prazo": "2026-10-04"}).status_code == 422
    assert api.post("/api/tasks", json={"patient_id": pid, "titulo": "x", "prazo": "amanhã"}).status_code == 422
    assert api.post("/api/tasks", json={"patient_id": pid, "titulo": " "}).status_code == 422
    assert api.post("/api/tasks", json={"titulo": "Sem paciente"}).status_code == 422
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Exposição gradual", "prazo": "2026-10-12"}).json()["id"]
    hj = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Ligar para a irmã", "prazo": hoje}).json()["id"]
    sem = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Sem prazo", "prazo": ""}).json()["id"]
    ts = {t["id"]: t for t in pac.get(f"/api/patients/{pid}").json()["tarefas"]}   # the patient sees the deadline too
    assert ts[tid]["prazo"] == "2026-10-12" and ts[hj]["prazo"] == hoje and ts[sem]["prazo"] is None
    assert api.patch(f"/api/tasks/{tid}", json={"prazo": "2026-10-15"}).status_code == 200
    assert api.patch(f"/api/tasks/{tid}", json={"prazo": "2020-01-01"}).status_code == 422
    assert pac.patch(f"/api/tasks/{sem}", json={"prazo": "2026-10-20"}).status_code == 200  # ignored for the patient
    ts = {t["id"]: t for t in api.get(f"/api/patients/{pid}").json()["tarefas"]}
    assert ts[tid]["prazo"] == "2026-10-15" and ts[sem]["prazo"] is None
    linha = next(p for p in api.get("/api/patients").json() if p["id"] == pid)
    pend = sum(1 for t in ts.values() if not t["feita_em"])
    assert linha["tarefas_pendentes"] == pend and linha["tarefas_atrasadas"] == 0
    with consultorio(), db.tx() as c:                                              # a week goes by without it
        c.execute("UPDATE tasks SET prazo = '2026-10-01' WHERE id = ?", (hj,))
    linha = next(p for p in api.get("/api/patients").json() if p["id"] == pid)
    assert linha["tarefas_atrasadas"] == 1
    for t in (tid, hj, sem):
        api.delete(f"/api/tasks/{t}")


def test_questionario_enviado_avisa_o_paciente(api, ana):
    pid, pac = ana
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": "GAD-7"}).status_code == 200
    msg = api.get("/api/outbox").json()[0]
    assert msg["origem"] == "questionario" and msg["patient_id"] == pid and msg["assunto"] == "Novo questionário"
    assert msg["texto"] == "Oi, Ana. Clara Moura enviou um questionário para você responder: GAD-7. Ele está no seu acesso e leva poucos minutos."
    # the psychologist's own wording is used, like for any message
    api.put("/api/profile", json={"mensagens": {"questionario": "{nome}, tem um questionário novo ({questionario}) no app."}})
    api.post(f"/api/patients/{pid}/questionarios", json={"chave": "PHQ-9"})
    assert api.get("/api/outbox").json()[0]["texto"] == "Ana, tem um questionário novo (PHQ-9) no app."
    api.put("/api/profile", json={"mensagens": {}})
    assert pac.get(f"/api/patients/{pid}/espaco").json()["questionarios"] == 2
    for t in api.get(f"/api/patients/{pid}").json()["tarefas"]:
        if t["questionario"] and not t["feita_em"]:
            api.delete(f"/api/tasks/{t['id']}")


def test_questionario_pela_coluna_e_nao_pelo_titulo(api, ana):
    pid, pac = ana
    email = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Responder e-mail da chefe"}).json()["id"]
    esp = pac.get(f"/api/patients/{pid}/espaco").json()
    assert esp["tarefas"] == 1 and esp["questionarios"] == 0
    # the monthly questionnaire is not held back by a task that only looks like one
    with consultorio(), db.tx() as c:
        # four weeks after the first session done: the monthly questionnaire's own wait
        c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-09-01T10:00', 50, 'realizada')", (pid,))
        c.execute("DELETE FROM scales WHERE patient_id = ?", (pid,))
    with consultorio():
        logic.run_automations()
    tarefas = api.get(f"/api/patients/{pid}").json()["tarefas"]
    mensal = next(t for t in tarefas if t["questionario"] == "PHQ-9" and not t["feita_em"])
    assert mensal["titulo"] == "Responder PHQ-9"
    # answering closes the questionnaire, never the look-alike task
    assert pac.post(f"/api/patients/{pid}/scales", json={"tipo": "PHQ-9", "respostas": [1] * 9}).status_code == 200
    tarefas = {t["id"]: t for t in api.get(f"/api/patients/{pid}").json()["tarefas"]}
    assert tarefas[mensal["id"]]["feita_em"] and tarefas[mensal["id"]]["feita_por"] == "pac" and not tarefas[email]["feita_em"]
    # an old monthly item, from before the column, gets it when the server starts
    with consultorio(), db.tx() as c:
        velha = c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em) VALUES (?, 'Responder GAD-7', '', '2026-09-01T10:00')", (pid,)).lastrowid
    with consultorio():
        seed.ensure()
        assert db.value("SELECT questionario FROM tasks WHERE id = ?", velha) == "GAD-7"
        assert db.value("SELECT questionario FROM tasks WHERE id = ?", email) == ""
    assert pac.get(f"/api/patients/{pid}/espaco").json()["questionarios"] == 1
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": "GAD-7"}).status_code == 409  # already waiting
    for t in (email, velha):
        api.delete(f"/api/tasks/{t}")


def test_perguntas_diarias_pelo_psicologo(api, ana):
    pid, pac = ana
    ids = [api.post(f"/api/patients/{pid}/medidas", json={"pergunta": p, "rotulo_min": "nada", "rotulo_max": "muito"}).json()["id"]
           for p in ("Quanto a ansiedade atrapalhou hoje?", "Quanto dormiu bem?", "Quanto se movimentou?")]
    assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Quarta"}).status_code == 409   # three at a time
    assert pac.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Minha"}).status_code == 403
    assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {str(ids[0]): 6}}).status_code == 200
    assert api.patch(f"/api/medidas/{ids[1]}", json={"ativa": False}).status_code == 200          # paused: off the phone
    assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Quanto conversou com alguém?"}).status_code == 200
    assert api.patch(f"/api/medidas/{ids[1]}", json={"ativa": True}).status_code == 409
    ms = {m["id"]: m for m in api.get(f"/api/patients/{pid}").json()["medidas"]}
    assert sum(m["ativa"] for m in ms.values()) == 3 and not ms[ids[1]]["ativa"]
    assert ms[ids[0]]["respostas"] == [{"data": db.now().date().isoformat(), "valor": 6}]
    assert len([m for m in pac.get(f"/api/patients/{pid}").json()["medidas"] if m["ativa"]]) == 3


OLD = re.compile(r"consult[oó]rio\s+online", re.IGNORECASE)


def test_o_nome_da_plataforma_nao_volta():
    """"Consultório online" is never the platform's name: it is "Navid Plataforma de Psicologia"."""
    achados = []
    arquivos = [RAIZ / "web" / "index.html", *(RAIZ / "app").rglob("*"), *(RAIZ / "web" / "src").rglob("*")]
    for f in arquivos:
        if not f.is_file() or ".claude" in f.parts or "node_modules" in f.parts or "__pycache__" in f.parts:
            continue
        try:
            texto = f.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        achados += [f"{f.relative_to(RAIZ)}:{texto[:m.start()].count(chr(10)) + 1}" for m in OLD.finditer(texto)]
    assert achados == []


def test_mensagens_ao_paciente_falam_da_clinica(api):
    """The patient's messages speak of the clinic (or the psychologist, without a clinic name), never of the platform."""
    pid = api.post("/api/patients", json={"nome": "Bruno Tavares", "telefone": "11987654321"}).json()["id"]
    cadastro = next(m for m in api.get("/api/outbox").json() if m["patient_id"] == pid and m["origem"] == "cadastro")
    assert cadastro["texto"] == ("Oi, Bruno. Boas-vindas ao espaço de Clara Moura. Em seguida mando o link "
                                 "para você criar o seu acesso, com o questionário inicial para preencher antes da primeira sessão.")
    conv = api.post(f"/api/patients/{pid}/convite", json={}).json()
    assert conv["mensagem"].startswith("Oi, Bruno! Aqui é Clara Moura. As nossas sessões por vídeo acontecem no espaço de Clara Moura.")
    assert "\n{link}\n" in conv["mensagem"]  # the link on a line of its own
    assert ultima_atividade(api)["texto"] == "Gerou o link para Bruno Tavares criar o acesso ao app."
    assert api.get("/api/mensagens").json()["mensagens"][0]["assunto"] == "Convite para criar o acesso"
    zap = api.get(f"/api/patients/{pid}/whatsapp").json()["modelos"]
    boas = next(m for m in zap if m["chave"] == "boas-vindas")["texto"]
    # only what is really waiting for the patient: no contract was sent, so it isn't promised
    assert "Este é o link para você criar o seu acesso, onde ficam as suas sessões e o questionário inicial:\n{convite}" in boas
    assert NOME not in boas and "contrato" not in boas
    api.put("/api/profile", json={"nome_consultorio": "Clínica Moura"})
    zap = api.get(f"/api/patients/{pid}/whatsapp").json()["modelos"]
    assert "criar o seu acesso ao espaço de Clínica Moura, onde ficam" in next(m for m in zap if m["chave"] == "boas-vindas")["texto"]
    api.put("/api/profile", json={"nome_consultorio": ""})


def test_texto_padrao_antigo_salvo_vira_o_novo(api):
    antigo = ("Oi, {nome}. Aqui está o seu acesso ao consultório online de {psicologo}: a anamnese e o contrato de atendimento "
              "online estão lá para você preencher antes da primeira sessão.")
    proprio = "Oi, {nome}! O seu acesso ao consultório online está pronto."   # written by the psychologist: stays
    with consultorio(), db.tx() as c:
        c.execute("UPDATE profile SET mensagens = ? WHERE id = 1", (json.dumps({"cadastro": antigo, "tarefa": proprio}),))
    with consultorio():
        seed.ensure()
        msgs = db.loads(db.value("SELECT mensagens FROM profile WHERE id = 1"), {})
    assert msgs == {"tarefa": proprio}  # the old default leaves the saved ones: the current default applies
    # the welcome that promised a link it didn't carry, saved as it was, follows the new one too
    sem_link = ("Oi, {nome}. Aqui está o seu acesso ao espaço de {psicologo} na Navid Plataforma de Psicologia: a anamnese e o contrato "
                "estão lá para você preencher antes da primeira sessão.")
    with consultorio(), db.tx() as c:
        c.execute("UPDATE profile SET mensagens = ? WHERE id = 1", (json.dumps({"cadastro": sem_link}),))
    with consultorio():
        seed.ensure()
        assert "cadastro" not in db.loads(db.value("SELECT mensagens FROM profile WHERE id = 1"), {})
    api.put("/api/profile", json={"mensagens": {}})
