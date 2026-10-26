"""AI requests: each feature's free ones (a month's or for good), the ones bought by Pix and confirmed by the team, the
price (the AI's cost plus the margin) and the 402 that names the feature. The model is replaced by a fake."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, creditos, db, ia, main

SLUG: dict[str, str] = {}
ADMIN = central.ADMIN_EMAIL
SENHA_ADMIN = "admin-de-teste-1"  # tests/conftest.py


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Renata Alves", "email": "creditos@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


@pytest.fixture(scope="module")
def adm(api):
    with TestClient(main.app) as c:
        assert c.post("/api/auth/entrar", json={"email": ADMIN, "senha": SENHA_ADMIN}).json()["papel"] == "admin"
        yield c


@pytest.fixture
def claude(monkeypatch):
    """The model, faked: a small JSON answer that cost US$ 0.000102 (Sonnet's prices)."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []

    def enviar(**kw):
        chamadas.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps({"ok": True}))], stop_reason="end_turn", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=10, output_tokens=8, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return chamadas


def pedir(slug: str, recurso: str, **kw) -> dict:
    return ia.gerar_json(slug, recurso, "sistema", [{"type": "text", "text": "oi"}], {"type": "object"}, **kw)


def usar(slug: str, recurso: str, n: int, quando: str | None = None, custo: float = 0.0, ok: int = 1) -> None:
    """n requests that worked, now or at another moment (the history the counts are made of)."""
    for _ in range(n):
        central._w("INSERT INTO ia_uso (quando, slug, recurso, modelo, custo_usd, ok) VALUES (?, ?, ?, 'claude-sonnet-5-5', ?, ?)",
                   quando or db.iso(db.now()), slug, recurso, custo, ok)


def novo_consultorio(email: str) -> str:
    with TestClient(main.app) as c:
        return c.post("/api/auth/criar-consultorio", json={"nome": "Outra Pessoa", "email": email, "senha": "senha-forte-1"}).json()["slug"]


def comprado(slug: str, recurso: str, qtd: int, resolvido_em: str) -> None:
    central._w("INSERT INTO ia_compras (slug, recurso, qtd, valor, status, informado_em, resolvido_em) VALUES (?, ?, ?, 1, 'confirmado', ?, ?)",
               slug, recurso, qtd, resolvido_em, resolvido_em)


# ------------------------------------------------------------------ the free requests
def test_gratis_do_mes_e_para_sempre(api):
    slug = SLUG["s"]
    usar(slug, "site", 4, "2026-09-20T10:00")     # last month's don't count this month
    usar(slug, "site", 3)
    c = central.conta_ia(slug, "site")
    assert (c["periodo"], c["gratis"], c["usados"], c["restantes_gratis"], c["restantes"]) == ("mes", 10, 3, 7, 7)
    usar(slug, "personalizacao", 2, "2026-01-10T10:00")  # for good: any month counts
    c = central.conta_ia(slug, "personalizacao")
    assert (c["periodo"], c["gratis"], c["usados"], c["restantes"]) == ("sempre", 5, 2, 3)
    m = central.conta_ia(slug, "migracao")
    assert (m["periodo"], m["gratis"], m["restantes"], m["nome"]) == ("sempre", 1, 1, "Importação de dados")
    assert (central.conta_ia(slug, "artigo")["gratis"], central.conta_ia(slug, "sessao")["gratis"]) == (5, 100)
    usar(slug, "site", 2, ok=0)                     # failures never count
    assert central.conta_ia(slug, "site")["usados"] == 3


def test_o_gratis_vem_da_variavel_de_ambiente(api, monkeypatch):
    monkeypatch.setenv("NAVID_IA_SITE_MES", "20")
    assert central.conta_ia(SLUG["s"], "site")["gratis"] == 20
    assert central.conta_ia(SLUG["s"], "site", gratis=3)["restantes"] == 0   # a caller's por_mes wins


