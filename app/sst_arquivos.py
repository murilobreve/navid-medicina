"""Os arquivos de um documento de SST: o PDF já assinado pelos responsáveis, o laudo que veio de outra empresa, uma
foto, um Word, uma planilha. Cada documento (sst_documentos) guarda quantos precisar, por exemplo a versão editável e a
assinada.

Os arquivos ficam cifrados com a chave da clínica (transcricao._chave), no banco dela. Na clínica, abre quem abre os
documentos de SST; muda quem pode mudar aquele tipo de documento. A empresa cliente baixa, pelo portal, os arquivos dos
documentos que a clínica liberou e que já saíram da elaboração.

`assinado` é a clínica que diz (com quem assinou e quando). Num PDF com assinatura digital (ICP-Brasil, gov.br), o
Navid percebe que ela existe, mas não confere a validade: isso é no validador do ITI."""

from __future__ import annotations

import base64
import binascii
import re
import secrets
import unicodedata

from fastapi import APIRouter, Body, Response

from . import auth, db, imagem, normas, sst, transcricao
from . import migracao_ler as L
from .db import iso
from .ocupacional import erro, exigir, registrar, txt

router = APIRouter(prefix="/api")

MAX_ARQUIVO = 15 * 1024 * 1024
MAX_ARQUIVOS = 15             # por documento
MAX_CORPO = 20 * 1024 * 1024 + 64 * 1024   # 15 MB em base64, e o nome (main._tamanho)
ENVIO = re.compile(r"/api/oc/sst/documentos/\d+/arquivos")
VER = ("documentos_sst", "pgr", "pcmso", "empresas_ver", "esocial")   # quem lê a lista de documentos
SENSIVEIS = {"laudo_pcd", "ppp"}   # falam de uma pessoa, não da empresa: só quem cuida dos documentos abre

_OFFICE = "application/vnd.openxmlformats-officedocument."
MIMES = {"docx": ("documento", _OFFICE + "wordprocessingml.document"), "xlsx": ("planilha", _OFFICE + "spreadsheetml.sheet"),
         "ods": ("planilha", "application/vnd.oasis.opendocument.spreadsheet")}


def _cifrar(bruto: bytes, aid: int, did: int) -> bytes:
    nonce = secrets.token_bytes(12)
    return nonce + transcricao._chave().encrypt(nonce, bruto, f"sst_arquivo:{aid}:{did}".encode())


def _decifrar(bruto: bytes, aid: int, did: int) -> bytes:
    return transcricao._chave().decrypt(bruto[:12], bruto[12:], f"sst_arquivo:{aid}:{did}".encode())


def _base64(v) -> bytes:
    s = str(v or "")
    if s.startswith("data:"):
        s = s.split(",", 1)[1] if "," in s else ""
    try:
        return base64.b64decode(re.sub(r"\s+", "", s), validate=True)
    except (binascii.Error, ValueError):
        erro("O arquivo chegou com defeito. Tente enviar de novo.")


def _nome(v) -> str:
    return re.sub(r"[\x00-\x1f/\\]+", " ", str(v or "arquivo")).strip()[:140] or "arquivo"


def _tipo(nome: str, dados: bytes) -> tuple[str, str]:
    try:
        t = L.detectar(dados)
    except L.ErroLeitura as e:
        erro(str(e))
    if t == "imagem":
        return "imagem", L._mime_imagem(dados) or "image/jpeg"
    if t == "heic":
        return "imagem", "image/heic"
    if t == "pdf":
        return "pdf", "application/pdf"
    if t in MIMES:
        return MIMES[t]
    baixo = nome.lower()
    if t == "xls" and baixo.endswith(".doc"):
        return "documento", "application/msword"
    if t == "xls":
        return "planilha", "application/vnd.ms-excel"
    if t == "csv" and baixo.endswith((".txt", ".csv")):
        return "texto", "text/plain; charset=utf-8"
    erro("Esse tipo de arquivo não dá para guardar aqui. Envie PDF, Word, Excel, uma foto (JPG, PNG) ou um texto (TXT).")


