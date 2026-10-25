"""The team of a consultório (app/equipe.py): invites, switches, clinical access by hand, the term, the history,
and the server refusing what a member's switches don't cover, whatever the screens show."""
import re
import sqlite3

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

from app import auth, central, db, equipe, main

SENHA = "segredo123"


def _rotas(routes):
    for r in routes:
        if isinstance(r, APIRoute):
            yield r
        elif hasattr(r, "original_router"):  # FastAPI keeps each included router as one entry
            yield from _rotas(r.original_router.routes)


def test_toda_rota_da_api_esta_classificada_para_a_equipe():
    """A new route can't reach a member by accident: each one is public, admin, or has a rule in equipe.ROTAS."""
    faltam = []
    total = 0
    for r in _rotas(main.app.routes):
        if not r.path.startswith("/api/"):
            continue
        amostra = re.sub(r"\{[^}]+\}", "1", r.path)
        if any(re.fullmatch(p, amostra) for p in auth.PUBLICO) or amostra.startswith("/api/admin/"):
            continue
        for m in r.methods - {"HEAD"}:
            total += 1
            if not equipe.regra(m, amostra):
                faltam.append(f"{m} {r.path}")
    assert total > 200
    assert not faltam, "Rotas sem regra para a equipe (app/equipe.py, ROTAS): " + ", ".join(sorted(faltam))
    # and nothing unknown gets through: a made-up route is refused for a member
    assert equipe.regra("GET", "/api/uma-rota-que-nao-existe") is None


def _consultorio(c: TestClient, nome: str, email: str) -> tuple[str, int, int]:
    """A consultório with one patient full of clinical data, and a second patient. Returns (slug, pid, pid2)."""
    assert c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA}).status_code == 200
    slug = c.get("/api/auth/estado").json()["user"]["slug"]
    pid = c.post("/api/patients", json={"nome": "Bruna Teles", "telefone": "11987654321", "demanda": "Crises de pânico no trabalho"}).json()["id"]
    pid2 = c.post("/api/patients", json={"nome": "Caio Lemos", "telefone": "11987654322"}).json()["id"]
    assert c.patch(f"/api/patients/{pid}", json={"formulacao": {"hipotese": "Medo de avaliação"}}).status_code == 200
    assert c.post(f"/api/patients/{pid}/scales", json={"tipo": "PHQ-9", "respostas": [2, 2, 2, 2, 2, 1, 1, 1, 1]}).status_code == 200
    assert c.post(f"/api/patients/{pid}/notes", json={"texto": "Relatou crise na segunda.", "avulsa": True}).status_code == 200
    # a session this morning, done and without its evolution: the day's list asks the psychologist for it
    aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T09:00"}).json()["ids"][0]
    with db.usar(central.caminho(slug)), db.tx() as t:
        t.execute("UPDATE appointments SET status = 'realizada', rascunho = 'anotação da sala' WHERE id = ?", (aid,))
    return slug, pid, pid2


def _convidar(c: TestClient, slug: str, email: str, funcao: str = "recepcionista", **extra) -> tuple[int, str]:
    r = c.post("/api/colaboradores", json={"nome": "Lia Recepção", "email": email, "funcao": funcao, **extra})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["caminho"] == f"/c/{slug}/equipe/{d['token']}" and "{link}" in d["mensagem"]
    return d["id"], d["token"]


def _entrar_membro(slug: str, token: str, email: str) -> TestClient:
    m = TestClient(main.app)
    v = m.get(f"/api/c/{slug}/equipe/{token}").json()
    assert v["email"] == email and v["termo"]["texto"] and not v["termo_aceito"]
    # the term is part of creating the password
    assert m.post(f"/api/c/{slug}/equipe/{token}", json={"senha": SENHA}).status_code == 422
    assert m.post(f"/api/c/{slug}/equipe/{token}", json={"senha": SENHA, "termo": True}).status_code == 200
    # the link works once; opened again, it says the password was already created (Auth.tsx shows "Ir para a entrada")
    r = m.get(f"/api/c/{slug}/equipe/{token}")
    assert r.status_code == 410 and "já criou a sua senha" in r.json()["detail"]
    assert m.post(f"/api/c/{slug}/equipe/{token}", json={"senha": SENHA, "termo": True}).status_code == 410
    return m


