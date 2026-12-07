"""QA of the Visão geral's checklist: what is put off comes back the next day even when it belongs to its own day (an
event, a birthday, a session), the plan for tomorrow shows what was put off today, and a health plan's payment that
did not come in stays on the list. The clock is Monday, 2026-10-05, 13:00 (tests/conftest.py)."""
import pytest
from fastapi.testclient import TestClient

from app import agenda, central, db, main

SLUG: dict[str, str] = {}
HOJE, AMANHA, DEPOIS = "2026-10-05", "2026-10-06", "2026-10-07"


def consultorio():
    return db.usar(central.caminho(SLUG["q"]))


def sql(q: str, *args):
    with consultorio():
        with db.tx() as c:
            return c.execute(q, args).lastrowid


def limpar() -> None:
    with consultorio():
        with db.tx() as c:
            for t in ("pendencias_marcas", "afazeres", "notes", "charges", "appointments", "eventos", "waitlist", "alerts", "lancamentos",
                      "convenios", "patients"):
                c.execute(f"DELETE FROM {t}")
            c.execute("DELETE FROM meta WHERE chave LIKE 'agenda:%'")
    agenda._cache.clear()


def lista(api, dia: str | None = None) -> tuple[dict, dict[str, dict]]:
    r = api.get("/api/pendencias?todos=1" + (f"&dia={dia}" if dia else ""))
    assert r.status_code == 200, r.text
    d = r.json()
    return d, {i["chave"]: i for g in d["grupos"] for i in g["itens"]}


def dia(monkeypatch, d: str, hora: str = "09:00") -> None:
    monkeypatch.setenv("DIVA_NOW", f"{d}T{hora}")


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lúcia Prates", "crp": "06/444555", "email": "qa-geral@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["q"] = r.json()["slug"]
        c.patch("/api/automations/cobranca", json={"ligada": False})
        limpar()
        yield c


def test_lembrete_adiado_volta_no_dia_seguinte_e_pode_ir_adiante(api, monkeypatch):
    limpar()
    r = api.post("/api/eventos", json={"titulo": "Ligar para o contador", "tipo": "lembrete", "inicio": f"{HOJE}T17:00", "fim": f"{HOJE}T17:15"})
    assert r.status_code == 200, r.text
    chave = f"evento:{r.json()['id']}:{HOJE}"
    _, it = lista(api)
    assert it[chave]["hora"] == "17:00" and "origem" not in it[chave]
    assert api.post("/api/pendencias/adiar", json={"chave": chave, "dia": HOJE}).json()["para"] == AMANHA
    d, it = lista(api)
    assert chave not in it and d["adiados"] == [{"chave": chave, "titulo": "Ligar para o contador"}]

    # planning tomorrow: the reminder put off today is there
    _, it = lista(api, AMANHA)
    assert it[chave]["texto"].endswith("Adiado de hoje.") and it[chave]["origem"] == HOJE and it[chave]["hora"] is None

    # the next day it is on the list, said to come from the day before; put off again, it goes on
    dia(monkeypatch, AMANHA)
    _, it = lista(api)
    assert it[chave]["texto"] == "Das 17h às 17h15. Adiado de ontem." and it[chave]["origem"] == HOJE and it[chave]["feita"] is False
    r = api.post("/api/pendencias/adiar", json={"chave": chave, "dia": AMANHA, "origem": it[chave]["origem"]})
    assert r.status_code == 200 and r.json()["para"] == DEPOIS
    assert chave not in lista(api)[1]
    dia(monkeypatch, DEPOIS)
    _, it = lista(api)
    assert chave in it
    # done that day, it does not come back
    assert api.post("/api/pendencias/marcar", json={"chave": chave, "dia": DEPOIS, "feita": True}).status_code == 200
    assert lista(api)[1][chave]["feita"] is True
    dia(monkeypatch, "2026-10-08")
    assert chave not in lista(api)[1]

    # "Trazer de volta" on the day it was put off again
    dia(monkeypatch, AMANHA)
    assert chave not in lista(api)[1]
    assert api.post("/api/pendencias/adiar", json={"chave": chave, "dia": AMANHA, "desfazer": True}).status_code == 200
    assert chave in lista(api)[1]


