"""The last QA round of the backend: what the patient said they paid is not charged again, a payment undone takes its
comprovante and the patient's notice with it, "Para enviar" offers only what still holds, a session is not moved to a
time gone and its old messages go when it moves, undoing a cancellation takes back the offer to the waiting list, the
welcome promises only what is on its way, the team's history and the day's list, the clinic's export, the patient's
small pulse and the Receita Saúde's next page. The clock is Monday, 2026-10-05, 13:00 (tests/conftest.py)."""
import io
import zipfile
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import central, db, equipe, gestao, logic, main, migracao_ler, pendencias

SLUG: dict[str, str] = {}
SENHA = "senha-forte-1"


def consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def sql(q: str, *args):
    with consultorio(), db.tx() as c:
        return c.execute(q, args).lastrowid


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/112233", "email": "qa-rodada-final@exemplo.com.br",
                                                        "senha": SENHA, "abordagens": ["tcc"]})
        assert r.status_code == 200, r.text
        SLUG["s"] = r.json()["slug"]
        yield c


def paciente(api, nome: str, **extra) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", **extra})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def atrasada(pid: int, valor: float = 160, venc: str = "2026-09-28") -> int:
    return sql("INSERT INTO charges (patient_id, descricao, valor, vencimento) VALUES (?, 'Sessão de 28/09', ?, ?)", pid, valor, venc)


def saidas(pid: int, origem: str | None = None) -> list[dict]:
    with consultorio():
        return db.rows("SELECT * FROM outbox WHERE patient_id = ?" + (" AND origem = ?" if origem else "") + " ORDER BY id", pid, *([origem] if origem else []))


# ------------------------------------------------------------------ the money
def test_quem_avisou_que_pagou_espera_a_conferencia_e_nao_e_cobrado(api):
    pid = paciente(api, "Beatriz Avisou")
    cid = atrasada(pid)
    sql("UPDATE charges SET informado_em = '2026-10-04T10:00' WHERE id = ?", cid)
    d = api.get("/api/cobrancas").json()
    assert cid in [c["id"] for c in d["avisados"]] and pid not in [x["patient_id"] for x in d["devedores"]]
    assert api.post("/api/cobrancas/cobrar-tudo", json={"patient_id": pid}).status_code == 409
    r = api.post(f"/api/charges/{cid}/cobrar", json={"sem_pix": True})
    assert r.status_code == 409 and "avisou que já pagou" in r.json()["detail"]
    with consultorio():
        assert f"cobranca:p{pid}" not in {i["chave"] for g in pendencias.do_dia(todos=True)["grupos"] for i in g["itens"]}
        logic.esquecer_ultima()
        logic.run_automations()
    assert saidas(pid, "cobranca") == []
    # not found in the bank: charged again like any other
    assert api.post(f"/api/charges/{cid}/nao-encontrei", json={}).status_code == 200
    assert pid in [x["patient_id"] for x in api.get("/api/cobrancas").json()["devedores"]]


def test_desfazer_recebimento_leva_o_aviso_e_o_comprovante(api, monkeypatch):
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    enviados = []
    monkeypatch.setattr(logic.envio, "email", lambda *a, **k: enviados.append(a) or True)
    pid = paciente(api, "Marina Lopes")
    cid = atrasada(pid)
    sql("UPDATE charges SET informado_em = '2026-10-04T10:00' WHERE id = ?", cid)
    monkeypatch.delenv("NAVID_SMTP_HOST")
    assert api.post(f"/api/charges/{cid}/pagar", json={"forma": "pix"}).status_code == 200
    assert len(saidas(pid, "recibo")) == 1
    r = api.post(f"/api/charges/{cid}/desfazer", json={}).json()
    assert r["informado_em"] is None and saidas(pid, "recibo") == []
    assert cid not in [c["id"] for c in api.get("/api/cobrancas").json()["avisados"]]
    # an old comprovante of a payment no longer there never goes, even with the e-mail filled in later
    sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'E-mail', 'Comprovante', 'Recebi...', 'recibo', ?, ?)",
        pid, "2026-10-05T12:00", f'{{"recibo": {cid}, "email": "sem_email"}}')
    sql("UPDATE patients SET email = 'marina@exemplo.com.br' WHERE id = ?", pid)
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    with consultorio():
        assert logic.emails_da_fila() == 0
    assert enviados == []
    assert not [m for m in api.get("/api/outbox?estado=pendentes").json() if m["patient_id"] == pid and m["origem"] == "recibo"]
    assert api.post(f"/api/charges/{cid}/recibo", json={}).status_code == 409  # no "Recebi de..." for what did not come in


