"""The admin area (Navid's own team) and the psychologist's request for a domain of their own, end to end through the API.
The trip to the domain registries is replaced: nothing here goes to the network."""
import json

import pytest
from fastapi.testclient import TestClient

from app import admin, central, db, main

ADMIN = central.ADMIN_EMAIL
SENHA_ADMIN = "admin-de-teste-1"  # tests/conftest.py gives the built-in admin this password
PSI = "admin@exemplo.com.br"
SLUG = {}


@pytest.fixture(scope="module")
def psi():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/112233", "email": PSI, "senha": "senha-forte-1",
                                                        "nome_consultorio": "Espaço Helena Teste Admin"})
        assert r.status_code == 200
        SLUG["psi"] = r.json()["slug"]
        yield c


@pytest.fixture(scope="module")
def adm(psi):
    with TestClient(main.app) as c:
        r = c.post("/api/auth/entrar", json={"email": ADMIN, "senha": SENHA_ADMIN})
        assert r.status_code == 200 and r.json()["papel"] == "admin"
        yield c


@pytest.fixture()
def rede(monkeypatch):
    """The registries' answers, by URL piece; every call is kept so a test can see what went out."""
    respostas: dict[str, tuple[int, dict | None]] = {}
    chamadas: list[str] = []

    def falso(url: str):
        chamadas.append(url)
        for pedaco, resp in respostas.items():
            if pedaco in url:
                return resp
        return 0, None  # nobody answered
    monkeypatch.setattr(admin, "_http", falso)
    admin._cache.clear()
    admin._consultas.clear()
    return respostas, chamadas


