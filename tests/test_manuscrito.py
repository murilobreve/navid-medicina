"""Files attached to a record (app/manuscrito.py): a photographed page, a tablet's PDF, a Word or a text kept with an
evolution or a loose record, encrypted; the record made of its files alone; the AI organizing what they say into a
draft (never saved by itself); and nobody without clinical access reaching them."""
import base64
import io
import json
import re
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import auth, central, db, equipe, ia, main
from tests.test_equipe import _convidar, _entrar_membro

SLUG: dict[str, str] = {}
FOTO = b"\xff\xd8\xff\xe0" + b"pagina escrita a mao " * 50
PNG = b"\x89PNG\r\n\x1a\n" + b"segunda pagina " * 40


def b64(x: bytes) -> str:
    return "data:application/octet-stream;base64," + base64.b64encode(x).decode()


def docx(texto: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                   f"<w:p><w:r><w:t>{texto}</w:t></w:r></w:p></w:body></w:document>")
    return buf.getvalue()


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Helena Duarte", "email": "manuscrito@exemplo.com.br", "senha": "segredo123"})
        assert r.status_code == 200, r.text
        SLUG["c"] = c.get("/api/auth/estado").json()["user"]["slug"]
        yield c


@pytest.fixture(scope="module")
def pid(api):
    return api.post("/api/patients", json={"nome": "Otávio Ramos", "telefone": "11987650000"}).json()["id"]


@pytest.fixture
def ia_falsa(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "teste")
    pedidos: list[dict] = []
    resposta: dict = {}

    def enviar(**kw):
        pedidos.append(kw)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(resposta, ensure_ascii=False))], stop_reason="end_turn",
                               model=kw["model"], usage=SimpleNamespace(input_tokens=3000, output_tokens=500, cache_read_input_tokens=0,
                                                                        cache_creation_input_tokens=0))
    monkeypatch.setattr(ia, "_enviar", enviar)
    return SimpleNamespace(pedidos=pedidos, resposta=resposta)


def _avulso(api, pid) -> dict:
    r = api.post(f"/api/patients/{pid}/notes", json={"texto": "", "rascunho": True, "avulsa": True})
    assert r.status_code == 200, r.text
    return r.json()


def test_registro_so_com_o_arquivo_cifrado_ver_baixar_e_tirar(api, pid):
    n = _avulso(api, pid)
    nid = n["id"]
    r = api.post(f"/api/notes/{nid}/anexos", json={"nome": "pagina 1.jpg", "dados": b64(FOTO)})
    assert r.status_code == 200, r.text
    a = r.json()["anexo"]
    assert a["tipo"] == "imagem" and a["mime"] == "image/jpeg" and a["bytes"] == len(FOTO) and a["url"] == f"/api/notes/{nid}/anexos/{a['id']}"
    r2 = api.post(f"/api/notes/{nid}/anexos", json={"nome": "pagina 2.png", "dados": b64(PNG)}).json()
    assert [x["nome"] for x in r2["anexos"]] == ["pagina 1.jpg", "pagina 2.png"]   # in the order sent

    # kept encrypted in the clínica's file, never the bytes as they came
    with db.usar(central.caminho(SLUG["c"])):
        bruto = db.value("SELECT dados FROM nota_anexos WHERE id = ?", a["id"])
    assert FOTO not in bruto and b"pagina escrita" not in bruto

    v = api.get(a["url"])
    assert v.status_code == 200 and v.content == FOTO and v.headers["content-type"] == "image/jpeg"
    assert v.headers["content-disposition"].startswith("inline") and v.headers["x-content-type-options"] == "nosniff"
    assert api.get(a["url"] + "?baixar=1").headers["content-disposition"].startswith("attachment")

    # refused in words: an unknown kind, an empty or broken file, too big
    assert api.post(f"/api/notes/{nid}/anexos", json={"nome": "x.exe", "dados": b64(b"MZ\x00\x00" * 100)}).status_code == 422
    assert api.post(f"/api/notes/{nid}/anexos", json={"nome": "x.jpg", "dados": ""}).status_code == 422
    assert api.post(f"/api/notes/{nid}/anexos", json={"nome": "x.jpg", "dados": "não é base64!"}).status_code == 422
    assert api.post(f"/api/notes/{nid}/anexos", json={"nome": "x.doc", "dados": b64(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"x" * 50)}).json()["detail"].startswith("Esse é um arquivo do Word antigo")
    assert api.post(f"/api/notes/{nid}/anexos", json={"nome": "grande.jpg", "dados": b64(b"\xff\xd8\xff" + b"0" * (10 * 1024 * 1024))}).status_code == 413

    # a draft's file goes away for good
    assert api.delete(f"/api/notes/{nid}/anexos/{r2['anexo']['id']}").json()["anexos"] == [a]
    assert api.get(r2["anexo"]["url"]).status_code == 404

    # "Manter só o arquivo": saved with the editor empty, a valid record
    r = api.patch(f"/api/notes/{nid}", json={"texto": "", "finalizar": True, "rascunho": True, "patient_id": pid, "criada_em": n["criada_em"]})
    assert r.status_code == 200, r.text
    nota = next(x for x in api.get(f"/api/patients/{pid}").json()["notas"] if x["id"] == nid)
    assert not nota["rascunho"] and nota["texto"] == "" and [x["nome"] for x in nota["anexos"]] == ["pagina 1.jpg"]
    # it is in the assembled record by its file
    assert "registro em arquivo anexo (pagina 1.jpg)" in api.get(f"/api/patients/{pid}/prontuario/montar").json()["texto"]

    # finished: its only file can't leave an empty record; with a text, it leaves, and stays in the history
    assert api.delete(f"/api/notes/{nid}/anexos/{a['id']}").status_code == 409
    assert api.patch(f"/api/notes/{nid}", json={"texto": "Ligação da mãe.", "patient_id": pid}).status_code == 200
    assert api.delete(f"/api/notes/{nid}/anexos/{a['id']}").json()["anexos"] == []
    assert api.get(a["url"]).status_code == 404
    with db.usar(central.caminho(SLUG["c"])):
        assert db.value("SELECT removido_em FROM nota_anexos WHERE id = ?", a["id"])
    assert any("Ele ficou guardado no histórico" in x["texto"] for x in api.get("/api/activity").json())


