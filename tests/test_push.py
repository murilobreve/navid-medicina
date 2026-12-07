"""The phone's notices (app/push.py): the encryption checked against RFC 8291's own example, the VAPID token, devices
of the psychologist and of patients, the queue drained by the minute loop, a device that is gone, what notifies and
what the lock screen shows (never anything clinical), the waiting room at once, and the installable app's files.

No test touches the network: every POST to a push service goes to `rede` instead. The clients here never start the
app's lifespan, so the minute loop doesn't run under the tests and drain the queue on its own."""
import hashlib
import hmac
import itertools
import json
import os
import re
import time
from types import SimpleNamespace

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient

from app import admin, central, db, logic, main, push

SLUG: dict[str, str] = {}
CONTATO = "mailto:equipe@navid.com.br"
PRIVADA = push.b64(ec.generate_private_key(ec.SECP256R1()).private_numbers().private_value.to_bytes(32, "big"))
_n = itertools.count(1)


@pytest.fixture(scope="module", autouse=True)
def rede():
    """The push services: every call recorded, answered with the status a test sets. The keys are on for the module."""
    r = SimpleNamespace(chamadas=[], status=201)

    def falso(method, url, headers, body):
        r.chamadas.append({"method": method, "url": url, "headers": headers, "body": body})
        return r.status

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(push, "_http", falso)
        mp.setenv("NAVID_VAPID_PRIVADA", PRIVADA)
        mp.setenv("NAVID_VAPID_CONTATO", CONTATO)
        yield r


@pytest.fixture(autouse=True)
def limpo(rede):
    rede.status = 201
    push._salas.clear()
    yield


@pytest.fixture(scope="module")
def api():
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Clara Nunes", "email": "push@exemplo.com.br", "senha": "senha-forte-1",
                                                    "nome_consultorio": "Espaço Clara"})
    assert r.status_code == 200, r.text
    SLUG["s"] = r.json()["slug"]
    return c


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def paciente(api, nome: str) -> tuple[int, TestClient]:
    """A patient with an account, logged in on a phone of their own."""
    pid = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321"}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    email = f"{nome.split()[0].lower()}.push{next(_n)}@exemplo.com.br"
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": email, "senha": "senha-do-paciente"}).status_code == 200
    return pid, pac


def sessao(api, pid: int, inicio: str) -> int:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "forcar": True})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def aparelho() -> tuple[dict, ec.EllipticCurvePrivateKey, bytes]:
    """A browser's subscription (PushSubscription.toJSON()) and the private half it keeps."""
    k, segredo = ec.generate_private_key(ec.SECP256R1()), os.urandom(16)
    sub = {"endpoint": f"https://fcm.googleapis.com/fcm/send/aparelho-{next(_n)}",
           "keys": {"p256dh": push.b64(push._ponto(k.public_key())), "auth": push.b64(segredo)}}
    return sub, k, segredo


def abrir(corpo: bytes, k: ec.EllipticCurvePrivateKey, segredo: bytes) -> dict:
    """What the phone does (RFC 8291 from the receiving side), written apart from push.py on purpose."""
    def h(chave, dados):
        return hmac.new(chave, dados, hashlib.sha256).digest()
    sal, n = corpo[:16], corpo[20]
    as_pub, cifrado = corpo[21:21 + n], corpo[21 + n:]
    assert int.from_bytes(corpo[16:20], "big") == 4096
    ua_pub = push._ponto(k.public_key())
    ecdh = k.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub))
    prk = h(sal, h(h(segredo, ecdh), b"WebPush: info\x00" + ua_pub + as_pub + b"\x01"))
    claro = AESGCM(h(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]).decrypt(h(prk, b"Content-Encoding: nonce\x00\x01")[:12], cifrado, None)
    assert claro.endswith(b"\x02")
    return json.loads(claro[:-1])