def test_comprovante_de_sessao_com_crase(api):
    pid = paciente(api, "Gustavo Pacote")
    cid = sql("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em) VALUES (?, 'Sessão de 21/10', 160, '2026-10-01', '2026-10-01T10:00')", pid)
    api.post(f"/api/charges/{cid}/recibo", json={})
    assert "quantia de R$ 160, referente à sessão de 21/10." in saidas(pid, "recibo")[-1]["texto"]


# ------------------------------------------------------------------ the messages
def test_para_enviar_so_oferece_o_que_ainda_vale(api):
    pid = paciente(api, "Camila Ferraz")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T16:00"}).json()["ids"][0]
    passada = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T09:00", "realizada": True}).json()["ids"][0]
    lembrete = sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Lembrete', 'Oi', 'lembrete', ?, ?)",
                   pid, "2026-10-05T12:00", f'{{"aid": {aid}}}')
    velho = sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Lembrete', 'Oi', 'lembrete', ?, ?)",
                pid, "2026-10-04T12:00", f'{{"aid": {passada}}}')
    pend = {m["id"] for m in api.get("/api/outbox?estado=pendentes").json()}
    assert lembrete in pend and velho not in pend
    assert api.patch(f"/api/appointments/{aid}", json={"status": "cancelada"}).status_code == 200
    pend = {m["id"] for m in api.get("/api/outbox?estado=pendentes").json()}
    assert lembrete not in pend
    todas = {m["id"]: m for m in api.get("/api/outbox").json()}
    assert todas[lembrete]["wa_status"] == "vencido" and todas[velho]["wa_status"] == "vencido"  # "Dispensado", never offered to send


def test_remarcar_para_um_horario_que_passou_e_recusado(api):
    pid = paciente(api, "Rafaela Passado")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-29T10:00"}).json()["ids"][0]
    antes = len(saidas(pid))
    r = api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-02T15:00"})
    assert r.status_code == 409 and r.json()["detail"] == "Esse horário já passou."
    with consultorio():
        assert db.row("SELECT inicio FROM appointments WHERE id = ?", aid)["inicio"] == "2026-10-29T10:00"
    assert len(saidas(pid)) == antes


def test_remarcar_leva_as_mensagens_da_data_antiga(api):
    pid = paciente(api, "Marina Remarca")
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T10:00"}).json()["ids"][0]
    with consultorio():
        logic.esquecer_ultima()
        logic.run_automations()  # the reminder of 24 hours before
        assert db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"lembrete24:{aid}")
    # booked 21 hours ahead: the "marcada" already says the time and the way in, and counts as the day-before reminder
    assert [m["origem"] for m in saidas(pid) if m["origem"] in ("agenda", "lembrete")] == ["agenda"]
    api.patch(f"/api/appointments/{aid}", json={"inicio": "2026-10-08T10:00"})
    textos = [m["texto"] for m in saidas(pid) if m["origem"] in ("agenda", "lembrete")]
    assert [t.split("\n")[0] for t in textos] == ["Oi, Marina. Sua sessão com Helena Duarte ficou para quinta, 08/10 às 10h."]
    with consultorio():
        assert not db.value("SELECT 1 FROM automation_runs WHERE chave = ?", f"lembrete24:{aid}")  # done again for the new time


def test_desfazer_o_cancelamento_retira_a_oferta_da_lista_de_espera(api):
    pid = paciente(api, "Carolina Volta")
    w = api.post("/api/waitlist", json={"nome": "Helena Prado", "telefone": "11955554444"}).json()
    wid = w[-1]["id"] if isinstance(w, list) else w["id"]
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-26T11:00"}).json()["ids"][0]
    api.patch(f"/api/appointments/{aid}", json={"status": "cancelada"})
    with consultorio():
        oferta = db.row("SELECT * FROM outbox WHERE origem = 'espera' AND json_extract(dados, '$.vaga') = ?", aid)
        assert oferta and db.value("SELECT COUNT(*) FROM alerts WHERE titulo = 'Horário oferecido para Helena Prado' AND resolvido_em IS NULL") == 1
    assert oferta["id"] in {m["id"] for m in api.get("/api/outbox?estado=pendentes").json()}
    r = api.patch(f"/api/appointments/{aid}", json={"status": "reabrir"}).json()
    assert r["status"] == "agendada" and r["oferta_enviada"] is None
    with consultorio():
        assert not db.value("SELECT 1 FROM outbox WHERE id = ?", oferta["id"])
        assert not db.value("SELECT 1 FROM alerts WHERE link = ? AND resolvido_em IS NULL", f"/pacientes?aba=espera&w={wid}&h=2026-10-26T11:00")
    # sent already: it stays, and the screen is told to whom
    api.patch(f"/api/appointments/{aid}", json={"status": "cancelada"})
    with consultorio():
        oid = db.value("SELECT id FROM outbox WHERE origem = 'espera' AND json_extract(dados, '$.vaga') = ?", aid)
    api.post(f"/api/outbox/{oid}/enviada", json={})
    assert api.patch(f"/api/appointments/{aid}", json={"status": "reabrir"}).json()["oferta_enviada"] == "Helena Prado"


