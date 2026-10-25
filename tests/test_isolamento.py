"""Who reaches what, route by route, over every route the app has: without a login nothing private answers, a patient
reaches only their own record (never another patient's, even with the right ids), and a psychologist never sees another
consultório's patients, whatever ids or addresses they try. No answer is a server error."""
import re

import pytest
from fastapi.testclient import TestClient

from app import auth, central, db, main
from tests import exemplo

SENHA = "senha-isolamento-1"
METODOS = ("get", "post", "put", "patch", "delete")
# answers that go out to the internet or start a login elsewhere: covered by their own tests
FORA = re.compile(r"/api/(cep|google|endereco/cep)/|/api/google/")


def _rotas() -> list[tuple[str, str]]:
    return [(m.upper(), p) for p, v in main.app.openapi()["paths"].items() for m in v if m in METODOS and p.startswith("/api/")]


def _publica(path: str) -> bool:
    return any(re.fullmatch(p, re.sub(r"\{\w+\}", "x1", path)) or re.fullmatch(p, re.sub(r"\{\w+\}", "1", path)) for p in auth.PUBLICO)


def _url(path: str, n: int = 1, slug: str = "isolamento-a") -> str:
    return re.sub(r"\{(\w+)\}", lambda m: slug if m.group(1) == "slug" else str(n) if m.group(1) not in ("token", "chave", "tipo", "acao", "nome",
                                                                                                         "host", "email", "cep") else "x", path)


@pytest.fixture(scope="module")
def mundo():
    """Consultório A with the invented patients and a login for patient 1; consultório B with one patient of its own."""
    with TestClient(main.app):
        psi_a = TestClient(main.app)
        r = psi_a.post("/api/auth/criar-consultorio", json={"nome": "Iso A", "email": "iso-a@exemplo.com.br", "senha": SENHA,
                                                           "nome_consultorio": "Isolamento A"})
        assert r.status_code == 200, r.text
        slug_a = r.json()["slug"]
        with db.usar(central.caminho(slug_a)):
            exemplo.preencher()
            nomes_a = [x["nome"] for x in db.rows("SELECT nome FROM patients")]
            p2 = db.row("SELECT * FROM patients WHERE id = 2")
        tok = psi_a.post("/api/patients/1/convite", json={}).json()["token"]
        pac = TestClient(main.app)
        assert pac.post(f"/api/c/{slug_a}/convites/{tok}", json={"email": "iso-pac@exemplo.com.br", "senha": SENHA}).status_code == 200
        # patient 2's things, each kind the patient routes take an id of
        doc = psi_a.post("/api/patients/2/documentos", json={"tipo": "declaracao", "texto": "Declaro que compareceu.", "visivel": True})
        assert doc.status_code == 200, doc.text
        with db.usar(central.caminho(slug_a)):
            de2 = {
                "patients": 2,
                "appointments": db.value("SELECT id FROM appointments WHERE patient_id = 2 AND status IN ('agendada', 'confirmada') ORDER BY inicio DESC"),
                "tasks": db.value("SELECT id FROM tasks WHERE patient_id = 2 ORDER BY id DESC"),
                "registros": db.value("SELECT id FROM registros WHERE patient_id = 2 ORDER BY id DESC"),
                "charges": db.value("SELECT id FROM charges WHERE patient_id = 2 AND pago_em IS NULL AND cancelada_em IS NULL ORDER BY id DESC"),
                "documentos": doc.json()["id"],
            }
        psi_b = TestClient(main.app)
        assert psi_b.post("/api/auth/criar-consultorio", json={"nome": "Iso B", "email": "iso-b@exemplo.com.br", "senha": SENHA,
                                                               "nome_consultorio": "Isolamento B"}).status_code == 200
        psi_b.post("/api/patients", json={"nome": "Zuleica Tavares", "telefone": "11955554444", "demanda": "Luto"})
        yield {"slug_a": slug_a, "psi_a": psi_a, "pac": pac, "psi_b": psi_b, "nomes_a": nomes_a, "p2": p2, "de2": de2}


def test_sem_login_nada_privado_responde(mundo):
    auth._tentativas.clear()
    anon = TestClient(main.app)
    erros, feitas = [], 0
    for metodo, path in _rotas():
        if _publica(path) or FORA.search(path):
            continue
        r = anon.request(metodo, _url(path, slug=mundo["slug_a"]), json={} if metodo != "GET" else None)
        feitas += 1
        if r.status_code not in (401, 403):
            erros.append(f"{metodo} {path}: {r.status_code}")
    assert not erros, erros
    assert feitas > 250  # the sweep went over the app, not a handful


