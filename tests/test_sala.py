"""The session room (app/sala.py and the room's endpoints): when the patient may come in, the end that stays the end,
leaving on purpose, the psychologist's page told of the patient's arrival, the patient's own "stop" of the transcript,
sessions that did not happen, the timer to the second and the psychologist's personal notes kept out of the evolution."""
import time
from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import central, db, main, sala, transcricao

EMAIL = "sala@exemplo.com.br"
SLUG = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/554433", "email": EMAIL, "senha": "senha-forte-1"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        yield c


def _paciente(api, nome: str, abordagem: str = "") -> int:
    r = api.post("/api/patients", json={"nome": nome, "telefone": "11987654321", "demanda": "Ansiedade"})
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    if abordagem:
        with db.usar(central.caminho(SLUG["s"])), db.tx() as c:
            c.execute("UPDATE patients SET abordagem = ? WHERE id = ?", (abordagem, pid))
    return pid


def _sessao(api, pid: int, inicio: str, duracao: int = 50) -> int:
    r = api.post("/api/appointments", json={"patient_id": pid, "inicio": inicio, "duracao": duracao, "forcar": True})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def _entra(api, pid: int, email: str) -> TestClient:
    token = api.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    pac.__enter__()
    assert pac.post(f"/api/c/{SLUG['s']}/convites/{token}", json={"email": email, "senha": "senha-do-paciente"}).status_code == 200
    return pac


def _recusa(cliente, aid) -> int:
    with cliente.websocket_connect(f"/api/sala/{aid}/ws") as w:
        with pytest.raises(WebSocketDisconnect) as e:
            w.receive_json()
    return e.value.code


def test_janela_da_sala_passa_da_meia_noite():
    a = {"status": "agendada", "inicio": "2026-10-24T23:45", "duracao": 50, "iniciada_em": None, "encerrada_em": None}
    assert sala.sala_aberta(a, datetime(2026, 10, 24, 23, 40))           # on its day
    assert sala.sala_aberta(a, datetime(2026, 10, 25, 0, 20))            # past midnight, within the session
    assert sala.sala_aberta(a, datetime(2026, 10, 25, 1, 30))            # up to an hour after its end (00:35)
    assert not sala.sala_aberta(a, datetime(2026, 10, 25, 1, 40))
    assert sala.sala_aberta({**a, "iniciada_em": "2026-10-24T23:44:10"}, datetime(2026, 10, 25, 3, 0))  # while it runs
    # started and never ended (the tab closed): up to three hours past its length, not for days
    assert not sala.sala_aberta({**a, "iniciada_em": "2026-10-24T23:44:10"}, datetime(2026, 10, 25, 3, 40))
    assert not sala.sala_aberta({**a, "iniciada_em": "2026-10-24T23:44:10"}, datetime(2026, 10, 27, 9, 0))
    b = {**a, "inicio": "2026-10-25T00:05"}
    assert sala.sala_aberta(b, datetime(2026, 10, 24, 23, 56))           # ten minutes before, the evening before
    assert not sala.sala_aberta(b, datetime(2026, 10, 24, 23, 50))
    for fim in ({"status": "realizada"}, {"status": "cancelada"}, {"status": "faltou"}, {"encerrada_em": "2026-10-25T00:30:12"}):
        assert not sala.sala_aberta({**a, "iniciada_em": "2026-10-24T23:44", **fim}, datetime(2026, 10, 25, 0, 20))


def test_paciente_entra_depois_da_meia_noite_e_nunca_depois_do_fim(api, monkeypatch):
    pid = _paciente(api, "Beatriz Andrade")
    aid = _sessao(api, pid, "2026-10-05T23:45")
    pac = _entra(api, pid, "beatriz-sala@exemplo.com.br")
    try:
        monkeypatch.setenv("DIVA_NOW", "2026-10-06T00:10")
        with pac.websocket_connect(f"/api/sala/{aid}/ws") as w:
            assert w.receive_json()["tipo"] == "estado"
        # the psychologist ends it: a stale tab of the patient can't come back in (nor ring the psychologist's phone)
        assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": ""}).status_code == 200
        assert _recusa(pac, aid) == 4403
    finally:
        pac.__exit__(None, None, None)


