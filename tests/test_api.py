"""The consultório's rules, end to end through the API, on an invented consultório (tests/exemplo.py)."""
import os
import tempfile
from datetime import timedelta

import pytest

os.environ.setdefault("DIVA_DB", os.path.join(tempfile.mkdtemp(), "teste.db"))  # tests/conftest.py sets them first
os.environ.setdefault("DIVA_NOW", "2026-10-05T13:00")

from fastapi.testclient import TestClient  # noqa: E402

from app import abordagens, auth, central, db, logic, main, pendencias  # noqa: E402

from . import exemplo  # noqa: E402

SLUG = {}


def consultorio():
    """Direct database work in the test consultório's own file."""
    return db.usar(central.caminho(SLUG["rafael"]))


def _pendencias() -> dict[str, list[dict]]:
    """The day's list (pendencias.do_dia, what GET /api/pendencias answers), its lines by kind ("evolucao", "pedido"...)."""
    with consultorio():
        itens = [i for g in pendencias.do_dia(todos=True)["grupos"] for i in g["itens"]]
    por: dict[str, list[dict]] = {}
    for i in itens:
        por.setdefault(i["chave"].split(":")[0], []).append(i)
    return por


def recarregar_exemplo(manter: tuple[str, ...] | None = None):
    """The invented patients back in the test consultório. The profile stays as it was (only the fields in `manter`,
    when given), and the patients move into the consultório's approaches."""
    with consultorio():
        antes = db.row("SELECT * FROM profile WHERE id = 1") or {}
        exemplo.preencher()
        fica = {k: v for k, v in antes.items() if k not in ("id", "horarios") and (manter is None or k in manter)}
        with db.tx() as c:
            c.execute(f"UPDATE profile SET {', '.join(k + ' = ?' for k in fica)} WHERE id = 1", tuple(fica.values()))
            if manter is None:
                logic.definir_abordagens(c, abordagens.do_consultorio(fica.get("abordagens")))
        logic.esquecer_ultima()


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        assert c.get("/api/overview").status_code == 401          # nothing opens without an account
        assert c.get("/api/auth/estado").json()["user"] is None
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Rafael Monteiro", "crp": "06/198765",
                                                        "email": "rafael@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["rafael"] = r.json()["slug"]
        assert SLUG["rafael"] == "rafael-monteiro"
        assert c.get("/api/patients").json() == [] and c.get("/api/profile").json()["modo"] == "vazio"  # a new one starts empty
        recarregar_exemplo(manter=("nome", "crp", "email", "nome_consultorio"))
        yield c


def test_overview_has_the_day(api):
    o = api.get("/api/overview").json()
    assert o["kpis"]["sessoes_hoje"] == 6
    assert o["kpis"]["feitas_hoje"] == 3          # 8h, 10h, 11h done by 13h
    assert o["proxima"]["nome"] == "João Pedro Siqueira"
    titulos = [a["titulo"] for a in o["alertas"]]
    assert any("GAD-7 de Thiago subiu 5" in t for t in titulos)
    assert any("Ana Clara" in t for t in titulos)  # the follow-up went out


def test_overdue_charge_is_collected_once(api):
    msgs = [m for m in api.get("/api/outbox").json() if m["origem"] == "cobranca"]
    assert len(msgs) == 1 and msgs[0]["nome"] == "João Pedro Siqueira"
    api.get("/api/overview")
    assert len([m for m in api.get("/api/outbox").json() if m["origem"] == "cobranca"]) == 1


def test_payment_sends_receipt(api):
    ch = next(c for c in api.get("/api/charges").json() if c["nome"] == "Marina Lopes" and c["status"] == "pendente" and c["vencimento"] == "2026-10-05")
    r = api.post(f"/api/charges/{ch['id']}/pagar", json={"por": "pac"}).json()
    assert r["status"] == "pago" and r["recibo_em"]
    assert api.get("/api/outbox").json()[0]["origem"] == "recibo"


def test_session_room_saves_the_note(api):
    o = api.get("/api/overview").json()
    aid = o["proxima"]["id"]
    api.post(f"/api/appointments/{aid}/iniciar", json={})
    assert api.get(f"/api/appointments/{aid}").json()["status"] == "andamento"
    api.patch(f"/api/appointments/{aid}", json={"rascunho": "Entregou o capítulo 2."})
    api.post(f"/api/appointments/{aid}/encerrar", json={})
    p = api.get(f"/api/patients/{o['proxima']['patient_id']}").json()
    assert p["notas"][0]["texto"] == "Entregou o capítulo 2."


def test_scale_rise_and_item9_alert(api):
    pid = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Marina Lopes")
    r = api.post(f"/api/patients/{pid}/scales", json={"tipo": "PHQ-9", "respostas": [2, 2, 2, 2, 2, 1, 1, 1, 1]}).json()
    assert r["pontos"] == 14 and r["item9"]
    titulos = [a["titulo"] for a in api.get("/api/alerts").json()]
    assert "Marina Lopes marcou o item 9 do PHQ-9" in titulos
    assert "PHQ-9 de Marina subiu 4 pontos" in titulos


def test_conflict_and_cancel_offers_waitlist(api):
    pid = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Lia Carvalho")
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T16:20"})
    assert r.status_code == 409
    cam = next(a for a in api.get("/api/overview").json()["sessoes"] if a["nome"] == "Camila Ferraz")
    api.patch(f"/api/appointments/{cam['id']}", json={"status": "cancelada", "por": "pac"})
    assert any(t["titulo"] == "Horário oferecido para Helena Prado" for t in api.get("/api/alerts").json())
    w = api.get("/api/waitlist").json()[0]
    api.post(f"/api/waitlist/{w['id']}/agendar", json={"inicio": cam["inicio"]})
    assert any(a["nome"] == "Helena Prado" for a in api.get("/api/overview").json()["sessoes"])


def test_automation_off_stops_it(api):
    api.patch("/api/automations/escala", json={"ligada": False})
    pid = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Rafaela Souza")
    before = len(api.get("/api/alerts").json())
    api.post(f"/api/patients/{pid}/moods", json={"valor": 2})
    assert len(api.get("/api/alerts").json()) == before
    api.patch("/api/automations/escala", json={"ligada": True})


def test_reset_empty_keeps_name(api):
    api.put("/api/profile", json={"nome": "Dr. Teste", "crp": "06/12345", "chave_pix": "teste@exemplo.com.br", "valor_sessao": 180})
    assert api.post("/api/reset", json={}).status_code == 422                                     # APAGAR typed and the password
    assert api.post("/api/reset", json={"confirmar": "APAGAR", "senha": "outra-senha"}).status_code == 403
    assert api.post("/api/reset", json={"confirmar": "apagar", "senha": "senha-forte-1"}).status_code == 200
    p = api.get("/api/profile").json()
    assert p["nome"] == "Dr. Teste" and p["modo"] == "vazio"
    assert p["chave_pix"] == "teste@exemplo.com.br" and p["valor_sessao"] == 180
    assert api.get("/api/patients").json() == []
    recarregar_exemplo()
    assert len(api.get("/api/patients").json()) == 15  # fourteen in care and Sofia, on discharge
    assert api.get("/api/me").json()["user"]["papel"] == "psi"


def test_each_psychologist_gets_a_separate_consultorio(api):
    r = api.post("/api/auth/criar-consultorio", json={"nome": "Outro", "email": "rafael@exemplo.com.br", "senha": "12345678"})
    assert r.status_code == 409                                     # one consultório per e-mail
    with TestClient(main.app) as outra:
        r = outra.post("/api/auth/criar-consultorio", json={"nome": "Lúcia Prado", "nome_consultorio": "Espaço Lúcia Prado",
                                                            "email": "lucia@exemplo.com.br", "senha": "lucia-1234", "exemplo": False,
                                                            "abordagens": ["humanista"]})
        assert r.json()["slug"] == "espaco-lucia-prado"
        assert outra.get("/api/patients").json() == []              # nothing of Rafael's
        outra.post("/api/patients", json={"nome": "Só da Lúcia", "telefone": "11987654321"})
        marca = outra.get("/api/me").json()["marca"]
        assert marca["nome_consultorio"] == "Espaço Lúcia Prado" and marca["abordagens"] == ["Centrada na Pessoa"]
        lucia_pid = outra.get("/api/patients").json()[0]["id"]
    nomes = [p["nome"] for p in api.get("/api/patients").json()]
    assert "Só da Lúcia" not in nomes                               # nor Lúcia's in Rafael's
    with TestClient(main.app) as c:                                 # a login finds the consultório by the e-mail
        assert c.post("/api/auth/entrar", json={"email": "LUCIA@exemplo.com.br", "senha": "lucia-1234"}).json()["slug"] == "espaco-lucia-prado"
        c.cookies.set("navid_sessao", c.cookies.get("navid_sessao").replace("espaco-lucia-prado.", "rafael-monteiro."))
        assert c.get("/api/patients").status_code == 401            # a token of one consultório opens nothing in another
    assert api.get(f"/api/patients/{lucia_pid}").json()["nome"] != "Só da Lúcia"


def test_invite_gives_the_patient_only_their_own_space(api):
    pts = api.get("/api/patients").json()
    marina = next(p for p in pts if p["nome"] == "Marina Lopes")
    other = next(p for p in pts if p["nome"] == "Thiago Okamoto")
    assert marina["acesso"] == "sem"
    token = api.post(f"/api/patients/{marina['id']}/convite", json={}).json()["token"]
    assert api.get("/api/patients").json()[[p["id"] for p in pts].index(marina["id"])]["acesso"] == "convidado"

    with TestClient(main.app) as pac:  # another browser: the patient's
        inv = pac.get(f"/api/c/{SLUG['rafael']}/convites/{token}").json()
        assert inv["nome"] == "Marina Lopes" and inv["marca"]["nome_consultorio"] == "Dr. Teste"
        assert pac.post(f"/api/c/{SLUG['rafael']}/convites/{token}", json={"email": "marina@teste.com", "senha": "marina-123"}).status_code == 200
        assert pac.get("/api/me").json()["user"]["patient_id"] == marina["id"]
        mine = pac.get(f"/api/patients/{marina['id']}").json()
        assert mine["notas"] == [] and mine["contato_emergencia"] == ""
        assert pac.get(f"/api/patients/{other['id']}").status_code == 403
        assert pac.get("/api/overview").status_code == 403
        assert pac.get("/api/abordagens/humanista/wiki").status_code == 403   # the wiki is for the psychologist
        assert pac.get("/api/patients").status_code == 403
        assert pac.post(f"/api/patients/{other['id']}/moods", json={"valor": 5}).status_code == 403
        assert pac.post(f"/api/patients/{marina['id']}/moods", json={"valor": 7}).status_code == 200
        # transcripts: the patient agrees (and takes it back) only for themselves, and never reads them
        api.put("/api/transcricao", json={"ativa": True, "aceito": True})
        assert pac.post(f"/api/patients/{other['id']}/transcricao/consentimento", json={"aceito": True}).status_code == 403
        t = pac.post(f"/api/patients/{marina['id']}/transcricao/consentimento", json={"aceito": True}).json()
        assert t["autorizada"] and t["via"] == "app" and "lista" not in t
        aid = next(s["id"] for s in mine["sessoes"])
        tid = api.post(f"/api/appointments/{aid}/transcricao", json={}).json()["id"]
        assert pac.get(f"/api/patients/{marina['id']}").json()["transcricao"]["agora"] == [aid]   # their screen shows it
        assert pac.get(f"/api/transcricoes/{tid}").status_code == 403
        assert pac.post(f"/api/appointments/{aid}/transcricao", json={}).status_code == 403
        pac.post(f"/api/patients/{marina['id']}/transcricao/consentimento", json={"aceito": False})
        assert any("retirou a autorização" in a["titulo"] for a in api.get(f"/api/patients/{marina['id']}").json()["alertas"])
        api.delete(f"/api/transcricoes/{tid}")
        api.put("/api/transcricao", json={"ativa": False})
        # the invite works once (410: used, so the page leads to the login instead of asking for a new link)
        assert pac.post(f"/api/c/{SLUG['rafael']}/convites/{token}", json={"email": "b@teste.com", "senha": "12345678"}).status_code == 410
        pac.post("/api/auth/sair", json={})
        assert pac.get("/api/me").status_code == 401
        assert pac.post("/api/auth/entrar", json={"email": "marina@teste.com", "senha": "errada-123"}).status_code == 401
        assert pac.post("/api/auth/entrar", json={"email": "MARINA@teste.com", "senha": "marina-123"}).json()["papel"] == "pac"

    assert api.get(f"/api/patients/{marina['id']}").json()["acesso"]["estado"] == "ativo"
    api.delete(f"/api/patients/{marina['id']}/acesso")
    assert api.get(f"/api/patients/{marina['id']}").json()["acesso"]["estado"] == "sem"


