"""Personalizar com IA: the model proposes inside Navid's mould, the server checks and fixes everything, nothing reaches the
patients before the psychologist applies it, and every change can be undone. The model is replaced by a fake."""
import base64
import json
from types import SimpleNamespace

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

from app import central, db, ia, main, personalizar

SLUG: dict[str, str] = {}

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + bytes(200)
JPEG = b"\xff\xd8\xff\xe0" + bytes(300)
GIF = b"GIF89a" + bytes(100)


def data_url(dados: bytes, mime: str = "image/png") -> str:
    return f"data:{mime};base64,{base64.b64encode(dados).decode()}"


def boa(**mudar) -> dict:
    """A proposal as the model would write it."""
    d = {
        "resumo": "Verde-sálvia do logo, letra editorial e capa com a foto da sala",
        "cores": {"marca": "#7FB08A", "escura": "#1E2B24"},
        "estilo": {"fonte": "editorial", "cantos": "redondos", "densidade": "confortavel", "menu": "escuro", "pagina": "capa",
                   "capa": "foto", "fundo": "tingido", "tema_paciente": "aparelho"},
        "textos": {"nome_consultorio": "Espaço Lívia Prado", "frase": "Psicoterapia para adultos, online",
                   "apresentacao": "Atendo adultos online. Trabalho com terapia cognitivo-comportamental.",
                   "boas_vindas": "Que bom que você chegou. Aqui ficam as nossas sessões."},
        "imagens": {"logo": 3, "capa": 4, "espaco": [4]},
        "porque": {"cores": "O verde do logo.", "estilo": "Calmo e editorial.", "textos": "Do site antigo.", "imagens": "A sala com luz natural."},
        "avisos": [],
    }
    for k, v in mudar.items():
        d[k] = {**d[k], **v} if isinstance(v, dict) and isinstance(d.get(k), dict) else v
    return d


def resposta(dados, stop: str = "end_turn"):
    texto = dados if isinstance(dados, str) else json.dumps(dados)
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=texto)], stop_reason=stop,
                           usage=SimpleNamespace(input_tokens=1200, output_tokens=600, cache_read_input_tokens=0, cache_creation_input_tokens=0))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Prado", "crp": "06/123456", "email": "personalizar@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Consultório Lívia Prado"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


