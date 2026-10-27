"""Excluir um paciente (app/exclusao.py): a record with nothing in it goes entirely; one with a history is archived,
kept for the CFP's 5 years after the last record, out of every list, read only, and only for the psychologist."""
import io
import zipfile

from fastapi.testclient import TestClient

from app import central, db, main

SENHA = "segredo123"
PAC_SENHA = "paciente-123"


def _consultorio(c: TestClient, email: str) -> str:
    assert c.post("/api/auth/criar-consultorio", json={"nome": "Lara Exclusão", "email": email, "senha": SENHA}).status_code == 200
    return c.get("/api/auth/estado").json()["user"]["slug"]


def _paciente(c: TestClient, slug: str, nome: str, email: str) -> int:
    """A patient with the app's account made."""
    pid = c.post("/api/patients", json={"nome": nome, "telefone": "11987654321"}).json()["id"]
    token = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    assert TestClient(main.app).post(f"/api/c/{slug}/convites/{token}", json={"email": email, "senha": PAC_SENHA}).status_code == 200
    return pid


def _no(slug: str):
    return db.usar(central.caminho(slug))


def test_sem_historico_apaga_tudo_e_some():
    with TestClient(main.app) as c:
        slug = _consultorio(c, "lara.exclusao1@exemplo.com.br")
        pid = _paciente(c, slug, "Otávio Sem Sessão", "otavio.sem@teste.com")
        outro = c.post("/api/patients", json={"nome": "Paula Fica", "telefone": "11987654322"}).json()["id"]
        # a session ahead (with its charge) is no history: it never happened
        assert c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-20T10:00"}).status_code == 200
        assert c.post("/api/charges", json={"patient_id": pid, "valor": 150, "descricao": "Avulsa"}).status_code == 200
        ex = c.get(f"/api/patients/{pid}/exclusao").json()
        assert ex["modo"] == "apagar" and ex["motivos"] == [] and ex["guardar_ate"] is None and ex["acesso"] is True and ex["futuras"] == 1
        assert c.delete(f"/api/patients/{pid}?modo=apagar").json() == {"modo": "apagar"}
        assert c.get(f"/api/patients/{pid}").status_code == 404
        with _no(slug):
            for tabela in ("appointments", "charges", "invites", "users", "outbox", "tasks", "alerts"):
                assert not db.value(f"SELECT COUNT(*) FROM {tabela} WHERE patient_id = ?", pid), tabela
            atividade = [r["texto"] for r in db.rows("SELECT texto FROM activity")]
            assert "Excluiu um cadastro sem atendimentos." in atividade
            assert not any("Otávio Sem Sessão" in t for t in atividade)  # nothing names them any more
            assert db.value("SELECT nome FROM patients WHERE id = ?", outro) == "Paula Fica"
        # the app's login is gone with them, everywhere
        assert central.consultorios_do_email("otavio.sem@teste.com") == []
        r = TestClient(main.app).post("/api/auth/entrar", json={"email": "otavio.sem@teste.com", "senha": PAC_SENHA, "slug": slug})
        assert r.status_code == 401


