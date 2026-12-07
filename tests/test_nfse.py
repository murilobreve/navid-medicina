"""NFS-e through Focus NFe, end to end through the API: the company registered with its A1 (never kept), a note issued,
processing, authorized by the webhook or by the minute loop, refused, cancelled, the patient's own link, and the
feature off without its token. Focus is never reached: nfse._http is replaced by a fake that answers like it does."""
import base64
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from app import admin, auth, central, db, jornada, main, nfse, tributos

PRINCIPAL = "token-principal-do-navid"
TOKEN_HOM = "tokenHomologacaoDaEmpresaQueNaoPodeFicarEmClaro"
TOKEN_PROD = "tokenProducaoDaEmpresaQueNaoPodeFicarEmClaro"
SEGREDO = "segredo-do-gatilho-de-teste"
SENHA_CERT = "senha-do-certificado-1234"
PFX = b"\x30\x82\x0a\x10" + b"certificado-a1-de-teste:" * 60
PFX_B64 = base64.b64encode(PFX).decode()
CNPJ = "11222333000181"
DADOS = {"cnpj": "11.222.333/0001-81", "razao_social": "Clínica Prado Psicologia Ltda", "inscricao_municipal": "1234567",
         "cep": "01310-100", "logradouro": "Avenida Paulista", "numero": "1000", "complemento": "sala 12", "bairro": "Bela Vista",
         "municipio": "São Paulo", "uf": "SP", "codigo_municipio": "3550308", "regime": "simples", "iss_no_das": True}
HOM = nfse.BASES["homologacao"]


def basic(token: str) -> str:
    return "Basic " + base64.b64encode(f"{token}:".encode()).decode()


class Focus:
    """Answers like Focus NFe (companies, NFS-e Nacional, hooks) and ViaCEP. `fora`: nothing answers."""

    def __init__(self):
        self.chamadas: list[tuple[str, str, dict, dict | None]] = []
        self.emissao = (202, {"status": "processando_autorizacao", "protocolo": "123"})
        self.consulta: dict[str, tuple[int, dict]] = {}
        self.cancelamento = (200, {"status": "cancelado"})
        self.validade = "2027-03-01T10:00:00-03:00"
        self.fora = False

    def __call__(self, metodo, url, headers=None, corpo=None):
        self.chamadas.append((metodo, url, dict(headers or {}), corpo))
        if self.fora:
            return 0, {}
        if url == nfse.EMPRESAS and metodo == "POST":
            return 200, {"id": 4321, "cnpj": corpo["cnpj"], "nome": corpo["nome"], "token_producao": TOKEN_PROD, "token_homologacao": TOKEN_HOM,
                         "certificado_valido_de": "2026-03-01T10:00:00-03:00", "certificado_valido_ate": self.validade, "certificado_cnpj": corpo["cnpj"]}
        if url == f"{nfse.EMPRESAS}/4321" and metodo == "PUT":
            return 200, {"id": 4321, "token_producao": "", "token_homologacao": "", "certificado_valido_ate": self.validade}
        if url == f"{nfse.EMPRESAS}/4321" and metodo == "GET":
            return 200, {"id": 4321, "token_producao": TOKEN_PROD, "token_homologacao": TOKEN_HOM, "certificado_valido_ate": self.validade}
        if url.endswith("/v2/hooks") and metodo == "POST":
            return 200, {"id": "Vj5rmkBq", "url": corpo["url"], "event": corpo["event"], "cnpj": corpo["cnpj"]}
        if "/v2/nfsen?ref=" in url and metodo == "POST":
            return self.emissao
        if "/v2/nfsen/" in url and metodo == "GET":
            return self.consulta.get(url.rsplit("/", 1)[1], (200, {"status": "processando_autorizacao", "ref": url.rsplit("/", 1)[1]}))
        if "/v2/nfsen/" in url and metodo == "DELETE":
            return self.cancelamento
        if url.startswith("https://viacep.com.br/ws/01310100/"):
            return 200, {"cep": "01310-100", "logradouro": "Avenida Paulista", "bairro": "Bela Vista", "localidade": "São Paulo", "uf": "SP", "ibge": "3550308"}
        raise AssertionError(f"chamada inesperada: {metodo} {url}")

    def emissoes(self) -> list[tuple[str, dict, dict]]:
        return [(parse_qs(urlparse(u).query)["ref"][0], h, c) for m, u, h, c in self.chamadas if m == "POST" and "/v2/nfsen?ref=" in u]