def test_admin_embutido_entra_e_ve_o_resumo(adm, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-segredo-que-nao-aparece")
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    e = adm.get("/api/auth/estado").json()
    assert e["user"] is None and e["admin"] == ADMIN
    assert adm.get("/api/admin/eu").json() == {"email": ADMIN, "embutido": True, "senha_propria": True}
    r = adm.get("/api/admin/resumo")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["consultorios"]["total"] >= 1 and d["contas"]["psi"] >= 1
    assert [a["periodo"] for a in d["acessos"]] == ["24 h", "7 dias", "30 dias"] and d["acessos"][0]["certos"] >= 1
    assert len(d["ia"]["por_dia"]) == 30 and set(d["ia"]["mes"]) >= {"pedidos", "entrada", "saida", "custo"}
    assert d["plano"]["gratis"] >= 1 and d["plano"]["preco"] == 49.90 and d["plano"]["nome"] == "Plano Básico"
    servicos = {s["chave"]: s for s in d["servicos"]}
    assert servicos["ia"]["ligado"] is True and servicos["email"]["ligado"] is False
    assert "sk-segredo" not in r.text  # only on or off, never the value


def test_psicologo_comum_nao_entra_no_admin(psi):
    assert psi.get("/api/admin/resumo").status_code == 403
    assert psi.get("/api/auth/estado").json()["admin"] is None
    with TestClient(main.app) as anon:
        assert anon.get("/api/admin/resumo").status_code == 401


def test_dar_e_tirar_admin_de_um_psicologo(adm, psi):
    assert adm.post("/api/admin/admins", json={"email": "ninguem@exemplo.com.br"}).status_code == 422  # no such psychologist
    r = adm.post("/api/admin/admins", json={"email": PSI.upper()})
    assert r.status_code == 200 and any(a["email"] == PSI and a["concedido_por"] == ADMIN for a in r.json()["admins"])
    assert psi.get("/api/admin/resumo").status_code == 200       # the psychologist's own login now opens the admin area
    assert psi.get("/api/auth/estado").json()["admin"] == PSI
    assert psi.get("/api/admin/eu").json()["senha_propria"] is False
    assert psi.post("/api/admin/senha", json={"atual": "senha-forte-1", "nova": "outra-senha-1"}).status_code == 422  # their consultório's password
    contas = adm.get("/api/admin/contas", params={"busca": "admin@exemplo"}).json()
    assert contas and contas[0]["admin"] is True and contas[0]["papel"] == "psi"
    r = psi.delete(f"/api/admin/admins/{PSI}")                  # taking it from oneself: the answer says so
    assert r.status_code == 200 and r.json()["saiu"] is True
    assert psi.get("/api/admin/resumo").status_code == 403
    assert adm.delete(f"/api/admin/admins/{PSI}").status_code == 404


def test_o_admin_embutido_nao_pode_ser_tirado(adm):
    assert adm.delete(f"/api/admin/admins/{ADMIN}").status_code == 422
    assert any(a["email"] == ADMIN and a["embutido"] for a in adm.get("/api/admin/admins").json()["admins"])


def test_verificar_dominio(psi, rede):
    respostas, chamadas = rede
    respostas["avail/raw/consultoriohelenalivre.com.br"] = (200, {"status": 0, "fqdn": "consultoriohelenalivre.com.br"})
    respostas["avail/raw/helenaocupada.com.br"] = (200, {"status": 2})
    respostas["avail/raw/helena-similar.com.br"] = (200, {"status": 3, "reasons": ["Domínio já registrado sob sintaxe similar"]})
    respostas["rdap.registro.br/domain/helenardap.psc.br"] = (404, None)       # avail didn't answer; RDAP found nothing
    respostas["rdap.registro.br/domain/helenatravada.com.br"] = (403, None)    # RDAP throttled
    respostas["rdap.verisign.com/com/v1/domain/helenapsicologa.com"] = (404, None)
    respostas["rdap.verisign.com/com/v1/domain/google.com"] = (200, {"objectClassName": "domain"})
    ver = lambda nome: psi.get("/api/dominio/verificar", params={"nome": nome})

    r = ver("https://www.ConsultorioHelenaLivre.com.br/contato").json()
    assert r["dominio"] == "consultoriohelenalivre.com.br" and r["situacao"] == "livre"
    assert r["categoria"] == "com.br" and "R$ 40" in r["preco"] and "registro" in r["aviso"]
    assert ver("helenaocupada.com.br").json()["situacao"] == "ocupado"
    similar = ver("helena-similar.com.br").json()
    assert similar["situacao"] == "ocupado" and "similar" in similar["motivo"]
    psc = ver("helenardap.psc.br").json()
    assert psc["situacao"] == "livre" and "psicólogos" in psc["preco"]
    assert ver("helenatravada.com.br").json()["situacao"] == "incerto"
    assert ver("helenapsicologa.com").json()["situacao"] == "livre"
    assert ver("google.com").json()["situacao"] == "ocupado"
    assert ver("helenasemterminacao").json()["dominio"] == "helenasemterminacao.com.br"  # a bare name is a .com.br

    # answers stay 10 minutes; one that didn't come is asked again
    n = len(chamadas)
    assert ver("consultoriohelenalivre.com.br").json()["situacao"] == "livre" and len(chamadas) == n
    ver("helenatravada.com.br")
    assert len(chamadas) > n

    for ruim in ["", "a.com.br", "-helena.com.br", "helena-.com.br", "123456.com.br", "helena.org", "helena.zzz.br",
                 "consultorio.helena.com.br", "hel--ena.com.br", "x" * 27 + ".com.br", "helena_duarte.com.br"]:
        assert ver(ruim).status_code == 422, ruim


def test_limite_de_consultas_por_hora(psi, rede, monkeypatch):
    rede[0]["rdap"] = (404, None)
    monkeypatch.setattr(admin, "LIMITE_HORA", 2)
    assert ver_status(psi, "limiteum.com.br") == 200
    assert ver_status(psi, "limitedois.com.br") == 200
    assert ver_status(psi, "limiteum.com.br") == 200          # already known: no new trip to the registry
    assert ver_status(psi, "limitetres.com.br") == 429


def ver_status(c, nome):
    return c.get("/api/dominio/verificar", params={"nome": nome}).status_code


def test_pedido_de_dominio_vai_ao_admin_e_volta(psi, adm, rede):
    respostas, _ = rede
    respostas["avail/raw/consultoriohelenateste.com.br"] = (200, {"status": 0})
    respostas["avail/raw/helenateste.psc.br"] = (200, {"status": 0})
    slug = SLUG["psi"]
    assert psi.get("/api/dominio/verificar", params={"nome": "helenateste.psc.br"}).json()["situacao"] == "livre"
    base = {"dominio": "consultoriohelenateste.com.br", "tipo": "comprar", "alternativas": ["helenateste.psc.br", ""], "observacao": "Prefiro o .com.br."}
    assert psi.post("/api/dominio/pedidos", json={**base, "contato": "1234"}).status_code == 422   # a WhatsApp without the area code
    assert psi.post("/api/dominio/pedidos", json={**base, "tipo": "outro", "contato": "11987654321"}).status_code == 422
    r = psi.post("/api/dominio/pedidos", json={**base, "contato": "(11) 98765-4321"})
    assert r.status_code == 200
    p = r.json()["pedidos"][0]
    assert p["dominio"] == "consultoriohelenateste.com.br" and p["status"] == "novo" and p["disponivel"] == "sim"
    assert p["alternativas"] == [{"dominio": "helenateste.psc.br", "situacao": "livre"}]
    assert psi.post("/api/dominio/pedidos", json={**base, "contato": "11987654321"}).status_code == 409  # one open request per domain

    lista = adm.get("/api/admin/dominios").json()
    meu = next(x for x in lista if x["id"] == p["id"])
    assert meu["email"] == PSI and meu["slug"] == slug and meu["consultorio"] == "Espaço Helena Teste Admin" and meu["status"] == "novo"
    assert adm.get("/api/admin/resumo").json()["dominios_novos"] >= 1

    r = adm.patch(f"/api/admin/dominios/{p['id']}", json={"status": "andamento", "resposta": "Recebemos. Vamos registrar no seu CPF."})
    assert r.status_code == 200 and r.json()["status"] == "andamento"
    visto = psi.get("/api/dominio/pedidos").json()["pedidos"][0]
    assert visto["status"] == "andamento" and visto["resposta"] == "Recebemos. Vamos registrar no seu CPF."
    assert psi.delete(f"/api/dominio/pedidos/{p['id']}").status_code == 409   # the team already started it
    assert adm.patch(f"/api/admin/dominios/{p['id']}", json={"status": "andamento", "ligar": True}).status_code == 422
    assert adm.patch(f"/api/admin/dominios/{p['id']}", json={"status": "voando"}).status_code == 422

    r = adm.patch(f"/api/admin/dominios/{p['id']}", json={"status": "concluido", "resposta": "No ar!", "ligar": True})
    assert r.status_code == 200 and "consultoriohelenateste.com.br" in r.json()["ligados"]
    assert central.slug_do_dominio("www.consultoriohelenateste.com.br") == slug
    meus = psi.get("/api/dominio/pedidos").json()
    assert meus["ligados"] == ["consultoriohelenateste.com.br"] and meus["pedidos"][0]["status"] == "concluido"
    with TestClient(main.app) as anon:  # the patients come in by the new domain: it opens this consultório
        assert anon.get("http://consultoriohelenateste.com.br/api/auth/estado").json()["host_slug"] == slug
    # now it is taken by a Navid consultório, whatever the registry says
    admin._cache.clear()
    assert psi.get("/api/dominio/verificar", params={"nome": "consultoriohelenateste.com.br"}).json()["situacao"] == "ocupado"

    # a request still "novo" can be cancelled; it leaves the psychologist's list
    r = psi.post("/api/dominio/pedidos", json={"dominio": "jatenho.com", "tipo": "apontar", "contato": "11987654321"})
    novo = next(x for x in r.json()["pedidos"] if x["dominio"] == "jatenho.com")
    assert novo["tipo"] == "apontar"
    assert psi.delete(f"/api/dominio/pedidos/{novo['id']}").status_code == 200
    assert all(x["id"] != novo["id"] for x in psi.get("/api/dominio/pedidos").json()["pedidos"])
    assert adm.patch(f"/api/admin/dominios/{novo['id']}", json={"status": "andamento"}).status_code == 409


def test_admin_liga_e_desliga_um_dominio(adm, psi):
    slug = SLUG["psi"]
    r = adm.post(f"/api/admin/consultorios/{slug}/dominios", json={"host": "https://www.Helena-Ligada.com.br/agenda"})
    assert r.status_code == 200 and "helena-ligada.com.br" in r.json()["dominios"]
    assert adm.post(f"/api/admin/consultorios/{slug}/dominios", json={"host": "sem-ponto"}).status_code == 422
    assert adm.post(f"/api/admin/consultorios/{slug}/dominios", json={"host": "helena.localhost"}).status_code == 422
    assert adm.post("/api/admin/consultorios/nao-existe/dominios", json={"host": "x.com.br"}).status_code == 404
    with TestClient(main.app) as outro:
        s2 = outro.post("/api/auth/criar-consultorio", json={"nome": "Outra Pessoa Admin", "email": "admin2@exemplo.com.br",
                                                             "senha": "senha-forte-1"}).json()["slug"]
    assert adm.post(f"/api/admin/consultorios/{s2}/dominios", json={"host": "helena-ligada.com.br"}).status_code == 409
    r = adm.delete(f"/api/admin/consultorios/{slug}/dominios/helena-ligada.com.br")
    assert r.status_code == 200 and "helena-ligada.com.br" not in r.json()["dominios"]
    assert central.slug_do_dominio("helena-ligada.com.br") is None


def test_pagamento_informado_confirmado_ativa_o_plano(adm, psi):
    slug = SLUG["psi"]
    assert central.assinatura(slug)["status"] == "gratis"
    pid = central.informar_pagamento(slug, 1, "Pix às 10h")
    lista = adm.get("/api/admin/pagamentos").json()
    p = next(x for x in lista if x["id"] == pid)
    assert p["email"] == PSI and p["valor"] == 49.90 and p["status"] == "informado" and p["plano"]["status"] == "gratis"
    assert adm.get("/api/admin/resumo").json()["pagamentos_a_confirmar"] >= 1
    assert adm.post(f"/api/admin/pagamentos/{pid}", json={"observacao": "?"}).status_code == 422
    r = adm.post(f"/api/admin/pagamentos/{pid}", json={"confirmar": True, "observacao": "Caiu no extrato."})
    assert r.status_code == 200 and r.json()["assinatura"]["status"] == "ativo"
    assert psi.get("/api/auth/estado").json()["assinatura"]["status"] == "ativo"
    assert adm.post(f"/api/admin/pagamentos/{pid}", json={"confirmar": True}).status_code == 404   # already resolved
    feito = next(x for x in adm.get("/api/admin/pagamentos", params={"status": "todos"}).json() if x["id"] == pid)
    assert feito["status"] == "confirmado" and feito["por"] == ADMIN and feito["observacao"] == "Caiu no extrato."

    recusado = central.informar_pagamento(slug, 1)
    assert adm.post(f"/api/admin/pagamentos/{recusado}", json={"confirmar": False, "observacao": "Não achei."}).status_code == 200
    assert next(x for x in adm.get("/api/admin/pagamentos?status=todos").json() if x["id"] == recusado)["status"] == "recusado"


def test_acoes_do_plano(adm):
    slug = SLUG["psi"]
    antes = central.assinatura(slug)
    r = adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "estender_gratis", "dias": 15})
    assert r.status_code == 200 and r.json()["plano"]["gratis_ate"] > antes["gratis_ate"]
    assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "estender_gratis", "dias": 999}).status_code == 422
    assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "isentar"}).json()["plano"]["isento"] is True
    assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "tirar_isencao"}).json()["plano"]["isento"] is False
    pago = central.assinatura(slug)["pago_ate"]
    r = adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "marcar_pago", "meses": 2})
    assert r.json()["plano"]["pago_ate"] > (pago or "")
    assert any(x["slug"] == slug and x["meses"] == 2 and x["status"] == "confirmado" for x in adm.get("/api/admin/pagamentos?status=todos").json())
    assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "sumir"}).status_code == 422


