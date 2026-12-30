"""The occupational sheets to print or keep as PDF (the browser's "Imprimir", "Salvar como PDF"): the ASO, the
audiometry report with its audiogram, the PCMSO, the PGR, the analytical report and the invoice. Each one is a
whole HTML page on the clinic's letterhead, served by the API to whoever may read it; no script in it (the
Content-Security-Policy of Navid's pages allows none inline)."""

from __future__ import annotations

import html
import math

from fastapi.responses import HTMLResponse

from . import db, normas

# Navid Medicina do Trabalho's palette, for paper: neutral greys, ink with a green-grey cast, deep petrol for the
# letterhead rule and the conclusion, the brand petrol (#0E6B80) only on the section titles. Everything reads in black
# and white: no meaning carried by colour alone, no tinted fill a laser printer turns into mud.
CSS = """
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:13px/1.5 "IBM Plex Sans","Helvetica Neue",Arial,system-ui,sans-serif;color:#15262A;margin:0;background:#E6EAE9}
td,th{font-variant-numeric:tabular-nums}
.folha{background:#fff;max-width:820px;margin:20px auto 32px;padding:40px 48px 36px;box-shadow:0 1px 2px rgba(14,42,48,.08),0 6px 24px rgba(14,42,48,.10);border-radius:4px}
.aviso{max-width:820px;margin:18px auto 0;font-size:12px;color:#55625F;text-align:center}
header.cab{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;border-bottom:2px solid #0E2A30;padding-bottom:10px;margin-bottom:22px}
header.cab .nome{font-size:18px;font-weight:700;color:#0E2A30;letter-spacing:-.005em;line-height:1.25;margin-bottom:2px}
header.cab .linha{font-size:11px;color:#55625F;line-height:1.5}
header.cab .doc{text-align:right;font-size:11px;color:#55625F;line-height:1.45;white-space:nowrap}
header.cab .doc b{display:block;font-size:13px;color:#15262A;font-weight:700}
h1{font-size:17px;font-weight:700;text-align:center;letter-spacing:.05em;margin:4px 0 3px;color:#0E2A30;line-height:1.3}
.sub{text-align:center;color:#55625F;font-size:12px;margin-bottom:18px}
h2{font-size:11.5px;font-weight:700;margin:20px 0 8px;color:#0E6B80;text-transform:uppercase;letter-spacing:.08em;border-bottom:1px solid #C9D2D0;padding-bottom:4px;break-after:avoid;page-break-after:avoid}
h3{font-size:12.5px;font-weight:700;margin:14px 0 4px;color:#15262A;break-after:avoid;page-break-after:avoid}
p{margin:0 0 8px}
table{width:100%;border-collapse:collapse;margin:4px 0 10px;border-top:1.5px solid #0E2A30;border-bottom:1px solid #9AA8A5}
th,td{border-bottom:1px solid #D3DAD8;padding:5px 8px;text-align:left;vertical-align:top}
th{font-weight:700;font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:#3E4B48;background:#F1F4F3;border-bottom:1px solid #9AA8A5}
tr{break-inside:avoid;page-break-inside:avoid}
td.n,th.n{text-align:right;white-space:nowrap}
table.larga{font-size:11px}table.larga th{font-size:9.5px;letter-spacing:.02em}table.larga th,table.larga td{padding:4px 5px}
.nw{white-space:nowrap}
.grade.tres{grid-template-columns:1.5fr 1fr 1fr}.linha-apt{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #D3DAD8;padding:3px 0}
table.form{table-layout:fixed}table.form td{padding:3px 8px}table.form tr.g td{font-weight:700;padding-top:7px;background:#F8FAF9;break-after:avoid;page-break-after:avoid}
table.form .o{white-space:nowrap}table.form .x,.opcoes .x{width:13px;height:13px;line-height:10px;font-size:11px;margin-right:4px}table.form .o span+span,.opcoes span+span{margin-left:12px}
.blocos{display:grid;grid-template-columns:1fr 1fr;gap:0 24px}.blocos h3{margin-top:8px}.blocos .todo{grid-column:1/-1}.escrever{height:34px;border-bottom:1px solid #9AA8A5}
.grade{display:grid;grid-template-columns:1fr 1fr;gap:6px 24px}
.campo b{display:block;font-size:9.5px;text-transform:uppercase;color:#55625F;letter-spacing:.06em;font-weight:600;margin-bottom:1px}
.conclusao{border:1.5px solid #0E2A30;border-radius:3px;padding:11px 16px;margin:10px 0 14px;font-size:15px;break-inside:avoid}
.x{display:inline-block;width:15px;height:15px;border:1.5px solid #15262A;border-radius:2px;margin:0 6px -3px 0;text-align:center;line-height:12px;font-weight:700;font-size:12px}
.assinaturas{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:52px;break-inside:avoid}
.assinaturas div{border-top:1px solid #15262A;padding-top:5px;text-align:center;font-size:11.5px;line-height:1.45}
.pequeno{font-size:11px;color:#55625F}
.ok{color:#1D6B43}.bad{color:#A8261B}
.chip{display:inline-block;border-radius:3px;padding:0 6px;font-size:10.5px;border:1px solid #9AA8A5;white-space:nowrap}
.audios{display:grid;grid-template-columns:1fr 1fr;gap:16px}.legenda{font-size:11px;color:#55625F}
.autentica{display:flex;gap:14px;align-items:center;margin-top:20px;border:1px solid #C9D2D0;border-radius:3px;padding:8px 14px;break-inside:avoid}
.codigo{letter-spacing:.1em;font-family:"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace}
footer{margin-top:24px;font-size:10px;color:#55625F;border-top:1px solid #C9D2D0;padding-top:6px;line-height:1.45}
@page{size:A4;margin:12mm 13mm 13mm}
@media print{body{background:#fff;font-size:11.5px;line-height:1.42}.folha{box-shadow:none;margin:0;max-width:none;padding:0;border-radius:0}.aviso{display:none}
header.cab{margin-bottom:14px;padding-bottom:8px}h1{font-size:15.5px}.sub{margin-bottom:10px}h2{font-size:10.5px;margin:13px 0 5px;padding-bottom:3px}
th,td{padding:3px 7px}.grade{gap:3px 24px}.conclusao{font-size:13.5px;padding:8px 14px;margin:6px 0 10px}
table.form td{padding:2px 7px}table.form tr.g td{padding-top:5px}.assinaturas{margin-top:32px}.autentica{margin-top:12px;padding:5px 12px}.autentica svg{width:60px;height:60px}footer{margin-top:10px}}
@media (max-width:640px){.folha{margin:0;padding:24px 18px;border-radius:0}.grade,.grade.tres{grid-template-columns:1fr}header.cab{flex-direction:column;align-items:flex-start}header.cab .doc{text-align:left}}
"""


