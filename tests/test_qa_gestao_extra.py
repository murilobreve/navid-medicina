"""QA of the automations, the admin area and the import: the receipt that says it was sent only when it was (and goes
by the server's e-mail when there is one), dates kept as dates, the Mensagens box with its filters, the admin's
guards and its trail, the patients' identity kept out of it, and the import's template example. The clock is Monday,
2026-10-05, 13:00 (tests/conftest.py)."""
import base64
import json

import pytest
from fastapi.testclient import TestClient

from app import admin, central, db, envio, logic, main, whatsapp

SLUG: dict[str, str] = {}
ADMIN = central.ADMIN_EMAIL


def consultorio():
    return db.usar(central.caminho(SLUG["c"]))


def sql(q: str, *args):
    with consultorio():
        with db.tx() as c:
            return c.execute(q, args).lastrowid


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Tereza Quintela", "crp": "06/909090", "email": "gestao-extra@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Espaço Tereza"})
        assert r.status_code == 200, r.text
        SLUG["c"] = r.json()["slug"]
        c.patch("/api/automations/cobranca", json={"ligada": False})
        yield c


@pytest.fixture(scope="module")
def adm(api):
    with TestClient(main.app) as c:
        r = c.post("/api/auth/entrar", json={"email": ADMIN, "senha": "admin-de-teste-1"})
        assert r.status_code == 200
        yield c


def paciente(nome: str, email: str = "", telefone: str = "11987650000") -> int:
    return sql("INSERT INTO patients (nome, desde, telefone, email) VALUES (?, '2026-09-01', ?, ?)", nome, telefone, email)


def cobranca(pid: int, valor: float = 150) -> int:
    return sql("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em) VALUES (?, 'Sessão de 01/10', ?, '2026-10-01', '2026-10-01T10:00')", pid, valor)


def ultimo_log() -> str:
    with consultorio():
        return db.value("SELECT texto FROM activity ORDER BY id DESC LIMIT 1")


# ------------------------------------------------------------------ the receipt
def test_comprovante_sem_email_no_servidor_fica_pronto_e_nao_diz_enviado(api, monkeypatch):
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    pid = paciente("Olívia Prates", "olivia@exemplo.com.br")
    cid = cobranca(pid)
    r = api.post(f"/api/charges/{cid}/recibo", json={})
    assert r.status_code == 200 and r.json()["recibo_em"] and r.json()["recibo_enviado_em"] is None
    assert "pronto para enviar" in ultimo_log() and "enviado" not in ultimo_log()
    # every list of charges says it is ready, not sent: the screens show "comprovante pronto para enviar"
    ch = next(c for c in api.get(f"/api/patients/{pid}").json()["cobrancas"] if c["id"] == cid)
    assert ch["recibo_em"] and ch["recibo_enviado_em"] is None
    m = next(x for x in api.get("/api/outbox?canal=E-mail").json() if x["patient_id"] == pid)
    assert m["origem"] == "recibo" and m["enviada_em"] is None and m["email"] == "olivia@exemplo.com.br" and m["email_status"] == ""
    assert "Olívia Prates" in m["texto"] and "R$ 150" in m["texto"] and "CRP 06/909090" in m["texto"]
    with consultorio():
        assert logic.emails_da_fila() == 0
    assert any(x["id"] == m["id"] for x in api.get("/api/outbox?estado=pendentes").json())


