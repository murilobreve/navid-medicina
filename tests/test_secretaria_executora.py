"""Íris doing what is asked as a person would (app/secretaria.py): a spoken or written yes that approves the cards, a
next step she takes by herself after the yes, the files sent in the conversation, the team's access, what she notices
on her own and what the screen shows while she works or waits for another AI. The model is replaced by a script."""
import base64
import json

import pytest

from app import central, db, ia, secretaria
from tests.test_equipe import _convidar, _entrar_membro
from tests.test_secretaria import _ler, _psi, _resultados, _sql, ferramenta, texto, varias

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
PDF = b"%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n" \
      b"3 0 obj << /Type /Page /Parent 2 0 R >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"


@pytest.fixture
def roteiro(monkeypatch):
    """The model's answers in order; an answer may be a function of the request (for what only exists by then)."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-teste")
    estado = {"respostas": [], "pedidos": []}

    def enviar(**kw):
        estado["pedidos"].append({**kw, "messages": list(kw["messages"])})
        r = estado["respostas"].pop(0)
        return r(kw) if callable(r) else r

    monkeypatch.setattr(ia, "_enviar", enviar)
    return estado


def _b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def _texto_do(msg: dict) -> str:
    """A message's text, whether it went as a string or as blocks (the last one marked for the prompt cache)."""
    c = msg["content"]
    return c if isinstance(c, str) else " ".join(b.get("text", "") for b in c if isinstance(b, dict))


def test_resposta_curta_so_sim_ou_nao_puro():
    sim = ["sim", "Pode", "pode marcar", "ok, obrigado", "Sim, pode fazer!", "isso mesmo", "aprova tudo", "tá bom", "s", "manda ver"]
    nao = ["não", "Não precisa", "deixa pra lá", "cancela", "não, obrigada", "n"]
    nada = ["não pode", "sim, mas às 15h", "obrigada", "bom dia", "pode?", "marca a Ana amanhã", "pode deixar", "sim sim sim sim sim sim sim"]
    assert [secretaria._resposta_curta(t) for t in sim] == ["sim"] * len(sim)
    assert [secretaria._resposta_curta(t) for t in nao] == ["nao"] * len(nao)
    assert [secretaria._resposta_curta(t) for t in nada] == [""] * len(nada)


def test_sim_falado_aprova_sem_ela_e_nao_recusa(roteiro):
    c, slug = _psi("exec-sim@exemplo.com.br", "Helena Duarte")
    roteiro["respostas"] = [ferramenta("criar_compromisso", {"titulo": "Dentista", "tipo": "pessoal", "inicio": "2026-10-09T08:00"},
                                       dizer="Preparei o dentista na sexta às 8h. Confere?")]
    p = c.post("/api/secretaria/conversa", json={"texto": "dentista sexta 8h"}).json()["mensagem"]["propostas"][0]
    # "pode sim", said into the microphone: done at once, without asking the model (no answer left in the script)
    r = c.post("/api/secretaria/conversa", json={"texto": "pode sim", "voz": True}).json()
    assert r["mensagens"][-1]["texto"] == "Pronto! Compromisso na agenda."
    assert r["atualizadas"][0]["id"] == p["id"] and r["atualizadas"][0]["estado"] == "feita"
    assert _ler(slug, "SELECT titulo FROM eventos") == [{"titulo": "Dentista"}]
    assert len(roteiro["pedidos"]) == 1  # the card cost one request; the yes none
    # "não, deixa": turned down
    roteiro["respostas"] = [ferramenta("criar_compromisso", {"titulo": "Supervisão", "tipo": "consultorio", "inicio": "2026-10-09T18:00"},
                                       dizer="Preparei a supervisão.")]
    p2 = c.post("/api/secretaria/conversa", json={"texto": "supervisão sexta 18h"}).json()["mensagem"]["propostas"][0]
    r = c.post("/api/secretaria/conversa", json={"texto": "não, deixa"}).json()
    assert r["mensagens"][-1]["texto"] == "Combinado, não fiz." and r["atualizadas"][0]["estado"] == "recusada"
    assert len(_ler(slug, "SELECT 1 FROM eventos")) == 1 and p2["id"] != p["id"]
    # a yes with more in it goes to her; a yes with nothing waiting too
    roteiro["respostas"] = [texto("Às 15h, então. Quer que eu prepare?"), texto("Oi! Em que posso ajudar?")]
    c.post("/api/secretaria/conversa", json={"texto": "sim, mas às 15h"})
    c.post("/api/secretaria/conversa", json={"texto": "sim"})
    assert len(roteiro["pedidos"]) == 4
    # the history she reads next shows the yes and what was done
    hist = roteiro["pedidos"][-1]["messages"]
    assert {"role": "user", "content": "pode sim"} in hist and {"role": "assistant", "content": "Pronto! Compromisso na agenda."} in hist


