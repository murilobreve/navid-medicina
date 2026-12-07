"""Configurações after the QA audit: each tab saves only its own fields and refuses to undo someone else's change, the
name and the working hours are checked, erasing the clinic asks for APAGAR and the password, one's own devices can be
seen and taken out, a member reactivated before ever entering gets a new link, and a person's line on the page is
checked against the CFP's rules before it is saved."""
from fastapi.testclient import TestClient

from app import autenticador, main

SENHA = "senha-forte-1"
CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"


def _clinica(c: TestClient, nome: str, email: str) -> str:
    r = c.post("/api/auth/criar-consultorio", json={"nome": nome, "crp": "06/123456", "email": email, "senha": SENHA})
    assert r.status_code == 200, r.text
    return r.json()["slug"]


def test_nome_e_horarios_conferidos():
    with TestClient(main.app) as c:
        _clinica(c, "Helena Duarte", "qa-config-horarios@exemplo.com.br")
        assert c.put("/api/profile", json={"nome": "  "}).status_code == 422
        assert c.put("/api/profile", json={"nome": "Al"}).status_code == 422
        assert c.put("/api/profile", json={"nome": " Helena   Duarte "}).json()["nome"] == "Helena Duarte"
        ruins = [
            {"dias": [0, 1], "inicio": "19:00", "fim": "08:00"},                                 # ends before it starts
            {"dias": [0, 1], "inicio": "08:00", "fim": "08:30"},                                 # not even one session of 50 minutes
            {"dias": [0, 9], "inicio": "08:00", "fim": "20:00"},                                 # a weekday that doesn't exist
            {"dias": [1, 1], "inicio": "08:00", "fim": "20:00"},
            {"dias": [0], "inicio": "8h", "fim": "20:00"},
            {"dias": [0], "inicio": "08:00", "fim": "20:00", "intervalo": ["23:00", "13:00"]},  # lunch backwards
            {"dias": [0], "inicio": "08:00", "fim": "20:00", "intervalo": ["06:00", "07:00"]},  # lunch outside the day
            {"inicio": "abc", "fim": 42, "dias": ["x", 9], "intervalo": "lixo"},
            "lixo",
        ]
        for h in ruins:
            assert c.put("/api/profile", json={"horarios": h}).status_code == 422, h
        p = c.put("/api/profile", json={"horarios": {"dias": [4, 0, 2], "inicio": "09:00", "fim": "18:00", "intervalo": ["12:00", "13:00"], "x": 1}}).json()
        assert p["horarios"] == {"dias": [0, 2, 4], "inicio": "09:00", "fim": "18:00", "intervalo": ["12:00", "13:00"]}
        # no lunch, and no day at all (the screen says the page offers no times then)
        assert c.put("/api/profile", json={"horarios": {"dias": [], "inicio": "09:00", "fim": "18:00"}}).json()["horarios"]["intervalo"] == []
        # a longer session in the same request is measured against the new hours
        assert c.put("/api/profile", json={"duracao": 120, "horarios": {"dias": [0], "inicio": "09:00", "fim": "10:30"}}).status_code == 422


def test_salvar_nao_desfaz_a_mudanca_de_outra_aba():
    with TestClient(main.app) as c:
        _clinica(c, "Helena Duarte", "qa-config-conflito@exemplo.com.br")
        aberta = c.get("/api/profile").json()                                      # tab A opens the settings
        assert c.put("/api/profile", json={"chave_pix": "nova.chave@exemplo.com.br", "_antes": {"chave_pix": aberta["chave_pix"]}}).status_code == 200
        # tab A saves the CRP only: the Pix key from tab B stays
        assert c.put("/api/profile", json={"crp": "06/654321", "_antes": {"crp": aberta["crp"]}}).status_code == 200
        p = c.get("/api/profile").json()
        assert p["crp"] == "06/654321" and p["chave_pix"] == "nova.chave@exemplo.com.br"
        # tab A now changes the same key, from what it loaded before: refused, nothing saved
        r = c.put("/api/profile", json={"chave_pix": "helena@exemplo.com.br", "cidade": "Santos", "_antes": {"chave_pix": aberta["chave_pix"], "cidade": aberta["cidade"]}})
        assert r.status_code == 409 and "a chave Pix mudou" in r.json()["detail"]
        p = c.get("/api/profile").json()
        assert p["chave_pix"] == "nova.chave@exemplo.com.br" and p["cidade"] == aberta["cidade"]
        # numbers and lists compare by value (160 and 160.0, the hours as a dict)
        assert c.put("/api/profile", json={"valor_sessao": 180, "horarios": {**p["horarios"], "inicio": "07:00"},
                                           "_antes": {"valor_sessao": float(p["valor_sessao"]), "horarios": p["horarios"]}}).status_code == 200