def test_aniversario_e_sessao_adiados_voltam(api, monkeypatch):
    limpar()
    pid = sql("INSERT INTO patients (nome, telefone, nascimento, status, desde, contrato_aceito_em, cpf) "
              "VALUES ('Bia Nunes', '11987654321', '1990-10-05', 'ativo', '2026-01-01', '2026-01-01T10:00', '52998224725')")
    aid = sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'agendada')", pid, f"{HOJE}T18:00")
    _, it = lista(api)
    aniv, sessao = f"aniversario:{pid}:2026", f"sessao:{aid}"
    assert it[aniv]["acao"]["rotulo"] == "Mandar parabéns" and it[sessao]["titulo"] == "Confirmar a sessão de Bia Nunes"
    for chave in (aniv, sessao):
        assert api.post("/api/pendencias/adiar", json={"chave": chave, "dia": HOJE}).status_code == 200
    dia(monkeypatch, AMANHA)
    _, it = lista(api)
    assert it[aniv]["texto"] == "Faz 36 anos ontem. Adiado de ontem."
    # the session's time passed with nothing recorded: it comes back as yesterday's session to register
    assert it[sessao]["titulo"] == "Registrar a sessão de Bia Nunes (ontem)" and it[sessao]["texto"].startswith("Era ontem às 18h.")
    # registered, it is gone
    sql("UPDATE appointments SET status = 'realizada' WHERE id = ?", aid)
    assert sessao not in lista(api)[1]


def test_linha_de_hoje_adiada_aparece_no_plano_de_amanha(api, monkeypatch):
    limpar()
    pid = sql("INSERT INTO patients (nome, telefone, status, desde, contrato_aceito_em, cpf) "
              "VALUES ('Caio Lins', '11987654321', 'ativo', '2026-01-01', '2026-01-01T10:00', '52998224725')")
    aid = sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-02T10:00', 50, 'realizada')", pid)
    chave = f"evolucao:{aid}"
    assert chave in lista(api)[1] and chave not in lista(api, AMANHA)[1]
    api.post("/api/pendencias/adiar", json={"chave": chave, "dia": HOJE})
    _, it = lista(api, AMANHA)
    assert it[chave]["titulo"] == "Escrever a evolução de Caio Lins" and it[chave]["texto"].endswith("Adiado de hoje.")
    # tomorrow it is an ordinary line again
    dia(monkeypatch, AMANHA)
    _, it = lista(api)
    assert "Adiado" not in it[chave]["texto"] and "origem" not in it[chave]


def test_origem_do_adiamento_conferida(api):
    limpar()
    assert api.post("/api/pendencias/adiar", json={"chave": "receita", "dia": HOJE, "origem": "lixo"}).status_code == 422
    # a day out of reach is kept as the day of the list
    assert api.post("/api/pendencias/adiar", json={"chave": "receita", "dia": HOJE, "origem": "2025-01-01"}).status_code == 200
    with consultorio():
        assert db.value("SELECT origem FROM pendencias_marcas WHERE chave = 'receita'") == HOJE


def test_pagamento_do_convenio_que_nao_entrou_fica_na_lista(api, monkeypatch):
    limpar()
    pid = sql("INSERT INTO patients (nome, telefone, status, desde, contrato_aceito_em, cpf) "
              "VALUES ('Davi Reis', '11987654321', 'ativo', '2026-01-01', '2026-01-01T10:00', '52998224725')")
    cv = api.post("/api/convenios", json={"nome": "Saúde Boa", "valor_sessao": 100, "prazo_dias": 30}).json()["id"]
    for dia_, enviado in (("2026-08-20", "2026-09-01T10:00"), ("2026-08-27", "2026-09-01T10:00"), ("2026-09-10", "2026-09-20T10:00")):
        a = sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'realizada')", pid, f"{dia_}T10:00")
        sql("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, convenio_id, enviado_em) VALUES (?, ?, 'Sessão', 100, ?, ?, ?)",
            pid, a, dia_, cv, enviado)
    _, it = lista(api)
    # expected on 01/10 (sent 01/09 plus 30 days) and not registered: still to check, before the one of 20/10
    atrasado = it[f"convenio:{cv}:2026-10-01"]
    assert atrasado["texto"] == "2 sessões, R$ 200 previstos para quinta, 01/10." and atrasado["prioridade"] == "media"
    assert f"convenio:{cv}:2026-10-20" not in it
    _, it = lista(api, "2026-10-20")
    assert it[f"convenio:{cv}:2026-10-20"]["texto"] == "1 sessão, R$ 100 previstos para terça, 20/10."
    # paid, it leaves the list
    sql("UPDATE charges SET pago_em = '2026-10-05' WHERE enviado_em LIKE '2026-09-01%'")
    assert f"convenio:{cv}:2026-10-01" not in lista(api)[1]
