"""The contract with the patient (app/contrato.py): the CFP model filled in with the consultório's and the patient's
data, the few blanks the psychologist fills, sending by hand (the default) or on sign-up, the patient's acceptance
with date, time, version and address, the legal guardian of a minor, and the day's checklist."""
import pytest
from fastapi.testclient import TestClient

from app import central, contrato, db, main

SLUG: dict[str, str] = {}
CAMPOS = {"foro": "São Paulo/SP", "reajuste": "uma vez por ano, em janeiro, pelo IPCA", "aviso_encerramento": "15 dias",
          "prazo_resposta": "em até 1 dia útil"}


def consultorio():
    return db.usar(central.caminho(SLUG["c"]))


def sql(q: str, *args):
    with consultorio():
        with db.tx() as c:
            c.execute(q, args)


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/123456", "email": "contrato@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Espaço Lívia Prado"})
        assert r.status_code == 200, r.text
        SLUG["c"] = r.json()["slug"]
        c.put("/api/profile", json={"telefone": "11987654321", "cidade": "São Paulo", "email": "livia@exemplo.com.br", "valor_sessao": 180})
        yield c


def paciente(api, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def entra(api, pid: int, email: str) -> TestClient:
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['c']}/convites/{token}", json={"email": email, "senha": "senha-do-paciente"}).status_code == 200
    return pac


def test_modelo_cfp_campos_e_previa(api):
    m = api.get("/api/contrato").json()
    assert m["texto"] == contrato.MODELO and not m["proprio"] and m["auto"] is False and m["versao"] == 1
    for trecho in ("Resolução CFP 09/2024", "artigos 9º e 10", "01/2009 e 06/2019", "5 anos", "CVV, ligue 188", "SAMU, ligue 192",
                   "Lei 13.709/2018", "Receita Saúde", "Estatuto da Criança e do Adolescente", "foro da comarca"):
        assert trecho in contrato.MODELO, trecho
    assert "—" not in contrato.MODELO and "–" not in contrato.MODELO
    # only what the profile can't give: the contract's own blanks (the address only for in-person care)
    assert [c["chave"] for c in m["pedir"]] == ["foro", "reajuste", "aviso_encerramento", "prazo_resposta"]
    assert m["faltam"] == ["foro", "reajuste", "aviso_encerramento", "prazo_resposta"]
    p = api.post("/api/contrato/previa", json={}).json()
    texto = "".join(x["t"] for x in p["pecas"])
    assert "Lívia Prado" in texto and "CRP 06/123456" in texto and "Espaço Lívia Prado" in texto and "(11) 98765-4321" in texto
    assert "Ana Clara Ribeiro" in texto and "529.982.247-25" in texto and "50 minutos" in texto and "24 horas" in texto and "R$ 180" in texto
    assert "Responsável legal" not in texto and "presenciais" not in texto   # an adult, online only
    assert {f["chave"] for f in p["faltam"]} == set(CAMPOS)
    # the minor: the guardian's clause, and the ECA
    p = api.post("/api/contrato/previa", json={"exemplo": "menor", "campos": CAMPOS}).json()
    texto = "".join(x["t"] for x in p["pecas"])
    assert p["menor"] and "Responsável legal: Carla Alves" in texto and "O(a) responsável legal declara" in texto and p["faltam"] == [
        {"chave": "cpf_paciente", "rotulo": "CPF do paciente", "grupo": "paciente", "dica": ""}]
    # in person too: the address comes in, and asked while the profile doesn't have it
    sql("UPDATE profile SET modalidade = 'ambos' WHERE id = 1")
    assert "endereco_consultorio" in api.get("/api/contrato").json()["faltam"]
    api.put("/api/profile", json={"end_logradouro": "Rua Domingos de Morais, 100", "end_bairro": "Vila Mariana", "end_uf": "SP", "end_cep": "04010000"})
    texto = "".join(x["t"] for x in api.post("/api/contrato/previa", json={}).json()["pecas"])
    assert "Rua Domingos de Morais, 100, Vila Mariana, São Paulo/SP, CEP 04010-000" in texto and "ou presenciais" in texto
    sql("UPDATE profile SET modalidade = 'online' WHERE id = 1")
    assert api.put("/api/contrato", json={"texto": "x" * 20001}).status_code == 422