def test_forms_from_other_sites_are_refused(api):
    r = api.post("/api/patients", content="nome=x", headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 415


# ------------------------------------------------------------------ QA: bugs found and the faster queries
def test_patient_list_matches_each_patient(api):
    """The list now comes from a few aggregate queries: every number must match the patient's own page."""
    from app import logic
    for row in api.get("/api/patients").json():
        p = api.get(f"/api/patients/{row['id']}").json()
        real = [s for s in p["sessoes"] if s["status"] == "realizada"]
        futuras = sorted(s["inicio"] for s in p["sessoes"] if s["status"] in ("agendada", "confirmada") and s["inicio"] > "2026-10-05T13:00")
        assert row["sessoes"] == len(real)
        assert row["ultima"] == (max(s["inicio"] for s in real) if real else None)
        assert row["proxima"] == (futuras[0] if futuras else None)
        assert row["em_aberto"] == sum(c["valor"] for c in p["cobrancas"] if c["status"] == "atrasado")
        assert row["pontos"] == [e["pontos"] for e in p["escalas"] if e["tipo"] == p["escala"]]
        assert row["acesso"] == p["acesso"]["estado"]
        assert row["idade"] == p["idade"]
    assert logic.MARCA == "Navid"


def test_money_totals_match_the_charges(api):
    hoje, semana = "2026-10-05", "2026-10-12"
    chs = api.get("/api/charges?limit=2000").json()
    f = api.get("/api/finance").json()
    aberto = [c for c in chs if c["status"] in ("pendente", "atrasado")]
    assert f["a_receber"] == sum(c["valor"] for c in aberto if c["vencimento"] <= hoje)
    assert f["atrasado"] == sum(c["valor"] for c in aberto if c["status"] == "atrasado")
    # "Marcado nos próximos 7 dias" was every future charge, of any month
    assert f["agendado"] == sum(c["valor"] for c in aberto if hoje < c["vencimento"] <= semana)
    assert f["recebido_mes"] == sum(c["valor"] for c in chs if c["pago_em"] and c["pago_em"][:7] == "2026-10")
    o = api.get("/api/overview").json()["kpis"]
    assert o["a_receber"] == f["a_receber"] and o["atrasado"] == f["atrasado"] and o["recebido_mes"] == f["recebido_mes"]
    # open ones first, then the most recent paid ones
    lista = f["cobrancas"]
    abertas = [c for c in lista if c["status"] in ("pendente", "atrasado")]
    assert lista[:len(abertas)] == abertas
    pagas = [c["vencimento"] for c in lista[len(abertas):]]
    assert pagas == sorted(pagas, reverse=True)


def test_bad_input_answers_422_not_500(api):
    pid = api.get("/api/patients").json()[0]["id"]
    assert api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-20T"}).status_code == 422
    assert api.post("/api/appointments", json={"inicio": "2026-10-20T10:00"}).status_code == 422
    assert api.put("/api/profile", json={"duracao": 0}).status_code == 422
    assert api.put("/api/profile", json={"valor_sessao": ""}).status_code == 422
    assert api.patch(f"/api/patients/{pid}", json={"valor": 0}).status_code == 422
    assert api.patch(f"/api/patients/{pid}", json={"nome": "  "}).status_code == 422
    assert api.patch(f"/api/patients/{pid}", json={"nascimento": "31/02/1990"}).status_code == 422
    # a comma decimal, as people type it in Brazil, is fine
    assert api.patch(f"/api/patients/{pid}", json={"valor": "175,50"}).json()["valor"] == 175.5
    assert api.put("/api/profile", json={"duracao": "50"}).json()["duracao"] == 50


def test_waitlist_booking_on_a_taken_slot_leaves_no_patient_behind(api):
    antes = len(api.get("/api/patients").json())
    w = api.post("/api/waitlist", json={"nome": "Pessoa Teste", "telefone": "11987654321"}).json()[-1]
    taken = next(a for a in api.get("/api/overview").json()["sessoes"] if a["status"] != "cancelada")
    for _ in range(2):
        assert api.post(f"/api/waitlist/{w['id']}/agendar", json={"inicio": taken["inicio"]}).status_code == 409
    assert len(api.get("/api/patients").json()) == antes
    assert any(x["id"] == w["id"] for x in api.get("/api/waitlist").json())
    api.delete(f"/api/waitlist/{w['id']}")


def test_clearing_the_notes_before_ending_saves_nothing(api):
    a = next(a for a in api.get("/api/overview").json()["sessoes"] if a["status"] in ("agendada", "confirmada"))
    api.post(f"/api/appointments/{a['id']}/iniciar", json={})
    api.patch(f"/api/appointments/{a['id']}", json={"rascunho": "texto que foi apagado"})
    antes = len(api.get(f"/api/patients/{a['patient_id']}").json()["notas"])
    assert api.post(f"/api/appointments/{a['id']}/encerrar", json={"nota": ""}).json()["nota"] is False
    assert len(api.get(f"/api/patients/{a['patient_id']}").json()["notas"]) == antes


def test_daily_cleanup_and_login_attempts_stay_bounded(api):
    from app import auth, logic
    ctx = consultorio()
    ctx.__enter__()
    with db.tx() as c:
        c.execute("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando) VALUES (NULL, 'WhatsApp', 'x', 'velha', 'teste', '2025-01-01T10:00')")
        c.execute("INSERT INTO auth_sessions (token, user_id, criado_em, expira_em) VALUES ('velho', 1, '2025-01-01T10:00', '2025-02-01T10:00')")
        c.execute("INSERT INTO automation_runs (chave, quando) VALUES ('lembrete24:999999', '2025-01-01T10:00')")
        c.execute("DELETE FROM meta WHERE chave = 'limpeza'")
    notas = db.value("SELECT COUNT(*) FROM notes")
    assert logic.limpeza() is True and logic.limpeza() is False   # once a day
    auth.limpar()
    assert not db.value("SELECT 1 FROM outbox WHERE texto = 'velha'")
    assert not db.value("SELECT 1 FROM auth_sessions WHERE token = 'velho'")
    assert not db.value("SELECT 1 FROM automation_runs WHERE chave = 'lembrete24:999999'")
    assert db.value("SELECT COUNT(*) FROM notes") == notas            # the prontuário is never touched
    ctx.__exit__(None, None, None)
    assert api.get("/api/me").status_code == 200                      # the live login survives

    auth._tentativas.clear()
    for i in range(auth.MAX_CHAVES + 50):
        auth._tentativas[f"x{i}@teste|1.2.3.4"] = [0.0]               # stale attempts from long ago
    auth._limite("alguem@teste|1.2.3.4")
    assert len(auth._tentativas) == 0


def test_built_screens_are_compressed_and_cached(api):
    from pathlib import Path
    assets = sorted((Path(main.DIST) / "assets").glob("index-*.js"))
    if not assets:
        pytest.skip("telas não montadas")
    r = api.get(f"/assets/{assets[0].name}", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip"
    assert "immutable" in r.headers["cache-control"]


# ------------------------------------------------------------------ approaches
def test_catalogue_is_public_and_complete(api):
    from app import abordagens
    with TestClient(main.app) as anon:
        cat = anon.get("/api/abordagens").json()
    assert {a["chave"] for a in cat} == set(abordagens.ABORDAGENS)
    for k in abordagens.ABORDAGENS:
        cfg = abordagens.config(k)
        assert cfg["notas"] and cfg["formulacao"] and cfg["tarefas"] and cfg["registros"]
        for t in cfg["tarefas"]:  # a task that opens a form only opens one of this approach's forms
            assert t["registro"] is None or t["registro"] in [r["chave"] for r in cfg["registros"]]


def test_each_patient_gets_their_approach(api):
    pts = {p["nome"]: p for p in api.get("/api/patients").json()}
    assert pts["Nádia Freitas"]["abordagem"] == "psicanalise" and pts["Marina Lopes"]["abordagem"] == "tcc"
    nadia = api.get(f"/api/patients/{pts['Nádia Freitas']['id']}").json()
    assert nadia["config"]["recursos"]["questionarios"] is False
    assert "Transferência: " in nadia["config"]["notas"]
    assert nadia["config"]["roteiro"] == []
    marina = api.get(f"/api/patients/{pts['Marina Lopes']['id']}").json()
    assert marina["formulacao"]["crencas_centrais"].startswith("Sou incompetente")
    assert marina["registros"][0]["nome"] == "Registro de pensamentos"
    assert pts["Marina Lopes"]["registros_novos"] == 1


def test_automations_follow_the_approach(api):
    from app import logic
    pts = {p["nome"]: p for p in api.get("/api/patients").json()}
    nadia = pts["Nádia Freitas"]["id"]
    with consultorio(), db.tx() as c:  # her last questionnaire long ago: TCC would get one, psicanálise does not
        c.execute("UPDATE scales SET data = '2026-01-01' WHERE patient_id = ?", (nadia,))
    with consultorio():
        logic.run_automations()
    tarefas = [t["titulo"] for t in api.get("/api/tasks").json() if t["patient_id"] == nadia]
    assert not any(t.startswith("Responder") for t in tarefas)
    api.patch(f"/api/patients/{nadia}", json={"abordagem": "tcc"})
    with consultorio(), db.tx() as c:  # still coming (a session this month) and with an account to answer it in
        c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-09-30T10:00', 50, 'realizada')", (nadia,))
        if not c.execute("SELECT 1 FROM users WHERE patient_id = ?", (nadia,)).fetchone():
            c.execute("INSERT INTO users (email, nome, senha, papel, patient_id, criado_em) VALUES ('nadia-auto@exemplo.com.br', 'Nádia', 'x', 'pac', ?, '2026-09-01')", (nadia,))
    with consultorio():
        logic.run_automations()
    tarefas = [t["titulo"] for t in api.get("/api/tasks").json() if t["patient_id"] == nadia]
    assert "Responder PHQ-9" in tarefas
    api.patch(f"/api/patients/{nadia}", json={"abordagem": "psicanalise"})


def test_patient_sends_a_form_of_their_approach(api):
    pts = {p["nome"]: p for p in api.get("/api/patients").json()}
    pid = pts["Pedro Alves"]["id"]  # sistêmica
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        pac.post(f"/api/c/{SLUG['rafael']}/convites/{token}", json={"email": "pedro@teste.com", "senha": "pedro-1234"})
        esp = pac.get(f"/api/patients/{pid}/espaco").json()
        assert esp["abordagem"] == "sistemica" and esp["recursos"]["questionarios"] is False
        assert pac.post(f"/api/patients/{pid}/registros", json={"tipo": "rpd", "campos": {"situacao": "x"}}).status_code == 422
        assert pac.post(f"/api/patients/{pid}/registros", json={"tipo": "familia", "campos": {}}).status_code == 422
        r = pac.post(f"/api/patients/{pid}/registros", json={"tipo": "familia", "campos": {"situacao": "Jantar de domingo", "quem": "Júlia cobrou, eu saí", "x": "ignorado"}})
        assert r.status_code == 200
        mine = pac.get(f"/api/patients/{pid}").json()
        assert mine["formulacao"] == {}                                   # the case formulation is the psychologist's
        assert mine["registros"][0]["campos"][0] == {"rotulo": "O que aconteceu?", "valor": "Jantar de domingo"}
        assert pac.post(f"/api/patients/{pid}/registros/lidos", json={}).status_code == 403
    assert api.get("/api/patients").json()[[p["id"] for p in api.get("/api/patients").json()].index(pid)]["registros_novos"] == 1
    api.post(f"/api/patients/{pid}/registros/lidos", json={})
    assert next(p for p in api.get("/api/patients").json() if p["id"] == pid)["registros_novos"] == 0
    api.delete(f"/api/patients/{pid}/acesso")


def test_choosing_approaches_moves_patients_and_survives_reset(api):
    assert api.put("/api/profile", json={"abordagens": []}).status_code == 422
    assert api.put("/api/profile", json={"abordagens": ["nada"]}).status_code == 422
    p = api.put("/api/profile", json={"abordagens": ["psicanalise", "junguiana"]}).json()
    assert p["abordagens"] == ["psicanalise", "junguiana"] and p["abordagem"] == "Psicanálise, Junguiana"
    assert {x["abordagem"] for x in api.get("/api/patients").json()} == {"psicanalise"}
    assert api.post("/api/patients", json={"nome": "Teste TCC", "abordagem": "tcc", "telefone": "11987654321"}).status_code == 422
    novo = api.post("/api/patients", json={"nome": "Teste Jung", "abordagem": "junguiana", "telefone": "11987654321"}).json()["id"]
    assert api.get(f"/api/patients/{novo}").json()["config"]["registros"][0]["nome"] == "Diário de sonhos"
    recarregar_exemplo()
    assert api.get("/api/profile").json()["abordagens"] == ["psicanalise", "junguiana"]
    assert {x["abordagem"] for x in api.get("/api/patients").json()} == {"psicanalise"}
    api.put("/api/profile", json={"abordagens": ["tcc", "psicanalise", "humanista", "sistemica", "contextuais"]})


def test_account_creation_takes_the_approaches(api):
    with TestClient(main.app) as c:
        base = {"nome": "Ana Souza", "email": "ana@x.com", "senha": "12345678"}
        assert c.post("/api/auth/criar-consultorio", json={**base, "abordagens": []}).status_code == 422
        assert c.post("/api/auth/criar-consultorio", json={**base, "abordagens": ["gestalt", "humanista"]}).status_code == 200
        assert c.get("/api/profile").json()["abordagens"] == ["gestalt", "humanista"]
        assert c.get("/api/patients").json() == []                  # a real consultório: nobody invented
        pid = c.post("/api/patients", json={"nome": "Primeira Pessoa", "telefone": "11987654321"}).json()["id"]
        assert c.get(f"/api/patients/{pid}").json()["abordagem"] == "gestalt"  # the first approach is the main one


def test_branding_and_own_messages(api):
    foto = "data:image/jpeg;base64," + "A" * 200
    p = api.put("/api/profile", json={"nome_consultorio": "Consultório Rafael Monteiro", "cor": "#7FB59A", "cor_escura": "#1F2B25",
                                      "foto": foto, "apresentacao": "Atendo adultos.", "boas_vindas": "Que bom ter você aqui.",
                                      "mensagens": {"tarefa": "Olá {nome}, tarefa nova: {titulo}. {sem_campo}", "cadastro": ""}}).json()
    assert p["cor"] == "#7FB59A" and p["mensagens"] == {"tarefa": "Olá {nome}, tarefa nova: {titulo}. {sem_campo}"}
    assert api.put("/api/profile", json={"cor": "amarelo"}).status_code == 422
    assert api.put("/api/profile", json={"foto": "data:text/html;base64,AAAA"}).status_code == 422
    assert api.put("/api/profile", json={"mensagens": {"inventada": "x"}}).status_code == 422
    # a word another message fills, which this one never does, is refused (it would reach the patient in braces)
    r = api.put("/api/profile", json={"mensagens": {"followup": "Oi, {nome}. Desde {quando} sem notícias."}})
    assert r.status_code == 422 and "{quando}" in r.json()["detail"]
    with TestClient(main.app) as anon:                               # the consultório's page, before any login
        m = anon.get(f"/api/c/{SLUG['rafael']}").json()
        assert m["nome_consultorio"] == "Consultório Rafael Monteiro" and m["boas_vindas"].startswith("Que bom")
        assert m["foto"] == f"/api/c/{SLUG['rafael']}/foto?v={auth.versao_foto(foto)}"   # its address, never its bytes
        assert anon.get("/api/c/nao-existe").status_code == 404
    pid = next(x["id"] for x in api.get("/api/patients").json() if x["nome"] == "Marina Lopes")
    api.post("/api/tasks", json={"patient_id": pid, "titulo": "Caminhar"})
    msg = api.get("/api/outbox").json()[0]
    assert msg["texto"] == "Olá Marina, tarefa nova: Caminhar. {sem_campo}"
    conv = api.post(f"/api/patients/{pid}/convite", json={}).json()
    assert conv["caminho"] == f"/c/{SLUG['rafael']}/convite/{conv['token']}" and "{link}" in conv["mensagem"]
    assert "Consultório Rafael Monteiro" in conv["mensagem"]
    api.put("/api/profile", json={"mensagens": {}})


# ------------------------------------------------------------------ social media
def test_link_in_bio_page_and_interest_form(api):
    import base64
    png = base64.b64encode(bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000")).decode()
    p = api.put("/api/profile", json={"instagram": "@rafa.psi", "aceitando": False, "titulo_prof": "Psicólogo", "mostrar_whatsapp": True,
                                      "telefone": "(11) 98888-7777", "foto": "data:image/png;base64," + png, "apresentacao": "Atendo adultos <b>online</b>."}).json()
    assert p["instagram"] == "rafa.psi" and p["aceitando"] == 0
    assert api.put("/api/profile", json={"instagram": "nome com espaço"}).status_code == 422
    assert api.put("/api/profile", json={"titulo_prof": "Doutor"}).status_code == 422
    with TestClient(main.app) as anon:
        m = anon.get(f"/api/c/{SLUG['rafael']}").json()
        assert m["instagram"] == "rafa.psi" and m["aceitando"] is False and m["whatsapp"] == "11988887777"
        foto = anon.get(f"/api/c/{SLUG['rafael']}/foto")
        assert foto.status_code == 200 and foto.headers["content-type"] == "image/png"
        # the link preview Instagram and WhatsApp read, with the text escaped
        html = anon.get(f"/c/{SLUG['rafael']}").text
        if "<html" in html:
            assert 'og:title' in html and f"/api/c/{SLUG['rafael']}/foto" in html and "&lt;b&gt;online&lt;/b&gt;" in html and "<b>online" not in html
        url = f"/api/c/{SLUG['rafael']}/interesse"
        assert anon.post(url, json={"nome": "Bia", "telefone": "123", "aceite": True}).status_code == 422
        assert anon.post(url, json={"nome": "Bia", "telefone": "(21) 97777-1234"}).status_code == 422          # no consent
        assert anon.post(url, json={"nome": "Robô", "telefone": "(21) 97777-1234", "aceite": True, "site": "x"}).json()["ok"]
        r = anon.post(url, json={"nome": "Bruna Lima", "telefone": "(21) 97777-1234", "aceite": True, "preferencia": "Terça à noite",
                                 "mensagem": "Ansiedade no trabalho."})
        assert r.status_code == 200
    w = api.get("/api/waitlist").json()
    assert "Robô" not in [x["nome"] for x in w] and "Bruna Lima" in [x["nome"] for x in w if x["origem"] == "pagina"]  # the robot isn't there
    assert next(x for x in w if x["nome"] == "Bruna Lima")["mensagem"] == "Ansiedade no trabalho."
    alerta = next(a for a in api.get("/api/alerts").json() if a["titulo"] == "Bruna Lima quer marcar uma conversa")
    assert alerta["texto"] == "Chegou pela página da clínica (link na bio). Está na lista de espera com o WhatsApp."
    with TestClient(main.app) as spam:                                                                   # ten from one address, then a pause
        codes = [spam.post(url, json={"nome": f"S{i}", "telefone": "(21) 97777-1234", "aceite": True}).status_code for i in range(12)]
        assert codes.count(429) >= 1
    api.put("/api/profile", json={"aceitando": True, "mostrar_whatsapp": False})
    api.post("/api/fotos/perfil", json={"campo": "foto", "dados": ""})


def _paciente_entra(api, nome: str, email: str) -> tuple[TestClient, int]:
    """Invite one of the example patients and log them in, in a browser of their own."""
    pid = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == nome)
    if api.get(f"/api/patients/{pid}").json()["acesso"]["estado"] != "sem":
        api.delete(f"/api/patients/{pid}/acesso")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    pac.__enter__()
    assert pac.post(f"/api/c/{SLUG['rafael']}/convites/{token}", json={"email": email, "senha": "senha-do-paciente"}).status_code == 200
    return pac, pid


def _sessoes(api, pid: int) -> list[dict]:
    return sorted(api.get(f"/api/patients/{pid}").json()["sessoes"], key=lambda a: a["inicio"])


def test_public_page_offers_free_times_and_books_the_one_asked(api):
    from app import auth
    recarregar_exemplo()
    auth._tentativas.clear()
    with TestClient(main.app) as anon:
        assert anon.get(f"/api/c/{SLUG['rafael']}").json()["mostrar_horarios"] is True
        livres = anon.get(f"/api/c/{SLUG['rafael']}/livres").json()["livres"]
        assert livres and all(h >= "2026-10-06T13:00" for h in livres)            # 24 hours ahead at least
        agenda = api.get("/api/appointments?inicio=2026-10-05&fim=2026-10-20").json()
        ocupados = {a["inicio"] for a in agenda["sessoes"] if a["status"] != "cancelada"}
        assert len(ocupados) > 20 and not ocupados & set(livres)
        assert not [h for h in livres if h[11:13] == "12"]                                  # lunch
        assert not [h for h in livres if any(b["inicio"] <= h < b["fim"] for b in agenda["bloqueios"])]  # supervision
        url = f"/api/c/{SLUG['rafael']}/interesse"
        base = {"nome": "Carla Dias", "telefone": "(11) 97777-0000", "aceite": True}
        assert anon.post(url, json={**base, "horario": "2026-10-05T14:00"}).status_code == 409   # João's session
        assert anon.post(url, json={**base, "horario": livres[0]}).status_code == 200
    w = next(x for x in api.get("/api/waitlist").json() if x["nome"] == "Carla Dias")
    assert w["horario"] == livres[0] and w["origem"] == "pagina" and w["contatado_em"] is None
    alerta = next(a for a in api.get("/api/alerts").json() if a["titulo"].startswith("Carla Dias quer marcar uma conversa ("))
    assert "Pedidos de horário" in alerta["texto"] and "lista de espera" not in alerta["texto"]  # not in Pacientes, Em espera
    pedido = next(m for m in api.get("/api/outbox").json() if m["origem"] == "pedido" and m["nome"] == "Carla Dias")
    assert pedido["texto"].startswith("Oi, Carla.")
    assert len(_pendencias()["pedido"]) == 2                                       # Bianca (example) and Carla
    assert next(x for x in api.post(f"/api/waitlist/{w['id']}/contatado", json={}).json() if x["id"] == w["id"])["contatado_em"]
    assert len(_pendencias()["pedido"]) == 1
    novo = api.post(f"/api/waitlist/{w['id']}/agendar", json={}).json()["patient_id"]     # the time she asked for
    assert _sessoes(api, novo)[0]["inicio"] == livres[0]
    with TestClient(main.app) as anon:
        assert livres[0] not in anon.get(f"/api/c/{SLUG['rafael']}/livres").json()["livres"]
        api.put("/api/profile", json={"mostrar_horarios": False})
        assert anon.get(f"/api/c/{SLUG['rafael']}/livres").json()["livres"] == []
        assert anon.post(url, json={**base, "nome": "Outra Pessoa", "horario": livres[1]}).status_code == 409
        assert anon.get(f"/api/c/{SLUG['rafael']}").json()["mostrar_horarios"] is False
    api.put("/api/profile", json={"mostrar_horarios": True})
    w2 = api.post("/api/waitlist", json={"nome": "Sem Horário", "telefone": "11987654321"}).json()[-1]
    assert api.post(f"/api/waitlist/{w2['id']}/agendar", json={}).status_code == 422
    auth._tentativas.clear()


def test_patient_reschedules_only_within_the_rules(api):
    pac, pid = _paciente_entra(api, "Rafaela Souza", "rafaela@teste.com")
    try:
        livres = pac.get("/api/livres").json()["livres"]
        assert livres and min(livres) >= "2026-10-06T13:00"
        assert min(api.get("/api/livres").json()["livres"]) < "2026-10-06"                      # the psychologist sees today's too
        assert min(api.get("/api/livres?publico=1").json()["livres"]) >= "2026-10-06T13:00"      # a post doesn't offer them
        futuras = [a for a in _sessoes(api, pid) if a["inicio"] > "2026-10-05T13:00"]
        amanha, depois = futuras[0], futuras[1]                                     # Tuesday 9h, then the next Tuesday
        assert amanha["inicio"] == "2026-10-06T09:00"
        assert pac.patch(f"/api/appointments/{amanha['id']}", json={"inicio": livres[-1]}).status_code == 409  # under 24 hours
        assert pac.patch(f"/api/appointments/{depois['id']}", json={"inicio": "2026-10-05T14:00"}).status_code == 409  # taken
        alvo = next(h for h in livres if h > depois["inicio"])
        assert pac.patch(f"/api/appointments/{depois['id']}", json={"inicio": alvo}).status_code == 200
        assert next(a for a in _sessoes(api, pid) if a["id"] == depois["id"])["inicio"] == alvo
        assert any(a["titulo"] == "Rafaela remarcou a sessão" for a in api.get("/api/alerts").json())
        assert pac.patch(f"/api/appointments/{depois['id']}", json={"status": "realizada"}).status_code == 403
        outra = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Thiago Okamoto")
        dele = next(a for a in _sessoes(api, outra) if a["inicio"] > "2026-10-07")
        assert pac.patch(f"/api/appointments/{dele['id']}", json={"inicio": alvo}).status_code == 403
    finally:
        pac.__exit__(None, None, None)


def test_checkin_before_and_return_after_the_session(api):
    pac, pid = _paciente_entra(api, "Rafaela Souza", "rafaela2@teste.com")
    try:
        ss = _sessoes(api, pid)
        amanha = next(a for a in ss if a["inicio"] == "2026-10-06T09:00")
        longe = next(a for a in ss if a["inicio"] > "2026-10-08")
        feita = [a for a in ss if a["status"] == "realizada"][-1]
        assert pac.post(f"/api/appointments/{longe['id']}/checkin", json={"chegada": 5}).status_code == 409   # opens 24 hours before
        assert pac.post(f"/api/appointments/{amanha['id']}/checkin", json={"chegada": 11}).status_code == 422
        assert pac.post(f"/api/appointments/{amanha['id']}/checkin", json={"chegada": 6, "trazer": "A festa da empresa."}).status_code == 200
        sala = api.get(f"/api/appointments/{amanha['id']}").json()
        assert sala["checkin"]["chegada"] == 6 and sala["checkin"]["trazer"] == "A festa da empresa."
        # a very low arrival is worth the same look as a very low mood: one alert, not one per correction
        assert pac.post(f"/api/appointments/{amanha['id']}/checkin", json={"chegada": 2}).status_code == 200
        assert pac.post(f"/api/appointments/{amanha['id']}/checkin", json={"chegada": 1}).status_code == 200
        baixos = [x for x in api.get("/api/alerts").json() if x["patient_id"] == pid and "chega para a sessão" in x["titulo"]]
        assert len(baixos) == 1 and baixos[0]["link"] == f"/sala/{amanha['id']}"
        # no score after the session any more: the patient is not asked to grade it
        assert pac.post(f"/api/appointments/{feita['id']}/retorno", json={"ouvido": 9, "importante": 4}).status_code in (403, 404, 405)
        assert "retornos" not in api.get(f"/api/patients/{pid}").json()
    finally:
        pac.__exit__(None, None, None)


def test_daily_questions_of_the_patient(api):
    pac, pid = _paciente_entra(api, "Lia Carvalho", "lia@teste.com")
    try:
        assert api.get(f"/api/patients/{pid}").json()["medidas"] == []
        ids = [api.post(f"/api/patients/{pid}/medidas", json={"pergunta": f"Pergunta {i}", "rotulo_min": "nada", "rotulo_max": "muito"}).json()["id"]
               for i in range(3)]
        assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Quarta"}).status_code == 409          # three at most
        assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": " "}).status_code == 422
        assert pac.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Minha"}).status_code == 403          # the psychologist asks
        assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {str(ids[0]): 4, str(ids[1]): 7}}).status_code == 200
        assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {str(ids[0]): 6}}).status_code == 200  # same day: replaced
        assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {"999": 6}}).status_code == 422
        assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {str(ids[0]): 12}}).status_code == 422
        ms = {m["id"]: m for m in pac.get(f"/api/patients/{pid}").json()["medidas"]}
        assert ms[ids[0]]["respostas"] == [{"data": "2026-10-05", "valor": 6}] and ms[ids[1]]["respostas"][0]["valor"] == 7
        api.patch(f"/api/medidas/{ids[2]}", json={"ativa": False})
        assert pac.post(f"/api/patients/{pid}/medidas/respostas", json={"respostas": {str(ids[2]): 3}}).status_code == 422  # paused
        assert api.post(f"/api/patients/{pid}/medidas", json={"pergunta": "Agora cabe"}).status_code == 200
        assert api.patch(f"/api/medidas/{ids[2]}", json={"ativa": True}).status_code == 409
        outra = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Marina Lopes")
        assert pac.post(f"/api/patients/{outra}/medidas/respostas", json={"respostas": {str(ids[0]): 1}}).status_code == 403
        marina = api.get(f"/api/patients/{outra}").json()["medidas"]                    # the example: 21 days answered
        assert len(marina) == 2 and len(marina[0]["respostas"]) >= 15
    finally:
        pac.__exit__(None, None, None)


