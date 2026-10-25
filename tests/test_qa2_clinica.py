"""Wave 2 of the QA review, the clinic's screens: a series booked "a cada 15 dias" for someone who comes every week keeps
that step (Melhores horários, Encaixar), a frequency the server does not know is refused, and the waiting list points to
Agenda, Pedidos de horário (the tab's name) for someone who says they are already a patient. The clock is Monday,
2026-10-05, 13:00."""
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


def test_frequencia_desconhecida_recusada(api):
    pid = paciente(api, "Sara Lins", "11987650002")
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-15T09:00", "repetir": 4, "frequencia": "diaria"})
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
