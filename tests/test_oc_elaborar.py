"""Os arquivos dos documentos de SST e o espaço de elaboração: subir o PDF assinado, a empresa baixar o que foi
liberado, ler um PGR pronto, conferir, levar para as funções, sugerir exames, escrever e emitir o PCMSO."""
import base64
import io
import json
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, db, elaborar, exportar, ia, main
from tests.test_medicina_trabalho import SENHA, _clinica, _empresa, _membro

PDF = (b"%PDF-1.4\n1 0 obj<</Type /Catalog /Pages 2 0 R>>endobj\n2 0 obj<</Type /Pages /Kids [3 0 R] /Count 3>>endobj\n"
       b"3 0 obj<</Type /Page /Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF")
PDF_ASSINADO = PDF.replace(b"%%EOF", b"/ByteRange [0 1 2 3] /SubFilter /ETSI.CAdES.detached\n%%EOF")


def b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


@pytest.fixture
def claude(monkeypatch):
    """The model, faked: answers what the test puts in `resposta`; the work of the background runs at once."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    monkeypatch.setattr(elaborar, "_fundo", lambda f: f())
    e = SimpleNamespace(chamadas=[], resposta={})

    def enviar(**kw):
        e.chamadas.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(e.resposta))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=8, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return e


def _risco(**k) -> dict:
    return {"setor": "Produção", "funcoes": ["Operador de prensa"], "tipo": "fisico", "agente": "Ruído contínuo", "fonte": "Prensas", "lesoes": "Perda auditiva",
            "exposicao": "habitual", "medicao": "88 dB(A)", "limite": "85 dB(A)", "medidas": "Protetor auricular", "probabilidade": 3, "severidade": 4,
            "controle_medico": True, "pagina": 2, **k}


LEITURA = {
    "encontrou": True, "empresa": "Metalúrgica Vale", "cnpj": "", "emitido_em": "2026-02-10", "validade": "", "responsavel": "Eng. Carla Souza", "registro": "CREA 555/SP",
    "funcoes": [{"nome": "OPERADOR DE PRENSA", "setor": "Produção", "descricao": "Texto do PGR", "aptidoes": [], "pagina": 1},
                {"nome": "Soldador", "setor": "Produção", "descricao": "Solda peças.", "aptidoes": ["altura", "inventada"], "pagina": 1},
                {"nome": "Porteiro", "setor": "Portaria", "descricao": "", "aptidoes": [], "pagina": 3},
                {"nome": "Auxiliar", "setor": "Produção", "descricao": "", "aptidoes": [], "pagina": 1},
                {"nome": "Auxiliar", "setor": "Escritório", "descricao": "", "aptidoes": [], "pagina": 1}],
    "riscos": [_risco(funcoes=["Operador de prensa", "Soldador", "Auxiliar"]),
               _risco(funcoes=["Soldador"], tipo="quimico", agente="Fumos metálicos com chumbo", medicao="", probabilidade=9, pagina=2),
               _risco(funcoes=["Soldador"], tipo="acidente", agente="Queimadura", controle_medico=False),
               _risco(setor="Escritório", funcoes=["Auxiliar"], tipo="ausencia", agente="Ausência de risco", controle_medico=True)],
    "acoes": [{"medida": "Enclausurar a prensa", "risco": "Ruído contínuo", "hierarquia": "engenharia", "responsavel": "Manutenção", "prazo": "2027-03-31", "pagina": 3}],
    "avisos": ["A página 4 está ilegível."],
}


def test_subir_o_pdf_assinado_e_a_empresa_baixar():
    c, slug = _clinica("helena.arq1@exemplo.com.br")
    e = _empresa(c)
    did = c.post("/api/oc/sst/documentos", json={"empresa_id": e["id"], "tipo": "ltcat", "emitido_em": "2026-05-01", "responsavel": "Eng. Carla"}).json()["id"]
    url = f"/api/oc/sst/documentos/{did}/arquivos"
    r = c.post(url, json={"nome": "LTCAT assinado (março).pdf", "dados": b64(PDF), "assinado": True, "assinado_por": "Eng. Carla Souza", "assinado_em": "02/05/2026"})
    assert r.status_code == 200, r.text
    a = r.json()["arquivos"][0]
    assert (a["tipo"], a["paginas"], a["assinado"], a["assinado_em"], a["assinatura_digital"]) == ("pdf", 3, True, "2026-05-02", False)
    # a PDF with a digital signature is marked signed on its own
    b = c.post(url, json={"nome": "digital.pdf", "dados": b64(PDF_ASSINADO)}).json()["arquivos"]
    assert b[0]["assinado"] and b[0]["assinatura_digital"]
    # what comes back is what went in, and in the database it is not readable
    volta = c.get(f"{url}/{a['id']}")
    assert volta.content == PDF and volta.headers["content-type"] == "application/pdf" and "inline" in volta.headers["content-disposition"]
    assert "attachment" in c.get(f"{url}/{a['id']}?baixar=1").headers["content-disposition"]
    with db.usar(central.caminho(slug)):
        assert b"%PDF" not in db.value("SELECT dados FROM sst_arquivos WHERE id = ?", a["id"])
    # the list of documents carries its files; editing the document keeps them
    c.patch(f"/api/oc/sst/documentos/{did}", json={"observacao": "revisado"})
    d = c.get(f"/api/oc/sst/documentos?empresa_id={e['id']}").json()["documentos"][0]
    assert len(d["arquivos"]) == 2 and "folha_emitida" not in d
    # refusals in words
    assert c.post(url, json={"nome": "x.exe", "dados": b64(b"MZ\x00\x01\x02" * 40)}).status_code == 422
    assert c.post(url, json={"nome": "x.pdf", "dados": "###"}).status_code == 422
    assert c.post(url, json={"nome": "x.pdf", "dados": ""}).status_code == 422
    assert c.post(url, json={"nome": "x.pdf", "dados": b64(PDF), "assinado": True, "assinado_em": "2027-01-01"}).status_code == 422
    # who does not take care of the documents reads and does not change; a file is only of its own document
    fin = _membro(c, slug, "fin.arq1@exemplo.com.br", "financeiro")
    assert fin.get(f"{url}/{a['id']}").status_code == 200
    assert fin.post(url, json={"nome": "x.pdf", "dados": b64(PDF)}).status_code == 403 and fin.delete(f"{url}/{a['id']}").status_code == 403
    outro = c.post("/api/oc/sst/documentos", json={"empresa_id": e["id"], "tipo": "laudo_pcd", "emitido_em": "2026-05-01"}).json()["id"]
    assert c.get(f"/api/oc/sst/documentos/{outro}/arquivos/{a['id']}").status_code == 404
    pcd = c.post(f"/api/oc/sst/documentos/{outro}/arquivos", json={"nome": "pcd.pdf", "dados": b64(PDF)}).json()["id"]
    assert fin.get(f"/api/oc/sst/documentos/{outro}/arquivos/{pcd}").status_code == 403  # about one person

    # the portal: the released document's files, never a draft's, a hidden one's or another company's
    conv = c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita RH", "email": "rita.arq1@metalvale.com.br", "master": True}).json()
    p = TestClient(main.app)
    assert p.post(f"/api/c/{slug}/empresa/{conv['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    docs = {d["id"]: d for d in p.get("/api/portal/documentos").json()["documentos"]}
    assert [x["nome"] for x in docs[did]["arquivos"]] == ["digital.pdf", "LTCAT assinado (março).pdf"] and docs[outro]["arquivos"] == []
    assert p.get(f"/api/portal/documentos/{did}/arquivos/{a['id']}").content == PDF
    assert p.get(f"/api/portal/documentos/{outro}/arquivos/{pcd}").status_code == 404
    assert p.get(f"/api/oc/sst/documentos/{did}/arquivos/{a['id']}").status_code == 403
    c.patch(f"/api/oc/sst/documentos/{did}", json={"visivel_empresa": False})
    assert p.get(f"/api/portal/documentos/{did}/arquivos/{a['id']}").status_code == 404

    # the clinic's export has the files as they were sent
    with db.usar(central.caminho(slug)):
        z = zipfile.ZipFile(io.BytesIO(exportar.montar()))
    nomes = [n for n in z.namelist() if n.startswith(f"medicina-do-trabalho/documentos/{did}/")]
    assert len(nomes) == 2 and PDF in [z.read(n) for n in nomes]
    assert c.delete(f"{url}/{a['id']}").status_code == 200 and c.get(f"{url}/{a['id']}").status_code == 404


def test_arquivo_grande_passa_e_o_enorme_nao():
    c, _ = _clinica("helena.arq2@exemplo.com.br")
    e = _empresa(c)
    did = c.post("/api/oc/sst/documentos", json={"empresa_id": e["id"], "tipo": "outro"}).json()["id"]
    url = f"/api/oc/sst/documentos/{did}/arquivos"
    assert c.post(url, json={"nome": "g.pdf", "dados": b64(PDF + b"\n" * (12 * 1024 * 1024))}).status_code == 200
    r = c.post(url, json={"nome": "g.pdf", "dados": b64(PDF + b"\n" * (15 * 1024 * 1024))})
    assert r.status_code == 413 and "15 MB" in r.json()["detail"]


def test_do_pgr_pronto_ao_pcmso_emitido(claude):
    c, slug = _clinica("helena.elab1@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo2']}/riscos", json={"riscos": [{"tipo": "ergonomico", "agente": "Postura sentada"}]})
    claude.resposta = LEITURA
    p = c.post(f"/api/oc/empresas/{e['id']}/elaborar/pgr", json={"nome": "PGR 2026.pdf", "dados": b64(PDF)})
    assert p.status_code == 200, p.text
    p = c.get(f"/api/oc/elaborar/pedidos/{p.json()['id']}").json()
    r = p["resultado"]
    assert p["status"] == "pronto" and len(r["funcoes"]) == 5 and r["avisos"] == ["A página 4 está ilegível."]
    assert r["riscos"][1]["probabilidade"] is None  # out of the 1 to 5 scale: not guessed
    assert r["funcoes"][1]["aptidoes"] == ["altura"] and r["riscos"][3]["controle_medico"] is False
    # the file is kept, out of the portal, and nothing went to the company yet
    doc = c.get(f"/api/oc/sst/documentos?empresa_id={e['id']}").json()["documentos"][0]
    assert doc["tipo"] == "pgr" and doc["status"] == "elaboracao" and not doc["visivel_empresa"] and doc["arquivos"][0]["nome"] == "PGR 2026.pdf"
    assert c.get(f"/api/oc/empresas/{e['id']}/pgr").json()["riscos"] == []
    # the request: the file first, no name nor number of the company
    pedido = claude.chamadas[0]["messages"][0]["content"]
    assert pedido[0]["type"] == "document" and "11.222.333" not in json.dumps(pedido[1:])

    # the person leaves the doorman out and corrects a risk
    r["funcoes"][2]["incluir"] = False
    r["riscos"][1]["agente"] = "Fumos metálicos (chumbo)"
    g = c.post(f"/api/oc/elaborar/pedidos/{p['id']}/aplicar", json={"funcoes": r["funcoes"], "riscos": r["riscos"], "acoes": r["acoes"]}).json()
    assert g["novos"] == {"setores": 0, "funcoes": 3, "riscos": 4, "acoes": 1}
    emp = c.get(f"/api/oc/empresas/{e['id']}").json()
    k = {(x["nome"], x["setor_id"]): x for x in emp["cargos"]}
    assert "Porteiro" not in {x["nome"] for x in emp["cargos"]} and len(emp["cargos"]) == 5
    prensa, solda = k[("Operador de prensa", e["setor"])], k[("Soldador", e["setor"])]
    assert prensa["descricao"].startswith("Opera prensa")  # what the clinic wrote stays
    assert {x["agente"] for x in prensa["riscos"]} == {"Ruído contínuo", "Trabalho em altura"}  # the inventory's, and the one typed by hand
    assert {x["agente"] for x in solda["riscos"]} == {"Ruído contínuo", "Fumos metálicos (chumbo)"}
    assert [x["tipo"] for x in k[("Auxiliar", e["setor2"])]["riscos"]] == ["ausencia"]
    assert [x["agente"] for x in k[("Auxiliar", e["setor"])]["riscos"]] == ["Ruído contínuo"]
    assert [x["agente"] for x in k[("Assistente administrativo", e["setor2"])]["riscos"]] == ["Postura sentada"]  # not in the PGR: untouched
    # applying twice repeats nothing
    g = c.post(f"/api/oc/elaborar/pedidos/{p['id']}/aplicar", json={"funcoes": r["funcoes"], "riscos": r["riscos"], "acoes": r["acoes"]}).json()
    assert g["novos"] == {"setores": 0, "funcoes": 0, "riscos": 0, "acoes": 0}
    doc = c.get(f"/api/oc/sst/documentos?empresa_id={e['id']}").json()["documentos"][0]
    assert (doc["status"], doc["emitido_em"], doc["validade"], doc["responsavel"]) == ("vigente", "2026-02-10", "2028-02-10", "Eng. Carla Souza")

    # exams for every function at once
    x = c.get(f"/api/oc/empresas/{e['id']}/elaborar/exames").json()
    s = next(f for f in x["funcoes"] if f["nome"] == "Soldador")
    assert {"audiometria", "chumbo_sangue", "ecg"} <= {q["exame"] for q in s["sugeridos"]} and all(q["fontes"] for q in s["sugeridos"])
    assert c.post(f"/api/oc/empresas/{e['id']}/elaborar/exames", json={"funcoes": [{"id": s["id"], "exames": s["sugeridos"]}]}).json()["funcoes"] == 1
    s = next(f for f in c.get(f"/api/oc/empresas/{e['id']}/elaborar/exames").json()["funcoes"] if f["nome"] == "Soldador")
    assert s["sugeridos"] == [] and "audiometria" in {q["exame"] for q in s["exames"]}

    # the document
    did = c.post(f"/api/oc/empresas/{e['id']}/elaborar", json={"tipo": "pcmso"}).json()["id"]
    d = c.get(f"/api/oc/elaborar/{did}").json()
    assert d["responsavel"] == "Dr. Paulo Lima" and d["registro"] == "CRM 654321/SP"
    folha = c.get(f"/api/oc/elaborar/{did}/folha").text
    assert "Fumos metálicos (chumbo)" in folha and "Chumbo" in folha and "[preencher" in folha and "Metalúrgica Vale" in folha
    assert c.post(f"/api/oc/elaborar/{did}/emitir", json={}).status_code == 409  # gaps

    claude.resposta = {"secoes": [{"id": "agravos", "texto": "# Agravos\n**Ruído**: perda auditiva.\n\n* item <b>um</b>"}, {"id": "riscos_exames", "texto": "não pode"}],
                       "avisos": ["Confira a periodicidade."]}
    q = c.post(f"/api/oc/elaborar/{did}/ia", json={"secoes": ["agravos"], "pedido": "curto"}).json()
    q = c.get(f"/api/oc/elaborar/pedidos/{q['id']}").json()
    assert [z["id"] for z in q["resultado"]["secoes"]] == ["agravos"] and q["resultado"]["avisos"] == ["Confira a periodicidade."]
    texto = q["resultado"]["secoes"][0]["texto"]
    assert texto == "Agravos\nRuído: perda auditiva.\n\n- item <b>um</b>"
    enviado = json.dumps(claude.chamadas[-1]["messages"], ensure_ascii=False)
    assert "Vale" not in enviado and "11222333" not in enviado and "Soldador" in enviado
    assert next(z for z in c.get(f"/api/oc/elaborar/{did}").json()["secoes"] if z["id"] == "agravos")["texto"].startswith("[preencher")  # a proposal only

    secoes = [{**z, "texto": texto if z["id"] == "agravos" else z["texto"].replace("[preencher", "Escrito [")} for z in d["secoes"]]
    v = c.put(f"/api/oc/elaborar/{did}", json={"titulo": "PCMSO 2026", "responsavel": d["responsavel"], "registro": d["registro"], "secoes": secoes, "visto": d["atualizado_em"]})
    assert v.status_code == 200, v.text
    assert c.put(f"/api/oc/elaborar/{did}", json={"secoes": secoes, "visto": "2020-01-01T00:00:00"}).status_code == 409  # someone else saved
    assert "&lt;b&gt;um&lt;/b&gt;" in c.get(f"/api/oc/elaborar/{did}/folha").text
    em = c.post(f"/api/oc/elaborar/{did}/emitir", json={"emitido_em": "2026-10-05"}).json()
    assert em["status"] == "vigente" and em["validade"] == "2027-10-05" and em["tem_folha"]
    # issued: frozen, whatever changes after it
    c.put(f"/api/oc/cargos/{solda['id']}/riscos", json={"riscos": [{"tipo": "fisico", "agente": "Calor novo"}]})
    folha = c.get(f"/api/oc/empresas/{e['id']}/pcmso/documento").text
    assert "PCMSO 2026" in folha and "Fumos metálicos (chumbo)" in folha and "Calor novo" not in folha
    assert c.put(f"/api/oc/elaborar/{did}", json={"secoes": secoes}).status_code == 409
    c.patch(f"/api/oc/sst/documentos/{did}", json={"observacao": "assinado"})  # the documents' form does not erase the text
    assert c.get(f"/api/oc/elaborar/{did}").json()["secoes"]
    # a new version starts from it, and issuing it replaces the old one
    novo = c.post(f"/api/oc/empresas/{e['id']}/elaborar", json={"tipo": "pcmso", "de": did}).json()["id"]
    assert c.get(f"/api/oc/elaborar/{novo}").json()["secoes"] == c.get(f"/api/oc/elaborar/{did}").json()["secoes"]
    assert c.post(f"/api/oc/elaborar/{novo}/emitir", json={}).status_code == 200
    st = {z["id"]: z["status"] for z in c.get(f"/api/oc/sst/documentos?empresa_id={e['id']}").json()["documentos"]}
    assert st[did] == "substituido" and st[novo] == "vigente"

    # the portal opens the issued sheet
    conv = c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita RH", "email": "rita.elab1@metalvale.com.br", "master": True}).json()
    portal = TestClient(main.app)
    portal.post(f"/api/c/{slug}/empresa/{conv['token']}", json={"senha": SENHA, "termo": True})
    assert "Calor novo" in portal.get(f"/api/portal/documentos/{novo}/folha").text
    assert portal.get(f"/api/oc/elaborar/{novo}").status_code == 403 and portal.get("/api/portal/documentos/pcmso").status_code == 200


def test_trocar_o_inventario_e_as_permissoes(claude):
    c, slug = _clinica("helena.elab2@exemplo.com.br")
    e = _empresa(c)
    c.post(f"/api/oc/empresas/{e['id']}/pgr/riscos", json={"tipo": "fisico", "agente": "Calor antigo", "cargos": [e["cargo"]]})
    c.post(f"/api/oc/empresas/{e['id']}/pgr/acoes", json={"medida": "Ação antiga"})
    c.post(f"/api/oc/empresas/{e['id']}/pgr/aplicar")
    claude.resposta = LEITURA
    pid = c.post(f"/api/oc/empresas/{e['id']}/elaborar/pgr", json={"nome": "pgr.pdf", "dados": b64(PDF)}).json()["id"]
    assert c.post(f"/api/oc/elaborar/pedidos/{pid}/aplicar", json={"trocar": True}).status_code == 200
    pgr = c.get(f"/api/oc/empresas/{e['id']}/pgr").json()
    assert "Calor antigo" not in {r["agente"] for r in pgr["riscos"]} and [a["medida"] for a in pgr["acoes"]] == ["Enclausurar a prensa"]
    assert pgr["acoes"][0]["agente"] == "Ruído contínuo"
    # reception neither reads nor writes; the physician does (the PGR comes from someone else); a finished request is not reopened by them
    rec = _membro(c, slug, "rec.elab2@exemplo.com.br", "recepcionista")
    med = _membro(c, slug, "med.elab2@exemplo.com.br", "medico", registro="CRM 1/SP")
    eng = _membro(c, slug, "eng.elab2@exemplo.com.br", "engenharia")
    base = f"/api/oc/empresas/{e['id']}/elaborar"
    assert rec.get(base).status_code == 403 and rec.post(f"{base}/pgr", json={}).status_code == 403 and rec.get(f"/api/oc/elaborar/pedidos/{pid}").status_code == 403
    assert med.get(base).json()["pode"] == {"ler": True, "exames": True}
    assert eng.post(f"{base}/exames", json={"funcoes": []}).status_code == 403


def test_falhas_da_leitura(claude, monkeypatch):
    c, slug = _clinica("helena.elab3@exemplo.com.br")
    e = _empresa(c)
    url = f"/api/oc/empresas/{e['id']}/elaborar/pgr"
    # not a PGR: said in words, and it does not count
    claude.resposta = {**LEITURA, "encontrou": False, "funcoes": [], "riscos": [], "avisos": ["É um contrato."]}
    p = c.post(url, json={"nome": "contrato.pdf", "dados": b64(PDF)}).json()
    p = c.get(f"/api/oc/elaborar/pedidos/{p['id']}").json()
    assert p["status"] == "erro" and "É um contrato." in p["erro"] and central.conta_ia(slug, "sst")["usados"] == 0
    assert c.post(f"/api/oc/elaborar/pedidos/{p['id']}/aplicar", json={}).status_code == 409
    # the same file, already kept, read again without sending it
    aid = c.get(f"/api/oc/empresas/{e['id']}/elaborar").json()["pgrs"][0]["id"]
    claude.resposta = {**LEITURA, "cnpj": "11.444.777/0001-61", "validade": "2025-01-01"}
    p = c.post(url, json={"arquivo_id": aid}).json()
    avisos = c.get(f"/api/oc/elaborar/pedidos/{p['id']}").json()["resultado"]["avisos"]
    assert "venceu em 01/01/2025" in avisos[0] and "não é o desta empresa" in avisos[1]
    # too many pages: refused before keeping anything
    n = len(c.get("/api/oc/sst/documentos").json()["documentos"])
    r = c.post(url, json={"nome": "g.pdf", "dados": b64(PDF.replace(b"/Count 3", b"/Count 240"))})
    assert r.status_code == 422 and "240 páginas" in r.json()["detail"] and len(c.get("/api/oc/sst/documentos").json()["documentos"]) == n
    # a request the server lost in a restart does not hang the screen
    with db.usar(central.caminho(slug)), db.tx() as t:
        pid = t.execute("INSERT INTO sst_pedidos_ia (empresa_id, tipo, criado_em) VALUES (?, 'pgr', '2026-10-05T12:00')", (e["id"],)).lastrowid
    assert c.get(f"/api/oc/elaborar/pedidos/{pid}").json()["status"] == "erro"
    # AI off: the drafting space works by hand
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert c.post(url, json={"nome": "pgr.pdf", "dados": b64(PDF)}).status_code == 503
    did = c.post(f"/api/oc/empresas/{e['id']}/elaborar", json={"tipo": "aet"}).json()["id"]
    assert c.get(f"/api/oc/elaborar/{did}").json()["ia"] == {"ligada": False, "le_arquivos": False}
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    monkeypatch.setenv("NAVID_DADOS_NO_BRASIL", "1")
    assert c.post(url, json={"nome": "pgr.pdf", "dados": b64(PDF)}).status_code == 503


def test_word_com_tabela_vira_linhas():
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    cel = lambda t: f"<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>"  # noqa: E731
    xml = (f'<w:document {w}><w:body><w:p><w:r><w:t>Inventário de riscos da empresa de exemplo</w:t></w:r></w:p><w:tbl><w:tr>{cel("Função")}{cel("Risco")}</w:tr>'
           f'<w:tr>{cel("Soldador")}{cel("Ruído")}</w:tr></w:tbl></w:body></w:document>')
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", xml)
    t = elaborar.bloco_do_arquivo("pgr.docx", b.getvalue())["source"]["data"]
    assert "Inventário de riscos da empresa de exemplo" in t and "Função | Risco\nSoldador | Ruído" in t