def test_convite_permissoes_padrao_e_entrada_pelo_login_normal():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Um", "rita.equipe1@exemplo.com.br")
        uid, token = _convidar(c, slug, "lia.recepcao@exemplo.com.br")
        lista = c.get("/api/colaboradores").json()
        lia = next(x for x in lista["membros"] if x["id"] == uid)
        assert lia["permissoes"] == equipe.PADRAO["recepcionista"] and lia["clinico"] == "" and lia["status"] == "convite"
        assert lia["funcao_nome"] == "Recepcionista"
        assert {f["nome"] for f in lista["funcoes"]} >= {"Secretário(a)", "Estagiário(a) de psicologia", "Auxiliar financeiro(a)", "Outro(a)"}
        m = _entrar_membro(slug, token, "lia.recepcao@exemplo.com.br")
        est = m.get("/api/auth/estado").json()
        assert est["user"]["papel"] == "equipe" and est["user"]["equipe"]["funcao_nome"] == "Recepcionista"
        assert est["user"]["equipe"]["termo_pendente"] is False and est["assinatura"] == {"status": est["assinatura"]["status"]}
        # the normal login works too
        m2 = TestClient(main.app)
        r = m2.post("/api/auth/entrar", json={"email": "lia.recepcao@exemplo.com.br", "senha": SENHA})
        assert r.status_code == 200 and r.json()["papel"] == "equipe"
        assert m2.get("/api/overview").status_code == 200
        # Outro(a) with what it is, and a switch that needs another one brings it along
        uid2, _ = _convidar(c, slug, "joao.outro@exemplo.com.br", "outro", funcao_outra="Motorista", permissoes=["financeiro_cobrar"])
        jo = next(x for x in c.get("/api/colaboradores").json()["membros"] if x["id"] == uid2)
        assert jo["funcao_nome"] == "Motorista" and jo["permissoes"] == ["financeiro_ver", "financeiro_cobrar"]
        assert c.post("/api/colaboradores", json={"nome": "X", "email": "x@exemplo.com.br", "funcao": "chefe"}).status_code == 422
        assert c.post("/api/colaboradores", json={"nome": "X", "email": "x@exemplo.com.br", "funcao": "outro", "permissoes": ["tudo"]}).status_code == 422


def test_um_email_uma_conta_vale_para_a_equipe():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Dois", "rita.equipe2@exemplo.com.br")
        # the psychologist's own e-mail, or one of another psychologist, can't be a member
        assert c.post("/api/colaboradores", json={"nome": "Eu", "email": "rita.equipe2@exemplo.com.br", "funcao": "outro"}).status_code == 409
        _convidar(c, slug, "bia.secretaria@exemplo.com.br", "secretario")
        assert c.post("/api/colaboradores", json={"nome": "De novo", "email": "bia.secretaria@exemplo.com.br", "funcao": "outro"}).status_code == 409
        # nor can a member's e-mail become a patient's account or a consultório
        conv = c.post(f"/api/patients/{pid}/convite", json={})
        assert conv.status_code == 200, conv.text
        conv = conv.json()
        p = TestClient(main.app)
        assert p.post(f"/api/c/{slug}/convites/{conv['token']}", json={"email": "bia.secretaria@exemplo.com.br", "senha": SENHA}).status_code == 409
        assert p.post("/api/auth/criar-consultorio", json={"nome": "Bia", "email": "bia.secretaria@exemplo.com.br", "senha": SENHA}).status_code == 409


