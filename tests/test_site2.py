"""Meu site, second round: the wizard asks a lot and everything is optional, the answers (and the consultório's own data:
how and where it sees people) reach the site made without the AI, the AI's prompt and the public page; the AI's notes
never say "não informou" for what was answered, and what was skipped comes with the step to complete it. Articles:
the cover is the art or a banner (old "foto" and "nenhuma" converted), and the body comes out in real paragraphs. The
photo manager keeps each crop with its original. The model is replaced by a fake."""
import json
import struct
import zlib
from base64 import b64encode
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import artigos, central, db, ia, main, meusite

SLUG: dict[str, str] = {}


def png(w: int = 4, h: int = 3) -> str:
    """A real (tiny) PNG of w x h, as a data URL."""
    linha = b"\x00" + b"\x80\x90\xa0" * w
    def bloco(tipo: bytes, dados: bytes) -> bytes:
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)
    dados = (b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
             + bloco(b"IDAT", zlib.compress(linha * h)) + bloco(b"IEND", b""))
    return "data:image/png;base64," + b64encode(dados).decode()


def jpeg_cabecalho(w: int, h: int) -> bytes:
    """Only the start of a JPEG, up to its frame header: what _dimensoes reads."""
    app0 = b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof = b"\xff\xc0" + struct.pack(">HBHHB", 17, 8, h, w, 3) + b"\x01\x22\x00\x02\x11\x01\x03\x11\x01"
    return b"\xff\xd8" + app0 + sof + b"\xff\xd9"


def site_ia(**mudar) -> dict:
    d = {"frase": "Psicoterapia para adultos, em São Paulo",
         "sobre": {"titulo": "Sobre mim", "texto": "Sou psicóloga e atendo adultos há 10 anos.", "formacao": ["Doutorado inventado pela IA"]},
         "como": {"titulo": "Como eu trabalho", "texto": "Com calma e combinados claros.", "itens": [{"titulo": "Presencial", "texto": "No consultório."}]},
         "temas": {"titulo": "Com o que posso ajudar", "intro": "", "itens": [{"titulo": "Ansiedade", "texto": "Preocupação que não para."}]},
         "primeira": {"titulo": "Como é a primeira conversa", "passos": [{"titulo": "Contato", "texto": "Você escolhe um horário."}]},
         "perguntas": {"titulo": "Perguntas frequentes", "itens": [{"pergunta": "É sigiloso?", "resposta": "Sim."}]},
         "contato": {"titulo": "Vamos conversar?", "texto": "Deixe o seu contato."},
         "pautas": [{"titulo": "Ansiedade antes de dormir", "angulo": "Por que a cabeça acelera."}],
         "avisos": ["Você não informou a cidade, por isso o site fala só de atendimento online. Corrigi a escrita do seu texto e mantive "
                    "10 anos de experiência, a UNICIVE e a graduação em Administração. Confira se está certo.",
                    "Você não informou o nome da especialização nem a instituição dela, então escrevi de forma geral.",
                    "O site antigo mostra o valor da sessão. Deixei de fora."]}
    d.update(mudar)
    return d


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Marina Souto", "crp": "06/654321", "email": "site2@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Marina Souto Psicologia", "abordagens": ["tcc"]})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        c.put("/api/profile", json={"titulo_prof": "Psicóloga", "cidade": "", "duracao": 50, "apresentacao": "", "telefone": "11987654321"})
        yield c


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []
    fila: list = []

    def enviar(**kw):
        chamadas.append(kw)
        dados = fila.pop(0) if fila else site_ia()
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(dados))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=3000, output_tokens=2000, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas, fila=fila)


def secao(d: dict, tipo: str) -> dict:
    return next(s for s in d["secoes"] if s["tipo"] == tipo)


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