def test_safety_plan_is_written_together(api):
    pac, pid = _paciente_entra(api, "Otávio Mendes", "otavio@teste.com")
    try:
        meu = pac.get(f"/api/patients/{pid}").json()["plano"]
        assert meu["campos"]["contatos"][0]["nome"] == "Lúcia (esposa)" and meu["atualizado_por"] == "psi"
        campos = {**meu["campos"], "estrategias": "Banho, padaria e três coisas do dia.",
                  "contatos": [{"nome": f"Pessoa {i}", "telefone": "(19) 90000-0000"} for i in range(9)] + [{"nome": "", "telefone": ""}],
                  "inventado": "fica de fora"}
        r = pac.put(f"/api/patients/{pid}/plano", json={"campos": campos}).json()
        assert r["atualizado_por"] == "pac" and len(r["campos"]["contatos"]) == 6 and "inventado" not in r["campos"]
        assert pac.put(f"/api/patients/{pid}/plano", json={"campos": "texto"}).status_code == 422
        outro = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Marina Lopes")
        assert pac.put(f"/api/patients/{outro}/plano", json={"campos": {}}).status_code == 403
        assert api.get(f"/api/patients/{pid}").json()["plano"]["campos"]["estrategias"] == "Banho, padaria e três coisas do dia."
        assert api.put(f"/api/patients/{outro}/plano", json={"campos": {"sinais": "Insônia antes das reuniões."}}).json()["atualizado_por"] == "psi"
        assert api.get("/api/appointments/" + str(_sessoes(api, outro)[-1]["id"])).json()["tem_plano"] is True
    finally:
        pac.__exit__(None, None, None)