def fila_de(endpoint: str) -> list[dict]:
    with consultorio():
        return db.rows("SELECT f.* FROM push_fila f JOIN push_inscricoes i ON i.id = f.inscricao_id WHERE i.endpoint = ? ORDER BY f.id", endpoint)


def esvaziar_fila() -> None:
    with consultorio(), db.tx() as c:
        c.execute("DELETE FROM push_fila")


CLINICO = ("terapia", "psicólog", "psicolog", "phq", "gad", "ansiedade", "diagnóstico", "escala")


def sem_nada_clinico(*textos: str) -> None:
    for t in textos:
        assert not any(w in t.lower() for w in CLINICO), t


# ------------------------------------------------------------------ the protocol
def test_cifra_igual_ao_exemplo_da_rfc_8291():
    b = push.b64d
    efemera = ec.derive_private_key(int.from_bytes(b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), ec.SECP256R1())
    corpo = push.cifrar(b"When I grow up, I want to be a watermelon",
                        b("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
                        b("BTBZMqHH6r4Tts7J_aSIgg"), sal=b("DGv6ra1nlYgDCS1FRnbzlw"), efemera=efemera)
    assert push.b64(corpo) == ("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml"
                               "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT"
                               "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
    # the receiver's private key opens it (Appendix A gives both halves)
    ua = ec.derive_private_key(int.from_bytes(b("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"), "big"), ec.SECP256R1())
    sal, n = corpo[:16], corpo[20]
    assert corpo[21:21 + n] == b("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")
    assert ua.exchange(ec.ECDH(), efemera.public_key()) == b("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs")
    # a new salt and a new server key every time
    k = ec.generate_private_key(ec.SECP256R1())
    a, b2 = push.cifrar(b"x", push._ponto(k.public_key()), bytes(16)), push.cifrar(b"x", push._ponto(k.public_key()), bytes(16))
    assert a[:16] != b2[:16] and a[21:86] != b2[21:86]


def test_token_vapid_assinado_com_aud_exp_e_sub():
    tok = push.jwt("https://fcm.googleapis.com", agora=1_800_000_000)
    cab, corpo, ass = tok.split(".")
    assert json.loads(push.b64d(cab)) == {"typ": "JWT", "alg": "ES256"}
    assert json.loads(push.b64d(corpo)) == {"aud": "https://fcm.googleapis.com", "exp": 1_800_000_000 + 12 * 3600, "sub": CONTATO}
    publica = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), push.b64d(push.chave_publica()))
    raw = push.b64d(ass)
    assert len(raw) == 64
    publica.verify(encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")), f"{cab}.{corpo}".encode(),
                   ec.ECDSA(hashes.SHA256()))  # raises when it doesn't match
    exp = json.loads(push.b64d(push.jwt("https://web.push.apple.com").split(".")[1]))["exp"]
    assert time.time() < exp <= time.time() + 24 * 3600  # RFC 8292: never more than 24 hours ahead
    # the public key is derived from the private one: the one the browsers subscribe with
    assert push.b64d(push.chave_publica())[0] == 4 and len(push.b64d(push.chave_publica())) == 65


def test_desligado_sem_as_variaveis(api, monkeypatch):
    sub, _, _ = aparelho()
    monkeypatch.delenv("NAVID_VAPID_PRIVADA")
    assert api.get("/api/push/chave").json() == {"ligado": False, "chave": None}
    r = api.post("/api/push/inscricao", json=sub)
    assert r.status_code == 503 and r.json()["detail"] == "Os avisos no celular não estão ligados neste servidor."
    assert api.post("/api/push/teste", json={"endpoint": sub["endpoint"]}).status_code == 503
    servico = next(s for s in admin._servicos() if s["chave"] == "push")  # the admin area says so too
    assert servico["ligado"] is False and servico["variaveis"] == ["NAVID_VAPID_PRIVADA", "NAVID_VAPID_CONTATO"]
    with consultorio(), db.tx() as c:
        assert push.ao_psicologo(c, "Navid", "nada", "/") == 0  # nothing is queued while off
    monkeypatch.setenv("NAVID_VAPID_PRIVADA", "curta")
    assert not push.ligado()  # not 32 bytes: not a key
    monkeypatch.setenv("NAVID_VAPID_PRIVADA", PRIVADA)
    monkeypatch.setenv("NAVID_VAPID_CONTATO", "equipe@navid.com.br")
    assert not push.ligado()  # the contact must be mailto: or https:
    monkeypatch.setenv("NAVID_VAPID_CONTATO", CONTATO)
    assert push.ligado() and next(s for s in admin._servicos() if s["chave"] == "push")["ligado"] is True


