"""Tributos: the 2026 income tax with the Lei 15.270 reduction, the Carnê-Leão month by month (livro-caixa or the
simplified discount, companies' income kept out, DARFs under R$ 10 carried over), INSS, Simples and Fator R,
Presumido, the reform's rate in the session's price, the calendar and the files for the accountant."""
import csv
import io
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import central, db, main
from app import tributos as t

from . import exemplo

SLUG = {}


def consultorio():
    return db.usar(central.caminho(SLUG["helena"]))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "crp": "06/123456",
                                                        "email": "tributos@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["helena"] = r.json()["slug"]
        with consultorio():
            p = db.row("SELECT nome, crp, email FROM profile WHERE id = 1")
            exemplo.preencher()
            with db.tx() as cx:
                cx.execute("UPDATE profile SET nome = ?, crp = ?, email = ? WHERE id = 1", (p["nome"], p["crp"], p["email"]))
        yield c


def _lancar(tipo, valor, pago_em, origem="externo", categoria="", pagador_doc="", retido=0.0, patient_id=None, data=None, dedutivel=0, pagador=""):
    with db.tx() as c:
        return c.execute("INSERT INTO lancamentos (tipo, origem, categoria, descricao, valor, data, pago_em, pagador, pagador_doc, retido, patient_id, "
                         "dedutivel, criado_em) VALUES (?, ?, ?, 'teste', ?, ?, ?, ?, ?, ?, ?, ?, '2026-01-01T00:00')",
                         (tipo, origem, categoria, valor, data or pago_em, pago_em, pagador, pagador_doc, retido, patient_id, dedutivel)).lastrowid


def _ler_csv(r):
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    texto = r.content.decode("utf-8")
    assert texto.startswith("﻿")  # Excel opens the accents right
    return list(csv.reader(io.StringIO(texto[1:]), delimiter=";"))


# ------------------------------------------------------------------ the pure rules
def test_irpf_2026_com_redutor_nas_faixas():
    assert t.irpf_tabela(2428.80) == 0 and t.irpf_tabela(2826.65) == 29.84 and t.irpf_tabela(3751.05) == 168.50
    # up to R$ 5.000 the reduction takes the tax to zero
    assert t.irpf_mensal(4000)["imposto"] == 0 and t.irpf_mensal(4000)["redutor"] == 224.51
    cinco = t.irpf_mensal(5000, t.DESCONTO_SIMPLIFICADO)
    assert cinco["imposto_tabela"] == 312.89 and cinco["redutor"] == 312.89 and cinco["imposto"] == 0
    # the reduction never passes R$ 312,89: with no deduction at all, R$ 5.000 still pays a little
    assert t.irpf_mensal(5000)["redutor"] == 312.89 and t.irpf_mensal(5000)["imposto"] == 153.38
    # between R$ 5.000,01 and R$ 7.350: 978,62 - 0,133145 x income
    assert t.redutor(6000, 10_000) == 179.75 == round(978.62 - 798.87, 2)
    seis = t.irpf_mensal(6000, t.DESCONTO_SIMPLIFICADO)
    assert (seis["base"], seis["imposto_tabela"], seis["redutor"], seis["imposto"]) == (5392.80, 574.29, 179.75, 394.54)
    assert t.redutor(6000, 50) == 50          # never more than the tax
    assert t.redutor(7350, 1000) == 0         # the line reaches zero at R$ 7.350
    # above R$ 7.350, the full table
    oito = t.irpf_mensal(8000)
    assert oito["redutor"] == 0 and oito["imposto"] == oito["imposto_tabela"] == 1291.27


def test_carne_leao_livro_caixa_ou_simplificado():
    # a large livro-caixa beats the simplified discount
    lc = t.carne_leao_mes(9000, 2000, 324.20)
    assert lc["deducao"] == "livro_caixa" and lc["deducoes"] == 2324.20 and lc["imposto"] == 927.12
    # a small one loses to it
    simp = t.carne_leao_mes(9000, 100, 0)
    assert simp["deducao"] == "simplificado" and simp["base"] == 8392.80 and simp["imposto"] == 1399.29
    # the profile can force either
    assert t.carne_leao_mes(9000, 100, 0, "livro_caixa")["imposto"] == 1538.77
    assert t.carne_leao_mes(9000, 2000, 324.20, "simplificado")["imposto"] == 1399.29
    # the livro-caixa only deducts up to the month's income; the rest moves to the next month
    jan = t.carne_leao_mes(1000, 3000)
    assert jan["imposto"] == 0 and jan["lc_usado"] == 1000 and jan["sobra_lc"] == 2000
    fev = t.carne_leao_mes(9000, 0, 0, "auto", jan["sobra_lc"])
    assert fev["deducao"] == "livro_caixa" and fev["base"] == 7000 and fev["imposto"] == 1016.27


def test_inss_do_autonomo():
    assert t.inss_autonomo("20") == 324.20                     # 20% of the minimum wage
    assert t.inss_autonomo("20", 3000) == 600.00
    assert t.inss_autonomo("20", 9000) == 1695.11              # up to the ceiling
    assert t.inss_autonomo("20", 1000) == 324.20               # never below the minimum
    assert t.inss_autonomo("11") == 178.31                     # 11% of the minimum
    assert t.inss_autonomo("nenhum") == 0
    assert t.iss_mes({"modo": "fixo", "valor": 1200, "periodo": "ano"}, 9000) == 100
    assert t.iss_mes({"modo": "percentual", "valor": 2}, 9000) == 180
    assert t.iss_mes({"modo": "isento"}, 9000) == 0


