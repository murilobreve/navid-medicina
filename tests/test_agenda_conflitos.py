"""The agenda warns, it never forbids: a session over another one (or over a block, an event, outside the clinic's
hours) goes in once the psychologist confirms (`forcar`), moving or changing the length too; deleting a session booked
by mistake (never one with an evolution or a payment: those are called off); ending a session any time, even a minute
in; opening one early, late or on top of another; a session started right now ("Abrir outra sessão agora"); and the
patient's way out (/auth/sair)."""
import pytest
from fastapi.testclient import TestClient

from app import central, db, main

EMAIL = "conflitos@exemplo.com.br"
SLUG = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Nunes", "crp": "06/112233", "email": EMAIL, "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


def _paciente(api, nome: str) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "demanda": "Ansiedade"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _marca(api, pid: int, inicio: str, **extra) -> int:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "duracao": 50, **extra})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def _sql(q: str, *args):
    with db.usar(central.caminho(SLUG["s"])), db.tx() as c:
        c.execute(q, args)


def test_marcar_por_cima_de_outra_sessao_avisa_e_aceita_confirmado(api):
    ana, bruno = _paciente(api, "Ana Lima"), _paciente(api, "Bruno Reis")
    _marca(api, ana, "2026-10-13T15:00")
    r = api.post("/api/appointments", json={"patient_id": bruno, "inicio": "2026-10-13T15:20", "duracao": 50})
    assert r.status_code == 409 and "Já existe a sessão de Ana Lima às 15:00" in r.json()["detail"]
    # the screen's check says it before: taken, with the reason to show
    conf = api.post("/api/agenda/conferir", json={"patient_id": bruno, "inicio": "2026-10-13T15:20"}).json()["datas"][0]
    assert conf["firme"] and conf["tipo"] == "sessao"
    aid = _marca(api, bruno, "2026-10-13T15:20", forcar=True)
    lista = api.get("/api/appointments?inicio=2026-10-13&fim=2026-10-13").json()["sessoes"]
    assert {s["id"] for s in lista if s["inicio"].startswith("2026-10-13T15")} >= {aid}
    # a series forced on its first date never doubles every later one: those taken are left out
    _marca(api, ana, "2026-10-20T15:00")
    r = api.post("/api/appointments", json={"patient_id": bruno, "inicio": "2026-10-13T15:30", "duracao": 50, "repetir": 2, "forcar": True})
    assert r.status_code == 200 and len(r.json()["ids"]) == 1 and r.json()["puladas"][0]["inicio"].startswith("2026-10-20")


def test_bloqueio_e_fora_do_horario_tambem_so_avisam(api):
    pid = _paciente(api, "Carla Dias")
    assert api.post("/api/blocks", json={"inicio": "2026-10-14T08:00", "fim": "2026-10-14T12:00", "motivo": "Curso"}).status_code == 200
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-14T09:00"})
    assert r.status_code == 409 and "bloqueado" in r.json()["detail"]
    assert _marca(api, pid, "2026-10-14T09:00", forcar=True)
    # 22h, outside the clinic's hours: it goes in, the screen only says so
    assert api.post("/api/agenda/conferir", json={"patient_id": pid, "inicio": "2026-10-15T22:00"}).json()["datas"][0]["fora_do_expediente"]
    assert _marca(api, pid, "2026-10-15T22:00")


def test_remarcar_e_mudar_a_duracao_por_cima_de_outra(api):
    davi, eva = _paciente(api, "Davi Melo"), _paciente(api, "Eva Prado")
    _marca(api, davi, "2026-10-16T10:00")
    aid = _marca(api, eva, "2026-10-16T14:00")
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-16T10:30"})
    assert r.status_code == 409 and "Davi Melo" in r.json()["detail"]
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-16T10:30", "forcar": True})
    assert r.status_code == 200 and r.json()["inicio"] == "2026-10-16T10:30"
    # back to 14h, then longer: 3 hours runs into nothing; the length alone also warns, and goes once confirmed
    assert api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-16T09:00", "forcar": True}).status_code == 200
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-16T09:00", "duracao": 90})
    assert r.status_code == 409 and "Davi Melo" in r.json()["detail"]
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-16T09:00", "duracao": 90, "forcar": True})
    assert r.status_code == 200 and r.json()["duracao"] == 90
    assert api.patch(f"/api/appointments/{aid}", json={"duracao": 5}).status_code == 422
    # still refused: a bad date
    assert api.patch(f"/api/appointments/{aid}", json={"inicio": "amanhã", "forcar": True}).status_code == 422


def test_evento_por_cima_de_sessao_e_aceito_com_aviso(api):
    pid = _paciente(api, "Fabio Rocha")
    _marca(api, pid, "2026-10-19T11:00")
    r = api.post("/api/eventos", json={"titulo": "Dentista", "inicio": "2026-10-19T11:00", "fim": "2026-10-19T12:00"})
    assert r.status_code == 200 and [s["nome"] for s in r.json()["sessoes"]] == ["Fabio Rocha"]
    eid = r.json()["id"]
    r = api.put(f"/api/eventos/{eid}", json={"titulo": "Dentista", "inicio": "2026-10-19T11:30", "fim": "2026-10-19T12:30"})
    assert r.status_code == 200 and r.json()["sessoes"]
    # and a session over the event, once confirmed
    outro = _paciente(api, "Gil Souza")
    assert api.post("/api/appointments", json={"patient_id": outro, "inicio": "2026-10-19T12:00"}).status_code == 409
    assert _marca(api, outro, "2026-10-19T12:00", forcar=True)