FORMACAO = [{"tipo": "graduacao", "nome": "Psicologia", "instituicao": "UNICIVE", "ano": "2014"},
            {"tipo": "especializacao", "nome": "Especialização em Ansiedade e depressão", "instituicao": "", "ano": ""},
            {"tipo": "outra", "nome": "graduação em Administração", "instituicao": "", "ano": "2008"}]


def test_the_audience_suggestions_left_two_out(api):
    assert "Gestantes e puérperas" not in meusite.PUBLICOS and "Pessoas LGBTQIA+" not in meusite.PUBLICOS
    e = api.get("/api/site").json()
    assert e["opcoes"]["publicos"] == meusite.PUBLICOS and list(e["passos"]) == ["sobre", "formacao", "publico", "onde", "visual", "jeito"]
    # before anything is answered, the cadastro fills in what it knows
    assert e["respostas"]["contato"] == ["whatsapp"] and e["respostas"]["email"] == "site2@exemplo.com.br"
    assert e["cadastro"]["modalidade"] == "" and e["cadastro"]["duracao"] == 50


def test_the_answers_are_kept_and_bounded(api):
    base = {"sobre_voce": "x" * 3000, "anos": "200", "idade_min": 30, "idade_max": 18,
            "formacao": FORMACAO + [{"tipo": "pos", "nome": "?"}, {"tipo": "curso", "nome": "", "instituicao": ""},
                                    {"tipo": "mestrado", "nome": "y" * 300, "instituicao": "PUC", "ano": "1890"}] + [{"tipo": "curso", "nome": f"C{i}"} for i in range(20)],
            "acessibilidade": [f"A{i}" for i in range(10)], "convenios": [f"Plano {i}" for i in range(15)], "publico": ["Adultos", "Adultos"],
            "visual": {"estilo": "barroco", "fonte": "arredondada", "capa": "lado", "logo": "iniciais", "cores": "proprias", "cor": "#FFF59D", "cor_escura": "#8899AA"},
            "contato": ["fax", "email"], "email": "nao-e-email", "resposta_horas": 500, "tom": "grosseiro"}
    r = api.put("/api/site/respostas", json={"base": base}).json()["respostas"]
    assert len(r["sobre_voce"]) <= 2000 and r["anos"] is None and (r["idade_min"], r["idade_max"]) == (18, 30)
    assert len(r["formacao"]) == 14 and all(f["tipo"] in meusite.FORMACOES for f in r["formacao"])
    mestrado = next(f for f in r["formacao"] if f["tipo"] == "mestrado")
    assert len(mestrado["nome"]) <= 100 and mestrado["ano"] == ""
    assert len(r["acessibilidade"]) == 6 and len(r["convenios"]) == 10 and r["publico"] == ["Adultos"]
    v = r["visual"]
    assert v["estilo"] == "" and v["fonte"] == "arredondada" and v["capa"] == "lado" and v["cores"] == "proprias"
    from app import personalizar  # the dark colour gets darker for the white text on it; each keeps its text readable
    assert personalizar.contraste(v["cor_escura"], "#FFFFFF") >= 4.5 and personalizar.contraste(v["cor"], personalizar.sobre(v["cor"])) >= 4.5
    assert r["contato"] == ["email"] and r["email"] == "" and r["resposta_horas"] is None and r["tom"] == "acolhedor"
    # kept between visits, before any site exists
    assert api.get("/api/site").json()["respostas"]["visual"]["fonte"] == "arredondada"


