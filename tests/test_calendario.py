"""The agenda as a calendar subscription: a private .ics link for Google Agenda, the iPhone and Outlook. The feed is
valid RFC 5545 (CRLF, lines folded at 75 octets, text escaped), carries the sessions with the patient's initials only,
cancelled ones flagged, the psychologist's events and blocks, and nothing clinical. A wrong token is a plain 404, a new
link kills the old one, and a patient can't make one. The clock is Monday, 2026-10-05, 13:00 (Brasília)."""
import hashlib
import logging
import re
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from app import calendario, central, db, main

SLUG: dict[str, str] = {}
NOME_CONSULTORIO = "Consultório Ana Beatriz Conceição, Psicologia e Psicoterapia para adultos"


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Ana Beatriz", "email": "calendario@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        assert c.put("/api/profile", json={"nome_consultorio": NOME_CONSULTORIO, "duracao": 45}).status_code == 200
        yield c


def paciente(api, nome: str) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "demanda": "Ansiedade generalizada", "frequencia": "semanal"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def sessao_direta(pid: int, inicio: str, status: str = "realizada") -> int:
    with consultorio():
        with db.tx() as c:
            return c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, ?)", (pid, inicio, status)).lastrowid


def ler(raw: bytes) -> tuple[dict, list[dict]]:
    """A strict reading of the feed: CRLF only, 75 octets per physical line, folding undone, every BEGIN closed.
    Returns the calendar's properties and its events, each property a list of (params, value unescaped)."""
    assert raw.endswith(b"\r\n")
    assert b"\n" not in raw.replace(b"\r\n", b"") and b"\r" not in raw.replace(b"\r\n", b"")
    for linha in raw.split(b"\r\n")[:-1]:
        assert len(linha) <= 75, linha
        linha.decode("utf-8")  # folding never cuts a character in half
    texto = re.sub(r"\r\n[ \t]", "", raw.decode("utf-8"))

    def valor(v: str) -> str:
        return re.sub(r"\\([\\;,nN])", lambda m: "\n" if m.group(1) in "nN" else m.group(1), v)

    cal: dict = {}
    eventos: list[dict] = []
    pilha: list[str] = []
    atual = cal
    for linha in texto.split("\r\n")[:-1]:
        nome_params, _, v = linha.partition(":")
        nome, *params = nome_params.split(";")
        if nome == "BEGIN":
            pilha.append(v)
            if v == "VEVENT":
                atual = {}
            continue
        if nome == "END":
            assert pilha.pop() == v
            if v == "VEVENT":
                eventos.append(atual)
                atual = cal
            continue
        atual.setdefault(nome, []).append((";".join(params), valor(v)))
    assert pilha == []
    return cal, eventos


def um(ev: dict, prop: str) -> str:
    assert len(ev[prop]) == 1, prop
    return ev[prop][0][1]


def test_dobrar_e_escapar():
    longa = "SUMMARY:" + "ç" * 100 + "x" * 30
    dobrada = calendario._dobrar(longa)
    partes = dobrada.split("\r\n")
    assert all(len(p.encode()) <= 75 for p in partes) and all(p.startswith(" ") for p in partes[1:])
    assert "".join(p[1:] if i else p for i, p in enumerate(partes)) == longa
    assert calendario._dobrar("UID:curta") == "UID:curta"
    assert calendario._texto("a,b;c\\d\ne\r\nf\x07") == "a\\,b\\;c\\\\d\\ne\\nf"
    assert calendario.iniciais("Ana Clara Ribeiro") == "A. R." and calendario.iniciais("Bruno de Souza") == "B. S."
    assert calendario.iniciais("Íris") == "Í." and calendario.iniciais("  ") == ""
    assert calendario.titulo_sessao("Ana Clara Ribeiro", "nome") == "Sessão · Ana" and calendario.titulo_sessao("Ana", "sessao") == "Sessão"


