"""The contract with the patient (app/contrato.py): the CFP model filled in with the consultório's and the patient's
data, the few blanks the psychologist fills, sending by hand (the default) or on sign-up, the patient's acceptance
with date, time, version and address, the legal guardian of a minor, and the day's checklist."""
import base64
import io
import json
import re
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, contrato, contrato_folha, db, ia, main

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
    # Marina has no access yet: the message does not say the contract "is in the app"
    assert msg["texto"] == ("Oi, Marina. Lívia Prado enviou o contrato de atendimento para você ler e aceitar. "
                            "Ele aparece no app quando você criar o seu acesso pelo convite.")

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


def test_modelo_com_palavras_antigas_nao_pede_novo_aceite(api):
    """The model reworded by Navid ("consultório" became "clínica"): a contract accepted with the earlier wording is not
    out of date, and a text equal to the earlier wording is the model itself."""
    antigo = contrato.MODELOS_ANTES[0]
    assert "aplicativo do consultório" in antigo and "consultório" not in contrato.MODELO.replace("_consultorio", "")
    pid = paciente(api, "Otávio Lins")
    api.put("/api/contrato", json={"campos": CAMPOS})
    cid = api.post(f"/api/patients/{pid}/contrato/enviar", json={}).json()["situacao"]["pendente"]["id"]
    with consultorio():
        pac, p = db.row("SELECT * FROM patients WHERE id = ?", pid), db.row("SELECT * FROM profile WHERE id = 1")
        velha = contrato.assinatura(pac, p, antigo)
    sql("UPDATE contratos SET assinatura = ? WHERE id = ?", velha, cid)   # as if it went out before the new wording
    assert api.get(f"/api/patients/{pid}/contrato").json()["situacao"]["desatualizado"] is False
    sql("UPDATE contratos SET assinatura = 'outra' WHERE id = ?", cid)
    assert api.get(f"/api/patients/{pid}/contrato").json()["situacao"]["desatualizado"] is True
    m = api.put("/api/contrato", json={"texto": antigo}).json()
    assert m["proprio"] is False and m["texto"] == contrato.MODELO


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
        # the welcome promises the contract only to whom it went
        boas = {p: db.value("SELECT texto FROM outbox WHERE patient_id = ? AND origem = 'cadastro'", p) for p in (antes, novo)}
    assert "o contrato para aceitar" in boas[novo] and "contrato" not in boas[antes]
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


