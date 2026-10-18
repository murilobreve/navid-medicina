"""Where the session happens (Navid's room or Google Meet) and the WhatsApp message, through the API.
Google is never reached: video._rede is replaced by a fake that answers like Google does."""
import base64
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app import central, db, main, video

EMAIL = "video@exemplo.com.br"
SLUG = {}
REFRESH = "1//refresh-de-teste-QUE-NAO-PODE-FICAR-EM-CLARO"


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "crp": "06/112233", "email": EMAIL, "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["v"] = r.json()["slug"]
        yield c


@pytest.fixture(autouse=True)
def limpo():
    video._acessos.clear()
    yield
    video._acessos.clear()


class Google:
    """Answers like Google: the token endpoint, the Meet API and revoke. `falhar` makes the Meet API fail."""

    def __init__(self, falhar: int | None = None, grant: bool = True):
        self.chamadas: list[tuple[str, str, dict | None, dict | None, str | None]] = []
        self.falhar, self.grant, self.n = falhar, grant, 0

    def __call__(self, metodo, url, form=None, corpo=None, token=None):
        self.chamadas.append((metodo, url, form, corpo, token))
        if url == video.GOOGLE_TOKEN and (form or {}).get("grant_type") == "authorization_code":
            meio = base64.urlsafe_b64encode(json.dumps({"email": "helena.prado@gmail.com"}).encode()).decode().rstrip("=")
            return 200, {"access_token": "ya29.acesso", "expires_in": 3599, "refresh_token": REFRESH, "token_type": "Bearer",
                         "scope": f"openid {video.ESCOPO_MEET} https://www.googleapis.com/auth/userinfo.email", "id_token": f"x.{meio}.y"}
        if url == video.GOOGLE_TOKEN:
            if not self.grant:
                return 400, {"error": "invalid_grant", "error_description": "Token has been expired or revoked."}
            assert form["refresh_token"] == REFRESH
            return 200, {"access_token": "ya29.novo", "expires_in": 3599}
        if url == video.MEET_SPACES:
            if self.falhar:
                return self.falhar, {"error": {"code": self.falhar}}
            self.n += 1
            return 200, {"name": f"spaces/sala{self.n}", "meetingUri": f"https://meet.google.com/abc-defg-hi{chr(96 + self.n)}",
                         "meetingCode": "abc-defg-hij", "config": corpo["config"]}
        if url == video.GOOGLE_REVOKE:
            return 200, {}
        raise AssertionError(url)

    def criadas(self):
        return [c for c in self.chamadas if c[1] == video.MEET_SPACES]


@pytest.fixture
def google(monkeypatch):
    monkeypatch.setenv("NAVID_GOOGLE_CLIENT_ID", "cliente-teste.apps.googleusercontent.com")
    monkeypatch.setenv("NAVID_GOOGLE_CLIENT_SECRET", "segredo-do-cliente")
    g = Google()
    monkeypatch.setattr(video, "_rede", g)
    return g


def _paciente(api, nome: str, telefone: str = "11987654321") -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": telefone, "demanda": "Ansiedade no trabalho"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _sessao(api, pid: int, inicio: str, repetir: int = 1) -> list[int]:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "repetir": repetir})
    assert r.status_code == 200, r.text
    return r.json()["ids"]