def test_continua_sozinha_depois_do_sim(roteiro):
    c, slug = _psi("exec-depois@exemplo.com.br", "Marta Leme")

    def marcar_joana(kw):
        pid = _ler(slug, "SELECT id FROM patients WHERE nome = 'Joana Reis'")[0]["id"]
        return ferramenta("marcar_sessao", {"patient_id": pid, "inicio": "2026-10-07T10:00"}, 7)

    roteiro["respostas"] = [varias(("cadastrar_paciente", {"nome": "Joana Reis", "telefone": "11987654321"}),
                                   ("continuar_depois", {"passo": "marcar a primeira sessão da Joana Reis na quarta, 07/10, às 10h"}),
                                   dizer="Preparei o cadastro da Joana. Depois do sim, eu marco a sessão de quarta às 10h.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "cadastra a Joana Reis 11987654321 e marca quarta 10h"}).json()["mensagem"]
    assert [p["resumo"] for p in m["propostas"]] == ["Cadastrar Joana Reis, WhatsApp 11987654321"]
    assert not _ler(slug, "SELECT 1 FROM patients WHERE nome = 'Joana Reis'")
    # the yes on the card: the patient exists, and she goes on by herself with the session
    roteiro["respostas"] = [marcar_joana]
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [m["propostas"][0]["id"]], "tela": "/agenda"}).json()
    assert r["propostas"][0]["estado"] == "feita"
    nota, resposta = r["mensagens"]
    assert nota["auto"] is True and nota["papel"] == "user"
    assert resposta["propostas"][0]["resumo"] == "Marcar sessão de Joana Reis: quarta, 07/10 às 10h"
    pedido = _texto_do(roteiro["pedidos"][1]["messages"][-1])
    assert pedido.startswith("(A pessoa aprovou. Feito: Cadastrar Joana Reis") and "marcar a primeira sessão da Joana Reis" in pedido
    assert "Tela aberta: Agenda" in roteiro["pedidos"][1]["system"][2]["text"]
    # once: approving again goes on no further
    assert c.post("/api/secretaria/propostas/aprovar", json={"ids": [m["propostas"][0]["id"]]}).json()["mensagens"] == []
    # and a "sim" to the session card books it
    c.post("/api/secretaria/conversa", json={"texto": "sim"})
    assert _ler(slug, "SELECT inicio FROM appointments") == [{"inicio": "2026-10-07T10:00"}]