def test_sala_de_espera_segue_a_regra_da_sala(api, monkeypatch):
    pid = _paciente(api, "Otávio Reis")
    aid = _sessao(api, pid, "2026-10-07T23:55")
    outra = _sessao(api, pid, "2026-10-15T16:00")
    pac = _entra(api, pid, "otavio-sala@exemplo.com.br")
    try:
        # past midnight, inside the session: the room lets the patient in, so the waiting room does too
        monkeypatch.setenv("DIVA_NOW", "2026-10-08T00:05")
        r = pac.patch(f"/api/appointments/{aid}", json={"status": "sala_espera"})
        assert r.status_code == 200 and r.json()["sala_espera_em"]
        r = pac.patch(f"/api/appointments/{outra}", json={"status": "sala_espera"})
        assert r.status_code == 409 and "não está aberta" in r.json()["detail"]
    finally:
        pac.__exit__(None, None, None)


def test_paciente_atrasado_espera_e_a_agenda_sabe(api, monkeypatch):
    """Late, past the planned end: the room is still open (sala.sala_aberta), so the waiting room records it and the
    psychologist's agenda shows the patient waiting; once the session is ended, it closes."""
    pid = _paciente(api, "Beatriz Atrasada")
    aid = _sessao(api, pid, "2026-10-09T13:56")
    pac = _entra(api, pid, "beatriz-atrasada@exemplo.com.br")
    try:
        monkeypatch.setenv("DIVA_NOW", "2026-10-09T14:51")
        r = pac.patch(f"/api/appointments/{aid}", json={"status": "sala_espera"})
        assert r.status_code == 200 and r.json()["sala_espera_em"] == "2026-10-09T14:51"
        assert [a["id"] for a in api.get("/api/overview").json()["sala_espera"]] == [aid]
        assert pac.patch(f"/api/appointments/{aid}", json={"status": "saiu_espera"}).status_code == 200
        # confirming or cancelling a session whose time is over still isn't the patient's
        assert pac.patch(f"/api/appointments/{aid}", json={"status": "confirmada"}).status_code == 409
        assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": ""}).status_code == 200
        r = pac.patch(f"/api/appointments/{aid}", json={"status": "sala_espera"})
        assert r.status_code == 409 and "não está aberta" in r.json()["detail"]
    finally:
        pac.__exit__(None, None, None)


def test_realizada_depois_do_horario_guarda_o_horario_da_sessao(api):
    # the prontuário's "Realizada" for a session nobody began in the room: its own hours, not the moment of the click
    pid = _paciente(api, "Rui Tavares")
    aid = _sessao(api, pid, "2026-10-02T15:00", duracao=45)
    assert api.post(f"/api/appointments/{aid}/encerrar", json={}).status_code == 200
    a = api.get(f"/api/appointments/{aid}").json()
    assert (a["iniciada_em"], a["encerrada_em"], a["status"]) == ("2026-10-02T15:00:00", "2026-10-02T15:45:00", "realizada")


def test_quem_sai_de_proposito_avisa_e_a_pagina_da_psicologa_sabe_quem_chegou(api, monkeypatch):
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T14:55")
    pid = _paciente(api, "Rafael Souza")
    aid = _sessao(api, pid, "2026-10-05T15:00")
    pac = _entra(api, pid, "rafael-sala@exemplo.com.br")
    try:
        with api.websocket_connect(f"/api/sala/{aid}/ws?vigiar=1") as vigia:
            assert vigia.receive_json() == {"tipo": "estado", "papel": "psi", "outro": False, "vigia": True}
            with pac.websocket_connect(f"/api/sala/{aid}/ws") as eu:
                assert eu.receive_json()["outro"] is False                       # the page that only listens is not "in the room"
                assert vigia.receive_json() == {"tipo": "chegou", "papel": "pac"}
                with api.websocket_connect(f"/api/sala/{aid}/ws") as psi:
                    assert psi.receive_json()["outro"] is True
                    assert eu.receive_json() == {"tipo": "chegou", "papel": "psi"}
                    eu.send_json({"tipo": "tchau"})                              # left on purpose: passed on at once
                    assert psi.receive_json() == {"tipo": "tchau", "de": "pac"}
            assert vigia.receive_json() == {"tipo": "saiu", "papel": "pac"}
        # a patient can't listen in the psychologist's way
        with pac.websocket_connect(f"/api/sala/{aid}/ws?vigiar=1") as w:
            assert w.receive_json()["papel"] == "pac"
    finally:
        pac.__exit__(None, None, None)