def test_boas_vindas_so_promete_o_que_vai(api):
    pid = paciente(api, "Rita Espera")
    boas = saidas(pid, "cadastro")[0]["texto"]
    assert "contrato" not in boas and "questionário inicial" in boas and boas.startswith("Oi, Rita. Boas-vindas ao espaço de Helena Duarte.")
    # the invite (the drawer's welcome carries its link) takes the automatic one's place: never two welcomes
    assert api.post(f"/api/patients/{pid}/convite", json={}).status_code == 200
    assert saidas(pid, "cadastro") == []


def test_pendencias_sem_o_financeiro_nao_mostram_cobrancas(api, monkeypatch):
    pid = paciente(api, "Pedro Recepção")
    sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Pagamento em aberto', 'R$ 160', 'cobranca', ?, '{}')",
        pid, "2026-10-05T12:00")
    sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Como você está?', 'Oi', 'followup', ?, '{}')",
        pid, "2026-10-05T12:00")
    agora = db.now()

    def origens() -> set[str]:
        return {db.value("SELECT origem FROM outbox WHERE id = ?", int(i["chave"].split(":")[1]))
                for i in pendencias._mensagens(agora.date(), agora) if i["patient_id"] == pid}
    with consultorio():
        assert origens() == {"cadastro", "cobranca", "followup"}
        monkeypatch.setattr(equipe, "eh_membro", lambda: True)
        monkeypatch.setattr(equipe, "pode", lambda p: p != "financeiro_ver")  # the reception, without the money
        assert origens() == {"cadastro", "followup"}


def test_meus_itens_aparecem_num_dia_cheio(api, monkeypatch):
    for i in range(4):
        p = paciente(api, f"Dia Cheio {i}")
        api.post("/api/appointments", json={"patient_id": p, "inicio": f"2026-10-05T{15 + i}:00", "forcar": True})
    item = api.post("/api/afazeres", json={"titulo": "Comprar papel para a impressora"}).json()["id"]
    monkeypatch.setattr(pendencias, "LIMITE", 4)
    d = api.get("/api/pendencias").json()
    visiveis = [i["chave"] for g in d["grupos"] for i in g["itens"]]
    assert f"afazer:{item}" in visiveis and len(visiveis) == 4 and d["mais"] > 0


def test_reset_fica_uma_vez_no_historico():
    with TestClient(main.app) as c:
        assert c.post("/api/auth/criar-consultorio", json={"nome": "Lívia Reset", "email": "qa-rodada-reset@exemplo.com.br", "senha": SENHA}).status_code == 200
        c.post("/api/patients", json={"nome": "Bruna Teles", "telefone": "11987654321"})
        assert c.post("/api/reset", json={"confirmar": "APAGAR", "senha": SENHA}).status_code == 200
        h = c.get("/api/colaboradores/historico").json()["itens"]
        assert len([i for i in h if i["texto"].startswith("Apagou todos os dados clínicos")]) == 1


# ------------------------------------------------------------------ lists and screens
def test_lista_de_pacientes_traz_o_final_do_cpf(api):
    a = paciente(api, "Teste QA Silva", cpf="52998224725")
    b = paciente(api, "Teste QA Silva")
    lista = {p["id"]: p for p in api.get("/api/patients").json()}
    assert lista[a]["cpf_fim"] == "725" and lista[b]["cpf_fim"] == ""


