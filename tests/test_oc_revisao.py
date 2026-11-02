"""O que a revisão do Navid Medicina do Trabalho encontrou, para não voltar: o portal sem tomada da conta do master, os
cartões da Íris com as permissões da tela, a importação que não junta pessoas diferentes, o resultado de exame fora do
alcance de quem não é médico, a periodicidade da NR-7 nunca mais longa que o máximo, os afastamentos que terminam
sozinhos, o primeiro vencimento de um exame só do periódico, o ASO com riscos "não informados", a retificação do
eSocial, o tipo do ASO que não muda depois de emitido e o exame do PCMSO que só o médico tira."""
import base64

from fastapi.testclient import TestClient

from app import central, db, main
from tests.test_medicina_trabalho import CPFS, SENHA, _clinica, _empresa, _membro
from tests.test_secretaria import _psi, ferramenta, roteiro, texto  # noqa: F401 (roteiro: the fixture)


def _ler(slug: str, sql: str, *args):
    with db.usar(central.caminho(slug)):
        return db.rows(sql, *args)


def _aso(c, tid: int, **concluir) -> int:
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agora": True}).json()["id"]
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "dispensado"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {}})
    r = c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"nome": "Dr. Paulo", "crm": "CRM 654321", "uf": "SP"},
                                                             **concluir})
    assert r.status_code == 200, r.text
    return aid