def test_documents_the_patient_sees_and_the_ones_kept(api):
    pac, pid = _paciente_entra(api, "João Pedro Siqueira", "joao@teste.com")
    try:
        assert api.post(f"/api/patients/{pid}/documentos", json={"tipo": "receita", "texto": "x"}).status_code == 422
        assert api.post(f"/api/patients/{pid}/documentos", json={"tipo": "carta", "texto": " "}).status_code == 422
        carta = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "carta", "texto": "Rascunho de encaminhamento."}).json()["id"]
        decl = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": "Declaro que João..."}).json()["id"]
        meus = {d["id"] for d in pac.get(f"/api/patients/{pid}").json()["documentos"]}
        assert decl in meus and carta not in meus                                        # a letter starts kept
        d = pac.get(f"/api/documentos/{decl}").json()
        assert d["paciente"] == "João Pedro Siqueira" and d["assinatura"]["crp"] and d["marca"]["nome_consultorio"]
        assert pac.get(f"/api/documentos/{carta}").status_code == 404
        outro = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Marina Lopes")
        dela = api.post(f"/api/patients/{outro}/documentos", json={"tipo": "declaracao", "texto": "Declaro que Marina..."}).json()["id"]
        assert pac.get(f"/api/documentos/{dela}").status_code == 404
        assert pac.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": "x"}).status_code == 403
        assert len(api.get(f"/api/patients/{pid}").json()["documentos"]) == 3            # the example declaration too
    finally:
        pac.__exit__(None, None, None)


def test_receita_saude_list_and_cpf(api):
    r = api.get("/api/receita?mes=2026-10").json()
    assert r["mes"] == "2026-10" and r["linhas"] and r["faltam"] == len([x for x in r["linhas"] if not x["receita_em"]])
    sem = {x["nome"] for x in r["linhas"] if not x["cpf"]}
    assert sem <= {"Camila Ferraz", "Iara Teixeira"} and r["sem_cpf"] == len(sem)
    linha = next(x for x in r["linhas"] if not x["receita_em"])
    api.patch(f"/api/charges/{linha['id']}/receita", json={"emitido": True})
    assert api.get("/api/receita?mes=2026-10").json()["faltam"] == r["faltam"] - 1
    api.patch(f"/api/charges/{linha['id']}/receita", json={"emitido": False})
    assert api.get("/api/receita?mes=2026-10").json()["faltam"] == r["faltam"]
    assert api.get("/api/receita?mes=2026-08").json()["faltam"] == 0                    # August was done
    iara = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Iara Teixeira")
    assert api.patch(f"/api/patients/{iara}", json={"cpf": "111.111.111-11"}).status_code == 422
    assert api.patch(f"/api/patients/{iara}", json={"cpf": "123.456.789-00"}).status_code == 422
    p = api.patch(f"/api/patients/{iara}", json={"cpf": "529.982.247-25"}).json()
    assert p["cpf"] == "52998224725" and p["cpf_ok"] is True
    assert api.patch(f"/api/charges/999999/receita", json={"emitido": True}).status_code == 404


def test_overview_lists_what_is_left_to_do(api):
    recarregar_exemplo()
    api.get("/api/overview")  # the automations of the reloaded example (the trajectory alert below)
    pend = _pendencias()
    assert {i["titulo"] for i in pend["evolucao"]} == {"Escrever a evolução de Gustavo Ribeiro", "Escrever a evolução de Iara Teixeira"}
    assert len(pend["receita"]) == 1 and len(pend["pedido"]) == 1 and pend["registros"]
    gus = next(p for p in api.get("/api/patients").json() if p["nome"] == "Gustavo Ribeiro")
    assert gus["fora_trajetoria"] is True
    assert api.get(f"/api/patients/{gus['id']}").json()["trajetoria"] == {"inicio": 15, "atual": 13, "semanas": 6}
    assert any(a["titulo"] == "Gustavo Ribeiro está melhorando menos que o esperado" for a in api.get("/api/alerts").json())
    sala = api.get(f"/api/appointments/{_sessoes(api, gus['id'])[-1]['id']}").json()
    assert "checkin" in sala and "medidas" in sala and sala["tem_plano"] is False
    ses = next(a for a in api.get("/api/overview").json()["sessoes"] if a["nome"] == "Lucas Menezes")
    assert api.get(f"/api/appointments/{ses['id']}").json()["checkin"]["chegada"] == 4    # the example check-in


def test_a_new_contract_is_accepted_again(api):
    pac, pid = _paciente_entra(api, "Beatriz Andrade", "beatriz@teste.com")
    try:
        eu = pac.get(f"/api/patients/{pid}").json()
        assert eu["contrato_pendente"] is False and "minutos" in eu["contrato_texto"]
        api.put("/api/profile", json={"contrato_texto": "Sessões de {duracao} minutos. Novo combinado sobre férias."})
        eu = pac.get(f"/api/patients/{pid}").json()
        assert eu["contrato_pendente"] is True and eu["contrato_texto"] == "Sessões de 50 minutos. Novo combinado sobre férias."
        assert pac.patch(f"/api/patients/{pid}", json={"contrato": True}).json()["contrato_pendente"] is False
        em = api.get("/api/profile").json()["contrato_em"]
        api.put("/api/profile", json={"contrato_texto": "Sessões de {duracao} minutos. Novo combinado sobre férias."})  # the same text
        assert api.get("/api/profile").json()["contrato_em"] == em
        assert pac.patch(f"/api/patients/{pid}", json={"cpf": "529.982.247-25", "valor": 1}).json()["valor"] != 1  # only their own fields
    finally:
        api.put("/api/profile", json={"contrato_texto": ""})
        pac.__exit__(None, None, None)


def test_discharge_letter_and_the_message_three_months_later(api):
    from app import logic
    pac, pid = _paciente_entra(api, "Lia Carvalho", "lia2@teste.com")
    try:
        futuras = [a for a in _sessoes(api, pid) if a["inicio"] > "2026-10-05T13:00" and a["status"] in ("agendada", "confirmada")]
        assert futuras
        p = api.patch(f"/api/patients/{pid}", json={"status": "alta", "alta_mensagem": "Lia, foi bonito acompanhar você.", "alta_followup": True,
                                                    "alta_desmarcar": True}).json()
        assert p["alta_em"].startswith("2026-10-05") and p["alta_followup_em"] == "2027-01-03"
        assert all(a["status"] == "cancelada" for a in p["sessoes"] if a["id"] in {f["id"] for f in futuras})   # nothing left on the agenda
        assert all(c["status"] == "cancelada" for c in p["cobrancas"] if c["appointment_id"] in {f["id"] for f in futuras})
        eu = pac.get(f"/api/patients/{pid}").json()
        assert eu["alta_mensagem"] == "Lia, foi bonito acompanhar você." and eu["alta_followup_em"] is None
        os.environ["DIVA_NOW"] = "2027-01-03T10:00"
        try:
            with consultorio():
                logic.run_automations()
                logic.run_automations()
        finally:
            os.environ["DIVA_NOW"] = "2026-10-05T13:00"
        msgs = [m for m in api.get("/api/outbox").json() if m["origem"] == "alta" and m["patient_id"] == pid]
        assert len(msgs) == 1 and msgs[0]["texto"].startswith("Oi, Lia.")
        assert api.patch(f"/api/patients/{pid}", json={"status": "ativo"}).json()["alta_followup_em"] is None
    finally:
        pac.__exit__(None, None, None)


def test_posts_go_to_the_phone_for_half_an_hour(api):
    import base64
    png = "data:image/png;base64," + base64.b64encode(bytes.fromhex("89504e470d0a1a0a0000000d49484452")).decode()
    r = api.post("/api/posts/celular", json={"imagens": [png, png], "legenda": "Legenda do post"}).json()
    assert r["caminho"] == f"/p/{r['token']}" and r["expira_em_min"] == 30
    assert api.post("/api/posts/celular", json={"imagens": []}).status_code == 422
    assert api.post("/api/posts/celular", json={"imagens": ["data:image/jpeg;base64,AAAA"]}).status_code == 422
    with TestClient(main.app) as cel:                                                   # the phone, not logged in
        info = cel.get(f"/api/p/{r['token']}").json()
        assert info["n"] == 2 and info["legenda"] == "Legenda do post" and info["consultorio"]
        img = cel.get(f"/api/p/{r['token']}/1.png")
        assert img.status_code == 200 and img.headers["content-type"] == "image/png"
        assert cel.get(f"/api/p/{r['token']}/2.png").status_code == 404
        assert cel.get("/api/p/naoexiste").status_code == 404
        assert cel.post("/api/posts/celular", json={"imagens": [png]}).status_code == 401
    pac, _ = _paciente_entra(api, "Marina Lopes", "marina-post@teste.com")
    try:
        assert pac.post("/api/posts/celular", json={"imagens": [png]}).status_code == 403
    finally:
        pac.__exit__(None, None, None)


