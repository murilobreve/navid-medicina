"""The patient's portal: what is written is refused over its limit (never cut behind a "saved"), the questionnaires a
patient may open, the patient's own payload without the psychologist's readings, the safety plan's phones that dial,
and rescheduling that never offers the time the session already has."""
import pytest
from fastapi.testclient import TestClient

from app import central, db, main

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Portal", "email": "portal@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc", "humanista"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


def paciente(api, nome: str, email: str, abordagem: str = "tcc") -> tuple[TestClient, int]:
    pid = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "abordagem": abordagem}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": email, "senha": "paciente-123"}).status_code == 200
    return pac, pid


def test_registro_longo_e_recusado_e_nada_se_perde_calado(api):
    pac, pid = paciente(api, "Rita Longa", "rita.longa@teste.com")
    # a free text (a diary) holds 20 thousand characters; a short line, 4 thousand
    r = pac.post(f"/api/patients/{pid}/registros", json={"tipo": "livre", "campos": {"texto": "x" * 20001}, "privado": True})
    assert r.status_code == 422 and "20.000 caracteres" in r.json()["detail"]
    assert pac.get(f"/api/patients/{pid}").json()["registros"] == []          # nothing saved, cut or not
    r = pac.post(f"/api/patients/{pid}/registros", json={"tipo": "rpd", "campos": {"situacao": "Reunião", "emocao": "e" * 4001}, "privado": True})
    assert r.status_code == 422 and "4.000 caracteres" in r.json()["detail"]
    assert pac.post(f"/api/patients/{pid}/registros", json={"tipo": "livre", "campos": {"texto": "y" * 20000}, "privado": True}).status_code == 200
    salvo = pac.get(f"/api/patients/{pid}").json()["registros"][0]
    assert len(salvo["campos"][0]["valor"]) == 20000
    assert pac.post(f"/api/patients/{pid}/registros", json={"tipo": "livre", "campos": "texto"}).status_code == 422


def test_humor_e_resposta_escrita_tem_limite(api):
    pac, pid = paciente(api, "Ivo Humor", "ivo.humor@teste.com")
    r = pac.post(f"/api/patients/{pid}/moods", json={"valor": 6, "texto": "z" * 1001})
    assert r.status_code == 422 and "1.000 caracteres" in r.json()["detail"]
    assert pac.post(f"/api/patients/{pid}/moods", json={"valor": "x"}).status_code == 422
    assert pac.post(f"/api/patients/{pid}/moods", json={"valor": 6, "texto": " Um dia bom. "}).status_code == 200
    assert pac.get(f"/api/patients/{pid}").json()["humor"][0]["texto"] == "Um dia bom."
    # a written answer of a questionnaire of the psychologist's own
    q = api.post("/api/questionarios", json={"titulo": "Como foi a semana", "sobre": "Rotina, sono e TDAH", "escala": "0a4",
                                             "itens": [{"texto": "Quanto a ansiedade atrapalhou?"}, {"texto": "O que mais pesou?", "tipo": "texto"}]}).json()
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": q["chave"]}).status_code == 200
    t = next(x for x in pac.get(f"/api/patients/{pid}").json()["tarefas"] if x["questionario"] == q["chave"])
    assert t["titulo"] == 'Responder o questionário "Como foi a semana"'
    r = pac.post(f"/api/patients/{pid}/scales", json={"tipo": q["chave"], "respostas": [2, "w" * 4001]})
    assert r.status_code == 422 and "pergunta 2" in r.json()["detail"]
    assert pac.post(f"/api/patients/{pid}/scales", json={"tipo": q["chave"], "respostas": [2, "O trabalho"]}).status_code == 200
    # the comment on a task
    tid = api.post("/api/tasks", json={"patient_id": pid, "titulo": "Caminhar"}).json()["id"]
    r = pac.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "c" * 4001})
    assert r.status_code == 422 and "4.000 caracteres" in r.json()["detail"]
    assert pac.patch(f"/api/tasks/{tid}", json={"feita": True, "resposta": "c" * 4000}).status_code == 200
    assert len(next(x for x in pac.get(f"/api/patients/{pid}").json()["tarefas"] if x["id"] == tid)["resposta"]) == 4000


def test_questionario_inicial_recusa_resposta_longa_e_nao_sobrescreve(api):
    pac, pid = paciente(api, "Nara Inicial", "nara.inicial@teste.com")
    r = pac.patch(f"/api/patients/{pid}", json={"anamnese": {"queixa": "q" * 4001}})
    assert r.status_code == 422 and "4.000 caracteres" in r.json()["detail"]
    assert pac.patch(f"/api/patients/{pid}", json={"anamnese": {"queixa": "Ansiedade"}}).status_code == 200
    r = pac.patch(f"/api/patients/{pid}", json={"anamnese": {"queixa": "Outra coisa"}})
    assert r.status_code == 409
    assert api.get(f"/api/patients/{pid}").json()["anamnese"]["queixa"] == "Ansiedade"