def e(v) -> str:
    """Escaped for HTML (None becomes nothing)."""
    return html.escape("" if v is None else str(v))


def dmy(v) -> str:
    d = normas.data(v)
    return d.strftime("%d/%m/%Y") if d else ""


def reais(v) -> str:
    try:
        n = float(v or 0)
    except (TypeError, ValueError):
        n = 0.0
    return "R$ " + f"{n:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def clinica() -> dict:
    """The clinic on the letterhead: its name, the person in charge, the address and the contacts."""
    p = db.row("SELECT * FROM profile WHERE id = 1") or {}
    nfse = db.loads(p.get("nfse"), {}) if isinstance(p.get("nfse"), str) else {}
    fiscal = db.loads(p.get("fiscal"), {}) if isinstance(p.get("fiscal"), str) else {}
    cnpj = (nfse.get("cnpj") if isinstance(nfse, dict) else "") or (fiscal.get("cnpj") if isinstance(fiscal, dict) else "") or ""
    endereco = ", ".join(x for x in (p.get("end_logradouro"), p.get("end_bairro"), p.get("cidade"), p.get("end_uf")) if x)
    return {"nome": (p.get("nome_consultorio") or "").strip() or p.get("nome") or "Clínica", "responsavel": p.get("nome") or "",
            "registro": p.get("crp") or "", "telefone": normas.telefone_fmt(p.get("telefone")), "email": p.get("email") or "", "cidade": p.get("cidade") or "",
            "endereco": endereco, "cnpj": normas.cnpj_fmt(cnpj) if cnpj else ""}


def cabecalho(extra: str = "") -> str:
    c = clinica()
    # the address on its own line, the contacts and the CNPJ under it: no line broken in the middle of an e-mail
    linhas = [c["endereco"], " · ".join(x for x in (c["telefone"], c["email"], f'CNPJ {c["cnpj"]}' if c["cnpj"] else "") if x)]
    return (f'<header class="cab"><div><div class="nome">{e(c["nome"])}</div>'
            + "".join(f'<div class="linha">{e(l)}</div>' for l in linhas if l) + f'</div><div class="doc">{_doc(extra)}</div></header>')


def _doc(extra: str) -> str:
    """The sheet's number and date at the letterhead's right: the first line (the number) in bold."""
    if not extra:
        return ""
    primeira, _, resto = extra.partition("<br>")
    return f"<b>{primeira}</b>{resto}"


def pagina(titulo: str, corpo: str, aviso: str = "Para guardar em PDF, use Imprimir no navegador (Ctrl+P) e escolha Salvar como PDF.") -> HTMLResponse:
    doc = (f'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
           f'<title>{e(titulo)}</title><style>{CSS}</style></head><body>'
           + (f'<p class="aviso">{e(aviso)}</p>' if aviso else "") + f'<main class="folha">{corpo}</main></body></html>')
    return HTMLResponse(doc, headers={"Cache-Control": "no-store"})


