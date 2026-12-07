"""The Pix automático through the psychologist's own Asaas account, end to end through the API: connecting the key,
one payment and QR code per charge, the webhook and the poll that mark it paid once, and what a charge paid by hand,
cancelled or of another patient does. Asaas is never reached: asaas._http is replaced by a fake that answers like it.
The clock is fixed on 5 October 2026, 13:00 (tests/conftest.py)."""
import json

import pytest
from fastapi.testclient import TestClient

from app import asaas, central, db, main

SENHA = "senha-forte-1"
SANDBOX = "$aact_hmlg_000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OmQ1NDY4ZjM1"
PRODUCAO = "$aact_prod_000YTU5YTE0M2M2N2I4MTliNzk0YTI5N2U5MzdjNWZmNDQ6OjAwMDAwMDAw"
CRIADOS: list[str] = []


def cpf(base: str) -> str:
    """A valid CPF from 9 digits (the check digits worked out)."""
    d = [int(x) for x in base]
    for n in (9, 10):
        s = sum(v * (n + 1 - i) for i, v in enumerate(d[:n]))
        d.append(s * 10 % 11 % 10)
    return "".join(map(str, d))


class Asaas:
    """Answers like Asaas's API v3 for the two keys above. `status` sets what a payment is (as if paid in the bank's app);
    `falhar` makes a path answer an error."""

    def __init__(self):
        self.chamadas: list[tuple[str, str, str, dict | None]] = []
        self.pagamentos: dict[str, dict] = {}
        self.webhooks: dict[str, dict] = {}
        self.clientes = 0
        self.falhar: dict[str, int] = {}
        self.recusar_remocao = False

    def __call__(self, metodo, url, chave, corpo=None):
        self.chamadas.append((metodo, url, chave, corpo))
        base, caminho = url.split("/v3", 1)
        amb = {"https://api.asaas.com": "producao", "https://api-sandbox.asaas.com": "sandbox"}[base]
        if chave not in (SANDBOX, PRODUCAO):
            return 401, {"errors": [{"code": "invalid_access_token", "description": "A chave de API informada é inválida."}]}
        if (chave == SANDBOX) != (amb == "sandbox"):
            return 401, {"errors": [{"code": "invalid_environment", "description": "A chave de API não pertence a este ambiente."}]}
        for trecho, st in self.falhar.items():
            if trecho in caminho:
                return st, {"errors": [{"code": "invalid_action", "description": "Não foi possível."}]}
        if caminho == "/myAccount/status/" and metodo == "GET":
            return 200, {"id": f"conta-{amb}", "commercialInfo": "APPROVED", "documentation": "APPROVED", "general": "APPROVED"}
        if caminho.startswith("/webhooks?") and metodo == "GET":
            return 200, {"object": "list", "data": list(self.webhooks.values())}
        if caminho == "/webhooks" and metodo == "POST":
            w = {**corpo, "id": f"wh-{len(self.webhooks) + 1}"}
            self.webhooks[w["id"]] = w
            return 200, {k: v for k, v in w.items() if k != "authToken"} | {"hasAuthToken": True}
        if caminho.startswith("/webhooks/") and metodo == "DELETE":
            return 200, {"deleted": self.webhooks.pop(caminho.split("/")[2], None) is not None, "id": caminho.split("/")[2]}
        if caminho == "/customers" and metodo == "POST":
            self.clientes += 1
            return 200, {"object": "customer", "id": f"cus_{self.clientes:06d}", "name": corpo["name"], "cpfCnpj": corpo["cpfCnpj"]}
        if caminho == "/payments" and metodo == "POST":
            pid = f"pay_{len(self.pagamentos) + 1:06d}"
            self.pagamentos[pid] = {"id": pid, "status": "PENDING", "deleted": False, **corpo}
            return 200, {"object": "payment", "id": pid, "status": "PENDING", "invoiceUrl": f"https://sandbox.asaas.com/i/{pid}", **corpo}
        partes = caminho.split("/")
        if len(partes) >= 3 and partes[1] == "payments":
            p = self.pagamentos.get(partes[2])
            if not p:
                return 404, {"errors": [{"code": "not_found", "description": "Cobrança não encontrada."}]}
            if len(partes) == 4 and partes[3] == "pixQrCode":
                return 200, {"encodedImage": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
                             "payload": f"00020101021226820014br.gov.bcb.pix2560qrpix.asaas.com/{p['id']}5204000053039865802BR6304ABCD",
                             "expirationDate": "2027-10-05 23:59:59"}
            if metodo == "GET":
                return 200, {"object": "payment", "id": p["id"], "status": p["status"], "deleted": p["deleted"], "value": p["value"],
                             "billingType": "PIX", "externalReference": p["externalReference"]}
            if metodo == "DELETE":
                if self.recusar_remocao or p["status"] not in ("PENDING", "OVERDUE"):
                    return 400, {"errors": [{"code": "invalid_action", "description": "Só cobranças aguardando pagamento podem ser removidas."}]}
                p["deleted"] = True
                return 200, {"deleted": True, "id": p["id"]}
        raise AssertionError(f"chamada inesperada ao Asaas: {metodo} {url}")

    def caminhos(self, metodo: str | None = None) -> list[str]:
        return [u.split("/v3", 1)[1] for m, u, _, _ in self.chamadas if metodo in (None, m)]


