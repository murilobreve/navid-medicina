"""Reading what a psychologist brings from another system, by code alone (app/migracao.py maps and imports it).

Every file becomes tables: {nome, colunas, linhas, origem, tipo, unidade}. `linhas` hold plain values (text, numbers,
True/False, ISO dates for cells a spreadsheet stored as dates); `origem` is each row's own number in the file, so a
problem can point at "linha 14" of what the person has open. The type comes from the bytes, never from the name: many
".xls" files are really HTML or text, and a CSV can arrive as .txt.

Nothing here talks to the network or the database, and nothing new is installed: zip and XML for spreadsheets and
Word, html.parser for pages, csv for text. Limits keep a hostile or huge file from eating the server's memory: the size
of what a zip unpacks to, the depth of an XML, the rows of a table. PDFs and pictures have no reader here: the AI reads
them (one request per file), and this module only checks what they are.

The value readers (dates, money, phones, CPF, yes/no) live here too: they are the same deterministic work, and both
the column statistics and the import use them."""

import csv
import io
import itertools
import json
import math
import os
import re
import threading
import unicodedata
import zipfile
import zlib
from datetime import date, datetime, time, timedelta
from html.parser import HTMLParser
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

MAX_LINHAS = 20_000          # per table: a practice's whole history fits many times over
MAX_COLUNAS = 60
MAX_LARGURA = 256            # cells read in one row (the first MAX_COLUNAS used ones are kept): a row of millions is an attack
MAX_TABELAS = 120            # sheets, tables or files inside one file: a sheet a month for ten years
MAX_CELULAS = 2_000_000      # cells kept from one upload, its tables together: what the memory holds, whatever the count
MAX_DESCOMPACTADO = 50 * 1024 * 1024   # what one member of a zip (xlsx, ods, docx) may unpack to (the machine has 256 MB)
MAX_ABERTO = 60 * 1024 * 1024          # what all the members read from one upload may unpack to, together
MAX_XML_INTEIRO = 10 * 1024 * 1024     # an XML part read whole (a workbook's index, its styles, Word's text)
MAX_ELEMENTOS = 400_000      # elements of an XML kept whole in memory (each costs far more than its bytes)
MAX_MEMBROS = 2000           # entries of a zip
MAX_PROFUNDIDADE = 64        # of an XML
MAX_TEXTO = 10 * 1024 * 1024
MAX_IMAGEM = 5 * 1024 * 1024  # what the AI takes per picture
MAX_PAGINAS_PDF = 20
MAX_LINHAS_LIDAS = 200_000   # rows walked in one sheet, empty ones included, before giving up on the rest

# what is left to unpack while one upload is read (ler() opens it; a zip inside counts against the same)
_orcamento = threading.local()


def _gastar(n: int) -> None:
    resta = getattr(_orcamento, "resta", None)
    if resta is None:
        return
    _orcamento.resta = resta - n
    if _orcamento.resta < 0:
        raise Estourou("Esse arquivo é grande demais quando aberto. Divida em partes menores.")


def _resta(limite: int) -> int:
    resta = getattr(_orcamento, "resta", None)
    return limite if resta is None else max(0, min(limite, resta))

IMAGENS = {"image/jpeg", "image/png", "image/webp", "image/gif"}

NOMES_TIPO = {"csv": "Planilha de texto (CSV)", "xlsx": "Planilha do Excel", "ods": "Planilha do LibreOffice", "html": "Página com tabela",
              "xml": "Arquivo XML", "json": "Arquivo JSON", "docx": "Documento do Word", "pdf": "PDF", "imagem": "Imagem",
              "vcf": "Contatos (vCard)", "ics": "Calendário (ICS)", "texto": "Texto", "zip": "Arquivo ZIP"}


class ErroLeitura(Exception):
    """A file that can't be read, with the reason in words for the screen."""


class Estourou(ErroLeitura):
    """The upload unpacks to more than MAX_ABERTO: the whole file is refused, not just the part being read."""


# ------------------------------------------------------------------ text helpers
def norm(s) -> str:
    """For comparing: no accents, lower case, only letters and digits separated by one space."""
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def texto(v) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "sim" if v else "não"
    if isinstance(v, float):
        return str(int(v)) if v.is_integer() and abs(v) < 1e15 else repr(v)
    return str(v).strip()


