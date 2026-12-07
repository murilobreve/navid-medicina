"""Meu site, after the QA audit: the public page keeps the title chosen for Google and brings its own data (no second
trip to the server), an address that does not exist answers 404 and HEAD is answered; the art of a published article
is drawn again only when its title or colours change, keeps its address and does not move the date of the text;
making the site again can keep what was written (and says what it replaced); the CFP warnings quote each sentence with
every rule it breaks, and a missing CRP is one of them; a new modality is said where the words still say the old one,
and the cards and questions that depend on it are made again on request."""
import json
import re

import pytest
from fastapi.testclient import TestClient

from app import central, db, main

from .test_site2 import png

SLUG: dict[str, str] = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lia Moraes", "crp": "06/112233", "email": "site-correcoes@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Lia Moraes Psicologia", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        c.put("/api/profile", json={"titulo_prof": "Psicóloga", "duracao": 50, "cidade": "Campinas"})
        yield c


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def secao(d: dict, tipo: str) -> dict:
    return next(s for s in d["secoes"] if s["tipo"] == tipo)


def pagina_embutida(html: str) -> dict:
    return json.loads(re.search(r'<script type="application/json" id="navid-pagina">(.*?)</script>', html, re.S).group(1))


@pytest.mark.skipif(not (main.DIST / "index.html").exists(), reason="as telas não foram montadas")
def test_the_public_page_keeps_its_title_and_brings_its_data(api):
    api.put("/api/profile", json={"seo_titulo": "Psicóloga TCC online para adultos | Lia Moraes", "seo_descricao": ""})
    fora = TestClient(main.app)
    r = fora.get(f"/c/{SLUG['s']}")
    assert r.status_code == 200 and "<title>Psicóloga TCC online para adultos | Lia Moraes</title>" in r.text
    d = pagina_embutida(r.text)
    # the title the page keeps after its script runs, and what /api/c/slug answers, without asking for it again
    assert d["slug"] == SLUG["s"] and d["titulo"] == "Psicóloga TCC online para adultos | Lia Moraes" and d["descricao"]
    assert d["marca"] == fora.get(f"/api/c/{SLUG['s']}").json()
    assert '<link rel="preload" href="/api/auth/estado" as="fetch" crossorigin="anonymous" />' in r.text
    assert fora.head(f"/c/{SLUG['s']}").status_code == 200                       # monitors and some robots ask with HEAD
    # a consultório or an article that does not exist: 404, out of search engines
    nada = fora.get("/c/nao-existe-esta-clinica")
    assert nada.status_code == 404 and nada.headers["x-robots-tag"] == "noindex"
    sem = fora.get(f"/c/{SLUG['s']}/artigos/nao-existe")
    assert sem.status_code == 404 and sem.headers["x-robots-tag"] == "noindex" and '<meta name="robots" content="noindex" />' in sem.text
    assert '<link rel="canonical"' not in sem.text and "<title>Artigo não encontrado | Lia Moraes Psicologia</title>" in sem.text
    api.put("/api/profile", json={"seo_titulo": ""})


@pytest.mark.skipif(not (main.DIST / "index.html").exists(), reason="as telas não foram montadas")
def test_the_structured_data_has_a_neutral_title_and_dates_with_their_offset(api):
    api.put("/api/profile", json={"titulo_prof": ""})
    a = api.post("/api/artigos", json={"titulo": "Sono e ansiedade", "corpo": "Dormir mal pesa no dia seguinte. " * 12}).json()
    api.post(f"/api/artigos/{a['id']}/publicar", json={})
    html = TestClient(main.app).get(f"/c/{SLUG['s']}/artigos/{a['slug']}").text
    ld = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S).group(1))
    assert ld["author"]["jobTitle"] == "Psicologia"                              # never "Psicólogo" by default
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-03:00", ld["datePublished"])
    # the article and the list come with their pages, as the API answers them
    assert pagina_embutida(html)["artigo"]["artigo"]["slug"] == a["slug"]
    lista = pagina_embutida(TestClient(main.app).get(f"/c/{SLUG['s']}/artigos").text)["lista"]
    assert [x["slug"] for x in lista] == [x["slug"] for x in TestClient(main.app).get(f"/api/c/{SLUG['s']}/artigos").json()["artigos"]]
    api.delete(f"/api/artigos/{a['id']}")
    api.put("/api/profile", json={"titulo_prof": "Psicóloga"})


