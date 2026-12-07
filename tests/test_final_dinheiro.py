"""Final review of the money and of closing the room: what a plan withheld stays with its payment (a later change of
the plan's rate changes no past month, nor the bank balance); the Visão geral and the Gestão count a plan's refusal and
a plan's missed session as the Financeiro does; the day's list and the agenda expect from a plan only what it will
pay, net of what it withholds; a tax typed by hand pays the month it says, never the next one because it came late;
the Resumo spreads the IRPJ's additional over the quarter, as the calendar works it out; and closing the room never
repeats in the evolution what was already there. The clock: Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
import sqlite3
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from app import central, db, main


@contextmanager
def novo(nome: str):
    """A consultório of its own for each scenario, for exact numbers: (client, a block that works on its file)."""
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lia Final", "crp": "06/778899", "email": f"final-dinheiro-{nome}@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        slug = r.json()["slug"]
        yield c, lambda: db.usar(central.caminho(slug))


def sql(usar, q: str, *args):
    with usar():
        with db.tx() as c:
            return c.execute(q, args).lastrowid


def ler(usar, q: str, *args):
    with usar():
        return db.value(q, *args)


def paciente(api, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "valor": 200, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def convenio(api, nome: str, **campos) -> int:
    r = api.post("/api/convenios", json={"nome": nome, "valor_sessao": 100, "prazo_dias": 30, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def sessao(usar, pid: int, inicio: str, status: str = "realizada", valor: float = 100, vencimento: str | None = None,
           convenio_id: int | None = None) -> tuple[int, int]:
    """A session and its charge, straight into the file: (appointment id, charge id)."""
    aid = sql(usar, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, ?)", pid, f"{inicio}T10:00", status)
    cid = sql(usar, "INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, convenio_id) VALUES (?, ?, ?, ?, ?, ?)",
              pid, aid, f"Sessão de {inicio[8:]}/{inicio[5:7]}", valor, vencimento or inicio, convenio_id)
    return aid, cid


# ------------------------------------------------------------------ what a plan withheld stays with the payment
def test_retencao_fica_no_pagamento_e_a_taxa_nova_nao_muda_o_passado():
    with novo("retencao") as (api, usar):
        assert api.put("/api/fluxo/saldo-inicial", json={"valor": 1000, "em": "2026-08-01"}).status_code == 200
        cv = convenio(api, "Plano Zero", retencao=0)
        pid = paciente(api, "Bruno Plano", tipo="convenio", convenio_id=cv)
        ids = [sessao(usar, pid, f"2026-09-0{d}", convenio_id=cv, vencimento="2026-10-01")[1] for d in (1, 2, 3)]
        r = api.post(f"/api/convenios/{cv}/pagamento", json={"data": "2026-09-15", "itens": [{"id": i} for i in ids]})
        assert r.status_code == 200 and (r.json()["total"], r.json()["retido"]) == (300, 0)

        def numeros() -> tuple:
            saldo = api.get("/api/financeiro/resumo").json()["saldo_hoje"]
            entrou = api.get("/api/fluxo?de=2026-09-01&ate=2026-09-30").json()["totais"]["entrou"]
            fat = next(c for c in api.get("/api/convenios/faturamento?mes=2026-09").json()["convenios"] if c["id"] == cv)
            fiscal = api.get("/api/tributos/resumo?mes=2026-09").json()
            recebimento = next(x for x in api.get("/api/tributos/livro-caixa?mes=2026-09").json()["recebimentos"] if x["paciente"] == "Bruno Plano")
            return saldo, entrou, fat["total_pago"], fat["total_retido"], fiscal["retido"], recebimento["retido"]

        assert numeros() == (1300, 300, 300, 0, 0, 0)
        # months later the plan starts withholding 11%: what it paid in September was R$ 300, and stays so
        assert api.put(f"/api/convenios/{cv}", json={"retencao": 11}).status_code == 200
        assert numeros() == (1300, 300, 300, 0, 0, 0)

        # a payment registered now keeps today's rate, whatever the rate becomes
        _, novo_id = sessao(usar, pid, "2026-09-04", convenio_id=cv, vencimento="2026-10-04")
        assert api.post(f"/api/charges/{novo_id}/pagar", json={"pago_em": "2026-10-02"}).status_code == 200
        assert ler(usar, "SELECT retido FROM charges WHERE id = ?", novo_id) == 11
        assert api.put(f"/api/convenios/{cv}", json={"retencao": 5}).status_code == 200
        mov = next(m for m in api.get("/api/fluxo?de=2026-10-01&ate=2026-10-31").json()["movimentos"] if m["ref"] == novo_id)
        assert (mov["situacao"], mov["valor"], mov["retido"]) == ("realizado", 89, 11)
        assert api.get("/api/tributos/resumo?mes=2026-10").json()["retido"] == 11
        # undone, it is open again and expects what the plan withholds today
        assert api.post(f"/api/charges/{novo_id}/desfazer", json={}).status_code == 200
        assert ler(usar, "SELECT retido FROM charges WHERE id = ?", novo_id) == 0
        mov = next(m for m in api.get("/api/fluxo?de=2026-10-01&ate=2026-10-31").json()["movimentos"] if m["ref"] == novo_id)
        assert (mov["situacao"], mov["data"], mov["valor"], mov["retido"]) == ("atrasado", "2026-10-04", 95, 5)


def test_pagamentos_de_antes_da_coluna_guardam_a_retencao_uma_vez():
    """A file from before charges.retido: its plans' payments get what was withheld, at the rate of that day, once."""
    c = sqlite3.connect(":memory:")
    c.execute("CREATE TABLE convenios (id INTEGER PRIMARY KEY, retencao REAL NOT NULL DEFAULT 0)")
    c.execute("CREATE TABLE charges (id INTEGER PRIMARY KEY, valor REAL, pago_em TEXT, convenio_id INTEGER, glosa REAL NOT NULL DEFAULT 0)")
    c.executemany("INSERT INTO convenios (id, retencao) VALUES (?, ?)", [(1, 11), (2, 0)])
    c.executemany("INSERT INTO charges (id, valor, pago_em, convenio_id, glosa) VALUES (?, ?, ?, ?, ?)",
                  [(1, 100, "2026-09-15T12:00", 1, 0), (2, 100, "2026-09-15T12:00", 1, 40), (3, 100, None, 1, 0),
                   (4, 100, "2026-09-15T12:00", 2, 0), (5, 100, "2026-09-15T12:00", None, 0)])
    db._migrar(c)
    assert [r[0] for r in c.execute("SELECT retido FROM charges ORDER BY id")] == [11, 6.6, 0, 0, 0]
    c.execute("UPDATE convenios SET retencao = 20 WHERE id = 1")
    db._migrar(c)  # the column is there: nothing is worked out again
    assert [r[0] for r in c.execute("SELECT retido FROM charges ORDER BY id")] == [11, 6.6, 0, 0, 0]
    c.close()


