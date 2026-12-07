"""The free month without a card: the sign-up confirms an e-mail and a phone with codes, a psychologist's login asks for
a code on a new device, and when the month ends without a payment the psychologist's area waits (the patients don't)."""
import re

import pytest
from fastapi.testclient import TestClient

from app import auth, central, envio, main, plano

SENHA = "senha-do-plano-1"
EMAIL_REAL, SMS_REAL = envio.email, envio.sms  # the fixture below swaps them; the last test sends through them


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:  # the server's start (lifespan) once for the file
        yield c


@pytest.fixture(autouse=True)
def caixa(monkeypatch, app_):
    """Codes on, and caught here instead of sent: [(canal, destino, código)]."""
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.delenv("NAVID_CODIGOS_NA_TELA", raising=False)
    auth._tentativas.clear()  # every test starts below the attempt limits
    enviados: list[tuple[str, str, str]] = []
    monkeypatch.setattr(envio, "email", lambda destino, assunto, texto, html=None: enviados.append(("email", destino, _codigo(texto))) or True)
    monkeypatch.setattr(envio, "sms", lambda cel, texto: enviados.append(("sms", cel, _codigo(texto))) or True)
    return enviados


def _codigo(texto: str) -> str:
    return re.search(r"\b(\d{6})\b", texto).group(1)


def _ultimo(caixa, canal: str) -> str:
    return [c for k, _, c in caixa if k == canal][-1]


def _form(email: str, celular: str, **extra) -> dict:
    return {"nome": "Paula Ribeiro", "crp": "06/112233", "email": email, "celular": celular, "senha": SENHA, "termos": True, **extra}


def _criar(caixa, email: str, celular: str) -> tuple[TestClient, str]:
    """A whole sign-up through the codes; returns the psychologist's browser and the consultório's address."""
    c = TestClient(main.app)
    r = c.post("/api/auth/cadastro/iniciar", json=_form(email, celular)).json()
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": _ultimo(caixa, "email"),
                                                        "codigo_celular": _ultimo(caixa, "sms")}).status_code == 200
    r = c.post("/api/auth/criar-consultorio", json={**_form(email, celular), "cadastro": r["cadastro"], "abordagens": ["tcc"]})
    assert r.status_code == 200, r.text
    return c, r.json()["slug"]


def test_cadastro_pede_os_dois_codigos(caixa):
    c = TestClient(main.app)
    assert c.post("/api/auth/cadastro/iniciar", json=_form("plano@exemplo.com.br", "1198765")).status_code == 422
    r = c.post("/api/auth/cadastro/iniciar", json=_form("plano@exemplo.com.br", "+55 (11) 98765-4321"))
    assert r.status_code == 200
    r = r.json()
    assert r["dois_fatores"] and r["email"] == "p***@exemplo.com.br" and r["celular"] == "(11) *****-4321"
    assert "codigos" not in r  # the codes show on the screen only on a test server
    assert [(k, d) for k, d, _ in caixa] == [("email", "plano@exemplo.com.br"), ("sms", "11987654321")]
    cod_email, cod_cel = _ultimo(caixa, "email"), _ultimo(caixa, "sms")
    # only the codes are stored, as hashes
    assert not central._q("SELECT 1 FROM codigos WHERE codigo IN (?, ?)", cod_email, cod_cel)

    corpo = {**_form("plano@exemplo.com.br", "11987654321"), "cadastro": r["cadastro"], "abordagens": ["tcc"]}
    assert c.post("/api/auth/criar-consultorio", json=corpo).status_code == 403            # nothing confirmed yet
    assert c.post("/api/auth/criar-consultorio", json={**corpo, "cadastro": None}).status_code == 403

    errado = "000000" if cod_cel != "000000" else "111111"
    x = c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": cod_email, "codigo_celular": errado})
    assert x.status_code == 422 and "celular não confere" in x.json()["detail"] and "e-mail" not in x.json()["detail"]
    assert c.post("/api/auth/criar-consultorio", json=corpo).status_code == 403            # the e-mail only: not enough
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": "", "codigo_celular": cod_cel}).status_code == 200

    # the confirmed sign-up is for that e-mail and that phone
    assert c.post("/api/auth/criar-consultorio", json={**corpo, "celular": "11987654329"}).status_code == 403
    assert c.post("/api/auth/criar-consultorio", json={**corpo, "email": "outra@exemplo.com.br"}).status_code == 403
    r = c.post("/api/auth/criar-consultorio", json=corpo)
    assert r.status_code == 200
    slug = r.json()["slug"]
    assert tuple(central._q("SELECT email, slug FROM celulares WHERE celular = '11987654321'")[0]) == ("plano@exemplo.com.br", slug)
    assert c.get("/api/profile").json()["telefone"] == "11987654321"
    a = c.get("/api/auth/estado").json()["assinatura"]
    assert a["status"] == "gratis" and a["dias"] == 30 and a["preco"] == 49.90 and a["nome"] == "Plano Básico"