def test_dias_uteis_e_feriados():
    assert t.pascoa(2026) == date(2026, 4, 5) and t.pascoa(2027) == date(2027, 3, 28)
    f27 = t.feriados(2027)
    assert {date(2027, 2, 8), date(2027, 2, 9), date(2027, 3, 26), date(2027, 5, 27)} <= f27   # Carnaval, Good Friday, Corpus Christi
    assert t.ultimo_dia_util(2026, 10) == date(2026, 10, 30)   # the 31st is a Saturday
    assert t.ultimo_dia_util(2026, 12) == date(2026, 12, 30)   # no banks on 31/12
    assert t.ultimo_dia_util(2018, 3) == date(2018, 3, 29)     # Good Friday on the 30th
    assert t.ultimo_dia_util(2027, 2) == date(2027, 2, 26)
    assert t.proximo_dia_util(date(2026, 11, 20)) == date(2026, 11, 23)   # Consciência Negra, then the weekend
    assert t.proximo_dia_util(date(2027, 11, 15)) == date(2027, 11, 16)   # Proclamação da República
    assert t.dia_util_anterior(date(2026, 11, 20)) == date(2026, 11, 19)


def test_simples_anexos_e_fator_r():
    v = t.simples(240_000, 20_000, 0)
    assert v["anexo"] == "V" and v["faixa"] == 2 and v["aliquota_efetiva"] == pytest.approx(0.16125) and v["das"] == 3225.00
    assert v["folha_28"] == 5600.00                             # the monthly payroll that reaches 28%
    iii = t.simples(240_000, 20_000, 72_000)                    # 30% of the revenue
    assert iii["anexo"] == "III" and iii["aliquota_efetiva"] == pytest.approx(0.073) and iii["das"] == 1460.00
    assert t.simples(240_000, 20_000, 0.28 * 240_000)["anexo"] == "III"   # exactly 28% is enough
    assert t.simples(120_000, 10_000, 0)["das"] == 1550.00 and t.simples(120_000, 10_000, 40_000)["das"] == 600.00
    assert t.simples(0, 10_000, 0)["rbt12"] == 120_000          # first year: the month times twelve
    fora = t.simples_fora_do_das(v, 20_000)
    assert fora["das"] == round(3225 * (1 - 0.1715), 2) and fora["cbs_ibs"] == 710.62


def test_lucro_presumido_hoje_e_em_2027():
    p = t.presumido(10_000, 2)
    assert (p["irpj"], p["adicional"], p["csll"], p["pis"], p["cofins"], p["iss"], p["total"]) == (480, 0, 288, 65, 300, 200, 1333)
    grande = t.presumido(100_000, 5)
    assert grande["adicional"] == 1200 and grande["irpj"] == 4800                # 10% over the base above R$ 20 mil
    p27 = t.presumido(10_000, 2, 2027)
    assert p27["pis"] == p27["cofins"] == 0 and p27["cbs_ibs"] == 355.31


def test_cbs_no_preco_da_sessao():
    # 9,21% of reference, 0,1 point lower in 2027 and 2028, plus 0,1% of IBS, with 60% off for psychology
    assert t.aliquota_reforma() == 3.684 and t.aliquota_reforma(9.21, 2029) == 3.724
    p = t.cbs_no_preco(200, t.aliquota_reforma())
    assert p["imposto_no_preco"] == 7.11 and p["liquido_no_preco"] == 192.89 and p["preco_mesmo_liquido"] == 207.37


def test_cnpj_numerico_e_alfanumerico():
    assert t.cnpj_valido("11.222.333/0001-81") and not t.cnpj_valido("11.222.333/0001-82")
    assert t.cnpj_valido("12.ABC.345/01DE-35")                  # the alphanumeric CNPJ of 2026
    assert not t.cnpj_valido("00000000000000") and t.cnpj_formatado("11222333000181") == "11.222.333/0001-81"


# ------------------------------------------------------------------ through the API
def test_perfil_padrao_e_validacao(api):
    r = api.get("/api/tributos/perfil").json()
    f = r["perfil"]
    assert f["perfil"] == "pf" and f["iss"]["modo"] == "isento" and f["inss"] == {"plano": "20", "base": 1621.0} and f["desconto"] == "auto"
    assert api.put("/api/tributos/perfil", json={"iss": {"modo": "percentual", "valor": 7}}).json()["detail"].startswith("A alíquota do ISS")
    assert api.put("/api/tributos/perfil", json={"perfil": "mei"}).status_code == 422
    assert api.put("/api/tributos/perfil", json={"cnpj": "11.222.333/0001-82"}).json()["detail"] == "Esse CNPJ não confere. Confira os números."
    assert api.put("/api/tributos/perfil", json={"inss": {"plano": "20", "base": 9000}}).status_code == 422
    ok = api.put("/api/tributos/perfil", json={"cnpj": "12.ABC.345/01DE-35", "municipio": " São  Paulo ", "uf": "sp",
                                                "iss": {"modo": "fixo", "valor": "1.200,00", "periodo": "ano", "dia": 10, "mes": 2}})
    assert ok.status_code == 200
    f = ok.json()["perfil"]
    assert f["cnpj"] == "12ABC34501DE35" and f["municipio"] == "São Paulo" and f["uf"] == "SP" and f["iss"]["valor"] == 1200
    api.put("/api/tributos/perfil", json={"cnpj": "", "iss": {"modo": "isento"}})


