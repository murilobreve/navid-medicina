"""The consultório on Google: the page's title and description, the structured data Google reads for Maps and the
search results (schema.org), the canonical address, robots.txt and sitemap.xml. Nothing here is personal beyond what
the psychologist chose to make public on the page."""

import html
import json
import re
from datetime import datetime

from fastapi import APIRouter, Request
from fastapi.responses import Response

from . import abordagens, auth, central, db, logic

router = APIRouter()
api = APIRouter(prefix="/api")

# what a search engine may index: Navid's own front page, each consultório's page and its articles. The rest is the app
PUBLICAS = re.compile(r"(|sobre|c/[a-z0-9-]+/?|(c/[a-z0-9-]+/)?artigos(/[a-z0-9-]+)?/?)")
# the consultório's own pages, at /c/slug/... or at the root of its own address: the page, the articles, one article
ROTA = re.compile(r"(?:c/(?P<slug>[a-z0-9-]+)/?)?(?P<lista>artigos/?(?P<artigo>[a-z0-9-]+)?/?)?")


def _base(request: Request) -> str:
    host = request.headers.get("host") or request.url.netloc
    return f"{'https' if auth._https(request) else request.url.scheme}://{host}"


def url_do_consultorio(slug: str, request: Request, caminho: str = "") -> str:
    """The address Google should keep: a domain of its own, else its subdomain, else /c/slug here. `caminho`: a page
    inside it ("artigos/ansiedade-a-noite")."""
    hosts = central.dominios_de(slug)
    if hosts:
        return f"https://{hosts[0]}/{caminho}"
    if auth.dominio():
        return f"https://{slug}.{auth.dominio()}/{caminho}"
    return f"{_base(request)}/c/{slug}" + (f"/{caminho}" if caminho else "")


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
        modo = {"presencial": "presencial", "ambos": "online e presencial"}.get(m.get("modalidade") or "", "online")  # meusite.modalidade
        texto = f"{m.get('titulo_prof') or 'Psicologia'}, {m.get('nome') or ''}. Atendimento {modo}."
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
    """The link's preview: the cover, the clinic's picture (a photo or a logo), or else the psychologist's own photo."""
    if m.get("capa"):
        return base + m["capa"]
    if m.get("foto", "").startswith("data:image"):
        return f"{base}/api/c/{slug}/foto"
    return f"{base}/api/c/{slug}/foto-psi" if m.get("foto_psi", "").startswith("data:image") else ""


def dados_estruturados(m: dict, slug: str, url: str, base: str, descricao: str) -> dict:
    """schema.org for Google: who sees people, where, and how to reach them (only what the page itself shows)."""
    temas = (m.get("site") or {}).get("temas") or []  # the themes of the published site (meusite.py)
    d: dict = {"@context": "https://schema.org", "@type": "ProfessionalService", "name": m.get("nome_consultorio") or m.get("nome"),
               "url": url, "description": descricao, "areaServed": m.get("cidade") or "Brasil",
               "knowsAbout": ["Psicoterapia"] + [abordagens.ABORDAGENS[k]["nome"] for k in logic.abordagens_do_consultorio()] + temas}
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
        d["address"] = {"@type": "PostalAddress", "streetAddress": ", ".join(x for x in (e["logradouro"], e.get("bairro")) if x),
                        "addressLocality": e["cidade"], "addressRegion": e["uf"], "postalCode": e["cep"], "addressCountry": "BR"}
    if m.get("instagram"):
        d["sameAs"] = [f"https://www.instagram.com/{m['instagram']}"]
    if m.get("nome"):
        pessoa: dict = {"@type": "Person", "name": m["nome"], "jobTitle": m.get("titulo_prof") or "Psicologia"}
        if m.get("crp"):
            pessoa["identifier"] = {"@type": "PropertyValue", "propertyID": "CRP", "value": m["crp"]}
        d["founder"] = pessoa
    return d


def _data(s: str | None) -> str | None:
    """"2026-10-25T00:31", kept in the consultório's own time, with its offset: "2026-10-25T00:31:00-03:00"."""
    try:
        return datetime.fromisoformat(s).replace(tzinfo=db.TZ).isoformat() if s else s
    except ValueError:
        return s


def _artigo_ld(a: dict, m: dict, url: str, url_site: str, img: str) -> dict:
    """schema.org for one article: who wrote it (with the CRP) and whose site it is."""
    autor: dict = {"@type": "Person", "name": m.get("nome") or m.get("nome_consultorio"), "jobTitle": m.get("titulo_prof") or "Psicologia", "url": url_site}
    if m.get("crp"):
        autor["identifier"] = {"@type": "PropertyValue", "propertyID": "CRP", "value": m["crp"]}
    d = {"@context": "https://schema.org", "@type": "BlogPosting", "headline": a["titulo"][:110], "description": a["resumo"], "inLanguage": "pt-BR",
         "datePublished": _data(a["publicado_em"]), "dateModified": _data(a["atualizado_em"] or a["publicado_em"]), "mainEntityOfPage": url, "url": url,
         "author": autor, "publisher": {"@type": "Organization", "name": m.get("nome_consultorio"), "url": url_site}}
    if img:
        d["image"] = img
    return d


