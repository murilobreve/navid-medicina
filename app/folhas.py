"""The occupational sheets to print or keep as PDF (the browser's "Imprimir", "Salvar como PDF"): the ASO, the
audiometry report with its audiogram, the PCMSO, the PGR, the analytical report and the invoice. Each one is a
whole HTML page on the clinic's letterhead, served by the API to whoever may read it; no script in it (the
Content-Security-Policy of Navid's pages allows none inline)."""

from __future__ import annotations

import html
import math

from fastapi.responses import HTMLResponse

from . import db, normas

CSS = """
*{box-sizing:border-box}body{font:13px/1.45 "IBM Plex Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:#141A26;margin:0;background:#EEF1F6}
.folha{background:#fff;max-width:820px;margin:24px auto;padding:36px 44px;box-shadow:0 2px 14px rgba(20,26,38,.12);border-radius:6px}
.aviso{max-width:820px;margin:16px auto 0;font-size:12px;color:#4B5568;text-align:center}
header.cab{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #1E3A66;padding-bottom:12px;margin-bottom:18px}
header.cab .nome{font-size:17px;font-weight:700;color:#1E3A66}header.cab .linha{font-size:11.5px;color:#4B5568}
h1{font-size:18px;text-align:center;letter-spacing:.04em;margin:6px 0 2px;color:#1E3A66}
.sub{text-align:center;color:#4B5568;font-size:12px;margin-bottom:16px}
h2{font-size:13.5px;margin:18px 0 6px;color:#1E3A66;text-transform:uppercase;letter-spacing:.05em;border-bottom:1px solid #D5DBE5;padding-bottom:3px}
table{width:100%;border-collapse:collapse;margin:4px 0 8px}th,td{border:1px solid #D5DBE5;padding:5px 7px;text-align:left;vertical-align:top}
th{background:#F3F5F9;font-weight:600;font-size:12px}td.n,th.n{text-align:right;white-space:nowrap}
.grade{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px}.campo b{display:block;font-size:10.5px;text-transform:uppercase;color:#6A7488;letter-spacing:.04em}
.conclusao{border:2px solid #1E3A66;border-radius:6px;padding:10px 14px;margin:14px 0;font-size:15px}
.x{display:inline-block;width:16px;height:16px;border:1.5px solid #1E3A66;margin:0 6px -3px 0;text-align:center;line-height:13px;font-weight:700}
.assinaturas{display:grid;grid-template-columns:1fr 1fr;gap:36px;margin-top:46px}.assinaturas div{border-top:1px solid #141A26;padding-top:4px;text-align:center;font-size:12px}
.pequeno{font-size:11px;color:#4B5568}.ok{color:#1F7A4A}.bad{color:#B42318}.chip{display:inline-block;border-radius:10px;padding:0 8px;font-size:11px;border:1px solid #D5DBE5}
.audios{display:grid;grid-template-columns:1fr 1fr;gap:14px}.legenda{font-size:11px;color:#4B5568}
footer{margin-top:22px;font-size:10.5px;color:#6A7488;border-top:1px solid #D5DBE5;padding-top:6px}
@media print{body{background:#fff}.folha{box-shadow:none;margin:0;max-width:none;padding:0}.aviso{display:none}@page{margin:16mm 14mm}}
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
    linha = " · ".join(x for x in (c["endereco"], c["telefone"], c["email"]) if x)
    return (f'<header class="cab"><div><div class="nome">{e(c["nome"])}</div><div class="linha">{e(linha)}</div>'
            + (f'<div class="linha">CNPJ {e(c["cnpj"])}</div>' if c["cnpj"] else "") + f'</div><div class="linha" style="text-align:right">{extra}</div></header>')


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
    return f"<table><thead><tr>{th}</tr></thead><tbody>{corpo}</tbody></table>"


class Html(str):
    """A cell that is already HTML (a chip, a line break), not text to escape."""


def qr_svg(texto: str, rotulo: str = "QR code") -> str:
    """A QR code drawn as inline SVG (no script, no image file): the ASO's authenticity, the invoice's Pix."""
    import segno  # late: only the sheets that carry a code need it
    svg = segno.make(texto, error="m").svg_inline(scale=3, border=2, dark="#141A26", light="#ffffff")
    return f'<span role="img" aria-label="{e(rotulo)}" style="display:inline-block;line-height:0">{svg}</span>'


def campo(rotulo: str, valor) -> str:
    return f'<div class="campo"><b>{e(rotulo)}</b>{e(valor) or "—"}</div>'


# ------------------------------------------------------------------ the audiogram
def audiograma_svg(orelha: dict, lado: str, w: int = 340, h: int = 260) -> str:
    """One ear's audiogram in SVG: frequencies across (250 to 8000 Hz), hearing level down (-10 to 120 dB), the band
    up to 25 dB shaded. Right ear in red circles (O), left in blue crosses (X); bone conduction with < and >."""
    freqs = normas.FREQ_AEREA
    esq, topo, dir_, base = 38, 22, 12, 22
    lw, lh = w - esq - dir_, h - topo - base
    x = lambda f: esq + lw * (math.log2(f / 250) / math.log2(8000 / 250))
    y = lambda db_: topo + lh * ((db_ + 10) / 130)
    cor = "#C62828" if lado == "od" else "#1E5BB8"
    partes = [f'<svg viewBox="0 0 {w} {h}" width="100%" role="img" aria-label="Audiograma da orelha {"direita" if lado == "od" else "esquerda"}" '
              f'style="font:10px sans-serif">', f'<rect x="{esq}" y="{y(-10):.1f}" width="{lw}" height="{y(25) - y(-10):.1f}" fill="#E8F3EC"/>']
    for dbv in range(-10, 121, 10):
        partes.append(f'<line x1="{esq}" x2="{esq + lw}" y1="{y(dbv):.1f}" y2="{y(dbv):.1f}" stroke="#D5DBE5" stroke-width="{1.2 if dbv == 25 else .6}"/>')
        partes.append(f'<text x="{esq - 4}" y="{y(dbv) + 3:.1f}" text-anchor="end" fill="#6A7488">{dbv}</text>')
    for f in freqs:
        partes.append(f'<line x1="{x(f):.1f}" x2="{x(f):.1f}" y1="{topo}" y2="{topo + lh}" stroke="#D5DBE5" stroke-width=".6"/>')
        partes.append(f'<text x="{x(f):.1f}" y="{topo - 7}" text-anchor="middle" fill="#6A7488">{f // 1000 if f >= 1000 else f}{"k" if f >= 1000 else ""}</text>')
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
    partes.append(f'<text x="{esq}" y="{h - 4}" fill="#6A7488">Hz · dB(NA)</text></svg>')
    return "".join(partes)
