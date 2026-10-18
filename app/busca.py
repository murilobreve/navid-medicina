"""The consultório on Google: the page's title and description, the structured data Google reads for Maps and the
search results (schema.org), the canonical address, robots.txt and sitemap.xml. Nothing here is personal beyond what
the psychologist chose to make public on the page."""

import html
import json
import re

from fastapi import APIRouter, Request
from fastapi.responses import Response

from . import abordagens, auth, central, db, logic

router = APIRouter()
api = APIRouter(prefix="/api")

# what a search engine may index: Navid's own front page and each consultório's page. The rest is the app
PUBLICAS = re.compile(r"(|sobre|c/[a-z0-9-]+/?)")


def _base(request: Request) -> str:
    host = request.headers.get("host") or request.url.netloc
    return f"{'https' if auth._https(request) else request.url.scheme}://{host}"


def url_do_consultorio(slug: str, request: Request) -> str:
    """The address Google should keep: a domain of its own, else its subdomain, else /c/slug here."""
    hosts = central.dominios_de(slug)
    if hosts:
        return f"https://{hosts[0]}/"
    if auth.dominio():
        return f"https://{slug}.{auth.dominio()}/"
    return f"{_base(request)}/c/{slug}"


def _onde(m: dict) -> str:
    e = m.get("endereco")
    if e and e.get("bairro") and e.get("cidade"):
        return f"{e['bairro']}, {e['cidade']}"
    return (e or {}).get("cidade") or m.get("cidade") or ""


def titulo_sugerido(m: dict) -> str:
    """"Psicóloga TCC em Vila Mariana, São Paulo | Espaço Lívia Prado": what people type on Google, then the name."""
    quem = m.get("titulo_prof") or "Psicologia"
    if len(m.get("abordagens") or []) == 1:
        quem += f" {m['abordagens'][0]}"
    onde = _onde(m)
    t = f"{quem} em {onde}" if onde else f"{quem} online"
    nome = m.get("nome_consultorio") or m.get("nome") or ""
    return (f"{t} | {nome}" if nome and len(t) + len(nome) + 3 <= 70 else t)[:70]


def descricao_sugerida(m: dict) -> str:
    partes = [m.get("frase") or "", re.sub(r"\s+", " ", m.get("apresentacao") or "").strip()]
    texto = " ".join(p.strip().rstrip(".") + "." for p in partes if p.strip())
    if not texto:
        texto = f"{m.get('titulo_prof') or 'Psicologia'}, {m.get('nome') or ''}. Atendimento online" + (" e presencial." if m.get("endereco") else ".")
    if m.get("crp") and len(texto) < 140:
        texto += f" CRP {m['crp']}."
    if len(texto) > 160:
        corte = texto[:157]
        texto = (corte.rsplit(" ", 1)[0] if " " in corte else corte).rstrip(" ,;:") + "..."
    return texto


def textos(m: dict) -> tuple[str, str]:
    p = db.row("SELECT seo_titulo, seo_descricao FROM profile WHERE id = 1") or {}
    return (p.get("seo_titulo") or "").strip() or titulo_sugerido(m), (p.get("seo_descricao") or "").strip() or descricao_sugerida(m)


def _imagem(m: dict, slug: str, base: str) -> str:
    if m.get("capa"):
        return base + m["capa"]
    return f"{base}/api/c/{slug}/foto" if m.get("foto", "").startswith("data:image") else ""


