"""The smart agenda: personal events that hold the time, the money's dates on the days, the site's free times in real
time (fixed times for whoever wants one, a request holding its slot for 72 hours everywhere), requests from patients
recognized by the phone, and the suggestions without AI: the best times with their reasons, moving a patient (or two)
to fit someone who needs a fixed time, renewing and moving a series. The clock is Monday, 2026-10-05, 13:00."""
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app import agenda, auth, central, db, main, tributos
from app.db import iso

from . import exemplo

SLUG: dict[str, str] = {}


def consultorio(k: str = "a"):
    return db.usar(central.caminho(SLUG[k]))


def limpar() -> None:
    """The clean consultório back to no patients, sessions, events or requests (its hours stay)."""
    with consultorio():
        with db.tx() as c:
            for t in ("charges", "appointments", "blocks", "eventos", "waitlist", "alerts", "outbox", "patients"):
                c.execute(f"DELETE FROM {t}")
            for t in ("despesas", "custos", "lancamentos", "convenios"):
                c.execute(f"DELETE FROM {t}")
            c.execute("DELETE FROM meta WHERE chave LIKE 'agenda:%'")
            c.execute("UPDATE profile SET agenda_pref = '{}', mostrar_horarios = 1, aceitando = 1, duracao = 50, antecedencia_agendamento = 24, "
                      "horarios = ? WHERE id = 1", ('{"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": ["12:00", "13:00"]}',))
    agenda._cache.clear()
    auth._tentativas.clear()


def paciente(api, nome: str, telefone: str = "11987654321", frequencia: str = "semanal", disp: dict | None = None, desde: str = "2026-08-01") -> int:
    body = {"nome": nome, "telefone": telefone, "demanda": "Ansiedade", "frequencia": frequencia}
    if disp is not None:
        body["disponibilidade"] = disp
    r = api.post("/api/patients", json=body)
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE patients SET desde = ? WHERE id = ?", (desde, pid))
    return pid


def sessoes(pid: int, primeira: str, n: int, passo: int = 7, valor: float = 160) -> list[int]:
    """A series straight into the file: the ones already past are done (and paid), the rest booked, each with its charge."""
    agora = datetime(2026, 10, 5, 13, 0)
    ids = []
    with consultorio():
        with db.tx() as c:
            for k in range(n):
                t = datetime.fromisoformat(primeira) + timedelta(days=passo * k)
                st = "realizada" if t < agora else "agendada"
                aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, ?)", (pid, iso(t), st)).lastrowid
                c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, pago_em) VALUES (?, ?, ?, ?, ?, ?)",
                          (pid, aid, f"Sessão de {t.strftime('%d/%m')}", valor, t.date().isoformat(), iso(t) if st == "realizada" else None))
                ids.append(aid)
    return ids


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Nunes", "crp": "06/111222", "email": "agenda@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        c.put("/api/profile", json={"mostrar_horarios": True, "aceitando": True, "telefone": "11987654321"})
        limpar()
        yield c


@pytest.fixture(scope="module")
def ex():
    """A second consultório with the invented patients (tests/exemplo.py), for the suggestions on a lived-in agenda."""
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Rafa Lemos", "crp": "06/333444", "email": "agenda-exemplo@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["ex"] = r.json()["slug"]
        with consultorio("ex"):
            exemplo.preencher()
            with db.tx() as cx:
                cx.execute("UPDATE profile SET nome = 'Rafa Lemos', email = 'agenda-exemplo@exemplo.com.br' WHERE id = 1")
        agenda._cache.clear()
        yield c


# ------------------------------------------------------------------ holidays
def test_feriados_nacionais_com_os_moveis_pela_pascoa():
    assert agenda._pascoa(2026) == date(2026, 4, 5) and agenda._pascoa(2027) == date(2027, 3, 28) and agenda._pascoa(2024) == date(2024, 3, 31)
    assert agenda.feriado(date(2026, 2, 16)) == "Carnaval" and agenda.feriado(date(2026, 2, 17)) == "Carnaval"
    assert agenda.feriado(date(2026, 4, 3)) == "Sexta-feira Santa" and agenda.feriado(date(2026, 6, 4)) == "Corpus Christi"
    assert agenda.feriado(date(2026, 10, 12)) == "Nossa Senhora Aparecida" and agenda.feriado(date(2026, 11, 20)) == "Dia da Consciência Negra"
    assert agenda.feriado(date(2026, 10, 13)) is None
    assert [d.isoformat() for d, _ in agenda.feriados(date(2026, 10, 1), date(2026, 11, 30))] == ["2026-10-12", "2026-11-02", "2026-11-15", "2026-11-20"]


# ------------------------------------------------------------------ events
def test_eventos_com_repeticao_tiram_horarios_de_todas_as_listas(api):
    limpar()
    r = api.post("/api/eventos", json={"titulo": "Pilates", "tipo": "pessoal", "inicio": "2026-10-06T18:00", "fim": "2026-10-06T19:00",
                                       "repete": "semanal", "repete_ate": "2026-11-30", "local": "Academia"})
    assert r.status_code == 200, r.text
    eid = r.json()["id"]
    ocs = api.get("/api/eventos?de=2026-10-05&ate=2026-10-25").json()
    assert [o["inicio"] for o in ocs] == ["2026-10-06T18:00", "2026-10-13T18:00", "2026-10-20T18:00"]  # repeats expanded, not stored
    assert all(o["bloqueia"] and o["local"] == "Academia" for o in ocs)
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM eventos") == 1
    # a reminder doesn't hold the time
    assert api.post("/api/eventos", json={"titulo": "Ligar para o contador", "tipo": "lembrete", "inicio": "2026-10-07T10:00"}).status_code == 200
    # two whole days at a congress
    assert api.post("/api/eventos", json={"titulo": "Congresso", "tipo": "consultorio", "dia_todo": True, "inicio": "2026-10-15", "fim": "2026-10-16"}).status_code == 200
    livres = api.get("/api/livres?dias=14").json()["livres"]
    assert "2026-10-06T18:00" not in livres and "2026-10-13T18:00" not in livres and "2026-10-06T17:00" in livres
    assert "2026-10-07T10:00" in livres                                         # the reminder
    assert not [h for h in livres if h[:10] in ("2026-10-15", "2026-10-16")]    # the congress
    publico = TestClient(main.app).get(f"/api/c/{SLUG['a']}/livres").json()
    assert "2026-10-13T18:00" not in publico["livres"] and "2026-10-13T17:00" in publico["livres"]
    assert set(publico["sugeridos"]) <= set(publico["livres"]) and publico["sugeridos"]
    # booking over it: the psychologist is warned and may book anyway
    pid = paciente(api, "Bruno Teles")
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-13T18:00"})
    assert r.status_code == 409 and "Pilates" in r.json()["detail"] and "mesmo assim" in r.json()["detail"]
    assert api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-13T18:00", "forcar": True}).status_code == 200
    # one day of the series out; the rest stays
    assert api.delete(f"/api/eventos/{eid}?dia=2026-10-20").status_code == 200
    assert [o["inicio"] for o in api.get("/api/eventos?de=2026-10-19&ate=2026-10-28").json() if o["titulo"] == "Pilates"] == ["2026-10-27T18:00"]
    assert "2026-10-20T18:00" in api.get("/api/livres?dias=21").json()["livres"]
    # the sessions already under an event come back with it, so the screen warns
    r = api.post("/api/eventos", json={"titulo": "Dentista", "inicio": "2026-10-13T17:30", "fim": "2026-10-13T18:30"}).json()
    assert [s["nome"] for s in r["sessoes"]] == ["Bruno Teles"]
    assert api.post("/api/eventos", json={"titulo": "", "inicio": "2026-10-13T17:30"}).status_code == 422
    assert api.post("/api/eventos", json={"titulo": "X", "inicio": "2026-10-13T17:30", "fim": "2026-10-13T17:00"}).status_code == 422
    assert api.post("/api/eventos", json={"titulo": "X", "tipo": "festa", "inicio": "2026-10-13T17:30"}).status_code == 422
    # monthly on the 31st skips the shorter months
    m = api.post("/api/eventos", json={"titulo": "Fechar o mês", "tipo": "lembrete", "inicio": "2026-10-31T09:00", "repete": "mensal"}).json()["id"]
    datas = [o["data"] for o in api.get("/api/eventos?de=2026-10-01&ate=2027-01-31").json() if o["id"] == m]
    assert datas == ["2026-10-31", "2026-12-31", "2027-01-31"]