def test_sem_acesso_clinico_nada_clinico_sai_do_servidor():
    with TestClient(main.app) as c:
        slug, pid, pid2 = _consultorio(c, "Rita Equipe Tres", "rita.equipe3@exemplo.com.br")
        nid = c.get(f"/api/patients/{pid}").json()["notas"][0]["id"]
        psi_dia = c.get("/api/pendencias").json()
        assert any(i["chave"].startswith("evolucao:") for g in psi_dia["grupos"] for i in g["itens"])
        assert any(a["tipo"] == "risco" for a in c.get("/api/overview").json()["alertas"])  # item 9 of the PHQ-9
        uid, token = _convidar(c, slug, "lia.tres@exemplo.com.br")
        m = _entrar_membro(slug, token, "lia.tres@exemplo.com.br")

        # every clinical route answers 403
        for metodo, url, corpo in [
            ("GET", f"/api/patients/{pid}/prontuario/montar", None),
            ("POST", f"/api/patients/{pid}/notes", {"texto": "x"}),
            ("PATCH", f"/api/notes/{nid}", {"texto": "x"}),
            ("GET", f"/api/notes/{nid}/versoes", None),
            ("GET", "/api/tasks", None),
            ("POST", "/api/tasks", {"patient_id": pid, "titulo": "x"}),
            ("GET", "/api/activity", None),
            ("POST", f"/api/patients/{pid}/scales", {"tipo": "PHQ-9", "respostas": [0] * 9}),
            ("PUT", f"/api/patients/{pid}/plano", {"passos": {}}),
            ("POST", f"/api/patients/{pid}/medidas", {"nome": "x"}),
            ("GET", f"/api/patients/{pid}/espaco", None),
            ("POST", f"/api/patients/{pid}/documentos", {"tipo": "atestado", "texto": "x"}),
            ("GET", f"/api/patients/{pid}/documentos/material", None),
            ("GET", "/api/questionarios/escalas", None),
        ]:
            r = m.request(metodo, url, json=corpo)
            assert r.status_code == 403, (metodo, url, r.status_code, r.text)

        # the shared routes come without the clinical fields
        p = m.get(f"/api/patients/{pid}").json()
        assert p["acesso_clinico"] is False and p["telefone"] == "11987654321"
        assert p["notas"] == [] and p["escalas"] == [] and p["formulacao"] == {} and p["demanda"] == "" and p["anamnese"] == {}
        assert p["registros"] == [] and p["tarefas"] == [] and p["plano"] is None and p["transcricao"]["lista"] == []
        assert all(not s.get("rascunho") for s in p["sessoes"]) and all(a["tipo"] != "risco" for a in p["alertas"])
        assert p["cobrancas"] == []  # the recepcionista has no financial switch
        linha = next(x for x in m.get("/api/patients").json() if x["id"] == pid)
        assert linha["demanda"] == "" and linha["pontos"] == [] and linha["escala"] == "" and linha["alerta"] is None
        ov = m.get("/api/overview").json()
        assert ov["atividade"] == [] and all(a["tipo"] != "risco" for a in ov["alertas"])
        assert all(not s.get("rascunho") and not s.get("demanda") for s in ov["sessoes"])
        assert ov["kpis"]["recebido_mes"] == 0 and "pendencias" not in ov
        assert ov["perfil"]["google"] == "{}"
        dia = m.get("/api/pendencias").json()
        chaves = [i["chave"] for g in dia["grupos"] for i in g["itens"]]
        assert not any(k.startswith(("evolucao:", "escala:", "registros:", "tarefas:", "cobranca:")) for k in chaves)
        semana = m.get("/api/appointments", params={"inicio": "2026-10-05", "fim": "2026-10-05"}).json()
        assert semana["sessoes"] and all(not s["rascunho"] for s in semana["sessoes"])
        aid = semana["sessoes"][0]["id"]
        sessao = m.get(f"/api/appointments/{aid}").json()
        assert sessao["notas"] == [] and sessao["escala_pontos"] == [] and not sessao["rascunho"]

        # the sign-up changes; the clinical fields in the same body are left as they were
        assert m.patch(f"/api/patients/{pid}", json={"telefone": "11987654329", "demanda": "outra", "formulacao": {"hipotese": "x"}}).status_code == 200
        real = c.get(f"/api/patients/{pid}").json()
        assert real["telefone"] == "11987654329" and real["demanda"] == "Crises de pânico no trabalho" and real["formulacao"]["hipotese"] == "Medo de avaliação"
        assert m.patch(f"/api/appointments/{aid}", json={"rascunho": "x"}).status_code == 403

        # the master turns clinical access on for one patient: it needs the confirmation of the responsibility
        r = c.patch(f"/api/colaboradores/{uid}", json={"clinico": "alguns", "pacientes": [pid]})
        assert r.status_code == 409 and "art. 6" in r.json()["detail"]
        assert c.patch(f"/api/colaboradores/{uid}", json={"clinico": "alguns", "pacientes": [pid], "confirmar": True}).status_code == 200
        assert m.get(f"/api/patients/{pid}/prontuario/montar").status_code == 200
        assert m.get(f"/api/notes/{nid}/versoes").status_code == 200
        p = m.get(f"/api/patients/{pid}").json()
        assert p["acesso_clinico"] is True and p["notas"] and p["demanda"] == "Crises de pânico no trabalho"
        assert m.get(f"/api/patients/{pid2}/prontuario/montar").status_code == 403  # only the chosen patient
        assert m.get("/api/tasks").status_code == 403  # every patient's tasks: needs access to all
        # every patient
        assert c.patch(f"/api/colaboradores/{uid}", json={"clinico": "todos", "confirmar": True}).status_code == 200
        assert m.get("/api/tasks").status_code == 200 and m.get(f"/api/patients/{pid2}/prontuario/montar").status_code == 200
        # and off again
        assert c.patch(f"/api/colaboradores/{uid}", json={"clinico": ""}).status_code == 200
        assert m.get(f"/api/patients/{pid}/prontuario/montar").status_code == 403

        # the history: logins, the clinical data opened and the changes to the access
        h = c.get("/api/colaboradores/historico").json()
        textos = [(i["nome"], i["acao"], i["texto"]) for i in h["itens"]]
        assert ("Lia Recepção", "entrou", "Entrou no Navid.") in textos
        assert any(a == "clinico" and "Bruna Teles" in t and n == "Lia Recepção" for n, a, t in textos)
        assert any(a == "equipe" and "acesso clínico" in t for n, a, t in textos)
        assert any(a == "termo" for n, a, t in textos)
        so_lia = c.get("/api/colaboradores/historico", params={"pessoa": uid}).json()["itens"]
        assert so_lia and all(i["user_id"] == uid for i in so_lia)