def test_how_and_where_go_to_the_profile(api):
    assert api.put("/api/site/respostas", json={"cadastro": {"modalidade": "às vezes"}}).status_code == 422
    assert api.put("/api/site/respostas", json={"cadastro": {"end_uf": "São Paulo"}}).status_code == 422
    assert api.put("/api/site/respostas", json={"cadastro": {"duracao": 5}}).status_code == 422
    assert api.put("/api/site/respostas", json={"cadastro": {"telefone": "123"}}).status_code == 422
    cad = {"modalidade": "presencial", "cidade": "São Paulo", "end_uf": "sp", "end_cep": "04010-000", "end_logradouro": "Rua Domingos de Morais, 100",
           "end_bairro": "Vila Mariana", "endereco_publico": "bairro", "duracao": "45"}
    e = api.put("/api/site/respostas", json={"cadastro": cad}).json()
    assert e["cadastro"]["modalidade"] == "presencial" and e["cadastro"]["end_uf"] == "SP" and e["cadastro"]["duracao"] == 45
    m = TestClient(main.app).get(f"/api/c/{SLUG['s']}").json()
    assert m["modalidade"] == "presencial"
    assert m["endereco"] == {"logradouro": "", "bairro": "Vila Mariana", "cidade": "São Paulo", "uf": "SP", "cep": ""}   # only the neighbourhood
    api.put("/api/site/respostas", json={"cadastro": {"endereco_publico": "completo"}})
    assert TestClient(main.app).get(f"/api/c/{SLUG['s']}").json()["endereco"]["logradouro"] == "Rua Domingos de Morais, 100"
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online"}})
    m = TestClient(main.app).get(f"/api/c/{SLUG['s']}").json()
    assert m["modalidade"] == "online" and m["endereco"] is None                                                  # online only: no address
    with no_consultorio():
        assert db.value("SELECT mostrar_endereco FROM profile WHERE id = 1") == 0
        # before the question existed: the address shown on the page meant in person (and online)
        with db.tx() as c:
            c.execute("UPDATE profile SET modalidade = '', mostrar_endereco = 1 WHERE id = 1")
        assert meusite.modalidade(db.row("SELECT * FROM profile WHERE id = 1")) == "ambos"


def test_the_site_without_the_ai_follows_the_modality(api):
    base = {"publico": ["Adultos"], "idade_min": 16, "anos": 10, "formacao": FORMACAO, "como_chegar": "A duas quadras do metrô Ana Rosa.",
            "acessibilidade": ["Elevador"], "convenios": ["Bradesco Saúde"], "reembolso": True, "contato": ["whatsapp"], "resposta_horas": 24,
            "temas": ["Ansiedade"]}
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "presencial", "endereco_publico": "completo"}})
    r = api.post("/api/site/padrao", json={"base": base}).json()["rascunho"]
    sobre = secao(r, "sobre")
    assert "Atendo adultos a partir de 16 anos, presencialmente, no bairro Vila Mariana, em São Paulo." in sobre["texto"]
    assert "Atuo na psicologia há 10 anos." in sobre["texto"]
    assert sobre["formacao"] == ["Graduação em Psicologia, UNICIVE (2014)", "Especialização em Ansiedade e depressão",
                                 "Graduação em Administração (2008)"]
    itens = [i["titulo"] for i in secao(r, "como")["itens"]]
    assert "Presencial" in itens and "Online, por vídeo" not in itens
    faq = {i["pergunta"]: i["resposta"] for i in secao(r, "perguntas")["itens"]}
    assert "Como funciona a terapia online?" not in faq
    assert "Rua Domingos de Morais, 100" in faq["Onde fica o consultório?"] and "metrô Ana Rosa" in faq["Onde fica o consultório?"]
    assert faq["Atende pelo plano de saúde?"].startswith("Atendo pelo plano Bradesco Saúde.") and "recibo" in faq["Atende pelo plano de saúde?"]
    assert "em até 24 horas" in faq["Como marco a primeira conversa?"] and secao(r, "onde")["ligada"]
    # both ways
    r = api.post("/api/site/padrao", json={"base": base, "cadastro": {"modalidade": "ambos"}}).json()["rascunho"]
    itens = [i["titulo"] for i in secao(r, "como")["itens"]]
    assert itens[:2] == ["Online, por vídeo", "Também presencial"] and "online e presencialmente" in secao(r, "sobre")["texto"]
    # online only: nothing about an office
    r = api.post("/api/site/padrao", json={"base": base, "cadastro": {"modalidade": "online"}}).json()["rascunho"]
    assert "Presencial" not in json.dumps(secao(r, "como"), ensure_ascii=False) and not secao(r, "onde")["ligada"]
    assert "Onde fica o consultório?" not in [i["pergunta"] for i in secao(r, "perguntas")["itens"]]
    pub = api.get(f"/api/c/{SLUG['s']}?site=rascunho").json()
    assert pub["modalidade"] == "online" and pub["site"]["contato"]["resposta_horas"] == 24
    assert pub["site"]["onde"]["como_chegar"] == "A duas quadras do metrô Ana Rosa."