def assinatura_digital(dados: bytes) -> bool:
    """Se o PDF traz uma assinatura digital (PAdES ou PKCS#7): só que ela existe, sem conferir a validade."""
    return b"/ByteRange" in dados and any(m in dados for m in (b"adbe.pkcs7", b"ETSI.CAdES", b"adbe.x509", b"ETSI.RFC3161"))


# ------------------------------------------------------------------ leitura
COLUNAS = ("id, documento_id, nome, tipo, mime, bytes, paginas, assinado, assinado_por, assinado_em, assinatura_digital, enviado_por, criado_em")


def publico(a: dict) -> dict:
    return {**{k: a[k] for k in ("id", "documento_id", "nome", "tipo", "bytes", "paginas", "assinado_por", "assinado_em", "enviado_por", "criado_em")},
            "mime": a["mime"].split(";")[0], "assinado": bool(a["assinado"]), "assinatura_digital": bool(a["assinatura_digital"])}


def por_documento(ids: list[int]) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = {}
    if ids:
        # the signed copies first, then the newest
        for a in db.rows(f"SELECT {COLUNAS} FROM sst_arquivos WHERE documento_id IN ({','.join(str(int(i)) for i in ids)}) ORDER BY assinado DESC, id DESC"):
            out.setdefault(a["documento_id"], []).append(publico(a))
    return out


def documento_row(did: int) -> dict:
    d = db.row("SELECT * FROM sst_documentos WHERE id = ?", did)
    if not d:
        erro("Documento não encontrado.", 404)
    return d


def conteudo(aid: int) -> tuple[dict, bytes]:
    """The file's row and its bytes, for whoever already checked who is asking."""
    a = db.row("SELECT * FROM sst_arquivos WHERE id = ?", aid)
    if not a:
        erro("Arquivo não encontrado.", 404)
    return a, _decifrar(a.pop("dados"), a["id"], a["documento_id"])


def responder(aid: int, did: int, baixar: bool = False) -> Response:
    if not db.value("SELECT 1 FROM sst_arquivos WHERE id = ? AND documento_id = ?", aid, did):
        erro("Arquivo não encontrado.", 404)
    a, dados = conteudo(aid)
    mime = a["mime"]
    plano = "".join(ch for ch in unicodedata.normalize("NFD", a["nome"]) if unicodedata.category(ch) != "Mn")
    nome = re.sub(r"[^A-Za-z0-9.\- ]+", "_", plano)[:110] or "arquivo"
    aberto = not baixar and (mime.startswith("image/") or mime == "application/pdf")
    cab = {"Content-Disposition": f"{'inline' if aberto else 'attachment'}; filename=\"{nome}\"", "X-Content-Type-Options": "nosniff",
           "Cache-Control": "private, no-store"}
    if mime != "application/pdf":  # the browser's PDF reader does not open inside a sandbox
        cab["Content-Security-Policy"] = "sandbox"
    return Response(dados, media_type=mime, headers=cab)


# ------------------------------------------------------------------ guardar
def _assinatura(body: dict, digital: bool, atual: dict | None = None) -> dict:
    base = {**(atual or {"assinado": digital}), **{k: v for k, v in body.items() if k in ("assinado", "assinado_por", "assinado_em")}}
    if not base.get("assinado"):
        return {"assinado": 0, "assinado_por": "", "assinado_em": None}
    dia = normas.data(base.get("assinado_em"))
    if base.get("assinado_em") and not dia:
        erro("A data da assinatura: escreva como dd/mm/aaaa.")
    if dia and dia > sst.hoje():
        erro("A data da assinatura não pode ser depois de hoje.")
    return {"assinado": 1, "assinado_por": txt(base.get("assinado_por"), 200), "assinado_em": dia.isoformat() if dia else None}


