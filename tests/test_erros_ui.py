"""The errors the screens turn into words (web/src/lib/api.ts and ErrorBox in web/src/components/ui.tsx): a patient that
is gone answers 404 with the server's own sentence, a broken address (a letter where the number goes) answers 422
naming the path, and an address that does not exist answers 404 too."""
import pytest
from fastapi.testclient import TestClient

from app import main


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Íris Teles", "crp": "06/321654", "email": "erros-ui@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        yield c


def test_paciente_que_nao_existe_e_404_com_frase(api):
    r = api.get("/api/patients/99999")
    assert r.status_code == 404
    assert r.json()["detail"] == "Paciente não encontrado."


def test_endereco_quebrado_e_422_no_caminho(api):
    # the screen says "O endereço está incompleto ou não existe mais." and offers Voltar instead of "Tentar de novo"
    r = api.get("/api/patients/abc")
    assert r.status_code == 422
    erro = r.json()["detail"][0]
    assert erro["loc"][0] == "path"


def test_rota_que_nao_existe_e_404_em_portugues(api):
    r = api.get("/api/nao-existe")
    assert r.status_code == 404
    assert r.json()["detail"] == "Rota desconhecida."


def test_metodo_errado_responde_405(api):
    # FastAPI's own sentence is in English ("Method Not Allowed"): lib/api.ts shows a Portuguese one instead
    r = api.delete("/api/overview")
    assert r.status_code == 405
    assert r.json()["detail"] == "Method Not Allowed"
