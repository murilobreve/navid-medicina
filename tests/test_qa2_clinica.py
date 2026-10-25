"""Wave 2 of the QA review, the clinic's screens: a series booked "a cada 15 dias" for someone who comes every week keeps
that step (Melhores horários, Encaixar) in the preview as in the booking, a frequency the server does not know is
refused, and the waiting list points to Agenda, Pedidos de horário (the tab's name) for someone who says they are
already a patient. The clock is Monday, 2026-10-05, 13:00."""
from fastapi.testclient import TestClient
import pytest

from app import agenda, central, db, main
from app.db import iso

SLUG: dict[str, str] = {}


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Moura", "crp": "06/777888", "email": "qa2-clinica@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        with consultorio():
            with db.tx() as cx:
                cx.execute("UPDATE profile SET agenda_pref = '{}', duracao = 50, horarios = ? WHERE id = 1",
                           ('{"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": []}',))
        agenda._cache.clear()
        yield c


def paciente(api, nome: str, telefone: str, frequencia: str = "semanal") -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": telefone, "demanda": "Ansiedade", "frequencia": frequencia})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def datas(pid: int) -> list[str]:
    with consultorio():
        return [x["inicio"] for x in db.rows("SELECT inicio FROM appointments WHERE patient_id = ? ORDER BY inicio", pid)]


def test_serie_com_frequencia_escolhida_na_tela(api):
    pid = paciente(api, "Rui Teles", "11987650001")
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-13T10:00", "repetir": 3, "frequencia": "quinzenal"})
    assert r.status_code == 200, r.text
    assert datas(pid) == ["2026-10-13T10:00", "2026-10-27T10:00", "2026-11-10T10:00"]
    # without it, the patient's own frequency, as before
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-14T15:00", "repetir": 2})
    assert r.status_code == 200, r.text
    assert "2026-10-14T15:00" in datas(pid) and "2026-10-21T15:00" in datas(pid)
    # the patient's record keeps its frequency
    with consultorio():
        assert db.value("SELECT frequencia FROM patients WHERE id = ?", pid) == "semanal"


def test_conferir_ve_as_datas_da_frequencia_escolhida(api):
    """The preview checks the dates the booking will use: a weekly patient booked "a cada 15 dias" on the free week of a
    quinzenal one has nothing left out, and the series goes in whole."""
    vera = paciente(api, "Vera Dias", "11987650003", "quinzenal")
    r = api.post("/api/appointments", json={"patient_id": vera, "inicio": "2026-10-20T16:00", "repetir": 3})
    assert r.status_code == 200, r.text
    assert datas(vera) == ["2026-10-20T16:00", "2026-11-03T16:00", "2026-11-17T16:00"]
    ivo = paciente(api, "Ivo Reis", "11987650004")
    corpo = {"patient_id": ivo, "inicio": "2026-10-13T16:00", "repetir": 4}
    r = api.post("/api/agenda/conferir", json={**corpo, "frequencia": "quinzenal"})
    assert r.status_code == 200, r.text
    assert [d["inicio"] for d in r.json()["datas"]] == ["2026-10-13T16:00", "2026-10-27T16:00", "2026-11-10T16:00", "2026-11-24T16:00"]
    assert not any(d["tipo"] for d in r.json()["datas"])
    # without it, the patient's own (weekly): every other date is Vera's
    r = api.post("/api/agenda/conferir", json=corpo)
    assert [d["inicio"][:10] for d in r.json()["datas"] if d["firme"]] == ["2026-10-20", "2026-11-03"]
    r = api.post("/api/appointments", json={**corpo, "frequencia": "quinzenal"})
    assert r.status_code == 200 and r.json()["puladas"] == [], r.text
    assert datas(ivo) == ["2026-10-13T16:00", "2026-10-27T16:00", "2026-11-10T16:00", "2026-11-24T16:00"]
    # and the reverse: "toda semana" for someone who comes every 15 days
    r = api.post("/api/agenda/conferir", json={"patient_id": vera, "inicio": "2026-10-21T08:00", "repetir": 3, "frequencia": "semanal"})
    assert [d["inicio"] for d in r.json()["datas"]] == ["2026-10-21T08:00", "2026-10-28T08:00", "2026-11-04T08:00"]


def test_frequencia_desconhecida_recusada(api):
    pid = paciente(api, "Sara Lins", "11987650002")
    for f in ("diaria", ["quinzenal"], {"a": 1}):
        r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-15T09:00", "repetir": 4, "frequencia": f})
        assert r.status_code == 422 and "frequência" in r.json()["detail"]
        r = api.post("/api/agenda/conferir", json={"patient_id": pid, "inicio": "2026-10-15T09:00", "repetir": 4, "frequencia": f})
        assert r.status_code == 422 and "frequência" in r.json()["detail"]
    assert datas(pid) == []


def test_espera_de_quem_diz_ser_paciente_aponta_para_pedidos_de_horario(api):
    with consultorio():
        with db.tx() as cx:
            wid = cx.execute("INSERT INTO waitlist (nome, telefone, criado_em, origem, tipo, frequencia) VALUES (?, ?, ?, 'pagina', 'recorrente', 'unica')",
                             ("Téo Prado", "11900007777", iso(db.now()))).lastrowid
    r = api.post(f"/api/waitlist/{wid}/agendar", json={"inicio": "2026-10-16T11:00"})
    assert r.status_code == 409 and "Agenda, Pedidos de horário" in r.json()["detail"]
    r = api.post(f"/api/waitlist/{wid}/cadastrar", json={})
    assert r.status_code == 409 and "Agenda, Pedidos de horário" in r.json()["detail"]