@pytest.fixture(scope="module", autouse=True)
def servidor():
    with TestClient(main.app) as c:
        yield c
    for slug in CRIADOS:  # no consultório of these tests stays connected: no later minute ever calls Asaas
        with db.usar(central.caminho(slug)), db.tx() as c:
            c.execute("UPDATE profile SET asaas = '{}' WHERE id = 1")


@pytest.fixture(autouse=True)
def falso(monkeypatch):
    f = Asaas()
    monkeypatch.setattr(asaas, "_http", f)
    monkeypatch.setenv("NAVID_HOST_PRINCIPAL", "www.navid.com.br")
    return f


def _psi(email: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "crp": "06/112233", "email": email, "senha": SENHA})
    assert r.status_code == 200, r.text
    slug = r.json()["slug"]
    CRIADOS.append(slug)
    c.put("/api/profile", json={"chave_pix": "helena@exemplo.com.br", "cidade": "São Paulo"})
    return c, slug


def _paciente(api: TestClient, nome: str, **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "valor": 200, **campos})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _cobranca(api: TestClient, pid: int, venc: str = "2026-10-05", valor: float = 200) -> int:
    r = api.post("/api/charges", json={"patient_id": pid, "descricao": f"Sessão de {venc[8:]}/{venc[5:7]}", "valor": valor, "vencimento": venc})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def _acesso(api: TestClient, slug: str, pid: int, email: str) -> TestClient:
    tok = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": email, "senha": SENHA}).status_code == 200
    return pac


def _conectar(api: TestClient, chave: str = SANDBOX) -> dict:
    r = api.post("/api/asaas/conectar", json={"chave": chave})
    assert r.status_code == 200, r.text
    return r.json()


def _no(slug: str):
    return db.usar(central.caminho(slug))


def _token(falso: Asaas) -> str:
    return next(iter(falso.webhooks.values()))["authToken"]


def _aviso(api: TestClient, slug: str, token: str, corpo, cabecalho: bool = True):
    dados = corpo if isinstance(corpo, bytes) else json.dumps(corpo).encode()
    return api.post(f"/api/asaas/webhook/{slug}", content=dados,
                    headers={"content-type": "application/json", **({"asaas-access-token": token} if cabecalho else {})})


def _evento(evid: str, evento: str, pagamento: str) -> dict:
    return {"id": evid, "event": evento, "dateCreated": "2026-10-05 13:00:05", "payment": {"object": "payment", "id": pagamento}}


