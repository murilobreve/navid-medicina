"""The way in: codes counted per purpose (nobody locks a psychologist out through "Esqueci a senha"), the same login
code when the person goes back and enters again, the Terms accepted at sign-up, an e-mail already in use refused early
and without saying whose it is, a patient at another clinic's door, and the login's tries."""
import json
import re

import pytest
from fastapi.testclient import TestClient

from app import auth, central, db, envio, main, plano

SENHA = "senha-da-entrada-1"


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:
        yield c


@pytest.fixture(autouse=True)
def caixa(monkeypatch, app_):
    """Codes on and caught here: [(canal, destino, código)]."""
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("NAVID_SMS", "0")
    monkeypatch.delenv("NAVID_CODIGOS_NA_TELA", raising=False)
    auth._tentativas.clear()
    enviados: list[tuple[str, str, str]] = []
    monkeypatch.setattr(envio, "email", lambda destino, assunto, texto, html=None: enviados.append(("email", destino, re.search(r"\b(\d{6})\b", texto).group(1))) or True)
    yield enviados
    auth._tentativas.clear()


def _psi(monkeypatch, email: str, nome: str = "Clara Entrada") -> tuple[TestClient, str]:
    with monkeypatch.context() as m:
        m.setenv("NAVID_2FA", "0")
        c = TestClient(main.app)
        assert c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA}).status_code == 200
        return c, c.get("/api/auth/estado").json()["user"]["slug"]


def _paciente(monkeypatch, psi: TestClient, slug: str, nome: str, email: str) -> int:
    pid = psi.post("/api/patients", json={"nome": nome, "telefone": "11987650044"}).json()["id"]
    tok = psi.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with monkeypatch.context() as m:
        m.setenv("NAVID_2FA", "0")
        assert TestClient(main.app).post(f"/api/c/{slug}/convites/{tok}", json={"email": email, "senha": SENHA}).json() == {"ok": True}
    return pid


def _codigos(destino: str, finalidade: str) -> int:
    return central._q("SELECT COUNT(*) FROM codigos WHERE destino = ? AND finalidade = ?", destino, finalidade)[0][0]


def test_esqueci_a_senha_nao_trava_a_entrada(monkeypatch, caixa):
    _psi(monkeypatch, "clara.cota@exemplo.com.br")
    anon = TestClient(main.app)
    for _ in range(plano.POR_DESTINO_DIA):
        assert anon.post("/api/auth/senha/pedir", json={"email": "clara.cota@exemplo.com.br"}).status_code == 200
    assert _codigos("clara.cota@exemplo.com.br", "senha") == plano.POR_DESTINO_DIA
    # the day's codes for a forgotten password are gone: the same answer as for an e-mail with no account, no code, no 429
    r = anon.post("/api/auth/senha/pedir", json={"email": "clara.cota@exemplo.com.br"})
    nada = anon.post("/api/auth/senha/pedir", json={"email": "ninguem.cota@exemplo.com.br"})
    assert r.status_code == nada.status_code == 200 and set(r.json()) == set(nada.json()) == {"ok", "pedido", "email", "minutos", "espera"}
    assert _codigos("clara.cota@exemplo.com.br", "senha") == plano.POR_DESTINO_DIA
    # and the psychologist still comes in from a new device with the right password
    n = len(caixa)
    r = TestClient(main.app).post("/api/auth/entrar", json={"email": "clara.cota@exemplo.com.br", "senha": SENHA})
    assert r.status_code == 200 and r.json()["segundo_fator"] and len(caixa) == n + 1


