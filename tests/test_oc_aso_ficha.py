"""O ASO e a ficha: a função, os riscos e os exames na folha, a função que mudou com o atendimento aberto, a prévia,
as perguntas novas da anamnese, o que vem do último exame e a ficha impressa (preenchida só para o médico)."""
from datetime import date

from app import normas
from tests.test_medicina_trabalho import CPFS, _clinica, _empresa, _membro


def _aberto(c, e, cpf=CPFS[0], tipo="periodico", **extra) -> tuple[int, int]:
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": e["id"], "nome": "José Carlos Pereira", "cpf": cpf, "cargo_id": e["cargo"], "matricula": "M-77",
                                                "nascimento": "1986-03-10", **extra}).json()["id"]
    r = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": tipo, "agora": True, **({"novo_cargo_id": e["cargo2"]} if tipo == "mudanca" else {})})
    assert r.status_code == 200, r.text
    return tid, r.json()["id"]


def _terminar(c, aid: int, **conclusao):
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        if x["status"] == "pendente":
            c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "dispensado"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {"respostas": {"audicao": True}}, "exame_fisico": {}})
    r = c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", **conclusao})
    assert r.status_code == 200, r.text


def test_a_funcao_mudou_com_o_atendimento_aberto():
    c, _ = _clinica("helena.aso1@exemplo.com.br")
    e = _empresa(c)
    _, aid = _aberto(c, e)
    f = c.get(f"/api/oc/atendimentos/{aid}").json()
    assert f["funcao"]["cbo"] == "722410" and f["funcao_mudou"] == [] and f["exames"] == []
    # the PCMSO and the PGR are finished after the worker arrived
    c.put(f"/api/oc/cargos/{e['cargo']}/riscos", json={"riscos": [{"tipo": "fisico", "agente": "Ruído contínuo"}, {"tipo": "quimico", "agente": "Fumos com chumbo"}]})
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "audiometria", "periodico_meses": 12}]})
    aviso = " ".join(c.get(f"/api/oc/atendimentos/{aid}").json()["funcao_mudou"])
    assert "entrou Fumos com chumbo" in aviso and "saiu Trabalho em altura" in aviso and "Audiometria" in aviso
    f = c.post(f"/api/oc/atendimentos/{aid}/atualizar-funcao", json={}).json()
    assert f["funcao_mudou"] == [] and {r["agente"] for r in f["riscos"]} == {"Ruído contínuo", "Fumos com chumbo"}
    assert [(x["exame"], x["motivos"]) for x in f["exames"]] == [("audiometria", ["Ruído contínuo"])]
    _terminar(c, aid)
    assert c.post(f"/api/oc/atendimentos/{aid}/atualizar-funcao", json={}).status_code == 409  # issued: stays as it was


def test_sem_funcao_escolhe_no_atendimento():
    c, _ = _clinica("helena.aso2@exemplo.com.br")
    e = _empresa(c)
    tid, aid = _aberto(c, e, cargo_id=None)
    f = c.get(f"/api/oc/atendimentos/{aid}").json()
    assert not f["cargo_nome"] and any("sem função" in a for a in f["alertas"])
    assert c.post(f"/api/oc/atendimentos/{aid}/atualizar-funcao", json={}).status_code == 422
    f = c.post(f"/api/oc/atendimentos/{aid}/atualizar-funcao", json={"cargo_id": e["cargo"]}).json()
    assert f["cargo_nome"] == "Operador de prensa" and f["setor_nome"] == "Produção" and f["aptidoes_pedidas"] == ["altura"]
    assert c.get(f"/api/oc/trabalhadores/{tid}").json()["cargo_id"] == e["cargo"]
    assert c.post(f"/api/oc/atendimentos/{aid}/atualizar-funcao", json={"cargo_id": e["cargo2"]}).status_code == 409


def test_previa_e_aso_com_funcao_riscos_e_exames():
    c, slug = _clinica("helena.aso3@exemplo.com.br")
    e = _empresa(c)
    c.put(f"/api/oc/cargos/{e['cargo']}/exames", json={"exames": [{"exame": "glicemia", "periodico_meses": 12}, {"exame": "hemograma", "periodico_meses": 12}]})
    _, aid = _aberto(c, e)
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "resultado": "alterado", "laudo": "segredo do laudo"})
    pre = c.post(f"/api/oc/atendimentos/{aid}/aso/previa", json={"conclusao": "inapto", "aptidoes": {"altura": "inapto", "x": "apto"}, "observacoes_aso": "Usar óculos",
                                                                   "medico": {"nome": "Dra. Ana", "crm": "123", "uf": "SP"}})
    pre = c.get("/api" + pre.json()["caminho"])
    assert pre.status_code == 200 and "sem valor" in pre.text and "Usar óculos" in pre.text and "Dra. Ana" in pre.text
    assert c.get(f"/api/oc/atendimentos/{aid}").json()["status"] != "concluido"  # nothing was issued
    enf = _membro(c, slug, "enf.aso3@exemplo.com.br", "enfermagem")
    assert enf.get(pre.request.url.path).status_code == 403 and c.get(f"/api/oc/atendimentos/{aid}/aso/previa/nada").status_code == 404
    assert enf.post(f"/api/oc/atendimentos/{aid}/aso/previa", json={}).status_code == 403
    _terminar(c, aid)
    t = c.get(f"/api/oc/atendimentos/{aid}/aso").text
    for trecho in ("Operador de prensa (CBO 722410)", "Opera prensa hidráulica", "Produção", "10/03/1986 (40 anos)", "M-77", "<td class=\"\">Físico</td>", "Ruído contínuo",
                   "Trabalho em altura", "Relacionado a", "PCMSO da empresa"):
        assert trecho in t, trecho
    assert "segredo do laudo" not in t and "Alterado" not in t and "audição" not in t.lower()
    # the sheet keeps the function of the day
    c.patch(f"/api/oc/cargos/{e['cargo']}", json={"descricao": "Outra coisa"})
    assert "Opera prensa hidráulica" in c.get(f"/api/oc/atendimentos/{aid}/aso").text


