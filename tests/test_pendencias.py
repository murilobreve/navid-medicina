"""The day's checklist (app/pendencias.py): what the agenda, the patients and the money ask today, the psychologist's
own items, marking done and putting off by day, and the order and the limit of the list. The clock is Monday,
2026-10-05, 13:00 (tests/conftest.py)."""
from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient

from app import agenda, central, db, main, pendencias, tributos

from . import exemplo

SLUG: dict[str, str] = {}
HOJE = "2026-10-05"
AMANHA = "2026-10-06"


def consultorio(k: str = "p"):
    return db.usar(central.caminho(SLUG[k]))


def limpar() -> None:
    """The consultório back to nothing: no patients, money, events, requests, own items or marks."""
    with consultorio():
        with db.tx() as c:
            for t in ("pendencias_marcas", "outbox", "afazeres", "notes", "registros", "scales", "tasks", "charges", "appointments", "eventos", "waitlist",
                      "alerts", "despesas", "custos", "lancamentos", "convenios", "patients"):
                c.execute(f"DELETE FROM {t}")
            c.execute("DELETE FROM meta WHERE chave LIKE 'agenda:%'")
            c.execute("UPDATE profile SET contrato_em = NULL, contrato_texto = '', confirmar_quando = NULL WHERE id = 1")
    agenda._cache.clear()


def paciente(api, nome: str, telefone: str = "11987654321", **campos) -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": telefone, "demanda": "Ansiedade"})
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    campos = {"contrato_aceito_em": "2026-09-01T10:00", "cpf": "52998224725", **campos}
    with consultorio():
        with db.tx() as c:
            c.execute(f"UPDATE patients SET {', '.join(k + ' = ?' for k in campos)} WHERE id = ?", (*campos.values(), pid))
    return pid


def sessao(pid: int, inicio: str, status: str = "agendada", primeira: int = 0, valor: float = 160, pago: str | None = None,
           vencimento: str | None = None, convenio_id: int | None = None, enviado_em: str | None = None) -> tuple[int, int]:
    """A session and its charge, straight into the file: (appointment id, charge id)."""
    with consultorio():
        with db.tx() as c:
            aid = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status, primeira) VALUES (?, ?, 50, ?, ?)",
                            (pid, inicio, status, primeira)).lastrowid
            cid = c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, pago_em, convenio_id, enviado_em) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            (pid, aid, f"Sessão de {inicio[8:10]}/{inicio[5:7]}", valor, vencimento or inicio[:10], pago, convenio_id, enviado_em)).lastrowid
    return aid, cid


def sql(q: str, *args):
    with consultorio():
        with db.tx() as c:
            return c.execute(q, args).lastrowid


def lista(api, dia: str | None = None, todos: bool = True) -> tuple[dict, dict[str, dict]]:
    r = api.get("/api/pendencias" + (f"?dia={dia}" if dia else "?") + ("&todos=1" if todos else ""))
    assert r.status_code == 200, r.text
    d = r.json()
    return d, {i["chave"]: i for g in d["grupos"] for i in g["itens"]}


def marcar(api, chave: str, dia: str = HOJE, feita: bool = True):
    r = api.post("/api/pendencias/marcar", json={"chave": chave, "dia": dia, "feita": feita})
    assert r.status_code == 200, r.text


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        assert c.get("/api/pendencias").status_code == 401   # nothing without an account
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/777888", "email": "pendencias@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["p"] = r.json()["slug"]
        c.put("/api/profile", json={"mostrar_horarios": True, "aceitando": True, "telefone": "11987654321", "chave_pix": "helena@exemplo.com.br"})
        c.patch("/api/automations/cobranca", json={"ligada": False})  # the automatic charge would mark the overdue ones as charged
        limpar()
        yield c


