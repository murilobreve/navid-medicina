"""The contract on paper: the same sheet for the browser's print (saved as PDF there) and for Word. The text is cut in
blocks (the title, the numbered clauses, the paragraphs, the city and date), with the consultório on top, the signature
lines at the end and, when it was accepted in the app, a line saying when and by whom.

folha(...) is the sheet as data (the screen draws it, components/Contrato.tsx); docx(f) is the same sheet as a Word
file, written by hand (WordprocessingML in a zip: no library for it on the server)."""

import io
import re
import unicodedata
import zipfile
from xml.sax.saxutils import escape

TITULO_PADRAO = "CONTRATO DE PRESTAÇÃO DE SERVIÇOS PSICOLÓGICOS"
BRANCO = "_" * 18   # a blank on paper, filled by hand
_DATA = re.compile(r"^[^\n,]{2,60}, \d{1,2}º? de [a-zç]+ de \d{4}\.?$", re.I)
_CLAUSULA = re.compile(r"^(\d{1,2}(\.\d{1,2})*[.)º]?|cl[áa]usula\b[^:]{0,40}[:.]?)\s*\S", re.I)
MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _linhas(pecas: list[dict]) -> list[list[dict]]:
    """The pieces by line. A blank (or a {word} nobody fills) becomes {"falta": True}: a line to fill by hand."""
    linhas: list[list[dict]] = [[]]
    for p in pecas:
        if p.get("falta"):
            linhas[-1].append({"t": "", "falta": True})
            continue
        for i, parte in enumerate(str(p.get("t") or "").split("\n")):
            if i:
                linhas.append([])
            for j, t in enumerate(re.split(r"\{\w+\}", parte)):
                if j:
                    linhas[-1].append({"t": "", "falta": True})
                if t:
                    if linhas[-1] and not linhas[-1][-1].get("falta"):
                        linhas[-1][-1] = {"t": linhas[-1][-1]["t"] + t}
                    else:
                        linhas[-1].append({"t": t})
    return linhas


def _texto(linha: list[dict]) -> str:
    return "".join(x["t"] if not x.get("falta") else BRANCO for x in linha).strip()


def _apara(linha: list[dict]) -> list[dict]:
    out = [dict(x) for x in linha]
    if out and not out[0].get("falta"):
        out[0]["t"] = out[0]["t"].lstrip()
    if out and not out[-1].get("falta"):
        out[-1]["t"] = out[-1]["t"].rstrip()
    return [x for x in out if x.get("falta") or x["t"]]


def _caixa_alta(t: str) -> bool:
    """A heading written in capitals ("DAS SESSÕES"), not a line that only has an acronym in it ("CPF: 166.314.838-40",
    "CRP 06/123456"): mostly letters, and no number after a colon."""
    sem_espaco = re.sub(r"\s", "", t)
    letras = sum(ch.isalpha() for ch in sem_espaco)
    return t == t.upper() and bool(re.search(r"[A-ZÀ-Ý]{3}", t)) and letras > 0.6 * len(sem_espaco) and not re.search(r":\s*\d", t)


def blocos(pecas: list[dict], titulo_padrao: str = TITULO_PADRAO) -> tuple[str, list[dict], bool]:
    """(title, blocks, has its own date line). A first line that reads as a title is the title; else the default."""
    linhas = [_apara(l) for l in _linhas(pecas)]
    linhas = [l for l in linhas if l]
    titulo = titulo_padrao
    if linhas:
        t = _texto(linhas[0])
        if len(t) < 120 and not t.endswith((".", ",", ":")) and re.search(r"[A-Za-zÀ-ÿ]{3}", t) \
                and (t == t.upper() or t.lower().startswith(titulo_padrao.split(" ")[0].lower())):
            titulo = t.upper()
            linhas = linhas[1:]
    out = []
    for i, l in enumerate(linhas):
        t = _texto(l)
        if i == len(linhas) - 1 and _DATA.match(t):
            tipo = "data"
        elif len(t) < 90 and (_CLAUSULA.match(t) and not t.endswith((".", ";", ",")) or _caixa_alta(t)):
            tipo = "clausula"
        else:
            tipo = "p"
        out.append({"tipo": tipo, "pecas": l})
    return titulo, out, bool(out and out[-1]["tipo"] == "data")


def folha(pecas: list[dict], cab: dict, assinaturas: list[dict], aceite: str = "", data: str = "", nome_arquivo: str = "contrato",
          titulo_padrao: str = TITULO_PADRAO) -> dict:
    """The sheet. `cab`: consultorio, linha (the psychologist and the CRP), contato. `data`: the city and date line
    when the text has none. `assinaturas`: [{nome, papel}]. The other documents (app/documentos.py) use the same
    sheet with a title of their own."""
    titulo, bs, tem_data = blocos(pecas, titulo_padrao)
    if not tem_data and data:
        bs.append({"tipo": "data", "pecas": [{"t": data}]})
    return {"titulo": titulo, "cabecalho": cab, "blocos": bs, "assinaturas": assinaturas, "aceite": aceite,
            "arquivo": arquivo(nome_arquivo)}


def arquivo(nome: str) -> str:
    """"Contrato Ana Clara Ribeiro" -> "contrato-ana-clara-ribeiro.docx"."""
    s = unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:80] or "contrato"
    return f"{s}.docx"


# ------------------------------------------------------------------ Word
_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
_CONTROLE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _x(t: str) -> str:
    return escape(_CONTROLE.sub("", t))