def test_celular_de_outro_mes_gratis_e_email_usado_sao_recusados(caixa):
    _criar(caixa, "plano-cel@exemplo.com.br", "11987654322")
    c = TestClient(main.app)
    r = c.post("/api/auth/cadastro/iniciar", json=_form("plano-cel2@exemplo.com.br", "(11) 98765-4322"))
    assert r.status_code == 409 and "celular" in r.json()["detail"]
    assert c.post("/api/auth/cadastro/iniciar", json=_form("PLANO-CEL@exemplo.com.br", "11987654323")).status_code == 409
    assert len(caixa) == 2  # no code went out for the refused ones


def test_codigo_errado_conta_e_trava_depois_de_cinco(caixa, monkeypatch):
    c = TestClient(main.app)
    r = c.post("/api/auth/cadastro/iniciar", json=_form("plano-trava@exemplo.com.br", "11987654324")).json()
    cod_email, cod_cel = _ultimo(caixa, "email"), _ultimo(caixa, "sms")
    errado = "000000" if cod_email != "000000" else "111111"
    for i in range(5):
        x = c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": errado, "codigo_celular": cod_cel})
        assert x.status_code == 422
    assert "tentativas acabaram" in x.json()["detail"]
    x = c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": cod_email, "codigo_celular": cod_cel})
    assert x.status_code == 422 and "Muitas tentativas" in x.json()["detail"]   # even the right one, now
    assert central._q("SELECT tentativas FROM codigos WHERE ref = ? AND canal = 'email'", plano._h(r["cadastro"]))[0][0] == 5

    # new codes: not before a minute, then only for what is still unconfirmed (the phone already was)
    assert c.post("/api/auth/cadastro/reenviar", json={"cadastro": r["cadastro"]}).status_code == 429
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:02")
    n = len(caixa)
    novo = c.post("/api/auth/cadastro/reenviar", json={"cadastro": r["cadastro"]}).json()
    assert novo["enviado"] == {"email": True, "sms": None} and [k for k, _, _ in caixa[n:]] == ["email"]
    if cod_email != _ultimo(caixa, "email"):  # the old code stopped working
        assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": cod_email}).status_code == 422
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": _ultimo(caixa, "email")}).status_code == 200


def test_codigo_vencido(caixa, monkeypatch):
    c = TestClient(main.app)
    r = c.post("/api/auth/cadastro/iniciar", json=_form("plano-vence@exemplo.com.br", "11987654325")).json()
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:16")  # 16 minutes later
    x = c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": _ultimo(caixa, "email"),
                                                     "codigo_celular": _ultimo(caixa, "sms")})
    assert x.status_code == 422 and "venceu" in x.json()["detail"]
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": "inventado"}).status_code == 410


def test_codigos_na_tela_so_no_servidor_de_teste(caixa, monkeypatch):
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")
    r = TestClient(main.app).post("/api/auth/cadastro/iniciar", json=_form("plano-tela@exemplo.com.br", "11987654326")).json()
    assert r["codigos"] == {"email": _ultimo(caixa, "email"), "celular": _ultimo(caixa, "sms")}


def test_sem_dois_fatores_o_cadastro_e_como_antes(caixa, monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "0")
    c = TestClient(main.app)
    assert c.post("/api/auth/cadastro/iniciar", json=_form("plano-dev@exemplo.com.br", "11987654327")).json() == {"dois_fatores": False}
    r = c.post("/api/auth/criar-consultorio", json={**_form("plano-dev@exemplo.com.br", "11987654327"), "abordagens": ["tcc"]})
    assert r.status_code == 200 and not caixa
    assert c.get("/api/profile").json()["telefone"] == "11987654327"
    assert not plano.celular_usado("11987654327")  # never confirmed: it doesn't use up a free month
    assert c.post("/api/auth/sair").status_code == 200
    assert c.post("/api/auth/entrar", json={"email": "plano-dev@exemplo.com.br", "senha": SENHA}).json()["papel"] == "psi"


