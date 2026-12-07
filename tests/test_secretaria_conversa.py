"""What failed in a real conversation with Íris, done now (app/secretaria.py): a document prepared with its preview on
the card and its PDF in the chat after the yes; a document already issued sent again as a PDF; an evolution dictated and
finished; a message of the day's list sent from its own button; the usual questions answered without the model; the
words of every round kept, and her notes never shown. And what each message costs: few tools with each request, the
rarer ones reached by name, no thinking, the turn ended at the card. The model is replaced by a script."""
import re

from app import auth, ia, secretaria
from tests.test_secretaria import _ler, _psi, _resultados, _sql, ferramenta, roteiro, texto, varias  # noqa: F401 - roteiro is a fixture


def _gustavo(c, slug) -> int:
    """A patient in care (his sessions fill the declaration's days and times), at a clinic with its city and CRP."""
    _sql(slug, "UPDATE profile SET cidade = 'Londrina', crp = '06/123456'")
    pid = c.post("/api/patients", json={"nome": "Gustavo Daniel", "telefone": "11987654321"}).json()["id"]
    c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-07T10:00", "repetir": 4, "forcar": True})
    return pid


def test_documento_com_previa_no_cartao_e_pdf_depois_do_sim(roteiro):
    c, slug = _psi("conv-doc@exemplo.com.br", "Helena Duarte")
    pid = _gustavo(c, slug)
    roteiro["respostas"] = [ferramenta("emitir_documento", {"paciente": "Gustavo", "tipo": "declaracao", "campos": {"finalidade": "acompanhamento psicológico"}},
                                       dizer="Preparei a declaração do Gustavo. A prévia está no cartão; depois do sim, o PDF fica aqui.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "faz uma declaração de comparecimento do Gustavo"}).json()["mensagem"]
    p = m["propostas"][0]
    assert p["estado"] == "pendente" and p["resumo"] == "Emitir declaração de Gustavo Daniel (finalidade: acompanhamento psicológico)"
    assert "Gustavo Daniel" in p["previa"] and "acompanhamento psicológico" in p["previa"]  # the text as it will be issued
    assert len(roteiro["pedidos"]) == 1  # the card ends the turn: no second request to say "prepared"
    assert not _ler(slug, "SELECT 1 FROM documentos")
    # the yes: issued, and the card brings the PDF
    feito = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    did = _ler(slug, "SELECT id FROM documentos WHERE patient_id = ?", pid)[0]["id"]
    assert feito["estado"] == "feita" and feito["extra"]["ref"] == did
    arq = feito["extra"]["arquivo"]
    assert arq["pdf"] == f"/api/documentos/{did}/pdf" and arq["ver"] == f"/documento/{did}" and "Gustavo Daniel" in arq["titulo"]
    r = c.get(arq["pdf"])
    assert r.status_code == 200 and r.content.startswith(b"%PDF-") and r.headers["content-type"] == "application/pdf"
    assert r.headers["content-disposition"].startswith("attachment;") and r.headers["content-disposition"].endswith('.pdf"')
    # asked again later: she sends the PDF of the one issued, found by the patient and the kind, with no lookup first
    roteiro["respostas"] = [ferramenta("enviar_documento", {"paciente": "Gustavo Daniel", "tipo": "declaração"}, dizer="Aqui está a declaração em PDF.")]
    roteiro["pedidos"].clear()
    m = c.post("/api/secretaria/conversa", json={"texto": "me manda o PDF da declaração do Gustavo"}).json()["mensagem"]
    assert [a["id"] for a in m["arquivos"]] == [did] and m["texto"] == "Aqui está a declaração em PDF."
    assert len(roteiro["pedidos"]) == 1
    # what she offered goes in her notes for the next message (a note for her only)
    hist = str(roteiro["pedidos"][0]["messages"])
    assert f"[nº {did}]" in hist and "[PDF pronto no cartão]" in hist
    # a kind never issued: she is told, and says what she can do instead
    roteiro["respostas"] = [ferramenta("enviar_documento", {"paciente": "Gustavo", "tipo": "atestado"}), texto("O Gustavo ainda não tem atestado. Quer que eu prepare?")]
    c.post("/api/secretaria/conversa", json={"texto": "e o atestado dele?"})
    assert "Gustavo Daniel não tem atestado psicológico emitido" in _resultados(roteiro["pedidos"][-1])[0]["content"]


def test_pdf_abre_no_leitor_e_o_paciente_baixa_o_dele(roteiro):
    c, slug = _psi("conv-doc-pac@exemplo.com.br", "Helena Duarte")
    pid = _gustavo(c, slug)
    roteiro["respostas"] = [ferramenta("emitir_documento", {"paciente": "Gustavo", "tipo": "declaracao", "campos": {"finalidade": "trabalho"},
                                                            "mostrar_ao_paciente": True})]
    p = c.post("/api/secretaria/conversa", json={"texto": "declaração do Gustavo para o trabalho"}).json()["mensagem"]["propostas"][0]
    c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]})
    did = _ler(slug, "SELECT id FROM documentos WHERE patient_id = ?", pid)[0]["id"]
    assert c.get(f"/api/documentos/{did}/pdf?ver=1").headers["content-disposition"].startswith("inline;")
    # the patient keeps a PDF of a document they can see, as they print it (never an editable Word copy)
    pode = lambda caminho: any(m == "GET" and re.fullmatch(rx, caminho) for m, rx in auth.PACIENTE)
    assert pode(f"/api/documentos/{did}/pdf") and pode(f"/api/documentos/{did}/folha") and not pode(f"/api/documentos/{did}/word")