def _run(t: str, negrito: bool = False, tam: int | None = None, cor: str = "", italico: bool = False) -> str:
    pr = ("<w:b/>" if negrito else "") + ("<w:i/>" if italico else "") + (f'<w:color w:val="{cor}"/>' if cor else "") \
        + (f'<w:sz w:val="{tam}"/><w:szCs w:val="{tam}"/>' if tam else "")
    return f'<w:r>{f"<w:rPr>{pr}</w:rPr>" if pr else ""}<w:t xml:space="preserve">{_x(t)}</w:t></w:r>'


def _par(runs: str, alin: str = "", antes: int = 0, depois: int = 120, juntar: bool = False, borda: bool = False, estilo: str = "") -> str:
    pr = (f'<w:pStyle w:val="{estilo}"/>' if estilo else "") + ("<w:keepNext/>" if juntar else "") \
        + ('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="6" w:color="BFBFBF"/></w:pBdr>' if borda else "") \
        + f'<w:spacing w:before="{antes}" w:after="{depois}"/>' + (f'<w:jc w:val="{alin}"/>' if alin else "")
    return f"<w:p><w:pPr>{pr}</w:pPr>{runs}</w:p>"


def _runs(pecas: list[dict], negrito: bool = False) -> str:
    return "".join(_run(BRANCO if x.get("falta") else x["t"], negrito) for x in pecas)


def _assinaturas(lista: list[dict]) -> str:
    """Side by side, two to a row, in a table with no borders: the line, the name and who signs (a team's report has
    more than two)."""
    if not lista:
        return ""
    por_linha = min(2, len(lista))
    larg = 9000 // por_linha

    def celula(a: dict | None) -> str:
        corpo = (_par(_run("_" * 34), "center", 720, 0) + _par(_run(a.get("nome") or " ", True), "center", 40, 0)
                 + _par(_run(a.get("papel") or "", tam=19, cor="595959"), "center", 0, 0)) if a else _par("", depois=0)
        return f'<w:tc><w:tcPr><w:tcW w:w="{larg}" w:type="dxa"/></w:tcPr>{corpo}</w:tc>'
    linhas = ""
    for i in range(0, len(lista), por_linha):
        grupo: list = lista[i:i + por_linha]
        linhas += "<w:tr><w:trPr><w:cantSplit/></w:trPr>" + "".join(celula(a) for a in grupo + [None] * (por_linha - len(grupo))) + "</w:tr>"
    grade = "".join(f'<w:gridCol w:w="{larg}"/>' for _ in range(por_linha))
    return (f'<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>'
            + "".join(f'<w:{b} w:val="nil"/>' for b in ("top", "left", "bottom", "right", "insideH", "insideV"))
            + f'</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>{grade}</w:tblGrid>{linhas}</w:tbl>')


def _numero(instrucao: str) -> str:
    """A number Word fills in: the page (PAGE) or how many there are (NUMPAGES)."""
    pr = '<w:rPr><w:color w:val="7F7F7F"/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr>'
    return (f'<w:r>{pr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>{pr}<w:instrText xml:space="preserve"> {instrucao} </w:instrText></w:r>'
            f'<w:r>{pr}<w:fldChar w:fldCharType="separate"/></w:r><w:r>{pr}<w:t>1</w:t></w:r><w:r>{pr}<w:fldChar w:fldCharType="end"/></w:r>')


def docx(f: dict) -> bytes:
    cab = f.get("cabecalho") or {}
    corpo = [_par(_run(f["titulo"], True, 26), "center", 120, 360, juntar=True)]
    for b in f["blocos"]:
        if b["tipo"] == "clausula":
            corpo.append(_par(_runs(b["pecas"], True), antes=240, depois=80, juntar=True))
        elif b["tipo"] == "data":
            corpo.append(_par(_runs(b["pecas"]), "right", 360, 120))
        else:
            corpo.append(_par(_runs(b["pecas"]), "both", 0, 120))
    corpo.append(_assinaturas(f.get("assinaturas") or []))
    if f.get("aceite"):
        corpo.append(_par(_run(f["aceite"], tam=18, cor="595959", italico=True), "center", 360, 0))
    sect = ('<w:sectPr><w:headerReference w:type="default" r:id="rIdTopo"/><w:footerReference w:type="default" r:id="rIdRodape"/>'
            '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1304" w:bottom="1247" w:left="1474" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>')
    documento = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document {_W}><w:body>{"".join(corpo)}{sect}</w:body></w:document>'
    topo = (_par(_run(cab.get("consultorio") or "", True, 24), depois=0)
            + _par(_run(cab.get("linha") or "", tam=19, cor="595959"), depois=240, borda=True))
    # numbered pages, as the CFP asks of every written document (Resolução CFP 06/2019)
    rodape = (_par(_run(cab.get("contato") or "", tam=17, cor="7F7F7F"), "center", 0, 40)
              + _par(_run("Página ", tam=17, cor="7F7F7F") + _numero("PAGE") + _run(" de ", tam=17, cor="7F7F7F") + _numero("NUMPAGES"), "center", 0, 0))
    tipos = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
             '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
             '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             '<Default Extension="xml" ContentType="application/xml"/>'
             '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
             '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
             '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
             '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
             '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            '</Relationships>')
    doc_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rIdEstilos" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                '<Relationship Id="rIdTopo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>'
                '<Relationship Id="rIdRodape" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
                '</Relationships>')
    estilos = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
               f'<w:styles {_W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>'
               '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault>'
               '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
               '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>')
    parte = lambda raiz, xml: f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:{raiz} {_W}>{xml}</w:{raiz}>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", tipos)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/_rels/document.xml.rels", doc_rels)
        z.writestr("word/document.xml", documento)
        z.writestr("word/styles.xml", estilos)
        z.writestr("word/header1.xml", parte("hdr", topo))
        z.writestr("word/footer1.xml", parte("ftr", rodape))
    return buf.getvalue()