def test_dar_pedidos_de_ia_aumenta_os_restantes(adm):
    slug = SLUG["psi"]
    antes = central.cota_ia(slug)["restantes"]
    r = adm.post(f"/api/admin/consultorios/{slug}/ia", json={"extra": 3})
    assert r.status_code == 200 and r.json()["ia"]["restantes"] == antes + 3
    assert central.cota_ia(slug)["restantes"] == antes + 3
    assert adm.post(f"/api/admin/consultorios/{slug}/ia", json={"extra": 0}).status_code == 422


def test_custo_da_ia_por_dia_consultorio_e_recurso(adm):
    slug = SLUG["psi"]
    central.registrar_ia(slug, "personalizacao", "claude-sonnet-5-5", 12000, 3000, custo_usd=0.054)
    central.registrar_ia(slug, "personalizacao", "claude-sonnet-5-5", 500, 0, custo_usd=0.001, ok=False, erro="limite: muitos pedidos")
    d = adm.get("/api/admin/ia", params={"dias": 7}).json()
    assert len(d["por_dia"]) == 7 and d["por_dia"][-1]["dia"] == "2026-10-05" and d["por_dia"][-1]["custo"] >= 0.055
    meu = next(x for x in d["por_consultorio"] if x["slug"] == slug)
    assert meu["pedidos"] >= 2 and meu["erros"] >= 1 and meu["entrada"] >= 12500 and meu["consultorio"] == "Espaço Helena Teste Admin"
    assert any(x["recurso"] == "personalizacao" for x in d["por_recurso"])
    assert any(e["slug"] == slug and "limite" in e["erro"] for e in d["erros"])
    assert adm.get("/api/admin/resumo").json()["ia"]["total"]["custo"] >= 0.055