# ------------------------------------------------------------------ the agenda
def test_sessoes_eventos_pedidos_e_sugestoes_da_agenda(api):
    limpar()
    ana = paciente(api, "Ana Souza")
    sessao(ana, "2026-09-28T15:00", "realizada", pago="2026-09-28T16:00")
    a1, _ = sessao(ana, "2026-10-05T15:00")                                  # two hours from now, not confirmed
    bia = paciente(api, "Bia Lima")
    a2, _ = sessao(bia, "2026-10-05T18:00", "confirmada", primeira=1)        # the first consultation
    caio = paciente(api, "Caio Reis")
    sessao(caio, "2026-09-28T10:00", "realizada", pago="2026-09-28T11:00")
    a3, _ = sessao(caio, "2026-10-05T10:00", "agendada")                    # the time passed and nothing was recorded
    a4, _ = sessao(bia, "2026-10-06T09:00", "agendada")                     # tomorrow, not confirmed
    d, it = lista(api)
    assert [g["chave"] for g in d["grupos"]] == ["agenda", "pacientes", "financeiro", "meus"]
    x = it[f"sessao:{a1}"]
    assert x["grupo"] == "agenda" and x["titulo"] == "Confirmar a sessão de Ana Souza" and x["hora"] == "15:00"
    assert x["prioridade"] == "alta" and x["auto"] is True and x["feita"] is False and x["patient_id"] == ana
    assert x["texto"] == "Sessão hoje às 15h. Ainda sem confirmação."
    # the message goes from the psychologist's own WhatsApp; "Já confirmou" marks it
    assert x["acao"]["tipo"] == "whatsapp" and x["acao"]["rotulo"] == "Enviar confirmação" and x["acao"]["url"] == f"/appointments/{a1}/lembrete"
    assert x["acao"]["texto"].startswith("Oi, Ana. Passando para lembrar da nossa sessão") and "hoje às 15h." in x["acao"]["texto"]
    assert x["acao2"] == {"rotulo": "Já confirmou", "tipo": "post", "url": f"/appointments/{a1}", "corpo": {"status": "confirmada"},
                          "metodo": "PATCH", "ok": "Sessão confirmada."}
    assert x["link"] == f"/agenda?semana=2026-10-05&sessao={a1}"
    assert it[f"sessao:{a2}"]["titulo"] == "Primeira sessão de Bia Lima" and it[f"sessao:{a2}"]["acao"]["url"] == f"/pacientes/{bia}?aba=cadastro"
    assert it[f"sessao:{a3}"]["titulo"] == "Registrar a sessão de Caio Reis" and "faltou" in it[f"sessao:{a3}"]["texto"]
    # tomorrow at 9h: a morning session, confirmed the day before by default; with "no dia", only on tomorrow's list
    assert it[f"sessao:{a4}"]["texto"] == "Sessão amanhã às 9h. Ainda sem confirmação." and it[f"sessao:{a4}"]["hora"] is None
    assert d["confirmar"]["quando"] == "manha" and d["confirmar"]["escolhido"] is False
    assert api.put("/api/profile", json={"confirmar_quando": "dia"}).status_code == 200
    d, it = lista(api)
    assert f"sessao:{a4}" not in it and d["confirmar"] == {**d["confirmar"], "quando": "dia", "escolhido": True}
    assert api.put("/api/profile", json={"confirmar_quando": "toda hora"}).status_code == 422
    # sent: the line waits for the answer
    assert api.post(f"/api/appointments/{a1}/lembrete", json={}).status_code == 200
    assert lista(api)[1][f"sessao:{a1}"]["texto"] == "Sessão hoje às 15h. Mensagem enviada, falta a resposta."
    _, am = lista(api, AMANHA)
    assert am[f"sessao:{a4}"]["texto"] == "Sessão amanhã às 9h. Ainda sem confirmação." and am[f"sessao:{a4}"]["prioridade"] == "media"
    # confirming it, as the agenda does, solves it
    assert api.patch(f"/api/appointments/{a1}", json={"status": "confirmada"}).status_code == 200
    assert f"sessao:{a1}" not in lista(api)[1]

    # the psychologist's events of the day, the repeating ones expanded; one already over is done by itself
    e1 = api.post("/api/eventos", json={"titulo": "Almoço com a Marta", "tipo": "pessoal", "inicio": f"{HOJE}T12:00", "fim": f"{HOJE}T12:45"}).json()["id"]
    e2 = api.post("/api/eventos", json={"titulo": "Ligar para o contador", "tipo": "lembrete", "inicio": f"{HOJE}T16:30"}).json()["id"]
    e3 = api.post("/api/eventos", json={"titulo": "Pilates", "tipo": "pessoal", "inicio": "2026-09-21T19:00", "fim": "2026-09-21T20:00",
                                        "repete": "semanal", "local": "Academia"}).json()["id"]
    _, it = lista(api)
    assert it[f"evento:{e1}:{HOJE}"]["feita"] is True and it[f"evento:{e1}:{HOJE}"]["sozinha"] is True
    assert it[f"evento:{e2}:{HOJE}"]["feita"] is False and it[f"evento:{e2}:{HOJE}"]["prioridade"] == "media" and it[f"evento:{e2}:{HOJE}"]["hora"] == "16:30"
    assert it[f"evento:{e3}:{HOJE}"]["texto"] == "Das 19h às 20h, Academia." and it[f"evento:{e3}:{HOJE}"]["feita"] is False
    assert f"evento:{e3}:2026-10-12" in lista(api, "2026-10-12")[1]
    assert not any(k.startswith("evento:") for k in lista(api, AMANHA)[1])

    # a request from the site holds its time: high priority, opens in Agenda, Pedidos do site
    livres = api.get(f"/api/c/{SLUG['p']}/livres?tipo=novo&frequencia=semanal").json()
    horario = (livres.get("sugeridos") or livres["livres"])[0]
    r = api.post(f"/api/c/{SLUG['p']}/interesse", json={"nome": "Paula Andrade", "telefone": "11987654321", "aceite": True, "horario": horario,
                                                         "tipo": "novo", "frequencia": "semanal"})
    assert r.status_code == 200, r.text
    with consultorio():
        wid = db.value("SELECT MAX(id) FROM waitlist")
    x = lista(api)[1][f"pedido:{wid}"]
    assert x["titulo"] == "Responder o pedido de Paula Andrade" and x["prioridade"] == "alta" and x["link"] == f"/agenda?aba=pedidos&p={wid}"
    assert "guardado até" in x["texto"] and x["acao"]["tipo"] == "link"
    assert api.post(f"/api/agenda/pedidos/{wid}/recusar", json={}).status_code == 200
    assert f"pedido:{wid}" not in lista(api)[1]

    # the agenda's high-impact suggestions: a session on a holiday, someone without a next session
    c1, _ = sessao(ana, "2026-10-12T09:00")
    agenda._cache.clear()
    _, it = lista(api)
    assert it[f"sugestao:conflito:{c1}:feriado"]["titulo"] == "A sessão de Ana cai no feriado"
    assert it[f"sugestao:conflito:{c1}:feriado"]["link"] == f"/agenda?aba=sugestoes&s=conflito:{c1}:feriado"
    assert it[f"sugestao:semproxima:{caio}"]["titulo"] == "Caio está sem próxima sessão"
    # two of a kind become one line
    sessao(bia, "2026-10-12T10:00")
    agenda._cache.clear()
    _, it = lista(api)
    assert it["sugestao:conflito"]["titulo"] == "2 sessões precisam de outro horário" and it["sugestao:conflito"]["texto"].startswith("Ana e Bia.")
    assert not any(k.startswith("sugestao:conflito:") for k in it)


def test_sessao_sem_registro_continua_na_lista_depois_da_meia_noite(api, monkeypatch):
    """A session whose time passed with nothing recorded asks for it every day, for two weeks, not only on its own day."""
    limpar()
    ana = paciente(api, "Ana Souza")
    sab, _ = sessao(ana, "2026-10-03T19:00", "confirmada")
    dom, _ = sessao(ana, "2026-10-04T10:00")
    sessao(ana, "2026-10-02T10:00", "realizada")                            # recorded
    sessao(ana, "2026-10-02T11:00", "cancelada")
    antiga, _ = sessao(ana, "2026-09-20T10:00", "confirmada")               # past the two weeks
    aberta, _ = sessao(ana, "2026-10-01T10:00", "confirmada")               # the room was opened
    sql("UPDATE appointments SET iniciada_em = '2026-10-01T10:01' WHERE id = ?", aberta)
    _, it = lista(api)
    x = it[f"sessao:{sab}"]
    assert x["titulo"] == "Registrar a sessão de Ana Souza (sábado, 03/10)" and x["texto"] == "Era sábado, 03/10, às 19h. Diga se aconteceu ou se Ana faltou."
    assert x["prioridade"] == "alta" and x["hora"] is None and x["grupo"] == "agenda" and x["patient_id"] == ana
    assert x["link"] == f"/agenda?semana=2026-09-28&sessao={sab}" and x["acao"] == {"rotulo": "Abrir na agenda", "tipo": "link", "url": x["link"]}
    assert it[f"sessao:{dom}"]["titulo"] == "Registrar a sessão de Ana Souza (ontem)" and it[f"sessao:{dom}"]["texto"].startswith("Era ontem às 10h.")
    assert not {f"sessao:{antiga}", f"sessao:{aberta}"} & set(it)
    assert f"sessao:{sab}" not in lista(api, AMANHA)[1]                       # a day ahead plans that day only
    # marked done or missed, as the agenda does, it is gone
    assert api.patch(f"/api/appointments/{dom}", json={"status": "faltou"}).status_code == 200
    assert f"sessao:{dom}" not in lista(api)[1]

    # tonight's session, not recorded: at 23:58 it asks today, and after midnight it is still there, as yesterday's
    hoje, _ = sessao(ana, f"{HOJE}T19:00", "confirmada")
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T23:58")
    assert lista(api)[1][f"sessao:{hoje}"]["titulo"] == "Registrar a sessão de Ana Souza"
    monkeypatch.setenv("DIVA_NOW", f"{AMANHA}T00:01")
    assert lista(api)[1][f"sessao:{hoje}"]["titulo"] == "Registrar a sessão de Ana Souza (ontem)"

    # many of them: the five most recent one by one, the others in one line
    bia = paciente(api, "Bia Lima")
    for dia in range(22, 31):
        sessao(bia, f"2026-09-{dia}T15:00", "agendada")
    d, it = lista(api)
    linhas = [k for k in it if k.startswith("sessao:")]
    assert len(linhas) == pendencias.MAX_SEM_REGISTRO and f"sessao:{hoje}" in linhas
    resto = it["sem_registro:outras"]
    assert resto["titulo"] == "Mais 6 sessões sem registro" and resto["texto"] == "Bia. A mais antiga foi em 22/09." and resto["prioridade"] == "alta"
    assert resto["link"] == "/agenda?semana=2026-09-21"