def test_sem_texto_e_sem_arquivo_nao_finaliza(api, pid):
    n = _avulso(api, pid)
    r = api.patch(f"/api/notes/{n['id']}", json={"texto": "", "finalizar": True, "rascunho": True, "patient_id": pid})
    assert r.status_code == 422 and "anexe o arquivo" in r.json()["detail"]
    # a draft thrown away takes its files with it
    assert api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "a.txt", "dados": b64("anotação do telefonema".encode())}).status_code == 200
    assert api.delete(f"/api/notes/{n['id']}?patient_id={pid}").status_code == 200
    with db.usar(central.caminho(SLUG["c"])):
        assert not db.value("SELECT COUNT(*) FROM nota_anexos WHERE note_id = ?", n["id"])


def test_ia_organiza_os_arquivos_em_ordem_sem_salvar(api, pid, ia_falsa):
    aid = api.post("/api/appointments", json={"patient_id": pid, "inicio": "2026-10-05T09:00"}).json()["ids"][0]
    n = api.post(f"/api/patients/{pid}/notes", json={"rascunho": True, "appointment_id": aid}).json()
    nid = n["id"]
    assert api.post(f"/api/notes/{nid}/ia", json={}).status_code == 422   # nothing attached yet
    api.post(f"/api/notes/{nid}/anexos", json={"nome": "folha.jpg", "dados": b64(FOTO)})
    api.post(f"/api/notes/{nid}/anexos", json={"nome": "notas do ipad.docx", "dados": b64(docx("Pcte relatou melhora do sono."))})
    cota = lambda: api.get("/api/ia/cotas").json()["recursos"]["manuscrito"]
    c = cota()
    assert c["nome"] == "Leitura de anotações" and c["periodo"] == "mes"
    antes = c["restantes"]

    ia_falsa.resposta.update({"encontrou": True, "texto": "Queixa: o paciente relatou melhora do sono — dorme às 23h.\nCombinados: [ilegível].", "avisos": []})
    r = api.post(f"/api/notes/{nid}/ia", json={})
    assert r.status_code == 200, r.text
    d = r.json()
    assert "—" not in d["texto"] and "[ilegível]" in d["texto"] and d["arquivos"] == 2
    assert any("ilegível" in x for x in d["avisos"])
    conteudo = ia_falsa.pedidos[-1]["messages"][0]["content"]
    tipos = [b["type"] for b in conteudo]
    assert tipos.index("image") < [i for i, b in enumerate(conteudo) if b["type"] == "document"][0]   # the files in order
    doc = next(b for b in conteudo if b["type"] == "document")
    assert doc["source"]["data"] == "Pcte relatou melhora do sono."
    assert "Tópicos da evolução" in conteudo[0]["text"] and "Otávio" not in json.dumps(conteudo, ensure_ascii=False)
    assert "[ilegível]" in ia_falsa.pedidos[-1]["system"]
    assert cota()["restantes"] == antes - 1
    # nothing was saved: the draft's text is as it was
    nota = next(x for x in api.get(f"/api/patients/{pid}").json()["notas"] if x["id"] == nid)
    assert nota["texto"] == n["texto"] and len(nota["anexos"]) == 2

    # an answer that found no notes does not count
    ia_falsa.resposta.update({"encontrou": False, "texto": "", "avisos": ["A foto é de uma paisagem."]})
    r = api.post(f"/api/notes/{nid}/ia", json={})
    assert r.status_code == 422 and "paisagem" in r.json()["detail"] and cota()["restantes"] == antes - 1