def test_recurso_sem_definicao_tem_10_por_mes(api, claude):
    slug = SLUG["s"]
    c = central.conta_ia(slug, "posts_instagram")
    assert (c["periodo"], c["gratis"], c["nome"], c["para"]) == ("mes", 10, "Posts instagram", "para posts instagram")
    for _ in range(10):
        assert pedir(slug, "posts_instagram") == {"ok": True}
    with pytest.raises(ia.SemCota) as e:
        pedir(slug, "posts_instagram")
    assert e.value.status_code == 402 and e.value.recurso == "posts_instagram" and "deste mês" in e.value.detail
    assert len(claude) == 10                        # refused before calling the model
    assert "posts_instagram" in api.get("/api/ia/cotas").json()["recursos"]


def test_migracao_um_gratis_e_as_chamadas_auxiliares_sem_cota(claude):
    slug = novo_consultorio("creditos-migracao@exemplo.com.br")
    assert pedir(slug, "migracao") == {"ok": True}
    with pytest.raises(ia.SemCota) as e:
        pedir(slug, "migracao")
    assert "Os pedidos de IA para importar dados acabaram" in e.value.detail and "Configurações, Uso da IA" in e.value.detail
    for _ in range(15):                             # the helper calls of an import: only their cost
        assert pedir(slug, "migracao_extra") == {"ok": True}
    assert central._q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = 'migracao_extra' AND custo_usd > 0", slug)[0][0] == 15


def test_falha_nao_conta_e_ia_nao_contar_devolve(claude):
    slug = novo_consultorio("creditos-falha@exemplo.com.br")
    usar(slug, "artigo", 4)
    pedir(slug, "artigo")
    assert central.conta_ia(slug, "artigo")["restantes"] == 0
    central.ia_nao_contar(slug, "artigo", "texto curto demais")
    assert central.conta_ia(slug, "artigo")["restantes"] == 1


# ------------------------------------------------------------------ bought requests
def test_comprados_so_depois_do_gratis_e_nao_vencem():
    slug = novo_consultorio("creditos-saldo@exemplo.com.br")
    usar(slug, "site", 25, "2026-07-10T10:00")      # July went over with nothing bought: takes nothing from later
    comprado(slug, "site", 10, "2026-09-02T09:00")
    usar(slug, "site", 13, "2026-09-15T10:00")      # September: 10 free and 3 bought
    c = central.conta_ia(slug, "site")
    assert (c["usados"], c["restantes_gratis"], c["creditos"], c["restantes"]) == (0, 10, 7, 17)   # October: the month's 10 are back
    usar(slug, "site", 12)                          # 10 free and 2 bought
    c = central.conta_ia(slug, "site")
    assert (c["restantes_gratis"], c["creditos"], c["restantes"], c["comprados"], c["gastos"]) == (0, 5, 5, 10, 5)
    assert central.cota(slug, "site")["restantes"] == 5


def test_equipe_da_e_tira_sem_engolir_o_que_vem_depois():
    slug = novo_consultorio("creditos-equipe@exemplo.com.br")
    assert central.dar_pedidos_ia(slug, "sessao", -5) == 0          # nothing to take
    assert central.dar_pedidos_ia(slug, "sessao", 4) == 4
    usar(slug, "sessao", 102)
    assert central.conta_ia(slug, "sessao")["creditos"] == 2
    assert central.dar_pedidos_ia(slug, "sessao", -10) == -2       # only what was left
    assert central.dar_pedidos_ia(slug, "sessao", 3) == 3
    assert central.conta_ia(slug, "sessao")["restantes"] == 3
    # the old personalização credits (ia_creditos.extra) still count
    central._w("INSERT INTO ia_creditos (slug, extra, atualizado_em) VALUES (?, 2, '2026-09-01T10:00')", slug)
    assert central.conta_ia(slug, "personalizacao")["restantes"] == 7 and central.cota_ia(slug)["extra"] == 2