def test_comprovante_sai_pelo_email_do_servidor_e_tenta_de_novo(api, monkeypatch):
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    enviados: list[tuple] = []
    falhar = {"agora": False}

    def falso(destino, assunto, texto, html=None, de="Navid", responder=""):
        if falhar["agora"]:
            return False
        enviados.append((destino, assunto, de, responder))
        return True
    monkeypatch.setattr(envio, "email", falso)
    com, sem = paciente("Paulo Brito", "paulo@exemplo.com.br"), paciente("Rita Sem Email")
    cid_com, cid_sem = cobranca(com), cobranca(sem)
    api.post(f"/api/charges/{cid_com}/recibo", json={})
    assert "sai por e-mail" in ultimo_log()
    api.post(f"/api/charges/{cid_sem}/recibo", json={})
    assert "pronto para enviar" in ultimo_log()
    with consultorio():
        assert logic.emails_da_fila() >= 1
    assert ("paulo@exemplo.com.br", "Comprovante de pagamento", "Espaço Tereza", "gestao-extra@exemplo.com.br") in enviados
    caixa = {m["patient_id"]: m for m in api.get("/api/outbox?canal=E-mail").json()}
    assert caixa[com]["enviada_em"] and caixa[com]["email_status"] == "enviado"
    assert caixa[sem]["enviada_em"] is None and caixa[sem]["email_status"] == "sem_email"
    assert any(m["patient_id"] == com for m in api.get("/api/outbox?estado=enviadas").json())
    with consultorio():  # what Financeiro and the portal ask before saying "recibo enviado"
        assert set(logic.recibos_enviados([cid_com, cid_sem])) == {cid_com}
    linhas = {c["id"]: c for c in api.get("/api/cobrancas", params={"filtro": "todas"}).json()["linhas"]}
    assert linhas[cid_com]["recibo_enviado_em"] and linhas[cid_sem]["recibo_enviado_em"] is None
    assert {c["id"]: c for c in api.get("/api/finance").json()["cobrancas"]}[cid_com]["recibo_enviado_em"]
    assert {c["id"]: c for c in api.get("/api/charges").json()}[cid_sem]["recibo_enviado_em"] is None
    # the address filled in later: it goes by itself in the next minute
    sql("UPDATE patients SET email = 'rita@exemplo.com.br' WHERE id = ?", sem)
    with consultorio():
        logic.emails_da_fila()
    assert {m["patient_id"]: m for m in api.get("/api/outbox?canal=E-mail").json()}[sem]["email_status"] == "enviado"
    # a mail server that refuses: marked, tried again half an hour later, three times at most
    falhar["agora"] = True
    terceiro = paciente("Saulo Falha", "saulo@exemplo.com.br")
    api.post(f"/api/charges/{cobranca(terceiro)}/recibo", json={})
    with consultorio():
        logic.emails_da_fila()
        logic.emails_da_fila()  # too soon: not tried again
    m = {x["patient_id"]: x for x in api.get("/api/outbox?canal=E-mail").json()}[terceiro]
    assert m["email_status"] == "falhou" and json.loads(m["dados"])["email_tentativas"] == 1
    falhar["agora"] = False
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:40")
    with consultorio():
        logic.emails_da_fila()
    assert {x["patient_id"]: x for x in api.get("/api/outbox?canal=E-mail").json()}[terceiro]["email_status"] == "enviado"


def test_regras_dizem_como_a_mensagem_sai(api, monkeypatch):
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    regras = {r["chave"]: r for r in api.get("/api/automations").json()}
    assert regras["lembrete"]["descricao"].startswith("Fica pronto") and "para você enviar" in regras["lembrete"]["descricao"]
    assert regras["recibo"]["descricao"].startswith("Fica pronto")
    assert [m["chave"] for m in regras["lembrete"]["mensagens"]] == ["lembrete24", "lembrete1h"]
    assert regras["recibo"]["mensagens"][0]["previa"].startswith("Recebi de Marina Souza a quantia de")
    assert "Marina" in regras["espera"]["mensagens"][0]["previa"] and regras["escala"]["mensagens"] == []
    assert regras["recibo"]["envios_30d"] >= 1 and 0 <= regras["recibo"]["enviadas_30d"] <= regras["recibo"]["envios_30d"]
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    monkeypatch.setattr(whatsapp, "ligado", lambda: True)
    regras = {r["chave"]: r for r in api.get("/api/automations").json()}
    assert regras["recibo"]["descricao"].startswith("Sai por e-mail")
    assert regras["lembrete"]["descricao"].startswith("Sai sozinho pelo WhatsApp do Navid")
    # the PATCH answers the whole list, so the screen updates from it
    r = api.patch("/api/automations/espera", json={"ligada": False}).json()
    assert next(x for x in r if x["chave"] == "espera")["ligada"] is False
    api.patch("/api/automations/espera", json={"ligada": True})