def test_o_feed_e_um_ics_valido_com_iniciais_so(api):
    ana = paciente(api, "Ana Clara Ribeiro")
    bruno = paciente(api, "Bruno de Souza Lima")
    # booked through the screens: the profile's 45 minutes
    marcada = api.post("/api/appointments", json={"patient_id": ana, "inicio": "2026-10-07T10:00"}).json()["ids"][0]
    cancelada = api.post("/api/appointments", json={"patient_id": bruno, "inicio": "2026-10-08T15:00"}).json()["ids"][0]
    assert api.patch(f"/api/appointments/{cancelada}", json={"status": "cancelada"}).status_code == 200
    passada = sessao_direta(ana, "2026-09-10T09:00")                  # 25 days ago: in
    antiga = sessao_direta(ana, "2026-08-20T09:00")                   # 46 days ago: out
    longe = sessao_direta(bruno, "2027-02-20T09:00", "agendada")      # 138 days ahead: out
    api.post(f"/api/patients/{ana}/notes", json={"texto": "Relato clínico que não pode sair do Navid.", "appointment_id": passada})
    # the psychologist's own: an event with characters to escape and a note, a weekly one with a day taken out, a
    # whole-day one, a reminder that doesn't hold the time, and a block
    sup = api.post("/api/eventos", json={"titulo": "Supervisão, grupo; sala 3 \\ B", "tipo": "pessoal", "inicio": "2026-10-06T18:00",
                                         "fim": "2026-10-06T19:30", "local": "Rua das Flores, 10", "notas": "Anotação particular do evento"}).json()["id"]
    yoga = api.post("/api/eventos", json={"titulo": "Yoga", "tipo": "pessoal", "inicio": "2026-10-05T07:00", "fim": "2026-10-05T08:00",
                                          "repete": "semanal", "repete_ate": "2026-10-26"}).json()["id"]
    assert api.delete(f"/api/eventos/{yoga}?dia=2026-10-12").status_code == 200
    congresso = api.post("/api/eventos", json={"titulo": "Congresso", "tipo": "consultorio", "dia_todo": True, "inicio": "2026-10-12",
                                               "fim": "2026-10-13"}).json()["id"]
    lembrete = api.post("/api/eventos", json={"titulo": "Pagar o CRP", "tipo": "lembrete", "inicio": "2026-10-09T09:00"}).json()["id"]
    bloqueio = api.post("/api/blocks", json={"inicio": "2026-10-09T14:00", "fim": "2026-10-09T17:00", "motivo": "Médico; exame, rotina"}).json()["id"]

    r = api.post("/api/calendario", json={})
    assert r.status_code == 200, r.text
    link = r.json()
    assert link["ativo"] and link["titulo"] == "iniciais" and link["caminho"].startswith(f"/api/agenda/{SLUG['a']}/")
    token = link["caminho"].rsplit("/", 1)[1].removesuffix(".ics")
    assert len(token) >= 43  # 32 random bytes

    anon = TestClient(main.app)  # Google's servers: no cookie
    f = anon.get(link["caminho"])
    assert f.status_code == 200, f.text
    assert f.headers["content-type"] == "text/calendar; charset=utf-8" and f.headers["cache-control"] == "no-store"
    assert anon.head(link["caminho"]).status_code == 200  # some calendar apps ask with HEAD first
    raw = f.content
    assert b"\r\n " in raw  # the long name was folded
    cal, eventos = ler(raw)
    assert um(cal, "VERSION") == "2.0" and um(cal, "X-WR-CALNAME") == NOME_CONSULTORIO and um(cal, "X-WR-TIMEZONE") == "America/Sao_Paulo"
    assert cal["REFRESH-INTERVAL"] == [("VALUE=DURATION", "PT1H")] and um(cal, "X-PUBLISHED-TTL") == "PT1H"
    assert "VTIMEZONE" not in raw.decode()  # every time is in UTC
    por_uid = {um(e, "UID"): e for e in eventos}
    dom = f"@{SLUG['a']}.navid"
    for e in eventos:
        assert re.fullmatch(r"\d{8}T\d{6}Z", um(e, "DTSTAMP"))

    s = por_uid[f"sessao-{marcada}{dom}"]
    assert um(s, "SUMMARY") == "Sessão · A. R." and um(s, "STATUS") == "CONFIRMED"
    assert um(s, "DTSTART") == "20261007T130000Z" and um(s, "DTEND") == "20261007T134500Z"  # 10h in Brasília, 45 minutes
    assert um(s, "URL") == f"http://testserver/agenda?semana=2026-10-05&sessao={marcada}" and um(s, "URL") in um(s, "DESCRIPTION")
    c = por_uid[f"sessao-{cancelada}{dom}"]
    assert um(c, "STATUS") == "CANCELLED" and um(c, "SUMMARY") == "Sessão · B. L."
    assert f"sessao-{passada}{dom}" in por_uid
    assert f"sessao-{antiga}{dom}" not in por_uid and f"sessao-{longe}{dom}" not in por_uid
    # nothing clinical and no full names
    texto = raw.decode()
    for proibido in ("Ribeiro", "Clara", "Souza", "Ansiedade", "Relato clínico", "Anotação particular"):
        assert proibido not in re.sub(r"\r\n[ \t]", "", texto), proibido

    e = por_uid[f"evento-{sup}-20261006{dom}"]
    assert um(e, "SUMMARY") == "Supervisão, grupo; sala 3 \\ B" and um(e, "LOCATION") == "Rua das Flores, 10"
    assert "SUMMARY:Supervisão\\, grupo\\; sala 3 \\\\ B" in re.sub(r"\r\n[ \t]", "", texto)
    assert um(e, "DTSTART") == "20261006T210000Z" and um(e, "DTEND") == "20261006T223000Z" and um(e, "TRANSP") == "OPAQUE"
    yogas = sorted(u for u in por_uid if u.startswith(f"evento-{yoga}-"))
    assert yogas == [f"evento-{yoga}-{d}{dom}" for d in ("20261005", "20261019", "20261026")]  # 12/10 was taken out
    g = por_uid[f"evento-{congresso}-20261012{dom}"]
    assert g["DTSTART"] == [("VALUE=DATE", "20261012")] and g["DTEND"] == [("VALUE=DATE", "20261014")]
    assert um(por_uid[f"evento-{lembrete}-20261009{dom}"], "TRANSP") == "TRANSPARENT"
    b = por_uid[f"bloqueio-{bloqueio}{dom}"]
    assert um(b, "SUMMARY") == "Médico; exame, rotina" and um(b, "DTSTART") == "20261009T170000Z" and um(b, "DTEND") == "20261009T200000Z"

    # only the hash is kept, and the screens never see it
    with consultorio():
        salvo = db.value("SELECT valor FROM meta WHERE chave = 'calendario'")
    assert hashlib.sha256(token.encode()).hexdigest() in salvo and token not in salvo
    perfil = api.get("/api/profile").text
    assert token not in perfil and hashlib.sha256(token.encode()).hexdigest() not in perfil
    estado = api.get("/api/calendario").json()
    assert estado["ativo"] and estado["criado_em"] == "2026-10-05T13:00" and "caminho" not in estado


