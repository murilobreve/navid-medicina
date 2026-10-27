"""Costs that repeat in any way (app/custos.py): every day, every n days, every week on some weekdays, every 15 days,
every 2, 3 or 6 months. Each time one falls due is a bill, and the bills are what the fluxo de caixa and the agenda's
"Financeiro" strip read: a cost created, changed, skipped once or deleted shows the same everywhere. The clock is fixed
on Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import central, custos, db, main

SLUG: dict[str, str] = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lia Repete", "email": "custos-repete@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


def _contas(cid: int) -> list[dict]:
    with db.usar(central.caminho(SLUG["s"])):
        return db.rows("SELECT id, data, mes, valor, paga_em, pulada FROM despesas WHERE custo_id = ? ORDER BY data", cid)


def _novo(api, **b) -> int:
    r = api.post("/api/custos", json={"categoria": "limpeza", "valor": 150, **b})
    assert r.status_code == 200, r.text
    return r.json()["custo_id"]


def _regra(api, cid: int) -> dict:
    return next(r for r in api.get("/api/custos").json()["regras"] if r["id"] == cid)


def test_toda_sexta_vira_uma_conta_por_sexta_no_fluxo_e_na_agenda(api):
    cid = _novo(api, descricao="Diarista", tipo="semanal", dias_semana="sexta", inicio="2026-10-05")
    assert [c["data"] for c in _contas(cid)] == ["2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30"]
    assert all(c["mes"] == c["data"] for c in _contas(cid))  # each bill knows which of its rule it is: its day
    r = _regra(api, cid)
    assert r["repeticao"] == "toda sexta" and r["por_dia"] and r["dias_semana"] == [4] and r["ativa"]
    mes = api.get("/api/custos", params={"mes": "2026-10"}).json()
    linhas = [x for x in mes["lancadas"] if x["custo_id"] == cid]
    assert len(linhas) == 4 and {x["repeticao"] for x in linhas} == {"toda sexta"} and mes["total"] >= 600
    # the cash flow: one outgoing each Friday
    fluxo = api.get("/api/fluxo", params={"de": "2026-10-01", "ate": "2026-10-31"}).json()["movimentos"]
    assert [m["data"] for m in fluxo if m["descricao"] == "Diarista"] == ["2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30"]
    # the agenda: the Fridays of this month and of the next, the ones not made yet as foreseen
    marcos = api.get("/api/agenda/marcos", params={"de": "2026-10-26", "ate": "2026-11-15"}).json()
    sextas = [(m["data"], m["detalhe"]) for m in marcos if m["titulo"] == "Vence: Diarista"]
    assert [d for d, _ in sextas] == ["2026-10-30", "2026-11-06", "2026-11-13"]
    assert sextas[1][1] == "Conta a pagar (prevista, toda sexta)"


def test_todo_dia_a_cada_tres_dias_quinzenal_e_dois_dias_da_semana(api):
    diaria = _novo(api, descricao="Café", categoria="material", valor=12, tipo="diaria", inicio="2026-10-05")
    assert len(_contas(diaria)) == 27 and _contas(diaria)[0]["data"] == "2026-10-05" and _contas(diaria)[-1]["data"] == "2026-10-31"
    tres = _novo(api, descricao="Flores", categoria="outros", valor=30, tipo="intervalo", unidade="dia", a_cada=3, inicio="2026-10-05")
    assert [c["data"] for c in _contas(tres)][:4] == ["2026-10-05", "2026-10-08", "2026-10-11", "2026-10-14"]
    assert _regra(api, tres)["repeticao"] == "a cada 3 dias"
    quinze = _novo(api, descricao="Jardineiro", categoria="manutencao", tipo="quinzenal", dias_semana="sexta", inicio="2026-10-05")
    assert [c["data"] for c in _contas(quinze)] == ["2026-10-09", "2026-10-23"] and _regra(api, quinze)["repeticao"] == "a cada 15 dias, na sexta"
    duas = _novo(api, descricao="Secretária meio período", categoria="secretaria", valor=120, tipo="semanal", dias_semana=["segunda", "quinta"],
                 inicio="2026-10-05")
    assert [c["data"] for c in _contas(duas)][:4] == ["2026-10-05", "2026-10-08", "2026-10-12", "2026-10-15"]
    assert _regra(api, duas)["repeticao"] == "toda semana, às segundas e quintas"


def test_a_cada_dois_tres_e_seis_meses_e_por_meses(api):
    bi = _novo(api, descricao="Dedetização", categoria="manutencao", valor=200, tipo="bimestral", dia=5, inicio="2026-10")
    api.get("/api/custos", params={"mes": "2027-04"})  # a month ahead makes its bills
    assert [c["data"] for c in _contas(bi)] == ["2026-10-05", "2026-12-05", "2027-02-05", "2027-04-05"]
    assert _regra(api, bi)["repeticao"] == "a cada 2 meses, dia 5"
    r = {"tipo": "trimestral", "inicio": "2026-01", "fim": None, "dia": 31}
    assert [d.isoformat() for _, d in custos.ocorrencias(r, date(2026, 1, 1), date(2026, 12, 31))] == ["2026-01-31", "2026-04-30", "2026-07-31", "2026-10-31"]
    r = {"tipo": "semestral", "inicio": "2026-03", "fim": None, "dia": 10}
    assert [k for k, _ in custos.ocorrencias(r, date(2026, 1, 1), date(2027, 12, 31))] == ["2026-03", "2026-09", "2027-03", "2027-09"]
    quatro = _novo(api, descricao="Revisão do ar", categoria="manutencao", valor=90, tipo="intervalo", unidade="mes", a_cada=4, dia=20, inicio="2026-10")
    assert _regra(api, quatro)["repeticao"] == "a cada 4 meses, dia 20" and [c["mes"] for c in _contas(quatro)] == ["2026-10"]
    # a month without a bill of a rule every 2 months stays without one in the agenda too
    marcos = api.get("/api/agenda/marcos", params={"de": "2026-11-01", "ate": "2026-12-31"}).json()
    assert [m["data"] for m in marcos if m["titulo"] == "Vence: Dedetização"] == ["2026-12-05"]


def test_mudar_valor_uma_conta_pular_uma_trocar_a_repeticao_e_apagar(api):
    cid = _novo(api, descricao="Faxina", tipo="semanal", dias_semana="sexta", inicio="2026-09-28", passados_pagos=True)
    contas = _contas(cid)
    assert contas[0]["data"] == "2026-10-02" and contas[0]["paga_em"]  # already behind: paid, as asked
    sexta16 = next(c for c in contas if c["data"] == "2026-10-16")
    # only that Friday's bill (pontual): another value; another Friday skipped
    assert api.put(f"/api/despesas/{sexta16['id']}", json={"valor": 200}).status_code == 200
    sexta23 = next(c for c in contas if c["data"] == "2026-10-23")
    assert api.delete(f"/api/despesas/{sexta23['id']}").status_code == 200
    # the rule's value from today on: the paid bill and the one changed by hand keep theirs
    assert api.put(f"/api/custos/{cid}", json={"valor": 170}).status_code == 200
    v = {c["data"]: (c["valor"], c["pulada"]) for c in _contas(cid)}
    assert v["2026-10-02"] == (150, 0) and v["2026-10-09"] == (170, 0) and v["2026-10-16"] == (200, 0) and v["2026-10-23"][1] == 1
    marcos = api.get("/api/agenda/marcos", params={"de": "2026-10-19", "ate": "2026-10-31"}).json()
    assert [m["data"] for m in marcos if m["titulo"] == "Vence: Faxina"] == ["2026-10-30"]  # the skipped Friday is not there
    # another way of repeating from a day on: this rule ends the day before, a new one starts, the paid bill stays
    r = api.put(f"/api/custos/{cid}", json={"tipo": "semanal", "dias_semana": "segunda", "a_partir_de": "2026-10-19"}).json()
    novo = r["custo_id"]
    assert novo != cid and _regra(api, cid)["fim_data"] == "2026-10-18"
    assert [c["data"] for c in _contas(cid) if not c["pulada"]] == ["2026-10-02", "2026-10-09", "2026-10-16"]
    assert [c["data"] for c in _contas(novo)] == ["2026-10-19", "2026-10-26"] and _contas(novo)[0]["valor"] == 170
    assert _regra(api, novo)["repeticao"] == "toda segunda" and _regra(api, novo)["descricao"] == "Faxina"
    # ended on a day: the bills after it go
    assert api.post(f"/api/custos/{novo}/encerrar", json={"ultimo_dia": "2026-10-20"}).status_code == 200
    assert [c["data"] for c in _contas(novo)] == ["2026-10-19"] and _regra(api, novo)["fim_data"] == "2026-10-20"
    # deleted for good: every bill, paid or not, leaves the costs, the cash flow and the agenda
    assert api.delete(f"/api/custos/{cid}").status_code == 200
    assert _contas(cid) == []
    assert not [m for m in api.get("/api/fluxo", params={"de": "2026-10-01", "ate": "2026-10-31"}).json()["movimentos"]
                if m["descricao"] == "Faxina" and m["data"] < "2026-10-19"]


def test_mensal_continua_como_era_e_recusa_o_que_nao_faz_sentido(api):
    cid = _novo(api, descricao="Aluguel", categoria="aluguel", valor=1500, tipo="mensal", dia=10, inicio="2026-10")
    assert [(c["mes"], c["data"]) for c in _contas(cid)] == [("2026-10", "2026-10-10")] and _regra(api, cid)["repeticao"] == "todo mês, dia 10"
    # a monthly rule given a day: that day of each month, from its month; with another day of the month, the first
    # month whose bill is not before the day given
    cid2 = _novo(api, descricao="Contador", categoria="contador", valor=300, tipo="mensal", inicio="2026-10-02")
    assert [c["data"] for c in _contas(cid2)] == ["2026-10-02"] and _regra(api, cid2)["dia"] == 2
    cid3 = _novo(api, descricao="Supervisão", categoria="supervisao", valor=400, tipo="mensal", dia=10, inicio="2026-10-20")
    assert _regra(api, cid3)["inicio"] == "2026-11" and _contas(cid3) == []
    for ruim in ({"tipo": "intervalo", "unidade": "ano", "a_cada": 2}, {"tipo": "intervalo", "unidade": "dia", "a_cada": 0},
                 {"tipo": "semanal", "dias_semana": "dia de folga"}, {"tipo": "semanal", "inicio": "2026-10-40"},
                 {"tipo": "diaria", "inicio": "2026-10-10", "ate": "2026-10-01"}):
        r = api.post("/api/custos", json={"descricao": "x", "categoria": "outros", "valor": 10, **ruim})
        assert r.status_code == 422, (ruim, r.text)