def _noscript(a: dict) -> str:
    """The article's words for whoever reads the page without running its script (some search engines)."""
    partes = [f"<h1>{html.escape(a['titulo'])}</h1>"]
    for bloco in re.split(r"\n{2,}", a["corpo"]):
        bloco = html.escape(bloco.replace("**", "")).replace("\n", "<br>")
        partes.append(f"<h2>{bloco[3:]}</h2>" if bloco.startswith("## ") else f"<p>{bloco}</p>")
    return "<noscript><article>" + "".join(partes) + "</article></noscript>"


def _noscript_site(m: dict) -> str:
    """The site's words for whoever reads the page without running its script: the name, the signature and the
    sections' texts, as published."""
    esc = html.escape
    quem = (m.get("titulo_prof") or "Psicologia") + (f" {m['nome']}" if m.get("nome") and m["nome"] != m["nome_consultorio"] else "")
    partes = [f"<h1>{esc(m['nome_consultorio'])}</h1>", f"<p>{esc(quem)}{esc(', CRP ' + m['crp']) if m.get('crp') else ''}</p>"]
    for s in (m.get("site") or {}).get("secoes") or []:
        if s["tipo"] == "capa":
            if s.get("frase") or m.get("frase"):
                partes.insert(1, f"<p>{esc(s.get('frase') or m.get('frase'))}</p>")
            continue
        itens = [". ".join(x for x in (i.get("titulo") or i.get("pergunta"), i.get("texto") or i.get("resposta")) if x)
                 for i in (s.get("itens") or []) + (s.get("passos") or [])]
        linhas = [t for t in (s.get("texto"), s.get("intro"), *itens) if t]
        if linhas:
            partes.append(f"<h2>{esc(s.get('titulo') or '')}</h2>" + "".join(f"<p>{esc(t)}</p>" for t in linhas))
    return "<noscript><main>" + "".join(partes) + "</main></noscript>"


def _heroi(m: dict) -> str:
    """The cover photo the page opens with, when it has one: fetched with the page, not after its script."""
    v = ((m.get("site") or {}).get("visual") or {}).get("capa") or ""
    if not m.get("capa") or v == "texto" or (v == "lado" and m.get("foto_psi")):
        return ""
    return m["capa"] if v in ("fundo", "lado") or (m.get("estilo") or {}).get("capa") == "foto" else ""


def _sem_tag(d) -> str:
    # no "<" at all inside a script: a text with "</script>" (or "<!--") can never end or bend it
    return json.dumps(d, ensure_ascii=False).replace("<", "\\u003c")