def test_portal_ninguem_toma_a_conta_do_master():
    c, slug = _clinica("helena.rev1@exemplo.com.br")
    e = _empresa(c)
    d = c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": "Rita Ramos", "email": "rita.rev1@metalvale.com.br"}).json()
    m = TestClient(main.app)
    assert m.post(f"/api/c/{slug}/empresa/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    master_id = m.get("/api/auth/estado").json()["user"]["id"]
    s = m.post("/api/portal/acessos", json={"nome": "Pedro", "email": "pedro.rev1@metalvale.com.br", "setores": [e["setor2"]],
                                            "permissoes": ["colaboradores_ver", "acessos"]}).json()
    pe = TestClient(main.app)
    assert pe.post(f"/api/c/{slug}/empresa/{s['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert pe.post(f"/api/portal/acessos/{master_id}/convite", json={}).status_code == 403  # o link que trocaria a senha do master
    assert pe.delete(f"/api/portal/acessos/{master_id}").status_code == 403
    # quem já criou a senha só ganha link novo pelo master
    sub = pe.post("/api/portal/acessos", json={"nome": "Sub", "email": "sub.rev1@metalvale.com.br", "permissoes": ["colaboradores_ver"]}).json()
    novo = pe.post(f"/api/portal/acessos/{sub['id']}/convite", json={})  # ainda não criou a senha: reenviar pode
    assert novo.status_code == 200
    assert TestClient(main.app).post(f"/api/c/{slug}/empresa/{novo.json()['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert pe.post(f"/api/portal/acessos/{sub['id']}/convite", json={}).status_code == 403
    assert m.post(f"/api/portal/acessos/{sub['id']}/convite", json={}).status_code == 200
    # quem é restrito não vê as faturas (os itens citam colaboradores de outras áreas) nem os acessos de fora
    assert pe.get("/api/portal/faturas").status_code == 403
    assert {a["email"] for a in pe.get("/api/portal/acessos").json()["acessos"]} == {"pedro.rev1@metalvale.com.br", "sub.rev1@metalvale.com.br"}
    # a empresa pausada: as sessões abertas param também
    c.patch(f"/api/oc/empresas/{e['id']}", json={"status": "inativa"})
    assert m.get("/api/portal/inicio").status_code == 403


def test_cartoes_da_iris_respeitam_a_funcao(roteiro):
    c, slug = _psi("iris.rev@exemplo.com.br", "Dra. Helena Prado")
    eid = c.post("/api/oc/empresas", json={"razao_social": "Metalúrgica Vale Ltda", "inscricao": "11.222.333/0001-81"}).json()["id"]
    fono = _membro(c, slug, "fono.rev@exemplo.com.br", "fono")
    roteiro["respostas"] = [ferramenta("liberar_portal_empresa", {"empresa_id": eid, "nome": "Rita Ramos", "email": "rita.rev@metalvale.com.br"}),
                            texto("Não deu.")]
    m = fono.post("/api/secretaria/conversa", json={"texto": "libera o portal para a rita"}).json()["mensagem"]
    assert not m["propostas"]  # a fono não libera o portal na tela: nem pela Íris
    assert not _ler(slug, "SELECT 1 FROM empresa_usuarios")


def test_importacao_nao_junta_pessoas_diferentes():
    c, slug = _clinica("helena.rev2@exemplo.com.br")
    e = _empresa(c)
    planilha = ("Nome;CPF;Código do Cargo;Cargo;Matrícula\n"
                f"Ana Lima;{CPFS[0]};10;Soldador;M1\nBruno Costa;{CPFS[1]};10;Soldador;M2\nCarla Dias;{CPFS[2]};10;Soldador;M3\n")
    arq = {"nome": "colaboradores.csv", "dados": base64.b64encode(planilha.encode()).decode()}
    prev = c.post("/api/oc/importar/previa", json={"empresa_id": e["id"], "arquivo": arq}).json()
    assert prev["mapa"]["matricula"] == 4 and prev["resumo"]["novos"] == 3
    r = c.post("/api/oc/importar/confirmar", json={"empresa_id": e["id"], "linhas": [x for x in prev["linhas"] if not x["erros"]]}).json()
    assert r["criados"] == 3
    # a mesma matrícula com outro CPF é outra pessoa: erro, nunca a troca do cadastro
    outra = f"Nome;CPF;Matrícula\nDiego Rocha;{CPFS[3]};M1\n"
    prev = c.post("/api/oc/importar/previa", json={"empresa_id": e["id"], "arquivo": {"nome": "x.csv", "dados": base64.b64encode(outra.encode()).decode()}}).json()
    assert prev["linhas"][0]["erros"] and "outra pessoa" in prev["linhas"][0]["erros"][0]
    assert {x["nome"] for x in _ler(slug, "SELECT nome FROM trabalhadores")} == {"Ana Lima", "Bruno Costa", "Carla Dias"}


def test_resultado_so_para_o_medico_e_retificacao_do_esocial():
    c, slug = _clinica("helena.rev3@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "admissional": True, "periodico_meses": 12}]})
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Carlos Nunes", "cpf": CPFS[3], "cargo_id": e["cargo"],
                                                "matricula": "M9"}).json()["id"]
    aid = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agora": True}).json()["id"]
    ea = c.get(f"/api/oc/atendimentos/{aid}").json()["exames"][0]["id"]
    audio = {"od": {"aerea": {str(f): 45 if f == 4000 else 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}},
             "oe": {"aerea": {str(f): 15 for f in (500, 1000, 2000, 3000, 4000, 6000, 8000)}}}
    c.patch(f"/api/oc/atendimento-exames/{ea}", json={"status": "realizado", "valores": audio, "data": "2026-10-05"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {}})
    c.patch(f"/api/oc/atendimentos/{aid}", json={"autoriza_resultado": True})
    assert c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"nome": "Dr. Paulo", "crm": "CRM 654321", "uf": "SP"}}).status_code == 200
    ev = next(v for v in c.get("/api/oc/esocial").json()["eventos"] if v["evento"] == "S-2220")
    eng = _membro(c, slug, "eng.rev3@exemplo.com.br", "engenharia")
    assert all(x["ind"] is None for x in eng.get(f"/api/oc/esocial/{ev['id']}").json()["dados"]["exames"])
    assert "<indResult>" not in eng.get(f"/api/oc/esocial/{ev['id']}/xml").text
    xml = c.get(f"/api/oc/esocial/{ev['id']}/xml").text
    assert "<indResult>2</indResult>" in xml and "<procRealizado>0295</procRealizado>" in xml and "<nrCRM>654321</nrCRM>" in xml
    assert "<matricula>M9</matricula>" in xml and "codCateg" not in xml
    # enviado, reaberto e concluído de novo como inapto: vira uma retificação na fila, com o recibo do enviado
    c.post(f"/api/oc/esocial/{ev['id']}/enviado", json={"recibo": "1.2.0000000000000000001"})
    c.post(f"/api/oc/atendimentos/{aid}/reabrir", json={})
    assert c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "inapto"}).status_code == 200
    ret = next(v for v in c.get("/api/oc/esocial").json()["eventos"] if v["evento"] == "S-2220" and v["status"] == "pendente")
    assert ret["retifica_id"] == ev["id"]
    xml = c.get(f"/api/oc/esocial/{ret['id']}/xml").text
    assert "<indRetif>2</indRetif><nrRecibo>1.2.0000000000000000001</nrRecibo>" in xml and "<resAso>2</resAso>" in xml