# ------------------------------------------------------------------ the patients
def test_itens_dos_pacientes(api, monkeypatch):
    limpar()
    ana = paciente(api, "Ana Souza")
    velha, _ = sessao(ana, "2026-10-01T10:00", "realizada", pago="2026-10-01T11:00")
    nova, _ = sessao(ana, "2026-10-05T10:00", "realizada", pago="2026-10-05T11:00")
    _, it = lista(api)
    assert it[f"evolucao:{velha}"]["prioridade"] == "alta" and it[f"evolucao:{velha}"]["texto"] == "Sessão de quinta, 01/10."
    assert it[f"evolucao:{nova}"]["prioridade"] == "media" and it[f"evolucao:{nova}"]["texto"] == "Sessão de hoje às 10h."
    assert it[f"evolucao:{nova}"]["titulo"] == "Escrever a evolução de Ana Souza" and it[f"evolucao:{nova}"]["link"] == f"/pacientes/{ana}?aba=prontuario"
    # a draft is not an evolution yet; the finished one solves it
    api.post(f"/api/patients/{ana}/notes", json={"appointment_id": nova, "texto": "Começando", "rascunho": True})
    assert "rascunho" in lista(api)[1][f"evolucao:{nova}"]["texto"]
    api.post(f"/api/patients/{ana}/notes", json={"appointment_id": velha, "texto": "Sessão sobre o trabalho."})
    assert f"evolucao:{velha}" not in lista(api)[1]

    # records not read yet, one line per patient; reading them solves it
    sql("INSERT INTO registros (patient_id, tipo, campos, criado_em) VALUES (?, 'rpd', '{}', '2026-10-04T20:00')", ana)
    x = lista(api)[1][f"registros:{ana}"]
    assert x["titulo"] == "Ler o registro de Ana Souza" and x["texto"] == "Registro de pensamentos. Chegou ontem." and x["prioridade"] == "baixa"
    api.post(f"/api/patients/{ana}/registros/lidos", json={})
    assert f"registros:{ana}" not in lista(api)[1]

    # a task past its deadline
    tid = api.post("/api/tasks", json={"patient_id": ana, "titulo": "Diário de sono", "prazo": HOJE}).json()["id"]
    assert f"tarefas:{ana}" not in lista(api)[1]                             # due today is not late
    sql("UPDATE tasks SET prazo = '2026-10-03' WHERE id = ?", tid)
    x = lista(api)[1][f"tarefas:{ana}"]
    assert x["titulo"] == "Tarefa atrasada de Ana Souza" and x["texto"] == "“Diário de sono”, prazo 03/10." and x["link"] == f"/pacientes/{ana}?aba=tarefas"
    api.patch(f"/api/tasks/{tid}", json={"feita": True})
    assert f"tarefas:{ana}" not in lista(api)[1]

    # a questionnaire answered: looked at once, it stays done; a new answer is a new line
    sql("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', 15, '[]', '2026-09-20')", ana)
    sid = sql("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'GAD-7', 12, '[]', ?)", ana, HOJE)
    x = lista(api)[1][f"escala:{sid}"]
    assert x["titulo"] == "Ana Souza respondeu o GAD-7" and x["texto"] == "Hoje. 12 pontos, moderada (antes, 15)." and x["link"] == f"/pacientes/{ana}?aba=medidas"
    marcar(api, f"escala:{sid}")
    assert lista(api)[1][f"escala:{sid}"]["feita"] is True
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T09:00")
    assert f"escala:{sid}" not in lista(api)[1]
    sid2 = sql("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, 'PHQ-9', 8, '[]', ?)", ana, AMANHA)
    x = lista(api)[1][f"escala:{sid2}"]
    assert x["titulo"] == "Ana Souza respondeu o PHQ-9 e o GAD-7" and x["feita"] is False
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")

    # a birthday: congratulations from the psychologist's own WhatsApp (only on the day)
    bia = paciente(api, "Bia Lima", nascimento="1990-10-05")
    x = lista(api)[1][f"aniversario:{bia}:2026"]
    assert x["titulo"] == "Aniversário de Bia Lima" and x["texto"] == "Faz 36 anos hoje."
    assert x["acao"]["tipo"] == "whatsapp" and x["acao"]["telefone"] == "11987654321" and "feliz aniversário" in x["acao"]["texto"]
    assert not any(k.startswith("aniversario:") for k in lista(api, AMANHA)[1])
    sql("UPDATE patients SET nascimento = '1992-10-06' WHERE id = ?", bia)
    x = lista(api, AMANHA)[1][f"aniversario:{bia}:2026"]
    assert x["texto"] == "Faz 34 anos amanhã." and x["acao"] is None
    sql("UPDATE patients SET nascimento = '2000-02-29' WHERE id = ?", bia)
    with consultorio():
        assert [i["chave"] for i in pendencias._aniversarios(date(2027, 2, 28), datetime(2027, 2, 28, 9))] == [f"aniversario:{bia}:2027"]

    # the contract: whoever has a session today or tomorrow and has not accepted it
    dora = paciente(api, "Dora Melo", contrato_aceito_em=None)
    sessao(dora, "2026-10-06T10:00")
    x = lista(api)[1][f"contrato:{dora}"]
    assert x["titulo"] == "Contrato de Dora Melo sem aceite" and x["prioridade"] == "media" and "ainda não tem acesso ao app" in x["texto"]
    assert lista(api, AMANHA)[1][f"contrato:{dora}"]["prioridade"] == "alta"
    sql("UPDATE patients SET contrato_aceito_em = '2026-10-05T12:00' WHERE id = ?", dora)
    assert f"contrato:{dora}" not in lista(api)[1]
    sql("UPDATE profile SET contrato_em = '2026-10-05T12:30', contrato_texto = 'Novo contrato.' WHERE id = 1")
    assert lista(api)[1][f"contrato:{dora}"]["titulo"] == "Contrato novo para Dora Melo aceitar"
    sql("UPDATE profile SET contrato_em = NULL, contrato_texto = '' WHERE id = 1")

    # paid without a CPF: no Receita Saúde receipt
    eli = paciente(api, "Eli Costa", cpf="")
    sessao(eli, "2026-10-02T10:00", "realizada", pago="2026-10-02T11:00")
    x = lista(api)[1][f"cpf:{eli}"]
    assert x["titulo"] == "Falta o CPF de Eli Costa" and x["link"] == f"/pacientes/{eli}?aba=cadastro"
    for n in ("Fábio", "Gil", "Hugo"):
        sessao(paciente(api, n + " Nunes", cpf=""), "2026-10-02T14:00", "realizada", pago="2026-10-02T15:00")
    _, it = lista(api)
    assert it["cpf:varios"]["titulo"] == "Falta o CPF de 4 pacientes" and not any(k.startswith("cpf:") and k != "cpf:varios" for k in it)