def test_sala_responde_ping_e_ignora_mensagem_torta(api, monkeypatch):
    """The page checks its socket is alive; a message of another shape never closes the room."""
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T17:55")
    pid = _paciente(api, "Sofia Prado")
    aid = _sessao(api, pid, "2026-10-05T18:00")
    pac = _entra(api, pid, "sofia-sala@exemplo.com.br")
    try:
        with pac.websocket_connect(f"/api/sala/{aid}/ws") as eu:
            assert eu.receive_json()["tipo"] == "estado"                          # always the first message
            eu.send_json({"tipo": ["oferta"]})
            eu.send_json([1, 2])
            eu.send_json({"tipo": "ping"})
            assert eu.receive_json() == {"tipo": "pong"}
            with api.websocket_connect(f"/api/sala/{aid}/ws") as psi:
                assert psi.receive_json()["outro"] is True
                assert eu.receive_json() == {"tipo": "chegou", "papel": "psi"}
    finally:
        pac.__exit__(None, None, None)


def test_paciente_para_a_transcricao_desta_sessao_pela_chamada(api, monkeypatch):
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T16:00")
    pid = _paciente(api, "Nina Rocha")
    aid = _sessao(api, pid, "2026-10-05T16:00")
    assert api.put("/api/transcricao", json={"ativa": True, "aceito": True}).status_code == 200
    assert api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True}).status_code == 200
    pac = _entra(api, pid, "nina-sala@exemplo.com.br")
    try:
        api.post(f"/api/appointments/{aid}/iniciar", json={})
        tid = api.post(f"/api/appointments/{aid}/transcricao", json={}).json()["id"]

        def ativa():
            with db.usar(central.caminho(SLUG["s"])):
                return db.value("SELECT ativa FROM transcricoes WHERE id = ?", tid)
        with api.websocket_connect(f"/api/sala/{aid}/ws") as psi:
            psi.receive_json()
            with pac.websocket_connect(f"/api/sala/{aid}/ws") as eu:
                eu.receive_json()
                psi.receive_json()
                eu.send_json({"tipo": "transcricao", "ativo": False, "pedido": True, "retirada": False})
                for _ in range(200):                                              # stopped by the server, not only by the other screen
                    if ativa() == 0:
                        break
                    time.sleep(0.02)
                assert ativa() == 0
                time.sleep(0.2)  # two test clients are two event loops: read the message once it has arrived
                assert psi.receive_json()["pedido"] is True
        # it holds for this session: the psychologist's screen says why, and resuming is refused
        assert "pediu para parar" in api.get(f"/api/appointments/{aid}").json()["transcricao"]["motivo"]
        r = api.post(f"/api/appointments/{aid}/transcricao", json={})
        assert r.status_code == 409 and "pediu para parar" in r.json()["detail"]
        with db.usar(central.caminho(SLUG["s"])):                             # the authorization itself stays, for the next ones
            assert transcricao.consentimento(pid) and transcricao.pode_transcrever(pid) is None
    finally:
        api.put("/api/transcricao", json={"ativa": False})
        pac.__exit__(None, None, None)


