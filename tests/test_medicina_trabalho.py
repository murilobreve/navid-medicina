"""Navid Medicina do Trabalho, de ponta a ponta numa clínica inventada: a empresa e a sua estrutura, o PCMSO, o
colaborador, o exame do pedido ao ASO (triagem, audiometria, avaliação psicossocial, exame clínico), o eSocial, o
sigilo de cada função da equipe, o portal da empresa com acessos restritos, a importação, o PGR, os documentos e o
faturamento no fluxo de caixa. Todos os nomes, CPFs e CNPJs são inventados (com dígitos válidos)."""
import base64

from fastapi.testclient import TestClient

from app import central, db, main

SENHA = "segredo123"
CNPJ = "11.222.333/0001-81"
CPFS = ["529.982.247-25", "111.444.777-35", "390.533.447-05", "714.602.380-01", "526.018.159-06"]


def _clinica(email: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Dra. Helena Prado", "email": email, "senha": SENHA, "nome_consultorio": "Clínica Ocupar",
                                                     "crp": "123456"})
    assert r.status_code == 200, r.text
    slug = c.get("/api/auth/estado").json()["user"]["slug"]
    with db.usar(central.caminho(slug)), db.tx() as t:
        t.execute("UPDATE profile SET end_uf = 'SP', cidade = 'Campinas' WHERE id = 1")
    return c, slug


def _empresa(c: TestClient, **extra) -> dict:
    r = c.post("/api/oc/empresas", json={"razao_social": "Metalúrgica Vale Ltda", "nome_fantasia": "Metal Vale", "inscricao": CNPJ, "cnae": "2511-0/00",
                                         "contato_nome": "Rita RH", "contato_telefone": "(19) 99876-5432",
                                         "medico_pcmso": {"nome": "Dr. Paulo Lima", "crm": "654321", "uf": "SP"},
                                         "contrato": {"modelo": "por_exame", "dia_vencimento": 10, "precos": {"audiometria": 50}}, **extra})
    assert r.status_code == 200, r.text
    eid = r.json()["id"]
    sid = c.post(f"/api/oc/empresas/{eid}/setores", json={"nome": "Produção"}).json()["id"]
    sid2 = c.post(f"/api/oc/empresas/{eid}/setores", json={"nome": "Escritório"}).json()["id"]
    cid = c.post(f"/api/oc/empresas/{eid}/cargos", json={"nome": "Operador de prensa", "setor_id": sid, "cbo": "722410",
                                                          "descricao": "Opera prensa hidráulica e faz manutenção em altura.", "aptidoes": ["altura"]}).json()["id"]
    cid2 = c.post(f"/api/oc/empresas/{eid}/cargos", json={"nome": "Assistente administrativo", "setor_id": sid2}).json()["id"]
    assert c.put(f"/api/oc/cargos/{cid}/riscos", json={"riscos": [{"tipo": "fisico", "agente": "Ruído contínuo", "fonte": "Prensa", "intensidade": "88 dB(A)"},
                                                                   {"tipo": "acidente", "agente": "Trabalho em altura"}]}).status_code == 200
    return {"id": eid, "setor": sid, "setor2": sid2, "cargo": cid, "cargo2": cid2}