def test_excluir_sessao_e_as_proximas(api):
    pid = _paciente(api, "Helio Campos")
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-21T08:00", "duracao": 50, "repetir": 4, "forcar": True})
    ids = r.json()["ids"]
    assert len(ids) == 4
    chk = api.get(f"/api/appointments/{ids[1]}/exclusao").json()
    assert chk == {"pode": True, "motivo": None, "seguintes": 2}
    r = api.delete(f"/api/appointments/{ids[1]}?seguintes=true")
    assert r.status_code == 200 and r.json()["excluidas"] == 3
    restam = [s["id"] for s in api.get("/api/appointments?inicio=2026-10-20&fim=2026-11-20").json()["sessoes"] if s["patient_id"] == pid]
    assert restam == [ids[0]]
    with db.usar(central.caminho(SLUG["s"])):
        assert not db.value("SELECT COUNT(*) FROM charges WHERE appointment_id IN (?, ?, ?)", *ids[1:])
    assert api.get(f"/api/appointments/{ids[1]}").status_code == 404
    assert api.delete(f"/api/appointments/{ids[0]}").status_code == 200


def test_sessao_com_evolucao_ou_pagamento_nao_se_exclui(api):
    pid = _paciente(api, "Iris Vale")
    com_nota = _marca(api, pid, "2026-10-01T10:00", realizada=True)
    r = api.post(f"/api/patients/{pid}/notes", json={"appointment_id": com_nota, "texto": "Evolução da sessão."})
    assert r.status_code == 200, r.text
    chk = api.get(f"/api/appointments/{com_nota}/exclusao").json()
    assert not chk["pode"] and "evolução" in chk["motivo"]
    assert api.delete(f"/api/appointments/{com_nota}").status_code == 409
    paga = _marca(api, pid, "2026-10-22T10:00")
    _sql("UPDATE charges SET pago_em = '2026-10-05T12:00' WHERE appointment_id = ?", paga)
    r = api.delete(f"/api/appointments/{paga}")
    assert r.status_code == 409 and "desmarcar" in r.json()["detail"]
    # it can still be called off, which keeps the record (and the payment becomes credit)
    assert api.patch(f"/api/appointments/{paga}", json={"status": "cancelada"}).json()["status"] == "cancelada"
    # one done, without evolution and unpaid: it can go
    sem_nada = _marca(api, pid, "2026-10-02T10:00", realizada=True)
    assert api.delete(f"/api/appointments/{sem_nada}").status_code == 200


def test_encerrar_um_minuto_depois_e_abrir_outra_por_cima(api, monkeypatch):
    joao, kati = _paciente(api, "Joao Pires"), _paciente(api, "Kati Moraes")
    # opened early (two hours before) and on another day: the server never refuses the start
    amanha = _marca(api, kati, "2026-10-06T16:00")
    r = api.post(f"/api/appointments/{amanha}/iniciar", json={})
    assert r.status_code == 200 and r.json().get("status") == "andamento", r.text
    assert api.post(f"/api/appointments/{amanha}/encerrar", json={"nota": ""}).status_code == 200
    aid = _marca(api, joao, "2026-10-05T15:00")
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    assert api.post(f"/api/appointments/{aid}/iniciar", json={}).status_code == 200
    # Kati's session is happening now too (booked at 13h): the room's data says so, for the warning
    k = _marca(api, kati, "2026-10-05T13:00", forcar=True)
    assert [o["id"] for o in api.get(f"/api/appointments/{aid}").json()["outras_agora"]] == [k]
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:01")
    r = api.post(f"/api/appointments/{aid}/encerrar", json={"nota": ""})
    assert r.status_code == 200 and r.json() == {"ok": True, "nota": False, "evolucao": False, "pessoais": False}
    s = api.get(f"/api/appointments/{aid}").json()
    assert s["status"] == "realizada" and s["encerrada_em"].startswith("2026-10-05T13:01")
    # a next one right away: Kati's session holds this minute, so it is said first and nothing is created
    r = api.post("/api/appointments/agora", json={"patient_id": joao}).json()
    assert r["id"] is None and "Kati Moraes" in r["conflito"]
    r = api.post("/api/appointments/agora", json={"patient_id": joao, "duracao": 30, "forcar": True}).json()
    novo = api.get(f"/api/appointments/{r['id']}").json()
    assert r["conflito"] is None and novo["inicio"] == "2026-10-05T13:01" and novo["duracao"] == 30 and novo["status"] == "agendada"
    assert api.post(f"/api/appointments/{r['id']}/iniciar", json={}).json()["status"] == "andamento"
    # the rest of Joao's first session is free: Kati's (cancelled) aside, a new one at 13:01 meets only the new one
    api.patch(f"/api/appointments/{k}", json={"status": "cancelada"})
    assert api.post(f"/api/appointments/{r['id']}/encerrar", json={"nota": ""}).status_code == 200
    assert api.post("/api/appointments/agora", json={"patient_id": kati}).json()["conflito"] is None


def test_paciente_sai_pela_rota_de_saida(api):
    pid = _paciente(api, "Lia Torres")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "lia@exemplo.com.br", "senha": "senha-da-paciente"}).status_code == 200
        assert pac.get("/api/me").status_code == 200
        assert pac.post("/api/auth/sair", json={}).status_code == 200
        assert pac.get("/api/me").status_code == 401
        # nor can a patient delete or start a session now
        assert pac.delete("/api/appointments/1").status_code in (401, 403)
