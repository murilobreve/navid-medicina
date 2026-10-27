"""The contract on paper: the same sheet for the browser's print (saved as PDF there) and for Word. The text is cut in
blocks (the title, the numbered clauses, the paragraphs, the city and date), with the consultório on top, the signature
lines at the end and, when it was accepted in the app, a line saying when and by whom.

folha(...) is the sheet as data (the screen draws it, components/Contrato.tsx); docx(f) is the same sheet as a Word
file, written by hand (WordprocessingML in a zip: no library for it on the server)."""

import io
import re
import unicodedata
import zipfile
import zlib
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


# ------------------------------------------------------------------ PDF
# The same sheet as a PDF, drawn by hand (no library for it on the server): A4, the consultório on top, the title, the
# blocks, the signatures and numbered pages. The standard Helvetica every reader has (nothing embedded); WinAnsi
# carries the accents of Portuguese. The widths are Helvetica's own (an accented letter is as wide as its letter).
_HELV = dict(zip(" !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~",
                 [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278] + [556] * 10
                 + [278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722,
                    667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
                    222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]))
_HELV_N = dict(zip(" !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~",
                   [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278] + [556] * 10
                   + [333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722,
                      667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
                      278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]))
_OUTRAS = {"“": 333, "”": 333, "‘": 222, "’": 222, "–": 556, "—": 1000, "•": 350, "º": 365, "ª": 370, "°": 400, "§": 556, "€": 556, "…": 1000,
           "«": 556, "»": 556, " ": 278}
_A4 = (595.28, 841.89)
_ESQ, _DIR, _TOPO, _BASE = 73.7, 65.2, 98.0, 74.0   # margins (the top one under the consultório's lines)
_LARGURA = _A4[0] - _ESQ - _DIR


def _larg(ch: str, negrito: bool) -> int:
    tab = _HELV_N if negrito else _HELV
    if ch in tab:
        return tab[ch]
    if ch in _OUTRAS:
        return _OUTRAS[ch]
    base = unicodedata.normalize("NFD", ch)[:1]
    return tab.get(base, 556)


def _medir(t: str, tam: float, negrito: bool = False) -> float:
    return sum(_larg(ch, negrito) for ch in t) * tam / 1000


def _quebrar(t: str, tam: float, negrito: bool, largura: float) -> list[str]:
    """The text in lines that fit; a word longer than the line is cut."""
    linhas, atual = [], ""
    for palavra in t.split(" "):
        tentativa = f"{atual} {palavra}" if atual else palavra
        if _medir(tentativa, tam, negrito) <= largura:
            atual = tentativa
            continue
        if atual:
            linhas.append(atual)
        while _medir(palavra, tam, negrito) > largura:
            corte = len(palavra)
            while corte > 1 and _medir(palavra[:corte], tam, negrito) > largura:
                corte -= 1
            linhas.append(palavra[:corte])
            palavra = palavra[corte:]
        atual = palavra
    linhas.append(atual)
    return linhas


def _pdf_str(t: str) -> str:
    """A string for the content stream, in WinAnsi: what it has no letter for becomes "?"."""
    out = []
    for b in _CONTROLE.sub("", t).encode("cp1252", "replace"):
        ch = chr(b)
        out.append("\\" + ch if ch in "\\()" else ch if 32 <= b < 127 else f"\\{b:03o}")
    return "(" + "".join(out) + ")"


def _pdf_info(t: str) -> str:
    return "<FEFF" + t.encode("utf-16-be").hex().upper() + ">"


class _Paginas:
    """The pages as drawing operators, laid out from the top; a block that does not fit goes to the next page."""

    def __init__(self):
        self.paginas: list[list[str]] = [[]]
        self.y = _A4[1] - _TOPO

    def cabe(self, altura: float) -> None:
        if self.y - altura < _BASE:
            self.paginas.append([])
            self.y = _A4[1] - _TOPO

    def texto(self, t: str, tam: float, x: float, negrito: bool = False, italico: bool = False, cinza: float = 0.0, espaco: float = 0.0) -> None:
        fonte = "F3" if italico else "F2" if negrito else "F1"
        cor = f"{cinza:.2f} g " if cinza else ""
        # the word spacing is set on every line: it outlives the text object, and a justified line would spread the next ones
        self.paginas[-1].append(f"BT {cor}/{fonte} {tam} Tf {espaco:.3f} Tw {x:.2f} {self.y:.2f} Td {_pdf_str(t)} Tj ET" + (" 0 g" if cinza else ""))

    def linha(self, x1: float, x2: float, y: float, cinza: float = 0.0) -> None:
        self.paginas[-1].append(f"{cinza:.2f} G 0.6 w {x1:.2f} {y:.2f} m {x2:.2f} {y:.2f} l S 0 G")

    def paragrafo(self, t: str, tam: float = 11, negrito: bool = False, alin: str = "j", entre: float = 15.4, depois: float = 6, juntar: bool = False) -> None:
        linhas = _quebrar(t, tam, negrito, _LARGURA) if t else [""]
        if juntar:
            self.cabe(entre * (len(linhas) + 3))
        for i, ln in enumerate(linhas):
            self.cabe(entre)
            self.y -= entre
            largura = _medir(ln, tam, negrito)
            x, espaco = _ESQ, 0.0
            if alin == "c":
                x = _ESQ + (_LARGURA - largura) / 2
            elif alin == "d":
                x = _ESQ + _LARGURA - largura
            elif alin == "j" and i < len(linhas) - 1 and ln.count(" ") and _LARGURA - largura < _LARGURA * 0.3:
                espaco = (_LARGURA - largura) / ln.count(" ")
            self.texto(ln, tam, x, negrito, espaco=espaco)
        self.y -= depois


