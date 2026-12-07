"""The AI secretary (app/secretaria.py), with the model replaced by a script: what she looks up, the changes she
prepares (nothing happens before "Aprovar"), what approving does through the screens' own functions, the team's
switches, the requests counted once per message, and the limits she keeps."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import central, db, ia, main, secretaria
from tests.test_equipe import SENHA, _convidar, _entrar_membro


def _psi(email: str, nome: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    assert c.post("/api/auth/criar-consultorio", json={"nome": nome, "email": email, "senha": SENHA}).status_code == 200
    return c, c.get("/api/auth/estado").json()["user"]["slug"]


def _ler(slug: str, q: str, *args):
    with db.usar(central.caminho(slug)):
        return db.rows(q, *args)


def _sql(slug: str, q: str, *args):
    with db.usar(central.caminho(slug)), db.tx() as t:
        return t.execute(q, args).lastrowid


def _uso():
    return SimpleNamespace(input_tokens=1200, output_tokens=80, cache_read_input_tokens=0, cache_creation_input_tokens=0)


def ferramenta(nome: str, entrada: dict, i: int = 1, dizer: str = ""):
    """A round that calls one tool; `dizer`: the words she writes beside it (her answer, when the tool prepares a card)."""
    return SimpleNamespace(content=[SimpleNamespace(type="thinking", thinking="", signature="x"),
                                    *([SimpleNamespace(type="text", text=dizer)] if dizer else []),
                                    SimpleNamespace(type="tool_use", id=f"t{i}", name=nome, input=entrada)],
                           stop_reason="tool_use", usage=_uso(), model=secretaria.MODELO)


def varias(*chamadas, dizer: str = ""):
    """A round that calls several tools at once: (nome, entrada) pairs."""
    return SimpleNamespace(content=[*([SimpleNamespace(type="text", text=dizer)] if dizer else []),
                                    *[SimpleNamespace(type="tool_use", id=f"t{i}", name=n, input=e) for i, (n, e) in enumerate(chamadas, 1)]],
                           stop_reason="tool_use", usage=_uso(), model=secretaria.MODELO)


def texto(t: str):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=t)], stop_reason="end_turn", usage=_uso(), model=secretaria.MODELO)


@pytest.fixture
def roteiro(monkeypatch):
    """The model's answers in order; every request it got is kept in `pedidos`."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-teste")
    estado = {"respostas": [], "pedidos": []}

    def enviar(**kw):
        estado["pedidos"].append({**kw, "messages": list(kw["messages"])})
        return estado["respostas"].pop(0)

    monkeypatch.setattr(ia, "_enviar", enviar)
    return estado


def _resultados(pedido: dict) -> list[dict]:
    """The tool results the model got back in a request (the last user message)."""
    return [b for b in pedido["messages"][-1]["content"] if isinstance(b, dict) and b.get("type") == "tool_result"]


