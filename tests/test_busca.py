"""The consultório on Google and on its own page: the title and description, the structured data, the canonical
address, robots.txt and sitemap.xml, the app kept out of search engines, and a free time held for whoever asked first."""
import json
import re

import pytest
from fastapi.testclient import TestClient

from app import auth, busca, main

SLUG: dict[str, str] = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/123456", "email": "busca@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Espaço Lívia Prado", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        assert c.put("/api/profile", json={"titulo_prof": "Psicóloga", "cidade": "São Paulo", "telefone": "11987654321", "mostrar_whatsapp": True,
                                           "instagram": "liviaprado.psi", "end_logradouro": "Rua Domingos de Morais, 100", "end_bairro": "Vila Mariana",
                                           "end_uf": "sp", "end_cep": "04010-000", "mostrar_endereco": True,
                                           "apresentacao": "Atendo adultos. </script><script>alert(1)</script>"}).status_code == 200
        yield c


def test_campos_do_endereco_sao_conferidos(api):
    assert api.put("/api/profile", json={"end_uf": "São Paulo"}).status_code == 422
    assert api.put("/api/profile", json={"end_cep": "0401000"}).status_code == 422
    p = api.get("/api/profile").json()
    assert p["end_uf"] == "SP" and p["end_cep"] == "04010000"


def test_titulo_e_descricao_para_o_google(api):
    b = api.get("/api/busca").json()
    assert b["titulo"] == "Psicóloga TCC em Vila Mariana, São Paulo | Espaço Lívia Prado"
    assert len(b["descricao"]) <= 160 and "CRP 06/123456" in b["descricao"]
    assert b["url"].endswith(f"/c/{SLUG['s']}")
    api.put("/api/profile", json={"seo_titulo": "Psicoterapia na Vila Mariana", "seo_descricao": ""})
    assert api.get("/api/busca").json()["titulo"] == "Psicoterapia na Vila Mariana"
    api.put("/api/profile", json={"seo_titulo": ""})
    m = api.get(f"/api/c/{SLUG['s']}").json()
    assert m["endereco"]["bairro"] == "Vila Mariana"
    api.put("/api/profile", json={"mostrar_endereco": False})
    assert api.get(f"/api/c/{SLUG['s']}").json()["endereco"] is None   # the address only when the psychologist shows it
    api.put("/api/profile", json={"mostrar_endereco": True})


def test_robots_e_mapa_do_site(api, monkeypatch):
    r = api.get("/robots.txt").text
    assert "Disallow: /paciente" in r and "Sitemap: " in r and "/sitemap.xml" in r
    assert f"/c/{SLUG['s']}</loc>" in api.get("/sitemap.xml").text
    # at the consultório's own address, the sitemap is its page
    monkeypatch.setenv("NAVID_DOMINIO", "navid.com.br")
    s = TestClient(main.app).get("/sitemap.xml", headers={"host": f"{SLUG['s']}.navid.com.br"}).text
    assert re.findall(r"<loc>(.*?)</loc>", s) == [f"http://{SLUG['s']}.navid.com.br/"]


@pytest.mark.skipif(not (main.DIST / "index.html").exists(), reason="as telas não foram montadas")
def test_pagina_com_dados_para_o_google(api, monkeypatch):
    html = TestClient(main.app).get(f"/c/{SLUG['s']}").text
    assert "<title>Psicóloga TCC em Vila Mariana, São Paulo | Espaço Lívia Prado</title>" in html
    ld = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S).group(1))
    assert ld["@type"] == "ProfessionalService" and ld["address"]["addressLocality"] == "São Paulo" and ld["address"]["postalCode"] == "04010000"
    assert ld["telephone"] == "+5511987654321" and ld["sameAs"] == ["https://www.instagram.com/liviaprado.psi"]
    assert ld["founder"]["identifier"]["value"] == "06/123456"
    assert html.count("<script>alert(1)") == 0                      # the presentation can't close the script tag
    # at its subdomain, the root is the page, with the subdomain as the canonical address
    monkeypatch.setenv("NAVID_DOMINIO", "navid.com.br")
    raiz = TestClient(main.app).get("/", headers={"host": f"{SLUG['s']}.navid.com.br"}).text
    assert f'<link rel="canonical" href="https://{SLUG["s"]}.navid.com.br/" />' in raiz


@pytest.mark.skipif(not (main.DIST / "index.html").exists(), reason="as telas não foram montadas")
def test_o_app_fica_fora_das_buscas(api):
    anon = TestClient(main.app)
    assert anon.get("/agenda").headers.get("x-robots-tag") == "noindex"
    assert anon.get(f"/c/{SLUG['s']}/convite/abc").headers.get("x-robots-tag") == "noindex"
    assert "x-robots-tag" not in anon.get(f"/c/{SLUG['s']}").headers
    assert "x-robots-tag" not in anon.get("/").headers


def test_horario_pedido_fica_guardado_para_quem_pediu(api):
    assert api.get("/api/profile").json()["mostrar_horarios"]           # a new consultório shows its free times
    api.put("/api/profile", json={"horarios": {"dias": [0, 1, 2, 3, 4, 5, 6], "inicio": "08:00", "fim": "20:00"}})
    anon = TestClient(main.app)
    livres = anon.get(f"/api/c/{SLUG['s']}/livres").json()["livres"]
    assert livres
    pedido = {"nome": "Ana Souza", "telefone": "11987654321", "aceite": True, "horario": livres[0]}
    assert anon.post(f"/api/c/{SLUG['s']}/interesse", json=pedido).status_code == 200
    assert livres[0] not in anon.get(f"/api/c/{SLUG['s']}/livres").json()["livres"]
    auth._tentativas.clear()
    r = anon.post(f"/api/c/{SLUG['s']}/interesse", json={**pedido, "nome": "Outra Pessoa"})
    assert r.status_code == 409
    # the psychologist takes the request off the list: the time is free again
    wid = next(w["id"] for w in api.get("/api/waitlist").json() if w["nome"] == "Ana Souza")
    api.delete(f"/api/waitlist/{wid}")
    assert livres[0] in anon.get(f"/api/c/{SLUG['s']}/livres").json()["livres"]


def test_previa_do_link_usa_a_foto_da_psicologa_quando_a_clinica_nao_tem_imagem(api):
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
    api.post("/api/fotos/perfil", json={"campo": "foto", "dados": ""})
    assert api.put("/api/profile", json={"foto_psi": png}).status_code == 200
    with TestClient(main.app) as anon:  # public, as on the page that already shows it
        r = anon.get(f"/api/c/{SLUG['s']}/foto-psi")
        assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content.startswith(b"\x89PNG")
        assert anon.get(f"/api/c/{SLUG['s']}/foto").status_code == 404
        pagina = anon.get(f"/c/{SLUG['s']}").text
        if "<html" in pagina:  # the preview's address carries the picture's version: a new photo is a new preview
            assert f'property="og:image" content="http://testserver/api/c/{SLUG["s"]}/foto-psi?v={auth.versao_foto(png)}"' in pagina
    m = {"foto": "", "foto_psi": "/api/c/x/foto-psi?v=1"}
    assert busca._imagem(m, "https://b") == "https://b/api/c/x/foto-psi?v=1"
    assert busca._imagem({**m, "foto": "/api/c/x/foto?v=2"}, "https://b") == "https://b/api/c/x/foto?v=2"
    assert busca._imagem({**m, "capa": "/api/c/x/img/abc"}, "https://b") == "https://b/api/c/x/img/abc"
    assert busca._imagem({"foto": "", "foto_psi": ""}, "https://b") == ""
    api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": ""})
