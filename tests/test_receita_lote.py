"""Receita Saúde in batch: the month's file for the Carnê-Leão Web (Escrituração, Importar Escrituração), in the Receita
Federal's own layout: manual do Receita Saúde 2.1 (October 2025), question 24, and the model file in
escrituracao-carne-leao.zip. One line per receipt, 16 fields separated by semicolons, no header, ISO-8859-1, CRLF
between lines, up to 1,000 lines, all in the same year. The clock is 2026-10-05."""
import re

import pytest
from fastapi.testclient import TestClient

from app import central, db, main
from app import tributos as t

SLUG: dict[str, str] = {}

# the Receita's own example line (manual 2.1, page 25), for a physiotherapist
EXEMPLO = "31/07/2025;R01.001.001;231;250,00;;Sessão de fisioterapia realizada em 31/07/25;PF;12345678900;12345678900;;;;;S;98765432100;BR123-F"


def cpf(base: str) -> str:
    d = [int(c) for c in base]
    for n in (9, 10):
        d.append(sum(d[i] * (n + 1 - i) for i in range(n)) * 10 % 11 % 10)
    return "".join(map(str, d))


PROF, ANA, PEDRO, CARLA, MAE = cpf("123456789"), cpf("987654321"), cpf("111444777"), cpf("222555888"), cpf("333666999")


def confere_linha(linha: str) -> list[str]:
    """Each field as the layout's table says, in its order."""
    c = linha.split(";")
    assert len(c) == 16, linha
    assert re.fullmatch(r"\d{2}/\d{2}/\d{4}", c[0])                      # Data do pagamento, DD/MM/AAAA
    assert c[1] == "R01.001.001"                                          # Código do rendimento, fixed
    assert c[2] in {"225", "226", "230", "231", "232", "255"}             # Código da ocupação
    assert re.fullmatch(r"\d{1,11},\d{2}", c[3]) and c[3] != "0,00"       # Valor: decimal comma, no thousands separator
    assert c[4] == ""                                                     # Valor da dedução, always empty
    assert 0 < len(c[5]) <= 255                                           # Descrição
    assert c[6] == "PF"                                                   # Recebido de
    assert re.fullmatch(r"\d{11}", c[7]) and re.fullmatch(r"\d{11}", c[8])  # CPF do pagador and do beneficiário
    assert c[9:13] == ["", "", "", ""]                                    # CPF não informado, CNPJ, IRRF: always empty
    assert c[13] == "S"                                                   # Indicador de recibo
    assert re.fullmatch(r"\d{11}", c[14])                                 # CPF do profissional
    assert len(c[15]) <= 15                                               # Registro profissional (may be empty)
    return c


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


def paciente(nome: str, cpf_: str = "", resp_nome: str = "", resp_cpf: str = "") -> int:
    with consultorio():
        with db.tx() as c:
            return c.execute("INSERT INTO patients (nome, desde, cpf, responsavel_nome, responsavel_cpf) VALUES (?, '2026-01-10', ?, ?, ?)",
                             (nome, cpf_, resp_nome, resp_cpf)).lastrowid


def cobranca(pid: int, valor: float, pago_em: str, sessao: str | None = None, **extra) -> int:
    with consultorio():
        with db.tx() as c:
            aid = c.execute("INSERT INTO appointments (patient_id, inicio, status) VALUES (?, ?, 'realizada')", (pid, sessao)).lastrowid if sessao else None
            cols = {"patient_id": pid, "appointment_id": aid, "descricao": f"Sessão de {(sessao or pago_em)[8:10]}/{(sessao or pago_em)[5:7]}",
                    "valor": valor, "vencimento": pago_em[:10], "pago_em": pago_em, **extra}
            return c.execute(f"INSERT INTO charges ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})", tuple(cols.values())).lastrowid


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Marta Reis", "crp": "06/654321", "email": "receita-lote@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        yield c