def test_paginas_publicas_nao_mostram_pacientes(mundo):
    anon = TestClient(main.app)
    for metodo, path in _rotas():
        if metodo != "GET" or not _publica(path) or FORA.search(path):
            continue
        r = anon.get(_url(path, slug=mundo["slug_a"]))
        assert r.status_code < 500, (path, r.status_code)
        vazou = [n for n in mundo["nomes_a"] if n in r.text]
        assert not vazou, (path, vazou)


def _corpo(metodo: str, path: str) -> dict | None:
    """What the screens would send, so the ownership check, not the validation, is what decides."""
    return {"/api/patients/{}": {"telefone": "11900001111"}, "/api/patients/{}/moods": {"valor": 5, "texto": "teste"},
            "/api/patients/{}/scales": {"tipo": "PHQ-9", "respostas": [0] * 9}, "/api/registros/{}": {"privado": False},
            "/api/appointments/{}": {"status": "confirmada"}, "/api/tasks/{}": {"feita": True, "resposta": "feito"},
            "/api/charges/{}/pagar": {"por": "pac"}, "/api/patients/{}/transcricao/consentimento": {"aceito": True},
            "/api/patients/{}/whatsapp": {"autorizado": True}}.get(re.sub(r"\d+", "{}", path), {}) if metodo != "GET" else None


def test_paciente_nunca_alcanca_outro_paciente(mundo):
    """Every route a patient may call, pointed at patient 2's own things: refused, and nothing of patient 2 changes."""
    pac, de2, p2 = mundo["pac"], mundo["de2"], mundo["p2"]
    with db.usar(central.caminho(mundo["slug_a"])):
        antes = {"p": db.row("SELECT telefone, wa_autorizado_em FROM patients WHERE id = 2"),
                 "a": db.value("SELECT status FROM appointments WHERE id = ?", de2["appointments"]),
                 "t": db.value("SELECT feita_em FROM tasks WHERE id = ?", de2["tasks"]),
                 "c": db.value("SELECT pago_em FROM charges WHERE id = ?", de2["charges"]),
                 "r": db.value("SELECT COUNT(*) FROM registros WHERE patient_id = 2"),
                 "m": db.value("SELECT COUNT(*) FROM moods WHERE patient_id = 2")}
    erros, feitas = [], 0
    for metodo, padrao in auth.PACIENTE:
        if r"\d+" not in padrao:
            continue
        tipo = re.search(r"/api/(\w+)/\\d\+", padrao).group(1)
        assert de2.get(tipo), f"o teste não tem um {tipo} do paciente 2"
        for caminho in re.findall(r"[^()|]+", padrao.split("(")[0] + "|") if "(" not in padrao else \
                [padrao.split("(")[0] + alt + padrao.split(")")[1] for alt in padrao.split("(")[1].split(")")[0].split("|")]:
            url = caminho.replace(r"\d+", str(de2[tipo]))
            r = pac.request(metodo, url, json=_corpo(metodo, url))
            feitas += 1
            if r.status_code < 400 or r.status_code >= 500 or p2["nome"] in r.text:
                erros.append(f"{metodo} {url}: {r.status_code} {r.text[:120]}")
    assert not erros, erros
    assert feitas >= 24  # every patient route with an id, each alternative on its own (a CFP document's Word copy is not one)
    with db.usar(central.caminho(mundo["slug_a"])):
        assert db.row("SELECT telefone, wa_autorizado_em FROM patients WHERE id = 2") == antes["p"]
        assert db.value("SELECT status FROM appointments WHERE id = ?", de2["appointments"]) == antes["a"]
        assert db.value("SELECT feita_em FROM tasks WHERE id = ?", de2["tasks"]) == antes["t"]
        assert db.value("SELECT pago_em FROM charges WHERE id = ?", de2["charges"]) == antes["c"]
        assert db.value("SELECT COUNT(*) FROM registros WHERE patient_id = 2") == antes["r"]
        assert db.value("SELECT COUNT(*) FROM moods WHERE patient_id = 2") == antes["m"]