# ------------------------------------------------------------------ the money
def test_itens_do_financeiro(api, monkeypatch):
    limpar()
    ana = paciente(api, "Ana Souza")
    _, c1 = sessao(ana, "2026-09-14T10:00", "realizada")
    _, c2 = sessao(ana, "2026-09-21T10:00", "realizada")
    bia = paciente(api, "Bia Lima")
    _, c3 = sessao(bia, "2026-10-02T10:00", "realizada")
    _, it = lista(api)
    x = it[f"cobranca:p{ana}"]
    assert x["titulo"] == "Cobrar Ana Souza: R$ 320, 2 sessões" and x["texto"] == "Em atraso desde 14/09, há 21 dias." and x["prioridade"] == "alta"
    assert x["acao"]["tipo"] == "whatsapp" and x["acao"]["url"] == "/cobrancas/cobrar-tudo" and x["acao"]["corpo"] == {"patient_id": ana}
    assert "R$ 320" in x["acao"]["texto"] and "helena@exemplo.com.br" in x["acao"]["texto"]
    y = it[f"cobranca:p{bia}"]
    assert y["prioridade"] == "media" and y["acao"]["url"] == f"/charges/{c3}/cobrar" and y["acao"]["rotulo"] == "Cobrar via Pix"
    # charged today: done for the day by itself; paid: gone
    assert api.post("/api/cobrancas/cobrar-tudo", json={"patient_id": ana}).status_code == 200
    x = lista(api)[1][f"cobranca:p{ana}"]
    assert x["feita"] is True and x["sozinha"] is True and x["texto"].endswith("Cobrança enviada hoje.")
    # no Pix key and no Asaas: a plain reminder, which the charge accepts (it would refuse a "Pix" with nowhere to pay)
    api.put("/api/profile", json={"chave_pix": ""})
    y = lista(api)[1][f"cobranca:p{bia}"]
    assert y["sem_pix"] is True and y["acao"]["rotulo"] == "Enviar lembrete" and y["acao"]["corpo"] == {"manual": True, "sem_pix": True}
    assert "Me avise como prefere pagar." in y["acao"]["texto"] and "Pix" not in y["acao"]["texto"]
    assert api.post(f"/api/charges/{c3}/cobrar", json=y["acao"]["corpo"]).status_code == 200
    api.put("/api/profile", json={"chave_pix": "helena@exemplo.com.br"})
    assert "sem_pix" not in lista(api)[1][f"cobranca:p{bia}"]
    assert api.post(f"/api/charges/{c3}/pagar", json={}).status_code == 200
    assert f"cobranca:p{bia}" not in lista(api)[1]
    # many patients owing: five lines and one for the others
    for k in range(6):
        sessao(paciente(api, f"Paciente {k}"), "2026-10-01T09:00", "realizada", valor=100 + k)
    _, it = lista(api)
    assert len([k for k in it if k.startswith("cobranca:p")]) == 5 and it["cobranca:outros"]["titulo"] == "Mais 2 pacientes com sessões em atraso"

    # bills: overdue, due today, due tomorrow (from a monthly rule); "Paguei" solves it
    venc = api.post("/api/custos", json={"descricao": "Conta de energia", "categoria": "energia", "tipo": "avulsa", "valor": 214.9,
                                         "data": "2026-10-01", "paga": False}).json()["despesa_id"]
    api.post("/api/custos", json={"descricao": "Aluguel do consultório", "categoria": "aluguel", "tipo": "mensal", "valor": 1800, "dia": 6,
                                  "inicio": "2026-10"})
    with consultorio():
        alug = db.value("SELECT id FROM despesas WHERE descricao = 'Aluguel do consultório' AND mes = '2026-10'")
    sai = api.post("/api/lancamentos", json={"tipo": "saida", "origem": "outro", "descricao": "Curso de supervisão", "valor": 300, "data": HOJE}).json()["ids"][0]
    _, it = lista(api)
    assert it[f"conta:{venc}"]["titulo"] == "Pagar conta de energia" and it[f"conta:{venc}"]["texto"] == "R$ 214,90. Venceu em 01/10."
    assert it[f"conta:{venc}"]["prioridade"] == "alta"
    assert it[f"conta:{venc}"]["acao"] == {"rotulo": "Paguei", "tipo": "post", "url": f"/despesas/{venc}", "corpo": {"paga": True},
                                           "metodo": "PUT", "ok": "Conta marcada como paga."}
    assert it[f"conta:{alug}"]["texto"] == "R$ 1.800. Vence amanhã." and it[f"conta:{alug}"]["prioridade"] == "media"
    assert it[f"saida:{sai}"]["texto"] == "R$ 300. Vence hoje." and it[f"saida:{sai}"]["acao"]["url"] == f"/lancamentos/{sai}/pagar"
    assert api.put(f"/api/despesas/{venc}", json={"paga": True}).status_code == 200
    assert api.post(f"/api/lancamentos/{sai}/pagar", json={}).status_code == 200
    _, it = lista(api)
    assert f"conta:{venc}" not in it and f"saida:{sai}" not in it and f"conta:{alug}" in it
    assert f"conta:{alug}" in lista(api, AMANHA)[1] and f"conta:{venc}" not in lista(api, AMANHA)[1]

    # money expected today: check that it came in
    ent = api.post("/api/lancamentos", json={"tipo": "entrada", "origem": "externo", "categoria": "palestra", "descricao": "Palestra na escola",
                                             "valor": 800, "data": HOJE, "pagador": "Escola Aurora"}).json()["ids"][0]
    x = lista(api)[1][f"entrada:{ent}"]
    assert x["titulo"] == "Conferir se entrou: Palestra na escola" and x["texto"] == "R$ 800 previstos para hoje, de Escola Aurora."
    assert x["acao"]["rotulo"] == "Recebi"
    api.post(f"/api/lancamentos/{ent}/pagar", json={})
    assert f"entrada:{ent}" not in lista(api)[1]

    # the Receita Saúde receipts: this month's in time; September's late
    x = lista(api)[1]["receita"]
    assert x["titulo"] == "Emitir 1 recibo no Receita Saúde" and x["prioridade"] == "media" and x["link"] == tributos.LINK["receita"]
    assert x["texto"] == "Os dados de cada pagamento estão prontos para copiar."
    for cid in (c1, c2):
        assert api.post(f"/api/charges/{cid}/pagar", json={"pago_em": "2026-09-30"}).status_code == 200
    x = lista(api)[1]["receita"]
    assert x["titulo"] == "Emitir 3 recibos no Receita Saúde" and x["prioridade"] == "alta" and "2 são de meses anteriores: o prazo já passou." in x["texto"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-27T09:00")
    sql("UPDATE charges SET receita_em = '2026-10-05T12:00' WHERE id IN (?, ?)", c1, c2)
    x = lista(api)[1]["receita"]
    assert x["prioridade"] == "alta" and x["texto"].endswith("O prazo deste mês termina em 30/10.")
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")
    sql("UPDATE charges SET receita_em = '2026-10-05T12:00'")
    assert "receita" not in lista(api)[1]

    # a health plan's sessions of September not billed: the batch to send; once sent, its payment day comes
    cv = api.post("/api/convenios", json={"nome": "Unimed", "valor_sessao": 120, "prazo_dias": 30}).json()["id"]
    _, ch = sessao(ana, "2026-09-22T09:00", "realizada", valor=120, convenio_id=cv, vencimento="2026-10-22")
    x = lista(api)[1][f"lote:{cv}:2026-09"]
    assert x["titulo"] == "Enviar o lote de setembro para Unimed" and x["texto"].startswith("1 sessão, R$ 120.")
    assert api.post(f"/api/convenios/{cv}/lote", json={"ids": [ch]}).status_code == 200
    assert f"lote:{cv}:2026-09" not in lista(api)[1]
    x = lista(api, "2026-11-04")[1][f"convenio:{cv}:2026-11-04"]
    assert x["titulo"] == "Conferir o pagamento do convênio Unimed" and x["texto"] == "1 sessão, R$ 120 previstos para quarta, 04/11."


def test_mensagem_de_cobranca_pronta_so_a_que_ainda_vale(api):
    """"Pronta: falta enviar" only for a reminder Pendências still offers, about a charge on this line: one dispensed
    (the patient said they paid it, or it was paid) leaves the other overdue charge without a message."""
    limpar()
    bia = paciente(api, "Beatriz Andrade")
    _, a = sessao(bia, "2026-09-28T10:00", "realizada", valor=130)
    _, b = sessao(bia, "2026-10-02T10:00", "realizada", valor=130)
    lembrete = ("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'WhatsApp', 'Pagamento em aberto', "
                "'Oi, Beatriz.', 'cobranca', ?, ?)")
    ma = sql(lembrete, bia, f"{HOJE}T08:00", f'{{"modelo": "navid_pagamento", "charge_id": {a}}}')
    _, it = lista(api)
    assert it[f"cobranca:p{bia}"]["texto"].endswith("A mensagem de cobrança está pronta: falta enviar.") and f"mensagem:{ma}" in it
    sql("UPDATE charges SET informado_em = ? WHERE id = ?", f"{HOJE}T09:00", a)  # "Avisar que paguei"
    _, it = lista(api)
    assert it[f"cobranca:p{bia}"]["texto"] == "Em atraso desde 02/10, há 3 dias." and f"mensagem:{ma}" not in it
    # paid instead of informed: the same
    sql("UPDATE charges SET informado_em = NULL, pago_em = ? WHERE id = ?", f"{HOJE}T09:00", a)
    assert lista(api)[1][f"cobranca:p{bia}"]["texto"] == "Em atraso desde 02/10, há 3 dias."
    # a reminder of its own for the charge still open: ready again
    mb = sql(lembrete, bia, f"{HOJE}T10:00", f'{{"modelo": "navid_pagamento", "charge_id": {b}}}')
    _, it = lista(api)
    assert it[f"cobranca:p{bia}"]["texto"].endswith("falta enviar.") and f"mensagem:{mb}" in it
    # written yesterday and still offered: still ready; older than what Pendências offers, no longer
    sql("UPDATE outbox SET quando = ? WHERE id = ?", "2026-10-04T10:00", mb)
    _, it = lista(api)
    assert it[f"cobranca:p{bia}"]["texto"].endswith("falta enviar.") and f"mensagem:{mb}" in it
    sql("UPDATE outbox SET quando = ? WHERE id = ?", "2026-10-01T10:00", mb)
    _, it = lista(api)
    assert it[f"cobranca:p{bia}"]["texto"] == "Em atraso desde 02/10, há 3 dias." and f"mensagem:{mb}" not in it


def test_impostos_que_vencem_em_cinco_dias(api):
    limpar()
    ana = paciente(api, "Ana Souza")
    for d in ("2026-09-08", "2026-09-15", "2026-09-22", "2026-09-29"):
        sessao(ana, f"{d}T10:00", "realizada", valor=2500, pago=f"{d}T11:00")   # a month that pays the Carnê-Leão
    dia = date(2026, 10, 28)
    with consultorio():
        esperado = {f"{v['tipo']}:{v['competencia'] or v['data']}": v for v in tributos.vencimentos(dia, date(2026, 11, 2))
                    if v["tipo"] not in ("reforma", "receita_saude")}
    assert "darf:2026-09" in esperado
    _, it = lista(api, dia.isoformat())
    for k, v in esperado.items():
        assert it[k]["titulo"] == v["titulo"] and it[k]["link"] == v["link"] and it[k]["grupo"] == "financeiro"
    assert it["darf:2026-09"]["texto"].startswith("Vence sexta, 30/10. Estimativa: R$ ") and it["darf:2026-09"]["prioridade"] == "media"
    assert not any(k.startswith("reforma:") or k.startswith("receita_saude:") for k in it)
    assert "darf:2026-09" not in lista(api)[1]                              # 25 days ahead: not today's
    # already in the fluxo de caixa: the outgoing is the line, not the date
    lid = sql("INSERT INTO lancamentos (tipo, origem, categoria, descricao, valor, data, criado_em) VALUES ('saida', 'imposto', 'carne_leao', "
              "'DARF do Carnê-Leão', 400, '2026-10-30', ?)", f"{HOJE}T13:00")
    _, it = lista(api, dia.isoformat())
    assert "darf:2026-09" not in it and it[f"saida:{lid}"]["titulo"] == "Pagar DARF do Carnê-Leão"


# ------------------------------------------------------------------ done and put off, by day
def test_marcar_e_adiar_valem_pelo_dia(api, monkeypatch):
    limpar()
    ana = paciente(api, "Ana Souza")
    sessao(ana, "2026-10-01T10:00", "realizada")
    chave = f"cobranca:p{ana}"
    d, it = lista(api)
    total = d["total"]
    assert it[chave]["feita"] is False
    marcar(api, chave)
    d, it = lista(api)
    assert it[chave]["feita"] is True and it[chave]["sozinha"] is False and d["total"] == total and d["feitas"] == 1
    assert next(g for g in d["grupos"] if g["chave"] == "financeiro")["feitas"] == 1
    marcar(api, chave, feita=False)
    assert lista(api)[1][chave]["feita"] is False
    marcar(api, chave)
    # the next day the reason is still there: the line comes back to do
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T09:00")
    assert lista(api)[1][chave]["feita"] is False
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")
    assert lista(api)[1][chave]["feita"] is True

    # put off: out of today, in "adiados"; back the next day; "desfazer" brings it back today
    marcar(api, chave, feita=False)
    r = api.post("/api/pendencias/adiar", json={"chave": chave, "dia": HOJE})
    assert r.status_code == 200 and r.json()["para"] == AMANHA
    d, it = lista(api)
    assert chave not in it and {"chave": chave, "titulo": "Cobrar Ana Souza: R$ 160, 1 sessão"} in d["adiados"] and d["total"] == total - 1
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T09:00")
    assert chave in lista(api)[1]
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")
    assert api.post("/api/pendencias/adiar", json={"chave": chave, "dia": HOJE, "desfazer": True}).status_code == 200
    assert chave in lista(api)[1] and lista(api)[0]["adiados"] == []

    # what is wrong is said
    assert api.post("/api/pendencias/marcar", json={"chave": "nada disso", "dia": HOJE}).status_code == 422
    assert api.post("/api/pendencias/marcar", json={"chave": chave, "dia": "2026-10-01"}).status_code == 422
    assert api.post("/api/pendencias/marcar", json={"chave": chave, "dia": "ontem"}).status_code == 422
    assert api.post("/api/pendencias/marcar", json={"chave": "afazer:9999", "dia": HOJE}).status_code == 404
    assert api.get("/api/pendencias?dia=2026-10-04").status_code == 422
    assert api.get("/api/pendencias?dia=2026-12-30").status_code == 422
    assert api.get("/api/pendencias?dia=2026-10-40").status_code == 422


# ------------------------------------------------------------------ the psychologist's own items
def test_itens_proprios_com_dia_sem_dia_atrasados_e_repetidos(api, monkeypatch):
    limpar()
    ana = paciente(api, "Ana Souza")
    criar = lambda **b: api.post("/api/afazeres", json=b)
    sem = criar(titulo="Comprar lenços").json()["id"]
    hoje = criar(titulo="Ligar para a supervisora", dia=HOJE, hora="17:30", patient_id=ana, notas="Falar do caso da Ana.").json()["id"]
    amanha = criar(titulo="Levar o livro", dia=AMANHA).json()["id"]
    velho = criar(titulo="Renovar o CRP", dia=HOJE).json()["id"]
    sql("UPDATE afazeres SET dia = '2026-10-02' WHERE id = ?", velho)
    semana = criar(titulo="Revisar a agenda", repete="semanal").json()["id"]
    d, it = lista(api)
    meus = next(g for g in d["grupos"] if g["chave"] == "meus")
    assert it[f"afazer:{sem}"]["texto"] == "" and it[f"afazer:{sem}"]["auto"] is False and it[f"afazer:{sem}"]["afazer"]["dia"] is None
    x = it[f"afazer:{hoje}"]
    assert x["hora"] == "17:30" and x["paciente"] == "Ana Souza" and x["link"] == f"/pacientes/{ana}" and x["texto"] == "Falar do caso da Ana."
    assert f"afazer:{amanha}" not in it
    assert it[f"afazer:{velho}"]["texto"] == "Desde 02/10." and it[f"afazer:{velho}"]["prioridade"] == "alta"
    assert it[f"afazer:{semana}:{HOJE}"]["texto"] == "Toda semana."
    assert [i["chave"] for i in meus["itens"]][0] == f"afazer:{velho}"              # the late one first
    _, am = lista(api, AMANHA)
    assert f"afazer:{amanha}" in am and f"afazer:{sem}" not in am and f"afazer:{velho}" not in am and not any(k.startswith(f"afazer:{semana}") for k in am)
    assert f"afazer:{semana}:2026-10-12" in lista(api, "2026-10-12")[1]
    # a patient's own item can go in the Pacientes group
    grupo = criar(titulo="Mandar o laudo", grupo="pacientes", patient_id=ana).json()["id"]
    assert lista(api)[1][f"afazer:{grupo}"]["grupo"] == "pacientes"

    # done: a one-off is done for good; a repeating one, that day only
    marcar(api, f"afazer:{velho}")
    x = lista(api)[1][f"afazer:{velho}"]
    assert x["feita"] is True
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T09:00")
    assert f"afazer:{velho}" not in lista(api)[1]
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")
    marcar(api, f"afazer:{semana}:{HOJE}")
    assert lista(api)[1][f"afazer:{semana}:{HOJE}"]["feita"] is True
    assert lista(api, "2026-10-12")[1][f"afazer:{semana}:2026-10-12"]["feita"] is False
    assert api.post("/api/pendencias/marcar", json={"chave": f"afazer:{semana}", "dia": HOJE}).status_code == 422
    marcar(api, f"afazer:{velho}", feita=False)
    assert lista(api)[1][f"afazer:{velho}"]["feita"] is False

    # put off: a one-off with a day moves to the next; one without a day comes back tomorrow; a repeating day joins the next
    assert api.post("/api/pendencias/adiar", json={"chave": f"afazer:{hoje}", "dia": HOJE}).json()["para"] == AMANHA
    assert f"afazer:{hoje}" not in lista(api)[1] and f"afazer:{hoje}" in lista(api, AMANHA)[1]
    with consultorio():
        assert db.value("SELECT dia FROM afazeres WHERE id = ?", hoje) == AMANHA
    api.post("/api/pendencias/adiar", json={"chave": f"afazer:{sem}", "dia": HOJE})
    d, it = lista(api)
    assert f"afazer:{sem}" not in it and any(a["chave"] == f"afazer:{sem}" for a in d["adiados"])
    api.post("/api/pendencias/adiar", json={"chave": f"afazer:{semana}:{HOJE}", "dia": HOJE})  # already done today: undo first
    marcar(api, f"afazer:{semana}:{HOJE}", feita=False)
    api.post("/api/pendencias/adiar", json={"chave": f"afazer:{semana}:{HOJE}", "dia": HOJE})
    assert f"afazer:{semana}:{HOJE}" not in lista(api)[1]
    _, am = lista(api, AMANHA)
    assert am[f"afazer:{semana}:{HOJE}"]["texto"] == "Toda semana. Adiado de 05/10." and f"afazer:{sem}" not in am
    monkeypatch.setenv("DIVA_NOW", "2026-10-06T09:00")
    _, it = lista(api)
    assert f"afazer:{sem}" in it and f"afazer:{semana}:{HOJE}" in it
    marcar(api, f"afazer:{semana}:{HOJE}", dia=AMANHA)
    assert lista(api)[1][f"afazer:{semana}:{HOJE}"]["feita"] is True
    monkeypatch.setenv("DIVA_NOW", f"{HOJE}T13:00")
    # every day: a day put off is the next day's line, not a second one
    todo = criar(titulo="Responder e-mails", repete="diaria").json()["id"]
    api.post("/api/pendencias/adiar", json={"chave": f"afazer:{todo}:{HOJE}", "dia": HOJE})
    _, am = lista(api, AMANHA)
    assert [k for k in am if k.startswith(f"afazer:{todo}:")] == [f"afazer:{todo}:{AMANHA}"]

    # edit, list, delete
    assert api.put(f"/api/afazeres/{sem}", json={"titulo": "Comprar lenços e água", "hora": "08:15"}).status_code == 200
    af = next(a for a in api.get("/api/afazeres").json() if a["id"] == sem)
    assert af["titulo"] == "Comprar lenços e água" and af["hora"] == "08:15" and af["dia"] is None
    assert api.put(f"/api/afazeres/{velho}", json={"titulo": "Renovar a anuidade do CRP", "dia": "2026-10-02"}).status_code == 200  # its own past day stays
    assert api.delete(f"/api/afazeres/{semana}").status_code == 200
    _, it = lista(api)
    assert not any(k.startswith(f"afazer:{semana}") for k in it)
    with consultorio():
        assert db.value("SELECT COUNT(*) FROM pendencias_marcas WHERE chave LIKE ?", f"afazer:{semana}:%") == 0
    assert api.delete(f"/api/afazeres/{semana}").status_code == 404

    # what is wrong is said
    for corpo, msg in [({"titulo": "  "}, "Escreva o que precisa ser feito."), ({"titulo": "X", "dia": "2026-10-01"}, "Escolha hoje ou um dia que ainda vem."),
                       ({"titulo": "X", "hora": "25:00"}, "A hora vai no formato 14:30."), ({"titulo": "X", "patient_id": 99999}, "Esse paciente não está no cadastro."),
                       ({"titulo": "X", "repete": "anual"}, "Repetir: todo dia, toda semana ou todo mês."),
                       ({"titulo": "X", "link": "https://exemplo.com"}, "O link precisa ser de uma tela do Navid."),
                       ({"titulo": "X", "grupo": "outros"}, "Grupo: agenda, pacientes, financeiro ou meus itens.")]:
        r = criar(**corpo)
        assert r.status_code == 422 and r.json()["detail"] == msg, (corpo, r.text)
    assert api.put("/api/afazeres/99999", json={"titulo": "X"}).status_code == 404


def test_ordem_e_limite(api):
    limpar()
    criar = lambda **b: api.post("/api/afazeres", json=b).json()["id"]
    sem_hora = criar(titulo="Sem hora", dia=HOJE)
    nove = criar(titulo="Às nove", dia=HOJE, hora="09:00")
    oito = criar(titulo="Às oito", dia=HOJE, hora="08:00")
    atrasado = criar(titulo="Atrasado", dia=HOJE)
    sql("UPDATE afazeres SET dia = '2026-10-01' WHERE id = ?", atrasado)
    ana = paciente(api, "Ana Souza")
    a1, _ = sessao(ana, "2026-10-05T14:00")                                  # high priority, at 14h
    d, _ = lista(api)
    ordem = [i["chave"] for g in d["grupos"] for i in g["itens"]]
    meus = [k for k in ordem if k.startswith("afazer:")]
    assert meus == [f"afazer:{atrasado}", f"afazer:{oito}", f"afazer:{nove}", f"afazer:{sem_hora}"]
    with consultorio():
        todos = pendencias.do_dia()
    plano = sorted((i for g in todos["grupos"] for i in g["itens"]), key=pendencias._ordem)
    assert [i["chave"] for i in plano][:2] == [f"sessao:{a1}", f"afazer:{atrasado}"]   # high first: the one with a time, then the others

    for k in range(30):
        criar(titulo=f"Item {k:02d}")
    d, _ = lista(api, todos=False)
    visiveis = sum(len(g["itens"]) for g in d["grupos"])
    assert visiveis == pendencias.LIMITE and d["mais"] == d["total"] - pendencias.LIMITE > 0
    assert sum(g["mais"] for g in d["grupos"]) == d["mais"] and sum(g["total"] for g in d["grupos"]) == d["total"]
    assert f"afazer:{atrasado}" in {i["chave"] for g in d["grupos"] for i in g["itens"]}   # the important ones stay
    d, _ = lista(api, todos=True)
    assert sum(len(g["itens"]) for g in d["grupos"]) == d["total"] and d["mais"] == 0


# ------------------------------------------------------------------ contracts
def test_contrato_e_overview_intacto(api):
    limpar()
    ana = paciente(api, "Ana Souza")
    sessao(ana, "2026-10-01T10:00", "realizada")
    sql("INSERT INTO waitlist (nome, telefone, criado_em, origem) VALUES ('Pedro', '11987654321', ?, 'pagina')", f"{HOJE}T09:00")
    o = api.get("/api/overview").json()
    # the end-of-day list left the overview (no screen read it): the day's list is /api/pendencias
    assert set(o) == {"agora", "perfil", "sessoes", "proxima", "kpis", "alertas", "tarefas", "espera", "atividade", "sala_espera",
                      "autenticador", "primeiros_passos"}
    d, _ = lista(api, todos=False)
    with consultorio():
        assert pendencias.do_dia() == d
        assert pendencias.contagem() == {"total": d["total"], "feitas": d["feitas"]}
        assert pendencias.contagem(date(2026, 10, 6)) == {"total": lista(api, AMANHA)[0]["total"], "feitas": 0}


def test_overview_traz_o_autenticador_e_os_primeiros_passos(api):
    """What the Visão geral needs in its first frame: whether the authenticator app is on, and the first steps skipped."""
    limpar()
    o = api.get("/api/overview").json()
    assert o["autenticador"] is False
    assert o["primeiros_passos"] == {"nova": True, "horarios": False, "feitos": [], "convidou": False, "marcou": False, "paciente": None}
    # a consultório that already holds sessions is not new: the first steps don't come back to it
    sessao(paciente(api, "Ana Souza"), "2026-10-01T10:00", "realizada")
    assert api.get("/api/overview").json()["primeiros_passos"]["nova"] is False
    # a step skipped (or the hours said to be right) goes through the list's own "marcar"
    for passo in ("importar", "horarios"):
        assert api.post("/api/pendencias/marcar", json={"chave": f"passo:{passo}", "feita": True}).status_code == 200
    assert api.get("/api/overview").json()["primeiros_passos"]["feitos"] == ["importar", "horarios"]
    assert api.post("/api/pendencias/marcar", json={"chave": "passo:importar", "feita": False}).status_code == 200
    assert api.get("/api/overview").json()["primeiros_passos"]["feitos"] == ["horarios"]
    assert api.post("/api/pendencias/marcar", json={"chave": "passo:outro", "feita": True}).status_code == 422
    assert not any(k.startswith("passo:") for k in lista(api)[1])
    # the hours changed in Configurações, Atendimento: the step is done by itself
    perfil = api.get("/api/profile").json()
    assert api.put("/api/profile", json={"horarios": {**perfil["horarios"], "fim": "18:00"}}).status_code == 200
    assert api.get("/api/overview").json()["primeiros_passos"]["horarios"] is True
    sql("DELETE FROM meta WHERE chave = 'primeiros_passos'")


def test_alerta_resolvido_volta_com_desfazer(api):
    limpar()
    ana = paciente(api, "Ana Souza")
    aid = sql("INSERT INTO alerts (tipo, titulo, texto, patient_id, link, criado_em) VALUES ('risco', 'GAD-7 de Ana subiu 5 pontos', 'Foi de 13 para 18.', ?, '', ?)",
              ana, f"{HOJE}T09:00")
    assert [a["id"] for a in api.get("/api/overview").json()["alertas"]] == [aid]
    assert api.post(f"/api/alerts/{aid}/resolver", json={}).status_code == 200
    assert api.get("/api/overview").json()["alertas"] == []
    assert [a["id"] for a in api.get(f"/api/alerts?resolvidos=30&patient_id={ana}").json()] == [aid]
    assert api.get("/api/alerts?resolvidos=30&patient_id=999").json() == []
    # "Desfazer": back among the open ones, and the record says both
    assert api.post(f"/api/alerts/{aid}/resolver", json={"desfazer": True}).status_code == 200
    assert [a["id"] for a in api.get("/api/alerts").json()] == [aid] and api.get("/api/alerts?resolvidos=30").json() == []
    with consultorio():
        textos = [r["texto"] for r in db.rows("SELECT texto FROM activity ORDER BY id DESC LIMIT 2")]
    assert textos == ["Reabriu o aviso: GAD-7 de Ana subiu 5 pontos.", "Marcou como resolvido: GAD-7 de Ana subiu 5 pontos."]
    assert api.post("/api/alerts/99999/resolver", json={}).status_code == 404


def test_com_o_consultorio_de_exemplo():
    """The invented consultório (tests/exemplo.py): every part of the list at once, each line complete."""
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Íris Rocha", "crp": "06/999000", "email": "pendencias-exemplo@exemplo.com.br",
                                                        "senha": "senha-forte-1"})
        assert r.status_code == 200, r.text
        SLUG["ex"] = r.json()["slug"]
        with consultorio("ex"):
            exemplo.preencher()
        agenda._cache.clear()
        d = c.get("/api/pendencias").json()
        itens = [i for g in d["grupos"] for i in g["itens"]]
        assert all(g["itens"] for g in d["grupos"] if g["chave"] != "meus") and len(itens) <= pendencias.LIMITE
        assert len({i["chave"] for i in itens}) == len(itens)
        for i in itens:
            assert i["titulo"] and i["prioridade"] in ("alta", "media", "baixa") and i["grupo"] in ("agenda", "pacientes", "financeiro", "meus")
            assert pendencias.CHAVE.fullmatch(i["chave"]), i["chave"]
            a = i["acao"]
            assert a is None or a["tipo"] in ("link", "post", "whatsapp", "email") and a["rotulo"]
            assert "—" not in i["titulo"] + i["texto"] and "–" not in i["titulo"] + i["texto"]
        chaves = {i["chave"] for i in itens}
        assert any(k.startswith("evolucao:") for k in chaves) and any(k.startswith("pedido:") for k in chaves) and "receita" in chaves
        assert any(k.startswith("sessao:") for k in chaves)                    # Lucas, the first consultation tonight
        # the order: every high-priority line before the others
        todos = c.get("/api/pendencias?todos=1").json()
        plano = sorted((i for g in todos["grupos"] for i in g["itens"]), key=pendencias._ordem)
        prios = [i["prioridade"] == "alta" for i in plano]
        assert prios == sorted(prios, reverse=True)