def cabecalho(pagina: str, slug: str, request: Request, lista: bool = False, artigo: str | None = None,
              modulos: tuple[str, ...] = ()) -> tuple[str, int] | None:
    """The page's HTML (index.html) with the consultório's title, description, link preview and structured data, and
    the answer's status: 404 for an article that does not exist or is off the air (out of search engines too).
    `lista`: its articles; `artigo`: one of them. `modulos`: the script of the site's pages, fetched with the page.
    The page's own data goes along (what /api/c/slug answers, the title and description of its front page, and the
    articles or the article it shows), so it draws without asking for it again and keeps the title chosen in
    Divulgação, No Google."""
    from . import artigos, meusite, personalizar  # they import this module
    arq = central.caminho(slug)
    if not arq:
        return None
    with db.usar(arq):
        m = auth.marca()
        m["site"] = meusite.publico()
        titulo, desc = textos(m)
        seo = {"titulo": titulo, "descricao": desc}
        base = _base(request)
        url_site = url_do_consultorio(m["slug"] or slug, request)
        url, ld, tipo, corpo, status = url_site, dados_estruturados(m, slug, url_site, base, desc), "website", "", 200
        img = _imagem(m, slug, base)
        a = db.row("SELECT * FROM artigos WHERE slug = ? AND status = 'publicado'", artigo) if artigo else None
        if a:
            url, tipo = url_do_consultorio(m["slug"] or slug, request, f"artigos/{a['slug']}"), "article"
            titulo = f"{a['titulo']} | {m['nome_consultorio']}" if len(a["titulo"]) + len(m["nome_consultorio"]) <= 67 else a["titulo"]
            desc = a["resumo"] or resumo_do_corpo(a["corpo"])
            if artigos.capa_publica(a):
                img = base + personalizar._url_publica(artigos.capa_publica(a))
            ld, corpo = _artigo_ld(a, m, url, url_site, img), _noscript(a)
        elif lista or artigo:
            url = url_do_consultorio(m["slug"] or slug, request, "artigos")
            titulo, desc = f"Artigos | {m['nome_consultorio']}", f"Textos de {m.get('nome') or m['nome_consultorio']} sobre saúde mental, terapia e o dia a dia."
            ld = None
            if artigo:  # gone, or taken off the air: the page says so, and search engines drop the address
                titulo, status = f"Artigo não encontrado | {m['nome_consultorio']}", 404
        elif m["site"]:
            corpo = _noscript_site(m)
        heroi = "" if lista or artigo else _heroi(m)
    dados = {"slug": m["slug"] or slug, **seo, "marca": auth.consultorio_publico(slug, request)}
    if a:
        dados["artigo"] = artigos.artigo_publico(slug, a["slug"], request)
    elif lista and not artigo:
        dados["lista"] = artigos.artigos_publicos(slug)["artigos"]
    esc = lambda s: html.escape(s or "", quote=True)
    nome_og = a["titulo"] if a else m["nome_consultorio"]
    meta = ['<meta name="robots" content="noindex" />'] if status == 404 else [f'<link rel="canonical" href="{esc(url)}" />']
    meta += [f'<meta property="og:title" content="{esc(nome_og)}" />', f'<meta property="og:description" content="{esc(desc)}" />',
             f'<meta property="og:type" content="{tipo}" />', '<meta property="og:locale" content="pt_BR" />',
             f'<meta property="og:url" content="{esc(url)}" />', f'<meta property="og:site_name" content="{esc(m["nome_consultorio"])}" />',
             f'<meta name="twitter:card" content="{"summary_large_image" if (a and img) or m.get("capa") else "summary"}" />']
    if img:
        meta.append(f'<meta property="og:image" content="{esc(img)}" />')
    if ld:
        meta.append('<script type="application/ld+json">' + _sem_tag(ld) + "</script>")
    # what the page asks for first, asked along with it: who is here, the site's script and the cover photo
    meta.append('<link rel="preload" href="/api/auth/estado" as="fetch" crossorigin="anonymous" />')
    if m["site"] or lista or artigo:
        meta += [f'<link rel="modulepreload" href="{esc(x)}" />' for x in modulos]
    if heroi:
        meta.append(f'<link rel="preload" href="{esc(heroi)}" as="image" />')
    pagina = re.sub(r"<title>.*?</title>", f"<title>{esc(titulo)}</title>", pagina, count=1)
    pagina = re.sub(r'<meta name="description" content="[^"]*" />', f'<meta name="description" content="{esc(desc)}" />', pagina, count=1)
    pagina = pagina.replace("</head>", "    " + "\n    ".join(meta) + "\n  </head>", 1)
    corpo += f'<script type="application/json" id="navid-pagina">{_sem_tag(dados)}</script>'
    return pagina.replace("</body>", corpo + "</body>", 1), status


def resumo_do_corpo(corpo: str) -> str:
    """An article without a summary: its first words, up to 160 characters."""
    t = re.sub(r"\s+", " ", re.sub(r"(?m)^(## |- |\d{1,2}\. )", "", corpo.replace("**", ""))).strip()
    return t if len(t) <= 160 else t[:157].rsplit(" ", 1)[0].rstrip(" ,;:") + "..."


# ------------------------------------------------------------------ for search engines
@router.get("/robots.txt", include_in_schema=False)
def robots(request: Request):
    linhas = ["User-agent: *", "Allow: /", "Allow: /api/c/", "Disallow: /api/", "Disallow: /paciente", "Disallow: /entrar", "Disallow: /criar",
              "Disallow: /admin", "Disallow: /c/*/convite/", f"Sitemap: {_base(request)}/sitemap.xml"]
    return Response("\n".join(linhas) + "\n", media_type="text/plain")


def _artigos_de(arq) -> list[tuple[str, str]]:
    """(slug, last change) of a consultório's published articles."""
    with db.usar(arq):
        return [(r["slug"], (r["atualizado_em"] or r["publicado_em"] or "")[:10])
                for r in db.rows("SELECT slug, atualizado_em, publicado_em FROM artigos WHERE status = 'publicado' ORDER BY publicado_em DESC")]


@router.get("/sitemap.xml", include_in_schema=False)
def sitemap(request: Request):
    """At a consultório's own address, its page and its articles; at Navid's, Navid's front page and every
    consultório's page and articles."""
    base = _base(request)
    proprio = auth.slug_do_endereco(request)
    urls: list[tuple[str, str]] = [(base + "/", "")]
    for slug, arq in central.todos():
        if not arq.exists() or (proprio and slug != proprio):
            continue
        raiz = base if proprio else f"{base}/c/{slug}"
        if not proprio:
            urls.append((raiz, ""))
        artigos = _artigos_de(arq)
        if artigos:
            urls.append((f"{raiz}/artigos", artigos[0][1]))
            urls += [(f"{raiz}/artigos/{a}", quando) for a, quando in artigos]
    corpo = "".join(f"<url><loc>{html.escape(u)}</loc>" + (f"<lastmod>{q}</lastmod>" if q else "") + "</url>" for u, q in urls)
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
