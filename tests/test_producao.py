"""What the server does once it is on the internet: the browser's guards on every answer, one address for the whole
site, and the night's encrypted copy outside Fly."""
import base64
import sqlite3
import tarfile

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import asaas, auth, backup, central, main, nfse

CIFRA = base64.urlsafe_b64encode(bytes(range(32))).decode()


@pytest.fixture(scope="module")
def app_():
    with TestClient(main.app) as c:
        yield c


def test_cabecalhos_de_seguranca(app_):
    r = app_.get("/api/health")
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "SAMEORIGIN"
    assert r.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "camera=(self)" in r.headers["permissions-policy"] and "geolocation=()" in r.headers["permissions-policy"]
    assert "strict-transport-security" not in r.headers  # plain http (one's own computer): no HSTS
    r = app_.get("/api/health", headers={"x-forwarded-proto": "https"})
    assert r.headers["strict-transport-security"].startswith("max-age=31536000")
    assert app_.get("/api/overview").headers["x-frame-options"] == "SAMEORIGIN"  # the gate's 401 too
    pagina = app_.get("/entrar")
    if pagina.headers.get("content-type", "").startswith("text/html"):
        csp = pagina.headers["content-security-policy"]
        assert "script-src 'self'" in csp and "frame-ancestors 'self'" in csp and "wss://testserver" in csp