def test_sessao_desmarcada_ou_encerrada_nao_comeca_nem_encerra(api, monkeypatch):
    pid = _paciente(api, "Diego Ramos")
    cancelada, falta, feita = (_sessao(api, pid, f"2026-10-0{d}T10:00") for d in (6, 7, 8))
    api.patch(f"/api/appointments/{cancelada}", json={"status": "cancelada"})
    monkeypatch.setenv("DIVA_NOW", "2026-10-07T11:00")  # a no-show is recorded only once the session's time has passed
    assert api.patch(f"/api/appointments/{falta}", json={"status": "faltou"}).status_code == 200
    for aid in (cancelada, falta):
        for acao in ("iniciar", "encerrar"):
            r = api.post(f"/api/appointments/{aid}/{acao}", json={})
            assert r.status_code == 409, (aid, acao)
    with db.usar(central.caminho(SLUG["s"])):
        assert db.value("SELECT iniciada_em FROM appointments WHERE id = ?", cancelada) is None
    assert api.post(f"/api/appointments/{feita}/iniciar", json={}).status_code == 200
    assert api.post(f"/api/appointments/{feita}/encerrar", json={"nota": "Falou do trabalho."}).status_code == 200
    r = api.post(f"/api/appointments/{feita}/iniciar", json={})
    assert r.status_code == 409 and "encerrada" in r.json()["detail"]


def test_inicio_e_fim_guardados_com_segundos(api, monkeypatch):
    pid = _paciente(api, "Marina Lopes")
    aid = _sessao(api, pid, "2026-10-09T10:00")
    monkeypatch.setenv("DIVA_NOW", "2026-10-09T10:00:37")
    assert api.post(f"/api/appointments/{aid}/iniciar", json={}).json()["iniciada_em"] == "2026-10-09T10:00:37"
    monkeypatch.setenv("DIVA_NOW", "2026-10-09T10:50:05")
    api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Tudo certo."})
    a = api.get(f"/api/appointments/{aid}").json()
    assert (a["iniciada_em"], a["encerrada_em"], a["status"]) == ("2026-10-09T10:00:37", "2026-10-09T10:50:05", "realizada")
    assert a["evolucao"] == {"data": "2026-10-09", "rascunho": 0}


def test_sessao_encerrada_sem_querer_reabre_por_algumas_horas(api, monkeypatch):
    """The wrong button: the session comes back in progress, the room opens again, and closing it again makes no second
    evolution. Hours later, or a session never begun in the room, it does not reopen."""
    pid = _paciente(api, "Otávio Reis")
    aid = _sessao(api, pid, "2026-10-17T10:00")
    monkeypatch.setenv("DIVA_NOW", "2026-10-17T10:02")
    api.post(f"/api/appointments/{aid}/iniciar", json={})
    monkeypatch.setenv("DIVA_NOW", "2026-10-17T10:20")
    api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Falou da mudança."})
    monkeypatch.setenv("DIVA_NOW", "2026-10-17T10:21")
    r = api.post(f"/api/appointments/{aid}/retomar", json={})
    assert r.status_code == 200 and r.json()["status"] == "andamento" and r.json()["encerrada_em"] is None
    with db.usar(central.caminho(SLUG["s"])):
        a = db.row("SELECT * FROM appointments WHERE id = ?", aid)
        assert sala.sala_aberta(a, db.now())
        assert a["rascunho"] == "Falou da mudança."        # the room's notes come back: what is typed next joins them
    monkeypatch.setenv("DIVA_NOW", "2026-10-17T10:52")
    api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Falou da mudança.\nCombinamos a tarefa."})
    notas = [n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid]
    assert len(notas) == 1 and "Combinamos a tarefa" in notas[0]["texto"] and notas[0]["texto"].count("Falou da mudança") == 1
    assert api.get(f"/api/appointments/{aid}").json()["iniciada_em"] == "2026-10-17T10:02:00"
    # a tab left open closing it again with other notes: refused in words, the evolution stays
    r = api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Só isto."})
    assert r.status_code == 409 and "já foi encerrada" in r.json()["detail"]
    assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": "Falou da mudança.\nCombinamos a tarefa."}).status_code == 200  # a retry
    monkeypatch.setenv("DIVA_NOW", "2026-10-17T14:00")
    r = api.post(f"/api/appointments/{aid}/retomar", json={})
    assert r.status_code == 409 and "3 horas" in r.json()["detail"]
    nunca = _sessao(api, pid, "2026-10-18T10:00")
    assert api.post(f"/api/appointments/{nunca}/retomar", json={}).status_code == 409