def test_paciente_fica_fora_do_que_e_do_psicologo(mundo):
    pac, erros, feitas = mundo["pac"], [], 0
    assert pac.get("/api/patients/1").status_code == 200  # the patient's own record does open
    for metodo, path in _rotas():
        url = _url(path, 1, mundo["slug_a"])
        if _publica(path) or FORA.search(path) or any(metodo == m and re.fullmatch(p, url) for m, p in auth.PACIENTE):
            continue
        r = pac.request(metodo, url, json={} if metodo != "GET" else None)
        feitas += 1
        if r.status_code not in (401, 403):
            erros.append(f"{metodo} {path}: {r.status_code}")
    assert not erros, erros
    assert feitas > 250


def test_um_consultorio_nunca_ve_o_outro(mundo):
    """Psychologist B with A's ids, A's address and A's patients' ids: only B's own file answers."""
    b, erros = mundo["psi_b"], []
    assert "Zuleica Tavares" in b.get("/api/patients").text and mundo["psi_a"].get("/api/patients/2").status_code == 200
    for metodo, path in _rotas():
        if metodo != "GET" or FORA.search(path):
            continue
        for n in (1, 2, 3):
            r = b.get(_url(path, n, mundo["slug_a"]))
            if r.status_code >= 500:
                erros.append(f"{path} ({n}): {r.status_code}")
            vazou = [x for x in mundo["nomes_a"] if x in r.text]
            if vazou:
                erros.append(f"{path} ({n}): {vazou[:2]}")
    assert not erros, erros


def test_paciente_nao_recebe_o_que_e_do_psicologo(mundo):
    """Text of the psychologist's planted in every private place: none of it reaches the patient's phone, not even in
    data the screen doesn't show (the room's notes, the copy already in the evolution, the demand, notes, formulation)."""
    marca = "MARCA-PRIVADA-7Q"
    with db.usar(central.caminho(mundo["slug_a"])), db.tx() as c:
        aid = c.execute("SELECT id FROM appointments WHERE patient_id = 1 AND status IN ('agendada', 'confirmada') ORDER BY inicio DESC").fetchone()[0]
        c.execute("UPDATE appointments SET rascunho = ?, rascunho_copiado = ? WHERE patient_id = 1", (marca + " rascunho", marca + " copiado"))
        c.execute("UPDATE patients SET demanda = ? WHERE id = 1", (marca + " demanda",))  # (their own emergency contact is in their contract)
        c.execute("INSERT INTO notes (patient_id, data, texto, criada_em) VALUES (1, '2026-10-01', ?, '2026-10-01T10:00')", (marca + " nota",))
    mundo["psi_a"].put("/api/patients/1/formulacao", json={"problemas": marca + " formulacao"})
    pac = mundo["pac"]
    for r in (pac.get("/api/patients/1"), pac.get("/api/patients/1/espaco"), pac.get("/api/me"),
              pac.patch(f"/api/appointments/{aid}", json={"status": "confirmada"})):
        assert r.status_code == 200, r.text
        assert marca not in r.text, r.url
    assert marca in mundo["psi_a"].get("/api/patients/1").text  # the psychologist does see them


def test_membro_da_equipe_sem_permissao_nao_ve_paciente(mundo):
    """A member of the team with every switch off and no clinical access: only their own account answers, and no
    screen they can open names a patient."""
    psi = mundo["psi_a"]
    r = psi.post("/api/colaboradores", json={"nome": "Téo Sem Acesso", "email": "teo.equipe@exemplo.com.br", "funcao": "outro",
                                             "permissoes": [], "clinico": ""})
    assert r.status_code == 200, r.text
    tok = r.json()["token"]
    membro = TestClient(main.app)
    assert membro.post(f"/api/c/{mundo['slug_a']}/equipe/{tok}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert membro.get("/api/conta/2fa").status_code == 200  # their own authenticator app
    erros, abertas = [], 0
    for metodo, path in _rotas():
        url = _url(path, 2, mundo["slug_a"])
        if _publica(path) or FORA.search(path) or url.startswith("/api/admin/"):
            continue
        r = membro.request(metodo, url, json={} if metodo != "GET" else None)
        if r.status_code >= 500 and r.status_code != 503:  # 503: a service off on this server (push), said in words
            erros.append(f"{metodo} {path}: {r.status_code}")
        elif r.status_code < 400:
            abertas += 1
            vazou = [n for n in mundo["nomes_a"] if n in r.text]
            if vazou:
                erros.append(f"{metodo} {path}: {vazou[:2]}")
    assert not erros, erros
    assert abertas < 40  # the handful every member has (who they are, their account, the day's list without patients)
