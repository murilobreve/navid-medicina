"""The documents of the CFP (app/documentos.py, app/documentos_ia.py): a ready model of each kind of the Resolução CFP
nº 06/2019 filled with the patient's data, the declaração kept free of clinical content, the AI's draft from the
patient's record, the psychologist's own model, and the issued document on paper and in Word."""
import base64
import io
import json
import re
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, db, documentos, ia, main

SLUG: dict[str, str] = {}


def sql(q: str, *args):
    with db.usar(central.caminho(SLUG["c"])):
        with db.tx() as c:
            c.execute(q, args)


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/123456", "email": "documentos@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Espaço Lívia Prado"})
        assert r.status_code == 200, r.text
        SLUG["c"] = r.json()["slug"]
        c.put("/api/profile", json={"telefone": "11987654321", "cidade": "São Paulo", "email": "livia@exemplo.com.br"})
        yield c


@pytest.fixture(scope="module")
def pid(api):
    r = api.post("/api/patients", json={"nome": "Marcos Vieira", "telefone": "11987654321", "cpf": "52998224725", "nascimento": "1990-04-02"})
    assert r.status_code == 200, r.text
    p = r.json()["id"]
    for i, d in enumerate(("2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22")):
        sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'realizada')", p, f"{d}T19:00")
        sql("INSERT INTO notes (patient_id, data, texto, criada_em, rascunho) VALUES (?, ?, ?, ?, 0)", p, d,
            f"Sessão {i + 1}: trabalhou a rotina de sono e o retorno ao trabalho.", f"{d}T20:00")
    sql("INSERT INTO notes (patient_id, data, texto, criada_em, rascunho) VALUES (?, ?, ?, ?, 1)", p, "2026-09-29", "Rascunho que não vai.", "2026-09-29T20:00")
    sql("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'PHQ-9', 14, '[]', '2026-09-08')", p)
    sql("UPDATE patients SET demanda = 'Insônia e afastamento do trabalho.' WHERE id = ?", p)
    return p


def _texto(previa: dict) -> str:
    return "".join(x["t"] for x in previa["pecas"])


def test_cada_tipo_tem_modelo_pronto_sem_codigos(api, pid):
    cat = api.get("/api/documentos/tipos").json()
    chaves = [t["chave"] for t in cat["tipos"]]
    assert chaves == ["declaracao", "atestado", "relatorio", "multiprofissional", "laudo", "parecer", "encaminhamento", "comprovante", "carta"]
    por = {t["chave"]: t for t in cat["tipos"]}
    assert por["laudo"]["nome"] == "Laudo (avaliação psicológica)" and "avaliação psicológica não é um documento" in por["laudo"]["instrucoes"]["resumo"]
    assert "SATEPSI" in " ".join(por["laudo"]["instrucoes"]["cuidados"]) and "31/2022" in por["laudo"]["instrucoes"]["norma"]
    assert por["declaracao"]["ia"] is False and por["laudo"]["ia"] and por["declaracao"]["visivel"] and not por["laudo"]["visivel"]
    assert any("5 anos" in g for g in cat["gerais"]) and all("—" not in json.dumps(t, ensure_ascii=False) for t in cat["tipos"])
    for k in chaves:
        p = api.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": k, "campos": {"finalidade": "apresentação no trabalho"}}).json()
        t = _texto(p)
        assert "{" not in t and "[[" not in t, k
        assert "Marcos Vieira" in t or k in ("parecer", "carta"), k
    decl = _texto(api.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "declaracao", "campos": {"finalidade": "apresentação no trabalho"}}).json())
    assert decl.startswith("DECLARAÇÃO") and "CPF 529.982.247-25" in decl and "desde 01/09/2026" in decl and "às terças-feiras, às 19h" in decl
    laudo = api.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "laudo"}).json()
    assert {f["chave"] for f in laudo["faltam"]} == {"solicitante", "finalidade"} and laudo["completar"]
    assert "6. Referências" in _texto(laudo) and "36 anos" in _texto(laudo)