def tabela(cab: list[str], linhas: list[list], numericas: tuple[int, ...] = ()) -> str:
    th = "".join(f'<th class="{"n" if i in numericas else ""}">{e(c)}</th>' for i, c in enumerate(cab))
    corpo = "".join("<tr>" + "".join(f'<td class="{"n" if i in numericas else ""}">{c if isinstance(c, Html) else e(c)}</td>'
                                     for i, c in enumerate(l)) + "</tr>" for l in linhas)
    if not linhas:
        corpo = f'<tr><td colspan="{len(cab)}" class="pequeno">Nada registrado.</td></tr>'
    larga = ' class="larga"' if len(cab) >= 7 else ""
    return f"<table{larga}><thead><tr>{th}</tr></thead><tbody>{corpo}</tbody></table>"


class Html(str):
    """A cell that is already HTML (a chip, a line break), not text to escape."""


def qr_svg(texto: str, rotulo: str = "QR code") -> str:
    """A QR code drawn as inline SVG (no script, no image file): the ASO's authenticity, the invoice's Pix."""
    import segno  # late: only the sheets that carry a code need it
    svg = segno.make(texto, error="m").svg_inline(scale=3, border=2, dark="#0E2A30", light="#ffffff")
    return f'<span role="img" aria-label="{e(rotulo)}" style="display:inline-block;line-height:0">{svg}</span>'


def campo(rotulo: str, valor) -> str:
    return f'<div class="campo"><b>{e(rotulo)}</b>{valor if isinstance(valor, Html) else e(valor) or "—"}</div>'


# ------------------------------------------------------------------ the audiogram
def audiograma_svg(orelha: dict, lado: str, w: int = 340, h: int = 260) -> str:
    """One ear's audiogram in SVG: frequencies across (250 to 8000 Hz), hearing level down (-10 to 120 dB), the band
    up to 25 dB shaded. Right ear in red circles (O), left in blue crosses (X); bone conduction with < and >."""
    freqs = normas.FREQ_AEREA
    esq, topo, dir_, base = 38, 22, 12, 22
    lw, lh = w - esq - dir_, h - topo - base
    x = lambda f: esq + lw * (math.log2(f / 250) / math.log2(8000 / 250))
    y = lambda db_: topo + lh * ((db_ + 10) / 130)
    cor = "#C62828" if lado == "od" else "#1E5BB8"  # the audiogram's own convention (right red, left blue), not the brand
    partes = [f'<svg viewBox="0 0 {w} {h}" width="100%" role="img" aria-label="Audiograma da orelha {"direita" if lado == "od" else "esquerda"}" '
              f'style="font:10px sans-serif">', f'<rect x="{esq}" y="{y(-10):.1f}" width="{lw}" height="{y(25) - y(-10):.1f}" fill="#E3F1E7"/>']
    for dbv in range(-10, 121, 10):
        partes.append(f'<line x1="{esq}" x2="{esq + lw}" y1="{y(dbv):.1f}" y2="{y(dbv):.1f}" stroke="#C9D2D0" stroke-width="{1.2 if dbv == 25 else .6}"/>')
        partes.append(f'<text x="{esq - 4}" y="{y(dbv) + 3:.1f}" text-anchor="end" fill="#55625F">{dbv}</text>')
    for f in freqs:
        partes.append(f'<line x1="{x(f):.1f}" x2="{x(f):.1f}" y1="{topo}" y2="{topo + lh}" stroke="#C9D2D0" stroke-width=".6"/>')
        partes.append(f'<text x="{x(f):.1f}" y="{topo - 7}" text-anchor="middle" fill="#55625F">{f // 1000 if f >= 1000 else f}{"k" if f >= 1000 else ""}</text>')
    pontos = []
    for f in freqs:
        v = (orelha.get("aerea") or {}).get(str(f), (orelha.get("aerea") or {}).get(f))
        try:
            pontos.append((x(f), y(float(v))))
        except (TypeError, ValueError):
            continue
    if len(pontos) > 1:
        partes.append(f'<polyline fill="none" stroke="{cor}" stroke-width="1.6" points="' + " ".join(f"{a:.1f},{b:.1f}" for a, b in pontos) + '"/>')
    for a, b in pontos:
        if lado == "od":
            partes.append(f'<circle cx="{a:.1f}" cy="{b:.1f}" r="4.5" fill="#fff" stroke="{cor}" stroke-width="1.6"/>')
        else:
            partes.append(f'<path d="M{a - 4:.1f},{b - 4:.1f}L{a + 4:.1f},{b + 4:.1f}M{a + 4:.1f},{b - 4:.1f}L{a - 4:.1f},{b + 4:.1f}" stroke="{cor}" stroke-width="1.8"/>')
    for f in normas.FREQ_OSSEA:
        v = (orelha.get("ossea") or {}).get(str(f), (orelha.get("ossea") or {}).get(f))
        try:
            a, b = x(f), y(float(v))
        except (TypeError, ValueError):
            continue
        simbolo = "&lt;" if lado == "od" else "&gt;"
        partes.append(f'<text x="{a + (-9 if lado == "od" else 9):.1f}" y="{b + 4:.1f}" text-anchor="middle" fill="{cor}" style="font:bold 13px sans-serif">{simbolo}</text>')
    partes.append(f'<text x="{esq}" y="{h - 4}" fill="#55625F">Hz · dB(NA)</text></svg>')
    return "".join(partes)
