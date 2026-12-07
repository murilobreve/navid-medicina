"""The patient's access link always at hand for the psychologist (the invite waiting, the expired one, the login address),
and the questionário inicial (the anamnese, as the patient reads it): edited, switched off, put back, its answers kept
with the wording the patient saw."""
import json
import re

import pytest
from fastapi.testclient import TestClient

from app import central, db, main, questionario_inicial

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "email": "questionario@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


def novo(api, nome: str) -> int:
    return api.post("/api/patients", json={"nome": nome, "telefone": "11987654321"}).json()["id"]


def entrar(api, pid: int, email: str) -> TestClient:
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": email, "senha": "paciente-123"}).status_code == 200
    return pac


def sem_anamnese(obj) -> list[str]:
    """Every string in a response that says "anamnese" to the patient."""
    achados = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            achados += sem_anamnese(v)
    elif isinstance(obj, list):
        for v in obj:
            achados += sem_anamnese(v)
    elif isinstance(obj, str) and re.search(r"anamnese", obj, re.IGNORECASE):
        achados.append(obj)
    return achados


# ------------------------------------------------------------------ the access link
def test_link_do_convite_pendente_e_um_novo(api):
    pid = novo(api, "Rita Campos")
    assert api.get(f"/api/patients/{pid}/convite").json()["caminho"] is None      # nothing sent yet
    assert api.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "sem"
    primeiro = api.post(f"/api/patients/{pid}/convite", json={}).json()
    r = api.get(f"/api/patients/{pid}/convite").json()
    assert r["estado"] == "convidado" and r["caminho"] == primeiro["caminho"] == f"/c/{SLUG['s']}/convite/{primeiro['token']}"
    assert r["expira_em"] == primeiro["expira_em"] and "{link}" in r["mensagem"]
    # the patient's page tells the state, never the link
    acesso = api.get(f"/api/patients/{pid}").json()["acesso"]
    assert acesso["estado"] == "convidado" and "token" not in acesso
    # a new link: the old one stops working
    segundo = api.post(f"/api/patients/{pid}/convite", json={}).json()
    assert api.get(f"/api/patients/{pid}/convite").json()["caminho"].endswith(segundo["token"])
    assert api.get(f"/api/c/{SLUG['s']}/convites/{primeiro['token']}").status_code == 404
    assert api.get(f"/api/c/{SLUG['s']}/convites/{segundo['token']}").status_code == 200


def test_convite_vencido(api):
    pid = novo(api, "Sérgio Nunes")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with consultorio(), db.tx() as c:
        c.execute("UPDATE invites SET expira_em = '2026-09-30T10:00' WHERE token = ?", (token,))
    assert api.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "vencido"
    r = api.get(f"/api/patients/{pid}/convite").json()
    assert r["estado"] == "vencido" and r["caminho"].endswith(token)
    assert api.get(f"/api/c/{SLUG['s']}/convites/{token}").status_code == 404
    # the automations' cleaning keeps it a month, so the page can say it expired
    from app import auth
    with consultorio():
        auth.limpar()
    assert api.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "vencido"
    novo_token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert api.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "convidado"
    assert api.get(f"/api/patients/{pid}/convite").json()["caminho"].endswith(novo_token)


def test_acesso_ativo_mostra_o_link_de_entrar(api):
    pid = novo(api, "Tânia Reis")
    pac = entrar(api, pid, "tania.reis@exemplo.com.br")
    r = api.get(f"/api/patients/{pid}/convite").json()
    assert r["estado"] == "ativo" and r["caminho"] == f"/c/{SLUG['s']}/entrar" and r["email"] == "tania.reis@exemplo.com.br"
    assert "tania.reis@exemplo.com.br" in r["mensagem"] and "{link}" in r["mensagem"]
    assert pac.get(f"/api/patients/{pid}/convite").status_code == 403              # only who sends it
    pac.close()