def test_the_prompt_reads_every_answer(api, claude):
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "ambos", "end_uf": "SP", "endereco_publico": "bairro"}})
    base = {"sobre_voce": "Sou psicóloga clínica e gosto de explicar o que fazemos.", "anos": 10, "formacao": FORMACAO, "publico": ["Adultos"],
            "temas": ["Ansiedade"], "como_chegar": "Perto do metrô.", "convenios": [], "reembolso": False,
            "visual": {"estilo": "acolhedor", "fonte": "classica", "capa": "lado"}, "contato": ["whatsapp", "email"],
            "email": "contato@marinasouto.com.br", "resposta_horas": 24, "tom": "leve"}
    d = api.post("/api/site/ia", json={"base": base}).json()
    texto = "\n".join(b["text"] for b in claude.chamadas[-1]["messages"][0]["content"] if b["type"] == "text")
    for trecho in ("Modalidade: online, por vídeo, e presencial, no consultório", "Cidade de onde atende: São Paulo, SP",
                   "Bairro do consultório: Vila Mariana", "o site mostra só o bairro e a cidade (não escreva a rua)", "Como chegar: Perto do metrô.",
                   "- Graduação em Psicologia, UNICIVE (2014)", "- Especialização em Ansiedade e depressão", "Anos de experiência: 10",
                   "Públicos: Adultos", f"Idade: {meusite.PULOU}", "Temas com que trabalha: Ansiedade", "Estilo: Acolhedor",
                   "Letra dos títulos: Clássica serifada", "Capa: Foto ao lado", "Contato preferido: WhatsApp, E-mail", "Responde em até: 24 horas",
                   "Tom: leve", "Planos de saúde: não atende por planos", "Recibo para reembolso do plano de saúde: não emite",
                   "Sou psicóloga clínica e gosto de explicar"):
        assert trecho in texto, trecho
    assert "presencial na" not in texto and "na cidade" not in texto and "\nCidade: " not in texto
    assert "Rua Domingos" not in texto                                                         # the street stays out when only the neighbourhood shows
    sobre = secao(d["rascunho"], "sobre")
    assert sobre["formacao"][0] == "Graduação em Psicologia, UNICIVE (2014)" and "Doutorado inventado pela IA" not in sobre["formacao"]
    # the AI's notes: nothing "não informou" (the wizard says it itself, with the step); the rest stays
    assert not any("não informou" in a.lower() for a in d["avisos_ia"])
    assert any(a.startswith("Corrigi a escrita do seu texto") for a in d["avisos_ia"])
    assert "O site antigo mostra o valor da sessão. Deixei de fora." in d["avisos_ia"]
    assert "Never write that something was not informed" in json.dumps(claude.chamadas[-1]["system"], ensure_ascii=False)