# ------------------------------------------------------------------ the money's dates
def test_marcos_financeiros_no_dia(api, monkeypatch):
    limpar()
    with consultorio():
        with db.tx() as c:
            c.execute("INSERT INTO despesas (descricao, categoria, valor, data, criado_em) VALUES ('Aluguel', 'aluguel', 1800, '2026-10-10', '2026-10-01T09:00')")
            c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, criado_em) VALUES ('Luz', 'energia', 120, '2026-10-08', '2026-10-02', '2026-10-01T09:00')")
            c.execute("INSERT INTO custos (descricao, categoria, tipo, valor, dia, inicio, criado_em) VALUES ('Contador', 'contador', 'mensal', 300, 15, '2026-11', '2026-10-01T09:00')")
            c.execute("INSERT INTO lancamentos (tipo, origem, descricao, valor, data, criado_em) VALUES ('entrada', 'externo', 'Palestra na escola', 900, '2026-10-20', '2026-10-01T09:00')")
            c.execute("INSERT INTO lancamentos (tipo, origem, descricao, valor, data, pago_em, criado_em) VALUES ('entrada', 'externo', 'Já recebido', 50, '2026-10-21', '2026-10-21', '2026-10-01T09:00')")
            cv = c.execute("INSERT INTO convenios (nome, valor_sessao, prazo_dias, criado_em) VALUES ('Unimed', 100, 30, '2026-10-01T09:00')").lastrowid
    # the plan's sessions booked the real way: each charge falls due 30 days after its session
    pid = paciente(api, "Paula Convênio", "11987650001")
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE patients SET tipo = 'convenio', convenio_id = ? WHERE id = ?", (cv, pid))
    for d in ("2026-10-06T10:00", "2026-10-13T10:00", "2026-10-20T10:00"):
        assert api.post("/api/appointments", json={"patient_id": pid, "inicio": d}).status_code == 200
    with consultorio():
        with db.tx() as c:  # a missed session: the plan doesn't pay it (financeiro: "Faltas e desmarcadas")
            c.execute("UPDATE appointments SET status = 'faltou' WHERE patient_id = ? AND inicio = '2026-10-20T10:00'", (pid,))
    monkeypatch.setattr(tributos, "vencimentos", lambda de, ate: [{"data": date(2026, 10, 30), "titulo": "DARF do carnê-leão", "detalhe": "Código 0190",
                                                                   "valor": 412.5, "tipo": "darf", "link": "/financeiro?aba=tributos"}], raising=False)
    ms = api.get("/api/agenda/marcos?de=2026-10-05&ate=2026-11-20").json()
    por = {m["titulo"]: m for m in ms}
    assert por["Vence: Aluguel"]["data"] == "2026-10-10" and por["Vence: Aluguel"]["valor"] == 1800
    assert "Vence: Luz" not in por                                           # already paid
    assert por["Vence: Contador"]["data"] == "2026-11-15" and "prevista" in por["Vence: Contador"]["detalhe"]  # from the rule, not yet generated
    assert por["Entra: Palestra na escola"]["tipo"] == "entrada" and "Entra: Já recebido" not in por
    plano = [m for m in ms if m["titulo"] == "Convênio Unimed: 1 sessão"]                 # 30 days after each session, counted once
    assert [(m["data"], m["valor"], m["link"]) for m in plano] == [("2026-11-05", 100, "/financeiro?aba=cobranca"), ("2026-11-12", 100, "/financeiro?aba=cobranca")]
    assert por["DARF do carnê-leão"]["tipo"] == "imposto" and por["DARF do carnê-leão"]["data"] == "2026-10-30"
    assert por["Feriado: Nossa Senhora Aparecida"]["data"] == "2026-10-12"
    assert [m["data"] for m in ms] == sorted(m["data"] for m in ms)
    # the taxes part failing never takes the agenda down
    monkeypatch.setattr(tributos, "vencimentos", lambda de, ate: 1 / 0, raising=False)
    assert any(m["titulo"] == "Vence: Aluguel" for m in api.get("/api/agenda/marcos?de=2026-10-05&ate=2026-10-31").json())
    semana = api.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-11").json()
    assert {"sessoes", "bloqueios", "eventos", "marcos", "reservas", "resumo"} <= set(semana) and any(m["titulo"] == "Vence: Aluguel" for m in semana["marcos"])