def test_the_art_drawn_again_keeps_its_address_and_the_texts_date(api):
    a = api.post("/api/artigos", json={"titulo": "Luto", "corpo": "Perder alguém dói. " * 20}).json()
    arte = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png()}).json()
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa": arte["id"], "capa_de": "luto|#3d6fe6|#1c2638"}).json()
    assert a["capa_de"] == "LUTO|#3D6FE6|#1C2638"                                 # kept as the editor compares it
    a = api.post(f"/api/artigos/{a['id']}/publicar", json={}).json()
    with no_consultorio(), db.tx() as c:
        c.execute("UPDATE artigos SET atualizado_em = '2026-10-01T09:00' WHERE id = ?", (a["id"],))
    fora = TestClient(main.app)
    antes = fora.get(f"/api/c/{SLUG['s']}/img/{arte['id']}").content
    # a new title: the new drawing takes the old one's place, at the same address (the shared link keeps its picture)
    nova = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png(8, 5)}).json()
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa": nova["id"], "capa_de": "Luto e saudade|#3D6FE6|#1C2638"}).json()
    assert a["capa"] == arte["id"] and a["capa_de"] == "LUTO E SAUDADE|#3D6FE6|#1C2638"
    assert a["atualizado_em"] == "2026-10-01T09:00"                               # the cover alone is not a change of the text
    depois = fora.get(f"/api/c/{SLUG['s']}/img/{arte['id']}")
    assert depois.status_code == 200 and depois.content != antes
    assert fora.get(f"/api/c/{SLUG['s']}/img/{nova['id']}").status_code == 404
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id = ?", nova["id"]) == 0
    assert "?v=" in a["capa_url"]                                                 # the screens fetch the new drawing
    # the text changed: its date moves
    assert api.patch(f"/api/artigos/{a['id']}", json={"resumo": "Sobre o luto."}).json()["atualizado_em"] != "2026-10-01T09:00"
    api.delete(f"/api/artigos/{a['id']}")


def test_made_again_it_can_keep_what_was_written_and_says_what_it_replaced(api):
    e = api.post("/api/site/padrao", json={}).json()
    assert e["anterior"] is None                                                   # the first site: nothing replaced
    d = e["rascunho"]
    secao(d, "sobre")["texto"] = "Escrevi este texto com as minhas palavras."
    secao(d, "contato")["texto"] = ""
    r = api.put("/api/site", json={"secoes": d["secoes"]}).json()
    d = r["rascunho"]
    # what "Só as seções vazias" can promise: the empty sections the answers fill (Contato), never one they can't
    assert "contato" in r["preenchiveis"] and "sobre" not in r["preenchiveis"]
    assert all(not secao(d, t).get("itens") for t in r["preenchiveis"] if t == "temas")
    # only the empty sections: Sobre stays, Contato gets the model's words, and the answer says what it filled
    e = api.post("/api/site/padrao", json={"so_vazias": True}).json()
    assert secao(e["rascunho"], "sobre")["texto"] == "Escrevi este texto com as minhas palavras."
    assert secao(e["rascunho"], "contato")["texto"]
    assert "contato" in e["preenchidas"] and "sobre" not in e["preenchidas"] and e["mudou"] is True and e["preenchiveis"] == []
    # again, with nothing left to fill: nothing changed, so nothing to undo
    e2 = api.post("/api/site/padrao", json={"so_vazias": True}).json()
    assert e2["preenchidas"] == [] and e2["mudou"] is False
    # everything again: what was written comes back with the words before ("Desfazer")
    e = api.post("/api/site/padrao", json={}).json()
    assert secao(e["rascunho"], "sobre")["texto"] != "Escrevi este texto com as minhas palavras."
    assert secao(e["anterior"], "sobre")["texto"] == "Escrevi este texto com as minhas palavras."
    volta = api.put("/api/site", json=e["anterior"]).json()
    assert secao(volta["rascunho"], "sobre")["texto"] == "Escrevi este texto com as minhas palavras."