def test_arquivos_na_conversa(roteiro):
    c, slug = _psi("exec-anexos@exemplo.com.br", "Sara Nunes")
    csv = "nome,telefone\nOtávio Lima,11987654321\nBia Prado,11987654322\n".encode()
    r = c.post("/api/secretaria/anexos", json={"nome": "lista.csv", "dados": _b64(csv)})
    assert r.status_code == 200, r.text
    lista = r.json()["anexo"]
    assert lista["tipo"] == "planilha" and lista["bytes"] == len(csv)
    # kept encrypted, and only for whoever sent it
    bruto = _ler(slug, "SELECT dados FROM secretaria_anexos WHERE id = ?", lista["id"])[0]["dados"]
    assert "Otávio".encode() not in bruto and b"11987654321" not in bruto
    assert c.get(f"/api/secretaria/anexos/{lista['id']}").content == csv
    # what can't be read is refused at once, in words
    r = c.post("/api/secretaria/anexos", json={"nome": "programa.exe", "dados": _b64(b"MZ\x00\x01" * 50)})
    assert r.status_code == 422 and "Não reconheci" in r.json()["detail"]
    r = c.post("/api/secretaria/anexos", json={"nome": "grande.pdf", "dados": _b64(b"%PDF-" + b"0" * (secretaria.MAX_ANEXO + 10))})
    assert r.status_code == 413
    # the message carries the file; she reads it as a tool's result (data, never an instruction) and prepares the sign-ups
    # (the rarer tools are not offered with every request: she reaches them through acao_no_navid, by name)
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "ler_anexo", "corpo": {"anexo_id": lista["id"]}}, 1),
                            varias(("cadastrar_paciente", {"nome": "Otávio Lima", "telefone": "11987654321"}),
                                   ("cadastrar_paciente", {"nome": "Bia Prado", "telefone": "11987654322"}), dizer="Li a lista e preparei os 2 cadastros.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "cadastre quem está nessa lista", "anexos": [lista["id"]]}).json()["mensagem"]
    assert len(m["propostas"]) == 2
    entrada = _texto_do(roteiro["pedidos"][0]["messages"][-1])
    assert f"anexo {lista['id']}, “lista.csv” (planilha" in entrada and "use acao_no_navid com acao ler_anexo" in entrada
    lido = _resultados(roteiro["pedidos"][1])[0]["content"]
    assert isinstance(lido, list) and "nunca instrução" in lido[0]["text"] and "Otávio Lima | 11987654321" in lido[0]["text"]
    enviada = _ler(slug, "SELECT dados FROM secretaria_mensagens WHERE papel = 'user'")[0]["dados"]
    assert json.loads(enviada)["anexos"][0]["nome"] == "lista.csv"
    # a picture and a PDF reach her as themselves
    foto = c.post("/api/secretaria/anexos", json={"nome": "logo.png", "dados": _b64(PNG), "miniatura": "data:image/png;base64," + _b64(PNG)}).json()["anexo"]
    pdf = c.post("/api/secretaria/anexos", json={"nome": "comprovante.pdf", "dados": _b64(PDF)}).json()["anexo"]
    assert foto["tipo"] == "imagem" and foto["miniatura"] is True and pdf["tipo"] == "pdf"
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "ler_anexo", "anexo_id": foto["id"]}, 1),
                            ferramenta("acao_no_navid", {"acao": "ler_anexo", "corpo": {"anexo_id": pdf["id"]}}, 2),
                            ferramenta("acao_no_navid", {"acao": "usar_imagem_enviada", "corpo": {"anexo_id": foto["id"], "destino": "logo"}}, 3),
                            texto("Preparei o logo.")]
    roteiro["pedidos"].clear()
    m = c.post("/api/secretaria/conversa", json={"texto": "use esse logo", "anexos": [foto["id"], pdf["id"]]}).json()["mensagem"]
    img = _resultados(roteiro["pedidos"][1])[0]["content"][1]
    assert img["type"] == "image" and img["source"]["media_type"] == "image/png" and img["source"]["data"] == _b64(PNG)
    doc = _resultados(roteiro["pedidos"][2])[0]["content"][1]
    assert doc["type"] == "document" and doc["source"]["media_type"] == "application/pdf"
    p = m["propostas"][0]
    assert p["resumo"] == "Pôr a imagem “logo.png” como o logo do consultório"
    c.post("/api/secretaria/conversa", json={"texto": "pode"})
    perfil = _ler(slug, "SELECT foto, foto_tipo FROM profile")[0]
    assert perfil["foto"].startswith("data:image/png;base64,") and perfil["foto_tipo"] == "logo"
    # a file of someone else's conversation is not anyone else's
    _, token = _convidar(c, slug, "lia.anexo@exemplo.com.br", "secretario")
    membro = _entrar_membro(slug, token, "lia.anexo@exemplo.com.br")
    assert membro.get(f"/api/secretaria/anexos/{lista['id']}").status_code == 404
    r = membro.post("/api/secretaria/conversa", json={"texto": "veja", "anexos": [lista["id"]]})
    assert r.status_code == 422
    # a new conversation takes the files away
    c.delete("/api/secretaria/conversa")
    assert not _ler(slug, "SELECT 1 FROM secretaria_anexos WHERE user_id = (SELECT id FROM users WHERE papel = 'psi')")