# ------------------------------------------------------------------ devices
def test_inscrever_e_desinscrever_psicologo_e_paciente(api):
    pid, pac = paciente(api, "Davi Rocha")
    k = api.get("/api/push/chave").json()
    assert k == {"ligado": True, "chave": push.chave_publica()} and pac.get("/api/push/chave").json() == k
    assert TestClient(main.app).get("/api/push/chave").status_code == 401
    s_psi, s_pac = aparelho()[0], aparelho()[0]
    assert api.post("/api/push/inscricao", json=s_psi).json() == {"ok": True}
    assert pac.post("/api/push/inscricao", json=s_pac).json() == {"ok": True}
    assert pac.post("/api/push/inscricao", json=s_pac).status_code == 200  # the same device again: still one row
    with consultorio():
        dono = {r["endpoint"]: (r["papel"], r["patient_id"]) for r in db.rows(
            "SELECT i.endpoint, u.papel, u.patient_id FROM push_inscricoes i JOIN users u ON u.id = i.user_id WHERE i.endpoint IN (?, ?)",
            s_psi["endpoint"], s_pac["endpoint"])}
        assert db.value("SELECT COUNT(*) FROM push_inscricoes WHERE endpoint = ?", s_pac["endpoint"]) == 1
    assert dono == {s_psi["endpoint"]: ("psi", None), s_pac["endpoint"]: ("pac", pid)}
    # what the server would POST to has to be a browser's own push service, and the keys a real P-256 point
    for ruim in ({**s_pac, "endpoint": "http://fcm.googleapis.com/fcm/send/x"}, {**s_pac, "endpoint": "https://169.254.169.254/latest"},
                 {**s_pac, "endpoint": "https://fcm.googleapis.com.exemplo.com/x"}, {**s_pac, "endpoint": "https://fcm.googleapis.com:8443/x"}):
        r = pac.post("/api/push/inscricao", json=ruim)
        assert r.status_code == 422 and "serviço de avisos" in r.json()["detail"]
    for chaves in ({"p256dh": push.b64(b"\x04" + bytes(64)), "auth": s_pac["keys"]["auth"]}, {"p256dh": s_pac["keys"]["p256dh"], "auth": "curta"}, {}):
        r = pac.post("/api/push/inscricao", json={"endpoint": "https://updates.push.services.mozilla.com/wpush/v2/x", "keys": chaves})
        assert r.status_code == 422 and "chaves" in r.json()["detail"]
    assert pac.post("/api/push/inscricao", json={**s_pac, "endpoint": "https://web.push.apple.com/QGx"}).status_code == 200  # Safari
    assert pac.post("/api/push/inscricao", json={**s_pac, "endpoint": "https://jmt17.google.com/fcm/send/c1"}).status_code == 200  # plain Chromium
    assert pac.request("DELETE", "/api/push/inscricao", json={"endpoint": "https://jmt17.google.com/fcm/send/c1"}).json()["removidas"] == 1
    # each one removes only its own devices
    assert pac.request("DELETE", "/api/push/inscricao", json={"endpoint": s_psi["endpoint"]}).json()["removidas"] == 0
    assert pac.request("DELETE", "/api/push/inscricao", json={"endpoint": s_pac["endpoint"]}).json()["removidas"] == 1
    assert pac.request("DELETE", "/api/push/inscricao", json={"endpoint": "https://web.push.apple.com/QGx"}).json()["removidas"] == 1
    assert api.request("DELETE", "/api/push/inscricao", json={"endpoint": s_psi["endpoint"]}).json()["removidas"] == 1
    # a browser that was the patient's, now in the psychologist's login (a shared tablet): it changes hands, and what
    # was waiting for the patient doesn't go to the psychologist
    pac.post("/api/push/inscricao", json=s_pac)
    api.post("/api/tasks", json={"patient_id": pid, "titulo": "Caminhar"})
    assert len(fila_de(s_pac["endpoint"])) == 1
    api.post("/api/push/inscricao", json=s_pac)
    assert fila_de(s_pac["endpoint"]) == []
    with consultorio():
        assert db.value("SELECT u.papel FROM push_inscricoes i JOIN users u ON u.id = i.user_id WHERE i.endpoint = ?", s_pac["endpoint"]) == "psi"
    api.request("DELETE", "/api/push/inscricao", json={"endpoint": s_pac["endpoint"]})