def test_com_historico_arquiva_guarda_e_desarquiva():
    with TestClient(main.app) as c:
        slug = _consultorio(c, "lara.exclusao2@exemplo.com.br")
        pid = _paciente(c, slug, "Beatriz Histórico", "beatriz.hist@teste.com")
        passada = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-09-28T10:00", "realizada": True}).json()["ids"][0]
        futura = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-19T10:00"}).json()["ids"][0]
        with _no(slug), db.tx() as t:
            t.execute("UPDATE appointments SET status = 'realizada' WHERE id = ?", (passada,))
        assert c.post(f"/api/patients/{pid}/notes", json={"texto": "Primeira sessão, demanda de ansiedade.", "appointment_id": passada,
                                                          "data": "2026-09-28"}).status_code == 200
        pago = c.post("/api/charges", json={"patient_id": pid, "valor": 200, "descricao": "Sessão de setembro", "pago": True,
                                            "pago_em": "2026-09-28", "forma": "pix"})
        assert pago.status_code == 200, pago.text
        with _no(slug):
            ultimo = db.value("SELECT MAX(substr(d, 1, 10)) FROM (SELECT criada_em d FROM notes WHERE patient_id = ? UNION ALL "
                              "SELECT pago_em FROM charges WHERE patient_id = ?)", pid, pid)
            abertas = db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ? AND pago_em IS NULL AND cancelada_em IS NULL", pid)
        assert abertas >= 1  # the session ahead has its charge
        ex = c.get(f"/api/patients/{pid}/exclusao").json()
        assert ex["modo"] == "arquivar" and ex["acesso"] is True and ex["futuras"] == 1
        assert "1 sessão realizada" in ex["motivos"] and "1 pagamento registrado" in ex["motivos"]
        assert any("evolu" in m for m in ex["motivos"])
        assert ex["ultimo_registro"] == ultimo == "2026-10-05"
        assert ex["guardar_ate"] == "2031-10-05"  # 5 years after the last record
        # what the screen showed no longer holds: refused, never a hard delete of a record
        assert c.delete(f"/api/patients/{pid}?modo=apagar").status_code == 409
        r = c.delete(f"/api/patients/{pid}?modo=arquivar")
        assert r.status_code == 200 and r.json() == {"modo": "arquivar", "guardar_ate": "2031-10-05"}

        # out of the lists and the agenda ahead, in Arquivados
        assert pid not in [p["id"] for p in c.get("/api/patients").json()]
        arq = c.get("/api/patients/arquivados").json()
        assert [a["id"] for a in arq] == [pid] and arq[0]["guardar_ate"] == "2031-10-05" and arq[0]["status_antes"] == "ativo"
        ag = c.get("/api/appointments", params={"inicio": "2026-10-06T00:00", "fim": "2026-11-30T00:00"}).json()["sessoes"]
        assert all(a["patient_id"] != pid for a in ag)
        # the record stays, read only
        p = c.get(f"/api/patients/{pid}").json()
        assert p["status"] == "arquivado" and p["guardar_ate"] == "2031-10-05" and "acesso_encerrado" not in p
        assert [n["texto"] for n in p["notas"]] == ["Primeira sessão, demanda de ansiedade."]
        assert [s["id"] for s in p["sessoes"]] == [passada] and futura not in [s["id"] for s in p["sessoes"]]
        assert any(ch["pago_em"] and ch["valor"] == 200 for ch in p["cobrancas"])
        assert all(ch["pago_em"] or ch["cancelada_em"] for ch in p["cobrancas"])  # nothing left open
        assert p["acesso"]["estado"] == "sem"
        for r in (c.post(f"/api/patients/{pid}/notes", json={"texto": "x", "avulsa": True}),
                  c.patch(f"/api/patients/{pid}", json={"telefone": "11987654333"}),
                  c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-26T10:00"}),
                  c.post("/api/charges", json={"patient_id": pid, "valor": 100, "descricao": "Nova"})):
            assert r.status_code == 409, r.text
        assert c.delete(f"/api/patients/{pid}").status_code == 409  # already archived: kept until guardar_ate
        # the money already received still counts in the finance
        assert any(ch["patient_id"] == pid and ch["pago_em"] for ch in c.get("/api/charges").json())
        # the export has them, with the date to keep until
        z = zipfile.ZipFile(io.BytesIO(c.get("/api/exportar").content))
        csv = z.read("pacientes.csv").decode("utf-8-sig")
        assert "Beatriz Histórico" in csv and "arquivado" in csv and "2031-10-05" in csv
        assert any(n.startswith(f"prontuarios/{pid}-") for n in z.namelist())

        # the app: no account, and the door says why (only with the right password)
        assert central.consultorios_do_email("beatriz.hist@teste.com") == []
        porta = TestClient(main.app)
        r = porta.post("/api/auth/entrar", json={"email": "beatriz.hist@teste.com", "senha": PAC_SENHA, "slug": slug})
        assert r.status_code == 403 and "Seu acesso foi encerrado pela clínica" in r.json()["detail"]
        assert porta.post("/api/auth/entrar", json={"email": "beatriz.hist@teste.com", "senha": "outra-senha-1", "slug": slug}).status_code == 401
        # nothing more goes out to them
        with _no(slug), db.tx() as t:
            from app import logic
            logic.enviar(t, pid, "WhatsApp", "Oi", "Teste", "manual")
        with _no(slug):
            assert not db.value("SELECT 1 FROM outbox WHERE patient_id = ? AND texto = 'Teste'", pid)

        # back from the archive, to where it was
        assert c.post(f"/api/patients/{pid}/desarquivar", json={}).json() == {"ok": True, "status": "ativo"}
        assert pid in [p["id"] for p in c.get("/api/patients").json()]
        assert c.get("/api/patients/arquivados").json() == []
        assert c.patch(f"/api/patients/{pid}", json={"telefone": "11987654333"}).status_code == 200
        assert c.post(f"/api/patients/{pid}/desarquivar", json={}).status_code == 409