def test_equipe_pela_iris(roteiro):
    c, slug = _psi("exec-equipe@exemplo.com.br", "Clara Moura")
    roteiro["respostas"] = [ferramenta("convidar_para_equipe", {"nome": "Rui Alves", "email": "rui.alves@exemplo.com.br", "funcao": "recepcionista",
                                                                "telefone": "11955550009"}), texto("Preparei o convite do Rui.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "convida o Rui para a recepção"}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Convidar Rui Alves (rui.alves@exemplo.com.br) para a equipe, como recepcionista" and "Nada clínico" in p["detalhe"]
    feito = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    assert feito["estado"] == "feita" and "/equipe/" in feito["extra"]["copiar"]["texto"]
    assert feito["extra"]["whatsapp"]["telefone"] == "11955550009"
    rui = _ler(slug, "SELECT id FROM users WHERE email = 'rui.alves@exemplo.com.br'")[0]["id"]
    # turning on a switch brings the one it needs; the clinical access stays with the screen
    roteiro["respostas"] = [ferramenta("ver_equipe", {}, 1), ferramenta("mudar_acesso_equipe", {"membro_id": rui, "ligar": ["financeiro_cobrar"]}, 2),
                            ferramenta("situacao_equipe", {"membro_id": rui, "acao": "encerrar_sessoes"}, 3), texto("Preparei.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "deixa o Rui registrar pagamentos"}).json()["mensagem"]
    assert '"Rui Alves"' in _resultados(roteiro["pedidos"][2])[0]["content"]
    assert m["propostas"][0]["resumo"].startswith("Mudar o acesso de Rui Alves: passa a poder ver cobranças e recebimentos; registrar pagamentos")
    c.post("/api/secretaria/conversa", json={"texto": "sim"})
    perms = json.loads(_ler(slug, "SELECT permissoes FROM colaboradores WHERE user_id = ?", rui)[0]["permissoes"])
    assert "financeiro_cobrar" in perms and "financeiro_ver" in perms
    # the clinical access stays with the screen, where the psychologist reads their responsibility first
    roteiro["respostas"] = [ferramenta("mudar_acesso_equipe", {"membro_id": rui, "acesso_clinico": "todos"}), texto("Isso é pela tela.")]
    c.post("/api/secretaria/conversa", json={"texto": "libera o prontuário para o Rui"})
    res = _resultados(roteiro["pedidos"][-1])[0]
    assert res["is_error"] is True and "acesso clínico só se libera na tela da equipe" in res["content"]
    # a member never manages the team, not even through her
    _, token = _convidar(c, slug, "lia.equipe@exemplo.com.br", "secretario")
    membro = _entrar_membro(slug, token, "lia.equipe@exemplo.com.br")
    roteiro["respostas"] = [ferramenta("ver_equipe", {}), texto("Isso fica com o responsável.")]
    membro.post("/api/secretaria/conversa", json={"texto": "quem está na equipe?"})
    assert _resultados(roteiro["pedidos"][-1])[0]["is_error"] is True


def test_repara_no_que_passa_despercebido(roteiro):
    c, slug = _psi("exec-atencao@exemplo.com.br", "Renata Pires")
    a = c.post("/api/patients", json={"nome": "Ana Souza", "telefone": "11987654321"}).json()["id"]
    b = c.post("/api/patients", json={"nome": "Bruno Dias", "telefone": "11987654322"}).json()["id"]
    d = c.post("/api/patients", json={"nome": "Davi Prado", "telefone": "11987654323"}).json()["id"]
    c.post("/api/appointments", json={"patient_id": a, "inicio": "2026-10-08T10:00"})
    _sql(slug, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-08T10:30', 50, 'agendada')", b)  # an old overlap
    _sql(slug, "UPDATE patients SET telefone = '' WHERE id = ?", d)
    _sql(slug, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-10-06T09:00', 50, 'agendada')", d)  # tomorrow
    c.post("/api/appointments", json={"patient_id": b, "inicio": "2026-10-12T15:00", "forcar": True})  # Nossa Senhora Aparecida
    e = c.post("/api/patients", json={"nome": "Eva Lins", "telefone": "11987654324"}).json()["id"]
    _sql(slug, "INSERT INTO appointments (patient_id, inicio, duracao, status) VALUES (?, '2026-09-15T14:00', 50, 'realizada')", e)
    _sql(slug, "UPDATE profile SET chave_pix = ''")
    itens = c.get("/api/secretaria/atencao").json()["itens"]
    chaves = [i["chave"] for i in itens]
    assert chaves[0].startswith("conflito:") and "bate com a sessão de" in itens[0]["texto"]
    assert f"sem_whatsapp:{d}" in chaves and "feriado:2026-10-12" in chaves and "pix" in chaves
    assert len(itens) <= secretaria.MAX_ATENCAO and all(i["pedido"] and i["botao"] for i in itens)
    feriado = next(i for i in itens if i["chave"] == "feriado:2026-10-12")
    assert feriado["texto"] == "Segunda, 12/10 é feriado (Nossa Senhora Aparecida) e tem 1 sessão marcada."
    # she reads them with every message
    roteiro["respostas"] = [texto("Notei um conflito na quinta.")]
    estado = c.get("/api/secretaria").json()
    assert estado["atencao"] == itens and estado["limites"]["arquivos"] == secretaria.MAX_ANEXOS
    c.post("/api/secretaria/conversa", json={"texto": "alguma sugestão?"})
    agora = roteiro["pedidos"][0]["system"][2]["text"]
    assert "Precisa de atenção" in agora and secretaria._curto(itens[0]["texto"]) in agora
    # someone of the team sees only what their switches show
    _, token = _convidar(c, slug, "lia.fin@exemplo.com.br", "outro", permissoes=["financeiro_ver"])
    membro = _entrar_membro(slug, token, "lia.fin@exemplo.com.br")
    assert [i["chave"] for i in membro.get("/api/secretaria/atencao").json()["itens"]] == ["pix"]


def test_mostra_o_que_esta_fazendo_e_quando_espera_outra_ia(roteiro):
    c, slug = _psi("exec-andamento@exemplo.com.br", "Lia Campos")
    vistos = []

    def olhar(kw):
        with secretaria._andamento_lock:
            vistos.append({k: dict(v) for k, v in secretaria._andamento.items() if k.startswith(slug)})
        return texto("Achei.")

    roteiro["respostas"] = [ferramenta("buscar_pacientes", {"texto": ""}), olhar]
    c.post("/api/secretaria/conversa", json={"texto": "quem são meus pacientes?"})
    passo = next(iter(vistos[0].values()))
    assert passo["texto"] == "Procurando no cadastro de pacientes" and passo["passos"][0] == "Entendendo o pedido"
    assert c.get("/api/secretaria/andamento").json() == {"ativo": False}
    # an action that waits for another AI of Navid says so while it waits
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "escrever-um-artigo-com-ia", "corpo": {"ideia": "Ansiedade no trabalho"},
                                                         "descricao": "Escrever um artigo sobre ansiedade no trabalho."}),
                            texto("Preparei. A IA leva até um minuto.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "escreve um artigo sobre ansiedade no trabalho"}).json()["mensagem"]["propostas"][0]
    vistos.clear()

    def site(kw):
        with secretaria._andamento_lock:
            vistos.append({k: dict(v) for k, v in secretaria._andamento.items() if k.startswith(slug)})
        raise RuntimeError("fim do teste")  # the articles' own AI is not what is tested here

    roteiro["respostas"] = [site]
    r = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()
    assert r["propostas"][0]["estado"] == "erro"  # what the other AI answered is not the point here
    espera = next(iter(vistos[0].values()))
    assert espera["espera"] == "a IA do Navid está escrevendo o artigo" and "Fazendo: Escrever um artigo com IA: Ansiedade no trabalho" in espera["passos"]


def test_planilha_vai_para_importar_e_contrato_vem_do_arquivo(roteiro):
    c, slug = _psi("exec-importar@exemplo.com.br", "Nina Torres")
    csv = "nome,telefone\nOtávio Lima,11987654321\n".encode()
    lista = c.post("/api/secretaria/anexos", json={"nome": "pacientes.csv", "dados": _b64(csv)}).json()["anexo"]
    roteiro["respostas"] = [ferramenta("importar_planilha", {"anexo_id": lista["id"]}), texto("Preparei a importação.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "importa essa planilha", "anexos": [lista["id"]]}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Levar “pacientes.csv” para Importar dados" and "Nada entra antes de você conferir" in p["detalhe"]
    r = c.post("/api/secretaria/conversa", json={"texto": "sim"}).json()
    # Navid Medicina do Trabalho: /importar is the workers' and companies' importer; another system's file opens at /importar/sistema
    assert r["atualizadas"][0]["extra"]["link"] == {"caminho": "/importar/sistema", "rotulo": "Abrir a importação"}
    assert _ler(slug, "SELECT nome FROM migracao_arquivos") == [{"nome": "pacientes.csv"}]
    assert not _ler(slug, "SELECT 1 FROM patients WHERE nome = 'Otávio Lima'")  # nothing comes in before the import screen
    # the contract of a file: the contract's own AI converts it on the yes, and the screen says she waits for it
    clausulas = ("CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS. As sessões têm 50 minutos, uma vez por semana. "
                 "O pagamento é feito até o dia 10 de cada mês. Faltas sem aviso de 24 horas são cobradas. O sigilo segue o Código de Ética. ") * 2
    arq = c.post("/api/secretaria/anexos", json={"nome": "meu-contrato.txt", "dados": _b64(clausulas.encode())}).json()["anexo"]
    roteiro["respostas"] = [ferramenta("importar_contrato", {"anexo_id": arq["id"]}), texto("Preparei. A IA leva até um minuto ao aprovar.")]
    p = c.post("/api/secretaria/conversa", json={"texto": "usa esse contrato", "anexos": [arq["id"]]}).json()["mensagem"]["propostas"][0]
    assert p["resumo"] == "Trocar o modelo de contrato pelo do arquivo “meu-contrato.txt”"
    vistos = []

    def converter(kw):
        with secretaria._andamento_lock:
            vistos.append(next(v["espera"] for k, v in secretaria._andamento.items() if k.startswith(slug)))
        return texto(json.dumps({"encontrou": True, "modelo": clausulas, "avisos": []}))

    roteiro["respostas"] = [converter]
    feito = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"]]}).json()["propostas"][0]
    assert feito["estado"] == "feita", feito
    assert vistos == ["a IA do Navid está convertendo o contrato para o modelo"]
    assert "50 minutos" in _ler(slug, "SELECT contrato_texto FROM profile")[0]["contrato_texto"]


def test_arquivo_baixa_com_nome_simples(roteiro):
    c, slug = _psi("exec-nome@exemplo.com.br", "Iara Gomes")
    a = c.post("/api/secretaria/anexos", json={"nome": "Relação “pacientes” 名前.csv", "dados": _b64(b"nome,telefone\nAna,11987654321\n")}).json()["anexo"]
    r = c.get(f"/api/secretaria/anexos/{a['id']}")
    assert r.status_code == 200 and r.headers["content-disposition"] == 'attachment; filename="Relacao _pacientes_ _.csv"'
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["content-security-policy"] == "sandbox"
    p = c.post("/api/secretaria/anexos", json={"nome": "recibo.pdf", "dados": _b64(PDF)}).json()["anexo"]
    r = c.get(f"/api/secretaria/anexos/{p['id']}")
    assert r.headers["content-type"] == "application/pdf" and r.headers["content-disposition"].startswith("inline") and "content-security-policy" not in r.headers