# ------------------------------------------------------------------ the price
def test_preco_custo_mais_margem_arredondado_para_cima(monkeypatch):
    monkeypatch.delenv("NAVID_DOLAR", raising=False)
    monkeypatch.delenv("NAVID_IA_MARGEM", raising=False)
    assert central.preco_por_custo(0.10) == 0.90    # 0.10 x 5.50 x 1.5 = 0.825
    assert central.preco_por_custo(0.12) == 1.00    # 0.99
    assert central.preco_por_custo(0.01) == 0.50    # 0.0825: the minimum
    assert central.preco_por_custo(0.60) == 5.00    # 4.95
    monkeypatch.setenv("NAVID_DOLAR", "5,00")
    monkeypatch.setenv("NAVID_IA_MARGEM", "1")
    assert central.preco_por_custo(0.10) == 1.00    # exactly 1.00: not rounded up again
    assert central.preco_por_custo(0.101) == 1.10
    monkeypatch.setenv("NAVID_IA_MARGEM", "0")
    assert central.preco_por_custo(0.40) == 2.00


def test_preco_pela_media_dos_90_dias_ou_pelo_padrao(monkeypatch):
    monkeypatch.delenv("NAVID_DOLAR", raising=False)
    monkeypatch.delenv("NAVID_IA_MARGEM", raising=False)
    slug = novo_consultorio("creditos-preco@exemplo.com.br")
    usar(slug, "teste_preco", 4, "2026-10-01T10:00", custo=0.20)
    m = central.custo_medio_ia("teste_preco")
    assert m == {"custo": 0.05, "amostras": 4, "padrao": True}       # 4 are not enough: the default for other features
    assert central.preco_ia("teste_preco") == 0.50
    usar(slug, "teste_preco", 1, "2026-09-01T10:00", custo=0.20)
    usar(slug, "teste_preco", 3, "2026-06-01T10:00", custo=9.0)     # older than 90 days
    usar(slug, "teste_preco", 3, custo=9.0)                          # today's: the price holds still all day
    usar(slug, "teste_preco", 2, "2026-10-02T10:00", custo=9.0, ok=0)
    assert central.custo_medio_ia("teste_preco") == {"custo": 0.2, "amostras": 5, "padrao": False}
    assert central.preco_ia("teste_preco") == 1.70                   # 0.20 x 5.50 x 1.5 = 1.65
    p = central.cota(slug, "teste_preco")
    assert p["preco"] == 1.70 and p["pacotes"] == [{"qtd": 5, "preco": 8.5}, {"qtd": 10, "preco": 17.0}, {"qtd": 30, "preco": 51.0}]


def test_preco_da_importacao_soma_as_chamadas_auxiliares(monkeypatch):
    monkeypatch.delenv("NAVID_DOLAR", raising=False)
    monkeypatch.delenv("NAVID_IA_MARGEM", raising=False)
    assert central.custo_medio_ia("migracao")["padrao"] is True
    assert central.cota(SLUG.get("s") or "x", "migracao")["pacotes"] == [{"qtd": 1, "preco": 5.0}, {"qtd": 3, "preco": 15.0}]
    slug = novo_consultorio("creditos-preco-migracao@exemplo.com.br")
    usar(slug, "migracao", 5, "2026-09-10T10:00", custo=0.40)
    usar(slug, "migracao_extra", 5, "2026-09-10T11:00", custo=0.20)   # same consultório, same day: part of the imports
    usar(slug, "migracao_extra", 3, "2026-09-12T11:00", custo=5.0)    # a day with no import with AI
    m = central.custo_medio_ia("migracao")
    assert m["padrao"] is False and abs(m["custo"] - 0.60) < 1e-9
    assert central.preco_ia("migracao") == 5.00


