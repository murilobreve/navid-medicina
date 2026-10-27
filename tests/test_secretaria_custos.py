"""Íris and the practice's costs, by name (app/secretaria.py, app/custos.py): a cost that repeats in any way prepared on a
card and, on the yes, made in Custos, in the fluxo de caixa and on the agenda; changed (its value, another way of
repeating from a day on), deleted (the paid bills kept, or not), and a single bill changed or skipped. Also the Pix key
set from what she is told and a screen asked for by a path that does not exist. The model is replaced by a script; the
clock is fixed on Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
from app import secretaria
from tests.test_secretaria import _ler, _psi, _resultados, _sql, ferramenta, roteiro, texto, varias  # noqa: F401 - roteiro is a fixture


def _aprovar(c, p: dict) -> dict:
    return c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]


def _pedir(c, roteiro, chamada, frase="prepara isso para mim") -> dict:
    roteiro["respostas"] = [chamada]
    return c.post("/api/secretaria/conversa", json={"texto": frase}).json()["mensagem"]


def test_diarista_toda_sexta_entra_nos_custos_no_fluxo_e_na_agenda(roteiro):
    c, slug = _psi("iris-custos@exemplo.com.br", "Helena Duarte")
    # the rarer tools go by name through acao_no_navid; the turn ends at the card
    m = _pedir(c, roteiro, ferramenta("acao_no_navid", {"acao": "registrar_custo", "corpo": {"descricao": "Diarista", "valor": 150, "repete": "toda sexta"}},
                                      dizer="Preparei a diarista toda sexta, R$ 150. Confere?"), "inclui a diarista, 150 toda sexta")
    p = m["propostas"][0]
    assert p["resumo"] == "Registrar custo: Diarista, R$ 150, toda sexta, a partir de 05/10"
    assert "Limpeza e higiene" in p["detalhe"] and "Próximas: sex 09/10, sex 16/10, sex 23/10." in p["detalhe"] and len(roteiro["pedidos"]) == 1
    assert not _ler(slug, "SELECT 1 FROM custos")
    feito = _aprovar(c, p)
    assert feito["estado"] == "feita"
    cid = _ler(slug, "SELECT id FROM custos WHERE descricao = 'Diarista'")[0]["id"]
    assert [d["data"] for d in _ler(slug, "SELECT data FROM despesas WHERE custo_id = ? ORDER BY data", cid)] == ["2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30"]
    fluxo = c.get("/api/fluxo", params={"de": "2026-10-01", "ate": "2026-10-31"}).json()["movimentos"]
    assert len([x for x in fluxo if x["descricao"] == "Diarista"]) == 4
    marcos = c.get("/api/agenda/marcos", params={"de": "2026-11-01", "ate": "2026-11-15"}).json()
    assert [x["data"] for x in marcos if x["titulo"] == "Vence: Diarista"] == ["2026-11-06", "2026-11-13"]
    # the rent every month on the 10th, written as people say it
    p = _pedir(c, roteiro, ferramenta("registrar_custo", {"descricao": "Aluguel", "valor": 1500, "repete": "todo mês", "dia": 10}))["propostas"][0]
    assert p["resumo"] == "Registrar custo: Aluguel, R$ 1.500, todo mês, dia 10" and "Aluguel da clínica" in p["detalhe"]
    _aprovar(c, p)
    # every 3 days and every 2 months too
    p = _pedir(c, roteiro, ferramenta("registrar_custo", {"descricao": "Flores da recepção", "valor": 40, "repete": "a cada 3 dias"}))["propostas"][0]
    assert p["resumo"] == "Registrar custo: Flores da recepção, R$ 40, a cada 3 dias, a partir de 05/10" and "Categoria: Outros." in p["detalhe"]
    p = _pedir(c, roteiro, ferramenta("registrar_custo", {"descricao": "Dedetização", "valor": 200, "repete": "bimestral", "dia": 5}))["propostas"][0]
    assert p["resumo"].endswith("a cada 2 meses, dia 5")
    # what she reads back: how each repeats, the next bill (a lookup: the turn goes on to her answer)
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "ver_custos", "corpo": {"nome": "diarista"}}), texto("A diarista vence toda sexta.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "quais são meus custos da diarista?"}).json()["mensagem"]
    lido = _resultados(roteiro["pedidos"][-1])[0]["content"]
    assert m["texto"] == "A diarista vence toda sexta." and '"repete": "toda sexta"' in lido and '"proxima_conta": {"dia": "2026-10-09"' in lido


def test_mudar_trocar_o_dia_uma_conta_so_pular_e_apagar(roteiro):
    c, slug = _psi("iris-custos-mudar@exemplo.com.br", "Helena Duarte")
    for corpo in ({"descricao": "Diarista", "categoria": "limpeza", "tipo": "semanal", "dias_semana": [4], "valor": 150, "inicio": "2026-10-05"},
                  {"descricao": "Aluguel", "categoria": "aluguel", "tipo": "mensal", "dia": 10, "valor": 1500, "inicio": "2026-10"},
                  {"descricao": "Internet", "categoria": "internet", "tipo": "mensal", "dia": 15, "valor": 120, "inicio": "2026-09", "passados_pagos": True},
                  {"descricao": "Água", "categoria": "agua", "tipo": "mensal", "dia": 20, "valor": 100, "inicio": "2026-10"}):
        assert c.post("/api/custos", json=corpo).status_code == 200
    diarista = _ler(slug, "SELECT id FROM custos WHERE descricao = 'Diarista'")[0]["id"]
    # one bill only (pontual): that Friday's value; another Friday skipped
    p = _pedir(c, roteiro, ferramenta("mudar_conta", {"nome": "diarista", "dia": "2026-10-09", "valor": 180}))["propostas"][0]
    assert p["resumo"] == "Mudar a conta Diarista de 09/10 (R$ 150): valor para R$ 180" and "Só essa conta muda" in p["detalhe"]
    _aprovar(c, p)
    p = _pedir(c, roteiro, ferramenta("mudar_conta", {"nome": "Diarista", "dia": "2026-10-16", "pular": True}))["propostas"][0]
    assert p["resumo"] == "Tirar a conta Diarista de 16/10 (R$ 150): não houve nesse dia" and p["tipo"] == "remover"
    _aprovar(c, p)
    contas = {d["data"]: (d["valor"], d["pulada"]) for d in _ler(slug, "SELECT data, valor, pulada FROM despesas WHERE custo_id = ?", diarista)}
    assert contas["2026-10-09"] == (180, 0) and contas["2026-10-16"][1] == 1 and contas["2026-10-23"] == (150, 0)
    # the rent's value from now on
    p = _pedir(c, roteiro, ferramenta("mudar_custo", {"nome": "aluguel", "valor": 1600}))["propostas"][0]
    assert p["resumo"] == "Mudar o custo Aluguel: valor de R$ 1.500 para R$ 1.600"
    _aprovar(c, p)
    assert _ler(slug, "SELECT valor FROM despesas WHERE descricao = 'Aluguel'") == [{"valor": 1600}]
    # another weekday from a day on: the Friday rule ends the day before, a Monday one starts
    p = _pedir(c, roteiro, ferramenta("mudar_custo", {"nome": "Diarista", "repete": "semanal", "dias_semana": "segunda", "a_partir_de": "2026-10-19"}))["propostas"][0]
    assert p["resumo"] == "Mudar o custo Diarista: de toda sexta para toda segunda, a partir de 19/10"
    assert "Próximas: seg 19/10, seg 26/10, seg 02/11." in p["detalhe"]
    _aprovar(c, p)
    novo = _ler(slug, "SELECT id, dias_semana, inicio_data FROM custos WHERE descricao = 'Diarista' AND id != ?", diarista)[0]
    assert novo["dias_semana"] == "0" and novo["inicio_data"] == "2026-10-19"
    assert _ler(slug, "SELECT fim_data FROM custos WHERE id = ?", diarista) == [{"fim_data": "2026-10-18"}]
    # "exclua o compromisso mensal de Internet, apenas": the rule and its open bills go, the paid ones stay
    p = _pedir(c, roteiro, ferramenta("apagar_custo", {"nome": "Internet"}), "exclua o custo mensal de internet")["propostas"][0]
    assert p["resumo"] == "Apagar o custo Internet (R$ 120, todo mês, dia 15)" and "(1 conta paga fica.)" in p["detalhe"]
    _aprovar(c, p)
    assert not _ler(slug, "SELECT 1 FROM custos WHERE descricao = 'Internet'")
    assert _ler(slug, "SELECT data, custo_id FROM despesas WHERE descricao = 'Internet'") == [{"data": "2026-09-15", "custo_id": None}]
    # several at once, the paid bills too
    p = _pedir(c, roteiro, ferramenta("apagar_custo", {"nomes": ["aluguel", "água"], "inclusive_pagas": True}))["propostas"][0]
    assert p["resumo"] == "Apagar 2 custos: Aluguel e Água" and "inclusive as já pagas" in p["detalhe"]
    _aprovar(c, p)
    assert not _ler(slug, "SELECT 1 FROM despesas WHERE descricao IN ('Aluguel', 'Água')")
    # a name that is not there: she is told which exist
    roteiro["respostas"] = [ferramenta("apagar_custo", {"nome": "luz"}), texto("Não achei a luz nos custos.")]
    c.post("/api/secretaria/conversa", json={"texto": "apaga a luz"})
    assert "Não achei um custo chamado luz. Os que existem: Diarista" in _resultados(roteiro["pedidos"][-1])[0]["content"]


def test_chave_pix_pelo_cpf_e_tela_que_nao_existe(roteiro):
    c, slug = _psi("iris-pix@exemplo.com.br", "Helena Duarte")
    # "é o meu CPF mesmo": without a CPF kept she asks for it; with one, the card has it
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "mudar_configuracao", "corpo": {"campo": "chave_pix", "valor": "meu cpf"}}),
                            texto("Qual é o número do seu CPF?")]
    c.post("/api/secretaria/conversa", json={"texto": "cadastra minha chave pix? é meu cpf mesmo"})
    assert "Não tenho o seu CPF guardado" in _resultados(roteiro["pedidos"][-1])[0]["content"]
    _sql(slug, "UPDATE profile SET fiscal = '{\"cpf\": \"529.982.247-25\"}'")
    p = _pedir(c, roteiro, ferramenta("acao_no_navid", {"acao": "mudar_configuracao", "corpo": {"campo": "chave_pix", "valor": "é o meu cpf mesmo"}}))["propostas"][0]
    assert p["resumo"] == "Mudar a chave Pix de (vazio) para 52998224725"
    _aprovar(c, p)
    assert _ler(slug, "SELECT chave_pix FROM profile") == [{"chave_pix": "52998224725"}]
    # she reads it back
    assert secretaria.REGRAS.count("ver_configuracoes (mostra a chave Pix") == 1
    # a path that does not exist, but clearly means one: that screen's button
    m = _pedir(c, roteiro, ferramenta("abrir_tela", {"caminho": "/configuracoes/pix", "rotulo": "Ver chave Pix"}, dizer="Abri a tela do Pix."))
    assert m["links"] == [{"caminho": "/configuracoes?aba=pagamentos", "rotulo": "Ver chave Pix"}]
    # Navid's whole address written in the text: a button, never a link out
    roteiro["respostas"] = [texto("Confira aqui:\n[Ver chave Pix](https://www.navid.com.br/configuracoes?aba=pagamentos)")]
    m = c.post("/api/secretaria/conversa", json={"texto": "onde vejo?"}).json()["mensagem"]
    assert m["texto"] == "Confira aqui:" and m["links"] == [{"caminho": "/configuracoes?aba=pagamentos", "rotulo": "Ver chave Pix"}]