# ------------------------------------------------------------------ connecting
def test_conectar_valida_guarda_cifrado_e_cria_o_aviso(falso):
    api, slug = _psi("asaas-conecta@exemplo.com.br")
    assert api.get("/api/asaas").json()["conectado"] is False
    assert api.post("/api/asaas/conectar", json={"chave": "minha-chave"}).status_code == 422
    r = api.post("/api/asaas/conectar", json={"chave": "$aact_hmlg_" + "x" * 40})
    assert r.status_code == 422 and "não aceitou" in r.json()["detail"]
    assert api.get("/api/asaas").json()["conectado"] is False and not falso.webhooks
    falso.chamadas.clear()

    e = _conectar(api, f"  {SANDBOX}\n")
    assert e["conectado"] and e["ambiente"] == "sandbox" and e["aviso_automatico"] and e["situacao"] == "APPROVED" and "1,99" in e["taxa"]
    # the harmless read, in the sandbox, with the key in the access_token header (the fake's third argument)
    assert falso.chamadas[0][:3] == ("GET", "https://api-sandbox.asaas.com/v3/myAccount/status/", SANDBOX)
    (w,) = falso.webhooks.values()
    assert w["url"] == f"https://www.navid.com.br/api/asaas/webhook/{slug}" and w["enabled"] and not w["interrupted"]
    assert {"PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"} <= set(w["events"]) and len(w["authToken"]) >= 32
    assert w["email"] == "asaas-conecta@exemplo.com.br" and w["sendType"] == "SEQUENTIALLY"
    with _no(slug):
        guardado = db.value("SELECT asaas FROM profile WHERE id = 1")
        assert SANDBOX not in guardado and w["authToken"] not in guardado  # encrypted
        cfg = asaas.config()
        assert asaas._chave(cfg) == SANDBOX and asaas._decifrar(cfg["token"], "webhook") == w["authToken"]
    assert "asaas" not in api.get("/api/profile").json()

    # reconnecting with a production key: the old notice goes, a new one comes, never two
    e = _conectar(api, PRODUCAO)
    assert e["ambiente"] == "producao" and len(falso.webhooks) == 1 and ("DELETE", "/webhooks/wh-1") in [(m, u.split("/v3")[1]) for m, u, _, _ in falso.chamadas]
    assert falso.chamadas[-1][1].startswith("https://api.asaas.com/v3/")


def test_no_computador_conecta_sem_aviso(falso, monkeypatch):
    monkeypatch.delenv("NAVID_HOST_PRINCIPAL")
    api, _ = _psi("asaas-local@exemplo.com.br")
    e = _conectar(api)  # the test client's address is "testserver", like localhost: Asaas cannot reach it
    assert e["conectado"] and not e["aviso_automatico"] and "/webhooks" not in falso.caminhos("POST")


def test_desconectar_tira_o_aviso_e_os_pix_em_aberto(falso):
    api, slug = _psi("asaas-desliga@exemplo.com.br")
    _conectar(api)
    cid = _cobranca(api, _paciente(api, "Bia Lopes", cpf=cpf("123456789")))
    assert api.post(f"/api/charges/{cid}/pix", json={}).json()["estado"] == "aguardando"
    e = api.post("/api/asaas/desconectar", json={}).json()
    assert not e["conectado"] and not falso.webhooks and falso.pagamentos["pay_000001"]["deleted"]
    with _no(slug):
        assert db.row("SELECT asaas_id, asaas_status FROM charges WHERE id = ?", cid) == {"asaas_id": "", "asaas_status": ""}
        assert db.value("SELECT asaas FROM profile WHERE id = 1") == "{}" and not db.value("SELECT COUNT(*) FROM asaas_clientes")
    assert api.post(f"/api/charges/{cid}/pix", json={}).json() == {"modo": "estatico"}


def test_outra_conta_apaga_os_pix_da_anterior(falso):
    api, slug = _psi("asaas-troca@exemplo.com.br")
    _conectar(api, SANDBOX)
    cid = _cobranca(api, _paciente(api, "Cris Melo", cpf=cpf("246813579")))
    assert api.post(f"/api/charges/{cid}/pix", json={}).json()["ambiente"] == "sandbox"
    falso.chamadas.clear()
    _conectar(api, PRODUCAO)  # another account (the production one): the sandbox's open Pix goes, with the sandbox key
    assert ("DELETE", "https://api-sandbox.asaas.com/v3/payments/pay_000001", SANDBOX) in [c[:3] for c in falso.chamadas]
    with _no(slug):
        assert db.value("SELECT asaas_id FROM charges WHERE id = ?", cid) == ""
    x = api.post(f"/api/charges/{cid}/pix", json={}).json()
    assert x["ambiente"] == "producao" and x["estado"] == "aguardando" and falso.chamadas[-2][1] == "https://api.asaas.com/v3/payments"