# ------------------------------------------------------------------ the site in real time
def test_livres_do_site_para_horario_fixo_e_reserva_em_todas_as_listas(api, monkeypatch):
    limpar()
    pid = paciente(api, "Rita Faria")
    sessoes(pid, "2026-10-20T15:00", 1)                     # one Tuesday 15h, two weeks ahead
    anon = TestClient(main.app)
    simples = anon.get(f"/api/c/{SLUG['a']}/livres").json()["livres"]
    fixo = anon.get(f"/api/c/{SLUG['a']}/livres?tipo=recorrente&frequencia=semanal").json()
    assert "2026-10-13T15:00" in simples and "2026-10-13T15:00" not in fixo["livres"] and "2026-10-06T15:00" not in fixo["livres"]
    assert fixo["frequencia"] == "semanal" and set(fixo["livres"]) < set(simples)
    assert "2026-10-12T09:00" not in simples                # a holiday stays out of the page
    quinz = anon.get(f"/api/c/{SLUG['a']}/livres?frequencia=quinzenal").json()["livres"]
    assert "2026-10-13T15:00" in quinz and "2026-10-06T15:00" not in quinz  # every 15 days from the 13th skips the 20th; from the 6th lands on it
    # someone asks for a fixed time that is not free every week
    url = f"/api/c/{SLUG['a']}/interesse"
    base = {"nome": "Lia Mota", "telefone": "(11) 97777-0000", "aceite": True, "tipo": "novo", "frequencia": "semanal"}
    r = anon.post(url, json={**base, "horario": "2026-10-13T15:00"})
    assert r.status_code == 409 and "próximas semanas" in r.json()["detail"]
    alvo = "2026-10-09T10:00"
    assert anon.post(url, json={**base, "horario": alvo}).status_code == 200
    w = next(x for x in api.get("/api/waitlist").json() if x["nome"] == "Lia Mota")
    assert (w["tipo"], w["frequencia"], w["horario"]) == ("novo", "semanal", alvo)
    # the held time leaves every list: the page, the psychologist's, the patient's (and a post's)
    assert alvo not in anon.get(f"/api/c/{SLUG['a']}/livres").json()["livres"]
    assert alvo not in api.get("/api/livres").json()["livres"] and alvo not in api.get("/api/livres?publico=1").json()["livres"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['a']}/convites/{token}", json={"email": "rita@teste.com", "senha": "senha-da-paciente"}).status_code == 200
    assert alvo not in pac.get("/api/livres?dias=21").json()["livres"] and "2026-10-09T11:00" in pac.get("/api/livres?dias=21").json()["livres"]
    rita = next(a for a in api.get(f"/api/patients/{pid}").json()["sessoes"])
    assert pac.patch(f"/api/appointments/{rita['id']}", json={"inicio": alvo}).status_code == 409
    # the psychologist is warned too, and may book over it
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": alvo})
    assert r.status_code == 409 and "Lia Mota" in r.json()["detail"]
    semana = api.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-11").json()
    assert [x["nome"] for x in semana["reservas"]] == ["Lia Mota"] and semana["resumo"]["pedidos"] == 1
    # 72 hours without an answer: the hold ends, the request stays
    monkeypatch.setenv("DIVA_NOW", "2026-10-08T12:59")
    assert alvo not in api.get("/api/livres").json()["livres"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-08T13:00")
    assert alvo in api.get("/api/livres").json()["livres"]     # 72 h after 13:00 of the 5th
    assert any(x["nome"] == "Lia Mota" and not x["reservado"] for x in api.get("/api/agenda/pedidos").json())
    # an answer from the psychologist holds it 72 hours more
    monkeypatch.setenv("DIVA_NOW", "2026-10-07T09:00")
    api.post(f"/api/waitlist/{w['id']}/contatado", json={})
    monkeypatch.setenv("DIVA_NOW", "2026-10-08T14:00")
    assert alvo not in api.get("/api/livres").json()["livres"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    pac.close()
    auth._tentativas.clear()


def test_reserva_do_pedido_acaba_no_horario_pedido(api, monkeypatch):
    """A hold never outlasts the time asked for: a time two days ahead is held until it starts, not for 72 hours, and an
    answer from the psychologist doesn't push it past it either. The week says the same end as the requests."""
    limpar()
    anon = TestClient(main.app)
    url = f"/api/c/{SLUG['a']}/interesse"
    perto, longe = "2026-10-07T10:00", "2026-10-09T10:00"   # 45 h and 93 h after Monday 13:00
    for nome, fone, h in (("Lia Mota", "(11) 97777-0000", perto), ("Davi Rocha", "(11) 96666-0000", longe)):
        r = anon.post(url, json={"nome": nome, "telefone": fone, "aceite": True, "tipo": "novo", "frequencia": "unica", "horario": h})
        assert r.status_code == 200, r.text
    ps = {p["nome"]: p for p in api.get("/api/agenda/pedidos").json()}
    assert (ps["Lia Mota"]["reserva_ate"], ps["Lia Mota"]["reservado"]) == (perto, True)
    assert (ps["Davi Rocha"]["reserva_ate"], ps["Davi Rocha"]["reservado"]) == ("2026-10-08T13:00", True)
    semana = api.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-11").json()
    assert {r["nome"]: r["reserva_ate"] for r in semana["reservas"]} == {"Lia Mota": perto, "Davi Rocha": "2026-10-08T13:00"}
    # answered on Wednesday morning: 72 hours more would end on Saturday, after Friday's time
    monkeypatch.setenv("DIVA_NOW", "2026-10-07T09:00")
    assert api.post(f"/api/waitlist/{ps['Davi Rocha']['id']}/contatado", json={}).status_code == 200
    davi = next(p for p in api.get("/api/agenda/pedidos").json() if p["nome"] == "Davi Rocha")
    assert (davi["reserva_ate"], davi["reservado"]) == (longe, True)
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    anon.close()
    auth._tentativas.clear()


def test_pedido_de_quem_ja_e_paciente_reconhecido_pelo_telefone(api):
    limpar()
    marina = paciente(api, "Marina Lopes", "11987612093")
    sessoes(marina, "2026-09-03T09:00", 14)                 # Thursdays 9h, until December
    anon = TestClient(main.app)
    url = f"/api/c/{SLUG['a']}/interesse"
    extra = anon.post(url, json={"nome": "Marina", "telefone": "+55 (11) 98761-2093", "aceite": True, "tipo": "paciente", "frequencia": "extra",
                                 "horario": "2026-10-07T10:00"})
    estranho = anon.post(url, json={"nome": "Carlos", "telefone": "(21) 99999-1111", "aceite": True, "tipo": "paciente", "frequencia": "extra"})
    assert extra.json() == estranho.json() == {"ok": True}  # the answer never says whether the number is on record
    ps = {p["nome"]: p for p in api.get("/api/agenda/pedidos").json()}
    assert ps["Marina"]["patient_id"] == marina and ps["Marina"]["paciente_nome"] == "Marina Lopes" and ps["Marina"]["pedido"] == "Sessão extra"
    assert ps["Carlos"]["patient_id"] is None and ps["Carlos"]["tipo"] == "recorrente"
    assert ps["Marina"]["reservado"] and ps["Marina"]["livre"]
    alerta = next(a for a in api.get("/api/alerts").json() if a["titulo"].startswith("Marina pediu uma sessão extra"))
    assert alerta["link"] == "/agenda?aba=pedidos" and alerta["patient_id"] == marina
    antes = len(api.get("/api/patients").json())
    r = api.post(f"/api/agenda/pedidos/{ps['Marina']['id']}/confirmar", json={})
    assert r.status_code == 200, r.text
    assert r.json()["patient_id"] == marina and len(api.get("/api/patients").json()) == antes       # no new patient
    assert any(s["inicio"] == "2026-10-07T10:00" for s in api.get(f"/api/patients/{marina}").json()["sessoes"])
    assert all(x["nome"] != "Marina" for x in api.get("/api/waitlist").json())
    # someone who says they are a patient but whose number is on no record: the psychologist says who it is
    assert api.post(f"/api/agenda/pedidos/{ps['Carlos']['id']}/confirmar", json={"inicio": "2026-10-09T15:00"}).status_code == 409
    carlos = paciente(api, "Carlos Dias", "21999991112")
    r = api.post(f"/api/agenda/pedidos/{ps['Carlos']['id']}/confirmar", json={"inicio": "2026-10-09T15:00", "patient_id": carlos})
    assert r.status_code == 200 and r.json()["patient_id"] == carlos
    # a new fixed time for a patient moves the series ahead
    assert anon.post(url, json={"nome": "Marina", "telefone": "11987612093", "aceite": True, "tipo": "paciente", "frequencia": "fixo",
                                "horario": "2026-10-14T16:00"}).status_code == 200
    w = next(p for p in api.get("/api/agenda/pedidos").json() if p["nome"] == "Marina")
    assert w["pedido"] == "Novo horário fixo" and w["frequencia"] == "semanal" and w["serie_livre"]
    r = api.post(f"/api/agenda/pedidos/{w['id']}/confirmar", json={})
    assert r.status_code == 200, r.text
    futuras = sorted(s["inicio"] for s in api.get(f"/api/patients/{marina}").json()["sessoes"] if s["status"] == "agendada")
    assert "2026-10-08T09:00" in futuras and "2026-10-14T16:00" in futuras and "2026-10-15T09:00" not in futuras and "2026-10-21T16:00" in futuras
    auth._tentativas.clear()


def test_confirmar_pedido_novo_cria_o_paciente_e_a_serie(api):
    limpar()
    anon = TestClient(main.app)
    r = anon.post(f"/api/c/{SLUG['a']}/interesse", json={"nome": "Helena Prado", "telefone": "11 98765-4321", "aceite": True, "tipo": "novo",
                                                           "frequencia": "quinzenal", "horario": "2026-10-08T15:00",
                                                           "preferencia": "Quinta à tarde"})
    assert r.status_code == 200, r.text
    p = api.get("/api/agenda/pedidos").json()[0]
    assert p["pedido"] == "A cada 15 dias" and p["alternativas"] and all(a["inicio"] != "2026-10-08T15:00" for a in p["alternativas"])
    assert all(datetime.fromisoformat(a["inicio"]).weekday() == 3 for a in p["alternativas"][:1])  # inside "quinta à tarde"
    of = api.post(f"/api/agenda/pedidos/{p['id']}/oferecer", json={}).json()
    assert of["texto_whatsapp"].startswith("Oi, Helena.") and len(of["opcoes"]) >= 1 and "—" not in of["texto_whatsapp"]
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={"repetir": 4}).json()
    novo = api.get(f"/api/patients/{r['patient_id']}").json()
    assert r["novo"] and novo["frequencia"] == "quinzenal" and novo["telefone"] == "11987654321"
    assert novo["disponibilidade"] == {"3": [12, 13, 14, 15, 16, 17]}             # read from "Quinta à tarde"
    assert sorted(s["inicio"] for s in novo["sessoes"]) == ["2026-10-08T15:00", "2026-10-22T15:00", "2026-11-05T15:00", "2026-11-19T15:00"]
    # refusing frees the time and gives back the text to tell the person
    anon.post(f"/api/c/{SLUG['a']}/interesse", json={"nome": "Iago Reis", "telefone": "11912345678", "aceite": True, "horario": "2026-10-09T09:00"})
    w = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Iago Reis")
    assert "2026-10-09T09:00" not in api.get("/api/livres").json()["livres"]
    rec = api.post(f"/api/agenda/pedidos/{w['id']}/recusar", json={}).json()
    assert rec["texto_whatsapp"].startswith("Oi, Iago.") and "2026-10-09T09:00" in api.get("/api/livres").json()["livres"]
    auth._tentativas.clear()


# ------------------------------------------------------------------ the best times
def test_melhores_horarios_em_ordem_com_motivos(api):
    limpar()
    a, b = paciente(api, "Ana Souza"), paciente(api, "Beto Lima")
    sessoes(a, "2026-10-07T14:00", 1)
    sessoes(b, "2026-10-07T16:00", 1)
    with consultorio():
        top = agenda.melhores_horarios(semanas=1)
    assert top[0]["inicio"] == "2026-10-07T15:00"
    assert top[0]["motivos"][0] == "Ocupa o intervalo vago entre as sessões das 14h e das 16h"
    assert [x["pontos"] for x in top] == sorted((x["pontos"] for x in top), reverse=True) and len(top) == 5
    assert all(x["inicio"] > "2026-10-05T13:00" for x in top)
    with consultorio():
        # inside the person's availability
        qui = agenda.melhores_horarios(semanas=1, preferencia={"3": [9, 10]}, nome="Lia")
        assert qui[0]["inicio"][:10] == "2026-10-08" and "Dentro da disponibilidade de Lia" in qui[0]["motivos"]
        # in words too
        assert agenda.ler_preferencia("Terça ou quinta, à noite") == {1: set(range(18, 23)), 3: set(range(18, 23))}
        assert agenda.ler_preferencia("depois das 19h") == {d: {19, 20, 21, 22} for d in range(7)}
        assert agenda.ler_preferencia("qualquer horário serve") is None
        # a hole left behind is told
        dezoito = agenda.melhores_horarios(semanas=1, preferencia={"2": [18]}, estrito=True)
        assert dezoito[0]["inicio"] == "2026-10-07T18:00" and "Deixa as 17h vazias entre duas sessões" in dezoito[0]["avisos"]
    # five hours without a pause
    c = paciente(api, "Caio Prates")
    for h in (14, 15, 16, 17):
        sessoes(c, f"2026-10-09T{h}:00", 1)
    with consultorio():
        sexta = agenda.melhores_horarios(semanas=1, preferencia={"4": [18]}, estrito=True)
        assert any(av.startswith("Ficam 4h50 seguidas sem pausa") for av in sexta[0]["avisos"])
    # the day's limit
    api.put("/api/agenda/preferencias", json={"max_dia": 2})
    with consultorio():
        assert not [x for x in agenda.melhores_horarios(semanas=1, n=20) if x["inicio"][:10] == "2026-10-07"]
    assert api.put("/api/agenda/preferencias", json={"max_dia": 40}).status_code == 422
    api.put("/api/agenda/preferencias", json={"max_dia": 8})
    # a fixed time: free at the next weeks; the patient's own time first
    sessoes(a, "2026-10-14T15:00", 1)
    with consultorio():
        fixos = agenda.melhores_horarios(semanas=1, recorrente=True, n=30)
        assert "2026-10-07T15:00" not in [x["inicio"] for x in fixos]               # Ana is there on the 14th
        assert all("Livre nas próximas 6 semanas" in x["motivos"] for x in fixos)
        assert len({(datetime.fromisoformat(x["inicio"]).weekday(), x["inicio"][11:]) for x in fixos}) == len(fixos)  # one per weekly time
    d = paciente(api, "Davi Rocha")
    sessoes(d, "2026-09-03T09:00", 5)       # Thursdays 9h, the last on 10-01
    r = api.get(f"/api/agenda/melhores?patient_id={d}&n=3").json()
    assert r["fixo"]["texto"] == "quintas às 9h" and r["fixo"]["proxima_livre"] == "2026-10-08T09:00"
    assert r["melhores"][0]["inicio"] == "2026-10-08T09:00" and r["melhores"][0]["motivos"][0] == "No horário de sempre de Davi (quintas às 9h)"


def test_conferir_antes_de_marcar_e_datas_puladas(api):
    limpar()
    p, q = paciente(api, "Paulo Reis"), paciente(api, "Quésia Melo")
    sessoes(q, "2026-10-20T10:00", 1)
    api.post("/api/blocks", json={"inicio": "2026-10-27T09:00", "fim": "2026-10-27T12:00", "motivo": "Supervisão"})
    api.post("/api/eventos", json={"titulo": "Exame", "inicio": "2026-11-03T10:00", "fim": "2026-11-03T11:00"})
    conf = api.post("/api/agenda/conferir", json={"patient_id": p, "inicio": "2026-10-13T10:00", "repetir": 5}).json()["datas"]
    assert [(d["inicio"][:10], d["tipo"], d["firme"]) for d in conf] == [
        ("2026-10-13", None, False), ("2026-10-20", "sessao", True), ("2026-10-27", "bloqueio", True), ("2026-11-03", "evento", False), ("2026-11-10", None, False)]
    assert conf[1]["motivo"] == "sessão com Quésia Melo às 10:00"
    r = api.post("/api/appointments", json={"patient_id": p, "inicio": "2026-10-13T10:00", "repetir": 5}).json()
    assert len(r["ids"]) == 2 and [x["inicio"][:10] for x in r["puladas"]] == ["2026-10-20", "2026-10-27", "2026-11-03"]
    limpar()
    p = paciente(api, "Paulo Reis")
    api.post("/api/eventos", json={"titulo": "Exame", "inicio": "2026-11-03T10:00", "fim": "2026-11-03T11:00"})
    r = api.post("/api/appointments", json={"patient_id": p, "inicio": "2026-10-26T10:00", "repetir": 3, "forcar": True, "pular_feriados": True}).json()
    assert [x["inicio"][:10] for x in r["puladas"]] == ["2026-11-02"] and len(r["ids"]) == 2  # Finados out, the event booked over
    log = api.get("/api/activity").json()[0]["texto"]
    assert "e mais 1 sessão, 1 data ficou de fora." in log
    r = api.post("/api/blocks", json={"inicio": "2026-10-26T08:00", "fim": "2026-10-26T12:00", "motivo": "Médico"}).json()
    assert [s["nome"] for s in r["sessoes"]] == ["Paulo Reis"]


# ------------------------------------------------------------------ moving patients to fit someone
def test_remanejamento_simples_e_em_cadeia(api):
    limpar()
    x = paciente(api, "Xavier Mendes", disp={"4": [9]})
    sessoes(x, "2026-08-06T10:00", 22)               # Thursdays 10h, from August to the end of December
    y = api.post("/api/waitlist", json={"nome": "Yara Campos", "telefone": "11912345670", "dados": {"disponibilidade": {"3": [10]}}}).json()[-1]
    # nobody new in the first month, nobody with a session in the next 2 days
    novo = paciente(api, "Nina Alves", disp={"3": [10, 11]}, desde="2026-09-20")
    sessoes(novo, "2026-09-24T11:00", 12)
    perto = paciente(api, "Pedro Tavares", disp={"3": [10]})
    sessoes(perto, "2026-08-04T11:00", 22)            # Tuesdays 11h: tomorrow
    with consultorio():
        m = agenda.Mapa(date(2026, 10, 5), date(2026, 12, 31))
        assert {p["nome"] for p in agenda.moviveis(m)} == {"Xavier Mendes"}
    r = api.get(f"/api/agenda/encaixe?waitlist_id={y['id']}").json()
    assert r["melhores"] == [] and r["disponibilidade"] == {"3": [10]}
    um = r["remanejamentos"][0]
    assert um["movimentos"] == 1 and um["titulo"] == "Mover Xavier das quintas às 10h para as sextas às 9h libera as quintas às 10h para Yara"
    passo = um["passos"][0]
    assert (passo["de_inicio"], passo["para_inicio"], passo["confirmar"]) == ("2026-10-15T10:00", "2026-10-16T09:00", False)
    assert "a partir de 16/10" in passo["texto_whatsapp"] and um["destino"]["inicio"] == "2026-10-15T10:00"
    sug = {s["chave"]: s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"]}
    assert f"remanejar:w{y['id']}" in sug and sug[f"remanejar:w{y['id']}"]["passos"][0]["patient_id"] == x
    # two moves: Xavier can only go to Zeca's time, and Zeca to a free one
    api.patch(f"/api/patients/{x}", json={"disponibilidade": {"2": [16]}})
    z = paciente(api, "Zeca Brito", disp={"4": [9]})
    sessoes(z, "2026-08-05T16:00", 22)               # Wednesdays 16h
    dois = api.get(f"/api/agenda/encaixe?waitlist_id={y['id']}").json()["remanejamentos"][0]
    assert dois["movimentos"] == 2
    assert [(p["nome"], p["de_inicio"], p["para_inicio"]) for p in dois["passos"]] == [
        ("Zeca Brito", "2026-10-14T16:00", "2026-10-16T09:00"), ("Xavier Mendes", "2026-10-15T10:00", "2026-10-14T16:00")]
    # the proposal is registered, then the first one says yes and moves
    chave = f"remanejar:w{y['id']}"
    assert api.post(f"/api/agenda/sugestoes/{chave}/proposta", json={"patient_id": z}).status_code == 200
    agenda._cache.clear()
    s = next(s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if s["chave"] == chave)
    assert s["passos"][0]["proposta_em"] == "2026-10-05T13:00"
    for p in dois["passos"]:
        assert api.post("/api/agenda/mover-serie", json={k: p[k] for k in ("patient_id", "de_inicio", "para_inicio", "a_partir")}).status_code == 200
    agenda._cache.clear()
    agora_livre = api.get(f"/api/agenda/encaixe?waitlist_id={y['id']}").json()
    assert agora_livre["melhores"][0]["inicio"] == "2026-10-15T10:00" and agora_livre["remanejamentos"] == []
    sug = {s["tipo"]: s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"]}
    assert sug["espera"]["titulo"] == "Oferecer quinta às 10h para Yara"


# ------------------------------------------------------------------ series
def test_renovar_serie_pula_feriado_e_conflito(api):
    limpar()
    p = paciente(api, "Renata Dias")
    sessoes(p, "2026-09-07T10:00", 8)                 # Mondays 10h, the last on 10-26
    outro = paciente(api, "Saulo Pires")
    sessoes(outro, "2026-11-16T10:00", 1)
    agenda._cache.clear()
    s = next(s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if s["tipo"] == "serie")
    assert s["titulo"].startswith("Renovar a série de Renata (mais 10 segundas às 10h)")
    assert {f["inicio"][:10] for f in s["fora"]} == {"2026-11-02", "2026-11-16"} and "02/11 (Finados) e 16/11 (sessão com Saulo Pires)" in s["texto"]
    r = api.post("/api/agenda/renovar", json={"patient_id": p, "n": 4}).json()
    assert [x["inicio"][:10] for x in r["fora"]] == ["2026-11-02", "2026-11-16"]
    novas = sorted(a["inicio"] for a in api.get(f"/api/patients/{p}").json()["sessoes"] if a["inicio"] > "2026-10-26T10:00")
    assert novas == ["2026-11-09T10:00", "2026-11-23T10:00"]
    cobr = api.get(f"/api/patients/{p}").json()["cobrancas"]
    assert {c["vencimento"] for c in cobr} >= {"2026-11-09", "2026-11-23"}
    assert api.post("/api/agenda/renovar", json={"patient_id": outro, "n": 4}).status_code in (200, 409)


def test_mover_serie_leva_as_cobrancas_e_avisa(api):
    limpar()
    p = paciente(api, "Tânia Leme")
    ids = sessoes(p, "2026-10-13T14:00", 4)            # Tuesdays 14h: 13, 20, 27 and 11-03
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE charges SET pago_em = '2026-10-01T10:00' WHERE appointment_id = ?", (ids[3],))  # paid ahead
    q = paciente(api, "Ulisses Prado")
    sessoes(q, "2026-10-28T16:00", 1)
    corpo = {"patient_id": p, "de_inicio": "2026-10-20T14:00", "para_inicio": "2026-10-21T16:00"}
    r = api.post("/api/agenda/mover-serie", json=corpo)
    assert r.status_code == 409 and "28/10" in r.json()["detail"]
    assert {a["inicio"] for a in api.get(f"/api/patients/{p}").json()["sessoes"]} == {"2026-10-13T14:00", "2026-10-20T14:00", "2026-10-27T14:00", "2026-11-03T14:00"}
    api.patch(f"/api/appointments/{next(a['id'] for a in api.get(f'/api/patients/{q}').json()['sessoes'])}", json={"status": "cancelada", "por": "psi"})
    r = api.post("/api/agenda/mover-serie", json=corpo).json()
    assert r["movidas"] == 3 and r["primeira"] == "2026-10-21T16:00"
    pac = api.get(f"/api/patients/{p}").json()
    assert sorted(a["inicio"] for a in pac["sessoes"]) == ["2026-10-13T14:00", "2026-10-21T16:00", "2026-10-28T16:00", "2026-11-04T16:00"]
    venc = {c["appointment_id"]: (c["vencimento"], c["descricao"]) for c in pac["cobrancas"]}
    assert venc[ids[1]] == ("2026-10-21", "Sessão de 21/10") and venc[ids[2]] == ("2026-10-28", "Sessão de 28/10")
    assert venc[ids[3]] == ("2026-11-03", "Sessão de 04/11")   # already paid: the due date stays, the description follows the session
    msg = pac["mensagens"][0]
    assert msg["assunto"] == "Novo horário das sessões" and "quartas às 16h" in msg["texto"] and "quarta, 21/10 às 16h" in msg["texto"]


# ------------------------------------------------------------------ the suggestions on a lived-in agenda
def test_sugestoes_principais_no_consultorio_de_exemplo(ex):
    sug = ex.get("/api/agenda/sugestoes").json()
    tipos = {s["tipo"] for s in sug["sugestoes"]}
    assert {"conflito", "serie", "semproxima", "espera"} <= tipos
    por_chave = {s["chave"]: s for s in sug["sugestoes"]}
    ana = next(s for s in sug["sugestoes"] if s["tipo"] == "semproxima" and s["paciente"]["nome"] == "Ana Clara Ribeiro")
    assert ana["titulo"] == "Ana está sem próxima sessão" and ana["acoes"] and ana["acoes"][0]["tipo"] == "marcar"
    feriado = [s for s in sug["sugestoes"] if s["tipo"] == "conflito" and "feriado" in s["titulo"]]
    assert feriado and all("Nossa Senhora Aparecida" in s["texto"] for s in feriado)
    # first the proposal to the patient, then the moves (the screen confirms each one), then the week
    assert [a["tipo"] for a in feriado[0]["acoes"][:2]] == ["whatsapp", "remarcar"] and feriado[0]["acoes"][-1]["link"].startswith("/agenda?semana=2026-10-12")
    assert feriado[0]["acoes"][0]["texto"].startswith("Oi, ") and "Você consegue" in feriado[0]["acoes"][0]["texto"]
    helena = next(s for s in sug["sugestoes"] if s["tipo"] in ("espera", "remanejar") and "Helena" in s["titulo"])
    assert "segundas" in helena["texto"] and "terças" in helena["texto"]
    assert [s["prioridade"] for s in sug["sugestoes"]] == sorted((s["prioridade"] for s in sug["sugestoes"]), reverse=True)
    assert sug["ocupacao"]["capacidade"] > 0 and 0 < sug["ocupacao"]["pct"] < 1 and sug["ocupacao"]["por_dia"]
    for s in sug["sugestoes"]:
        assert "—" not in s["titulo"] + s["texto"] and "–" not in s["titulo"] + s["texto"]
    # dismissed for 14 days
    alvo = ana["chave"]
    assert ex.post(f"/api/agenda/sugestoes/{alvo}/dispensar", json={}).status_code == 200
    assert alvo not in {s["chave"] for s in ex.get("/api/agenda/sugestoes").json()["sugestoes"]} and alvo in por_chave
    # the contracts for the day's list
    with consultorio("ex"):
        resumo = agenda.sugestoes_resumo()
        assert resumo and set(resumo[0]) == {"chave", "titulo", "texto", "link", "prioridade"} and resumo[0]["link"].startswith("/agenda?aba=sugestoes")
        pend = agenda.pedidos_pendentes()
        assert [p["nome"] for p in pend] == ["Bianca Reis"] and pend[0]["reservado"] and pend[0]["link"].startswith("/agenda?aba=pedidos")
    semana = ex.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-11").json()
    assert semana["resumo"]["sugestoes"] == len(ex.get("/api/agenda/sugestoes").json()["sugestoes"]) and len(semana["resumo"]["top"]) == 3
    assert [r["nome"] for r in semana["reservas"]] == ["Bianca Reis"]


def test_faltas_no_mesmo_horario_e_ocupacao_baixa(api):
    limpar()
    p = paciente(api, "Vera Lins")
    ids = sessoes(p, "2026-08-24T08:00", 12)           # Mondays 8h
    with consultorio():
        with db.tx() as c:
            for aid in ids[4:6]:
                c.execute("UPDATE appointments SET status = 'faltou' WHERE id = ?", (aid,))
            c.execute("UPDATE profile SET mostrar_horarios = 0 WHERE id = 1")
    agenda._cache.clear()
    sug = {s["tipo"]: s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"]}
    assert sug["faltas"]["titulo"] == "Vera faltou 2 das últimas 6 sessões" and "segundas às 8h" in sug["faltas"]["texto"]
    assert sug["faltas"]["acoes"][0]["tipo"] == "whatsapp"
    assert sug["ocupacao"]["titulo"] == "Mostrar seus horários livres no site"
    assert sug["ocupacao"]["acoes"][0] == {"tipo": "perfil", "rotulo": "Mostrar os horários na página", "campos": {"mostrar_horarios": True}}


# ------------------------------------------------------------------ QA: what a code review found
def _acesso(api, pid: int, email: str) -> TestClient:
    """The patient's own login (an invitation accepted)."""
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['a']}/convites/{token}", json={"email": email, "senha": "senha-da-paciente"}).status_code == 200
    return pac


def test_lista_de_espera_de_quem_ja_e_paciente_nao_cria_outro_cadastro(api):
    limpar()
    marcos = paciente(api, "Marcos Semanal", "11944443333")
    ids = sessoes(marcos, "2026-09-07T10:00", 12)             # Mondays 10h, until 11-23
    with consultorio():
        with db.tx() as c:  # today's 10h is over but nobody closed it in the room: still "agendada"
            c.execute("UPDATE appointments SET status = 'agendada' WHERE id = ?", (ids[4],))
    anon = TestClient(main.app)
    url = f"/api/c/{SLUG['a']}/interesse"
    assert anon.post(url, json={"nome": "Marcos", "telefone": "11 94444-3333", "aceite": True, "tipo": "paciente", "frequencia": "fixo",
                                "horario": "2026-10-09T15:00"}).status_code == 200
    w = next(x for x in api.get("/api/waitlist").json() if x["nome"] == "Marcos")
    assert (w["tipo"], w["patient_id"]) == ("recorrente", marcos)
    # it never becomes a new patient: neither "Começar sem horário" nor "Confirmar o horário" on Pacientes > Em espera
    assert api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).status_code == 409
    antes = len(api.get("/api/patients").json())
    r = api.post(f"/api/waitlist/{w['id']}/agendar", json={})
    assert r.status_code == 200, r.text
    assert r.json()["patient_id"] == marcos and r.json()["novo"] is False and len(api.get("/api/patients").json()) == antes
    futuras = sorted(s["inicio"] for s in api.get(f"/api/patients/{marcos}").json()["sessoes"] if s["status"] == "agendada")
    # the first one moved lands on the time asked for; today's (past, not closed) stays where it was
    assert futuras[:3] == ["2026-10-05T10:00", "2026-10-09T15:00", "2026-10-16T15:00"] and "2026-10-12T10:00" not in futuras
    assert r.json()["primeira"] == "2026-10-09T15:00" and [f["inicio"] for f in r.json()["feriados"]] == ["2026-11-20T15:00"]
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ?", marcos) == 12          # no charge in double
    # someone who says they are a patient with a number on no record: Pedidos de horário says who it is
    anon.post(url, json={"nome": "Nina", "telefone": "11900002222", "aceite": True, "tipo": "paciente", "frequencia": "fixo",
                         "preferencia": "terças à noite"})
    nina = next(x for x in api.get("/api/waitlist").json() if x["nome"] == "Nina")
    r = api.post(f"/api/waitlist/{nina['id']}/agendar", json={"inicio": "2026-10-13T18:00"})
    assert r.status_code == 409 and "Pedidos de horário" in r.json()["detail"]
    agenda._cache.clear()
    assert not [s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if (s.get("espera") or {}).get("id") == nina["id"]]
    auth._tentativas.clear()


def test_paciente_remarcando_nunca_le_o_que_ocupa_o_horario(api, monkeypatch):
    limpar()
    ana = paciente(api, "Ana Casal", "11987650010")
    bia = paciente(api, "Beatriz Segredo Souza", "11987650011")
    with consultorio():
        with db.tx() as c:
            aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-14T10:00', 90, 'agendada')", (ana,)).lastrowid
            c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-15T15:00', 50, 'agendada')", (bia,))
    api.post("/api/eventos", json={"titulo": "Consulta com psiquiatra (minha)", "inicio": "2026-10-16T15:00", "fim": "2026-10-16T16:00"})
    pac = _acesso(api, ana, "ana.casal@teste.com")
    livres = pac.get(f"/api/livres?dias=21&sessao={aid}").json()
    assert livres["duracao"] == 90 and "2026-10-15T14:00" not in livres["livres"] and "2026-10-15T13:00" in livres["livres"]
    assert "2026-10-16T14:00" not in livres["livres"] and "2026-10-15T19:00" not in livres["livres"]   # 19h + 90 min passes 20h
    for alvo in ("2026-10-15T14:00", "2026-10-16T14:00"):
        r = pac.patch(f"/api/appointments/{aid}", json={"inicio": alvo})
        assert r.status_code == 409 and r.json()["detail"] == "Esse horário não está mais livre. Escolha outro."
    # even past the free list, the conflict's reason (written for the psychologist) never reaches the patient
    monkeypatch.setattr(main.jornada, "remarcar_pelo_paciente", lambda a, inicio: None)
    r = pac.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-15T14:00"})
    assert r.status_code == 409 and "Beatriz" not in r.text and "psiquiatra" not in r.text
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-15T14:00"})
    assert r.status_code == 409 and "Beatriz" in r.json()["detail"]                       # the psychologist does see it
    pac.close()


def test_pedido_publico_nao_revela_se_o_telefone_e_de_paciente(api):
    limpar()
    q = paciente(api, "Quésia Quinzenal", "11955556666", frequencia="quinzenal")
    sessoes(q, "2026-09-02T16:00", 6, passo=14)
    with consultorio():
        with db.tx() as c:
            c.execute("INSERT INTO blocks (inicio, fim, motivo) VALUES ('2026-11-18T10:00', '2026-11-18T11:00', 'Médico')")
    anon = TestClient(main.app)
    sem = anon.get(f"/api/c/{SLUG['a']}/livres?frequencia=semanal").json()["livres"]
    quinz = anon.get(f"/api/c/{SLUG['a']}/livres?frequencia=quinzenal").json()["livres"]
    alvo = "2026-10-07T10:00"
    assert alvo in sem and alvo not in quinz                       # the 4th fortnight lands on the block
    url = f"/api/c/{SLUG['a']}/interesse"
    base = {"nome": "Alguém", "aceite": True, "tipo": "paciente", "frequencia": "fixo", "horario": alvo}
    dela = anon.post(url, json={**base, "telefone": "11955556666"})
    qualquer = anon.post(url, json={**base, "telefone": "11900001111", "horario": "2026-10-07T11:00"})
    assert dela.status_code == qualquer.status_code == 200 and dela.json() == qualquer.json() == {"ok": True}
    w = next(x for x in api.get("/api/waitlist").json() if x["telefone"] == "11955556666")
    assert w["patient_id"] == q and w["frequencia"] == "quinzenal"           # the psychologist still sees the real one
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["id"] == w["id"])
    assert p["serie_livre"] is False                                       # and that the fortnights don't all fit
    auth._tentativas.clear()


def test_preferencia_escrita_com_intervalos_de_dias_e_horas(api):
    ler = lambda t: {k: sorted(v) for k, v in (agenda.ler_preferencia(t) or {}).items()}  # noqa: E731
    noite = [18, 19, 20]
    assert ler("de segunda a sexta, das 18h às 21h") == {d: noite for d in range(5)}
    assert ler("terça a quinta de manhã") == {d: list(range(6, 12)) for d in (1, 2, 3)}
    assert ler("das 9h às 12h") == {d: [9, 10, 11] for d in range(7)}
    assert ler("seg-sex 18h-21h") == {d: noite for d in range(5)}
    assert ler("qualquer dia entre 14 e 17h") == {d: [14, 15, 16] for d in range(7)}
    assert ler("segundas e quartas às 19h") == {0: [19], 2: [19]}
    assert ler("Quinta à tarde") == {3: list(range(12, 18))} and ler("terça ou quinta, à noite") == {1: list(range(18, 23)), 3: list(range(18, 23))}
    assert ler("quinta a partir das 18h") == {3: list(range(18, 23))} and ler("tanto faz") == {}
    assert agenda.disp_txt(agenda.ler_preferencia("de segunda a sexta, das 18h às 21h")) == "de segunda a sexta, das 18h às 21h"
    assert agenda.disp_txt({5: {9, 10}, 6: {9, 10}}) == "aos sábados e domingos, das 9h às 11h"
    assert agenda.disp_txt({1: {18}, 5: {18}}) == "às terças e aos sábados, das 18h às 19h"
    # end to end: the request from the page becomes the sign-up's availability
    limpar()
    anon = TestClient(main.app)
    assert anon.post(f"/api/c/{SLUG['a']}/interesse", json={"nome": "Olga Faixa", "telefone": "11912340000", "aceite": True, "tipo": "novo",
                                                             "frequencia": "semanal", "preferencia": "de segunda a sexta, das 18h às 21h"}).status_code == 200
    w = next(x for x in api.get("/api/waitlist").json() if x["nome"] == "Olga Faixa")
    pid = api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).json()["patient_id"]
    assert api.get(f"/api/patients/{pid}").json()["disponibilidade"] == {str(d): noite for d in range(5)}
    auth._tentativas.clear()