def test_periodicidade_afastamento_e_vencimentos():
    c, slug = _clinica("helena.rev4@exemplo.com.br")
    e = _empresa(c)  # a função do soldador tem ruído (exposto): periódico anual no máximo
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "ttma", "admissional": False, "periodico_meses": 6}]})
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Carlos Nunes", "cpf": CPFS[3], "cargo_id": e["cargo"],
                                                "admissao": "2026-10-01"}).json()["id"]
    _aso(c, tid, proximo_meses=24)
    sit = c.get(f"/api/oc/trabalhadores/{tid}").json()["situacao"]
    clinico = next(i for i in sit["itens"] if i["exame"] == "clinico")
    ttma = next(i for i in sit["itens"] if i["exame"] == "ttma")
    assert clinico["meses"] == 12 and clinico["vence_em"] == "2027-10-05"  # 24 pedidos, a NR-7 para expostos é 12
    assert ttma["vence_em"] == "2027-04-01" and sit["situacao"] == "em_dia"  # só do periódico: vence 6 meses depois da admissão
    assert c.patch(f"/api/oc/cargos/{e['cargo']}", json={"periodicidade_clinica": 60}).status_code == 422
    # um afastamento que já terminou: o colaborador volta a ativo e o retorno aparece como pendente
    c.post(f"/api/oc/trabalhadores/{tid}/afastamentos", json={"inicio": "2026-08-01", "fim": "2026-09-20", "motivo": "doenca"})
    t = c.get(f"/api/oc/trabalhadores/{tid}").json()
    assert t["status"] == "ativo" and t["situacao"]["situacao"] == "pendente"
    assert any(p["tipo"] == "retorno" for p in t["situacao"]["pendencias"])
    assert c.delete("/api/oc/afastamentos/999999").status_code == 404


def test_aso_conclusao_tipo_e_exames_do_pcmso():
    c, slug = _clinica("helena.rev5@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo2']}/riscos", json={"riscos": []})
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "admissional": True, "periodico_meses": 12}]})
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Ana Lima", "cpf": CPFS[0], "cargo_id": e["cargo"]}).json()["id"]
    marcado = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agendado_para": "2026-10-06T08:00"}).json()["id"]
    # sem chegada e sem exame clínico, não há ASO; a ficha diz o que falta
    f = c.get(f"/api/oc/atendimentos/{marcado}").json()
    assert len(f["falta_para_concluir"]) == 3 and f["exames"][0]["do_pcmso"] is True
    assert c.post(f"/api/oc/atendimentos/{marcado}/concluir", json={"conclusao": "apto"}).status_code == 409
    # a recepção não tira o exame que o PCMSO pede
    rec = _membro(c, slug, "rec.rev5@exemplo.com.br", "recepcionista")
    assert rec.delete(f"/api/oc/atendimento-exames/{f['exames'][0]['id']}").status_code == 403
    c.post(f"/api/oc/atendimentos/{marcado}/cancelar", json={})
    # sem riscos cadastrados, o ASO não afirma "ausência de riscos"
    t2 = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "Bruno Costa", "cpf": CPFS[1], "cargo_id": e["cargo2"]}).json()["id"]
    aid = _aso(c, t2)
    html = c.get(f"/api/oc/atendimentos/{aid}/aso").text
    assert "não informados" in html and "Ausência de perigos" not in html and "CRM 654321/SP" in html and "CRM CRM" not in html
    # emitido, o tipo do ASO não muda mais
    assert c.patch(f"/api/oc/atendimentos/{aid}", json={"tipo": "demissional"}).status_code == 409