def test_resumo_do_mes_soma_os_itens(api):
    r = api.get("/api/tributos/resumo").json()
    assert r["mes"] == "2026-10" and r["perfil"]["perfil"] == "pf"
    chaves = [i["chave"] for i in r["itens"]]
    assert chaves[:2] == ["carne_leao", "inss"] and "iss" not in chaves       # ISS exempt by default
    assert r["total"] == round(sum(i["valor"] for i in r["itens"]), 2)
    assert r["recebido"] == round(r["pf"] + r["pj"] + r["exterior"], 2) > 0
    assert len(r["proximas"]) == 4 and all(p["data"] >= "2026-10-05" for p in r["proximas"])
    assert r["receita_pendentes"] >= 1
    assert r["receita_12m"] >= r["recebido"]           # the last 12 months, for the CNPJ técnico's card (R$ 40,5 mil)
    assert api.get("/api/tributos/resumo?mes=2026-13").status_code == 422


def test_empresas_e_convenios_ficam_fora_do_carne_leao(api):
    with consultorio():
        antes = t.mes_fiscal("2026-07")
        pid = db.value("SELECT id FROM patients WHERE nome = 'Marina Lopes'")
        with db.tx() as c:
            cv = c.execute("INSERT INTO convenios (nome, cnpj, retencao, criado_em) VALUES ('Saúde Mais', '11222333000181', 1.5, '2026-01-01T00:00')").lastrowid
            # paid: what the plan withheld (1,5% of the R$ 100 it paid) is kept on the payment, as financeiro.pagar does
            c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em, convenio_id, glosa, retido) VALUES (?, 'Sessão de 03/07', 120, "
                      "'2026-07-03', '2026-07-20T10:00', ?, 20, 1.5)", (pid, cv))
        _lancar("entrada", 2000, "2026-07-10", pagador_doc="11222333000181", retido=30)       # a company: CNPJ
        _lancar("entrada", 500, "2026-07-11", pagador_doc="52998224725")                       # a person: CPF
        _lancar("entrada", 300, "2026-07-12")                                                  # no payer: a person
    cl = api.get("/api/tributos/carne-leao?ano=2026").json()
    jul = cl["meses"][6]
    assert jul["pf"] == antes["pf"] + 800                     # only what people paid
    assert jul["pj"] == antes["pj"] + 100 + 2000              # the plan's session net of the glosa, and the company
    assert jul["retido"] == pytest.approx(antes["retido"] + 30 + 1.5, abs=0.01)
    assert jul["rendimentos"] == jul["pf"] + jul["exterior"]
    assert cl["meses"][11]["situacao"] == "futuro" and cl["meses"][9]["situacao"] == "em_andamento"
    # the Receita Saúde list leaves the plan's session out
    assert all(x["fonte"] != "cobranca" or x["valor"] != 120 for x in api.get("/api/tributos/receita?mes=2026-07").json()["linhas"])
    assert api.get("/api/tributos/carne-leao?ano=2025").status_code == 422


def test_darf_abaixo_de_10_acumula_para_o_mes_seguinte(api):
    with consultorio():
        for m in ("2026-01", "2026-02", "2026-03"):
            _lancar("entrada", 5014, f"{m}-10")               # R$ 5,01 of tax each month, after the reduction
    meses = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"]
    jan, fev, mar = meses[0], meses[1], meses[2]
    assert jan["imposto"] == 5.01 and jan["darf"] == 0 and jan["situacao"] == "acumula" and jan["acumula"] == 5.01
    assert fev["acumulado_anterior"] == 5.01 and fev["darf"] == 10.02 and fev["acumula"] == 0
    assert fev["vencimento"] == "2026-03-31" and fev["situacao"] == "vencido"
    assert mar["darf"] == 0 and mar["situacao"] == "acumula"
    assert jan["deducao"] == "simplificado" and jan["inss_estimado"] is True   # the plan's INSS, but the simplified discount is larger


def test_livro_caixa_do_mes_com_despesas(api):
    with consultorio():
        with db.tx() as c:
            c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, dedutivel, criado_em, comprovante) VALUES "
                      "('Aluguel de abril', 'aluguel', 1800, '2026-04-05', '2026-04-05', 1, '2026-04-01T00:00', NULL)")
            c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, dedutivel, criado_em) VALUES "
                      "('Supervisão', 'supervisao', 600, '2026-04-08', '2026-04-08', 0, '2026-04-01T00:00')")
            c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, dedutivel, criado_em) VALUES "
                      "('INSS de março', 'inss', 324.20, '2026-04-15', '2026-04-15', 1, '2026-04-01T00:00')")
        _lancar("entrada", 9000, "2026-04-20")
    d = api.get("/api/tributos/livro-caixa?mes=2026-04").json()
    assert [x["descricao"] for x in d["despesas"]] == ["Aluguel de abril"]     # not supervision (not deductible), not the INSS
    cl = d["carne_leao"]
    assert cl["livro_caixa"] == 1800 and cl["inss"] == 324.20 and cl["inss_estimado"] is False
    assert cl["rendimentos"] >= 9000 and cl["deducao"] == "livro_caixa" and cl["deducoes"] == 2124.20
    assert cl["imposto"] == t.irpf_tabela(cl["rendimentos"] - 2124.20)                    # above R$ 7.350: no reduction
    linhas = _ler_csv(api.get("/api/tributos/carne-leao.csv?ano=2026"))
    assert linhas[0][0] == "Mês" and linhas[4][0] == "abril" and linhas[4][5] == "1800,00"