# ------------------------------------------------------------------ a charge message of before, with a Pix and no key
@pytest.mark.parametrize("chave, depois", [("", "Me avise como prefere pagar."), ("helena@exemplo.com.br", "Pix de R$ 1.234,50 para a chave helena@exemplo.com.br.")])
def test_cobranca_de_antes_sem_chave_pix_ganha_a_chave_ou_pergunta_como_pagar(tmp_path, chave, depois):
    """The previous version wrote "Pix de R$ X." when the consultório had no key: a message nobody sent gets the key
    the consultório has now, or asks how the patient prefers to pay. What went out, other messages and a message that
    already carries a key stay as they were."""
    arq = tmp_path / "antigo.db"
    with db.usar(arq):
        db.value("SELECT 1")
    db._fechar(str(arq))
    c = sqlite3.connect(arq, isolation_level=None)
    c.execute("INSERT OR IGNORE INTO profile (id) VALUES (1)")
    c.execute("UPDATE profile SET chave_pix = ? WHERE id = 1", (chave,))
    c.execute("INSERT INTO patients (id, nome, desde) VALUES (1, 'Gustavo Ribeiro', '2026-01-01')")
    velho = "Oi, Gustavo. A sessão de 21/10 ficou em aberto. Pix de R$ 1.234,50. Se já pagou, pode ignorar esta mensagem."
    com_chave = "Oi, Gustavo. A sessão de 21/10 ficou em aberto. Pix de R$ 160 para a chave outra@exemplo.com.br. Se já pagou, pode ignorar."
    # a value of a thousand or more: the dot of "R$ 1.200" is not the end of the sentence
    milhar = "Oi, Gustavo. O pacote de outubro ficou em aberto. Pix de R$ 1.200 para a chave outra@exemplo.com.br. Se já pagou, pode ignorar."
    asaas = ("Oi, Gustavo. O pacote de outubro ficou em aberto. Pague pelo Pix de R$ 1.500 com este código copia e cola, e o pagamento é "
             "confirmado sozinho:\n00020126580014br.gov.bcb.pix\n Se já pagou, pode ignorar.")
    linhas = [("cobranca", velho, None), ("cobranca", velho, "2026-10-22T10:00"), ("cobranca", com_chave, None), ("followup", velho, None),
              ("cobranca", milhar, None), ("cobranca", asaas, None)]
    for origem, texto, enviada in linhas:
        c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, enviada_em, dados) VALUES (1, 'WhatsApp', 'Pagamento em aberto', "
                  "?, ?, '2026-10-24T23:34', ?, '{}')", (texto, origem, enviada))
    c.execute("PRAGMA user_version = 1")
    c.close()
    with db.usar(arq):
        textos = [r["texto"] for r in db.rows("SELECT texto FROM outbox ORDER BY id")]
    assert textos == [velho.replace("Pix de R$ 1.234,50.", depois), velho, com_chave, velho, milhar, asaas]
    db._fechar(str(arq))