def test_como_a_sessao_aparece(api):
    caminho = api.post("/api/calendario", json={}).json()["caminho"]
    anon = TestClient(main.app)

    def titulos() -> set[str]:
        return {um(e, "SUMMARY") for e in ler(anon.get(caminho).content)[1] if um(e, "UID").startswith("sessao-")}

    assert "Sessão · A. R." in titulos()
    assert api.put("/api/calendario", json={"titulo": "nome"}).json()["titulo"] == "nome"
    assert {"Sessão · Ana", "Sessão · Bruno"} <= titulos()
    assert api.put("/api/calendario", json={"titulo": "sessao"}).json()["titulo"] == "sessao"
    assert titulos() == {"Sessão"}
    assert api.put("/api/calendario", json={"titulo": "completo"}).status_code == 422
    assert api.put("/api/calendario", json={"titulo": "iniciais"}).status_code == 200


def test_token_errado_novo_link_e_desligar(api):
    caminho = api.post("/api/calendario", json={}).json()["caminho"]
    anon = TestClient(main.app)
    assert anon.get(caminho).status_code == 200
    token = caminho.rsplit("/", 1)[1].removesuffix(".ics")
    trocado = token[:-1] + ("A" if token[-1] != "A" else "B")
    errado = anon.get(f"/api/agenda/{SLUG['a']}/{trocado}.ics")
    sem_consultorio = anon.get(f"/api/agenda/nao-existe-mesmo/{token}.ics")
    curto = anon.get(f"/api/agenda/{SLUG['a']}/abc.ics")
    assert errado.status_code == sem_consultorio.status_code == curto.status_code == 404
    assert errado.json() == sem_consultorio.json() == curto.json() == {"detail": "Não encontrado."}  # nothing says which part was wrong
    # a new link kills the old one
    novo = api.post("/api/calendario", json={}).json()["caminho"]
    assert novo != caminho and anon.get(caminho).status_code == 404 and anon.get(novo).status_code == 200
    # turned off: no link works, and the screen says so
    assert api.delete("/api/calendario").json()["ativo"] is False
    assert anon.get(novo).status_code == 404 and api.get("/api/calendario").json()["ativo"] is False


def test_paciente_e_visitante_nao_criam_link(api):
    pid = paciente(api, "Carla Mendes")
    convite = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{SLUG['a']}/convites/{convite}", json={"email": "carla@teste.com", "senha": "senha-da-paciente"}).status_code == 200
    for r in (pac.post("/api/calendario", json={}), pac.get("/api/calendario"), pac.delete("/api/calendario"), pac.put("/api/calendario", json={"titulo": "nome"})):
        assert r.status_code == 403
    anon = TestClient(main.app)
    assert anon.post("/api/calendario", json={}).status_code == 401 and anon.get("/api/calendario").status_code == 401


def test_o_token_nao_vai_para_o_log_de_acesso():
    r = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                          ("1.2.3.4:5", "GET", "/api/agenda/ana-beatriz/AbC-123_xyz.ics", "1.1", 200), None)
    assert calendario._SemToken().filter(r)
    assert "AbC-123_xyz" not in r.getMessage() and "/api/agenda/ana-beatriz/***.ics" in r.getMessage()


def test_horario_de_brasilia_vira_utc_mesmo_virando_o_dia():
    assert calendario._utc(datetime(2026, 10, 5, 22, 30)) == "20261006T013000Z"