def test_what_was_skipped_comes_with_its_step(api):
    e = api.get("/api/site").json()
    assert {f["passo"] for f in e["faltas"]} == {"visual"}                          # only the photo is missing: the rest was answered
    base = {**e["respostas"], "formacao": FORMACAO + [{"tipo": "especializacao", "nome": "", "instituicao": "Instituto Paulista", "ano": ""}]}
    e = api.put("/api/site/respostas", json={"base": base}).json()
    especializacao = next(f for f in e["faltas"] if "especialização" in f["texto"].lower())
    assert especializacao["texto"].endswith("Dá para completar no passo Formação do assistente.")
    api.put("/api/site/respostas", json={"cadastro": {"cidade": ""}})
    falta = next(f for f in api.get("/api/site").json()["faltas"] if f["passo"] == "onde")
    assert "cidade" in falta["texto"] and falta["texto"].endswith("Dá para completar no passo Como e onde do assistente.")
    assert not any("não informou" in f["texto"] for f in api.get("/api/site").json()["faltas"])
    api.put("/api/site/respostas", json={"cadastro": {"cidade": "São Paulo"}})
    # the formation completed later goes straight to the site's draft
    base = {**api.get("/api/site").json()["respostas"], "formacao": [{"tipo": "graduacao", "nome": "Psicologia", "instituicao": "USP", "ano": "2010"}]}
    e = api.put("/api/site/respostas", json={"base": base}).json()
    assert secao(e["rascunho"], "sobre")["formacao"] == ["Graduação em Psicologia, USP (2010)"]
    assert not any(f["passo"] == "formacao" for f in e["faltas"])


def test_a_started_site_follows_what_is_completed_later(api):
    api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online"}})
    api.post("/api/site/padrao", json={"base": {**api.get("/api/site").json()["respostas"], "temas": []}})
    d = api.get("/api/site").json()["rascunho"]
    assert not secao(d, "onde")["ligada"] and not secao(d, "temas")["ligada"] and not secao(d, "espaco")["ligada"]
    # in person, with the address: "Onde atendo" turns on; the themes answered fill the empty section
    e = api.put("/api/site/respostas", json={"cadastro": {"modalidade": "ambos"}, "base": {**api.get("/api/site").json()["respostas"], "temas": ["Luto"]}}).json()
    assert secao(e["rascunho"], "onde")["ligada"] and secao(e["rascunho"], "temas")["ligada"]
    assert [i["titulo"] for i in secao(e["rascunho"], "temas")["itens"]] == ["Luto"]
    # the first photo of the space turns its section on, the last one taken off turns it off
    foto = api.post("/api/fotos", json={"papel": "espaco", "dados": png(8, 6)}).json()
    assert secao(api.put("/api/site/respostas", json={"cadastro": {"galeria": [foto["id"]]}}).json()["rascunho"], "espaco")["ligada"]
    assert not secao(api.put("/api/site/respostas", json={"cadastro": {"galeria": []}}).json()["rascunho"], "espaco")["ligada"]
    e = api.put("/api/site/respostas", json={"cadastro": {"modalidade": "online"}}).json()
    assert not secao(e["rascunho"], "onde")["ligada"]
    assert api.put("/api/site/respostas", json={"cadastro": {"galeria": ["inexistente1"]}}).status_code == 422
    a = api.post("/api/artigos", json={"titulo": "Um artigo"}).json()
    assert api.get(f"/api/artigos/{a['id']}").json()["ia"] is False                      # the editor knows whether the AI is on


def test_the_draft_preview_exists_before_the_site(api):
    with TestClient(main.app) as c:
        c.post("/api/auth/criar-consultorio", json={"nome": "Rui Prado", "crp": "06/111111", "email": "site2b@exemplo.com.br",
                                                   "senha": "senha-forte-1", "abordagens": ["tcc"]})
        slug = c.get("/api/auth/estado").json()["user"]["slug"]
        c.put("/api/site/respostas", json={"base": {"visual": {"estilo": "natural"}, "temas": ["Luto"]}})
        m = c.get(f"/api/c/{slug}?site=rascunho").json()
        assert m["previa"] and m["site"]["visual"]["estilo"] == "natural" and m["site"]["temas"] == ["Luto"]
        assert TestClient(main.app).get(f"/api/c/{slug}?site=rascunho").json()["site"] is None