def test_video_room_introduces_the_two_and_passes_messages(api):
    from starlette.websockets import WebSocketDisconnect
    pac, pid = _paciente_entra(api, "João Pedro Siqueira", "joao-sala@teste.com")
    try:
        hoje = next(a for a in _sessoes(api, pid) if a["inicio"] == "2026-10-05T14:00")
        semana = next(a for a in _sessoes(api, pid) if a["inicio"] == "2026-10-12T14:00")
        outro = next(p["id"] for p in api.get("/api/patients").json() if p["nome"] == "Camila Ferraz")
        dela = next(a for a in _sessoes(api, outro) if a["inicio"].startswith("2026-10-05"))
        def recusa(cliente, aid):
            """The room accepts and closes at once with a code the browser can read (not a failed handshake)."""
            with cliente.websocket_connect(f"/api/sala/{aid}/ws") as w:
                with pytest.raises(WebSocketDisconnect) as e:
                    w.receive_json()
            return e.value.code
        with TestClient(main.app) as anon:
            assert recusa(anon, hoje["id"]) == 4401
        for aid in (dela["id"], semana["id"]):                                          # someone else's, or not today
            assert recusa(pac, aid) == 4403
        with api.websocket_connect(f"/api/sala/{hoje['id']}/ws") as psi:
            est = psi.receive_json()
            assert est["tipo"] == "estado" and est["papel"] == "psi" and est["outro"] is False and est["ice"][0]["urls"]
            assert est["retransmissao"] is False  # no TURN in the tests: the room's screen says so when the video does not come up
            with pac.websocket_connect(f"/api/sala/{hoje['id']}/ws") as eu:
                assert eu.receive_json() == {**est, "papel": "pac", "outro": True}
                assert psi.receive_json() == {"tipo": "chegou", "papel": "pac"}
                psi.send_json({"tipo": "oferta", "sdp": "v=0 oferta"})
                assert eu.receive_json() == {"tipo": "oferta", "sdp": "v=0 oferta", "de": "psi"}
                eu.send_json({"tipo": "inventado", "x": 1})                              # not passed on
                eu.send_json({"tipo": "resposta", "sdp": "v=0 resposta"})
                assert psi.receive_json() == {"tipo": "resposta", "sdp": "v=0 resposta", "de": "pac"}
                eu.send_text("não é json")
                eu.send_json({"tipo": "ice", "c": {"candidate": "x"}})
                assert psi.receive_json()["tipo"] == "ice"
                # the text chat: only the words go on (never kept); empty, too long or not text is dropped
                for ruim in ({"tipo": "chat", "texto": "  "}, {"tipo": "chat", "texto": "x" * 2001}, {"tipo": "chat", "texto": {"html": 1}}):
                    psi.send_json(ruim)
                psi.send_json({"tipo": "chat", "texto": "O link do questionário: navid.com.br/q", "html": "<b>x</b>"})
                assert eu.receive_json() == {"tipo": "chat", "texto": "O link do questionário: navid.com.br/q", "de": "psi"}
                eu.send_json({"tipo": "chat", "texto": "Recebi, obrigada!"})
                assert psi.receive_json() == {"tipo": "chat", "texto": "Recebi, obrigada!", "de": "pac"}
            assert psi.receive_json() == {"tipo": "saiu", "papel": "pac"}
    finally:
        pac.__exit__(None, None, None)


def test_review_fixes_hold(api):
    """What a review found: the draft notes, sessions that are over, bad types, a booking that fails half-way."""
    recarregar_exemplo()
    pac, pid = _paciente_entra(api, "João Pedro Siqueira", "joao-rev@teste.com")
    try:
        hoje = next(a for a in _sessoes(api, pid) if a["inicio"] == "2026-10-05T14:00")
        api.post(f"/api/appointments/{hoje['id']}/iniciar", json={})
        api.patch(f"/api/appointments/{hoje['id']}", json={"rascunho": "hipótese: conflito com o pai"})
        eu = pac.get(f"/api/patients/{pid}").json()
        assert all("rascunho" not in a for a in eu["sessoes"]) and "conflito com o pai" not in str(eu)
        r = pac.patch(f"/api/appointments/{hoje['id']}", json={"status": "sala_espera"}).json()
        assert "rascunho" not in r and "contato_emergencia" not in r
        feita = [a for a in _sessoes(api, pid) if a["status"] == "realizada"][-1]
        assert pac.patch(f"/api/appointments/{feita['id']}", json={"status": "confirmada"}).status_code == 409
        assert pac.patch(f"/api/appointments/{feita['id']}", json={"status": "cancelada"}).status_code == 409
        longe = next(a for a in _sessoes(api, pid) if a["inicio"] > "2026-10-10")
        assert pac.patch(f"/api/appointments/{longe['id']}", json={"status": "sala_espera"}).status_code == 409
        assert pac.patch(f"/api/appointments/{longe['id']}", json={"status": "confirmada"}).status_code == 200
        assert pac.post(f"/api/appointments/{hoje['id']}/checkin", json={"trazer": 123}).status_code == 422
        assert pac.put(f"/api/patients/{pid}/plano", json={"campos": {"contatos": 5}}).status_code == 422
        # the plan: a save made on an older version is refused
        v1 = pac.put(f"/api/patients/{pid}/plano", json={"campos": {"sinais": "um"}, "versao": 0}).json()["versao"]
        assert api.put(f"/api/patients/{pid}/plano", json={"campos": {"sinais": "dois"}, "versao": v1}).status_code == 200
        assert pac.put(f"/api/patients/{pid}/plano", json={"campos": {"sinais": "três"}, "versao": v1}).status_code == 409
        assert api.get(f"/api/patients/{pid}").json()["plano"]["campos"]["sinais"] == "dois"
    finally:
        pac.__exit__(None, None, None)
    with TestClient(main.app) as anon:
        url = f"/api/c/{SLUG['rafael']}/interesse"
        assert anon.post(url, json={"nome": ["x"], "telefone": "(11) 97777-0000", "aceite": True}).status_code == 422
        assert anon.post(url, json={"nome": "Ana", "telefone": "(11) 97777-0000", "aceite": True, "horario": 5}).status_code in (409, 422)
        assert anon.post(url, content=b'{"nome": "' + b"x" * (3 * 1024 * 1024) + b'"}', headers={"Content-Type": "application/json"}).status_code == 413
    antes = len(api.get("/api/patients").json())
    w = api.post("/api/waitlist", json={"nome": "Pessoa Repetir", "telefone": "11987654321"}).json()[-1]
    livre = api.get("/api/livres").json()["livres"][5]
    assert api.post(f"/api/waitlist/{w['id']}/agendar", json={"inicio": livre, "repetir": "abc"}).status_code == 422
    assert len(api.get("/api/patients").json()) == antes                             # nobody left behind
    from app import auth
    auth._tentativas.clear()


def test_example_data_from_earlier_versions_is_cleared_on_start(api):
    """A consultório created when new ones came with invented patients: on the next start they go, the settings stay."""
    with TestClient(main.app) as c:
        slug = c.post("/api/auth/criar-consultorio", json={"nome": "Bruno Lima", "email": "bruno@x.com", "senha": "12345678"}).json()["slug"]
        c.put("/api/profile", json={"crp": "06/55555", "cor": "#7FB59A"})
        with db.usar(central.caminho(slug)):
            antes = db.row("SELECT * FROM profile WHERE id = 1")
            exemplo.preencher()
            with db.tx() as tx:
                tx.execute("UPDATE profile SET nome = ?, crp = ?, cor = ?, email = ? WHERE id = 1", (antes["nome"], antes["crp"], antes["cor"], antes["email"]))
                tx.execute("UPDATE meta SET valor = 'exemplo' WHERE chave = 'modo'")
        assert len(c.get("/api/patients").json()) == 15
    with TestClient(main.app) as c:                                 # the server starts again
        assert c.post("/api/auth/entrar", json={"email": "bruno@x.com", "senha": "12345678"}).status_code == 200
        assert c.get("/api/patients").json() == [] and c.get("/api/overview").json()["kpis"]["recebido_mes"] == 0
        p = c.get("/api/profile").json()
        assert (p["nome"], p["crp"], p["cor"], p["modo"]) == ("Bruno Lima", "06/55555", "#7FB59A", "vazio")
    assert len(api.get("/api/patients").json()) > 0                # the test consultório (not marked as example) keeps its patients


def test_logo_is_kept_whole_and_shown_as_a_logo(api):
    logo = "data:image/png;base64," + "A" * 200
    r = api.put("/api/profile", json={"foto": logo, "foto_tipo": "logo"})
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["foto"] == auth.url_foto("foto", logo, SLUG["rafael"]) and p["foto_tipo"] == "logo"
    assert api.get("/api/me").json()["marca"]["foto_tipo"] == "logo"           # the menu, the invite and the phone show it whole
    assert api.get(f"/api/c/{SLUG['rafael']}").json()["foto_tipo"] == "logo"
    assert api.put("/api/profile", json={"foto_tipo": "banner"}).status_code == 422
    assert api.put("/api/profile", json={"foto_tipo": "foto"}).json()["foto_tipo"] == "foto"
    rosto = "data:image/jpeg;base64," + "B" * 200                              # the psychologist's own photo, apart from the icon
    p = api.put("/api/profile", json={"foto_psi": rosto}).json()
    assert p["foto_psi"] == auth.url_foto("foto_psi", rosto, SLUG["rafael"]) and p["foto"] == auth.url_foto("foto", logo, SLUG["rafael"])
    assert api.get(f"/api/c/{SLUG['rafael']}").json()["foto_psi"] == p["foto_psi"]
    assert api.put("/api/profile", json={"foto_psi": "data:text/html;base64,AAAA"}).status_code == 422
    assert api.put("/api/profile", json={"foto_psi": "javascript:alert(1)"}).json()["foto_psi"] == p["foto_psi"]  # never kept


def test_humanist_approach_has_its_wiki(api):
    w = api.get("/api/abordagens/humanista/wiki").json()
    assert w["titulo"] == "Abordagem Centrada na Pessoa" and len(w["secoes"]) >= 6 and w["fontes"]
    assert all(f[1].startswith("https://") for f in w["fontes"])
    tipos = {b["tipo"] for s in w["secoes"] for b in s["blocos"]}
    assert tipos <= {"p", "nota", "lista", "linha", "dados"}                  # only blocks the screen knows how to draw
    cat = {a["chave"]: a for a in api.get("/api/abordagens").json()}
    assert cat["humanista"]["wiki"] and not cat["tcc"]["wiki"]
    assert api.get("/api/abordagens/tcc/wiki").status_code == 404
    with TestClient(main.app) as anon:
        assert anon.get("/api/abordagens/humanista/wiki").status_code == 401  # not public


def test_behavior_analysis_is_named_as_skinners_and_has_its_wiki(api):
    cat = {a["chave"]: a for a in api.get("/api/abordagens").json()}
    ac = cat["comportamental"]                                               # the key stays, for the data already saved
    assert ac["curto"] == "Análise do Comportamento" and "Skinner" in ac["nome"] and ac["wiki"]
    assert "Registro de frequência" in ac["exemplos"]["registros"]
    w = api.get("/api/abordagens/comportamental/wiki").json()
    assert w["titulo"] == "Análise do Comportamento" and len(w["secoes"]) >= 6
    assert all(url == "" or url.startswith("https://") for _, url in w["fontes"])  # a book with no page of its own: no link
    assert {b["tipo"] for s in w["secoes"] for b in s["blocos"]} <= {"p", "nota", "lista", "linha", "dados"}
    texto = str(w)
    assert "Skinner (1953)" in texto and "Kohlenberg e Tsai" in texto and "Moreira e Medeiros" in texto and "Borges e Cassas" in texto
    form = [c["chave"] for c in abordagens.config("comportamental")["formulacao"]]
    assert {"alvos", "funcional", "linha_base", "repertorio", "plano"} <= set(form)   # the fields written before keep their place
    assert {"queixa", "historia_reforco", "motivacionais", "metas", "alta"} <= set(form)
    assert abordagens.registro_valido("comportamental", "frequencia", {"vezes": "3", "duracao": "10 min"})["vezes"] == "3"


