"""The account around the login: an invite's e-mail confirmed by a code, the password changed from inside, the notices
of what changed in the account, and the risk alerts that also reach the psychologist's e-mail."""
from fastapi.testclient import TestClient

from app import auth, autenticador, central, db, envio, logic, main

SENHA = "senha-da-conta-1"


def _psi(email: str, nome: str = "Rita Conta") -> tuple[TestClient, str]:
    c = TestClient(main.app)
    assert c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA}).status_code == 200
    return c, c.get("/api/auth/estado").json()["user"]["slug"]


def _avisos(monkeypatch) -> list[tuple[str, str]]:
    feitos: list[tuple[str, str]] = []
    monkeypatch.setattr(envio, "aviso_conta", lambda destino, tipo: feitos.append((destino, tipo)))
    return feitos


def test_email_da_conta_tem_texto_e_html_sem_codigo_solto(monkeypatch):
    saiu = []
    monkeypatch.setattr(envio, "email", lambda d, a, t, html=None: saiu.append((d, a, t, html)) or True)
    assert envio.mensagem("ana@exemplo.com.br", "Assunto", "Título <b>", ["Um parágrafo & outro."], "123456")
    _, _, texto, html = saiu[0]
    assert "Código: 123456" in texto and envio.RODAPE in texto
    assert "Título &lt;b&gt;" in html and "Um parágrafo &amp; outro." in html and "123456" in html and "<b>" not in html


def test_convite_do_paciente_confirma_o_email(monkeypatch):
    auth._tentativas.clear()
    c, slug = _psi("rita.conta@exemplo.com.br")
    pid = c.post("/api/patients", json={"nome": "Davi Conta", "telefone": "11987650011"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")
    p = TestClient(main.app)
    corpo = {"email": "Davi.Conta@exemplo.com.br", "senha": SENHA, "whatsapp": False}
    r = p.post(f"/api/c/{slug}/convites/{tok}", json=corpo).json()
    assert r["confirmar"] is True and r["email"] == "d***@exemplo.com.br" and r["minutos"] == 15
    # nothing made yet: no account, no login, the invite still open
    assert c.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "convidado"
    assert p.get(f"/api/patients/{pid}").status_code == 401
    # the same e-mail again within the minute ("Corrigir o e-mail" without changing it): the code sent stands, nothing new
    de_novo = p.post(f"/api/c/{slug}/convites/{tok}", json=corpo).json()
    assert de_novo["confirmar"] is True and de_novo["mesmo"] is True and 0 < de_novo["espera"] <= 60 and "codigo" not in de_novo
    # the code is tied to that e-mail: another one typed now doesn't take it
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "email": "outro.davi@exemplo.com.br", "codigo": r["codigo"]}).status_code == 410
    errado = "000000" if r["codigo"] != "000000" else "111111"
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "codigo": errado}).status_code == 422
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "codigo": r["codigo"]}).json() == {"ok": True}
    assert p.get(f"/api/patients/{pid}").status_code == 200
    assert c.get(f"/api/patients/{pid}").json()["acesso"]["estado"] == "ativo"
    # the invite is used: said apart from an expired one, so the page leads to the login instead of "ask for a new link"
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "codigo": r["codigo"]}).status_code == 410
    assert TestClient(main.app).get(f"/api/c/{slug}/convites/{tok}").status_code == 410
    assert TestClient(main.app).get(f"/api/c/{slug}/convites/inventado").status_code == 404
    auth._tentativas.clear()


def test_convite_da_equipe_confirma_o_email(monkeypatch):
    auth._tentativas.clear()
    c, slug = _psi("rita.equipe@exemplo.com.br")
    d = c.post("/api/colaboradores", json={"nome": "Lia Recepção", "email": "lia.conta@exemplo.com.br", "funcao": "recepcionista"}).json()
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")
    m = TestClient(main.app)
    corpo = {"senha": SENHA, "termo": True}
    r = m.post(f"/api/c/{slug}/equipe/{d['token']}", json=corpo).json()
    assert r["confirmar"] is True and r["email"] == "l***@exemplo.com.br"
    assert m.get("/api/me").status_code == 401
    assert m.post(f"/api/c/{slug}/equipe/{d['token']}", json={**corpo, "codigo": r["codigo"]}).json() == {"ok": True}
    assert m.get("/api/me").json()["user"]["papel"] == "equipe"
    auth._tentativas.clear()