# ------------------------------------------------------------------ dates that stay in the text
def test_textos_guardados_dizem_a_data_e_nao_amanha(api):
    pid = paciente("Ulisses Nery")
    aid = sql("INSERT INTO appointments (patient_id, inicio, status) VALUES (?, '2026-10-06T10:00', 'agendada')", pid)
    with consultorio():
        logic.run_automations()
        msg = db.row("SELECT texto FROM outbox WHERE json_extract(dados, '$.aid') = ? AND origem = 'lembrete'", aid)
        log = db.value("SELECT texto FROM activity WHERE texto LIKE '%lembrete de Ulisses%' ORDER BY id DESC LIMIT 1")
    assert "terça, 06/10 às 10h" in msg["texto"] and "amanhã" not in msg["texto"]
    assert msg["texto"].startswith("Oi, Ulisses. Passando para lembrar da nossa sessão") and "Responda 1" not in msg["texto"]
    assert "terça, 06/10 às 10h" in log and "amanhã" not in log
    # the waiting list's offer: a fixed date, and the phone to send it from Mensagens
    sql("INSERT INTO waitlist (nome, telefone, criado_em) VALUES ('Vera Lima', '11955554444', '2026-09-01T10:00')")
    cam = sql("INSERT INTO appointments (patient_id, inicio, status) VALUES (?, '2026-10-05T16:00', 'agendada')", pid)
    with consultorio():
        with db.tx() as c:
            logic.depois_do_cancelamento(c, {"inicio": "2026-10-05T16:00", "id": cam})
    oferta = next(m for m in api.get("/api/outbox?busca=vera").json() if m["origem"] == "espera")
    assert "segunda, 05/10 às 16h" in oferta["texto"] and "hoje" not in oferta["texto"] and oferta["telefone"] == "11955554444"
    assert "Preparou a mensagem que oferece o horário de segunda, 05/10 às 16h" in ultimo_log()


# ------------------------------------------------------------------ the Mensagens box
def test_caixa_de_mensagens_filtra_e_pagina(api):
    pid = paciente("Wagner Ávila")
    for i in range(5):
        sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando) VALUES (?, 'WhatsApp', 'Teste', ?, 'followup', ?)",
            pid, f"mensagem {i}", f"2026-10-0{i + 1}T09:00")
    todas = api.get("/api/outbox?busca=wagner avila").json()  # without the accent too
    assert len(todas) == 5 and all(m["nome"] == "Wagner Ávila" and m["telefone"] for m in todas)
    p1 = api.get("/api/outbox?busca=wagner&limit=2").json()
    p2 = api.get(f"/api/outbox?busca=wagner&limit=2&antes={p1[-1]['quando']}|{p1[-1]['id']}").json()
    assert [m["texto"] for m in p1 + p2] == ["mensagem 4", "mensagem 3", "mensagem 2", "mensagem 1"]
    api.post(f"/api/outbox/{todas[0]['id']}/enviada", json={})
    assert [m["texto"] for m in api.get("/api/outbox?busca=wagner&estado=enviadas").json()] == ["mensagem 4"]
    assert len(api.get("/api/outbox?busca=wagner&estado=pendentes").json()) == 4
    assert api.get("/api/outbox?busca=wagner&canal=E-mail").json() == []
    assert api.get("/api/outbox?busca=ninguem-com-esse-nome").json() == []


# ------------------------------------------------------------------ the admin area
def test_estender_o_gratis_nao_aceita_zero_nem_vazio(adm, api):
    slug = SLUG["c"]
    antes = central.assinatura(slug)["gratis_ate"]
    for dias in (0, "", None, "abc", 366, True):
        assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "estender_gratis", "dias": dias}).status_code == 422
    assert central.assinatura(slug)["gratis_ate"] == antes
    r = adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "estender_gratis", "dias": 7})
    assert r.status_code == 200 and r.json()["plano"]["gratis_ate"] > antes
    log = adm.get(f"/api/admin/log?slug={slug}").json()
    assert log[0]["acao"] == "Estendeu o grátis em 7 dias" and log[0]["admin"] == ADMIN and log[0]["antes"] and log[0]["depois"]


