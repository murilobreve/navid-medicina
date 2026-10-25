"""QA of the patients' area, second round: the CPF in the list (the search, and the sign-up's check of a CPF already
in a record); the guardian of a minor saved at sign-up, with a message of its own for a CPF that does not hold; the
emergency contact's bonds (spouse, sibling) and the old names still read; the waiting list corrected in place; an
issued document hidden from the patient, annulled with its reason or replaced by a new version (never deleted); the
declaration's weekdays with the right article; a line like "CPF: 166.314.838-40" never taken for a heading; a
questionnaire with a deadline."""
import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from app import central, contrato_folha, db, documentos, main

SLUG: dict[str, str] = {}


def sql(q: str, *args):
    with db.usar(central.caminho(SLUG["s"])):
        with db.tx() as c:
            c.execute(q, args)


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Renata Lopes", "crp": "06/445566", "email": "qa-pacientes-2@exemplo.com.br",
                                                        "senha": "senha-forte-1", "abordagens": ["tcc"]})
        assert r.status_code == 200, r.text
        SLUG["s"] = r.json()["slug"]
        c.put("/api/profile", json={"telefone": "11987654321", "cidade": "São Paulo", "email": "renata@exemplo.com.br"})
        yield c


@pytest.fixture(scope="module")
def bia(api):
    """A patient with her own access to the app: (id, the patient's client)."""
    pid = api.post("/api/patients", json={"nome": "Bia Souza", "telefone": "11987650001", "cpf": "52998224725"}).json()["id"]
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "bia.qa@exemplo.com.br", "senha": "bia-123456"}).status_code == 200
        yield pid, pac


def test_lista_traz_o_cpf(api, bia):
    """For the search by CPF and for the sign-up to say, before its last step, whose record already has the CPF."""
    pid, _ = bia
    assert next(p for p in api.get("/api/patients").json() if p["id"] == pid)["cpf"] == "52998224725"


def test_responsavel_do_menor_no_cadastro(api):
    r = api.post("/api/patients", json={"nome": "Davi Menor", "telefone": "11987650002", "nascimento": "2015-03-10",
                                        "responsavel_nome": " Carla Responsável ", "responsavel_cpf": "111.444.777-35"})
    assert r.status_code == 200, r.text
    p = api.get(f"/api/patients/{r.json()['id']}").json()
    assert (p["responsavel_nome"], p["responsavel_cpf"], p["idade"]) == ("Carla Responsável", "11144477735", 11)
    ruim = api.post("/api/patients", json={"nome": "Eva Menor", "telefone": "11987650003", "responsavel_cpf": "11144477700"})
    assert ruim.status_code == 422 and ruim.json()["detail"] == "O CPF do responsável não confere. Confira os números."
    r = api.patch(f"/api/patients/{p['id']}", json={"responsavel_cpf": "123.456.789-00"})
    assert r.status_code == 422 and "responsável" in r.json()["detail"]
    r = api.patch(f"/api/patients/{p['id']}", json={"cpf": "123.456.789-00"})
    assert r.status_code == 422 and r.json()["detail"] == "Esse CPF não confere. Confira os números."


def test_cadastro_com_celular_do_exterior_salva_inteiro(api):
    """What the Cadastro tab sends back as it opened: the + of a number from abroad stays."""
    pid = api.post("/api/patients", json={"nome": "Rita Portugal", "telefone": "+351912345678"}).json()["id"]
    p = api.get(f"/api/patients/{pid}").json()
    assert p["telefone"] == "+351912345678"
    corpo = {k: p.get(k) for k in ("nome", "telefone", "email", "demanda", "frequencia", "valor", "escala", "cpf", "responsavel_nome", "responsavel_cpf")}
    r = api.patch(f"/api/patients/{pid}", json={**corpo, "profissao": "Engenheira", "nascimento": None})
    assert r.status_code == 200, r.text
    assert (r.json()["telefone"], r.json()["profissao"]) == ("+351912345678", "Engenheira")


def test_vinculos_de_emergencia_e_os_nomes_de_antes(api):
    pid = api.post("/api/patients", json={"nome": "Caio Nunes", "telefone": "11987650004"}).json()["id"]
    for vinc, linha in (("Cônjuge ou companheiro(a)", "Vera (Cônjuge ou companheiro(a)), 11987650005"), ("Irmão ou irmã", "Vera (Irmão ou irmã), 11987650005"),
                        ("Outro", "Vera, 11987650005")):
        r = api.patch(f"/api/patients/{pid}", json={"emergencia_nome": "Vera", "emergencia_vinculo": vinc, "emergencia_telefone": "11987650005"})
        assert r.status_code == 200 and (r.json()["emergencia_vinculo"], r.json()["contato_emergencia"]) == (vinc, linha)
    # an older screen or import with the names of before: read as the new ones
    for antes, agora in (("Filho(a)", "Filho ou filha"), ("Amigo(a)", "Amigo ou amiga"), ("Outros", "Outro")):
        assert api.patch(f"/api/patients/{pid}", json={"emergencia_vinculo": antes}).json()["emergencia_vinculo"] == agora
    r = api.patch(f"/api/patients/{pid}", json={"emergencia_vinculo": "Vizinho"})
    assert r.status_code == 422 and "irmão ou irmã" in r.json()["detail"]