# ------------------------------------------------------------------ the screens' API and the purchase
def test_cotas_da_tela(api, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    monkeypatch.setenv("NAVID_PIX_CHAVE", "pix@navid.com.br")
    d = api.get("/api/ia/cotas").json()
    assert d["ia"] is True and d["pix"]["chave"] == "pix@navid.com.br" and d["slug"] == SLUG["s"]
    assert list(d["recursos"])[:5] == ["personalizacao", "site", "artigo", "sessao", "migracao"]
    assert "migracao_extra" not in d["recursos"]
    s = d["recursos"]["site"]
    assert set(s) >= {"recurso", "nome", "periodo", "gratis", "usados", "restantes_gratis", "creditos", "restantes", "preco", "pacotes", "compra_pendente"}
    assert s["nome"] == "Site" and s["compra_pendente"] is None and [p["qtd"] for p in s["pacotes"]] == [5, 10, 30]
    monkeypatch.delenv("NAVID_PIX_CHAVE")
    assert api.get("/api/ia/cotas").json()["pix"] is None


def test_compra_informada_confirmada_vira_pedidos(api, adm):
    slug = SLUG["s"]
    antes = api.get("/api/ia/cotas").json()["recursos"]["artigo"]
    pacote = antes["pacotes"][1]
    assert api.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 7}).status_code == 422
    assert api.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 5.5}).status_code == 422
    assert api.post("/api/ia/compras", json={"recurso": "migracao", "qtd": True}).status_code == 422
    assert api.post("/api/ia/compras", json={"recurso": "nada", "qtd": 10}).status_code == 422
    assert api.post("/api/ia/compras", json={"recurso": "migracao_extra", "qtd": 10}).status_code == 422
    r = api.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": pacote["preco"] * 3})   # no screen showed that
    assert r.status_code == 409 and "Confira o valor" in r.json()["detail"]
    r = api.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": pacote["preco"]})
    assert r.status_code == 200, r.text
    c = r.json()["cota"]
    assert c["compra_pendente"]["qtd"] == 10 and c["compra_pendente"]["valor"] == pacote["preco"] and c["restantes"] == antes["restantes"]
    assert r.json()["compras"][0]["status"] == "informado" and r.json()["compras"][0]["nome"] == "Artigos"
    r = api.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 5})     # one waiting per feature
    assert r.status_code == 409 and "já avisou" in r.json()["detail"]
    assert api.post("/api/ia/compras", json={"recurso": "sessao", "qtd": 5}).status_code == 200   # another feature can

    assert adm.get("/api/admin/resumo").json()["compras_ia_a_confirmar"] >= 2
    lista = adm.get("/api/admin/ia/compras").json()
    compra = next(x for x in lista if x["slug"] == slug and x["recurso"] == "artigo")
    assert compra["nome"] == "Artigos" and compra["qtd"] == 10 and compra["email"] == "creditos@exemplo.com.br" and compra["custo_usd"] > 0
    assert adm.post(f"/api/admin/ia/compras/{compra['id']}", json={}).status_code == 422
    r = adm.post(f"/api/admin/ia/compras/{compra['id']}", json={"confirmar": True, "observacao": "Caiu no extrato."})
    assert r.status_code == 200 and r.json()["cota"]["creditos"] == 10
    assert adm.post(f"/api/admin/ia/compras/{compra['id']}", json={"confirmar": True}).status_code == 404   # once
    depois = api.get("/api/ia/cotas").json()["recursos"]["artigo"]
    assert depois["creditos"] == 10 and depois["restantes"] == antes["restantes"] + 10 and depois["compra_pendente"] is None
    feito = next(x for x in adm.get("/api/admin/ia/compras?status=todos").json() if x["id"] == compra["id"])
    assert feito["status"] == "confirmado" and feito["por"] == ADMIN and feito["observacao"] == "Caiu no extrato."
    with db.usar(central.caminho(slug)):
        textos = [r["texto"] for r in db.rows("SELECT texto FROM activity ORDER BY id DESC LIMIT 5")]
    assert any("confirmou a compra de 10 pedidos de IA para artigos" in t for t in textos)

    sessao = next(x for x in adm.get("/api/admin/ia/compras").json() if x["slug"] == slug and x["recurso"] == "sessao")
    assert adm.post(f"/api/admin/ia/compras/{sessao['id']}", json={"confirmar": False, "observacao": "Não achei."}).status_code == 200
    s = api.get("/api/ia/cotas").json()["recursos"]["sessao"]
    assert s["creditos"] == 0 and s["compra_pendente"] is None
    assert [x["status"] for x in api.get("/api/ia/compras").json()["compras"][:2]] == ["recusado", "confirmado"]