def test_fase_de_testes_mostra_o_que_esta_gravado(adm, api, monkeypatch):
    slug = SLUG["c"]
    monkeypatch.delenv("NAVID_COBRANCA", raising=False)
    plano = next(c for c in adm.get("/api/admin/consultorios").json() if c["slug"] == slug)["plano"]
    assert plano["cobranca"] is False and plano["isento"] is True and plano["isento_gravado"] is False
    assert adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "marcar_pago", "meses": 1}).status_code == 409
    r = adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "isentar"}).json()["plano"]
    assert r["isento_gravado"] is True
    assert adm.get("/api/admin/resumo").json()["plano"]["cobranca"] is False
    adm.post(f"/api/admin/consultorios/{slug}/plano", json={"acao": "tirar_isencao"})
    acoes = [x["acao"] for x in adm.get(f"/api/admin/log?slug={slug}").json()]
    assert acoes[:2] == ["Tirou a isenção do plano", "Isentou do plano"]


def test_recusar_pede_o_motivo_e_fica_na_trilha(adm, api):
    slug = SLUG["c"]
    pid = central.informar_pagamento(slug, 1, "Pix")
    assert adm.post(f"/api/admin/pagamentos/{pid}", json={"confirmar": False}).status_code == 422
    assert adm.post(f"/api/admin/pagamentos/{pid}", json={"confirmar": False, "observacao": "Não caiu no extrato."}).status_code == 200
    x = adm.get("/api/admin/log").json()[0]
    assert x["acao"].startswith("Recusou o pagamento") and x["depois"] == "Não caiu no extrato." and x["slug"] == slug


def test_dominio_ligado_espera_dns_e_certificado(adm, api, monkeypatch):
    slug = SLUG["c"]
    respostas = {"https://tereza-ligada.com.br/api/health": (0, None)}
    monkeypatch.setattr(admin, "_http", lambda url: respostas.get(url, (0, None)))
    admin._estado_dom.clear()
    assert adm.post(f"/api/admin/consultorios/{slug}/dominios", json={"host": "tereza-ligada.com.br"}).status_code == 200
    assert adm.get("/api/admin/dominios/estado?hosts=tereza-ligada.com.br,nao-ligado.com.br").json() == {"tereza-ligada.com.br": "aguardando"}
    respostas["https://tereza-ligada.com.br/api/health"] = (200, {"ok": True, "agora": "2026-10-05T13:00"})
    admin._estado_dom.clear()
    assert adm.get("/api/admin/dominios/estado?hosts=tereza-ligada.com.br").json() == {"tereza-ligada.com.br": "no_ar"}
    adm.delete(f"/api/admin/consultorios/{slug}/dominios/tereza-ligada.com.br")
    acoes = [(x["acao"], x["alvo"]) for x in adm.get(f"/api/admin/log?slug={slug}").json()[:2]]
    assert acoes == [("Desligou um domínio da clínica", "tereza-ligada.com.br"), ("Ligou um domínio à clínica", "tereza-ligada.com.br")]


def test_admin_nao_ve_quem_e_paciente_sem_buscar_o_email(adm, api):
    slug = SLUG["c"]
    central.conta("paciente.sigilosa@exemplo.com.br", slug, "pac")
    central.registrar_acesso("paciente.sigilosa@exemplo.com.br", slug, "pac", True, "200.100.50.0", "Mozilla/5.0 (iPhone)")
    contas = adm.get(f"/api/admin/contas?busca={slug}").json()
    pac = next(c for c in contas if c["papel"] == "pac")
    assert pac["email"] == "p***@exemplo.com.br" and pac["mascarado"] is True
    assert "paciente.sigilosa" not in json.dumps(adm.get(f"/api/admin/acessos?slug={slug}").json())
    assert "200.100.50.0" not in json.dumps(adm.get(f"/api/admin/acessos?slug={slug}").json())
    # the exact address, to help that person: shown, and the look recorded
    exato = adm.get("/api/admin/contas?busca=paciente.sigilosa@exemplo.com.br").json()
    assert exato[0]["email"] == "paciente.sigilosa@exemplo.com.br" and exato[0]["mascarado"] is False
    a = adm.get("/api/admin/acessos?email=paciente.sigilosa@exemplo.com.br").json()
    assert a[0]["ip"] == "200.100.50.0"
    alvos = [(x["acao"], x["alvo"]) for x in adm.get("/api/admin/log").json()[:2]]
    assert ("Consultou os acessos de um paciente", "p***@exemplo.com.br") in alvos
    assert ("Consultou a conta de um paciente", "p***@exemplo.com.br") in alvos
    assert "paciente.sigilosa" not in json.dumps(adm.get("/api/admin/log").json())
    # an address almost typed in full neither confirms the patient nor lists the logins (and leaves no trail to read)
    n = len(adm.get("/api/admin/log").json())
    quase = "paciente.sigilosa@exemplo.com.b"
    assert not [c for c in adm.get(f"/api/admin/contas?busca={quase}").json() if c["papel"] == "pac"]
    assert adm.get(f"/api/admin/acessos?email={quase}").json() == []
    assert len(adm.get("/api/admin/log").json()) == n