def test_management_panel_adds_up(api):
    g = api.get("/api/gestao?periodo=3").json()
    assert g["periodo"] == "3" and len(g["serie"]) == 3
    with consultorio():
        pago = db.value("SELECT COALESCE(SUM(valor), 0) FROM charges WHERE pago_em >= ?", g["de"])
        realizadas = db.value("SELECT COUNT(*) FROM appointments WHERE status = 'realizada' AND inicio >= ? AND inicio <= ?", g["de"], db.iso(db.now()))
    assert g["dinheiro"]["recebido"] == pago and g["sessoes"]["realizadas"] == realizadas
    assert sum(m["recebido"] for m in g["serie"]) == pago                       # the months add up to the period
    assert 0 <= g["sessoes"]["ocupacao"] <= 1 and g["sessoes"]["horas_disponiveis"] > 0
    assert sum(c["n"] for c in g["mapa"]["celulas"]) >= realizadas
    assert api.get("/api/gestao?periodo=qualquer").json()["periodo"] == "6"
    p = api.put("/api/profile", json={"metas": {"receita_mensal": 15000, "sessoes_semana": 22}}).json()
    assert p["metas"] == {"receita_mensal": 15000.0, "sessoes_semana": 22}
    g = api.get("/api/gestao").json()
    assert g["dinheiro"]["meta_mes"] == 15000.0 and g["sessoes"]["limite_semana"] == 22
    assert api.put("/api/profile", json={"metas": {"sessoes_semana": 99}}).status_code == 422
    assert api.put("/api/profile", json={"metas": {"lucro": 1}}).status_code == 422
    api.put("/api/profile", json={"metas": {}})


def test_layout_choices_are_closed_lists_and_reach_the_patient(api):
    p = api.get("/api/profile").json()
    assert p["estilo"] == {"fonte": "atual", "cantos": "suaves", "densidade": "confortavel", "menu": "escuro", "pagina": "capa", "tema_paciente": "aparelho"}
    p = api.put("/api/profile", json={"estilo": {"fonte": "moderna", "pagina": "simples"}}).json()
    assert p["estilo"]["fonte"] == "moderna" and p["estilo"]["pagina"] == "simples" and p["estilo"]["menu"] == "escuro"  # the rest is kept
    assert api.put("/api/profile", json={"estilo": {"fonte": "comic-sans"}}).status_code == 422
    assert api.put("/api/profile", json={"estilo": {"cor_do_ceu": "azul"}}).status_code == 422
    assert api.get(f"/api/c/{SLUG['rafael']}").json()["estilo"]["pagina"] == "simples"  # the public page and the patient's phone see it
    api.put("/api/profile", json={"estilo": {"fonte": "atual", "pagina": "capa"}})


def test_the_consultorio_changes_its_address_and_the_old_one_still_leads_to_it(api):
    antigo = SLUG["rafael"]
    assert api.get("/api/endereco/disponivel?slug=www").json()["livre"] is False             # reserved
    assert api.get("/api/endereco/disponivel?slug=-x-").json()["livre"] is False             # format
    assert api.get("/api/endereco/disponivel?slug=espaco-lucia-prado").json()["motivo"].startswith("Esse endereço já é de outra clínica")
    assert api.get(f"/api/endereco/disponivel?slug={antigo}").json()["livre"] is True        # its own
    assert api.post("/api/endereco", json={"slug": "espaco-lucia-prado"}).status_code == 422
    p = api.post("/api/endereco", json={"slug": "rafaelmonteiro"}).json()
    assert p["slug"] == "rafaelmonteiro"
    assert api.get("/api/patients").status_code == 200                                      # still logged in (cookie renewed)
    assert api.get(f"/api/c/{antigo}").json()["slug"] == "rafaelmonteiro"                    # old links lead to the new address
    with TestClient(main.app) as c:
        assert c.post("/api/auth/entrar", json={"email": "rafael@exemplo.com.br", "senha": "senha-forte-1", "slug": antigo}).status_code == 200
        assert c.get("/api/auth/estado").json()["user"]["slug"] == "rafaelmonteiro"
        c.cookies.set("navid_sessao", c.cookies.get("navid_sessao").replace("rafaelmonteiro.", antigo + "."))
        assert c.get("/api/patients").status_code == 200                                     # a cookie from before the change still works
    with TestClient(main.app) as anon:                                                        # the subdomain names the consultório
        assert anon.get("/api/auth/estado", headers={"host": "rafaelmonteiro.localhost:8000"}).json()["host_slug"] == "rafaelmonteiro"
        assert anon.get("/api/auth/estado", headers={"host": f"{antigo}.localhost"}).json()["host_slug"] == "rafaelmonteiro"
        assert anon.get("/api/auth/estado", headers={"host": "ninguem.localhost"}).json()["host_slug"] is None
    with TestClient(main.app) as outro:                                                       # nobody else can take the old address
        r = outro.post("/api/auth/criar-consultorio", json={"nome": "Rafael Monteiro", "email": "outro@x.com", "senha": "12345678"})
        assert r.json()["slug"] not in (antigo, "rafaelmonteiro")
    p = api.post("/api/endereco", json={"slug": antigo}).json()                              # and it can go back
    assert p["slug"] == antigo and api.get("/api/c/rafaelmonteiro").json()["slug"] == antigo


def test_every_kind_of_cost_adds_up_month_by_month(api):
    with consultorio(), db.tx() as c:
        c.execute("DELETE FROM despesas")
        c.execute("DELETE FROM custos")
    novo = lambda **b: api.post("/api/custos", json=b)
    aluguel = novo(descricao="Aluguel da sala", categoria="aluguel", tipo="mensal", valor=2000, dia=10, inicio="2026-08",
                   passados_pagos=True).json()["custo_id"]
    novo(descricao="Anuidade CRP", categoria="crp", tipo="anual", valor="612,50", inicio="2026-03")
    note = novo(descricao="Notebook", categoria="equipamentos", tipo="parcelada", valor=500, parcelas=10, inicio="2026-09").json()["custo_id"]
    novo(descricao="Sala por hora (sábados)", categoria="sublocacao", tipo="por_sessao", valor=50)
    novo(descricao="Maquininha", categoria="taxas_pagamento", tipo="percentual", valor=3)
    assert novo(descricao="Papelaria", categoria="material", tipo="avulsa", valor=300, data="2026-10-02").status_code == 200

    out = api.get("/api/custos").json()
    assert out["mes"] == "2026-10" and {t["chave"] for t in out["tipos"]} >= {"mensal", "anual", "parcelada", "avulsa", "por_sessao", "percentual"}
    contas = {d["descricao"]: d for d in out["lancadas"]}
    assert set(contas) == {"Aluguel da sala", "Notebook", "Papelaria"}           # the CRP fee was in March
    assert contas["Aluguel da sala"]["data"] == "2026-10-10" and not contas["Aluguel da sala"]["paga"]
    assert contas["Notebook"]["parcela"] == "2 de 10" and contas["Papelaria"]["paga"]
    assert contas["Aluguel da sala"]["dedutivel"] and not contas["Notebook"]["dedutivel"]   # the category's suggestion
    calc = {c["tipo"]: c for c in out["calculados"]}
    assert calc["por_sessao"]["valor"] == 50 * out["realizadas"] and out["realizadas"] > 0
    assert calc["percentual"]["valor"] == round(0.03 * out["recebido"], 2) and calc["percentual"]["base"].startswith("3% de R$ ")
    assert out["total"] == round(2000 + 500 + 300 + calc["por_sessao"]["valor"] + calc["percentual"]["valor"], 2)
    assert api.get("/api/custos?mes=2026-03").json()["lancadas"][0]["valor"] == 612.5
    setembro = api.get("/api/custos?mes=2026-09").json()["lancadas"]
    assert {d["descricao"]: d["paga"] for d in setembro} == {"Aluguel da sala": True, "Notebook": False}  # paid before the app
    junho = {d["descricao"]: d for d in api.get("/api/custos?mes=2027-06").json()["lancadas"]}
    assert junho["Notebook"]["parcela"] == "10 de 10"
    assert "Notebook" not in {d["descricao"] for d in api.get("/api/custos?mes=2027-07").json()["lancadas"]}

    # the rent goes up: this month's bill follows, the paid ones stay; a bill adjusted by hand keeps its value
    assert api.put(f"/api/custos/{aluguel}", json={"valor": 2200}).status_code == 200
    por_mes = lambda m: {d["descricao"]: d for d in api.get(f"/api/custos?mes={m}").json()["lancadas"]}
    assert por_mes("2026-10")["Aluguel da sala"]["valor"] == 2200 and por_mes("2026-09")["Aluguel da sala"]["valor"] == 2000
    conta = por_mes("2026-10")["Aluguel da sala"]["id"]
    api.put(f"/api/despesas/{conta}", json={"valor": 2150, "paga": True})
    api.put(f"/api/custos/{aluguel}", json={"valor": 2300, "dia": 5})
    assert por_mes("2026-10")["Aluguel da sala"]["valor"] == 2150 and por_mes("2026-11")["Aluguel da sala"]["valor"] == 2300
    assert por_mes("2026-11")["Aluguel da sala"]["data"] == "2026-11-05"
    # a month waived is skipped and not created again; the rule ends in November
    api.delete(f"/api/despesas/{por_mes('2026-11')['Aluguel da sala']['id']}")
    assert "Aluguel da sala" not in por_mes("2026-11")
    api.post(f"/api/custos/{aluguel}/encerrar", json={"ultimo_mes": "2026-11"})
    assert "Aluguel da sala" not in por_mes("2026-12") and "Aluguel da sala" in por_mes("2026-10")
    regra = next(r for r in api.get("/api/custos").json()["regras"] if r["id"] == aluguel)
    assert regra["fim"] == "2026-11" and regra["ativa"]
    api.delete(f"/api/custos/{note}")                                           # written by mistake: gone with its bills
    assert "Notebook" not in por_mes("2026-10")

    # the management panel takes the costs out of what came in
    g = api.get("/api/gestao?periodo=3").json()
    d = g["dinheiro"]
    assert d["tem_custos"] and d["custos"] == round(sum(m["custos"] for m in g["serie"]), 2) > 0
    assert d["lucro"] == round(d["recebido"] - d["custos"], 2)
    assert d["custos_mes"] == api.get("/api/custos").json()["total"]
    assert {c["categoria"] for c in g["categorias"]} >= {"aluguel", "sublocacao", "material"}
    assert d["equilibrio"]["sessoes"] is None or d["equilibrio"]["sessoes"] > 0

    for ruim in ({"descricao": "x", "categoria": "nada", "tipo": "mensal", "valor": 1},
                 {"descricao": "x", "categoria": "aluguel", "tipo": "de vez em quando", "valor": 1},
                     {"descricao": "x", "categoria": "aluguel", "tipo": "intervalo", "valor": 1},
                     {"descricao": "x", "categoria": "limpeza", "tipo": "semanal", "valor": 1, "dias_semana": "sextou"},
                 {"descricao": "x", "categoria": "simples", "tipo": "percentual", "valor": 150},
                 {"descricao": "", "categoria": "aluguel", "tipo": "mensal", "valor": 1},
                 {"descricao": "x", "categoria": "aluguel", "tipo": "mensal", "valor": 1, "inicio": "1990-01"},
                 {"descricao": "x", "categoria": "cursos", "tipo": "parcelada", "valor": 1, "parcelas": 1}):
        assert novo(**ruim).status_code == 422, ruim
    assert api.get("/api/custos?mes=2026-13").status_code == 422
    assert api.put("/api/custos/9999", json={"valor": 1}).status_code == 404


