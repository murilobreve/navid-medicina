"""The consultório's own site and its articles: the draft stays with the psychologist until published, the AI writes
inside the CFP's rules (what breaks one goes away), the psychologist's own words only get a warning, articles reach
Google only when published, and each month has its limit of AI requests. The model is replaced by a fake."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import artigos, central, db, ia, main, meusite, personalizar

SLUG: dict[str, str] = {}
DIST = Path(__file__).resolve().parent.parent / "web" / "dist" / "index.html"


def site_ia(**mudar) -> dict:
    d = {"frase": "Psicoterapia para adultos, online e na Vila Mariana",
         "sobre": {"titulo": "Sobre mim", "texto": "Sou psicóloga e atendo adultos. Garanto resultados em poucas sessões. Trabalho com TCC.",
                   "formacao": ["Psicologia pela USP", "Especialização em TCC"]},
         "como": {"titulo": "Como eu trabalho", "texto": "Olhamos juntos para pensamentos e comportamentos — com calma.",
                  "itens": [{"titulo": "Online", "texto": "Por vídeo."}, {"titulo": "Sessões de 50 minutos", "texto": "Semanais."}]},
         "temas": {"titulo": "Com o que posso ajudar", "intro": "Alguns temas.", "itens": [{"titulo": "Ansiedade", "texto": "Preocupação que não para."},
                                                                                         {"titulo": "Luto", "texto": "Perdas e despedidas."}]},
         "primeira": {"titulo": "Como é a primeira conversa", "passos": [{"titulo": "Contato", "texto": "Você escolhe um horário."}]},
         "perguntas": {"titulo": "Perguntas frequentes", "itens": [{"pergunta": "Qual o valor?", "resposta": "A sessão custa R$ 200."},
                                                                   {"pergunta": "É sigiloso?", "resposta": "Sim, o sigilo é um dever ético."}]},
         "contato": {"titulo": "Vamos conversar?", "texto": "Deixe o seu contato."},
         "pautas": [{"titulo": "Ansiedade antes de dormir", "angulo": "Por que a cabeça acelera à noite."}],
         "avisos": ["O site antigo mostra o valor da sessão. Deixei de fora."]}
    d.update(mudar)
    return d


def artigo_ia(**mudar) -> dict:
    corpo = ("Muita gente sente a cabeça acelerar na hora de dormir. Isso é comum e tem explicação.\n\n"
             "## Por que acontece\n\nDurante o dia, a gente adia preocupações. À noite, sem distrações, elas aparecem — todas juntas.\n\n"
             "## O que ajuda\n\n- Anotar as preocupações antes de deitar\n- Uma rotina calma na última hora\n\n"
             "Com a terapia você vai se curar da ansiedade em poucas sessões. Se isso acontece com frequência, vale conversar sobre isso em terapia.")
    d = {"titulo": "Ansiedade antes de dormir: por que acontece", "resumo": "Por que a cabeça acelera à noite e o que ajuda.", "corpo": corpo,
         "temas": ["Ansiedade", "Sono"], "post": {"frase": "À noite, as preocupações adiadas aparecem.", "legenda": "Leia o texto completo no link da bio."},
         "avisos": []}
    d.update(mudar)
    return d


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/123456", "email": "site@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Espaço Lívia Prado", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        c.put("/api/profile", json={"titulo_prof": "Psicóloga", "cidade": "São Paulo", "duracao": 50, "apresentacao": ""})
        yield c


@pytest.fixture
def claude(monkeypatch):
    """The model, faked: the site's answer or the article's, from the schema it was asked for."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []
    fila: list = []

    def enviar(**kw):
        chamadas.append(kw)
        props = kw["output_config"]["format"]["schema"]["properties"]
        dados = fila.pop(0) if fila else (artigo_ia() if "corpo" in props else site_ia() if "sobre" in props else None)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(dados))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=3000, output_tokens=2000, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas, fila=fila)


def anonimo() -> TestClient:
    return TestClient(main.app)


def secao(d: dict, tipo: str) -> dict:
    return next(s for s in d["secoes"] if s["tipo"] == tipo)


