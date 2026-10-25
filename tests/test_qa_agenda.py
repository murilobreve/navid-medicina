"""The agenda after the QA review: a session on a date already gone is recorded as done, without a message nor an
overdue charge at once; a second click on the same new time changes nothing; who confirmed, who called off; undoing a
missed or cancelled session; what the screens say about the message to the patient; the patient's other sessions when
booking; a fixed time moving over a holiday; editing a block and one day of a repeating event; the suggestions' cache
that a note or a reminder doesn't throw away. The clock is Monday, 2026-10-05, 13:00."""
from fastapi.testclient import TestClient
import pytest

from app import agenda, central, db, main
from app.db import iso, log

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/555666", "email": "qa-agenda@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        with consultorio():
            with db.tx() as cx:
                cx.execute("UPDATE profile SET agenda_pref = '{}', duracao = 50, antecedencia_cancelamento = 24, horarios = ? WHERE id = 1",
                           ('{"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": ["12:00", "13:00"]}',))
        agenda._cache.clear()
        yield c


def paciente(api, nome: str, telefone: str = "11987654321", frequencia: str = "semanal") -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": telefone, "demanda": "Ansiedade", "frequencia": frequencia})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def marcar(api, pid: int, inicio: str, **kw) -> dict:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def outbox(pid: int) -> list[dict]:
    with consultorio():
        return db.rows("SELECT * FROM outbox WHERE patient_id = ? AND origem = 'agenda' ORDER BY id", pid)  # the welcome message aside


def cobranca(aid: int) -> dict:
    with consultorio():
        return db.row("SELECT * FROM charges WHERE appointment_id = ?", aid)


def atividade(trecho: str) -> list[dict]:
    with consultorio():
        return db.rows("SELECT * FROM activity WHERE texto LIKE ? ORDER BY id", f"%{trecho}%")


def test_data_que_ja_passou_registra_a_sessao_sem_mensagem_nem_cobranca_vencida(api):
    pid = paciente(api, "Gustavo Passado")
    # booked as usual on an old date (an import, another screen): no "sua sessão ficou para..." about a day gone
    marcar(api, pid, "2026-09-30T15:00")
    assert outbox(pid) == []
    # recorded as done: no message, and due from today (not overdue, so the collection doesn't go out at once)
    r = marcar(api, pid, "2026-10-01T15:00", realizada=True, repetir=8)
    assert len(r["ids"]) == 1 and r["aviso"] is None and outbox(pid) == []
    s = api.get(f"/api/appointments/{r['ids'][0]}").json()
    assert s["status"] == "realizada"
    assert cobranca(r["ids"][0])["vencimento"] == "2026-10-05"
    assert atividade("Registrou a sessão de Gustavo Passado")
    assert api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-20T15:00", "realizada": True}).status_code == 422
    # a future one still gets its message, and the screen learns who sends it (no WhatsApp here: the psychologist)
    r = marcar(api, pid, "2026-10-20T15:00")
    assert r["aviso"]["automatico"] is False and r["aviso"]["telefone"] == "11987654321" and r["aviso"]["outbox_id"] == outbox(pid)[-1]["id"]


def test_dois_cliques_no_mesmo_horario_remarcam_uma_vez(api):
    pid = paciente(api, "Rafaela Dupla")
    aid = marcar(api, pid, "2026-10-26T09:00")["ids"][0]
    api.post(f"/api/outbox/{outbox(pid)[-1]['id']}/enviada", json={})  # the patient got the first time: a new one is "remarcada"
    antes = len(outbox(pid))
    r1 = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-28T16:00"})
    r2 = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-28T16:00"})
    assert r1.status_code == r2.status_code == 200
    assert r1.json()["aviso"]["texto"].startswith("Oi, Rafaela. Sua sessão foi remarcada") and r2.json()["aviso"] is None
    assert len(outbox(pid)) == antes + 1 and len(atividade("Remarcou a sessão de Rafaela Dupla")) == 1