# ------------------------------------------------------------------ the Visão geral and the Gestão, as the Financeiro counts
def test_visao_geral_e_gestao_contam_glosa_e_faltas_do_convenio_como_o_financeiro():
    with novo("visao") as (api, usar):
        cv = convenio(api, "Plano G", retencao=10)
        pc = paciente(api, "Gil Convênio", tipo="convenio", convenio_id=cv)
        pp = paciente(api, "Paula Particular")
        # a plan's session paid on 02/10 and refused in full (glosa)
        _, glosada = sessao(usar, pc, "2026-09-01", convenio_id=cv, vencimento="2026-10-01")
        r = api.post(f"/api/convenios/{cv}/pagamento", json={"data": "2026-10-02", "itens": [{"id": glosada, "glosa": 100, "motivo": "Guia vencida"}]})
        assert r.status_code == 200
        # two missed sessions of the plan, one due in September and one in October: the plan pays neither
        sessao(usar, pc, "2026-08-05", status="faltou", convenio_id=cv, vencimento="2026-09-04")
        sessao(usar, pc, "2026-10-01", status="faltou", convenio_id=cv, vencimento="2026-10-31")
        # a plan's session to be paid on 20/10, and a patient's: one late, one paid
        sessao(usar, pc, "2026-09-20", convenio_id=cv, vencimento="2026-10-20")
        assert api.post("/api/charges", json={"patient_id": pp, "descricao": "Sessão de 01/10", "valor": 200, "vencimento": "2026-10-01"}).status_code == 200
        assert api.post("/api/charges", json={"patient_id": pp, "descricao": "Sessão de 03/10", "valor": 200, "vencimento": "2026-10-03",
                                              "pago": True, "pago_em": "2026-10-03", "forma": "pix"}).status_code == 200

        fin = api.get("/api/financeiro/resumo").json()["kpis"]
        cob = api.get("/api/cobrancas").json()["kpis"]
        ov = api.get("/api/overview").json()["kpis"]
        assert (cob["recebido_mes"], cob["em_atraso"]) == (200, 200)
        # the Home: what came in without the glosa, and "A receber" as the Financeiro's card it opens
        assert (ov["recebido_mes"], ov["a_receber"], ov["atrasado"]) == (200, fin["a_receber"], fin["atrasado"]) == (200, 200, 200)
        g = api.get("/api/gestao").json()["dinheiro"]
        assert g["recebido"] == g["recebido_mes"] == 200
        assert g["atrasado"] == cob["em_atraso"] == 200                    # "Cobranças vencidas", the ones Cobrança lists
        assert g["a_receber_mes"] == 300                                     # the patient's 200 and the plan's 100 of 20/10
        assert g["previsto"] == 600                                          # every charge due, without the missed ones
        serie = api.get("/api/gestao").json()["serie"]
        assert sum(m["recebido"] for m in serie) == g["recebido"] and sum(m["previsto"] for m in serie) == g["previsto"]
        # the old endpoint answers the same
        f = api.get("/api/finance").json()
        assert (f["recebido_mes"], f["a_receber"], f["atrasado"], f["previsto_mes"]) == (200, 200, 200, 600)