def test_the_cfp_warnings_quote_each_sentence_with_every_rule(api):
    d = api.get("/api/site").json()["rascunho"]
    secao(d, "sobre")["texto"] = "Atendo adultos. Garanto resultados em poucas sessões."
    secao(d, "perguntas")["itens"] = [{"pergunta": "Quanto custa a sessão?", "resposta": "A sessão custa R$ 200, com desconto no pacote de 4."}]
    e = api.put("/api/site", json={"secoes": d["secoes"]}).json()
    cfp = e["cfp"]
    promessa = next(a for a in cfp if a["secao"] == "sobre")
    assert promessa["trecho"] == "Garanto resultados em poucas sessões." and promessa["grave"] and "promete resultado (art. 20, e)" in promessa["motivos"]
    preco = next(a for a in cfp if a["trecho"].startswith("A sessão custa R$ 200"))
    assert preco["secao"] == "perguntas" and len(preco["motivos"]) == 2           # the price and the discount, not only the first
    assert any("desconto" in m for m in preco["motivos"])
    assert not any(a.get("ajuste") for a in cfp)                                   # the CRP and the signature are there
    # the words stay the psychologist's, and the old warnings keep their shape
    assert "Garanto resultados" in secao(e["rascunho"], "sobre")["texto"]
    assert any(a.startswith("Em Sobre, uma frase prometia resultado") for a in e["avisos"])
    # no CRP and no signature: said first, the CRP as not allowed
    api.put("/api/profile", json={"crp": "", "titulo_prof": ""})
    cfp = api.get("/api/site").json()["cfp"]
    assert cfp[0]["ajuste"] == "crp" and cfp[0]["grave"] and cfp[1]["ajuste"] == "titulo" and not cfp[1]["grave"]
    api.put("/api/profile", json={"crp": "06/112233", "titulo_prof": "Psicóloga"})
    secao(d, "sobre")["texto"] = "Atendo adultos."
    secao(d, "perguntas")["itens"] = []
    api.put("/api/site", json={"secoes": d["secoes"]})


def test_a_new_modality_is_said_and_its_cards_are_made_again(api):
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online", "cidade": "Campinas"}})
    d = api.post("/api/site/padrao", json={}).json()["rascunho"]
    assert any(i["titulo"] == "Online, por vídeo" for i in secao(d, "como")["itens"])
    perguntas = secao(d, "perguntas")
    perguntas["itens"] = perguntas["itens"][:3] + [{"pergunta": "Atende casais?", "resposta": "Sim, também atendo casais."}]
    api.put("/api/site", json={"secoes": d["secoes"]})
    assert api.get("/api/site").json()["atencao"] == []                           # online, and the site says online
    # only in person now, with the city and no address: the old words are said, quoted
    e = api.put("/api/site/respostas", json={"cadastro": {"modalidade": "presencial", "cidade": "Campinas"}}).json()
    online = [a for a in e["atencao"] if a["texto"].startswith("Você atende só presencialmente")]
    assert any(a["secao"] == "como" and a["ajustar"] for a in online)
    assert any(a["secao"] == "perguntas" and a["trecho"] == "Como funciona a terapia online?" for a in online)
    # "Onde atendo" still shows the city: the blank address says so, instead of "não aparece"
    assert any("mostra só a cidade" in f["texto"] for f in e["faltas"])
    e = api.post("/api/site/modalidade", json={}).json()
    como, perguntas = secao(e["rascunho"], "como"), secao(e["rascunho"], "perguntas")
    assert [i["titulo"] for i in como["itens"]][0] == "Presencial" and not any("Online" in i["titulo"] for i in como["itens"])
    assert not any("online" in i["pergunta"] for i in perguntas["itens"])
    assert any(i["pergunta"] == "Atende casais?" for i in perguntas["itens"])     # what the psychologist wrote stays
    assert any(i["titulo"] == "Online, por vídeo" for i in secao(e["anterior"], "como")["itens"])
    assert not any(a.get("ajustar") for a in e["atencao"])
