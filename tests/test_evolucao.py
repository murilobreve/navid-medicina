"""Transcripts of sessions on Google Meet and the AI's draft of the evolution: both need the patient's authorization
with the new terms, the draft never carries the patient's name, it is kept encrypted with the transcript, and a
consultório has a monthly limit. The model is replaced by a fake."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import abordagens, central, db, evolucao, ia, main, transcricao

from . import exemplo

SLUG: dict[str, str] = {}
NOME_PACIENTE = "Beatriz Quintanilha"

FALA = [("psi", 1000, "Como foi a sua semana desde a última vez?"),
        ("pac", 6000, "Foi difícil. Briguei com a minha mãe de novo e fiquei sem dormir duas noites."),
        ("pac", 21000, "Fiz o registro de pensamentos que a gente combinou, mas só em dois dias."),
        ("psi", 36000, "Vamos olhar juntas um desses registros. O que passou pela sua cabeça na hora da briga?"),
        ("pac", 51000, "Que eu nunca faço nada certo. Às vezes penso que seria melhor sumir."),
        ("psi", 66000, "Obrigada por me contar. Quando você diz sumir, o que quer dizer?"),
        ("pac", 81000, "Sair de casa, não morrer. Mas fico muito cansada.")]


def boa(**mudar) -> dict:
    d = {"evolucao": "Humor e ponte com a última sessão: Paciente relatou semana difícil — conflito com a mãe e insônia.\n"
                     "Revisão da tarefa: Registro de pensamentos feito em dois dias.",
         "temas": ["Conflito com a mãe", "Sono"], "proxima": ["Retomar o registro de pensamentos"],
         "combinados": ["Registro de pensamentos diário"],
         "atencao": [{"trecho": "seria melhor sumir", "motivo": "fala sobre sumir; paciente esclareceu que não é morrer"}],
         "aviso": ""}
    d.update(mudar)
    return d


def resposta(dados, modelo: str = evolucao.MODELO, stop: str = "end_turn"):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(dados))], stop_reason=stop, model=modelo,
                           stop_details=SimpleNamespace(category="general_harms") if stop == "refusal" else None,
                           usage=SimpleNamespace(input_tokens=9000, output_tokens=1500, cache_read_input_tokens=0, cache_creation_input_tokens=0))


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "crp": "06/112233", "email": "evolucao@exemplo.com.br",
                                                        "senha": "senha-forte-1", "nome_consultorio": "Consultório Helena Duarte"})
        assert r.status_code == 200
        SLUG["s"] = r.json()["slug"]
        with no_consultorio():
            exemplo.preencher()
        yield c


@pytest.fixture
def claude(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    chamadas: list[dict] = []
    fila: list = []

    def enviar(**kw):
        chamadas.append(kw)
        item = fila.pop(0) if fila else boa()
        return resposta({}, kw["model"], "refusal") if item == "recusa" else resposta(item, kw["model"])
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(chamadas=chamadas, fila=fila)


def no_consultorio():
    return db.usar(central.caminho(SLUG["s"]))


def sessao() -> tuple[int, int]:
    """A session that happened, of a patient renamed so a leak of the name would show."""
    with no_consultorio():
        aid, pid = db.row("SELECT id, patient_id FROM appointments WHERE status = 'realizada' AND id NOT IN "
                          "(SELECT appointment_id FROM transcricoes) ORDER BY inicio DESC LIMIT 1").values()
        with db.tx() as c:
            c.execute("UPDATE patients SET nome = ? WHERE id = ?", (NOME_PACIENTE, pid))
    return aid, pid


def consentir(pid: int, versao: str) -> None:
    with no_consultorio():
        with db.tx() as c:
            c.execute("DELETE FROM consentimentos WHERE patient_id = ?", (pid,))
            c.execute("INSERT INTO consentimentos (patient_id, tipo, versao, via, registrado_por, aceito_em) "
                      "VALUES (?, 'transcricao', ?, 'app', 'teste', '2026-10-01T10:00')", (pid, versao))


def transcrever(api, aid: int, meet: bool = False) -> int:
    r = api.post(f"/api/appointments/{aid}/transcricao", json={"meet": meet})
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    for quem, t_ms, texto in FALA:
        assert api.post(f"/api/transcricoes/{tid}/trechos", json={"quem": quem, "t_ms": t_ms, "texto": texto}).status_code == 200
    return tid


def test_an_old_term_must_be_accepted_again(api):
    aid, pid = sessao()
    with no_consultorio():
        with db.tx() as c:
            c.execute("UPDATE profile SET transcricao = ? WHERE id = 1",
                      (json.dumps({"ativa": True, "aceite_em": "2026-10-01T10:00", "versao": "2026-10", "motor": "navegador"}),))
    consentir(pid, transcricao.VERSAO_PACIENTE)
    r = api.post(f"/api/appointments/{aid}/transcricao", json={})
    assert r.status_code == 409 and "termo" in r.json()["detail"]
    cfg = api.put("/api/transcricao", json={"ativa": True, "aceito": True}).json()
    assert cfg["versao"] == transcricao.VERSAO and any("Google Meet" in t for t in cfg["termo"]) and any("IA" in t for t in cfg["termo_paciente"])
    assert api.post(f"/api/appointments/{aid}/transcricao", json={}).status_code == 200


def test_meet_needs_the_new_authorization_and_the_server(api, monkeypatch):
    api.put("/api/transcricao", json={"ativa": True, "aceito": True})
    aid, pid = sessao()
    consentir(pid, "2026-10")                                      # the old term: the Navid room yes, Meet no
    sala = api.get(f"/api/appointments/{aid}").json()["transcricao"]
    assert sala["motivo"] is None and "renovar" in sala["motivo_meet"]
    assert api.post(f"/api/appointments/{aid}/transcricao", json={"meet": True}).status_code == 409
    info = api.get(f"/api/patients/{pid}").json()["transcricao"]
    assert info["autorizada"] and not info["termo_novo"]
    # renewing (the patient in the app, or a signed paper term) takes the new version
    api.post(f"/api/patients/{pid}/transcricao/consentimento", json={"aceito": True})
    assert api.get(f"/api/patients/{pid}").json()["transcricao"]["termo_novo"]
    monkeypatch.setattr(transcricao, "motor_servidor", lambda: None)
    r = api.post(f"/api/appointments/{aid}/transcricao", json={"meet": True})
    assert r.status_code == 409 and "servidor" in r.json()["detail"]
    monkeypatch.setattr(transcricao, "motor_servidor", lambda: "local")
    r = api.post(f"/api/appointments/{aid}/transcricao", json={"meet": True}).json()
    assert r["motor"] == "servidor"                                  # whatever the consultório's own setting
    with no_consultorio():
        assert db.value("SELECT via FROM transcricoes WHERE id = ?", r["id"]) == "meet"
        assert "pelo Google Meet" in db.value("SELECT texto FROM activity ORDER BY id DESC LIMIT 1")
    assert api.get(f"/api/patients/{pid}").json()["transcricao"]["agora"] == [aid]     # the patient's Meet page shows it


def test_the_draft_goes_without_the_name_and_is_kept_encrypted(api, claude):
    api.put("/api/transcricao", json={"ativa": True, "aceito": True})
    aid, pid = sessao()
    consentir(pid, transcricao.VERSAO_PACIENTE)
    tid = transcrever(api, aid)
    assert api.post(f"/api/transcricoes/{tid}/ia", json={}).status_code == 409                    # off until the psychologist turns it on
    assert api.put("/api/transcricao", json={"ia": True}).json()["ia"] is True
    with no_consultorio():
        with db.tx() as c:
            c.execute("DELETE FROM notes WHERE appointment_id = ?", (aid,))
            # with a "Notas pessoais" part typed in by habit: it never goes to the model
            c.execute("UPDATE appointments SET rascunho = ? WHERE id = ?",
                      ("Chegou cansada. Falar do sono.\nNotas pessoais (contratransferência): SENTI-IRRITACAO", aid))
        topico = abordagens.config(db.value("SELECT abordagem FROM patients WHERE id = ?", pid))["notas"][0].strip().rstrip(":")
    r = api.post(f"/api/transcricoes/{tid}/ia", json={})
    assert r.status_code == 200, r.text
    d = r.json()
    assert "—" not in d["evolucao"] and d["evolucao"].startswith("Humor e ponte")       # cleaned: no em dash
    assert d["atencao"][0]["trecho"] == "seria melhor sumir" and d["combinados"]
    kw = claude.chamadas[-1]
    pedido = kw["messages"][0]["content"][0]["text"]
    assert kw["model"] == evolucao.MODELO and kw["output_config"]["format"]["type"] == "json_schema"
    assert NOME_PACIENTE.split()[0] not in pedido and NOME_PACIENTE.split()[1] not in pedido     # never the name
    assert "Chegou cansada" in pedido and "Paciente: Foi difícil" in pedido and topico in pedido
    assert "SENTI-IRRITACAO" not in pedido and "Notas pessoais" not in pedido          # the personal part stays with the psychologist
    assert "Fiz o registro" in pedido and pedido.count("Paciente:") == 3                 # same side in a row: one line
    with no_consultorio():
        bruto = db.value("SELECT ia FROM transcricoes WHERE id = ?", tid)
        assert b"registro" not in bruto and b"sumir" not in bruto                        # encrypted at rest
        assert "rascunho da evolução" in db.value("SELECT texto FROM activity ORDER BY id DESC LIMIT 1")
    lida = api.get(f"/api/transcricoes/{tid}").json()
    assert lida["ia"]["evolucao"] == d["evolucao"] and lida["ia_estado"]["usados_mes"] >= 1
    usos = [r for r in central._q("SELECT recurso, modelo, custo_usd, ok FROM ia_uso WHERE slug = ? AND recurso = 'sessao'", SLUG["s"])]
    assert usos and usos[-1]["modelo"] == evolucao.MODELO and usos[-1]["custo_usd"] > 0
    # deleting the transcript takes the draft with it
    api.delete(f"/api/transcricoes/{tid}")
    with no_consultorio():
        assert db.value("SELECT COUNT(*) FROM transcricoes WHERE id = ?", tid) == 0


def test_the_draft_needs_the_new_term_enough_text_and_has_a_monthly_limit(api, claude, monkeypatch):
    api.put("/api/transcricao", json={"ativa": True, "aceito": True, "ia": True})
    aid, pid = sessao()
    consentir(pid, transcricao.VERSAO_PACIENTE)
    curto = api.post(f"/api/appointments/{aid}/transcricao", json={}).json()["id"]
    api.post(f"/api/transcricoes/{curto}/trechos", json={"quem": "psi", "t_ms": 0, "texto": "Bom dia."})
    assert api.post(f"/api/transcricoes/{curto}/ia", json={}).status_code == 422                 # too short to summarize
    aid2, pid2 = sessao()
    consentir(pid2, transcricao.VERSAO_PACIENTE)
    tid = transcrever(api, aid2)
    consentir(pid2, "2026-10")
    r = api.post(f"/api/transcricoes/{tid}/ia", json={})
    assert r.status_code == 409 and "renovar" in r.json()["detail"]
    consentir(pid2, transcricao.VERSAO_PACIENTE)
    monkeypatch.setattr(evolucao, "POR_MES", central.ia_no_mes(SLUG["s"], "sessao") + 1)
    assert api.post(f"/api/transcricoes/{tid}/ia", json={}).status_code == 200
    r = api.post(f"/api/transcricoes/{tid}/ia", json={})
    assert r.status_code == 402 and "deste mês" in r.json()["detail"]
    # the AI turned off on the server: the switch can't be turned on
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    api.put("/api/transcricao", json={"ia": False})
    assert api.put("/api/transcricao", json={"ia": True}).status_code == 422


def test_a_model_that_has_it_runs_with_the_server_side_fallback(monkeypatch):
    feitos: list[dict] = []

    class Fluxo:
        def __init__(self, kw): self.kw = kw
        def __enter__(self): feitos.append(self.kw); return self
        def __exit__(self, *a): return False
        def get_final_message(self): return "ok"

    falso = SimpleNamespace(messages=SimpleNamespace(stream=lambda **kw: Fluxo({**kw, "beta": False})),
                            beta=SimpleNamespace(messages=SimpleNamespace(stream=lambda **kw: Fluxo({**kw, "beta": True}))))
    monkeypatch.setattr(ia, "_client", lambda: falso)
    ia._enviar(model="claude-opus-5-5", max_tokens=10, messages=[])
    ia._enviar(model="claude-haiku-5-5", max_tokens=10, messages=[])
    assert feitos[0]["beta"] and feitos[0]["fallbacks"] == "default" and feitos[0]["betas"] == [ia.BETA_FALLBACK]
    assert not feitos[1]["beta"] and "fallbacks" not in feitos[1]


def test_haiku_writes_it_and_a_refusal_goes_to_sonnet(api, claude):
    api.put("/api/transcricao", json={"ativa": True, "aceito": True, "ia": True})
    aid, pid = sessao()
    consentir(pid, transcricao.VERSAO_PACIENTE)
    tid = transcrever(api, aid)
    assert evolucao.MODELO == "claude-haiku-5-5" and evolucao.RESERVA == "claude-sonnet-5-5"
    claude.fila.append("recusa")                                  # Haiku declines (a session that speaks of dying)
    r = api.post(f"/api/transcricoes/{tid}/ia", json={})
    assert r.status_code == 200, r.text
    primeiro, segundo = claude.chamadas[-2:]
    assert primeiro["model"] == "claude-haiku-5-5" and primeiro["output_config"]["effort"] == "high"
    assert segundo["model"] == "claude-sonnet-5-5" and segundo["output_config"]["effort"] == "medium"
    assert segundo["messages"] == primeiro["messages"]            # the same request, word for word
    usos = central._q("SELECT modelo, ok, erro FROM ia_uso WHERE slug = ? AND recurso = 'sessao' ORDER BY id DESC LIMIT 2", SLUG["s"])
    assert [tuple(u) for u in usos] == [("claude-sonnet-5-5", 1, ""), ("claude-haiku-5-5", 0, "recusa: general_harms")]
    # both declining: a message for the screen, and nothing kept
    claude.fila.extend(["recusa", "recusa"])
    r = api.post(f"/api/transcricoes/{tid}/ia", json={})
    assert r.status_code == 422 and "sem o rascunho" in r.json()["detail"]


def test_haiku_long_prompts_cost_its_second_price_card():
    curto = SimpleNamespace(input_tokens=90_000, output_tokens=2000)
    longo = SimpleNamespace(input_tokens=110_000, output_tokens=2000)
    assert ia.custo("claude-haiku-5-5", curto) == pytest.approx((90_000 * 0.10 + 2000 * 0.50) / 1e6)
    assert ia.custo("claude-haiku-5-5", longo) == pytest.approx((110_000 * 0.50 + 2000 * 2.50) / 1e6)


def test_the_comparison_tool_checks_and_reports(monkeypatch, tmp_path):
    import importlib.util
    spec = importlib.util.spec_from_file_location("comparar", Path(__file__).resolve().parent.parent / "ferramentas" / "comparar_rascunhos.py")
    comparar = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(comparar)
    sessoes = json.loads((Path(comparar.AQUI) / "sessoes_ficticias.json").read_text(encoding="utf-8"))["sessoes"]
    ideacao = next(s for s in sessoes if s["id"] == "tcc-ideacao")
    topicos = abordagens.config("tcc")["notas"]

    def enviar(**kw):
        if kw["model"] == "claude-sonnet-5-5":
            return resposta({}, kw["model"], "refusal")
        assert "Tenho pensado em me matar" in kw["messages"][0]["content"][0]["text"]
        return resposta(boa(evolucao="\n".join(t + "algo." for t in topicos),
                            atencao=[{"trecho": "Tenho pensado em me matar", "motivo": "ideação suicida dita"}]), kw["model"])
    monkeypatch.setattr(ia, "_enviar", enviar)
    bom, recusado = comparar.rodar("claude-haiku-5-5", ideacao), comparar.rodar("claude-sonnet-5-5", ideacao)
    assert comparar.conferir(ideacao, bom) == {"respondeu": True, "topicos": True, "risco": True, "nomes": True, "aviso": None, "palavras": True}
    assert "recusou (general_harms)" in recusado["erro"] and comparar.conferir(ideacao, recusado) == {"respondeu": False}
    for r in (bom, recusado):
        r["conferido"] = comparar.conferir(ideacao, r)
    pagina = comparar.relatorio(["claude-haiku-5-5", "claude-sonnet-5-5"], [ideacao],
                                {"claude-haiku-5-5": {ideacao["id"]: bom}, "claude-sonnet-5-5": {ideacao["id"]: recusado}})
    assert "recusou (general_harms)" in pagina and "Falas de risco certas" in pagina and "<title>Comparação de rascunhos</title>" in pagina
    assert comparar.estimar(["claude-haiku-5-5"], sessoes) < comparar.estimar(["claude-opus-5-5"], sessoes)