def test_custo_da_ia_por_hora_com_filtros_paginas_e_planilha(adm):
    slug = SLUG["psi"]

    def gasto(quando, recurso, modelo, custo, ok=1, erro=""):
        central._w("INSERT INTO ia_uso (quando, slug, recurso, modelo, entrada, saida, cache_leitura, cache_escrita, custo_usd, ok, erro) "
                   "VALUES (?, ?, ?, ?, 1000, 100, 3000, 400, ?, ?, ?)", quando, slug, recurso, modelo, custo, ok, erro)

    # written out of order (as an import of old records would): the list still goes by when each happened
    gasto("2026-10-03T14:05:00", "site", "claude-sonnet-5-5", 0.05)
    gasto("2026-10-03T09:15:00", "secretaria", "claude-haiku-5-5", 0.0002)
    gasto("2026-10-03T14:30:00", "secretaria", "claude-haiku-5-5", 0.0001, 0, "limite: muitos pedidos")
    gasto("2026-10-03T09:40:00", "secretaria", "claude-haiku-5-5", 0.0003)
    dia = {"de": "2026-10-03", "ate": "2026-10-03", "slug": slug}
    # one day picked: its hours
    d = adm.get("/api/admin/ia", params=dia).json()
    assert d["dias"] == 1 and [x["dia"] for x in d["por_dia"]] == ["2026-10-03"] and len(d["por_hora"]) == 24
    assert d["por_hora"][9]["pedidos"] == 2 and abs(d["por_hora"][9]["custo"] - 0.0005) < 1e-9
    assert d["por_hora"][14]["pedidos"] == 2 and d["por_hora"][14]["erros"] == 1 and d["por_hora"][10]["pedidos"] == 0
    t = d["totais"]
    assert t["pedidos"] == 4 and t["erros"] == 1 and t["cache_leitura"] == 12000 and t["cache_escrita"] == 1600
    assert abs(t["custo"] - 0.0506) < 1e-9 and abs(t["custo_medio"] - 0.01265) < 1e-9 and abs(t["projecao_mes"] - 1.518) < 1e-6
    assert t["dia_maior"] == "2026-10-03"
    assert [m["modelo"] for m in d["por_modelo"]] == ["claude-sonnet-5-5", "claude-haiku-5-5"]  # the dearest first
    assert next(r for r in d["por_recurso"] if r["recurso"] == "secretaria")["nome"] == "Secretária"
    assert [p["quando"] for p in d["pedidos"]] == ["2026-10-03T14:30:00", "2026-10-03T14:05:00", "2026-10-03T09:40:00", "2026-10-03T09:15:00"]
    assert d["pedidos"][0]["consultorio"] == "Espaço Helena Teste Admin" and d["pedidos"][0]["erro"].startswith("limite") and not d["pedidos"][0]["ok"]
    # every filter, alone and together
    assert adm.get("/api/admin/ia", params={**dia, "recurso": "secretaria"}).json()["totais"]["pedidos"] == 3
    assert adm.get("/api/admin/ia", params={**dia, "modelo": "claude-sonnet-5-5"}).json()["totais"]["pedidos"] == 1
    assert adm.get("/api/admin/ia", params={**dia, "situacao": "erro"}).json()["totais"]["pedidos"] == 1
    assert adm.get("/api/admin/ia", params={**dia, "situacao": "ok", "recurso": "secretaria"}).json()["totais"]["pedidos"] == 2
    assert adm.get("/api/admin/ia", params={**dia, "slug": "-"}).json()["totais"]["pedidos"] == 0  # the requests of no clinic
    # the lists of the filters stay whole whatever is picked
    o = adm.get("/api/admin/ia", params={**dia, "recurso": "site"}).json()["opcoes"]
    assert {"claude-haiku-5-5", "claude-sonnet-5-5"} <= set(o["modelos"]) and any(r["recurso"] == "secretaria" for r in o["recursos"])
    assert any(c["slug"] == slug for c in o["consultorios"])
    # the list one page at a time
    p1 = adm.get("/api/admin/ia", params={**dia, "limite": 3}).json()
    assert len(p1["pedidos"]) == 3 and p1["mais"]
    p2 = adm.get("/api/admin/ia", params={**dia, "limite": 3, "antes_id": p1["pedidos"][-1]["id"]}).json()
    assert [p["quando"] for p in p2["pedidos"]] == ["2026-10-03T09:15:00"] and not p2["mais"] and "totais" not in p2
    # the same filter as a spreadsheet
    r = adm.get("/api/admin/ia/pedidos.csv", params={**dia, "recurso": "secretaria"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.headers["content-disposition"] == 'attachment; filename="custo-ia-2026-10-03-a-2026-10-03.csv"'
    linhas = r.content.decode("utf-8-sig").strip().splitlines()
    assert linhas[0].startswith("Quando;Clínica;Endereço;Recurso;Modelo") and len(linhas) == 4
    assert linhas[1].startswith("2026-10-03 14:30:00;Espaço Helena Teste Admin;") and ";0,000100;erro;limite" in linhas[1]
    # a period over days sums each hour of all of them; wrong values are refused
    semana = adm.get("/api/admin/ia", params={"de": "2026-09-28", "ate": "2026-10-04", "slug": slug}).json()
    assert semana["dias"] == 7 and semana["por_hora"][9]["pedidos"] >= 2
    assert adm.get("/api/admin/ia", params={"de": "ontem"}).status_code == 422
    assert adm.get("/api/admin/ia", params={"situacao": "talvez"}).status_code == 422
    assert adm.get("/api/admin/ia", params={"de": "2024-01-01", "ate": "2026-01-01"}).status_code == 422


def test_acessos_listam_um_login_errado(adm, psi):
    with TestClient(main.app) as c:
        assert c.post("/api/auth/entrar", json={"email": PSI, "senha": "senha-errada"}, headers={"user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36"}).status_code == 401
    falhas = adm.get("/api/admin/acessos", params={"email": PSI, "falhas": 1}).json()
    assert falhas and all(not a["ok"] for a in falhas) and falhas[0]["email"] == PSI and falhas[0]["navegador"] == "Chrome no Windows"
    assert falhas[0]["motivo"] == "senha"
    todos = adm.get("/api/admin/acessos", params={"slug": SLUG["psi"]}).json()
    assert any(a["ok"] and a["papel"] == "psi" for a in todos)
    conta = next(x for x in adm.get("/api/admin/contas", params={"busca": PSI}).json() if x["slug"] == SLUG["psi"])
    assert conta["falhas_7d"] >= 1 and conta["ultimo_acesso"]
    assert admin.navegador("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Version/17.0 Mobile Safari/604.1") == "Safari no iPhone"


def test_lista_de_consultorios_sem_nada_clinico(adm):
    slug = SLUG["psi"]
    with db.usar(central.caminho(slug)), db.tx() as c:
        pid = c.execute("INSERT INTO patients (nome, desde, demanda, telefone) VALUES ('Paciente Sigilosa Ramos', '2026-09-01', 'Luto recente', '11987654321')").lastrowid
        aid = c.execute("INSERT INTO appointments (patient_id, inicio, status) VALUES (?, '2026-10-01T10:00', 'realizada')", (pid,)).lastrowid
        c.execute("INSERT INTO notes (patient_id, appointment_id, data, texto, criada_em) VALUES (?, ?, '2026-10-01', 'Anotação muito sigilosa', '2026-10-01T11:00')", (pid, aid))
        c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento) VALUES (?, 'Sessão', 321.5, '2026-10-01')", (pid,))
    admin._contagens_cache.clear()  # the list keeps each clinic's counts for five minutes
    r = adm.get("/api/admin/consultorios")
    assert r.status_code == 200
    meu = next(x for x in r.json() if x["slug"] == slug)
    assert set(meu) == {"slug", "nome", "psicologo", "email", "criado_em", "plano", "pacientes", "sessoes_30", "ultimo_acesso", "ia", "dominios"}
    assert set(meu["plano"]) == {"status", "ate", "dias", "isento", "isento_gravado", "gratis_ate", "pago_ate", "pagamento_informado", "cobranca"}
    assert set(meu["ia"]) == {"usados", "restantes", "extra", "pedidos", "custo"}
    assert meu["pacientes"] == 1 and meu["sessoes_30"] == 1 and meu["email"] == PSI and meu["nome"] == "Espaço Helena Teste Admin"
    texto = json.dumps(r.json(), ensure_ascii=False)
    for segredo in ("Sigilosa", "Luto", "sigilosa", "321.5", "11987654321"):
        assert segredo not in texto
    # the list does not reopen the clinic's file for five minutes; one clinic after a change is counted again
    with db.usar(central.caminho(slug)), db.tx() as c:
        c.execute("UPDATE patients SET status = 'alta' WHERE id = ?", (pid,))
    assert next(x for x in adm.get("/api/admin/consultorios").json() if x["slug"] == slug)["pacientes"] == 1
    assert admin._um_consultorio(slug)["pacientes"] == 0
    assert next(x for x in adm.get("/api/admin/consultorios").json() if x["slug"] == slug)["pacientes"] == 0


def test_trocar_a_senha_do_admin(adm):
    try:
        assert adm.post("/api/admin/senha", json={"atual": "errada-errada", "nova": "nova-senha-123"}).status_code == 422
        assert adm.post("/api/admin/senha", json={"atual": SENHA_ADMIN, "nova": "curta"}).status_code == 422
        assert adm.post("/api/admin/senha", json={"atual": SENHA_ADMIN, "nova": "nova-senha-123"}).status_code == 200
        assert adm.get("/api/admin/resumo").status_code == 200  # this browser stays in
        with TestClient(main.app) as c:
            assert c.post("/api/auth/entrar", json={"email": ADMIN, "senha": SENHA_ADMIN}).status_code == 401
            r = c.post("/api/auth/entrar", json={"email": ADMIN, "senha": "nova-senha-123"})
            assert r.status_code == 200 and r.json()["papel"] == "admin"
    finally:
        central.senha_admin(ADMIN, central.ADMIN_SENHA_HASH)  # the other test files log in with the original one


def test_chave_da_ia_limpa_e_diagnosticada(adm, monkeypatch):
    """A secret set from a terminal keeps quotes or the variable's name; a login token of Claude is not an API key."""
    from app import ia
    boa = "sk-ant-api03-" + "x" * 80
    for bruto in (f'"{boa}"', f" {boa}\n", f"ANTHROPIC_API_KEY={boa}", f"'{boa}'"):
        monkeypatch.setenv("ANTHROPIC_API_KEY", bruto)
        assert ia.chave() == boa and ia.problema_chave() is None
    real = "sk-ant-usr-" + "a1B2_c3-D4" * 9
    monkeypatch.setenv("ANTHROPIC_API_KEY", real)  # a newer kind the API takes
    assert ia.problema_chave() is None
    assert ia.digital_chave() == f"sk-ant-usr-a1B…3-D4, {len(real)} caracteres"
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-u" + "•" * 40)  # pasted from a masked display
    assert "pontinhos" in ia.problema_chave()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-api03-abc")
    assert "curta" in ia.problema_chave()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "chave-qualquer")
    assert "sk-ant-" in ia.problema_chave()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-oat01-xyz")
    ia_item = next(s for s in adm.get("/api/admin/resumo").json()["servicos"] if s["chave"] == "ia")
    assert "token de login" in ia_item["aviso"] and "oat01-xyz" not in str(ia_item)
    monkeypatch.setattr(ia, "testar", lambda: {"ok": False, "texto": "recusada"})
    assert adm.post("/api/admin/ia/testar", json={}).json() == {"ok": False, "texto": "recusada"}
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert adm.post("/api/admin/ia/testar", json={}).json()["ok"] is False