def test_fila_sai_pelo_minuto_cifrada_e_aparelho_que_sumiu_sai(api, rede):
    sub, k, segredo = aparelho()
    api.post("/api/push/inscricao", json=sub)
    esvaziar_fila()
    with consultorio():
        psi = db.value("SELECT id FROM users WHERE papel = 'psi'")
        with db.tx() as c:
            assert push.avisar(c, psi, "Navid", "Primeiro", "/agenda", "fila") == 1
            assert push.avisar(c, psi, "Navid", "Teste da fila", "/agenda", "fila") == 1  # the same tag: the newer one replaces it
        assert len(fila_de(sub["endpoint"])) == 1
        antes = len(rede.chamadas)
        assert push.drenar() == 1 and len(rede.chamadas) == antes + 1
        assert fila_de(sub["endpoint"]) == []
        assert db.value("SELECT ultimo_ok FROM push_inscricoes WHERE endpoint = ?", sub["endpoint"]) == "2026-10-05T13:00"
    ch = rede.chamadas[-1]
    assert ch["method"] == "POST" and ch["url"] == sub["endpoint"]
    cab = ch["headers"]
    assert cab["TTL"] == "86400" and cab["Urgency"] == "normal" and cab["Topic"] == "fila"
    assert cab["Content-Encoding"] == "aes128gcm" and cab["Content-Type"] == "application/octet-stream"
    m = re.fullmatch(r"vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)", cab["Authorization"])
    assert m and m.group(2) == push.chave_publica()
    assert json.loads(push.b64d(m.group(1).split(".")[1]))["aud"] == "https://fcm.googleapis.com"
    assert b"Teste da fila" not in ch["body"]  # the push service only carries ciphertext
    assert abrir(ch["body"], k, segredo) == {"title": "Navid", "body": "Teste da fila", "url": "/agenda", "tag": "fila"}

    # a push service that is down: tried again on the next minutes, then dropped
    rede.status = 503
    with consultorio():
        with db.tx() as c:
            push.avisar(c, psi, "Navid", "Fora do ar", "/")
        assert push.drenar() == 0 and fila_de(sub["endpoint"])[0]["tentativas"] == 1
        push.drenar()
        push.drenar()
        assert fila_de(sub["endpoint"]) == []
        assert db.value("SELECT falhas FROM push_inscricoes WHERE endpoint = ?", sub["endpoint"]) == 3
    # a notice past its TTL never goes
    rede.status = 201
    with consultorio():
        with db.tx() as c:
            push.avisar(c, psi, "Navid", "Velho", "/", ttl=600)
            c.execute("UPDATE push_fila SET criado_em = '2026-10-05T12:00'")
        antes = len(rede.chamadas)
        assert push.drenar() == 0 and len(rede.chamadas) == antes and fila_de(sub["endpoint"]) == []
    # 410: the device is gone, and so is its subscription
    rede.status = 410
    with consultorio():
        with db.tx() as c:
            push.avisar(c, psi, "Navid", "Sumiu", "/")
            push.avisar(c, psi, "Navid", "Depois", "/")
        antes = len(rede.chamadas)
        push.drenar()
        assert len(rede.chamadas) == antes + 1  # the second notice never goes to a device known to be gone
        assert not db.value("SELECT 1 FROM push_inscricoes WHERE endpoint = ?", sub["endpoint"])
        assert not db.value("SELECT 1 FROM push_fila")