def test_calendario_conforme_o_perfil(api):
    with consultorio():
        itens = t.vencimentos(date(2026, 10, 1), date(2027, 6, 30))
    por = {(i["data"], i["tipo"]): i for i in itens}
    assert ("2026-10-30", "darf") in por and por[("2026-10-30", "darf")]["competencia"] == "2026-09"   # September's DARF
    assert por[("2026-10-30", "darf")]["valor"] >= 10 and por[("2026-10-30", "darf")]["categoria"] == "carne_leao"
    assert ("2026-11-16", "inss") in por and por[("2026-11-16", "inss")]["valor"] == 324.20          # the 15th is a Sunday
    assert ("2026-10-30", "receita_saude") in por
    reforma = {i["data"] for i in itens if i["tipo"] == "reforma"}
    assert {"2026-10-01", "2026-11-01", "2026-12-15", "2026-12-31", "2027-01-01"} <= reforma
    assert "2026-10-30" not in reforma                         # the Simples' option is not for an individual
    assert por[("2026-11-01", "reforma")]["aproximada"] is True
    assert ("2027-05-31", "irpf") in por and not any(i["tipo"] == "dmed" for i in itens)
    assert all(set(i) >= {"data", "titulo", "detalhe", "valor", "tipo", "link"} for i in itens)
    assert [i["data"] for i in itens] == sorted(i["data"] for i in itens)
    api.put("/api/tributos/perfil", json={"perfil": "simples", "folha_mensal": 3000})
    try:
        with consultorio():
            itens = t.vencimentos(date(2026, 10, 1), date(2027, 3, 31))
        por = {(i["data"], i["tipo"]): i for i in itens}
        assert ("2026-11-23", "das") in por and por[("2026-11-23", "das")]["valor"] > 0   # the 20th is a holiday, then the weekend
        assert ("2026-11-19", "inss") in por and por[("2026-11-19", "inss")]["valor"] == 330.00   # 11% of the pró-labore, a day earlier
        assert not any(i["tipo"] == "darf" for i in itens)
        assert {"2026-10-30", "2026-11-03", "2026-12-20"} <= {i["data"] for i in itens if i["tipo"] == "reforma"}
        assert ("2027-02-26", "dmed") in por
        api_itens = api.get("/api/tributos/calendario?de=2026-10-05&ate=2026-12-31").json()["itens"]
        assert all(i["data"] >= "2026-10-05" for i in api_itens) and all("lancado" in i for i in api_itens)
    finally:
        api.put("/api/tributos/perfil", json={"perfil": "pf", "folha_mensal": 0})


def test_lancar_no_fluxo_de_caixa(api):
    cal = api.get("/api/tributos/calendario?de=2026-10-05&ate=2026-12-31").json()["itens"]
    darf = next(i for i in cal if i["tipo"] == "darf" and i["valor"])
    corpo = {k: darf[k] for k in ("data", "titulo", "valor", "categoria", "competencia")}
    r = api.post("/api/tributos/lancar", json=corpo)
    assert r.status_code == 200
    again = api.post("/api/tributos/lancar", json={**corpo, "valor": darf["valor"] + 1})
    assert again.json()["id"] == r.json()["id"]               # one per tax and due date
    cal = api.get("/api/tributos/calendario?de=2026-10-05&ate=2026-12-31").json()["itens"]
    assert next(i for i in cal if i["data"] == darf["data"] and i["tipo"] == "darf")["lancado"] is True
    with consultorio():
        row = db.row("SELECT * FROM lancamentos WHERE id = ?", r.json()["id"])
        assert (row["tipo"], row["origem"], row["categoria"], row["pago_em"], row["valor"]) == ("saida", "imposto", "carne_leao", None, darf["valor"] + 1)
        # paying it in the fluxo de caixa marks the month as paid
        with db.tx() as c:
            c.execute("UPDATE lancamentos SET pago_em = ? WHERE id = ?", (darf["data"], r.json()["id"]))
    comp = darf["competencia"]
    mes = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"][int(comp[5:]) - 1]
    assert mes["pago"] is True and mes["situacao"] == "pago"
    assert api.post("/api/tributos/lancar", json=corpo).status_code == 409
    assert api.post("/api/tributos/lancar", json={**corpo, "categoria": "aluguel"}).status_code == 422
    assert api.post("/api/tributos/lancar", json={**corpo, "valor": 0}).status_code == 422