def autorizada(ref: str, numero: str = "74798") -> dict:
    return {"cnpj_prestador": CNPJ, "ref": ref, "status": "autorizado", "numero": numero, "codigo_verificacao": "ABC123",
            "data_emissao": "2026-10-05T13:00:00-03:00", "url": "https://www.nfse.gov.br/consultapublica/?tpc=1&chave=3550308",
            "caminho_xml_nota_fiscal": f"/arquivos/{CNPJ}_1/202610/XMLsNFSe/NFS{numero}-nfse.xml",
            "url_danfse": f"https://focusnfe.s3.sa-east-1.amazonaws.com/arquivos/{CNPJ}_1/202610/DANFSEs/NFS{numero}.pdf"}


@pytest.fixture(autouse=True)
def focus(monkeypatch):
    monkeypatch.setenv("NAVID_FOCUS_TOKEN", PRINCIPAL)
    monkeypatch.setenv("NAVID_FOCUS_WEBHOOK_SEGREDO", SEGREDO)
    monkeypatch.delenv("NAVID_FOCUS_AMBIENTE", raising=False)
    monkeypatch.setenv("NAVID_HOST_PRINCIPAL", "www.navid.com.br")  # the hook goes to the configured address only
    f = Focus()
    monkeypatch.setattr(nfse, "_http", f)
    auth._tentativas.clear()
    return f


def _novo(email: str) -> tuple[TestClient, str]:
    c = TestClient(main.app)
    r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Prado", "crp": "06/112233", "email": email, "senha": "senha-forte-1"})
    assert r.status_code == 200, r.text
    return c, r.json()["slug"]


def _pronta(c: TestClient) -> dict:
    assert c.put("/api/nfse", json=DADOS).status_code == 200
    r = c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": SENHA_CERT}, headers={"x-forwarded-proto": "https"})
    assert r.status_code == 200, r.text
    assert r.json()["pronta"] is True
    return r.json()


def _paciente(c: TestClient, nome: str, cpf: str = "") -> int:
    r = c.post("/api/patients", json={"nome": nome, "telefone": "11987654321", **({"cpf": cpf} if cpf else {})})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _cobranca(c: TestClient, pid: int, valor: float = 200, pago: bool = True) -> int:
    r = c.post("/api/charges", json={"patient_id": pid, "descricao": "Sessão de 01/10", "valor": valor, "vencimento": "2026-10-01",
                                      "pago": pago, "forma": "pix"})
    assert r.status_code == 200, r.text
    return r.json()["ids"][0]


def _nota(c: TestClient, cid: int) -> dict | None:
    return c.get(f"/api/nfse/cobrancas?ids={cid}").json()["notas"].get(str(cid))


def _aviso(slug: str, corpo: dict, segredo: str | None = None):
    """Focus' notice, with the consultório's own secret unless another is given."""
    return TestClient(main.app).post(f"/api/nfse/aviso/{slug}", json=corpo, headers={nfse.CABECALHO_AVISO: segredo or nfse._segredo(slug)})


def test_dados_de_teste_validos():
    assert tributos.cnpj_valido(CNPJ)
    assert all(jornada.cpf_valido(x) for x in ("52998224725", "11144477735", "12345678909"))


def test_desligada_sem_token(monkeypatch, focus):
    monkeypatch.delenv("NAVID_FOCUS_TOKEN")
    c, slug = _novo("nfse-desligada@exemplo.com.br")
    d = c.get("/api/nfse").json()
    assert d["servidor"] is False and d["pronta"] is False and d["empresa"]["cadastrada"] is False
    r = c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": SENHA_CERT})
    assert r.status_code == 503 and r.json()["detail"] == nfse.DESLIGADA
    assert c.post("/api/nfse/emitir", json={"charge_id": 1}).status_code == 503
    assert c.get("/api/nfse/cobrancas?ids=1").json()["servidor"] is False
    servico = {s["chave"]: s for s in admin._servicos()}["nfse"]
    assert servico["ligado"] is False and servico["variaveis"] == ["NAVID_FOCUS_TOKEN"] and servico["nome"] == "NFS-e (Focus NFe)"
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert focus.chamadas == []
    monkeypatch.setenv("NAVID_FOCUS_TOKEN", PRINCIPAL)
    servico = {s["chave"]: s for s in admin._servicos()}["nfse"]
    assert servico["ligado"] is True and servico["extra"] == {"variavel": "NAVID_FOCUS_WEBHOOK_SEGREDO", "ligado": True}