def test_402_com_a_cota_e_depois_da_compra_o_pedido_passa(api, adm, claude):
    slug = novo_consultorio("creditos-402@exemplo.com.br")
    with TestClient(main.app) as c:
        assert c.post("/api/auth/entrar", json={"email": "creditos-402@exemplo.com.br", "senha": "senha-forte-1"}).status_code == 200
        usar(slug, "personalizacao", 5)
        r = c.post("/api/personalizar/propostas", json={"desejo": "Calmo e acolhedor"})
        assert r.status_code == 402 and r.json()["cota"] == "personalizacao" and "plano" not in r.json()
        assert r.json()["detail"] == "Os pedidos de IA para a personalização acabaram. Compre mais em Configurações, Uso da IA."
        assert claude == []                         # refused before calling the model
        assert c.post("/api/ia/compras", json={"recurso": "personalizacao", "qtd": 5}).status_code == 200
        with pytest.raises(ia.SemCota):
            pedir(slug, "personalizacao")           # still waiting for the team
        cid = next(x["id"] for x in adm.get("/api/admin/ia/compras").json() if x["slug"] == slug)
        assert adm.post(f"/api/admin/ia/compras/{cid}", json={"confirmar": True}).status_code == 200
        assert pedir(slug, "personalizacao") == {"ok": True}
        p = c.get("/api/ia/cotas").json()["recursos"]["personalizacao"]
        assert (p["restantes_gratis"], p["creditos"], p["restantes"]) == (0, 4, 4)


def test_402_para_a_equipe_diz_quem_compra(api, claude):
    """A member who edits the site uses its AI, but buying more is the psychologist's: the 402 says who to ask, never a
    Configurações tab the member can't open, and the counts stay with the psychologist."""
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Outra Pessoa", "email": "creditos-402-equipe@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        slug = r.json()["slug"]
        r = c.post("/api/colaboradores", json={"nome": "Sara Site", "email": "sara.site@exemplo.com.br", "funcao": "outro", "funcao_outra": "Social media", "permissoes": ["site"]})
        assert r.status_code == 200, r.text
        token = r.json()["token"]
    with TestClient(main.app) as m:
        assert m.post(f"/api/c/{slug}/equipe/{token}", json={"senha": "senha-forte-1", "termo": True}).status_code == 200
        usar(slug, "personalizacao", 5)
        r = m.post("/api/personalizar/propostas", json={"desejo": "Calmo e acolhedor"})
        assert r.status_code == 402 and r.json()["cota"] == "personalizacao"
        assert r.json()["detail"] == "Os pedidos de IA para a personalização acabaram. Peça ao(à) responsável pela clínica para comprar mais."
        assert m.get("/api/ia/cotas").status_code == 403 and claude == []


# ------------------------------------------------------------------ the admin area
def test_admin_da_pedidos_por_recurso_e_ve_custo_e_venda(adm):
    slug = novo_consultorio("creditos-admin@exemplo.com.br")
    r = adm.post(f"/api/admin/consultorios/{slug}/ia", json={"recurso": "site", "extra": 6})
    assert r.status_code == 200
    assert adm.post(f"/api/admin/consultorios/{slug}/ia", json={"recurso": "nada", "extra": 6}).status_code == 422
    assert adm.post(f"/api/admin/consultorios/{slug}/ia", json={"extra": 2}).status_code == 200   # personalização, as before
    d = {x["recurso"]: x for x in adm.get(f"/api/admin/consultorios/{slug}/ia").json()["recursos"]}
    assert d["site"]["dados"] == 6 and d["site"]["restantes"] == 16 and d["personalizacao"]["restantes"] == 7
    assert d["migracao"]["gratis"] == 1 and d["site"]["pendente"] is None
    # taking back: only what is left, and the answer says how many really went
    assert adm.post(f"/api/admin/consultorios/{slug}/ia", json={"recurso": "artigo", "extra": -3}).status_code == 422
    r = adm.post(f"/api/admin/consultorios/{slug}/ia", json={"recurso": "site", "extra": -10})
    assert r.status_code == 200 and r.json()["mudou"] == -6 and central.conta_ia(slug, "site")["creditos"] == 0
    assert adm.post(f"/api/admin/consultorios/{slug}/ia", json={"recurso": "site", "extra": 6}).json()["mudou"] == 6

    central._w("INSERT INTO ia_compras (slug, recurso, qtd, valor, custo_usd, dolar, status, informado_em, resolvido_em) "
               "VALUES (?, 'site', 10, 9.0, 0.10, 5.5, 'confirmado', '2026-10-03T10:00', '2026-10-03T11:00')", slug)
    v = adm.get("/api/admin/ia", params={"dias": 7}).json()["vendas"]
    assert v["dolar"] == 5.5 and v["margem"] == 0.5
    site = next(x for x in v["recursos"] if x["recurso"] == "site")
    assert site["vendidos"] >= 10 and site["receita"] >= 9.0 and site["custo_vendidos"] >= 5.5 and site["margem"] >= 3.5
    assert site["preco"] == central.preco_ia("site") and "custo_medio" in site and "pedidos" in site
    assert not any(x["recurso"] == "migracao_extra" for x in v["recursos"])
    assert v["totais"]["receita"] >= 9.0