def test_o_validador_segue_o_exemplo_da_receita():
    assert confere_linha(EXEMPLO)[5] == "Sessão de fisioterapia realizada em 31/07/25"


def test_arquivo_do_mes_no_leiaute_do_carne_leao(api):
    ana = paciente("Ana Souza", ANA)
    pedro = paciente("Pedro Lima", PEDRO, "Carla Lima", CARLA)        # a minor: the mother pays
    rui = paciente("Rui Costa")                                       # no CPF at all
    bia = paciente("Bia Alves", "", "Joana Alves", MAE)               # the payer has one, the patient doesn't
    s_ana = cobranca(ana, 160, "2026-09-04T19:00", sessao="2026-09-03T10:00")
    s_pedro = cobranca(pedro, 1234.5, "2026-09-10T08:30", sessao="2026-09-10T08:00")
    s_rui = cobranca(rui, 150, "2026-09-11T10:00", sessao="2026-09-11T09:00")
    s_bia = cobranca(bia, 150, "2026-09-12T10:00", sessao="2026-09-12T09:00")
    cobranca(ana, 160, "2026-09-15T10:00", receita_em="2026-09-15T12:00")    # receipt already issued: not again
    cobranca(ana, 160, "2026-10-01T10:00")                                     # another month
    cobranca(ana, 110, "2026-09-16T10:00", convenio_id=1)                     # the health plan paid: no receipt
    cobranca(ana, 160, "2026-09-17T10:00", cancelada_em="2026-09-18T10:00")    # cancelled
    with consultorio():
        with db.tx() as c:
            pacote = c.execute("INSERT INTO lancamentos (tipo, origem, descricao, valor, data, pago_em, patient_id, criado_em) VALUES "
                               "('entrada', 'paciente', ?, 560, '2026-09-20', '2026-09-20', ?, '2026-09-20T10:00')",
                               ("Pacote; 4 sessões “setembro” \U0001F600\nde setembro", ana)).lastrowid

    lote = api.get("/api/tributos/receita-lote?mes=2026-09").json()
    assert lote["cpf"] == "" and lote["limite"] == 1000
    assert [(i["fonte"], i["id"]) for i in lote["itens"]] == [("cobranca", s_ana), ("cobranca", s_pedro), ("lancamento", pacote)]
    assert lote["total"] == 1954.5
    fora = {i["id"]: i for i in lote["fora"]}
    assert fora[s_rui]["motivo"] == "Falta o CPF de quem pagou." and fora[s_rui]["link"] == f"/pacientes/{rui}?aba=cadastro"
    assert fora[s_bia]["motivo"] == "Falta o CPF de quem foi atendido." and "mesmo quando outra pessoa paga" in fora[s_bia]["como"]

    # without the psychologist's own CPF there is no file
    r = api.get("/api/tributos/receita-lote.csv?mes=2026-09")
    assert r.status_code == 409 and "CPF" in r.json()["detail"]
    assert api.put("/api/tributos/perfil", json={"cpf": "111.111.111-11"}).status_code == 422
    assert api.put("/api/tributos/perfil", json={"registro": "06;123"}).status_code == 422
    assert api.put("/api/tributos/perfil", json={"registro": "0" * 16}).status_code == 422
    assert api.put("/api/tributos/perfil", json={"cpf": f"{PROF[:3]}.{PROF[3:6]}.{PROF[6:9]}-{PROF[9:]}"}).json()["perfil"]["cpf"] == PROF
    lote = api.get("/api/tributos/receita-lote?mes=2026-09").json()
    assert lote["cpf"] == PROF and lote["registro"] == "" and len(lote["chave"]) == 16

    r = api.get(f"/api/tributos/receita-lote.csv?mes=2026-09&chave={lote['chave']}")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "text/csv; charset=iso-8859-1"
    assert r.headers["content-disposition"] == 'attachment; filename="receita-saude-2026-09.csv"'
    raw = r.content
    assert not raw.startswith(b"\xef\xbb\xbf") and b"\xc3" not in raw and b"Sess\xe3o" in raw  # ISO-8859-1, as the Receita's model files
    assert not raw.endswith(b"\r\n") and b"\n" not in raw.replace(b"\r\n", b"")              # CRLF between lines, none after the last
    linhas = raw.decode("latin-1").split("\r\n")
    assert len(linhas) == 3
    campos = [confere_linha(l) for l in linhas]                                              # no header: every line is a receipt
    assert {c[0][-4:] for c in campos} == {"2026"}                                           # all in the same year
    assert linhas[0] == f"04/09/2026;R01.001.001;255;160,00;;Sessão de psicoterapia de 03/09/2026;PF;{ANA};{ANA};;;;;S;{PROF};"
    assert linhas[1] == f"10/09/2026;R01.001.001;255;1234,50;;Sessão de psicoterapia de 10/09/2026;PF;{CARLA};{PEDRO};;;;;S;{PROF};"
    assert campos[2][5] == 'Pacote, 4 sessões "setembro" de setembro' and campos[2][3] == "560,00"

    # with a registration (more than one active in the Carnê-Leão) it goes in the last field, and the key changes
    assert api.put("/api/tributos/perfil", json={"registro": "06/654321"}).status_code == 200
    assert api.get(f"/api/tributos/receita-lote.csv?mes=2026-09&chave={lote['chave']}").status_code == 409  # the list on screen is old
    lote = api.get("/api/tributos/receita-lote?mes=2026-09").json()
    raw = api.get(f"/api/tributos/receita-lote.csv?mes=2026-09&chave={lote['chave']}").content
    assert all(l.endswith(f";S;{PROF};06/654321") for l in raw.decode("latin-1").split("\r\n"))

    # imported: the payments of the file marked at once, and only them (Rui's was not in it)
    assert api.post("/api/tributos/receita-lote/emitidos", json={"mes": "2026-09", "itens": "x"}).status_code == 422
    r = api.post("/api/tributos/receita-lote/emitidos", json={"mes": "2026-09", "itens": [*lote["itens"], {"fonte": "cobranca", "id": s_rui}]})
    assert r.json() == {"marcados": 3}
    depois = api.get("/api/tributos/receita-lote?mes=2026-09").json()
    assert depois["itens"] == [] and {i["id"] for i in depois["fora"]} == {s_rui, s_bia}
    sem = api.get("/api/tributos/receita-lote.csv?mes=2026-09")
    assert sem.status_code == 409 and sem.json()["detail"] == "Nenhum pagamento de setembro pronto para o arquivo."
    assert api.post("/api/tributos/receita-lote/emitidos", json={"mes": "2026-09", "itens": lote["itens"]}).json() == {"marcados": 0}
    pendentes = {(x["fonte"], x["id"]) for x in api.get("/api/tributos/receita-pendentes").json()["linhas"]}
    assert ("cobranca", s_ana) not in pendentes and ("cobranca", s_rui) in pendentes
    # the one-by-one tick still works and undoes
    assert api.patch(f"/api/charges/{s_ana}/receita", json={"emitido": False}).status_code == 200
    assert [i["id"] for i in api.get("/api/tributos/receita-lote?mes=2026-09").json()["itens"]] == [s_ana]


def test_ate_mil_linhas_por_arquivo(api, monkeypatch):
    with consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Ana Souza'")
    a = cobranca(pid, 100, "2026-08-03T10:00")
    b = cobranca(pid, 100, "2026-08-04T10:00")
    monkeypatch.setattr(t, "LOTE_MAX", 1)
    lote = api.get("/api/tributos/receita-lote?mes=2026-08").json()
    assert [i["id"] for i in lote["itens"]] == [a]
    assert [(i["id"], i["motivo"]) for i in lote["fora"]] == [(b, "Passou de 1.000 linhas, o limite de um arquivo.")]
    assert api.get("/api/tributos/receita-lote?mes=2026-13").status_code == 422
