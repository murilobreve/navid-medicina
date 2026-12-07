"""Os recursos que as ferramentas de medicina do trabalho do mercado têm: o QR de autenticidade do ASO, o painel de
chamada da sala de espera, a guia de encaminhamento com o preparo, o lembrete do exame, os horários que as empresas
marcam pelo portal, o Pix das faturas, o lote do eSocial, a proposta comercial e o relatório de vencimentos."""
import io
import re
import zipfile

from fastapi.testclient import TestClient

from app import central, db, main
from tests.test_medicina_trabalho import CPFS, SENHA, _clinica, _empresa


def _pronto_para_aso(c, tid: int) -> int:
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agora": True}).json()["id"]
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "dispensado"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {}})
    return aid


def test_aso_com_qr_e_conferencia_publica():
    c, slug = _clinica("helena.mercado1@exemplo.com.br")
    e = _empresa(c)
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "João Batista Souza", "cpf": CPFS[0], "cargo_id": e["cargo"]}).json()["id"]
    aid = _pronto_para_aso(c, tid)
    assert c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"nome": "Dr. Paulo", "crm": "654321", "uf": "SP"}}).status_code == 200
    html = c.get(f"/api/oc/atendimentos/{aid}/aso").text
    codigo = re.search(r"/c/" + slug + r"/aso/([A-Z0-9]{10})", html).group(1)
    assert "<svg" in html and "Confira a autenticidade" in html
    # qualquer pessoa confere, sem login: só o essencial, sem o nome completo nem o CPF inteiro
    pub = TestClient(main.app)
    v = pub.get(f"/api/c/{slug}/aso/{codigo}").json()
    assert v["valido"] and v["conclusao"] == "apto" and v["colaborador"] == "João S." and v["cpf"] == "***.982.247-**"
    assert v["medico"]["crm"] == "654321" and "Souza" not in str(v)
    assert pub.get(f"/api/c/{slug}/aso/AAAAAAAAAA").status_code == 404
    assert pub.get(f"/api/c/nao-existe/aso/{codigo}").status_code == 404


def test_painel_de_chamada_guia_e_lembrete():
    c, slug = _clinica("helena.mercado2@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "admissional": True, "periodico_meses": 12},
                                                                  {"exame": "glicemia", "admissional": True, "periodico_meses": 12}]})
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Gustavo Henrique Teixeira", "cpf": CPFS[1], "cargo_id": e["cargo"],
                                                "telefone": "19999990000"}).json()["id"]
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agendado_para": "2026-10-06T08:15"}).json()["id"]
    # a guia leva o preparo de cada exame; o lembrete vai pelo WhatsApp com o preparo
    guia = c.get(f"/api/oc/atendimentos/{aid}/guia").text
    assert "GUIA DE ENCAMINHAMENTO" in guia and "Repouso auditivo de pelo menos 14 horas" in guia and "Jejum de 8 a 14 horas" in guia
    assert "06/10/2026 às 08:15" in guia
    assert any(x["atendimento_id"] == aid and not x["lembrete_em"] for x in c.get("/api/oc/lembretes").json()["lembretes"])
    assert any(p["chave"] == "lembretes" for p in c.get("/api/oc/pendencias").json()["pendencias"])
    r = c.post("/api/oc/lembretes", json={"atendimento_id": aid}).json()
    assert "amanhã às 08:15" in r["mensagem"] and "Repouso auditivo" in r["mensagem"] and r["whatsapp"].startswith("https://wa.me/55")
    assert all(p["chave"] != "lembretes" for p in c.get("/api/oc/pendencias").json()["pendencias"])
    # a clínica muda o preparo de um exame na tabela
    assert c.put("/api/oc/catalogo/exames/glicemia", json={"preparo": "Jejum de 12 horas."}).json()["preparo"] == "Jejum de 12 horas."
    assert "Jejum de 12 horas." in c.get(f"/api/oc/atendimentos/{aid}/guia").text
    # o painel: só chama quem está na clínica; a TV mostra o primeiro nome e a inicial
    assert c.post("/api/oc/chamadas", json={"atendimento_id": aid, "sala": "Audiometria"}).status_code == 409
    c.post(f"/api/oc/atendimentos/{aid}/chegou", json={})
    assert c.post("/api/oc/chamadas", json={"atendimento_id": aid, "sala": "Audiometria"}).json()["nome"] == "Gustavo T."
    p = c.post("/api/oc/painel-chamada/link", json={}).json()
    assert p["link"].startswith(f"/c/{slug}/painel/")
    tv = TestClient(main.app).get("/api" + p["link"]).json()
    assert tv["chamadas"][0] == {"id": tv["chamadas"][0]["id"], "nome": "Gustavo T.", "sala": "Audiometria", "hora": tv["chamadas"][0]["hora"]}
    assert "Teixeira" not in str(tv)
    assert TestClient(main.app).get(f"/api/c/{slug}/painel/errado").status_code == 404
    assert c.put("/api/oc/painel-chamada", json={"salas": ["Sala 1", "Sala 2", "Sala 1"]}).json()["salas"] == ["Sala 1", "Sala 2"]