# ------------------------------------------------------------------ a charge's Pix
def test_pix_da_cobranca_criado_uma_vez(falso):
    api, slug = _psi("asaas-pix@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Ana Souza", cpf=cpf("987654321"))
    cid = _cobranca(api, pid, "2026-10-01")
    pac = _acesso(api, slug, pid, "ana-pix@exemplo.com.br")
    falso.chamadas.clear()

    r = pac.post(f"/api/charges/{cid}/pix", json={})
    assert r.status_code == 200, r.text
    x = r.json()
    assert x["modo"] == "asaas" and x["estado"] == "aguardando" and x["ambiente"] == "sandbox" and x["valor"] == 200
    assert x["copia_cola"].startswith("000201") and x["imagem"].startswith("iVBOR") and x["expira_em"] == "2027-10-05T23:59"
    assert falso.caminhos() == ["/customers", "/payments", "/payments/pay_000001/pixQrCode"]
    cliente, pagamento = falso.chamadas[0][3], falso.chamadas[1][3]
    assert cliente["name"] == "Ana Souza" and cliente["cpfCnpj"] == cpf("987654321") and cliente["notificationDisabled"] is True
    assert "email" not in cliente and "phone" not in cliente and "mobilePhone" not in cliente
    assert pagamento == {"customer": "cus_000001", "billingType": "PIX", "value": 200, "dueDate": "2026-10-05",  # never a past due date
                         "description": "Sessões de psicologia", "externalReference": f"navid:{slug}:{cid}"}
    with _no(slug):
        assert db.row("SELECT asaas_id, asaas_status, pago_em FROM charges WHERE id = ?", cid) == {"asaas_id": "pay_000001", "asaas_status": "PENDING", "pago_em": None}

    # the next visit, and the psychologist, see the same Pix: nothing new at Asaas
    falso.chamadas.clear()
    assert pac.post(f"/api/charges/{cid}/pix", json={}).json() == x
    assert api.post(f"/api/charges/{cid}/pix", json={}).json()["copia_cola"] == x["copia_cola"]
    assert pac.get(f"/api/charges/{cid}/pix").json()["estado"] == "aguardando"
    assert falso.chamadas == []
    # the lists of charges stay light: the QR code is not in them
    assert "imagem" not in json.dumps(pac.get(f"/api/patients/{pid}").json()["cobrancas"])

    # "Cobrar" sends the charge's own copia e cola
    assert api.post(f"/api/charges/{cid}/cobrar", json={}).status_code == 200
    with _no(slug):
        msg = db.value("SELECT texto FROM outbox WHERE patient_id = ? AND origem = 'cobranca' ORDER BY id DESC LIMIT 1", pid)
    assert x["copia_cola"] in msg and "confirmado sozinho" in msg and falso.chamadas == []

    # a second charge of the same patient: the same customer at Asaas
    outra = _cobranca(api, pid, "2026-10-12")
    assert pac.post(f"/api/charges/{outra}/pix", json={}).json()["estado"] == "aguardando"
    assert falso.caminhos("POST") == ["/payments"] and falso.chamadas[0][3]["customer"] == "cus_000001" and falso.chamadas[0][3]["dueDate"] == "2026-10-12"


def test_sem_cpf_o_portal_pede_e_guarda(falso):
    api, slug = _psi("asaas-cpf@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Caio Reis")
    cid = _cobranca(api, pid)
    pac = _acesso(api, slug, pid, "caio-cpf@exemplo.com.br")
    falso.chamadas.clear()
    x = pac.post(f"/api/charges/{cid}/pix", json={}).json()
    assert x["estado"] == "sem_cpf" and x["campo"] == "cpf" and x["pagador"] == "Caio Reis" and falso.chamadas == []
    assert pac.patch(f"/api/patients/{pid}", json={"cpf": "123.456.789-00"}).status_code == 422
    assert pac.patch(f"/api/patients/{pid}", json={"cpf": cpf("111444777")}).status_code == 200
    assert pac.post(f"/api/charges/{cid}/pix", json={}).json()["estado"] == "aguardando"

    # a minor: the legal guardian pays, with their own CPF
    menor = _paciente(api, "Davi Lima", cpf=cpf("222333444"))
    assert api.patch(f"/api/patients/{menor}", json={"responsavel_nome": "Rita Lima"}).status_code == 200
    c2 = _cobranca(api, menor)
    x = api.post(f"/api/charges/{c2}/pix", json={}).json()
    assert x["estado"] == "aguardando"  # the patient's own CPF while the guardian's is missing
    c3 = _cobranca(api, menor, "2026-10-08")
    assert api.patch(f"/api/patients/{menor}", json={"responsavel_cpf": cpf("555666777")}).status_code == 200
    falso.chamadas.clear()
    assert api.post(f"/api/charges/{c3}/pix", json={}).json()["estado"] == "aguardando"
    assert falso.chamadas[0][3]["name"] == "Rita Lima" and falso.chamadas[0][3]["cpfCnpj"] == cpf("555666777")