def vazio(v) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _decodificar(dados: bytes) -> str:
    """UTF-8 (with or without BOM) first, UTF-16 when it says so, else the Windows encoding old Brazilian exports use."""
    if dados[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return dados.decode("utf-16")
    try:
        return dados.decode("utf-8-sig")
    except UnicodeDecodeError:
        pass
    try:
        return dados.decode("cp1252")
    except UnicodeDecodeError:
        return dados.decode("latin-1")


# ------------------------------------------------------------------ what a file is
def detectar(dados: bytes) -> str:
    """The kind of file from its first bytes (and, for text, its first characters)."""
    if dados[:4] == b"PK\x03\x04":
        try:
            nomes = set(zipfile.ZipFile(io.BytesIO(dados)).namelist())
        except zipfile.BadZipFile:
            raise ErroLeitura("O arquivo compactado está corrompido. Gere de novo e envie.")
        if "xl/workbook.xml" in nomes:
            return "xlsx"
        if "content.xml" in nomes and "mimetype" in nomes:
            return "ods"
        if "word/document.xml" in nomes:
            return "docx"
        return "zip"
    if dados[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        return "xls"
    if dados[:5] == b"%PDF-":
        return "pdf"
    if _mime_imagem(dados):
        return "imagem"
    if dados[4:12] in (b"ftypheic", b"ftypheix", b"ftypmif1", b"ftypheif", b"ftyphevc"):
        return "heic"
    if b"\x00" in dados[:4000] and dados[:2] not in (b"\xff\xfe", b"\xfe\xff"):
        return "binario"
    inicio = _decodificar(dados[:4000]).lstrip("﻿ \t\r\n").lower()
    if inicio.startswith("begin:vcard"):
        return "vcf"
    if inicio.startswith("begin:vcalendar"):
        return "ics"
    if inicio.startswith("<"):
        if "<html" in inicio or "<table" in inicio or "<!doctype html" in inicio:
            return "html"
        return "xml"
    if inicio[:1] in ("{", "["):
        return "json"
    return "csv"


def _mime_imagem(dados: bytes) -> str | None:
    if dados[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if dados[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if dados[:4] == b"RIFF" and dados[8:12] == b"WEBP":
        return "image/webp"
    if dados[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return None


def ler(nome: str, dados: bytes) -> dict:
    """{tipo, tabelas, avisos, mime?, paginas?}. Raises ErroLeitura with a message for the screen."""
    if getattr(_orcamento, "resta", None) is not None:  # a file inside a zip: the zip's budget goes on
        return _ler(nome, dados, dentro=True)
    _orcamento.resta, _orcamento.celulas = MAX_ABERTO, MAX_CELULAS
    try:
        return _ler(nome, dados)
    except RecursionError:
        raise ErroLeitura("Esse arquivo tem níveis demais, um dentro do outro. Exporte de novo, mais simples.") from None
    finally:
        _orcamento.resta = _orcamento.celulas = None


def _ler(nome: str, dados: bytes, dentro: bool = False) -> dict:
    tipo = detectar(dados)
    avisos: list[str] = []
    if tipo == "zip" and dentro:
        raise ErroLeitura("envie esse arquivo separado.")
    if tipo == "xls":
        raise ErroLeitura("Esse é um arquivo do Excel antigo (.xls), que não dá para ler aqui. Abra no Excel, salve como XLSX ou CSV e envie de novo.")
    if tipo == "heic":
        raise ErroLeitura("Essa foto está em HEIC, o formato do iPhone. Envie como JPG: no iPhone, mande a foto por e-mail ou mude em Ajustes, Câmera, Formatos, Mais compatível.")
    if tipo == "binario":
        raise ErroLeitura("Não reconheci esse arquivo. Envie planilha (XLSX, CSV, ODS), página (HTML), XML, JSON, Word (DOCX), PDF, foto, contatos (VCF) ou calendário (ICS).")
    if tipo == "imagem":
        if len(dados) > MAX_IMAGEM:
            raise ErroLeitura("A imagem passou de 5 MB. Envie uma foto menor.")
        return {"tipo": "imagem", "tabelas": [], "avisos": [], "mime": _mime_imagem(dados)}
    if tipo == "pdf":
        if re.search(rb"/Encrypt\b", dados[-200_000:]) or re.search(rb"/Encrypt\b", dados[:200_000]):
            raise ErroLeitura("Esse PDF tem senha. Tire a senha (ou imprima como PDF de novo) e envie.")
        paginas = paginas_pdf(dados)
        if paginas and paginas > MAX_PAGINAS_PDF:
            raise ErroLeitura(f"O PDF tem {paginas} páginas. Envie até {MAX_PAGINAS_PDF}: separe só as páginas com os dados.")
        return {"tipo": "pdf", "tabelas": [], "avisos": [], "mime": "application/pdf", "paginas": paginas}
    if tipo == "xlsx":
        tabelas = ler_xlsx(dados, avisos)
    elif tipo == "ods":
        tabelas = ler_ods(dados, avisos)
    elif tipo == "docx":
        tabelas = ler_docx(dados, avisos)
        if tabelas and tabelas[0]["tipo"] == "texto":
            tipo = "texto"
    elif tipo == "zip":
        tabelas = ler_zip(nome, dados, avisos)
    else:
        if len(dados) > MAX_TEXTO:
            raise ErroLeitura("Esse arquivo de texto passou de 10 MB. Divida em partes menores.")
        txt = _decodificar(dados)
        if tipo == "vcf":
            tabelas = ler_vcf(txt, avisos)
        elif tipo == "ics":
            tabelas = ler_ics(txt, avisos)
        elif tipo == "html":
            tabelas = ler_html(txt, avisos)
        elif tipo == "xml":
            tabelas = ler_xml(txt, avisos)
        elif tipo == "json":
            tabelas = ler_json(txt, avisos)
        else:
            tabelas = ler_csv(txt, avisos)
            if tabelas and tabelas[0]["tipo"] == "texto":
                # loose text under a spreadsheet's name: a broken file (or a renamed one), not notes for the AI
                if re.search(r"\.(xlsx|xlsm|xls|ods|csv|tsv)$", nome or "", re.I):
                    raise ErroLeitura("Este arquivo não parece uma planilha (pode estar corrompido). Abra no Excel ou no programa de origem, "
                                      "salve de novo e envie.")
                tipo = "texto"
    tabelas = [t for t in tabelas if t["linhas"]]
    if not tabelas:
        raise ErroLeitura("Não achei dados nesse arquivo. Confira se é o arquivo certo.")
    if len(tabelas) > MAX_TABELAS:
        avisos.insert(0, f"Só as primeiras {MAX_TABELAS} tabelas entram. Ficaram de fora {_lista([t['nome'] for t in tabelas[MAX_TABELAS:]])}. "
                         "Envie essas em outro arquivo.")
        tabelas = tabelas[:MAX_TABELAS]
    return {"tipo": tipo, "tabelas": tabelas, "avisos": avisos}


def _lista(nomes: list[str]) -> str:
    """“A”, “B” e “C”; a long list says how many more."""
    q = [f"“{n}”" for n in nomes[:8]]
    if len(nomes) > 8:
        return ", ".join(q) + f" e mais {len(nomes) - 8}"
    return q[0] if len(q) == 1 else ", ".join(q[:-1]) + " e " + q[-1]


class _Juntas:
    """The tables of one file, kept while there is room: MAX_TABELAS of them with rows, and the cells of the whole upload
    (a zip's files share them) within MAX_CELULAS. What is left out is named in one warning, the first of the file."""

    def __init__(self, avisos: list[str], o_que: str):
        self.tabelas: list[dict] = []
        self.fora: list[str] = []
        self.cheio = ""          # why the rest stays out: "conta" or "celulas"
        self.avisos, self.o_que = avisos, o_que

    def guardar(self, t: dict) -> None:
        if not t["linhas"]:
            return
        if not self.cheio and len(self.tabelas) >= MAX_TABELAS:
            self.cheio = "conta"
        resta = getattr(_orcamento, "celulas", None)
        celulas = len(t["linhas"]) * max(1, len(t["colunas"]))
        if not self.cheio and resta is not None and celulas > resta:
            self.cheio = "celulas"
        if self.cheio:
            self.fora.append(t["nome"])
            return
        if resta is not None:
            _orcamento.celulas = resta - celulas
        self.tabelas.append(t)

    def fim(self) -> list[dict]:
        if self.fora:
            lista = _lista(self.fora)
            if self.cheio == "celulas":
                self.avisos.insert(0, f"O arquivo é grande demais para ler inteiro de uma vez: entraram {len(self.tabelas)} {self.o_que}. "
                                      f"Ficaram de fora {lista}. Envie essas em outro arquivo.")
            else:
                self.avisos.insert(0, f"Só as primeiras {MAX_TABELAS} {self.o_que} com dados entram. Ficaram de fora {lista}. Envie essas em outro arquivo.")
        return self.tabelas


# ------------------------------------------------------------------ the grid of cells becomes a table
_TOTAL = re.compile(r"^(total|totais|soma|subtotal|total geral)\b", re.I)


def _celula_cabecalho(v) -> bool:
    """Looks like a column title: short text, not a number, a date, money, an e-mail or a phone."""
    if vazio(v) or isinstance(v, (int, float, bool)):
        return False
    s = str(v).strip()
    if len(s) > 60 or re.fullmatch(r"[\d\s.,/:R$()%-]+", s):
        return False
    return tipo_valor(s) in ("texto", "nome", "booleano")


def achar_cabecalho(grade: list[list]) -> int | None:
    """The row with the column titles: often the first, but exports start with a title, a date, a blank line.
    The best of the first 15 rows: many filled cells that look like titles, a known title worth more, and data below."""
    from_sinonimos = _titulos_conhecidos()
    largura = _moda([sum(1 for v in r if not vazio(v)) for r in grade[:60]] or [0])
    melhor, idx = 0.0, None
    for i, r in enumerate(grade[:15]):
        cheias = [v for v in r if not vazio(v)]
        if len(cheias) < max(1, min(2, largura)) or len(cheias) < 0.5 * largura:
            continue
        titulos = sum(1 for v in cheias if _celula_cabecalho(v))
        if titulos < max(1, 0.6 * len(cheias)):
            continue
        if len({norm(v) for v in cheias}) < len(cheias):  # repeated titles: probably data
            continue
        conhecidos = sum(1 for v in cheias if norm(v) in from_sinonimos)
        abaixo = grade[i + 1:i + 6]
        if not conhecidos and abaixo and _parecida(r, abaixo):
            continue  # the same kinds of values as the rows below: data, not titles
        dados_abaixo = sum(1 for rr in abaixo for v in rr if not vazio(v) and not _celula_cabecalho(v))
        pontos = titulos + 3 * conhecidos + min(dados_abaixo, 10) * 0.3 - i * 0.2
        if pontos > melhor:
            melhor, idx = pontos, i
    return idx


# column titles the mapping knows (app/migracao.py fills it), to tell a header row from a title line
TITULOS_CONHECIDOS: set[str] = set()


def _titulos_conhecidos() -> set[str]:
    return TITULOS_CONHECIDOS


def _parecida(r: list, abaixo: list[list]) -> bool:
    iguais = total = 0
    for rr in abaixo[:3]:
        for j, v in enumerate(r):
            if vazio(v) or j >= len(rr) or vazio(rr[j]):
                continue
            total += 1
            iguais += tipo_valor(v) == tipo_valor(rr[j])
    return total > 0 and iguais >= 0.8 * total


def _moda(xs: list[int]) -> int:
    if not xs:
        return 0
    cont: dict[int, int] = {}
    for x in xs:
        cont[x] = cont.get(x, 0) + 1
    return max(cont.items(), key=lambda kv: (kv[1], kv[0]))[0]


def _letra(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def tabela(nome: str, grade: list[list], numeros: list[int] | None = None, tipo: str = "planilha", unidade: str = "linha",
           avisos: list[str] | None = None) -> dict:
    """Rows of cells (and each row's number in the file) become {nome, colunas, linhas, origem}: the header found,
    title lines above it skipped, empty rows and columns dropped, a "Total" line at the end left out."""
    avisos = avisos if avisos is not None else []
    numeros = numeros or list(range(1, len(grade) + 1))
    grade = [r[:MAX_LARGURA] for r in grade[:MAX_LINHAS + 50]]
    pares = [(r, n) for r, n in zip(grade, numeros) if any(not vazio(v) for v in r)]
    if not pares:
        return {"nome": nome, "colunas": [], "linhas": [], "origem": [], "tipo": tipo, "unidade": unidade}
    grade, numeros = [p[0] for p in pares], [p[1] for p in pares]
    h = achar_cabecalho(grade)
    largura = max(len(r) for r in grade)
    if h is not None:
        titulos, corpo, nums = grade[h], grade[h + 1:], numeros[h + 1:]
    else:
        titulos, corpo, nums = [], grade, numeros
    largura = max([largura, len(titulos)])
    usadas = [j for j in range(largura) if (j < len(titulos) and not vazio(titulos[j])) or any(j < len(r) and not vazio(r[j]) for r in corpo)]
    if len(usadas) > MAX_COLUNAS:
        avisos.append(f"{nome}: só as primeiras {MAX_COLUNAS} colunas entram.")
        usadas = usadas[:MAX_COLUNAS]
    colunas, vistos = [], {}
    for j in usadas:
        t = texto(titulos[j]) if j < len(titulos) else ""
        t = re.sub(r"\s+", " ", t)[:80] or f"Coluna {_letra(j)}"
        k = norm(t)
        vistos[k] = vistos.get(k, 0) + 1
        colunas.append(t if vistos[k] == 1 else f"{t} ({vistos[k]})")
    linhas, origem = [], []
    for r, n in zip(corpo, nums):
        linha = [r[j] if j < len(r) else None for j in usadas]
        linha = [v.strip() if isinstance(v, str) else v for v in linha]
        linha = [None if vazio(v) else v for v in linha]
        if all(v is None for v in linha):
            continue
        linhas.append(linha)
        origem.append(n)
    # a sum at the bottom is not a record
    while linhas:
        primeiras = [v for v in linhas[-1] if v is not None]
        if primeiras and isinstance(primeiras[0], str) and _TOTAL.match(primeiras[0]):
            linhas.pop(), origem.pop()
            continue
        break
    if len(linhas) > MAX_LINHAS:
        avisos.append(f"{nome}: só as primeiras {MAX_LINHAS:,} linhas entram.".replace(",", "."))
        linhas, origem = linhas[:MAX_LINHAS], origem[:MAX_LINHAS]
    return {"nome": nome, "colunas": colunas, "linhas": linhas, "origem": origem, "tipo": tipo, "unidade": unidade}


# ------------------------------------------------------------------ CSV and text
def _frase(linha: str, sep: str | None = None) -> bool:
    """A sentence, not a row of cells: a few words ending like one ("Paciente Maria, telefone 11 98765 1111, começa dia 3.").
    Split by commas, its pieces are phrases, and the last one is no abbreviation of a title ("Obs.", "Sit.")."""
    if not re.search(r"[.!?…]$", linha) or len(linha.split()) < 4:
        return False
    if sep is None:
        return True
    partes = [p.split() for p in linha.split(sep)]
    return sep == "," and len(partes[-1]) >= 2 and max(len(p) for p in partes) >= 3


def ler_csv(txt: str, avisos: list[str]) -> list[dict]:
    linhas_txt = txt.splitlines()
    amostra = "\n".join(l[:5000] for l in linhas_txt[:80] if l.strip())  # a line of millions of fields is no sample
    sep = _separador(amostra)
    cheias = [(l.strip(), i + 1) for i, l in enumerate(linhas_txt) if l.strip()][:MAX_LINHAS + 50]
    # notes typed in a .txt with commas in them are no table: a table's first line is short titles, never a sentence
    if sep is not None and cheias and _frase(cheias[0][0], sep):
        return [_tabela_texto("Texto", [l for l, _ in cheias], [n for _, n in cheias])]
    if sep is None:
        # not a table: one line per row; long lines and sentences are free text for the AI to read
        longas = sum(1 for l, _ in cheias if len(l) > 80 or _frase(l))
        if cheias and longas >= max(1, len(cheias) * 0.3):
            return [_tabela_texto("Texto", [l for l, _ in cheias], [n for _, n in cheias])]
        return [tabela("Planilha", [[l] for l, _ in cheias], [n for _, n in cheias], "planilha", avisos=avisos)]
    grade, nums = [], []
    leitor = csv.reader(io.StringIO(txt), delimiter=sep)
    try:
        for r in leitor:
            grade.append(r[:MAX_LARGURA])
            nums.append(leitor.line_num)
            if len(grade) > MAX_LINHAS + 50:
                break
    except csv.Error:
        raise ErroLeitura("O arquivo de texto tem aspas abertas que não fecham. Confira e exporte de novo.")
    return [tabela("Planilha", grade, nums, "planilha", avisos=avisos)]


def _separador(amostra: str) -> str | None:
    """The separator that splits the first lines into the same number of fields, most of the time. Semicolon first:
    Brazilian Excel uses it, and money with a decimal comma breaks a comma-separated guess."""
    linhas = [l for l in amostra.splitlines() if l.strip()][:60]
    if not linhas:
        return None
    melhor, escolhido = 0.0, None
    for sep in (";", "\t", ",", "|"):
        try:
            contagens = [len(r) for r in csv.reader(io.StringIO("\n".join(linhas)), delimiter=sep)]
        except csv.Error:
            continue
        k = _moda(contagens)
        if k < 2:
            continue
        pontos = sum(1 for x in contagens if x == k) / len(contagens) + min(k, 12) * 0.01
        if pontos > melhor + 0.05:
            melhor, escolhido = pontos, sep
    if escolhido is None:
        try:
            escolhido = csv.Sniffer().sniff(amostra[:5000], delimiters=";,\t|").delimiter
        except csv.Error:
            return None
    return escolhido if melhor >= 0.5 else None


def registros(nome: str, regs: list[dict]) -> dict:
    """Records (XML elements, JSON objects) as a table: the columns in the order they first appear, empty ones dropped."""
    colunas: list[str] = []
    for r in regs:
        for k, v in r.items():
            if k not in colunas and not vazio(v):
                colunas.append(k)
    colunas = colunas[:MAX_COLUNAS]
    linhas = [[None if vazio(r.get(k)) else (r.get(k).strip() if isinstance(r.get(k), str) else r.get(k)) for k in colunas] for r in regs]
    pares = [(l, i + 1) for i, l in enumerate(linhas) if any(v is not None for v in l)]
    return {"nome": nome, "colunas": colunas, "linhas": [p[0] for p in pares], "origem": [p[1] for p in pares], "tipo": "planilha", "unidade": "registro"}


def _tabela_texto(nome: str, paragrafos: list[str], nums: list[int]) -> dict:
    return {"nome": nome, "colunas": ["Texto"], "linhas": [[p] for p in paragrafos[:MAX_LINHAS]], "origem": nums[:MAX_LINHAS],
            "tipo": "texto", "unidade": "parágrafo"}


# ------------------------------------------------------------------ zip archives (xlsx, ods, docx, or a folder of exports)
def _zip(dados: bytes) -> zipfile.ZipFile:
    try:
        z = zipfile.ZipFile(io.BytesIO(dados))
    except (zipfile.BadZipFile, ValueError):
        raise ErroLeitura("O arquivo compactado está corrompido. Gere de novo e envie.")
    infos = z.infolist()
    if len(infos) > MAX_MEMBROS:
        raise ErroLeitura("Esse arquivo compactado tem partes demais. Envie os arquivos separados.")
    if sum(i.file_size for i in infos) > 3 * MAX_DESCOMPACTADO:
        raise ErroLeitura("Esse arquivo é grande demais quando aberto. Divida em partes menores.")
    return z


def _sem_dtd(dados: bytes) -> None:
    """The parts of a spreadsheet or a Word file never declare entities: one that does is refused before parsing
    (the parser also caps entity expansion; this says why in words)."""
    for marca in (b"<!ENTITY", b"<!DOCTYPE"):
        if marca in dados or marca.decode().encode("utf-16-le") in dados or marca.decode().encode("utf-16-be") in dados:
            raise ErroLeitura("Esse arquivo tem definições internas (DOCTYPE ou ENTITY), que não aceitamos por segurança. Salve de novo no programa de planilhas e envie.")


def _membro(z: zipfile.ZipFile, nome: str, limite: int = MAX_DESCOMPACTADO, xml: bool = False) -> bytes | None:
    """One member, whole: within its own limit and the upload's budget."""
    try:
        info = z.getinfo(nome)
    except KeyError:
        return None
    if info.file_size > limite:
        raise ErroLeitura("Uma parte desse arquivo é grande demais. Divida em arquivos menores.")
    teto = _resta(limite)
    with z.open(info) as f:
        dados = f.read(teto + 1)
    if len(dados) > limite:
        raise ErroLeitura("Uma parte desse arquivo é grande demais. Divida em arquivos menores.")
    _gastar(len(dados))
    if xml:
        _sem_dtd(dados)
    return dados


class _Fluxo:
    """A member read in pieces as the XML parser asks, counted against the upload's budget: a sheet is walked
    without ever being whole in memory, and reading stops where the rows are enough."""

    def __init__(self, f):
        self.f, self.inicio = f, True

    def read(self, n: int = -1) -> bytes:
        b = self.f.read(65536 if n is None or n < 0 else min(n, 1 << 20))
        if self.inicio:
            self.inicio = False
            _sem_dtd(b[:65536])
        elif b"<!ENTITY" in b:
            _sem_dtd(b)
        _gastar(len(b))
        return b


def _fluxo(z: zipfile.ZipFile, nome: str) -> _Fluxo | None:
    try:
        info = z.getinfo(nome)
    except KeyError:
        return None
    if info.file_size > MAX_DESCOMPACTADO:
        raise ErroLeitura("Uma parte desse arquivo é grande demais. Divida em arquivos menores.")
    return _Fluxo(z.open(info))


def _arvore(fonte) -> ET.Element:
    """An XML read whole, but never more than MAX_ELEMENTOS elements (bytes or a _Fluxo)."""
    n, raiz = 0, None
    try:
        for _, el in ET.iterparse(io.BytesIO(fonte) if isinstance(fonte, bytes) else fonte, events=("start",)):
            n += 1
            if raiz is None:
                raiz = el
            if n > MAX_ELEMENTOS:
                raise ErroLeitura("Esse arquivo tem partes demais para ler de uma vez. Divida em arquivos menores.")
    except ET.ParseError:
        raise ErroLeitura("Esse arquivo está com defeito por dentro. Abra no programa de origem, salve de novo e envie.") from None
    if raiz is None:
        raise ErroLeitura("Esse arquivo está vazio por dentro.")
    return raiz


def _iterar(fonte, events=("start", "end")):
    try:
        yield from ET.iterparse(fonte, events=events)
    except ET.ParseError:
        raise ErroLeitura("Esse arquivo está com defeito por dentro. Abra no programa de origem, salve de novo e envie.") from None


def ler_zip(nome: str, dados: bytes, avisos: list[str]) -> list[dict]:
    """A folder of exports in one .zip: each file inside is read as if sent alone (one level, up to 30 files). A zip
    inside is not opened: zips of zips are how a few KB become terabytes."""
    z = _zip(dados)
    tabelas = []
    membros = [i for i in z.infolist() if not i.is_dir() and not i.filename.startswith(("__MACOSX", ".")) and "/." not in i.filename]
    for info in membros[:30]:
        base = info.filename.rsplit("/", 1)[-1]
        with z.open(info) as f:
            cabeca = f.read(8)
        if cabeca[:4] == b"PK\x03\x04" and not re.search(r"\.(xlsx|xlsm|ods|docx)$", base, re.I):
            avisos.append(f"{base}: envie esse arquivo separado.")
            continue
        try:
            bruto = _membro(z, info.filename) or b""
            r = ler(base, bruto)
        except Estourou:
            raise
        except ErroLeitura as e:
            avisos.append(f"{base}: {e}")
            continue
        if r["tipo"] in ("zip", "imagem", "pdf"):
            avisos.append(f"{base}: envie esse arquivo separado.")
            continue
        for t in r["tabelas"]:
            t["nome"] = f"{base} › {t['nome']}" if t["nome"] not in ("Planilha", "Texto") else base
            t["membro"] = base  # each file inside is its own source (the import tells two files' copies of one entry apart from a file's own rows)
            tabelas.append(t)
        avisos.extend(f"{base}: {a}" for a in r["avisos"])
    if len(membros) > 30:
        avisos.append("Só os 30 primeiros arquivos do ZIP entram.")
    return tabelas


# ------------------------------------------------------------------ Excel (xlsx, xlsm)
_NS_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
_DATAS_EMBUTIDAS = set(range(14, 23)) | {45, 46, 47}


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _formato_e_data(codigo: str) -> bool:
    """A custom number format that shows a date or a time: d, m, y, h or s outside quotes and [colours]."""
    limpo = re.sub(r'"[^"]*"|\[[^\]]*\]|\\.', "", codigo.lower())
    return bool(re.search(r"[dyhs]", limpo) or re.search(r"(?<![0#])m", limpo) and re.search(r"[dy]", limpo))


def serial_excel(v: float, de_1904: bool = False) -> datetime | None:
    """Excel keeps dates as days since 1899-12-30 (with the 1900 leap-year bug folded in) or since 1904."""
    try:
        base = datetime(1904, 1, 1) if de_1904 else datetime(1899, 12, 30)
        if not de_1904 and v < 61:
            v += 1  # 1900-02-29 never existed
        d = base + timedelta(days=float(v))
    except (OverflowError, ValueError):
        return None
    return d.replace(microsecond=0) if 1900 <= d.year <= 2200 else None


def _quando_iso(d: datetime, so_hora: bool = False) -> str:
    if so_hora:
        return d.strftime("%H:%M")
    if d.hour == 0 and d.minute == 0 and d.second == 0:
        return d.date().isoformat()
    return d.strftime("%Y-%m-%dT%H:%M")


def ler_xlsx(dados: bytes, avisos: list[str]) -> list[dict]:
    z = _zip(dados)
    wb = _arvore(_membro(z, "xl/workbook.xml", MAX_XML_INTEIRO, xml=True) or b"<x/>")
    de_1904 = any(_local(e.tag) == "workbookPr" and e.get("date1904") in ("1", "true") for e in wb.iter())
    rels = {}
    rels_xml = _membro(z, "xl/_rels/workbook.xml.rels", MAX_XML_INTEIRO, xml=True)
    if rels_xml:
        for r in _arvore(rels_xml):
            alvo = r.get("Target", "")
            alvo = alvo.lstrip("/") if alvo.startswith("/") else "xl/" + alvo
            rels[r.get("Id")] = re.sub(r"[^/]+/\.\./", "", alvo)
    fonte = _fluxo(z, "xl/sharedStrings.xml")
    compartilhados = _shared_strings(fonte) if fonte else []
    estilos_data, estilos_hora = _estilos_xlsx(_membro(z, "xl/styles.xml", MAX_XML_INTEIRO, xml=True))
    juntas = _Juntas(avisos, "abas")
    folhas = 0
    for s in wb.iter():
        if _local(s.tag) != "sheet":
            continue
        nome = s.get("name") or "Planilha"
        if s.get("state") in ("hidden", "veryHidden"):
            avisos.append(f"A aba oculta “{nome}” ficou de fora.")
            continue
        folhas += 1
        if juntas.cheio:  # the file is full: the rest is named, not read
            juntas.fora.append(nome)
            continue
        caminho = rels.get(s.get(_NS_REL)) or f"xl/worksheets/sheet{folhas}.xml"
        fonte = _fluxo(z, caminho)
        if not fonte:
            continue
        grade, nums = _folha_xlsx(fonte, compartilhados, estilos_data, estilos_hora, de_1904)
        juntas.guardar(tabela(nome, grade, nums, "planilha", avisos=avisos))
    return juntas.fim()


def _shared_strings(fonte) -> list[str]:
    """Streamed: each string is dropped from the tree once read, so a huge list never sits in memory as XML."""
    out, pilha = [], []
    for ev, el in _iterar(fonte):
        if ev == "start":
            pilha.append(el)
            continue
        pilha.pop()
        if _local(el.tag) == "si":
            partes = []
            for f in el:  # plain text, or rich-text runs; the phonetic guide (rPh) is not part of the value
                if _local(f.tag) == "t":
                    partes.append(f.text or "")
                elif _local(f.tag) == "r":
                    partes.extend(t.text or "" for t in f if _local(t.tag) == "t")
            out.append("".join(partes))
            if pilha:
                pilha[-1].remove(el)
    return out


def _estilos_xlsx(bruto: bytes | None) -> tuple[set[int], set[int]]:
    """The cell styles (by index) that show a date, and those that show only a time."""
    if not bruto:
        return set(), set()
    raiz = _arvore(bruto)
    formatos = {}
    for e in raiz.iter():
        if _local(e.tag) == "numFmt":
            try:
                formatos[int(e.get("numFmtId", "0"))] = e.get("formatCode", "")
            except ValueError:
                continue
    datas, horas = set(), set()
    for e in raiz.iter():
        if _local(e.tag) == "cellXfs":
            for i, xf in enumerate(x for x in e if _local(x.tag) == "xf"):
                try:
                    fid = int(xf.get("numFmtId", "0"))
                except ValueError:
                    continue
                cod = formatos.get(fid, "")
                if fid in (18, 19, 20, 21, 45, 46, 47) or (cod and _formato_e_data(cod) and not re.search(r"[dy]", re.sub(r'"[^"]*"|\[[^\]]*\]', "", cod.lower()))):
                    horas.add(i)
                elif fid in _DATAS_EMBUTIDAS or (cod and _formato_e_data(cod)):
                    datas.add(i)
            break
    return datas, horas


def _coluna_ref(ref: str) -> int:
    n = 0
    for ch in ref[:4]:
        if ch.isalpha():
            n = n * 26 + (ord(ch.upper()) - 64)
        else:
            break
    return n - 1


def _celula_xlsx(c, linha: list, compartilhados: list[str], datas: set[int], horas: set[int], de_1904: bool) -> None:
    ref = c.get("r")
    j = _coluna_ref(ref) if ref else len(linha)
    if j < 0 or j >= MAX_LARGURA:
        return
    t = c.get("t", "n")
    try:
        s = int(c.get("s", "0") or 0)
    except ValueError:
        s = 0
    v_el = next((x for x in c if _local(x.tag) == "v"), None)
    v = v_el.text if v_el is not None else None
    if t == "s" and v is not None:
        try:
            val = compartilhados[int(v)]
        except (ValueError, IndexError):
            val = None
    elif t == "inlineStr":
        val = "".join(x.text or "" for x in c.iter() if _local(x.tag) == "t")
    elif t == "b":
        val = v == "1"
    elif t in ("str", "e"):
        val = v if t == "str" else None
    elif v is None:
        val = None
    else:
        try:
            num = float(v)
        except ValueError:
            val = v
        else:
            if (s in datas or s in horas) and math.isfinite(num):
                num = round(num * 1440) / 1440  # stored as a fraction of a day: 14:00 comes as 13:59:59.99
                d = serial_excel(num, de_1904) if s in datas or num >= 1 else (datetime(2000, 1, 1) + timedelta(days=num) if num >= 0 else None)
                val = _quando_iso(d, so_hora=s in horas and num < 1) if d else num
            elif math.isfinite(num):
                val = int(num) if num.is_integer() and abs(num) < 1e15 else num
            else:
                val = v
    while len(linha) < j:
        linha.append(None)
    if j < len(linha):
        linha[j] = val
    else:
        linha.append(val)


def _folha_xlsx(fonte, compartilhados: list[str], datas: set[int], horas: set[int], de_1904: bool) -> tuple[list, list]:
    """Streamed cell by cell: each cell and row leaves the tree once read, and the walk stops when the rows are
    enough, so a sheet of millions of cells (or of empty rows) costs no more memory than one row."""
    grade, nums = [], []
    proxima, vistas = 1, 0
    linha, n = None, 0
    pilha: list = []
    for ev, el in _iterar(fonte):
        tag = _local(el.tag)
        if ev == "start":
            pilha.append(el)
            if tag == "row":
                try:
                    n = int(el.get("r") or proxima)
                except ValueError:
                    n = proxima
                proxima, linha = n + 1, []
            continue
        pilha.pop()
        if tag == "c" and linha is not None:
            _celula_xlsx(el, linha, compartilhados, datas, horas, de_1904)
            if pilha:
                pilha[-1].remove(el)
        elif tag == "row":
            if linha and any(not vazio(x) for x in linha):
                grade.append(linha)
                nums.append(n)
            linha = None
            vistas += 1
            if pilha:
                pilha[-1].remove(el)
            if len(grade) > MAX_LINHAS + 50 or vistas > MAX_LINHAS_LIDAS:
                break
    return grade, nums


# ------------------------------------------------------------------ LibreOffice (ods)
_ODS_T = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
_ODS_O = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"
_ODS_X = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"


def _texto_ods(cel) -> str:
    partes = []
    for p in cel:
        if _local(p.tag) != "p":
            continue
        buf = []
        for x in p.iter():
            if x is not p and _local(x.tag) == "s":
                buf.append(" " * max(0, min(_inteiro(x.get(_ODS_X + "c")), 50)))
            if x.text and x is not p and _local(x.tag) != "s":
                buf.append(x.text)
            elif x is p and p.text:
                buf.append(p.text)
            if x is not p and x.tail:
                buf.append(x.tail)
        partes.append("".join(buf))
    return "\n".join(partes)


def _valor_ods(cel):
    tipo = cel.get(_ODS_O + "value-type")
    if tipo in ("float", "percentage", "currency"):
        try:
            n = float(cel.get(_ODS_O + "value"))
        except (TypeError, ValueError):
            return _texto_ods(cel)
        if not math.isfinite(n):
            return _texto_ods(cel)
        return int(n) if n.is_integer() and abs(n) < 1e15 else n
    if tipo == "date":
        v = cel.get(_ODS_O + "date-value", "")
        try:
            return _quando_iso(datetime.fromisoformat(v[:19]))
        except ValueError:
            return v
    if tipo == "time":
        m = re.fullmatch(r"-?PT(\d+)H(\d+)M(\d+(?:\.\d+)?)S", cel.get(_ODS_O + "time-value", ""))
        return f"{int(m.group(1)) % 24:02d}:{int(m.group(2)):02d}" if m else _texto_ods(cel)
    if tipo == "boolean":
        return cel.get(_ODS_O + "boolean-value") == "true"
    t = _texto_ods(cel)
    return t if t else None


def ler_ods(dados: bytes, avisos: list[str]) -> list[dict]:
    """Streamed cell by cell like the xlsx: the repeated cells and rows of LibreOffice (a blank row repeated a million
    times ends every sheet) are counted, never spelled out beyond MAX_LARGURA cells and the rows that matter."""
    z = _zip(dados)
    fonte = _fluxo(z, "content.xml")
    if not fonte:
        raise ErroLeitura("Essa planilha do LibreOffice está incompleta. Salve de novo e envie.")
    juntas = _Juntas(avisos, "abas")
    nome, grade, nums, n = "Planilha", [], [], 0
    linha, pendentes, nivel = None, 0, 0
    pular = tem_dado = False   # once the file is full, a sheet is only walked to know whether it had data
    pilha: list = []
    for ev, el in _iterar(fonte):
        tag = el.tag
        if ev == "start":
            pilha.append(el)
            if tag == _ODS_T + "table":
                nivel += 1
                if nivel == 1:
                    nome, grade, nums, n = el.get(_ODS_T + "name") or "Planilha", [], [], 0
                    pular, tem_dado = bool(juntas.cheio), False
            elif tag == _ODS_T + "table-row" and nivel == 1:
                linha, pendentes = [], 0
            continue
        pilha.pop()
        if tag in (_ODS_T + "table-cell", _ODS_T + "covered-table-cell") and nivel == 1 and linha is not None:
            rep = max(1, min(_inteiro(el.get(_ODS_T + "number-columns-repeated")), MAX_LARGURA))
            v = _valor_ods(el)
            if vazio(v):
                pendentes += rep  # trailing blank cells may repeat a thousand times: only kept if something follows
            elif len(linha) + pendentes < MAX_LARGURA:
                linha.extend([None] * pendentes)
                pendentes = 0
                linha.extend([v] * min(rep, MAX_LARGURA - len(linha)))
            if pilha:
                pilha[-1].remove(el)
        elif tag == _ODS_T + "table-row" and nivel == 1:
            rep_linha = max(1, _inteiro(el.get(_ODS_T + "number-rows-repeated")))
            cheia = bool(linha) and any(not vazio(x) for x in linha)
            tem_dado = tem_dado or cheia
            if cheia and not pular and len(grade) <= MAX_LINHAS + 50:
                for k in range(min(rep_linha, 1000, MAX_LINHAS + 51 - len(grade))):
                    grade.append(list(linha))
                    nums.append(n + k + 1)
            n += rep_linha
            linha = None
            if pilha:
                pilha[-1].remove(el)
        elif tag == _ODS_T + "table":
            nivel -= 1
            if nivel == 0:
                if pular:
                    if tem_dado:
                        juntas.fora.append(nome)
                else:
                    juntas.guardar(tabela(nome, grade, nums, "planilha", avisos=avisos))
                grade, nums = [], []
            if pilha:
                pilha[-1].remove(el)
    return juntas.fim()


def _inteiro(v, padrao: int = 1) -> int:
    try:
        return int(v) if v not in (None, "") else padrao
    except ValueError:
        return padrao


# ------------------------------------------------------------------ HTML pages (and the ".xls" that are pages)
class _Tabelas(HTMLParser):
    """Every <table>, with caps a page can't push past: rows per table, cells per row, tables kept, and tables
    inside tables (each level held open costs memory)."""

    MAX_NIVEIS = 8
    MAX_PRONTAS = 60

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.pilha: list[dict] = []     # tables being read (a table inside a cell is its own table)
        self.prontas: list[dict] = []
        self.ignorar = 0
        self.fundas = 0                 # tables nested too deep: their tags are not tables here

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style", "head"):
            self.ignorar += 1
        elif tag == "table":
            if len(self.pilha) >= self.MAX_NIVEIS:
                self.fundas += 1
                return
            if self.pilha:
                self.pilha[-1]["aninhada"] = True
            self.pilha.append({"linhas": [], "linha": None, "cel": None, "aninhada": False, "rowspans": {}, "titulo": (a.get("summary") or "")[:80]})
        elif not self.pilha:
            return
        elif tag == "tr":
            self._fecha_linha()
            self.pilha[-1]["linha"] = [] if len(self.pilha[-1]["linhas"]) <= MAX_LINHAS + 50 else None
        elif tag in ("td", "th"):
            t = self.pilha[-1]
            if t["linha"] is None:
                if len(t["linhas"]) > MAX_LINHAS + 50:
                    return
                t["linha"] = []
            self._fecha_cel()
            try:
                span = max(1, min(int(a.get("colspan") or 1), 50))
                rspan = max(1, min(int(a.get("rowspan") or 1), 500))
            except ValueError:
                span, rspan = 1, 1
            t["cel"] = {"txt": [], "span": span, "rspan": rspan, "th": tag == "th"}
        elif tag == "br" and self.pilha[-1]["cel"] is not None:
            self.pilha[-1]["cel"]["txt"].append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head"):
            self.ignorar = max(0, self.ignorar - 1)
        elif not self.pilha:
            return
        elif tag in ("td", "th"):
            self._fecha_cel()
        elif tag == "tr":
            self._fecha_linha()
        elif tag == "table":
            if self.fundas:
                self.fundas -= 1
                return
            self._fecha_linha()
            t = self.pilha.pop()
            if not t["aninhada"] and len(self.prontas) < self.MAX_PRONTAS:
                self.prontas.append(t)

    def handle_data(self, data):
        if self.ignorar or not self.pilha or self.pilha[-1]["cel"] is None:
            return
        self.pilha[-1]["cel"]["txt"].append(data)

    def _fecha_cel(self):
        t = self.pilha[-1]
        c = t["cel"]
        if c is None:
            return
        txt = re.sub(r"[ \t\r\f\v\xa0]+", " ", "".join(c["txt"]))
        txt = "\n".join(x.strip() for x in txt.split("\n")).strip()
        linha = t["linha"]
        t["cel"] = None
        if linha is None or len(linha) >= MAX_LARGURA:
            return
        # cells a rowspan from above still occupies
        while len(linha) in t["rowspans"]:
            j = len(linha)
            v, resta = t["rowspans"][j]
            linha.append(v)
            if resta <= 1:
                del t["rowspans"][j]
            else:
                t["rowspans"][j] = (v, resta - 1)
        for k in range(min(c["span"], MAX_LARGURA - len(linha))):
            # a title over two columns names both ("Quando", "Quando (2)"); a merged value is only in the first
            v = txt if k == 0 else (f"{txt} ({k + 1})" if c["th"] and txt else None)
            if c["rspan"] > 1:
                t["rowspans"][len(linha)] = (v, c["rspan"] - 1)
            linha.append(v)

    def _fecha_linha(self):
        t = self.pilha[-1]
        self._fecha_cel()
        if t["linha"] is not None:
            t["linhas"].append(t["linha"])
        t["linha"] = None


def ler_html(txt: str, avisos: list[str]) -> list[dict]:
    p = _Tabelas()
    try:
        p.feed(txt)
        p.close()
    except Exception:
        raise ErroLeitura("Não deu para ler essa página. Salve de novo e envie.")
    tabelas = []
    for i, t in enumerate(p.prontas):
        if len(t["linhas"]) < 2:
            continue
        nome = t["titulo"] or (f"Tabela {i + 1}" if len(p.prontas) > 1 else "Tabela")
        tt = tabela(nome, t["linhas"], None, "planilha", avisos=avisos)
        if tt["linhas"]:
            tabelas.append(tt)
    if not tabelas:
        raise ErroLeitura("Não achei nenhuma tabela nessa página.")
    return tabelas


# ------------------------------------------------------------------ XML (and Excel's old XML spreadsheet)
def ler_xml(txt: str, avisos: list[str]) -> list[dict]:
    if re.search(r"<!ENTITY", txt, re.I):
        raise ErroLeitura("Esse XML tem definições de entidade (<!ENTITY>), que não aceitamos por segurança. Exporte de novo sem elas.")
    if re.search(r"<!DOCTYPE[^>\[]{0,2000}\[", txt[:65536], re.I):
        raise ErroLeitura("Esse XML tem um DOCTYPE com definições internas, que não aceitamos por segurança.")
    try:
        prof, raiz, n = 0, None, 0
        for ev, el in ET.iterparse(io.StringIO(txt), events=("start", "end")):
            if ev == "start":
                prof += 1
                n += 1
                raiz = raiz if raiz is not None else el
                if prof > MAX_PROFUNDIDADE:
                    raise ErroLeitura("Esse XML é fundo demais para ler.")
                if n > MAX_ELEMENTOS:
                    raise ErroLeitura("Esse XML tem elementos demais para ler de uma vez. Divida em arquivos menores.")
            else:
                prof -= 1
    except ET.ParseError:
        raise ErroLeitura("Esse XML está com defeito (alguma tag não fecha). Exporte de novo.")
    if raiz is None:
        raise ErroLeitura("Esse XML está vazio.")
    if _local(raiz.tag) == "Workbook":
        return _planilha_xml(raiz, avisos)
    return _registros_xml(raiz, avisos)


def _planilha_xml(raiz, avisos) -> list[dict]:
    """Excel 2003's XML spreadsheet (SpreadsheetML), which many systems still export with an .xls name."""
    ss = "{urn:schemas-microsoft-com:office:spreadsheet}"
    tabelas = []
    for ws in raiz:
        if _local(ws.tag) != "Worksheet":
            continue
        grade = []
        for tb in ws:
            if _local(tb.tag) != "Table":
                continue
            for row in tb:
                if _local(row.tag) != "Row":
                    continue
                linha: list = []
                for cel in row:
                    if _local(cel.tag) != "Cell":
                        continue
                    idx = cel.get(ss + "Index")
                    if idx and idx.isdigit():
                        while len(linha) < min(int(idx), MAX_LARGURA) - 1:
                            linha.append(None)
                    if len(linha) >= MAX_LARGURA:
                        break
                    d = next((x for x in cel if _local(x.tag) == "Data"), None)
                    v = None
                    if d is not None:
                        tipo = d.get(ss + "Type")
                        bruto = "".join(d.itertext())
                        if tipo == "Number":
                            try:
                                n = float(bruto)
                                v = int(n) if n.is_integer() else n
                            except ValueError:
                                v = bruto
                        elif tipo == "DateTime":
                            try:
                                v = _quando_iso(datetime.fromisoformat(bruto[:19]))
                            except ValueError:
                                v = bruto
                        elif tipo == "Boolean":
                            v = bruto == "1"
                        else:
                            v = bruto
                    linha.append(v)
                grade.append(linha)
        t = tabela(ws.get(ss + "Name") or "Planilha", grade, None, "planilha", avisos=avisos)
        if t["linhas"]:
            tabelas.append(t)
    return tabelas


def _campos_registro(el) -> dict:
    """A record's fields: its attributes, its leaf children, and the leaves one level further down (endereco.cidade)."""
    d: dict = {}
    for k, v in el.attrib.items():
        d[_local(k)] = v
    for f in el:
        nome = _local(f.tag)
        filhos = list(f)
        if not filhos:
            valor = (f.text or "").strip()
            if f.attrib and not valor:
                for k, v in f.attrib.items():
                    d[f"{nome}.{_local(k)}"] = v
            elif nome in d and valor:
                d[nome] = f"{d[nome]}, {valor}"
            else:
                d[nome] = valor
        else:
            for g in filhos:
                if not list(g):
                    d.setdefault(f"{nome}.{_local(g.tag)}", (g.text or "").strip())
    return d


def _registros_xml(raiz, avisos) -> list[dict]:
    """Elements that repeat under one parent with similar fields are records; the richest groups become tables."""
    grupos = []
    for pai in raiz.iter():
        por_tag: dict[str, list] = {}
        for f in pai:
            por_tag.setdefault(_local(f.tag), []).append(f)
        for tag, els in por_tag.items():
            if len(els) < 2:
                continue
            campos = [_campos_registro(e) for e in els[:200]]
            media = sum(len(c) for c in campos) / len(campos)
            if media < 2:
                continue
            grupos.append((len(els) * media, tag, pai, els))
    grupos.sort(key=lambda g: -g[0])
    tabelas, usados = [], set()
    for _, tag, pai, els in grupos:
        if id(pai) in usados or any(id(e) in usados for e in els):
            continue
        for e in els:
            for x in e.iter():
                usados.add(id(x))
        if len(els) > MAX_LINHAS:
            avisos.append(f"{tag}: só os primeiros {MAX_LINHAS:,} registros entram.".replace(",", "."))
        t = registros(f"{_local(pai.tag)} › {tag}" if _local(pai.tag) not in (tag, "root") else tag,
                      [_campos_registro(e) for e in els[:MAX_LINHAS]])
        if t["linhas"]:
            tabelas.append(t)
        if len(tabelas) >= 10:
            break
    if not tabelas:
        raise ErroLeitura("Não achei registros repetidos nesse XML (uma lista de pacientes, sessões ou pagamentos).")
    return tabelas


# ------------------------------------------------------------------ JSON
def ler_json(txt: str, avisos: list[str]) -> list[dict]:
    if txt.count("{") + txt.count("[") > MAX_ELEMENTOS:
        raise ErroLeitura("Esse JSON tem registros demais para ler de uma vez. Divida em arquivos menores.")
    try:
        dados = json.loads(txt, parse_constant=lambda _: None)  # NaN and Infinity are not values here
    except ValueError:
        raise ErroLeitura("Esse JSON está com defeito. Exporte de novo.")
    listas: list[tuple[str, list]] = []

    def procurar(v, nome, prof):
        if prof > 6 or len(listas) >= 10:
            return
        if isinstance(v, list):
            objs = [x for x in v if isinstance(x, dict)]
            if objs and len(objs) >= len(v) * 0.8:
                listas.append((nome, objs))
                return
            if v and all(isinstance(x, list) for x in v):
                listas.append((nome, v))
                return
            for x in v[:5]:
                procurar(x, nome, prof + 1)
        elif isinstance(v, dict):
            for k, x in v.items():
                procurar(x, k, prof + 1)
    procurar(dados, "Registros", 0)
    if not listas and isinstance(dados, dict):
        listas.append(("Registro", [dados]))
    tabelas = []
    for nome, objs in listas:
        if objs and isinstance(objs[0], list):
            t = tabela(nome, [[_plano(x) for x in r] for r in objs], None, "planilha", avisos=avisos)
        else:
            t = registros(nome, [_achatar(o) for o in objs[:MAX_LINHAS]])
        if t["linhas"]:
            tabelas.append(t)
    if not tabelas:
        raise ErroLeitura("Não achei uma lista de registros nesse JSON.")
    return tabelas


def _plano(v):
    if isinstance(v, (dict, list)):
        return json.dumps(v, ensure_ascii=False)[:500]
    return v


def _achatar(o: dict, pre: str = "", prof: int = 0) -> dict:
    out = {}
    for k, v in o.items():
        chave = f"{pre}{k}"
        if isinstance(v, dict) and prof < 1:
            out.update(_achatar(v, chave + ".", prof + 1))
        elif isinstance(v, list):
            out[chave] = ", ".join(texto(x) for x in v if not isinstance(x, (dict, list))) or (json.dumps(v, ensure_ascii=False)[:500] if v else None)
        else:
            out[chave] = _plano(v)
    return out


# ------------------------------------------------------------------ Word (docx)
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _texto_w(el) -> str:
    partes = []
    for p in el.iter(_W + "p"):
        partes.append("".join((t.text or "") if t.tag == _W + "t" else "\t" if t.tag == _W + "tab" else "\n" if t.tag == _W + "br" else ""
                              for t in p.iter()))
    return "\n".join(x for x in partes if x is not None).strip()


def ler_docx(dados: bytes, avisos: list[str]) -> list[dict]:
    z = _zip(dados)
    raiz = _arvore(_membro(z, "word/document.xml", MAX_XML_INTEIRO, xml=True) or b"<x/>")
    corpo = next((x for x in raiz if _local(x.tag) == "body"), raiz)
    juntas = _Juntas(avisos, "tabelas do documento")
    for i, tbl in enumerate(x for x in corpo.iter(_W + "tbl")):
        if juntas.cheio:  # the document is already in memory: the rest is named, not read
            juntas.fora.append(f"Tabela {i + 1}")
            continue
        grade = []
        for tr in tbl.findall(_W + "tr")[:MAX_LINHAS + 50]:
            linha = []
            for tc in tr.findall(_W + "tc"):
                if len(linha) >= MAX_LARGURA:
                    break
                span = tc.find(f"{_W}tcPr/{_W}gridSpan")
                n = max(1, min(_inteiro(span.get(_W + "val")) if span is not None else 1, 50))
                linha.append(_texto_w(tc))
                linha.extend([None] * (n - 1))
            grade.append(linha)
        juntas.guardar(tabela(f"Tabela {i + 1}", grade, None, "planilha", avisos=avisos))
    if juntas.tabelas or juntas.fora:
        return juntas.fim()
    paragrafos = [_texto_w(p) for p in corpo.iter(_W + "p")]
    paragrafos = [p for p in paragrafos if p.strip()]
    if not paragrafos:
        raise ErroLeitura("Esse documento do Word está vazio.")
    return [_tabela_texto("Texto", paragrafos, list(range(1, len(paragrafos) + 1)))]


# ------------------------------------------------------------------ contacts (vCard)
def _desdobrar(txt: str) -> list[str]:
    """Lines that continue on the next one (a space at its start, or quoted-printable's '=' at the end) are joined."""
    out: list[str] = []
    for linha in txt.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if linha[:1] in (" ", "\t") and out:
            out[-1] += linha[1:]
        elif out and out[-1].endswith("=") and "QUOTED-PRINTABLE" in out[-1].upper().split(":", 1)[0]:
            out[-1] = out[-1][:-1] + linha
        else:
            out.append(linha)
    return out


def _propriedade(linha: str) -> tuple[str, dict, str] | None:
    m = re.match(r"^(?:[\w-]+\.)?([A-Za-z-]+)((?:;[^:]*)?):(.*)$", linha)
    if not m:
        return None
    nome, params_txt, valor = m.group(1).upper(), m.group(2), m.group(3)
    params: dict[str, str] = {}
    for p in [x for x in params_txt.split(";") if x]:
        if "=" in p:
            k, v = p.split("=", 1)
            params[k.upper()] = (params.get(k.upper(), "") + "," + v).strip(",") if k.upper() in params else v
        else:
            params.setdefault("TYPE", "")
            params["TYPE"] = (params["TYPE"] + "," + p).strip(",")
    if params.get("ENCODING", "").upper() in ("QUOTED-PRINTABLE", "QP"):
        try:
            import quopri
            valor = quopri.decodestring(valor.encode("latin-1", "ignore")).decode(params.get("CHARSET", "utf-8") or "utf-8", "replace")
        except (LookupError, ValueError):
            pass
    return nome, params, valor


def _escape_vcard(v: str) -> str:
    return v.replace("\\n", "\n").replace("\\N", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\").strip()


def ler_vcf(txt: str, avisos: list[str]) -> list[dict]:
    colunas = ["Nome", "Celular", "Outro telefone", "E-mail", "Nascimento", "Endereço", "Cidade", "UF", "CEP", "Observações", "Empresa"]
    linhas, origem = [], []
    atual: dict | None = None
    n = 0
    for linha in _desdobrar(txt):
        p = _propriedade(linha)
        if not p:
            continue
        nome, params, valor = p
        if nome == "BEGIN" and valor.strip().upper() == "VCARD":
            atual, n = {"tel": []}, n + 1
        elif nome == "END" and atual is not None:
            nomec = atual.get("fn") or atual.get("n") or ""
            if nomec or atual["tel"] or atual.get("email"):
                cel = next((t for t, tp in atual["tel"] if "CELL" in tp or "MOBILE" in tp), None) or (atual["tel"][0][0] if atual["tel"] else None)
                outro = next((t for t, _ in atual["tel"] if t != cel), None)
                linhas.append([nomec or None, cel, outro, atual.get("email"), atual.get("bday"), atual.get("adr"), atual.get("cidade"),
                               atual.get("uf"), atual.get("cep"), atual.get("note"), atual.get("org")])
                origem.append(n)
            atual = None
            if len(linhas) >= MAX_LINHAS:
                avisos.append(f"Só os primeiros {MAX_LINHAS:,} contatos entram.".replace(",", "."))
                break
        elif atual is None:
            continue
        elif nome == "FN":
            atual["fn"] = _escape_vcard(valor)
        elif nome == "N" and not atual.get("n"):
            partes = [_escape_vcard(x) for x in valor.split(";")] + [""] * 5
            atual["n"] = " ".join(x for x in (partes[3], partes[1], partes[2], partes[0]) if x).strip()
        elif nome == "TEL" and len(atual["tel"]) < 10:
            atual["tel"].append((_escape_vcard(valor.replace("tel:", "")), params.get("TYPE", "").upper()))
        elif nome == "EMAIL" and not atual.get("email"):
            atual["email"] = _escape_vcard(valor)
        elif nome == "BDAY":
            v = valor.strip()
            m = re.fullmatch(r"(\d{4})-?(\d{2})-?(\d{2}).*", v)
            atual["bday"] = f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else v
        elif nome == "ADR" and not atual.get("adr"):
            partes = [_escape_vcard(x) for x in valor.split(";")] + [""] * 7
            atual["adr"] = ", ".join(x for x in (partes[2], partes[1]) if x) or None
            atual["cidade"], atual["uf"], atual["cep"] = partes[3] or None, partes[4] or None, partes[5] or None
        elif nome == "NOTE":
            atual["note"] = _escape_vcard(valor)
        elif nome == "ORG":
            atual["org"] = _escape_vcard(valor.replace(";", " ")).strip()
    if not linhas:
        raise ErroLeitura("Não achei contatos nesse arquivo.")
    return [{"nome": "Contatos", "colunas": colunas, "linhas": linhas, "origem": origem, "tipo": "vcf", "unidade": "contato"}]


# ------------------------------------------------------------------ calendars (ICS from Google, Outlook, iCloud)
_TZ_WINDOWS = {"e. south america standard time": "America/Sao_Paulo", "e south america standard time": "America/Sao_Paulo",
               "central brazilian standard time": "America/Cuiaba", "sa eastern standard time": "America/Fortaleza",
               "utc": "UTC", "gmt standard time": "Europe/London"}
DIAS_ICS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}


def _quando_ics(valor: str, params: dict, tz_local: ZoneInfo) -> tuple[datetime | None, bool]:
    """(the moment in the consultório's own clock, all day?)"""
    v = valor.strip()
    if params.get("VALUE", "").upper() == "DATE" or re.fullmatch(r"\d{8}", v):
        try:
            return datetime.strptime(v[:8], "%Y%m%d"), True
        except ValueError:
            return None, False
    m = re.fullmatch(r"(\d{8})T(\d{4})(\d{2})?(Z)?", v)
    if not m:
        return None, False
    d = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M")
    if m.group(4):
        d = d.replace(tzinfo=ZoneInfo("UTC"))
    elif params.get("TZID"):
        nome = params["TZID"].strip('"')
        try:
            d = d.replace(tzinfo=ZoneInfo(_TZ_WINDOWS.get(nome.lower(), nome)))
        except Exception:
            d = d.replace(tzinfo=tz_local)
    if d.tzinfo:
        d = d.astimezone(tz_local).replace(tzinfo=None)
    return d, False


def _duracao_ics(v: str) -> timedelta | None:
    m = re.fullmatch(r"-?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", v.strip())
    if not m:
        return None
    w, d, h, mi, s = (int(x or 0) for x in m.groups())
    return timedelta(weeks=w, days=d, hours=h, minutes=mi, seconds=s)


def ler_ics(txt: str, avisos: list[str], tz_local: ZoneInfo | None = None) -> list[dict]:
    """One row per event: title, start and end in the consultório's clock, how it repeats (weekly, every two weeks,
    monthly), until when, the dates taken out, place, notes. Repeats are expanded later, by the import."""
    tz_local = tz_local or ZoneInfo("America/Sao_Paulo")
    colunas = ["Título", "Início", "Fim", "Dia inteiro", "Repete", "Repete até", "Vezes", "Dias da semana", "Exceções", "Local", "Descrição", "Situação", "UID"]
    eventos: list[dict] = []
    atual: dict | None = None
    aninhado = 0
    for linha in _desdobrar(txt):
        p = _propriedade(linha)
        if not p:
            continue
        nome, params, valor = p
        if nome == "BEGIN":
            if valor.strip().upper() == "VEVENT" and atual is None:
                atual = {"exdate": [], "n": len(eventos) + 1}
            elif atual is not None:
                aninhado += 1   # an alarm inside the event: its fields are not the event's
            continue
        if nome == "END":
            if aninhado:
                aninhado -= 1
            elif valor.strip().upper() == "VEVENT" and atual is not None:
                eventos.append(atual)
                atual = None
                if len(eventos) >= 2 * MAX_LINHAS:
                    break
            continue
        if atual is None or aninhado:
            continue
        if nome in ("DTSTART", "DTEND", "RECURRENCE-ID"):
            d, dia_todo = _quando_ics(valor, params, tz_local)
            atual[nome.lower()] = d
            if nome == "DTSTART":
                atual["dia_todo"] = dia_todo
        elif nome == "DURATION":
            atual["duration"] = _duracao_ics(valor)
        elif nome == "EXDATE":
            for x in valor.split(",")[:500]:
                d, _ = _quando_ics(x, params, tz_local)
                if d:
                    atual["exdate"].append(d)
        elif nome in ("SUMMARY", "DESCRIPTION", "LOCATION", "STATUS", "UID", "RRULE"):
            atual[nome.lower()] = _escape_vcard(valor) if nome != "RRULE" else valor.strip()
    # a changed occurrence of a repeating event comes as its own VEVENT with RECURRENCE-ID: it replaces that date
    mestres = {e.get("uid"): e for e in eventos if e.get("rrule") and not e.get("recurrence-id")}
    for e in eventos:
        if e.get("recurrence-id") and e.get("uid") in mestres:
            mestres[e["uid"]]["exdate"].append(e["recurrence-id"])
    linhas, origem, sem_regra = [], [], 0
    for e in eventos:
        ini = e.get("dtstart")
        if not ini:
            continue
        fim = e.get("dtend") or (ini + e["duration"] if e.get("duration") else None)
        repete, ate, vezes, dias = "", None, None, ""
        if e.get("rrule"):
            r = dict(x.split("=", 1) for x in e["rrule"].split(";") if "=" in x)
            freq, intervalo = r.get("FREQ", "").upper(), int(r.get("INTERVAL", "1") or 1)
            if freq == "WEEKLY" and intervalo in (1, 2):
                repete = "semanal" if intervalo == 1 else "quinzenal"
                dias = ",".join(str(DIAS_ICS[d[-2:]]) for d in r.get("BYDAY", "").split(",") if d[-2:] in DIAS_ICS)
            elif freq == "MONTHLY" and intervalo == 1:
                repete = "mensal"
            elif freq == "DAILY" and intervalo == 1 and r.get("BYDAY"):
                repete, dias = "semanal", ",".join(str(DIAS_ICS[d[-2:]]) for d in r["BYDAY"].split(",") if d[-2:] in DIAS_ICS)
            else:
                sem_regra += 1
            if r.get("UNTIL"):
                ate, _ = _quando_ics(r["UNTIL"], {}, tz_local)
            if r.get("COUNT", "").isdigit():
                vezes = int(r["COUNT"])
        st = (e.get("status") or "").upper()
        situacao = "cancelada" if st == "CANCELLED" else "provisoria" if st == "TENTATIVE" else ""
        fmt = (lambda d: d.date().isoformat()) if e.get("dia_todo") else _quando_iso_completo
        linhas.append([e.get("summary") or None, fmt(ini), fmt(fim) if fim else None, bool(e.get("dia_todo")), repete or None,
                       ate.date().isoformat() if ate else None, vezes, dias or None,
                       ",".join(_quando_iso_completo(x) for x in e["exdate"]) or None, e.get("location") or None,
                       e.get("description") or None, situacao or None, e.get("uid") or None])
        origem.append(e["n"])
    if sem_regra:
        avisos.append(f"{sem_regra} {'evento repete' if sem_regra == 1 else 'eventos repetem'} de um jeito que não dá para trazer (todo dia, a cada mês em dia da semana...): só a primeira vez entra.")
    if not linhas:
        raise ErroLeitura("Não achei eventos nesse calendário.")
    if len(linhas) > MAX_LINHAS:
        avisos.append(f"Só os primeiros {MAX_LINHAS:,} eventos entram.".replace(",", "."))
        linhas, origem = linhas[:MAX_LINHAS], origem[:MAX_LINHAS]
    return [{"nome": "Calendário", "colunas": colunas, "linhas": linhas, "origem": origem, "tipo": "ics", "unidade": "evento"}]


def _quando_iso_completo(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M")


# ------------------------------------------------------------------ PDF: only the page count
def paginas_pdf(dados: bytes) -> int | None:
    """How many pages, without a PDF library: the page tree's /Count, also inside compressed object streams. The
    patterns look a short way ahead only, and the streams opened add up to a few MB: a crafted PDF can't stall it."""
    def contar(b: bytes) -> int:
        # each /Count (a real PDF has a handful) counts when "/Type /Pages" is in the same dictionary, near it: a
        # pattern that scans ahead from every "/Type /Pages" crawls on a file made of them
        counts = []
        for m in itertools.islice(re.finditer(rb"/Count\s{1,8}(\d{1,6})", b), 5000):
            antes, depois = b[max(0, m.start() - 400):m.start()], b[m.end():m.end() + 400]
            antes, depois = antes[antes.rfind(b">") + 1:], depois[:depois.find(b">")] if b">" in depois else depois
            if re.search(rb"/Type\s{0,8}/Pages\b", antes) or re.search(rb"/Type\s{0,8}/Pages\b", depois):
                counts.append(int(m.group(1)))
        if counts:
            return max(counts)
        return len(re.findall(rb"/Type\s{0,8}/Page(?!s)\b", b))
    n = contar(dados)
    if n:
        return n
    total, aberto = 0, 0
    for m in itertools.islice(re.finditer(rb"stream\r?\n", dados), 300):
        fim = dados.find(b"endstream", m.end())
        if fim < 0 or aberto > 30_000_000:
            break
        try:
            bruto = zlib.decompressobj().decompress(dados[m.end():fim], 5_000_000)
        except zlib.error:
            continue
        aberto += len(bruto)
        total = max(total, contar(bruto))
    return total or None


# ------------------------------------------------------------------ values: dates, times, money, phones, CPF, yes/no
MESES = {"janeiro": 1, "jan": 1, "fevereiro": 2, "fev": 2, "marco": 3, "mar": 3, "abril": 4, "abr": 4, "maio": 5, "mai": 5,
         "junho": 6, "jun": 6, "julho": 7, "jul": 7, "agosto": 8, "ago": 8, "setembro": 9, "set": 9, "sep": 9, "outubro": 10,
         "out": 10, "oct": 10, "novembro": 11, "nov": 11, "dezembro": 12, "dez": 12, "dec": 12, "january": 1, "february": 2, "feb": 2,
         "march": 3, "april": 4, "apr": 4, "may": 5, "june": 6, "july": 7, "august": 8, "aug": 8, "september": 9, "october": 10,
         "november": 11, "december": 12}
_SEMANA = re.compile(r"^(segunda|terca|quarta|quinta|sexta|sabado|domingo|seg|ter|qua|qui|sex|sab|dom|mon|tue|wed|thu|fri|sat|sun)[a-z-]*\.?,?\s+")
_HORA = r"(?:\s*(?:t|as|a|,|-)?\s*(\d{1,2})(?:[:h](\d{2}))?(?::(\d{2}))?\s*(?:h|hs|hrs)?\s*(am|pm)?)?"
FUSO = ZoneInfo(os.environ.get("DIVA_TZ", "America/Sao_Paulo"))


def _ano(a: str) -> int:
    y = int(a)
    if len(a) <= 2:
        atual = date.today().year % 100
        y += 2000 if y <= atual + 10 else 1900
    return y


def _hora_de(h, mi, s, ampm) -> time | None:
    if h is None:
        return None
    h, mi = int(h), int(mi or 0)
    if ampm:
        h = h % 12 + (12 if ampm.lower() == "pm" else 0)
    if not (0 <= h <= 23 and 0 <= mi <= 59):
        raise ValueError
    return time(h, mi)


def ler_data(v, formato: str = "auto") -> tuple[date | None, time | None, str | None]:
    """(date, time if there was one, the problem if it can't be a date). `formato`: "DD/MM/AAAA" (the default in
    Brazil), "MM/DD/AAAA", "AAAA-MM-DD", "serial" (Excel's day numbers). An ISO date is read as ISO whatever the format."""
    if vazio(v):
        return None, None, None
    if isinstance(v, bool):
        return None, None, "não é uma data"
    if isinstance(v, (int, float)):
        if formato in ("auto", "serial", "DD/MM/AAAA", "MM/DD/AAAA") and 1000 < v < 80000:
            d = serial_excel(v)
            if d:
                return d.date(), (d.time() if d.time() != time(0) else None), None
        if isinstance(v, int) and 19000101 <= v <= 21001231:
            return ler_data(str(v), "AAAA-MM-DD")
        return None, None, f"o número {texto(v)} não é uma data"
    s = str(v).strip()
    bruto = s
    s = _SEMANA.sub("", norm_data(s))
    try:
        m = re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})" + _HORA + r"(?:\.\d+)?(z|[+-]\d{2}:?\d{2})?", s)
        if m:
            d, h = date(int(m.group(1)), int(m.group(2)), int(m.group(3))), _hora_de(*m.group(4, 5, 6, 7))
            if m.group(8) and h:  # an instant in UTC or with an offset (JSON exports): the consultório's clock
                fuso = m.group(8).upper().replace("Z", "+00:00")
                fuso = fuso if ":" in fuso else fuso[:3] + ":" + fuso[3:]
                local = datetime.fromisoformat(f"{d.isoformat()}T{h.isoformat()}{fuso}").astimezone(FUSO)
                return local.date(), local.time().replace(second=0), None
            return d, h, None
        m = re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})" + _HORA, s)
        if m:
            a, b, y = int(m.group(1)), int(m.group(2)), _ano(m.group(3))
            dia, mes = (b, a) if formato == "MM/DD/AAAA" else (a, b)
            return date(y, mes, dia), _hora_de(*m.group(4, 5, 6, 7)), None
        m = re.fullmatch(r"(\d{8})", s)
        if m:
            x = m.group(1)
            if formato == "AAAA-MM-DD" or x[:2] in ("19", "20") and int(x[4:6]) <= 12:
                return date(int(x[:4]), int(x[4:6]), int(x[6:])), None, None
            return date(int(x[4:]), int(x[2:4]), int(x[:2])), None, None
        m = re.fullmatch(r"(\d{1,2})\s*(?:de\s+)?([a-z]+)\.?\s*(?:de\s+)?(\d{2,4})" + _HORA, s.replace("/", " ").replace("-", " ", 2))
        if m and m.group(2) in MESES:
            return date(_ano(m.group(3)), MESES[m.group(2)], int(m.group(1))), _hora_de(*m.group(4, 5, 6, 7)), None
        m = re.fullmatch(r"([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})" + _HORA, s)
        if m and m.group(1) in MESES:
            return date(int(m.group(3)), MESES[m.group(1)], int(m.group(2))), _hora_de(*m.group(4, 5, 6, 7)), None
    except ValueError:
        return None, None, f"a data {bruto} não existe"
    return None, None, f"não deu para ler “{bruto[:40]}” como data"


def norm_data(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower().strip()
    return re.sub(r"\s+", " ", s)


def ler_hora(v) -> tuple[time | None, str | None]:
    if vazio(v):
        return None, None
    if isinstance(v, float) and 0 <= v < 1:
        minutos = round(v * 24 * 60)
        return time(minutos // 60 % 24, minutos % 60), None
    if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 23 and float(v).is_integer():
        return time(int(v), 0), None
    s = norm_data(str(v))
    m = re.search(r"(?:^|[t\s])(\d{1,2})(?::|h)(\d{2})?(?::\d{2})?\s*(?:h|hs|hrs)?\s*(am|pm)?$", s) or re.fullmatch(r"(\d{1,2})\s*(h|hs)?\s*(am|pm)?", s)
    if m:
        try:
            g = m.groups()
            mi = g[1] if g[1] and g[1].isdigit() else None
            return _hora_de(g[0], mi, None, g[2]), None
        except ValueError:
            pass
    return None, f"não deu para ler “{str(v)[:20]}” como hora"


def decimal_da_coluna(valores: list) -> str:
    """',' or '.': which one separates the cents in this column. Decided once for the whole column, so 1.234 is
    a thousand and two hundred in a Brazilian sheet and one point two in an American one, never both."""
    virgula = ponto = 0
    for v in valores:
        if not isinstance(v, str):
            continue
        s = re.sub(r"[^\d.,]", "", v)
        if re.search(r",\d{1,2}$", s) or re.search(r"\.\d{3},", s):
            virgula += 1
        elif re.search(r"\.\d{1,2}$", s) or re.search(r",\d{3}\.", s):
            ponto += 1
        elif re.search(r"\.\d{3}$", s) and not re.search(r",", s):
            virgula += 0.5  # 1.234 in a Brazilian sheet: a thousand
        elif re.search(r",\d{3}$", s):
            ponto += 0.5
    return "." if ponto > virgula else ","


def ler_dinheiro(v, decimal: str = ",", centavos: bool = False) -> tuple[float | None, str | None]:
    if vazio(v):
        return None, None
    if isinstance(v, bool):
        return None, "não é um valor"
    if isinstance(v, (int, float)):
        n = float(v)
    else:
        s = str(v).strip().replace("\xa0", " ")
        negativo = s.startswith("-") or (s.startswith("(") and s.endswith(")")) or s.endswith("-") or "r$ -" in s.lower() or "r$-" in s.lower()
        s = re.sub(r"(?i)r\$|brl|reais|real", "", s)
        s = re.sub(r"[^\d.,]", "", s)
        if not re.search(r"\d", s):
            return None, f"não deu para ler “{str(v)[:30]}” como valor"
        if decimal == ",":
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
        if s.count(".") > 1:
            return None, f"não deu para ler “{str(v)[:30]}” como valor"
        try:
            n = float(s)
        except ValueError:
            return None, f"não deu para ler “{str(v)[:30]}” como valor"
        if negativo:
            n = -n
    if centavos:
        n = n / 100
    if math.isnan(n) or math.isinf(n) or abs(n) > 10_000_000:
        return None, f"o valor {texto(v)} está fora do esperado"
    return round(n, 2), None


DDDS = {11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
        51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89,
        91, 92, 93, 94, 95, 96, 97, 98, 99}


def ler_telefone(v) -> tuple[str, str | None]:
    """A Brazilian number as 11 digits (DDD and the 9 of mobiles): +55, spaces, dashes and parentheses go; an old
    mobile without the 9 gets it. A number from abroad keeps its + and country code. Odd numbers are kept with a warning."""
    if vazio(v):
        return "", None
    bruto = texto(v)
    if isinstance(v, float) and v.is_integer():
        bruto = str(int(v))
    fora = bruto.strip().startswith("+") and not re.sub(r"\D", "", bruto).startswith("55")
    n = re.sub(r"\D", "", bruto)
    if fora:
        return ("+" + n, None) if 8 <= len(n) <= 15 else ("", f"o telefone {bruto} não parece um número")
    if len(n) in (12, 13) and n.startswith("55"):
        n = n[2:]
    if len(n) == 12 and n.startswith("0"):  # 0 + DDD + number, as dialled from a landline
        n = n[1:]
    if len(n) == 10 and int(n[:2]) in DDDS and n[2] in "6789":
        n = n[:2] + "9" + n[2:]
    if len(n) == 11 and int(n[:2]) in DDDS and n[2] == "9":
        return n, None
    if len(n) == 10 and int(n[:2]) in DDDS:
        return n, "o telefone é fixo: o WhatsApp não vai funcionar nele"
    if len(n) in (8, 9):
        return n, f"o telefone {bruto} está sem DDD"
    return (n, f"o telefone {bruto} não parece um número do Brasil") if 8 <= len(n) <= 15 else ("", f"o telefone {bruto} não parece um número")


def cpf_valido(cpf: str) -> bool:
    d = re.sub(r"\D", "", cpf or "")
    if len(d) != 11 or d == d[0] * 11:
        return False
    for n in (9, 10):
        s = sum(int(d[i]) * (n + 1 - i) for i in range(n))
        if (s * 10 % 11) % 10 != int(d[n]):
            return False
    return True


def ler_cpf(v) -> tuple[str, str | None]:
    """11 digits, checked. A spreadsheet that kept the CPF as a number lost its leading zeros: they come back."""
    if vazio(v):
        return "", None
    bruto = texto(v)
    n = re.sub(r"\D", "", bruto)
    if isinstance(v, (int, float)) and 9 <= len(n) <= 10:
        n = n.zfill(11)
    if len(n) != 11 or not cpf_valido(n):
        return "", f"o CPF {bruto} não confere"
    return n, None


def ler_email(v) -> tuple[str, str | None]:
    if vazio(v):
        return "", None
    s = texto(v).strip().lower().replace("mailto:", "")
    s = re.split(r"[;,\s]+", s)[0]
    if re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", s):
        return s, None
    return "", f"o e-mail {texto(v)[:60]} não parece válido"


SIM = {"sim", "s", "x", "ok", "pago", "paga", "pg", "quitado", "quitada", "recebido", "recebida", "true", "verdadeiro", "1", "yes", "y", "ativo", "ativa", "feito", "feita", "realizada", "realizado", "v"}
NAO = {"nao", "n", "nao pago", "em aberto", "aberto", "aberta", "pendente", "false", "falso", "0", "no", "a pagar", "a receber", "devendo", "-"}


def ler_sim_nao(v) -> bool | None:
    if vazio(v):
        return None
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return bool(v)
    s = norm(v)
    if s in SIM:
        return True
    if s in NAO:
        return False
    return None


# ------------------------------------------------------------------ what each column looks like
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", re.I)
_CPF_FMT = re.compile(r"^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$")
_FONE = re.compile(r"^\+?[\d\s().-]{8,20}$")
_DINHEIRO = re.compile(r"^-?\(?\s*(r\$\s*)?-?\s*\d{1,3}([.\s]?\d{3})*([.,]\d{1,2})?\s*\)?$", re.I)
_NOME_PALAVRA = re.compile(r"^[A-ZÀ-Ý][a-zà-ÿ'’-]+$|^(da|de|do|das|dos|e|di|du|van|von)$|^[A-ZÀ-Ý]{2,}$|^[A-ZÀ-Ý]\.$")


def parece_nome(s) -> bool:
    """A person's name: two to six words, letters only, each starting with a capital (or all caps)."""
    if not isinstance(s, str):
        return False
    partes = s.strip().split()
    if not 2 <= len(partes) <= 6 or any(ch.isdigit() for ch in s):
        return False
    return all(_NOME_PALAVRA.match(p) for p in partes) and sum(1 for p in partes if p[:1].isupper()) >= 2


def tipo_valor(v) -> str:
    if isinstance(v, bool):
        return "booleano"
    if isinstance(v, (int, float)):
        return "numero"
    s = str(v).strip()
    if _EMAIL.match(s):
        return "email"
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", s):
        return "data_hora"
    if norm(s) in SIM | NAO and len(s) <= 10:
        return "booleano"
    if re.fullmatch(r"\d{3}\.\d{3}\.\d{3}-\d{2}", s) or (_CPF_FMT.match(s) and ("." in s or "-" in s) and cpf_valido(s)):
        return "cpf"  # written the CPF way, even with a wrong digit
    if re.fullmatch(r"\d{11}", s) and cpf_valido(s) and not (int(s[:2]) in DDDS and s[2] == "9"):
        return "cpf"
    if re.fullmatch(r"\d{1,2}(:\d{2}|h\d{0,2})(:\d{2})?\s*(h|hs)?", s.lower()):
        return "hora"
    d, h, _ = ler_data(s)
    if d:
        return "data_hora" if h else "data"
    if _FONE.match(s) and 10 <= len(re.sub(r"\D", "", s)) <= 13 and ("(" in s or "-" in s or " " in s or s.startswith("+") or len(re.sub(r"\D", "", s)) == 11):
        return "telefone"
    if re.search(r"r\$", s, re.I) or (_DINHEIRO.match(s) and re.search(r"[.,]\d{2}\)?$", s)):
        return "dinheiro"
    if re.fullmatch(r"-?\d+([.,]\d+)?", s):
        return "numero"
    if len(s) > 80:
        return "texto_longo"
    if parece_nome(s):
        return "nome"
    return "texto"


def estatistica(t: dict) -> list[dict]:
    """Per column: the likely type, how many are empty, how many different values, and (for a short list of
    repeated values) the values themselves."""
    out = []
    n = len(t["linhas"])
    for j, nome in enumerate(t["colunas"]):
        vals = [r[j] for r in t["linhas"] if j < len(r) and not vazio(r[j])]
        amostra = vals[:400]
        tipos: dict[str, int] = {}
        for v in amostra:
            k = tipo_valor(v)
            tipos[k] = tipos.get(k, 0) + 1
        distintos = len({texto(v).lower() for v in vals})
        tipo = "vazio"
        if amostra:
            tipo, qtd = max(tipos.items(), key=lambda kv: kv[1])
            if qtd < 0.6 * len(amostra):
                tipo = "texto"
            if tipo == "numero" and all(isinstance(v, (int, float)) and not isinstance(v, bool) and 20000 < v < 80000 for v in amostra[:50]) and "data" in norm(nome):
                tipo = "data"
            medio = sum(len(texto(v)) for v in amostra) / len(amostra)
            if tipo in ("texto", "nome") and (medio > 60 or max(len(texto(v)) for v in amostra) > 160):
                tipo = "texto_longo"
            elif tipo in ("texto", "booleano") and len(vals) >= 4 and distintos <= max(3, min(15, len(vals) * 0.3)) and medio <= 30:
                tipo = "categoria" if tipo == "texto" or distintos > 2 else "booleano"
        d = {"coluna": nome, "tipo": tipo, "vazios": n - len(vals), "distintos": distintos}
        if tipo in ("categoria", "booleano"):
            cont: dict[str, int] = {}
            for v in vals:
                cont[texto(v)] = cont.get(texto(v), 0) + 1
            d["valores"] = [k for k, _ in sorted(cont.items(), key=lambda kv: -kv[1])][:20]
        out.append(d)
    return out