def test_aviso_de_teste_vai_so_para_este_aparelho(api, rede):
    sub, k, segredo = aparelho()
    outro = aparelho()[0]
    api.post("/api/push/inscricao", json=sub)
    api.post("/api/push/inscricao", json=outro)
    antes = len(rede.chamadas)
    assert api.post("/api/push/teste", json={"endpoint": sub["endpoint"]}).json() == {"ok": True}
    assert [c["url"] for c in rede.chamadas[antes:]] == [sub["endpoint"]]
    assert abrir(rede.chamadas[-1]["body"], k, segredo) == {"title": "Navid", "body": "Teste: os avisos chegam neste aparelho.",
                                                            "url": "/configuracoes?aba=atendimento", "tag": "teste"}
    assert api.post("/api/push/teste", json={"endpoint": "https://fcm.googleapis.com/fcm/send/de-outro"}).status_code == 404
    rede.status = 410
    r = api.post("/api/push/teste", json={"endpoint": sub["endpoint"]})
    assert r.status_code == 502 and "Ative de novo" in r.json()["detail"]
    assert api.post("/api/push/teste", json={"endpoint": sub["endpoint"]}).status_code == 404  # deleted on the 410
    api.request("DELETE", "/api/push/inscricao", json={"endpoint": outro["endpoint"]})


# ------------------------------------------------------------------ what notifies
def test_lembrete_so_para_quem_ligou_os_avisos(api, rede, monkeypatch):
    p1, pac1 = paciente(api, "Marina Lopes")
    p2, _ = paciente(api, "Bruno Tavares")  # an account, no device
    sub, k, segredo = aparelho()
    assert pac1.post("/api/push/inscricao", json=sub).status_code == 200
    a1 = sessao(api, p1, "2026-10-06T12:00")  # tomorrow, inside the 24 hours
    sessao(api, p2, "2026-10-06T11:00")
    esvaziar_fila()
    with consultorio(), db.tx() as c:  # as if booked days ago (booked today, the "marcada" itself counts as the reminder)
        c.execute("DELETE FROM automation_runs WHERE chave LIKE 'lembrete%'")
    with consultorio():
        logic.run_automations()
        todas = db.rows("SELECT f.*, i.endpoint FROM push_fila f JOIN push_inscricoes i ON i.id = f.inscricao_id")
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'lembrete'", p2) == 1  # Bruno got the WhatsApp
    assert [f["endpoint"] for f in todas] == [sub["endpoint"]]
    f = todas[0]
    with consultorio():
        slug = db.value("SELECT valor FROM meta WHERE chave = 'slug'")
    url = f"/paciente/sessao/{a1}?c={slug}"  # the clinic too: a patient of two clinics lands in the right one
    assert (f["titulo"], f["corpo"], f["url"], f["urgencia"], f["ttl"]) == ("Espaço Clara", "Sua sessão é amanhã às 12h", url, "normal", 23 * 3600)
    with consultorio():
        assert push.drenar() == 1
    aviso = abrir(rede.chamadas[-1]["body"], k, segredo)
    assert aviso == {"title": "Espaço Clara", "body": "Sua sessão é amanhã às 12h", "url": url, "tag": f"sessao-{a1}"}
    sem_nada_clinico(json.dumps(aviso, ensure_ascii=False))
    assert "Marina" not in json.dumps(aviso)
    # one hour before: the time it starts, urgent, and worth delivering only until then
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T11:05")
    with consultorio():
        logic.run_automations()
    f = fila_de(sub["endpoint"])
    assert [(x["corpo"], x["urgencia"], x["ttl"]) for x in f] == [("Sua sessão começa às 12:00", "high", 55 * 60)]
    with consultorio():
        push.drenar()
    assert rede.chamadas[-1]["headers"]["Urgency"] == "high" and rede.chamadas[-1]["headers"]["TTL"] == str(55 * 60)