def test_paciente_nao_recebe_a_leitura_das_escalas_nem_o_guia_da_abordagem(api):
    pac, pid = paciente(api, "Caio Leitura", "caio.leitura@teste.com")
    r = pac.post(f"/api/patients/{pid}/scales", json={"tipo": "PHQ-9", "respostas": [2, 2, 2, 2, 2, 1, 1, 1, 1]})
    assert r.status_code == 200 and r.json() == {"pontos": 14, "item9": True}       # no band, no subscales
    eu = pac.get(f"/api/patients/{pid}").json()
    assert all("faixa" not in e and "subescalas" not in e for e in eu["escalas"]) and eu["escalas"][0]["pontos"] == 14
    assert set(eu["config"]) == {"chave", "nome", "curto", "recursos", "registros", "tarefas"}
    psi = api.get(f"/api/patients/{pid}").json()
    assert psi["escalas"][0]["faixa"] == "moderada" and "roteiro" in psi["config"]  # the psychologist keeps the reading


def test_so_abre_o_questionario_enviado_ou_o_habitual(api):
    pac, pid = paciente(api, "Hana Humanista", "hana.humanista@teste.com", abordagem="humanista")
    phq = {"tipo": "PHQ-9", "respostas": [0] * 9}
    r = pac.post(f"/api/patients/{pid}/scales", json=phq)
    assert r.status_code == 409                                                     # her approach does not use them
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": "PHQ-9"}).status_code == 200
    assert pac.post(f"/api/patients/{pid}/scales", json=phq).status_code == 200    # sent: she answers it
    assert pac.post(f"/api/patients/{pid}/scales", json=phq).status_code == 409    # once
    assert api.post(f"/api/patients/{pid}/scales", json=phq).status_code == 200    # the psychologist is not held
    # after the discharge, only one sent and waiting
    tcc, tid = paciente(api, "Davi Alta", "davi.alta@teste.com")
    assert tcc.post(f"/api/patients/{tid}/scales", json=phq).status_code == 200
    assert tcc.get(f"/api/patients/{tid}/espaco").json()["recursos"]["questionarios"] is True
    api.patch(f"/api/patients/{tid}", json={"status": "alta"})
    assert tcc.post(f"/api/patients/{tid}/scales", json=phq).status_code == 409
    assert tcc.get(f"/api/patients/{tid}/espaco").json()["recursos"]["questionarios"] is False


def test_plano_so_guarda_telefone_que_disca(api):
    pac, pid = paciente(api, "Marcos Plano", "marcos.plano@teste.com")
    base = {"sinais": "", "estrategias": "", "distracoes": "", "profissionais": "", "ambiente": "", "razoes": ""}
    r = pac.put(f"/api/patients/{pid}/plano", json={"campos": {**base, "contatos": [{"nome": "Marcos", "telefone": "abc"}]}, "versao": 0})
    assert r.status_code == 422 and "Marcos" in r.json()["detail"]
    r = pac.put(f"/api/patients/{pid}/plano", json={"campos": {**base, "contatos": [{"nome": "Ana", "telefone": "9999-1234"}]}, "versao": 0})
    assert r.status_code == 422                                                     # without the area code
    r = pac.put(f"/api/patients/{pid}/plano", json={"campos": {**base, "contatos": [{"nome": "", "telefone": "(21) 99104-3388"}]}, "versao": 0})
    assert r.status_code == 422 and "nome" in r.json()["detail"]
    r = pac.put(f"/api/patients/{pid}/plano", json={"campos": {**base, "sinais": "s" * 1501, "contatos": []}, "versao": 0})
    assert r.status_code == 422 and "1.500" in r.json()["detail"]
    r = pac.put(f"/api/patients/{pid}/plano", json={"campos": {**base, "contatos": [{"nome": "Caio (irmão)", "telefone": "(21) 99104-3388"},
                                                                                   {"nome": "", "telefone": ""}]}, "versao": 0})
    assert r.status_code == 200 and r.json()["campos"]["contatos"] == [{"nome": "Caio (irmão)", "telefone": "(21) 99104-3388"}]


def test_remarcar_nao_oferece_o_proprio_horario(api):
    pac, pid = paciente(api, "Lia Remarca", "lia.remarca@teste.com")
    livres = pac.get("/api/livres?dias=21").json()["livres"]
    alvo = next(x for x in livres if x >= "2026-10-09")
    with consultorio(), db.tx() as c:
        aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'agendada')", (pid, alvo)).lastrowid
    opcoes = pac.get(f"/api/livres?dias=21&sessao={aid}").json()["livres"]
    assert alvo not in opcoes and opcoes
    r = pac.patch(f"/api/appointments/{aid}", json={"inicio": alvo})
    assert r.status_code == 409 and r.json()["detail"] == "A sessão já está nesse horário. Escolha outro."
    assert pac.patch(f"/api/appointments/{aid}", json={"inicio": opcoes[-1]}).status_code == 200