def test_erro_do_asaas_e_codigo_vencido(falso):
    api, slug = _psi("asaas-erro@exemplo.com.br")
    _conectar(api)
    cid = _cobranca(api, _paciente(api, "Eva Prado", cpf=cpf("321654987")))
    falso.falhar = {"/payments": 400}
    x = api.post(f"/api/charges/{cid}/pix", json={}).json()
    assert x["estado"] == "erro" and x["mensagem"] == "Não foi possível."
    falso.falhar = {}
    assert api.post(f"/api/charges/{cid}/pix", json={}).json()["estado"] == "aguardando"
    # the code expired (a QR without a Pix key at Asaas lasts the day): the next visit gets a valid one
    with _no(slug), db.tx() as c:
        c.execute("UPDATE asaas_pix SET expira_em = '2026-10-05T12:00' WHERE charge_id = ?", (cid,))
    assert api.get(f"/api/charges/{cid}/pix").json()["estado"] == "expirado"
    falso.chamadas.clear()
    assert api.post(f"/api/charges/{cid}/pix", json={}).json()["estado"] == "aguardando"
    assert falso.caminhos() == ["/payments/pay_000001/pixQrCode"]  # the same payment, its code asked again


# ------------------------------------------------------------------ paid by itself
def test_webhook_marca_pago_uma_vez(falso):
    api, slug = _psi("asaas-aviso@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Gil Matos", cpf=cpf("147258369"), email="gil@exemplo.com.br")
    cid = _cobranca(api, pid)
    pac = _acesso(api, slug, pid, "gil-aviso@exemplo.com.br")
    pac.post(f"/api/charges/{cid}/pix", json={})
    token = _token(falso)
    pago = _evento("evt_1&1", "PAYMENT_RECEIVED", "pay_000001")

    assert _aviso(api, slug, "x" * 43, pago).status_code == 401
    assert _aviso(api, slug, token, pago, cabecalho=False).status_code == 401
    assert _aviso(api, "consultorio-que-nao-existe", token, pago).status_code == 401
    with _no(slug):
        assert db.value("SELECT pago_em FROM charges WHERE id = ?", cid) is None

    r = _aviso(TestClient(main.app), slug, token, pago)  # Asaas has no cookie: the route is public, the token is the check
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert _aviso(api, slug, token, pago).json()["repetido"] is True
    assert _aviso(api, slug, token, _evento("evt_2&1", "PAYMENT_CONFIRMED", "pay_000001")).status_code == 200
    assert _aviso(api, slug, token, _evento("evt_3&1", "PAYMENT_RECEIVED", "pay_999999")).status_code == 200  # not a charge of here
    assert _aviso(api, slug, token, _evento("evt_4&1", "PAYMENT_CREATED", "pay_000001")).status_code == 200
    assert _aviso(api, slug, token, b"isso nao e json").status_code == 200
    with _no(slug):
        ch = db.row("SELECT pago_em, forma, pago_via, asaas_status, recibo_em FROM charges WHERE id = ?", cid)
        assert ch["pago_em"] == "2026-10-05T13:00" and ch["forma"] == "pix" and ch["pago_via"] == "asaas" and ch["recibo_em"]
        assert ch["asaas_status"] in asaas.PAGO  # the later PAYMENT_CREATED does not take it back
        assert db.value("SELECT COUNT(*) FROM activity WHERE texto LIKE '%pelo Pix automático%'") == 1
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'recibo'", pid) == 1
    x = pac.get(f"/api/charges/{cid}/pix").json()
    assert x["estado"] == "pago" and x["automatico"] is True
    linha = next(c for c in api.get("/api/cobrancas?filtro=pagas").json()["linhas"] if c["id"] == cid)
    assert linha["pago_via"] == "asaas" and linha["status"] == "pago"

    # undone by the psychologist: the charge forgets that payment, and a late notice of it changes nothing
    assert api.post(f"/api/charges/{cid}/desfazer", json={}).status_code == 200
    assert _aviso(api, slug, token, _evento("evt_5&1", "PAYMENT_RECEIVED", "pay_000001")).status_code == 200
    with _no(slug):
        assert db.row("SELECT pago_em, pago_via, asaas_id FROM charges WHERE id = ?", cid) == {"pago_em": None, "pago_via": "", "asaas_id": ""}