def test_the_cover_is_the_art_or_a_banner(api):
    a = api.post("/api/artigos", json={"titulo": "Luto", "corpo": "Perder alguém dói. " * 20}).json()
    assert api.patch(f"/api/artigos/{a['id']}", json={"capa_tipo": "nenhuma"}).status_code == 422
    arte = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png()}).json()
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa": arte["id"], "capa_de": "Luto"}).json()
    assert a["capa_tipo"] == "arte" and a["capa_url"]
    # "Banner" chosen and nothing sent yet: no cover, never the old art
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa_tipo": "foto"}).json()
    assert a["capa_tipo"] == "banner" and a["capa_url"] == ""
    api.post(f"/api/artigos/{a['id']}/publicar", json={})
    fora = TestClient(main.app)
    assert fora.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}").json()["artigo"]["capa"] == ""
    banner = api.post("/api/fotos", json={"papel": "artigo", "dados": png(12, 6)}).json()
    a = api.patch(f"/api/artigos/{a['id']}", json={"capa": banner["id"], "capa_tipo": "banner", "capa_de": ""}).json()
    assert a["capa_url"].endswith(banner["id"])
    assert fora.get(f"/api/c/{SLUG['s']}/artigos/{a['slug']}").json()["artigo"]["capa"].endswith(banner["id"])
    assert fora.get(f"/api/c/{SLUG['s']}/img/{banner['id']}").status_code == 200
    # back to the art: the banner stays in the library, to be used again
    nova = api.post("/api/personalizar/imagens", json={"papel": "artigo", "dados": png()}).json()
    api.patch(f"/api/artigos/{a['id']}", json={"capa_tipo": "arte", "capa": nova["id"], "capa_de": "Luto"})
    fotos = api.get("/api/fotos?papel=artigo").json()["fotos"]
    assert banner["id"] in [f["id"] for f in fotos] and nova["id"] not in [f["id"] for f in fotos]   # the art is not a photo
    # the old names, in articles kept before: read and converted
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE artigos SET capa_tipo = 'nenhuma' WHERE id = ?", (a["id"],))
            velho = c.execute("INSERT INTO artigos (slug, titulo, capa, capa_tipo, capa_de, criado_em, atualizado_em) VALUES "
                              "('velho', 'Velho', ?, 'foto', '', '2026-01-01T10:00', '2026-01-01T10:00')", (banner["id"],)).lastrowid
        assert artigos._saida(db.row("SELECT * FROM artigos WHERE id = ?", velho))["capa_tipo"] == "banner"
    lista = {x["id"]: x for x in api.get("/api/artigos").json()["artigos"]}
    assert lista[a["id"]]["capa_tipo"] == "arte" and lista[velho]["capa_tipo"] == "banner" and lista[velho]["capa_url"]
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM artigos WHERE capa_tipo NOT IN ('arte', 'banner')") == 0


@pytest.mark.parametrize("bruto, esperado", [
    # paragraphs separated by one line break: each sentence-ending line starts a new paragraph
    ("Muita gente sente isso. É comum.\nDurante o dia, a gente adia.\nÀ noite, aparece.",
     "Muita gente sente isso. É comum.\n\nDurante o dia, a gente adia.\n\nÀ noite, aparece."),
    # lines broken in the middle of a sentence: one paragraph
    ("Durante o dia a gente adia as preocupações e segue com as tarefas que precisam ser\nfeitas até a noite chegar.\n\nOutro parágrafo.",
     "Durante o dia a gente adia as preocupações e segue com as tarefas que precisam ser feitas até a noite chegar.\n\nOutro parágrafo."),
    # markdown of all kinds: headings, bold lines as subtitles, bullets, "1)", quotes
    ("### Por que acontece\nÀ noite.\n**O que ajuda**\n* Anotar\n* Respirar\n1) Primeiro\n2) Segundo\n> Uma frase\n> que continua.\nFim.",
     "## Por que acontece\n\nÀ noite.\n\n## O que ajuda\n\n- Anotar\n- Respirar\n\n1. Primeiro\n2. Segundo\n\n> Uma frase que continua.\n\nFim."),
    # HTML
    ("<p>Um <b>texto</b>.</p><ul><li>um</li><li>dois</li></ul><h2>Depois</h2><p>Fim — sem travessão.</p>",
     "Um texto.\n\n- um\n- dois\n\n## Depois\n\nFim, sem travessão."),
    # a title written without its mark, then a list item that goes on in the next line
    ("Por que acontece\nDurante o dia.\n- Sair da cama\nquando não dá sono.\nDepois da lista.",
     "Por que acontece\n\nDurante o dia.\n\n- Sair da cama quando não dá sono.\n\nDepois da lista."),
])
def test_the_body_comes_out_in_paragraphs(bruto, esperado):
    assert artigos.limpar_corpo(bruto) == esperado