def test_alta_continua_e_status_arquivado_nao_vem_pelo_patch():
    with TestClient(main.app) as c:
        _consultorio(c, "lara.exclusao3@exemplo.com.br")
        pid = c.post("/api/patients", json={"nome": "Caio Alta", "telefone": "11987654321"}).json()["id"]
        assert c.patch(f"/api/patients/{pid}", json={"status": "arquivado"}).status_code == 422
        assert c.post(f"/api/patients/{pid}/notes", json={"texto": "Contato por telefone.", "avulsa": True}).status_code == 200
        assert c.patch(f"/api/patients/{pid}", json={"status": "alta", "alta_mensagem": "Foi um prazer."}).json()["status"] == "alta"
        # with a record, excluding archives, and "Desarquivar" brings back the discharge
        assert c.get(f"/api/patients/{pid}/exclusao").json()["modo"] == "arquivar"
        assert c.delete(f"/api/patients/{pid}?modo=arquivar").status_code == 200
        assert c.post(f"/api/patients/{pid}/desarquivar", json={}).json()["status"] == "alta"


def _membro(c: TestClient, slug: str, email: str) -> TestClient:
    d = c.post("/api/colaboradores", json={"nome": "Nina Secretária", "email": email, "funcao": "secretario"}).json()
    m = TestClient(main.app)
    assert m.post(f"/api/c/{slug}/equipe/{d['token']}", json={"senha": SENHA, "termo": True}).status_code == 200
    return m


def test_equipe_nunca_exclui_nem_ve_arquivados():
    with TestClient(main.app) as c:
        slug = _consultorio(c, "lara.exclusao4@exemplo.com.br")
        pid = c.post("/api/patients", json={"nome": "Davi Equipe", "telefone": "11987654321"}).json()["id"]
        pid2 = c.post("/api/patients", json={"nome": "Elisa Equipe", "telefone": "11987654322"}).json()["id"]
        m = _membro(c, slug, "nina.secretaria@exemplo.com.br")
        assert m.get(f"/api/patients/{pid}").status_code == 200  # the sign-up, with pacientes_ver
        assert m.get(f"/api/patients/{pid}/exclusao").status_code == 403
        assert m.delete(f"/api/patients/{pid}").status_code == 403
        assert m.get("/api/patients/arquivados").status_code == 403
        assert c.get(f"/api/patients/{pid}").status_code == 200  # nothing happened
        # an archived patient is the psychologist's only
        assert c.post(f"/api/patients/{pid2}/notes", json={"texto": "Contato por telefone.", "avulsa": True}).status_code == 200
        assert c.delete(f"/api/patients/{pid2}?modo=arquivar").status_code == 200
        assert m.get(f"/api/patients/{pid2}").status_code == 404
        assert pid2 not in [p["id"] for p in m.get("/api/patients").json()]
        assert m.post(f"/api/patients/{pid2}/desarquivar", json={}).status_code == 403


def test_limpeza_dos_arquivados_vencidos_so_quando_ligada(monkeypatch):
    from app import exclusao
    with TestClient(main.app) as c:
        slug = _consultorio(c, "lara.exclusao5@exemplo.com.br")
        pid = c.post("/api/patients", json={"nome": "Fábio Antigo", "telefone": "11987654321"}).json()["id"]
        assert c.post(f"/api/patients/{pid}/notes", json={"texto": "Registro antigo.", "avulsa": True}).status_code == 200
        assert c.delete(f"/api/patients/{pid}?modo=arquivar").status_code == 200
        with _no(slug):
            with db.tx() as t:
                t.execute("UPDATE patients SET guardar_ate = '2026-10-01' WHERE id = ?", (pid,))
            monkeypatch.delenv("NAVID_APAGAR_ARQUIVADOS", raising=False)
            assert exclusao.apagar_vencidos() == 0 and db.value("SELECT 1 FROM patients WHERE id = ?", pid)  # off by default
            monkeypatch.setenv("NAVID_APAGAR_ARQUIVADOS", "1")
            assert exclusao.apagar_vencidos() == 1
            assert not db.value("SELECT 1 FROM patients WHERE id = ?", pid) and not db.value("SELECT 1 FROM notes WHERE patient_id = ?", pid)