def test_simulador_compara_os_regimes(api):
    r = api.get("/api/tributos/simulador?faturamento=20000&despesas=2000&folha=1621&contador=0&iss=2&preco=200").json()
    chaves = {x["chave"]: x for x in r["regimes"]}
    assert {"pf", "simples", "simples_28", "presumido", "pf_2027", "simples_dentro", "simples_fora", "presumido_2027"} <= set(chaves)
    assert chaves["simples"]["nome"].endswith("Anexo V") and "Anexo III" in chaves["simples_28"]["nome"]
    for x in r["regimes"]:
        assert x["imposto"] == round(sum(i["valor"] for i in x["itens"]), 2)
        assert x["liquido"] == round(20000 - 2000 - x["imposto"] - x["contador"], 2)
    for ano in (2026, 2027):
        menor = min((x for x in r["regimes"] if x["ano"] == ano), key=lambda x: x["imposto"] + x["contador"])
        assert r["menores"][str(ano)] == menor["chave"] and menor["menor"] is True
    assert chaves["pf_2027"]["imposto"] > chaves["pf"]["imposto"]          # the CBS is new for the individual
    assert r["preco"]["preco_mesmo_liquido"] == 207.37 and r["aliquota_2027"] == 3.684
    assert r["fator_r"]["folha_28"] == 5600.00
    assert "R$ 5.600,00" in chaves["simples_28"]["nota"]                      # not R$ 5.601 from 0,28 x 20000 in floating point
    # exactly 28% is the Anexo III, to the cent, whatever the revenue
    for fat in (5640, 12_000, 7777.77):
        s = t.simples(fat * 12, fat, 0)
        assert t.simples(fat * 12, fat, s["folha_28"] * 12)["anexo"] == "III" and s["folha_28"] - 0.28 * fat < 0.01
    padrao = api.get("/api/tributos/simulador").json()
    assert padrao["entrada"]["faturamento"] == padrao["padrao"]["faturamento"] > 0 and padrao["padrao"]["folha"] == 1621
    assert api.get("/api/tributos/simulador?iss=9").status_code == 422


def test_receita_saude_fila_de_todos_os_meses(api):
    with consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Lia Carvalho'")
        with db.tx() as c:
            c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em) VALUES (?, 'Sessão de 10/06', 140, '2026-06-10', "
                      "'2026-06-10T19:00')", (pid,))
    fila = api.get("/api/tributos/receita-pendentes").json()
    assert fila["total"] == len(fila["linhas"]) > 0 and sum(fila["meses"].values()) == fila["total"]
    assert all(not x["receita_em"] for x in fila["linhas"])
    assert fila["meses"].get("2026-06") == 1 and len(fila["meses"]) >= 2      # older months are in the queue too
    with consultorio():
        with db.tx() as c:
            c.execute("UPDATE patients SET responsavel_nome = 'Jorge Carvalho', responsavel_cpf = '52998224725' WHERE id = ?", (pid,))
        lid = _lancar("entrada", 560, "2026-09-02", origem="paciente", patient_id=pid)        # a package paid outside the charges
    fila = api.get("/api/tributos/receita-pendentes").json()
    pac = next(x for x in fila["linhas"] if x["fonte"] == "lancamento" and x["id"] == lid)
    assert pac["pagador_nome"] == "Jorge Carvalho" and pac["pagador_cpf"] == "529.982.247-25" and pac["beneficiario_nome"] == "Lia Carvalho"
    assert pac["outro_pagador"] is True
    assert api.patch(f"/api/tributos/lancamentos/{lid}/receita", json={"emitido": True}).status_code == 200
    assert api.get("/api/tributos/receita-pendentes").json()["total"] == fila["total"] - 1
    assert api.patch("/api/tributos/lancamentos/999999/receita", json={"emitido": True}).status_code == 404


def test_dmed_e_arquivos_para_o_contador(api):
    with consultorio():
        pid = db.value("SELECT id FROM patients WHERE nome = 'Beatriz Andrade'")
        with db.tx() as c:
            c.execute("UPDATE patients SET nome = '=HIPERLINK(\"x\")' WHERE id = ?", (pid,))
    try:
        d = api.get("/api/tributos/dmed?ano=2026").json()
        assert d["ano"] == 2026 and d["prazo"] == "2027-02-26" and d["total"] > 0
        linhas = _ler_csv(api.get("/api/tributos/dmed.csv?ano=2026"))
        assert linhas[0][0] == "CPF do responsável pelo pagamento"
        jorge = next(x for x in linhas if x[1] == "Jorge Carvalho")
        assert jorge[0] == "529.982.247-25" and jorge[3] == "Lia Carvalho" and jorge[2]       # who paid and who was seen
        assert any(x[1].startswith("'=HIPERLINK") for x in linhas)                           # a name never runs as a formula
        assert round(sum(float(x[5].replace(",", ".")) for x in linhas[1:]), 2) == d["total"]
        rec = _ler_csv(api.get("/api/tributos/exportar.csv?de=2026-07-01&ate=2026-07-31&tipo=recebimentos"))
        assert any(x[5] == "PJ" and x[4] == "11.222.333/0001-81" for x in rec[1:])            # the plan, with its CNPJ
        assert any(x[5] == "PF" for x in rec[1:])
        desp = _ler_csv(api.get("/api/tributos/exportar.csv?de=2026-04-01&ate=2026-04-30&tipo=despesas"))
        assert any(x[2] == "Aluguel de abril" and x[5] == "sim" for x in desp[1:])
        assert len(_ler_csv(api.get("/api/tributos/exportar.csv?de=2026-01-01&ate=2026-10-05&tipo=lancamentos"))) > 5
        assert _ler_csv(api.get("/api/tributos/exportar.csv?de=2026-08-01&ate=2026-10-05&tipo=recibos"))[0][0] == "Data do pagamento"
        assert api.get("/api/tributos/exportar.csv?tipo=outro").status_code == 422
        assert api.get("/api/tributos/exportar.csv?de=2026-10-05&ate=2026-01-01").status_code == 422
        resumo = api.get("/api/tributos/contador?de=2026-07-01&ate=2026-07-31").json()
        assert resumo["recebimentos"]["pj"] == 2100 and resumo["recebimentos"]["n"] >= 4
    finally:
        with consultorio():
            with db.tx() as c:
                c.execute("UPDATE patients SET nome = 'Beatriz Andrade' WHERE id = ?", (pid,))