# ------------------------------------------------------------------ the questionário inicial
def test_o_paciente_le_questionario_inicial_e_nunca_anamnese(api):
    pid = novo(api, "Úrsula Melo")
    # the welcome, read before the invite takes its place (auth.criar_convite)
    boas = next(m for m in api.get("/api/outbox").json() if m["patient_id"] == pid and m["origem"] == "cadastro")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    conv = api.get(f"/api/c/{SLUG['s']}/convites/{token}").json()
    assert conv["depois"]["questionario"] is True
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "ursula@exemplo.com.br", "senha": "paciente-123"}).status_code == 200
    p = pac.get(f"/api/patients/{pid}").json()
    q = p["questionario_inicial"]
    assert q["ativo"] and [x["chave"] for x in q["perguntas"]] == ["queixa", "medicacao", "acompanhamento", "ab_metas", "como_chegou"]
    # what the patient's screens read: the questions, the welcome sent, the invite
    assert sem_anamnese(q) == [] and sem_anamnese(conv) == []
    assert "questionário inicial" in boas["texto"] and sem_anamnese(boas) == []
    zap = api.get(f"/api/patients/{pid}/whatsapp").json()["modelos"]
    assert sem_anamnese(zap) == []
    # an answer missing the first question is refused; then it goes, with the wording kept
    r = pac.patch(f"/api/patients/{pid}", json={"anamnese": {"medicacao": "Nenhuma"}})
    assert r.status_code == 422 and "O que te traz à terapia?" in r.json()["detail"]
    r = pac.patch(f"/api/patients/{pid}", json={"anamnese": {"queixa": "Ansiedade no trabalho", "medicacao": "Nenhuma", "intrusa": "x"}})
    assert r.status_code == 200
    resp = api.get(f"/api/patients/{pid}").json()["questionario_inicial"]["respostas"]
    assert resp[0] == {"chave": "queixa", "rotulo": "O que te traz à terapia?", "valor": "Ansiedade no trabalho"}
    assert "intrusa" not in {x["chave"] for x in resp}
    assert api.get("/api/activity").json()[0]["texto"] == "Respondeu o questionário inicial (anamnese)."
    pac.close()


def test_perguntas_editadas_chegam_ao_paciente_novo_e_as_antigas_ficam(api):
    antes = novo(api, "Vera Lúcia")
    pac_antes = entrar(api, antes, "vera@exemplo.com.br")
    assert pac_antes.patch(f"/api/patients/{antes}", json={"anamnese": {"queixa": "Luto"}}).status_code == 200
    cfg = api.get("/api/questionario-inicial").json()
    assert cfg["personalizado"] is False and cfg["ativo"] is True and cfg["perguntas"] == cfg["padrao"]
    perguntas = cfg["perguntas"]
    perguntas[0] = {**perguntas[0], "rotulo": "Conte o que te trouxe até aqui."}
    perguntas = [q for q in perguntas if q["chave"] != "como_chegou"] + [{**next(q for q in perguntas if q["chave"] == "como_chegou"), "ativa": False}]
    perguntas.insert(1, {"rotulo": "Você prefere sessões de manhã ou à tarde?", "tipo": "escolha", "opcoes": ["Manhã", "Tarde"], "obrigatoria": True})
    perguntas[2], perguntas[3] = perguntas[3], perguntas[2]  # medicacao and acompanhamento change places
    r = api.put("/api/questionario-inicial", json={"perguntas": perguntas})
    assert r.status_code == 200, r.text
    salvo = r.json()
    assert salvo["personalizado"] is True
    propria = salvo["perguntas"][1]
    assert propria["origem"] == "propria" and propria["chave"].startswith("p_")
    # a new patient gets the edited form
    depois = novo(api, "Wagner Lopes")
    pac = entrar(api, depois, "wagner@exemplo.com.br")
    q = pac.get(f"/api/patients/{depois}").json()["questionario_inicial"]["perguntas"]
    assert [x["rotulo"] for x in q][:2] == ["Conte o que te trouxe até aqui.", "Você prefere sessões de manhã ou à tarde?"]
    assert [x["chave"] for x in q][2:4] == ["acompanhamento", "medicacao"] and "como_chegou" not in [x["chave"] for x in q]
    assert pac.patch(f"/api/patients/{depois}", json={"anamnese": {"queixa": "Estresse", propria["chave"]: "Noite"}}).status_code == 422
    assert pac.patch(f"/api/patients/{depois}", json={"anamnese": {"queixa": "Estresse", propria["chave"]: "Tarde"}}).status_code == 200
    novas = api.get(f"/api/patients/{depois}").json()["questionario_inicial"]["respostas"]
    assert novas[1] == {"chave": propria["chave"], "rotulo": "Você prefere sessões de manhã ou à tarde?", "valor": "Tarde"}
    # the one who answered before keeps the question as asked
    velhas = api.get(f"/api/patients/{antes}").json()["questionario_inicial"]["respostas"]
    assert velhas[0] == {"chave": "queixa", "rotulo": "O que te traz à terapia?", "valor": "Luto"}
    # back to Navid's form
    r = api.put("/api/questionario-inicial", json={"perguntas": None}).json()
    assert r["personalizado"] is False and r["perguntas"] == r["padrao"]
    assert api.get(f"/api/patients/{depois}").json()["questionario_inicial"]["respostas"][1]["rotulo"] == "Você prefere sessões de manhã ou à tarde?"
    pac.close()
    pac_antes.close()