def test_apagar_tudo_pede_apagar_senha_e_codigo():
    with TestClient(main.app) as c:
        _clinica(c, "Helena Duarte", "qa-config-apagar@exemplo.com.br")
        assert c.post("/api/patients", json={"nome": "Bruna Teles", "telefone": "11987654321"}).status_code == 200
        assert c.post("/api/reset", json={"senha": SENHA}).status_code == 422
        assert c.post("/api/reset", json={"confirmar": "APAGAR", "senha": "errada-123"}).status_code == 403
        segredo = c.post("/api/conta/2fa/iniciar", json={"senha": SENHA}).json()["segredo"]
        codigos = c.post("/api/conta/2fa/ativar", json={"codigo": autenticador.codigo(segredo)}).json()["codigos"]
        assert c.post("/api/reset", json={"confirmar": "APAGAR", "senha": SENHA}).status_code == 422      # the app's code too
        assert len(c.get("/api/patients").json()) == 1
        assert c.post("/api/reset", json={"confirmar": "APAGAR", "senha": SENHA, "codigo": codigos[0]}).status_code == 200
        assert c.get("/api/patients").json() == []
        h = c.get("/api/colaboradores/historico").json()["itens"]
        assert any("Apagou todos os dados clínicos" in i["texto"] and "1 paciente" in i["texto"] for i in h)


def test_meus_aparelhos_e_sair_dos_outros():
    with TestClient(main.app, headers={"user-agent": CHROME}) as c:
        _clinica(c, "Helena Duarte", "qa-config-aparelhos@exemplo.com.br")
        email = "qa-config-aparelhos@exemplo.com.br"
        with TestClient(main.app, headers={"user-agent": CHROME}) as pc, TestClient(main.app, headers={"user-agent": IPHONE}) as cel:
            assert pc.post("/api/auth/entrar", json={"email": email, "senha": SENHA}).status_code == 200
            assert cel.post("/api/auth/entrar", json={"email": email, "senha": SENHA}).status_code == 200
            assert TestClient(main.app).post("/api/auth/entrar", json={"email": email, "senha": "errada-123"}).status_code == 401
            a = pc.get("/api/conta/aparelhos").json()
            assert len(a["sessoes"]) == 3 and a["sessoes"][0]["atual"] and sum(s["atual"] for s in a["sessoes"]) == 1
            assert {s["aparelho"] for s in a["sessoes"][1:]} >= {"Safari no iPhone"}
            assert a["entradas"][0]["ok"] is False and any(e["aparelho"] == "Chrome no Windows" for e in a["entradas"])
            # the phone leaves: its next request asks for the login again
            fone = next(s for s in a["sessoes"] if s["aparelho"] == "Safari no iPhone")
            assert pc.delete(f"/api/conta/aparelhos/{a['sessoes'][0]['id']}").status_code == 409   # not this one
            assert len(pc.delete(f"/api/conta/aparelhos/{fone['id']}").json()["sessoes"]) == 2
            assert cel.get("/api/overview").status_code == 401
            assert pc.delete(f"/api/conta/aparelhos/{fone['id']}").status_code == 404
            # every other one, at once
            assert len(pc.post("/api/conta/aparelhos/sair-dos-outros", json={}).json()["sessoes"]) == 1
            assert c.get("/api/overview").status_code == 401 and pc.get("/api/overview").status_code == 200
            h = pc.get("/api/colaboradores/historico", params={"acao": "entradas"}).json()["itens"]
            assert any("todos os outros aparelhos" in i["texto"] for i in h)


def test_reativar_quem_nunca_entrou_traz_um_link_novo():
    with TestClient(main.app) as c:
        slug = _clinica(c, "Helena Duarte", "qa-config-equipe@exemplo.com.br")
        uid = c.post("/api/colaboradores", json={"nome": "Rita Recepção", "email": "rita.qa.config@exemplo.com.br", "funcao": "recepcionista"}).json()["id"]
        assert c.post(f"/api/colaboradores/{uid}/desativar", json={}).json()["status"] == "desativado"
        r = c.post(f"/api/colaboradores/{uid}/reativar", json={}).json()
        assert r["status"] == "convite" and r["convite"]["token"]                  # never "Ativo" without a password
        assert TestClient(main.app).get(f"/api/c/{slug}/equipe/{r['convite']['token']}").status_code == 200


def test_frase_da_equipe_conferida_antes_de_salvar():
    with TestClient(main.app) as c:
        _clinica(c, "Helena Duarte", "qa-config-cfp@exemplo.com.br")
        r = c.post("/api/equipe/revisar", json={"sobre": "Atende adultos com ansiedade. Resultados garantidos em 10 sessões!"}).json()
        assert r["avisos"] and "prometia resultado" in r["avisos"][0]
        assert r["sem"] == "Atende adultos com ansiedade." and r["frases"] == ["Resultados garantidos em 10 sessões!"]
        assert c.post("/api/equipe/revisar", json={"sobre": "Atende adolescentes e adultos."}).json()["avisos"] == []