def test_alertas_de_receita_e_retiradas(api):
    assert not any("600 mil" in a["titulo"] for a in api.get("/api/tributos/resumo").json()["alertas"])
    with consultorio():
        big = _lancar("entrada", 700_000, "2026-09-15", pagador_doc="11222333000181")
        ret = _lancar("saida", 60_000, "2026-09-20", origem="retirada")
    try:
        api.put("/api/tributos/perfil", json={"perfil": "presumido"})
        titulos = [a["titulo"] for a in api.get("/api/tributos/resumo").json()["alertas"]]
        assert any("600 mil" in x for x in titulos) and any("R$ 50 mil" in x for x in titulos)
        r = api.get("/api/tributos/resumo?mes=2026-09").json()
        assert [i["chave"] for i in r["itens"]] == ["irpj", "pis_cofins"]          # ISS exempt in the profile: no ISS
    finally:
        api.put("/api/tributos/perfil", json={"perfil": "pf"})
        with consultorio():
            with db.tx() as c:
                c.execute("DELETE FROM lancamentos WHERE id IN (?, ?)", (big, ret))


def test_checklist_cfp_e_lgpd(api):
    r = api.get("/api/tributos/regulatorio").json()
    itens = {i["chave"]: i for i in r["itens"]}
    assert {"dois_fatores", "contrato", "aceites", "prontuario", "cpf", "transcricao", "registro"} <= set(itens)
    assert itens["dois_fatores"]["ok"] is False                 # NAVID_2FA=0 in the tests
    assert itens["cpf"]["ok"] is False and {p["nome"] for p in itens["cpf"]["pessoas"]} >= {"Camila Ferraz"}
    assert r["pendentes"] == len([i for i in r["itens"] if not i["ok"]])


# ------------------------------------------------------------------ what the code review found (QA)
def test_empresa_sem_cnpj_fica_fora_do_carne_leao(api):
    antes = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"][8]
    base = {"tipo": "entrada", "origem": "externo", "categoria": "palestra", "valor": 8000, "data": "2026-09-10", "pago_em": "2026-09-10"}
    ids = [api.post("/api/lancamentos", json={**base, "pagador": "Empresa X Ltda", "pagador_doc": "", "retido": 1200, "pagador_tipo": "pj"}).json()["ids"][0],
           api.post("/api/lancamentos", json={**base, "pagador": "Escola Sem CNPJ", "pagador_tipo": "pj"}).json()["ids"][0],   # a company, nothing withheld
           api.post("/api/lancamentos", json={**base, "pagador": "Outra Empresa", "retido": 100}).json()["ids"][0]]          # withheld: only a company does
    try:
        setembro = api.get("/api/tributos/carne-leao?ano=2026").json()["meses"][8]
        assert setembro["pf"] == antes["pf"] and setembro["pj"] == antes["pj"] + 24_000 and setembro["retido"] == antes["retido"] + 1300
        assert setembro["imposto"] == antes["imposto"]                               # the Carnê-Leão does not charge it again
        rec = _ler_csv(api.get("/api/tributos/exportar.csv?de=2026-09-10&ate=2026-09-10&tipo=recebimentos"))
        assert [x[5] for x in rec[1:] if x[3] in ("Empresa X Ltda", "Escola Sem CNPJ", "Outra Empresa")] == ["PJ", "PJ", "PJ"]
        lanc = _ler_csv(api.get("/api/tributos/exportar.csv?de=2026-09-10&ate=2026-09-10&tipo=lancamentos"))
        assert {(x[3], x[4]) for x in lanc[1:]} == {("Outras fontes", "Palestra ou workshop")}   # the fluxo's names, not its keys
        with consultorio():
            assert [db.value("SELECT pagador_tipo FROM lancamentos WHERE id = ?", i) for i in ids] == ["pj", "pj", "pj"]
        # the fluxo's change keeps the choice; a person with a CNPJ or a withholding is a mistake
        assert api.put(f"/api/lancamentos/{ids[1]}", json={"valor": 7000}).status_code == 200
        assert api.get(f"/api/lancamentos/{ids[1]}").json()["pagador_tipo"] == "pj"
        assert api.post("/api/lancamentos", json={**base, "retido": 100, "pagador_tipo": "pf"}).status_code == 422
        assert api.post("/api/lancamentos", json={**base, "pagador_doc": "11.222.333/0001-81", "pagador_tipo": "pf"}).status_code == 422
        assert api.post("/api/lancamentos", json={**base, "pagador_doc": "529.982.247-25", "pagador_tipo": "pj"}).status_code == 422
        # a patient's payment made by a company gets no Receita Saúde receipt
        with consultorio():
            pid = db.value("SELECT id FROM patients WHERE nome = 'Marina Lopes'")
            ids.append(_lancar("entrada", 300, "2026-09-11", origem="paciente", patient_id=pid))
            with db.tx() as c:
                c.execute("UPDATE lancamentos SET pagador_tipo = 'pj' WHERE id = ?", (ids[-1],))
        assert not any(x["fonte"] == "lancamento" and x["id"] == ids[-1] for x in api.get("/api/tributos/receita-pendentes").json()["linhas"])
    finally:
        with consultorio():
            with db.tx() as c:
                c.executemany("DELETE FROM lancamentos WHERE id = ?", [(i,) for i in ids])