def test_endereco_principal(app_, monkeypatch):
    monkeypatch.setenv("NAVID_HOST_PRINCIPAL", "www.navid.com.br")
    r = app_.get("/c/helena?x=1", headers={"host": "navid.com.br"}, follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "https://www.navid.com.br/c/helena?x=1"
    r = app_.get("/entrar", headers={"host": "navid-olattw.fly.dev"}, follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "https://www.navid.com.br/entrar"
    assert app_.get("/api/health", headers={"host": "navid-olattw.fly.dev"}).status_code == 200  # Fly's health check
    assert app_.post("/api/auth/sair", headers={"host": "navid.com.br"}, json={}).status_code == 200  # writes aren't redirected
    assert app_.get("/api/health", headers={"host": "helena.navid.com.br"}, follow_redirects=False).status_code == 200  # a consultório's subdomain


def test_copia_cifrada_abre_e_denuncia_mexida(tmp_path):
    claro = tmp_path / "claro.bin"
    claro.write_bytes(b"prontuario " * 300_000)  # a few pieces of 1 MB
    cif, volta = tmp_path / "c.navid", tmp_path / "volta.bin"
    chave = bytes(range(32))
    backup.cifrar(claro, cif, chave)
    assert b"prontuario" not in cif.read_bytes()
    backup.decifrar(cif, volta, chave)
    assert volta.read_bytes() == claro.read_bytes()
    with pytest.raises(Exception):
        backup.decifrar(cif, volta, bytes(32))  # another key
    dados = bytearray(cif.read_bytes())
    dados[100] ^= 1
    (tmp_path / "mexida.navid").write_bytes(bytes(dados))
    with pytest.raises(Exception):
        backup.decifrar(tmp_path / "mexida.navid", volta, chave)
    corte = cif.read_bytes()
    (tmp_path / "cortada.navid").write_bytes(corte[: len(corte) // 2])  # the end cut off
    with pytest.raises(Exception):
        backup.decifrar(tmp_path / "cortada.navid", volta, chave)
    vazio = tmp_path / "vazio.bin"
    vazio.write_bytes(b"")
    backup.cifrar(vazio, cif, chave)
    backup.decifrar(cif, volta, chave)
    assert volta.read_bytes() == b""


def test_copia_da_noite_vai_ao_bucket_uma_vez(app_, monkeypatch, tmp_path):
    criado = app_.post("/api/auth/criar-consultorio", json={"nome": "Copia Teste", "email": "copia@exemplo.com.br", "senha": "senha-forte-1"})
    assert criado.status_code == 200
    monkeypatch.setenv("NAVID_BACKUP_URL", "https://conta.r2.cloudflarestorage.com/navid-copias")
    monkeypatch.setenv("NAVID_BACKUP_CHAVE_ID", "id-de-teste")
    monkeypatch.setenv("NAVID_BACKUP_SEGREDO", "segredo-de-teste")
    monkeypatch.setenv("NAVID_BACKUP_CIFRA", CIFRA)
    monkeypatch.setenv("DIVA_NOW", "2026-11-01T03:10")
    central._w("DELETE FROM backups")
    enviados = []

    class Resposta:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def falso(req, timeout=None):
        enviados.append((req.full_url, dict(req.header_items()), req.data.read()))
        return Resposta()
    monkeypatch.setattr(backup.urllib.request, "urlopen", falso)
    backup.talvez()
    assert [u for u, _, _ in enviados] == ["https://conta.r2.cloudflarestorage.com/navid-copias/diario/2026-11-01.navid",
                                           "https://conta.r2.cloudflarestorage.com/navid-copias/mensal/2026-11.navid"]
    _, cab, corpo = enviados[0]
    assert cab["Authorization"].startswith("AWS4-HMAC-SHA256 Credential=id-de-teste/") and "/auto/s3/aws4_request" in cab["Authorization"]
    assert "segredo-de-teste" not in str(cab)
    # what went is the encrypted tar of the index and every consultório, nothing in the clear
    assert b"copia@exemplo.com.br" not in corpo and b"SQLite format" not in corpo
    (tmp_path / "c.navid").write_bytes(corpo)
    backup.decifrar(tmp_path / "c.navid", tmp_path / "c.tar.gz", base64.urlsafe_b64decode(CIFRA))
    with tarfile.open(tmp_path / "c.tar.gz") as t:
        nomes = t.getnames()
        assert "navid.db" in nomes and f"consultorios/{criado.json()['slug']}.db" in nomes
        arq = tmp_path / "um.db"
        arq.write_bytes(t.extractfile(f"consultorios/{criado.json()['slug']}.db").read())
    assert sqlite3.connect(arq).execute("SELECT email FROM users").fetchone()[0] == "copia@exemplo.com.br"
    assert not any(n.endswith(".key") for n in nomes)  # never the master key
    backup.talvez()
    assert len(enviados) == 2  # once a day
    assert backup.ultima()["ok"] == 1


def test_copia_sem_chave_fora_do_disco_nao_sai(monkeypatch):
    monkeypatch.delenv("NAVID_BACKUP_CIFRA", raising=False)
    monkeypatch.delenv("NAVID_CHAVE_MESTRA", raising=False)
    with pytest.raises(RuntimeError):
        backup.fazer(["x.navid"])


def test_turn_da_cloudflare_por_pessoa(monkeypatch):
    from app import sala
    monkeypatch.delenv("NAVID_TURN_URL", raising=False)
    monkeypatch.setenv("NAVID_TURN_CLOUDFLARE_ID", "chave-turn")
    monkeypatch.setenv("NAVID_TURN_CLOUDFLARE_TOKEN", "token-turn")
    pedidos = []

    class Resposta:
        def __init__(self, corpo): self.corpo = corpo
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return self.corpo

    def falso(req, timeout=None):
        pedidos.append((req.full_url, req.headers.get("Authorization"), req.data))
        return Resposta(b'{"iceServers": [{"urls": ["stun:stun.cloudflare.com:3478"]}, {"urls": ["turn:turn.cloudflare.com:3478?transport=udp", '
                        b'"turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], "username": "u1", "credential": "c1"}]}')
    monkeypatch.setattr(sala.urllib.request, "urlopen", falso)
    ice = sala.ice_servers("helena-pac")
    assert pedidos[0][0].endswith("/v1/turn/keys/chave-turn/credentials/generate-ice-servers") and pedidos[0][1] == "Bearer token-turn"
    assert b'"ttl": 21600' in pedidos[0][2]
    turn = [s for s in ice if s.get("username")]
    assert turn == [{"urls": ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], "username": "u1", "credential": "c1"}]
    monkeypatch.setattr(sala.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError("fora do ar")))
    assert [s for s in sala.ice_servers("x") if s.get("username")] == []  # no TURN: the call still tries direct


def test_dados_no_brasil_desliga_o_que_sai_do_pais(app_, monkeypatch):
    from fastapi import HTTPException

    from app import ia
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-teste")
    assert ia.configurada("sessao") and ia.configurada("migracao")
    monkeypatch.setenv("NAVID_DADOS_NO_BRASIL", "1")
    assert not ia.configurada("sessao") and not ia.configurada("migracao") and not ia.configurada("migracao_extra")
    assert ia.configurada("site") and ia.configurada()  # the site and the articles carry only the psychologist's own material
    assert not ia.configurada("documento") and ia.configurada("documento", mascarado=True)  # a draft reads the record; a model does not
    with pytest.raises(HTTPException) as e:
        ia.gerar_json("x", "migracao", "", [], {})
    assert e.value.status_code == 503 and "Brasil" in e.value.detail
    # the browser's transcription sends the sound to Google or Microsoft: refused; the server's (in Brazil) is not
    c = TestClient(main.app)
    assert c.post("/api/auth/criar-consultorio", json={"nome": "Brasil Teste", "email": "brasil@exemplo.com.br", "senha": "senha-forte-1"}).status_code == 200
    r = c.put("/api/transcricao", json={"ativa": True, "aceito": True})
    assert r.status_code == 422 and "Brasil" in r.json()["detail"]
    assert c.get("/api/transcricao").json()["so_no_brasil"] is True
    cat = c.get("/api/documentos/tipos").json()
    assert cat["ia"] is True and cat["ia_prontuario"] is False and cat["so_brasil"] is True
    pid = c.post("/api/patients", json={"nome": "Paula Brasil", "telefone": "11987654321"}).json()["id"]
    r = c.post(f"/api/patients/{pid}/documentos/ia", json={"tipo": "relatorio", "campos": {"solicitante": "a paciente"}})
    assert r.status_code == 503 and "Brasil" in r.json()["detail"]


def test_no_brasil_a_ia_ainda_le_planilha_mascarada(monkeypatch):
    from app import ia
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-teste")
    monkeypatch.setenv("NAVID_DADOS_NO_BRASIL", "1")
    assert ia.configurada("migracao", mascarado=True) and not ia.configurada("migracao")
    chamadas = []
    monkeypatch.setattr(ia, "_gerar", lambda *a, **k: chamadas.append(a[1]) or {"ok": True})
    monkeypatch.setattr(ia.central, "conta_ia", lambda *a, **k: {"restantes": 1, "gratis": 1, "periodo": "sempre", "para": ""})
    monkeypatch.setattr(ia.central, "fixar_gratis_ia", lambda *a, **k: None)
    assert ia.gerar_json("x", "migracao", "", [], {}, mascarado=True) == {"ok": True}  # columns and masked rows only
    assert chamadas == ["migracao"]
    with pytest.raises(Exception):
        ia.gerar_json("x", "migracao_extra", "", [], {})  # a whole photo or PDF: not on this server


def test_escrita_so_com_json_de_verdade(app_):
    """A form or a fetch of another site can send text/plain without asking first, even with "application/json" further
    down the header: the gate looks at the media type itself."""
    app_ = TestClient(main.app)  # no login: the refusal comes before it
    for tipo in ("text/plain", "text/plain; application/json", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"):
        assert app_.post("/api/alerts/1/resolver", content=b"{}", headers={"content-type": tipo}).status_code == 415, tipo
    assert app_.post("/api/alerts/1/resolver", content=b"{}", headers={"content-type": "Application/JSON; charset=utf-8"}).status_code == 401


def test_login_tem_limite_por_endereco(app_):
    """A few passwords on every e-mail from one machine: the address has a limit of its own."""
    auth._tentativas.clear()
    try:
        for i in range(auth.POR_ENDERECO):
            assert app_.post("/api/auth/entrar", json={"email": f"tentativa{i}@exemplo.com.br", "senha": "errada-123"}).status_code == 401
        assert app_.post("/api/auth/entrar", json={"email": "mais-um@exemplo.com.br", "senha": "errada-123"}).status_code == 429
    finally:
        auth._tentativas.clear()


def test_sala_so_abre_pela_pagina_do_navid(app_):
    app_ = TestClient(main.app)  # no login: the Origin is checked before it
    with app_.websocket_connect("/api/sala/1/ws", headers={"origin": "https://outro-site.com.br"}) as ws, pytest.raises(WebSocketDisconnect) as e:
        ws.receive_json()
    assert e.value.code == 4403
    # Navid's own page: on to the login check
    with app_.websocket_connect("/api/sala/1/ws", headers={"origin": "http://testserver"}) as ws, pytest.raises(WebSocketDisconnect) as e:
        ws.receive_json()
    assert e.value.code == 4401


def test_avisos_de_fora_com_segredo_de_cada_consultorio(app_, monkeypatch):
    """The Focus hook of one consultório carries its own secret: neither the server's nor another consultório's opens it,
    and the addresses given to Focus and Asaas come from the configuration, never from a request's Host."""
    monkeypatch.setenv("NAVID_FOCUS_WEBHOOK_SEGREDO", "segredo-do-servidor")
    auth._tentativas.clear()

    def aviso(slug, segredo):
        return app_.post(f"/api/nfse/aviso/{slug}", json={}, headers={nfse.CABECALHO_AVISO: segredo})
    assert aviso("helena", "segredo-do-servidor").status_code == 401
    assert aviso("helena", nfse._segredo("outro")).status_code == 401
    assert aviso("helena", nfse._segredo("helena")).status_code == 200
    auth._tentativas.clear()
    monkeypatch.delenv("NAVID_HOST_PRINCIPAL", raising=False)
    assert nfse._origem() == "" and asaas._endereco_webhook(None, "helena") == ""
    monkeypatch.setenv("NAVID_HOST_PRINCIPAL", "www.navid.com.br")
    assert asaas._endereco_webhook(None, "helena") == "https://www.navid.com.br/api/asaas/webhook/helena"


def test_sair_da_sala_de_espera(monkeypatch):
    """The patient who leaves before the session starts stops showing as waiting, on both screens."""
    with TestClient(main.app) as psi:
        assert psi.post("/api/auth/criar-consultorio", json={"nome": "Ana Espera", "email": "ana.espera@exemplo.com.br", "senha": "senha-espera-1"}).status_code == 200
        slug = psi.get("/api/auth/estado").json()["user"]["slug"]
        pid = psi.post("/api/patients", json={"nome": "Rui Espera", "telefone": "11987650002"}).json()["id"]
        aid = psi.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T16:00"}).json()["ids"][0]
        tok = psi.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
        pac = TestClient(main.app)
        assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "rui.espera@exemplo.com.br", "senha": "senha-espera-1"}).status_code == 200
        assert pac.patch(f"/api/appointments/{aid}", json={"status": "sala_espera"}).json()["sala_espera_em"]
        assert pac.patch(f"/api/appointments/{aid}", json={"status": "saiu_espera"}).json()["sala_espera_em"] is None
        assert psi.get(f"/api/appointments/{aid}").json()["sala_espera_em"] is None


def test_sms_no_servidor_so_com_twilio(monkeypatch):
    from app import envio
    monkeypatch.delenv("NAVID_SMS", raising=False)
    monkeypatch.delenv("NAVID_TWILIO_SID", raising=False)
    monkeypatch.setenv("FLY_APP_NAME", "navid")
    assert envio.sms_ligado() is False  # the sign-up never promises an SMS that can't go out
    monkeypatch.setenv("NAVID_TWILIO_SID", "AC123")
    assert envio.sms_ligado() is True