def test_declaracao_sem_conteudo_clinico(api, pid):
    # not drafted by the AI, and a symptom, a diagnosis or a CID in the text is refused
    r = api.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "declaracao"})
    assert r.status_code == 422 and "sem conteúdo clínico" in r.json()["detail"]
    modelo = documentos.TIPOS["declaracao"]["modelo"].replace("[[/menor]]", "[[/menor]] Por quadro de ansiedade (CID F41.1).")
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "modelo": modelo, "campos": {"finalidade": "trabalho"}})
    assert r.status_code == 422 and "não pode trazer sintomas" in r.json()["detail"] and "F41.1" in r.json()["detail"]
    # a blank and a gap: nothing is issued
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "modelo": documentos.TIPOS["declaracao"]["modelo"]})
    assert r.status_code == 422 and r.json()["detail"] == "Antes de emitir, preencha: finalidade."
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "atestado", "modelo": documentos.TIPOS["atestado"]["modelo"], "campos": {"finalidade": "x"}})
    assert r.status_code == 422 and "[completar]" in r.json()["detail"]
    # the clinical fields typed for another kind do not go into a declaração
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "modelo": documentos.TIPOS["declaracao"]["modelo"],
                                                           "campos": {"finalidade": "apresentação no trabalho", "solicitante": "a empresa"}})
    assert r.status_code == 200, r.text
    d = api.get(f"/api/documentos/{r.json()['id']}").json()
    assert d["titulo"] == "Declaração" and d["visivel"] == 1 and "a empresa" not in d["texto"] and "{" not in d["texto"]
    assert d["texto"].startswith("DECLARAÇÃO\n\nDeclaro, para fins de apresentação no trabalho, que Marcos Vieira, CPF 529.982.247-25, está em")


@pytest.fixture
def ia_falsa(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    pedidos: list[dict] = []
    resposta: dict = {}

    def enviar(**kw):
        pedidos.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(resposta, ensure_ascii=False))], stop_reason="end_turn",
                               model=kw["model"], usage=SimpleNamespace(input_tokens=6000, output_tokens=2000, cache_read_input_tokens=0,
                                                                        cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(pedidos=pedidos, resposta=resposta)


RASCUNHO = ("RELATÓRIO PSICOLÓGICO\n\n1. Identificação\nAutor(a): {nome_psicologo}, psicólogo(a), CRP {crp}.\nAtendido(a): {nome_paciente}, {nome_da_mae}.\n\n"
            "2. Descrição da demanda\nO(a) paciente buscou atendimento por dificuldades de sono — e afastamento do trabalho.\n\n"
            "3. Procedimento\nForam realizadas {sessoes_realizadas}. [completar: outras pessoas ouvidas]\n\n{cidade}, {data_hoje}.")


def test_rascunho_com_ia_usa_o_prontuario_e_conta_o_pedido(api, pid, ia_falsa):
    cota = lambda: api.get("/api/ia/cotas").json()["recursos"]["documento"]
    c = cota()
    assert c["gratis"] == 10 and c["periodo"] == "mes" and c["para"] == "para documentos"
    antes = c["restantes"]
    m = api.get(f"/api/patients/{pid}/documentos/material").json()
    assert m["evolucoes"] == 4 and m["escalas"] == 1 and m["sessoes"] == 4 and m["demanda"]
    assert api.get(f"/api/patients/{pid}/documentos/material?desde=2026-09-15").json()["evolucoes"] == 2

    ia_falsa.resposta.update({"texto": RASCUNHO, "avisos": ["Confira se a finalidade — o INSS — está certa."]})
    r = api.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "relatorio", "campos": {"solicitante": "o próprio paciente"}, "desde": "2026-09-08"})
    assert r.status_code == 200, r.text
    d = r.json()
    lido = "\n".join(b["text"] for b in ia_falsa.pedidos[-1]["messages"][0]["content"])
    assert "Sessão 2: trabalhou a rotina de sono" in lido and "Sessão 1:" not in lido and "Rascunho que não vai" not in lido   # since the date, finished only
    assert "PHQ-9, 08/09/2026: 14 pontos" in lido and "Insônia e afastamento do trabalho." in lido and "Relatório psicológico" in lido
    assert "Marcos Vieira" not in lido and "52998224725" not in lido and "529.982.247-25" not in lido   # never the name nor the CPF
    t = d["texto"]
    assert "{nome_paciente}" in t and "{nome_da_mae}" not in t and "—" not in t and "[completar: outras pessoas ouvidas]" in t
    assert any("finalidade" in a.lower() for a in d["avisos"]) and all("—" not in a for a in d["avisos"])
    assert d["usado"]["evolucoes"] == 3 and cota()["restantes"] == antes - 1
    # the draft goes through the same preview, filled in; nothing was issued
    p = api.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "relatorio", "texto": t}).json()
    assert "Atendido(a): Marcos Vieira" in _texto(p) and "4 sessões realizadas" in _texto(p)
    assert not [x for x in api.get(f"/api/patients/{pid}").json()["documentos"] if x["tipo"] == "relatorio"]

    # a laudo with no instrument in the period says so
    ia_falsa.resposta.update({"texto": RASCUNHO.replace("RELATÓRIO", "LAUDO"), "avisos": []})
    d = api.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "laudo", "campos": {"finalidade": "x", "solicitante": "y"}, "desde": "2026-09-20"}).json()
    assert any("Nenhum instrumento" in a for a in d["avisos"])
    # an answer with no document does not count
    n = cota()["restantes"]
    ia_falsa.resposta.update({"texto": "", "avisos": []})
    assert api.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "atestado"}).status_code == 502
    assert cota()["restantes"] == n