def test_confirmacao_do_psicologo_e_estados_que_nao_voltam(api):
    pid = paciente(api, "Carla Confirma")
    aid = marcar(api, pid, "2026-10-27T10:00")["ids"][0]
    r = api.patch(f"/api/appointments/{aid}", json={"status": "confirmada"})
    assert r.status_code == 200 and r.json()["confirmada_por"] == "Lívia Prado"  # the drawer: "Confirmada por Lívia Prado"
    assert atividade("Marcou a sessão de Carla Confirma") and not atividade("Confirmou a sessão de terça, 27/10")
    # a new time asks for a new confirmation, by whoever gives it
    outra = marcar(api, pid, "2026-10-29T10:00")["ids"][0]
    api.patch(f"/api/appointments/{outra}", json={"status": "confirmada"})
    assert api.patch(f"/api/appointments/{outra}", json={"inicio": "2026-10-29T15:00"}).json()["confirmada_por"] == ""
    with consultorio():
        assert db.value("SELECT tipo FROM activity WHERE texto LIKE '%Carla Confirma%como confirmada%'") == "psi"
    # a session ahead can't be a missed one; a missed one isn't reopened by a stray "confirmada"
    assert api.patch(f"/api/appointments/{aid}", json={"status": "faltou"}).status_code == 409
    passada = marcar(api, pid, "2026-10-02T10:00")["ids"][0]
    assert api.patch(f"/api/appointments/{passada}", json={"status": "faltou"}).status_code == 200
    r = api.patch(f"/api/appointments/{passada}", json={"status": "confirmada"})
    assert r.status_code == 409 and "falta" in r.json()["detail"]


def test_desfazer_falta_e_cancelamento(api):
    pid = paciente(api, "Davi Desfaz")
    passada = marcar(api, pid, "2026-10-01T11:00")["ids"][0]
    api.patch(f"/api/appointments/{passada}", json={"status": "faltou"})
    r = api.patch(f"/api/appointments/{passada}", json={"status": "reabrir"})
    assert r.status_code == 200 and r.json()["status"] == "agendada" and atividade("Desfez a falta da sessão de Davi Desfaz")
    # cancelled by the psychologist: the charge comes back, and the unsent message about it goes away
    aid = marcar(api, pid, "2026-10-21T11:00")["ids"][0]
    r = api.patch(f"/api/appointments/{aid}", json={"status": "cancelada", "por": "psi"})
    assert r.json()["aviso"]["texto"].startswith("Oi, Davi. A sua sessão") and cobranca(aid)["cancelada_em"]
    assert any(o["assunto"] == "Sessão desmarcada" for o in outbox(pid))
    assert api.patch(f"/api/appointments/{aid}", json={"status": "reabrir"}).json()["status"] == "agendada"
    assert cobranca(aid)["cancelada_em"] is None and not any(o["assunto"] == "Sessão desmarcada" for o in outbox(pid))
    # the time was taken meanwhile: no undo
    api.patch(f"/api/appointments/{aid}", json={"status": "cancelada", "por": "psi"})
    outro = paciente(api, "Elisa Ocupa")
    marcar(api, outro, "2026-10-21T11:00")
    r = api.patch(f"/api/appointments/{aid}", json={"status": "reabrir"})
    assert r.status_code == 409 and "Elisa Ocupa" in r.json()["detail"]
    # only a missed, cancelled or hand-recorded one goes back
    viva = marcar(api, pid, "2026-10-22T11:00")["ids"][0]
    assert api.patch(f"/api/appointments/{viva}", json={"status": "reabrir"}).status_code == 409
    feita = marcar(api, pid, "2026-10-01T17:00", realizada=True)["ids"][0]
    assert api.patch(f"/api/appointments/{feita}", json={"status": "reabrir"}).json()["status"] == "agendada"


def test_psicologo_registra_que_o_paciente_desmarcou(api):
    pid = paciente(api, "Fábio Avisa")
    perto = marcar(api, pid, "2026-10-06T09:00")["ids"][0]      # 20 hours ahead, the rule is 24
    r = api.patch(f"/api/appointments/{perto}", json={"status": "cancelada", "por": "pac"})
    assert r.status_code == 200 and cobranca(perto)["cancelada_em"] is None
    assert atividade("Registrou que Fábio Avisa desmarcou") and "continua cobrada" in r.json()["aviso"]["texto"]
    with consultorio():  # the psychologist isn't alerted about their own record
        assert not db.value("SELECT 1 FROM alerts WHERE titulo LIKE 'Fábio desmarcou%'")
    perdoa = marcar(api, pid, "2026-10-06T10:00")["ids"][0]
    api.patch(f"/api/appointments/{perdoa}", json={"status": "cancelada", "por": "pac", "cobrar": False})
    assert cobranca(perdoa)["cancelada_em"] and atividade("sem cobrança desta vez")
    # a second click on Desmarcar sends nothing twice
    longe = marcar(api, pid, "2026-10-30T10:00")["ids"][0]
    api.patch(f"/api/appointments/{longe}", json={"status": "cancelada"})
    n = len(outbox(pid))
    assert api.patch(f"/api/appointments/{longe}", json={"status": "cancelada"}).status_code == 409 and len(outbox(pid)) == n