def test_ia_desligada_onde_os_dados_ficam_no_brasil(api, pid, ia_falsa, monkeypatch):
    n = _avulso(api, pid)
    api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "a.jpg", "dados": b64(FOTO)})
    monkeypatch.setattr(db, "so_no_brasil", lambda: True)
    r = api.post(f"/api/notes/{n['id']}/ia", json={})
    assert r.status_code == 503 and "não saem do Brasil" in r.json()["detail"] and not ia_falsa.pedidos
    assert api.get(f"/api/notes/{n['id']}/anexos").json()["ia"]["ligada"] is False
    # keeping the file needs no AI
    assert api.patch(f"/api/notes/{n['id']}", json={"texto": "", "finalizar": True, "rascunho": True, "patient_id": pid}).status_code == 200


def test_rotas_classificadas_e_equipe_sem_acesso_clinico_nao_ve(api, pid):
    for m, cam in (("GET", "/api/notes/1/anexos"), ("POST", "/api/notes/1/anexos"), ("GET", "/api/notes/1/anexos/2"),
                   ("DELETE", "/api/notes/1/anexos/2"), ("POST", "/api/notes/1/ia")):
        assert equipe.regra(m, cam)[1] == (("c", "notes"),)
    n = _avulso(api, pid)
    a = api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "a.jpg", "dados": b64(FOTO)}).json()["anexo"]
    uid, token = _convidar(api, SLUG["c"], "recepcao.manuscrito@exemplo.com.br")
    m = _entrar_membro(SLUG["c"], token, "recepcao.manuscrito@exemplo.com.br")
    assert m.get(f"/api/notes/{n['id']}/anexos").status_code == 403
    assert m.get(a["url"]).status_code == 403
    assert m.post(f"/api/notes/{n['id']}/anexos", json={"nome": "b.jpg", "dados": b64(FOTO)}).status_code == 403
    assert m.delete(a["url"]).status_code == 403
    assert m.post(f"/api/notes/{n['id']}/ia", json={}).status_code == 403
    # with clinical access to this patient, the same as the evolution itself
    assert api.patch(f"/api/colaboradores/{uid}", json={"clinico": "alguns", "pacientes": [pid], "confirmar": True}).status_code == 200
    assert m.get(a["url"]).content == FOTO
    m.close()
    # a patient never reaches them: no route of theirs (auth.PACIENTE) matches
    assert not any(re.fullmatch(p, cam) for _, p in auth.PACIENTE for cam in ("/api/notes/1/anexos", "/api/notes/1/anexos/2", "/api/notes/1/ia"))



# ------------------------------------------------------------------ an iPhone's photo (HEIC) becomes a JPEG (app/imagem.py)
def heic(largura=3000, altura=1200, orientacao=6) -> bytes:
    """A small HEIC made here, held sideways by the phone (EXIF orientation 6: turn 90 degrees)."""
    pillow_heif = pytest.importorskip("pillow_heif")
    from PIL import Image
    pillow_heif.register_heif_opener()
    ex = Image.Exif()
    ex[0x0112] = orientacao
    buf = io.BytesIO()
    Image.new("RGB", (largura, altura), (180, 40, 40)).save(buf, "HEIF", exif=ex.tobytes(), quality=50)
    return buf.getvalue()


def _tamanho_jpeg(dados: bytes) -> tuple[int, int]:
    from PIL import Image
    with Image.open(io.BytesIO(dados)) as im:
        assert im.format == "JPEG"
        return im.size


def test_heic_vira_jpeg_virado_e_menor_ao_anexar(api, pid, ia_falsa):
    foto = heic()
    assert foto[4:12] == b"ftypheic"
    n = _avulso(api, pid)
    r = api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "IMG_0042.HEIC", "dados": b64(foto)})
    assert r.status_code == 200, r.text
    a = r.json()["anexo"]
    assert a["nome"] == "IMG_0042.jpg" and a["mime"] == "image/jpeg" and a["tipo"] == "imagem"
    guardada = api.get(a["url"]).content
    assert _tamanho_jpeg(guardada) == (800, 2000)    # turned the way the phone held it, 2000 px on the longest side
    assert a["bytes"] == len(guardada)
    # the AI reads it as a JPEG: no "send as JPG" anymore
    ia_falsa.resposta.update({"encontrou": True, "texto": "Paciente relatou melhora.", "avisos": []})
    r = api.post(f"/api/notes/{n['id']}/ia", json={})
    assert r.status_code == 200, r.text
    img = next(b for b in ia_falsa.pedidos[-1]["messages"][0]["content"] if b["type"] == "image")
    assert img["source"]["media_type"] == "image/jpeg"