# ------------------------------------------------------------------ the plans' payments the day's list and the agenda expect
def test_pendencia_e_agenda_do_convenio_sem_a_falta_e_com_a_retencao(monkeypatch):
    with novo("pendencia") as (api, usar):
        cv = convenio(api, "Plano P", retencao=10)
        pid = paciente(api, "Pedro Plano", tipo="convenio", convenio_id=cv)
        a1, c1 = sessao(usar, pid, "2026-08-25", convenio_id=cv, vencimento="2026-09-24")
        _, c2 = sessao(usar, pid, "2026-08-26", convenio_id=cv, vencimento="2026-09-25")
        monkeypatch.setenv("DIVA_NOW", "2026-09-01T10:00")
        assert api.post(f"/api/convenios/{cv}/lote", json={"ids": [c1, c2]}).json()["vencimento"] == "2026-10-01"
        monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
        sql(usar, "UPDATE appointments SET status = 'faltou' WHERE id = ?", a1)   # marked as missed after the batch went
        itens = {i["chave"]: i for grupo in api.get("/api/pendencias?todos=1").json()["grupos"] for i in grupo["itens"]}
        x = itens[f"convenio:{cv}:2026-10-01"]
        assert x["titulo"] == "Conferir o pagamento do convênio Plano P" and x["texto"] == "1 sessão, R$ 90 previstos para quinta, 01/10."
        marco = next(m for m in api.get("/api/agenda/marcos?de=2026-10-01&ate=2026-10-01").json() if m["chave"] == f"convenio:{cv}:2026-10-01")
        assert (marco["titulo"], marco["valor"]) == ("Convênio Plano P: 1 sessão", 90)
        # the same number the fluxo de caixa shows for that day
        movs = [m for m in api.get("/api/fluxo?de=2026-10-01&ate=2026-10-01").json()["movimentos"] if m["convenio_id"] == cv]
        assert [(m["ref"], m["valor"]) for m in movs] == [(c2, 90)]


# ------------------------------------------------------------------ a tax typed by hand pays the month it says
def test_imposto_lancado_a_mao_casa_pela_competencia_e_nao_pelo_mes(monkeypatch):
    with novo("imposto") as (api, usar):
        monkeypatch.setenv("DIVA_NOW", "2026-10-27T09:00")
        pid = paciente(api, "Iara Pix")
        for m in ("06", "07", "08", "09", "10"):
            assert api.post("/api/charges", json={"patient_id": pid, "descricao": "Sessões do mês", "valor": 9000, "vencimento": f"2026-{m}-05",
                                                  "pago": True, "pago_em": f"2026-{m}-05", "forma": "pix"}).status_code == 200

        def calendario() -> dict:
            return {i["titulo"]: i for i in api.get("/api/tributos/calendario?de=2026-09-01&ate=2026-10-31").json()["itens"]}

        def marcos() -> set:
            return {m["titulo"] for m in api.get("/api/agenda/marcos?de=2026-10-01&ate=2026-10-31").json() if m["tipo"] == "imposto"}

        def do_dia() -> list:
            return [i["titulo"] for g in api.get("/api/pendencias?todos=1").json()["grupos"] if g["chave"] == "financeiro" for i in g["itens"]]

        # August's DARF and INSS paid late, on 02/10, typed by hand without the month: they are not September's
        darf = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "carne_leao", "valor": 1399.29,
                                                  "data": "2026-10-02", "pago_em": "2026-10-02"}).json()["ids"][0]
        inss = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "inss", "valor": 324.2,
                                                  "data": "2026-10-02", "pago_em": "2026-10-02"}).json()["ids"][0]
        cal = calendario()
        for t in ("DARF do Carnê-Leão de setembro", "INSS de setembro", "DARF do Carnê-Leão de agosto", "INSS de agosto"):
            assert cal[t]["lancado"] is False and cal[t]["pago"] is False, t
        assert {"DARF do Carnê-Leão de setembro", "INSS de setembro"} <= marcos()
        assert "DARF do Carnê-Leão de setembro" in do_dia()
        cl = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"]
        assert cl[8]["pago"] is False and cl[8]["situacao"] == "a_pagar"     # September's DARF still to pay

        # saying the month they pay ties them to August's due dates, and September's still fall due
        for lid in (darf, inss):
            assert api.put(f"/api/lancamentos/{lid}", json={"competencia": "2026-08"}).status_code == 200
        assert api.get(f"/api/lancamentos/{darf}").json()["competencia"] == "2026-08"
        cal = calendario()
        assert all(cal[t]["lancado"] and cal[t]["pago"] for t in ("DARF do Carnê-Leão de agosto", "INSS de agosto"))
        assert cal["DARF do Carnê-Leão de agosto"]["valor_lancado"] == 1399.29
        assert not any(cal[t]["lancado"] for t in ("DARF do Carnê-Leão de setembro", "INSS de setembro"))
        assert {"DARF do Carnê-Leão de setembro", "INSS de setembro"} <= marcos() and "DARF do Carnê-Leão de setembro" in do_dia()
        cl = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"]
        assert (cl[7]["pago"], cl[7]["situacao"], cl[8]["pago"]) == (True, "pago", False)

        # without the month, one scheduled on the due day itself is that day's tax
        api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "carne_leao", "valor": 1400, "data": "2026-10-30"})
        x = calendario()["DARF do Carnê-Leão de setembro"]
        assert (x["lancado"], x["pago"]) == (True, False)
        assert "DARF do Carnê-Leão de setembro" not in marcos() and "DARF do Carnê-Leão de setembro" not in do_dia()

        # the month is checked, kept only for a monthly tax, and a repeated one goes month by month
        r = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "inss", "valor": 1, "data": "2026-10-10", "competencia": "2026-13"})
        assert r.status_code == 422 and r.json()["detail"] == "Mês de competência: escolha um mês válido."
        outro = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "taxa", "valor": 1, "data": "2026-10-10",
                                                   "competencia": "2026-09"}).json()["ids"][0]
        assert api.get(f"/api/lancamentos/{outro}").json()["competencia"] == ""
        ids = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "imposto", "categoria": "inss", "valor": 324.2, "data": "2026-11-13",
                                                 "competencia": "2026-10", "repetir": 3}).json()["ids"]
        assert [api.get(f"/api/lancamentos/{i}").json()["competencia"] for i in ids] == ["2026-10", "2026-11", "2026-12"]
        cat = api.get("/api/financeiro/catalogo").json()["saidas"]["imposto"]
        assert {c["chave"] for c in cat if c["competencia"]} == {"carne_leao", "inss", "das", "iss"}


