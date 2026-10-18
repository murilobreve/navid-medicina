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