def test_heic_sem_a_biblioteca_fica_como_veio_e_o_antigo_e_lido(api, pid, ia_falsa, monkeypatch):
    from app import imagem
    foto = heic(400, 300, 1)
    n = _avulso(api, pid)
    monkeypatch.setattr(imagem, "_pronto", False)   # a server without pillow-heif: nothing breaks
    a = api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "foto.heic", "dados": b64(foto)}).json()["anexo"]
    assert a["mime"] == "image/heic" and api.get(a["url"]).content == foto
    r = api.post(f"/api/notes/{n['id']}/ia", json={})
    assert r.status_code == 422 and "HEIC" in r.json()["detail"] and not ia_falsa.pedidos
    # once the library is there, the HEIC kept before is read as a JPEG
    monkeypatch.setattr(imagem, "_pronto", None)
    ia_falsa.resposta.update({"encontrou": True, "texto": "Anotação lida.", "avisos": []})
    assert api.post(f"/api/notes/{n['id']}/ia", json={}).status_code == 200
    img = next(b for b in ia_falsa.pedidos[-1]["messages"][0]["content"] if b["type"] == "image")
    assert img["source"]["media_type"] == "image/jpeg" and _tamanho_jpeg(base64.b64decode(img["source"]["data"])) == (400, 300)


def test_heic_nos_outros_caminhos_do_servidor():
    from app import contrato_ia, imagem
    from app import migracao_ler as L
    foto = heic(2400, 1800, 1)
    nome, dados = imagem.converter("contrato.heic", foto)
    assert nome == "contrato.jpg" and _tamanho_jpeg(dados) == (2000, 1500)
    assert imagem.converter("planilha.csv", b"a;b\n1;2\n") == ("planilha.csv", b"a;b\n1;2\n")
    assert imagem.para_jpeg(b"\x00\x00\x00\x18ftypheic" + b"quebrado" * 10) is None    # a broken one: kept as it came
    # a contract or a document model read by the AI: the picture goes as a JPEG
    bloco = contrato_ia.ler("contrato.HEIC", foto)
    assert bloco["type"] == "image" and bloco["source"]["media_type"] == "image/jpeg"
    # the importation and the secretary read the converted file as a picture
    assert L.ler(*imagem.converter("tabela.heic", foto))["tipo"] == "imagem"


# ------------------------------------------------------------------ the clinic's export takes every file
def test_exportar_leva_os_arquivos_decifrados_por_paciente(api):
    p2 = api.post("/api/patients", json={"nome": "Lívia Arquivos", "telefone": "11987650001"}).json()["id"]
    n = _avulso(api, p2)
    desenho = PNG + b"desenho da casa"
    api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "desenho: casa?.png", "dados": b64(desenho)})
    sai = api.post(f"/api/notes/{n['id']}/anexos", json={"nome": "rascunho.txt", "dados": b64("anotação tirada".encode())}).json()["anexo"]
    assert api.patch(f"/api/notes/{n['id']}", json={"texto": "Trouxe um desenho.", "finalizar": True, "rascunho": True, "patient_id": p2,
                                                    "criada_em": n["criada_em"]}).status_code == 200
    assert api.delete(sai["url"]).status_code == 200    # out of the finished record, still in its history
    data = next(x for x in api.get(f"/api/patients/{p2}").json()["notas"] if x["id"] == n["id"])["data"]
    r = api.get("/api/exportar")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip" and int(r.headers["content-length"]) == len(r.content)
    z = zipfile.ZipFile(io.BytesIO(r.content))
    pasta = f"pacientes/{p2}-livia-arquivos/anexos"
    nome = f"{pasta}/{data}_registro-avulso-{n['id']}_desenho_ casa_.png"
    assert z.read(nome) == desenho                                      # decrypted, as it was sent
    assert z.getinfo(nome).compress_type == zipfile.ZIP_STORED          # a picture goes in as it is
    removido = f"{pasta}/removidos/{data}_registro-avulso-{n['id']}_rascunho.txt"
    assert z.read(removido) == "anotação tirada".encode()
    indice = z.read("anexos.csv").decode("utf-8-sig")
    assert nome in indice and removido in indice and "Lívia Arquivos" in indice and "Tirado do registro em" in indice
    assert "desenho: casa?.png" in indice and "pacientes/" in z.read("LEIA-ME.txt").decode()
