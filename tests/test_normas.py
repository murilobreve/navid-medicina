"""As regras da medicina do trabalho (app/normas.py), sem servidor: a periodicidade da NR-7, o demissional, a
audiometria do Anexo II, a matriz de risco do PGR, os prazos do eSocial, o S-2220 e os documentos."""
from datetime import date, datetime

from app import normas

HOJE = date(2026, 11, 2)


def _audio(**limiares):
    """Uma orelha com 15 dB em tudo, menos o que for passado (f3000=40...)."""
    base = {f: 15 for f in normas.FREQ_AEREA}
    for k, v in limiares.items():
        base[int(k[1:])] = v
    return {str(f): v for f, v in base.items()}


def test_audiometria_classifica_pelo_anexo_ii():
    assert normas.classificar_orelha(_audio()) == "aceitavel"
    assert normas.classificar_orelha(_audio(f4000=45, f6000=40, f3000=30)) == "sugestivo"
    # piora em queda até 8 kHz (presbiacusia): alterado, não sugestivo de PAINPSE
    assert normas.classificar_orelha(_audio(f4000=35, f6000=45, f8000=60)) == "nao_sugestivo"
    # graves alterados, sem entalhe nas altas
    assert normas.classificar_orelha(_audio(f500=40, f1000=35, f4000=30)) == "nao_sugestivo"
    falta = _audio()
    del falta["6000"]
    assert normas.classificar_orelha(falta) == "incompleto"
    assert normas.classificar_orelha({**_audio(), "250": None}) == "aceitavel"  # 250 Hz é opcional


def test_desencadeamento_e_agravamento():
    ref = _audio()
    # média de 3-4-6 kHz pior 10 dB, tudo ainda até 25: desencadeamento (5.3)
    assert normas.comparar_orelha(ref, _audio(f3000=25, f4000=25, f6000=25))["evolucao"] == "desencadeamento"
    # 15 dB numa só (4 kHz) e o sequencial passa de 25: também desencadeamento (5.3.1)
    r = normas.comparar_orelha(ref, _audio(f4000=35))
    assert r["evolucao"] == "desencadeamento" and any("15 dB" in m for m in r["motivos"])
    assert normas.comparar_orelha(ref, _audio(f4000=20))["evolucao"] == "estavel"
    # a referência já sugestiva: 15 dB numa frequência isolada (até a grave) é agravamento (5.4)
    sug = _audio(f4000=45, f6000=40)
    assert normas.comparar_orelha(sug, _audio(f4000=45, f6000=40, f500=30))["evolucao"] == "agravamento"
    assert normas.comparar_orelha(sug, _audio(f4000=50, f6000=40))["evolucao"] == "estavel"


def test_laudo_ordexame_indresult_e_nova_referencia():
    ref = {"od": {"aerea": _audio()}, "oe": {"aerea": _audio()}, "repouso_horas": 14}
    l1 = normas.laudo_audiometria(ref)
    assert l1["ord_exame"] == 1 and l1["ind_result"] == 1 and l1["resultado"] == "normal"
    seq = {"od": {"aerea": _audio(f4000=40, f6000=35)}, "oe": {"aerea": _audio()}, "repouso_horas": 10}
    l2 = normas.laudo_audiometria(seq, ref)
    assert l2["ord_exame"] == 2 and l2["orelhas"]["od"]["evolucao"] == "desencadeamento" and l2["ind_result"] == 2
    assert any("14 horas" in a for a in l2["avisos"]) and any("via óssea" in a for a in l2["avisos"])
    # Anexo II, 5.5: o exame com desencadeamento vira a nova referência
    exames = [{"valores": ref}, {"valores": seq}, {"valores": seq}]
    assert normas.referencias(exames) == [None, 0, 1]


def test_periodicidade_da_nr7():
    assert normas.meses_clinico(True) == 12 and normas.meses_clinico(False) == 24 and normas.meses_clinico(False, 6) == 6
    matriz = [{"exame": "audiometria", "nome": "Audiometria", "periodico_meses": 12}]
    concl = [{"tipo": "admissional", "data": "2025-11-10", "conclusao": "apto", "cargo_id": 1}]
    s = normas.proximos_exames(status="ativo", admissao="2025-11-12", expostos=True, meses_definidos=None, matriz=matriz, atendimentos=concl,
                               exames_feitos=[{"exame": "audiometria", "data": "2025-11-10"}], afastamentos=[], hoje=HOJE, cargo_atual=1)
    clin = next(i for i in s["itens"] if i["exame"] == "clinico")
    audio = next(i for i in s["itens"] if i["exame"] == "audiometria")
    # o clínico em 12 meses (exposto); a audiometria anual (o Anexo II de hoje não tem mais o 6º mês)
    assert clin["vence_em"] == "2026-11-10" and clin["situacao"] == "vencendo"
    assert audio["vence_em"] == "2026-11-10" and s["situacao"] == "vencendo"
    nao_exposto = normas.proximos_exames(status="ativo", admissao=None, expostos=False, meses_definidos=None, matriz=[], atendimentos=concl,
                                         exames_feitos=[], afastamentos=[], hoje=HOJE)
    assert nao_exposto["itens"][0]["vence_em"] == "2027-11-10" and nao_exposto["situacao"] == "em_dia"
    sem = normas.proximos_exames(status="ativo", admissao="2026-10-20", expostos=True, meses_definidos=None, matriz=[], atendimentos=[],
                                 exames_feitos=[], afastamentos=[], hoje=HOJE)
    assert sem["situacao"] == "sem_aso" and sem["pendencias"][0]["tipo"] == "admissional"


