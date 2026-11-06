"""As anotações do pacote de teste (app/anotacoes.py): só existem com NAVID_ANOTACOES=1, sem login, e ficam num arquivo
legível que a pessoa manda de volta."""
from fastapi.testclient import TestClient

from app import anotacoes, db
from app.main import app


def _limpar():
    for p in (anotacoes._jsonl(), anotacoes._txt()):
        p.unlink(missing_ok=True)


def test_desligado_nao_existe(monkeypatch):
    monkeypatch.delenv("NAVID_ANOTACOES", raising=False)
    c = TestClient(app)
    assert c.get("/api/anotacoes").status_code == 404
    assert c.post("/api/anotacoes", json={"texto": "oi"}).status_code == 404
    assert c.get("/api/anotacoes/arquivo").status_code == 404
    assert not anotacoes._txt().exists()


def test_anotar_ver_baixar_e_apagar(monkeypatch):
    monkeypatch.setenv("NAVID_ANOTACOES", "1")
    _limpar()
    c = TestClient(app)  # sem login: o pacote roda só no computador de quem testa
    assert c.post("/api/anotacoes", json={"texto": "   "}).status_code == 422
    r = c.post("/api/anotacoes", json={"texto": "O botão de nova empresa podia ficar em cima.\nE maior.", "tela": "/empresas",
                                       "titulo": "Empresas", "nome": "Dra. Helena Prado", "papel": "psi"})
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 1 and r.json()["anotacao"]["quem"] == "Dra. Helena Prado (clínica)"
    r = c.post("/api/anotacoes", json={"texto": "Faltou o filtro por setor.", "tela": "/portal/colaboradores", "titulo": "Colaboradores",
                                       "nome": "Rita Ramos", "papel": "empresa", "funcao": "\x00"})
    assert r.json()["total"] == 2 and r.json()["anotacao"]["quem"] == "Rita Ramos (portal da empresa)"
    notas = c.get("/api/anotacoes").json()["anotacoes"]
    assert [n["id"] for n in notas] == [1, 2]

    txt = anotacoes._txt().read_text(encoding="utf-8-sig")
    hoje = db.now().date().strftime("%d/%m/%Y")
    assert txt.startswith(f"Anotações do teste do Navid Medicina do Trabalho\n{hoje}, 2 anotações")
    assert "1. " + hoje in txt and "Empresas · /empresas · Dra. Helena Prado (clínica)" in txt
    assert "   O botão de nova empresa podia ficar em cima.\n   E maior." in txt

    b = c.get("/api/anotacoes/arquivo")
    assert b.status_code == 200 and b.headers["content-type"].startswith("text/plain")
    assert "attachment" in b.headers["content-disposition"] and "Faltou o filtro por setor." in b.text

    assert c.delete("/api/anotacoes/1").status_code == 200
    assert [n["id"] for n in c.get("/api/anotacoes").json()["anotacoes"]] == [2]
    assert c.delete("/api/anotacoes/1").status_code == 404
    # a próxima não reaproveita o número de uma apagada
    assert c.post("/api/anotacoes", json={"texto": "Mais uma."}).json()["anotacao"]["id"] == 3
    assert "Empresas · /empresas" not in anotacoes._txt().read_text(encoding="utf-8-sig")
    _limpar()


def test_linha_quebrada_nao_apaga_as_outras(monkeypatch):
    monkeypatch.setenv("NAVID_ANOTACOES", "1")
    _limpar()
    c = TestClient(app)
    c.post("/api/anotacoes", json={"texto": "Primeira."})
    with anotacoes._jsonl().open("a", encoding="utf-8") as f:
        f.write('{"id": 2, "quando": "2026-10-0')  # o computador desligou no meio
    assert [n["texto"] for n in c.get("/api/anotacoes").json()["anotacoes"]] == ["Primeira."]
    assert c.post("/api/anotacoes", json={"texto": "Segunda."}).json()["total"] == 2
    _limpar()