def test_cadastro_da_empresa_nao_guarda_o_certificado(focus):
    c, slug = _novo("nfse-cadastro@exemplo.com.br")
    # nothing goes to Focus before the company's data is complete
    r = c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": SENHA_CERT})
    assert r.status_code == 422 and "preencha" in r.json()["detail"] and focus.chamadas == []
    assert c.put("/api/nfse", json={**DADOS, "cnpj": "11.222.333/0001-80"}).json()["detail"] == "Esse CNPJ não confere. Confira os números."
    assert "não é de um município de RJ" in c.put("/api/nfse", json={**DADOS, "uf": "RJ"}).json()["detail"]
    cep = c.get("/api/nfse/cep/01310-100").json()
    assert cep["codigo_municipio"] == "3550308" and cep["municipio"] == "São Paulo"
    d = c.put("/api/nfse", json=DADOS).json()
    assert d["falta"] == [] and d["config"]["cnpj_formatado"] == "11.222.333/0001-81" and d["pronta"] is False
    r = c.post("/api/nfse/certificado", json={"arquivo": base64.b64encode(b"nao sou um certificado").decode(), "senha": SENHA_CERT})
    assert r.status_code == 422 and "não é um certificado" in r.json()["detail"]
    assert c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": ""}).status_code == 422

    focus.chamadas.clear()
    d = c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": SENHA_CERT}, headers={"x-forwarded-proto": "https"}).json()
    assert d["pronta"] is True and d["empresa"]["cadastrada"] is True and d["empresa"]["certificado_ate"] == "2027-03-01"
    assert d["ambiente"] == "homologacao"
    metodo, url, cab, corpo = focus.chamadas[0]
    assert (metodo, url) == ("POST", nfse.EMPRESAS) and cab["Authorization"] == basic(PRINCIPAL)
    assert corpo["arquivo_certificado_base64"] == PFX_B64 and corpo["senha_certificado"] == SENHA_CERT
    assert corpo["cnpj"] == CNPJ and corpo["nome"] == DADOS["razao_social"] and corpo["regime_tributario"] == 1 and corpo["cep"] == "01310100"
    assert corpo["habilita_nfsen_homologacao"] is True and corpo["habilita_nfsen_producao"] is False and corpo["enviar_email_destinatario"] is False
    # the hook, at the environment's own address, with the company's token and the secret in a header
    metodo, url, cab, corpo = focus.chamadas[1]
    assert (metodo, url) == ("POST", f"{HOM}/v2/hooks") and cab["Authorization"] == basic(TOKEN_HOM)
    assert corpo == {"cnpj": CNPJ, "event": "nfsen", "url": f"https://www.navid.com.br/api/nfse/aviso/{slug}", "authorization": nfse._segredo(slug),
                     "authorization_header": "X-Navid-Segredo"}
    assert corpo["authorization"] != SEGREDO  # the consultório's own secret, never the server's

    # a change Focus keeps goes to Focus first; a new certificate keeps the company's tokens
    focus.chamadas.clear()
    assert c.put("/api/nfse", json={"razao_social": "Clínica Prado Ltda"}).status_code == 200
    assert [(m, u) for m, u, _, _ in focus.chamadas] == [("PUT", f"{nfse.EMPRESAS}/4321")]
    assert c.post("/api/nfse/certificado", json={"arquivo": PFX_B64, "senha": SENHA_CERT}).json()["pronta"] is True
    assert focus.chamadas[-1][0] == "PUT" and focus.chamadas[-1][3]["arquivo_certificado_base64"] == PFX_B64

    # nothing of the certificate, its password or the company's tokens in the clear, anywhere Navid writes
    arq = central.caminho(slug)
    for p in (arq, Path(f"{arq}-wal"), db.pasta() / "navid.db", Path(f"{db.pasta() / 'navid.db'}-wal")):
        if p.exists():
            bruto = p.read_bytes()
            for segredo in (PFX_B64.encode(), b"certificado-a1-de-teste", SENHA_CERT.encode(), TOKEN_HOM.encode(), TOKEN_PROD.encode()):
                assert segredo not in bruto, (p, segredo[:20])
    with db.usar(arq):
        salvo = json.loads(db.value("SELECT nfse FROM profile WHERE id = 1"))
        assert set(salvo) >= {"empresa_id", "tokens", "certificado_ate"} and "senha" not in json.dumps(salvo)
        assert nfse._token("homologacao") == TOKEN_HOM and nfse._token("producao") == TOKEN_PROD