def test_the_body_keeps_bold_and_italics():
    assert artigos.limpar_corpo("Um _itálico_, um __negrito__ e um nome_de_arquivo.") == "Um *itálico*, um **negrito** e um nome_de_arquivo."
    assert artigos.limpar_corpo("**Isto é uma frase inteira em negrito.**") == "**Isto é uma frase inteira em negrito.**"


def test_photos_keep_their_original_and_can_be_cropped_again(api):
    original = api.post("/api/fotos", json={"papel": "original", "dados": png(40, 30)}).json()
    recorte = {"proporcao": "capa", "zoom": 1.4, "x": 0.1, "y": -0.2, "giro": 90, "w": 16, "h": 9, "fundo": "#FFFFFF"}
    capa = api.post("/api/fotos", json={"papel": "capa", "dados": png(16, 9), "original": original["id"], "recorte": recorte}).json()
    assert (capa["w"], capa["h"]) == (16, 9) and capa["original"] == original["id"] and capa["recorte"]["giro"] == 90
    api.put("/api/site/respostas", json={"cadastro": {"capa": capa["id"]}})
    assert api.get("/api/fotos?papel=capa").json()["fotos"][0]["usos"] == ["capa"]
    # cropped again: the new one takes the old one's place, the old one goes away
    nova = api.post("/api/fotos", json={"papel": "capa", "dados": png(32, 18), "original": original["id"], "recorte": {**recorte, "zoom": 2},
                                        "substitui": capa["id"]}).json()
    assert api.get("/api/site").json()["cadastro"]["capa"] == nova["id"]
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id = ?", capa["id"]) == 0
    # deleted from the library: off the site too, and its original with it
    assert api.delete(f"/api/fotos/{nova['id']}").json()["ok"]
    assert api.get("/api/site").json()["cadastro"]["capa"] == ""
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE id IN (?, ?)", nova["id"], original["id"]) == 0
    # the psychologist's own photo, with its original, to adjust later
    orig = api.post("/api/fotos", json={"papel": "original", "dados": png(50, 60)}).json()
    r = api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": png(8, 10), "original": orig["id"], "recorte": {**recorte, "proporcao": "retrato"}}).json()
    assert r["recorte"]["original"] == orig["id"]
    perfil = api.get("/api/fotos").json()["perfil"]
    assert perfil["foto_psi"]["original"] == orig["id"] and perfil["foto_psi"]["recorte"]["proporcao"] == "retrato"
    assert api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": "data:text/html;base64,AAAA"}).status_code == 422
    assert api.post("/api/fotos", json={"papel": "material", "dados": png()}).status_code == 422          # what only goes to the AI: not here
    # an original is private: the public address never serves it
    assert TestClient(main.app).get(f"/api/c/{SLUG['s']}/img/{orig['id']}").status_code == 404


def test_sizes_come_from_the_files_own_header():
    assert meusite._dimensoes(jpeg_cabecalho(1200, 630)) == (1200, 630)
    assert meusite._dimensoes(__import__("base64").b64decode(png(7, 5).split(",")[1])) == (7, 5)
    assert meusite._dimensoes(b"nada") == (0, 0)