def test_mesmo_telefone_em_dois_cadastros_nao_liga_o_pedido(api):
    limpar()
    lucas = paciente(api, "Lucas Filho", "11966667777")
    laura = paciente(api, "Laura Filha", "11966667777")
    sessoes(laura, "2026-09-02T09:00", 12)
    anon = TestClient(main.app)
    url = f"/api/c/{SLUG['a']}/interesse"
    assert anon.post(url, json={"nome": "Lucas", "telefone": "11966667777", "aceite": True, "tipo": "paciente", "frequencia": "fixo",
                                "horario": "2026-10-08T15:00"}).status_code == 200
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Lucas")
    assert p["patient_id"] is None and {c["nome"] for c in p["candidatos"]} == {"Lucas Filho", "Laura Filha"}
    alerta = next(a for a in api.get("/api/alerts").json() if a["titulo"].startswith("Lucas pediu"))
    assert "não bate com um paciente só" in alerta["texto"] and alerta["patient_id"] is None
    assert api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={}).status_code == 409   # who is it?
    antes = sorted(s["inicio"] for s in api.get(f"/api/patients/{laura}").json()["sessoes"])
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={"patient_id": lucas})
    assert r.status_code == 200 and r.json()["patient_id"] == lucas
    assert sorted(s["inicio"] for s in api.get(f"/api/patients/{laura}").json()["sessoes"]) == antes   # Laura's series untouched
    # one record with the number: linked, and the alert says to confirm with the person
    mia = paciente(api, "Mia Única", "11988889999")
    anon.post(url, json={"nome": "Mia", "telefone": "11988889999", "aceite": True, "tipo": "paciente", "frequencia": "extra"})
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Mia")
    assert p["patient_id"] == mia and [c["id"] for c in p["candidatos"]] == [mia]
    alerta = next(a for a in api.get("/api/alerts").json() if a["titulo"].startswith("Mia pediu"))
    assert "bate com o cadastro de Mia Única: confirme com a pessoa" in alerta["texto"]
    auth._tentativas.clear()