def test_trocar_o_endereco_leva_as_compras(api):
    slug = novo_consultorio("creditos-endereco@exemplo.com.br")
    comprado(slug, "site", 5, "2026-10-01T10:00")
    central.dar_pedidos_ia(slug, "site", 2)
    central.renomear(slug, slug + "-novo")
    assert central.conta_ia(slug + "-novo", "site")["creditos"] == 7
    assert central.conta_ia(slug, "site")["creditos"] == 0


# ------------------------------------------------------------------ a change of the free count, later
def _no_mes(monkeypatch, quando: str, slug: str, recurso: str, n: int) -> None:
    """n requests through ia.gerar_json at another moment (the month keeps its free count then)."""
    monkeypatch.setenv("DIVA_NOW", quando)
    for _ in range(n):
        pedir(slug, recurso)
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")


def test_mudar_o_gratis_nao_reescreve_os_meses_que_passaram(claude, monkeypatch):
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = novo_consultorio("creditos-gratis-fixo@exemplo.com.br")
    comprado(slug, "site", 30, "2026-07-01T09:00")
    for mes in ("07", "08", "09"):
        _no_mes(monkeypatch, f"2026-{mes}-15T10:00", slug, "site", 10)   # only the month's free ones
    assert central.conta_ia(slug, "site")["creditos"] == 30
    monkeypatch.setenv("NAVID_IA_SITE_MES", "5")    # the team lowers it: July, August and September keep their 10
    c = central.conta_ia(slug, "site")
    assert (c["gratis"], c["creditos"], c["restantes"]) == (5, 30, 35)
    monkeypatch.setenv("NAVID_IA_SITE_MES", "20")
    assert central.conta_ia(slug, "site")["creditos"] == 30

    # raised later: what July spent stays spent
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = novo_consultorio("creditos-gratis-sobe@exemplo.com.br")
    comprado(slug, "site", 30, "2026-07-01T09:00")
    _no_mes(monkeypatch, "2026-07-15T10:00", slug, "site", 15)          # 10 free and 5 bought
    assert central.conta_ia(slug, "site")["creditos"] == 25
    monkeypatch.setenv("NAVID_IA_SITE_MES", "20")
    c = central.conta_ia(slug, "site")
    assert (c["gratis"], c["creditos"], c["restantes"]) == (20, 25, 45)  # this month already has the new 20

    # the current month takes a lower count at once for the free ones; the 8 made under 10 spent no bought one
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    for _ in range(8):
        pedir(slug, "site")
    monkeypatch.setenv("NAVID_IA_SITE_MES", "5")
    c = central.conta_ia(slug, "site")
    assert (c["gratis"], c["usados"], c["restantes_gratis"], c["creditos"]) == (5, 8, 0, 25)