def test_mudanca_de_riscos_mostra_as_duas_funcoes():
    c, _ = _clinica("helena.aso4@exemplo.com.br")
    e = _empresa(c)
    _, aid = _aberto(c, e, tipo="mudanca")
    _terminar(c, aid)
    t = c.get(f"/api/oc/atendimentos/{aid}/aso").text
    assert "Nova função" in t and "Assistente administrativo" in t and "Função anterior" in t and "Operador de prensa" in t
    assert "não informados no PGR" in t  # that function has nothing registered: never "no risk"


def test_ficha_com_foco_historia_e_o_ultimo_exame():
    c, slug = _clinica("helena.aso5@exemplo.com.br")
    e = _empresa(c)
    tid, aid = _aberto(c, e)
    f = c.get(f"/api/oc/atendimentos/{aid}").json()
    assert f["foco"]["perguntas"]["audicao"] == ["Ruído contínuo"] and "altura_medo" in f["foco"]["perguntas"] and f["anterior"] is None
    corpo = {"anamnese": {"respostas": {"audicao": True, "renal": False, "inventada": True}, "detalhes": {"audicao": "zumbido à noite"}, "epi_uso": "as_vezes",
                          "epi_quais": "Protetor", "mao_dominante": "pé", "avaliacao": "H83.3", "conduta": "Encaminhar ao otorrino",
                          "empregos": [{"empresa": "Serralheria Sol", "funcao": "Ajudante", "tempo": "3 anos", "exposicao": "Ruído"}, {"empresa": ""}, "x"]},
             "exame_fisico": {"ouvidos": {"normal": False, "texto": "Rolha de cerume"}}}
    f = c.put(f"/api/oc/atendimentos/{aid}/clinico", json=corpo).json()
    an = f["anamnese"]
    assert an["respostas"] == {"audicao": True, "renal": False} and an["epi_uso"] == "as_vezes" and "mao_dominante" not in an
    assert len(an["empregos"]) == 1 and an["conduta"] == "Encaminhar ao otorrino"
    folha = c.get(f"/api/oc/atendimentos/{aid}/ficha").text
    for x in ("Serralheria Sol", "zumbido à noite", "Rolha de cerume", "H83.3", "Encaminhar ao otorrino", "Usa às vezes"):
        assert x in folha, x
    branco = c.get(f"/api/oc/atendimentos/{aid}/ficha?branco=1").text
    assert "Operador de prensa" in branco and "Ruído contínuo" in branco and "zumbido à noite" not in branco and "Rolha" not in branco
    enf = _membro(c, slug, "enf.aso5@exemplo.com.br", "enfermagem")
    assert enf.get(f"/api/oc/atendimentos/{aid}/ficha").status_code == 403 and enf.get(f"/api/oc/atendimentos/{aid}/ficha?branco=1").status_code == 200
    assert enf.get(f"/api/oc/atendimentos/{aid}").json()["anterior"] is None
    rec = _membro(c, slug, "rec.aso5@exemplo.com.br", "recepcionista")
    assert not {"foco", "anterior", "anamnese"} & set(rec.get(f"/api/oc/atendimentos/{aid}").json())
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto"})
    novo = c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "retorno", "agora": True}).json()["id"]
    ant = c.get(f"/api/oc/atendimentos/{novo}").json()["anterior"]
    assert ant["anamnese"]["detalhes"]["audicao"] == "zumbido à noite" and ant["tipo_nome"] == "Periódico"


def test_cada_pergunta_em_um_grupo_so():
    grupos = [k for _, ks in normas.ANAMNESE_GRUPOS for k in ks]
    assert sorted(grupos) == sorted(k for k, _ in normas.ANAMNESE_PERGUNTAS)
    sistemas = {k for k, _ in normas.EXAME_FISICO}
    for _, perguntas, fisico in normas.FOCO_CLINICO:
        assert set(perguntas) <= set(grupos) and set(fisico) <= sistemas


def test_o_motivo_nao_repete_a_mesma_norma():
    assert normas.rotulos_da_funcao(["Eletricidade (NR-10)"], ["eletricidade", "altura"]) == ["Eletricidade (NR-10)", normas.APTIDOES["altura"]]
    assert normas.rotulos_da_funcao(["Trabalho em altura"], ["altura"]) == ["Trabalho em altura"]
    assert normas.rotulos_da_funcao([], ["altura"]) == [normas.APTIDOES["altura"]]


def test_planejamento_do_pcmso_comeca_no_mes_de_hoje(monkeypatch):
    from app import ocupacional, sst
    monkeypatch.setattr(sst, "hoje", lambda: date(2026, 12, 30))
    itens = [{"nome": "Exame clínico", "vence_em": "2026-10-01", "meses": 12}, {"nome": "Tolueno", "vence_em": "2027-01-31", "meses": 6}, {"nome": "Sem data", "vence_em": None}]
    monkeypatch.setattr(ocupacional, "situacoes", lambda *_: {1: {"itens": itens}})
    meses = dict(sst.proximos_meses(1))
    assert list(meses)[0] == "12/2026" and list(meses)[-1] == "11/2027" and len(meses) == 12
    assert meses["12/2026"] == {"Exame clínico": 1} and meses["01/2027"] == {"Tolueno": 1} and meses["07/2027"] == {"Tolueno": 1}
