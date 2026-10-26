"""QA of the Financeiro: the problems a code review and the screens found, each with the scenario that showed it.
The clock is fixed on Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import central, custos, db, financeiro, main

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["q"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Renata Qualidade", "crp": "06/445566", "email": "qa-financeiro@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["q"] = r.json()["slug"]
        c.put("/api/profile", json={"chave_pix": "renata@exemplo.com.br"})
        yield c


def paciente(api, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "valor": 200, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def cobranca(api, pid: int, venc: str, valor: float = 200, **campos) -> int:
    r = api.post("/api/charges", json={"patient_id": pid, "descricao": f"Sessão de {venc[8:]}/{venc[5:7]}", "valor": valor, "vencimento": venc, **campos})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def charge(cid: int) -> dict:
    with consultorio():
        return db.row("SELECT * FROM charges WHERE id = ?", cid)


def convenio(api, nome: str, **campos) -> int:
    r = api.post("/api/convenios", json={"nome": nome, "valor_sessao": 100, "prazo_dias": 30, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def fluxo(api, de="2026-10-01", ate="2026-10-31") -> dict:
    r = api.get(f"/api/fluxo?de={de}&ate={ate}")
    assert r.status_code == 200, r.text
    return r.json()


def test_desfazer_um_pacote_devolve_o_valor_de_cada_sessao(api):
    pid = paciente(api, "Paula Pacote")
    ids = [cobranca(api, pid, d) for d in ("2026-09-28", "2026-10-02", "2026-10-03")]
    r = api.post("/api/cobrancas/receber", json={"ids": ids, "total": 450, "forma": "pix"})
    assert r.status_code == 200 and [charge(i)["valor"] for i in ids] == [150, 150, 150]
    assert [charge(i)["valor_original"] for i in ids] == [200, 200, 200]
    for i in ids:
        r = api.post(f"/api/charges/{i}/desfazer", json={})
        assert r.status_code == 200 and r.json()["valor"] == 200 and r.json()["status"] == "atrasado"
    assert [(charge(i)["valor"], charge(i)["valor_original"]) for i in ids] == [(200, None)] * 3
    dev = next(d for d in api.get("/api/cobrancas").json()["devedores"] if d["patient_id"] == pid)
    assert dev["total"] == 600                         # the patient owes what they owed, not the package's share
    # paid one by one (no package): the value stays and undoing keeps it
    r = api.post("/api/cobrancas/receber", json={"ids": ids[:2], "forma": "dinheiro"})
    assert r.status_code == 200 and [charge(i)["valor_original"] for i in ids[:2]] == [None, None]
    assert api.post(f"/api/charges/{ids[0]}/desfazer", json={}).json()["valor"] == 200


def test_desfazer_limpa_o_recibo_e_avisa_do_receita_saude(api):
    pid = paciente(api, "Rita Recibo")
    cid = cobranca(api, pid, "2026-10-01")
    with consultorio():
        antes = db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'recibo'", pid)
    assert api.post(f"/api/charges/{cid}/pagar", json={"forma": "pix"}).json()["recibo_em"]
    with consultorio(), db.tx() as c:
        c.execute("UPDATE charges SET receita_em = ? WHERE id = ?", ("2026-10-05T12:00", cid))
    r = api.post(f"/api/charges/{cid}/desfazer", json={}).json()
    assert r["recibo_em"] is None and r["receita_em"] is None
    with consultorio():  # the comprovante of the undone payment, never sent, is gone (it can't go out by e-mail later)
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'recibo'", pid) == antes
    with consultorio():
        alerta = db.row("SELECT * FROM alerts WHERE patient_id = ? AND resolvido_em IS NULL ORDER BY id DESC", pid)
    assert alerta["titulo"] == "Cancele o recibo no Receita Saúde"
    # the real payment gets its own receipt
    api.post(f"/api/charges/{cid}/pagar", json={"forma": "pix"})
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'recibo'", pid) == antes + 1


def test_desmarcada_em_cima_da_hora_no_convenio_espera_a_decisao(api):
    plano = convenio(api, "Plano Desmarca")
    pid = paciente(api, "Davi Desmarca", tipo="convenio", convenio_id=plano)
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T20:00"}).json()["ids"][0]
    falta = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-01T20:00"}).json()["ids"][0]
    api.patch(f"/api/appointments/{falta}", json={"status": "faltou"})
    # the patient calls it off seven hours before (the rule is 24): the session is still charged
    assert api.patch(f"/api/appointments/{aid}", json={"status": "cancelada", "por": "pac"}).status_code == 200
    with consultorio():
        cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
        cfalta = db.value("SELECT id FROM charges WHERE appointment_id = ?", falta)
    assert charge(cid)["cancelada_em"] is None and charge(cid)["convenio_id"] == plano
    # the plan pays neither: they wait in Faltas, with what each one was, and nobody counts on them
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-10").json()["convenios"] if c["id"] == plano)
    assert {(x["id"], x["nota"]) for x in fat["faltas"]} == {(cid, "desmarcada em cima da hora"), (cfalta, "falta")}
    assert not fat["a_enviar"] and not fat["enviados"]
    ids = {m["ref"] for m in fluxo(api, "2026-10-01", "2026-12-31")["movimentos"] if m["fonte"] == "cobranca"}
    assert cid not in ids and cfalta not in ids
    cv = next(c for c in api.get("/api/convenios").json() if c["id"] == plano)
    assert cv["atrasado"] == 0 and cv["aguardando"] == 0 and cv["faltas"] == 2
    cob = api.get("/api/cobrancas?filtro=aberto&busca=davi").json()
    assert cob["contagens"]["aberto"]["n"] == 0 and cid in [c["id"] for c in api.get("/api/cobrancas?filtro=todas&busca=davi").json()["linhas"]]
    assert next(c for c in api.get("/api/cobrancas?filtro=todas&busca=davi").json()["linhas"] if c["id"] == cid)["sem_convenio"] is True
    resumo = api.get("/api/financeiro/resumo?periodo=mes&data=2026-10-05").json()
    assert cfalta not in [c["id"] for c in resumo["cobranca"]["antigas"]]
    pend = api.get("/api/convenios/faturamento?mes=2026-09").json()["meses_pendentes"]
    assert next(p for p in pend if p["mes"] == "2026-10")["faltas"] == 2
    # charged to the patient: a private charge at the patient's price, due today, with the Pix
    r = api.post(f"/api/charges/{cid}/particular", json={})
    assert r.status_code == 200 and (r.json()["convenio_id"], r.json()["valor"], r.json()["vencimento"]) == (None, 200, "2026-10-05")
    assert api.post(f"/api/charges/{cid}/cobrar", json={}).status_code == 200
    assert api.post(f"/api/charges/{cid}/particular", json={}).status_code == 409
    assert cid in {m["ref"] for m in fluxo(api)["movimentos"]}
    # or cancelled
    assert api.post(f"/api/charges/{cfalta}/cancelar", json={}).json()["status"] == "cancelada"
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-10").json()["convenios"] if c["id"] == plano)
    assert fat["faltas"] == []


def test_custo_percentual_nao_conta_o_que_o_convenio_glosou(api):
    plano = convenio(api, "Plano Glosa")
    pid = paciente(api, "Gil Glosa", tipo="convenio", convenio_id=plano)
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-08-10T10:00"}).json()["ids"][0]
    with consultorio():
        cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
    api.post(f"/api/convenios/{plano}/lote", json={"ids": [cid]})
    r = api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-08-20", "itens": [{"id": cid, "glosa": 100, "motivo": "Sem autorização"}]})
    assert r.status_code == 200 and r.json()["total"] == 0
    api.post("/api/custos", json={"descricao": "Simples", "categoria": "simples", "tipo": "percentual", "valor": 10, "inicio": "2026-08"})
    with consultorio():
        assert custos._recebido("2026-08") == 0
        assert next(k for k in custos.calculados("2026-08") if k["categoria"] == "simples")["valor"] == 0


def test_o_fluxo_desconta_o_que_o_convenio_retem(api):
    plano = convenio(api, "Plano Retém", retencao=10)
    pid = paciente(api, "Ivo Retido", tipo="convenio", convenio_id=plano)
    aids = [api.post("/api/appointments", json={"patient_id": pid, "inicio": f"2026-07-{d}T10:00"}).json()["ids"][0] for d in ("06", "13")]
    with consultorio():
        ids = [db.value("SELECT id FROM charges WHERE appointment_id = ?", a) for a in aids]
    api.post(f"/api/convenios/{plano}/lote", json={"ids": ids})
    # still to come: what the bank will see is the plan's value less what it keeps
    prev = {m["ref"]: m for m in fluxo(api, "2026-10-01", "2026-11-30")["movimentos"] if m["fonte"] == "cobranca"}
    assert (prev[ids[0]]["valor"], prev[ids[0]]["bruto"], prev[ids[0]]["retido"]) == (90, 100, 10)
    r = api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-10-02", "itens": [{"id": ids[0]}, {"id": ids[1], "glosa": 20, "motivo": "Guia vencida"}]})
    assert r.json() == {"ok": True, "total": 90 + 72, "glosa": 20, "retido": 10 + 8}
    movs = {m["ref"]: m for m in fluxo(api)["movimentos"] if m["fonte"] == "cobranca"}
    assert (movs[ids[0]]["valor"], movs[ids[0]]["retido"]) == (90, 10) and (movs[ids[1]]["valor"], movs[ids[1]]["glosa"], movs[ids[1]]["retido"]) == (72, 20, 8)
    fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-07").json()["convenios"] if c["id"] == plano)
    assert (fat["total_pago"], fat["total_retido"], fat["total_glosa"]) == (162, 18, 20)
    with consultorio():
        assert financeiro.saldo(date(2026, 10, 5)) is None    # without a starting balance there is no bank balance


def test_remarcar_sessao_ja_enviada_mantem_o_vencimento_do_lote(api):
    plano = convenio(api, "Plano Lote")
    pid = paciente(api, "Lia Lote", tipo="convenio", convenio_id=plano)
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-01T15:00"}).json()["ids"][0]
    with consultorio():
        cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
    assert api.post(f"/api/convenios/{plano}/lote", json={"ids": [cid]}).json()["vencimento"] == "2026-11-04"
    assert api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-02T15:00"}).json()["detail"] == "Esse horário já passou."
    assert api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-07T15:00"}).status_code == 200
    ch = charge(cid)
    assert (ch["vencimento"], ch["descricao"]) == ("2026-11-04", "Sessão de 07/10")
    assert next(c for c in api.get("/api/convenios").json() if c["id"] == plano)["atrasado"] == 0
    # one not billed yet still follows the new day plus the plan's term
    aid2 = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-08T15:00"}).json()["ids"][0]
    api.patch(f"/api/appointments/{aid2}", json={"inicio": "2026-10-09T15:00"})
    with consultorio():
        assert db.value("SELECT vencimento FROM charges WHERE appointment_id = ?", aid2) == "2026-11-08"


def test_lista_de_espera_guarda_o_convenio_e_a_carteirinha(api):
    plano = convenio(api, "Plano Espera")
    r = api.post("/api/waitlist", json={"nome": "Ester Espera", "telefone": "11987654321",
                                        "dados": {"tipo": "convenio", "convenio": "Plano Espera", "convenio_id": plano, "carteirinha": "ABC123", "valor": "150"}})
    assert r.status_code == 200
    w = next(x for x in r.json() if x["nome"] == "Ester Espera")
    assert w["dados"]["carteirinha"] == "ABC123"
    # the plan renamed meanwhile: the id still finds it
    api.put(f"/api/convenios/{plano}", json={"nome": "Plano Espera Novo"})
    pid = api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).json()["patient_id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["tipo"], p["convenio_id"], p["convenio"], p["carteirinha"]) == ("convenio", plano, "Plano Espera Novo", "ABC123")


def test_pagamento_do_convenio_com_sessao_repetida(api):
    plano = convenio(api, "Plano Repetido")
    pid = paciente(api, "Rui Repetido", tipo="convenio", convenio_id=plano)
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-09-14T10:00"}).json()["ids"][0]
    with consultorio():
        cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
    r = api.post(f"/api/convenios/{plano}/pagamento", json={"data": "2026-10-02", "itens": [{"id": cid}, {"id": cid}]})
    assert r.status_code == 422 and r.json()["detail"] == "Cada sessão só pode aparecer uma vez no pagamento."
    assert charge(cid)["pago_em"] is None


def test_a_linha_do_previsto_termina_no_resultado_previsto(api):
    """A bill that fell due and was not paid is still to pay: the chart's dashed line counts it, as the KPI does."""
    pid = paciente(api, "Vera Vencida")
    cobranca(api, pid, "2026-10-02", 100)
    api.post("/api/lancamentos", json={"tipo": "saida", "origem": "outro", "valor": 40, "data": "2026-10-03"})
    f = fluxo(api)
    fim = f["dias"][-1]
    assert fim["projetado"] == f["totais"]["saldo_previsto"] == f["semanas"][-1]["projetado"]
