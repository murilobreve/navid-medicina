"""Importar dados: files of every kind read by code alone, mapped by column titles (free) or by the AI from masked
samples (one request per import, the first free), checked row by row, imported all at once and undone. The files are
built here; the model is a fake."""
import base64
import io
import json
import struct
import zipfile
import zlib
from datetime import date, datetime, time, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, db, ia, logic, main, migracao, migracao_ler as L

from . import exemplo

SLUG: dict[str, str] = {}


# ------------------------------------------------------------------ files, built in the test
def csv_cp1252() -> bytes:
    """Windows encoding, semicolons, decimal commas, a title above the header and a total at the end."""
    return ("Relatório de pacientes;;;;;\n;;;;;\nNome;Celular;Data de nascimento;Valor da sessão;Situação;CPF\n"
            "Mariana Lopes Ávila;(11) 98765-4321;12/03/1990;R$ 180,00;Ativo;529.982.247-25\n"
            "Heitor Brandão Lima;11 91234-5678;01/02/1985;1.200,50;Alta;123.456.789-00\n"
            "Conceição Araújo Prado;(21)99876-5432;31/02/1980;150;Ativo;\n"
            "Total;;;1.530,50;;\n").encode("cp1252")


def xlsx(sessoes: list[tuple], custos: list[tuple]) -> bytes:
    """Two sheets, dates as Excel serial numbers with a date style, times as fractions of a day."""
    textos: list[str] = []

    def s(x):
        if x not in textos:
            textos.append(x)
        return textos.index(x)

    def cel(ref, v, estilo=None):
        if isinstance(v, str):
            return f'<c r="{ref}" t="s"><v>{s(v)}</v></c>'
        return f'<c r="{ref}"' + (f' s="{estilo}"' if estilo is not None else "") + f"><v>{v}</v></c>"

    def serial(d: date) -> int:
        return (d - date(1899, 12, 30)).days

    linhas1 = ['<row r="1">' + "".join(cel(f"{c}1", t) for c, t in zip("ABCDE", ("Paciente", "Data", "Hora", "Valor", "Pago"))) + "</row>"]
    for i, (pac, d, h, valor, pago) in enumerate(sessoes, start=2):
        linhas1.append(f'<row r="{i}">' + cel(f"A{i}", pac) + cel(f"B{i}", serial(d), 1) + cel(f"C{i}", round((h.hour * 60 + h.minute) / 1440, 10), 2)
                       + cel(f"D{i}", valor) + cel(f"E{i}", pago) + "</row>")
    linhas2 = ['<row r="1">' + "".join(cel(f"{c}1", t) for c, t in zip("ABCDE", ("Descrição", "Categoria", "Valor", "Vencimento", "Recorrente"))) + "</row>"]
    for i, (desc, cat, valor, d, rec) in enumerate(custos, start=2):
        linhas2.append(f'<row r="{i}">' + cel(f"A{i}", desc) + cel(f"B{i}", cat) + cel(f"C{i}", valor) + cel(f"D{i}", serial(d), 1) + cel(f"E{i}", rec) + "</row>")
    folha = lambda rows: ('<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                          + "".join(rows) + "</sheetData></worksheet>")
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Agenda" sheetId="1" r:id="rId1"/>'
                   '<sheet name="Despesas" sheetId="2" r:id="rId2"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/></Relationships>')
        z.writestr("xl/styles.xml", '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<numFmts count="1"><numFmt numFmtId="164" formatCode="hh:mm"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>')
        z.writestr("xl/sharedStrings.xml", '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   + "".join(f"<si><t>{t}</t></si>" for t in textos) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", folha(linhas1))
        z.writestr("xl/worksheets/sheet2.xml", folha(linhas2))
    return b.getvalue()


def ods() -> bytes:
    content = ('<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
               'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">'
               '<office:body><office:spreadsheet><table:table table:name="Convênios"><table:table-row>'
               '<table:table-cell office:value-type="string"><text:p>Convênio</text:p></table:table-cell>'
               '<table:table-cell office:value-type="string"><text:p>Registro ANS</text:p></table:table-cell>'
               '<table:table-cell office:value-type="string"><text:p>Valor por sessão</text:p></table:table-cell></table:table-row>'
               '<table:table-row><table:table-cell office:value-type="string"><text:p>Saúde Bem Viver</text:p></table:table-cell>'
               '<table:table-cell office:value-type="string"><text:p>123456</text:p></table:table-cell>'
               '<table:table-cell office:value-type="float" office:value="95.5"/><table:table-cell table:number-columns-repeated="1000"/></table:table-row>'
               '<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>'
               '</table:table></office:spreadsheet></office:body></office:document-content>')
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.spreadsheet")
        z.writestr("content.xml", content)
    return b.getvalue()


def html() -> bytes:
    return ("<html><head><style>td{color:red}</style><script>var x = '<table>';</script></head><body><h1>Lista de espera</h1>"
            "<table><tr><th>Nome</th><th>WhatsApp</th><th>Horário preferido</th></tr>"
            "<tr><td>Vitória Campos Neri</td><td>(11) 99555-1234</td><td>Noite</td></tr>"
            "<tr><td>Bruno Takeda Faria</td><td>11988776655</td><td>Manhã<br>de preferência terça</td></tr></table></body></html>").encode()


def xml_registros() -> bytes:
    return ('<?xml version="1.0"?><export><pacientes><paciente id="1"><nome>Otília Ramos Vieira</nome><cpf>111.444.777-35</cpf>'
            '<contato><email>otilia@exemplo.com.br</email><celular>11977776666</celular></contato></paciente>'
            '<paciente id="2"><nome>Severino Matos Lopes</nome><contato><email>severino@exemplo.com.br</email></contato></paciente></pacientes></export>').encode()


def xml_bomba() -> bytes:
    return b'<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><l><x>&b;</x><x>&b;</x></l>'


def json_() -> bytes:
    return json.dumps({"dados": {"clientes": [{"nome": "Wagner Pires Dantas", "telefone": "+55 11 98111-2233", "endereco": {"cidade": "Santos", "uf": "SP"}},
                                              {"nome": "Yasmin Coelho Reis", "telefone": "11 98222-3344", "endereco": {"cidade": "São Paulo", "uf": "SP"}}]}}).encode()


def vcf() -> bytes:
    return ("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Zuleica Moraes Pinto\r\nTEL;TYPE=CELL:+55 11 97654-3210\r\nEMAIL:zuleica@exemplo.com.br\r\nBDAY:1979-08-21\r\nEND:VCARD\r\n"
            "BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ara=C3=BAjo;Ubirajara\r\nTEL;CELL:21987651234\r\nEND:VCARD\r\n").encode()


def ics() -> bytes:
    """A weekly session since September, a personal appointment, an all-day holiday and a cancelled one."""
    return ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:s1\r\nDTSTART;TZID=America/Sao_Paulo:20260907T063000\r\n"
            "DTEND;TZID=America/Sao_Paulo:20260907T072000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=10\r\nEXDATE;TZID=America/Sao_Paulo:20260921T063000\r\n"
            "SUMMARY:Sessão - Quitéria Andrade Lemos\r\nBEGIN:VALARM\r\nDESCRIPTION:Lembrete\r\nEND:VALARM\r\nEND:VEVENT\r\n"
            "BEGIN:VEVENT\r\nUID:e1\r\nDTSTART:20261008T170000Z\r\nDURATION:PT1H\r\nSUMMARY:Dentista\r\nLOCATION:Rua A\\, 10\r\nEND:VEVENT\r\n"
            "BEGIN:VEVENT\r\nUID:e2\r\nDTSTART;VALUE=DATE:20261012\r\nSUMMARY:Feriado\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n").encode()


def docx() -> bytes:
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    tc = lambda t: f"<w:tc><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>"
    tr = lambda *ts: "<w:tr>" + "".join(tc(t) for t in ts) + "</w:tr>"
    doc = (f'<?xml version="1.0"?><w:document {w}><w:body><w:p><w:r><w:t>Evoluções</w:t></w:r></w:p><w:tbl>'
           + tr("Paciente", "Data", "Evolução")
           + tr("Beatriz Andrade", "15/08/2026", "Sessão de acolhimento retomada depois das férias. Falou do pai e da rotina.")
           + "</w:tbl></w:body></w:document>")
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("word/document.xml", doc)
    return b.getvalue()


def png() -> bytes:
    def bloco(tipo, dados):
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + bloco(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + bloco(b"IEND", b""))


# ------------------------------------------------------------------ the consultório and the fake model
@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Monteiro", "crp": "06/223344", "email": "migracao@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Consultório Lívia Monteiro"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        with no_consultorio():
            exemplo.preencher()
        yield c


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def resposta(dados: dict, modelo: str):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(dados))], stop_reason="end_turn", model=modelo,
                           usage=SimpleNamespace(input_tokens=3000, output_tokens=600, cache_read_input_tokens=0, cache_creation_input_tokens=0))