def test_cada_chave_libera_so_a_sua_area():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Quatro", "rita.equipe4@exemplo.com.br")
        uid, token = _convidar(c, slug, "fin.quatro@exemplo.com.br", "financeiro")
        m = _entrar_membro(slug, token, "fin.quatro@exemplo.com.br")
        assert m.get("/api/finance").status_code == 200 and m.get("/api/fluxo").status_code == 200
        assert m.get(f"/api/patients/{pid}").json()["cobrancas"]  # the financial switch shows the money
        assert m.get("/api/agenda/semana", params={"inicio": "2026-10-05", "fim": "2026-10-11"}).status_code == 403
        assert m.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-08T10:00"}).status_code == 403
        assert m.get("/api/waitlist").status_code == 403 and m.get("/api/site").status_code == 403
        assert m.put("/api/profile", json={"valor_sessao": 1}).status_code == 403
        # documents: the receipt and the declaration with documentos_adm, never an atestado
        assert m.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "declaracao"}).status_code == 200
        assert m.post(f"/api/patients/{pid}/documentos/previa", json={"tipo": "laudo"}).status_code == 403
        # the psychologist takes a switch away: it stops at the next request
        assert c.patch(f"/api/colaboradores/{uid}", json={"permissoes": ["pacientes_ver"]}).status_code == 200
        assert m.get("/api/finance").status_code == 403


def test_membro_nunca_mexe_na_equipe_no_plano_nem_nos_dados():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Cinco", "rita.equipe5@exemplo.com.br")
        uid, token = _convidar(c, slug, "sec.cinco@exemplo.com.br", "secretario",
                               permissoes=[k for k in equipe.PERMISSOES])  # every switch on
        m = _entrar_membro(slug, token, "sec.cinco@exemplo.com.br")
        for metodo, url, corpo in [
            ("GET", "/api/colaboradores", None),
            ("POST", "/api/colaboradores", {"nome": "X", "email": "x5@exemplo.com.br", "funcao": "outro"}),
            ("PATCH", f"/api/colaboradores/{uid}", {"clinico": "todos", "confirmar": True}),
            ("GET", "/api/colaboradores/historico", None),
            ("GET", "/api/plano", None),
            ("GET", "/api/ia/cotas", None),
            ("POST", "/api/reset", {}),
            ("GET", "/api/migracoes", None),
            ("POST", "/api/endereco", {"slug": "outro-endereco"}),
            ("GET", "/api/transcricao", None),
            ("GET", "/api/afazeres", None),
        ]:
            assert m.request(metodo, url, json=corpo).status_code == 403, (metodo, url)
        # with the settings switch, the prices change, but never the psychologist's name or CRP
        assert m.put("/api/profile", json={"valor_sessao": 230, "nome": "Outra Pessoa", "crp": "00/0"}).status_code == 200
        perfil = c.get("/api/profile").json()
        assert perfil["valor_sessao"] == 230 and perfil["nome"] == "Rita Equipe Cinco"
        # and what a member does carries their name in the day's record
        assert m.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-09T10:00"}).status_code == 200
        ativ = c.get("/api/activity").json()
        assert any(a["tipo"] == "equipe" and a["autor"] == "Lia Recepção" and "Marcou" in a["texto"] for a in ativ)
        h = c.get("/api/colaboradores/historico", params={"acao": "alteracao", "pessoa": uid}).json()["itens"]
        assert any("Marcou Bruna Teles" in i["texto"] for i in h)