def test_notas_pessoais_ficam_fora_da_evolucao(api):
    pid = _paciente(api, "Nádia Freitas", "psicanalise")
    aid = _sessao(api, pid, "2026-10-10T10:00")
    api.post(f"/api/appointments/{aid}/iniciar", json={})
    sala_ = ("Material trazido: sonho com a casa da avó.\n"
             "Notas pessoais (contratransferência): senti sono, irritação com o atraso.\nLembrei da minha análise.\n"
             "Intervenções: pontuei a repetição.")
    r = api.post(f"/api/appointments/{aid}/encerrar", json={"nota": sala_}).json()
    assert r == {"ok": True, "nota": True, "evolucao": True, "pessoais": True}
    evolucao = next(n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == aid)["texto"]
    assert "sonho com a casa da avó" in evolucao and "pontuei a repetição" in evolucao
    assert "irritação" not in evolucao and "minha análise" not in evolucao and "Notas pessoais" not in evolucao
    a = api.get(f"/api/appointments/{aid}").json()
    assert a["notas_pessoais"] == "senti sono, irritação com o atraso.\nLembrei da minha análise."
    with db.usar(central.caminho(SLUG["s"])):                             # kept encrypted, never in clear
        guardado = db.value("SELECT valor FROM meta WHERE chave = ?", f"sala:pessoal:{aid}")
    assert guardado and "irritação" not in guardado
    # closing again (a retry) does not add the same part twice
    assert api.post(f"/api/appointments/{aid}/encerrar", json={"nota": sala_}).status_code == 200
    assert api.get(f"/api/appointments/{aid}").json()["notas_pessoais"] == "senti sono, irritação com o atraso.\nLembrei da minha análise."
    # only personal notes: no evolution at all
    so = _sessao(api, pid, "2026-10-11T10:00")
    r = api.post(f"/api/appointments/{so}/encerrar", json={"nota": "Notas pessoais: cansada hoje."}).json()
    assert (r["nota"], r["evolucao"], r["pessoais"]) == (False, False, True)
    # a heading typed with no colon, the way the room warns about it, stays out too
    sem = _sessao(api, pid, "2026-10-12T10:00")
    api.post(f"/api/appointments/{sem}/encerrar", json={"nota": "Falou do trabalho.\nNotas pessoais\nSenti irritação hoje."})
    evolucao = next(n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == sem)["texto"]
    assert evolucao == "Falou do trabalho."
    assert api.get(f"/api/appointments/{sem}").json()["notas_pessoais"] == "Senti irritação hoje."
    # the evolution opened in the prontuário during the session starts from the room's notes without the personal part,
    # which still reaches the personal notes when the room closes
    meio = _sessao(api, pid, "2026-10-13T10:00")
    api.post(f"/api/appointments/{meio}/iniciar", json={})
    assert api.patch(f"/api/appointments/{meio}", json={"rascunho": "Material trazido: briga com o chefe.\nNotas pessoais: me vi no lugar dela."}).status_code == 200
    n = api.post(f"/api/patients/{pid}/notes", json={"appointment_id": meio, "rascunho": True}).json()
    assert n["texto"] == "Material trazido: briga com o chefe."
    r = api.post(f"/api/appointments/{meio}/encerrar", json={}).json()
    assert r["pessoais"] is True and api.get(f"/api/appointments/{meio}").json()["notas_pessoais"] == "me vi no lugar dela."
    evolucao = next(n for n in api.get(f"/api/patients/{pid}").json()["notas"] if n["appointment_id"] == meio)["texto"]
    assert evolucao == "Material trazido: briga com o chefe."


