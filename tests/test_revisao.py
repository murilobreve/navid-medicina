"""What the review of the admin, plan, AI and video work found, kept from coming back: the built-in admin's e-mail,
the code limits, payments counted once, periods ending with the day, credits, renames, team photos and AI texts."""
import json
import re
import threading
from datetime import datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import auth, central, db, envio, ia, main, personalizar

SENHA = "senha-da-revisao-1"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + bytes(200)


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:
        yield c


def _psi(email: str, nome: str = "Clara Nunes") -> tuple[TestClient, str]:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA})
    assert r.status_code == 200, r.text
    return c, r.json()["slug"]


def test_conta_com_o_email_do_admin_embutido_nao_vira_admin(app_):
    # anybody could create a consultório with that e-mail: its psychologist login gives no admin area
    c, _ = _psi(central.ADMIN_EMAIL, "Alguém")
    assert c.get("/api/auth/estado").json()["admin"] is None
    assert c.get("/api/admin/resumo").status_code == 403
    # the built-in admin still enters with its own password (tests/conftest.py)
    adm = TestClient(main.app)
    r = adm.post("/api/auth/entrar", json={"email": central.ADMIN_EMAIL, "senha": "admin-de-teste-1"})
    assert r.status_code == 200 and r.json()["papel"] == "admin"
    assert adm.get("/api/admin/resumo").status_code == 200
    # an admin given to a psychologist's account (dar_admin) still works through that login
    outro, _ = _psi("revisao-admin@exemplo.com.br")
    central.dar_admin("revisao-admin@exemplo.com.br", "teste")
    assert outro.get("/api/admin/resumo").status_code == 200
    central.tirar_admin("revisao-admin@exemplo.com.br")


@pytest.fixture
def codigos(monkeypatch, app_):
    monkeypatch.setenv("NAVID_2FA", "1")
    auth._tentativas.clear()
    enviados: list[tuple[str, str, str]] = []
    monkeypatch.setattr(envio, "email", lambda d, a, t, html=None: enviados.append(("email", d, re.search(r"\d{6}", t).group(0))) or True)
    monkeypatch.setattr(envio, "sms", lambda d, t: enviados.append(("sms", d, re.search(r"\d{6}", t).group(0))) or True)
    return enviados


def _form(email: str, cel: str) -> dict:
    return {"nome": "Rita Lima", "email": email, "celular": cel, "senha": SENHA, "termos": True}