def test_registrar_como_realizada_e_cobranca_na_semana(api):
    pid = paciente(api, "Gabi Presencial")
    aid = marcar(api, pid, "2026-10-02T16:00")["ids"][0]
    assert api.patch(f"/api/appointments/{aid}", json={"status": "realizada"}).json()["status"] == "realizada"
    futura = marcar(api, pid, "2026-10-09T16:00")["ids"][0]
    assert api.patch(f"/api/appointments/{futura}", json={"status": "realizada"}).status_code == 409
    semana = api.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-11").json()
    s = next(x for x in semana["sessoes"] if x["id"] == futura)
    assert s["cobranca"] == {"valor": 160, "estado": "aberta", "convenio": False}


def test_conferir_mostra_as_outras_sessoes_e_o_horario_fixo(api):
    pid = paciente(api, "Otávio Fixo")
    marcar(api, pid, "2026-10-12T15:00", repetir=4)
    c = api.post("/api/agenda/conferir", json={"patient_id": pid, "inicio": "2026-10-12T16:00", "repetir": 4}).json()
    assert c["zap_auto"] is False
    assert c["ja_tem"]["fixo"] == "segundas às 15h" and c["ja_tem"]["de_inicio"] == "2026-10-12T15:00"
    assert [o["inicio"][:10] for o in c["ja_tem"]["outras"]] == ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02"]
    # booking at the fixed time itself is not "another" session; nothing ahead, nothing to say
    assert api.post("/api/agenda/conferir", json={"patient_id": pid, "inicio": "2026-11-09T15:00"}).json()["ja_tem"] is None
    novo = paciente(api, "Hugo Novo")
    assert api.post("/api/agenda/conferir", json={"patient_id": novo, "inicio": "2026-10-12T16:00"}).json()["ja_tem"] is None


def test_horario_fixo_que_muda_para_um_feriado_fica_sem_sessao_nesse_dia(api):
    pid = paciente(api, "Lia Feriado")
    ids = marcar(api, pid, "2026-10-27T08:00", repetir=3)["ids"]      # Tuesdays: 27/10, 03/11, 10/11
    corpo = {"patient_id": pid, "de_inicio": "2026-10-27T08:00", "para_inicio": "2026-10-26T17:00"}   # to Mondays: 02/11 is Finados
    sim = api.post("/api/agenda/mover-serie", json={**corpo, "simular": True}).json()
    assert sim == {"movidas": 2, "primeira": "2026-10-26T17:00", "feriados": [{"inicio": "2026-11-02T17:00", "feriado": "Finados"}]}
    assert {a["inicio"] for a in api.get(f"/api/patients/{pid}").json()["sessoes"]} == {"2026-10-27T08:00", "2026-11-03T08:00", "2026-11-10T08:00"}
    r = api.post("/api/agenda/mover-serie", json=corpo).json()
    assert r["movidas"] == 2 and r["feriados"] == sim["feriados"] and r["aviso"]["automatico"] is False
    sessoes = {a["id"]: (a["inicio"], a["status"]) for a in api.get(f"/api/patients/{pid}").json()["sessoes"]}
    assert sessoes[ids[1]] == ("2026-11-02T17:00", "cancelada") and cobranca(ids[1])["cancelada_em"]
    assert sessoes[ids[0]] == ("2026-10-26T17:00", "agendada") and sessoes[ids[2]] == ("2026-11-09T17:00", "agendada")
    assert "Finados" in outbox(pid)[-1]["texto"]


def test_editar_um_bloqueio(api):
    b = api.post("/api/blocks", json={"inicio": "2026-11-10T08:00", "fim": "2026-11-12T20:00", "motivo": "Férias"}).json()["id"]
    r = api.post("/api/blocks", json={"id": b, "inicio": "2026-11-10T08:00", "fim": "2026-11-13T20:00", "motivo": "Férias na praia"})
    assert r.status_code == 200 and r.json()["id"] == b
    bloqueios = api.get("/api/appointments?inicio=2026-11-09&fim=2026-11-15").json()["bloqueios"]
    assert [(x["id"], x["fim"], x["motivo"]) for x in bloqueios] == [(b, "2026-11-13T20:00", "Férias na praia")]
    assert api.post("/api/blocks", json={"id": 99999, "inicio": "2026-11-10T08:00", "fim": "2026-11-10T09:00"}).status_code == 404