def guardar(d: dict, body: dict) -> int:
    nome = _nome(body.get("nome"))
    dados = _base64(body.get("dados"))
    if not dados:
        erro(f"“{nome}” está vazio.")
    if len(dados) > MAX_ARQUIVO:
        erro(f"“{nome}” passou de 15 MB. Salve o PDF em tamanho reduzido e envie de novo.", 413)
    nome, dados = imagem.converter(nome, dados)  # an iPhone's HEIC is kept as a JPEG, which every browser opens
    tipo, mime = _tipo(nome, dados)
    paginas = L.paginas_pdf(dados) if tipo == "pdf" else None
    digital = tipo == "pdf" and assinatura_digital(dados)
    marca = _assinatura(body, digital)
    transcricao._chave()  # the clinic's key exists before the transaction below
    with db.tx() as c:
        if c.execute("SELECT COUNT(*) FROM sst_arquivos WHERE documento_id = ?", (d["id"],)).fetchone()[0] >= MAX_ARQUIVOS:
            erro(f"Este documento já tem {MAX_ARQUIVOS} arquivos. Apague um que não vale mais, ou registre outro documento.")
        aid = c.execute("INSERT INTO sst_arquivos (documento_id, nome, tipo, mime, bytes, paginas, dados, assinado, assinado_por, assinado_em, assinatura_digital, "
                        "enviado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (d["id"], nome, tipo, mime, len(dados), paginas, b"", marca["assinado"], marca["assinado_por"], marca["assinado_em"], int(digital),
                         (auth.eu() or {}).get("nome") or "", iso(db.now(seconds=True)))).lastrowid
        c.execute("UPDATE sst_arquivos SET dados = ? WHERE id = ?", (_cifrar(dados, aid, d["id"]), aid))
        registrar(c, f"Subiu o arquivo “{nome}”{' (assinado)' if marca['assinado'] else ''} no documento {d['titulo']}.")
    return aid


@router.get("/oc/sst/documentos/{did}/arquivos")
def listar(did: int):
    exigir(*VER)
    documento_row(did)
    return {"arquivos": por_documento([did]).get(did, [])}


@router.post("/oc/sst/documentos/{did}/arquivos")
def subir(did: int, body: dict = Body(...)):
    """{nome, dados (base64), assinado, assinado_por, assinado_em}"""
    d = documento_row(did)
    exigir(*sst._perm_doc(d["tipo"]))
    aid = guardar(d, body)
    return {"id": aid, "arquivos": por_documento([did]).get(did, [])}


def _do_documento(did: int, aid: int) -> tuple[dict, dict]:
    d = documento_row(did)
    a = db.row(f"SELECT {COLUNAS} FROM sst_arquivos WHERE id = ? AND documento_id = ?", aid, did)
    if not a:
        erro("Arquivo não encontrado.", 404)
    return d, a


@router.get("/oc/sst/documentos/{did}/arquivos/{aid}")
def abrir(did: int, aid: int, baixar: int = 0):
    d = documento_row(did)
    exigir(*(sst._perm_doc(d["tipo"]) if d["tipo"] in SENSIVEIS else VER))
    return responder(aid, did, bool(baixar))


@router.patch("/oc/sst/documentos/{did}/arquivos/{aid}")
def mudar(did: int, aid: int, body: dict = Body(...)):
    """Quem assinou e quando."""
    d, a = _do_documento(did, aid)
    exigir(*sst._perm_doc(d["tipo"]))
    m = _assinatura(body, bool(a["assinatura_digital"]), a)
    with db.tx() as c:
        c.execute("UPDATE sst_arquivos SET assinado = ?, assinado_por = ?, assinado_em = ? WHERE id = ?", (*m.values(), aid))
        registrar(c, f"Atualizou a assinatura do arquivo “{a['nome']}” do documento {d['titulo']}.")
    return {"arquivos": por_documento([did]).get(did, [])}


@router.delete("/oc/sst/documentos/{did}/arquivos/{aid}")
def apagar(did: int, aid: int):
    d, a = _do_documento(did, aid)
    exigir(*sst._perm_doc(d["tipo"]))
    with db.tx() as c:
        c.execute("DELETE FROM sst_arquivos WHERE id = ?", (aid,))
        registrar(c, f"Apagou o arquivo “{a['nome']}” do documento {d['titulo']}.")
    return {"arquivos": por_documento([did]).get(did, [])}