def test_renovar_mensal_confere_as_datas_la_na_frente(api):
    limpar()
    mara = paciente(api, "Mara Mensal", frequencia="mensal")
    sessoes(mara, "2026-07-01T10:00", 5, passo=28)          # Wednesdays every 4 weeks, the last on 10-21
    with consultorio():
        with db.tx() as c:
            c.execute("INSERT INTO blocks (inicio, fim, motivo) VALUES ('2027-06-30T10:00', '2027-06-30T11:00', 'Férias')")
    agenda._cache.clear()
    s = next(s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if s["tipo"] == "serie")
    assert "2027-06-30T10:00" not in s["datas"] and [f["inicio"] for f in s["fora"]] == ["2027-06-30T10:00"]
    assert "As próximas 12 datas estão livres" not in s["texto"] and "11 das próximas 12" in s["texto"]


def test_novo_horario_fixo_de_paciente_sem_serie_pula_feriado(api):
    limpar()
    rui = paciente(api, "Rui Sem Série", "11977776666")
    anon = TestClient(main.app)
    assert anon.post(f"/api/c/{SLUG['a']}/interesse", json={"nome": "Rui", "telefone": "11977776666", "aceite": True, "tipo": "paciente",
                                                             "frequencia": "fixo", "horario": "2026-10-19T10:00"}).status_code == 200
    p = next(x for x in api.get("/api/agenda/pedidos").json() if x["nome"] == "Rui")
    r = api.post(f"/api/agenda/pedidos/{p['id']}/confirmar", json={})
    assert r.status_code == 200, r.text
    datas = sorted(s["inicio"][:10] for s in api.get(f"/api/patients/{rui}").json()["sessoes"])
    assert datas[:3] == ["2026-10-19", "2026-10-26", "2026-11-09"] and "2026-11-02" not in datas   # Finados skipped
    assert [x["inicio"][:10] for x in r.json()["puladas"]] == ["2026-11-02"]
    auth._tentativas.clear()