# ------------------------------------------------------------------ the IRPJ's additional, by quarter in the Resumo too
@pytest.mark.parametrize("julho", [100_000, 200_000])
def test_resumo_do_presumido_divide_o_adicional_do_trimestre(julho):
    with novo(f"presumido-{julho}") as (api, usar):
        assert api.put("/api/tributos/perfil", json={"perfil": "presumido", "folha_mensal": 0, "iss": {"modo": "isento"}}).status_code == 200
        for m, valor in (("07", julho), ("08", 10_000), ("09", 10_000)):
            r = api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "categoria": "outro", "valor": valor, "data": f"2026-{m}-10",
                                                   "pago_em": f"2026-{m}-10", "pagador_tipo": "pj"})
            assert r.status_code == 200, r.text
        meses = [api.get(f"/api/tributos/resumo?mes=2026-{m}").json() for m in ("07", "08", "09")]
        irpj = [next(i["valor"] for i in r["itens"] if i["chave"] == "irpj") for r in meses]
        trimestre = next(i for i in api.get("/api/tributos/calendario?de=2026-10-01&ate=2026-10-31").json()["itens"]
                         if i["titulo"] == "IRPJ e CSLL do 3º trimestre")
        # the three months add up to the quarter's DARF (to the cent of each month's share)
        assert sum(irpj) == pytest.approx(trimestre["valor"], abs=0.03)
        if julho == 100_000:
            # R$ 38.400 of base in the quarter: no additional at all (the month alone, R$ 32 mil, used to give R$ 1.200)
            assert irpj == [7680, 768, 768] and all(r["presumido"]["adicional"] == 0 for r in meses)
        else:
            # R$ 70.400 of base: R$ 1.040 of additional, by what came in each month
            assert [r["presumido"]["adicional"] for r in meses] == [945.45, 47.27, 47.27]
            assert "adicional é do trimestre" in next(i["detalhe"] for i in meses[0]["itens"] if i["chave"] == "irpj")