def test_meses_de_2025_sem_o_redutor(api):
    # 2025 had the same table from May on, but not the Lei 15.270 reduction
    assert t.carne_leao_mes(5000, 0, 0, "auto", 0, 2025)["imposto"] == 312.89 and t.carne_leao_mes(5000)["imposto"] == 0
    assert t.inss_autonomo("20", None, 2025) == 303.60 and t.inss_autonomo("11", None, 2025) == 166.98
    with consultorio():
        ids = [_lancar("entrada", 5000, "2025-12-10"), _lancar("entrada", 5000, "2025-03-10")]
    try:
        r = api.get("/api/tributos/resumo?mes=2025-12").json()
        cl = next(i for i in r["itens"] if i["chave"] == "carne_leao")
        assert cl["valor"] == 312.89 and r["carne_leao"]["redutor"] == 0
        assert next(i for i in r["itens"] if i["chave"] == "inss")["valor"] == 303.60     # 20% of the 2025 minimum wage
        assert api.get("/api/tributos/livro-caixa?mes=2025-12").json()["carne_leao"]["darf"] == 312.89
        jan = api.get("/api/tributos/calendario?de=2026-01-01&ate=2026-01-31").json()["itens"]
        darf = next(i for i in jan if i["tipo"] == "darf")
        assert (darf["data"], darf["valor"], darf["titulo"]) == ("2026-01-30", 312.89, "DARF do Carnê-Leão de dezembro de 2025")
        assert next(i for i in jan if i["tipo"] == "inss")["valor"] == 303.60
        # before May 2025 the table was another one: no number, and the Carnê-Leão Web says
        abr = next(i for i in api.get("/api/tributos/calendario?de=2025-04-01&ate=2025-04-30").json()["itens"] if i["tipo"] == "darf")
        assert abr["valor"] is None and "Carnê-Leão Web" in abr["detalhe"]
        assert api.get("/api/tributos/livro-caixa?mes=2025-03").status_code == 422
        assert not any(i["chave"] == "carne_leao" for i in api.get("/api/tributos/resumo?mes=2025-03").json()["itens"])
    finally:
        with consultorio():
            with db.tx() as c:
                c.executemany("DELETE FROM lancamentos WHERE id = ?", [(i,) for i in ids])


@pytest.fixture(scope="module")
def nova():
    """A consultório with no example data, for exact numbers: a company that started in July 2026."""
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Paula Reis", "email": "tributos-empresa@exemplo.com.br", "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["paula"] = r.json()["slug"]
        with na_nova():
            for m in ("2026-07", "2026-08", "2026-09"):
                _lancar("entrada", 20_000, f"{m}-10", pagador_doc="11222333000181")
        yield c


def na_nova():
    return db.usar(central.caminho(SLUG["paula"]))