def test_lista_de_espera_se_corrige_no_lugar(api):
    lista = api.post("/api/waitlist", json={"nome": "Rodrigo Nunes", "telefone": "11984719026", "preferencia": "Depois das 18h",
                                            "dados": {"email": "rodrigo@exemplo.com", "demanda": "Ansiedade", "cpf": "11144477735"}}).json()
    w = next(x for x in lista if x["nome"] == "Rodrigo Nunes")
    r = api.patch(f"/api/waitlist/{w['id']}", json={"nome": "Rodrigo Nunes Lima", "telefone": "+351 912 345 678", "dados": {"email": "", "demanda": "Ansiedade no trabalho"}})
    assert r.status_code == 200, r.text
    w2 = next(x for x in r.json() if x["id"] == w["id"])
    assert (w2["nome"], w2["telefone"], w2["preferencia"], w2["criado_em"]) == ("Rodrigo Nunes Lima", "+351912345678", "Depois das 18h", w["criado_em"])
    assert "email" not in w2["dados"] and w2["dados"]["demanda"] == "Ansiedade no trabalho" and w2["dados"]["cpf"] == "11144477735"
    assert api.patch(f"/api/waitlist/{w['id']}", json={"telefone": "1198"}).status_code == 422
    r = api.patch(f"/api/waitlist/{w['id']}", json={"dados": {"cpf": "11144477700"}})
    assert r.status_code == 422 and r.json()["detail"] == "Esse CPF não confere. Confira os números."
    assert api.patch("/api/waitlist/99999", json={"nome": "Ninguém"}).status_code == 404
    # the guardian goes with the person and into the record when a slot opens
    api.patch(f"/api/waitlist/{w['id']}", json={"dados": {"responsavel_nome": "Lia Nunes", "cpf": ""}})
    novo = api.post(f"/api/waitlist/{w['id']}/cadastrar", json={}).json()["patient_id"]
    p = api.get(f"/api/patients/{novo}").json()
    assert (p["nome"], p["telefone"], p["responsavel_nome"]) == ("Rodrigo Nunes Lima", "+351912345678", "Lia Nunes")


def test_documento_oculto_anulado_ou_substituido_nunca_apagado(api, bia):
    pid, pac = bia
    texto = "DECLARAÇÃO\n\nDeclaro, para fins de trabalho, que Bia Souza está em acompanhamento psicológico comigo."
    did = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto, "visivel": True}).json()["id"]
    assert pac.get(f"/api/documentos/{did}").status_code == 200
    # hidden from the patient, and shown again
    assert api.patch(f"/api/documentos/{did}", json={"visivel": False}).json()["visivel"] == 0
    assert pac.get(f"/api/documentos/{did}").status_code == 404
    assert api.patch(f"/api/documentos/{did}", json={"visivel": True}).json()["visivel"] == 1
    assert pac.patch(f"/api/documentos/{did}", json={"visivel": False}).status_code == 403
    # a new version: the old one stays, annulled, and each points to the other
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto + "\n\nCorrigido.", "visivel": True, "substitui": did})
    assert r.status_code == 200, r.text
    novo = r.json()["id"]
    velho = api.get(f"/api/documentos/{did}").json()
    assert velho["visivel"] == 0 and velho["anulado_em"] and velho["anulado_motivo"].startswith("Substituído pela versão de") and velho["substituido_por"]["id"] == novo
    assert api.get(f"/api/documentos/{novo}").json()["substitui"]["id"] == did
    assert pac.get(f"/api/documentos/{did}").status_code == 404 and pac.get(f"/api/documentos/{novo}").status_code == 200
    assert api.patch(f"/api/documentos/{did}", json={"visivel": True}).status_code == 409
    assert api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto, "substitui": did}).status_code == 409
    # annulled with its reason, never without one
    assert api.patch(f"/api/documentos/{novo}", json={"anular": True, "motivo": "  "}).status_code == 422
    assert api.patch(f"/api/documentos/{novo}", json={"anular": True, "motivo": "Emitido para a  paciente errada."}).json()["anulado_motivo"] == "Emitido para a paciente errada."
    lista = api.get(f"/api/patients/{pid}").json()["documentos"]
    assert [(d["id"], bool(d["anulado_em"]), bool(d["substituido_por"])) for d in lista] == [(novo, True, False), (did, True, True)]
    assert [d["id"] for d in pac.get(f"/api/patients/{pid}").json()["documentos"]] == []
    with db.usar(central.caminho(SLUG["s"])):
        assert db.value("SELECT COUNT(*) FROM documentos WHERE patient_id = ?", pid) == 2