def test_do_pedido_ao_aso_e_ao_esocial():
    c, slug = _clinica("helena.mt1@exemplo.com.br")
    e = _empresa(c)
    emp = c.get(f"/api/oc/empresas/{e['id']}").json()
    assert emp["grau_risco"] == 3 and emp["inscricao_fmt"] == CNPJ  # o grau vem do CNAE quando não é dito
    # o PCMSO: as sugestões pelos riscos e pelas aptidões, com a fonte
    sug = c.get(f"/api/oc/cargos/{e['cargo']}/sugestoes").json()
    chaves = {s["exame"] for s in sug["sugestoes"]}
    assert {"audiometria", "ecg", "psicossocial"} <= chaves and sug["periodicidade_clinica"] == 12
    assert c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [s for s in sug["sugestoes"] if s["exame"] in ("audiometria", "psicossocial")]}).status_code == 200
    # o colaborador, com setor e função pelo nome
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "João Batista Souza", "cpf": CPFS[0], "nascimento": "12/03/1990",
                                                "sexo": "M", "admissao": "2026-10-20", "setor_id": e["setor"], "cargo_id": e["cargo"],
                                                "telefone": "19999990000"}).json()["id"]
    assert c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Outro", "cpf": CPFS[0]}).status_code == 409
    assert c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "CPF errado", "cpf": "123.456.789-00"}).status_code == 422
    t = c.get(f"/api/oc/trabalhadores/{tid}").json()
    assert t["situacao"]["situacao"] == "sem_aso" and t["cargo"] == "Operador de prensa"
    # o exame admissional, chegando agora: os complementares saem da matriz
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agora": True}).json()["id"]
    assert c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agora": True}).status_code == 409
    f = c.get(f"/api/oc/atendimentos/{aid}").json()
    assert {x["exame"] for x in f["exames"]} == {"audiometria", "psicossocial"} and f["etapa"] == "triagem"
    assert f["aptidoes_pedidas"] == ["altura"] and any(r["agente"] == "Ruído contínuo" for r in f["riscos"])
    # concluir com exame pendente não vai
    assert c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto"}).status_code == 409
    f = c.put(f"/api/oc/atendimentos/{aid}/triagem", json={"pa_sistolica": 120, "pa_diastolica": 80, "peso": 80, "altura": 175, "acuidade_od": "20/20"}).json()
    assert f["triagem"]["imc"] == 26.1 and f["etapa"] == "exames"
    audio = {"od": {"aerea": {"500": 15, "1000": 15, "2000": 15, "3000": 20, "4000": 25, "6000": 20, "8000": 15}},
             "oe": {"aerea": {"500": 10, "1000": 10, "2000": 15, "3000": 15, "4000": 20, "6000": 20, "8000": 10}}, "repouso_horas": 14,
             "audiometro": "Interacoustics AD226", "aferido_em": "2026-03-01"}
    ea = next(x["id"] for x in f["exames"] if x["exame"] == "audiometria")
    f = c.patch(f"/api/oc/atendimento-exames/{ea}", json={"status": "realizado", "valores": audio}).json()
    a = next(x for x in f["exames"] if x["exame"] == "audiometria")
    assert a["resultado"] == "normal" and a["valores"]["classificacao"]["ord_exame"] == 1 and "aceitáveis" in a["laudo"]
    ep = next(x["id"] for x in f["exames"] if x["exame"] == "psicossocial")
    assert c.patch(f"/api/oc/atendimento-exames/{ep}", json={"status": "realizado", "valores": {}}).status_code == 422  # sem parecer
    c.patch(f"/api/oc/atendimento-exames/{ep}", json={"status": "realizado", "valores": {"parecer": "favoravel", "instrumentos": ["Entrevista psicológica"]}})
    f = c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {"respostas": {"hipertensao": False, "tabagismo": True}, "queixa": "Nenhuma"},
                                                            "exame_fisico": {"cardiovascular": {"normal": True}}}).json()
    assert f["etapa"] == "medico" and f["anamnese"]["respostas"]["tabagismo"] is True
    f = c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "aptidoes": {"altura": "apto"}}).json()
    assert f["status"] == "concluido" and f["aso_numero"] == 1 and f["medico"]["crm"] == "123456" and f["etapa"] == "aso"
    # o ASO com o que a NR-7 pede (7.5.19.1)
    aso = c.get(f"/api/oc/atendimentos/{aid}/aso")
    assert aso.status_code == 200 and "text/html" in aso.headers["content-type"]
    for trecho in ("Metalúrgica Vale Ltda", CNPJ, "João Batista Souza", "529.982.247-25", "Operador de prensa", "Ruído contínuo",
                   "Audiometria tonal ocupacional", "APTO", "Dr. Paulo Lima", "CRM 123456/SP", "Trabalho em altura (NR-35)"):
        assert trecho in aso.text, trecho
    assert "tabagismo" not in aso.text.lower() and "Favorável" not in aso.text  # nada clínico no ASO
    t = c.get(f"/api/oc/trabalhadores/{tid}").json()
    assert t["status"] == "ativo" and t["situacao"]["situacao"] == "em_dia" and t["historico"][0]["anamnese"]["queixa"] == "Nenhuma"
    assert c.get(f"/api/oc/atendimento-exames/{ea}/laudo").text.count("<svg") == 2  # os dois audiogramas
    # o eSocial: o S-2220 na fila com o prazo, e o rascunho do XML
    ev = c.get("/api/oc/esocial").json()["eventos"]
    s2220 = next(x for x in ev if x["evento"] == "S-2220")
    assert s2220["prazo"] == "2026-11-16" and s2220["trabalhador"] == "João Batista Souza"  # o ASO de hoje (05/10): dia 15/11 é domingo
    assert any(x["evento"] == "S-2240" for x in ev)
    xml = c.get(f"/api/oc/esocial/{s2220['id']}/xml")
    assert xml.status_code == 200 and "<procRealizado>0281</procRealizado>" in xml.text and "<tpExameOcup>0</tpExameOcup>" in xml.text
    assert "<indResult>" not in xml.text  # sem a autorização do colaborador
    assert c.post(f"/api/oc/esocial/{s2220['id']}/enviado", json={"recibo": "1.2.3"}).status_code == 200
    assert all(x["id"] != s2220["id"] for x in c.get("/api/oc/esocial").json()["eventos"])
    # o painel e as pendências do dia
    p = c.get("/api/oc/painel").json()
    assert p["kpis"]["concluidos"] == 1 and any(x["chave"] == "aso:entregar" for x in p["pendencias"])
    c.post(f"/api/oc/atendimentos/{aid}/entregar", json={})
    assert not any(x["chave"] == "aso:entregar" for x in c.get("/api/oc/pendencias").json()["pendencias"])
    # sem histórico, um cadastro sai; com exames, não
    assert c.delete(f"/api/oc/trabalhadores/{tid}").status_code == 409