def test_previa_das_mensagens_usa_os_dados_da_mensagem_real(api):
    d = api.get("/api/mensagens").json()
    ex = d["exemplo"]
    with consultorio():
        assert ex["pix"] == logic.pix_texto(160) == logic.SEM_PIX  # no Pix key: never a "Pix" in the preview
        assert ex["quando"] in logic.previa_msg("lembrete24") and ex["quando"].endswith("às 14h")
    assert ex["nome"] == "Marina" and ex["consultorio"] == "Helena Duarte"


def test_gestao_nao_poe_quem_teve_sessao_entre_os_sem_primeira(api):
    pid = paciente(api, "Lucas Menezes")
    api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-02T19:00", "forcar": True})  # passed, nothing recorded
    novo = paciente(api, "Novo Sem Sessão")
    with consultorio():
        ids = [p["id"] for p in gestao.painel()["pacientes"]["sem_primeira"]]
    assert novo in ids and pid not in ids


def test_exportar_os_dados_da_clinica(api):
    pid = paciente(api, "Ana Exporta")
    api.post(f"/api/patients/{pid}/notes", json={"texto": "Primeira evolução.", "avulsa": True})
    api.post("/api/tasks", json={"patient_id": pid, "titulo": "Registro de pensamentos"})
    with consultorio(), db.tx() as c:
        c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'PHQ-9', 11, '[1,1,1,1,1,1,2,2,1]', '2026-10-01')", (pid,))
        c.execute("INSERT INTO moods (patient_id, valor, texto, criado_em) VALUES (?, 4, 'cansada', '2026-10-02T09:00')", (pid,))
        c.execute("INSERT INTO registros (patient_id, tipo, campos, criado_em, privado) VALUES (?, 'diario', '[{\"rotulo\": \"Hoje\", \"valor\": \"SÓ-PARA-MIM\"}]', '2026-10-02T10:00', 1)", (pid,))
    r = api.get("/api/exportar")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip" and "attachment" in r.headers["content-disposition"]
    z = zipfile.ZipFile(io.BytesIO(r.content))
    nomes = set(z.namelist())
    assert {"pacientes.csv", "sessoes.csv", "cobrancas.csv", "pagamentos.csv", "LEIA-ME.txt", f"prontuarios/{pid}-ana-exporta.txt"} <= nomes
    assert "Ana Exporta" in z.read("pacientes.csv").decode("utf-8-sig")
    assert "Primeira evolução." in z.read(f"prontuarios/{pid}-ana-exporta.txt").decode()
    # the rest of what the record holds, in its own file; a private registro stays out, as on every screen
    clin = z.read(f"dados-clinicos/{pid}-ana-exporta.txt").decode()
    assert "PHQ-9, 11 pontos" in clin and "4 de 10. cansada" in clin and "Registro de pensamentos" in clin and "SÓ-PARA-MIM" not in clin
    with consultorio():
        assert db.value("SELECT texto FROM activity ORDER BY id DESC LIMIT 1").startswith("Baixou todos os dados da clínica")


def test_pulso_do_paciente_muda_com_o_que_o_app_mostra(api):
    pid = paciente(api, "Davi Pulso")
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    with TestClient(main.app) as pac:
        assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": "davi-pulso@exemplo.com.br", "senha": "paciente-123"}).status_code == 200
        p1 = pac.get(f"/api/patients/{pid}/pulso")
        assert p1.status_code == 200 and len(p1.content) < 1000 and p1.json()["proxima"] is None
        assert pac.get(f"/api/patients/{pid}/pulso").json()["versao"] == p1.json()["versao"]
        api.post("/api/tasks", json={"patient_id": pid, "titulo": "Registro de pensamentos"})
        p2 = pac.get(f"/api/patients/{pid}/pulso").json()
        assert p2["versao"] != p1.json()["versao"] and p2["tarefas"] == 1
        api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-09T10:00", "forcar": True})
        p3 = pac.get(f"/api/patients/{pid}/pulso").json()
        assert p3["versao"] != p2["versao"] and p3["proxima"]["inicio"] == "2026-10-09T10:00" and "rascunho" not in p3["proxima"]
        outro = paciente(api, "Outro Pulso")
        assert pac.get(f"/api/patients/{outro}/pulso").status_code in (403, 404)