def test_separar_notas_pessoais():
    titulos = ["Material trazido: ", "Transferência: ", "Notas pessoais (contratransferência): "]
    assert sala.separar_pessoais("Material trazido: x\nNotas pessoais (contratransferência): y\nz\nTransferência: w", titulos) == \
        ("Material trazido: x\nTransferência: w", "y\nz")
    assert sala.separar_pessoais("Só a evolução.", titulos) == ("Só a evolução.", "")
    assert sala.separar_pessoais("notas pessoais:\nfica comigo", []) == ("", "fica comigo")
    # the heading alone on its line, with or without a parenthesis: no colon needed
    assert sala.separar_pessoais("Falou do trabalho.\nNotas pessoais\nSenti irritação hoje.", titulos) == ("Falou do trabalho.", "Senti irritação hoje.")
    assert sala.separar_pessoais("x\n  Notas pessoais (contratransferência)  \ny\nTransferência: w", titulos) == ("x\nTransferência: w", "y")
    # a sentence that only mentions them is not a heading (the room does not warn about it either)
    assert sala.separar_pessoais("Notas pessoais do paciente estão no diário.", titulos) == ("Notas pessoais do paciente estão no diário.", "")


def test_saude_e_sala_dizem_se_ha_retransmissao(monkeypatch):
    """Without a TURN relay two devices on strict networks never meet: the health check and the room's first message say
    whether one is set up, and a relay that gave no credentials (Cloudflare without an answer) counts as none."""
    from fastapi.testclient import TestClient
    from app import main, sala
    for k in ("NAVID_TURN_URL", "NAVID_TURN_CLOUDFLARE_ID"):
        monkeypatch.delenv(k, raising=False)
    with TestClient(main.app) as c:
        assert c.get("/api/health").json()["retransmissao"] is False
        monkeypatch.setenv("NAVID_TURN_URL", "turn:turn.exemplo.com.br:3478")
        monkeypatch.setenv("NAVID_TURN_SECRET", "segredo")
        assert c.get("/api/health").json()["retransmissao"] is True
    assert sala.tem_retransmissao(sala.ice_servers("x-psi"))
    monkeypatch.delenv("NAVID_TURN_URL")
    monkeypatch.setenv("NAVID_TURN_CLOUDFLARE_ID", "id")
    monkeypatch.setattr(sala, "_turn_cloudflare", lambda: [])
    assert sala.retransmissao_configurada() and not sala.tem_retransmissao(sala.ice_servers("x-pac"))


def test_turn_da_cloudflare_vai_com_o_nome_do_navid(monkeypatch):
    """Cloudflare answers 403 (error 1010) to urllib's own User-Agent: the relay's credentials must be asked for with
    Navid's name, or no call ever gets a relay. Every other call out gets that name too (main.py)."""
    import io, json as _json, urllib.request
    from app import main, sala  # noqa: F401  (main installs the default name)
    pedidos = []

    class Resposta(io.BytesIO):
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def falso(req, timeout=None):
        pedidos.append(req)
        return Resposta(_json.dumps({"iceServers": [{"urls": ["stun:stun.cloudflare.com:3478"]},
                                                   {"urls": ["turn:turn.cloudflare.com:3478", "turn:turn.cloudflare.com:53"], "username": "u", "credential": "c"}]}).encode())
    monkeypatch.setenv("NAVID_TURN_CLOUDFLARE_ID", "id")
    monkeypatch.setenv("NAVID_TURN_CLOUDFLARE_TOKEN", "tk")
    monkeypatch.setattr(sala.urllib.request, "urlopen", falso)
    ice = sala._turn_cloudflare()
    assert ice == [{"urls": ["turn:turn.cloudflare.com:3478"], "username": "u", "credential": "c"}]  # port 53 left out
    assert pedidos[0].get_header("User-agent", "").startswith("Navid/")
    assert any(n == "User-Agent" and v.startswith("Navid/") for n, v in urllib.request._opener.addheaders)  # the default for every call out
