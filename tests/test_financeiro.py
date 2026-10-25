"""The fluxo de caixa, the health plans and the charges' actions, through the API, on a consultório of their own.
The clock is fixed on Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
import base64
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import central, db, financeiro, logic, main

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["f"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/112233", "email": "financeiro@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["f"] = r.json()["slug"]
        c.put("/api/profile", json={"chave_pix": "helena@exemplo.com.br", "cidade": "São Paulo"})
        yield c


def paciente(api, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "valor": 200, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def cobranca(api, pid: int, venc: str, valor: float = 200, **campos) -> int:
    r = api.post("/api/charges", json={"patient_id": pid, "descricao": f"Sessão de {venc[8:]}/{venc[5:7]}", "valor": valor, "vencimento": venc, **campos})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def fluxo(api, de="2026-10-01", ate="2026-10-31") -> dict:
    r = api.get(f"/api/fluxo?de={de}&ate={ate}")
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def outubro(api):
    """One month with a bit of everything: sessions paid, late and still to come, a talk paid by a company that kept tax,
    a tax to pay, bills of the practice in and out of the fluxo, the rent, and a card fee worked out from what came in."""
    ana = paciente(api, "Ana Fluxo")
    ids = {
        "paga": cobranca(api, ana, "2026-10-01", pago=True, pago_em="2026-10-02", forma="pix"),
        "atrasada": cobranca(api, ana, "2026-10-03"),
        "prevista": cobranca(api, ana, "2026-10-08"),
        "cancelada": cobranca(api, ana, "2026-10-10"),
    }
    assert api.post(f"/api/charges/{ids['cancelada']}/cancelar", json={}).status_code == 200
    r = api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "categoria": "palestra", "descricao": "Palestra na escola",
                                          "valor": 1000, "retido": 150, "data": "2026-10-04", "pago_em": "2026-10-04",
                                          "pagador": "Escola Aurora", "pagador_doc": "11.222.333/0001-81"})
    assert r.status_code == 200, r.text
    ids["palestra"] = r.json()["ids"][0]
    r = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "carne_leao", "valor": 300, "data": "2026-10-20"})
    ids["darf"] = r.json()["ids"][0]
    novo = lambda **b: api.post("/api/custos", json=b)
    ids["energia"] = novo(descricao="Energia", categoria="energia", tipo="avulsa", valor=180, data="2026-10-03", paga=True).json()["despesa_id"]
    ids["material"] = novo(descricao="Material", categoria="material", tipo="avulsa", valor=50, data="2026-10-04", paga=True, no_fluxo=False).json()["despesa_id"]
    ids["aluguel"] = novo(descricao="Aluguel", categoria="aluguel", tipo="mensal", valor=1500, dia=10, inicio="2026-10").json()["custo_id"]
    ids["taxa"] = novo(descricao="Taxa da maquininha", categoria="taxas_pagamento", tipo="percentual", valor=2, inicio="2026-10").json()["custo_id"]
    ids["ana"] = ana
    return ids


def test_o_fluxo_soma_cada_fonte(api, outubro):
    f = fluxo(api)
    t = f["totais"]
    assert t["entrou"] == 200 + 850            # the session paid and the talk, net of the tax the school kept
    assert t["saiu"] == 180                    # the electricity; the material stays out of the fluxo
    assert t["previsto_entrar"] == 400 and t["atrasado_entrar"] == 200
    assert t["previsto_sair"] == 300 + 1500 + 4  # the DARF, the rent and 2% of the R$ 200 received
    assert t["saldo_final"] == 870 and t["resultado"] == 870 and not f["tem_saldo"]
    ids = {m["id"] for m in f["movimentos"]}
    assert f"c{outubro['paga']}" in ids and f"c{outubro['cancelada']}" not in ids
    assert f"d{outubro['material']}" not in ids and f"d{outubro['energia']}" in ids
    paga = next(m for m in f["movimentos"] if m["id"] == f"c{outubro['paga']}")
    assert paga["data"] == "2026-10-02" and paga["situacao"] == "realizado" and paga["forma"] == "pix" and paga["origem"] == "paciente"
    assert next(m for m in f["movimentos"] if m["id"] == f"c{outubro['atrasada']}")["situacao"] == "atrasado"
    assert next(m for m in f["movimentos"] if m["id"] == f"c{outubro['prevista']}")["situacao"] == "previsto"
    palestra = next(m for m in f["movimentos"] if m["id"] == f"l{outubro['palestra']}")
    assert (palestra["valor"], palestra["bruto"], palestra["retido"], palestra["quem"]) == (850, 1000, 150, "Escola Aurora")
    taxa = next(m for m in f["movimentos"] if m["fonte"] == "calculado")
    assert taxa["data"] == "2026-10-31" and taxa["situacao"] == "previsto" and taxa["valor"] == 4
    dia = {d["data"]: d for d in f["dias"]}
    assert len(f["dias"]) == 31 and dia["2026-10-02"]["entrou"] == 200 and dia["2026-10-03"]["saiu"] == 180
    assert dia["2026-10-04"]["acumulado"] == 870 and dia["2026-10-04"]["projetado"] is None
    # from today on, the line goes on with what is expected, the late session too: it ends where "Resultado previsto" does
    assert dia["2026-10-31"]["projetado"] == 870 + 200 + 200 - 300 - 1500 - 4 == t["saldo_previsto"]
    assert sum(w["entrou"] for w in f["semanas"]) == 1050 and f["semanas"][0]["de"] == "2026-10-01" and f["semanas"][0]["ate"] == "2026-10-04"
    origem = {o["origem"]: o for o in f["por_origem"]}
    assert origem["paciente"]["valor"] == 200 and origem["paciente"]["previsto"] == 400 and origem["externo"]["valor"] == 850
    cats = {c["categoria"]: c for c in f["por_categoria"]}
    assert cats["aluguel"]["previsto"] == 1500 and cats["energia"]["valor"] == 180 and cats["imposto:carne_leao"]["previsto"] == 300
    # for the other modules: the same list, and with `todos` the costs kept out of the fluxo too
    with consultorio():
        assert [m["id"] for m in financeiro.movimentos(date(2026, 10, 1), date(2026, 10, 31))] == [m["id"] for m in f["movimentos"]]
        fora = [m for m in financeiro.movimentos(date(2026, 10, 1), date(2026, 10, 31), todos=True) if not m["no_fluxo"]]
        assert [m["id"] for m in fora] == [f"d{outubro['material']}"]


def test_saldo_inicial_vale_para_frente_e_para_tras(api, outubro):
    assert api.put("/api/fluxo/saldo-inicial", json={"valor": 5000, "em": "2026-10-01"}).status_code == 200
    f = fluxo(api)
    assert f["tem_saldo"] and f["saldo_inicial"] == 5000 and f["totais"]["saldo_final"] == 5870
    assert {d["data"]: d for d in f["dias"]}["2026-10-04"]["saldo"] == 5870
    with consultorio():
        assert financeiro.saldo(date(2026, 9, 30)) == 5000 and financeiro.saldo(date(2026, 10, 5)) == 5870
    # a balance given for a later day: the days before it are worked backwards
    api.put("/api/fluxo/saldo-inicial", json={"valor": 5000, "em": "2026-10-03"})
    with consultorio():
        assert financeiro.saldo(date(2026, 10, 1)) == 4800 and financeiro.saldo(date(2026, 10, 2)) == 5000
        assert financeiro.saldo(date(2026, 10, 4)) == 5000 - 180 + 850
    assert api.put("/api/fluxo/saldo-inicial", json={"valor": 10, "em": "2026-12-01"}).status_code == 422
    assert api.put("/api/fluxo/saldo-inicial", json={"valor": "muito", "em": "2026-10-01"}).status_code == 422
    assert api.put("/api/fluxo/saldo-inicial", json={"valor": None}).json()["saldo_config"] is None
    assert not fluxo(api)["tem_saldo"]


def test_dia_semana_e_mes(api, outubro):
    s = api.get("/api/financeiro/resumo?periodo=semana&data=2026-10-07").json()
    assert (s["de"], s["ate"]) == ("2026-10-05", "2026-10-11") and len(s["grafico"]["dias"]) == 7
    d = api.get("/api/financeiro/resumo?periodo=dia&data=2026-10-02").json()
    assert (d["de"], d["ate"]) == ("2026-10-02", "2026-10-02") and d["kpis"]["entrou"] == 200 and d["kpis"]["sobrou"] == 200
    assert [m["id"] for m in d["movimentos"]] == [f"c{outubro['paga']}"] and d["n_movimentos"] == 1   # a day lists its movements
    assert s["movimentos"] == [] and s["n_movimentos"] >= 1
    m = api.get("/api/financeiro/resumo?periodo=mes&data=2026-10-20").json()
    assert (m["de"], m["ate"]) == ("2026-10-01", "2026-10-31")
    assert m["kpis"]["entrou"] == 1050 and m["kpis"]["previsto_entrar"] == 1450 and m["kpis"]["saiu"] == 180 and m["kpis"]["sobrou"] == 870
    assert m["kpis"]["atrasado"] >= 200 and m["kpis"]["a_receber"] >= m["kpis"]["atrasado"]
    assert m["cobranca"]["n_atrasadas"] >= 1 and len(m["cobranca"]["antigas"]) <= 3 and m["cobranca"]["antigas"][0]["dias"] >= 2
    assert m["contas"] and all(not c.get("paga_em") for c in m["contas"])  # the next bills to pay
    assert m["tem_cadastro"] and m["chave_pix"] == "helena@exemplo.com.br"
    assert api.get("/api/financeiro/resumo?periodo=mes&data=2026-02-30").status_code == 422
    assert api.get("/api/financeiro/resumo?periodo=ano").json()["periodo"] == "mes"
    assert api.get("/api/fluxo?de=2026-10-10&ate=2026-10-01").status_code == 422


def test_lancamento_repetido_este_e_os_proximos(api):
    r = api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "categoria": "supervisao", "descricao": "Supervisão do grupo",
                                          "valor": 400, "data": "2026-10-31", "repetir": 4})
    assert r.status_code == 200, r.text
    ids, serie = r.json()["ids"], r.json()["serie"]
    with consultorio():
        linhas = db.rows("SELECT * FROM lancamentos WHERE serie = ? ORDER BY data", serie)
    assert [l["data"] for l in linhas] == ["2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31"]  # the 31st on shorter months
    l2 = api.get(f"/api/lancamentos/{ids[1]}").json()
    assert l2["na_serie"] == 4 and l2["depois"] == 2 and l2["nome_categoria"] == "Supervisão dada"
    assert api.put(f"/api/lancamentos/{ids[1]}?escopo=proximos", json={"valor": 450}).json()["seguintes"] == 2
    with consultorio():
        assert [l["valor"] for l in db.rows("SELECT valor FROM lancamentos WHERE serie = ? ORDER BY data", serie)] == [400, 450, 450, 450]
    api.put(f"/api/lancamentos/{ids[0]}", json={"valor": 380})                      # only this one
    with consultorio():
        assert [l["valor"] for l in db.rows("SELECT valor FROM lancamentos WHERE serie = ? ORDER BY data", serie)] == [380, 450, 450, 450]
    assert api.delete(f"/api/lancamentos/{ids[2]}?escopo=proximos").json()["seguintes"] == 1
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM lancamentos WHERE serie = ?", serie) == 2
    assert api.post(f"/api/lancamentos/{ids[0]}/pagar", json={}).json()["pago_em"] == "2026-10-05"
    assert api.post(f"/api/lancamentos/{ids[0]}/pagar", json={"pago_em": None}).json()["pago_em"] is None
    assert api.post(f"/api/lancamentos/{ids[0]}/pagar", json={"pago_em": "2026-11-01"}).status_code == 422
    erro = lambda **b: api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "valor": 100, "data": "2026-10-05", **b})
    assert erro(tipo="talvez").json()["detail"] == "Diga se é uma entrada ou uma saída."
    assert "CPF ou CNPJ" in erro(pagador_doc="123.456.789-00").json()["detail"]
    assert erro(pagador_doc="529.982.247-25").status_code == 200
    assert erro(valor=0).json()["detail"] == "O valor precisa ser maior que zero."
    assert erro(repetir=30).status_code == 422 and erro(retido=200).status_code == 422
    assert erro(origem="paciente").json()["detail"] == "Escolha o paciente."
    assert api.delete("/api/lancamentos/99999").status_code == 404


def test_saida_dedutivel_pela_categoria_e_retirada_nunca(api):
    taxa = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "taxa", "valor": 600, "data": "2026-10-12"}).json()["ids"][0]
    ret = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "retirada", "valor": 3000, "data": "2026-10-30", "dedutivel": True}).json()["ids"][0]
    assert api.get(f"/api/lancamentos/{taxa}").json()["dedutivel"] is True
    r = api.get(f"/api/lancamentos/{ret}").json()
    assert r["dedutivel"] is False and r["descricao"] == "Retirada para mim" and r["categoria"] == "retirada"
    api.delete(f"/api/lancamentos/{taxa}")
    api.delete(f"/api/lancamentos/{ret}")


@pytest.fixture(scope="module")
def plano(api):
    r = api.post("/api/convenios", json={"nome": "Saúde Mais", "registro_ans": "123456", "cnpj": "11.222.333/0001-81", "valor_sessao": 120, "prazo_dias": 30})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_convenio_cadastro(api, plano):
    assert api.post("/api/convenios", json={"nome": "saúde mais"}).status_code == 409
    assert api.post("/api/convenios", json={"nome": "Outro", "cnpj": "11.222.333/0001-00"}).json()["detail"] == "Esse CNPJ não confere. Confira os números."
    assert api.post("/api/convenios", json={"nome": "Outro", "registro_ans": "12"}).json()["detail"] == "O registro na ANS tem 6 números."
    assert api.post("/api/convenios", json={"nome": "Outro", "prazo_dias": 400}).status_code == 422
    novo = api.post("/api/convenios", json={"nome": "Plano Breve", "valor_sessao": 0}).json()["id"]
    assert api.put(f"/api/convenios/{novo}", json={"ativo": False}).status_code == 200
    lista = {c["id"]: c for c in api.get("/api/convenios").json()}
    assert lista[novo]["ativo"] is False and lista[plano]["cnpj_fmt"] == "11.222.333/0001-81" and lista[novo]["prazo_dias"] == 30
    assert api.delete(f"/api/convenios/{novo}").status_code == 200


def test_sessao_de_convenio_e_cobrada_do_convenio(api, plano):
    pid = paciente(api, "Bruno Plano", tipo="convenio", convenio_id=plano, carteirinha="0012 3456 7890")
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["convenio_id"], p["convenio"], p["carteirinha"]) == (plano, "Saúde Mais", "0012 3456 7890")
    assert api.delete(f"/api/convenios/{plano}").status_code == 409                 # in use: deactivate instead
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T10:00"}).json()["ids"][0]
    ch = next(c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["appointment_id"] == aid)
    assert (ch["valor"], ch["vencimento"], ch["convenio_id"]) == (120, "2026-11-06", plano)
    assert api.post(f"/api/charges/{ch['id']}/cobrar", json={}).status_code == 409          # no Pix for what the plan pays
    # rescheduled: still the plan's term after the new day
    api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-09T10:00"})
    assert next(c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["id"] == ch["id"])["vencimento"] == "2026-11-08"
    # a plan's late session never gets the automatic Pix message
    velha = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-08-10T10:00"}).json()["ids"][0]
    with consultorio():
        assert db.value("SELECT vencimento FROM charges WHERE appointment_id = ?", velha) == "2026-09-09"
        logic.run_automations()
        assert not db.value("SELECT 1 FROM outbox WHERE patient_id = ? AND origem = 'cobranca'", pid)
    # becoming private again: the sessions to come go back to the patient's price, due on the day
    api.patch(f"/api/patients/{pid}", json={"tipo": "particular"})
    p = api.get(f"/api/patients/{pid}").json()
    assert p["convenio_id"] is None and p["carteirinha"] == "" and p["convenio"] == ""
    ch = next(c for c in p["cobrancas"] if c["id"] == ch["id"])
    assert (ch["valor"], ch["vencimento"], ch["convenio_id"]) == (200, "2026-10-09", None)
    api.patch(f"/api/patients/{pid}", json={"tipo": "convenio", "convenio_id": plano})
    ch = next(c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["id"] == ch["id"])
    assert (ch["valor"], ch["vencimento"], ch["convenio_id"]) == (120, "2026-11-08", plano)
    assert api.patch(f"/api/patients/{pid}", json={"tipo": "convenio", "convenio_id": 9999}).status_code == 422


def test_faturamento_lote_e_pagamento_com_glosa(api, plano):
    pid = paciente(api, "Carla Plano", tipo="convenio", convenio_id=plano, carteirinha="777")
    aids = [api.post("/api/appointments", json={"patient_id": pid, "inicio": f"2026-09-{d}T15:00"}).json()["ids"][0] for d in ("08", "15", "22")]
    for aid in aids[:2]:
        api.post(f"/api/appointments/{aid}/encerrar", json={})
    api.patch(f"/api/appointments/{aids[2]}", json={"status": "faltou"})
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-09").json()["convenios"] if c["id"] == plano)
    lote = [x for x in fat["a_enviar"] if x["patient_id"] == pid]
    assert len(lote) == 2 and [x["sessao_em"] for x in lote] == ["2026-09-08", "2026-09-15"]
    assert [x["patient_id"] for x in fat["faltas"]] == [pid]                       # plans don't pay a missed session
    ids = [x["id"] for x in lote]
    assert api.patch(f"/api/charges/{ids[0]}", json={"guia": "G-1001"}).json()["guia"] == "G-1001"
    r = api.post(f"/api/convenios/{plano}/lote", json={"ids": ids, "guias": {str(ids[1]): "G-1002"}})
    assert r.status_code == 200 and r.json()["vencimento"] == "2026-11-04"
    csv = api.get(f"/api/convenios/{plano}/lote.csv?mes=2026-09")
    assert csv.headers["content-type"].startswith("text/csv") and csv.content.startswith(b"\xef\xbb\xbf")
    texto = csv.content.decode("utf-8-sig")
    assert "08/09/2026;Carla Plano;777;G-1001;120,00;Enviada em 05/10" in texto
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-09").json()["convenios"] if c["id"] == plano)
    assert {x["id"] for x in fat["enviados"]} >= set(ids) and not [x for x in fat["a_enviar"] if x["patient_id"] == pid]
    assert api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-10-05", "itens": [{"id": ids[1], "glosa": 40}]}).status_code == 422
    r = api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-10-05", "itens": [{"id": ids[0]}, {"id": ids[1], "glosa": 40, "motivo": "Guia sem assinatura"}]})
    assert r.status_code == 200 and r.json() == {"ok": True, "total": 200, "glosa": 40, "retido": 0}
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-09").json()["convenios"] if c["id"] == plano)
    assert fat["total_glosa"] == 40 and [g["glosa_motivo"] for g in fat["glosas"]] == ["Guia sem assinatura"]
    movs = {m["ref"]: m for m in fluxo(api)["movimentos"] if m["fonte"] == "cobranca"}
    assert movs[ids[1]]["valor"] == 80 and movs[ids[1]]["origem"] == "convenio" and movs[ids[1]]["forma"] == "convenio"
    assert api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-10-05", "itens": [{"id": ids[0]}]}).status_code == 409


def test_acoes_da_cobranca(api):
    pid = paciente(api, "Davi Acoes")
    cid = cobranca(api, pid, "2026-10-01")
    assert api.post(f"/api/charges/{cid}/pagar", json={"forma": "boleto"}).status_code == 422
    assert api.post(f"/api/charges/{cid}/pagar", json={"forma": "credito", "pago_em": "2026-10-09"}).status_code == 422
    r = api.post(f"/api/charges/{cid}/pagar", json={"forma": "credito", "pago_em": "2026-10-04"}).json()
    assert r["status"] == "pago" and r["forma"] == "credito" and r["pago_em"].startswith("2026-10-04")
    assert api.post(f"/api/charges/{cid}/cancelar", json={}).status_code == 409             # paid: undo it first
    r = api.post(f"/api/charges/{cid}/desfazer", json={}).json()
    assert r["status"] == "atrasado" and r["pago_em"] is None and r["forma"] == ""
    assert api.post(f"/api/charges/{cid}/desfazer", json={}).status_code == 409
    assert api.post(f"/api/charges/{cid}/cancelar", json={}).json()["status"] == "cancelada"
    assert api.post(f"/api/charges/{cid}/pagar", json={}).status_code == 409
    # a missed session is still charged, and says so
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-02T09:00"}).json()["ids"][0]
    api.patch(f"/api/appointments/{aid}", json={"status": "faltou"})
    linha = next(c for c in api.get("/api/cobrancas?filtro=todas&busca=davi").json()["linhas"] if c["appointment_id"] == aid)
    assert linha["nota"] == "falta" and linha["status"] == "atrasado"
    dev = next(d for d in api.get("/api/cobrancas").json()["devedores"] if d["patient_id"] == pid)
    assert dev["n"] == 1 and dev["mensagem"].startswith("Oi, Davi. O pagamento da sessão de 02/10, de R$ 200, está em aberto. Dá para pagar pelo Pix de R$ 200")


def test_filtros_da_cobranca_e_quem_deve(api):
    pid = paciente(api, "Érica Filtros")
    vencida, logo = cobranca(api, pid, "2026-09-20", 150), cobranca(api, pid, "2026-10-08", 150)
    cobranca(api, pid, "2026-09-25", 150)
    paga = cobranca(api, pid, "2026-10-01", 150, pago=True, forma="dinheiro")
    r = api.get("/api/cobrancas?filtro=aberto&busca=erica").json()               # no accent needed in the search
    assert [c["id"] for c in r["linhas"]][-1] == logo and vencida in [c["id"] for c in r["linhas"]]   # includes the next 7 days
    assert r["contagens"]["aberto"] == {"n": 3, "total": 450} and r["contagens"]["atrasadas"] == {"n": 2, "total": 300}
    assert r["contagens"]["pagas"] == {"n": 1, "total": 150}
    assert [c["id"] for c in api.get("/api/cobrancas?filtro=atrasadas&busca=Érica").json()["linhas"]] == [vencida, vencida + 2]
    assert [c["id"] for c in api.get("/api/cobrancas?filtro=pagas&busca=erica").json()["linhas"]] == [paga]
    assert api.get("/api/cobrancas?filtro=todas&busca=erica&limite=2").json()["total_linhas"] == 4
    k = r["kpis"]
    assert 0 < k["inadimplencia"] <= 1 and k["inadimplencia"] == round(k["atrasado_90"] / k["faturado_90"], 2)
    dev = next(d for d in r["devedores"] if d["patient_id"] == pid)
    assert (dev["total"], dev["n"], dev["mais_antiga"], dev["dias"]) == (300, 2, "2026-09-20", 15)
    assert "R$ 300" in dev["mensagem"] and "helena@exemplo.com.br" in dev["mensagem"] and "—" not in dev["mensagem"]
    r = api.post("/api/cobrancas/cobrar-tudo", json={"patient_id": pid}).json()
    assert r["total"] == 300 and r["telefone"] == "11987654321"
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ? AND cobrado_em IS NOT NULL", pid) == 2


def test_pacote_quita_varias_sessoes(api):
    pid = paciente(api, "Fábio Pacote")
    ids = [cobranca(api, pid, d) for d in ("2026-10-06", "2026-10-13", "2026-10-20")]
    assert api.post("/api/cobrancas/receber", json={"ids": ids + [999999]}).status_code == 422
    r = api.post("/api/cobrancas/receber", json={"ids": ids, "total": 540, "forma": "pix"})
    assert r.status_code == 200 and r.json()["n"] == 3
    chs = {c["id"]: c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"]}
    assert [chs[i]["valor"] for i in ids] == [180, 180, 180] and all(chs[i]["status"] == "pago" and chs[i]["forma"] == "pix" for i in ids)
    assert api.post("/api/cobrancas/receber", json={"ids": ids}).status_code == 409


def test_relatorio_para_reembolso(api):
    pid = paciente(api, "Gabi Reembolso", cpf="529.982.247-25")
    for d in ("2026-09-03", "2026-09-10"):
        cobranca(api, pid, d, 250, pago=True, pago_em="2026-10-01")
    cobranca(api, pid, "2026-09-17", 250)                                            # not paid: not in the report
    r = api.get(f"/api/patients/{pid}/reembolso?de=2026-09-01&ate=2026-09-30").json()
    assert r["paciente"]["cpf"] == "529.982.247-25" and r["total"] == 500 and [s["data"] for s in r["sessoes"]] == ["2026-09-03", "2026-09-10"]
    assert r["assinatura"]["crp"] == "06/112233"
    assert api.get("/api/patients/99999/reembolso").status_code == 404


def test_planilha_do_fluxo(api, outubro):
    api.post("/api/lancamentos", json={"tipo": "saida", "origem": "outro", "descricao": "=SOMA(A1:A9)", "valor": 12.5, "data": "2026-10-05", "pago": True})
    r = api.get("/api/fluxo.csv?de=2026-10-01&ate=2026-10-31")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"] and r.content.startswith(b"\xef\xbb\xbf")
    linhas = r.content.decode("utf-8-sig").splitlines()
    assert linhas[0] == "Data;Tipo;Situação;Origem;Categoria;Descrição;Quem;Valor (R$);Dedutível;Retido (R$);Glosa (R$)"
    assert "04/10/2026;Entrada;Realizado;Outras fontes;Palestra ou workshop;Palestra na escola;Escola Aurora;850,00;;150,00;" in linhas
    assert any(l.startswith("05/10/2026;Saída;Realizado;Outras saídas;Outra saída;'=SOMA(A1:A9);;-12,50") for l in linhas)


def test_custos_dentro_e_fora_do_fluxo(api):
    cid = api.post("/api/custos", json={"descricao": "Curso pago no cartão pessoal", "categoria": "cursos", "tipo": "mensal", "valor": 90, "dia": 15,
                                        "inicio": "2026-10", "no_fluxo": False}).json()["custo_id"]
    regra = next(r for r in api.get("/api/custos").json()["regras"] if r["id"] == cid)
    assert regra["no_fluxo"] is False
    conta = next(d for d in api.get("/api/custos").json()["lancadas"] if d["custo_id"] == cid)
    assert conta["no_fluxo"] is False
    assert f"d{conta['id']}" not in {m["id"] for m in fluxo(api)["movimentos"]}
    api.put(f"/api/custos/{cid}", json={"no_fluxo": True})
    assert f"d{conta['id']}" in {m["id"] for m in fluxo(api)["movimentos"]}
    api.put(f"/api/despesas/{conta['id']}", json={"no_fluxo": False})
    assert f"d{conta['id']}" not in {m["id"] for m in fluxo(api)["movimentos"]}
    # the message of custos.py reaches the screen
    assert api.post("/api/custos", json={"descricao": "x", "tipo": "avulsa", "valor": 10}).json()["detail"] == "Escolha uma categoria."
    assert api.put(f"/api/despesas/{conta['id']}", json={"paga": True, "paga_em": "2026-12-01"}).status_code == 422


def test_comprovante_fica_so_com_o_psicologo(api):
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
    r = api.post("/api/comprovantes", json={"dados": "data:image/png;base64," + base64.b64encode(png).decode()})
    assert r.status_code == 200, r.text
    iid = r.json()["id"]
    assert api.get(f"/api/comprovantes/{iid}").content == png
    assert api.get(f"/api/c/{SLUG['f']}/img/{iid}").status_code == 404              # never on the public page
    assert api.get(f"/api/personalizar/imagens/{iid}").status_code == 404
    lid = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "inss", "valor": 300, "data": "2026-10-05",
                                            "pago": True, "comprovante": iid}).json()["ids"][0]
    assert api.get(f"/api/lancamentos/{lid}").json()["comprovante"] == iid
    assert api.post("/api/lancamentos", json={"tipo": "saida", "origem": "outro", "valor": 1, "data": "2026-10-05", "comprovante": "nao-existe"}).status_code == 422
    assert api.post("/api/comprovantes", json={"dados": "data:text/plain;base64,b2k="}).status_code == 422
    api.delete(f"/api/lancamentos/{lid}")


def test_a_lista_antiga_continua_igual(api):
    """/api/finance keeps its shape (the old screens and tests use it)."""
    f = api.get("/api/finance").json()
    assert {"meses", "recebido_mes", "previsto_mes", "a_receber", "atrasado", "agendado", "cobrancas", "chave_pix"} <= set(f)