def test_empresa_marca_horario_pelo_portal():
    c, slug = _clinica("helena.mercado3@exemplo.com.br")
    e = _empresa(c)
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Ana Clara Dias", "cpf": CPFS[2], "cargo_id": e["cargo2"]}).json()["id"]
    d = c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita Ramos", "email": "rita.mercado3@metalvale.com.br"}).json()
    p = TestClient(main.app)
    assert p.post(f"/api/c/{slug}/empresa/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert p.get("/api/portal/horarios").json() == {"ligada": False, "dias": []}
    cfg = c.put("/api/oc/agenda-config", json={"ligada": True, "dias": [1, 2], "periodos": [{"inicio": "08:00", "fim": "09:00"}], "intervalo": 30, "vagas": 1,
                                                "antecedencia_horas": 2}).json()
    assert cfg["ligada"] and cfg["vagas"] == 1
    dias = p.get("/api/portal/horarios?de=2026-10-05&dias=3").json()["dias"]
    assert [x["dia"] for x in dias] == ["2026-10-06", "2026-10-07"]  # segunda (05/10) fora; terça e quarta
    assert [h["hora"] for h in dias[0]["horarios"]] == ["08:00", "08:30"]
    r = p.post("/api/portal/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agendado_para": "2026-10-06T08:00"}).json()
    assert r["agendado_para"] == "2026-10-06T08:00"
    assert c.get(f"/api/oc/atendimentos/{r['id']}").json()["status"] == "agendado"
    livres = p.get("/api/portal/horarios?de=2026-10-06&dias=1").json()["dias"][0]["horarios"]
    assert livres[0] == {"hora": "08:00", "quando": "2026-10-06T08:00", "livres": 0}
    outro = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Bruno Lima", "cpf": CPFS[3]}).json()["id"]
    assert p.post("/api/portal/atendimentos", json={"trabalhador_id": outro, "tipo": "admissional", "agendado_para": "2026-10-06T08:00"}).status_code == 409
    # a guia também sai pelo portal, sem resultado
    assert "GUIA DE ENCAMINHAMENTO" in p.get(f"/api/portal/atendimentos/{r['id']}/guia").text
    assert "RELATÓRIO DE VENCIMENTOS" in p.get("/api/portal/vencimentos").text


def test_pix_da_fatura_lote_do_esocial_e_proposta():
    c, slug = _clinica("helena.mercado4@exemplo.com.br")
    with db.usar(central.caminho(slug)), db.tx() as t:
        t.execute("UPDATE profile SET chave_pix = 'contato@ocupar.com.br' WHERE id = 1")
    e = _empresa(c)
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Carlos Nunes", "cpf": CPFS[3], "cargo_id": e["cargo"]}).json()["id"]
    aid = _pronto_para_aso(c, tid)
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"nome": "Dr. Paulo", "crm": "654321", "uf": "SP"}})
    fid = c.post("/api/oc/faturas", json={"empresa_id": e["id"], "competencia": "2026-10"}).json()["id"]
    f = c.get(f"/api/oc/faturas/{fid}").json()
    assert f["pix"].startswith("000201") and "contato@ocupar.com.br" in f["pix"] and "540560.00" in f["pix"]
    assert "Pague com Pix" in c.get(f"/api/oc/faturas/{fid}/folha").text
    assert f["pix"] in c.post(f"/api/oc/faturas/{fid}/enviar", json={}).json()["mensagem"]
    c.post(f"/api/oc/faturas/{fid}/pagar", json={"pago_em": "2026-10-05"})
    assert c.get(f"/api/oc/faturas/{fid}").json()["pix"] is None  # paga: sem Pix
    # o lote do eSocial: um ZIP com os rascunhos do S-2220 e o LEIA-ME
    r = c.get("/api/oc/esocial-lote")
    z = zipfile.ZipFile(io.BytesIO(r.content))
    nomes = z.namelist()
    assert "LEIA-ME.txt" in nomes and any(n.startswith("S-2220-") for n in nomes)
    assert "<evtMonit" in z.read(next(n for n in nomes if n.startswith("S-2220-"))).decode()
    # a proposta comercial e o relatório de vencimentos para o RH
    prop = c.get(f"/api/oc/empresas/{e['id']}/proposta").text
    assert "PROPOSTA DE SERVIÇOS" in prop and "Exame clínico ocupacional" in prop and "R$ 60,00" in prop
    assert "RELATÓRIO DE VENCIMENTOS" in c.get(f"/api/oc/empresas/{e['id']}/vencimentos").text