def test_codigos_de_entrada_tem_cota_propria_e_dizem_quanto_esperar(monkeypatch, caixa):
    _psi(monkeypatch, "clara.limite@exemplo.com.br")
    for _ in range(plano.POR_ENTRADA_DIA):
        auth._tentativas.clear()  # the ten-minute limits apart: only the day's count matters here
        assert TestClient(main.app).post("/api/auth/entrar", json={"email": "clara.limite@exemplo.com.br", "senha": SENHA}).json()["segundo_fator"]
    auth._tentativas.clear()
    r = TestClient(main.app).post("/api/auth/entrar", json={"email": "clara.limite@exemplo.com.br", "senha": SENHA})
    assert r.status_code == 429 and "Tente de novo em 24 horas" in r.json()["detail"] and "autenticador" in r.json()["detail"]
    assert "amanhã" not in r.json()["detail"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T12:50")  # the first code of the day leaves the count in ten minutes
    auth._tentativas.clear()
    r = TestClient(main.app).post("/api/auth/entrar", json={"email": "clara.limite@exemplo.com.br", "senha": SENHA})
    assert r.status_code == 429 and "Tente de novo em 10 minutos" in r.json()["detail"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T13:01")
    auth._tentativas.clear()
    assert TestClient(main.app).post("/api/auth/entrar", json={"email": "clara.limite@exemplo.com.br", "senha": SENHA}).json()["segundo_fator"]


def test_voltar_e_entrar_de_novo_usa_o_mesmo_codigo(monkeypatch, caixa):
    _psi(monkeypatch, "clara.volta@exemplo.com.br")
    c = TestClient(main.app)
    r = c.post("/api/auth/entrar", json={"email": "clara.volta@exemplo.com.br", "senha": SENHA}).json()
    codigo, n, feitos = caixa[-1][2], len(caixa), _codigos("clara.volta@exemplo.com.br", "entrar")
    # "Voltar", then "Entrar" again with the login this browser already has: the same code, nothing sent, nothing counted
    de_novo = c.post("/api/auth/entrar", json={"email": "clara.volta@exemplo.com.br", "senha": SENHA, "login": r["login"]}).json()
    assert de_novo["segundo_fator"] and de_novo["mesmo"] is True and de_novo["login"] == r["login"] and 0 < de_novo["espera"] <= 60
    assert len(caixa) == n and _codigos("clara.volta@exemplo.com.br", "entrar") == feitos
    # the password is still checked first
    assert c.post("/api/auth/entrar", json={"email": "clara.volta@exemplo.com.br", "senha": "errada-123", "login": r["login"]}).status_code == 401
    # someone else's login token gets nothing of it: a new code of their own
    _psi(monkeypatch, "clara.outra@exemplo.com.br")
    outro = c.post("/api/auth/entrar", json={"email": "clara.outra@exemplo.com.br", "senha": SENHA, "login": r["login"]}).json()
    assert outro["login"] != r["login"] and "mesmo" not in outro and caixa[-1][1] == "clara.outra@exemplo.com.br"
    assert c.post("/api/auth/entrar/codigo", json={"login": r["login"], "codigo": codigo}).json()["papel"] == "psi"
    # used: the next login starts a new one
    c.post("/api/auth/sair")
    assert "mesmo" not in c.post("/api/auth/entrar", json={"email": "clara.volta@exemplo.com.br", "senha": SENHA, "login": r["login"]}).json()


def test_email_de_paciente_e_recusado_no_primeiro_passo_sem_dizer_de_quem(monkeypatch, caixa):
    psi, slug = _psi(monkeypatch, "clara.cadastro@exemplo.com.br")
    _paciente(monkeypatch, psi, slug, "Nina Paciente", "nina.paciente@exemplo.com.br")
    central.conta("leo.equipe@exemplo.com.br", slug, "equipe")
    form = {"nome": "Nina", "celular": "11987650045", "senha": SENHA, "termos": True}
    for email in ("nina.paciente@exemplo.com.br", "leo.equipe@exemplo.com.br"):
        r = TestClient(main.app).post("/api/auth/cadastro/iniciar", json={**form, "email": email})
        assert r.status_code == 409 and r.json()["detail"] == auth.EMAIL_USADO
        assert "paciente" not in r.json()["detail"] and "equipe" not in r.json()["detail"]
    assert caixa == []  # no code went out
    # the last step without the codes no longer tells whose e-mail it is either
    r = TestClient(main.app).post("/api/auth/criar-consultorio", json={**form, "email": "nina.paciente@exemplo.com.br", "abordagens": ["tcc"]})
    assert r.status_code == 403
    monkeypatch.setenv("NAVID_2FA", "0")
    r = TestClient(main.app).post("/api/auth/criar-consultorio", json={**form, "email": "nina.paciente@exemplo.com.br"})
    assert r.status_code == 409 and r.json()["detail"] == auth.EMAIL_USADO


def test_termos_aceitos_no_cadastro_ficam_guardados(caixa):
    c = TestClient(main.app)
    form = {"nome": "Clara Termos", "email": "clara.termos@exemplo.com.br", "celular": "11987650046", "senha": SENHA}
    r = c.post("/api/auth/cadastro/iniciar", json=form)
    assert r.status_code == 422 and "Termos de Uso" in r.json()["detail"] and caixa == []
    r = c.post("/api/auth/cadastro/iniciar", json={**form, "termos": True}).json()
    assert c.post("/api/auth/cadastro/confirmar", json={"cadastro": r["cadastro"], "codigo_email": caixa[-1][2]}).status_code == 200
    corpo = {**form, "cadastro": r["cadastro"], "abordagens": ["tcc"]}
    assert c.post("/api/auth/criar-consultorio", json=corpo).status_code == 422
    r = c.post("/api/auth/criar-consultorio", json={**corpo, "termos": True})
    assert r.status_code == 200, r.text
    with auth._no_consultorio(r.json()["slug"]):
        aceite = json.loads(db.value("SELECT valor FROM meta WHERE chave = 'termos'"))
    assert aceite["versao"] == auth.TERMOS_VERSAO and aceite["aceito_em"].startswith("2026-10-05") and "ip" in aceite


def test_paciente_na_porta_de_outra_clinica_entra_na_sua(monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "0")
    _, slug_a = _psi(monkeypatch, "clara.porta-a@exemplo.com.br", "Clara Porta")
    psi_b, slug_b = _psi(monkeypatch, "clara.porta-b@exemplo.com.br", "Bruna Porta")
    _paciente(monkeypatch, psi_b, slug_b, "Ivo Porta", "ivo.porta@exemplo.com.br")
    pac = TestClient(main.app)
    r = pac.post("/api/auth/entrar", json={"email": "ivo.porta@exemplo.com.br", "senha": SENHA, "slug": slug_a})
    assert r.status_code == 200 and r.json() == {"ok": True, "papel": "pac", "slug": slug_b}
    assert pac.get("/api/auth/estado").json()["user"]["slug"] == slug_b
    assert TestClient(main.app).post("/api/auth/entrar", json={"email": "ivo.porta@exemplo.com.br", "senha": "errada-123", "slug": slug_a}).status_code == 401


def test_tentativas_avisam_antes_da_pausa_e_zeram_com_a_senha_certa(monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "0")
    _psi(monkeypatch, "clara.tenta@exemplo.com.br")
    c = TestClient(main.app)

    def errar():
        return c.post("/api/auth/entrar", json={"email": "clara.tenta@exemplo.com.br", "senha": "errada-123"})
    vistos = [errar().json()["detail"] for _ in range(9)]
    assert vistos[:6] == ["E-mail ou senha não conferem."] * 6
    assert "Restam 3 tentativas" in vistos[6] and "Restam 2 tentativas" in vistos[7] and "Resta 1 tentativa " in vistos[8]
    assert "Esqueci a senha" in vistos[8]
    # the right password: the typos before it stop counting
    assert c.post("/api/auth/entrar", json={"email": "clara.tenta@exemplo.com.br", "senha": SENHA}).json()["papel"] == "psi"
    assert errar().json()["detail"] == "E-mail ou senha não conferem."
    for _ in range(auth.POR_CHAVE - 1):
        r = errar()
    assert r.status_code == 401 and "fica parada por 10 minutos" in r.json()["detail"]
    r = errar()
    assert r.status_code == 429 and r.json()["detail"] == 'Muitas tentativas. Espere 10 minutos ou use "Esqueci a senha".'
    # the same words for an e-mail with no account: nothing tells them apart
    vistos = [c.post("/api/auth/entrar", json={"email": "ninguem.tenta@exemplo.com.br", "senha": "errada-123"}).json()["detail"] for _ in range(7)]
    assert "Restam 3 tentativas" in vistos[6]


def test_convite_diz_pix_so_quando_ha(monkeypatch):
    monkeypatch.setenv("NAVID_2FA", "0")
    psi, slug = _psi(monkeypatch, "clara.pix@exemplo.com.br")
    pid = psi.post("/api/patients", json={"nome": "Rui Pix", "telefone": "11987650047"}).json()["id"]
    tok = psi.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).get(f"/api/c/{slug}/convites/{tok}").json()["pix"] is False
    assert psi.put("/api/profile", json={"chave_pix": "clara.pix@exemplo.com.br"}).status_code == 200
    assert TestClient(main.app).get(f"/api/c/{slug}/convites/{tok}").json()["pix"] is True


def test_contato_e_preco_das_paginas_do_navid(monkeypatch):
    monkeypatch.delenv("NAVID_CONTATO_EMAIL", raising=False)
    monkeypatch.delenv("NAVID_SUPORTE_WHATSAPP", raising=False)
    anon = TestClient(main.app)
    assert anon.get("/api/auth/navid").json() == {"email": "", "whatsapp": "", "privacidade": None, "preco": 49.90, "termos": auth.TERMOS_VERSAO}
    monkeypatch.setenv("NAVID_CONTATO_EMAIL", "contato@navid.com.br")
    monkeypatch.setenv("NAVID_SUPORTE_WHATSAPP", "+55 (11) 98765-0000")
    monkeypatch.setenv("NAVID_COBRANCA", "0")
    assert anon.get("/api/auth/navid").json() == {"email": "contato@navid.com.br", "whatsapp": "5511987650000",
                                                  "privacidade": {"tipo": "email", "valor": "contato@navid.com.br"}, "preco": None,
                                                  "termos": auth.TERMOS_VERSAO}
