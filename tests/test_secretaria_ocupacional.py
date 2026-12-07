"""A Íris na medicina do trabalho, com o modelo trocado por um roteiro: as consultas (empresas, colaboradores, fila do
dia, vencimentos), os cartões (cadastrar empresa e colaborador, marcar exame, registrar a chegada, convocar, gerar a
fatura, liberar o portal da empresa), as ações das telas pelo catálogo, o que ela repara sozinha e o guia das NRs."""
import json

from app import secretaria
from tests.test_secretaria import _ler, _psi, _resultados, ferramenta, roteiro, texto  # noqa: F401 (roteiro: the fixture)


def _aprovar(c, m):
    feitas = c.post("/api/secretaria/propostas/aprovar", json={"ids": [p["id"] for p in m["propostas"]]}).json()["propostas"]
    assert all(f["estado"] == "feita" for f in feitas), feitas
    return feitas


def test_iris_cuida_da_clinica_de_medicina_do_trabalho(roteiro):
    c, slug = _psi("iris.mt@exemplo.com.br", "Dra. Helena Prado")
    # a empresa e o colaborador, pelos cartões
    roteiro["respostas"] = [ferramenta("cadastrar_empresa", {"razao_social": "Metalúrgica Vale Ltda", "nome_fantasia": "Metal Vale", "cnpj": "11.222.333/0001-81",
                                                             "cnae": "2511000", "contato_nome": "Rita", "contato_telefone": "19998765432",
                                                             "modelo": "por_exame"}), texto("Preparei o cadastro da Metal Vale.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "cadastra a metalúrgica vale"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Cadastrar a empresa Metalúrgica Vale Ltda, CNPJ 11.222.333/0001-81"
    feita = _aprovar(c, m)[0]
    eid = feita["extra"]["ref"]
    assert feita["extra"]["link"]["caminho"] == f"/empresas/{eid}"
    roteiro["respostas"] = [ferramenta("cadastrar_colaborador", {"empresa": "metal vale", "nome": "João Batista Souza", "cpf": "529.982.247-25",
                                                                 "nascimento": "12/03/1990", "admissao": "2026-10-20", "setor": "Produção",
                                                                 "cargo": "Operador de prensa", "telefone": "19999990000"}), texto("Preparei.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "cadastra o joão na metal vale"}).json()["mensagem"]
    p = m["propostas"][0]
    assert p["resumo"] == "Cadastrar João Batista Souza em Metal Vale, CPF 529.982.247-25" and "Cria também: Produção, Operador de prensa" in p["detalhe"]
    tid = _aprovar(c, m)[0]["extra"]["ref"]
    assert _ler(slug, "SELECT c.nome FROM trabalhadores t JOIN empresa_cargos c ON c.id = t.cargo_id WHERE t.id = ?", tid)[0]["nome"] == "Operador de prensa"
    # ela acha o colaborador e vê que falta o ASO
    roteiro["respostas"] = [ferramenta("buscar_colaboradores", {"texto": "joão"}), texto("O João ainda não tem ASO.")]
    c.post("/api/secretaria/conversa", json={"texto": "e o joão?"})
    achado = json.loads(_resultados(roteiro["pedidos"][-1])[0]["content"])["colaboradores"][0]
    assert achado["nome"] == "João Batista Souza" and achado["situacao"] == "sem_aso" and achado["pendente"]
    # marca o admissional; registra a chegada; a fila do dia mostra
    roteiro["respostas"] = [ferramenta("agendar_exame", {"colaborador": "João Batista", "tipo": "admissional", "inicio": "2026-10-05T15:00"}),
                            texto("Preparei o admissional do João.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "marca o admissional do joão hoje às 15h"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"].startswith("Marcar o exame admissional de João Batista Souza (Metal Vale)")
    aid = _aprovar(c, m)[0]["extra"]["ref"]
    roteiro["respostas"] = [ferramenta("agendar_exame", {"colaborador": "João Batista", "tipo": "admissional"}), texto("Já existe.")]
    c.post("/api/secretaria/conversa", json={"texto": "marca de novo"})
    assert "já tem um exame admissional em aberto" in _resultados(roteiro["pedidos"][-1])[0]["content"]
    roteiro["respostas"] = [ferramenta("registrar_chegada", {"colaborador": "joão"}), texto("Preparei a chegada.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "o joão chegou"}).json()["mensagem"]
    _aprovar(c, m)
    assert _ler(slug, "SELECT status FROM atendimentos WHERE id = ?", aid)[0]["status"] == "aguardando"
    roteiro["respostas"] = [ferramenta("ver_fila_do_dia", {}), texto("O João está na triagem.")]
    c.post("/api/secretaria/conversa", json={"texto": "quem está na clínica?"})
    fila = json.loads(_resultados(roteiro["pedidos"][-1])[0]["content"])["atendimentos"]
    assert fila[0]["nome"] == "João Batista Souza" and fila[0]["etapa_nome"] == "Triagem"
    # pelo catálogo das telas: o afastamento de outro colaborador
    t2 = c.post("/api/oc/trabalhadores", json={"empresa_id": eid, "nome": "Maria das Dores", "cpf": "111.444.777-35"}).json()["id"]
    roteiro["respostas"] = [ferramenta("acao_no_navid", {"acao": "registrar-o-afastamento-de-um-colaborador", "ids": {"trabalhador_id": t2},
                                                         "corpo": {"inicio": "2026-09-01", "motivo": "doenca"}}), texto("Preparei o afastamento.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "a maria está afastada desde 1/9"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"].startswith("Registrar o afastamento de um colaborador: Maria das Dores (Metal Vale)")
    _aprovar(c, m)
    assert _ler(slug, "SELECT status FROM trabalhadores WHERE id = ?", t2)[0]["status"] == "afastado"
    # convocar quem precisa de exame (sem quem já tem exame marcado e sem quem está afastado), para o contato da empresa
    c.post("/api/oc/trabalhadores", json={"empresa_id": eid, "nome": "Carlos Nunes", "cpf": "390.533.447-05", "admissao": "2026-09-10"})
    roteiro["respostas"] = [ferramenta("convocar_vencidos", {"empresa": "metal vale"}), texto("Preparei a convocação.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "convoca o pessoal da metal vale"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Convocar 1 colaborador(es) da Metal Vale para exames"
    feita = _aprovar(c, m)[0]
    zap = feita["extra"]["whatsapp"]
    assert zap["telefone"] == "19998765432" and "Carlos Nunes" in zap["texto"] and "João" not in zap["texto"] and "Maria" not in zap["texto"]
    # o exame concluído vira fatura; o portal da empresa sai com o link
    for x in c.get(f"/api/oc/atendimentos/{aid}").json()["exames"]:
        c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "dispensado"})
    c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {}})
    c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": "apto", "medico": {"crm": "123", "uf": "SP"}})
    roteiro["respostas"] = [ferramenta("gerar_fatura", {"empresa": "metal vale", "competencia": "2026-10"}), texto("Preparei a fatura.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "fatura de outubro da metal vale"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Gerar a fatura de outubro de 2026 de Metal Vale: R$ 60"
    _aprovar(c, m)
    assert _ler(slug, "SELECT valor FROM faturas")[0]["valor"] == 60.0
    roteiro["respostas"] = [ferramenta("liberar_portal_empresa", {"empresa": "metal vale", "nome": "Rita Ramos", "email": "rita@metalvale.com.br",
                                                                  "telefone": "19998765432"}), texto("Preparei o acesso da Rita.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "libera o portal para a rita"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"].endswith("como master")
    feita = _aprovar(c, m)[0]
    assert "/empresa/" in feita["extra"]["copiar"]["texto"] and feita["extra"]["whatsapp"]["telefone"] == "19998765432"
    # o que ela repara sozinha: um pedido de exame sem dia marcado
    c.post("/api/oc/atendimentos", json={"trabalhador_id": t2, "tipo": "retorno"})
    itens = c.get("/api/secretaria/atencao").json()["itens"]
    assert itens[0]["chave"] == "oc:pedidos" and itens[0]["botao"] == "Agendar"
    # o guia das NRs, nas palavras da clínica
    achado = secretaria.guia({"tema": "periodicidade da audiometria"})["guia"]
    assert "Anexo II" in achado and "120 dias" in achado
    assert "Quem vem hoje?" in c.get("/api/secretaria").json()["sugestoes"]


def test_iris_importa_a_planilha_de_colaboradores(roteiro):
    import base64
    c, slug = _psi("iris.mt-planilha@exemplo.com.br", "Dra. Helena Prado")
    eid = c.post("/api/oc/empresas", json={"razao_social": "Supermercado Bom Preço Ltda", "nome_fantasia": "Bom Preço", "inscricao": "11.222.333/0001-81"}).json()["id"]
    existente = c.post("/api/oc/trabalhadores", json={"empresa_id": eid, "nome": "Ana Lima", "cpf": "529.982.247-25"}).json()["id"]
    # as linhas coladas na conversa: um novo, um que atualiza pelo CPF e uma linha com o CPF errado, que fica de fora
    colado = ("Nome\tCPF\tNascimento\tAdmissão\tSetor\tFunção\n"
              "Bruno Costa\t111.444.777-35\t02/05/1995\t01/10/2026\tAçougue\tAçougueiro\n"
              "Ana Lima\t529.982.247-25\t10/10/1990\t\tFrente de caixa\tOperadora de caixa\n"
              "Carla Dias\t123.456.789-00\t03/03/2000\t\tAçougue\tAçougueira\n")
    roteiro["respostas"] = [ferramenta("importar_colaboradores", {"empresa": "bom preço", "texto": colado}), texto("Preparei a importação.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "importa esses do bom preço"}).json()["mensagem"]
    p = m["propostas"][0]
    assert p["resumo"] == "Importar 2 colaborador(es) na Bom Preço: 1 novo(s) e 1 atualizado(s)"
    assert "linha 3 (Carla Dias)" in p["detalhe"] and "Colunas lidas: Nome, CPF, Nascimento" in p["detalhe"]
    feita = _aprovar(c, m)[0]
    assert feita["extra"]["link"]["caminho"] == f"/colaboradores?empresa={eid}"
    pessoas = {r["nome"]: r for r in _ler(slug, "SELECT t.id, t.nome, t.nascimento, c.nome cargo FROM trabalhadores t "
                                                "LEFT JOIN empresa_cargos c ON c.id = t.cargo_id")}
    assert set(pessoas) == {"Ana Lima", "Bruno Costa"} and pessoas["Ana Lima"]["id"] == existente
    assert pessoas["Ana Lima"]["nascimento"] == "1990-10-10" and pessoas["Bruno Costa"]["cargo"] == "Açougueiro"
    # a planilha enviada pelo clipe
    csv = "nome;cpf;funcao\nDiego Rocha;390.533.447-05;Repositor\n".encode()
    anexo = c.post("/api/secretaria/anexos", json={"nome": "novos.csv", "dados": base64.b64encode(csv).decode()}).json()
    aid = anexo.get("id") or anexo["anexo"]["id"]
    roteiro["respostas"] = [ferramenta("importar_colaboradores", {"empresa_id": eid, "anexo_id": aid}), texto("Preparei.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "põe essa planilha no bom preço", "anexos": [aid]}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Importar 1 colaborador(es) na Bom Preço: 1 novo(s) e 0 atualizado(s)"
    _aprovar(c, m)
    assert _ler(slug, "SELECT COUNT(*) n FROM trabalhadores")[0]["n"] == 3


def test_iris_manda_lembrete_e_abre_pesquisa_psicossocial(roteiro):
    c, slug = _psi("iris.mt-lembrete@exemplo.com.br", "Dra. Helena Prado")
    eid = c.post("/api/oc/empresas", json={"razao_social": "Supermercado Bom Preço Ltda", "nome_fantasia": "Bom Preço", "inscricao": "11.222.333/0001-81"}).json()["id"]
    tid = c.post("/api/oc/trabalhadores", json={"empresa_id": eid, "nome": "Bruno Costa", "cpf": "111.444.777-35", "telefone": "19999990000"}).json()["id"]
    c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": "admissional", "agendado_para": "2026-10-06T08:00"})
    # ela vê o pedido no que precisa de atenção e prepara o lembrete, com o WhatsApp pronto
    assert any(i["chave"] == "oc:lembretes" for i in c.get("/api/secretaria/atencao").json()["itens"])
    roteiro["respostas"] = [ferramenta("lembrar_exame", {"colaborador": "bruno"}), texto("Preparei o lembrete do Bruno.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "manda o lembrete do bruno"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"].startswith("Mandar o lembrete do exame de Bruno Costa")
    feita = _aprovar(c, m)[0]
    assert feita["extra"]["whatsapp"]["telefone"] == "19999990000" and "Leve um documento" in feita["extra"]["whatsapp"]["texto"]
    assert _ler(slug, "SELECT lembrete_em FROM atendimentos")[0]["lembrete_em"]
    # a pesquisa psicossocial da NR-1, com a mensagem e o link para o RH
    roteiro["respostas"] = [ferramenta("abrir_pesquisa_psicossocial", {"empresa": "bom preço"}), texto("Preparei a pesquisa.")]
    m = c.post("/api/secretaria/conversa", json={"texto": "abre a pesquisa psicossocial do bom preço"}).json()["mensagem"]
    assert m["propostas"][0]["resumo"] == "Abrir a pesquisa de fatores psicossociais (NR-1) da Bom Preço"
    feita = _aprovar(c, m)[0]
    assert f"/c/{slug}/pesquisa/" in feita["extra"]["copiar"]["texto"]
    roteiro["respostas"] = [ferramenta("abrir_pesquisa_psicossocial", {"empresa": "bom preço"}), texto("Já existe.")]
    c.post("/api/secretaria/conversa", json={"texto": "abre de novo"})
    assert "já tem uma pesquisa psicossocial aberta" in _resultados(roteiro["pedidos"][-1])[0]["content"]