def test_tarefa_documento_contrato_e_cobranca_com_texto_generico(api):
    pid, pac = paciente(api, "Helena Prado")
    sub = aparelho()[0]
    pac.post("/api/push/inscricao", json=sub)
    esvaziar_fila()
    assert api.post("/api/tasks", json={"patient_id": pid, "titulo": "Registro de pensamentos sobre a ansiedade"}).status_code == 200
    assert api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": "Declaro que compareceu."}).status_code == 200
    assert api.post(f"/api/patients/{pid}/documentos", json={"tipo": "carta", "texto": "Encaminho para avaliação."}).status_code == 200  # not shown to the patient
    aid = sessao(api, pid, "2026-10-12T10:00")
    with consultorio():
        cid = db.value("SELECT id FROM charges WHERE appointment_id = ?", aid)
    assert api.post(f"/api/charges/{cid}/cobrar", json={"sem_pix": True}).status_code == 200  # no Pix key here: a plain reminder
    f = fila_de(sub["endpoint"])
    assert [(x["titulo"], x["corpo"], x["url"]) for x in f] == [
        ("Espaço Clara", "Você tem uma tarefa nova", "/paciente/tarefas"),
        ("Espaço Clara", "Há um documento novo para você", "/paciente/documentos"),
        ("Espaço Clara", "Há um pagamento em aberto", "/paciente/pagamentos"),
    ]
    sem_nada_clinico(*[x["corpo"] for x in f])
    # the contract: sent by hand for the patient to accept
    esvaziar_fila()
    with consultorio(), db.tx() as c:
        logic.enviar(c, pid, "WhatsApp", logic.assunto("contrato"), logic.texto("contrato", "Helena Prado"), "contrato")
        logic.enviar(c, pid, "WhatsApp", logic.assunto("followup"), logic.texto("followup", "Helena Prado"), "followup")  # no notice for this one
    assert [(x["corpo"], x["url"]) for x in fila_de(sub["endpoint"])] == [("Há um documento para você ler e aceitar", "/paciente")]


def test_pedido_da_pagina_e_pagamento_avisam_o_psicologo(api):
    sub = aparelho()[0]
    api.post("/api/push/inscricao", json=sub)
    esvaziar_fila()
    r = TestClient(main.app).post(f"/api/c/{SLUG['s']}/interesse", json={"nome": "Bruna Lima", "telefone": "(21) 98888-1234", "aceite": True})
    assert r.status_code == 200, r.text
    pid, pac = paciente(api, "Otávio Reis")
    ids = [sessao(api, pid, "2026-10-13T10:00"), sessao(api, pid, "2026-10-20T10:00")]
    with consultorio():
        cobrancas = [db.value("SELECT id FROM charges WHERE appointment_id = ?", a) for a in ids]
    for cid in cobrancas:  # "Avisar que paguei" on each open charge: informed, not paid, until the psychologist confirms
        assert pac.post(f"/api/charges/{cid}/pagar", json={}).status_code == 200
    f = fila_de(sub["endpoint"])
    assert [(x["titulo"], x["corpo"], x["url"]) for x in f] == [
        ("Pedido pela sua página", "Bruna quer marcar uma conversa.", "/agenda?aba=pedidos"),
        ("Pagamento informado", "Otávio avisou que pagou pelo Pix. Confira no banco e confirme o recebimento.", "/financeiro?aba=cobranca"),  # one notice for both
    ]
    api.request("DELETE", "/api/push/inscricao", json={"endpoint": sub["endpoint"]})