# ------------------------------------------------------------------ on paper: print, PDF and Word
def _docx(r) -> dict[str, str]:
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    assert z.testzip() is None and {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"} <= set(z.namelist())
    return {n: z.read(n).decode() for n in z.namelist()}


def _so_texto(xml: str) -> str:
    return "".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", xml))


def test_folha_para_imprimir_e_word(api):
    api.put("/api/contrato", json={"campos": CAMPOS})
    pid = paciente(api, "Ana Beatriz Lima", cpf="11144477735", frequencia="semanal")
    f = api.get(f"/api/patients/{pid}/contrato/folha").json()
    assert f["titulo"] == "CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS" and f["arquivo"] == "contrato-ana-beatriz-lima.docx"
    assert f["cabecalho"]["consultorio"] == "Espaço Lívia Prado" and "CRP 06/123456" in f["cabecalho"]["linha"]
    tipos = [b["tipo"] for b in f["blocos"]]
    assert tipos[-1] == "data" and [b["pecas"][0]["t"] for b in f["blocos"] if b["tipo"] == "clausula"][:2] == ["1. As partes", "2. O que é contratado"]
    assert [a["nome"] for a in f["assinaturas"]] == ["Lívia Prado", "Ana Beatriz Lima"] and f["assinaturas"][1]["papel"] == "Paciente, CPF 111.444.777-35"
    assert f["aceite"] == "" and any(p.get("falta") for b in f["blocos"] for p in b["pecas"])   # the address: a line to fill by hand
    r = api.get(f"/api/patients/{pid}/contrato/word")
    assert 'filename="contrato-ana-beatriz-lima.docx"' in r.headers["content-disposition"]
    partes = _docx(r)
    doc = partes["word/document.xml"]
    titulo = re.search(r"<w:p>((?:(?!</w:p>).)*CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS(?:(?!</w:p>).)*)</w:p>", doc).group(1)
    assert '<w:jc w:val="center"/>' in titulo and "<w:b/>" in titulo
    texto = _so_texto(doc)
    assert "Ana Beatriz Lima" in texto and "{" not in texto and "[[" not in texto and "não informado" not in texto and "____" in texto
    assert '<w:jc w:val="both"/>' in doc and "Espaço Lívia Prado" in _so_texto(partes["word/header1.xml"])

    # accepted in the app: the version accepted, with the line that says when, and the patient keeps it
    api.post(f"/api/patients/{pid}/contrato/enviar", json={})
    pac = entra(api, pid, "ana.beatriz@teste.com")
    cid = pac.get(f"/api/patients/{pid}").json()["contrato_atual"]["id"]
    assert pac.get(f"/api/patients/{pid}/contrato/folha?id={cid}").status_code == 200   # the one waiting, to read on paper
    assert pac.get(f"/api/patients/{pid}/contrato/folha").status_code == 404           # today's draft is the psychologist's
    pac.post(f"/api/patients/{pid}/contrato/aceitar", json={"id": cid})
    f = pac.get(f"/api/patients/{pid}/contrato/folha?id={cid}").json()
    assert f["aceite"].startswith("Aceito eletronicamente no aplicativo da clínica por Ana Beatriz Lima, em 05/10/2026 às 13:00, versão")
    assert "Endereço: não informado." in "".join(p["t"] for b in f["blocos"] for p in b["pecas"])   # exactly the text accepted
    texto = _so_texto(_docx(pac.get(f"/api/patients/{pid}/contrato/word?id={cid}"))["word/document.xml"])
    assert "Aceito eletronicamente" in texto and "Ana Beatriz Lima" in texto
    outro = paciente(api, "Outro Paciente")
    assert pac.get(f"/api/patients/{outro}/contrato/word").status_code == 403

    # the model's preview, unsaved, with a minor: the guardian signs; a made-up {word} is a blank, never a code
    f = api.post("/api/contrato/folha", json={"texto": "Contrato simples\nPaciente: {nome_paciente}. Escola: {escola}.", "exemplo": "menor"}).json()
    assert f["titulo"] == "CONTRATO SIMPLES" and f["blocos"][-1]["tipo"] == "data" and f["assinaturas"][1] == {
        "nome": "Carla Alves", "papel": "Responsável legal por Pedro Henrique Alves, CPF 529.982.247-25"}
    texto = _so_texto(_docx(api.post("/api/contrato/word", json={"texto": "Paciente: {nome_paciente}. Escola: {escola}. [[menor]]Só menor.[[/menor]]"}))["word/document.xml"])
    assert "Ana Clara Ribeiro" in texto and "{" not in texto and "Só menor" not in texto and "CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS" in texto


def test_bloco_dentro_de_outro():
    t = "A[[menor]] B[[online]] C[[/online]][[/menor]]."
    assert contrato.texto_final(contrato.montar(t, {"_modalidade": "online"}, contrato.EXEMPLOS["menor"])) == "A B C."
    assert contrato.texto_final(contrato.montar(t, {"_modalidade": "online"}, contrato.EXEMPLOS["adulto"])) == "A."


# ------------------------------------------------------------------ importing the psychologist's own contract
@pytest.fixture
def ia_falsa(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    pedidos: list[dict] = []
    resposta: dict = {}

    def enviar(**kw):
        pedidos.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(resposta, ensure_ascii=False))], stop_reason="end_turn",
                               model=kw["model"], usage=SimpleNamespace(input_tokens=4000, output_tokens=3000, cache_read_input_tokens=0,
                                                                        cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(pedidos=pedidos, resposta=resposta)


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


MEU = ("CONTRATO TERAPÊUTICO\n\n1. Partes\nEu, {nome_psicologo}, CRP {crp}, atendo {nome_paciente}, CPF {cpf_paciente}, mãe {nome_da_mae}.\n"
       "[[menor]]O responsável {responsavel_nome} acompanha.[[/menor]]\n[[foo]]Texto de um bloco que não existe.[[/foo]]\n"
       "[[online]]Sessões por vídeo, sem fim.\n\n2. Valor\nCada sessão custa {valor_sessao}, pago {dia_pagamento}. {psicologo} reajusta todo ano. "
       "Faltas sem aviso de {antecedencia_cancelamento} são cobradas. [[particular]][[/particular]]\n\n\n\n{cidade}, {data_hoje}.")


def test_importar_meu_contrato_com_ia(api, ia_falsa):
    cota = lambda: api.get("/api/ia/cotas").json()["recursos"]["contrato"]
    c = cota()
    assert c["gratis"] == 3 and c["periodo"] == "mes" and c["para"] == "para importar o contrato"
    antes = c["restantes"]
    ia_falsa.resposta.update({"encontrou": True, "modelo": MEU, "avisos": ["Falta a cláusula de sigilo — veja o modelo do Navid.", ""]})
    # a Word file of their own (written here with the same Word writer)
    meu_word = contrato_folha.docx(contrato_folha.folha([{"t": "Contrato\nEu, Marta Silva, CRP 06/1, atendo João.\nValor: R$ 200,00."}], {}, []))
    r = api.post("/api/contrato/ia/importar", json={"nome": "meu contrato.docx", "dados": _b64(meu_word)})
    assert r.status_code == 200, r.text
    d = r.json()
    lido = ia_falsa.pedidos[-1]["messages"][0]["content"]
    assert lido[1]["type"] == "document" and lido[1]["source"]["type"] == "text" and "Marta Silva, CRP 06/1" in lido[1]["source"]["data"]
    assert "{nome_paciente}" in lido[0]["text"] and "{responsavel_cpf}" in lido[0]["text"]   # the fields it may use
    t = d["texto"]
    assert "{nome_paciente}" in t and "{cpf_paciente}" in t and "{psicologo}" not in t and "{nome_psicologo} reajusta" in t   # the old word, the new name
    assert "{nome_da_mae}" not in t and "mãe ________." in t                     # an unknown field becomes a blank
    assert "[[menor]]O responsável {responsavel_nome} acompanha.[[/menor]]" in t
    assert "[[foo]]" not in t and "Texto de um bloco que não existe." in t       # an unknown block: its text stays
    assert "[[online]]" not in t and "Sessões por vídeo" in t                     # one left open
    assert "[[particular]]" not in t and "\n\n\n" not in t
    assert d["avisos"][0] == "Falta a cláusula de sigilo, veja o modelo do Navid." and any("nome_da_mae" in a for a in d["avisos"])
    assert all("—" not in a for a in d["avisos"])
    assert cota()["restantes"] == antes - 1
    # nothing saved: it is a draft for the editor; the preview reads it
    assert api.get("/api/contrato").json()["texto"] != t
    p = api.post("/api/contrato/previa", json={"texto": t, "exemplo": "menor"}).json()
    assert "O responsável Carla Alves acompanha." in "".join(x["t"] for x in p["pecas"])

    # what is not a contract does not spend a request
    ia_falsa.resposta.update({"encontrou": False, "modelo": "", "avisos": ["É uma receita de bolo."]})
    r = api.post("/api/contrato/ia/importar", json={"nome": "bolo.txt", "dados": _b64("Receita de bolo de cenoura com cobertura.".encode() * 3)})
    assert r.status_code == 422 and r.json()["detail"] == "Não achei um contrato nesse arquivo. É uma receita de bolo."
    assert cota()["restantes"] == antes - 1

    # a photo goes as an image, a PDF as a document
    ia_falsa.resposta.update({"encontrou": True, "modelo": MEU, "avisos": []})
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
    assert api.post("/api/contrato/ia/importar", json={"nome": "foto.png", "dados": _b64(png)}).status_code == 200
    assert ia_falsa.pedidos[-1]["messages"][0]["content"][1]["source"]["media_type"] == "image/png"
    pdf = b"%PDF-1.4\n1 0 obj << /Type /Page >> endobj\ntrailer << >>\n%%EOF"
    assert api.post("/api/contrato/ia/importar", json={"nome": "c.pdf", "dados": "data:application/pdf;base64," + _b64(pdf)}).status_code == 200
    assert ia_falsa.pedidos[-1]["messages"][0]["content"][1]["source"]["media_type"] == "application/pdf"
    assert cota()["restantes"] == antes - 3
    if antes == 3:  # the month's free ones are gone: the screen offers to buy more
        r = api.post("/api/contrato/ia/importar", json={"nome": "a.txt", "dados": _b64(MEU.encode())})
        assert r.status_code == 402 and r.json()["cota"] == "contrato"


def test_importar_erros(api, ia_falsa, monkeypatch):
    n = len(ia_falsa.pedidos)
    r = api.post("/api/contrato/ia/importar", json={"nome": "x.bin", "dados": _b64(b"\x00\x01\x02" * 50)})
    assert r.status_code == 422 and "foto (JPG, PNG ou WEBP)" in r.json()["detail"]
    r = api.post("/api/contrato/ia/importar", json={"nome": "antigo.doc", "dados": _b64(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 50)})
    assert r.status_code == 422 and "Word antigo (.doc)" in r.json()["detail"]
    assert api.post("/api/contrato/ia/importar", json={"nome": "x.txt", "dados": "não é base64!"}).status_code == 422
    assert api.post("/api/contrato/ia/importar", json={"nome": "x.txt", "dados": ""}).json()["detail"] == "O arquivo está vazio."
    assert len(ia_falsa.pedidos) == n   # none of them reached the AI
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert api.get("/api/contrato").json()["ia"] is False
    r = api.post("/api/contrato/ia/importar", json={"nome": "a.txt", "dados": _b64(MEU.encode())})
    assert r.status_code == 503 and "A IA ainda não foi ligada" in r.json()["detail"]


def test_pagamento_em_branco_nao_quebra_a_frase(api):
    """A patient without the payment terms yet: the text reads "a combinar", not "pago por não informado, não informado",
    and the screen still lists them as missing."""
    api.put("/api/contrato", json={"campos": CAMPOS})
    pid = paciente(api, "Davi Branco", cpf="39053344705")
    d = api.post(f"/api/patients/{pid}/contrato/enviar", json={}).json()
    texto = d["situacao"]["pendente"]["texto"]
    assert "pago por forma a combinar, em data a combinar." in texto and "pago por não informado" not in texto
    assert {"forma_pagamento", "dia_pagamento"} <= {f["chave"] for f in api.get(f"/api/patients/{pid}/contrato").json()["faltam"]}