# ------------------------------------------------------------------ closing the room never repeats the evolution
def _em_andamento(api, pid: int, inicio: str) -> int:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "forcar": True})
    assert r.status_code == 200, r.text
    aid = r.json()["ids"][0]
    assert api.post(f"/api/appointments/{aid}/iniciar", json={}).status_code == 200
    return aid


def _abrir_evolucao(api, pid: int, aid: int, sala: str) -> dict:
    """The room's notes saved as typed, then "Escrever evolução" in the prontuário, which starts from them."""
    assert api.patch(f"/api/appointments/{aid}", json={"rascunho": sala}).status_code == 200
    r = api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": aid})
    assert r.status_code == 200 and r.json()["texto"] == sala
    return r.json()


def _nota(api, pid: int, aid: int) -> dict:
    notas = [n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid]
    assert len(notas) == 1
    return notas[0]


def test_encerrar_junta_so_o_que_a_sala_tem_de_novo():
    with novo("sala") as (api, usar):
        pid = paciente(api, "Sara Sessão")
        # the room grows after the evolution was opened from it: the evolution becomes the room's notes, once
        aid = _em_andamento(api, pid, "2026-10-05T08:00")
        _abrir_evolucao(api, pid, aid, "Relatou ansiedade no trabalho.")
        sala = "Relatou ansiedade no trabalho.\nCombinamos registro de pensamentos."
        assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": sala}).json()["nota"] is True
        n = _nota(api, pid, aid)
        assert n["texto"] == sala and n["rascunho"] == 1
        # closing again (a second click, the room reopened) adds nothing
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": sala})
        assert _nota(api, pid, aid)["texto"] == sala

        # the evolution edited in the prontuário in the meantime: the edit stays and only the room's new line joins it
        aid = _em_andamento(api, pid, "2026-10-05T09:00")
        nid = _abrir_evolucao(api, pid, aid, "Paciente relata insonia.")["id"]
        assert api.patch(f"/api/notes/{nid}", json={"texto": "Paciente relata insônia."}).status_code == 200
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Paciente relata insonia.\nCombinado diário do sono."})
        assert _nota(api, pid, aid)["texto"] == "Paciente relata insônia.\n\nCombinado diário do sono."

        # finished in the prontuário and nothing new in the room: the record stays as it was, with no new version
        aid = _em_andamento(api, pid, "2026-10-05T10:00")
        nid = _abrir_evolucao(api, pid, aid, "Relata insonia.")["id"]
        assert api.patch(f"/api/notes/{nid}", json={"texto": "Relata insônia. Sono melhor com rotina.", "finalizar": True}).status_code == 200
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Relata insonia."})
        n = _nota(api, pid, aid)
        assert n["texto"] == "Relata insônia. Sono melhor com rotina." and n["editada_em"] is None
        assert api.get(f"/api/notes/{nid}/versoes").json() == []

        # finished, then a line added in the room: an edit with the previous text in the history, without repeating it
        aid = _em_andamento(api, pid, "2026-10-05T11:00")
        nid = _abrir_evolucao(api, pid, aid, "Relata insonia.")["id"]
        assert api.patch(f"/api/notes/{nid}", json={"texto": "Relata insônia.", "finalizar": True}).status_code == 200
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Relata insonia.\nCombinado diário."})
        n = _nota(api, pid, aid)
        assert n["texto"] == "Relata insônia.\n\nCombinado diário." and n["editada_em"]
        assert [v["texto"] for v in api.get(f"/api/notes/{nid}/versoes").json()] == ["Relata insônia."]

        # a word fixed in the room's first line after the copy: that line joins, never the whole text again
        aid = _em_andamento(api, pid, "2026-10-05T14:00")
        nid = _abrir_evolucao(api, pid, aid, "Chegou ansiosa.\nFalou da mae.")["id"]
        assert api.patch(f"/api/notes/{nid}", json={"texto": "Chegou ansiosa.\nFalou da mãe."}).status_code == 200
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Chegou muito ansiosa.\nFalou da mae.\nTarefa: respiração."})
        assert _nota(api, pid, aid)["texto"] == "Chegou ansiosa.\nFalou da mãe.\n\nChegou muito ansiosa.\nTarefa: respiração."

        # what was opened in the prontuário with its own text still gets the room's notes, as before
        aid = _em_andamento(api, pid, "2026-10-05T15:00")
        assert api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": aid, "texto": "Começo pelo prontuário."}).status_code == 200
        api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Escrito na sala."})
        assert _nota(api, pid, aid)["texto"] == "Começo pelo prontuário.\n\nEscrito na sala."


