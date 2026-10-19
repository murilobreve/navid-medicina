""""Esqueci a senha": a code to the e-mail and a new password, for psychologists and patients alike."""
from fastapi.testclient import TestClient

from app import auth, main

SENHA = "senha-antiga-1"


def test_esqueci_a_senha(monkeypatch):
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")  # the code comes back in the answer instead of an e-mail
    auth._tentativas.clear()
    with TestClient(main.app) as c:
        assert c.post("/api/auth/criar-consultorio", json={"nome": "Lia Senha", "email": "lia.senha@exemplo.com.br", "senha": SENHA}).status_code == 200
        pid = c.post("/api/patients", json={"nome": "Téo Senha", "telefone": "11987650001"}).json()["id"]
        slug = c.get("/api/auth/estado").json()["user"]["slug"]
        tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
        pac = TestClient(main.app)
        assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "teo.senha@exemplo.com.br", "senha": SENHA}).status_code == 200
        assert pac.get(f"/api/patients/{pid}").status_code == 200

        anon = TestClient(main.app)
        # an e-mail with no account: the same answer, and no code is made
        r = anon.post("/api/auth/senha/pedir", json={"email": "ninguem@exemplo.com.br"})
        assert r.status_code == 200 and set(r.json()) == {"ok", "pedido", "email", "minutos", "espera"}
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r.json()["pedido"], "codigo": "123456", "senha": "nova-senha-1"}).status_code == 410

        r = anon.post("/api/auth/senha/pedir", json={"email": " Teo.Senha@exemplo.com.br "}).json()
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": r["codigo"], "senha": "curta"}).status_code == 422
        errado = "000000" if r["codigo"] != "000000" else "111111"
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": errado, "senha": "nova-senha-1"}).status_code == 422
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": r["codigo"], "senha": "nova-senha-1"}).json() == {"ok": True}
        # used once; the old password no longer opens; every login of the person ended
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": r["codigo"], "senha": "outra-senha-1"}).status_code == 410
        assert pac.get(f"/api/patients/{pid}").status_code == 401
        assert anon.post("/api/auth/entrar", json={"email": "teo.senha@exemplo.com.br", "senha": SENHA}).status_code == 401
        assert anon.post("/api/auth/entrar", json={"email": "teo.senha@exemplo.com.br", "senha": "nova-senha-1"}).json()["papel"] == "pac"
        # the psychologist's own account works the same way, and their other login (c) is out too
        r = anon.post("/api/auth/senha/pedir", json={"email": "lia.senha@exemplo.com.br"}).json()
        assert anon.post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": r["codigo"], "senha": "nova-senha-2"}).status_code == 200
        assert c.get("/api/patients").status_code == 401
    auth._tentativas.clear()