def test_entrar_pede_codigo_num_aparelho_novo(caixa):
    _criar(caixa, "plano-entra@exemplo.com.br", "11987654328")
    c = TestClient(main.app)
    n = len(caixa)
    r = c.post("/api/auth/entrar", json={"email": "plano-entra@exemplo.com.br", "senha": SENHA}).json()
    assert r["segundo_fator"] and r["email"] == "p***@exemplo.com.br" and r["celular"] == "(11) *****-4328" and "codigo" not in r
    assert c.get("/api/me").status_code == 401            # the password alone doesn't open it
    enviados = caixa[n:]
    assert [(k, d) for k, d, _ in enviados] == [("email", "plano-entra@exemplo.com.br"), ("sms", "11987654328")]
    assert enviados[0][2] == enviados[1][2]               # one code, to both
    codigo = enviados[0][2]
    errado = "000000" if codigo != "000000" else "111111"
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": errado}).status_code == 422
    assert c.post("/api/auth/entrar/codigo", json={"login": "outro", "codigo": codigo}).status_code == 410
    x = c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": codigo, "confiar": True})
    assert x.status_code == 200 and x.json()["papel"] == "psi"
    assert c.get("/api/me").json()["user"]["email"] == "plano-entra@exemplo.com.br"
    assert c.cookies.get(plano.COOKIE_APARELHO)
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": codigo}).status_code == 410  # used once
    assert tuple(central._q("SELECT papel, ok FROM acessos WHERE email = 'plano-entra@exemplo.com.br' ORDER BY id DESC LIMIT 1")[0]) == ("psi", 1)

    # the trusted device comes in with the password only
    c.post("/api/auth/sair")
    n = len(caixa)
    assert c.post("/api/auth/entrar", json={"email": "plano-entra@exemplo.com.br", "senha": SENHA}).json() == {"ok": True, "papel": "psi", "slug": x.json()["slug"]}
    assert len(caixa) == n

    # another browser, without "confiar": the code every time
    outro = TestClient(main.app)
    r = outro.post("/api/auth/entrar", json={"email": "plano-entra@exemplo.com.br", "senha": SENHA}).json()
    assert outro.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": _ultimo(caixa, "email")}).status_code == 200
    assert not outro.cookies.get(plano.COOKIE_APARELHO)
    outro.post("/api/auth/sair")
    assert outro.post("/api/auth/entrar", json={"email": "plano-entra@exemplo.com.br", "senha": SENHA}).json()["segundo_fator"]
    assert outro.post("/api/auth/entrar", json={"email": "plano-entra@exemplo.com.br", "senha": "errada-123"}).status_code == 401


def test_reenviar_o_codigo_de_entrar(caixa, monkeypatch):
    _criar(caixa, "plano-reenvia@exemplo.com.br", "11987654320")
    c = TestClient(main.app)
    r = c.post("/api/auth/entrar", json={"email": "plano-reenvia@exemplo.com.br", "senha": SENHA}).json()
    velho = _ultimo(caixa, "email")
    assert c.post("/api/auth/entrar/reenviar", json={"login": r["login"]}).status_code == 429
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:02")
    assert c.post("/api/auth/entrar/reenviar", json={"login": r["login"]}).json()["enviado"] == {"email": True, "sms": True}
    novo = _ultimo(caixa, "email")
    if novo != velho:
        assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": velho}).status_code == 422
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": novo}).status_code == 200


def test_plano_vencido_bloqueia_o_psicologo_e_nao_o_paciente(caixa, monkeypatch):
    psi, slug = _criar(caixa, "plano-vencido@exemplo.com.br", "11912345678")
    pid = psi.post("/api/patients", json={"nome": "Carla Mendes", "telefone": "11987654321"}).json()["id"]
    token = psi.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    conta = {"email": "carla@exemplo.com.br", "senha": "carla-1234"}
    assert pac.post(f"/api/c/{slug}/convites/{token}", json=conta).json()["confirmar"]  # the e-mail first: a code goes to it
    assert caixa[-1][:2] == ("email", "carla@exemplo.com.br")
    assert pac.post(f"/api/c/{slug}/convites/{token}", json={**conta, "codigo": caixa[-1][2]}).status_code == 200
    pac.post("/api/auth/sair")
    n = len(caixa)
    assert pac.post("/api/auth/entrar", json={"email": "carla@exemplo.com.br", "senha": "carla-1234"}).json()["papel"] == "pac"
    assert len(caixa) == n                                  # patients enter without a code
    assert pac.get("/api/plano").status_code == 403         # the plan is the psychologist's

    p = psi.get("/api/plano").json()
    assert p["status"] == "gratis" and p["pagamentos"] == [] and p["pix"] is None and p["meses"] == [1, 3, 6, 12]

    central._w("UPDATE assinaturas SET gratis_ate = ? WHERE slug = ?", "2026-10-01T00:00", slug)  # the free month is over
    r = psi.get("/api/overview")
    assert r.status_code == 402 and r.json()["plano"] == "bloqueado"
    assert psi.get("/api/patients").status_code == 402
    assert psi.get("/api/me").status_code == 200
    assert psi.get("/api/auth/estado").json()["assinatura"]["status"] == "bloqueado"
    monkeypatch.setenv("NAVID_PIX_CHAVE", "pix@navid.com.br")
    monkeypatch.setenv("NAVID_SUPORTE_WHATSAPP", "+55 11 98765-4321")
    p = psi.get("/api/plano").json()
    assert p["status"] == "bloqueado" and p["pix"]["chave"] == "pix@navid.com.br" and p["suporte"] == "5511987654321"
    # the patient keeps coming in
    assert pac.get(f"/api/patients/{pid}").status_code == 200

    assert psi.post("/api/plano/paguei", json={"meses": 2}).status_code == 422
    p = psi.post("/api/plano/paguei", json={"meses": 3}).json()
    assert p["pagamento_informado"] and p["pagamentos"][0]["status"] == "informado" and p["pagamentos"][0]["valor"] == 149.70
    assert psi.post("/api/plano/paguei", json={"meses": 1}).status_code == 409  # one notice at a time
    assert psi.get("/api/overview").status_code == 402                           # still waiting for the team

    central.resolver_pagamento(p["pagamento_informado"]["id"], True, "murilo_breve@hotmail.com")
    assert psi.get("/api/overview").status_code == 200
    p = psi.get("/api/plano").json()
    assert p["status"] == "ativo" and p["ate"].startswith("2027-01-03") and p["pagamentos"][0]["status"] == "confirmado"
    assert p["pagamento_informado"] is None