def test_evolucao_ditada_em_rascunho_e_finalizada(roteiro):
    c, slug = _psi("conv-evo@exemplo.com.br", "Helena Duarte")
    pid = c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654322"}).json()["id"]
    aid = _sql(slug, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-02T10:00', 50, 'realizada')", pid)
    roteiro["respostas"] = [ferramenta("escrever_evolucao", {"paciente": "Ana", "quando": "2026-10-02T10:00", "texto": "Relatou melhora do sono.",
                                                             "finalizar": False}, dizer="Preparei o rascunho. Confere?")]
    p = c.post("/api/secretaria/conversa", json={"texto": "evolução da Ana de sexta, rascunho: relatou melhora do sono"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Escrever como rascunho a evolução de Ana Souza da sessão de sexta, 02/10 às 10h" and p["previa"] == "Relatou melhora do sono."
    c.post("/api/secretaria/conversa", json={"texto": "sim"})
    assert _ler(slug, "SELECT texto, rascunho FROM notes WHERE appointment_id = ?", aid) == [{"texto": "Relatou melhora do sono.", "rascunho": 1}]
    # "finaliza a evolução da Ana": the rarer tools go by name through acao_no_navid; the draft is found by the patient
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "finalizar_evolucao", "corpo": {"paciente": "Ana"}}, dizer="Preparei. Confere?")]
    roteiro["pedidos"].clear()
    p = c.post("/api/secretaria/conversa", json={"texto": "pode finalizar a evolução da Ana"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Finalizar a evolução de Ana Souza da sessão de sexta, 02/10 às 10h" and len(roteiro["pedidos"]) == 1
    feito = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    assert feito["estado"] == "feita" and _ler(slug, "SELECT rascunho FROM notes WHERE appointment_id = ?", aid) == [{"rascunho": 0}]
    assert feito["extra"]["link"]["caminho"] == f"/pacientes/{pid}?aba=prontuario"


def test_mensagem_da_lista_vai_pelo_botao_e_sai_das_pendencias(roteiro):
    c, slug = _psi("conv-fila@exemplo.com.br", "Helena Duarte")
    pid = c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654322"}).json()["id"]
    oid = _sql(slug, "INSERT INTO outbox (patient_id, canal, assunto, texto, origem, quando) VALUES (?, 'WhatsApp', 'Sessão marcada', "
                     "'Oi, Ana! Sua sessão ficou para terça às 10h.', 'agenda', '2026-10-05T12:00')", pid)
    roteiro["respostas"] = [ferramenta("preparar_whatsapp", {"outbox_id": oid}, dizer="Está aqui o botão: ao abrir, ela sai das pendências.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "manda a mensagem da Ana que está pendente"}).json()["mensagem"]
    z = m["whatsapp"][0]
    assert z == {"telefone": "11987654322", "texto": "Oi, Ana! Sua sessão ficou para terça às 10h.", "nome": "Ana Souza", "outbox_id": oid}
    assert len(roteiro["pedidos"]) == 1
    # opened (the button marks it sent, as Pendências does): a second time is refused
    assert c.post(f"/api/outbox/{oid}/enviada", json={}).status_code == 200
    roteiro["respostas"] = [ferramenta("preparar_whatsapp", {"outbox_id": oid}), texto("Essa já foi enviada.")]
    c.post("/api/secretaria/conversa", json={"texto": "manda de novo"})
    assert "já foi enviada" in _resultados(roteiro["pedidos"][-1])[0]["content"]


def test_perguntas_de_todo_dia_sem_a_ia(roteiro):
    c, slug = _psi("conv-atalho@exemplo.com.br", "Helena Duarte")
    pid = c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654322"}).json()["id"]
    c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T15:00", "forcar": True})
    _sql(slug, "INSERT INTO charges (patient_id, valor, vencimento, descricao) VALUES (?, 200, '2026-10-01', 'Sessão de 01/10')", pid)
    m = c.post("/api/secretaria/conversa", json={"texto": "O que eu tenho hoje?"}).json()["mensagem"]
    assert m["texto"].startswith("Hoje você tem 1 sessão:\n- **15h** Ana Souza") and m["links"][0]["caminho"] == "/agenda"
    m = c.post("/api/secretaria/conversa", json={"texto": "quem está em atraso?"}).json()["mensagem"]
    assert "Ana Souza: R$ 200" in m["texto"]
    m = c.post("/api/secretaria/conversa", json={"texto": "O que falta fazer hoje"}).json()["mensagem"]
    assert m["texto"].startswith("Hoje ")
    assert roteiro["pedidos"] == []  # none of them asked the model


def test_texto_de_todas_as_rodadas_sem_as_notas_dela(roteiro):
    c, slug = _psi("conv-texto@exemplo.com.br", "Helena Duarte")
    c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654322"})
    # words that only announce a lookup (or a note to herself in English) are not the answer; what she found is
    roteiro["respostas"] = [ferramenta("buscar_pacientes", {"texto": "ana"}, 1, dizer="Vou olhar o cadastro da Ana."),
                            ferramenta("ver_cadastro_paciente", {"paciente": "Ana"}, 2, dizer="A Ana tem o WhatsApp certo. I'll check the rest."),
                            texto("O resto do cadastro também está em dia. ⟦cartões: nada⟧\n(Preparado neste momento: Marcar sessão [aguardando aprovação])")]
    m = c.post("/api/secretaria/conversa", json={"texto": "a Ana está com o cadastro certo?"}).json()["mensagem"]
    assert m["texto"] == "O resto do cadastro também está em dia."
    # an answer whose only words came beside a lookup keeps them
    roteiro["respostas"] = [ferramenta("buscar_pacientes", {"texto": "ana"}, 1, dizer="Vou ver."), texto("")]
    assert c.post("/api/secretaria/conversa", json={"texto": "e a Ana?"}).json()["mensagem"]["texto"] == "Vou ver."


def test_remarcar_pelo_nome_e_pelo_horario(roteiro):
    c, slug = _psi("conv-remarcar@exemplo.com.br", "Helena Duarte")
    pid = c.post("/api/patients", json={"nome": "Gustavo Daniel", "telefone": "11987654321"}).json()["id"]
    aid = c.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-06T10:00", "forcar": True}).json()["ids"][0]
    roteiro["respostas"] = [ferramenta("remarcar_sessao", {"paciente": "gustavo", "quando": "2026-10-06T10:00", "novo_inicio": "2026-10-06T14:00"},
                                       dizer="Preparei a mudança para as 14h. Confere?")]
    p = c.post("/api/secretaria/conversa", json={"texto": "passa o Gustavo de amanhã para as 14h"}).json()["mensagem"]["propostas"][0]
    assert "Gustavo Daniel" in p["resumo"] and "14h" in p["resumo"]
    c.post("/api/secretaria/conversa", json={"texto": "pode"})
    assert _ler(slug, "SELECT inicio FROM appointments WHERE id = ?", aid) == [{"inicio": "2026-10-06T14:00"}]


def test_o_que_cada_pedido_leva_e_custa(roteiro):
    """Few tools with each request (the rarer ones by name or found by words), the fixed part and the day's part in the
    cache for an hour, no thinking, and a 1-hour cache write priced at twice the input."""
    c, slug = _psi("conv-custo@exemplo.com.br", "Helena Duarte")
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"buscar": "registrar custo aluguel"}, 1),
                            ferramenta("acao_no_navid", {"acao": "registrar-um-custo-da-clinica", "corpo": {"descricao": "Aluguel", "categoria": "aluguel",
                                                                                                        "tipo": "mensal", "valor": 1500, "dia": 10},
                                                         "descricao": "Aluguel todo dia 10."}, 2, dizer="Preparei o aluguel. Confere?")]
    m = c.post("/api/secretaria/conversa", json={"texto": "registre o aluguel de 1500 todo dia 10"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Registrar um custo da clínica: Aluguel, R$ 1.500, todo mês, dia 10"
    achou = _resultados(roteiro["pedidos"][1])[0]["content"]  # the search is a lookup: the turn goes on, and ends at the card
    assert '"registrar-um-custo-da-clinica"' in achou and "opcionais: dia" in achou and len(roteiro["pedidos"]) == 2
    pedido = roteiro["pedidos"][0]
    nomes = [t["name"] for t in pedido["tools"]]
    assert len(nomes) <= 14 and "acao_no_navid" in nomes and "criar_lembrete" not in nomes and "cadastrar_paciente" not in nomes
    assert pedido["thinking"] == {"type": "disabled"} and pedido["output_config"] == {"effort": "low"}
    assert [b.get("cache_control") for b in pedido["system"]] == [{"type": "ephemeral", "ttl": "1h"}] * 2 + [None]
    # a rarer tool asked by name with its fields wrong: the refusal says which fields it takes
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "criar_lembrete", "corpo": {}}), texto("Qual o lembrete?")]
    c.post("/api/secretaria/conversa", json={"texto": "me lembra"})
    erro = _resultados(roteiro["pedidos"][-1])[0]
    assert erro["is_error"] and "Campos de criar_lembrete: titulo" in erro["content"]
    # the price: what was written to the 1-hour cache costs twice the input; the rest of the writes, the 5-minute price
    uso = ia._Uso({"input_tokens": 100, "output_tokens": 50, "cache_read_input_tokens": 3000, "cache_creation_input_tokens": 1000, "cache_1h": 800})
    p = ia.PRECOS[secretaria.MODELO]
    assert abs(ia.custo(secretaria.MODELO, uso) - (100 * p[0] + 50 * p[1] + 3000 * p[2] + 200 * p[3] + 800 * p[0] * 2) / 1e6) < 1e-12


def test_contas_pagas_e_voltar_para_nao_paga_pelo_catalogo(roteiro):
    c, slug = _psi("conv-conta@exemplo.com.br", "Helena Duarte")
    did = _sql(slug, "INSERT INTO despesas (descricao, categoria, valor, data, mes, paga_em, criado_em) VALUES ('Internet', 'internet', 120, '2026-10-10', "
                     "'2026-10', '2026-10-03', '2026-10-01T09:00')")
    roteiro["respostas"] = [varias(("acao_no_navid", {"acao": "voltar-uma-conta-para-nao-paga", "ids": {"did": did}, "corpo": {"paga": True},
                                                      "descricao": "A internet volta para não paga."}), dizer="Preparei. Confere?")]
    p = c.post("/api/secretaria/conversa", json={"texto": "a internet não foi paga, desfaz"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"].startswith("Voltar uma conta para não paga") and "Paga: não" in p["detalhe"]  # the title's own value, not the model's
    assert c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]["estado"] == "feita"
    assert _ler(slug, "SELECT paga_em FROM despesas WHERE id = ?", did) == [{"paga_em": None}]