def test_envio_manual_por_padrao_e_aceite(api):
    pid = paciente(api, "Marina Souza", cpf="52998224725", frequencia="quinzenal", forma_pagamento="pix", dia_pagamento="10")
    eu = api.get(f"/api/patients/{pid}").json()
    assert eu["contrato_pendente"] is False and eu["contrato_atual"] is None   # nothing sent on its own
    d = api.get(f"/api/patients/{pid}/contrato").json()
    assert d["situacao"]["estado"] == "nao_enviado" and {f["chave"] for f in d["faltam_consultorio"]} == set(CAMPOS)
    r = api.post(f"/api/patients/{pid}/contrato/enviar", json={})
    assert r.status_code == 422 and r.json()["detail"].startswith("Antes de enviar, complete no contrato: reajuste do valor") and "foro (comarca)" in r.json()["detail"]
    m = api.put("/api/contrato", json={"campos": CAMPOS}).json()
    assert m["faltam"] == [] and m["versao"] == 1   # nothing went out yet: still the first version
    d = api.post(f"/api/patients/{pid}/contrato/enviar", json={}).json()
    s = d["situacao"]
    assert s["estado"] == "enviado" and s["pendente"]["via"] == "manual" and s["pendente"]["versao"] == 1
    assert "Paciente: Marina Souza. CPF: 529.982.247-25." in s["pendente"]["texto"] and "frequência quinzenal" in s["pendente"]["texto"]
    assert "pago por Pix, até o dia 10 de cada mês" in s["pendente"]["texto"] and "comarca de São Paulo/SP" in s["pendente"]["texto"]
    assert "Endereço: não informado." in s["pendente"]["texto"]   # a blank of the patient's own does not hold the sending
    with consultorio():
        msg = db.row("SELECT * FROM outbox WHERE patient_id = ? AND origem = 'contrato'", pid)
    assert msg["texto"] == "Oi, Marina. Lívia Prado enviou o contrato de atendimento para você ler e aceitar. Ele está no seu acesso e leva poucos minutos."

    pac = entra(api, pid, "marina@teste.com")
    eu = pac.get(f"/api/patients/{pid}").json()
    assert eu["contrato_pendente"] is True and eu["contrato_atual"]["id"] == s["pendente"]["id"] and eu["contrato_texto"] == s["pendente"]["texto"]
    assert pac.get(f"/api/patients/{pid}/espaco").json()["contrato"] is True
    assert pac.get(f"/api/patients/{pid}/contrato").status_code == 403          # the psychologist's view of it
    assert pac.post(f"/api/patients/{pid}/contrato/enviar", json={}).status_code == 403
    assert api.post(f"/api/patients/{pid}/contrato/aceitar", json={}).status_code == 403   # only the patient accepts
    assert pac.post(f"/api/patients/{pid}/contrato/aceitar", json={"id": 999}).status_code == 409
    r = pac.post(f"/api/patients/{pid}/contrato/aceitar", json={"id": eu["contrato_atual"]["id"]}, headers={"user-agent": "Celular de teste"})
    assert r.status_code == 200 and r.json()["aceito_em"].startswith("2026-10-05T13:00")
    eu = pac.get(f"/api/patients/{pid}").json()
    assert eu["contrato_pendente"] is False and eu["contrato_aceito_em"] == r.json()["aceito_em"]
    assert [c["aceito_por"] for c in eu["contratos_aceitos"]] == ["Marina Souza"] and "Marina Souza" in eu["contratos_aceitos"][0]["texto"]
    assert pac.get(f"/api/patients/{pid}/espaco").json()["documentos"] == 1      # in Documentos, to read again
    assert pac.post(f"/api/patients/{pid}/contrato/aceitar", json={}).status_code == 409
    h = api.get(f"/api/patients/{pid}/contrato").json()
    assert h["situacao"]["estado"] == "aceito" and not h["situacao"]["desatualizado"]
    assert h["historico"][0]["aceito_ip"] == "testclient" and h["historico"][0]["aceito_por"] == "Marina Souza"
    with consultorio():
        assert db.value("SELECT aceito_agente FROM contratos WHERE id = ?", h["historico"][0]["id"]) == "Celular de teste"

    # the model changes: a new version, sent only when the psychologist says so
    m = api.put("/api/contrato", json={"texto": contrato.MODELO + "\n\nCláusula extra sobre férias."}).json()
    assert m["versao"] == 2 and m["proprio"] and m["pacientes"]["faltam"] == 1
    h = api.get(f"/api/patients/{pid}/contrato").json()
    assert h["situacao"]["estado"] == "aceito" and h["situacao"]["desatualizado"] is True
    assert pac.get(f"/api/patients/{pid}").json()["contrato_pendente"] is False
    d = api.post(f"/api/patients/{pid}/contrato/enviar", json={}).json()
    assert d["situacao"]["pendente"]["versao"] == 2 and "Cláusula extra sobre férias." in d["situacao"]["pendente"]["texto"]
    assert pac.patch(f"/api/patients/{pid}", json={"contrato": True}).json()["contrato_pendente"] is False   # the first app's way
    assert [c["versao"] for c in pac.get(f"/api/patients/{pid}").json()["contratos_aceitos"]] == [2, 1]
    api.put("/api/contrato", json={"texto": contrato.MODELO})
    assert api.get("/api/contrato").json()["proprio"] is False