@pytest.fixture
def claude(monkeypatch):
    """The model, faked: answers by the request's schema (map, reading a file, the check of the counts)."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []
    respostas: dict = {}

    def enviar(**kw):
        chamadas.append(kw)
        req = tuple(kw["output_config"]["format"]["schema"]["required"])
        if req == ("resumo", "alertas"):
            return resposta(respostas.get("conferir", {"resumo": "Vêm pacientes e sessões. Tudo parece em ordem — confira os valores.", "alertas": ["Algumas sessões sem valor."]}), kw["model"])
        if req == ("tabelas", "foto"):
            return resposta(respostas.get("extrair", {"tabelas": [], "foto": {"tipo": "nenhuma", "descricao": ""}}), kw["model"])
        return resposta(respostas.get("mapa", {"tabelas": [], "perguntas": []}), kw["model"])
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas, respostas=respostas)


def nova(api) -> dict:
    """A fresh import (the open one, if any, is given up first)."""
    lst = api.get("/api/migracoes").json()
    if lst["aberta"]:
        assert api.delete(f"/api/migracoes/{lst['aberta']}").status_code == 200
    r = api.post("/api/migracoes", json={})
    assert r.status_code == 200, r.text
    return r.json()


def enviar(api, mid: int, nome: str, dados: bytes, status: int = 200):
    r = api.post(f"/api/migracoes/{mid}/arquivos", json={"nome": nome, "dados": base64.b64encode(dados).decode()})
    assert r.status_code == status, r.text
    return r.json()


def cartao(estado: dict, chave: str) -> dict:
    return next((c for c in estado["previa"]["cartoes"] if c["chave"] == chave), {"novos": 0, "completados": 0, "iguais": 0, "problemas": 0, "lista_problemas": [], "amostra": []})


def usos_ia(recurso: str) -> int:
    return central._q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1", SLUG["s"], recurso)[0][0]


def conta(sql: str, *args):
    with no_consultorio():
        return db.value(sql, *args)


# ------------------------------------------------------------------ readers, one by one
def test_cada_formato_vira_tabela():
    r = L.ler("pacientes.csv", csv_cp1252())
    t = r["tabelas"][0]
    assert r["tipo"] == "csv"
    assert t["colunas"][:3] == ["Nome", "Celular", "Data de nascimento"]
    assert t["origem"][0] == 4 and len(t["linhas"]) == 3          # header on line 3, the total line left out
    assert t["linhas"][0][0] == "Mariana Lopes Ávila"               # cp1252 read as such

    hoje = date(2026, 10, 5)
    r = L.ler("agenda.xlsx", xlsx([("Ana Beatriz Torres", hoje - timedelta(days=7), time(14, 0), 180, "sim")], [("Aluguel", "aluguel", 1500, hoje, "sim")]))
    assert [t["nome"] for t in r["tabelas"]] == ["Agenda", "Despesas"]
    assert r["tabelas"][0]["linhas"][0][1:3] == ["2026-09-28", "14:00"]  # serial date and fraction of a day

    t = L.ler("convenios.ods", ods())["tabelas"][0]
    assert t["nome"] == "Convênios" and t["linhas"] == [["Saúde Bem Viver", "123456", 95.5]]

    t = L.ler("espera.xls", html())["tabelas"][0]                  # an ".xls" that is really a page
    assert t["colunas"] == ["Nome", "WhatsApp", "Horário preferido"] and t["linhas"][1][2] == "Manhã\nde preferência terça"

    t = L.ler("export.xml", xml_registros())["tabelas"][0]
    assert t["colunas"] == ["id", "nome", "cpf", "contato.email", "contato.celular"] and len(t["linhas"]) == 2
    with pytest.raises(L.ErroLeitura, match="ENTITY"):
        L.ler("bomba.xml", xml_bomba())

    t = L.ler("clientes.json", json_())["tabelas"][0]
    assert t["nome"] == "clientes" and t["colunas"] == ["nome", "telefone", "endereco.cidade", "endereco.uf"]

    t = L.ler("contatos.vcf", vcf())["tabelas"][0]
    assert t["tipo"] == "vcf" and [l[0] for l in t["linhas"]] == ["Zuleica Moraes Pinto", "Ubirajara Araújo"]  # quoted-printable decoded

    t = L.ler("agenda.ics", ics())["tabelas"][0]
    assert t["tipo"] == "ics" and len(t["linhas"]) == 3
    serie, dentista, feriado = t["linhas"]
    assert serie[1] == "2026-09-07T06:30" and serie[4] == "semanal" and serie[6] == 10 and serie[8] == "2026-09-21T06:30"
    assert dentista[1] == "2026-10-08T14:00"                        # 17:00 UTC is 14:00 in São Paulo
    assert feriado[3] is True

    t = L.ler("evolucoes.docx", docx())["tabelas"][0]
    assert t["colunas"] == ["Paciente", "Data", "Evolução"]

    assert L.ler("foto.png", png())["tipo"] == "imagem"
    with pytest.raises(L.ErroLeitura, match="XLSX ou CSV"):
        L.ler("antigo.xls", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 600)


def test_conversores():
    assert L.ler_data("12/03/2024")[0] == date(2024, 3, 12)
    assert L.ler_data("03/12/2024", "MM/DD/AAAA")[0] == date(2024, 3, 12)
    assert L.ler_data("12 de março de 2024")[0] == date(2024, 3, 12)
    assert L.ler_data("12/03/24 14h30")[:2] == (date(2024, 3, 12), time(14, 30))
    assert L.ler_data(45566)[0] == date(2024, 10, 1)               # Excel's serial
    assert L.ler_data("2024-03-12T13:30:00Z")[:2] == (date(2024, 3, 12), time(10, 30))
    assert L.ler_data("31/02/2024") == (None, None, "a data 31/02/2024 não existe")
    assert L.ler_hora("14h")[0] == time(14) and L.ler_hora("2:30 PM")[0] == time(14, 30) and L.ler_hora(0.5833333)[0] == time(14)
    assert L.ler_dinheiro("R$ 1.234,56", ",") == (1234.56, None)
    assert L.ler_dinheiro("1,234.56", ".") == (1234.56, None)
    assert L.ler_dinheiro("15000", ",", centavos=True) == (150.0, None)
    assert L.decimal_da_coluna(["1.234,56", "180,00"]) == "," and L.decimal_da_coluna(["1,234.56", "180.00"]) == "."
    assert L.ler_telefone("+55 (11) 98765-4321") == ("11987654321", None)
    assert L.ler_telefone("(11) 8765-4321")[0] == "11987654321"     # an old mobile gets its 9
    assert "fixo" in L.ler_telefone("(11) 3333-4444")[1]
    assert L.ler_cpf("529.982.247-25") == ("52998224725", None)
    assert L.ler_cpf(1144477735) == ("01144477735", None) or L.ler_cpf(1144477735)[1]  # leading zero lost by a spreadsheet
    assert L.ler_cpf("123.456.789-00") == ("", "o CPF 123.456.789-00 não confere")
    assert L.ler_sim_nao("Pago") is True and L.ler_sim_nao("em aberto") is False


def test_mascara_nao_deixa_passar_dado_pessoal():
    t = L.ler("pacientes.csv", csv_cp1252())["tabelas"][0]
    t["id"] = "1.0"
    est = L.estatistica(t)
    amostra, est_seg = migracao.amostra_mascarada(t, est, None)
    texto = json.dumps([amostra, est_seg], ensure_ascii=False)
    for real in ("Mariana", "Ávila", "Heitor", "98765-4321", "91234-5678", "529.982.247-25", "52998224725"):
        assert real not in texto
    assert amostra[0][0] == "M. L. Á." and amostra[0][2] == "12/03/1990" and amostra[0][3] == "R$ 180,00"
    assert len(amostra[0][1]) == len("(11) 98765-4321") and amostra[0][1][0] == "(" and amostra[0][1] != "(11) 98765-4321"
    assert migracao.mascarar("maria.souza@gmail.com", "email", "x") == "m***@gmail.com"
    assert migracao.mascarar("x" * 230, "longo", "x") == "[texto de 230 caracteres]"
    assert migracao.mascarar_nome("Pacientes da Mariana Ávila.xlsx") == "Pacientes da M. Á..xlsx"


# ------------------------------------------------------------------ the whole way, without the AI
def test_planilha_clara_entra_sem_ia_e_sem_gastar_pedido(api, claude):
    e = nova(api)
    e = enviar(api, e["id"], "pacientes.csv", csv_cp1252())
    assert e["arquivos"][0]["tabelas"] == [{"nome": "Planilha", "linhas": 3, "colunas": 6}]
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    mapa = e["tabelas"][0]["mapa"]
    assert mapa["entidade"] == "pacientes" and mapa["origem"] == "sinonimos" and not mapa["duvidas"]
    assert {c["coluna"]: c["campo"] for c in mapa["colunas"]} == {"Nome": "nome", "Celular": "telefone", "Data de nascimento": "nascimento",
                                                                   "Valor da sessão": "valor", "Situação": "status", "CPF": "cpf"}
    pac = cartao(e, "pacientes")
    assert pac["novos"] == 3
    textos = " ".join(p["texto"] for p in pac["lista_problemas"])
    assert "31/02/1980 não existe" in textos and "123.456.789-00 não confere" in textos
    assert any(p["onde"] == "Linha 6" for p in pac["lista_problemas"])    # the line as the file shows it
    assert e["ia"]["precisa"] is False
    r = api.post(f"/api/migracoes/{e['id']}/importar", json={})
    assert r.status_code == 200, r.text
    e = r.json()
    assert e["status"] == "importada" and e["resultado"]["contagem"]["pacientes"] == 3
    assert not claude.chamadas and usos_ia("migracao") == 0
    with no_consultorio():
        m = db.row("SELECT * FROM patients WHERE nome = 'Mariana Lopes Ávila'")
        h = db.row("SELECT * FROM patients WHERE nome = 'Heitor Brandão Lima'")
        c = db.row("SELECT * FROM patients WHERE nome = 'Conceição Araújo Prado'")
        assert (m["telefone"], m["cpf"], m["nascimento"], m["valor"], m["status"]) == ("11987654321", "52998224725", "1990-03-12", 180, "ativo")
        assert (h["valor"], h["status"], h["cpf"]) == (1200.5, "alta", "")
        assert c["nascimento"] is None
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id IN (?, ?, ?)", m["id"], h["id"], c["id"]) == 0  # nobody gets a welcome message
        assert db.value("SELECT dados FROM migracao_arquivos WHERE migracao_id = ?", e["id"]) is None              # the file left with the import
    # the history lists it, free, with what came in
    h = api.get("/api/migracoes").json()["migracoes"][0]
    assert h["id"] == e["id"] and h["ia_usada"] is False and h["contagem"]["pacientes"] == 3 and h["pode_desfazer"]


def test_mesmo_arquivo_de_novo_avisa_e_nao_duplica(api):
    e = nova(api)
    e = enviar(api, e["id"], "pacientes (1).csv", csv_cp1252())
    assert e["arquivos"][0]["repetido"]["migracao_id"]
    enviar(api, e["id"], "outra copia.csv", csv_cp1252(), status=409)       # the same file twice in one import
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    pac = cartao(e, "pacientes")
    assert pac["novos"] == 0 and pac["iguais"] == 3
    r = api.post(f"/api/migracoes/{e['id']}/importar", json={})
    assert r.status_code == 422 and "nada novo" in r.json()["detail"]


def test_xlsx_agenda_custos_e_cobrancas(api):
    hoje = db.now().date()
    sess = [("Ana Beatriz Torres", hoje - timedelta(days=14), time(9, 0), 200, "sim"),
            ("Ana Beatriz Torres", hoje - timedelta(days=7), time(9, 0), 200, "não"),
            ("Ana Beatriz Torres", hoje + timedelta(days=8), time(7, 0), 200, "não"),
            ("Beatriz Andrade", hoje - timedelta(days=21), time(7, 0), 130, "sim")]
    cust = [("Aluguel da sala", "Aluguel", 1500, date(hoje.year, hoje.month - 2, 10), "Sim"),
            ("Aluguel da sala", "Aluguel", 1500, date(hoje.year, hoje.month - 1, 10), "Sim"),
            ("Livro de TCC", "Livros", 120.9, hoje - timedelta(days=3), "Não")]
    e = nova(api)
    e = enviar(api, e["id"], "consultorio.xlsx", xlsx(sess, cust))
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ents = {t["nome"]: t["mapa"]["entidade"] for t in e["tabelas"]}
    assert ents == {"Agenda": "sessoes", "Despesas": "custos"}
    ag, cob, cus, pac = cartao(e, "sessoes"), cartao(e, "cobrancas"), cartao(e, "custos"), cartao(e, "pacientes")
    assert ag["novos"] == 4 and ag["extra"] == {"passadas": 3, "futuras": 1, "cobrancas": 4}
    assert pac["novos"] == 1 and "da agenda" in pac["amostra"][0]["O que acontece"]   # Ana Beatriz was not in the list: created
    assert cus["novos"] == 2 and cus["extra"]["regras"] == 1
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert e["resultado"]["contagem"]["sessoes"] == 4 and e["resultado"]["contagem"]["cobrancas"] == 4
    with no_consultorio():
        ana = db.row("SELECT * FROM patients WHERE nome = 'Ana Beatriz Torres'")
        ss = db.rows("SELECT a.inicio, a.status, a.primeira, c.valor, c.pago_em, c.cobrado_em FROM appointments a JOIN charges c ON c.appointment_id = a.id "
                     "WHERE a.patient_id = ? ORDER BY a.inicio", ana["id"])
        assert [s["status"] for s in ss] == ["realizada", "realizada", "agendada"] and ss[0]["primeira"] == 1
        assert ss[0]["pago_em"].startswith((hoje - timedelta(days=14)).isoformat()) and ss[1]["pago_em"] is None
        assert ss[1]["cobrado_em"] and ss[2]["cobrado_em"] is None      # old open charge: no automatic collection message
        assert ana["desde"] == (hoje - timedelta(days=14)).isoformat()
        regra = db.row("SELECT * FROM custos WHERE descricao = 'Aluguel da sala'")
        assert (regra["tipo"], regra["valor"], regra["dia"], regra["categoria"]) == ("mensal", 1500, 10, "aluguel")
        contas = db.rows("SELECT mes, paga_em, pulada FROM despesas WHERE custo_id = ? ORDER BY mes", regra["id"])
        assert [x["paga_em"] is not None for x in contas] == [True, True]
        livro = db.row("SELECT * FROM despesas WHERE descricao = 'Livro de TCC'")
        assert livro["categoria"] == "livros" and livro["valor"] == 120.9 and livro["custo_id"] is None
        # the automations of the next minute send nothing about what came from the past
        antes = db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ?", ana["id"])
        logic.run_automations()
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem IN ('cobranca', 'followup', 'questionario')", ana["id"]) == 0
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ?", ana["id"]) == antes


def test_cobrar_o_que_ficou_em_aberto_e_escolha_da_psicologa(api):
    hoje = db.now().date()
    txt = ("Paciente;Data;Hora;Valor;Pago\n"
           f"Celina Abreu Matos;{(hoje - timedelta(days=10)).strftime('%d/%m/%Y')};07:00;150;Não\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert e["opcoes"]["cobrar_antigas"] is False and any("como já cobrada" in a for a in e["previa"]["alertas"])
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"opcoes": {"cobrar_antigas": True}}).json()
    assert any("vai receber a mensagem de cobrança" in a for a in e["previa"]["alertas"])
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Celina Abreu Matos'")
        assert db.value("SELECT cobrado_em FROM charges WHERE patient_id = ?", pid) is None
        logic.run_automations()
        assert db.value("SELECT COUNT(*) FROM outbox WHERE patient_id = ? AND origem = 'cobranca'", pid) == 1


def test_paciente_que_existe_e_completado_sem_sobrescrever_e_desfazer_devolve(api):
    with no_consultorio():
        bia = db.row("SELECT * FROM patients WHERE nome = 'Beatriz Andrade'")
    assert bia["profissao"] == ""
    txt = ("Nome;Celular;Profissão;E-mail\n"
           f"Beatriz Andrade;(11) 90000-1111;Arquiteta;{bia['email']}\n"
           "Severina Duarte Paz;(11) 98888-7777;Professora;severina@exemplo.com.br\n")
    e = nova(api)
    e = enviar(api, e["id"], "cadastro.csv", txt.encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    pac = cartao(e, "pacientes")
    assert (pac["novos"], pac["completados"]) == (1, 1)
    assert "completa profissao" in next(a for a in pac["amostra"] if a["Nome"] == "Beatriz Andrade")["O que acontece"]
    mid = e["id"]
    e = api.post(f"/api/migracoes/{mid}/importar", json={}).json()
    with no_consultorio():
        depois = db.row("SELECT * FROM patients WHERE id = ?", bia["id"])
        assert depois["profissao"] == "Arquiteta" and depois["telefone"] == bia["telefone"]   # the phone she had stays
        sev = db.row("SELECT id FROM patients WHERE nome = 'Severina Duarte Paz'")["id"]
        # a change by hand after the import is kept when undoing
        with db.tx() as c:
            c.execute("UPDATE patients SET profissao = 'Arquiteta e urbanista' WHERE id = ?", (bia["id"],))
    r = api.post(f"/api/migracoes/{mid}/desfazer", json={})
    assert r.status_code == 200, r.text
    e = r.json()
    assert e["status"] == "desfeita" and e["resultado"]["desfeito"]["mantidos"] == 1
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM patients WHERE id = ?", sev) == 0
        assert db.value("SELECT profissao FROM patients WHERE id = ?", bia["id"]) == "Arquiteta e urbanista"
    assert api.post(f"/api/migracoes/{mid}/desfazer", json={}).status_code == 409


def test_desfazer_apaga_o_criado_e_devolve_o_completado(api):
    with no_consultorio():
        bia = db.row("SELECT * FROM patients WHERE nome = 'Beatriz Andrade'")
        with db.tx() as c:
            c.execute("UPDATE patients SET genero = '' WHERE id = ?", (bia["id"],))
        sessoes = db.value("SELECT COUNT(*) FROM appointments")
    txt = ("Nome;Sexo\nBeatriz Andrade;F\n").encode()
    hoje = db.now().date()
    agenda = ("Paciente;Data;Hora;Valor\n"
              f"Ícaro Mendes Rocha;{(hoje - timedelta(days=10)).strftime('%d/%m/%Y')};07:00;150\n"
              f"Ícaro Mendes Rocha;{(hoje + timedelta(days=9)).strftime('%d/%m/%Y')};07:00;150\n").encode()
    e = nova(api)
    enviar(api, e["id"], "generos.csv", txt)
    enviar(api, e["id"], "agenda.csv", agenda)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        assert db.value("SELECT genero FROM patients WHERE id = ?", bia["id"]) == "Feminino"
        icaro = db.value("SELECT id FROM patients WHERE nome = 'Ícaro Mendes Rocha'")
        assert db.value("SELECT COUNT(*) FROM appointments") == sessoes + 2
    e = api.post(f"/api/migracoes/{e['id']}/desfazer", json={}).json()
    assert e["resultado"]["desfeito"]["mantidos"] == 0
    with no_consultorio():
        assert db.value("SELECT genero FROM patients WHERE id = ?", bia["id"]) == ""
        assert db.value("SELECT COUNT(*) FROM patients WHERE id = ?", icaro) == 0
        assert db.value("SELECT COUNT(*) FROM appointments") == sessoes
        assert db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ?", icaro) == 0


def test_importacao_e_tudo_ou_nada(api, monkeypatch):
    txt = ("Paciente;Data;Evolução\n"
           "Telma Vasconcelos Rios;01/09/2026;Primeira sessão. Chegou indicada pela médica, com queixa de insônia há meses.\n").encode()
    e = nova(api)
    enviar(api, e["id"], "evolucoes.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert cartao(e, "evolucoes")["novos"] == 1 and cartao(e, "pacientes")["novos"] == 1
    antes = conta("SELECT COUNT(*) FROM patients"), conta("SELECT COUNT(*) FROM migracao_itens")

    def quebra(*a, **k):
        raise RuntimeError("disco cheio")
    monkeypatch.setattr(migracao, "_inserir_nota", quebra)
    with pytest.raises(RuntimeError):
        api.post(f"/api/migracoes/{e['id']}/importar", json={})
    assert (conta("SELECT COUNT(*) FROM patients"), conta("SELECT COUNT(*) FROM migracao_itens")) == antes
    assert conta("SELECT COUNT(*) FROM patients WHERE nome = 'Telma Vasconcelos Rios'") == 0
    assert api.get(f"/api/migracoes/{e['id']}").json()["status"] == "conferir"
    monkeypatch.undo()
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert e["resultado"]["contagem"]["evolucoes"] == 1
    with no_consultorio():
        n = db.row("SELECT n.* FROM notes n JOIN patients p ON p.id = n.patient_id WHERE p.nome = 'Telma Vasconcelos Rios'")
        assert n["rascunho"] == 0 and n["finalizada_em"] and n["migracao_id"] == e["id"] and n["data"] == "2026-09-01"


def test_plano_da_importacao_sai_da_transacao_e_e_refeito_se_algo_mudou(api, monkeypatch):
    montados = []
    original = migracao.Plano.montar

    def montar(self, *a, **k):
        montados.append(self)
        if escrever and len(montados) == 1:  # meanwhile, another tab registers the same patient
            with db.tx() as c:
                c.execute("INSERT INTO patients (nome, desde, telefone) VALUES ('Otília Brandão Seixas', '2026-10-05', '11987650000')")
        return original(self, *a, **k)
    monkeypatch.setattr(migracao.Plano, "montar", montar)
    # nothing written meanwhile: the plan made before the transaction is the one applied
    escrever = False
    e = nova(api)
    enviar(api, e["id"], "evolucoes-uma.csv", "Paciente;Data;Evolução\nJúlio Prates Lobo;03/09/2026;Primeira sessão, luto recente.\n".encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    montados.clear()
    assert api.post(f"/api/migracoes/{e['id']}/importar", json={}).status_code == 200
    assert len(montados) == 1
    # a write meanwhile: made again inside the transaction, against the data as it is now (no second Otília)
    escrever = True
    e = nova(api)
    enviar(api, e["id"], "evolucoes-outra.csv", "Paciente;Data;Evolução\nOtília Brandão Seixas;02/09/2026;Primeira sessão, ansiedade.\n".encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    montados.clear()
    assert api.post(f"/api/migracoes/{e['id']}/importar", json={}).status_code == 200
    assert len(montados) == 2
    assert conta("SELECT COUNT(*) FROM patients WHERE nome = 'Otília Brandão Seixas'") == 1
    assert conta("SELECT COUNT(*) FROM notes n JOIN patients p ON p.id = n.patient_id WHERE p.nome = 'Otília Brandão Seixas'") == 1


def test_sessao_futura_em_horario_ocupado_fica_de_fora(api):
    with no_consultorio():
        ocupada = db.row("SELECT a.inicio, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                         "WHERE a.status IN ('agendada', 'confirmada') AND a.inicio > ? ORDER BY a.inicio LIMIT 1", db.iso(db.now() + timedelta(days=2)))
    ini = datetime.fromisoformat(ocupada["inicio"])
    livre = ini.replace(hour=6)
    txt = ("Paciente;Data e hora\n"
           f"Úrsula Dantas Freire;{ini.strftime('%d/%m/%Y %H:%M')}\n"
           f"Úrsula Dantas Freire;{livre.strftime('%d/%m/%Y %H:%M')}\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ag = cartao(e, "sessoes")
    assert ag["novos"] == 1 and ag["problemas"] == 1 and ag["extra"]["conflitos"] == 1
    assert f"sessão com {ocupada['nome']}" in ag["lista_problemas"][0]["texto"]
    assert any("batem com horários" in a or "bate com horários" in a for a in e["previa"]["alertas"])
    api.delete(f"/api/migracoes/{e['id']}")


def test_calendario_ics_semanal_e_eventos(api):
    e = nova(api)
    enviar(api, e["id"], "agenda.ics", ics())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    mapa = e["tabelas"][0]["mapa"]
    assert mapa["origem"] == "fixo" and mapa["entidade"] == "sessoes" and not e["ia"]["precisa"]
    ag, ev = cartao(e, "sessoes"), cartao(e, "eventos")
    # Mondays from 7/9, 10 times, without 21/9: four in the past (realized), five to come
    assert ag["novos"] == 9 and (ag["extra"]["passadas"], ag["extra"]["futuras"]) == (4, 5)
    assert ev["novos"] == 2 and {a["Título"] for a in ev["amostra"]} == {"Dentista", "Feriado"}
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        q = db.value("SELECT id FROM patients WHERE nome = 'Quitéria Andrade Lemos'")
        inicios = [r["inicio"] for r in db.rows("SELECT inicio FROM appointments WHERE patient_id = ? ORDER BY inicio", q)]
        assert inicios[0] == "2026-09-07T06:30" and "2026-09-21T06:30" not in inicios and len(inicios) == 9
        assert db.value("SELECT duracao FROM appointments WHERE patient_id = ? LIMIT 1", q) == 50
        dentista = db.row("SELECT * FROM eventos WHERE titulo = 'Dentista'")
        assert (dentista["inicio"], dentista["fim"], dentista["local"], dentista["bloqueia"]) == ("2026-10-08T14:00", "2026-10-08T15:00", "Rua A, 10", 1)
        assert db.row("SELECT dia_todo, inicio FROM eventos WHERE titulo = 'Feriado'") == {"dia_todo": 1, "inicio": "2026-10-12"}


def test_contatos_lista_de_espera_convenios_e_json(api):
    e = nova(api)
    enviar(api, e["id"], "contatos.vcf", vcf())
    enviar(api, e["id"], "lista de espera.html", html())
    enviar(api, e["id"], "convenios.ods", ods())
    enviar(api, e["id"], "clientes.json", json_())
    enviar(api, e["id"], "export.xml", xml_registros())
    enviar(api, e["id"], "evolucoes.docx", docx())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ents = {t["arquivo"]: t["mapa"]["entidade"] for t in e["tabelas"]}
    assert ents == {"contatos.vcf": "pacientes", "lista de espera.html": "lista_espera", "convenios.ods": "convenios", "clientes.json": "pacientes",
                    "export.xml": "pacientes", "evolucoes.docx": "evolucoes"}
    assert cartao(e, "pacientes")["novos"] == 6 and cartao(e, "lista_espera")["novos"] == 2 and cartao(e, "convenios")["novos"] == 1
    assert cartao(e, "evolucoes")["novos"] == 1                  # Beatriz Andrade, who already exists
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        z = db.row("SELECT * FROM patients WHERE nome = 'Zuleica Moraes Pinto'")
        assert (z["telefone"], z["email"], z["nascimento"]) == ("11976543210", "zuleica@exemplo.com.br", "1979-08-21")
        assert db.value("SELECT cidade FROM patients WHERE nome = 'Wagner Pires Dantas'") == "Santos"
        assert db.value("SELECT cpf FROM patients WHERE nome = 'Otília Ramos Vieira'") == "11144477735"
        assert db.row("SELECT telefone, preferencia, origem FROM waitlist WHERE nome = 'Bruno Takeda Faria'") == {
            "telefone": "11988776655", "preferencia": "Manhã de preferência terça", "origem": "importacao"}
        assert db.row("SELECT registro_ans, valor_sessao FROM convenios WHERE nome = 'Saúde Bem Viver'") == {"registro_ans": "123456", "valor_sessao": 95.5}
        nota = db.row("SELECT n.* FROM notes n JOIN patients p ON p.id = n.patient_id WHERE p.nome = 'Beatriz Andrade' AND n.migracao_id = ?", e["id"])
        assert nota["data"] == "2026-08-15" and nota["texto"].startswith("Sessão de acolhimento")


def test_editar_o_mapa_e_responder_reaplica_sem_ia(api, claude):
    txt = ("Paciente;Dia;Horário;Honorário\n"
           "Xavier Antunes Dias;05/09/2026;10:00;150\n"
           "Xavier Antunes Dias;06/09/2026;10:00;150\n"
           "Xavier Antunes Dias;09/07/2026;10:00;150\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    q = next(q for q in e["perguntas"] if q["tipo"] == "formato")
    assert "dia/mês ou mês/dia" in q["pergunta"] and q["recomendada"] == 0
    assert {a["Data"] for a in cartao(e, "sessoes")["amostra"]} == {"05/09/2026", "06/09/2026", "09/07/2026"}
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"respostas": {q["id"]: 1}}).json()
    assert {a["Data"] for a in cartao(e, "sessoes")["amostra"]} == {"09/05/2026", "09/06/2026", "07/09/2026"}
    t = e["tabelas"][0]
    colunas = [{**c, "campo": "" if c["coluna"] == "Honorário" else c["campo"]} for c in t["mapa"]["colunas"]]
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"tabelas": {t["id"]: {"entidade": "sessoes", "colunas": colunas}},
                                                     "opcoes": {"cobrancas_das_sessoes": False}}).json()
    assert e["tabelas"][0]["mapa"]["origem"] == "manual"
    assert all(a["Valor"] == "" for a in cartao(e, "sessoes")["amostra"])
    assert api.put(f"/api/migracoes/{e['id']}/mapa", json={"tabelas": {t["id"]: {"entidade": "sessoes", "colunas": [
        {"coluna": "Dia", "campo": "data"}, {"coluna": "Horário", "campo": "data"}]}}}).status_code == 422
    assert not claude.chamadas
    api.delete(f"/api/migracoes/{e['id']}")


def test_ia_mapeia_so_com_amostra_mascarada_e_gasta_um_pedido(api, claude):
    txt = ("Cliente atendido;Contato (zap);Doc.;Dt. do evento;Hr;Vlr;Sit.\n"
           "Rosângela Prates Neves;(11) 97777-1234;529.982.247-25;02/09/2026;15:00;180;P\n"
           "Rosângela Prates Neves;(11) 97777-1234;529.982.247-25;16/09/2026;15:00;180;F\n"
           "Teodoro Macedo Lins;(21) 96666-4321;111.444.777-35;03/09/2026;16:00;200;P\n").encode()
    e = nova(api)
    enviar(api, e["id"], "relatorio do sistema antigo.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    t = e["tabelas"][0]
    assert t["mapa"]["duvidas"] and e["ia"]["precisa"] and e["ia"]["pode"] and e["ia"]["restantes"] == 1
    claude.respostas["mapa"] = {"tabelas": [{"tabela": t["id"], "entidade": "sessoes", "confianca": 0.9, "liga_paciente_por": "Doc.",
                                             "observacoes": "Parece a agenda do sistema antigo — com presença.",
                                             "colunas": [{"coluna": "Cliente atendido", "campo": "paciente", "formato": "", "mapa_valores": []},
                                                         {"coluna": "Contato (zap)", "campo": "telefone", "formato": "", "mapa_valores": []},
                                                         {"coluna": "Doc.", "campo": "cpf", "formato": "", "mapa_valores": []},
                                                         {"coluna": "Dt. do evento", "campo": "data", "formato": "DD/MM/AAAA", "mapa_valores": []},
                                                         {"coluna": "Hr", "campo": "hora", "formato": "", "mapa_valores": []},
                                                         {"coluna": "Vlr", "campo": "valor", "formato": "reais", "mapa_valores": []},
                                                         {"coluna": "Sit.", "campo": "status", "formato": "", "mapa_valores": [{"de": "P", "para": "realizada"},
                                                                                                                              {"de": "X", "para": "inventado"}]},
                                                         {"coluna": "Inexistente", "campo": "nome", "formato": "", "mapa_valores": []}]}],
                                 "perguntas": [{"tabela": t["id"], "coluna": "Sit.", "tipo": "valor", "valor": "F", "pergunta": "“F” quer dizer que faltou?",
                                                "opcoes": [{"rotulo": "Sim, faltou", "escolha": "faltou"}, {"rotulo": "Não, foi desmarcada", "escolha": "cancelada"}],
                                                "recomendada": 0},
                                               {"tabela": "999.0", "coluna": "x", "tipo": "valor", "valor": "", "pergunta": "?", "opcoes": [], "recomendada": 0}]}
    r = api.post(f"/api/migracoes/{e['id']}/ia", json={})
    assert r.status_code == 200, r.text
    e = r.json()
    mapa = e["tabelas"][0]["mapa"]
    assert mapa["origem"] == "ia" and mapa["entidade"] == "sessoes" and mapa["liga_paciente_por"] == "Doc."
    assert mapa["valores"]["Sit."] == {"P": "realizada", "F": "faltou"}       # "inventado" dropped; F from the recommended answer
    assert mapa["observacoes"] == "Parece a agenda do sistema antigo, com presença."
    assert [q["pergunta"] for q in e["perguntas"]] == ["“F” quer dizer que faltou?"]
    assert cartao(e, "sessoes")["novos"] == 3
    assert e["conferencia"]["resumo"].startswith("Vêm pacientes") and "—" not in e["conferencia"]["resumo"]
    assert e["ia"]["usada"] and e["ia"]["origem"] == "gratis"
    # what the model saw: titles, statistics and masked samples, never a name, CPF, phone or e-mail
    mapa_req = next(k for k in claude.chamadas if k["output_config"]["format"]["schema"]["required"] == ["tabelas", "perguntas"])
    enviado = json.dumps(mapa_req["messages"], ensure_ascii=False) + mapa_req["system"]
    for real in ("Rosângela", "Prates", "Teodoro", "Macedo", "97777-1234", "96666-4321", "529.982.247-25", "111.444.777-35"):
        assert real not in enviado
    assert "R. P. N." in enviado and "Dt. do evento" in enviado and mapa_req["model"] == ia.MODELO
    check = next(k for k in claude.chamadas if k["output_config"]["format"]["schema"]["required"] == ["resumo", "alertas"])
    assert check["model"] == "claude-haiku-5-5" and "Rosângela" not in json.dumps(check["messages"], ensure_ascii=False)
    assert usos_ia("migracao") == 1 and usos_ia("migracao_extra") == 1
    # one more question answered the other way: re-applied at once, without the model
    n = len(claude.chamadas)
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"respostas": {e["perguntas"][0]["id"]: 1}}).json()
    assert len(claude.chamadas) == n
    assert any(a["Situação"] == "Desmarcada" for a in cartao(e, "sessoes")["amostra"])
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert api.get("/api/migracoes").json()["migracoes"][0]["ia_origem"] == "gratis"
    with no_consultorio():
        assert db.value("SELECT a.status FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE p.cpf = '52998224725' AND a.inicio LIKE '2026-09-16%'") == "cancelada"

    # the free request is gone: the next import with doubt answers 402, and goes on without the AI
    e = nova(api)
    enviar(api, e["id"], "outro relatorio.csv", txt.replace(b"Rosangela", b"Rosa"))
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert e["ia"]["restantes"] == 0 and not e["ia"]["pode"]
    r = api.post(f"/api/migracoes/{e['id']}/ia", json={})
    assert r.status_code == 402 and r.json()["cota"] == "migracao" and "Pedidos de IA" in r.json()["detail"]
    r = api.post(f"/api/migracoes/{e['id']}/ler", json={"ia": True})
    assert r.status_code == 402
    e = api.get(f"/api/migracoes/{e['id']}").json()
    assert e["status"] == "conferir" and e["previa"]          # what the code read is all there
    api.delete(f"/api/migracoes/{e['id']}")


def test_foto_lida_pela_ia_e_foto_do_consultorio(api, claude):
    central.ia_nao_contar(SLUG["s"], "migracao", "teste: a importação gratuita volta")  # as if the team had given one more
    e = nova(api)
    enviar(api, e["id"], "agenda de papel.png", png())
    e = enviar(api, e["id"], "sala.png", png() + b"\x00")       # another file (other bytes), a picture of the room
    fotos = {a["nome"]: a for a in e["arquivos"]}
    assert fotos["agenda de papel.png"]["extrair"] and fotos["sala.png"]["imagem"]
    claude.respostas["extrair"] = {"tabelas": [{"nome": "Agenda da semana", "entidade": "sessoes", "colunas": ["Nome", "Dia", "Hora"],
                                                "linhas": [["Valdirene Souto Maia", "01/10/2026", "08:00"], ["Valdirene Souto Maia", "", ""]],
                                                "campos": [{"coluna": "Nome", "campo": "paciente", "formato": ""}, {"coluna": "Dia", "campo": "data", "formato": "DD/MM/AAAA"},
                                                           {"coluna": "Hora", "campo": "hora", "formato": ""}], "observacoes": ""}],
                                   "foto": {"tipo": "nenhuma", "descricao": ""}}
    r = api.post(f"/api/migracoes/{e['id']}/arquivos/{fotos['agenda de papel.png']['id']}/extrair", json={})
    assert r.status_code == 200, r.text
    claude.respostas["extrair"] = {"tabelas": [], "foto": {"tipo": "espaco", "descricao": "Sala de atendimento"}}
    e = api.post(f"/api/migracoes/{e['id']}/arquivos/{fotos['sala.png']['id']}/extrair", json={}).json()
    sala = next(a for a in e["arquivos"] if a["nome"] == "sala.png")
    assert sala["foto_ia"] == "espaco" and not sala["extrair"]
    assert usos_ia("migracao") == 1 and usos_ia("migracao_extra") >= 2   # the free one was spent before: these only cost
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ag = cartao(e, "sessoes")
    assert ag["novos"] == 1 and ag["problemas"] == 1
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"fotos": {str(sala["id"]): "espaco"}}).json()
    assert cartao(e, "fotos")["novos"] == 1
    assert api.get(sala["imagem"]).content.startswith(b"\x89PNG")
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert e["resultado"]["contagem"]["fotos"] == 1
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM imagens WHERE papel = 'espaco'") >= 1


def docx_texto() -> bytes:
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    ps = ["Anotações de atendimento", "12/09/2026, Beatriz Andrade: falou da viagem com o irmão e de como foi voltar à casa do pai.",
          "19/09/2026, Beatriz Andrade: semana mais leve; retomou as caminhadas pela manhã."]
    doc = f'<?xml version="1.0"?><w:document {w}><w:body>' + "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in ps) + "</w:body></w:document>"
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("word/document.xml", doc)
    return b.getvalue()


def test_livro_caixa_entradas_eventos_e_texto_solto(api, claude):
    caixa = ("Data;Histórico;Entrada;Saída;Saldo\n"
             "01/09/2026;Repasse da clínica parceira;950,00;;950,00\n"
             "03/09/2026;Aluguel da sala;;1.500,00;-550,00\n"
             "10/09/2026;Conta de luz (Enel);;189,90;-739,90\n").encode()
    entradas = ("Data;Descrição;Valor;Quem pagou;CNPJ;Convênio\n"
                "15/09/2026;Lote de agosto;2.380,00;Operadora Vida Plena;11.222.333/0001-81;Vida Plena\n").encode()
    eventos = ("Evento;Data;Hora;Local\nSupervisão em grupo;07/10/2026;07:00;Online\nCongresso de TCC;20/11/2026;;São Paulo\n").encode()
    central.ia_nao_contar(SLUG["s"], "migracao", "teste: a importação gratuita volta")
    e = nova(api)
    enviar(api, e["id"], "livro caixa 2026.csv", caixa)
    enviar(api, e["id"], "recebimentos.csv", entradas)
    enviar(api, e["id"], "compromissos.csv", eventos)
    e = enviar(api, e["id"], "anotacoes.docx", docx_texto())
    texto = next(a for a in e["arquivos"] if a["nome"] == "anotacoes.docx")
    assert texto["tipo"] == "texto" and texto["extrair"]
    claude.respostas["extrair"] = {"tabelas": [{"nome": "Anotações", "entidade": "evolucoes", "colunas": ["Data", "Paciente", "Texto"],
                                                "linhas": [["12/09/2026", "Beatriz Andrade", "Falou da viagem com o irmão e de como foi voltar à casa do pai."],
                                                           ["19/09/2026", "Beatriz Andrade", "Semana mais leve; retomou as caminhadas pela manhã."]],
                                                "campos": [{"coluna": "Data", "campo": "data", "formato": "DD/MM/AAAA"}, {"coluna": "Paciente", "campo": "paciente", "formato": ""},
                                                           {"coluna": "Texto", "campo": "texto", "formato": ""}], "observacoes": ""}],
                                   "foto": {"tipo": "nenhuma", "descricao": ""}}
    r = api.post(f"/api/migracoes/{e['id']}/ler", json={"ia": True})
    assert r.status_code == 200, r.text
    e = r.json()
    doc = next(k for k in claude.chamadas if k["output_config"]["format"]["schema"]["required"] == ["tabelas", "foto"])
    assert doc["messages"][0]["content"][1]["source"]["type"] == "text"          # loose text goes as a document
    ents = {t["arquivo"]: t["mapa"]["entidade"] for t in e["tabelas"]}
    assert ents == {"livro caixa 2026.csv": "caixa", "recebimentos.csv": "entradas", "compromissos.csv": "eventos", "anotacoes.docx": "evolucoes"}
    assert cartao(e, "entradas")["novos"] == 2 and cartao(e, "custos")["novos"] == 2 and cartao(e, "eventos")["novos"] == 2
    assert cartao(e, "evolucoes")["novos"] == 2 and cartao(e, "convenios")["novos"] == 1   # the plan named in the income comes in
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        lote = db.row("SELECT * FROM lancamentos WHERE descricao = 'Lote de agosto'")
        assert (lote["origem"], lote["valor"], lote["pagador_doc"], lote["pago_em"], lote["migracao_id"]) == ("convenio", 2380, "11222333000181", "2026-09-15", e["id"])
        assert db.value("SELECT nome FROM convenios WHERE id = ?", lote["convenio_id"]) == "Vida Plena"
        assert db.row("SELECT categoria, paga_em FROM despesas WHERE descricao = 'Conta de luz (Enel)'") == {"categoria": "energia", "paga_em": "2026-09-10"}
        assert db.value("SELECT origem FROM lancamentos WHERE descricao = 'Repasse da clínica parceira'") == "externo"
        cong = db.row("SELECT * FROM eventos WHERE titulo = 'Congresso de TCC'")
        assert (cong["inicio"], cong["dia_todo"], cong["local"]) == ("2026-11-20", 1, "São Paulo")
        assert db.value("SELECT inicio FROM eventos WHERE titulo = 'Supervisão em grupo'") == "2026-10-07T07:00"
        assert db.value("SELECT COUNT(*) FROM notes WHERE migracao_id = ?", e["id"]) == 2


def test_limites_e_erros_claros(api, monkeypatch):
    e = nova(api)
    r = api.post(f"/api/migracoes/{e['id']}/arquivos", json={"nome": "velho.xls", "dados": base64.b64encode(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 900).decode()})
    assert r.status_code == 422 and "salve como XLSX ou CSV" in r.json()["detail"]
    r = api.post(f"/api/migracoes/{e['id']}/arquivos", json={"nome": "bomba.xml", "dados": base64.b64encode(xml_bomba()).decode()})
    assert r.status_code == 422 and "segurança" in r.json()["detail"]
    r = api.post(f"/api/migracoes/{e['id']}/arquivos", json={"nome": "x.csv", "dados": "não é base64!"})
    assert r.status_code == 422
    monkeypatch.setattr(migracao, "MAX_ARQUIVO", 100)
    r = api.post(f"/api/migracoes/{e['id']}/arquivos", json={"nome": "grande.csv", "dados": base64.b64encode(b"Nome\n" + b"a" * 200).decode()})
    assert r.status_code == 413
    assert api.post(f"/api/migracoes/{e['id']}/ler", json={}).status_code == 422          # nothing sent yet
    # a body over the general 2 MB passes on this route only
    grande = base64.b64encode(b"Nome;Celular\n" + b"Fulano de Tal;11987654321\n" * 120_000).decode()
    monkeypatch.setattr(migracao, "MAX_ARQUIVO", 10 * 1024 * 1024)
    r = api.post(f"/api/migracoes/{e['id']}/arquivos", json={"nome": "muitos.csv", "dados": grande})
    assert r.status_code == 200, r.text[:200]
    assert api.post("/api/custos", json={"descricao": "x" * (3 * 1024 * 1024)}).status_code == 413
    api.delete(f"/api/migracoes/{e['id']}")


def test_modelos_de_planilha_se_leem_sem_ia(api):
    for nome, ent in (("pacientes.csv", "pacientes"), ("agenda.csv", "sessoes"), ("financeiro.csv", "custos")):
        r = api.get(f"/api/migracoes/modelos/{nome}")
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and f"Modelo de {nome}" in r.headers["content-disposition"]
        t = L.ler(nome, r.content)["tabelas"][0]
        mapa = migracao.mapear({**t, "id": "1.0"}, L.estatistica(t), nome)
        assert mapa["entidade"] == ent and not mapa["duvidas"], (nome, mapa)
        assert all(c["campo"] for c in mapa["colunas"]), (nome, mapa["colunas"])
    assert api.get("/api/migracoes/modelos/outro.csv").status_code == 404


def test_arquivos_de_importacao_largada_somem_em_30_dias(api):
    e = nova(api)
    enviar(api, e["id"], "pacientes.csv", ("Nome;Celular\nGilda Prado Nunes;11987650000\n").encode())
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE migracoes SET atualizado_em = ? WHERE id = ?", (db.iso(db.now() - timedelta(days=31)), e["id"]))
        assert migracao.limpar() == 1
        assert db.value("SELECT COUNT(*) FROM migracao_arquivos WHERE migracao_id = ? AND (dados IS NOT NULL OR tabelas IS NOT NULL)", e["id"]) == 0
    assert api.get(f"/api/migracoes/{e['id']}").json()["status"] == "expirada"
    assert api.get("/api/migracoes").json()["aberta"] is None


def test_paciente_nao_entra_nas_rotas(api):
    with no_consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Marina Lopes'")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "marina.mig@exemplo.com.br", "senha": "senha-forte-2"}).status_code == 200
        assert pac.get("/api/migracoes").status_code == 403
        assert pac.post("/api/migracoes", json={}).status_code == 403


# ------------------------------------------------------------------ QA: the AI's limits per import
def _pedido_de_volta():
    """As if the team had given the free import back: the last one that counted stops counting."""
    central.ia_nao_contar(SLUG["s"], "migracao", "teste: a importação volta")


def test_leituras_da_ia_tem_teto_e_o_mesmo_arquivo_nao_e_lido_de_novo(api, claude):
    _pedido_de_volta()
    e = nova(api)
    e = enviar(api, e["id"], "agenda de papel.png", png())
    aid = e["arquivos"][0]["id"]
    claude.respostas["extrair"] = {"tabelas": [{"nome": "Agenda", "entidade": "sessoes", "colunas": ["Nome", "Dia", "Hora"],
                                                "linhas": [["Yara Penteado Lins", "01/10/2026", "08:00"]],
                                                "campos": [{"coluna": "Nome", "campo": "paciente", "formato": ""}, {"coluna": "Dia", "campo": "data", "formato": "DD/MM/AAAA"},
                                                           {"coluna": "Hora", "campo": "hora", "formato": ""}], "observacoes": ""}],
                                   "foto": {"tipo": "nenhuma", "descricao": ""}}
    e = api.post(f"/api/migracoes/{e['id']}/arquivos/{aid}/extrair", json={}).json()
    assert e["ia"]["usada"] and e["ia"]["leituras"] == 1 and len(claude.chamadas) == 1
    # taken out and sent again (the loop the review found): it comes back read, and the model is not called
    for _ in range(3):
        e = api.delete(f"/api/migracoes/{e['id']}/arquivos/{e['arquivos'][0]['id']}").json()
        e = enviar(api, e["id"], "agenda de papel.png", png())
        a = e["arquivos"][0]
        assert a["extraido"] and not a["extrair"] and a["tabelas"][0]["linhas"] == 1
        r = api.post(f"/api/migracoes/{e['id']}/arquivos/{a['id']}/extrair", json={})
        assert r.status_code == 200
    assert len(claude.chamadas) == 1 and e["ia"]["leituras"] == 1
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert cartao(e, "sessoes")["novos"] == 1
    # other pictures: the import reads up to the cap, then answers 409 without calling the model
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE migracoes SET ia_leituras = ? WHERE id = ?", (migracao.MAX_LEITURAS_IA - 1, e["id"]))
    for i in (1, 2):
        e = enviar(api, e["id"], f"pagina {i}.png", png() + bytes([i]))
    outras = [a["id"] for a in e["arquivos"] if a["extrair"]]
    assert len(outras) == 2 and e["ia"]["pode_ler"]
    assert api.post(f"/api/migracoes/{e['id']}/arquivos/{outras[0]}/extrair", json={}).status_code == 200
    n = len(claude.chamadas)
    r = api.post(f"/api/migracoes/{e['id']}/arquivos/{outras[1]}/extrair", json={})
    assert r.status_code == 409 and "comece outra importação" in r.json()["detail"]
    assert len(claude.chamadas) == n
    e = api.get(f"/api/migracoes/{e['id']}").json()
    assert not e["ia"]["pode_ler"] and e["ia"]["leituras"] == migracao.MAX_LEITURAS_IA
    # the reading of the whole import (ia: true) stops at the cap too, without an error (only the check of the counts goes)
    assert api.post(f"/api/migracoes/{e['id']}/ler", json={"ia": True}).status_code == 200
    assert sum(1 for k in claude.chamadas[n:] if k["output_config"]["format"]["schema"]["required"] == ["tabelas", "foto"]) == 0
    api.delete(f"/api/migracoes/{e['id']}")


def test_mapa_da_ia_conta_tambem_as_tentativas_que_falham(api, claude, monkeypatch):
    _pedido_de_volta()
    txt = ("Cliente atendido;Dt. do evento;Hr;Vlr;Sit.\nRosa Prates Neves;02/09/2026;15:00;180;P\nTeodoro Macedo Lins;03/09/2026;16:00;200;F\n").encode()
    e = nova(api)
    enviar(api, e["id"], "relatorio.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert e["ia"]["duvidas"]
    falhas = []

    def longa(**kw):
        falhas.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text="{")], stop_reason="max_tokens", model=kw["model"],
                               usage=SimpleNamespace(input_tokens=3000, output_tokens=16000, cache_read_input_tokens=0, cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", longa)
    for _ in range(migracao.MAX_MAPAS_IA):
        assert api.post(f"/api/migracoes/{e['id']}/ia", json={}).status_code == 502
    r = api.post(f"/api/migracoes/{e['id']}/ia", json={})
    assert r.status_code == 409 and len(falhas) == migracao.MAX_MAPAS_IA
    e = api.get(f"/api/migracoes/{e['id']}").json()
    assert not e["ia"]["pode_mapear"] and not e["ia"]["usada"]   # failed attempts cost the team, never the psychologist's request
    api.delete(f"/api/migracoes/{e['id']}")


def test_conferencia_so_com_ia_escolhida_sem_repetir_e_com_teto(api, claude):
    txt = ("Nome;Celular\nVera Lúcia Assunção;11987650101\nWalter Bastos Neto;11987650102\n").encode()
    e = nova(api)
    enviar(api, e["id"], "pacientes.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={"usar_ia": False}).json()
    assert not e["usar_ia"]
    for _ in range(3):
        assert api.post(f"/api/migracoes/{e['id']}/conferir", json={}).status_code == 200
    assert not claude.chamadas                                       # no AI chosen: no check
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={"usar_ia": True}).json()
    for _ in range(4):
        e = api.post(f"/api/migracoes/{e['id']}/conferir", json={}).json()
    assert len(claude.chamadas) == 1 and e["conferencia"]["resumo"]   # the same counts are checked once
    assert claude.chamadas[0]["model"] == migracao.MODELO_CONFERENCIA
    # other counts: the old summary is hidden (it no longer says what comes in), and a new check is allowed
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"tabelas": {e["tabelas"][0]["id"]: {"entidade": "lista_espera"}}}).json()
    assert e["conferencia"] is None
    e = api.post(f"/api/migracoes/{e['id']}/conferir", json={}).json()
    assert len(claude.chamadas) == 2 and e["conferencia"]
    # the cap per import, then per consultório per day
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE migracoes SET ia_conferencias = ?, conferencia = '{}' WHERE id = ?", (migracao.MAX_CONFERENCIAS, e["id"]))
    assert api.post(f"/api/migracoes/{e['id']}/conferir", json={}).json()["conferencia"] is None
    assert len(claude.chamadas) == 2
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE migracoes SET ia_conferencias = 0 WHERE id = ?", (e["id"],))
    for _ in range(migracao.MAX_CONFERENCIAS_DIA):
        central.registrar_ia(SLUG["s"], "migracao_extra", migracao.MODELO_CONFERENCIA, ok=True)
    assert api.post(f"/api/migracoes/{e['id']}/conferir", json={}).json()["conferencia"] is None
    assert len(claude.chamadas) == 2
    api.delete(f"/api/migracoes/{e['id']}")


def test_titulos_que_sao_nomes_vao_mascarados_para_a_ia(api, claude):
    _pedido_de_volta()
    txt = ("Data;Rosângela Prates;Teodoro Macedo;Anotação\n02/09/2026;P;F;x\n09/09/2026;P;P;y\n16/09/2026;F;P;z\n").encode()
    e = nova(api)
    enviar(api, e["id"], "frequencia.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    tid = e["tabelas"][0]["id"]
    assert e["ia"]["duvidas"]
    claude.respostas["mapa"] = {"tabelas": [{"tabela": tid, "entidade": "sessoes", "confianca": 0.5, "liga_paciente_por": "",
                                             "observacoes": "", "colunas": [{"coluna": "Coluna B (R. P.)", "campo": "status", "formato": "", "mapa_valores": []},
                                                                            {"coluna": "Data", "campo": "data", "formato": "DD/MM/AAAA", "mapa_valores": []}]}],
                                "perguntas": [{"tabela": tid, "coluna": "Coluna C (T. M.)", "tipo": "campo", "valor": "",
                                               "pergunta": "“Coluna C (T. M.)” é a presença?", "recomendada": 1,
                                               "opcoes": [{"rotulo": "Sim", "escolha": "status"}, {"rotulo": "Não", "escolha": ""}]}]}
    e = api.post(f"/api/migracoes/{e['id']}/ia", json={}).json()
    pedido = next(k for k in claude.chamadas if k["output_config"]["format"]["schema"]["required"] == ["tabelas", "perguntas"])
    enviado = json.dumps(pedido["messages"], ensure_ascii=False)
    assert "Rosângela" not in enviado and "Teodoro" not in enviado and "Coluna B (R. P.)" in enviado
    mapa = e["tabelas"][0]["mapa"]
    assert {c["coluna"]: c["campo"] for c in mapa["colunas"]}["Rosângela Prates"] == "status"   # read back with the real title
    assert e["perguntas"][0]["coluna"] == "Teodoro Macedo" and "Teodoro Macedo" in e["perguntas"][0]["pergunta"]
    api.delete(f"/api/migracoes/{e['id']}")


# ------------------------------------------------------------------ QA: hostile files are refused fast, with words
def test_arquivos_hostis_nao_derrubam_o_servidor():
    import time as relogio

    def z(membros: dict) -> bytes:
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as zz:
            for n, d in membros.items():
                zz.writestr(n, d)
        return b.getvalue()
    inicio = relogio.time()
    # a zip of zips: the inner ones are not opened
    fundo = z({"zeros.csv": b"0;" * 2_000_000})
    for _ in range(3):
        fundo = z({f"n{i}.zip": fundo for i in range(8)})
    with pytest.raises(L.ErroLeitura):
        L.ler("bomba.zip", fundo)
    # what a zip unpacks to, all members together, has a ceiling
    grande = z({f"p{i}.csv": b"\x00" * 9_000_000 for i in range(8)})
    with pytest.raises(L.ErroLeitura, match="grande demais"):
        L.ler("grande.zip", grande)
    # entities in a spreadsheet's parts, a span of millions in Word, spaces of millions in LibreOffice
    risos = z({"xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets/></workbook>',
               "xl/sharedStrings.xml": '<?xml version="1.0"?><!DOCTYPE s [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><sst><si><t>&b;</t></si></sst>'})
    with pytest.raises(L.ErroLeitura, match="segurança"):
        L.ler("risos.xlsx", risos)
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    span = z({"word/document.xml": f'<w:document {w}><w:body><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="900000000"/></w:tcPr><w:p><w:r><w:t>Nome</w:t></w:r></w:p></w:tc></w:tr>'
                                    '<w:tr><w:tc><w:p><w:r><w:t>Fulano de Tal</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'})
    assert len(L.ler("span.docx", span)["tabelas"][0]["colunas"]) <= L.MAX_COLUNAS
    ns = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
          'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"')
    cel = '<table:table-cell table:number-columns-repeated="1000" office:value-type="string"><text:p>x<text:s text:c="900000000"/>y</text:p></table:table-cell>'
    largo = z({"mimetype": "application/vnd.oasis.opendocument.spreadsheet",
               "content.xml": f'<office:document-content {ns}><office:body><office:spreadsheet><table:table table:name="A">'
                              + ('<table:table-row table:number-rows-repeated="1000">' + cel * 3000 + "</table:table-row>") * 2
                              + "</table:table></office:spreadsheet></office:body></office:document-content>"})
    t = L.ler("largo.ods", largo)["tabelas"][0]
    assert len(t["colunas"]) == L.MAX_COLUNAS and len(t["linhas"][0][0]) < 100
    # a page with cells spanning fifty columns each, and tables inside tables
    pagina = ("<table><tr><th>Nome</th></tr><tr>" + '<td colspan="50">x</td>' * 50_000 + "</tr></table>"
              + "<table>" * 5000 + "<tr><td>a</td></tr>" + "</table>" * 5000).encode()
    assert len(L.ler("largo.html", pagina)["tabelas"][0]["colunas"]) <= L.MAX_COLUNAS
    # a line of millions of fields, an XML of a million elements, a JSON of a million objects
    assert len(L.ler("largo.csv", ("Nome" + ";" * 2_000_000 + "\nFulano\n").encode())["tabelas"][0]["colunas"]) <= L.MAX_COLUNAS
    with pytest.raises(L.ErroLeitura, match="demais"):
        L.ler("muitos.xml", b"<r>" + b"<a/>" * 1_000_000 + b"</r>")
    with pytest.raises(L.ErroLeitura, match="demais"):
        L.ler("muitos.json", b"[" + b"{}," * 1_000_000 + b"{}]")
    # a PDF crafted to make the page count crawl
    assert L.ler("lento.pdf", b"%PDF-1.4\n" + b"/Type /Pages " * 300_000)["tipo"] == "pdf"
    assert relogio.time() - inicio < 20


def test_planilha_xlsx_lida_aos_poucos_mantem_datas_e_abas():
    hoje = date(2026, 10, 5)
    sessoes = [(f"Paciente {i:05d} Silva", hoje - timedelta(days=i % 300), time(8 + i % 10, 0), 150, "sim") for i in range(3000)]
    r = L.ler("grande.xlsx", xlsx(sessoes, [("Aluguel", "aluguel", 1500, hoje, "sim")]))
    ag, desp = r["tabelas"]
    assert len(ag["linhas"]) == 3000 and ag["linhas"][1][1:3] == [(hoje - timedelta(days=1)).isoformat(), "09:00"]
    assert desp["linhas"][0][3] == hoje.isoformat()


# ------------------------------------------------------------------ QA: what the plan does with real-life sheets
def test_extrato_com_sinal_vira_livro_caixa_e_saida_nao_vira_entrada(api):
    extrato = ("Extrato de conta corrente\n\nData;Lançamento;Detalhes;Valor;Saldo\n"
               "02/09/2026;PIX RECEBIDO;FULANO DE TAL;180,00;3.430,00\n"
               "05/09/2026;PAGTO ALUGUEL SALA 12;IMOBILIARIA BOA VISTA;-1.800,00;1.630,00\n"
               "08/09/2026;DEB AUTOMATICO ENEL;CONTA DE LUZ;-189,90;1.440,10\n"
               "10/09/2026;TED RECEBIDA;OPERADORA SAUDE;1.230,00;2.670,10\n").encode()
    e = nova(api)
    enviar(api, e["id"], "extrato setembro.csv", extrato)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    mapa = e["tabelas"][0]["mapa"]
    assert mapa["entidade"] == "caixa" and not mapa["duvidas"]
    assert cartao(e, "entradas")["novos"] == 2 and cartao(e, "custos")["novos"] == 2
    custos_ = {a["Descrição"]: a["Categoria"] for a in cartao(e, "custos")["amostra"]}   # the details name who was paid
    assert custos_["PAGTO ALUGUEL SALA 12 (IMOBILIARIA BOA VISTA)"] == "Aluguel da clínica"
    assert custos_["DEB AUTOMATICO ENEL (CONTA DE LUZ)"] == "Energia elétrica"
    # chosen as income by hand, a negative value is left out and says why
    e = api.put(f"/api/migracoes/{e['id']}/mapa", json={"tabelas": {e["tabelas"][0]["id"]: {"entidade": "entradas"}}}).json()
    ent = cartao(e, "entradas")
    assert ent["novos"] == 2 and ent["problemas"] == 2 and "parece uma saída" in ent["lista_problemas"][0]["texto"]
    api.delete(f"/api/migracoes/{e['id']}")


def test_irmaos_com_o_telefone_da_mae_nao_viram_um_paciente(api):
    txt = ("Nome;Celular;CPF\n"
           "Pedro Henrique Sampaio;(11) 98765-0909;526.018.159-06\n"
           "Ana Luiza Sampaio;(11) 98765-0909;526.018.159-06\n"
           "Pedro H. Sampaio;11987650909;\n").encode()
    e = nova(api)
    enviar(api, e["id"], "familia.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    pac = cartao(e, "pacientes")
    assert pac["novos"] == 2                                          # the third line is Pedro again (same phone, same first name)
    textos = " ".join(p["texto"] for p in pac["lista_problemas"])
    assert "também está no cadastro de Pedro Henrique Sampaio" in textos and "Pedro H. Sampaio aparece de novo" in textos
    api.delete(f"/api/migracoes/{e['id']}")


def test_formula_de_planilha_nao_vira_dado_e_aviso_honesto(api):
    txt = ("Nome;Celular;Observações;Início\n"
           '=HYPERLINK("http://golpe.exemplo";"Clique");11987650001;normal;\n'
           "Ana Clara Souza;(11) 3456-7890;=cmd|' /C calc'!A0;03/2025\n"
           "Bruno Teles Faria;11987650003;- começou em março;\n").encode()
    e = nova(api)
    enviar(api, e["id"], "formulas.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    pac = cartao(e, "pacientes")
    assert [a["Nome"] for a in pac["amostra"]] == ["Ana Clara Souza", "Bruno Teles Faria"]
    textos = [p["texto"] for p in pac["lista_problemas"]]
    assert any("fórmula de planilha, não um dado" in x for x in textos)          # a name that is a formula is no name
    assert any("fórmula de planilha" in x and "apóstrofo" in x for x in textos)  # a note that is one is kept as text, and said
    assert any("fixo" in x and "entra assim mesmo" in x for x in textos)  # the landline is kept, and the warning says so
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        ana = db.row("SELECT * FROM patients WHERE nome = 'Ana Clara Souza'")
        assert ana["telefone"] == "1134567890" and ana["desde"] == "2025-03-01" and ana["demanda"] == "'=cmd|' /C calc'!A0"
        assert db.value("SELECT demanda FROM patients WHERE nome = 'Bruno Teles Faria'") == "- começou em março"
        assert db.value("SELECT COUNT(*) FROM patients WHERE nome LIKE '=%'") == 0


def test_sessoes_de_paciente_de_convenio_geram_cobranca_do_convenio(api):
    convs = "Convênio;Valor por sessão;Prazo para pagamento\nVida Serena;95,00;30\n".encode()
    pacs = "Nome;Celular;Convênio\nOdete Guimarães Paiva;11987650444;Vida Serena\nPaulo Rocha Lemos;11987650445;Particular\n".encode()
    agenda = ("Paciente;Data;Hora;Valor;Pago\n"
              "Odete Guimarães Paiva;28/09/2026;05:40;95;sim\n"
              "Odete Guimarães Paiva;12/10/2026;05:40;;\n"
              "Paulo Rocha Lemos;13/10/2026;05:40;;\n").encode()
    e = nova(api)
    enviar(api, e["id"], "convenios.csv", convs)
    enviar(api, e["id"], "pacientes.csv", pacs)
    enviar(api, e["id"], "agenda.csv", agenda)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert cartao(e, "sessoes")["novos"] == 3, cartao(e, "sessoes")["lista_problemas"]
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        cv = db.value("SELECT id FROM convenios WHERE nome = 'Vida Serena'")
        odete = db.rows("SELECT ch.* FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE p.nome = 'Odete Guimarães Paiva' ORDER BY ch.vencimento")
        assert [(c["convenio_id"], c["valor"], c["vencimento"]) for c in odete] == [(cv, 95, "2026-10-28"), (cv, 95, "2026-11-11")]
        assert odete[0]["pago_em"] and odete[0]["forma"] == "convenio"
        paulo = db.row("SELECT ch.* FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE p.nome = 'Paulo Rocha Lemos'")
        assert paulo["convenio_id"] is None and paulo["vencimento"] == "2026-10-13"


def test_calendario_de_series_antigas_e_rapido_e_desfazer_limpa_lembretes(api):
    import time as relogio
    ev = "".join(f"BEGIN:VEVENT\r\nUID:x{i}\r\nDTSTART:00010101T100000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR\r\nSUMMARY:Sessão Fulano {i}\r\nEND:VEVENT\r\n" for i in range(20))
    ev += ("BEGIN:VEVENT\r\nUID:m1\r\nDTSTART;TZID=America/Sao_Paulo:19990105T060000\r\nRRULE:FREQ=MONTHLY\r\nSUMMARY:Sessão Xênia Barros Lopo\r\nEND:VEVENT\r\n"
           "BEGIN:VEVENT\r\nUID:w1\r\nDTSTART;TZID=America/Sao_Paulo:20200106T061000\r\nRRULE:FREQ=WEEKLY;COUNT=400\r\nSUMMARY:Sessão Zilda Moura Reis\r\nEND:VEVENT\r\n")
    e = nova(api)
    enviar(api, e["id"], "antigo.ics", ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + ev + "END:VCALENDAR\r\n").encode())
    inicio = relogio.time()
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert relogio.time() - inicio < 5
    # the monthly series from 1999 comes in the window only (the 5th of each month, half a year back and the next weeks)
    api.put(f"/api/migracoes/{e['id']}/mapa", json={"opcoes": {"lembretes": False}})
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert e["status"] == "importada", e
    with no_consultorio():
        xenia = db.value("SELECT id FROM patients WHERE nome = 'Xênia Barros Lopo'")
        dias = [r["inicio"][:10] for r in db.rows("SELECT inicio FROM appointments WHERE patient_id = ? ORDER BY inicio", xenia)]
        assert dias[0] >= "2026-04-01" and all(d[8:10] == "05" for d in dias) and "2026-10-05" in dias
        zilda = db.value("SELECT id FROM patients WHERE nome = 'Zilda Moura Reis'")
        futura = db.value("SELECT id FROM appointments WHERE patient_id = ? AND inicio > ? ORDER BY inicio LIMIT 1", zilda, db.iso(db.now()))
        assert db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"lembrete24:{futura}")
        assert db.value("SELECT 1 FROM automation_runs WHERE chave LIKE ?", f"questionario:{zilda}:%")
    api.post(f"/api/migracoes/{e['id']}/desfazer", json={})
    with no_consultorio():
        assert not db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"lembrete24:{futura}")   # its id comes back for a new session
        assert not db.value("SELECT 1 FROM automation_runs WHERE chave LIKE ?", f"questionario:{zilda}:%")


def test_ajuste_com_formato_errado_da_422(api):
    e = nova(api)
    enviar(api, e["id"], "p.csv", "Nome;Celular\nIris Mota Leal;11987650777\n".encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    tid = e["tabelas"][0]["id"]
    for corpo in ({"tabelas": [1, 2]}, {"tabelas": {tid: {"colunas": ["Nome"]}}}, {"tabelas": {tid: {"valores": [1]}}}, {"opcoes": "x"},
                  {"respostas": {"x": 0}}, {"fotos": {"1": "logo"}}):
        assert api.put(f"/api/migracoes/{e['id']}/mapa", json=corpo).status_code == 422, corpo
    api.delete(f"/api/migracoes/{e['id']}")


def test_extrato_junto_da_agenda_e_dos_custos_nao_conta_duas_vezes(api):
    agenda = ("Paciente;Data;Hora;Valor;Pago\n"
              "Quirino Avelar Nunes;01/09/2026;05:20;180;sim\n"
              "Quirino Avelar Nunes;08/09/2026;05:20;180;\n").encode()
    custos_ = "Despesa;Valor;Vencimento;Fixa?\nAluguel do conjunto 12;1.800,00;05/09/2026;Sim\n".encode()
    extrato = ("Data;Lançamento;Detalhes;Valor\n"
               "02/09/2026;PIX RECEBIDO;QUIRINO AVELAR NUNES;180,00\n"
               "09/09/2026;PIX RECEBIDO;QUIRINO AVELAR NUNES;180,00\n"
               "05/09/2026;PAGTO BOLETO;IMOBILIARIA BOA VISTA;-1.800,00\n"
               "15/09/2026;TARIFA PACOTE;;-39,90\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", agenda)
    enviar(api, e["id"], "custos.csv", custos_)
    enviar(api, e["id"], "extrato.csv", extrato)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert {t["arquivo"]: t["mapa"]["entidade"] for t in e["tabelas"]} == {"agenda.csv": "sessoes", "custos.csv": "custos", "extrato.csv": "caixa"}
    ent, cus = cartao(e, "entradas"), cartao(e, "custos")
    assert ent["novos"] == 0 and ent["iguais"] == 1 and ent["completados"] == 1      # the two payments are the sessions' payments
    assert cus["novos"] == 2 and cus["iguais"] == 1                                   # the rule of the rent, and the bank's fee
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        q = db.value("SELECT id FROM patients WHERE nome = 'Quirino Avelar Nunes'")
        assert [r["pago_em"][:10] for r in db.rows("SELECT pago_em FROM charges WHERE patient_id = ? ORDER BY vencimento", q)] == ["2026-09-01", "2026-09-09"]
        assert db.value("SELECT COUNT(*) FROM lancamentos WHERE migracao_id = ?", e["id"]) == 0
        assert db.value("SELECT COUNT(*) FROM despesas WHERE data = '2026-09-05' AND valor = 1800") == 1


def test_abreviacoes_comuns_de_sistemas_antigos_entram_sem_ia():
    txt = ("Cliente atendido;Contato (zap);Dt atend.;Hr;Vlr;Sit.\n"
           "Rosa Prates Neves;(11) 97777-1234;02/09/2026;15:00;180;P\nTeodoro Macedo Lins;(21) 96666-4321;03/09/2026;16:00;200;F\n").encode()
    t = {**L.ler("relatorio.csv", txt)["tabelas"][0], "id": "1.0", "arquivo": "relatorio.csv"}
    mapa = migracao.mapear(t, L.estatistica(t), "relatorio.csv")
    assert mapa["entidade"] == "sessoes" and not mapa["duvidas"]
    assert {c["coluna"]: c["campo"] for c in mapa["colunas"]} == {"Cliente atendido": "paciente", "Contato (zap)": "telefone", "Dt atend.": "data",
                                                                   "Hr": "hora", "Vlr": "valor", "Sit.": "status"}


def test_pagamentos_de_meses_passados_vem_com_recibo_emitido(api):
    hoje = db.now().date()
    antes = hoje.replace(day=1) - timedelta(days=20)  # last month
    txt = ("Paciente;Data;Hora;Valor;Pago\n"
           f"Olga Paes Leme;{antes.strftime('%d/%m/%Y')};08:00;180;Sim\n"
           f"Olga Paes Leme;{hoje.strftime('%d/%m/%Y')};07:00;180;Sim\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", txt)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert e["opcoes"]["recibos_emitidos"] is True
    api.post(f"/api/migracoes/{e['id']}/importar", json={})
    with no_consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Olga Paes Leme'")
        recibos = {r["vencimento"][:7]: r["receita_em"] for r in db.rows("SELECT vencimento, receita_em FROM charges WHERE patient_id = ?", pid)}
        assert recibos[antes.isoformat()[:7]] is not None  # issued in the old system: not in the queue
        assert recibos[hoje.isoformat()[:7]] is None        # this month's payment still needs its receipt


# ------------------------------------------------------------------ final review: money, clinical text, CPFs and many sheets
def cpf_valido(base: str) -> str:
    d = [int(x) for x in base]
    for n in (10, 11):
        d.append(sum(a * b for a, b in zip(d, range(n, 1, -1))) * 10 % 11 % 10)
    return "".join(map(str, d))


def test_livro_caixa_com_varios_pix_iguais_no_mesmo_dia_entra_inteiro(api):
    extrato = ("Data;Descrição;Valor\n"
               "10/07/2026;PIX recebido João Pedro Silva;213,00\n"
               "10/07/2026;PIX recebido Maria Souza Lima;213,00\n"
               "10/07/2026;PIX recebido Carla Dias Nunes;213,00\n"
               "11/07/2026;Material de escritório;-37,40\n"
               "11/07/2026;Café;-37,40\n"
               "12/07/2026;Tarifa;-12,30\n").encode()
    e = nova(api)
    enviar(api, e["id"], "extrato julho.csv", extrato)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert e["tabelas"][0]["mapa"]["entidade"] == "caixa"
    ent, cus = cartao(e, "entradas"), cartao(e, "custos")
    assert (ent["novos"], ent["iguais"], cus["novos"], cus["iguais"]) == (3, 0, 3, 0), (ent["lista_problemas"], cus["lista_problemas"])
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert e["status"] == "importada", e
    assert conta("SELECT COUNT(*) FROM lancamentos WHERE data = '2026-07-10' AND valor = 213") == 3
    assert conta("SELECT COUNT(*) FROM despesas WHERE data = '2026-07-11' AND valor = 37.4") == 2
    # the same statement once more: each row is one already in Navid (one for one), and the card says so
    e = nova(api)
    enviar(api, e["id"], "extrato julho.csv", extrato)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ent, cus = cartao(e, "entradas"), cartao(e, "custos")
    assert (ent["novos"], ent["iguais"], cus["novos"], cus["iguais"]) == (0, 3, 0, 3)
    assert sum("já está no Navid" in p["texto"] for p in ent["lista_problemas"]) == 3
    # a list of payments in another file names one of three Pix of the same value: that one comes in once, the others too
    e = nova(api)
    enviar(api, e["id"], "recebidos.csv", "Data;Descrição;Quem pagou;Valor recebido\n14/07/2026;Sessão;Joana Prado Leme;188,00\n".encode())
    enviar(api, e["id"], "extrato agosto.csv", ("Data;Descrição;Valor\n14/07/2026;PIX recebido Joana Prado Leme;188,00\n"
                                                "14/07/2026;PIX recebido Otávio Reis;188,00\n14/07/2026;PIX recebido Lúcia Faro;188,00\n"
                                                "15/07/2026;Tarifa;-9,90\n").encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert {t["arquivo"]: t["mapa"]["entidade"] for t in e["tabelas"]} == {"recebidos.csv": "entradas", "extrato agosto.csv": "caixa"}
    ent = cartao(e, "entradas")
    assert (ent["novos"], ent["iguais"]) == (3, 1)
    assert any("recebidos.csv" in p["texto"] and "entra uma vez só" in p["texto"] for p in ent["lista_problemas"])
    api.delete(f"/api/migracoes/{e['id']}")


def test_entradas_e_custos_iguais_na_mesma_tabela_sao_movimentos_diferentes(api):
    empresas = ("Data;Descrição;Quem pagou;Valor recebido;Recebido\n"
                "10/06/2026;Sessão de psicoterapia;Empresa Alfa Ltda;227,00;Sim\n"
                "10/06/2026;Sessão de psicoterapia;Empresa Beta Ltda;227,00;Sim\n").encode()
    pacientes = "Data;Descrição;Paciente;Valor recebido\n11/06/2026;Sessão;Ana Beatriz Moura;229,00\n11/06/2026;Sessão;Bruno César Lima;229,00\n".encode()
    corridas = "Data;Descrição;Valor\n12/06/2026;Uber;25,30\n12/06/2026;Uber;25,30\n".encode()
    e = nova(api)
    enviar(api, e["id"], "entradas empresas.csv", empresas)
    enviar(api, e["id"], "entradas.csv", pacientes)
    enviar(api, e["id"], "custos.csv", corridas)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ent, cus = cartao(e, "entradas"), cartao(e, "custos")
    assert (ent["novos"], ent["iguais"], cus["novos"], cus["iguais"]) == (4, 0, 2, 0), (ent["lista_problemas"], cus["lista_problemas"])
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    assert conta("SELECT COUNT(*) FROM lancamentos WHERE data = '2026-06-10' AND valor = 227") == 2
    assert conta("SELECT COUNT(*) FROM lancamentos WHERE data = '2026-06-11' AND valor = 229") == 2
    assert conta("SELECT COUNT(*) FROM despesas WHERE data = '2026-06-12' AND valor = 25.3") == 2
    # the same entry in two files of one import is one entry, with a warning naming the other file
    e = nova(api)
    enviar(api, e["id"], "entradas junho.csv", "Data;Descrição;Quem pagou;Valor recebido\n15/06/2026;Supervisão;Clínica Gama;231,00\n".encode())
    enviar(api, e["id"], "entradas parcial.csv", ("Data;Descrição;Quem pagou;Valor recebido\n15/06/2026;Supervisão;Clínica Gama;231,00\n"
                                                      "15/06/2026;Supervisão;Clínica Delta;231,00\n").encode())
    enviar(api, e["id"], "custos de junho.csv", "Data;Descrição;Valor\n12/06/2026;Uber;25,30\n16/06/2026;Uber;25,30\n".encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ent, cus = cartao(e, "entradas"), cartao(e, "custos")
    assert (ent["novos"], ent["iguais"]) == (2, 1)
    assert any("entradas junho.csv" in p["texto"] for p in ent["lista_problemas"])
    assert (cus["novos"], cus["iguais"]) == (1, 1) and any("já está no Navid" in p["texto"] for p in cus["lista_problemas"])
    api.delete(f"/api/migracoes/{e['id']}")


def test_texto_clinico_que_comeca_com_sinal_entra_e_formula_vira_texto_com_aviso(api):
    legitimos = ("- Humor (eutímico), sono regular. Relata melhora no trabalho.", "-Ansiedade (relata piora)", "@maria.silva (instagram) foi citada",
                 "+ ansiedade na semana da prova", "-2 pontos no BAI desde a última aplicação", "=) saiu animada", "= (sem mudanças)", "Maria Lopes")
    assert all(migracao.FORMULA.search(x) is None for x in legitimos)
    assert all(migracao.FORMULA.search(x) for x in ('=HYPERLINK("http://x";"y")', "= SOMA(A1:A3)", "=cmd|' /C calc'!A0", "@SUM(1+1)*cmd|' /C calc'!A0",
                                                    "-2+3+cmd|' /C calc'!A0", '+IMPORTXML("http://x";"//a")'))
    evo = "Paciente;Data;Evolução\n" + "".join(f"Helena Prates Vidal;{d:02d}/09/2026;{x}\n" for d, x in zip(range(1, 9), legitimos[:6])) \
        + 'Helena Prates Vidal;09/09/2026;"=HYPERLINK(""http://golpe.exemplo"";""Clique"")"\n'
    agenda = ("Paciente;Data;Hora;Observações\nHelena Prates Vidal;01/09/2026;04:50;-Ansiedade (relata piora)\n"
              "Helena Prates Vidal;02/09/2026;04:50;=SOMA(A1:A2)\n")
    e = nova(api)
    enviar(api, e["id"], "pacientes.csv", "Nome;Celular\nHelena Prates Vidal;11987650512\n".encode())
    enviar(api, e["id"], "evolucoes.csv", evo.encode())
    enviar(api, e["id"], "agenda.csv", agenda.encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    evs, ses = cartao(e, "evolucoes"), cartao(e, "sessoes")
    assert (evs["novos"], evs["problemas"], ses["novos"], ses["problemas"]) == (7, 0, 2, 0), (evs["lista_problemas"], ses["lista_problemas"])
    avisos = [p["texto"] for p in evs["lista_problemas"] + ses["lista_problemas"]]
    assert len(avisos) == 2 and all("fórmula de planilha" in x and "apóstrofo" in x for x in avisos), avisos
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()
    with no_consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Helena Prates Vidal'")
        notas = [r["texto"] for r in db.rows("SELECT texto FROM notes WHERE patient_id = ? ORDER BY data", pid)]
        assert notas == [*legitimos[:6], "'=HYPERLINK(\"http://golpe.exemplo\";\"Clique\")"]
        assert [r["rascunho"] for r in db.rows("SELECT rascunho FROM appointments WHERE patient_id = ? ORDER BY inicio", pid)] == \
            ["-Ansiedade (relata piora)", "'=SOMA(A1:A2)"]


def test_cpf_igual_com_outro_nome_na_agenda_liga_ao_paciente_e_avisa(api):
    cpf, cpf_mae = cpf_valido("318470256"), cpf_valido("604127389")
    pacs = (f"Nome;Celular;CPF\nMaria Eduarda Lopes Viana;11987650613;{cpf}\n"
            f"Rui Teles Barros;11987650614;{cpf_mae}\nLia Teles Barros;11987650614;{cpf_mae}\n").encode()
    e = nova(api)
    enviar(api, e["id"], "pacientes.csv", pacs)
    api.post(f"/api/migracoes/{e['id']}/ler", json={})
    assert api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()["status"] == "importada"
    agenda = ("Paciente;CPF;Celular;Data;Hora;Valor\n"
              f"Duda Lopes;{cpf};11987650613;01/09/2026;04:40;200\n"
              f'"Viana, Maria Eduarda Lopes";{cpf};11987650613;08/09/2026;04:40;200\n'
              f"Lia Teles Barros;{cpf_mae};11987650614;02/09/2026;04:40;200\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", agenda)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    ses = cartao(e, "sessoes")
    assert ses["novos"] == 3 and cartao(e, "pacientes")["novos"] == 0, (ses["lista_problemas"], cartao(e, "pacientes")["lista_problemas"])
    textos = [p["texto"] for p in ses["lista_problemas"]]
    assert any(x.startswith("Duda Lopes veio com o CPF") and "Maria Eduarda Lopes Viana" in x for x in textos), textos
    assert any(x.startswith("Viana, Maria Eduarda Lopes veio com o CPF") for x in textos) and not any("Lia" in x for x in textos)
    api.post(f"/api/migracoes/{e['id']}/importar", json={})
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM patients WHERE cpf = ?", cpf) == 1
        maria = db.value("SELECT id FROM patients WHERE cpf = ?", cpf)
        assert db.value("SELECT COUNT(*) FROM appointments WHERE patient_id = ?", maria) == 2
        lia = db.value("SELECT id FROM patients WHERE nome = 'Lia Teles Barros'")
        assert [r["inicio"] for r in db.rows("SELECT inicio FROM appointments WHERE patient_id = ?", lia)] == ["2026-09-02T04:40"]


def test_pagamento_do_extrato_vai_para_a_sessao_mais_proxima_e_nunca_para_uma_futura(api):
    agenda = ("Paciente;Celular;Data;Hora;Valor\n"
              "Mariana Alves Couto;11987650715;06/10/2026;04:50;203\n"       # still to happen (today is 05/10)
              "Mariana Alves Couto;11987650715;29/09/2026;04:50;203\n"
              "Teodora Lins Prado;11987650716;15/09/2026;04:50;207\n"
              "Teodora Lins Prado;11987650716;22/09/2026;04:50;207\n"
              "Vicente Ramos Dias;11987650717;08/10/2026;04:50;209\n").encode()
    entradas = ("Data;Descrição;Paciente;Valor recebido\n"
                "30/09/2026;Pix sessão;Mariana Alves Couto;203,00\n"
                "22/09/2026;Pix sessão;Teodora Lins Prado;207,00\n"            # paid on the day: that session, not the one a week before
                "05/10/2026;Pix adiantado;Vicente Ramos Dias;209,00\n").encode()
    e = nova(api)
    enviar(api, e["id"], "agenda.csv", agenda)
    enviar(api, e["id"], "entradas.csv", entradas)
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    textos = [p["texto"] for p in cartao(e, "entradas")["lista_problemas"]]
    assert any("Mariana Alves Couto em 29/09/2026" in x for x in textos) and not any("06/10/2026" in x for x in textos), textos
    e = api.post(f"/api/migracoes/{e['id']}/importar", json={}).json()

    def pagas(nome):
        return {r["vencimento"][:10]: (r["pago_em"] or "")[:10] for r in db.rows(
            "SELECT ch.vencimento, ch.pago_em FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE p.nome = ?", nome)}
    with no_consultorio():
        assert pagas("Mariana Alves Couto") == {"2026-09-29": "2026-09-30", "2026-10-06": ""}
        assert pagas("Teodora Lins Prado") == {"2026-09-15": "", "2026-09-22": "2026-09-22"}
        assert pagas("Vicente Ramos Dias") == {"2026-10-08": ""}       # money before a session to come is an entry of its own
        assert db.value("SELECT COUNT(*) FROM lancamentos l JOIN patients p ON p.id = l.patient_id WHERE p.nome = 'Vicente Ramos Dias'") == 1
    # a later statement: the charge already in Navid nearest to the payment is the one it pays
    e = nova(api)
    enviar(api, e["id"], "entradas setembro.csv", "Data;Descrição;Paciente;Valor recebido\n16/09/2026;Pix;Teodora Lins Prado;207,00\n".encode())
    e = api.post(f"/api/migracoes/{e['id']}/ler", json={}).json()
    assert cartao(e, "entradas")["completados"] == 1
    api.post(f"/api/migracoes/{e['id']}/importar", json={})
    with no_consultorio():
        assert pagas("Teodora Lins Prado") == {"2026-09-15": "2026-09-16", "2026-09-22": "2026-09-22"}


def xlsx_abas(abas: list[tuple[str, list[list]]]) -> bytes:
    """A workbook of many sheets, the text written in each cell."""
    def cel(ref, v):
        if isinstance(v, str):
            return f'<c r="{ref}" t="inlineStr"><is><t>{v}</t></is></c>'
        return f'<c r="{ref}"><v>{v}</v></c>'
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                   + "".join(f'<sheet name="{n}" sheetId="{i}" r:id="rId{i}"/>' for i, (n, _) in enumerate(abas, start=1)) + "</sheets></workbook>")
        z.writestr("xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i}" Type="x" Target="worksheets/sheet{i}.xml"/>' for i in range(1, len(abas) + 1)) + "</Relationships>")
        for i, (_, linhas) in enumerate(abas, start=1):
            rows = "".join(f'<row r="{r}">' + "".join(cel(f"{chr(65 + j)}{r}", v) for j, v in enumerate(linha)) + "</row>"
                           for r, linha in enumerate(linhas, start=1))
            z.writestr(f"xl/worksheets/sheet{i}.xml", '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                       f"<sheetData>{rows}</sheetData></worksheet>")
    return b.getvalue()


def ods_abas(abas: list[tuple[str, list[list]]]) -> bytes:
    ns = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
          'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"')
    cel = lambda v: f'<table:table-cell office:value-type="string"><text:p>{v}</text:p></table:table-cell>'
    corpo = "".join(f'<table:table table:name="{n}">' + "".join("<table:table-row>" + "".join(cel(v) for v in l) + "</table:table-row>" for l in linhas)
                    + "</table:table>" for n, linhas in abas)
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.spreadsheet")
        z.writestr("content.xml", f"<office:document-content {ns}><office:body><office:spreadsheet>{corpo}</office:spreadsheet></office:body></office:document-content>")
    return b.getvalue()


def test_planilha_com_uma_aba_por_mes_entra_inteira_e_o_corte_diz_o_que_ficou_de_fora(monkeypatch):
    meses = [f"{m:02d}-{a}" for a in range(2016, 2026) for m in range(1, 13)]           # ten years, one sheet a month: 120
    aba = lambda mes: (mes, [["Data", "Descrição", "Valor"], [f"10/{mes[:2]}/{mes[3:]}", "Aluguel", 1500], [f"12/{mes[:2]}/{mes[3:]}", "Luz", 180]])
    vazias = [(f"Rascunho {i}", []) for i in range(8)]                                  # empty sheets don't count
    r = L.ler("financeiro.xlsx", xlsx_abas(vazias[:4] + [aba(m) for m in meses] + vazias[4:]))
    assert [t["nome"] for t in r["tabelas"]] == meses and not any("ficaram de fora" in a.lower() for a in r["avisos"])
    assert len(L.ler("financeiro.ods", ods_abas([aba(m) for m in meses]))["tabelas"]) == 120
    # past the limit: the warning comes first and names the sheets left out
    mais = meses + ["01-2026", "02-2026", "03-2026"]
    for nome, dados in (("x.xlsx", xlsx_abas([aba(m) for m in mais])), ("x.ods", ods_abas([aba(m) for m in mais]))):
        r = L.ler(nome, dados)
        assert len(r["tabelas"]) == L.MAX_TABELAS == 120
        assert "01-2026" in r["avisos"][0] and "03-2026" in r["avisos"][0] and "12-2025" not in r["avisos"][0], r["avisos"]
    # the memory is held by the cells of the whole file, whatever the number of sheets
    monkeypatch.setattr(L, "MAX_CELULAS", 6 * 50)                                       # two rows of three cells a sheet
    r = L.ler("y.xlsx", xlsx_abas([aba(m) for m in meses[:60]]))
    assert len(r["tabelas"]) == 50 and "grande demais" in r["avisos"][0] and meses[50] in r["avisos"][0]