def test_indicadores_da_clinica():
    c, slug = _clinica("helena.mercado5@exemplo.com.br")
    e = _empresa(c)
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Carlos Nunes", "cpf": CPFS[3], "cargo_id": e["cargo"]}).json()["id"]
    aid = _pronto_para_aso(c, tid)
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"nome": "Dr. Paulo", "crm": "654321", "uf": "SP"}})
    c.post("/api/oc/faturas", json={"empresa_id": e["id"], "competencia": "2026-10"})
    i = c.get("/api/oc/indicadores?meses=3").json()
    assert i["meses"] == ["2026-08", "2026-09", "2026-10"] and i["por_mes"][-1]["exames"] == 1 and i["por_mes"][-1]["aptos"] == 1
    assert i["resumo"]["exames"] == 1 and i["resumo"]["faturado"] == 60.0 and i["dinheiro"] is True
    metal = next(x for x in i["empresas"] if x["id"] == e["id"])
    assert metal["colaboradores"] == 1 and metal["exames"] == 1


def test_pesquisa_psicossocial_anonima_vai_ao_pgr():
    c, slug = _clinica("helena.mercado6@exemplo.com.br")
    e = _empresa(c)
    for i in range(6):
        c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": f"Pessoa Produção {i}", "setor_id": e["setor"]})
    p = c.post(f"/api/oc/empresas/{e['id']}/psicossocial", json={}).json()
    assert p["link"].startswith(f"/c/{slug}/pesquisa/") and p["resultado"]["aviso"]
    pub = TestClient(main.app)
    form = pub.get("/api" + p["link"]).json()
    assert form["aberta"] and len(form["itens"]) >= 15 and {s["nome"] for s in form["setores"]} == {"Produção", "Escritório"}
    alto = {i["id"]: 3 for i in form["itens"]}            # "muitas vezes" em tudo
    assert pub.post("/api" + p["link"], json={"setor_id": e["setor"], "respostas": {**alto, "s1": 9}}).status_code == 422
    assert pub.post("/api" + p["link"], json={"setor_id": 999, "respostas": alto}).status_code == 422
    for _ in range(5):
        assert pub.post("/api" + p["link"], json={"setor_id": e["setor"], "respostas": alto}).status_code == 200
    pub.post("/api" + p["link"], json={"setor_id": e["setor2"], "respostas": {i["id"]: 0 for i in form["itens"]}})
    r = c.get(f"/api/oc/psicossocial/{p['id']}").json()["resultado"]
    assert r["respostas"] == 6 and r["geral"]["sobrecarga"]["pontos"] == 62.5
    # o Escritório (1 resposta) não aparece sozinho; a Produção (5) aparece
    assert [g["setor"] for g in r["setores"]] == ["Produção"] and r["setores"][0]["fatores"]["assedio"]["nivel"]["nivel"] == "Alto"
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT COUNT(*) FROM psico_respostas WHERE criado_em LIKE '%T%'") == 0  # só o dia, sem hora
    # o resultado vai ao inventário do PGR; aplicar de novo atualiza, sem duplicar
    n = c.post(f"/api/oc/psicossocial/{p['id']}/aplicar", json={}).json()["incluidos"]
    assert n == 13
    c.post(f"/api/oc/psicossocial/{p['id']}/aplicar", json={})
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT COUNT(*) FROM pgr_riscos WHERE tipo = 'psicossocial' AND setor_id = ?", e["setor"]) == 13
    assert "AVALIAÇÃO DOS FATORES DE RISCO PSICOSSOCIAIS" in c.get(f"/api/oc/psicossocial/{p['id']}/relatorio").text
    # encerrada, não recebe mais respostas
    c.post(f"/api/oc/psicossocial/{p['id']}/encerrar", json={})
    assert pub.post("/api" + p["link"], json={"setor_id": e["setor"], "respostas": alto}).status_code == 409


def test_exportacao_leva_a_medicina_do_trabalho():
    c, slug = _clinica("helena.mercado7@exemplo.com.br")
    e = _empresa(c)
    c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Carlos Nunes", "cpf": CPFS[3], "cargo_id": e["cargo"]})
    c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita Ramos", "email": "rita.mercado7@metalvale.com.br"})
    from app import exportar
    with db.usar(central.caminho(slug)):
        z = zipfile.ZipFile(io.BytesIO(exportar.montar()))
    nomes = z.namelist()
    assert "medicina-do-trabalho/empresas.csv" in nomes and "medicina-do-trabalho/trabalhadores.csv" in nomes
    acessos = z.read("medicina-do-trabalho/acessos_do_portal.csv").decode("utf-8-sig")
    assert "rita.mercado7@metalvale.com.br" in acessos and "senha" not in acessos and "convite" not in acessos.split("\r\n")[0]
    assert "medicina-do-trabalho/" in z.read("LEIA-ME.txt").decode()