def test_emitir_processando_e_o_aviso_autoriza(focus):
    c, slug = _novo("nfse-emitir@exemplo.com.br")
    _pronta(c)
    pid = _paciente(c, "Marina Duarte", "52998224725")
    aberta = _cobranca(c, pid, pago=False)
    r = c.post("/api/nfse/emitir", json={"charge_id": aberta})
    assert r.status_code == 409 and "depois do pagamento" in r.json()["detail"]
    cid = _cobranca(c, pid, 200)
    assert _nota(c, cid) is None  # "emitir sozinha" is off: nothing queued by the payment

    r = c.post("/api/nfse/emitir", json={"charge_id": cid})
    assert r.status_code == 200 and r.json()["nota"]["status"] == "processando" and r.json()["aviso"] == ""
    [(ref, cab, corpo)] = focus.emissoes()
    assert ref.startswith(f"navid-{cid}-") and cab["Authorization"] == basic(TOKEN_HOM)
    assert focus.chamadas[-1][1].startswith(f"{HOM}/v2/nfsen?ref=")
    assert corpo["descricao_servico"] == "Serviços de psicologia. Competência: outubro de 2026."
    assert corpo["codigo_tributacao_nacional_iss"] == "041601" and corpo["cpf_tomador"] == "52998224725"
    assert corpo["razao_social_tomador"] == "Marina Duarte" and corpo["valor_servico"] == 200.0 and corpo["data_competencia"] == "2026-10-01"
    assert corpo["cnpj_prestador"] == CNPJ and corpo["codigo_municipio_emissora"] == 3550308 and corpo["codigo_municipio_prestacao"] == "3550308"
    assert corpo["codigo_opcao_simples_nacional"] == 3 and corpo["regime_tributario_simples_nacional"] == 1 and corpo["inscricao_municipal_prestador"] == "1234567"
    assert corpo["tributacao_iss"] == 1 and corpo["data_emissao"].endswith("-03:00")
    # a second click makes no second note
    r = c.post("/api/nfse/emitir", json={"charge_id": cid})
    assert r.status_code == 409 and "já está sendo emitida" in r.json()["detail"] and len(focus.emissoes()) == 1
    assert _nota(c, cid)["status"] == "processando"

    # Focus' webhook: without the secret it is refused; with it, the note is authorized
    assert _aviso(slug, autorizada(ref), "errado").status_code == 401
    assert _aviso(slug, {**autorizada(ref), "cnpj_prestador": "99888777000161"}).status_code == 200
    assert _nota(c, cid)["status"] == "processando"  # another company's note: ignored
    assert _aviso(slug, autorizada(ref)).status_code == 200
    n = _nota(c, cid)
    assert n["status"] == "autorizada" and n["numero"] == "74798" and n["tomador_nome"] == "Marina Duarte"
    assert n["pdf"].startswith("https://focusnfe.s3.sa-east-1.amazonaws.com/") and n["xml"] == f"{HOM}/arquivos/{CNPJ}_1/202610/XMLsNFSe/NFS74798-nfse.xml"
    assert n["ambiente"] == "homologacao"
    # a late "processando" never undoes it
    _aviso(slug, {"cnpj_prestador": CNPJ, "ref": ref, "status": "processando_autorizacao"})
    assert _nota(c, cid)["status"] == "autorizada"
    assert c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["detail"] == "Essa cobrança já tem nota autorizada."
    assert c.get("/api/nfse").json()["notas"][0]["numero"] == "74798"
    # the payment undone: the note stays on the charge, to be cancelled, and an alert says so
    assert c.post(f"/api/charges/{cid}/desfazer", json={}).status_code == 200
    assert _nota(c, cid)["status"] == "autorizada"
    assert any(a["titulo"] == "Cancele a nota fiscal desse pagamento" for a in c.get("/api/alerts").json())