def test_sala_de_espera_avisa_o_psicologo_na_hora(api, rede):
    sub, k, segredo = aparelho()
    api.post("/api/push/inscricao", json=sub)
    pid, pac = paciente(api, "Rafael Souza")
    aid = sessao(api, pid, "2026-10-05T15:00")  # today

    def novas(antes: int, esperar: float = 3.0) -> list[dict]:
        fim = time.monotonic() + esperar
        while time.monotonic() < fim and len(rede.chamadas) == antes:
            time.sleep(0.02)
        time.sleep(0.1)
        return rede.chamadas[antes:]

    antes = len(rede.chamadas)
    with pac.websocket_connect(f"/api/sala/{aid}/ws") as w:
        assert w.receive_json()["outro"] is False
        chegou = novas(antes)
    assert [c["url"] for c in chegou] == [sub["endpoint"]]
    assert chegou[0]["headers"]["Urgency"] == "high" and chegou[0]["headers"]["TTL"] == "600"
    assert abrir(chegou[0]["body"], k, segredo) == {"title": "Sala de espera", "body": "Rafael chegou e está esperando você.",
                                                    "url": f"/sala/{aid}", "tag": f"sala-{aid}"}
    # the connection drops and comes back: the phone doesn't ring again within 5 minutes
    antes = len(rede.chamadas)
    with pac.websocket_connect(f"/api/sala/{aid}/ws") as w:
        w.receive_json()
        assert novas(antes, 0.5) == []
    # the psychologist already in the room: nothing to tell
    push._salas.clear()
    with api.websocket_connect(f"/api/sala/{aid}/ws") as psi:
        psi.receive_json()
        with pac.websocket_connect(f"/api/sala/{aid}/ws") as w:
            assert w.receive_json()["outro"] is True
            assert novas(antes, 0.5) == []
    api.request("DELETE", "/api/push/inscricao", json={"endpoint": sub["endpoint"]})


# ------------------------------------------------------------------ the installable app
def test_service_worker_e_manifesto_servidos(api):
    if not (main.DIST / "sw.js").is_file():
        pytest.skip("web/dist não foi montado (npm --prefix web run build)")
    r = api.get("/sw.js")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/javascript") and r.headers["cache-control"] == "no-cache"
    assert 'addEventListener("push"' in r.text and 'addEventListener("notificationclick"' in r.text
    # no data cached, ever: the worker only answers a page that failed for lack of network, with the static offline page
    assert 'if (e.request.mode !== "navigate") return;' in r.text
    assert re.findall(r"\.add(?:All)?\(([^)]*)\)", r.text) == ['"/offline.html"'] and "cache.put" not in r.text and ".put(" not in r.text
    off = api.get("/offline.html")
    assert off.status_code == 200 and "Sem internet" in off.text and "<script" not in off.text
    m = api.get("/manifest.webmanifest")
    assert m.status_code == 200 and m.headers["content-type"].startswith("application/manifest+json") and m.headers["cache-control"] == "no-cache"
    j = m.json()
    # the installed app opens at /?app=1: a patient whose session ended goes to their clinic's door (App.tsx), not Navid's
    assert (j["name"], j["id"], j["start_url"], j["scope"], j["display"]) == ("Navid Medicina do Trabalho", "/", "/?app=1", "/", "standalone")
    assert {i["sizes"] for i in j["icons"]} == {"192x192", "512x512"} and any(i["purpose"] == "maskable" for i in j["icons"])
    for i in j["icons"]:
        assert api.get(i["src"]).status_code == 200
    pagina = api.get("/entrar")
    assert '<link rel="manifest" href="/manifest.webmanifest"' in pagina.text and 'name="apple-mobile-web-app-capable"' in pagina.text
