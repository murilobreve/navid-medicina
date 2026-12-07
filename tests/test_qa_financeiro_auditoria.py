"""The Financeiro after the QA audit: what the patient informs is not a payment until the psychologist confirms it, a
charge without a Pix key never promises a Pix, the same label means the same number on every screen, and the inputs
read Brazilian money right. The clock is fixed on Monday, 5 October 2026, 13:00 (tests/conftest.py)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import central, db, financeiro, main

SLUG: dict[str, str] = {}
SENHA = "senha-paciente-1"


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Sílvia Auditoria", "crp": "06/778899", "email": "qa-auditoria@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["a"] = r.json()["slug"]
        c.put("/api/profile", json={"chave_pix": "silvia@exemplo.com.br"})
        yield c


def paciente(api, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "valor": 200, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def cobranca(api, pid: int, venc: str, valor: float = 200, descricao: str = "", **campos) -> int:
    r = api.post("/api/charges", json={"patient_id": pid, "descricao": descricao or f"Sessão de {venc[8:]}/{venc[5:7]}", "valor": valor,
                                       "vencimento": venc, **campos})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def charge(cid: int) -> dict:
    with consultorio():
        return db.row("SELECT * FROM charges WHERE id = ?", cid)


def acesso(api, pid: int, email: str) -> TestClient:
    tok = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['a']}/convites/{tok}", json={"email": email, "senha": SENHA}).status_code == 200
    return pac


def alertas(api) -> list[dict]:
    return [a for a in api.get("/api/alerts").json() if "avisou que pagou" in a["titulo"]]


# ------------------------------------------------------------------ "Avisar que paguei"
def test_o_aviso_do_paciente_nao_e_pagamento(api):
    pid = paciente(api, "Beatriz Aviso")
    cid = cobranca(api, pid, "2026-10-02", 130)
    outra = cobranca(api, pid, "2026-10-03", 130)
    pac = acesso(api, pid, "bia.aviso@exemplo.com.br")
    with consultorio():
        antes_outbox = db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ?", pid)
    r = pac.post(f"/api/charges/{cid}/pagar", json={"por": "pac", "forma": "dinheiro", "pago_em": "2026-10-01"})
    assert r.status_code == 200 and r.json()["ok"] is True and r.json()["informado"] is True
    ch = charge(cid)
    assert ch["informado_em"] and ch["pago_em"] is None and ch["recibo_em"] is None and ch["forma"] == ""
    assert charge(outra)["informado_em"] is None                                    # only the charge the patient chose
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ?", pid) == antes_outbox   # no receipt went out
    # no money anywhere: neither the cash flow, nor Cobrança's received, nor the taxes
    fl = api.get("/api/fluxo?de=2026-10-01&ate=2026-10-31").json()
    assert next(m for m in fl["movimentos"] if m["id"] == f"c{cid}")["situacao"] != "realizado" and fl["totais"]["entrou"] == 0
    assert api.get("/api/cobrancas").json()["kpis"]["recebido_mes"] == 0
    assert api.get("/api/tributos/resumo").json()["recebido"] == 0
    # the psychologist is told, once, and sees it in Cobrança
    a = alertas(api)
    assert [x["titulo"] for x in a] == ["Beatriz avisou que pagou R$ 130 por Pix: confirme o recebimento"]
    assert a[0]["link"] == f"/financeiro?aba=cobranca&avisou={cid}"
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).json()["informado"] is True and len(alertas(api)) == 1
    cb = api.get("/api/cobrancas").json()
    assert [c["id"] for c in cb["avisados"]] == [cid] and cb["avisados"][0]["informado_em"] == ch["informado_em"]
    assert api.get("/api/financeiro/resumo").json()["cobranca"]["n_avisados"] == 1
    # the patient's own list carries it
    assert next(c for c in pac.get(f"/api/patients/{pid}").json()["cobrancas"] if c["id"] == cid)["informado_em"] == ch["informado_em"]
    # confirmed with "Recebi": paid now, with the receipt, and the alert is done
    r = api.post(f"/api/charges/{cid}/pagar", json={"forma": "pix", "pago_em": ch["informado_em"][:10]})
    assert r.status_code == 200 and r.json()["status"] == "pago"
    assert charge(cid)["recibo_em"] and alertas(api) == [] and api.get("/api/cobrancas").json()["avisados"] == []


def test_nao_encontrei_devolve_a_cobranca_e_o_paciente_pode_desfazer(api):
    pid = paciente(api, "Caio Aviso")
    cid = cobranca(api, pid, "2026-10-04", 150)
    pac = acesso(api, pid, "caio.aviso@exemplo.com.br")
    assert api.post(f"/api/charges/{cid}/nao-encontrei", json={}).status_code == 409   # nothing informed yet
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).json()["informado"] is True
    assert pac.post(f"/api/charges/{cid}/nao-encontrei", json={}).status_code == 403    # not a patient's route
    r = api.post(f"/api/charges/{cid}/nao-encontrei", json={})
    assert r.status_code == 200 and r.json()["informado_em"] is None and r.json()["status"] == "atrasado"
    assert alertas(api) == [] and charge(cid)["pago_em"] is None
    # informed again, then taken back by the patient while not confirmed
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).json()["informado"] is True
    r = pac.post(f"/api/charges/{cid}/pagar", json={"desfazer": True})
    assert r.json() == {"ok": True, "informado": False, "informado_em": None}
    assert charge(cid)["informado_em"] is None and alertas(api) == []
    # a cancelled charge takes its alert along
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).json()["informado"] is True
    assert api.post(f"/api/charges/{cid}/cancelar", json={}).status_code == 200
    assert alertas(api) == [] and api.get("/api/cobrancas").json()["avisados"] == []
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).status_code == 409


def test_cobranca_cancelada_reabre_e_nao_conta_em_todas(api):
    pid = paciente(api, "Dora Cancela")
    cid = cobranca(api, pid, "2026-10-01", 180)
    assert api.post(f"/api/charges/{cid}/reabrir", json={}).status_code == 409
    assert api.post(f"/api/charges/{cid}/cancelar", json={}).status_code == 200
    todas = api.get("/api/cobrancas?filtro=todas&busca=dora").json()["contagens"]["todas"]
    assert todas == {"n": 0, "total": 0, "canceladas": 1}
    r = api.post(f"/api/charges/{cid}/reabrir", json={})
    assert r.status_code == 200 and r.json()["status"] == "atrasado"
    assert api.get("/api/cobrancas?filtro=todas&busca=dora").json()["contagens"]["todas"] == {"n": 1, "total": 180, "canceladas": 0}


# ------------------------------------------------------------------ a charge without a Pix key
def test_cobrar_sem_chave_pix_nao_promete_pix(api):
    pid = paciente(api, "Ana Semchave")
    cid = cobranca(api, pid, "2026-10-01", 210, descricao="Pacote de sessões ABC")
    api.put("/api/profile", json={"chave_pix": ""})
    try:
        r = api.post(f"/api/charges/{cid}/cobrar", json={"manual": True})
        assert r.status_code == 409 and "chave Pix" in r.json()["detail"]
        assert charge(cid)["cobrado_em"] is None
        r = api.post(f"/api/charges/{cid}/cobrar", json={"manual": True, "sem_pix": True})
        assert r.status_code == 200
        texto = r.json()["cobranca"]["texto"]
        assert "Pix" not in texto and financeiro.SEM_PIX in texto and "Pacote de sessões ABC" in texto   # the description as typed
        dev = next(d for d in api.get("/api/cobrancas").json()["devedores"] if d["patient_id"] == pid)
        assert "Pix" not in dev["mensagem"] and financeiro.SEM_PIX in dev["mensagem"]
    finally:
        api.put("/api/profile", json={"chave_pix": "silvia@exemplo.com.br"})
    sessao = cobranca(api, pid, "2026-10-02", 200)
    texto = api.post(f"/api/charges/{sessao}/cobrar", json={"manual": True}).json()["cobranca"]["texto"]
    assert "sessão de 02/10" in texto and "para a chave silvia@exemplo.com.br" in texto


# ------------------------------------------------------------------ one label, one number, on every screen
def test_mesmo_rotulo_mesmo_numero_em_todas_as_telas(api):
    pid = paciente(api, "Eva Consistente")
    for d in ("2026-10-01", "2026-10-02", "2026-10-03"):
        cobranca(api, pid, d, 300, pago=True, forma="pix", pago_em=d)
    cobranca(api, pid, "2026-10-04", 300)                                         # late
    assert api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "categoria": "palestra", "descricao": "Palestra",
                                              "valor": 500, "data": "2026-10-02", "pago_em": "2026-10-02"}).status_code == 200
    assert api.post("/api/custos", json={"descricao": "Aluguel", "categoria": "aluguel", "tipo": "avulsa", "valor": 1200, "data": "2026-10-03",
                                         "paga": True}).status_code == 200
    resumo = api.get("/api/financeiro/resumo?periodo=mes&data=2026-10-05").json()["kpis"]
    fl = api.get("/api/fluxo?de=2026-10-01&ate=2026-10-31").json()["totais"]
    cb = api.get("/api/cobrancas").json()["kpis"]
    g = api.get("/api/gestao").json()["dinheiro"]
    cu = api.get("/api/custos?mes=2026-10").json()
    # "Entrou no caixa" and "Sobra do mês": the fluxo's, in the Resumo and in the fluxo
    assert resumo["entrou"] == fl["entrou"] and resumo["sobrou"] == fl["resultado"] and resumo["saiu"] == fl["saiu"]
    # "Recebido de sessões": the charges', in Cobrança, Gestão and Custos
    assert cb["recebido_mes"] == g["recebido_mes"] == cu["recebido"]
    # "Sessões menos custos": Gestão and Custos
    assert g["lucro_mes"] == round(cu["recebido"] - cu["total"], 2)
    # "Em atraso": Cobrança and Gestão
    assert cb["em_atraso"] == g["atrasado"]
    # different numbers keep different names: the cash has the talk, the sessions don't
    assert resumo["entrou"] == cb["recebido_mes"] + 500


def test_gestao_separa_quem_nunca_teve_sessao(api):
    novo = paciente(api, "Gil Novato")
    antigo = paciente(api, "Hugo Sumido")
    aid = api.post("/api/appointments", json={"patient_id": antigo, "inicio": "2026-08-20T10:00"}).json()["ids"][0]
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE appointments SET status = 'realizada' WHERE id = ?", (aid,))
    p = api.get("/api/gestao").json()["pacientes"]
    assert antigo in [x["id"] for x in p["sumidos"]] and novo not in [x["id"] for x in p["sumidos"]]
    assert novo in [x["id"] for x in p["sem_primeira"]] and antigo not in [x["id"] for x in p["sem_primeira"]]
    assert all(x["ultima"] for x in p["sumidos"])
    # a first session booked: off the list
    api.post("/api/appointments", json={"patient_id": novo, "inicio": "2026-10-09T10:00"})
    assert novo not in [x["id"] for x in api.get("/api/gestao").json()["pacientes"]["sem_primeira"]]


def test_metas_recusam_texto_pelo_nome(api):
    r = api.put("/api/profile", json={"metas": {"receita_mensal": "doze mil", "sessoes_semana": 25}})
    assert r.status_code == 422 and r.json()["detail"] == "A meta de receita precisa ser um valor em reais, como 12.000."
    r = api.put("/api/profile", json={"metas": {"receita_mensal": 12000, "sessoes_semana": "trinta"}})
    assert r.status_code == 422 and "número inteiro" in r.json()["detail"]
    assert api.put("/api/profile", json={"metas": {"receita_mensal": True}}).status_code == 422
    assert api.put("/api/profile", json={"metas": {"sessoes_semana": 22.5}}).status_code == 422
    assert api.put("/api/profile", json={"metas": {"receita_mensal": 12000, "sessoes_semana": 22}}).json()["metas"] == {"receita_mensal": 12000.0, "sessoes_semana": 22}
    assert api.put("/api/profile", json={"metas": {"receita_mensal": None, "sessoes_semana": None}}).json()["metas"] == {}   # cleared on purpose


def test_saldo_previsto_de_um_mes_que_nao_acabou(api):
    assert api.put("/api/fluxo/saldo-inicial", json={"valor": 1000, "em": "2026-10-01"}).status_code == 200
    try:
        hoje = api.get("/api/fluxo?de=2026-10-01&ate=2026-10-31").json()
        assert hoje["totais"]["saldo_previsto_fim"] is not None
        pid = paciente(api, "Ivo Futuro")
        cobranca(api, pid, "2026-11-10", 400)
        nov = api.get("/api/fluxo?de=2026-11-01&ate=2026-11-30").json()
        t = nov["totais"]
        # November's end: today's balance with everything still open up to then, never today's balance alone
        assert t["saldo_previsto_fim"] == round(hoje["totais"]["saldo_previsto_fim"] + 400, 2)
        assert t["saldo_final"] == nov["saldo_inicial"] != t["saldo_previsto_fim"]
        assert api.get("/api/fluxo?de=2026-09-01&ate=2026-09-30").json()["totais"]["saldo_previsto_fim"] is None   # a past month has its real one
    finally:
        api.put("/api/fluxo/saldo-inicial", json={"valor": None})


def test_darf_do_mes_em_andamento_mostra_os_dois_valores(api):
    api.put("/api/tributos/perfil", json={"perfil": "pf"})
    pid = paciente(api, "Júlia Imposto")
    for d in ("2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"):
        cobranca(api, pid, d, 1600, pago=True, forma="pix", pago_em=d)
    cal = api.get("/api/tributos/calendario?de=2026-10-05&ate=2027-01-31").json()["itens"]
    darf = next(v for v in cal if v["tipo"] == "darf" and v["competencia"] == "2026-10")
    assert darf["ate_hoje"] is not None and darf["valor"] >= darf["ate_hoje"] > 0 and "Até hoje" in darf["detalhe"]
    outubro = next(m for m in api.get("/api/tributos/carne-leao?ano=2026").json()["meses"] if m["mes"] == "2026-10")
    assert outubro["situacao"] == "em_andamento" and outubro["darf_previsto"] == darf["valor"] and outubro["darf"] == darf["ate_hoje"]
    assert api.get("/api/tributos/resumo").json()["darf_previsto"] == darf["valor"]
    assert api.get("/api/tributos/livro-caixa?mes=2026-10").json()["carne_leao"]["darf_previsto"] == darf["valor"]


def test_conta_tirada_do_mes_volta_com_desfazer(api):
    r = api.post("/api/custos", json={"descricao": "Supervisão", "categoria": "supervisao", "tipo": "mensal", "valor": 400, "dia": 15, "inicio": "2026-10"})
    assert r.status_code == 200
    conta = next(d for d in api.get("/api/custos?mes=2026-10").json()["lancadas"] if d["descricao"] == "Supervisão")
    assert api.delete(f"/api/despesas/{conta['id']}").status_code == 200
    assert all(d["id"] != conta["id"] for d in api.get("/api/custos?mes=2026-10").json()["lancadas"])
    assert api.put(f"/api/despesas/{conta['id']}", json={"pulada": False}).status_code == 200
    assert any(d["id"] == conta["id"] for d in api.get("/api/custos?mes=2026-10").json()["lancadas"])


def test_receita_saude_resumo_no_banco_e_pagamentos_por_pagina(api):
    sem = paciente(api, "Kátia Semcpf")
    com = paciente(api, "Lúcio Comcpf", cpf="529.982.247-25")
    for i in range(1, 8):
        cobranca(api, sem, f"2026-08-{i:02d}", 100, pago=True, forma="pix", pago_em=f"2026-08-{i:02d}")
    for i in range(1, 4):
        cobranca(api, com, f"2026-09-{i:02d}", 150, pago=True, forma="pix", pago_em=f"2026-09-{i:02d}")
    fila = api.get("/api/tributos/receita-pendentes?limite=0").json()
    assert fila["linhas"] == [] and fila["meses"]["2026-08"] == 7 and fila["valores"]["2026-08"] == 700 and fila["meses"]["2026-09"] == 3
    assert fila["total"] == sum(fila["meses"].values()) and fila["valor"] == round(sum(fila["valores"].values()), 2)
    assert {"patient_id": sem, "nome": "Kátia Semcpf"} in fila["sem_cpf_pacientes"] and com not in [p["patient_id"] for p in fila["sem_cpf_pacientes"]]
    assert fila["sem_cpf"] == len(fila["sem_cpf_pacientes"])
    # one month, a page at a time, oldest first
    p1 = api.get("/api/tributos/receita-pendentes?mes=2026-08&limite=5").json()
    assert p1["total_linhas"] == 7 and len(p1["linhas"]) == 5 and [x["pago_em"][:10] for x in p1["linhas"]] == [f"2026-08-0{i}" for i in range(1, 6)]
    p2 = api.get("/api/tributos/receita-pendentes?mes=2026-08&limite=5&depois=5").json()
    assert [x["pago_em"][:10] for x in p2["linhas"]] == ["2026-08-06", "2026-08-07"]
    # the CSV keeps every one
    assert sum("Kátia Semcpf" in linha for linha in api.get("/api/tributos/receita-pendentes.csv").text.splitlines()) == 7


def test_cpf_do_arquivo_recusa_texto(api):
    r = api.put("/api/tributos/perfil", json={"cpf": "abc", "registro": ""})
    assert r.status_code == 422 and r.json()["detail"] == "Esse CPF não confere. Confira os números."
    assert api.put("/api/tributos/perfil", json={"cpf": "123"}).status_code == 422
    assert api.put("/api/tributos/perfil", json={"cpf": "529.982.247-25"}).json()["perfil"]["cpf"] == "52998224725"
    assert api.put("/api/tributos/perfil", json={"cpf": ""}).json()["perfil"]["cpf"] == ""   # cleared on purpose


def test_descricao_na_mensagem():
    assert financeiro.descricao_msg("Sessão de 24/10") == "sessão de 24/10"
    assert financeiro.descricao_msg("Avaliação ABC") == "Avaliação ABC"
    assert financeiro.descricao_msg("Sessões do pacote") == "Sessões do pacote"


# ------------------------------------------------------------------ money as people type it (web/src/pages/financeiro/numero.ts)
NUMERO_TS = Path(__file__).resolve().parent.parent / "web" / "src" / "pages" / "financeiro" / "numero.ts"


@pytest.mark.skipif(not shutil.which("node"), reason="sem Node para ler o TypeScript")
def test_os_campos_de_dinheiro_leem_o_formato_brasileiro():
    casos = {"2.500": 2500, "2.500,00": 2500, "2500": 2500, "2,5": 2.5, "R$ 1.234,56": 1234.56, "1234.56": 1234.56, "8.000": 8000,
             "8000,50": 8000.5, "12.500,00": 12500, "1.200": 1200, "0,50": 0.5, " 3 906,67 ": 3906.67,
             "doze mil": None, "trinta": None, "": None, "1,2,3": None, "1e3": None}
    js = (f"import {{ numero }} from {json.dumps(NUMERO_TS.as_uri())};"
          f"console.log(JSON.stringify({json.dumps(list(casos))}.map((s) => {{ const v = numero(s); return Number.isNaN(v) ? null : v; }})));")
    r = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", js], capture_output=True, text=True, timeout=30)
    if r.returncode and "strip-types" in r.stderr:
        pytest.skip("Node sem leitura de TypeScript")
    assert r.returncode == 0, r.stderr
    assert dict(zip(casos, json.loads(r.stdout))) == casos