def test_a_site_without_the_ai_comes_from_the_profile(api):
    assert api.get("/api/site").json()["rascunho"] is None
    d = api.post("/api/site/padrao", json={"base": {"temas": ["Ansiedade", "Luto"], "reembolso": True, "idiomas": ["Inglês"]}}).json()
    r = d["rascunho"]
    assert [s["tipo"] for s in r["secoes"]] == meusite.ORDEM and r["secoes"][0]["ligada"]
    assert "Sou Lívia Prado, psicóloga." in secao(r, "sobre")["texto"]
    assert "terapia cognitivo-comportamental" in secao(r, "como")["texto"]
    assert [i["titulo"] for i in secao(r, "temas")["itens"]] == ["Ansiedade", "Luto"] and secao(r, "temas")["ligada"]
    perguntas = [i["pergunta"] for i in secao(r, "perguntas")["itens"]]
    assert "Atende pelo plano de saúde?" in perguntas and "50 minutos" in secao(r, "perguntas")["itens"][1]["resposta"]
    assert any("inglês" in i["texto"] for i in secao(r, "como")["itens"])
    assert not secao(r, "onde")["ligada"] and secao(r, "horarios")["ligada"]       # online only; a new consultório shows its free times
    assert d["pendente"] and not d["no_ar"] and d["avisos"] == []


def test_the_psychologists_words_get_warnings_and_stay(api):
    r = api.get("/api/site").json()["rascunho"]
    sobre = {**secao(r, "sobre"), "texto": "Sou a melhor psicóloga da cidade. Primeira sessão grátis."}
    secoes = [sobre if s["tipo"] == "sobre" else {**s, "ligada": False} if s["tipo"] == "perguntas" else s for s in r["secoes"]]
    # the order the psychologist chose, and the cover always first and on
    secoes = [secoes[0], secoes[3], secoes[1]] + secoes[2:3] + secoes[4:]
    d = api.put("/api/site", json={"secoes": [{**s, "ligada": False} if s["tipo"] == "capa" else s for s in secoes]}).json()
    assert secao(d["rascunho"], "sobre")["texto"] == "Sou a melhor psicóloga da cidade. Primeira sessão grátis."
    assert [s["tipo"] for s in d["rascunho"]["secoes"]][:4] == ["capa", "temas", "sobre", "como"] and d["rascunho"]["secoes"][0]["ligada"]
    assert any(a.startswith("Em Sobre, uma frase se colocava acima") for a in d["avisos"])
    assert any("gratuidade" in a for a in d["avisos"])
    # junk is dropped: unknown sections, unknown fields, too many items, HTML
    lixo = [{"tipo": "depoimentos", "texto": "x"}, {"tipo": "temas", "itens": [{"titulo": f"<b>T{i}</b>", "texto": "x"} for i in range(20)], "x": 1}]
    d = api.put("/api/site", json={"secoes": lixo}).json()
    assert "depoimentos" not in [s["tipo"] for s in d["rascunho"]["secoes"]]
    assert len(secao(d["rascunho"], "temas")["itens"]) == 8 and secao(d["rascunho"], "temas")["itens"][0]["titulo"] == "T0"
    assert "x" not in secao(d["rascunho"], "temas")


def test_the_ai_writes_inside_the_rules_and_keeps_the_order(api, claude):
    antes = api.get("/api/site").json()["rascunho"]
    d = api.post("/api/site/ia", json={"base": {"sobre_voce": "Sou psicóloga há 8 anos, formada pela USP.", "publico": ["Adultos"],
                                                "temas": ["Ansiedade"], "tom": "acolhedor", "link": "liviaprado.com.br"}}).json()
    r = d["rascunho"]
    sobre = secao(r, "sobre")
    assert "Garanto" not in sobre["texto"] and "Trabalho com TCC" in sobre["texto"]       # the sentence that promised results went away
    assert any("tirei uma frase que prometia resultado" in a for a in d["avisos_ia"])
    assert "O site antigo mostra o valor da sessão. Deixei de fora." in d["avisos_ia"]
    assert "R$" not in json.dumps(secao(r, "perguntas"), ensure_ascii=False)                # the answer with the price went away
    assert [i["pergunta"] for i in secao(r, "perguntas")["itens"]] == ["É sigiloso?"]
    assert "—" not in secao(r, "como")["texto"]
    assert secao(r, "capa")["frase"] == "Psicoterapia para adultos, online e na Vila Mariana"
    assert [s["tipo"] for s in r["secoes"]] == [s["tipo"] for s in antes["secoes"]]       # the psychologist's order stays
    assert r["pautas"][0]["titulo"] == "Ansiedade antes de dormir" and r["base"]["link"] == "https://liviaprado.com.br"
    kw = claude.chamadas[-1]
    assert kw["tools"][0]["type"] == "web_fetch_20260209" and kw["tools"][0]["allowed_domains"] == ["liviaprado.com.br"]
    texto = "\n".join(b["text"] for b in kw["messages"][0]["content"] if b["type"] == "text")
    assert "Sou psicóloga há 8 anos" in texto and "Temas com que trabalha: Ansiedade" in texto
    assert api.post("/api/site/ia", json={"base": {"link": "http://10.0.0.1"}}).status_code == 422     # an address by number: refused