def test_quem_paga_e_o_responsavel_e_sem_cpf_nao_sai(focus):
    c, _ = _novo("nfse-responsavel@exemplo.com.br")
    _pronta(c)
    pid = _paciente(c, "Theo Lima")
    assert c.patch(f"/api/patients/{pid}", json={"responsavel_nome": "Carla Lima", "responsavel_cpf": "111.444.777-35"}).status_code == 200
    cid = _cobranca(c, pid, 180)
    assert c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["nota"]["status"] == "processando"
    _, _, corpo = focus.emissoes()[-1]
    assert corpo["cpf_tomador"] == "11144477735" and corpo["razao_social_tomador"] == "Carla Lima"
    assert "Theo" not in json.dumps(corpo, ensure_ascii=False)  # the patient's name never goes in the note
    # no CPF at all: the note doesn't go out, and says why
    sem = _paciente(c, "Rui Sem Documento")
    n = c.post("/api/nfse/emitir", json={"charge_id": _cobranca(c, sem)}).json()["nota"]
    assert n["status"] == "erro" and "Falta o CPF do paciente" in n["erro"] and len(focus.emissoes()) == 1


def test_consulta_no_minuto_a_cada_5_minutos_por_2_dias(focus, monkeypatch):
    c, slug = _novo("nfse-consulta@exemplo.com.br")
    _pronta(c)
    pid = _paciente(c, "Lia Campos", "12345678909")
    cid = _cobranca(c, pid)
    c.post("/api/nfse/emitir", json={"charge_id": cid})
    ref = focus.emissoes()[-1][0]
    consultas = lambda r: [u for m, u, _, _ in focus.chamadas if m == "GET" and u.endswith(f"/v2/nfsen/{r}")]
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert consultas(ref) == []  # just sent: Focus is asked again only 5 minutes later
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:06")
    focus.consulta[ref] = (200, autorizada(ref, "1001"))
    main._minuto()  # the server's minute, over every consultório
    assert consultas(ref) == [f"{HOM}/v2/nfsen/{ref}"]
    assert _nota(c, cid)["status"] == "autorizada" and _nota(c, cid)["numero"] == "1001"

    # a note still processing after 2 days is no longer asked about by the loop; "Atualizar" still asks
    cid2 = _cobranca(c, pid)
    nid = c.post("/api/nfse/emitir", json={"charge_id": cid2}).json()["nota"]["id"]
    ref2 = focus.emissoes()[-1][0]
    monkeypatch.setenv("DIVA_NOW", "2026-10-07T13:10")
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert consultas(ref2) == []
    focus.consulta[ref2] = (200, autorizada(ref2, "1002"))
    assert c.post(f"/api/nfse/notas/{nid}/atualizar", json={}).json()["status"] == "autorizada"


def test_erro_da_focus_alerta_e_emitir_de_novo(focus, monkeypatch):
    c, slug = _novo("nfse-erro@exemplo.com.br")
    _pronta(c)
    pid = _paciente(c, "Marina Erro", "52998224725")
    cid = _cobranca(c, pid)
    focus.emissao = (422, {"codigo": "erro_validacao", "mensagem": "Erro de validação",
                           "erros": [{"codigo": "E0312", "mensagem": "Inscrição municipal do prestador não confere", "correcao": "Confira a inscrição na prefeitura."}]})
    n = c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["nota"]
    assert n["status"] == "erro" and n["erro"] == "A Focus NFe recusou a nota. Inscrição municipal do prestador não confere. Confira a inscrição na prefeitura."
    # fixed: a new note for the same charge, with a new ref
    focus.emissao = (202, {"status": "processando_autorizacao"})
    assert c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["nota"]["status"] == "processando"
    refs = [r for r, _, _ in focus.emissoes()]
    assert len(refs) == 2 and refs[0] != refs[1]
    # refused later (the minute loop asks): the note says why, and an alert names who
    focus.consulta[refs[1]] = (200, {"status": "erro_autorizacao", "ref": refs[1], "erros": [
        {"codigo": "E0014", "mensagem": "Conjunto de Série, Número, Código do Município Emissor e CNPJ/CPF informado nesta DPS já existe"}]})
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:06")
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    n = _nota(c, cid)
    assert n["status"] == "erro" and n["erro"].startswith("Conjunto de Série")
    assert any(a["titulo"] == "A nota fiscal de Marina Erro não saiu" for a in c.get("/api/alerts").json())
    # Focus out of the air: the note waits in the queue and goes in the next minutes
    focus.fora = True
    r = c.post("/api/nfse/emitir", json={"charge_id": cid}).json()
    assert r["nota"]["status"] == "fila" and "não respondeu" in r["aviso"]
    focus.fora = False
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert _nota(c, cid)["status"] == "fila"  # 2 minutes between tries
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:09")
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert _nota(c, cid)["status"] == "processando"
    assert len({r for r, _, _ in focus.emissoes()}) == 3  # the queued try kept its ref