def pdf(f: dict) -> bytes:
    """The sheet as a PDF file (A4)."""
    cab = f.get("cabecalho") or {}
    p = _Paginas()
    p.paragrafo(f["titulo"], 13, True, "c", 18, 14)
    for b in f["blocos"]:
        t = _texto(b["pecas"])
        if b["tipo"] == "clausula":
            p.y -= 8
            p.paragrafo(t, 11, True, "e", 15.4, 2, juntar=True)
        elif b["tipo"] == "data":
            p.y -= 14
            p.paragrafo(t, 11, False, "d")
        else:
            p.paragrafo(t)
    assinaturas = f.get("assinaturas") or []
    for i in range(0, len(assinaturas), 2):
        grupo = assinaturas[i:i + 2]
        p.cabe(96)
        p.y -= 58
        col = _LARGURA / len(grupo)
        base = p.y
        for k, a in enumerate(grupo):
            centro = _ESQ + col * k + col / 2
            p.linha(centro - 95, centro + 95, base)
            for j, (t, tam, neg, cinza) in enumerate(((a.get("nome") or "", 11, True, 0.0), (a.get("papel") or "", 9.5, False, 0.35))):
                p.y = base - 14 - j * 13
                for ln in _quebrar(t, tam, neg, col - 12)[:2]:
                    p.texto(ln, tam, centro - _medir(ln, tam, neg) / 2, neg, cinza=cinza)
        p.y = base - 40
    if f.get("aceite"):
        p.y -= 10
        for ln in _quebrar(f["aceite"], 9, False, _LARGURA):
            p.cabe(13)
            p.y -= 13
            p.texto(ln, 9, _ESQ + (_LARGURA - _medir(ln, 9)) / 2, italico=True, cinza=0.35)
    total = len(p.paginas)
    corpos = []
    for n, ops in enumerate(p.paginas, 1):
        topo = [f"BT /F2 12 Tf {_ESQ:.2f} {_A4[1] - 52:.2f} Td {_pdf_str(cab.get('consultorio') or '')} Tj ET",
                f"BT 0.35 g /F1 9.5 Tf {_ESQ:.2f} {_A4[1] - 66:.2f} Td {_pdf_str(cab.get('linha') or '')} Tj ET 0 g",
                f"0.75 G 0.6 w {_ESQ:.2f} {_A4[1] - 75:.2f} m {_A4[0] - _DIR:.2f} {_A4[1] - 75:.2f} l S 0 G"]
        contato = cab.get("contato") or ""
        rodape = [f"BT 0.5 g /F1 8.5 Tf {(_A4[0] - _medir(contato, 8.5)) / 2:.2f} 46 Td {_pdf_str(contato)} Tj ET 0 g" if contato else "",
                  # numbered pages, as the CFP asks of every written document (Resolução CFP 06/2019)
                  f"BT 0.5 g /F1 8.5 Tf {(_A4[0] - _medir(f'Página {n} de {total}', 8.5)) / 2:.2f} 32 Td {_pdf_str(f'Página {n} de {total}')} Tj ET 0 g"]
        corpos.append(zlib.compress("\n".join(x for x in topo + ops + rodape if x).encode("latin-1"), 6))
    objs: list[bytes] = []
    n_pag = len(corpos)
    pag_ids = [7 + 2 * i for i in range(n_pag)]
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objs.append(f"<< /Type /Pages /Kids [{' '.join(f'{i} 0 R' for i in pag_ids)}] /Count {n_pag} >>".encode())
    for nome in ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique"):
        objs.append(f"<< /Type /Font /Subtype /Type1 /BaseFont /{nome} /Encoding /WinAnsiEncoding >>".encode())
    objs.append(f"<< /Title {_pdf_info(f.get('titulo') or 'Documento')} /Producer (Navid) >>".encode())
    for i, corpo in enumerate(corpos):
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {_A4[0]} {_A4[1]}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> "
                    f"/Contents {pag_ids[i] + 1} 0 R >>".encode())
        objs.append(f"<< /Length {len(corpo)} /Filter /FlateDecode >>\nstream\n".encode() + corpo + b"\nendstream")
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    pos = []
    for i, o in enumerate(objs, 1):
        pos.append(out.tell())
        out.write(f"{i} 0 obj\n".encode() + o + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode() + "".join(f"{p:010d} 00000 n \n" for p in pos).encode())
    out.write(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return out.getvalue()