def test_mensagens_do_dia_saem_pelo_whatsapp_do_psicologo(api):
    limpar()
    ana = paciente(api, "Ana Souza")                                           # the welcome message is written on sign-up
    _, it = lista(api)
    m = next(i for k, i in it.items() if k.startswith("mensagem:"))
    assert m["titulo"] == "Mandar para Ana Souza: boas-vindas" and m["patient_id"] == ana and m["grupo"] == "pacientes"
    assert m["acao"]["tipo"] == "whatsapp" and m["acao"]["texto"].startswith("Oi, Ana.")
    assert api.post("/api/" + m["acao"]["url"].lstrip("/"), json={}).status_code == 200
    assert m["chave"] not in lista(api)[1]                                     # sent: off the list


def test_mensagens_da_lista_de_espera_e_comprovantes_por_email(api, monkeypatch):
    limpar()
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    # the offer to the first person on the waiting list: no patient yet, the name and phone come with the message
    wid = sql("INSERT INTO waitlist (nome, telefone, criado_em) VALUES ('Lia Prado', '11977776666', '2026-10-01T10:00')")
    sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, para, dados) VALUES (NULL, 'WhatsApp', 'Abriu um horário', "
        "'Oi, Lia. Abriu um horário amanhã.', 'espera', '2026-10-05T12:00', 'Lia Prado', ?)", f'{{"telefone": "11977776666", "waitlist_id": {wid}}}')
    # a receipt by e-mail, with no e-mail server: the psychologist sends it from their own e-mail
    ana = paciente(api, "Ana Souza", email="ana@exemplo.com.br")
    sql("DELETE FROM outbox WHERE patient_id = ?", ana)
    rid = sql("INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando, dados) VALUES (?, 'E-mail', 'Comprovante de pagamento', "
              "'Recebi de Ana Souza a quantia de R$ 160.', 'recibo', '2026-10-05T12:00', '{\"recibo\": 1}')", ana)
    _, it = lista(api)
    oferta = next(i for k, i in it.items() if k.startswith("mensagem:") and i["patient_id"] is None)
    assert oferta["titulo"] == "Mandar para Lia Prado: abriu um horário" and oferta["link"] == f"/pacientes?aba=espera&w={wid}"
    assert oferta["acao"]["tipo"] == "whatsapp" and oferta["acao"]["telefone"] == "11977776666"
    recibo = it[f"mensagem:{rid}"]
    assert recibo["titulo"] == "Mandar para Ana Souza: comprovante de pagamento"
    a = recibo["acao"]
    assert (a["tipo"], a["rotulo"], a["email"], a["url"]) == ("email", "Enviar por e-mail", "ana@exemplo.com.br", f"/outbox/{rid}/enviada")
    assert a["href"].startswith("mailto:ana@exemplo.com.br?subject=Comprovante%20de%20pagamento&body=Recebi%20de%20Ana")
    assert recibo["acao2"] == {"rotulo": "Copiar texto", "tipo": "copiar", "texto": "Recebi de Ana Souza a quantia de R$ 160."}
    # with the server's e-mail on, one not tried yet goes by itself: only one that could not go (no address) asks for it
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    assert f"mensagem:{rid}" not in lista(api)[1]
    sql("UPDATE outbox SET dados = '{\"recibo\": 1, \"email\": \"sem_email\"}' WHERE id = ?", rid)
    assert f"mensagem:{rid}" in lista(api)[1]
    sql("UPDATE outbox SET dados = '{\"recibo\": 1, \"email\": \"enviado\"}' WHERE id = ?", rid)
    assert f"mensagem:{rid}" not in lista(api)[1]