def test_acessos_dizem_por_que_nao_entrou(adm, api):
    central.registrar_acesso("gestao-extra@exemplo.com.br", SLUG["c"], "psi", False, motivo="codigo")
    central.registrar_acesso("gestao-extra@exemplo.com.br", "", "", False, motivo="bloqueado")
    central.registrar_acesso("ninguem@exemplo.com.br", "", "", False, motivo="inventado")
    a = adm.get("/api/admin/acessos?email=gestao-extra@exemplo.com.br&falhas=1").json()
    assert [x["motivo"] for x in a[:2]] == ["bloqueado", "codigo"]
    assert a[0]["papel"] == "psi"  # a wrong try by an e-mail that has an account says whose
    assert adm.get("/api/admin/acessos?email=ninguem@exemplo.com.br").json()[0]["motivo"] == ""
    r = adm.get("/api/admin/resumo").json()
    assert "gestao-extra@exemplo.com.br" in r["codigo_errado_24h"] and r["acessos"][0]["codigo_errado"] >= 1 and r["acessos"][0]["bloqueados"] >= 1
    grupos = {s["chave"]: s for s in r["servicos"]}
    assert grupos["backup"]["grupo"] == "seguranca" and grupos["backup"]["risco"] and grupos["sms"]["grupo"] == "integracao"


def test_dar_e_tirar_admin_ficam_na_trilha(adm, api):
    assert adm.post("/api/admin/admins", json={"email": "gestao-extra@exemplo.com.br"}).status_code == 200
    assert adm.delete("/api/admin/admins/gestao-extra@exemplo.com.br").status_code == 200
    acoes = [(x["acao"], x["alvo"]) for x in adm.get("/api/admin/log").json()[:2]]
    assert acoes == [("Tirou o admin", "gestao-extra@exemplo.com.br"), ("Deu admin", "gestao-extra@exemplo.com.br")]


# ------------------------------------------------------------------ the import
def _arquivo(api, nome: str, texto: str, status: int = 200):
    mid = api.post("/api/migracoes", json={"usar_ia": False}).json()["id"]
    r = api.post(f"/api/migracoes/{mid}/arquivos", json={"nome": nome, "dados": base64.b64encode(texto.encode("utf-8")).decode()})
    assert r.status_code == status, r.text
    return mid, r


def test_linha_de_exemplo_do_modelo_fica_de_fora(api):
    modelo = api.get("/api/migracoes/modelos/pacientes.csv").content.decode("utf-8-sig")
    mid, r = _arquivo(api, "Modelo de pacientes.csv", modelo, 422)
    assert "só com a linha de exemplo" in r.json()["detail"]
    mid, r = _arquivo(api, "pacientes.csv", modelo + "Joana Real Teixeira;(11) 97777-6666;joana@exemplo.com.br;;01/01/1991;R$ 200,00;Semanal;Ativo;;\r\n")
    a = r.json()["arquivos"][0]
    assert a["avisos"][0] == "A linha de exemplo do modelo ficou de fora." and sum(t["linhas"] for t in a["tabelas"]) == 1
    api.delete(f"/api/migracoes/{mid}")


def test_arquivo_com_nome_de_planilha_e_texto_dentro(api):
    mid, r = _arquivo(api, "quebrado.xlsx", "isto não é uma planilha mas um parágrafo comprido de texto que alguém salvou com o nome errado "
                                            "e que não tem colunas nem separadores de nenhum tipo para o leitor entender\n" * 3, 422)
    assert "não parece uma planilha" in r.json()["detail"]
    api.delete(f"/api/migracoes/{mid}")