def test_cancelar_com_justificativa(focus):
    c, slug = _novo("nfse-cancelar@exemplo.com.br")
    _pronta(c)
    pid = _paciente(c, "Davi Cancela", "52998224725")
    cid = _cobranca(c, pid)
    nid = c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["nota"]["id"]
    ref = focus.emissoes()[-1][0]
    r = c.post(f"/api/nfse/notas/{nid}/cancelar", json={"justificativa": "Valor errado na nota"})
    assert r.status_code == 409  # still processing
    _aviso(slug, autorizada(ref))
    r = c.post(f"/api/nfse/notas/{nid}/cancelar", json={"justificativa": "erro"})
    assert r.status_code == 422 and "pelo menos 15" in r.json()["detail"]
    focus.cancelamento = (200, {"status": "erro_cancelamento", "erros": [{"codigo": "V999", "mensagem": "NFSe fora do prazo de cancelamento permitido", "correcao": None}]})
    r = c.post(f"/api/nfse/notas/{nid}/cancelar", json={"justificativa": "Valor cobrado errado na sessão"})
    assert r.status_code == 422 and r.json()["detail"] == "A nota não foi cancelada. NFSe fora do prazo de cancelamento permitido."
    assert _nota(c, cid)["status"] == "autorizada"
    focus.cancelamento = (200, {"status": "cancelado"})
    r = c.post(f"/api/nfse/notas/{nid}/cancelar", json={"justificativa": "Valor cobrado errado na sessão"})
    assert r.status_code == 200 and r.json()["nota"]["status"] == "cancelada" and r.json()["aviso"] == ""
    metodo, url, cab, corpo = focus.chamadas[-1]
    assert (metodo, url) == ("DELETE", f"{HOM}/v2/nfsen/{ref}") and corpo == {"justificativa": "Valor cobrado errado na sessão"}
    assert cab["Authorization"] == basic(TOKEN_HOM)
    # a cancelled note doesn't come back, and the charge can get a new one
    _aviso(slug, autorizada(ref))
    assert _nota(c, cid)["status"] == "cancelada"
    assert c.post("/api/nfse/emitir", json={"charge_id": cid}).json()["nota"]["status"] == "processando"


def test_paciente_ve_so_a_propria_nota(focus):
    c, slug = _novo("nfse-paciente@exemplo.com.br")
    _pronta(c)
    a, b = _paciente(c, "Ana Souto", "52998224725"), _paciente(c, "Bruno Reis", "11144477735")
    ca, cb = _cobranca(c, a), _cobranca(c, b)
    for cid in (ca, cb):
        c.post("/api/nfse/emitir", json={"charge_id": cid})
        _aviso(slug, autorizada(focus.emissoes()[-1][0], str(cid)))
    token = c.post(f"/api/patients/{a}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{token}", json={"email": "ana.nfse@teste.com", "senha": "ana-senha-1"}).status_code == 200
    [n] = pac.get(f"/api/patients/{a}/notas-fiscais").json()
    assert n["charge_id"] == ca and n["numero"] == str(ca) and n["pdf"].endswith(f"NFS{ca}.pdf") and n["teste"] is True
    assert pac.get(f"/api/patients/{b}/notas-fiscais").status_code == 403
    assert pac.get("/api/nfse").status_code == 403 and pac.get(f"/api/nfse/cobrancas?ids={cb}").status_code == 403
    assert pac.post("/api/nfse/emitir", json={"charge_id": ca}).status_code == 403