def test_importar_e_salvar_o_meu_modelo(api, pid, ia_falsa):
    meu = "LAUDO PSICOLÓGICO\n\n1. Identificação\nAvaliado: {nome_paciente}. Solicitante: {solicitante}. Escola: {escola}.\n[[foo]]Bloco estranho.[[/foo]]\n\n{cidade}, {data_hoje}."
    ia_falsa.resposta.update({"encontrou": True, "modelo": meu, "avisos": ["Faltam as Referências, obrigatórias no laudo."]})
    r = api.post("/api/documentos/modelos/laudo/importar", json={"nome": "meu laudo.txt", "dados": base64.b64encode(
        "LAUDO PSICOLÓGICO\nAvaliado: João da Silva. Solicitante: escola.".encode() * 3).decode()})
    assert r.status_code == 200, r.text
    d = r.json()
    assert "Laudo psicológico" in ia_falsa.pedidos[-1]["messages"][0]["content"][0]["text"]
    assert "{nome_paciente}" in d["texto"] and "{escola}" not in d["texto"] and "[[foo]]" not in d["texto"] and "Bloco estranho." in d["texto"]
    assert d["avisos"][0].startswith("Faltam as Referências")
    assert api.post("/api/documentos/modelos/receita/importar", json={"nome": "x.txt", "dados": ""}).status_code == 422
    # saved as the model of this kind: the tab starts from it; "Voltar ao modelo do Navid" brings the platform's back
    cat = api.put("/api/documentos/modelos/laudo", json={"texto": d["texto"]}).json()
    laudo = {t["chave"]: t for t in cat["tipos"]}["laudo"]
    assert laudo["proprio"] and laudo["modelo"] == d["texto"]
    assert "Avaliado: Marcos Vieira" in _texto(api.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "laudo"}).json())
    cat = api.put("/api/documentos/modelos/laudo", json={"texto": ""}).json()
    assert not {t["chave"]: t for t in cat["tipos"]}["laudo"]["proprio"]


def _docx(r) -> dict[str, str]:
    assert r.status_code == 200, r.text
    z = zipfile.ZipFile(io.BytesIO(r.content))
    assert z.testzip() is None
    return {n: z.read(n).decode() for n in z.namelist()}