def _membro(c: TestClient, slug: str, email: str, funcao: str, **extra) -> TestClient:
    d = c.post("/api/colaboradores", json={"nome": email.split("@")[0].replace(".", " ").title(), "email": email, "funcao": funcao, **extra}).json()
    m = TestClient(main.app)
    assert m.post(f"/api/c/{slug}/equipe/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    return m


def test_sigilo_de_cada_funcao():
    c, slug = _clinica("helena.mt2@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "periodico_meses": 12}]})
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Maria das Dores", "cpf": CPFS[1], "cargo_id": e["cargo"]}).json()["id"]
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "periodico", "agendado_para": "2026-10-05T09:00"}).json()["id"]
    enf = _membro(c, slug, "enf.mt2@exemplo.com.br", "enfermagem")
    fono = _membro(c, slug, "fono.mt2@exemplo.com.br", "fono", registro="CRFa 2-1234")
    rec = _membro(c, slug, "rec.mt2@exemplo.com.br", "recepcionista")
    med = _membro(c, slug, "med.mt2@exemplo.com.br", "medico", registro="777", registro_uf="sp")
    # antes da chegada a ficha não está aberta: a enfermagem não lança a triagem
    assert enf.put(f"/api/oc/atendimentos/{aid}/triagem", json={"peso": 70}).status_code == 409
    assert rec.post(f"/api/oc/atendimentos/{aid}/chegou", json={}).status_code == 200
    assert rec.put(f"/api/oc/atendimentos/{aid}/triagem", json={"peso": 70}).status_code == 403
    assert enf.put(f"/api/oc/atendimentos/{aid}/triagem", json={"peso": 70, "pa_sistolica": 130, "queixa": "Dor lombar"}).status_code == 200
    ea = c.get(f"/api/oc/atendimentos/{aid}").json()["exames"][0]["id"]
    audio = {"od": {"aerea": {str(f): 40 if f == 4000 else 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}},
             "oe": {"aerea": {str(f): 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}}}
    assert rec.patch(f"/api/oc/atendimento-exames/{ea}", json={"status": "realizado", "valores": audio}).status_code == 403
    f = fono.patch(f"/api/oc/atendimento-exames/{ea}", json={"status": "realizado", "valores": audio}).json()
    assert f["exames"][0]["resultado"] == "alterado" and f["exames"][0]["registro"] == "CRFa 2-1234"
    # a fono vê a audiometria, não a triagem nem a anamnese; a recepção não vê resultado nenhum
    assert "triagem" not in f and "anamnese" not in f
    r = rec.get(f"/api/oc/atendimentos/{aid}").json()
    assert "triagem" not in r and "resultado" not in r["exames"][0] and r["conclusao"] is None
    # a enfermagem tem a ficha aberta inteira (Rafael: "completo no sentido da ficha aberta")
    n = enf.get(f"/api/oc/atendimentos/{aid}").json()
    assert n["triagem"]["queixa"] == "Dor lombar" and n["exames"][0]["resultado"] == "alterado"
    assert med.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {"queixa": "Dor lombar há 1 mês"}}).status_code == 200
    assert enf.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto"}).status_code == 403
    f = med.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "proximo_meses": 6, "observacoes_aso": "Usar protetor auricular."}).json()
    assert f["medico"] == {"nome": "Med Mt2", "crm": "777", "uf": "SP"}
    # concluído: a enfermagem não vê mais a triagem; a recepção lê só apto
    n = enf.get(f"/api/oc/atendimentos/{aid}").json()
    assert "triagem" not in n and "anamnese" not in n and "resultado" not in n["exames"][0]
    r = rec.get(f"/api/oc/atendimentos/{aid}").json()
    assert r["conclusao"] == "apto" and "anamnese" not in r
    # o prontuário: o histórico clínico só para o médico; o da fono, só as audiometrias
    assert "historico" not in rec.get(f"/api/oc/trabalhadores/{tid}").json()
    pf = fono.get(f"/api/oc/trabalhadores/{tid}").json()
    assert "historico" not in pf and len(pf["audiometrias"]) == 1
    pm = med.get(f"/api/oc/trabalhadores/{tid}").json()
    assert pm["historico"][0]["triagem"]["queixa"] == "Dor lombar" and pm["proximo_meses"] == 6
    # o histórico da clínica registra quem abriu dados clínicos
    hist = c.get("/api/colaboradores/historico").json() if c.get("/api/colaboradores/historico").status_code == 200 else None
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT COUNT(*) FROM historico WHERE acao = 'clinico' AND nome = 'Med Mt2'") >= 1
    assert hist is None or isinstance(hist, (dict, list))
    # o engenheiro não vê nada de atendimento; a recepção não mexe no PCMSO
    eng = _membro(c, slug, "eng.mt2@exemplo.com.br", "engenharia")
    assert eng.get(f"/api/oc/atendimentos/{aid}").status_code == 403
    assert eng.post(f"/api/oc/empresas/{e['id']}/pgr/riscos", json={"tipo": "fisico", "agente": "Calor", "probabilidade": 3, "severidade": 3}).status_code == 200
    assert rec.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": []}).status_code == 403