def test_celular_do_cadastro_valida_o_numero():
    assert plano.celular("+55 (11) 98765-4321") == "11987654321"
    assert plano.celular("11 98765 4321") == "11987654321"
    assert plano.celular("1187654321") is None      # a landline
    assert plano.celular("20987654321") is None     # no such area code
    assert envio.mascara_email("rafael@exemplo.com.br") == "r***@exemplo.com.br"
    assert envio.mascara_celular("11987654321") == "(11) *****-4321"


def test_envio_por_smtp_e_twilio(monkeypatch):
    """With the server's settings, the e-mail goes by SMTP with STARTTLS and the SMS through Twilio's API."""
    import base64

    for k, v in {"NAVID_SMTP_HOST": "smtp.exemplo.com.br", "NAVID_SMTP_PORT": "587", "NAVID_SMTP_USER": "codigos@exemplo.com.br",
                 "NAVID_SMTP_PASS": "x", "NAVID_SMTP_FROM": "Navid <codigos@exemplo.com.br>", "NAVID_TWILIO_SID": "AC123",
                 "NAVID_TWILIO_TOKEN": "tk", "NAVID_TWILIO_FROM": "+15550001111"}.items():
        monkeypatch.setenv(k, v)
    assert envio.status() == {"email": True, "sms": True}
    feito = {}

    class SMTP:
        def __init__(self, host, porta, timeout):
            feito["smtp"] = (host, porta)
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def starttls(self, context):
            feito["tls"] = True
        def login(self, u, s):
            feito["login"] = u
        def send_message(self, msg):
            feito["msg"] = (msg["To"], msg["Subject"], msg.get_content())

    class Resposta:
        status = 201
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False

    def urlopen(req, timeout):
        feito["twilio"] = (req.full_url, req.get_header("Authorization"), dict(x.split("=", 1) for x in req.data.decode().split("&")))
        return Resposta()

    monkeypatch.setattr(envio.smtplib, "SMTP", SMTP)
    monkeypatch.setattr(envio.urllib.request, "urlopen", urlopen)
    assert EMAIL_REAL("helena@exemplo.com.br", "123456 é o seu código do Navid", "O seu código é 123456.")
    assert feito["smtp"] == ("smtp.exemplo.com.br", 587) and feito["tls"] and feito["login"] == "codigos@exemplo.com.br"
    assert feito["msg"][:2] == ("helena@exemplo.com.br", "123456 é o seu código do Navid") and "123456" in feito["msg"][2]
    assert SMS_REAL("11987654321", "Navid: 654321")
    url, autorizacao, campos = feito["twilio"]
    assert url.endswith("/Accounts/AC123/Messages.json") and autorizacao == "Basic " + base64.b64encode(b"AC123:tk").decode()
    assert campos["To"] == "%2B5511987654321" and campos["From"] == "%2B15550001111"

    def falha(req, timeout):
        raise OSError("sem rede")
    monkeypatch.setattr(envio.urllib.request, "urlopen", falha)
    assert SMS_REAL("11987654321", "Navid: 654321") is False  # a failure answers False, never an error