def test_receita_saude_mostra_a_proxima_pagina_depois_da_ultima(api):
    pid = paciente(api, "Receita Muitos", cpf="11144477735")
    for i in range(7):
        sql("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em) VALUES (?, 'Sessão', 100, '2026-09-01', ?)", pid, f"2026-09-{10 + i:02d}T10:00")
    p1 = api.get("/api/tributos/receita-pendentes?mes=2026-09&limite=3").json()
    ultima = p1["linhas"][-1]
    # one ticked meanwhile: the next page still starts right after the last one shown
    api.patch(f"/api/charges/{p1['linhas'][0]['id']}/receita", json={"emitido": True})
    p2 = api.get(f"/api/tributos/receita-pendentes?mes=2026-09&limite=3&apos={ultima['pago_em']}|{ultima['fonte']}|{ultima['id']}").json()
    assert [l["pago_em"][:10] for l in p1["linhas"]] == ["2026-09-10", "2026-09-11", "2026-09-12"]
    assert [l["pago_em"][:10] for l in p2["linhas"]] == ["2026-09-13", "2026-09-14", "2026-09-15"]


# ------------------------------------------------------------------ the rest
def test_texto_solto_com_virgulas_nao_vira_planilha():
    r = migracao_ler.ler("anotacoes.txt", "Paciente Maria Teste Texto, telefone 11 98765 1111, começa dia 3.\nPaciente Joao Teste Texto, 11 98765 2222.\n".encode())
    assert r["tipo"] == "texto" and len(r["tabelas"][0]["linhas"]) == 2
    r = migracao_ler.ler("pacientes.csv", "Nome,Telefone,Obs.\nAna Souza,11987654321,Prefere manhã\n".encode())
    assert r["tipo"] == "csv" and r["tabelas"][0]["colunas"] == ["Nome", "Telefone", "Obs."]


def test_contato_de_privacidade_cai_no_whatsapp_sem_inventar_email(api, monkeypatch):
    monkeypatch.delenv("NAVID_CONTATO_EMAIL", raising=False)
    monkeypatch.delenv("NAVID_SUPORTE_WHATSAPP", raising=False)
    assert api.get("/api/auth/navid").json()["privacidade"] is None
    monkeypatch.setenv("NAVID_SUPORTE_WHATSAPP", "+55 (11) 98888-7777")
    assert api.get("/api/auth/navid").json()["privacidade"] == {"tipo": "whatsapp", "valor": "5511988887777"}
    monkeypatch.setenv("NAVID_CONTATO_EMAIL", "privacidade@navid.com.br")
    assert api.get("/api/auth/navid").json()["privacidade"] == {"tipo": "email", "valor": "privacidade@navid.com.br"}


def test_hora_dos_textos_guardados_como_as_telas():
    assert logic.dia_hora("2026-10-06T15:00") == "terça, 06/10 às 15h" and logic.dia_hora("2026-10-06T09:30") == "terça, 06/10 às 9h30"
    assert date(2026, 10, 6).weekday() == 1


def test_hora_da_mensagem_de_sessao_marcada_como_as_outras(api):
    pid = paciente(api, "Otávio Hora")
    sql("""UPDATE profile SET mensagens = '{"marcada": "Oi, {nome}. Ficou para {quando}, começa às {hora}."}' WHERE id = 1""")
    api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T16:30"})
    sql("UPDATE profile SET mensagens = '{}' WHERE id = 1")
    assert saidas(pid, "agenda")[-1]["texto"].split("\n")[0] == "Oi, Otávio. Ficou para quarta, 07/10 às 16h30, começa às 16h30."


def test_conflitos_da_semana_nao_repetem_horario_enquanto_ha_outros(api):
    """Six sessions on the holiday of 12/10: each gets its own two times while the week has free ones (it used to run out
    of candidates after four and offer the same Saturday to two patients)."""
    from app import agenda
    pids = [paciente(api, f"Feriado {i}", telefone=f"1199999000{i}") for i in range(6)]
    with consultorio(), db.tx() as c:
        for i, pid in enumerate(pids):
            c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, ?, 50, 'agendada')", (pid, f"2026-10-12T{9 + i:02d}:00"))
    agenda._cache.clear()
    sug = [s for s in api.get("/api/agenda/sugestoes").json()["sugestoes"] if s["tipo"] == "conflito" and s["paciente"]["id"] in pids]
    assert len(sug) == 6
    oferecidos = [x["inicio"] for s in sug for x in s["acoes"] if x["tipo"] == "remarcar"]
    assert len(oferecidos) == 12 and len(set(oferecidos)) == 12
    assert all("2026-10-12" < o < "2026-10-19" for o in oferecidos)  # the same week