def test_one_section_again_and_the_monthly_limit(api, claude, monkeypatch):
    claude.fila.append({"secao": {"titulo": "Perguntas", "itens": [{"pergunta": "Quanto dura?", "resposta": "50 minutos."}]}, "avisos": []})
    d = api.post("/api/site/ia/secao", json={"tipo": "perguntas", "pedido": "Mais curto"}).json()
    assert secao(d["rascunho"], "perguntas")["itens"] == [{"pergunta": "Quanto dura?", "resposta": "50 minutos."}]
    assert d["antes"]["itens"][0]["pergunta"] == "É sigiloso?"                              # to undo on the screen
    assert "Mais curto" in json.dumps(claude.chamadas[-1]["messages"], ensure_ascii=False) and "tools" not in claude.chamadas[-1]
    assert api.post("/api/site/ia/secao", json={"tipo": "horarios", "pedido": "x"}).status_code == 422
    monkeypatch.setattr(meusite, "POR_MES", central.ia_no_mes(SLUG["s"], "site"))
    r = api.post("/api/site/ia/secao", json={"tipo": "sobre", "pedido": "Mais curto"})
    assert r.status_code == 402 and "deste mês" in r.json()["detail"]


def test_only_what_is_published_reaches_the_page(api):
    fora = anonimo()
    assert fora.get(f"/api/c/{SLUG['s']}").json()["site"] is None                           # a draft is the psychologist's
    assert fora.get(f"/api/c/{SLUG['s']}?site=rascunho").json()["site"] is None             # even when someone asks for it
    previa = api.get(f"/api/c/{SLUG['s']}?site=rascunho").json()
    assert previa["site"] and previa["previa"]                                              # the psychologist's preview
    api.post("/api/site/publicar", json={})
    pub = fora.get(f"/api/c/{SLUG['s']}").json()["site"]
    assert pub["secoes"][0]["tipo"] == "capa" and all("ligada" in s for s in pub["secoes"]) and all(s["ligada"] for s in pub["secoes"])
    assert pub["temas"] == ["Ansiedade"]
    assert not api.get("/api/site").json()["pendente"]
    api.put("/api/site", json={"base": {"temas": ["Ansiedade", "Luto"]}})
    assert api.get("/api/site").json()["pendente"] and fora.get(f"/api/c/{SLUG['s']}").json()["site"]["temas"] == ["Ansiedade"]
    api.post("/api/site/tirar", json={})
    assert fora.get(f"/api/c/{SLUG['s']}").json()["site"] is None and api.get("/api/site").json()["rascunho"]
    api.post("/api/site/publicar", json={})


def test_articles_from_draft_to_google(api):
    a = api.post("/api/artigos", json={"titulo": "Ansiedade: o que é e quando procurar ajuda?"}).json()
    assert a["slug"] == "ansiedade-o-que-e-e-quando-procurar-ajuda" and a["status"] == "rascunho"
    assert api.post(f"/api/artigos/{a['id']}/publicar", json={}).status_code == 422                 # empty: not an article yet
    corpo = "<p>Ansiedade é uma resposta do corpo.</p>\n\n# O que é\n\n* Preocupação\n* Tensão — no corpo\n\nGaranto que você vai melhorar. " * 3
    a = api.patch(f"/api/artigos/{a['id']}", json={"corpo": corpo, "resumo": "O que é ansiedade.", "temas": ["Ansiedade", "ansiedade ", ""]}).json()
    assert "<p>" not in a["corpo"] and "## O que é" in a["corpo"] and "- Preocupação" in a["corpo"] and "—" not in a["corpo"]
    assert "Garanto que você vai melhorar" in a["corpo"] and any("prometia resultado" in x for x in a["avisos"])   # warned, kept
    assert a["temas"] == ["Ansiedade", "ansiedade"]
    fora = anonimo()
    assert fora.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}").status_code == 404            # a draft is not public
    assert api.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}?previa=1").json()["previa"]      # except for its psychologist
    assert fora.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}?previa=1").status_code == 404
    a = api.patch(f"/api/artigos/{a['id']}", json={"titulo": "Ansiedade: quando procurar ajuda"}).json()
    assert a["slug"] == "ansiedade-quando-procurar-ajuda"                                  # the address follows the title until published
    api.post(f"/api/artigos/{a['id']}/publicar", json={})
    a = api.patch(f"/api/artigos/{a['id']}", json={"titulo": "Outro título"}).json()
    assert a["slug"] == "ansiedade-quando-procurar-ajuda"                                  # then it stays: shared links never break
    lido = fora.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}").json()
    assert lido["artigo"]["titulo"] == "Outro título" and lido["artigo"]["leitura"] >= 1 and not lido["previa"]
    assert fora.get(f"/api/c/{SLUG['s']}").json()["artigos"][0]["slug"] == a["slug"]
    assert f"/c/{SLUG['s']}/artigos/{a['slug']}" in fora.get("/sitemap.xml").text
    outro = api.post("/api/artigos", json={"titulo": "Ansiedade: quando procurar ajuda"}).json()
    assert outro["slug"] == "ansiedade-quando-procurar-ajuda-2"