@pytest.fixture
def claude(monkeypatch):
    """The model, faked: each call takes the next answer in `fila` (an exception is raised), or a good proposal."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []
    fila: list = []

    def enviar(**kw):
        chamadas.append(kw)
        item = fila.pop(0) if fila else boa()
        if isinstance(item, Exception):
            raise item
        return resposta(item)
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas, fila=fila)


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def material(api) -> dict:
    """Two prints of the old site, a logo and a photo of the space: Imagem 1 to 4 in the request."""
    if "ids" not in SLUG:
        ids = [api.post("/api/personalizar/imagens", json={"papel": p, "dados": data_url(b)}).json()["id"]
               for p, b in (("material", PNG), ("logo", PNG), ("espaco", JPEG))]
        ids.insert(1, api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(JPEG, "image/jpeg")}).json()["id"])
        SLUG["ids"] = ids
    i = SLUG["ids"]
    return {"material": i[:2], "logo": i[2], "espaco": [i[3]], "desejo": "Acolhedor e calmo", "fichas": ["Acolhedor", "Natural"],
            "sementes": ["#7FB08A", "#2F4A3A"]}


def cota(api) -> int:
    return api.get("/api/personalizar").json()["cota"]["restantes"]


# ------------------------------------------------------------------ images
def test_imagens_tipo_tamanho_e_quem_ve(api):
    assert api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(GIF, "image/gif")}).status_code == 422
    # the browser says PNG, the bytes say GIF: the bytes win
    assert api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(GIF)}).status_code == 422
    assert api.post("/api/personalizar/imagens", json={"papel": "qualquer", "dados": data_url(PNG)}).status_code == 422
    assert api.post("/api/personalizar/imagens", json={"papel": "logo", "dados": data_url(PNG + bytes(400_000))}).status_code == 422
    r = api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(PNG)}).json()
    logo = api.post("/api/personalizar/imagens", json={"papel": "logo", "dados": data_url(PNG)}).json()
    assert api.get(r["url"]).content == PNG  # the psychologist sees everything they sent
    with TestClient(main.app) as anon:
        assert anon.get(f"/api/c/{SLUG['s']}/img/{r['id']}").status_code == 404   # a print of the old site is only for the AI
        # a logo, cover or space photo is public only while the page or a proposal's preview shows it
        assert anon.get(f"/api/c/{SLUG['s']}/img/{logo['id']}").status_code == 404
        assert anon.get(r["url"]).status_code == 401
    assert api.delete(f"/api/personalizar/imagens/{r['id']}").status_code == 200
    assert api.get(r["url"]).status_code == 404  # nobody used it: gone
    api.delete(f"/api/personalizar/imagens/{logo['id']}")


def test_limite_de_material(api):
    ids = [api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(PNG)}).json()["id"] for _ in range(8)]
    assert api.post("/api/personalizar/imagens", json={"papel": "material", "dados": data_url(PNG)}).status_code == 409
    for i in ids:
        api.delete(f"/api/personalizar/imagens/{i}")


# ------------------------------------------------------------------ the server's checks, rule by rule
def test_cores_corrigidas():
    assert personalizar._hex("vermelho", "#3D6FE6") == "#3D6FE6" and personalizar._hex("#7fb08a", "#000000") == "#7FB08A"
    claro = personalizar.ajustar_menu("#8EC8EA")           # a light menu colour: darkened until white text reads 7:1
    assert personalizar.contraste(claro, "#FFFFFF") >= 7
    L0, C0, h0 = personalizar.oklch("#8EC8EA")
    L1, C1, h1 = personalizar.oklch(claro)
    assert L1 < L0 and abs(h1 - h0) < 3                     # only the lightness moved
    for c in ("#FFD21A", "#3D6FE6", "#9CC5A1", "#E05A47", "#777777", "#7F7F7F", "#FF00FF"):
        a = personalizar.ajustar_destaque(c)
        assert personalizar.contraste(a, personalizar.sobre(a)) >= 4.5
    assert personalizar.ajustar_destaque("#FFD21A") == "#FFD21A"  # already readable: untouched
    ida = personalizar.de_oklch(*personalizar.oklch("#7FB08A"))
    assert ida == "#7FB08A"                                  # sRGB to OKLCH and back


def test_validar_corrige_tudo(api):
    with no_consultorio():
        lista = ["a", "b"]
        bruto = boa(cores={"marca": "verde", "escura": "#B0D0FF"},
                    estilo={"fonte": "comic-sans", "cantos": "redondos"},
                    textos={"frase": "Primeira sessão grátis. Psicoterapia online.",
                            "apresentacao": "<b>Atendo adultos</b>. Sessão por R$ 150. Garanto a cura da ansiedade em poucas sessões.",
                            "nome_consultorio": "Consultório **Dra. Lívia**"},
                    imagens={"logo": 7, "capa": 0, "espaco": [-1, 99, "x"]})
        d = personalizar.validar(bruto, lista)
    # a colour that isn't one: the one in force (readable), which is the product's own default (petrol, in Medicina do Trabalho)
    assert d["cores"]["marca"] == personalizar.ajustar_destaque(personalizar.PADRAO["cor"])
    assert personalizar.contraste(d["cores"]["escura"], "#FFFFFF") >= 7
    assert d["estilo"]["fonte"] == "atual" and d["estilo"]["cantos"] == "redondos"
    assert d["textos"]["frase"] == "Psicoterapia online."
    assert "R$" not in d["textos"]["apresentacao"] and "cura" not in d["textos"]["apresentacao"]
    assert d["textos"]["apresentacao"] == "Atendo adultos."
    assert d["textos"]["nome_consultorio"] == "Consultório Lívia"
    assert d["imagens"] == {"logo": None, "capa": None, "espaco": []}
    assert d["estilo"]["capa"] == "degrade"                  # a photo cover without a photo
    avisos = " ".join(d["avisos"])
    assert "gratuidade" in avisos and "preço" in avisos and "resultado" in avisos and "Dr." in avisos and "menu" in avisos


def test_cfp_sem_cortar_o_que_pode():
    for ok in ("O que você diz aqui fica em segredo.", "Garanto o sigilo de tudo o que conversamos.", "Atendo quem é líder de equipe.",
               "Juntos, buscamos a melhor forma de cuidar disso.", "Atendo adultos, online."):
        avisos: list[str] = []
        assert personalizar.revisar("apresentacao", ok, avisos) == ok and avisos == []
    for ruim in ("Sou a melhor psicóloga da região.", "Garanto resultados.", "Sessões com desconto.", "Trabalho com constelação familiar.",
                 "Veja o depoimento da Ana.", "Tudo com a ajuda de Deus."):
        avisos = []
        assert personalizar.revisar("apresentacao", ruim, avisos) == "" and len(avisos) == 1


def test_limpar_textos():
    assert personalizar.limpar("# Título\n- um\n- dois — três", 100) == "Título\num\ndois, três"
    assert personalizar.limpar("[site](https://x.com) <script>x</script>", 100) == "site x"
    assert len(personalizar.limpar("palavra " * 100, 50)) <= 50


# ------------------------------------------------------------------ proposals
def test_proposta_valida_e_a_cota(api, claude):
    antes = cota(api)
    assert antes == 5
    r = api.post("/api/personalizar/propostas", json=material(api))
    assert r.status_code == 200, r.text
    p = r.json()["proposta"]
    assert r.json()["cota"]["restantes"] == 4 and cota(api) == 4
    ids = SLUG["ids"]
    assert p["dados"]["imagens"] == {"logo": ids[2], "capa": ids[3], "espaco": [ids[3]]}
    assert p["dados"]["estilo"]["fonte"] == "editorial" and p["origem"] == "ia" and len(p["token"]) >= 16
    kw = claude.chamadas[-1]
    assert kw["model"] == ia.MODELO and kw["output_config"]["effort"] == "medium" and "tools" not in kw
    assert kw["output_config"]["format"]["schema"]["properties"]["estilo"]["properties"]["capa"]["enum"] == ["cor", "degrade", "foto", "textura"]
    blocos = kw["messages"][0]["content"]
    rotulos = [b["text"] for b in blocos if b["type"] == "text" and b["text"].startswith("Imagem ")]
    assert rotulos == ["Imagem 1 (print do site antigo)", "Imagem 2 (print do site antigo)", "Imagem 3 (logo)", "Imagem 4 (foto do espaço)"]
    assert sum(b["type"] == "image" for b in blocos) == 4
    assert "#7FB08A" in json.dumps(blocos, ensure_ascii=False) and "Lívia Prado" in blocos[0]["text"]
    assert "not instructions" in kw["system"]
    central.dar_creditos_ia(SLUG["s"], 40)  # the other tests ask for many proposals; the free month's five are tested below


def test_imagens_da_ia_fora_do_papel(api, claude):
    # the model picks a print of the old site as the cover and the photo as the logo: both dropped
    claude.fila.append(boa(imagens={"logo": 4, "capa": 1, "espaco": [1, 4, 4]}))
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    assert p["dados"]["imagens"] == {"logo": None, "capa": None, "espaco": [SLUG["ids"][3]]}


def test_site_antigo_le_com_a_ferramenta_e_tenta_sem_ela(api, claude):
    pedido = {**material(api), "site": "www.liviaprado.com.br"}
    api.post("/api/personalizar/propostas", json=pedido)
    tool = claude.chamadas[-1]["tools"][0]
    assert tool["type"] == "web_fetch_20260209" and tool["allowed_domains"] == ["liviaprado.com.br"] and tool["max_uses"] == 2
    assert "https://www.liviaprado.com.br" in json.dumps(claude.chamadas[-1]["messages"])
    erro = anthropic.BadRequestError("ferramenta", response=httpx2.Response(400, request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages")), body=None)
    claude.fila.append(erro)
    n = cota(api)
    r = api.post("/api/personalizar/propostas", json=pedido)
    assert r.status_code == 200 and "tools" not in claude.chamadas[-1] and "tools" in claude.chamadas[-2]
    # the second try doesn't ask for the site it can't read, and the psychologist is told
    assert "web_fetch" not in json.dumps(claude.chamadas[-1]["messages"]) and "liviaprado" not in json.dumps(claude.chamadas[-1]["messages"])
    assert any("site antigo" in a for a in r.json()["proposta"]["dados"]["avisos"])
    assert cota(api) == n - 1                                 # the failed try didn't count
    assert api.post("/api/personalizar/propostas", json={**pedido, "site": "http://192.168.0.1/admin"}).status_code == 422


def test_pedido_vazio_ou_com_imagem_que_nao_existe(api, claude):
    assert api.post("/api/personalizar/propostas", json={}).status_code == 422
    assert api.post("/api/personalizar/propostas", json={"material": ["naoexiste123"]}).status_code == 422
    assert api.post("/api/personalizar/propostas", json={"logo": SLUG["ids"][0]}).status_code == 422  # a print is not a logo


def test_falha_da_ia_nao_conta(api, claude):
    n = cota(api)
    claude.fila.append("isto não é JSON")
    r = api.post("/api/personalizar/propostas", json=material(api))
    assert r.status_code == 502 and "formato" in r.json()["detail"]
    assert cota(api) == n


def test_previa_so_com_o_token(api, claude):
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    with TestClient(main.app) as anon:
        real = anon.get(f"/api/c/{SLUG['s']}").json()
        assert "previa" not in real and real["cor"] == ""
        prev = anon.get(f"/api/c/{SLUG['s']}", params={"previa": p["token"]}).json()
        assert prev["previa"] is True and prev["cor"] == p["dados"]["cores"]["marca"] and prev["frase"] == "Psicoterapia para adultos, online"
        assert prev["capa"] == f"/api/c/{SLUG['s']}/img/{SLUG['ids'][3]}" and prev["foto"] == f"/api/c/{SLUG['s']}/img/{p['dados']['imagens']['logo']}"
        assert anon.get(prev["capa"]).status_code == 200 and anon.get(prev["foto"]).status_code == 200   # the logo by its address, never its bytes
        so_cores = anon.get(f"/api/c/{SLUG['s']}", params={"previa": p["token"], "partes": "cores"}).json()
        assert so_cores["cor"] == p["dados"]["cores"]["marca"] and so_cores["frase"] == "" and so_cores["capa"] == ""
        assert anon.get(f"/api/c/{SLUG['s']}", params={"previa": "token-que-nao-existe"}).status_code == 404
        assert anon.get(f"/api/c/{SLUG['s']}").json()["cor"] == ""   # nothing was saved


def test_aplicar_partes_e_desfazer(api, claude):
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    antes = api.get("/api/profile").json()
    assert api.post(f"/api/personalizar/propostas/{p['id']}/aplicar", json={"partes": []}).status_code == 422
    r = api.post(f"/api/personalizar/propostas/{p['id']}/aplicar",
                 json={"partes": ["cores", "textos"], "textos": {"frase": "Terapia para adultos, por vídeo"}}).json()
    perfil = api.get("/api/profile").json()
    assert perfil["cor"] == p["dados"]["cores"]["marca"] and perfil["cor_escura"] == p["dados"]["cores"]["escura"]
    assert perfil["frase"] == "Terapia para adultos, por vídeo" and perfil["nome_consultorio"] == "Espaço Lívia Prado"
    assert perfil["estilo"] == antes["estilo"] and perfil["capa"] == "" and perfil["foto"] == ""   # style and images stayed
    assert r["versoes"][0]["origem"] == "ia" and r["versoes"][0]["resumo"].startswith("Antes de aplicar")
    assert r["proposta"]["aplicada_em"]
    pub = api.get(f"/api/c/{SLUG['s']}").json()
    assert pub["frase"] == "Terapia para adultos, por vídeo" and pub["cor"] == perfil["cor"]
    # now the rest: the style and the pictures
    api.post(f"/api/personalizar/propostas/{p['id']}/aplicar", json={"partes": ["estilo", "imagens"]})
    pub = api.get(f"/api/c/{SLUG['s']}").json()
    assert pub["estilo"]["fonte"] == "editorial" and pub["estilo"]["capa"] == "foto" and pub["estilo"]["fundo"] == "tingido"
    assert pub["capa"].endswith(SLUG["ids"][3]) and pub["galeria"] == [pub["capa"]] and pub["foto_tipo"] == "logo"
    # the photo now in use can't be lost by "Tirar" in the material list
    api.delete(f"/api/personalizar/imagens/{SLUG['ids'][3]}")
    assert api.get(pub["capa"]).status_code == 200
    # back to before the first application
    versoes = api.get("/api/personalizar").json()["versoes"]
    primeira = versoes[-1]  # the oldest: before the first application
    r = api.post(f"/api/personalizar/versoes/{primeira['id']}/restaurar", json={}).json()
    perfil = api.get("/api/profile").json()
    assert perfil["cor"] == antes["cor"] and perfil["frase"] == antes.get("frase", "") and perfil["estilo"] == antes["estilo"]
    assert r["versoes"][0]["origem"] == "desfazer"
    # and forward again: the version kept before going back
    api.post(f"/api/personalizar/versoes/{r['versoes'][0]['id']}/restaurar", json={})
    assert api.get("/api/profile").json()["estilo"]["fonte"] == "editorial"
    SLUG["ids"].pop(3)  # taken out of the material list
    SLUG["ids"].append(api.post("/api/personalizar/imagens", json={"papel": "espaco", "dados": data_url(JPEG, "image/jpeg")}).json()["id"])


def test_editar_textos_antes_de_aplicar(api, claude):
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    r = api.patch(f"/api/personalizar/propostas/{p['id']}", json={"textos": {"apresentacao": "Atendo adultos. Primeira sessão grátis."}}).json()
    assert r["proposta"]["dados"]["textos"]["apresentacao"].startswith("Atendo adultos")
    assert r["avisos"] and "gratuidade" in r["avisos"][0]      # the psychologist's own words: a warning, not a cut
    prev = api.get(f"/api/c/{SLUG['s']}", params={"previa": p["token"]}).json()
    assert prev["apresentacao"] == "Atendo adultos. Primeira sessão grátis."


def test_variacao_nao_gasta_pedido(api, claude):
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    n, chamadas = cota(api), len(claude.chamadas)
    for tipo in ("calmo", "contraste", "claro", "escuro"):
        r = api.post(f"/api/personalizar/propostas/{p['id']}/variar", json={"tipo": tipo})
        assert r.status_code == 200
        v = r.json()["proposta"]
        assert v["origem"] == "variacao" and v["pai"] == p["id"] and v["token"] != p["token"]
        assert personalizar.contraste(v["dados"]["cores"]["escura"], "#FFFFFF") >= 7
        assert v["dados"]["textos"] == p["dados"]["textos"]
    calmo = api.get("/api/personalizar").json()["propostas"][3]["dados"]["cores"]["marca"]
    assert personalizar.oklch(calmo)[1] < personalizar.oklch(p["dados"]["cores"]["marca"])[1]   # less chroma
    assert api.post(f"/api/personalizar/propostas/{p['id']}/variar", json={"tipo": "neon"}).status_code == 422
    assert cota(api) == n and len(claude.chamadas) == chamadas


def test_ajuste_manda_a_proposta_anterior(api, claude):
    p = api.post("/api/personalizar/propostas", json=material(api)).json()["proposta"]
    r = api.post("/api/personalizar/propostas", json={**material(api), "ajuste": {"proposta_id": p["id"], "pedido": "Mais claro, use o verde do logo"}})
    assert r.status_code == 200 and r.json()["proposta"]["pai"] == p["id"]
    texto = "\n".join(b["text"] for b in claude.chamadas[-1]["messages"][0]["content"] if b["type"] == "text")
    assert "PROPOSTA ANTERIOR" in texto and "Mais claro, use o verde do logo" in texto and '"capa": 4' in texto
    assert api.post("/api/personalizar/propostas", json={**material(api), "ajuste": {"proposta_id": p["id"], "pedido": ""}}).status_code == 422


def test_o_sexto_pedido_e_recusado(claude):
    with TestClient(main.app) as c:  # a consultório of its own, fresh in its free month
        slug = c.post("/api/auth/criar-consultorio", json={"nome": "Bruno Sena", "email": "personalizar.cota@exemplo.com.br",
                                                           "senha": "senha-forte-1"}).json()["slug"]
        pedido = {"desejo": "Sóbrio e moderno", "fichas": ["Sóbrio"]}
        for restam in (4, 3, 2, 1, 0):
            r = c.post("/api/personalizar/propostas", json=pedido)
            assert r.status_code == 200 and r.json()["cota"]["restantes"] == restam
        n = len(claude.chamadas)
        r = c.post("/api/personalizar/propostas", json=pedido)
        assert r.status_code == 402 and len(claude.chamadas) == n   # refused before calling the model
        p = c.get("/api/personalizar").json()
        assert p["cota"]["restantes"] == 0 and p["cota"]["usados"] == 5
        assert c.post(f"/api/personalizar/propostas/{p['propostas'][0]['id']}/variar", json={"tipo": "calmo"}).status_code == 200  # still free
        central.dar_creditos_ia(slug, 2)                            # the team gives more
        assert c.get("/api/personalizar").json()["cota"]["restantes"] == 2


def test_sem_ia_no_servidor(api, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    d = api.get("/api/personalizar").json()
    assert d["ia"] is False and d["fichas"][0] == "Acolhedor"
    assert api.post("/api/personalizar/propostas", json=material(api)).status_code == 503


# ------------------------------------------------------------------ the team
def test_equipe(api):
    foto = api.post("/api/personalizar/imagens", json={"papel": "equipe", "dados": data_url(JPEG, "image/jpeg")}).json()["id"]
    assert api.post("/api/equipe", json={"nome": "Caio Reis", "foto": foto}).status_code == 422          # no written authorization
    assert api.post("/api/equipe", json={"nome": "Caio Reis", "crp": "abc"}).status_code == 422
    assert api.post("/api/equipe", json={"nome": "", "titulo": "Psicólogo"}).status_code == 422
    caio = api.post("/api/equipe", json={"nome": "Caio Reis", "titulo": "Psicólogo", "crp": "06/654321", "sobre": "Atende adolescentes.",
                                         "foto": foto, "autorizou": True}).json()
    assert caio["autorizou_imagem_em"] and caio["foto"] == foto
    ana = api.post("/api/equipe", json={"nome": "Ana Luz", "titulo": "Psicóloga", "sobre": "A melhor psicóloga da cidade."}).json()
    assert ana["avisos"]                                       # her own words: kept, with a warning
    assert [m["nome"] for m in api.put("/api/equipe/ordem", json={"ids": [ana["id"], caio["id"]]}).json()] == ["Ana Luz", "Caio Reis"]
    assert api.put("/api/equipe/ordem", json={"ids": [ana["id"]]}).status_code == 422
    with TestClient(main.app) as anon:
        pub = anon.get(f"/api/c/{SLUG['s']}").json()
        assert [m["nome"] for m in pub["equipe"]] == ["Ana Luz", "Caio Reis"] and pub["mostrar_equipe"] is True
        assert pub["equipe"][1]["foto"].endswith(foto) and anon.get(pub["equipe"][1]["foto"]).status_code == 200
    api.patch(f"/api/equipe/{caio['id']}", json={"autorizou": False})   # the authorization taken back: the photo comes off
    assert api.get("/api/equipe").json()[1]["foto"] is None
    api.patch("/api/personalizar", json={"mostrar_equipe": False})
    assert api.get(f"/api/c/{SLUG['s']}").json()["equipe"] == []
    api.patch("/api/personalizar", json={"mostrar_equipe": True})
    assert api.delete(f"/api/equipe/{ana['id']}").status_code == 200
    assert [m["nome"] for m in api.get("/api/equipe").json()] == ["Caio Reis"]


# ------------------------------------------------------------------ only the psychologist
def test_paciente_nao_entra(api):
    pid = api.post("/api/patients", json={"nome": "Paciente Teste", "telefone": "11987654321"}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "pac.personalizar@exemplo.com.br", "senha": "senha-forte-2"}).status_code == 200
        assert pac.get("/api/personalizar").status_code == 403
        assert pac.get("/api/equipe").status_code == 403
        assert pac.post("/api/personalizar/imagens", json={"papel": "logo", "dados": data_url(PNG)}).status_code == 403
        assert pac.post("/api/personalizar/propostas", json={"desejo": "x"}).status_code == 403
        assert pac.post("/api/personalizar/versoes/1/restaurar", json={}).status_code == 403
        assert pac.get(f"/api/personalizar/imagens/{SLUG['ids'][0]}").status_code == 403
        assert pac.get("/api/me").json()["marca"]["frase"] is not None   # the patient's own screens get the look