def test_remarcar_sugere_perto_da_propria_sessao(api):
    limpar()
    p = paciente(api, "Zeca Longe", "11987650020")
    aid = sessoes(p, "2026-10-26T10:00", 1)[0]                # three weeks ahead
    r = api.get(f"/api/agenda/melhores?patient_id={p}&ignorar={aid}&n=4&perto=2026-10-26").json()
    assert r["melhores"] and all("2026-10-26" <= h["inicio"] < "2026-11-10" for h in r["melhores"])
    assert r["fixo"]["proxima_livre"] == "2026-10-26T10:00"    # its own time, the session being moved doesn't count
    longe = api.get(f"/api/agenda/melhores?patient_id={p}&ignorar={aid}&n=4").json()
    assert all(h["inicio"] < "2026-10-20" for h in longe["melhores"])   # without it: from today


def test_textos_com_sabados_e_domingos_concordam(api):
    assert agenda.art("das", agenda.fixo_txt(5, "09:00")) == "dos sábados às 9h"
    assert agenda.art("as", agenda.fixo_txt(6, "16:00")) == "os domingos às 16h"
    assert agenda.art("nas", agenda.fixo_txt(1, "14:00")) == "nas terças às 14h"


def test_dois_visitantes_ao_mesmo_tempo_no_mesmo_horario(api, monkeypatch):
    import time
    from concurrent.futures import ThreadPoolExecutor
    limpar()
    alvo = "2026-10-08T15:00"
    url = f"/api/c/{SLUG['a']}/interesse"
    devagar = auth._livres_publicos

    def livres_devagar(*a, **kw):  # a slow server: the time between checking and holding the slot gets wide
        r = devagar(*a, **kw)
        time.sleep(0.05)
        return r

    monkeypatch.setattr(auth, "_livres_publicos", livres_devagar)

    def pedir(k: int) -> int:
        with TestClient(main.app) as anon:
            return anon.post(url, json={"nome": f"Visitante {k}", "telefone": f"119876500{k:02d}", "aceite": True, "horario": alvo}).status_code

    with ThreadPoolExecutor(6) as ex:
        codigos = sorted(ex.map(pedir, range(6)))
    assert codigos == [200, 409, 409, 409, 409, 409]          # the time goes to one of them only
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM waitlist WHERE horario = ?", alvo) == 1
    auth._tentativas.clear()