def test_ajuste_so_para_um_paciente_e_menor(api):
    pid = paciente(api, "Pedro Alves", nascimento="2014-08-20")
    api.patch(f"/api/patients/{pid}", json={"responsavel_nome": "Carla Alves", "responsavel_cpf": "52998224725"})
    d = api.put(f"/api/patients/{pid}/contrato", json={"texto": "Contrato de {nome_paciente}.\n[[menor]]Responsável: {responsavel_nome}.[[/menor]]"}).json()
    assert d["ajustado"] and "".join(x["t"] for x in d["pecas"]) == "Contrato de Pedro Alves.\nResponsável: Carla Alves."
    d = api.post(f"/api/patients/{pid}/contrato/enviar", json={}).json()
    assert d["situacao"]["pendente"]["menor"] == 1 and d["situacao"]["pendente"]["ajustado"] == 1
    pac = entra(api, pid, "carla@teste.com")
    cid = pac.get(f"/api/patients/{pid}").json()["contrato_atual"]["id"]
    r = pac.post(f"/api/patients/{pid}/contrato/aceitar", json={"id": cid})
    assert r.status_code == 422 and "responsável legal" in r.json()["detail"]
    assert pac.post(f"/api/patients/{pid}/contrato/aceitar", json={"id": cid, "responsavel_nome": "Carla Alves"}).status_code == 200
    assert pac.get(f"/api/patients/{pid}").json()["contratos_aceitos"][0]["aceito_por"] == "Carla Alves (responsável legal)"
    # sent before the guardian was in the record: the accepted text names who accepted
    outro = paciente(api, "Lia Alves", nascimento="2015-01-10")
    api.post(f"/api/patients/{outro}/contrato/enviar", json={})
    pac2 = entra(api, outro, "lia.resp@teste.com")
    cid = pac2.get(f"/api/patients/{outro}").json()["contrato_atual"]["id"]
    assert pac2.post(f"/api/patients/{outro}/contrato/aceitar", json={"id": cid, "responsavel_nome": "Rui Alves"}).status_code == 200
    eu = pac2.get(f"/api/patients/{outro}").json()
    assert "Responsável legal: Rui Alves." in eu["contratos_aceitos"][0]["texto"] and eu["responsavel_nome"] == "Rui Alves"
    # a change in the model doesn't reach a contract of their own
    api.put("/api/contrato", json={"campos": {**CAMPOS, "foro": "Campinas/SP"}})
    assert api.get(f"/api/patients/{pid}/contrato").json()["situacao"]["desatualizado"] is False
    api.put("/api/contrato", json={"campos": CAMPOS})
    assert api.put(f"/api/patients/{pid}/contrato", json={"texto": ""}).json()["ajustado"] is False
    assert api.get(f"/api/patients/{pid}/contrato").json()["situacao"]["desatualizado"] is True   # back to the model, newer


def test_envio_automatico_e_para_todos(api):
    antes = paciente(api, "Bruno Tavares")
    m = api.put("/api/contrato", json={"auto": True}).json()
    assert m["auto"] is True
    novo = paciente(api, "Clara Nunes")
    d = api.get(f"/api/patients/{novo}/contrato").json()
    assert d["situacao"]["estado"] == "enviado" and d["situacao"]["pendente"]["via"] == "automatico"
    with consultorio():   # the sign-up message already says the contract is there: no second message
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'contrato'", novo) == 0
    assert api.get(f"/api/patients/{antes}/contrato").json()["situacao"]["estado"] == "nao_enviado"
    api.post(f"/api/patients/{antes}/convite", json={})   # an older patient's invite brings it along
    assert api.get(f"/api/patients/{antes}/contrato").json()["situacao"]["estado"] == "enviado"
    api.put("/api/contrato", json={"auto": False})

    sem = paciente(api, "Dora Melo")
    falta = api.get("/api/contrato").json()["pacientes"]["faltam"]
    assert falta >= 1
    r = api.post("/api/contrato/enviar-todos", json={}).json()
    assert r["enviados"] == falta and r["pacientes"]["faltam"] == 0
    assert api.get(f"/api/patients/{sem}/contrato").json()["situacao"]["pendente"]["via"] == "todos"
    assert api.post("/api/contrato/enviar-todos", json={}).json()["enviados"] == 0   # nobody twice
    api.put("/api/contrato", json={"campos": {**CAMPOS, "foro": ""}})
    r = api.post("/api/contrato/enviar-todos", json={})
    assert r.status_code == 422 and "foro" in r.json()["detail"]
    api.put("/api/contrato", json={"campos": CAMPOS})


def test_pendencia_do_dia_diz_o_passo_que_falta(api):
    pid = paciente(api, "Elisa Rocha")
    with consultorio():
        with db.tx() as c:
            c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-06T10:00', 50, 'agendada')", (pid,))
    item = {i["chave"]: i for g in api.get("/api/pendencias").json()["grupos"] for i in g["itens"]}[f"contrato:{pid}"]
    assert item["titulo"] == "Contrato de Elisa Rocha sem aceite" and "ainda não foi enviado" in item["texto"]
    assert item["acao"]["tipo"] == "post" and item["acao"]["url"] == f"/patients/{pid}/contrato/enviar"
    assert api.post(item["acao"]["url"].join(["/api", ""]), json={}).status_code == 200
    item = {i["chave"]: i for g in api.get("/api/pendencias").json()["grupos"] for i in g["itens"]}[f"contrato:{pid}"]
    assert "ainda não tem acesso ao app" in item["texto"] and item["acao"]["tipo"] == "link"