def test_portal_da_empresa_com_acesso_restrito():
    c, slug = _clinica("helena.mt3@exemplo.com.br")
    e = _empresa(c)
    d = c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita Ramos", "email": "rita.rh@metalvale.com.br"}).json()
    assert d["caminho"] == f"/c/{slug}/empresa/{d['token']}" and "{link}" in d["mensagem"]
    p = TestClient(main.app)
    v = p.get(f"/api/c/{slug}/empresa/{d['token']}").json()
    assert v["empresa"] == "Metal Vale" and v["master"] is True
    assert p.post(f"/api/c/{slug}/empresa/{d['token']}", json={"senha": SENHA}).status_code == 422  # sem aceitar o compromisso
    assert p.post(f"/api/c/{slug}/empresa/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    est = p.get("/api/auth/estado").json()
    assert est["user"]["papel"] == "empresa" and est["user"]["empresa"]["master"] is True
    # entra de novo pelo login normal
    p2 = TestClient(main.app)
    assert p2.post("/api/auth/entrar", json={"email": "rita.rh@metalvale.com.br", "senha": SENHA}).json()["papel"] == "empresa"
    # a área da clínica é fechada para a empresa
    assert p.get("/api/oc/empresas").status_code == 403 and p.get("/api/patients").status_code == 403 and p.get("/api/overview").status_code == 403
    # cadastra e importa os colaboradores
    assert p.post("/api/portal/colaboradores", json={"nome": "Ana Clara Dias", "cpf": CPFS[2], "setor_id": e["setor"], "cargo_id": e["cargo"],
                                                     "admissao": "2026-11-03"}).status_code == 200
    planilha = "Nome;CPF;Data de nascimento;Admissão;Setor;Cargo\nBruno Teixeira;714.602.380-01;01/02/1985;10/01/2024;Escritório;Assistente administrativo\n" \
               "Sem CPF Válido;123;;;Produção;Operador de prensa\nCarla Nunes;;15/07/1992;05/05/2023;Almoxarifado;Almoxarife\n"
    arq = {"nome": "colaboradores.csv", "dados": base64.b64encode(planilha.encode()).decode()}
    prev = p.post("/api/portal/importar/previa", json={"arquivo": arq}).json()
    assert prev["resumo"] == {"total": 3, "novos": 2, "atualizar": 0, "com_erro": 1}
    ok = [l for l in prev["linhas"] if not l["erros"]]
    r = p.post("/api/portal/importar/confirmar", json={"linhas": ok}).json()
    assert r["criados"] == 2 and not r["falhas"]
    est = p.get("/api/portal/estrutura").json()
    assert "Almoxarifado" in {s["nome"] for s in est["setores"]}  # o setor novo da planilha
    lista = p.get("/api/portal/colaboradores").json()["trabalhadores"]
    assert {t["nome"] for t in lista} == {"Ana Clara Dias", "Bruno Teixeira", "Carla Nunes"} and all(t["situacao"] == "sem_aso" for t in lista)
    ana = next(t for t in lista if t["nome"] == "Ana Clara Dias")
    # pede o exame; a clínica marca e conclui; a empresa vê o andamento e o apto, e baixa o ASO
    aid = p.post("/api/portal/atendimentos", json={"trabalhador_id": ana["id"], "tipo": "admissional", "data_preferida": "2026-11-04"}).json()["id"]
    assert c.get("/api/oc/atendimentos?status=solicitado").json()["atendimentos"][0]["id"] == aid
    assert any(x["chave"] == "pedidos" for x in c.get("/api/oc/pendencias").json()["pendencias"])
    c.patch(f"/api/oc/atendimentos/{aid}", json={"agendado_para": "2026-10-05T14:00"})
    c.post(f"/api/oc/atendimentos/{aid}/chegou", json={})
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "dispensado"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {"queixa": "Enxaqueca"}})
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto"})
    ats = p.get("/api/portal/atendimentos").json()["atendimentos"]
    assert ats[0]["conclusao"] == "apto" and ats[0]["etapa"] == "aso"
    aso = p.get(f"/api/portal/atendimentos/{aid}/aso")
    assert aso.status_code == 200 and "Ana Clara Dias" in aso.text and "Enxaqueca" not in aso.text
    det = p.get(f"/api/portal/colaboradores/{ana['id']}").json()
    assert "historico" not in det and "proximo_meses" not in det and "anamnese" not in str(det)
    # um acesso restrito ao Escritório: vê e cadastra só lá
    s = p.post("/api/portal/acessos", json={"nome": "Pedro do Escritório", "email": "pedro@metalvale.com.br", "setores": [e["setor2"]],
                                            "permissoes": ["colaboradores_ver", "colaboradores_editar", "acessos"]}).json()
    q = TestClient(main.app)
    assert q.post(f"/api/c/{slug}/empresa/{s['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert {t["nome"] for t in q.get("/api/portal/colaboradores").json()["trabalhadores"]} == {"Bruno Teixeira"}
    assert q.post("/api/portal/colaboradores", json={"nome": "Fora do Setor", "setor_id": e["setor"]}).status_code == 403
    assert q.post("/api/portal/colaboradores", json={"nome": "Dentro do Setor", "setor_id": e["setor2"]}).status_code == 200
    assert q.get(f"/api/portal/colaboradores/{ana['id']}").status_code == 404
    assert q.get("/api/portal/atendimentos").status_code == 200 and q.get("/api/portal/faturas").status_code == 403
    # quem é restrito não dá mais do que tem
    s2 = q.post("/api/portal/acessos", json={"nome": "Sub do Pedro", "email": "sub@metalvale.com.br", "setores": [e["setor"]],
                                             "permissoes": ["financeiro_ver", "colaboradores_ver"]}).json()
    sub = next(a for a in p.get("/api/portal/acessos").json()["acessos"] if a["id"] == s2["id"])
    assert sub["setores"] == [e["setor2"]] and sub["permissoes"] == ["colaboradores_ver"]
    # o master muda e desativa; a clínica vê os acessos da empresa
    assert p.patch(f"/api/portal/acessos/{s['id']}", json={"ativo": False}).status_code == 200
    assert q.get("/api/portal/colaboradores").status_code == 401
    assert len(c.get(f"/api/oc/empresas/{e['id']}/acessos").json()["acessos"]) == 3
    # o pedido de dados da clínica, respondido pela empresa
    sid = c.post(f"/api/oc/empresas/{e['id']}/solicitacoes", json={"texto": "Mandem a descrição das atividades do almoxarife."}).json()["id"]
    assert p.get("/api/portal/inicio").json()["solicitacoes"][0]["id"] == sid
    assert p.post(f"/api/portal/solicitacoes/{sid}/responder", json={"resposta": "Separa e confere materiais."}).status_code == 200
    assert any(x["chave"] == "solicitacoes" for x in c.get("/api/oc/pendencias").json()["pendencias"])


def test_pgr_pcmso_documentos_e_faturamento():
    c, slug = _clinica("helena.mt4@exemplo.com.br")
    e = _empresa(c, contrato={"modelo": "por_vida", "valor_vida": 12.5, "exames_inclusos": False, "dia_vencimento": 10,
                              "precos": {"audiometria": 50, "clinico": 70}, "servicos": [{"descricao": "Elaboração do PGR", "valor": 1500, "competencia": "2026-10"}]})
    # o PGR: o inventário, a ação, levar às funções
    r1 = c.post(f"/api/oc/empresas/{e['id']}/pgr/riscos", json={"tipo": "fisico", "agente": "Ruído", "setor_id": e["setor"], "cargos": [e["cargo"]],
                                                                  "fonte": "Prensas", "lesoes": "Perda auditiva", "medicao": "88 dB(A)", "limite": "85 dB(A)",
                                                                  "probabilidade": 4, "severidade": 4}).json()["id"]
    c.post(f"/api/oc/empresas/{e['id']}/pgr/riscos", json={"tipo": "psicossocial", "agente": "Metas excessivas", "setor_id": e["setor2"], "probabilidade": 3,
                                                            "severidade": 3, "controle_medico": False})
    c.post(f"/api/oc/empresas/{e['id']}/pgr/acoes", json={"risco_id": r1, "medida": "Enclausurar as prensas", "hierarquia": "engenharia",
                                                           "responsavel": "Manutenção", "prazo": "2026-09-30"})
    pg = c.get(f"/api/oc/empresas/{e['id']}/pgr").json()
    assert pg["resumo"]["riscos"] == 2 and pg["resumo"]["acoes_atrasadas"] == 1 and pg["riscos"][0]["nivel"]["nivel"] in ("Alto", "Moderado")
    assert c.post(f"/api/oc/empresas/{e['id']}/pgr/aplicar", json={}).json()["com_risco"] == 1
    est = c.get(f"/api/oc/empresas/{e['id']}").json()
    prensa = next(k for k in est["cargos"] if k["id"] == e["cargo"])
    adm = next(k for k in est["cargos"] if k["id"] == e["cargo2"])
    assert [r["agente"] for r in prensa["riscos"]] == ["Ruído"] and adm["riscos"][0]["tipo"] == "ausencia"
    doc = c.get(f"/api/oc/empresas/{e['id']}/pgr/documento")
    assert doc.status_code == 200 and "Enclausurar as prensas" in doc.text and "1.5.4.4.6.1" in doc.text
    # documentos e vencimentos
    d = c.post("/api/oc/sst/documentos", json={"empresa_id": e["id"], "tipo": "pgr", "emitido_em": "2024-11-20", "responsavel": "Eng. Caio"}).json()["id"]
    docs = c.get(f"/api/oc/sst/documentos?empresa_id={e['id']}").json()["documentos"]
    assert docs[0]["validade"] == "2026-11-20" and docs[0]["situacao"] == "vencendo"
    assert any(x["chave"] == "docs:vencendo" for x in c.get("/api/oc/pendencias").json()["pendencias"])
    c.patch(f"/api/oc/sst/documentos/{d}", json={"status": "vigente"})
    # o PCMSO: matriz, documento, planejamento e relatório
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "periodico_meses": 12, "demissional": True}]})
    assert "Audiometria tonal ocupacional" in c.get(f"/api/oc/empresas/{e['id']}/pcmso/documento").text
    t1 = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Rui Prensa", "cpf": CPFS[3], "cargo_id": e["cargo"], "admissao": "2025-01-10"}).json()["id"]
    c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Sara Escritório", "cpf": CPFS[4], "cargo_id": e["cargo2"], "admissao": "2025-01-10"})
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": t1, "tipo": "periodico", "agora": True}).json()["id"]
    ex = c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]
    assert [x["exame"] for x in ex] == ["audiometria"]
    c.patch(f"/api/oc/atendimento-exames/{ex[0]['id']}", json={"status": "realizado", "resultado": "alterado",
                                                               "valores": {"od": {"aerea": {str(f): 35 if f in (3000, 4000, 6000) else 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}},
                                                                           "oe": {"aerea": {str(f): 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}}}})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {}})
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "data": "2026-10-01"})
    rel = c.get(f"/api/oc/empresas/{e['id']}/pcmso/relatorio?inicio=2026-01-01&fim=2026-12-31").json()
    assert rel["atual"]["clinicos"] == 1 and rel["atual"]["alterados"]["Audiometria tonal ocupacional"]["total"] == 1
    assert "Produção" in rel["atual"]["alterados"]["Audiometria tonal ocupacional"]["por_setor"]
    assert c.get(f"/api/oc/empresas/{e['id']}/pcmso/relatorio/folha").status_code == 200
    # a CAT vai para a fila do eSocial com o prazo do S-2210
    c.post("/api/oc/cats", json={"trabalhador_id": t1, "data_acidente": "2026-10-02", "tipo": "tipico", "descricao": "Corte na mão"})
    ev = [x for x in c.get("/api/oc/esocial").json()["eventos"] if x["evento"] == "S-2210"][0]
    assert ev["prazo"] == "2026-10-05"
    # a fatura de outubro: mensalidade por vida, o exame pelo preço do contrato e o serviço avulso; entra no fluxo de caixa
    prev = c.post("/api/oc/faturas/previa", json={"empresa_id": e["id"], "competencia": "2026-10"}).json()
    totais = {i["descricao"].split(":")[0]: i["total"] for i in prev["itens"]}
    assert totais["Gestão de saúde ocupacional"] == 25.0 and totais["Exame clínico periódico"] == 70.0 and totais["Audiometria tonal ocupacional"] == 50.0
    assert totais["Elaboração do PGR"] == 1500.0 and prev["total"] == 1645.0 and prev["vencimento"] == "2026-11-10"
    fid = c.post("/api/oc/faturas", json={"empresa_id": e["id"], "competencia": "2026-10"}).json()["id"]
    assert c.post("/api/oc/faturas", json={"empresa_id": e["id"], "competencia": "2026-10"}).status_code == 409
    with db.usar(central.caminho(slug)):
        l = db.row("SELECT * FROM lancamentos WHERE id = (SELECT lancamento_id FROM faturas WHERE id = ?)", fid)
    assert l["categoria"] == "medicina_trabalho" and l["valor"] == 1645.0 and l["pagador_tipo"] == "pj" and l["pago_em"] is None
    f = c.post(f"/api/oc/faturas/{fid}/pagar", json={"pago_em": "2026-10-05"}).json()
    assert f["situacao"] == "paga"
    fluxo = c.get("/api/fluxo?de=2026-10-01&ate=2026-11-30")
    assert fluxo.status_code == 200 and "Fatura de outubro de 2026" in fluxo.text
    assert "Elaboração do PGR" in c.get(f"/api/oc/faturas/{fid}/folha").text
    # o exame já faturado não entra de novo
    assert not any(i["ref"].startswith("atendimento:") for i in c.post("/api/oc/faturas/previa", json={"empresa_id": e["id"], "competencia": "2026-10"}).json()["itens"])