def test_desativar_derruba_as_sessoes_na_hora():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Seis", "rita.equipe6@exemplo.com.br")
        uid, token = _convidar(c, slug, "lia.seis@exemplo.com.br")
        m = _entrar_membro(slug, token, "lia.seis@exemplo.com.br")
        assert m.get("/api/overview").status_code == 200
        assert c.post(f"/api/colaboradores/{uid}/desativar", json={}).json()["status"] == "desativado"
        assert m.get("/api/overview").status_code == 401
        r = TestClient(main.app).post("/api/auth/entrar", json={"email": "lia.seis@exemplo.com.br", "senha": SENHA})
        assert r.status_code == 403 and "desativado" in r.json()["detail"]
        assert c.post(f"/api/colaboradores/{uid}/reativar", json={}).json()["status"] == "ativo"
        m2 = TestClient(main.app)
        assert m2.post("/api/auth/entrar", json={"email": "lia.seis@exemplo.com.br", "senha": SENHA}).status_code == 200
        # "Sair de todos os aparelhos"
        assert c.post(f"/api/colaboradores/{uid}/sair", json={}).json()["sessoes"] >= 1
        assert m2.get("/api/overview").status_code == 401
        # a new link to create a new password; the old password keeps working until then
        novo = c.post(f"/api/colaboradores/{uid}/convite", json={}).json()
        assert TestClient(main.app).get(f"/api/c/{slug}/equipe/{novo['token']}").json()["senha_nova"] is True
        # removed: the e-mail is free again, the history stays
        assert c.delete(f"/api/colaboradores/{uid}").status_code == 200
        assert not central.tem_conta("lia.seis@exemplo.com.br")
        assert any("Removeu Lia Recepção" in i["texto"] for i in c.get("/api/colaboradores/historico").json()["itens"])


def test_termo_novo_pede_aceite_antes_de_usar():
    with TestClient(main.app) as c:
        slug, pid, _ = _consultorio(c, "Rita Equipe Sete", "rita.equipe7@exemplo.com.br")
        uid, token = _convidar(c, slug, "lia.sete@exemplo.com.br")
        m = _entrar_membro(slug, token, "lia.sete@exemplo.com.br")
        with db.usar(central.caminho(slug)), db.tx() as t:  # the term changed after it was accepted
            t.execute("UPDATE colaboradores SET termo_versao = 0 WHERE user_id = ?", (uid,))
        r = m.get("/api/overview")
        assert r.status_code == 403 and r.json()["termo"] is True
        assert m.get("/api/auth/estado").json()["user"]["equipe"]["termo_pendente"] is True
        acesso = m.get("/api/meu-acesso").json()
        assert acesso["termo"]["texto"] and acesso["funcao_nome"] == "Recepcionista"
        assert m.post("/api/meu-acesso/termo", json={"aceito": False}).status_code == 422
        assert m.post("/api/meu-acesso/termo", json={"aceito": True}).status_code == 200
        assert m.get("/api/overview").status_code == 200
        with db.usar(central.caminho(slug)):
            row = db.row("SELECT termo_versao, termo_em, termo_ip FROM colaboradores WHERE user_id = ?", uid)
        assert row["termo_versao"] == equipe.TERMO_VERSAO and row["termo_em"]