def test_resposta_antiga_sem_as_perguntas_guardadas(api):
    """Answers from before the wording was kept read with today's questions (and the approach's)."""
    pid = novo(api, "Xênia Dias")
    with consultorio(), db.tx() as c:
        c.execute("UPDATE patients SET anamnese = ? WHERE id = ?", (json.dumps({"queixa": "Insônia", "ab_metas": "Dormir melhor"}), pid))
    resp = api.get(f"/api/patients/{pid}").json()["questionario_inicial"]["respostas"]
    assert [(r["rotulo"], r["valor"]) for r in resp] == [("O que te traz à terapia?", "Insônia"),
                                                         ("O que você gostaria que fosse diferente ao final da terapia?", "Dormir melhor")]


def test_desligado_nao_chega_ao_paciente(api):
    respondeu = novo(api, "Yara Souto")
    pac_r = entrar(api, respondeu, "yara@exemplo.com.br")
    assert pac_r.patch(f"/api/patients/{respondeu}", json={"anamnese": {"queixa": "Mudança de cidade"}}).status_code == 200
    assert api.put("/api/questionario-inicial", json={"ativo": False}).json()["ativo"] is False
    pid = novo(api, "Zeca Brito")
    boas = next(m for m in api.get("/api/outbox").json() if m["patient_id"] == pid and m["origem"] == "cadastro")
    assert "questionário" not in boas["texto"] and "contrato" not in boas["texto"]  # no contract went: none is promised
    assert next(m for m in api.get("/api/mensagens").json()["mensagens"] if m["chave"] == "cadastro")["padrao"] == boas["texto"].replace("Zeca", "{nome}").replace("Helena Prado", "{consultorio}")
    zap = next(m for m in api.get(f"/api/patients/{pid}/whatsapp").json()["modelos"] if m["chave"] == "boas-vindas")
    assert "questionário" not in zap["texto"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert api.get(f"/api/c/{SLUG['s']}/convites/{token}").json()["depois"]["questionario"] is False
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "zeca@exemplo.com.br", "senha": "paciente-123"}).status_code == 200
    q = pac.get(f"/api/patients/{pid}").json()["questionario_inicial"]
    assert q["ativo"] is False and q["perguntas"] == []
    assert pac.patch(f"/api/patients/{pid}", json={"anamnese": {"queixa": "x"}}).status_code == 409
    # the answers given before stay for the psychologist
    assert api.get(f"/api/patients/{respondeu}").json()["questionario_inicial"]["respostas"][0]["valor"] == "Mudança de cidade"
    assert api.put("/api/questionario-inicial", json={"ativo": True}).json()["ativo"] is True
    pac.close()
    pac_r.close()


def test_validacao(api):
    padrao = api.get("/api/questionario-inicial").json()["padrao"]
    def put(perguntas):
        return api.put("/api/questionario-inicial", json={"perguntas": perguntas})
    assert put([{**q, "ativa": False} for q in padrao]).status_code == 422          # at least one on, while it is on
    assert put([{"rotulo": f"Pergunta número {i}?"} for i in range(41)]).status_code == 422
    assert put([{"rotulo": "Oi"}]).status_code == 422                               # too short
    assert put([{"rotulo": "x" * 301}]).status_code == 422
    assert put([{"rotulo": "Qual a cor?", "tipo": "escolha", "opcoes": ["Azul"]}]).status_code == 422
    assert put([{"rotulo": "Qual a cor?", "tipo": "desenho"}]).status_code == 422
    assert put([{"chave": "inventada", "rotulo": "Qual a cor?"}]).status_code == 422
    assert put([padrao[0], padrao[0]]).status_code == 422
    # switched off, it can be all off; and back to Navid's form
    assert api.put("/api/questionario-inicial", json={"ativo": False, "perguntas": [{**q, "ativa": False} for q in padrao]}).status_code == 200
    assert api.put("/api/questionario-inicial", json={"ativo": True}).status_code == 422
    r = api.put("/api/questionario-inicial", json={"ativo": True, "perguntas": None})
    assert r.status_code == 200 and r.json()["perguntas"] == padrao


def test_nova_abordagem_traz_as_suas_perguntas(api):
    cfg = api.get("/api/questionario-inicial").json()
    assert api.put("/api/questionario-inicial", json={"perguntas": [q for q in cfg["perguntas"] if q["chave"] != "medicacao"]}).status_code == 200
    with consultorio(), db.tx() as c:
        c.execute("UPDATE profile SET abordagens = ? WHERE id = 1", (json.dumps(["tcc", "psicanalise"]),))
    with consultorio():
        chaves = [q["chave"] for q in questionario_inicial.config()["perguntas"]]
    assert "ab_agora" in chaves and "medicacao" not in chaves and chaves[-1] == "como_chegou"
    with consultorio(), db.tx() as c:
        c.execute("UPDATE profile SET abordagens = ? WHERE id = 1", (json.dumps(["tcc"]),))
    api.put("/api/questionario-inicial", json={"perguntas": None})
