"""The authenticator app as the psychologist's second step, the built-in admin's code by e-mail, and a sign-up
without SMS (NAVID_SMS=0), end to end through the API."""
import re

import pytest
from fastapi.testclient import TestClient

from app import auth, autenticador, central, db, envio, main, plano

SENHA = "senha-do-app-1"


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:
        yield c


@pytest.fixture(autouse=True)
def relogio(monkeypatch, app_):
    """The authenticator's clock, moved by hand: each test starts on a step of its own."""
    agora = {"t": 1_800_000_000.0}
    monkeypatch.setattr(autenticador, "_agora", lambda: agora["t"])
    auth._tentativas.clear()
    return agora


@pytest.fixture
def caixa(monkeypatch):
    enviados: list[tuple[str, str, str]] = []
    monkeypatch.setattr(envio, "email", lambda d, a, t, html=None: enviados.append(("email", d, re.search(r"\d{6}", t).group(0))) or True)
    monkeypatch.setattr(envio, "sms", lambda d, t: enviados.append(("sms", d, re.search(r"\d{6}", t).group(0))) or True)
    return enviados


def _psi(email: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Lia Campos", "email": email, "senha": SENHA, "abordagens": ["tcc"]})
    assert r.status_code == 200, r.text
    return c, r.json()["slug"]


def _ligar(c: TestClient, relogio) -> tuple[str, list[str]]:
    r = c.post("/api/conta/2fa/iniciar", json={"senha": SENHA})
    assert r.status_code == 200, r.text
    segredo = r.json()["segredo"]
    x = c.post("/api/conta/2fa/ativar", json={"codigo": autenticador.codigo(segredo)})
    assert x.status_code == 200, x.text
    relogio["t"] += autenticador.PASSO  # the code just used doesn't open a login: the next one does
    return segredo, x.json()["codigos"]


def test_totp_segue_a_rfc_6238():
    segredo = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # "12345678901234567890", the RFC's test key
    assert autenticador.codigo(segredo, 59) == "287082"
    assert autenticador.codigo(segredo, 1111111109) == "081804"
    assert autenticador.codigo(segredo, 2000000000) == "279037"
    u = autenticador.uri(autenticador.novo_segredo(), "lia@exemplo.com.br")
    assert u.startswith("otpauth://totp/Navid%3Alia%40exemplo.com.br?") and "issuer=Navid" in u and "period=30" in u


def test_ligar_o_app_pede_a_senha_e_o_primeiro_codigo(relogio):
    c, slug = _psi("app-liga@exemplo.com.br")
    outro = TestClient(main.app)  # the same account open on another computer
    assert outro.post("/api/auth/entrar", json={"email": "app-liga@exemplo.com.br", "senha": SENHA}).json()["ok"]
    assert c.get("/api/conta/2fa").json()["ativo"] is False
    assert c.post("/api/conta/2fa/iniciar", json={"senha": "errada-123"}).status_code == 403
    r = c.post("/api/conta/2fa/iniciar", json={"senha": SENHA}).json()
    assert r["uri"].startswith("otpauth://totp/") and len(r["segredo"]) == 32
    assert c.post("/api/conta/2fa/ativar", json={"codigo": "000000" if autenticador.codigo(r["segredo"]) != "000000" else "111111"}).status_code == 422
    x = c.post("/api/conta/2fa/ativar", json={"codigo": autenticador.codigo(r["segredo"])}).json()
    assert x["ativo"] and x["recuperacao"] == 10 and len(x["codigos"]) == 10 and all(re.fullmatch(r"[a-z2-9]{4}-[a-z2-9]{4}", k) for k in x["codigos"])
    assert c.get("/api/me").status_code == 200        # this browser stays in
    assert outro.get("/api/me").status_code == 401    # the other one enters again, now with the app
    with db.usar(central.caminho(slug)):
        u = db.row("SELECT totp_segredo, totp_recuperacao FROM users WHERE email = 'app-liga@exemplo.com.br'")
    assert r["segredo"] not in u["totp_segredo"] and x["codigos"][0] not in u["totp_recuperacao"]  # encrypted, and hashes only


def test_entrar_com_o_app_sem_mandar_nada(relogio, caixa, monkeypatch):
    c, slug = _psi("app-entra@exemplo.com.br")
    segredo, rec = _ligar(c, relogio)
    monkeypatch.setenv("NAVID_2FA", "1")  # the e-mail codes on: the app still takes their place
    c.post("/api/auth/sair")
    r = c.post("/api/auth/entrar", json={"email": "app-entra@exemplo.com.br", "senha": SENHA}).json()
    assert r["segundo_fator"] and r["metodo"] == "app" and caixa == []  # no e-mail, no SMS
    assert c.get("/api/me").status_code == 401
    assert c.post("/api/auth/entrar/reenviar", json={"login": r["login"]}).status_code == 409
    usado = autenticador.codigo(segredo, relogio["t"] - autenticador.PASSO * 2)  # two steps ago: outside the window
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": usado}).status_code == 422
    x = c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": autenticador.codigo(segredo), "confiar": True})
    assert x.status_code == 200 and x.json() == {"ok": True, "papel": "psi", "slug": slug}
    assert c.get("/api/me").json()["user"]["email"] == "app-entra@exemplo.com.br"

    # the same code again, in another browser: refused (each step opens one login)
    outro = TestClient(main.app)
    r2 = outro.post("/api/auth/entrar", json={"email": "app-entra@exemplo.com.br", "senha": SENHA}).json()
    assert outro.post("/api/auth/entrar/codigo", json={"login": r2["login"], "codigo": autenticador.codigo(segredo)}).status_code == 422
    # a recovery code works once
    assert outro.post("/api/auth/entrar/codigo", json={"login": r2["login"], "codigo": rec[0].upper()}).status_code == 200
    terceiro = TestClient(main.app)
    r3 = terceiro.post("/api/auth/entrar", json={"email": "app-entra@exemplo.com.br", "senha": SENHA}).json()
    de_novo = terceiro.post("/api/auth/entrar/codigo", json={"login": r3["login"], "codigo": rec[0]})
    assert de_novo.status_code == 422 and "já foi usado" in de_novo.json()["detail"]  # not "não confere": it was right once
    errado = terceiro.post("/api/auth/entrar/codigo", json={"login": r3["login"], "codigo": "abcd-efgh"})
    assert errado.status_code == 422 and "não confere" in errado.json()["detail"]
    assert c.get("/api/conta/2fa").json()["recuperacao"] == 9
    # turning the app off asks for a code too: a used recovery code says so there as well
    x = c.post("/api/conta/2fa/desativar", json={"senha": SENHA, "codigo": rec[0]})
    assert x.status_code == 422 and "já foi usado" in x.json()["detail"]

    # the trusted device comes in with the password alone
    c.post("/api/auth/sair")
    assert c.post("/api/auth/entrar", json={"email": "app-entra@exemplo.com.br", "senha": SENHA}).json()["ok"]


def test_cinco_codigos_errados_e_o_pedido_acaba(relogio):
    c, _ = _psi("app-erra@exemplo.com.br")
    segredo, _ = _ligar(c, relogio)
    c.post("/api/auth/sair")
    r = c.post("/api/auth/entrar", json={"email": "app-erra@exemplo.com.br", "senha": SENHA}).json()
    errado = "000000" if autenticador.codigo(segredo) != "000000" else "111111"
    for _ in range(plano.MAX_TENTATIVAS):
        assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": errado}).status_code == 422
    x = c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": autenticador.codigo(segredo)})
    assert x.status_code == 422 and "tentativas" in x.json()["detail"]


def _motivos(email: str) -> list[str]:
    return [r[0] for r in central._q("SELECT motivo FROM acessos WHERE email = ? AND ok = 0 ORDER BY id", email)]


def test_acessos_guardam_codigo_errado_e_bloqueio(relogio):
    email = "app-acessos@exemplo.com.br"
    c, _ = _psi(email)
    segredo, _ = _ligar(c, relogio)
    c.post("/api/auth/sair")
    assert c.post("/api/auth/entrar", json={"email": email, "senha": "senha-errada-1"}).status_code == 401
    r = c.post("/api/auth/entrar", json={"email": email, "senha": SENHA}).json()
    errado = "000000" if autenticador.codigo(segredo) != "000000" else "111111"
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": errado}).status_code == 422
    # the right password and a wrong code: the admin's "Só quem não entrou" shows it, with whose account it is
    assert _motivos(email) == ["senha", "codigo"]
    assert central._q("SELECT papel FROM acessos WHERE email = ? AND motivo = 'codigo'", email)[0][0] == "psi"
    # stopped by the limit before the password is even checked: logged as blocked
    auth._tentativas.clear()
    codigos = [c.post("/api/auth/entrar", json={"email": email, "senha": "senha-errada-1"}).status_code for _ in range(auth.POR_CHAVE + 1)]
    assert codigos[-1] == 429 and _motivos(email)[-1] == "bloqueado"
    auth._tentativas.clear()


def test_desligar_pede_senha_e_codigo_e_o_paciente_nao_alcanca(relogio):
    c, slug = _psi("app-desliga@exemplo.com.br")
    segredo, _ = _ligar(c, relogio)
    assert c.post("/api/conta/2fa/recuperacao", json={"senha": "errada-123"}).status_code == 403
    novos = c.post("/api/conta/2fa/recuperacao", json={"senha": SENHA}).json()["codigos"]
    assert len(novos) == 10
    assert c.post("/api/conta/2fa/desativar", json={"senha": SENHA, "codigo": "123"}).status_code == 422
    assert c.post("/api/conta/2fa/desativar", json={"senha": SENHA, "codigo": autenticador.codigo(segredo)}).json()["ativo"] is False
    c.post("/api/auth/sair")
    assert c.post("/api/auth/entrar", json={"email": "app-desliga@exemplo.com.br", "senha": SENHA}).json()["ok"]  # NAVID_2FA=0 here

    # a patient's session never reaches it
    pid = c.post("/api/patients", json={"nome": "Caio Paciente", "telefone": "11988887777", "demanda": "Ansiedade"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "caio-app@exemplo.com.br", "senha": SENHA}).status_code == 200
    assert pac.get("/api/conta/2fa").status_code == 403
    assert pac.post("/api/conta/2fa/iniciar", json={"senha": SENHA}).status_code == 403


def test_admin_embutido_recebe_codigo_por_email_antes_da_area(caixa, monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "1")
    adm = TestClient(main.app)
    r = adm.post("/api/auth/entrar", json={"email": central.ADMIN_EMAIL, "senha": "admin-de-teste-1"}).json()
    assert r["segundo_fator"] and r["metodo"] == "email" and r["celular"] is None
    assert not adm.cookies.get(auth.COOKIE_ADMIN) and adm.get("/api/admin/resumo").status_code == 401  # the password alone opens nothing
    assert [(k, d) for k, d, _ in caixa] == [("email", central.ADMIN_EMAIL)]
    x = adm.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": caixa[-1][2]})
    assert x.status_code == 200 and x.json() == {"ok": True, "papel": "admin", "slug": None}
    assert adm.get("/api/admin/resumo").status_code == 200
    assert adm.get("/api/auth/estado").json()["user"] is None  # the admin area only: no consultório opened


def test_cadastro_sem_sms_confirma_so_o_email(caixa, monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("NAVID_SMS", "0")
    c = TestClient(main.app)
    form = {"nome": "Bia Teles", "email": "sem-sms@exemplo.com.br", "celular": "11987650001", "senha": SENHA, "termos": True}
    r = c.post("/api/auth/cadastro/iniciar", json=form).json()
    assert r["dois_fatores"] and r["sms"] is False and r["celular"] is None and r["enviado"] == {"email": True, "sms": None}
    assert [k for k, _, _ in caixa] == ["email"]
    assert c.post("/api/auth/criar-consultorio", json={**form, "cadastro": r["cadastro"]}).status_code == 403  # not confirmed yet
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": caixa[-1][2]}).status_code == 200
    x = c.post("/api/auth/criar-consultorio", json={**form, "cadastro": r["cadastro"], "abordagens": ["tcc"]})
    assert x.status_code == 200, x.text
    assert not plano.celular_usado("11987650001")  # an unconfirmed phone doesn't take anyone's free month
    # the login code goes by e-mail only
    c.post("/api/auth/sair")
    n = len(caixa)
    assert c.post("/api/auth/entrar", json={"email": "sem-sms@exemplo.com.br", "senha": SENHA}).json()["celular"] is None
    assert [k for k, _, _ in caixa[n:]] == ["email"]


def test_codigo_nunca_vai_para_o_log_no_fly(monkeypatch, capsys):
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    monkeypatch.setenv("FLY_APP_NAME", "navid-teste")
    envio._log("e-mail", "r***@exemplo.com.br", "O seu código é 123456.")
    assert "123456" not in capsys.readouterr().out
    monkeypatch.delenv("FLY_APP_NAME")
    envio._log("e-mail", "r***@exemplo.com.br", "O seu código é 123456.")
    assert "123456" in capsys.readouterr().out  # on one's own computer the code is read there
