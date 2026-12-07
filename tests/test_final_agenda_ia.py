"""The final review's fixes: what a visitor writes about days and hours ("ter" the verb is not Tuesday, "das 8 às 10 da
noite" is the evening), a waiting-list plan deleted meanwhile, a "Já sou paciente" request from someone with no record
who is new after all, "Já paguei" only with a price the screen showed, and a change of the month's free AI requests
that never moves the bought ones. The clock is Monday, 2026-10-05, 13:00."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import agenda, auth, central, db, ia, main

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "email": "final-agenda-ia@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        c.put("/api/profile", json={"mostrar_horarios": True, "aceitando": True, "telefone": "11987654321"})
        with consultorio():
            with db.tx() as t:
                t.execute("UPDATE profile SET mostrar_horarios = 1, aceitando = 1, duracao = 50, antecedencia_agendamento = 24, horarios = ? WHERE id = 1",
                          ('{"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": ["12:00", "13:00"]}',))
        agenda._cache.clear()
        yield c


def interesse(**body) -> None:
    r = TestClient(main.app).post(f"/api/c/{SLUG['a']}/interesse", json={"aceite": True, **body})
    assert r.status_code == 200, r.text
    auth._tentativas.clear()


def da_espera(api, nome: str) -> dict:
    return next(w for w in api.get("/api/waitlist").json() if w["nome"] == nome)


# ------------------------------------------------------------------ days and hours written in words
def ler(texto: str) -> dict[int, list[int]]:
    return {k: sorted(v) for k, v in (agenda.ler_preferencia(texto) or {}).items()}


NOITE = list(range(18, 23))


def test_o_verbo_ter_nao_e_terca(api):
    assert ler("à noite, para não ter que sair mais cedo do trabalho") == {d: NOITE for d in range(7)}
    assert ler("Gostaria de ter sessões às quintas à noite") == {3: NOITE}
    assert ler("vou ter disponibilidade de manhã") == {d: list(range(6, 12)) for d in range(7)}
    assert ler("para ter a quinta livre, de manhã") == {3: list(range(6, 12))}      # "to have Thursday", not Tuesday to Thursday
    assert ler("tenho o dom de acordar cedo") == {}
    # the short "ter" and "dom" still read as days in a list or a stretch
    todas = list(range(6, 23))
    assert ler("ter e qui") == ler("qui, ter") == ler("ter. e qui.") == {1: todas, 3: todas}
    assert ler("ter-qui") == ler("ter a qui") == {1: todas, 2: todas, 3: todas}
    assert ler("seg, ter, qua à noite") == {0: NOITE, 1: NOITE, 2: NOITE}
    assert ler("sábado e dom") == ler("sáb/dom") == {5: todas, 6: todas}
    assert ler("terça ou quinta, à noite") == {1: NOITE, 3: NOITE}


def test_faixa_com_o_periodo_depois_e_da_noite(api):
    assert ler("quintas, das 8 às 10 da noite") == {3: [20, 21]}
    assert ler("das 7 às 9 da noite") == ler("entre 7 e 9 da noite") == {d: [19, 20] for d in range(7)}
    assert ler("das 8h às 10h da noite") == {d: [20, 21] for d in range(7)}
    assert ler("das 8 às 12 da noite") == {d: [20, 21, 22] for d in range(7)}
    assert ler("das 2 às 5 da tarde") == {d: [14, 15, 16] for d in range(7)} and ler("à tarde, das 2 às 5") == ler("à tarde")
    noite = ler("noite, entre 7 e 9")
    assert all(8 not in hs and 7 not in hs for hs in noite.values())                  # never the morning
    assert ler("das 8 às 10 da manhã") == ler("das 8 às 10") == {d: [8, 9] for d in range(7)}
    assert ler("de segunda a sexta, das 18h às 21h") == {d: [18, 19, 20] for d in range(5)}


def test_o_cadastro_da_espera_leva_os_dias_e_horas_certos(api):
    interesse(nome="Iara Ter", telefone="11911112222", tipo="novo", frequencia="semanal",
              preferencia="à noite, para não ter que sair mais cedo do trabalho")
    interesse(nome="Otto Noite", telefone="11911113333", tipo="novo", frequencia="semanal", preferencia="quintas, das 8 às 10 da noite")
    iara = api.post(f"/api/waitlist/{da_espera(api, 'Iara Ter')['id']}/cadastrar", json={}).json()["patient_id"]
    otto = api.post(f"/api/waitlist/{da_espera(api, 'Otto Noite')['id']}/cadastrar", json={}).json()["patient_id"]
    assert api.get(f"/api/patients/{iara}").json()["disponibilidade"] == {str(d): NOITE for d in range(7)}
    assert api.get(f"/api/patients/{otto}").json()["disponibilidade"] == {"3": [20, 21]}


# ------------------------------------------------------------------ a plan deleted while the person waited
def test_convenio_apagado_nao_trava_a_lista_de_espera(api):
    cid = api.post("/api/convenios", json={"nome": "Unimed Final"}).json()["id"]
    dados = {"tipo": "convenio", "convenio": "Unimed Final", "carteirinha": "123456"}
    r = api.post("/api/waitlist", json={"nome": "Carla Espera", "telefone": "11987650001", "dados": {**dados, "convenio_id": 99999}})
    assert r.status_code == 422 and r.json()["detail"] == "Esse convênio não está cadastrado."   # only a plan that exists
    assert api.post("/api/waitlist", json={"nome": "Carla Espera", "telefone": "11987650001", "dados": {**dados, "convenio_id": cid}}).status_code == 200
    assert api.post("/api/waitlist", json={"nome": "Davi Espera", "telefone": "11987650002", "dados": {**dados, "convenio_id": cid}}).status_code == 200
    assert api.delete(f"/api/convenios/{cid}").status_code == 200                      # nobody in care has it yet
    r = api.post(f"/api/waitlist/{da_espera(api, 'Carla Espera')['id']}/cadastrar", json={})
    assert r.status_code == 200, r.text
    p = api.get(f"/api/patients/{r.json()['patient_id']}").json()
    assert p["tipo"] == "convenio" and p["convenio_id"] is None and p["carteirinha"] == "123456"
    # the plan registered again (another id): found by its name
    novo = api.post("/api/convenios", json={"nome": "Unimed Final"}).json()["id"]
    r = api.post(f"/api/waitlist/{da_espera(api, 'Davi Espera')['id']}/agendar", json={"inicio": "2026-10-14T10:00"})
    assert r.status_code == 200, r.text
    assert api.get(f"/api/patients/{r.json()['patient_id']}").json()["convenio_id"] == novo


# ------------------------------------------------------------------ "Já sou paciente" from someone with no record
def test_pedido_ja_sou_paciente_sem_cadastro_vira_pessoa_nova(api):
    livre = TestClient(main.app).get(f"/api/c/{SLUG['a']}/livres?tipo=paciente&frequencia=extra").json()["livres"][0]
    interesse(nome="Bruna Engano", telefone="11955554444", tipo="paciente", frequencia="extra", horario=livre)
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Bruna Engano")
    assert p["tipo"] == "recorrente" and p["patient_id"] is None and p["candidatos"] == []
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={"inicio": livre})
    assert r.status_code == 409 and "pessoa nova" in r.json()["detail"]
    antes = len(api.get("/api/patients").json())
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={"inicio": livre, "novo": True, "repetir": 1})
    assert r.status_code == 200, r.text
    assert r.json()["novo"] is True and len(r.json()["ids"]) == 1 and len(api.get("/api/patients").json()) == antes + 1
    bruna = api.get(f"/api/patients/{r.json()['patient_id']}").json()
    assert bruna["nome"] == "Bruna Engano" and bruna["telefone"] == "11955554444"
    assert [s["inicio"] for s in bruna["sessoes"]] == [livre]
    assert all(x["nome"] != "Bruna Engano" for x in api.get("/api/waitlist").json())
    assert not any(a["titulo"].startswith("Bruna Engano pediu") for a in api.get("/api/alerts").json())

    # from the waiting list too, with the time chosen there
    interesse(nome="Caio Engano", telefone="11955553333", tipo="paciente", frequencia="extra")
    w = da_espera(api, "Caio Engano")
    assert api.post(f"/api/waitlist/{w['id']}/agendar", json={"inicio": "2026-10-15T15:00"}).status_code == 409
    r = api.post(f"/api/waitlist/{w['id']}/agendar", json={"inicio": "2026-10-15T15:00", "novo": True})
    assert r.status_code == 200 and r.json()["novo"] is True
    assert api.get(f"/api/patients/{r.json()['patient_id']}").json()["nome"] == "Caio Engano"

    # a number that is on one record: never a second record for someone in care, "novo" or not
    interesse(nome="Bruna", telefone="11955554444", tipo="paciente", frequencia="extra", horario="2026-10-16T09:00")
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Bruna")
    assert p["patient_id"] == bruna["id"]
    antes = len(api.get("/api/patients").json())
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={"novo": True})
    assert r.status_code == 200 and r.json()["patient_id"] == bruna["id"] and r.json()["novo"] is False
    assert len(api.get("/api/patients").json()) == antes


# ------------------------------------------------------------------ AI: "Já paguei" with the price on the screen
def _logado(email: str) -> TestClient:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Outra Pessoa", "email": email, "senha": "senha-forte-1"})
    assert r.status_code == 200, r.text
    return c


def test_ja_paguei_so_com_um_preco_que_a_tela_mostrou(monkeypatch):
    monkeypatch.delenv("NAVID_DOLAR", raising=False)
    monkeypatch.delenv("NAVID_IA_MARGEM", raising=False)
    custo = [0.10]   # US$ per request: R$ 0,90 with the exchange rate and the margin
    monkeypatch.setattr(central, "custo_medio_ia", lambda recurso, dia=None: {"custo": custo[0], "amostras": 0, "padrao": True})
    c = _logado("final-precos@exemplo.com.br")
    slug = c.get("/api/ia/cotas").json()["slug"]
    tela = c.get("/api/ia/cotas").json()["recursos"]["artigo"]["pacotes"][1]
    assert tela == {"qtd": 10, "preco": 9.0}
    # half the price (or a bit more) was never on any screen: refused, as any other value
    r = c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": 4.51})
    assert r.status_code == 409 and "R$ 9,00" in r.json()["detail"]
    assert c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": 18.0}).status_code == 409
    # the price went up while the screen was open: the one it showed is taken, with the note for the team
    custo[0] = 0.20
    assert central.preco_ia("artigo") == 1.7
    r = c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": 9.0})
    assert r.status_code == 200, r.text
    compra = next(x for x in c.get("/api/ia/compras").json()["compras"] if x["recurso"] == "artigo")
    assert compra["valor"] == 9.0
    assert compra["observacao"] == "Pago pelo preço que a tela mostrou em 05/10. Na hora do aviso, o pacote custava R$ 17,00."

    # a price only another consultório's screen showed doesn't count here
    custo[0] = 0.30   # R$ 2,50 per request
    outro = _logado("final-precos-outro@exemplo.com.br")
    assert outro.get("/api/ia/cotas").json()["recursos"]["site"]["pacotes"][1]["preco"] == 25.0
    custo[0] = 0.20
    assert c.post("/api/ia/compras", json={"recurso": "site", "qtd": 10, "valor": 25.0}).status_code == 409
    # nor one this screen showed days ago; yesterday's (a price that changed at midnight) does
    monkeypatch.setenv("DIVA_NOW", "2026-10-02T10:00")
    custo[0] = 0.30
    central.cota(slug, "sessao")
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    custo[0] = 0.20
    assert c.post("/api/ia/compras", json={"recurso": "sessao", "qtd": 10, "valor": 25.0}).status_code == 409
    monkeypatch.setenv("DIVA_NOW", "2026-10-04T23:55")
    custo[0] = 0.30
    central.cota(slug, "sessao")
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    custo[0] = 0.20
    r = c.post("/api/ia/compras", json={"recurso": "sessao", "qtd": 10, "valor": 25.0})
    assert r.status_code == 200, r.text
    assert next(x for x in r.json()["compras"] if x["recurso"] == "sessao")["observacao"].startswith("Pago pelo preço que a tela mostrou em 04/10.")
    # today's price needs no note
    r = c.post("/api/ia/compras", json={"recurso": "site", "qtd": 5, "valor": 8.5})
    assert r.status_code == 200 and next(x for x in r.json()["compras"] if x["recurso"] == "site")["observacao"] == ""


# ------------------------------------------------------------------ AI: a change of the month's free requests
@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")

    def enviar(**kw):
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps({"ok": True}))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=8, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)


def _novo(email: str, comprados: int = 0) -> str:
    slug = _logado(email).get("/api/ia/cotas").json()["slug"]
    if comprados:
        central._w("INSERT INTO ia_compras (slug, recurso, qtd, valor, status, informado_em, resolvido_em) VALUES (?, 'site', ?, 1, 'confirmado', ?, ?)",
                   slug, comprados, "2026-10-01T09:00", "2026-10-01T09:00")
    return slug


def _pedir(slug: str, n: int) -> None:
    for _ in range(n):
        assert ia.gerar_json(slug, "site", "sistema", [{"type": "text", "text": "oi"}], {"type": "object"}) == {"ok": True}


def _conta(slug: str) -> tuple:
    c = central.conta_ia(slug, "site")
    return c["gratis"], c["usados"], c["restantes_gratis"], c["creditos"]


def test_subir_o_gratis_no_meio_do_mes_nao_mexe_nos_comprados(claude, monkeypatch):
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = _novo("final-gratis-sobe@exemplo.com.br", comprados=30)
    _pedir(slug, 15)                                   # 10 free and 5 bought
    assert _conta(slug) == (10, 15, 0, 25)
    monkeypatch.setenv("NAVID_IA_SITE_MES", "20")      # this month already spent bought ones: they stay spent, the 20 come next month
    assert _conta(slug) == (10, 15, 0, 25)
    monkeypatch.setenv("DIVA_NOW", "2026-10-31T22:00")
    assert _conta(slug)[3] == 25
    monkeypatch.setenv("DIVA_NOW", "2026-11-02T10:00")  # the turn of the month, no request: nothing moves
    assert _conta(slug) == (20, 0, 20, 25)
    # with no bought one spent yet this month, a higher count holds at once (and stays for the month)
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    outro = _novo("final-gratis-sobe-cedo@exemplo.com.br", comprados=10)
    _pedir(outro, 5)
    monkeypatch.setenv("NAVID_IA_SITE_MES", "20")
    assert _conta(outro) == (20, 5, 15, 10)
    _pedir(outro, 16)                                  # 20 free and 1 bought
    assert _conta(outro) == (20, 21, 0, 9)
    monkeypatch.setenv("DIVA_NOW", "2026-11-02T10:00")
    assert _conta(outro)[3] == 9


def test_baixar_o_gratis_no_meio_do_mes_nao_gasta_os_comprados(claude, monkeypatch):
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = _novo("final-gratis-desce@exemplo.com.br", comprados=25)
    _pedir(slug, 8)
    assert _conta(slug) == (10, 8, 2, 25)
    monkeypatch.setenv("NAVID_IA_SITE_MES", "5")       # the 8 already made stay free; no free one is left
    assert _conta(slug) == (5, 8, 0, 25)
    monkeypatch.setenv("DIVA_NOW", "2026-11-02T10:00")
    assert _conta(slug) == (5, 0, 5, 25)
    # a request after the change is a bought one, then and after the month is over
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    _pedir(slug, 1)
    assert _conta(slug) == (5, 9, 0, 24)
    assert dict(central._q("SELECT periodo, gratis FROM ia_gratis WHERE slug = ? AND recurso = 'site'", slug)) == {"2026-10": 8}
    monkeypatch.setenv("DIVA_NOW", "2026-11-02T10:00")
    assert _conta(slug)[3] == 24
    # with nothing bought, the lower count still closes the month's free requests at once
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    sem = _novo("final-gratis-desce-sem@exemplo.com.br")
    _pedir(sem, 3)
    monkeypatch.setenv("NAVID_IA_SITE_MES", "3")
    with pytest.raises(ia.SemCota):
        _pedir(sem, 1)