def test_paciente_continua_vendo_so_o_proprio():
    with TestClient(main.app) as c:
        slug, pid, pid2 = _consultorio(c, "Rita Equipe Oito", "rita.equipe8@exemplo.com.br")
        conv = c.post(f"/api/patients/{pid}/convite", json={})
        assert conv.status_code == 200, conv.text
        conv = conv.json()
        p = TestClient(main.app)
        assert p.post(f"/api/c/{slug}/convites/{conv['token']}", json={"email": "bruna.oito@exemplo.com.br", "senha": SENHA}).status_code == 200
        assert p.get(f"/api/patients/{pid}").status_code == 200 and p.get(f"/api/patients/{pid2}").status_code == 403
        assert p.get("/api/colaboradores").status_code == 403


def test_arquivo_antigo_ganha_o_papel_equipe_sem_perder_sessoes(tmp_path):
    arq = tmp_path / "antigo.db"
    c = sqlite3.connect(arq)
    c.executescript("""
        CREATE TABLE patients (id INTEGER PRIMARY KEY, nome TEXT);
        CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, nome TEXT NOT NULL, senha TEXT NOT NULL,
          papel TEXT NOT NULL CHECK (papel IN ('psi', 'pac')), patient_id INTEGER UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
          criado_em TEXT NOT NULL, ultimo_acesso TEXT);
        CREATE TABLE auth_sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          criado_em TEXT NOT NULL, expira_em TEXT NOT NULL);
        INSERT INTO users (email, nome, senha, papel, criado_em) VALUES ('a@b.com', 'A', 'x', 'psi', '2026-01-01T10:00');
        INSERT INTO auth_sessions VALUES ('t', 1, '2026-01-01T10:00', '2099-01-01T10:00');
    """)
    c.commit()
    c.close()
    with db.usar(arq):
        with db.tx() as t:
            t.execute("INSERT INTO users (email, nome, senha, papel, criado_em) VALUES ('e@b.com', 'E', '!', 'equipe', '2026-01-01T10:00')")
        assert db.value("SELECT COUNT(*) FROM auth_sessions") == 1
        assert db.value("SELECT COUNT(*) FROM users") == 2
        assert "'equipe'" in db.value("SELECT sql FROM sqlite_master WHERE name = 'users'")


def test_pendencia_de_contrato_so_envia_quem_pode_editar_pacientes():
    """The day's list offers "Enviar contrato" to whom the server lets send it; one who only sees patients opens it."""
    with TestClient(main.app) as c:
        slug, pid, pid2 = _consultorio(c, "Rita Equipe Contrato", "rita.contrato@exemplo.com.br")
        assert c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T10:00"}).status_code == 200
        acao = lambda cl: next(i for g in cl.get("/api/pendencias?todos=1").json()["grupos"] for i in g["itens"] if i["chave"] == f"contrato:{pid}")["acao"]
        assert acao(c)["tipo"] == "post"
        uid, token = _convidar(c, slug, "ver.contrato@exemplo.com.br", "outro", funcao_outra="Apoio", permissoes=["pacientes_ver"])
        m = _entrar_membro(slug, token, "ver.contrato@exemplo.com.br")
        a = acao(m)
        assert a["tipo"] == "link" and m.post(f"/api/patients/{pid}/contrato/enviar", json={}).status_code == 403
        # paid without a CPF: the one who only reads patients sees the cadastro and passes the CPF on
        with db.usar(central.caminho(slug)), db.tx() as t:
            t.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em) VALUES (?, 'Sessão', 200, '2026-10-02', '2026-10-02T11:00')", (pid2,))
        cpf = lambda cl: next(i for g in cl.get("/api/pendencias?todos=1").json()["grupos"] for i in g["itens"] if i["chave"] == f"cpf:{pid2}")
        assert cpf(c)["acao"]["rotulo"] == "Completar cadastro"
        assert cpf(m)["acao"]["rotulo"] == "Ver o cadastro" and "passe para quem edita" in cpf(m)["texto"]
        assert c.patch(f"/api/colaboradores/{uid}", json={"permissoes": ["pacientes_ver", "pacientes_editar"]}).status_code == 200
        assert acao(m)["tipo"] == "post" and cpf(m)["acao"]["rotulo"] == "Completar cadastro"