def test_the_cover_is_public_only_while_its_article_is(api):
    png = personalizar.MAX_BYTES and "data:image/png;base64," + __import__("base64").b64encode(b"\x89PNG\r\n\x1a\n" + bytes(300)).decode()
    img = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png}).json()
    a = api.post("/api/artigos", json={"titulo": "Luto", "corpo": "Perder alguém dói. " * 20}).json()
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa": img["id"], "capa_de": "Luto"}).json()
    fora = anonimo()
    assert fora.get(f"/api/c/{SLUG['s']}/img/{img['id']}").status_code == 404
    api.post(f"/api/artigos/{a['id']}/publicar", json={})
    assert fora.get(f"/api/c/{SLUG['s']}/img/{img['id']}").status_code == 200
    api.post(f"/api/artigos/{a['id']}/despublicar", json={})
    assert fora.get(f"/api/c/{SLUG['s']}/img/{img['id']}").status_code == 404
    api.delete(f"/api/artigos/{a['id']}")
    with db.usar(central.caminho(SLUG["s"])):
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id = ?", img["id"]) == 0      # its cover went with it


def test_the_ai_writes_an_article_and_revises_it(api, claude, monkeypatch):
    a = api.post("/api/artigos/ia", json={"ideia": "Ansiedade à noite", "pontos": "rotina do sono", "tamanho": "curto"}).json()
    assert a["status"] == "rascunho" and a["ia_em"] and a["titulo"] == "Ansiedade antes de dormir: por que acontece"
    assert "curar" not in a["corpo"] and "vale conversar sobre isso em terapia" in a["corpo"]   # the promise went away
    assert any("prometia resultado" in x for x in a["avisos_ia"]) and "—" not in a["corpo"]
    assert a["post"]["frase"] and a["temas"] == ["Ansiedade", "Sono"]
    pedido = json.dumps(claude.chamadas[-1]["messages"], ensure_ascii=False)
    assert "Ansiedade à noite" in pedido and "about 400 words" in pedido and "Terapia Cognitivo-Comportamental" in pedido
    claude.fila.append(artigo_ia(titulo="Ansiedade à noite", corpo=artigo_ia()["corpo"].replace("Muita gente", "Muitas pessoas")))
    r = api.post(f"/api/artigos/{a['id']}/ia", json={"pedido": "Mais simples"}).json()
    assert r["corpo"].startswith("Muitas pessoas") and r["antes"]["titulo"] == "Ansiedade antes de dormir: por que acontece"
    assert "Mais simples" in json.dumps(claude.chamadas[-1]["messages"], ensure_ascii=False)
    claude.fila.append(artigo_ia(corpo="Curto."))
    usados = central.ia_no_mes(SLUG["s"], "artigo")
    assert api.post("/api/artigos/ia", json={"ideia": "Luto"}).status_code == 502            # too short to be an article
    assert central.ia_no_mes(SLUG["s"], "artigo") == usados                                  # and not one of the month's 5
    monkeypatch.setattr(artigos, "POR_MES", central.ia_no_mes(SLUG["s"], "artigo"))
    r = api.post("/api/artigos/ia", json={"ideia": "Luto"})
    assert r.status_code == 402 and "deste mês" in r.json()["detail"]
    assert api.get("/api/artigos").json()["pautas"][0]["titulo"] == "Ansiedade antes de dormir"    # the site's ideas for articles


@pytest.mark.skipif(not DIST.exists(), reason="web/dist não montado")
def test_an_article_page_carries_its_own_title_and_data(api):
    pub = next(a for a in api.get("/api/artigos").json()["artigos"] if a["status"] == "publicado")
    pagina = anonimo().get(f"/c/{SLUG['s']}/artigos/{pub['slug']}").text
    assert "<title>Outro título | Espaço Lívia Prado</title>" in pagina and '"@type": "BlogPosting"' in pagina
    assert '"propertyID": "CRP"' in pagina and '<meta property="og:type" content="article" />' in pagina
    assert "<noscript><article><h1>Outro título</h1>" in pagina
    assert "noindex" not in anonimo().get(f"/c/{SLUG['s']}/artigos/{pub['slug']}").headers.get("x-robots-tag", "")
    lista = anonimo().get(f"/c/{SLUG['s']}/artigos").text
    assert "<title>Artigos | Espaço Lívia Prado</title>" in lista