def test_retorno_mudanca_e_demissional():
    concl = [{"tipo": "periodico", "data": "2026-08-01", "conclusao": "apto", "cargo_id": 1}]
    afast = [{"inicio": "2026-09-01", "fim": "2026-10-20", "motivo": "doenca"}]
    s = normas.proximos_exames(status="afastado", admissao="2020-01-01", expostos=False, meses_definidos=None, matriz=[], atendimentos=concl,
                               exames_feitos=[], afastamentos=afast, hoje=HOJE, cargo_atual=2)
    tipos = {p["tipo"] for p in s["pendencias"]}
    assert {"retorno", "mudanca"} <= tipos and s["situacao"] == "afastado"
    # NR-7, 7.5.11: dispensa com menos de 135 dias (graus 1 e 2) ou 90 (graus 3 e 4)
    assert normas.demissional(2, date(2026, 8, 1), date(2026, 11, 2))["dispensavel"] is True
    assert normas.demissional(3, date(2026, 8, 1), date(2026, 11, 2))["dispensavel"] is False
    assert normas.demissional(None, date(2026, 8, 1), date(2026, 11, 2))["limite"] == 90


def test_matriz_de_risco_e_sugestoes():
    assert normas.nivel_risco(2, 2)["nivel"] == "Baixo" and normas.nivel_risco(3, 3)["nivel"] == "Moderado"
    assert normas.nivel_risco(4, 4)["nivel"] == "Alto" and normas.nivel_risco(5, 5)["nivel"] == "Crítico"
    assert normas.nivel_risco(None, 3)["pontos"] is None
    sug = {s["exame"]: s for s in normas.sugerir_exames(["Ruído contínuo da prensa", "Poeira de sílica"], ["altura"])}
    assert sug["audiometria"]["periodico_meses"] == 12 and sug["audiometria"]["demissional"]
    assert "rx_torax_oit" in sug and "espirometria" in sug and "psicossocial" in sug
    assert any("Anexo II" in f for f in sug["audiometria"]["fontes"])


def test_prazos_do_esocial():
    assert normas.prazo_esocial("S-2220", "2026-10-05") == date(2026, 11, 16)  # dia 15 caiu num domingo: segunda
    assert normas.prazo_esocial("S-2220", "2026-10-28", admissao="2026-11-03") == date(2026, 12, 15)
    # sexta: o próximo dia útil seria segunda, 02/11, mas é Finados (feriado nacional): terça
    assert normas.prazo_esocial("S-2210", "2026-10-30") == date(2026, 11, 3)
    assert normas.prazo_esocial("S-2210", "2026-10-30", obito=True) == date(2026, 10, 30)
    assert normas.prazo_esocial("S-2240", "2026-12-10") == date(2027, 1, 15)


def test_rascunho_do_s2220():
    dados = {"tp_insc": 1, "inscricao": "11222333000181", "cpf": "52998224725", "matricula": "M-1", "tipo": "periodico", "data_aso": "2026-10-05",
             "conclusao": "apto", "autoriza_resultado": False, "medico": {"nome": "Dra. Ana", "crm": "123", "uf": "sp"},
             "exames": [{"data": "2026-10-05", "codigo": "0281", "ord": 2, "ind": 4}], "responsavel": {"nome": "Dr. Beto", "crm": "456", "uf": "SP"}}
    x = normas.xml_s2220(dados, 7, datetime(2026, 10, 6, 9, 30))
    assert 'xmlns="http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00"' in x
    assert 'Id="ID1112223330000002026100609300000007"' in x and "<nrInsc>11222333</nrInsc>" in x
    assert "<tpExameOcup>1</tpExameOcup>" in x and "<resAso>1</resAso>" in x and "<ordExame>2</ordExame>" in x
    assert "<indResult>" not in x  # sem a autorização do trabalhador, o resultado não vai
    assert "<indResult>4</indResult>" in normas.xml_s2220({**dados, "autoriza_resultado": True})
    assert "<ufCRM>SP</ufCRM>" in x and "<respMonit>" in x


def test_documentos_e_cnpj():
    assert normas.cnpj_valido("11.222.333/0001-81") and not normas.cnpj_valido("11.222.333/0001-82")
    assert normas.cnpj_valido("12.ABC.345/01DE-35")  # o CNPJ alfanumérico do exemplo da Receita
    assert normas.cpf_valido("529.982.247-25") and not normas.cpf_valido("111.111.111-11")
    assert normas.validade_doc("pgr", "2026-01-10") == "2028-01-10" and normas.validade_doc("ltcat", "2026-01-10") is None
    assert normas.data("05/10/26") == date(2026, 10, 5) and normas.data("2026-10-05") == date(2026, 10, 5) and normas.data("31/02/2026") is None
    assert normas.grau_sugerido("2511-0/00") == 3 and normas.grau_sugerido("6201501") == 1