def _conectar(api, google) -> None:
    url = api.get("/api/google/conectar").json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    r = api.get(f"/api/google/retorno?code=4/codigo&state={state}", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"].endswith("google=ok")


def _desligar(api):
    assert api.post("/api/google/desconectar", json={}).status_code == 200
    assert api.put("/api/video", json={"video": "navid", "meet_link": ""}).status_code == 200


# ------------------------------------------------------------------ the pasted link
@pytest.mark.parametrize("colado, certo", [
    ("https://meet.google.com/abc-defg-hij", "https://meet.google.com/abc-defg-hij"),
    ("meet.google.com/ABC-DEFG-HIJ", "https://meet.google.com/abc-defg-hij"),
    ("  http://meet.google.com/abc-defg-hij/  ", "https://meet.google.com/abc-defg-hij"),
    ("https://meet.google.com/abc-defg-hij?authuser=0&hs=122", "https://meet.google.com/abc-defg-hij"),
    ("https://meet.google.com/abc-defg-hij?", "https://meet.google.com/abc-defg-hij"),
    ("", ""),
])
def test_link_bom_e_normalizado(colado, certo):
    assert video.normalizar_meet(colado) == certo


@pytest.mark.parametrize("colado", [
    "https://meet.google.com/new", "meet.google.com/new?hs=180", "g.co/meet/abc-defg-hij", "https://g.co/meet",
    "https://zoom.us/j/123456789", "https://meet.google.com.golpe.com/abc-defg-hij", "https://golpe.com/meet.google.com/abc-defg-hij",
    "https://meet.google.com/abcd-efg-hij", "https://meet.google.com/lookup/apelido", "javascript:alert(1)",
])
def test_link_ruim_recusado(colado):
    with pytest.raises(HTTPException) as e:
        video.normalizar_meet(colado)
    assert e.value.status_code == 422


def test_sala_fixa_valida_pela_api(api):
    assert api.get("/api/video").json()["video"] == "navid"
    r = api.put("/api/video", json={"meet_link": "meet.google.com/new"})
    assert r.status_code == 422 and "meet.google.com/new" in r.json()["detail"]
    assert api.put("/api/video", json={"meet_link": "https://outro.com/sala"}).status_code == 422
    assert api.put("/api/video", json={"video": "zoom"}).status_code == 422
    r = api.put("/api/video", json={"video": "meet", "meet_link": "Meet.Google.com/QWE-RTYU-IOP?pli=1"}).json()
    assert r["video"] == "meet" and r["meet_link"] == "https://meet.google.com/qwe-rtyu-iop"
    _desligar(api)


# ------------------------------------------------------------------ which link counts
def test_link_da_sessao_proprio_fixo_ou_navid(api):
    pid = _paciente(api, "Bruna Teixeira")
    aid = _sessao(api, pid, "2026-10-07T09:00")[0]
    sala = lambda: api.get(f"/api/appointments/{aid}/meet").json()["sala"]  # noqa: E731
    assert sala() == {"tipo": "navid", "link": "", "origem": "navid", "falta_meet": False}
    api.put("/api/video", json={"video": "meet"})
    assert sala()["tipo"] == "navid" and sala()["falta_meet"]          # on Meet without any link yet: the screens say so
    api.put("/api/video", json={"meet_link": "meet.google.com/fix-oooo-sal"})
    assert sala() == {"tipo": "meet", "link": "https://meet.google.com/fix-oooo-sal", "origem": "fixo"}
    r = api.put(f"/api/appointments/{aid}/meet", json={"link": "meet.google.com/new"})
    assert r.status_code == 422
    r = api.put(f"/api/appointments/{aid}/meet", json={"link": "https://meet.google.com/mmm-nnnn-ooo"}).json()
    assert r["sala"] == {"tipo": "meet", "link": "https://meet.google.com/mmm-nnnn-ooo", "origem": "manual"}  # the session's own wins
    api.put("/api/video", json={"video": "navid"})
    assert sala()["link"] == "https://meet.google.com/mmm-nnnn-ooo"   # still its own, even back on Navid's room
    api.put(f"/api/appointments/{aid}/meet", json={"link": ""})
    assert sala()["tipo"] == "navid"                                    # the fixed room counts only on Meet
    api.put("/api/video", json={"video": "meet"})
    assert sala()["origem"] == "fixo"
    _desligar(api)


def test_paciente_ve_o_link_so_das_proprias_sessoes(api):
    a, b = _paciente(api, "Carla Mendes"), _paciente(api, "Diego Ramos")
    sa, sb = _sessao(api, a, "2026-10-08T10:00")[0], _sessao(api, b, "2026-10-08T11:00")[0]
    api.put(f"/api/appointments/{sa}/meet", json={"link": "meet.google.com/ccc-aaaa-rla"})
    api.put(f"/api/appointments/{sb}/meet", json={"link": "meet.google.com/ddd-iiii-ego"})
    token = api.post(f"/api/patients/{a}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['v']}/convites/{token}", json={"email": "carla@exemplo.com.br", "senha": "carla-1234"}).status_code == 200
        mine = pac.get(f"/api/patients/{a}").json()
        s = next(x for x in mine["sessoes"] if x["id"] == sa)
        assert s["sala"] == {"tipo": "meet", "link": "https://meet.google.com/ccc-aaaa-rla", "origem": "manual"}
        assert "meet_espaco" not in s and "rascunho" not in s
        assert "ddd-iiii-ego" not in json.dumps(mine)
        assert pac.get(f"/api/patients/{b}").status_code == 403
        assert pac.get(f"/api/appointments/{sb}/meet").status_code == 403
        assert pac.put(f"/api/appointments/{sa}/meet", json={"link": ""}).status_code == 403
        assert pac.get(f"/api/patients/{b}/whatsapp").status_code == 403
        assert pac.get("/api/video").status_code == 403
        # what the patient's own changes answer carries the room too, and never another session's
        r = pac.patch(f"/api/appointments/{sa}", json={"status": "confirmada"}).json()
        assert r["sala"]["link"] == "https://meet.google.com/ccc-aaaa-rla" and "meet_espaco" not in r


# ------------------------------------------------------------------ connecting Google
def test_sem_credenciais_a_opcao_fica_desligada(api, monkeypatch):
    monkeypatch.delenv("NAVID_GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("NAVID_GOOGLE_CLIENT_SECRET", raising=False)
    assert api.get("/api/video").json()["google"]["disponivel"] is False
    r = api.get("/api/google/conectar")
    assert r.status_code == 409 and "ainda não foi ligada" in r.json()["detail"]


def test_url_do_google_tem_state_e_escopo(api, google):
    assert api.get("/api/video").json()["google"] == {"disponivel": True, "conectado": False, "expirado": False, "email": "", "conectado_em": None}
    url = urlparse(api.get("/api/google/conectar").json()["url"])
    q = {k: v[0] for k, v in parse_qs(url.query).items()}
    assert f"{url.scheme}://{url.netloc}{url.path}" == video.GOOGLE_AUTH
    assert len(q["state"]) >= 30 and q["client_id"] == "cliente-teste.apps.googleusercontent.com"
    assert video.ESCOPO_MEET in q["scope"].split() and "email" in q["scope"].split()
    assert q["access_type"] == "offline" and q["prompt"] == "consent" and q["include_granted_scopes"] == "true"
    assert q["redirect_uri"] == "http://testserver/api/google/retorno" and q["response_type"] == "code"
    assert "segredo-do-cliente" not in url.geturl()
    outra = parse_qs(urlparse(api.get("/api/google/conectar").json()["url"]).query)["state"][0]
    assert outra != q["state"]                                           # a new one each time


def test_retorno_com_state_errado_e_recusado(api, google):
    api.get("/api/google/conectar")
    r = api.get("/api/google/retorno?code=4/codigo&state=inventado", follow_redirects=False)
    assert r.status_code == 303 and "google=erro" in r.headers["location"]
    assert google.chamadas == []                                         # the code never even reached Google
    assert api.get("/api/video").json()["google"]["conectado"] is False
    assert api.get("/api/google/retorno?code=4/codigo", follow_redirects=False).headers["location"].endswith("google=erro&motivo=estado")
    # an account from another consultório cannot finish this one's connection
    url = api.get("/api/google/conectar").json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    with TestClient(main.app) as outro:
        assert outro.post("/api/auth/criar-consultorio", json={"nome": "Outra Psi", "email": "video-outra@exemplo.com.br", "senha": "senha-forte-1"}).status_code == 200
        r = outro.get(f"/api/google/retorno?code=4/codigo&state={state}", follow_redirects=False)
        assert "google=erro" in r.headers["location"] and outro.get("/api/video").json()["google"]["conectado"] is False
    assert google.chamadas == []


def test_retorno_certo_guarda_a_conta_com_o_token_cifrado(api, google, monkeypatch):
    url = api.get("/api/google/conectar").json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]
    r = api.get(f"/api/google/retorno?code=4/codigo&state={state}", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/configuracoes?aba=atendimento&google=ok"
    troca = google.chamadas[0]
    assert troca[1] == video.GOOGLE_TOKEN and troca[2]["code"] == "4/codigo" and troca[2]["redirect_uri"] == "http://testserver/api/google/retorno"
    v = api.get("/api/video").json()
    assert v["video"] == "meet" and v["google"]["conectado"] and v["google"]["email"] == "helena.prado@gmail.com"
    assert REFRESH not in json.dumps(v)
    arq = central.caminho(SLUG["v"])
    with db.usar(arq):
        guardado = json.loads(db.value("SELECT google FROM profile WHERE id = 1"))
        assert REFRESH not in json.dumps(guardado) and video._decifrar(guardado["token"]) == REFRESH
        assert "segredo-do-cliente" not in json.dumps(db.rows("SELECT * FROM profile")) + json.dumps(db.rows("SELECT * FROM meta"))
    for f in (Path(arq), Path(f"{arq}-wal")):
        if f.exists():
            assert REFRESH.encode() not in f.read_bytes()
    # the same answer twice: the state was used up
    r = api.get(f"/api/google/retorno?code=4/codigo&state={state}", follow_redirects=False)
    assert "google=erro" in r.headers["location"]
    # the server loses its credentials: the account kept is not "connected", and booking creates nothing
    monkeypatch.delenv("NAVID_GOOGLE_CLIENT_SECRET")
    g = api.get("/api/video").json()["google"]
    assert g["disponivel"] is False and g["conectado"] is False and g["email"] == "helena.prado@gmail.com"
    pid = _paciente(api, "Ícaro Moura")
    aid = _sessao(api, pid, "2026-10-15T09:00")[0]
    assert google.criadas() == [] and not any("Ícaro" in a["titulo"] for a in api.get("/api/alerts").json())
    assert api.get(f"/api/appointments/{aid}/meet").json()["sala"]["tipo"] == "navid"
    _desligar(api)


def test_criar_sala_pelo_google_grava_o_link(api, google):
    pid = _paciente(api, "Eduarda Lima")
    aid = _sessao(api, pid, "2026-10-09T15:00")[0]
    assert api.post(f"/api/appointments/{aid}/meet", json={}).status_code == 409     # not connected yet
    _conectar(api, google)
    api.put("/api/video", json={"meet_link": "meet.google.com/fix-oooo-sal"})
    r = api.post(f"/api/appointments/{aid}/meet", json={})
    assert r.status_code == 200, r.text
    assert r.json()["sala"] == {"tipo": "meet", "link": "https://meet.google.com/abc-defg-hia", "origem": "google"}
    metodo, url, _, corpo, token = google.criadas()[0]
    assert metodo == "POST" and corpo == {"config": {"accessType": "TRUSTED"}} and token == "ya29.acesso"
    with db.usar(central.caminho(SLUG["v"])):
        a = db.row("SELECT meet_link, meet_origem, meet_espaco FROM appointments WHERE id = ?", aid)
    assert a == {"meet_link": "https://meet.google.com/abc-defg-hia", "meet_origem": "google", "meet_espaco": "spaces/sala1"}
    _desligar(api)


def test_marcar_sessao_com_google_conectado_cria_o_link(api, google):
    _conectar(api, google)
    pid = _paciente(api, "Fábio Nunes")
    ids = _sessao(api, pid, "2026-10-12T16:00", repetir=3)
    assert len(ids) == 3 and len(google.criadas()) == 1                  # one room for the series
    salas = [api.get(f"/api/appointments/{i}/meet").json()["sala"] for i in ids]
    assert {s["link"] for s in salas} == {"https://meet.google.com/abc-defg-hia"} and all(s["origem"] == "google" for s in salas)
    # with a fixed room nothing is created: the fixed one is the link
    api.put("/api/video", json={"meet_link": "meet.google.com/fix-oooo-sal"})
    outra = _sessao(api, pid, "2026-10-13T08:00")[0]
    assert len(google.criadas()) == 1 and api.get(f"/api/appointments/{outra}/meet").json()["sala"]["origem"] == "fixo"
    _desligar(api)


def test_se_o_google_falha_a_sessao_e_marcada_mesmo_assim(api, google):
    _conectar(api, google)
    google.falhar = 500
    pid = _paciente(api, "Gabriela Souza")
    aid = _sessao(api, pid, "2026-10-14T10:00")[0]
    sala = api.get(f"/api/appointments/{aid}/meet").json()["sala"]
    assert sala["tipo"] == "navid" and sala["falta_meet"]
    assert any(a["titulo"] == "Sessão de Gabriela sem link do Meet" and a["patient_id"] == pid for a in api.get("/api/alerts").json())
    r = api.post(f"/api/appointments/{aid}/meet", json={})
    assert r.status_code == 502 and "Google" in r.json()["detail"]
    # Google's testing mode ends after 7 days: invalid_grant -> "reconectar", and booking still works
    google.falhar, google.grant = None, False
    video._acessos.clear()
    aid2 = _sessao(api, pid, "2026-10-21T10:00")[0]
    v = api.get("/api/video").json()["google"]
    assert v["expirado"] and not v["conectado"]
    assert api.get(f"/api/appointments/{aid2}/meet").json()["sala"]["tipo"] == "navid"
    r = api.post(f"/api/appointments/{aid2}/meet", json={})
    assert r.status_code == 409 and "Reconecte" in r.json()["detail"]
    _desligar(api)


def test_desconectar_limpa(api, google):
    _conectar(api, google)
    r = api.post("/api/google/desconectar", json={}).json()
    assert r["google"]["conectado"] is False and r["google"]["email"] == ""
    revoga = [c for c in google.chamadas if c[1] == video.GOOGLE_REVOKE]
    assert revoga and revoga[0][2] == {"token": REFRESH}
    with db.usar(central.caminho(SLUG["v"])):
        assert db.value("SELECT google FROM profile WHERE id = 1") == "{}"
    assert video._acessos == {}
    _desligar(api)


# ------------------------------------------------------------------ the WhatsApp message
def test_mensagem_do_whatsapp(api):
    pid = _paciente(api, "Helena Castro")
    w = api.get(f"/api/patients/{pid}/whatsapp").json()
    assert w["whatsapp"] == "5511987654321" and w["primeiro_nome"] == "Helena" and w["psicologo"] == "Helena Prado"
    m = {x["chave"]: x for x in w["modelos"]}
    assert list(m) == ["proxima", "convite", "boas-vindas", "lembrete", "livre"]
    assert w["sessao"] is None and m["proxima"]["indisponivel"] and m["proxima"]["texto"] == ""
    assert "{convite}" in m["convite"]["texto"] and "{convite}" in m["boas-vindas"]["texto"] and m["livre"]["texto"] == "Oi, Helena! "
    aid = _sessao(api, pid, "2026-10-06T14:00")[0]
    api.put(f"/api/appointments/{aid}/meet", json={"link": "meet.google.com/hhh-eeee-lll"})
    w = api.get(f"/api/patients/{pid}/whatsapp").json()
    m = {x["chave"]: x for x in w["modelos"]}
    assert w["sessao"]["id"] == aid and w["sessao"]["quando"] == "amanhã às 14:00"
    assert m["proxima"]["texto"].startswith("Oi, Helena! Aqui é Helena Prado. Nossa próxima sessão é amanhã às 14:00, pelo Google Meet:\nhttps://meet.google.com/hhh-eeee-lll\n")
    assert m["lembrete"]["texto"] == "Oi, Helena! Passando para lembrar da nossa sessão amanhã às 14:00. O link do Meet é este:\nhttps://meet.google.com/hhh-eeee-lll\nAté lá!"
    assert "pedir para entrar" in m["proxima"]["texto"] and "https://meet.google.com/hhh-eeee-lll" in m["lembrete"]["texto"]
    assert not any("Ansiedade" in x["texto"] for x in w["modelos"])        # never anything clinical
    # Navid's room: the link is the patient's access (an invite while there is no account)
    api.put(f"/api/appointments/{aid}/meet", json={"link": ""})
    m = {x["chave"]: x for x in api.get(f"/api/patients/{pid}/whatsapp?sessao={aid}").json()["modelos"]}
    assert m["proxima"]["nome"] == "Link desta sessão" and "{convite}" in m["proxima"]["texto"] and "meet.google" not in m["proxima"]["texto"]
    assert api.get(f"/api/patients/{pid}/whatsapp?sessao=999999").status_code == 404
    fora = _paciente(api, "Inês Duarte", "+351912345678")
    assert api.get(f"/api/patients/{fora}/whatsapp").json()["whatsapp"] == "351912345678"
    assert video.numero_whatsapp("1187654321") == "551187654321" and video.numero_whatsapp("123") == "" and video.numero_whatsapp("") == ""