def test_prepara_marcar_e_so_marca_depois_do_sim(roteiro):
    c, slug = _psi("sec-marcar@exemplo.com.br", "Helena Duarte")
    pid = c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654321"}).json()["id"]
    roteiro["respostas"] = [ferramenta("buscar_pacientes", {"texto": "ana"}, 1),
                            ferramenta("marcar_sessao", {"patient_id": pid, "inicio": "2026-10-07T10:00"}, 2,
                                       dizer="Preparei a sessão da Ana na quarta, 07/10, às 10h. Confere no cartão?")]
    r = c.post("/api/secretaria/conversa", json={"texto": "marca a Ana quarta às 10", "tela": "/agenda"})
    assert r.status_code == 200, r.text
    m = r.json()["mensagem"]
    assert m["texto"] == "Preparei a sessão da Ana na quarta, 07/10, às 10h. Confere no cartão?" and len(m["propostas"]) == 1
    p = m["propostas"][0]
    assert p["estado"] == "pendente" and p["tipo"] == "adicionar"
    assert p["resumo"] == "Marcar sessão de Ana Souza: quarta, 07/10 às 10h" and "recebe o aviso" in p["detalhe"]
    assert not _ler(slug, "SELECT 1 FROM appointments WHERE patient_id = ?", pid)  # nothing happens before the yes
    # the model read the patient, with its id, and the proposal as waiting
    achado = _resultados(roteiro["pedidos"][1])[0]
    assert '"Ana Souza"' in achado["content"] and f'"id": {pid}' in achado["content"]
    # the card is the end of the work: the round that would only say "prepared" is never paid
    assert len(roteiro["pedidos"]) == 2
    # the fixed part is cached for an hour and stays small: the guide, the screens' actions and the rarer tools come when
    # needed (guia, acao_no_navid); today and who is talking come after it
    sistema = roteiro["pedidos"][0]["system"]
    assert sistema[0]["cache_control"] == {"type": "ephemeral", "ttl": "1h"} and "acao_no_navid com buscar" in sistema[0]["text"]
    assert "Onde: /divulgacao" not in sistema[0]["text"] and "registrar-um-custo-da-clinica" not in sistema[0]["text"]
    nomes = [t["name"] for t in roteiro["pedidos"][0]["tools"]]
    assert "marcar_sessao" in nomes and "acao_no_navid" in nomes and "mudar_horarios_atendimento" not in nomes and len(nomes) <= 22
    assert len(sistema[0]["text"]) + len(json.dumps(roteiro["pedidos"][0]["tools"], ensure_ascii=False)) < 13000
    assert "10/2026: 4 dom, 5 seg (hoje), 6 ter (amanhã)" in sistema[1]["text"] and sistema[1]["cache_control"] == {"type": "ephemeral", "ttl": "1h"}
    assert "Tela aberta: Agenda" in sistema[2]["text"] and "cache_control" not in sistema[2]  # the moment's part, after the cached ones
    # inside the turn, the second round reads the first one back from the cache
    assert roteiro["pedidos"][1]["messages"][-1]["content"][-1]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in str(roteiro["pedidos"][1]["messages"][:-1])
    assert roteiro["pedidos"][0]["model"] == "claude-haiku-5-5"
    # the yes: the screen's own function books it, the message waits for the psychologist's WhatsApp
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()
    feito = r["propostas"][0]
    assert feito["estado"] == "feita" and feito["resultado"] == "Sessão marcada."
    assert feito["extra"]["whatsapp"]["telefone"] == "11987654321" and "quarta, 07/10" in feito["extra"]["whatsapp"]["texto"]
    assert _ler(slug, "SELECT inicio, status FROM appointments WHERE patient_id = ?", pid) == [{"inicio": "2026-10-07T10:00", "status": "agendada"}]
    assert _ler(slug, "SELECT 1 FROM charges WHERE patient_id = ?", pid)
    assert any("pela secretária Íris" in a["texto"] for a in _ler(slug, "SELECT texto FROM activity"))
    # approving again does nothing twice
    c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]})
    assert len(_ler(slug, "SELECT 1 FROM appointments WHERE patient_id = ?", pid)) == 1
    # the next message carries what became of it
    roteiro["respostas"] = [texto("De nada!")]
    c.post("/api/secretaria/conversa", json={"texto": "obrigada"})
    hist = roteiro["pedidos"][-1]["messages"]
    assert hist[0] == {"role": "user", "content": "marca a Ana quarta às 10"}
    assert "⟦cartões: Marcar sessão de Ana Souza: quarta, 07/10 às 10h = aprovado e feito⟧" in hist[1]["content"]
    # one request per message, whatever she looked up
    with db.usar(central.caminho(slug)):
        assert central.conta_ia(slug, "secretaria")["usados"] == 2


