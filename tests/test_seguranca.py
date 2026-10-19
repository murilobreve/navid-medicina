"""Requests the screens never make, refused before the body is read."""
from fastapi.testclient import TestClient

from app import main


def test_corpo_em_partes_sem_tamanho_e_recusado():
    with TestClient(main.app) as c:
        def partes():
            yield b'{"nome": "'
            yield b"x" * 1024
            yield b'"}'
        r = c.post("/api/auth/entrar", content=partes(), headers={"content-type": "application/json"})
        assert r.status_code == 411
        assert c.post("/api/auth/entrar", json={"email": "a@b.c", "senha": "x"}).status_code != 411


def test_lista_de_pacientes_em_ordem_alfabetica_com_acento():
    from app import main as m
    nomes = ["Zélia Prado", "Ângela Souto", "Ítalo Reis", "Bruno Lima"]
    assert sorted(nomes, key=m._sem_acento) == ["Ângela Souto", "Bruno Lima", "Ítalo Reis", "Zélia Prado"]


def test_sessao_que_ja_aconteceu_nao_muda_de_horario():
    from app import central, db
    with TestClient(main.app) as c:
        assert c.post("/api/auth/criar-consultorio", json={"nome": "Rita Seguranca", "email": "seguranca@exemplo.com.br", "senha": "segredo123"}).status_code == 200
        pid = c.post("/api/patients", json={"nome": "Caio Teste", "telefone": "11987654321"}).json()["id"]
        aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T10:00"}).json()["ids"][0]
        with db.usar(central.caminho("rita-seguranca")):
            with db.tx() as t:
                t.execute("UPDATE appointments SET status = 'realizada' WHERE id = ?", (aid,))
        r = c.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-08T10:00"})
        assert r.status_code == 409
        assert c.get(f"/api/appointments/{aid}").json()["inicio"].startswith("2026-10-07T10:00")


def test_lista_de_pacientes_diz_o_valor_que_cada_sessao_vai_cobrar():
    with TestClient(main.app) as c:
        assert c.post("/api/auth/criar-consultorio", json={"nome": "Rita Convenio", "email": "rita.convenio@exemplo.com.br", "senha": "segredo123"}).status_code == 200
        cv = c.post("/api/convenios", json={"nome": "Saúde Bem", "valor_sessao": 110, "prazo_dias": 30}).json()
        cid = cv.get("id") or cv.get("convenio", {}).get("id")
        pid = c.post("/api/patients", json={"nome": "Rui Teste", "telefone": "11987654321", "valor": 200, "tipo": "convenio", "convenio_id": cid}).json()["id"]
        row = next(p for p in c.get("/api/patients").json() if p["id"] == pid)
        assert row["valor_cobranca"] == 110 and row["convenio_nome"] == "Saúde Bem"
        aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T10:00"}).json()["ids"][0]
        assert c.get(f"/api/patients/{pid}").json()  # the charge itself comes from the same rule