def test_meses_de_antes_ficam_com_o_gratis_da_primeira_conta(claude, monkeypatch):
    """A month from before the free counts were kept: the first request after it freezes it as it was being read."""
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = novo_consultorio("creditos-gratis-antigo@exemplo.com.br")
    comprado(slug, "site", 10, "2026-08-01T09:00")
    usar(slug, "site", 12, "2026-08-20T10:00")    # written straight into the history: no free count kept
    assert central.conta_ia(slug, "site")["creditos"] == 8
    pedir(slug, "site")
    monkeypatch.setenv("NAVID_IA_SITE_MES", "5")
    assert central.conta_ia(slug, "site")["creditos"] == 8
    assert dict(central._q("SELECT periodo, gratis FROM ia_gratis WHERE slug = ? AND recurso = 'site'", slug)) == {"2026-08": 10, "2026-10": 10}


def test_gratis_para_sempre_nunca_diminui_para_quem_ja_usou(claude, monkeypatch):
    slug = novo_consultorio("creditos-gratis-sempre@exemplo.com.br")
    comprado(slug, "personalizacao", 10, "2026-10-01T09:00")
    for _ in range(5):
        pedir(slug, "personalizacao")
    monkeypatch.setitem(central.RECURSOS_IA["personalizacao"], "gratis", 3)
    c = central.conta_ia(slug, "personalizacao")
    assert (c["gratis"], c["restantes_gratis"], c["creditos"]) == (5, 0, 10)          # the bought ones are untouched
    novo = novo_consultorio("creditos-gratis-sempre-novo@exemplo.com.br")
    assert central.conta_ia(novo, "personalizacao")["gratis"] == 3                      # the smaller count is for who comes next
    monkeypatch.setitem(central.RECURSOS_IA["personalizacao"], "gratis", 8)
    assert central.conta_ia(slug, "personalizacao")["restantes_gratis"] == 3            # a bigger one counts for everyone


def test_trocar_o_endereco_leva_o_gratis_de_cada_mes(claude, monkeypatch):
    monkeypatch.setenv("NAVID_IA_SITE_MES", "10")
    slug = novo_consultorio("creditos-gratis-endereco@exemplo.com.br")
    _no_mes(monkeypatch, "2026-09-10T10:00", slug, "site", 1)
    central.renomear(slug, slug + "-novo")
    assert central._q("SELECT COUNT(*) FROM ia_gratis WHERE slug = ?", slug + "-novo")[0][0] == 1


# ------------------------------------------------------------------ "Já paguei" after a change of price
def test_ja_paguei_com_o_preco_da_tela_depois_de_mudar_o_cambio(adm, monkeypatch):
    monkeypatch.delenv("NAVID_DOLAR", raising=False)
    monkeypatch.delenv("NAVID_IA_MARGEM", raising=False)
    novo_consultorio("creditos-cambio@exemplo.com.br")
    with TestClient(main.app) as c:
        assert c.post("/api/auth/entrar", json={"email": "creditos-cambio@exemplo.com.br", "senha": "senha-forte-1"}).status_code == 200
        tela = c.get("/api/ia/cotas").json()["recursos"]["personalizacao"]["pacotes"][1]
        monkeypatch.setenv("NAVID_DOLAR", "8.00")    # a deploy while the window was open: the package costs more now
        agora = round(10 * central.preco_ia("personalizacao"), 2)
        assert tela["qtd"] == 10 and tela["preco"] < agora <= 2 * tela["preco"]
        r = c.post("/api/ia/compras", json={"recurso": "personalizacao", "qtd": 10, "valor": tela["preco"]})
        assert r.status_code == 200, r.text
        assert r.json()["cota"]["compra_pendente"]["valor"] == tela["preco"]
        compra = next(x for x in adm.get("/api/admin/ia/compras").json() if x["email"] == "creditos-cambio@exemplo.com.br")
        assert compra["valor"] == tela["preco"] and f"o pacote custava {creditos.reais(agora)}" in compra["observacao"]
        artigo = round(10 * central.preco_ia("artigo"), 2)
        r = c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": 0.01})   # no screen showed that
        assert r.status_code == 409 and creditos.reais(artigo) in r.json()["detail"]
        assert c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": "nan"}).status_code == 409
        r = c.post("/api/ia/compras", json={"recurso": "artigo", "qtd": 10, "valor": artigo})   # today's price: no note
        assert r.status_code == 200
        assert next(x for x in c.get("/api/ia/compras").json()["compras"] if x["recurso"] == "artigo")["observacao"] == ""