def test_desmarcar_sessao_paga_vira_credito_e_desfazer_traz_so_o_que_desligou():
    """A session paid and then called off by the psychologist: its payment is credit and goes to the next one booked
    (never charged twice), labelled as such, out of the refund report. Undoing a cancellation brings back only what it
    called off (a charge cancelled by hand stays so); a payment the patient said they made is not called off with it."""
    with novo("credito") as (api, usar):
        pid = paciente(api, "Rui Crédito")
        a1 = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-14T10:00", "forcar": True}).json()["ids"][0]
        sql(usar, "UPDATE charges SET pago_em = '2026-10-05T12:00', forma = 'pix' WHERE appointment_id = ?", a1)
        api.patch(f"/api/appointments/{a1}", json={"status": "cancelada", "por": "psi"})
        cob = {c["appointment_id"]: c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"]}
        assert cob[a1]["credito"] == 1 and cob[a1]["pago_em"]
        assert api.get(f"/api/patients/{pid}/reembolso?de=2026-10-01&ate=2026-10-31").json()["sessoes"] == []
        a2 = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-21T10:00", "forcar": True}).json()["ids"][0]
        cob = [c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["cancelada_em"] is None]
        assert len(cob) == 1 and cob[0]["appointment_id"] == a2 and cob[0]["pago_em"] and cob[0]["descricao"] == "Sessão de 21/10"
        # undoing the first cancellation now: its credit went to the second session, so it is charged again
        api.patch(f"/api/appointments/{a1}", json={"status": "reabrir"})
        abertas = [c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["appointment_id"] == a1 and not c["cancelada_em"]]
        assert len(abertas) == 1 and not abertas[0]["pago_em"]
        # a charge cancelled by hand (a free session), then its session cancelled and undone: the charge stays cancelled
        a3 = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-28T10:00", "forcar": True}).json()["ids"][0]
        c3 = ler(usar, "SELECT id FROM charges WHERE appointment_id = ?", a3)
        sql(usar, "UPDATE charges SET cancelada_em = '2026-10-05T12:30' WHERE id = ?", c3)
        api.patch(f"/api/appointments/{a3}", json={"status": "cancelada", "por": "psi"})
        api.patch(f"/api/appointments/{a3}", json={"status": "reabrir"})
        assert ler(usar, "SELECT cancelada_em FROM charges WHERE id = ?", c3) == "2026-10-05T12:30"
        # the patient said they paid: the cancellation leaves it for the psychologist to confirm
        a4 = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-11-04T10:00", "forcar": True}).json()["ids"][0]
        sql(usar, "UPDATE charges SET informado_em = '2026-10-05T12:40' WHERE appointment_id = ?", a4)
        api.patch(f"/api/appointments/{a4}", json={"status": "cancelada", "por": "psi"})
        assert ler(usar, "SELECT cancelada_em FROM charges WHERE appointment_id = ?", a4) is None


def test_novo_preco_chega_as_sessoes_marcadas_e_convenio_nao_e_atraso_do_paciente():
    with novo("preco") as (api, usar):
        pid = paciente(api, "Bia Preço")
        ids = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-13T10:00", "repetir": 3, "forcar": True}).json()["ids"]
        manual = ler(usar, "SELECT id FROM charges WHERE appointment_id = ?", ids[2])
        sql(usar, "UPDATE charges SET valor = 150 WHERE id = ?", manual)  # priced by hand for that session: keeps its own
        api.patch(f"/api/patients/{pid}", json={"valor": 250})
        valores = {c["appointment_id"]: c["valor"] for c in api.get(f"/api/patients/{pid}").json()["cobrancas"]}
        assert valores[ids[0]] == 250 and valores[ids[1]] == 250 and valores[ids[2]] == 150
        cv = convenio(api, "Saúde Mais")
        qid = paciente(api, "Caio Plano", tipo="convenio", convenio_id=cv)
        api.post("/api/appointments", json={"patient_id": qid, "inicio": "2026-09-28T10:00", "realizada": True, "forcar": True})
        sql(usar, "UPDATE charges SET vencimento = '2026-09-01' WHERE patient_id = ?", qid)  # overdue, but the plan's
        linha = next(x for x in api.get("/api/patients").json() if x["id"] == qid)
        assert not linha.get("em_aberto")