def dados_estruturados(m: dict, slug: str, url: str, base: str, descricao: str) -> dict:
    """schema.org for Google: who sees people, where, and how to reach them (only what the page itself shows)."""
    d: dict = {"@context": "https://schema.org", "@type": "ProfessionalService", "name": m.get("nome_consultorio") or m.get("nome"),
               "url": url, "description": descricao, "areaServed": m.get("cidade") or "Brasil",
               "knowsAbout": ["Psicoterapia"] + [abordagens.ABORDAGENS[k]["nome"] for k in logic.abordagens_do_consultorio()]}
    img = _imagem(m, slug, base)
    if img:
        d["image"] = img
    if m.get("foto", "").startswith("data:image") and m.get("foto_tipo") == "logo":
        d["logo"] = f"{base}/api/c/{slug}/foto"
    if m.get("whatsapp"):
        n = m["whatsapp"]
        d["telephone"] = "+" + (n if len(n) > 11 else "55" + n)
    e = m.get("endereco")
    if e:
        d["address"] = {"@type": "PostalAddress", "streetAddress": e["logradouro"], "addressLocality": e["cidade"],
                        "addressRegion": e["uf"], "postalCode": e["cep"], "addressCountry": "BR"}
        if e.get("bairro"):
            d["address"]["streetAddress"] += f", {e['bairro']}"
    if m.get("instagram"):
        d["sameAs"] = [f"https://www.instagram.com/{m['instagram']}"]
    if m.get("nome"):
        pessoa: dict = {"@type": "Person", "name": m["nome"], "jobTitle": m.get("titulo_prof") or "Psicólogo"}
        if m.get("crp"):
            pessoa["identifier"] = {"@type": "PropertyValue", "propertyID": "CRP", "value": m["crp"]}
        d["founder"] = pessoa
    return d


def cabecalho(pagina: str, slug: str, request: Request) -> str | None:
    """The page's HTML (index.html) with the consultório's title, description, link preview and structured data."""
    arq = central.caminho(slug)
    if not arq:
        return None
    with db.usar(arq):
        m = auth.marca()
        titulo, desc = textos(m)
        base = _base(request)
        url = url_do_consultorio(m["slug"] or slug, request)
        ld = dados_estruturados(m, slug, url, base, desc)
    esc = lambda s: html.escape(s or "", quote=True)
    img = _imagem(m, slug, base)
    meta = [f'<link rel="canonical" href="{esc(url)}" />',
            f'<meta property="og:title" content="{esc(m["nome_consultorio"])}" />', f'<meta property="og:description" content="{esc(desc)}" />',
            '<meta property="og:type" content="website" />', '<meta property="og:locale" content="pt_BR" />',
            f'<meta property="og:url" content="{esc(url)}" />', f'<meta property="og:site_name" content="{esc(m["nome_consultorio"])}" />',
            f'<meta name="twitter:card" content="{"summary_large_image" if m.get("capa") else "summary"}" />']
    if img:
        meta.append(f'<meta property="og:image" content="{esc(img)}" />')
    # no "<" at all inside the script: a text with "</script>" (or "<!--") can never end or bend it
    meta.append('<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False).replace("<", "\\u003c") + "</script>")
    pagina = re.sub(r"<title>.*?</title>", f"<title>{esc(titulo)}</title>", pagina, count=1)
    pagina = re.sub(r'<meta name="description" content="[^"]*" />', f'<meta name="description" content="{esc(desc)}" />', pagina, count=1)
    return pagina.replace("</head>", "    " + "\n    ".join(meta) + "\n  </head>", 1)


# ------------------------------------------------------------------ for search engines
@router.get("/robots.txt", include_in_schema=False)
def robots(request: Request):
    linhas = ["User-agent: *", "Allow: /", "Allow: /api/c/", "Disallow: /api/", "Disallow: /paciente", "Disallow: /entrar", "Disallow: /criar",
              "Disallow: /admin", "Disallow: /c/*/convite/", f"Sitemap: {_base(request)}/sitemap.xml"]
    return Response("\n".join(linhas) + "\n", media_type="text/plain")


@router.get("/sitemap.xml", include_in_schema=False)
def sitemap(request: Request):
    """At a consultório's own address, its page; at Navid's, Navid's front page and every consultório's page."""
    base = _base(request)
    proprio = auth.slug_do_endereco(request)
    urls = [base + "/"] if proprio else [base + "/"] + [f"{base}/c/{slug}" for slug, arq in central.todos() if arq.exists()]
    corpo = "".join(f"<url><loc>{html.escape(u)}</loc></url>" for u in urls)
    return Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    f"{corpo}</urlset>\n", media_type="application/xml")


# ------------------------------------------------------------------ the psychologist's screen: how the page shows on Google
@api.get("/busca")
def ver_busca(request: Request):
    m = auth.marca()
    titulo, desc = textos(m)
    url = url_do_consultorio(m["slug"], request)
    return {"titulo": titulo, "descricao": desc, "titulo_sugerido": titulo_sugerido(m), "descricao_sugerida": descricao_sugerida(m),
            "url": url, "sitemap": f"{_base(request)}/sitemap.xml"}