def test_sem_aviso_o_minuto_e_a_tela_conferem(falso, monkeypatch):
    api, slug = _psi("asaas-poll@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Ivo Nunes", cpf=cpf("963852741"))
    a, b, velho = _cobranca(api, pid), _cobranca(api, pid, "2026-10-06"), _cobranca(api, pid, "2026-10-07")
    for cid in (a, b, velho):
        assert api.post(f"/api/charges/{cid}/pix", json={}).json()["estado"] == "aguardando"
    with _no(slug), db.tx() as c:  # one made 4 days ago: past the window the minute looks at
        c.execute("UPDATE asaas_pix SET criado_em = '2026-10-01T13:00:00', visto_em = '2026-10-01T13:00:00' WHERE charge_id = ?", (velho,))
    for p in falso.pagamentos.values():
        p["status"] = "RECEIVED"  # paid in the bank's app; no notice comes
    falso.chamadas.clear()

    with _no(slug):
        asaas.vigiar()
    assert falso.chamadas == []  # each was just made: the next ask is 10 minutes later
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:11")
    with _no(slug):
        asaas.vigiar()
        asaas.vigiar()  # once more in the same minute: nothing asked twice
        pagos = {r["id"]: r for r in db.rows("SELECT id, pago_em, pago_via FROM charges WHERE id IN (?, ?, ?)", a, b, velho)}
        assert db.value("SELECT COUNT(*) FROM activity WHERE texto LIKE '%pelo Pix automático%'") == 2
    assert sorted(falso.caminhos()) == ["/payments/pay_000001", "/payments/pay_000002"]
    assert pagos[a]["pago_via"] == pagos[b]["pago_via"] == "asaas" and pagos[velho]["pago_em"] is None

    # the screen the patient waits on asks Asaas itself, at most every 30 seconds
    c = _cobranca(api, pid, "2026-10-08")
    assert api.post(f"/api/charges/{c}/pix", json={}).json()["estado"] == "aguardando"
    falso.pagamentos["pay_000004"]["status"] = "RECEIVED"
    falso.chamadas.clear()
    assert api.get(f"/api/charges/{c}/pix").json()["estado"] == "aguardando" and falso.chamadas == []
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:12")
    assert api.get(f"/api/charges/{c}/pix").json()["estado"] == "pago"
    assert falso.caminhos() == ["/payments/pay_000004"]


# ------------------------------------------------------------------ paid by hand, cancelled, a new value
def test_recebi_e_cancelar_tiram_o_pix_do_asaas(falso):
    api, slug = _psi("asaas-manual@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Lia Rocha", cpf=cpf("741852963"))
    a, b, c = _cobranca(api, pid), _cobranca(api, pid, "2026-10-06"), _cobranca(api, pid, "2026-10-07")
    for cid in (a, b, c):
        api.post(f"/api/charges/{cid}/pix", json={})
    falso.chamadas.clear()

    assert api.post(f"/api/charges/{a}/pagar", json={"forma": "dinheiro"}).json()["status"] == "pago"
    assert api.post(f"/api/charges/{b}/cancelar", json={}).json()["status"] == "cancelada"
    assert falso.caminhos("DELETE") == ["/payments/pay_000001", "/payments/pay_000002"]
    assert falso.pagamentos["pay_000001"]["deleted"] and falso.pagamentos["pay_000002"]["deleted"]
    with _no(slug):
        assert db.value("SELECT asaas_status FROM charges WHERE id = ?", a) == "DELETED"
        assert db.value("SELECT pago_via FROM charges WHERE id = ?", a) == ""

    # a new value: the old Pix goes and a new one charges the new value
    assert api.patch(f"/api/charges/{c}", json={"valor": 250}).status_code == 200
    falso.chamadas.clear()
    x = api.post(f"/api/charges/{c}/pix", json={}).json()
    assert x["estado"] == "aguardando" and x["valor"] == 250
    assert falso.caminhos() == ["/payments/pay_000003", "/payments", "/payments/pay_000004/pixQrCode"]
    assert falso.pagamentos["pay_000003"]["deleted"] and falso.chamadas[1][3]["value"] == 250

    # Asaas refuses to remove it because it was paid a moment ago: the charge cancelled meanwhile gets an alert
    d = _cobranca(api, pid, "2026-10-09")
    api.post(f"/api/charges/{d}/pix", json={})
    falso.pagamentos["pay_000005"]["status"] = "RECEIVED"
    assert api.post(f"/api/charges/{d}/cancelar", json={}).status_code == 200
    with _no(slug):
        assert db.value("SELECT asaas_status FROM charges WHERE id = ?", d) == "RECEIVED"
        assert db.value("SELECT COUNT(*) FROM alerts WHERE titulo = 'Pix recebido numa cobrança cancelada'") == 1
        assert db.value("SELECT pago_em FROM charges WHERE id = ?", d) is None