def test_declaracao_concorda_o_artigo_com_o_dia(api):
    pid = api.post("/api/patients", json={"nome": "Sara Fim", "telefone": "11987650006"}).json()["id"]
    for d in ("2026-09-08", "2026-09-15", "2026-09-22"):  # tuesdays at 19h
        sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'realizada')", pid, f"{d}T19:00")
    for d in ("2026-09-12", "2026-09-19", "2026-09-26"):  # saturdays at 8h
        sql("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'realizada')", pid, f"{d}T08:00")
    with db.usar(central.caminho(SLUG["s"])):
        assert documentos.dias_horarios(pid) == "às terças-feiras, às 19h e aos sábados, às 8h"
    sql("UPDATE appointments SET inicio = replace(inicio, '-12T', '-13T') WHERE patient_id = ? AND inicio LIKE '%-12T08:00'", pid)
    sql("UPDATE appointments SET inicio = replace(inicio, '-19T', '-20T') WHERE patient_id = ? AND inicio LIKE '%-19T08:00'", pid)
    sql("UPDATE appointments SET inicio = replace(inicio, '-26T', '-27T') WHERE patient_id = ? AND inicio LIKE '%-26T08:00'", pid)
    with db.usar(central.caminho(SLUG["s"])):
        assert documentos.dias_horarios(pid).endswith("e aos domingos, às 8h")


def test_linha_com_sigla_nao_vira_titulo():
    _, bs, _ = contrato_folha.blocos([{"t": "PRONTUÁRIO\n\n1. Identificação\nCPF: 166.314.838-40\nCRP 06/123456\nDAS SESSÕES\nSAMU: 192"}])
    tipos = {b["pecas"][0]["t"]: b["tipo"] for b in bs}
    assert tipos == {"1. Identificação": "clausula", "CPF: 166.314.838-40": "p", "CRP 06/123456": "p", "DAS SESSÕES": "clausula", "SAMU: 192": "p"}


def test_questionario_com_prazo(api, bia):
    pid, _ = bia
    tid = api.post(f"/api/patients/{pid}/questionarios", json={"chave": "PHQ-9"}).json()["id"]
    assert api.patch(f"/api/tasks/{tid}", json={"prazo": "2026-10-09"}).status_code == 200
    t = next(x for x in api.get(f"/api/patients/{pid}").json()["tarefas"] if x["id"] == tid)
    assert (t["questionario"], t["prazo"], t["feita_em"]) == ("PHQ-9", "2026-10-09", None)
    assert api.patch(f"/api/tasks/{tid}", json={"prazo": "2026-10-01"}).status_code == 422  # never in the past


def test_versao_nova_de_um_documento_que_nao_e_numero(api, bia):
    pid, _ = bia
    r = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "prontuario", "texto": "Evoluções.", "substitui": "abc"})
    assert r.status_code == 422


def test_word_do_documento_anulado_diz_que_foi_anulado(api, bia):
    pid, _ = bia
    did = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "prontuario", "texto": "PRONTUÁRIO\n\nEvoluções."}).json()["id"]
    assert api.patch(f"/api/documentos/{did}", json={"anular": True, "motivo": "Data errada."}).status_code == 200
    r = api.get(f"/api/documentos/{did}/word")
    assert r.status_code == 200 and "-anulado.docx" in r.headers["content-disposition"]
    xml = zipfile.ZipFile(io.BytesIO(r.content)).read("word/document.xml").decode()
    assert "DOCUMENTO ANULADO EM" in xml and "Motivo: Data errada." in xml


def test_equipe_corrige_a_espera_e_cuida_da_declaracao(api, bia):
    """The new routes reach the team by their switches: the waiting list's correction with 'espera'; hiding, annulling
    and a new version of a declaration with documentos_adm, never of a clinical document."""
    pid, _ = bia
    d = api.post("/api/colaboradores", json={"nome": "Lia Secretária", "email": "lia.qa-pacientes@exemplo.com.br", "funcao": "secretario"}).json()
    m = TestClient(main.app)
    assert m.post(f"/api/c/{SLUG['s']}/equipe/{d['token']}", json={"senha": "segredo123", "termo": True}).status_code == 200
    w = next(x for x in api.post("/api/waitlist", json={"nome": "Nina Lopes", "telefone": "11984719027"}).json() if x["nome"] == "Nina Lopes")
    assert m.patch(f"/api/waitlist/{w['id']}", json={"telefone": "11984719028"}).status_code == 200
    texto = "DECLARAÇÃO\n\nDeclaro, para fins de trabalho, que Bia Souza está em acompanhamento psicológico comigo."
    dec = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto, "visivel": True}).json()["id"]
    assert m.patch(f"/api/documentos/{dec}", json={"visivel": False}).status_code == 200
    clinico = api.post(f"/api/patients/{pid}/documentos", json={"tipo": "prontuario", "texto": "Evoluções."}).json()["id"]
    assert m.patch(f"/api/documentos/{clinico}", json={"anular": True, "motivo": "Teste."}).status_code == 403
    assert m.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto, "substitui": clinico}).status_code == 403
    assert m.post(f"/api/patients/{pid}/documentos", json={"tipo": "declaracao", "texto": texto, "substitui": dec}).status_code == 200
