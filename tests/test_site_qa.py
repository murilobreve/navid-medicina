"""Meu site, the QA round: what the code review and the browser found. An address the psychologist hid never comes back
(the wizard sends the whole cadastro on every step) nor reaches the site's words or the AI; "Montar sem IA" made again
keeps the order, what is on and the ideas for articles; a phone saved elsewhere without the area code does not lock the
wizard; deleting an article keeps its banner in the photo library; a picture replaced outside the photo manager forgets
its crop; the site without the AI starts from the wizard's own "Sobre você". The model is replaced by a fake."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import artigos, auth, busca, central, db, ia, main, meusite, personalizar

from .test_site2 import png, site_ia

SLUG: dict[str, str] = {}
ENDERECO = {"modalidade": "presencial", "cidade": "São Paulo", "end_uf": "SP", "end_cep": "04010000", "end_logradouro": "Rua Secreta, 10",
            "end_bairro": "Vila Mariana", "endereco_publico": "completo"}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Nunes", "crp": "06/777777", "email": "site-qa@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Clara Nunes Psicologia", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        c.put("/api/profile", json={"titulo_prof": "Psicóloga", "duracao": 50, "apresentacao": "", "telefone": "11987654321"})
        yield c


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []

    def enviar(**kw):
        chamadas.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(site_ia()))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=3000, output_tokens=2000, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas)


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def secao(d: dict, tipo: str) -> dict:
    return next(s for s in d["secoes"] if s["tipo"] == tipo)


def publico() -> dict:
    return TestClient(main.app).get(f"/api/c/{SLUG['s']}").json()


def test_a_hidden_address_stays_hidden(api, claude):
    e = api.put("/api/site/respostas", json={"cadastro": ENDERECO}).json()
    assert e["cadastro"]["mostrar_endereco"] and publico()["endereco"]["logradouro"] == "Rua Secreta, 10"
    # Divulgação, No Google: the switch off. The page keeps the modality and says only the city
    api.put("/api/profile", json={"mostrar_endereco": False})
    m = publico()
    assert m["modalidade"] == "presencial" and m["endereco"] is None
    cad = api.get("/api/site").json()["cadastro"]
    assert cad["modalidade"] == "presencial" and cad["mostrar_endereco"] is False
    # the wizard sends the whole cadastro back on every step, on "Montar" too: nothing comes back
    api.put("/api/site/respostas", json={"base": {"temas": ["Ansiedade"]}, "cadastro": cad})
    assert publico()["endereco"] is None
    d = api.post("/api/site/padrao", json={"base": {"temas": ["Ansiedade"], "como_chegar": "Perto do metrô."}, "cadastro": cad}).json()["rascunho"]
    assert publico()["endereco"] is None
    texto = json.dumps(d["secoes"], ensure_ascii=False)
    assert "Rua Secreta" not in texto and "Vila Mariana" not in texto and "04010" not in texto
    faq = {i["pergunta"]: i["resposta"] for i in secao(d, "perguntas")["itens"]}
    assert faq["Onde fica o consultório?"].startswith("O consultório fica em São Paulo.")
    # nor to the AI
    with no_consultorio():
        blocos = "\n".join(meusite.respostas_para_ia(meusite._base({})))
        assert "Rua Secreta" not in blocos and "Vila Mariana" not in blocos and "Endereço: não mostrar" in blocos
        assert "address" not in busca.dados_estruturados(auth.marca(), SLUG["s"], "https://x", "https://x", "")
    api.post("/api/site/ia", json={"base": {"temas": ["Ansiedade"]}, "cadastro": cad})
    prompt = "\n".join(b["text"] for b in claude.chamadas[-1]["messages"][0]["content"] if b["type"] == "text")
    assert "Rua Secreta" not in prompt and "Vila Mariana" not in prompt and publico()["endereco"] is None
    # the wizard's own switch: "Só a cidade" off, the address back on
    api.put("/api/site/respostas", json={"cadastro": {**cad, "mostrar_endereco": True, "endereco_publico": "bairro"}})
    assert publico()["endereco"] == {"logradouro": "", "bairro": "Vila Mariana", "cidade": "São Paulo", "uf": "SP", "cep": ""}
    api.put("/api/site/respostas", json={"cadastro": {**cad, "mostrar_endereco": False}})
    assert publico()["endereco"] is None
    # a street written in the words before it was hidden: said, so the psychologist takes it out
    d = api.get("/api/site").json()["rascunho"]
    perguntas = {**secao(d, "perguntas"), "itens": [{"pergunta": "Onde fica?", "resposta": "Na Rua Secreta, 10, em São Paulo."}]}
    e = api.put("/api/site", json={"secoes": [perguntas if s["tipo"] == "perguntas" else s for s in d["secoes"]]}).json()
    assert any(a.startswith("Em Perguntas frequentes, o texto ainda diz a rua") for a in e["avisos"])
    capa = {**secao(d, "capa"), "frase": "Psicoterapia para adultos no bairro Vila Mariana"}
    e = api.put("/api/site", json={"secoes": [capa if s["tipo"] == "capa" else s for s in e["rascunho"]["secoes"]]}).json()
    assert any(a.startswith("Em Capa, o texto ainda diz o bairro") for a in e["avisos"])
    api.put("/api/site/respostas", json={"cadastro": {**cad, "mostrar_endereco": True, "endereco_publico": "completo"}})
    assert not any("ainda diz a rua" in a for a in api.get("/api/site").json()["avisos"])
    api.put("/api/site/respostas", json={"cadastro": {**cad, "mostrar_endereco": False}})


def test_the_modality_and_divulgacaos_old_switch_agree(api):
    # starting to see people in person shows the address (unless said otherwise); online only turns it off
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online"}})
    with no_consultorio():
        assert db.value("SELECT mostrar_endereco FROM profile WHERE id = 1") == 0
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "ambos"}})
    assert publico()["endereco"]["logradouro"] == "Rua Secreta, 10"
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online", "mostrar_endereco": True}})
    assert publico()["modalidade"] == "online" and publico()["endereco"] is None
    # online, and "Atendo também presencialmente" turned on in Divulgação: in person too, as before the question
    api.put("/api/profile", json={"mostrar_endereco": True})
    assert publico()["modalidade"] == "ambos" and api.get("/api/site").json()["cadastro"]["modalidade"] == "ambos"
    with no_consultorio():
        assert busca.descricao_sugerida({"titulo_prof": "Psicóloga", "nome": "Clara", "modalidade": "presencial"}).startswith("Psicóloga, Clara. Atendimento presencial.")


def test_made_again_without_the_ai_keeps_the_order_and_the_ideas(api, claude):
    api.post("/api/site/ia", json={"base": {"temas": ["Ansiedade"], "sobre_voce": "Sou psicóloga."}})
    d = api.get("/api/site").json()["rascunho"]
    assert d["pautas"]
    contato = secao(d, "contato")
    secoes = [d["secoes"][0], contato] + [{**s, "ligada": False} if s["tipo"] == "primeira" else s for s in d["secoes"][1:] if s["tipo"] != "contato"]
    api.put("/api/site", json={"secoes": secoes})
    antes = api.get("/api/site").json()["rascunho"]
    r = api.post("/api/site/padrao", json={"base": antes["base"]}).json()["rascunho"]
    assert [s["tipo"] for s in r["secoes"]] == [s["tipo"] for s in antes["secoes"]]
    assert not secao(r, "primeira")["ligada"] and r["pautas"] == antes["pautas"]
    assert secao(r, "sobre")["texto"] == "Sou psicóloga."                         # the words made again, from the answers
    # and the AI made again keeps what was turned off too
    r = api.post("/api/site/ia", json={"base": antes["base"]}).json()["rascunho"]
    assert [s["tipo"] for s in r["secoes"]] == [s["tipo"] for s in antes["secoes"]] and not secao(r, "primeira")["ligada"]


def test_the_wizards_own_about_text_comes_first(api):
    api.put("/api/profile", json={"apresentacao": "Apresentação antiga do cadastro."})
    longo = "Sou psicóloga e gosto do que faço. " * 60
    with no_consultorio():
        sobre = secao(meusite.padrao({"sobre_voce": "Texto novo do assistente sobre mim."}), "sobre")["texto"]
        assert sobre == "Texto novo do assistente sobre mim."
        assert secao(meusite.padrao({}), "sobre")["texto"] == "Apresentação antiga do cadastro."
        cortado = secao(meusite.padrao({"sobre_voce": longo}), "sobre")["texto"]
        assert len(cortado) <= 1500 and cortado.endswith("faço.")                  # whole sentences, never cut in the middle


def test_a_phone_saved_elsewhere_does_not_lock_the_wizard(api):
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE profile SET telefone = '3333-4444' WHERE id = 1")  # saved before the check existed
    cad = api.get("/api/site").json()["cadastro"]
    assert cad["telefone"] == "3333-4444"
    assert api.put("/api/site/respostas", json={"base": {}, "cadastro": cad}).status_code == 200
    assert api.post("/api/site/padrao", json={"cadastro": cad}).status_code == 200
    # a new one is checked, here and in Configurações
    assert api.put("/api/site/respostas", json={"cadastro": {**cad, "telefone": "98765-4321"}}).status_code == 422
    assert api.put("/api/profile", json={"telefone": "98765-4321"}).status_code == 422
    assert api.put("/api/profile", json={"telefone": "3333-4444", "nome": "Clara Nunes"}).status_code == 200   # unchanged: saving the rest works
    assert api.put("/api/profile", json={"telefone": "(11) 98765-4321"}).status_code == 200
    # the session's length cleared on the screen keeps the agenda's
    assert api.put("/api/site/respostas", json={"cadastro": {"duracao": ""}}).json()["cadastro"]["duracao"] == 50


def test_deleting_an_article_keeps_its_banner(api):
    banner = api.post("/api/fotos", json={"papel": "artigo", "dados": png(12, 6)}).json()
    corpo = "Um texto sobre ansiedade, longo o bastante para publicar. " * 6
    a1 = api.post("/api/artigos", json={"titulo": "Primeiro", "corpo": corpo}).json()
    a2 = api.post("/api/artigos", json={"titulo": "Segundo", "corpo": corpo}).json()
    for a in (a1, a2):
        api.patch(f"/api/artigos/{a['id']}", json={"capa": banner["id"], "capa_tipo": "banner", "capa_de": ""})
    api.post(f"/api/artigos/{a2['id']}/publicar", json={})
    api.delete(f"/api/artigos/{a1['id']}")
    assert banner["id"] in [f["id"] for f in api.get("/api/fotos?papel=artigo").json()["fotos"]]
    api.delete(f"/api/artigos/{a2['id']}")                                          # its last article: still in the library
    assert banner["id"] in [f["id"] for f in api.get("/api/fotos?papel=artigo").json()["fotos"]]
    # the art drawn for an article goes with it
    arte = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png()}).json()
    a3 = api.post("/api/artigos", json={"titulo": "Terceiro", "corpo": corpo}).json()
    api.patch(f"/api/artigos/{a3['id']}", json={"capa": arte["id"], "capa_de": "Terceiro"})
    api.delete(f"/api/artigos/{a3['id']}")
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id = ?", arte["id"]) == 0


def test_the_art_is_drawn_in_the_sites_colours(api):
    a = api.post("/api/artigos", json={"titulo": "Cores"}).json()
    api.put("/api/profile", json={"cor": "#3D6FE6", "cor_escura": "#152035"})
    base = api.get("/api/site").json()["respostas"]
    api.put("/api/site/respostas", json={"base": {**base, "visual": {"cores": "consultorio"}}})
    assert api.get(f"/api/artigos/{a['id']}").json()["cores"] == {"cor": "#3D6FE6", "cor_escura": "#152035"}
    api.put("/api/site/respostas", json={"base": {**base, "visual": {"cores": "proprias", "cor": "#9CC5A1", "cor_escura": "#1E2B24"}}})
    cores = api.get(f"/api/artigos/{a['id']}").json()["cores"]
    assert cores["cor"].upper() == "#9CC5A1" and personalizar.contraste(cores["cor_escura"], "#FFFFFF") >= 4.5


def test_a_picture_replaced_outside_the_photo_manager_forgets_its_crop(api):
    recorte = {"proporcao": "redondo", "zoom": 1.2, "x": 0, "y": 0, "giro": 0, "w": 8, "h": 8, "fundo": "#FFFFFF"}
    orig = api.post("/api/fotos", json={"papel": "original", "dados": png(40, 40)}).json()
    api.post("/api/fotos/perfil", json={"campo": "foto", "dados": png(8, 8), "original": orig["id"], "recorte": recorte})
    assert api.get("/api/fotos").json()["perfil"]["foto"]["original"] == orig["id"]
    # a look applied with a logo (Personalizar com IA): "Ajustar o recorte" would bring the old photo back
    logo = api.post("/api/personalizar/imagens", json={"papel": "logo", "dados": png(6, 6)}).json()
    with no_consultorio():
        p = personalizar._guardar_proposta({"resumo": "Logo novo", "cores": {"marca": "#3D6FE6", "escura": "#152035"}, "estilo": {}, "textos": {},
                                            "imagens": {"logo": logo["id"]}}, {}, "ia")
    r = api.post(f"/api/personalizar/propostas/{p['id']}/aplicar", json={"partes": ["imagens"]}).json()
    assert r["marca"]["foto_tipo"] == "logo" and "foto" not in api.get("/api/fotos").json()["perfil"]
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id = ?", orig["id"]) == 0          # its original, unused, goes away
    # a version restored: the same
    orig2 = api.post("/api/fotos", json={"papel": "original", "dados": png(40, 40)}).json()
    api.post("/api/fotos/perfil", json={"campo": "foto", "dados": png(9, 9), "original": orig2["id"], "recorte": recorte})
    vid = r["versoes"][0]["id"]
    api.post(f"/api/personalizar/versoes/{vid}/restaurar", json={})
    assert "foto" not in api.get("/api/fotos").json()["perfil"]
    # and a picture sent straight to the profile
    orig3 = api.post("/api/fotos", json={"papel": "original", "dados": png(40, 50)}).json()
    api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": png(8, 10), "original": orig3["id"], "recorte": {**recorte, "proporcao": "retrato"}})
    api.put("/api/profile", json={"foto_psi": api.get("/api/profile").json()["foto_psi"]})       # the same picture: the crop stays
    assert api.get("/api/fotos").json()["perfil"]["foto_psi"]["original"] == orig3["id"]
    api.put("/api/profile", json={"foto_psi": png(7, 9)})
    assert "foto_psi" not in api.get("/api/fotos").json()["perfil"]


def test_the_body_keeps_paragraphs_in_more_formats():
    # the AI's paragraphs with a single break and a numbered list after a sentence; a list item with bold
    assert artigos.limpar_corpo("Primeiro parágrafo.\nSegundo parágrafo.\n1. Um\n2. Dois\nDepois.") == \
        "Primeiro parágrafo.\n\nSegundo parágrafo.\n\n1. Um\n2. Dois\n\nDepois."
    assert artigos.limpar_corpo("- **Pausas.** Curtas.\n- Outra") == "- **Pausas.** Curtas.\n- Outra"
    # Windows line breaks and spaces at the ends
    assert artigos.limpar_corpo("  Um.  \r\n\r\n\r\n  Dois.  ") == "Um.\n\nDois."


def test_the_ai_writes_from_any_answer(claude):
    with TestClient(main.app) as c:
        c.post("/api/auth/criar-consultorio", json={"nome": "Rui Prado", "crp": "06/111112", "email": "site-qa-b@exemplo.com.br",
                                                   "senha": "senha-forte-1", "abordagens": ["tcc"]})
        r = c.post("/api/site/ia", json={"base": {}})
        assert r.status_code == 422 and r.json()["detail"] == meusite.SEM_MATERIAL
        assert not claude.chamadas                                                   # nothing asked, nothing spent
        # how and where alone is enough: the approach and the modality give the AI something true to write
        assert c.post("/api/site/ia", json={"base": {}, "cadastro": {"modalidade": "online"}}).status_code == 200
        assert len(claude.chamadas) == 1
    with TestClient(main.app) as c:
        c.post("/api/auth/criar-consultorio", json={"nome": "Lia Mota", "crp": "06/111113", "email": "site-qa-c@exemplo.com.br",
                                                   "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert c.post("/api/site/ia", json={"base": {"formacao": [{"tipo": "graduacao", "nome": "Psicologia"}]}}).status_code == 200
        assert c.post("/api/site/ia", json={"base": {"idiomas": ["Inglês"]}}).status_code == 200