def test_transcripts_need_both_acceptances_and_are_kept_encrypted(api, monkeypatch):
    from app import transcricao
    with consultorio():
        aid, pid = db.row("SELECT id, patient_id FROM appointments WHERE status = 'realizada' ORDER BY inicio DESC LIMIT 1").values()
        with db.tx() as c:
            c.execute("UPDATE profile SET transcricao = '{}' WHERE id = 1")   # never accepted
    assert api.post(f"/api/appointments/{aid}/transcricao", json={}).status_code == 409          # off in the consultório
    assert api.put("/api/transcricao", json={"ativa": True}).status_code == 422                 # not without the terms
    cfg = api.put("/api/transcricao", json={"ativa": True, "aceito": True, "retencao_dias": 90}).json()
    assert cfg["ativa"] and cfg["versao"] == cfg["versao_atual"] and cfg["aceite_em"] and len(cfg["termo"]) >= 4
    r = api.post(f"/api/appointments/{aid}/transcricao", json={})
    assert r.status_code == 409 and "autorizou" in r.json()["detail"]                            # the patient has not agreed
    assert api.get(f"/api/appointments/{aid}").json()["transcricao"]["motivo"]
    api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True})            # a signed paper term
    info = api.get(f"/api/patients/{pid}").json()["transcricao"]
    assert info["autorizada"] and info["via"] == "termo assinado"

    t = api.post(f"/api/appointments/{aid}/transcricao", json={}).json()
    assert t["ativa"] and t["motor"] == "navegador"
    tid = t["id"]
    api.post(f"/api/transcricoes/{tid}/trechos", json={"quem": "psi", "t_ms": 1000, "texto": "Como foi a sua semana?"})
    monkeypatch.setattr(transcricao, "transcrever", lambda audio, tipo: "Foi difícil, briguei com a minha mãe." if audio == b"som" else "")
    r = api.post(f"/api/transcricoes/{tid}/audio?quem=pac&t_ms=4000", content=b"som", headers={"Content-Type": "audio/webm;codecs=opus"})
    assert r.status_code == 200
    assert api.post(f"/api/transcricoes/{tid}/audio?quem=pac", content=b"som", headers={"Content-Type": "text/plain"}).status_code == 415
    assert api.post(f"/api/transcricoes/{tid}/trechos", json={"quem": "outro", "texto": "x"}).status_code == 422
    lida = api.get(f"/api/transcricoes/{tid}").json()
    assert [(x["quem"], x["texto"]) for x in lida["trechos"]] == [("psi", "Como foi a sua semana?"), ("pac", "Foi difícil, briguei com a minha mãe.")]
    assert lida["apagar_em"][:10] == "2027-01-03"                                                   # 90 days
    with consultorio():
        guardado = b"".join(r["texto"] for r in db.rows("SELECT texto FROM transcricao_trechos WHERE transcricao_id = ?", tid))
        assert b"semana" not in guardado and b"briguei" not in guardado                          # only ciphertext in the file
        assert db.value("SELECT COUNT(*) FROM chaves WHERE nome = 'transcricao'") == 1
        assert "Abriu a transcrição" in db.value("SELECT texto FROM activity ORDER BY id DESC LIMIT 1")
    assert (db.pasta() / "chave-mestra.key").exists()

    # the patient takes it back: the transcript stops and takes no more text
    api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": False})
    assert api.post(f"/api/transcricoes/{tid}/trechos", json={"quem": "psi", "texto": "mais"}).status_code == 409
    assert api.post(f"/api/appointments/{aid}/transcricao", json={}).status_code == 409
    assert not api.get(f"/api/patients/{pid}").json()["transcricao"]["agora"]
    assert len(api.get(f"/api/transcricoes/{tid}").json()["trechos"]) == 2                       # what was done stays until its date

    # the period ends: the daily cleanup takes it
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE transcricoes SET apagar_em = '2026-10-01T00:00' WHERE id = ?", (tid,))
            c.execute("DELETE FROM meta WHERE chave = 'limpeza'")
        logic.limpeza()
        assert db.value("SELECT COUNT(*) FROM transcricoes") == 0 and db.value("SELECT COUNT(*) FROM transcricao_trechos") == 0
    assert api.get(f"/api/transcricoes/{tid}").status_code == 404
    api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True})
    tid = api.post(f"/api/appointments/{aid}/transcricao", json={}).json()["id"]
    assert api.delete(f"/api/transcricoes/{tid}").status_code == 200 and api.get(f"/api/transcricoes/{tid}").status_code == 404
    api.put("/api/transcricao", json={"ativa": False})
    assert api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True}).status_code == 409


def test_full_agenda_keeps_the_whole_sign_up_on_the_waiting_list(api):
    fila = api.post("/api/waitlist", json={"nome": "Paula Reis", "telefone": "(11) 98888-1111", "preferencia": "Terça à tarde",
                                            "dados": {"email": "paula@x.com", "demanda": "Ansiedade no trabalho", "valor": "180", "senha": "x",
                                                     "disponibilidade": {"1": [12, 13]}, "modalidade": "presencial"}}).json()
    w = next(x for x in fila if x["nome"] == "Paula Reis")
    assert w["dados"] == {"email": "paula@x.com", "demanda": "Ansiedade no trabalho", "valor": "180", "disponibilidade": {"1": [12, 13]},
                          "modalidade": "presencial"}   # only the patient fields
    pid = api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).json()["patient_id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["email"], p["demanda"], p["valor"], p["status"]) == ("paula@x.com", "Ansiedade no trabalho", 180, "ativo")
    assert p["disponibilidade"] == {"1": [12, 13]} and p["modalidade"] == "presencial"
    assert all(x["id"] != w["id"] for x in api.get("/api/waitlist").json())
    assert api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).status_code == 404


def test_sign_up_has_address_contact_emergency_and_plan_type(api):
    base = {"nome": "Caio Lima", "telefone": "(11) 98765-4321", "cpf": "529.982.247-25", "cep": "86010-000", "rua": "Rua Professor João Cândido",
            "numero": "100", "complemento": "sala 2", "bairro": "Centro", "cidade": "Londrina", "uf": "pr", "pais": "Brasil",
            "contato_preferido": "email", "emergencia_nome": "Ana Lima", "emergencia_vinculo": "Mãe", "emergencia_telefone": "43988887777", "tipo": "convenio", "frequencia": "mensal",
            "genero": "Masculino", "estado_civil": "Casado(a)", "religiao": "Outra", "religiao_outra": "Taoísta", "profissao": "Engenheiro de software",
            "escolaridade": "Superior completo", "modalidade": "online", "disponibilidade": {"0": [18, 19, 20], "5": [8, 9, 99], "3": []}}
    for k, v in (("telefone", "987654321"), ("telefone", "11887654321"), ("telefone", ""), ("emergencia_telefone", "4398888777"), ("cpf", "111.111.111-12"), ("cep", "8601")):
        assert api.post("/api/patients", json={**base, k: v}).status_code == 422, (k, v)   # without the area code, the 9, or a valid CPF: not saved
    pid = api.post("/api/patients", json=base).json()["id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["telefone"], p["cpf"], p["cep"], p["uf"], p["numero"]) == ("11987654321", "52998224725", "86010000", "PR", "100")
    assert p["endereco"] == "Rua Professor João Cândido, 100, sala 2 - Centro - Londrina/PR - CEP 86010-000"
    assert (p["contato_preferido"], p["tipo"], p["frequencia"]) == ("email", "convenio", "mensal")
    assert (p["genero"], p["estado_civil"], p["religiao"], p["religiao_outra"], p["profissao"], p["escolaridade"]) == \
        ("Masculino", "Casado(a)", "Outra", "Taoísta", "Engenheiro de software", "Superior completo")
    assert p["modalidade"] == "online" and p["disponibilidade"] == {"0": [18, 19, 20], "5": [8, 9]}   # an hour out of the day is dropped
    assert p["contato_emergencia"] == "Ana Lima (Mãe), 43988887777" and p["emergencia_vinculo"] == "Mãe"          # the line the room and the safety plan show
    api.patch(f"/api/patients/{pid}", json={"tipo": "particular", "emergencia_telefone": "43977776666", "emergencia_nome": "Ana Lima", "emergencia_vinculo": "Outros", "numero": "200"})
    p = api.get(f"/api/patients/{pid}").json()
    assert p["tipo"] == "particular" and p["convenio"] == "" and p["contato_emergencia"] == "Ana Lima, 43977776666"
    api.patch(f"/api/patients/{pid}", json={"religiao": "Sem religião"})
    assert api.get(f"/api/patients/{pid}").json()["religiao_outra"] == ""        # the typed one goes with "Outra"
    assert p["endereco"].startswith("Rua Professor João Cândido, 200,")
    # someone abroad: the postal code and the state as written there, the phone with + and the country code
    api.patch(f"/api/patients/{pid}", json={"pais": "Portugal", "cep": "1000-001", "uf": "Lisboa", "cidade": "Lisboa", "rua": "Rua Augusta",
                                            "numero": "12", "bairro": "Baixa", "complemento": "", "telefone": "+351 912 345 678"})
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["telefone"], p["cep"], p["uf"]) == ("+351912345678", "1000-001", "Lisboa") and p["endereco"].endswith("1000-001 - Portugal")
    assert api.patch(f"/api/patients/{pid}", json={"telefone": "+3519"}).status_code == 422
    assert api.patch(f"/api/patients/{pid}", json={"telefone": "+55 11 98765-4321"}).status_code == 200   # +55 is Brazil: the DDD rule
    assert api.get(f"/api/patients/{pid}").json()["telefone"] == "11987654321"
    for ruim in ({"frequencia": "diaria"}, {"contato_preferido": "pombo"}, {"tipo": "outro"}, {"telefone": "1198765432"}, {"uf": "XX"}, {"modalidade": "drive-thru"}, {"emergencia_vinculo": "Vizinho"}, {"genero": "x"}, {"religiao": "Jedi"}, {"escolaridade": "MBA"}, {"estado_civil": "Enrolado"}, {"disponibilidade": {"9": [10]}}):
        assert api.patch(f"/api/patients/{pid}", json=ruim).status_code == 422, ruim
    assert api.post("/api/patients", json={"nome": "X", "frequencia": "anual", "telefone": "11987654321"}).status_code == 422
    assert not any(x["nome"] == "X" for x in api.get("/api/patients").json())