def test_editar_so_um_dia_ou_dali_em_diante_de_um_evento_que_se_repete(api):
    base = {"titulo": "Supervisão", "tipo": "consultorio", "repete": "semanal", "bloqueia": True}
    eid = api.post("/api/eventos", json={**base, "inicio": "2026-10-07T14:00", "fim": "2026-10-07T15:00"}).json()["id"]
    # opened on 21/10 and moved to Thursday, only that day
    r = api.put(f"/api/eventos/{eid}", json={**base, "inicio": "2026-10-22T14:00", "fim": "2026-10-22T15:00", "dia": "2026-10-21", "escopo": "dia"})
    assert r.status_code == 200 and r.json()["id"] != eid
    dias = [o["data"] for o in api.get("/api/eventos?de=2026-10-05&ate=2026-11-01").json() if o["titulo"] == "Supervisão"]
    assert dias == ["2026-10-07", "2026-10-14", "2026-10-22", "2026-10-28"]
    # from 28/10 on, an hour later; the earlier days stay
    api.put(f"/api/eventos/{eid}", json={**base, "inicio": "2026-10-28T16:00", "fim": "2026-10-28T17:00", "dia": "2026-10-28", "escopo": "seguintes"})
    occ = [(o["data"], o["inicio"][11:]) for o in api.get("/api/eventos?de=2026-10-05&ate=2026-11-08").json() if o["titulo"] == "Supervisão"]
    assert occ == [("2026-10-07", "14:00"), ("2026-10-14", "14:00"), ("2026-10-22", "14:00"), ("2026-10-28", "16:00"), ("2026-11-04", "16:00")]
    # all of them, from one of its days: the series keeps its first day and moves by as much as that day moved
    api.put(f"/api/eventos/{eid}", json={**base, "inicio": "2026-10-15T09:00", "fim": "2026-10-15T10:00", "repete_ate": "2026-10-27", "dia": "2026-10-14", "escopo": "todos"})
    ev = api.get(f"/api/eventos/{eid}").json()
    assert ev["inicio"] == "2026-10-08T09:00" and ev["repete_ate"] == "2026-10-27" and "2026-10-22" in ev["excecoes"]
    # deleting from a day on ends the series the day before
    api.delete(f"/api/eventos/{eid}?dia=2026-10-15&seguintes=true")
    assert api.get(f"/api/eventos/{eid}").json()["repete_ate"] == "2026-10-14"


def test_sugestoes_nao_recalculam_por_um_registro_do_dia(api, monkeypatch):
    agenda._cache.clear()
    contas = []
    original = agenda._calcular_sugestoes
    monkeypatch.setattr(agenda, "_calcular_sugestoes", lambda: contas.append(1) or original())
    with consultorio():
        agenda.sugestoes()
        with db.tx() as c:
            log(c, "auto", "Navid", "Lembrete para alguém.")   # a reminder sent, a note saved: the agenda is the same
        agenda.sugestoes()
        assert len(contas) == 1
        with db.tx() as c:
            c.execute("UPDATE appointments SET status = 'faltou' WHERE id = (SELECT MIN(id) FROM appointments)")
        agenda.sugestoes()
        assert len(contas) == 2
    # the tabs' counts alone, without building the week
    r = api.get("/api/agenda/semana?inicio=2026-10-05&fim=2026-10-05&resumo=true").json()
    assert set(r) == {"resumo"} and set(r["resumo"]) == {"pedidos", "sugestoes", "top"}


def test_conflitos_propoem_antes_e_nao_repetem_o_horario(api):
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE appointments SET status = 'cancelada' WHERE inicio >= '2026-10-12' AND inicio < '2026-10-19'")
    a, b = paciente(api, "Iara Conflito", "11911112222"), paciente(api, "Júlia Conflito", "11933334444")
    with consultorio():
        with db.tx() as c:  # both on the holiday of 12/10, straight into the file
            for pid, hora in ((a, "09:00"), (b, "10:00")):
                c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'agendada')", (pid, f"2026-10-12T{hora}"))
    agenda._cache.clear()
    sug = [s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if s["tipo"] == "conflito" and s["paciente"]["id"] in (a, b)]
    assert len(sug) == 2
    for s in sug:
        assert s["acoes"][0]["tipo"] == "whatsapp" and s["acoes"][0]["texto"].startswith(f"Oi, {s['paciente']['nome'].split()[0]}.")
    primeiras = [next(x["inicio"] for x in s["acoes"] if x["tipo"] == "remarcar") for s in sug]
    assert primeiras[0] != primeiras[1]