def test_simples_no_primeiro_ano_proporcionaliza_o_rbt12(nova):
    with na_nova():
        assert t._rbt12_meses("2026-07") == (0.0, 0)              # the first month: its own revenue times twelve
        assert t._rbt12_meses("2026-08") == (240_000, 1)
        assert t._rbt12_meses("2026-10") == (240_000, 3)          # three months of R$ 20 mil: R$ 240 mil a year
    nova.put("/api/tributos/perfil", json={"perfil": "simples", "folha_mensal": 2000})
    s = nova.get("/api/tributos/resumo?mes=2026-09").json()["simples"]
    # LC 123: Fator R 24 mil / 240 mil = 10%, Anexo V, (240 mil x 18% - 4.500) / 240 mil = 16,125%
    assert (s["rbt12"], s["fator_r"], s["anexo"], s["das"]) == (240_000, 0.1, "V", 3225)
    das = next(i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"] if i["tipo"] == "das")
    assert (das["data"], das["valor"]) == ("2026-10-20", 3225)
    emp = nova.get("/api/tributos/simulador").json()["empresa"]
    assert emp["rbt12"] == 240_000 and emp["rbt12_meses"] == 3 and emp["anexo"] == "V"
    assert any(a["titulo"] == "Fator R abaixo de 28%" for a in nova.get("/api/tributos/resumo").json()["alertas"])


def test_lancar_nao_mexe_no_que_voce_lancou(nova):
    nova.put("/api/tributos/perfil", json={"perfil": "presumido", "folha_mensal": 2000})
    with na_nova():
        ipva = _lancar("saida", 900, None, origem="imposto", categoria="outro", data="2026-10-23")
        fgts = _lancar("saida", 180, None, origem="imposto", categoria="encargos", data="2026-10-20")
    cal = {i["titulo"]: i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"]}
    pis, inss = cal["PIS e Cofins de setembro"], cal["INSS do pró-labore de setembro"]
    assert (pis["data"], pis["valor"], pis["lancado"]) == ("2026-10-23", 730, False)       # 3,65% of R$ 20 mil, not the IPVA
    assert (inss["data"], inss["valor"], inss["lancado"]) == ("2026-10-20", 620, False)    # 11% + 20% of R$ 2.000, not the FGTS
    for v in (pis, inss):
        assert nova.post("/api/tributos/lancar", json={k: v[k] for k in ("data", "titulo", "valor", "categoria", "competencia")}).status_code == 200
    with na_nova():
        assert db.row("SELECT descricao, valor FROM lancamentos WHERE id = ?", ipva) == {"descricao": "teste", "valor": 900}
        assert db.row("SELECT descricao, valor FROM lancamentos WHERE id = ?", fgts) == {"descricao": "teste", "valor": 180}
        assert db.value("SELECT COUNT(*) FROM lancamentos WHERE tributo != ''") == 2
    cal = {i["titulo"]: i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"]}
    assert cal["PIS e Cofins de setembro"]["lancado"] and cal["INSS do pró-labore de setembro"]["lancado"]
    assert cal["PIS e Cofins de setembro"]["proprio"] is True and cal["PIS e Cofins de setembro"]["valor_lancado"] == 730
    # the agenda shows the outgoing in the fluxo, not the date a second time
    marcos = [x for x in nova.get("/api/agenda/marcos?de=2026-10-01&ate=2026-10-31").json() if x["tipo"] == "imposto" and x["data"] == "2026-10-23"]
    assert sorted(x["titulo"] for x in marcos) == ["Imposto: PIS e Cofins de setembro", "Imposto: teste"]
    # the Simples' DAS is "das" in the fluxo: launched, then paid there, the calendar follows
    nova.put("/api/tributos/perfil", json={"perfil": "simples"})
    das = next(i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"] if i["tipo"] == "das")
    corpo = {k: das[k] for k in ("data", "titulo", "valor", "categoria", "competencia")}
    lid = nova.post("/api/tributos/lancar", json=corpo).json()["id"]
    with na_nova():
        assert db.value("SELECT categoria FROM lancamentos WHERE id = ?", lid) == "das"
    assert next(i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"] if i["tipo"] == "das")["lancado"] is True
    assert nova.post(f"/api/lancamentos/{lid}/pagar", json={"pago_em": "2026-10-05"}).status_code == 200
    das = next(i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"] if i["tipo"] == "das")
    assert das["lancado"] is True and das["pago"] is True
    assert nova.post("/api/tributos/lancar", json=corpo).status_code == 409


def test_presumido_iss_do_perfil_e_irpj_do_trimestre(nova):
    nova.put("/api/tributos/perfil", json={"perfil": "presumido", "folha_mensal": 0, "iss": {"modo": "isento"}})
    r = nova.get("/api/tributos/resumo?mes=2026-09").json()
    assert [i["chave"] for i in r["itens"]] == ["irpj", "pis_cofins"] and r["total"] == 1536 + 730
    nova.put("/api/tributos/perfil", json={"iss": {"modo": "fixo", "valor": 100, "periodo": "mes", "dia": 10}})
    r = nova.get("/api/tributos/resumo?mes=2026-09").json()
    assert next(i for i in r["itens"] if i["chave"] == "iss")["valor"] == 100 and r["total"] == 1536 + 730 + 100
    nova.put("/api/tributos/perfil", json={"iss": {"modo": "percentual", "valor": 5}})
    assert next(i for i in nova.get("/api/tributos/resumo?mes=2026-09").json()["itens"] if i["chave"] == "iss")["valor"] == 1000
    # the IRPJ's additional is worked out over the quarter: R$ 100 mil + 20 mil + 20 mil, base of R$ 44.800, under 60 mil
    with na_nova():
        extra = _lancar("entrada", 80_000, "2026-07-20", pagador_doc="11222333000181")
    try:
        tri = next(i for i in nova.get("/api/tributos/calendario?de=2026-10-05&ate=2026-10-31").json()["itens"] if i["titulo"] == "IRPJ e CSLL do 3º trimestre")
        assert (tri["data"], tri["valor"]) == ("2026-10-30", 10_752)
        assert t.presumido(140_000, 0, meses=3)["adicional"] == 0 and t.presumido(240_000, 0, meses=3)["adicional"] == 1680
    finally:
        with na_nova():
            with db.tx() as c:
                c.execute("DELETE FROM lancamentos WHERE id = ?", (extra,))
        nova.put("/api/tributos/perfil", json={"iss": {"modo": "isento"}})


def test_darf_estimado_leva_o_acumulado_e_a_sobra_do_livro_caixa(nova):
    nova.put("/api/tributos/perfil", json={"perfil": "pf"})
    with na_nova():
        ids = [_lancar("entrada", 5022, "2026-09-15"), _lancar("entrada", 5017, "2026-10-02")]   # R$ 7,87 and R$ 6,09 of tax
        est = t._Estimativas(t.perfil())
        assert est.darf("2026-09") == 0 and est.darf("2026-10") == 13.96                     # September's R$ 7,87 comes along
    try:
        darf = next(i for i in nova.get("/api/tributos/calendario?de=2026-11-01&ate=2026-11-30").json()["itens"] if i["tipo"] == "darf")
        assert (darf["data"], darf["valor"], darf["competencia"]) == ("2026-11-30", 13.96, "2026-10")
        with na_nova():
            with db.tx() as c:
                c.executemany("DELETE FROM lancamentos WHERE id = ?", [(i,) for i in ids])
                c.execute("INSERT INTO despesas (descricao, categoria, valor, data, paga_em, dedutivel, criado_em) VALUES "
                          "('Reforma da sala', 'manutencao', 30000, '2026-09-05', '2026-09-05', 1, '2026-09-01T00:00')")
            ids = [_lancar("entrada", 15_000, "2026-09-15"), _lancar("entrada", 15_000, "2026-10-02")]
            est = t._Estimativas(t.perfil())
            # September deducts R$ 15 mil of the R$ 30 mil; the other 15 mil cover October
            assert est.cl(2026)["meses"][8]["sobra_lc"] == 15_000 and est.darf("2026-10") == 0
    finally:
        with na_nova():
            with db.tx() as c:
                c.executemany("DELETE FROM lancamentos WHERE id = ?", [(i,) for i in ids])
                c.execute("DELETE FROM despesas WHERE descricao = 'Reforma da sala'")