def test_sign_up_has_payment_day_and_method(api):
    base = {"nome": "Rita Gomes", "telefone": "11987654321"}
    pid = api.post("/api/patients", json={**base, "dia_pagamento": "10", "forma_pagamento": "pix"}).json()["id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["dia_pagamento"], p["forma_pagamento"]) == ("10", "pix")
    assert api.patch(f"/api/patients/{pid}", json={"dia_pagamento": "sessao", "forma_pagamento": "credito"}).status_code == 200
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["dia_pagamento"], p["forma_pagamento"]) == ("cada_sessao", "credito")   # the old "sessao" is "cada_sessao" now
    api.patch(f"/api/patients/{pid}", json={"dia_pagamento": "cada_sessao"})
    assert api.get(f"/api/patients/{pid}").json()["dia_pagamento"] == "cada_sessao"
    assert api.patch(f"/api/patients/{pid}", json={"dia_pagamento": "", "forma_pagamento": ""}).status_code == 200   # can be left blank
    for errado in ({"dia_pagamento": "32"}, {"dia_pagamento": "0"}, {"dia_pagamento": "amanhã"}, {"forma_pagamento": "boleto"}):
        assert api.post("/api/patients", json={**base, **errado}).status_code == 422, errado
    # from the waiting list, the payment choices come along
    fila = api.post("/api/waitlist", json={"nome": "Caio Prado", "telefone": "11987654321", "preferencia": "",
                                            "dados": {"dia_pagamento": "5", "forma_pagamento": "dinheiro"}}).json()
    w = next(x for x in fila if x["nome"] == "Caio Prado")
    pid = api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).json()["patient_id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert (p["dia_pagamento"], p["forma_pagamento"]) == ("5", "dinheiro")


def test_psychologist_edits_an_evolution(api):
    pid = api.post("/api/patients", json={"nome": "Leo Faria", "telefone": "11987654321"}).json()["id"]
    nid = api.post(f"/api/patients/{pid}/notes", json={"texto": "Primeira versão."}).json()["id"]
    assert api.patch(f"/api/notes/{nid}", json={"texto": "  Versão corrigida.  "}).status_code == 200
    assert api.get(f"/api/patients/{pid}").json()["notas"][0]["texto"] == "Versão corrigida."
    assert api.patch(f"/api/notes/{nid}", json={"texto": " "}).status_code == 422
    assert api.patch("/api/notes/999999", json={"texto": "x"}).status_code == 404


def test_uma_aba_desatualizada_nao_grava_no_prontuario_de_outro(api, tmp_path):
    """A draft thrown away in one tab, a new one for another patient, and the old tab still typing: its id is never given
    again (AUTOINCREMENT), and the editor says which note it opened, so the server answers 404/409 and B stays as it is."""
    from app import db
    a = api.post("/api/patients", json={"nome": "Ana Aba", "telefone": "11987654321"}).json()["id"]
    b = api.post("/api/patients", json={"nome": "Bruno Aba", "telefone": "11987654321"}).json()["id"]
    r = api.post(f"/api/patients/{a}/notes", json={"texto": "Rascunho de A.", "rascunho": True, "avulsa": True}).json()
    velha, criada = r["id"], r["criada_em"]
    assert api.delete(f"/api/notes/{velha}", params={"patient_id": a, "criada_em": criada}).status_code == 200
    nova = api.post(f"/api/patients/{b}/notes", json={"texto": "Rascunho de B.", "rascunho": True, "avulsa": True}).json()["id"]
    assert nova != velha
    # a draft editor left open while another tab finished it: its autosave never rewrites the finished evolution
    r = api.post(f"/api/patients/{a}/notes", json={"texto": "Rascunho.", "rascunho": True, "avulsa": True}).json()
    assert api.patch(f"/api/notes/{r['id']}", json={"texto": "Final da aba B.", "finalizar": True, "rascunho": True, "patient_id": a}).status_code == 200
    assert api.patch(f"/api/notes/{r['id']}", json={"texto": "Aba A atrasada.", "rascunho": True, "patient_id": a, "criada_em": r["criada_em"]}).status_code == 409
    assert next(x for x in api.get(f"/api/patients/{a}").json()["notas"] if x["id"] == r["id"])["texto"] == "Final da aba B."
    for corpo in ({"texto": "Evolução de A.", "patient_id": a, "criada_em": criada}, {"texto": "Evolução de A.", "finalizar": True, "patient_id": a}):
        assert api.patch(f"/api/notes/{velha}", json=corpo).status_code == 404
        # the same id with another owner (a file not migrated yet, or a request forged): 409, nothing written
        assert api.patch(f"/api/notes/{nova}", json=corpo).status_code == 409
    assert api.delete(f"/api/notes/{nova}", params={"patient_id": a}).status_code == 409
    assert api.delete(f"/api/notes/{nova}", params={"patient_id": b, "criada_em": "2020-01-01T00:00:00"}).status_code == 409
    nb = next(x for x in api.get(f"/api/patients/{b}").json()["notas"] if x["id"] == nova)
    assert (nb["texto"], nb["rascunho"]) == ("Rascunho de B.", 1)
    assert api.patch(f"/api/notes/{nova}", json={"texto": "B continua.", "patient_id": b, "criada_em": nb["criada_em"]}).status_code == 200
    assert api.patch(f"/api/notes/{nova}", json={"texto": "x", "patient_id": "abc"}).status_code == 422
    # a file from before: notes rebuilt with AUTOINCREMENT, the rows and their versions kept
    arq = tmp_path / "antigo.db"
    with db.usar(arq):
        db.value("SELECT 1")
    db._fechar(str(arq))
    import sqlite3
    c = sqlite3.connect(arq, isolation_level=None)
    c.execute("PRAGMA foreign_keys = OFF")
    c.execute("PRAGMA legacy_alter_table = ON")  # nota_versoes keeps pointing at "notes", as in a file of before
    sql = c.execute("SELECT sql FROM sqlite_master WHERE name = 'notes'").fetchone()[0]
    c.executescript(f"ALTER TABLE notes RENAME TO notes_velha; {sql.replace('AUTOINCREMENT', '')}; DROP TABLE notes_velha;")
    c.execute("INSERT INTO patients (id, nome, desde) VALUES (1, 'Antigo', '2026-01-01')")
    c.execute("INSERT INTO notes (id, patient_id, data, texto, criada_em) VALUES (7, 1, '2026-01-01', 'Velha.', '2026-01-01T10:00:00')")
    c.execute("INSERT INTO nota_versoes (note_id, texto, salva_em) VALUES (7, 'Antes.', '2026-01-01T09:00:00')")
    c.execute("INSERT INTO notes (id, patient_id, data, texto, criada_em, rascunho) VALUES (9, 1, '2026-01-02', '', '2026-01-02T10:00:00', 1)")
    c.execute("DELETE FROM notes WHERE id = 9")
    c.execute("INSERT INTO tasks (patient_id, titulo, enviada_em) VALUES (999999, 'órfã', '2026-01-01T10:00')")  # left by a delete made with the keys off
    c.execute("PRAGMA user_version = 1")
    c.close()
    with db.usar(arq):
        assert "AUTOINCREMENT" in db.value("SELECT sql FROM sqlite_master WHERE name = 'notes'")
        assert db.value("SELECT texto FROM notes WHERE id = 7") == "Velha."
        assert db.value("SELECT COUNT(*) FROM nota_versoes WHERE note_id = 7") == 1
        assert db.value("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name IN ('notes_patient', 'notes_appointment')") == 2
        with db.tx() as t:
            t.execute("DELETE FROM notes WHERE id = 7")
            novo = t.execute("INSERT INTO notes (patient_id, data, texto, criada_em) VALUES (1, '2026-01-03', 'Nova.', '2026-01-03T10:00:00')").lastrowid
        assert novo == 1008   # neither 7 (deleted now) nor 9 (deleted before the migration): the sequence starts past both
    db._fechar(str(arq))


def test_evolution_by_session_draft_versions_and_record(api):
    from app import db
    pid = api.post("/api/patients", json={"nome": "Nina Rocha", "telefone": "11987654321", "demanda": "Luto"}).json()["id"]
    agora = db.now()
    fut = (agora + timedelta(days=3)).replace(hour=7, minute=10).isoformat(timespec="minutes")
    passada = (agora - timedelta(days=2)).replace(hour=7, minute=10).isoformat(timespec="minutes")
    a_fut = api.post("/api/appointments", json={"patient_id": pid, "inicio": fut}).json()["ids"][0]
    a_pas = api.post("/api/appointments", json={"patient_id": pid, "inicio": passada}).json()["ids"][0]
    # a session that has not begun has no evolution yet
    assert api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": a_fut}).status_code == 409
    # one that happened: a draft, saved as it is typed, then finished
    nid = api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": a_pas}).json()["id"]
    assert api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": a_pas}).status_code == 409   # one per session
    api.patch(f"/api/notes/{nid}", json={"texto": "Falou da mãe."})
    n = next(x for x in api.get(f"/api/patients/{pid}").json()["notas"] if x["id"] == nid)
    assert n["rascunho"] == 1 and n["texto"] == "Falou da mãe."
    assert "Falou da mãe." not in api.get(f"/api/patients/{pid}/prontuario/montar").json()["texto"]   # drafts stay out
    api.patch(f"/api/notes/{nid}", json={"texto": "Falou da mãe.", "finalizar": True})
    # a finished one: editing keeps the old text
    assert api.delete(f"/api/notes/{nid}").status_code == 409
    api.patch(f"/api/notes/{nid}", json={"texto": "Falou da mãe e do pai."})
    n = next(x for x in api.get(f"/api/patients/{pid}").json()["notas"] if x["id"] == nid)
    assert n["rascunho"] == 0 and n["editada_em"] and n["finalizada_em"]
    assert [v["texto"] for v in api.get(f"/api/notes/{nid}/versoes").json()] == ["Falou da mãe."]
    # a loose record, and a draft can be thrown away
    av = api.post(f"/api/patients/{pid}/notes", json={"texto": "Ligação da irmã.", "avulsa": True}).json()["id"]
    lixo = api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "avulsa": True}).json()["id"]
    assert api.delete(f"/api/notes/{lixo}").status_code == 200
    # starting the session (from the agenda) opens its evolution
    assert api.post(f"/api/appointments/{a_fut}/iniciar", json={}).status_code == 200
    r = api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": a_fut})
    assert r.status_code == 200, r.text
    # the record, put together
    t = api.get(f"/api/patients/{pid}/prontuario/montar").json()["texto"]
    for parte in ("1. Identificação", "Nome: Nina Rocha", "2. Demanda e objetivos", "Luto", "3. Evolução", "Falou da mãe e do pai.",
                  "Ligação da irmã. ", "4. Encaminhamentos e encerramento", "5. Documentos emitidos"):
        assert parte.strip() in t, parte
    did = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "prontuario", "texto": t + "\n" + "x" * 9000}).json()["id"]
    d = api.get(f"/api/documentos/{did}").json()
    assert d["titulo"] == "Prontuário psicológico" and d["visivel"] == 0 and len(d["texto"]) > 9000
    assert av


def test_record_kept_for_oneself_never_reaches_the_psychologist(api):
    pac, pid = _paciente_entra(api, "Rafaela Souza", "rafaela-diario@teste.com")
    form = pac.get(f"/api/patients/{pid}").json()["config"]["registros"][0]
    campo = form["campos"][0]["chave"]
    antes = len(api.get(f"/api/patients/{pid}").json()["registros"])
    meu = pac.post(f"/api/patients/{pid}/registros", json={"tipo": form["chave"], "campos": {campo: "Só meu"}, "privado": True}).json()["id"]
    outro = pac.post(f"/api/patients/{pid}/registros", json={"tipo": form["chave"], "campos": {campo: "Também só meu"}, "privado": True}).json()["id"]
    assert len(pac.get(f"/api/patients/{pid}").json()["registros"]) >= 2
    psi = api.get(f"/api/patients/{pid}").json()
    assert len(psi["registros"]) == antes and all(r["id"] not in (meu, outro) for r in psi["registros"])
    assert api.patch(f"/api/registros/{meu}", json={"privado": False}).status_code == 404  # the psychologist can't touch it
    assert pac.patch(f"/api/registros/{meu}", json={"privado": False}).status_code == 200
    psi = api.get(f"/api/patients/{pid}").json()
    assert any(r["id"] == meu and not r["lido_em"] for r in psi["registros"])
    assert pac.delete(f"/api/registros/{meu}").status_code == 409  # sent, it stays
    assert pac.delete(f"/api/registros/{outro}").status_code == 200
    assert all(r["id"] != outro for r in pac.get(f"/api/patients/{pid}").json()["registros"])
    pac.__exit__(None, None, None)


def test_own_questionnaire_goes_to_the_app_and_comes_back(api):
    pac, pid = _paciente_entra(api, "Rafaela Souza", "rafaela-quest@teste.com")
    assert api.post("/api/questionarios", json={"titulo": "", "itens": [{"texto": "x"}]}).status_code == 422
    q = api.post("/api/questionarios", json={"titulo": "Como foi a semana", "sobre": "Acompanhamento semanal", "escala": "0a4",
                                             "itens": [{"texto": "Quanto a ansiedade atrapalhou?"}, {"texto": "O que mais pesou?", "tipo": "texto"}, {"texto": " "}]}).json()
    assert q["chave"].startswith("q") and len(q["itens"]) == 2 and q["itens"][1]["opcoes"] is None and q["max"] == 4
    assert pac.post("/api/questionarios", json={"titulo": "x", "itens": [{"texto": "y"}]}).status_code == 403
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": q["chave"]}).status_code == 200
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": q["chave"]}).status_code == 409  # already waiting
    mine = pac.get(f"/api/patients/{pid}").json()
    t = next(x for x in mine["tarefas"] if x["questionario"] == q["chave"])
    assert t["titulo"] == 'Responder o questionário "Como foi a semana"' and not t["feita_em"]
    assert q["chave"] in pac.get("/api/scales").json()
    assert pac.post(f"/api/patients/{pid}/scales", json={"tipo": q["chave"], "respostas": [7, "x"]}).status_code == 422
    r = pac.post(f"/api/patients/{pid}/scales", json={"tipo": q["chave"], "respostas": [3, "O trabalho"]}).json()
    assert r["pontos"] == 3
    psi = api.get(f"/api/patients/{pid}").json()
    e = next(x for x in psi["escalas"] if x["tipo"] == q["chave"])
    assert e["respostas"] == [3, "O trabalho"] and all(x["feita_em"] for x in psi["tarefas"] if x["questionario"] == q["chave"])
    assert api.patch(f"/api/questionarios/{q['chave'][1:]}", json={"itens": [{"texto": "Outra"}]}).status_code == 409  # answered: archive only
    assert api.patch(f"/api/questionarios/{q['chave'][1:]}", json={"arquivado": True}).json()["arquivado"]
    assert api.post(f"/api/patients/{pid}/questionarios", json={"chave": q["chave"]}).status_code == 404
    pac.__exit__(None, None, None)


def test_old_single_consultorio_joins_the_index(api):
    """A computer that ran the first version: its diva.db becomes the first consultório, nothing lost."""
    import sqlite3
    import tempfile as tf
    from app import auth
    pasta = tf.mkdtemp()
    old = sqlite3.connect(os.path.join(pasta, "diva.db"))
    old.executescript("CREATE TABLE profile (id INTEGER PRIMARY KEY, nome TEXT NOT NULL DEFAULT '', crp TEXT NOT NULL DEFAULT '', abordagem TEXT NOT NULL DEFAULT '', "
                      "email TEXT NOT NULL DEFAULT '', telefone TEXT NOT NULL DEFAULT '', valor_sessao REAL NOT NULL DEFAULT 160, duracao INTEGER NOT NULL DEFAULT 50, "
                      "chave_pix TEXT NOT NULL DEFAULT '', cidade TEXT NOT NULL DEFAULT '', antecedencia_cancelamento INTEGER NOT NULL DEFAULT 24, horarios TEXT NOT NULL DEFAULT '{}');"
                      "INSERT INTO profile (id, nome) VALUES (1, 'Velho Silva');"
                      "CREATE TABLE patients (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, nascimento TEXT, telefone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', "
                      "contato_emergencia TEXT NOT NULL DEFAULT '', demanda TEXT NOT NULL DEFAULT '', frequencia TEXT NOT NULL DEFAULT 'semanal', valor REAL NOT NULL DEFAULT 160, "
                      "escala TEXT NOT NULL DEFAULT 'PHQ-9', status TEXT NOT NULL DEFAULT 'ativo', desde TEXT NOT NULL, anamnese TEXT NOT NULL DEFAULT '', contrato_aceito_em TEXT);"
                      "INSERT INTO patients (nome, desde) VALUES ('Antigo', '2026-01-01');"
                      "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, nome TEXT NOT NULL, senha TEXT NOT NULL, "
                      "papel TEXT NOT NULL, patient_id INTEGER UNIQUE, criado_em TEXT NOT NULL, ultimo_acesso TEXT);")
    old.execute("INSERT INTO users (email, nome, senha, papel, criado_em) VALUES ('velho@x.com', 'Velho Silva', ?, 'psi', '2026-01-01T10:00')",
                (auth.hash_senha("senha-velha-1"),))
    old.commit()
    old.close()
    os.environ["DIVA_DB"] = os.path.join(pasta, "diva.db")
    db.close()
    central.close()
    with TestClient(main.app) as c:
        r = c.post("/api/auth/entrar", json={"email": "velho@x.com", "senha": "senha-velha-1"}).json()
        assert r["slug"] == "velho-silva"
        assert [p["nome"] for p in c.get("/api/patients").json()] == ["Antigo"]
        assert c.get("/api/patients").json()[0]["abordagem"] == "tcc"