def test_tentativas_em_paralelo_nao_passam_de_cinco(codigos):
    c = TestClient(main.app)
    r = c.post("/api/auth/cadastro/iniciar", json=_form("paralelo@exemplo.com.br", "11987650001")).json()
    certo = [x for k, _, x in codigos if k == "email"][-1]
    errado = "000000" if certo != "000000" else "111111"

    def tenta():
        c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": errado, "codigo_celular": errado})
    ts = [threading.Thread(target=tenta) for _ in range(12)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    for n, in central._q("SELECT tentativas FROM codigos WHERE destino IN ('paralelo@exemplo.com.br', '11987650001')"):
        assert n <= 5
    auth._tentativas.clear()
    # the right code no longer opens it either: five tries were spent
    r2 = c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": certo, "codigo_celular": certo})
    assert r2.status_code == 422 and "tentativas" in r2.json()["detail"].lower()


def test_um_celular_recebe_poucos_codigos_por_dia(codigos):
    c = TestClient(main.app)
    for i in range(8):
        auth._tentativas.clear()  # other e-mails, other networks: only the phone is the same
        assert c.post("/api/auth/cadastro/iniciar", json=_form(f"bomba{i}@exemplo.com.br", "11987650002")).status_code == 200
    auth._tentativas.clear()
    r = c.post("/api/auth/cadastro/iniciar", json=_form("bomba9@exemplo.com.br", "11987650002"))
    assert r.status_code == 429 and "celular" in r.json()["detail"]


def test_procurar_quem_tem_conta_tem_limite(codigos, monkeypatch):
    c = TestClient(main.app)
    with monkeypatch.context() as m:
        m.setenv("NAVID_2FA", "0")
        _psi("existe@exemplo.com.br")
    vistos = [c.post("/api/auth/cadastro/iniciar", json=_form("existe@exemplo.com.br", "11987650003")).status_code for _ in range(12)]
    assert vistos[0] == 409 and 429 in vistos


def test_codigo_nao_vai_para_o_log_quando_o_envio_falha(monkeypatch, capsys):
    monkeypatch.setenv("NAVID_SMTP_HOST", "127.0.0.1")
    monkeypatch.setenv("NAVID_SMTP_PORT", "1")  # nothing listens there: the sending fails
    monkeypatch.setattr(envio, "TIMEOUT", 1, raising=False)
    assert envio.email.__module__ == "app.envio"
    assert envio.email("alguem@exemplo.com.br", "123456 é o seu código", "O seu código é 123456.") is False
    saida = capsys.readouterr().out
    assert "não saiu" in saida and "123456" not in saida


def test_pagamento_conta_uma_vez(app_):
    _, slug = _psi("pagamento-revisao@exemplo.com.br")
    a = central.assinatura(slug)
    assert a["gratis_ate"].endswith("T23:59") and a["dias"] == 30   # the month ends with its last day
    pid = central.informar_pagamento(slug, 1)
    assert central.informar_pagamento(slug, 1) is None                 # a second click: still one notice
    feitos = []
    ts = [threading.Thread(target=lambda: feitos.append(central.resolver_pagamento(pid, True, "teste"))) for _ in range(6)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert sum(1 for f in feitos if f) == 1
    pago = datetime.fromisoformat(central.assinatura(slug)["pago_ate"])
    assert (pago.date() - datetime.fromisoformat(a["gratis_ate"]).date()).days == 30 and pago.strftime("%H:%M") == "23:59"


def test_creditos_negativos_nao_ficam_guardados(app_):
    _, slug = _psi("creditos-revisao@exemplo.com.br")
    central.dar_creditos_ia(slug, -5)
    central.dar_creditos_ia(slug, 3)
    assert central.cota_ia(slug)["extra"] == 3


def test_trocar_o_endereco_leva_os_acessos(app_):
    c, slug = _psi("endereco-revisao@exemplo.com.br", "Telma Rocha")
    c2 = TestClient(main.app)
    assert c2.post("/api/auth/entrar", json={"email": "endereco-revisao@exemplo.com.br", "senha": SENHA}).status_code == 200
    r = c2.post("/api/endereco", json={"slug": "telma-rocha-psi"})
    assert r.status_code == 200, r.text
    assert not central._q("SELECT 1 FROM acessos WHERE slug = ?", slug)
    assert central._q("SELECT 1 FROM acessos WHERE slug = 'telma-rocha-psi'")


def test_a_ia_de_um_consultorio_antigo_vale_pelo_mes_do_plano(app_):
    _, slug = _psi("antigo-revisao@exemplo.com.br")
    central._w("UPDATE consultorios SET criado_em = '2025-01-01T09:00' WHERE slug = ?", slug)  # long before plans existed
    assert central.cota_ia(slug)["restantes"] == central.IA_GRATIS


def _claude(monkeypatch, dados: dict):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    monkeypatch.setattr(ia, "_enviar", lambda **kw: SimpleNamespace(
        content=[SimpleNamespace(type="text", text=json.dumps(dados))], stop_reason="end_turn",
        usage=SimpleNamespace(input_tokens=10, output_tokens=10, cache_read_input_tokens=0, cache_creation_input_tokens=0)))


def test_foto_da_equipe_sai_quando_a_autorizacao_e_retirada(app_, monkeypatch):
    c, slug = _psi("equipe-revisao@exemplo.com.br", "Bruna Teles")
    foto = c.post("/api/personalizar/imagens", json={"papel": "equipe", "dados": "data:image/png;base64," + __import__("base64").b64encode(PNG).decode()}).json()
    m = c.post("/api/equipe", json={"nome": "Caio Reis", "titulo": "Psicólogo", "foto": foto["id"], "autorizou": True}).json()
    url = f"/api/c/{slug}/img/{foto['id']}"
    anon = TestClient(main.app)
    r = anon.get(url)
    assert r.status_code == 200 and "immutable" not in r.headers["cache-control"]
    # a proposal applied keeps the look before it (with the photo) as a version
    material = c.post("/api/personalizar/imagens", json={"papel": "material", "dados": "data:image/png;base64," + __import__("base64").b64encode(PNG).decode()}).json()
    _claude(monkeypatch, {"resumo": "Teste", "cores": {"marca": "#7FB08A", "escura": "#1E2B24"},
                          "estilo": {"fonte": "editorial", "cantos": "redondos", "densidade": "confortavel", "menu": "escuro", "pagina": "capa",
                                     "capa": "cor", "fundo": "neutro", "tema_paciente": "aparelho"},
                          "textos": {"nome_consultorio": "", "frase": "", "apresentacao": "", "boas_vindas": ""},
                          "imagens": {"logo": -1, "capa": -1, "espaco": []}, "porque": {"cores": "", "estilo": "", "textos": "", "imagens": ""}, "avisos": []})
    p = c.post("/api/personalizar/propostas", json={"material": [material["id"]], "desejo": "calmo"}).json()["proposta"]
    assert c.post(f"/api/personalizar/propostas/{p['id']}/aplicar", json={"partes": ["cores"]}).status_code == 200
    assert c.patch(f"/api/equipe/{m['id']}", json={"autorizou": False}).status_code == 200
    assert anon.get(url).status_code == 404                                         # off the page at once
    with db.usar(central.caminho(slug)):
        assert not db.value("SELECT 1 FROM marca_versoes WHERE instr(dados, ?) > 0", foto["id"])   # and out of the versions
        vid = db.value("SELECT id FROM marca_versoes ORDER BY id DESC LIMIT 1")
    r = c.post(f"/api/personalizar/versoes/{vid}/restaurar", json={})
    assert r.status_code == 200, r.text
    r = r.json()
    assert all(not x["foto"] for x in r["equipe"])                                  # restoring never brings it back
    assert anon.get(url).status_code == 404


def test_textos_da_ia_param_numa_frase_inteira():
    frase = "Trabalho com terapia cognitivo-comportamental e escuta cuidadosa, sempre no ritmo de cada pessoa. "
    longo = frase * 20  # well over the 1200 characters of the presentation
    dados = personalizar.validar({"textos": {"apresentacao": longo}}, [])
    t = dados["textos"]["apresentacao"]
    assert len(t) <= 1200 and t.endswith(".")
    assert any("encurtado" in a for a in dados["avisos"])


@pytest.mark.parametrize("texto", ["Psicóloga clínica, doutoranda em Psicologia pela USP.", "Tenho doutorado em Psicologia Clínica.",
                                   "Trabalho com promoção de saúde mental e prevenção.", "Ajudo você a encontrar a melhor versão de si mesmo.",
                                   "Consultório Cristal", "Garanto um espaço seguro e acolhedor."])
def test_cfp_nao_corta_o_que_e_permitido(texto):
    avisos: list[str] = []
    assert personalizar.revisar("apresentacao", texto, avisos) == texto and not avisos


@pytest.mark.parametrize("texto", ["Primeira sessão grátis!", "Atendimento cristão.", "Sou o melhor psicólogo da cidade.",
                                   "Garanto resultados em poucas sessões.", "Temos promoção de inverno.", "Dra. Ana atende adultos."])
def test_cfp_continua_tirando_o_que_nao_pode(texto):
    avisos: list[str] = []
    assert personalizar.revisar("apresentacao", texto, avisos) != texto and avisos


# ------------------------------------------------------------------ the second look at the fixes
def test_dono_com_consultorio_no_email_do_admin_abre_as_duas_portas(app_):
    # the owner's own consultório under the built-in admin's e-mail, with the same password
    email = "dono-revisao@exemplo.com.br"
    central._w("INSERT INTO admins (email, senha, embutido, concedido_por, criado_em) VALUES (?, ?, 1, 'teste', '2026-10-05T13:00')",
               email, auth.hash_senha(SENHA))
    _psi(email, "Dono Teste")
    c = TestClient(main.app)
    r = c.post("/api/auth/entrar", json={"email": email, "senha": SENHA})
    assert r.status_code == 200 and r.json()["papel"] == "psi"
    assert c.get("/api/admin/resumo").status_code == 200 and c.get("/api/auth/estado").json()["admin"] == email
    central._w("DELETE FROM admins WHERE email = ?", email)


def test_cadastros_em_paralelo_respeitam_os_limites(codigos):
    c = TestClient(main.app)
    respostas = []

    def tenta(i):
        respostas.append(c.post("/api/auth/cadastro/iniciar", json=_form(f"rajada{i}@exemplo.com.br", "11987650009")).status_code)
    ts = [threading.Thread(target=tenta, args=(i,)) for i in range(30)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    sms = central._q("SELECT COUNT(*) FROM codigos WHERE canal = 'celular' AND destino = '11987650009'")[0][0]
    assert sms <= 8 and respostas.count(200) == sms


def test_criar_consultorio_nao_serve_para_procurar_emails(app_, monkeypatch):
    auth._tentativas.clear()
    _psi("procurado@exemplo.com.br")
    c = TestClient(main.app)
    vistos = [c.post("/api/auth/criar-consultorio", json={"nome": "X", "email": "procurado@exemplo.com.br", "senha": SENHA}).status_code
              for _ in range(12)]
    assert vistos[0] == 409 and 429 in vistos
    auth._tentativas.clear()


def test_tirar_creditos_nao_engole_os_dados_depois(app_):
    _, slug = _psi("creditos2-revisao@exemplo.com.br")
    central.dar_creditos_ia(slug, 10)
    for _ in range(13):  # the 5 free ones and 8 of the 10 given
        central.registrar_ia(slug, "personalizacao", "claude-sonnet-5-5", ok=True)
    assert central.cota_ia(slug)["restantes"] == 2
    central.dar_creditos_ia(slug, -5)   # only the 2 not spent can go
    assert central.cota_ia(slug)["restantes"] == 0
    central.dar_creditos_ia(slug, 3)
    assert central.cota_ia(slug)["restantes"] == 3


def test_nome_do_paciente_sem_espacos_nas_pontas(app_):
    c, _ = _psi("nome-revisao@exemplo.com.br")
    pid = c.post("/api/patients", json={"nome": "Joana Silva", "telefone": "11987654321"}).json()["id"]
    assert c.patch(f"/api/patients/{pid}", json={"nome": "  Joana Silva "}).status_code == 200
    assert c.get(f"/api/patients/{pid}").json()["nome"] == "Joana Silva"


def test_so_o_site_que_nao_deu_para_ler_nao_gasta_pedido(app_, monkeypatch):
    import anthropic
    import httpx2
    c, slug = _psi("site-revisao@exemplo.com.br")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    erro = anthropic.BadRequestError("ferramenta", response=httpx2.Response(400, request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages")), body=None)

    def recusa(**kw):
        raise erro
    monkeypatch.setattr(ia, "_enviar", recusa)
    antes = central.cota_ia(slug)["restantes"]
    r = c.post("/api/personalizar/propostas", json={"site": "https://www.exemplo.com.br"})
    assert r.status_code == 422 and "prints" in r.json()["detail"]
    assert central.cota_ia(slug)["restantes"] == antes


def test_conexao_que_cai_no_meio_da_resposta_vira_mensagem(app_, monkeypatch):
    import httpx2
    c, slug = _psi("conexao-revisao@exemplo.com.br")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")

    def cai(**kw):
        raise httpx2.ReadError("a conexão caiu")
    monkeypatch.setattr(ia, "_enviar", cai)
    r = c.post("/api/personalizar/propostas", json={"desejo": "calmo"})
    assert r.status_code == 504 and "Não deu para falar com a IA" in r.json()["detail"]
    assert central._q("SELECT ok, erro FROM ia_uso WHERE slug = ? ORDER BY id DESC LIMIT 1", slug)[0][0] == 0