def test_emitir_sozinha_sai_pelo_minuto(focus, monkeypatch):
    c, slug = _novo("nfse-sozinha@exemplo.com.br")
    _pronta(c)
    assert c.put("/api/nfse", json={"automatica": True}).json()["config"]["automatica"] is True
    pid = _paciente(c, "Caio Automatico", "52998224725")
    cid = _cobranca(c, pid, pago=False)
    antes = len(focus.chamadas)
    assert c.post(f"/api/charges/{cid}/pagar", json={"forma": "pix"}).status_code == 200
    assert len(focus.chamadas) == antes  # nothing goes out inside the payment's request
    n = _nota(c, cid)
    assert n["status"] == "fila" and n["origem"] == "automatica"
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert _nota(c, cid)["status"] == "processando" and len(focus.emissoes()) == 1
    # a payment undone drops the note still queued
    cid2 = _cobranca(c, pid, pago=False)
    c.post(f"/api/charges/{cid2}/pagar", json={"forma": "dinheiro"})
    assert _nota(c, cid2)["status"] == "fila"
    assert c.post(f"/api/charges/{cid2}/desfazer", json={}).status_code == 200
    assert _nota(c, cid2) is None
    # one whose send got no answer may be at Focus already: asked about, and forgotten only when Focus doesn't know it
    cid4 = _cobranca(c, pid, pago=False)
    c.post(f"/api/charges/{cid4}/pagar", json={"forma": "pix"})
    focus.fora = True
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    focus.fora = False
    assert _nota(c, cid4)["status"] == "fila"
    c.post(f"/api/charges/{cid4}/desfazer", json={})
    assert _nota(c, cid4)["status"] == "fila"
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:03")
    ref4 = focus.chamadas[-1][1].split("ref=")[1]
    focus.consulta[ref4] = (404, {"codigo": "nao_encontrado", "mensagem": "Nota fiscal não encontrada"})
    with db.usar(central.caminho(slug)):
        nfse.minuto()  # the queue: the payment is gone, so it turns into a question
        assert _nota(c, cid4)["status"] == "processando"
        monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:09")
        nfse.minuto()  # Focus never got it: forgotten
    assert _nota(c, cid4) is None
    monkeypatch.setenv("DIVA_NOW", "2026-10-05T13:00")
    # a payment the patient says they made waits for the psychologist to check it
    cid3 = _cobranca(c, pid, pago=False)
    token = c.post(f"/api/patients/{pid}/convite", json={}).json()["token"]
    pac = TestClient(main.app)
    assert pac.post(f"/api/c/{slug}/convites/{token}", json={"email": "caio.nfse@teste.com", "senha": "caio-senha-1"}).status_code == 200
    assert pac.post(f"/api/charges/{cid3}/pagar", json={}).status_code == 200
    assert _nota(c, cid3) is None


def test_aviso_do_certificado_perto_de_vencer(focus, monkeypatch):
    focus.validade = "2026-10-20T10:00:00-03:00"
    c, slug = _novo("nfse-certificado@exemplo.com.br")
    d = _pronta(c)
    assert d["empresa"]["dias"] == 15
    with db.usar(central.caminho(slug)):
        nfse.minuto()
        nfse.minuto()
    avisos = [a["titulo"] for a in c.get("/api/alerts").json() if "certificado" in a["titulo"]]
    assert avisos == ["O certificado digital da empresa vence em 15 dias"]
    monkeypatch.setenv("DIVA_NOW", "2026-10-21T09:00")
    assert c.get("/api/nfse").json()["pronta"] is False
    pid = _paciente(c, "Vera Vencido", "52998224725")
    r = c.post("/api/nfse/emitir", json={"charge_id": _cobranca(c, pid)})
    assert r.status_code == 409 and "venceu" in r.json()["detail"]
    with db.usar(central.caminho(slug)):
        nfse.minuto()
    assert "O certificado digital da empresa venceu" in [a["titulo"] for a in c.get("/api/alerts").json()]