def test_pacote_pago_a_mao_o_minuto_tira_o_pix(falso, monkeypatch):
    api, slug = _psi("asaas-pacote@exemplo.com.br")
    _conectar(api)
    pid = _paciente(api, "Noa Dias", cpf=cpf("852963741"))
    a = _cobranca(api, pid)
    api.post(f"/api/charges/{a}/pix", json={})
    assert api.post("/api/cobrancas/receber", json={"ids": [a], "forma": "transferencia"}).status_code == 200
    falso.chamadas.clear()
    with _no(slug):
        asaas.vigiar()
    assert falso.chamadas == []  # tried at most every 10 minutes
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:11")
    with _no(slug):
        asaas.vigiar()
        assert db.value("SELECT asaas_status FROM charges WHERE id = ?", a) == "DELETED"
    assert falso.caminhos() == ["/payments/pay_000001"] and falso.pagamentos["pay_000001"]["deleted"]


# ------------------------------------------------------------------ who may see what
def test_paciente_nao_alcanca_a_cobranca_de_outro(falso):
    api, slug = _psi("asaas-dono@exemplo.com.br")
    _conectar(api)
    ana, bia = _paciente(api, "Ana Dona", cpf=cpf("159753486")), _paciente(api, "Bia Outra", cpf=cpf("357951468"))
    da_bia = _cobranca(api, bia)
    pac = _acesso(api, slug, ana, "ana-dona@exemplo.com.br")
    falso.chamadas.clear()
    assert pac.post(f"/api/charges/{da_bia}/pix", json={}).status_code == 403
    assert pac.get(f"/api/charges/{da_bia}/pix").status_code == 403
    assert pac.get("/api/asaas").status_code == 403
    assert pac.post("/api/asaas/conectar", json={"chave": SANDBOX}).status_code == 403
    assert pac.post("/api/asaas/desconectar", json={}).status_code == 403
    assert TestClient(main.app).post(f"/api/charges/{da_bia}/pix", json={}).status_code == 401
    assert falso.chamadas == []


def test_sem_asaas_o_pix_estatico_fica_como_era(falso):
    api, slug = _psi("asaas-nao@exemplo.com.br")
    pid = _paciente(api, "Rui Alves", cpf=cpf("258147369"))
    cid = _cobranca(api, pid)
    pac = _acesso(api, slug, pid, "rui-nao@exemplo.com.br")
    assert pac.post(f"/api/charges/{cid}/pix", json={}).json() == {"modo": "estatico"}
    assert pac.get(f"/api/charges/{cid}/pix").json() == {"modo": "estatico"}
    assert api.post(f"/api/charges/{cid}/cobrar", json={}).status_code == 200
    with _no(slug):
        msg = db.value("SELECT texto FROM outbox WHERE patient_id = ? AND origem = 'cobranca'", pid)
    assert "para a chave helena@exemplo.com.br" in msg
    assert pac.post(f"/api/charges/{cid}/pagar", json={}).json()["informado"] is True  # "Avisar que paguei": the psychologist confirms
    assert api.post(f"/api/charges/{cid}/pagar", json={"forma": "pix"}).json()["status"] == "pago"
    with _no(slug):
        ch = db.row("SELECT forma, pago_via, asaas_id FROM charges WHERE id = ?", cid)
        asaas.vigiar()
    assert ch == {"forma": "pix", "pago_via": "", "asaas_id": ""}
    assert _aviso(api, slug, "x" * 43, _evento("evt_1&1", "PAYMENT_RECEIVED", "pay_000001")).status_code == 401
    assert falso.chamadas == []  # Asaas never called