def test_sem_codigos_o_convite_entra_direto():
    """NAVID_2FA=0 (development): the invite makes the account at once, as before."""
    auth._tentativas.clear()
    c, slug = _psi("rita.direto@exemplo.com.br")
    pid = c.post("/api/patients", json={"nome": "Ivo Direto", "telefone": "11987650012"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).post(f"/api/c/{slug}/convites/{tok}", json={"email": "ivo.direto@exemplo.com.br", "senha": SENHA}).json() == {"ok": True}


def test_convite_com_o_email_do_cadastro_nao_pede_codigo(monkeypatch):
    """The patient types the e-mail the psychologist registered: no code; another e-mail still gets one."""
    auth._tentativas.clear()
    c, slug = _psi("rita.mesmo@exemplo.com.br")
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")
    pid = c.post("/api/patients", json={"nome": "Gil Mesmo", "telefone": "11987650017", "email": "gil.mesmo@exemplo.com.br"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).post(f"/api/c/{slug}/convites/{tok}", json={"email": " Gil.Mesmo@exemplo.com.br", "senha": SENHA}).json() == {"ok": True}
    pid = c.post("/api/patients", json={"nome": "Ida Outro", "telefone": "11987650018", "email": "ida.cadastro@exemplo.com.br"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).post(f"/api/c/{slug}/convites/{tok}", json={"email": "ida.outro@exemplo.com.br", "senha": SENHA}).json()["confirmar"] is True
    auth._tentativas.clear()


def test_convite_mandado_antes_de_mudar_o_endereco():
    """The link keeps the old address: the account goes under the new one, and the login and "Esqueci a senha" find it."""
    auth._tentativas.clear()
    c, slug = _psi("rita.endereco@exemplo.com.br")
    pid = c.post("/api/patients", json={"nome": "Caio Endereço", "telefone": "11987650013"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    novo = f"{slug}-novo"[:40]
    assert c.post("/api/endereco", json={"slug": novo}).status_code == 200
    p = TestClient(main.app)
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={"email": "caio.endereco@exemplo.com.br", "senha": SENHA}).json() == {"ok": True}
    assert central.consultorios_do_email("caio.endereco@exemplo.com.br") == [novo]
    r = TestClient(main.app).post("/api/auth/entrar", json={"email": "caio.endereco@exemplo.com.br", "senha": SENHA})
    assert r.status_code == 200 and r.json()["slug"] == novo
    auth._tentativas.clear()


def test_convite_nunca_preso_ao_email(monkeypatch):
    """On the server without e-mail set up there is no code; when the code's e-mail fails, the account is made without it."""
    auth._tentativas.clear()
    from app import plano
    c, slug = _psi("rita.semail@exemplo.com.br")
    monkeypatch.setenv("NAVID_2FA", "1")
    monkeypatch.setenv("FLY_APP_NAME", "navid-teste")
    monkeypatch.delenv("NAVID_SMTP_HOST", raising=False)
    pid = c.post("/api/patients", json={"nome": "Edu Sem Email", "telefone": "11987650014"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).post(f"/api/c/{slug}/convites/{tok}", json={"email": "edu.semail@exemplo.com.br", "senha": SENHA}).json() == {"ok": True}
    monkeypatch.setenv("NAVID_SMTP_HOST", "smtp.exemplo.com.br")
    monkeypatch.setattr(plano, "_mandar", lambda *a: False)  # the mail server down
    pid = c.post("/api/patients", json={"nome": "Lia Falhou", "telefone": "11987650015"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    p = TestClient(main.app)
    corpo = {"email": "lia.falhou@exemplo.com.br", "senha": SENHA}
    r = p.post(f"/api/c/{slug}/convites/{tok}", json=corpo).json()
    assert r["confirmar"] is True and r["enviado"] is False
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "pular": True}).json() == {"ok": True}
    # with the e-mail sent, "pular" does not skip the code
    monkeypatch.setattr(plano, "_mandar", lambda *a: True)
    pid = c.post("/api/patients", json={"nome": "Rui Chegou", "telefone": "11987650016"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    corpo = {"email": "rui.chegou@exemplo.com.br", "senha": SENHA}
    assert p.post(f"/api/c/{slug}/convites/{tok}", json=corpo).json()["enviado"] is True
    assert p.post(f"/api/c/{slug}/convites/{tok}", json={**corpo, "pular": True}).status_code == 422
    auth._tentativas.clear()


def test_trocar_a_senha_de_dentro(monkeypatch):
    auth._tentativas.clear()
    avisos = _avisos(monkeypatch)
    c, slug = _psi("rita.senha@exemplo.com.br")
    outro = TestClient(main.app)  # the same psychologist on another computer
    assert outro.post("/api/auth/entrar", json={"email": "rita.senha@exemplo.com.br", "senha": SENHA}).status_code == 200
    assert c.post("/api/conta/senha", json={"atual": "errada-123", "nova": "nova-senha-123"}).status_code == 422
    assert c.post("/api/conta/senha", json={"atual": SENHA, "nova": "curta"}).status_code == 422
    assert c.post("/api/conta/senha", json={"atual": SENHA, "nova": SENHA}).status_code == 422
    assert avisos == []
    assert c.post("/api/conta/senha", json={"atual": SENHA, "nova": "nova-senha-123"}).json() == {"ok": True}
    assert avisos == [("rita.senha@exemplo.com.br", "senha")]
    # this browser stays in, the other computer is out, and only the new password opens
    assert c.get("/api/patients").status_code == 200
    assert outro.get("/api/patients").status_code == 401
    anon = TestClient(main.app)
    assert anon.post("/api/auth/entrar", json={"email": "rita.senha@exemplo.com.br", "senha": SENHA}).status_code == 401
    assert anon.post("/api/auth/entrar", json={"email": "rita.senha@exemplo.com.br", "senha": "nova-senha-123"}).status_code == 200
    with db.usar(central.caminho(slug)):
        assert db.value("SELECT texto FROM historico WHERE acao = 'senha'") == "Trocou a senha."

    # a patient and a member of the team change their own too
    pid = c.post("/api/patients", json={"nome": "Lua Senha", "telefone": "11987650013"}).json()["id"]
    tok = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{tok}", json={"email": "lua.conta@exemplo.com.br", "senha": SENHA}).status_code == 200
    assert pac.post("/api/conta/senha", json={"atual": SENHA, "nova": "lua-nova-123"}).json() == {"ok": True}
    assert pac.get(f"/api/patients/{pid}").status_code == 200
    d = c.post("/api/colaboradores", json={"nome": "Téo Recepção", "email": "teo.recepcao@exemplo.com.br", "funcao": "recepcionista"}).json()
    m = TestClient(main.app)
    assert m.post(f"/api/c/{slug}/equipe/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    assert m.post("/api/conta/senha", json={"atual": SENHA, "nova": "teo-nova-123"}).json() == {"ok": True}
    assert [t for _, t in avisos] == ["senha", "senha", "senha"]
    assert TestClient(main.app).post("/api/conta/senha", json={"atual": SENHA, "nova": "x" * 12}).status_code == 401
    auth._tentativas.clear()


def test_avisos_de_esqueci_a_senha_e_do_aplicativo(monkeypatch):
    auth._tentativas.clear()
    avisos = _avisos(monkeypatch)
    monkeypatch.setenv("NAVID_CODIGOS_NA_TELA", "1")
    c, _ = _psi("rita.avisos@exemplo.com.br")
    r = TestClient(main.app).post("/api/auth/senha/pedir", json={"email": "rita.avisos@exemplo.com.br"}).json()
    assert TestClient(main.app).post("/api/auth/senha/trocar", json={"pedido": r["pedido"], "codigo": r["codigo"], "senha": "nova-senha-123"}).status_code == 200
    assert avisos == [("rita.avisos@exemplo.com.br", "senha_codigo")]
    assert c.get("/api/me").status_code == 401  # every login ended with the code
    c = TestClient(main.app)
    assert c.post("/api/auth/entrar", json={"email": "rita.avisos@exemplo.com.br", "senha": "nova-senha-123"}).status_code == 200
    segredo = c.post("/api/conta/2fa/iniciar", json={"senha": "nova-senha-123"}).json()["segredo"]
    assert c.post("/api/conta/2fa/ativar", json={"codigo": autenticador.codigo(segredo)}).status_code == 200
    assert avisos[-1] == ("rita.avisos@exemplo.com.br", "app_ligado")
    monkeypatch.setattr(autenticador, "_agora", lambda: 1_900_000_000.0)  # a later step: the same code can't be used twice
    assert c.post("/api/conta/2fa/desativar", json={"senha": "nova-senha-123", "codigo": autenticador.codigo(segredo, 1_900_000_000.0)}).status_code == 200
    assert avisos[-1] == ("rita.avisos@exemplo.com.br", "app_desligado")
    auth._tentativas.clear()


def test_alerta_de_risco_vai_para_o_email_sem_dizer_quem(monkeypatch):
    auth._tentativas.clear()
    saiu = []
    monkeypatch.setattr(envio, "mensagem", lambda destino, assunto, titulo, paragrafos, codigo=None: saiu.append((destino, assunto, titulo, paragrafos)) or True)
    c, slug = _psi("rita.risco@exemplo.com.br")
    pid = c.post("/api/patients", json={"nome": "Nina Risco", "telefone": "11987650014"}).json()["id"]
    assert c.post(f"/api/patients/{pid}/moods", json={"valor": 2}).status_code == 200
    with db.usar(central.caminho(slug)):
        logic.riscos_por_email()
        assert len(saiu) == 1
        destino, assunto, titulo, paragrafos = saiu[0]
        assert destino == "rita.risco@exemplo.com.br" and titulo == "Há um aviso de atenção na sua clínica"
        tudo = " ".join([assunto, titulo, *paragrafos])
        assert "Nina" not in tudo and "humor" not in tudo.lower()
        logic.riscos_por_email()  # each alert once
        assert len(saiu) == 1
    # a new one within half an hour waits for the next e-mail, with the ones that come meanwhile
    assert c.post(f"/api/patients/{pid}/moods", json={"valor": 1}).status_code == 200
    with db.usar(central.caminho(slug)):
        logic.riscos_por_email()
        assert len(saiu) == 1
        with db.tx() as t:
            t.execute("UPDATE alerts SET email_em = '2026-10-05T12:00:00' WHERE email_em IS NOT NULL")
        logic.riscos_por_email()
        assert len(saiu) == 2 and saiu[1][2] == "Há um aviso de atenção na sua clínica"