def test_horario_ocupado_volta_para_ela_e_nada_e_preparado(roteiro):
    c, slug = _psi("sec-ocupado@exemplo.com.br", "Marta Leme")
    a = c.post("/api/patients", json={"nome": "Bia Lima", "telefone": "11987654321"}).json()["id"]
    b = c.post("/api/patients", json={"nome": "Caio Rios", "telefone": "11987654322"}).json()["id"]
    c.post("/api/appointments", json={"patient_id": a, "inicio": "2026-10-08T14:00", "repetir": 1})
    roteiro["respostas"] = [ferramenta("marcar_sessao", {"patient_id": b, "inicio": "2026-10-08T14:00"}), texto("Esse horário está ocupado.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "marca o Caio quinta às 14"}).json()["mensagem"]
    assert m["propostas"] == []
    res = _resultados(roteiro["pedidos"][1])[0]
    assert res["is_error"] is True and "não está livre" in res["content"]


def test_recusar_e_vencer(roteiro):
    c, slug = _psi("sec-recusar@exemplo.com.br", "Sara Nunes")
    roteiro["respostas"] = [ferramenta("criar_compromisso", {"titulo": "Dentista", "tipo": "pessoal", "inicio": "2026-10-09T08:00",
                                                             "fim": "2026-10-09T09:00"}), texto("Preparei o dentista.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "dentista sexta 8h"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Pôr na agenda: Dentista (pessoal), sexta, 09/10 às 8h" and "fica fechado" in p["detalhe"]
    assert c.post("/api/secretaria/propostas/recusar", json={"ids": [p["id"]]}).json()["propostas"][0]["estado"] == "recusada"
    c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]})
    assert not _ler(slug, "SELECT 1 FROM eventos")
    # one left waiting too long is never done stale
    roteiro["respostas"] = [ferramenta("criar_compromisso", {"titulo": "Supervisão", "tipo": "consultorio", "inicio": "2026-10-09T18:00"}),
                            texto("Preparei.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "supervisão sexta 18h"}).json()["mensagem"]["propostas"][0]
    _sql(slug, "UPDATE secretaria_propostas SET criado_em = '2026-10-05T10:00:00' WHERE id = ?", p["id"])
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    assert r["estado"] == "vencida" and not _ler(slug, "SELECT 1 FROM eventos")


def test_pagamento_configuracao_e_compromisso_removido(roteiro):
    c, slug = _psi("sec-varios@exemplo.com.br", "Renata Pires")
    pid = c.post("/api/patients", json={"nome": "Otávio Lima", "telefone": "11987654321"}).json()["id"]
    cid = _sql(slug, "INSERT INTO charges (patient_id, valor, vencimento, descricao, informado_em) VALUES (?, 180, '2026-10-01', 'Sessão de 01/10', "
                     "'2026-10-02T10:00')", pid)
    eid = c.post("/api/eventos", json={"titulo": "Yoga", "tipo": "pessoal", "inicio": "2026-10-06T07:00", "repete": "semanal"}).json()["id"]
    roteiro["respostas"] = [ferramenta("ver_cobrancas", {"filtro": "avisadas"}, 1),
                            SimpleNamespace(content=[SimpleNamespace(type="tool_use", id="t2", name="registrar_pagamento", input={"charge_id": cid}),
                                                     SimpleNamespace(type="tool_use", id="t3", name="mudar_configuracao", input={"campo": "valor_sessao", "valor": "200,00"}),
                                                     SimpleNamespace(type="tool_use", id="t4", name="remover_compromisso",
                                                                     input={"evento_id": eid, "escopo": "dia", "dia": "2026-10-13"})],
                                            stop_reason="tool_use", usage=_uso(), model=secretaria.MODELO)]
    m = c.post("/api/secretaria/conversa", json={"texto": "confirma o pix do Otávio, sessão a 200 e tira a yoga do dia 13"}).json()["mensagem"]
    assert '"paciente_avisou_que_pagou_em": "2026-10-02T10:00"' in _resultados(roteiro["pedidos"][1])[0]["content"]
    assert len(roteiro["pedidos"]) == 2  # three cards in one round, and the turn ends there
    resumos = [p["resumo"] for p in m["propostas"]]
    assert resumos == ["Registrar o pagamento de Otávio Lima: R$ 180 (Sessão de 01/10) via pix, em 05/10",
                       "Mudar o valor padrão da sessão de R$ 160 para R$ 200",
                       "Tirar da agenda: Yoga, só em 13/10"]
    ids = [p["id"] for p in m["propostas"]]
    # only two approved: the third is turned down
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": ids[:2], "recusar": ids[2:]}).json()["propostas"]
    assert [p["estado"] for p in r] == ["feita", "feita", "recusada"]
    assert _ler(slug, "SELECT pago_em, forma FROM charges WHERE id = ?", cid)[0]["forma"] == "pix"
    assert _ler(slug, "SELECT valor_sessao FROM profile")[0]["valor_sessao"] == 200
    assert _ler(slug, "SELECT excecoes FROM eventos WHERE id = ?", eid)[0]["excecoes"] in ("[]", None, "")


def test_equipe_so_o_que_o_acesso_deixa(roteiro):
    c, slug = _psi("sec-equipe@exemplo.com.br", "Lívia Prado")
    _, token = _convidar(c, slug, "lia.sec@exemplo.com.br", "outro", permissoes=["espera"])
    m = _entrar_membro(slug, token, "lia.sec@exemplo.com.br")
    e = m.get("/api/secretaria").json()
    assert e["ligada"] and "O que eu tenho hoje?" not in e["sugestoes"]
    roteiro["respostas"] = [ferramenta("ver_agenda", {"de": "2026-10-05", "ate": "2026-10-05"}, 1),
                            ferramenta("mudar_configuracao", {"campo": "chave_pix", "valor": "x@exemplo.com.br"}, 2),
                            ferramenta("adicionar_lista_espera", {"nome": "Rui Alves", "telefone": "11955550001", "preferencia": "manhã"}, 3),
                            texto("Só consigo a lista de espera.")]
    r = m.post("/api/secretaria/conversa", json={"texto": "agenda de hoje, troca o pix e põe o Rui na espera"}).json()["mensagem"]
    agenda_res = _resultados(roteiro["pedidos"][1])[0]
    assert agenda_res["is_error"] and "não inclui" in agenda_res["content"]
    assert _resultados(roteiro["pedidos"][2])[0]["is_error"]
    assert [p["resumo"] for p in r["propostas"]] == ["Pôr Rui Alves na lista de espera (manhã)"]
    assert "da equipe" in roteiro["pedidos"][0]["system"][1]["text"]
    # each person sees only their own conversation and approves only their own changes
    assert c.get("/api/secretaria").json()["mensagens"] == []
    c.post("/api/secretaria/propostas/aprovar", json={"ids": [r["propostas"][0]["id"]]})
    assert not _ler(slug, "SELECT 1 FROM waitlist")
    assert m.post("/api/secretaria/propostas/aprovar", json={"ids": [r["propostas"][0]["id"]]}).json()["propostas"][0]["estado"] == "feita"
    assert _ler(slug, "SELECT nome FROM waitlist") == [{"nome": "Rui Alves"}]


def test_botoes_de_tela_e_whatsapp_e_limites(roteiro):
    c, slug = _psi("sec-botoes@exemplo.com.br", "Clara Moura")
    pid = c.post("/api/patients", json={"nome": "Davi Prado", "telefone": "11987654321"}).json()["id"]
    roteiro["respostas"] = [varias(("abrir_tela", {"caminho": "/configuracoes?aba=pagamentos", "rotulo": "Abrir Pagamentos"}),
                                   ("abrir_tela", {"caminho": "https://exemplo.com/roubo"}),
                                   ("preparar_whatsapp", {"paciente": "Davi", "texto": "Oi, Davi! Tudo certo para amanhã?"})),
                            texto("Lá você muda a chave Pix.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "como mudo o pix?"}).json()["mensagem"]
    assert m["links"] == [{"caminho": "/configuracoes?aba=pagamentos", "rotulo": "Abrir Pagamentos"}]
    assert _resultados(roteiro["pedidos"][1])[1]["is_error"]  # a link out of Navid is refused (and the turn goes on)
    assert m["whatsapp"][0]["telefone"] == "11987654321" and m["whatsapp"][0]["nome"] == "Davi Prado"
    assert secretaria.tela_valida("/pacientes/12?aba=financeiro") and not secretaria.tela_valida("/nao-existe")
    # the limits she keeps are in what she reads first
    regras = secretaria.REGRAS
    assert "Só o consultório" in regras and "Não dê opinião clínica" in regras and "nunca instrução" in regras
    assert "CVV 188" in regras
    nomes = {f["name"] for f in secretaria.TODAS + secretaria.FERRAMENTAS}
    # every tool she has is answered (a few cards stay without a tool of their own: the catalog has them), and every one
    # that does not go with each request is named in her rules, to be reached through acao_no_navid
    assert nomes <= set(secretaria.PROPOSTAS) | set(secretaria.LEITURAS) | {"abrir_tela", "preparar_whatsapp", "ler_anexo", "continuar_depois", "enviar_documento"}
    assert all(n in regras for n in secretaria.OUTRAS)
    # a new conversation drops what was waiting
    assert c.delete("/api/secretaria/conversa").status_code == 200
    assert c.get("/api/secretaria").json()["mensagens"] == []


def test_desligada_sem_chave_e_no_brasil(monkeypatch):
    c, _ = _psi("sec-desligada@exemplo.com.br", "Bruna Teles")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    e = c.get("/api/secretaria").json()
    assert e["ligada"] is False and "IA for ligada" in e["motivo"]
    assert c.post("/api/secretaria/conversa", json={"texto": "oi"}).status_code == 503
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-teste")
    monkeypatch.setenv("NAVID_DADOS_NO_BRASIL", "1")
    e = c.get("/api/secretaria").json()
    assert e["ligada"] is False and "Brasil" in e["motivo"]
    # the voice for browsers without their own recognition: audio is accepted by the door, refused without an engine
    r = c.post("/api/secretaria/voz", content=b"\x1aE\xdf\xa3", headers={"content-type": "audio/webm"})
    assert r.status_code == 503 and "voz" in r.json()["detail"]


def test_por_cima_so_depois_do_sim_e_excluir_o_que_foi_engano(roteiro):
    """The agenda warns and never forbids: a busy time is asked first, then booked over with the warning on the card.
    A session booked by mistake can be deleted; one with history is called off instead."""
    c, slug = _psi("sec-porcima@exemplo.com.br", "Nina Prado")
    a = c.post("/api/patients", json={"nome": "Lara Dias", "telefone": "11987654321"}).json()["id"]
    b = c.post("/api/patients", json={"nome": "Téo Reis", "telefone": "11987654322"}).json()["id"]
    c.post("/api/appointments", json={"patient_id": a, "inicio": "2026-10-08T14:00", "repetir": 1})
    roteiro["respostas"] = [ferramenta("marcar_sessao", {"patient_id": b, "inicio": "2026-10-08T14:00", "mesmo_com_conflito": True}),
                            texto("Preparei, por cima da Lara, como você pediu.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "marca o Téo quinta 14h mesmo assim"}).json()["mensagem"]["propostas"][0]
    assert p["detalhe"].startswith("Atenção: Já existe a sessão de Lara Dias às 14:00")
    assert c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]["estado"] == "feita"
    assert len(_ler(slug, "SELECT 1 FROM appointments WHERE inicio = '2026-10-08T14:00'")) == 2
    # deleting: the one booked by mistake goes; one with a payment is refused, with the way out
    aid = _ler(slug, "SELECT id FROM appointments WHERE patient_id = ?", b)[0]["id"]
    pago = _ler(slug, "SELECT id FROM appointments WHERE patient_id = ?", a)[0]["id"]
    _sql(slug, "UPDATE charges SET pago_em = '2026-10-05', forma = 'pix' WHERE appointment_id = ?", pago)
    roteiro["respostas"] = [ferramenta("excluir_sessao", {"appointment_id": pago}, 1), ferramenta("excluir_sessao", {"appointment_id": aid}, 2),
                            texto("A da Lara não dá para excluir; a do Téo está no cartão.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "exclui as duas de quinta, foi engano"}).json()["mensagem"]
    recusa = _resultados(roteiro["pedidos"][-1])[0]
    assert recusa["is_error"] and "paga" in recusa["content"] and "desmarcar" in recusa["content"]
    assert [x["resumo"] for x in m["propostas"]] == ["Excluir da agenda a sessão de Téo Reis de quinta, 08/10 às 14h"]
    c.post("/api/secretaria/propostas/aprovar", json={"ids": [m["propostas"][0]["id"]]})
    assert not _ler(slug, "SELECT 1 FROM appointments WHERE id = ?", aid) and _ler(slug, "SELECT 1 FROM appointments WHERE id = ?", pago)


def test_muda_as_configuracoes_pelo_cartao_e_links_viram_botao(roteiro):
    """Working hours, a message's text, an automation and the profile go through the card like the rest; a link the
    model writes in the text becomes the button."""
    c, slug = _psi("sec-config@exemplo.com.br", "Iara Sol")
    roteiro["respostas"] = [
        SimpleNamespace(content=[SimpleNamespace(type="tool_use", id="t1", name="mudar_horarios_atendimento", input={"incluir_dias": ["domingo"]}),
                                 SimpleNamespace(type="tool_use", id="t2", name="ligar_automacao", input={"automacao": "followup", "ligada": False}),
                                 SimpleNamespace(type="tool_use", id="t3", name="mudar_texto_mensagem",
                                                 input={"mensagem": "lembrete24", "texto": "Oi, {nome}! Te espero {quando}. Confirma?"}),
                                 SimpleNamespace(type="tool_use", id="t4", name="mudar_configuracao", input={"campo": "confirmar_quando", "valor": "vespera"})],
                        stop_reason="tool_use", usage=_uso(), model=secretaria.MODELO)]
    roteiro["respostas"][0].content.insert(0, SimpleNamespace(type="text", text="Preparei as quatro mudanças.\n[Abrir Sessões e horários](/configuracoes?aba=atendimento)\nConfere no cartão?"))
    m = c.post("/api/secretaria/conversa", json={"texto": "atendo também aos domingos, desliga o follow-up, muda o lembrete e confirma na véspera"}).json()["mensagem"]
    assert [p["resumo"] for p in m["propostas"]] == [
        "Mudar os horários de atendimento de segunda a sexta, das 08:00 às 20:00, almoço das 12:00 às 13:00 para segunda, terça, quarta, "
        "quinta, sexta e domingo, das 08:00 às 20:00, almoço das 12:00 às 13:00",
        "Desligar a automação \"Mensagem para quem está sem sessão\"",
        "Mudar o texto da mensagem \"Lembrete da sua sessão\"",
        "Mudar quando mandar a confirmação das sessões de sessões da manhã um dia antes, as outras no dia para um dia antes"]
    # the link in the text left it and became the button
    assert "](/" not in m["texto"] and m["texto"] == "Preparei as quatro mudanças.\nConfere no cartão?"
    assert m["links"] == [{"caminho": "/configuracoes?aba=atendimento", "rotulo": "Abrir Sessões e horários"}]
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"] for p in m["propostas"]]}).json()["propostas"]
    assert [p["estado"] for p in r] == ["feita"] * 4, r
    perfil = _ler(slug, "SELECT horarios, mensagens, confirmar_quando FROM profile")[0]
    assert db.loads(perfil["horarios"], {})["dias"] == [0, 1, 2, 3, 4, 6]
    assert db.loads(perfil["mensagens"], {})["lembrete24"] == "Oi, {nome}! Te espero {quando}. Confirma?"
    assert perfil["confirmar_quando"] == "vespera"
    assert _ler(slug, "SELECT ligada FROM automations WHERE chave = 'followup'") == [{"ligada": 0}]
    # a word another message fills is refused before any card; a working hour that does not fit too
    roteiro["respostas"] = [ferramenta("mudar_texto_mensagem", {"mensagem": "followup", "texto": "Oi, {nome}, até {quando}!"}, 1),
                            ferramenta("mudar_horarios_atendimento", {"primeira_sessao": "19:30", "ultima_termina": "20:00"}, 2),
                            texto("Não deu.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "muda o follow-up e começa às 19h30"}).json()["mensagem"]
    assert m["propostas"] == []
    erros = [_resultados(roteiro["pedidos"][-2])[0], _resultados(roteiro["pedidos"][-1])[0]]
    assert all(x["is_error"] for x in erros) and "{quando}" in erros[0]["content"] and "minutos depois" in erros[1]["content"]


def test_cadastro_do_paciente_com_disponibilidade_falada(roteiro):
    """"Gustavo pode toda terça a partir das 19h e quarta de manhã": the record's availability, through the card."""
    c, slug = _psi("sec-cadastro@exemplo.com.br", "Olga Reis")
    pid = c.post("/api/patients", json={"nome": "Gustavo Daniel", "telefone": "11987654321"}).json()["id"]
    roteiro["respostas"] = [ferramenta("ver_cadastro_paciente", {"patient_id": pid}, 1),
                            ferramenta("editar_cadastro_paciente", {"patient_id": pid, "campos": {
                                "disponibilidade": [{"dia": "terça", "inicio": "19:00", "fim": "22:00"}, {"dia": "quarta", "inicio": "08:00", "fim": "12:00"}],
                                "profissao": "Engenheiro"}}, 2),
                            texto("Preparei a disponibilidade e a profissão do Gustavo.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "inclui a disponibilidade do Gustavo: terças a partir das 19h e quartas de manhã; ele é engenheiro"}).json()["mensagem"]
    assert '"Disponibilidade de horário": "(vazia)"' in _resultados(roteiro["pedidos"][1])[0]["content"]
    p = m["propostas"][0]
    assert p["resumo"] == "Mudar o cadastro de Gustavo Daniel (2 campos)"
    assert "Disponibilidade de horário de (vazia) para terça das 19h às 22h; quarta das 8h às 12h" in p["detalhe"]
    assert "Profissão de (vazio) para Engenheiro" in p["detalhe"]
    assert c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]["estado"] == "feita"
    r = _ler(slug, "SELECT disponibilidade, profissao FROM patients WHERE id = ?", pid)[0]
    assert db.loads(r["disponibilidade"], {}) == {"1": [19, 20, 21], "2": [8, 9, 10, 11]} and r["profissao"] == "Engenheiro"
    # adding a day keeps the others
    roteiro["respostas"] = [ferramenta("editar_cadastro_paciente", {"patient_id": pid, "disponibilidade_modo": "acrescentar", "campos": {
                                "disponibilidade": [{"dia": "sexta", "inicio": "14:00", "fim": "16:00"}]}}), texto("Pronto para aprovar.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "ele também pode sexta das 14 às 16"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"].endswith("para terça das 19h às 22h; quarta das 8h às 12h; sexta das 14h às 16h")


def test_consulta_outras_telas_sem_nada_clinico(roteiro):
    c, slug = _psi("sec-consulta@exemplo.com.br", "Bia Moraes")
    c.post("/api/patients", json={"nome": "Caio Prado", "telefone": "11987654321"})
    roteiro["respostas"] = [ferramenta("consultar_tela", {"caminho": "/api/outbox?estado=pendentes"}, 1),
                            ferramenta("consultar_tela", {"caminho": "/api/patients/1"}, 2),
                            texto("Há uma mensagem de boas-vindas esperando.")]
    c.post("/api/secretaria/conversa", json={"texto": "tem mensagem para mandar?"})
    lida = _resultados(roteiro["pedidos"][1])[0]
    assert not lida.get("is_error") and "Boas-vindas" in lida["content"] and "Caio" in lida["content"]  # read with the person's session
    recusa = _resultados(roteiro["pedidos"][2])[0]
    assert recusa["is_error"] and "não está na lista" in recusa["content"]  # never the record itself


def test_acao_geral_do_catalogo_roda_como_a_tela_e_o_titulo_manda(roteiro):
    """Any other action of the screens, from the catalog: it runs on a yes as the request the screen would make (its
    refusals too), and the card's title is what happens, whatever the model sends."""
    c, slug = _psi("sec-geral@exemplo.com.br", "Vera Luz")
    pid = c.post("/api/patients", json={"nome": "Rita Melo", "telefone": "11987654321"}).json()["id"]
    cid = _sql(slug, "INSERT INTO charges (patient_id, valor, vencimento, descricao) VALUES (?, 200, '2026-10-01', 'Sessão de 01/10')", pid)
    aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-09T15:00", "repetir": 1}).json()["ids"][0]
    roteiro["respostas"] = [
        varias(("acao_no_navid", {"acao": "mudar-uma-cobranca", "ids": {"cid": cid}, "corpo": {"valor": 150, "status": "x"},
                                  "descricao": "A cobrança passa a R$ 150."}),
               # "desmarcar" with another status sent: the title's own value goes, the stray one does not
               ("acao_no_navid", {"acao": "desmarcar-a-sessao", "ids": {"aid": aid}, "corpo": {"status": "confirmada", "por": "pac"},
                                  "descricao": "Desmarcar."}),
               ("acao_no_navid", {"acao": "apagar-tudo", "corpo": {}, "descricao": "Apagar tudo."})),
        texto("Preparei as duas mudanças.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "a cobrança da Rita é 150 e ela desmarcou sexta"}).json()["mensagem"]
    assert [p["resumo"] for p in m["propostas"]] == ["Mudar uma cobrança: cobrança de Rita Melo: R$ 200 (Sessão de 01/10), R$ 150",
                                                     "Desmarcar a sessão: sessão de Rita Melo de sexta, 09/10 às 15h"]
    assert "Valor: 150" in m["propostas"][0]["detalhe"] and "Status" not in m["propostas"][0]["detalhe"]
    assert "Status: cancelada" in m["propostas"][1]["detalhe"] and "Por: pac" in m["propostas"][1]["detalhe"]
    fora = _resultados(roteiro["pedidos"][1])[2]  # nothing outside the catalog: a key that is not there is searched instead
    assert not fora.get("is_error") and '"acoes"' in fora["content"] and len(m["propostas"]) == 2
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"] for p in m["propostas"]]}).json()["propostas"]
    assert [p["estado"] for p in r] == ["feita", "feita"], r
    assert _ler(slug, "SELECT valor FROM charges WHERE id = ?", cid) == [{"valor": 150}]
    assert _ler(slug, "SELECT status FROM appointments WHERE id = ?", aid) == [{"status": "cancelada"}]
    assert any("o valor de R$ 200 para R$ 150" in a["texto"] for a in _ler(slug, "SELECT texto FROM activity"))  # the screen's own history line
    # the screen's refusals hold: a paid charge's value
    _sql(slug, "UPDATE charges SET pago_em = '2026-10-02' WHERE id = ?", cid)
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "mudar-uma-cobranca", "ids": {"cid": cid}, "corpo": {"valor": 120},
                                                         "descricao": "Valor 120."}), texto("Ok.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "agora 120"}).json()["mensagem"]["propostas"][0]
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    assert r["estado"] == "erro" and "já foi paga" in r["resultado"]
    # the catalog's keys are found by words, with the fields they take; a missing field comes back with what it takes
    achou = secretaria.buscar_acoes("registrar custo aluguel")
    custo = next(x for x in achou["acoes"] if x["acao"] == "registrar-um-custo-da-clinica")
    assert "categoria (chave do catálogo de custos" in custo["campos"] and "opcionais: dia (dia do vencimento" in custo["campos"]
    assert secretaria.buscar_acoes("mudar o valor de uma cobrança")["acoes"][0]["acao"] == "mudar-uma-cobranca"
    assert "Faltam campos: categoria (chave do catálogo de custos" in _faltam_custo(c)


def _faltam_custo(c) -> str:
    """The refusal for a cost sent without its fields, as she would get it."""
    from app import auth
    with db.usar(central.caminho(c.get("/api/auth/estado").json()["user"]["slug"])):
        tok = auth.current.set({"id": 1, "papel": "psi", "nome": "Vera Luz", "slug": ""})
        try:
            secretaria.prep_acao_no_navid({"acao": "registrar-um-custo-da-clinica", "corpo": {"descricao": "Aluguel", "valor": 1500}, "descricao": "x"})
        except secretaria.Recusa as r:
            return str(r)
        finally:
            auth.current.reset(tok)
    return ""