def test_site_da_clinica_fala_com_empresas():
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Dra. Helena Prado", "email": "helena.mt-site@exemplo.com.br", "senha": SENHA,
                                                     "nome_consultorio": "Clínica Ocupar", "ramo": "medicina_trabalho"})
    assert r.status_code == 200, r.text
    s = c.get("/api/site").json()
    assert s["ramo"] == "medicina_trabalho" and s["cfp"] == []
    assert "Exames periódicos" in s["opcoes"]["temas"] and "Indústrias" in s["opcoes"]["publicos"]
    assert s["passos"]["formacao"] == "Responsáveis técnicos"
    d = c.post("/api/site/padrao", json={"base": {"temas": ["Exames admissionais", "PCMSO", "eSocial SST"], "publico": ["Indústrias"]}}).json()
    secoes = {x["tipo"]: x for x in d["rascunho"]["secoes"]} if "rascunho" in d else {x["tipo"]: x for x in d["secoes"]}
    assert [i["titulo"] for i in secoes["temas"]["itens"]] == ["Exames admissionais", "PCMSO", "eSocial SST"]
    texto = str(secoes).lower()
    assert "empresa" in texto and "terapia" not in texto and "sess" not in texto
    # uma clínica de psicologia continua com o site de antes
    outra = TestClient(main.app)
    assert outra.post("/api/auth/criar-consultorio", json={"nome": "Lia Psi", "email": "lia.psi-site@exemplo.com.br", "senha": SENHA}).status_code == 200
    p = outra.get("/api/site").json()
    assert p["ramo"] == "" and "Ansiedade" in p["opcoes"]["temas"]