def test_laudo_emitido_no_papel_e_em_word(api, pid):
    modelo = ("LAUDO PSICOLÓGICO\n\n1. Identificação\nAutor(a): {nome_psicologo}, psicólogo(a), CRP {crp}.\nInteressado(a): {solicitante}.\n"
              "Assunto: {finalidade}.\nAvaliado(a): {nome_paciente}, {idade_paciente}.\n\n2. Descrição da demanda\nAvaliação pedida pela empresa.\n\n"
              "6. Referências\nCFP. Resolução nº 31/2022.\n\n{cidade}, {data_hoje}.")
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "laudo", "modelo": modelo, "campos": {"solicitante": "a empresa", "finalidade": "retorno ao trabalho"}})
    assert r.status_code == 200, r.text
    did = r.json()["id"]
    d = api.get(f"/api/documentos/{did}").json()
    assert d["titulo"] == "Laudo psicológico" and d["visivel"] == 0 and "{" not in d["texto"]
    f = api.get(f"/api/documentos/{did}/folha").json()
    assert f["titulo"] == "LAUDO PSICOLÓGICO" and f["blocos"][-1]["tipo"] == "data"
    assert [b["pecas"][0]["t"] for b in f["blocos"] if b["tipo"] == "clausula"] == ["1. Identificação", "2. Descrição da demanda", "6. Referências"]
    assert f["assinaturas"] == [{"nome": "Lívia Prado", "papel": "Psicólogo(a), CRP 06/123456"}]
    partes = _docx(api.get(f"/api/documentos/{did}/word"))
    texto = "".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", partes["word/document.xml"]))
    assert "LAUDO PSICOLÓGICO" in texto and "Marcos Vieira, 36 anos" in texto and "{" not in texto and "[[" not in texto
    assert "PAGE" in partes["word/footer1.xml"] and "NUMPAGES" in partes["word/footer1.xml"]
    # the patient does not see what was kept only with the psychologist
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['c']}/convites/{token}", json={"email": "marcos@teste.com", "senha": "senha-do-paciente"}).status_code == 200
    assert pac.get(f"/api/documentos/{did}/folha").status_code == 404
    assert pac.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "laudo"}).status_code == 403
    visto = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "laudo", "modelo": modelo, "visivel": True,
                                                              "campos": {"solicitante": "a empresa", "finalidade": "retorno ao trabalho"}}).json()["id"]
    assert pac.get(f"/api/documentos/{visto}/folha").status_code == 200
    # a CFP document reaches the patient to print or keep as PDF, never as an editable Word copy
    assert pac.get(f"/api/documentos/{visto}/word").status_code == 403


def test_relatorio_multiprofissional_assinam_todos(api, pid):
    modelo = "RELATÓRIO MULTIPROFISSIONAL\n\n1. Identificação\nAutores: {nome_psicologo}; {equipe}.\nAtendido(a): {nome_paciente}.\n\n{cidade}, {data_hoje}."
    eq = [{"nome": "Ana Lima", "profissao": "Psiquiatra", "registro": "CRM 12345"}, {"nome": "Rui Melo", "profissao": "Fonoaudiólogo", "registro": ""},
          {"nome": "", "profissao": "sem nome"}]
    did = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "multiprofissional", "modelo": modelo, "equipe": eq}).json()["id"]
    f = api.get(f"/api/documentos/{did}/folha").json()
    assert [a["nome"] for a in f["assinaturas"]] == ["Lívia Prado", "Ana Lima", "Rui Melo"] and f["assinaturas"][1]["papel"] == "Psiquiatra, CRM 12345"
    assert "Autores: Lívia Prado; Ana Lima, Psiquiatra, CRM 12345; e Rui Melo, Fonoaudiólogo." in api.get(f"/api/documentos/{did}").json()["texto"]
    doc = _docx(api.get(f"/api/documentos/{did}/word"))["word/document.xml"]
    assert doc.count("<w:tr>") == 2 and "Rui Melo" in doc   # two signatures a row


def test_nome_social_nos_documentos(api):
    p = api.post("/api/patients", json={"nome": "José Carlos Souza", "telefone": "11987654321"}).json()["id"]
    assert api.patch(f"/api/patients/{p}", json={"nome_social": "Júlia Souza"}).status_code == 200
    t = _texto(api.post(f"/api/patients/{p}/documentos/previa", json={"tipo": "declaracao"}).json())
    assert "que Júlia Souza está em acompanhamento" in t and "José Carlos" not in t and "CPF" not in t
