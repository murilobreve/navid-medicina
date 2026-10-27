"""The admin area: Navid's own team. Logins, AI spending, accounts, plans and payments, the domain requests and who is
an admin. Never anything clinical: of a consultório it shows counts, not patients.

Also the psychologist's side of a domain of their own (Configurações, Endereço): see whether a name is free and ask
the team to buy it or to point one they already have. The request shows up here, in the admin area."""

import json
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.request
import csv
import io
from datetime import date, timedelta
from pathlib import Path

from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import Response

from . import auth, backup, central, db, envio
from . import ia as claude  # admin.py has its own ia() route

router = APIRouter(prefix="/api")


def _antes(dias: float) -> str:
    return db.iso(db.now() - timedelta(days=dias))


def _eu() -> str:
    return auth.admin_eu() or ""


def _dia(s: str | None) -> str:
    return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if s else ""


def _q1(sql: str, *args):
    r = central._q(sql, *args)
    return r[0][0] if r else None


def _slug(slug: str) -> str:
    s = central.canonico(slug)
    if not s:
        raise HTTPException(404, "Clínica não encontrada.")
    return s


def _emails_psi() -> dict[str, str]:
    return {r[0]: r[1] for r in central._q("SELECT slug, email FROM contas WHERE papel = 'psi'")}


def _no_arquivo(caminho: Path | None, fn, padrao):
    """Count something inside one consultório's file without creating it when it is missing."""
    if not caminho or not caminho.exists():
        return padrao
    with db.usar(caminho):
        return fn()


def _nomes() -> "dict[str, dict]":
    """The consultório's and the psychologist's names, read once per request (opening each file costs a little)."""
    memo: dict[str, dict] = {}

    def nome(slug: str) -> dict:
        if slug not in memo:
            p = _no_arquivo(central.caminho(slug), lambda: db.row("SELECT nome, nome_consultorio FROM profile WHERE id = 1"), None) or {}
            memo[slug] = {"consultorio": (p.get("nome_consultorio") or "").strip() or p.get("nome") or slug, "psicologo": p.get("nome") or ""}
        return memo[slug]
    return nome


# ------------------------------------------------------------------ who is here
@router.get("/admin/eu")
def admin_eu():
    email = auth.admin_eu() or ""
    a = central.admin(email) or {}
    return {"email": email, "embutido": bool(a.get("embutido")), "senha_propria": bool(a.get("senha"))}


# ------------------------------------------------------------------ the overview
# what the server has turned on: only on or off, never the value
SERVICOS = [
    ("ia", "IA (Claude)", ["ANTHROPIC_API_KEY"], "ANTHROPIC_WORKSPACE_ID"),
    ("email", "E-mail", ["NAVID_SMTP_HOST"], None),
    ("sms", "SMS", ["NAVID_TWILIO_SID"], None),
    ("google", "Google", ["NAVID_GOOGLE_CLIENT_ID"], None),
    ("pix", "Pix do Navid", ["NAVID_PIX_CHAVE"], None),
    ("whatsapp", "WhatsApp automático", ["NAVID_WHATSAPP_TOKEN", "NAVID_WHATSAPP_NUMERO_ID"], "NAVID_WHATSAPP_SEGREDO"),
    ("push", "Avisos no celular", ["NAVID_VAPID_PRIVADA", "NAVID_VAPID_CONTATO"], None),  # push.py; `python -m app.push chaves`
    ("nfse", "NFS-e (Focus NFe)", ["NAVID_FOCUS_TOKEN"], "NAVID_FOCUS_WEBHOOK_SEGREDO"),
    # production: what keeps patients' data safe (README, "No ar")
    ("chave", "Chave mestra fora do disco", ["NAVID_CHAVE_MESTRA"], None),
    ("backup", "Cópia fora do Fly", ["NAVID_BACKUP_URL", "NAVID_BACKUP_CHAVE_ID", "NAVID_BACKUP_SEGREDO"], None),
    ("cadastro", "Código de cadastro", ["NAVID_CODIGO_CADASTRO"], None),
    ("senha_admin", "Senha do admin em segredo", ["NAVID_ADMIN_SENHA_HASH"], None),
    ("contato", "E-mail do encarregado de dados", ["NAVID_CONTATO_EMAIL"], None),
]
# off in production, these are a risk, not an option left out (the same reasons main._avisos prints at each start)
RISCO = {
    "chave": "A chave mestra fica no mesmo disco que os bancos, e nas cópias do disco.",
    "backup": "Nenhuma cópia dos dados sai do Fly: um problema no disco perde tudo.",
    "cadastro": "Qualquer pessoa cria uma clínica.",
    "senha_admin": "A senha do admin embutido é a que está no código.",
    "contato": "A Política de Privacidade fica sem o e-mail do encarregado (LGPD, art. 41): só o WhatsApp de suporte, se houver.",
}


def _servicos() -> list[dict]:
    out = []
    for chave, nome, precisa, extra in SERVICOS:
        item = {"chave": chave, "nome": nome, "ligado": all(bool(os.environ.get(v)) for v in precisa), "variaveis": precisa,
                "grupo": "seguranca" if chave in RISCO else "integracao"}
        if chave in RISCO:
            item["risco"] = RISCO[chave]
        if extra:
            item["extra"] = {"variavel": extra, "ligado": bool(os.environ.get(extra))}
        if chave == "backup" and (u := backup.ultima()):
            item["ultima"] = u
        if chave == "ia" and item["ligado"] and (p := claude.problema_chave()):
            item["aviso"] = p
        out.append(item)
    return out


def _ia_totais(desde: str | None = None) -> dict:
    onde, args = ("WHERE quando >= ?", (desde,)) if desde else ("", ())
    r = central._q(f"SELECT COUNT(*), COALESCE(SUM(1 - ok), 0), COALESCE(SUM(entrada), 0), COALESCE(SUM(saida), 0), "
                   f"COALESCE(SUM(cache_leitura), 0), COALESCE(SUM(custo_usd), 0) FROM ia_uso {onde}", *args)[0]
    return {"pedidos": r[0], "erros": r[1], "entrada": r[2], "saida": r[3], "cache": r[4], "custo": round(r[5], 4)}


def _ia_por_dia(dias: int) -> list[dict]:
    hoje = db.now().date()
    ini = hoje - timedelta(days=dias - 1)
    rs = {r[0]: r for r in central._q(
        "SELECT substr(quando, 1, 10) AS dia, COUNT(*), COALESCE(SUM(1 - ok), 0), COALESCE(SUM(entrada), 0), COALESCE(SUM(saida), 0), "
        "COALESCE(SUM(custo_usd), 0) FROM ia_uso WHERE quando >= ? GROUP BY dia", ini.isoformat())}
    out = []
    for i in range(dias):
        d = (ini + timedelta(days=i)).isoformat()
        r = rs.get(d)
        out.append({"dia": d, "pedidos": r[1] if r else 0, "erros": r[2] if r else 0, "entrada": r[3] if r else 0,
                    "saida": r[4] if r else 0, "custo": round(r[5], 4) if r else 0})
    return out


@router.post("/admin/ia/testar")
def testar_ia():
    """The AI key, tried with a request that costs nothing: whether it works, and what to do when it does not."""
    if not claude.configurada():
        return {"ok": False, "texto": "ANTHROPIC_API_KEY não está configurada."}
    return claude.testar()


@router.get("/admin/resumo")
def resumo():
    planos = {"gratis": 0, "ativo": 0, "bloqueado": 0, "isentos": 0, "isentos_gravados": 0, "nome": central.PLANOS["basico"]["nome"],
              "preco": central.PLANOS["basico"]["preco"]}
    for slug, _ in central.todos():
        a = central.assinatura(slug)
        planos[a["status"]] += 1
        planos["isentos"] += int(a["isento"])
        planos["isentos_gravados"] += int(a["isento_gravado"])
    papeis = dict(central._q("SELECT papel, COUNT(*) FROM contas GROUP BY papel"))
    acessos = []
    for rotulo, dias in (("24 h", 1), ("7 dias", 7), ("30 dias", 30)):
        r = central._q("SELECT COALESCE(SUM(ok), 0), COALESCE(SUM(1 - ok), 0), COALESCE(SUM(motivo = 'codigo'), 0), COALESCE(SUM(motivo = 'bloqueado'), 0) "
                       "FROM acessos WHERE quando >= ?", _antes(dias))[0]
        acessos.append({"periodo": rotulo, "dias": dias, "certos": r[0], "errados": r[1], "codigo_errado": r[2], "bloqueados": r[3]})
    return {
        "agora": db.iso(db.now()),
        "consultorios": {"total": _q1("SELECT COUNT(*) FROM consultorios"), "novos_30": _q1("SELECT COUNT(*) FROM consultorios WHERE criado_em >= ?", _antes(30))},
        "contas": {"psi": papeis.get("psi", 0), "pac": papeis.get("pac", 0)},
        "acessos": acessos,
        # the password right and the code wrong: the strongest sign of a leaked password (who, in Acessos)
        "codigo_errado_24h": [r[0] for r in central._q("SELECT DISTINCT email FROM acessos WHERE motivo = 'codigo' AND papel != 'pac' AND quando >= ? LIMIT 5",
                                                       _antes(1))],
        "ia": {"mes": _ia_totais(db.now().strftime("%Y-%m-01")), "total": _ia_totais(), "por_dia": _ia_por_dia(30)},
        "plano": {**planos, "cobranca": central.cobranca()},
        "pagamentos_a_confirmar": _q1("SELECT COUNT(*) FROM pagamentos WHERE status = 'informado'"),
        "compras_ia_a_confirmar": _q1("SELECT COUNT(*) FROM ia_compras WHERE status = 'informado'"),
        "dominios_novos": _q1("SELECT COUNT(*) FROM pedidos_dominio WHERE status = 'novo'"),
        "servicos": _servicos(),
        "producao": bool(os.environ.get("FLY_APP_NAME")),
    }


# ------------------------------------------------------------------ consultórios: counts only, nothing clinical
def _contagens(desde: str, agora: str) -> dict:
    p = db.row("SELECT nome, nome_consultorio FROM profile WHERE id = 1") or {}
    return {
        "nome": (p.get("nome_consultorio") or "").strip() or p.get("nome") or "",
        "psicologo": p.get("nome") or "",
        "pacientes": db.value("SELECT COUNT(*) FROM patients WHERE status = 'ativo'") or 0,
        "sessoes_30": db.value("SELECT COUNT(*) FROM appointments WHERE status = 'realizada' AND inicio >= ? AND inicio <= ?", desde, agora) or 0,
    }


CONTAGENS_SEGUNDOS = 300  # how long a clinic's counts stand in the list: 150 clinics do not reopen 150 files every minute
_contagens_cache: dict[str, tuple[float, dict]] = {}  # slug -> (time.monotonic() when counted, the counts)


def _consultorio(slug: str, caminho: Path, emails: dict, acessos: dict, ia: dict, doms: dict, fresco: bool = False) -> dict:
    """`fresco`: counted now (one clinic, after the team changed it), not from the last five minutes."""
    guardado = _contagens_cache.get(slug)
    if guardado and not fresco and time.monotonic() - guardado[0] < CONTAGENS_SEGUNDOS:
        n = guardado[1]
    else:
        agora = db.iso(db.now())
        n = _no_arquivo(caminho, lambda: _contagens(_antes(30), agora), {"nome": "", "psicologo": "", "pacientes": 0, "sessoes_30": 0})
        _contagens_cache[slug] = (time.monotonic(), n)
    a = central.assinatura(slug)
    cota = central.cota_ia(slug)
    return {
        "slug": slug, "nome": n["nome"] or slug, "psicologo": n["psicologo"], "email": emails.get(slug, ""),
        "criado_em": central.criado_em(slug),
        "plano": {k: a[k] for k in ("status", "ate", "dias", "isento", "isento_gravado", "gratis_ate", "pago_ate", "pagamento_informado", "cobranca")},
        "pacientes": n["pacientes"], "sessoes_30": n["sessoes_30"],
        "ultimo_acesso": acessos.get(slug),
        "ia": {"usados": cota["usados"], "restantes": cota["restantes"], "extra": cota["extra"], "pedidos": ia.get(slug, (0, 0))[0],
               "custo": round(ia.get(slug, (0, 0))[1], 4)},
        "dominios": doms.get(slug, []),
    }


def _dados_centrais() -> tuple[dict, dict, dict, dict]:
    emails = _emails_psi()
    acessos = dict(central._q("SELECT slug, MAX(quando) FROM acessos WHERE ok = 1 AND papel = 'psi' AND slug != '' GROUP BY slug"))
    ia = {r[0]: (r[1], r[2]) for r in central._q("SELECT slug, COUNT(*), COALESCE(SUM(custo_usd), 0) FROM ia_uso GROUP BY slug")}
    doms: dict[str, list[str]] = {}
    for slug, host in central._q("SELECT slug, host FROM dominios ORDER BY criado_em"):
        doms.setdefault(slug, []).append(host)
    return emails, acessos, ia, doms


@router.get("/admin/consultorios")
def consultorios():
    dados = _dados_centrais()
    out = [_consultorio(slug, caminho, *dados) for slug, caminho in central.todos()]
    return sorted(out, key=lambda c: c["criado_em"] or "", reverse=True)


def _um_consultorio(slug: str) -> dict:
    return _consultorio(slug, central.caminho(slug), *_dados_centrais(), fresco=True)


@router.post("/admin/consultorios/{slug}/plano")
def mudar_plano(slug: str, body: dict = Body(...)):
    slug = _slug(slug)
    acao = body.get("acao")
    antes = central.assinatura(slug)
    if acao == "estender_gratis":
        d = body.get("dias")  # no default: an empty field or 0 is a mistake, not 30 days
        dias = d if isinstance(d, int) and not isinstance(d, bool) else int(d) if isinstance(d, str) and d.strip().isdigit() else 0
        if not 1 <= dias <= 365:
            raise HTTPException(422, "Escolha de 1 a 365 dias.")
        central.estender_gratis(slug, dias)
        central.registrar_admin(_eu(), f"Estendeu o grátis em {dias} {'dia' if dias == 1 else 'dias'}", slug,
                                antes=_dia(antes["gratis_ate"]), depois=_dia(central.assinatura(slug)["gratis_ate"]))
    elif acao == "marcar_pago":
        if not central.cobranca():
            raise HTTPException(409, "Na fase de testes não há cobrança, então não há pagamento para registrar.")
        meses = int(body.get("meses") or 1)
        if not 1 <= meses <= 24:
            raise HTTPException(422, "Escolha de 1 a 24 meses.")
        # a payment received outside the app: it goes into the history like any other, already confirmed.
        # A notice from the psychologist waiting in Pagamentos is that same Pix: confirm it there instead
        pid = central.informar_pagamento(slug, meses, "Marcado como pago pela equipe.")
        if pid is None:
            raise HTTPException(409, "Esta clínica avisou um pagamento que está esperando. Confirme ou recuse na aba Pagamentos.")
        central.resolver_pagamento(pid, True, _eu(), (body.get("observacao") or "").strip()[:300])
        central.registrar_admin(_eu(), f"Registrou um pagamento de {meses} {'mês' if meses == 1 else 'meses'} recebido fora do app", slug,
                                alvo=f"pagamento {pid}", antes=_dia(antes["pago_ate"]) or "sem pagamento", depois=_dia(central.assinatura(slug)["pago_ate"]))
    elif acao in ("isentar", "tirar_isencao"):
        central.isentar(slug, acao == "isentar")
        central.registrar_admin(_eu(), "Isentou do plano" if acao == "isentar" else "Tirou a isenção do plano", slug,
                                antes="isenta" if antes["isento_gravado"] else "não isenta", depois="isenta" if acao == "isentar" else "não isenta")
    else:
        raise HTTPException(422, "Escolha o que fazer com o plano.")
    return _um_consultorio(slug)


@router.post("/admin/consultorios/{slug}/ia")
def dar_ia(slug: str, body: dict = Body(...)):
    """Requests the team gives to one feature (personalização when none is named), or takes back with a negative number."""
    slug = _slug(slug)
    try:
        n = int(body.get("extra") or 0)
    except (TypeError, ValueError):
        n = 0
    if not n or not -100 <= n <= 100:
        raise HTTPException(422, "Dê de 1 a 100 pedidos (ou tire, com o número negativo).")
    recurso = str(body.get("recurso") or "personalizacao")
    if recurso not in central.recursos_ia(slug):
        raise HTTPException(422, "Escolha para qual parte da IA são os pedidos.")
    mudou = central.dar_pedidos_ia(slug, recurso, n, _eu())
    if not mudou:  # taking back: only the bought and given ones that are left
        raise HTTPException(422, f"Não há pedidos de {central.recurso_ia(recurso)['nome']} para tirar: os comprados e os dados já foram usados.")
    central.registrar_admin(_eu(), f"{'Deu' if mudou > 0 else 'Tirou'} {abs(mudou)} {'pedido' if abs(mudou) == 1 else 'pedidos'} de IA "
                                   f"{central.recurso_ia(recurso)['para']}", slug, alvo=recurso)
    return {**_um_consultorio(slug), "mudou": mudou}


@router.get("/admin/consultorios/{slug}/ia")
def ia_do_consultorio(slug: str):
    """Each feature's requests in one consultório: free, used, bought, given by the team and left."""
    slug = _slug(slug)
    custo = dict(central._q("SELECT recurso, COALESCE(SUM(custo_usd), 0) FROM ia_uso WHERE slug = ? GROUP BY recurso", slug))
    return {"recursos": [{**central.conta_ia(slug, r), "pendente": central.compra_pendente_ia(slug, r), "custo": round(custo.get(r, 0), 4)}
                         for r in central.recursos_ia(slug)]}


# ------------------------------------------------------------------ a domain of its own, connected to a consultório
ROTULO = re.compile(r"(?!-)[a-z0-9-]{1,63}(?<!-)")


def _ace(host: str) -> str:
    """consultório.com.br -> xn--consultrio-....com.br: the form a browser sends in the Host header."""
    try:
        return ".".join(p.encode("idna").decode() for p in host.split("."))
    except UnicodeError:
        raise HTTPException(422, "Esse domínio tem letras que não dá para usar.")


def _host_para_ligar(valor: str, slug: str) -> str:
    host = _ace(normalizar(valor))
    partes = host.split(".")
    if len(partes) < 2 or len(host) > 253 or not all(ROTULO.fullmatch(p) for p in partes) or not re.fullmatch(r"[a-z]{2,63}|xn--[a-z0-9-]+", partes[-1]):
        raise HTTPException(422, "Escreva um domínio válido, por exemplo consultoriohelena.com.br.")
    base = auth.dominio()
    if host == "localhost" or host.endswith(".localhost") or (base and (host == base or host.endswith("." + base))):
        raise HTTPException(422, "Esse endereço já é do Navid. Use o domínio próprio da clínica.")
    dono = central.slug_do_dominio(host)
    if dono and dono != slug:
        raise HTTPException(409, f"Esse domínio já está ligado à clínica {dono}.")
    return host


@router.post("/admin/consultorios/{slug}/dominios")
def ligar_dominio(slug: str, body: dict = Body(...)):
    slug = _slug(slug)
    host = _host_para_ligar(str(body.get("host") or ""), slug)
    central.ligar_dominio(host, slug)
    central.registrar_admin(_eu(), "Ligou um domínio à clínica", slug, alvo=host)
    _estado_dom.pop(host, None)
    return _um_consultorio(slug)


@router.delete("/admin/consultorios/{slug}/dominios/{host}")
def desligar_dominio(slug: str, host: str):
    slug = _slug(slug)
    host = host.strip().lower().removeprefix("www.")
    if central.slug_do_dominio(host) != slug:
        raise HTTPException(404, "Esse domínio não está ligado a esta clínica.")
    central.desligar_dominio(host)
    central.registrar_admin(_eu(), "Desligou um domínio da clínica", slug, alvo=host)
    return _um_consultorio(slug)


# a domain linked here is on the air only once its DNS points at Navid and the certificate came out: asked of the domain
# itself (its /api/health answering as Navid), kept 10 minutes
ESTADO_DOM_S = 600
_estado_dom: dict[str, tuple[float, str]] = {}


def _no_ar(host: str) -> str:
    with _trava:
        c = _estado_dom.get(host)
        if c and time.time() - c[0] < ESTADO_DOM_S:
            return c[1]
    st, j = _http(f"https://{host}/api/health")
    estado = "no_ar" if st == 200 and isinstance(j, dict) and j.get("ok") is True else "aguardando"
    with _trava:
        _estado_dom[host] = (time.time(), estado)
    return estado


@router.get("/admin/dominios/estado")
def estado_dominios(hosts: str = ""):
    """no_ar or aguardando (DNS and certificate) for each linked domain asked; one not linked to any clinic is not asked."""
    lista = [h for h in dict.fromkeys(x.strip().lower().removeprefix("www.") for x in hosts.split(",")) if h and central.slug_do_dominio(h)][:20]
    with ThreadPoolExecutor(max_workers=max(1, min(8, len(lista)))) as ex:
        return dict(zip(lista, ex.map(_no_ar, lista)))


# ------------------------------------------------------------------ accounts and logins
def navegador(agente: str) -> str:
    """"Chrome no Windows", "Safari no iPhone": enough to recognise a device, nothing more."""
    agente = agente or ""
    nav = next((n for k, n in (("Edg/", "Edge"), ("OPR/", "Opera"), ("SamsungBrowser", "Samsung Internet"), ("Firefox/", "Firefox"),
                                ("FxiOS", "Firefox"), ("CriOS", "Chrome"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) if k in agente), "")
    so = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"),
                               ("Mac OS X", "Mac"), ("CrOS", "Chromebook"), ("Linux", "Linux")) if k in agente), "")
    if nav and so:
        return f"{nav} no {so}"
    return nav or so or (agente[:40] if agente else "Não informado")


def _like(s: str) -> str:
    return "%" + s.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


# Being someone's patient is health data (LGPD, art. 11) the team doesn't need to run Navid: a patient's e-mail shows
# masked, and its network left out, unless the exact address is searched to help that person, which is recorded.
def _so_pacientes() -> set[str]:
    return {r[0] for r in central._q("SELECT email FROM contas GROUP BY email HAVING MAX(papel != 'pac') = 0")}


def _paciente_consultado(email: str, slug: str, o_que: str) -> None:
    # masked in the trail too: any admin reads it
    central.registrar_admin(_eu(), f"Consultou {o_que} de um paciente", slug, alvo=envio.mascara_email(email))


@router.get("/admin/contas")
def contas(busca: str = ""):
    b = _like(busca)
    exato = busca.strip().lower()
    rs = central._q("SELECT c.email, c.slug, c.papel, a.email IS NOT NULL AS admin, COALESCE(a.embutido, 0) AS embutido "
                    "FROM contas c LEFT JOIN admins a ON a.email = c.email "
                    "WHERE c.email LIKE ? ESCAPE '\\' OR c.slug LIKE ? ESCAPE '\\' ORDER BY c.papel = 'psi' DESC, c.email LIMIT 300", b, b)
    ultimo = {(r[0], r[1]): r[2] for r in central._q("SELECT email, slug, MAX(quando) FROM acessos WHERE ok = 1 GROUP BY email, slug")}
    falhas = dict(central._q("SELECT email, COUNT(*) FROM acessos WHERE ok = 0 AND quando >= ? GROUP BY email", _antes(7)))
    out = []
    for r in rs:
        oculto = r["papel"] == "pac" and r["email"] != exato
        if oculto and exato and exato in r["email"].lower() and exato not in r["slug"]:
            continue  # an address almost typed in full would say whose patient it is: only the exact one, recorded
        if r["papel"] == "pac" and not oculto:
            _paciente_consultado(r["email"], r["slug"], "a conta")
        out.append({"email": envio.mascara_email(r["email"]) if oculto else r["email"], "mascarado": oculto, "slug": r["slug"], "papel": r["papel"],
                    "admin": bool(r["admin"]), "embutido": bool(r["embutido"]), "ultimo_acesso": ultimo.get((r["email"], r["slug"])),
                    "falhas_7d": falhas.get(r["email"], 0)})
    return out


@router.get("/admin/acessos")
def acessos(email: str = "", slug: str = "", falhas: int = 0, limite: int = 100):
    onde, args = [], []
    if email.strip():
        onde.append("email LIKE ? ESCAPE '\\'")
        args.append(_like(email))
    if slug.strip():
        onde.append("slug LIKE ? ESCAPE '\\'")
        args.append(_like(slug))
    if falhas:
        onde.append("ok = 0")
    rs = central._q(f"SELECT id, quando, email, slug, papel, ok, ip, agente, motivo FROM acessos {'WHERE ' + ' AND '.join(onde) if onde else ''} "
                    "ORDER BY id DESC LIMIT ?", *args, max(1, min(500, int(limite))))
    pacientes, exato, consultado = _so_pacientes(), email.strip().lower(), False
    out = []
    for r in rs:
        a = {**dict(r), "ok": bool(r["ok"]), "navegador": navegador(r["agente"]), "mascarado": False}
        if r["papel"] == "pac" or (not r["papel"] and r["email"] in pacientes):
            if r["email"] == exato:
                if not consultado:  # once per search, not once per line
                    _paciente_consultado(r["email"], r["slug"], "os acessos")
                    consultado = True
            elif exato:
                continue  # filtered by an address that is not the exact one: a patient's logins stay out
            else:
                a.update(email=envio.mascara_email(r["email"]), ip="", agente="", mascarado=True)
        out.append(a)
    return out


@router.get("/admin/log")
def log_da_equipe(slug: str = "", limite: int = 100):
    """What the team did: everything, or one clinic's history (the Gerenciar window)."""
    return central.log_admin(_slug(slug) if slug else None, limite)


# ------------------------------------------------------------------ AI spending
MAX_DIAS_IA = 366
SITUACOES_IA = {"ok": "ok = 1", "erro": "ok = 0"}
_SOMAS_IA = ("COUNT(*), COALESCE(SUM(1 - ok), 0), COALESCE(SUM(entrada), 0), COALESCE(SUM(saida), 0), COALESCE(SUM(cache_leitura), 0), "
             "COALESCE(SUM(cache_escrita), 0), COALESCE(SUM(custo_usd), 0)")


def _somas(r) -> dict:
    """One group's sums (the columns of _SOMAS_IA, from r[1] on)."""
    return {"pedidos": r[1], "erros": r[2], "entrada": r[3], "saida": r[4], "cache_leitura": r[5], "cache_escrita": r[6], "custo": round(r[7], 6)}


def _dia_param(v: str, nome: str) -> date:
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise HTTPException(422, f"{nome}: use AAAA-MM-DD.") from None


def _filtro_ia(dias: int = 30, de: str = "", ate: str = "", slug: str = "", recurso: str = "", modelo: str = "", situacao: str = "") -> dict:
    """The period (the last `dias` days, or from `de` to `ate`, both included, up to a year) and the filters, as the
    WHERE of ia_uso and its arguments. `slug` "-" is the requests of no clinic (Navid's own)."""
    hoje = db.now().date()
    if de or ate:
        fim = _dia_param(ate, "ate") if ate else hoje
        ini = _dia_param(de, "de") if de else fim
        if ini > fim:
            ini, fim = fim, ini
    else:
        fim = hoje
        ini = hoje - timedelta(days=max(1, min(MAX_DIAS_IA, int(dias))) - 1)
    if (fim - ini).days + 1 > MAX_DIAS_IA:
        raise HTTPException(422, "O período vai até um ano.")
    onde, args = ["quando >= ?", "quando < ?"], [ini.isoformat(), (fim + timedelta(days=1)).isoformat()]
    if slug:
        onde.append("slug = ?")
        args.append("" if slug == "-" else slug)
    if recurso:
        onde.append("recurso = ?")
        args.append(recurso)
    if modelo:
        onde.append("modelo = ?")
        args.append(modelo)
    if situacao:
        if situacao not in SITUACOES_IA:
            raise HTTPException(422, "situacao: ok ou erro.")
        onde.append(SITUACOES_IA[situacao])
    return {"de": ini, "ate": fim, "dias": (fim - ini).days + 1, "onde": " AND ".join(onde), "args": args,
            "filtros": {"slug": slug, "recurso": recurso, "modelo": modelo, "situacao": situacao}}


def _pedidos_ia(f: dict, limite: int, antes_id: int = 0) -> tuple[list[dict], bool]:
    """The requests one by one, newest first (by when they happened): `limite` of them, after the one `antes_id` (the
    next page)."""
    nome = _nomes()
    onde, args = f["onde"], list(f["args"])
    if antes_id:
        ref = central._q("SELECT quando FROM ia_uso WHERE id = ?", int(antes_id))
        if ref:
            onde += " AND (quando < ? OR (quando = ? AND id < ?))"
            args += [ref[0][0], ref[0][0], int(antes_id)]
    rs = central._q(f"SELECT id, quando, slug, recurso, modelo, entrada, saida, cache_leitura, cache_escrita, custo_usd, ok, erro FROM ia_uso "
                    f"WHERE {onde} ORDER BY quando DESC, id DESC LIMIT ?", *args, limite + 1)
    return [{"id": r["id"], "quando": r["quando"], "slug": r["slug"], "consultorio": nome(r["slug"])["consultorio"] if r["slug"] else "Sem clínica",
             "recurso": r["recurso"], "recurso_nome": central.recurso_ia(r["recurso"])["nome"], "modelo": r["modelo"], "entrada": r["entrada"],
             "saida": r["saida"], "cache_leitura": r["cache_leitura"], "cache_escrita": r["cache_escrita"], "custo": round(r["custo_usd"], 6),
             "ok": bool(r["ok"]), "erro": r["erro"]} for r in rs[:limite]], len(rs) > limite


@router.get("/admin/ia")
def ia(dias: int = 30, de: str = "", ate: str = "", slug: str = "", recurso: str = "", modelo: str = "", situacao: str = "", limite: int = 50,
       antes_id: int = 0):
    """What the AI cost, filtered by period, clinic, feature, model and outcome: the totals, per day, per hour of the
    day (summed over the period; one day picked shows that day's hours), per clinic, feature and model, and the
    requests one by one (`limite`, then `antes_id` for the next page)."""
    f = _filtro_ia(dias, de, ate, slug, recurso, modelo, situacao)
    onde, args = f["onde"], f["args"]
    limite = max(1, min(500, int(limite)))
    if antes_id:  # only the next page of the list
        pedidos, mais = _pedidos_ia(f, limite, antes_id)
        return {"pedidos": pedidos, "mais": mais}
    nome = _nomes()
    total = _somas((None, *central._q(f"SELECT {_SOMAS_IA} FROM ia_uso WHERE {onde}", *args)[0]))
    dia = {r[0]: _somas(r) for r in central._q(f"SELECT substr(quando, 1, 10), {_SOMAS_IA} FROM ia_uso WHERE {onde} GROUP BY 1", *args)}
    hora = {int(r[0]): _somas(r) for r in central._q(f"SELECT substr(quando, 12, 2), {_SOMAS_IA} FROM ia_uso WHERE {onde} GROUP BY 1", *args)}
    vazio = _somas((None, 0, 0, 0, 0, 0, 0, 0.0))
    grupo = lambda campo: central._q(f"SELECT {campo}, {_SOMAS_IA} FROM ia_uso WHERE {onde} GROUP BY 1 ORDER BY 8 DESC, 2 DESC", *args)
    erros = central._q(f"SELECT quando, slug, recurso, modelo, erro FROM ia_uso WHERE {onde} AND ok = 0 ORDER BY quando DESC, id DESC LIMIT 20", *args)
    pedidos, mais = _pedidos_ia(f, limite)
    por_dia = [{"dia": (f["de"] + timedelta(days=i)).isoformat(), **dia.get((f["de"] + timedelta(days=i)).isoformat(), vazio)} for i in range(f["dias"])]
    com_uso = [d for d in por_dia if d["pedidos"]]
    return {
        "dias": f["dias"], "de": f["de"].isoformat(), "ate": f["ate"].isoformat(), "filtros": f["filtros"],
        "totais": {**total, "custo_medio": round(total["custo"] / total["pedidos"], 6) if total["pedidos"] else 0,
                   "por_dia_medio": round(total["custo"] / f["dias"], 6), "projecao_mes": round(total["custo"] / f["dias"] * 30, 4),
                   "dia_maior": max(com_uso, key=lambda d: d["custo"])["dia"] if com_uso else None},
        "por_dia": por_dia,
        "por_hora": [{"hora": h, **hora.get(h, vazio)} for h in range(24)],
        "por_consultorio": [{"slug": r[0], "consultorio": nome(r[0])["consultorio"] if r[0] else "Sem clínica", **_somas(r)} for r in grupo("slug")],
        "por_recurso": [{"recurso": r[0], "nome": central.recurso_ia(r[0])["nome"], **_somas(r)} for r in grupo("recurso")],
        "por_modelo": [{"modelo": r[0], **_somas(r)} for r in grupo("modelo")],
        "pedidos": pedidos, "mais": mais,
        "erros": [{**dict(r), "consultorio": nome(r["slug"])["consultorio"] if r["slug"] else ""} for r in erros],
        # every clinic, feature and model that ever used the AI: the filters' lists stay whole whatever is picked
        "opcoes": {"consultorios": sorted(({"slug": r[0] or "-", "consultorio": nome(r[0])["consultorio"] if r[0] else "Sem clínica"}
                                           for r in central._q("SELECT DISTINCT slug FROM ia_uso")), key=lambda x: x["consultorio"].lower()),
                   "recursos": sorted(({"recurso": r[0], "nome": central.recurso_ia(r[0])["nome"]} for r in central._q("SELECT DISTINCT recurso FROM ia_uso")),
                                      key=lambda x: x["nome"].lower()),
                   "modelos": [r[0] for r in central._q("SELECT DISTINCT modelo FROM ia_uso ORDER BY 1")]},
        "vendas": _vendas(f["de"].isoformat()),
    }


@router.get("/admin/ia/pedidos.csv")
def ia_csv(dias: int = 30, de: str = "", ate: str = "", slug: str = "", recurso: str = "", modelo: str = "", situacao: str = ""):
    """The requests of the filter, one per line, for a spreadsheet (up to 100 thousand)."""
    f = _filtro_ia(dias, de, ate, slug, recurso, modelo, situacao)
    pedidos, _ = _pedidos_ia(f, 100_000)
    saida = io.StringIO()
    w = csv.writer(saida, delimiter=";")
    w.writerow(["Quando", "Clínica", "Endereço", "Recurso", "Modelo", "Tokens de entrada", "Tokens de saída", "Cache lido", "Cache gravado",
                "Custo (US$)", "Situação", "Erro"])
    for p in pedidos:
        w.writerow([p["quando"].replace("T", " "), p["consultorio"], p["slug"], p["recurso_nome"], p["modelo"], p["entrada"], p["saida"],
                    p["cache_leitura"], p["cache_escrita"], f"{p['custo']:.6f}".replace(".", ","), "ok" if p["ok"] else "erro", p["erro"]])
    nome = f"custo-ia-{f['de'].isoformat()}-a-{f['ate'].isoformat()}.csv"
    return Response("\ufeff" + saida.getvalue(), media_type="text/csv; charset=utf-8",  # the BOM: Excel opens the accents right
                    headers={"Content-Disposition": f'attachment; filename="{nome}"', "Cache-Control": "no-store"})


def _vendas(desde: str) -> dict:
    """Requests sold per feature: what one costs Navid (the 90-day average, or the default), the price, and the
    purchases confirmed in the period with their margin (the price minus the cost known when each was bought)."""
    cambio, margem = central.dolar(), central.margem_ia()
    gasto = {r[0]: (r[1], r[2]) for r in central._q(
        "SELECT recurso, COUNT(*), COALESCE(SUM(custo_usd), 0) FROM ia_uso WHERE quando >= ? GROUP BY recurso", desde)}
    vendido = {r[0]: r[1:] for r in central._q(
        "SELECT recurso, COUNT(*), COALESCE(SUM(qtd), 0), COALESCE(SUM(valor), 0), COALESCE(SUM(qtd * custo_usd * dolar), 0) "
        "FROM ia_compras WHERE status = 'confirmado' AND resolvido_em >= ? GROUP BY recurso", desde)}
    esperando = dict(central._q("SELECT recurso, COUNT(*) FROM ia_compras WHERE status = 'informado' GROUP BY recurso"))
    nomes = list(central.RECURSOS_IA) + sorted({*gasto, *vendido, *esperando} - set(central.RECURSOS_IA) - central.SEM_COTA_IA)
    linhas = []
    for r in nomes:
        m = central.custo_medio_ia(r)
        compras, qtd, receita, custo_vendido = vendido.get(r, (0, 0, 0.0, 0.0))
        linhas.append({"recurso": r, "nome": central.recurso_ia(r)["nome"], "pedidos": gasto.get(r, (0, 0))[0], "custo": round(gasto.get(r, (0, 0))[1], 4),
                       "custo_medio": m["custo"], "amostras": m["amostras"], "padrao": m["padrao"], "preco": central.preco_por_custo(m["custo"]),
                       "compras": compras, "vendidos": qtd, "receita": round(receita, 2), "custo_vendidos": round(custo_vendido, 2),
                       "margem": round(receita - custo_vendido, 2), "a_confirmar": esperando.get(r, 0)})
    total = {k: round(sum(x[k] for x in linhas), 2) for k in ("receita", "custo_vendidos", "margem")}
    return {"dolar": cambio, "margem": margem, "recursos": linhas, "totais": {**total, "vendidos": sum(x["vendidos"] for x in linhas)}}


# ------------------------------------------------------------------ who is an admin
@router.get("/admin/admins")
def lista_admins():
    return {"eu": auth.admin_eu(), "admins": [{**a, "embutido": bool(a["embutido"]), "senha_propria": bool(a["senha_propria"]),
                                               "conta": central.psi_existe(a["email"])} for a in central.admins()]}


@router.post("/admin/admins")
def dar_admin(body: dict = Body(...)):
    email = str(body.get("email") or "").strip().lower()
    if not central.psi_existe(email):
        raise HTTPException(422, "Só dá para dar admin a uma conta de psicólogo que já existe no Navid.")
    if not central.admin(email):
        central.dar_admin(email, _eu())
        central.registrar_admin(_eu(), "Deu admin", alvo=email)
    return lista_admins()


@router.delete("/admin/admins/{email}")
def tirar_admin(email: str):
    email = email.strip().lower()
    a = central.admin(email)
    if not a:
        raise HTTPException(404, "Essa conta não é admin.")
    if a["embutido"]:
        raise HTTPException(422, "O admin embutido do Navid não pode ser tirado.")
    eu = _eu()
    central.tirar_admin(email)
    central.registrar_admin(eu, "Tirou o próprio admin" if email == eu else "Tirou o admin", alvo=email)
    return {**lista_admins(), "saiu": email == eu}


@router.post("/admin/senha")
def trocar_senha(request: Request, body: dict = Body(...)):
    """Only an admin with a password of its own (the built-in one): the others use their consultório's password."""
    eu = auth.admin_eu() or ""
    a = central.admin(eu)
    if not a or not a["senha"]:
        raise HTTPException(422, "Você entra com a senha da sua clínica. Ela é trocada por lá.")
    if not auth.confere_senha(str(body.get("atual") or ""), a["senha"]):
        raise HTTPException(422, "A senha atual não confere.")
    nova = str(body.get("nova") or "")
    if len(nova) < 12:  # the same rule as app/trocar_senha.py for the admin
        raise HTTPException(422, "A senha nova precisa ter pelo menos 12 caracteres.")
    if len(nova) > 200:
        raise HTTPException(422, "A senha pode ter no máximo 200 caracteres.")
    central.senha_admin(eu, auth.hash_senha(nova))
    # other browsers logged in with the old password leave; this one stays
    token = request.cookies.get(auth.COOKIE_ADMIN) or ""
    central._w("DELETE FROM admin_sessoes WHERE email = ? AND token != ?", eu, central._h(token))
    central.registrar_admin(eu, "Trocou a própria senha do admin", alvo=eu)
    return {"ok": True}


# ------------------------------------------------------------------ the plan's payments
@router.get("/admin/pagamentos")
def pagamentos(status: str = "informado"):
    if status == "todos":
        rs = central._q("SELECT * FROM pagamentos ORDER BY id DESC LIMIT 300")
    else:
        rs = central._q("SELECT * FROM pagamentos WHERE status = 'informado' ORDER BY informado_em, id")
    emails, nome = _emails_psi(), _nomes()
    out = []
    for r in rs:
        a = central.assinatura(r["slug"]) if central.caminho(r["slug"]) else None
        out.append({**dict(r), "email": emails.get(r["slug"], ""), "consultorio": nome(r["slug"])["consultorio"],
                    "plano": {k: a[k] for k in ("status", "ate", "dias", "isento")} if a else None})
    return out


@router.post("/admin/pagamentos/{pid}")
def resolver_pagamento(pid: int, body: dict = Body(...)):
    if not isinstance(body.get("confirmar"), bool):
        raise HTTPException(422, "Diga se o pagamento foi confirmado ou recusado.")
    obs = str(body.get("observacao") or "").strip()[:300]
    if not body["confirmar"] and not obs:  # the psychologist reads it as the reason
        raise HTTPException(422, "Escreva o motivo da recusa: o psicólogo vê esse recado.")
    p = central.resolver_pagamento(pid, body["confirmar"], _eu(), obs)
    if not p:
        raise HTTPException(404, "Esse pagamento já foi resolvido ou não existe.")
    central.registrar_admin(_eu(), f"{'Confirmou' if body['confirmar'] else 'Recusou'} o pagamento de {p['meses']} {'mês' if p['meses'] == 1 else 'meses'} "
                                   f"do plano", p["slug"], alvo=f"pagamento {pid}", depois=obs)
    return {"ok": True, "assinatura": central.assinatura(p["slug"])}


# ------------------------------------------------------------------ AI requests bought by Pix (app/creditos.py)
@router.get("/admin/ia/compras")
def compras_ia(status: str = "informado"):
    if status == "todos":
        rs = central._q("SELECT * FROM ia_compras ORDER BY id DESC LIMIT 300")
    else:
        rs = central._q("SELECT * FROM ia_compras WHERE status = 'informado' ORDER BY informado_em, id")
    emails, nome = _emails_psi(), _nomes()
    out = []
    for r in rs:
        existe = bool(central.caminho(r["slug"]))
        out.append({**dict(r), "nome": central.recurso_ia(r["recurso"])["nome"], "email": emails.get(r["slug"], ""),
                    "consultorio": nome(r["slug"])["consultorio"],
                    "restantes": central.conta_ia(r["slug"], r["recurso"])["restantes"] if existe and r["status"] == "informado" else None})
    return out


@router.post("/admin/ia/compras/{cid}")
def resolver_compra_ia(cid: int, body: dict = Body(...)):
    """Confirmed (the Pix is in Navid's statement), the requests are the consultório's from now on."""
    if not isinstance(body.get("confirmar"), bool):
        raise HTTPException(422, "Diga se a compra foi confirmada ou recusada.")
    obs = str(body.get("observacao") or "").strip()[:300]
    if not body["confirmar"] and not obs:  # the psychologist reads it as the reason
        raise HTTPException(422, "Escreva o motivo da recusa: o psicólogo vê esse recado.")
    p = central.resolver_compra_ia(cid, body["confirmar"], _eu(), obs)
    if not p:
        raise HTTPException(404, "Essa compra já foi resolvida ou não existe.")
    central.registrar_admin(_eu(), f"{'Confirmou' if body['confirmar'] else 'Recusou'} a compra de {p['qtd']} {'pedido' if p['qtd'] == 1 else 'pedidos'} "
                                   f"de IA {central.recurso_ia(p['recurso'])['para']}", p["slug"], alvo=f"compra {cid}", depois=obs)
    if central.caminho(p["slug"]):
        with db.usar(central.caminho(p["slug"])), db.tx() as c:  # the psychologist's day record says it, like a payment
            r = central.recurso_ia(p["recurso"])
            db.log(c, "auto", "Navid", f"A equipe do Navid {'confirmou' if body['confirmar'] else 'não encontrou'} a compra de "
                                       f"{p['qtd']} {'pedido' if p['qtd'] == 1 else 'pedidos'} de IA {r['para']}.")
    return {"ok": True, "cota": central.conta_ia(p["slug"], p["recurso"])}


# ------------------------------------------------------------------ domain requests: the team's side
STATUS_PEDIDO = ("novo", "andamento", "concluido", "recusado")


def _pedido(r) -> dict:
    p = dict(r)
    p["alternativas"] = db.loads(p.get("alternativas"), [])
    return p


@router.get("/admin/dominios")
def pedidos_admin():
    rs = central._q("SELECT * FROM pedidos_dominio ORDER BY CASE status WHEN 'novo' THEN 0 WHEN 'andamento' THEN 1 ELSE 2 END, id DESC LIMIT 300")
    nome = _nomes()
    return [{**_pedido(r), **nome(r["slug"]), "ligados": central.dominios_de(r["slug"])} for r in rs]


@router.patch("/admin/dominios/{pid}")
def mudar_pedido(pid: int, body: dict = Body(...)):
    r = central._q("SELECT * FROM pedidos_dominio WHERE id = ?", pid)
    if not r:
        raise HTTPException(404, "Pedido não encontrado.")
    p = _pedido(r[0])
    if p["status"] == "cancelado":
        raise HTTPException(409, "O psicólogo cancelou esse pedido.")
    status = str(body.get("status") or p["status"])
    if status not in STATUS_PEDIDO:
        raise HTTPException(422, "Escolha um status: novo, em andamento, concluído ou recusado.")
    resposta = str(body["resposta"] if body.get("resposta") is not None else p["resposta"]).strip()[:1000]
    if body.get("ligar"):
        if status != "concluido":
            raise HTTPException(422, "Para ligar o domínio à clínica, marque o pedido como concluído.")
        if not central.caminho(p["slug"]):
            raise HTTPException(404, "A clínica desse pedido não existe mais.")
        host = _host_para_ligar(str(body.get("host") or p["dominio"]), p["slug"])
        central.ligar_dominio(host, p["slug"])
        central.registrar_admin(_eu(), "Ligou um domínio à clínica", p["slug"], alvo=host)
    central._w("UPDATE pedidos_dominio SET status = ?, resposta = ?, atualizado_em = ? WHERE id = ?", status, resposta, db.iso(db.now()), pid)
    if status != p["status"] or resposta != p["resposta"]:
        nome = {"novo": "novo", "andamento": "em andamento", "concluido": "concluído", "recusado": "recusado"}
        central.registrar_admin(_eu(), "Mudou o pedido de domínio" if status != p["status"] else "Escreveu um recado no pedido de domínio", p["slug"],
                                alvo=p["dominio"], antes=nome.get(p["status"], p["status"]), depois=nome[status])
    nome = _nomes()
    return {**_pedido(central._q("SELECT * FROM pedidos_dominio WHERE id = ?", pid)[0]), **nome(p["slug"]), "ligados": central.dominios_de(p["slug"])}


# ------------------------------------------------------------------ the psychologist's side: is the name free?
# Registro.br categories Navid offers (psc.br is psychologists', with a CPF) and the generic ones
CATEGORIAS = {
    "com.br": "R$ 40 por ano no Registro.br",
    "psc.br": "R$ 40 por ano no Registro.br. Só para psicólogos, registrado com CPF.",
    "net.br": "R$ 40 por ano no Registro.br",
    "com": "Em torno de R$ 60 a R$ 90 por ano",
    "net": "Em torno de R$ 60 a R$ 90 por ano",
}
BR_NOME = re.compile(r"(?!-)(?![0-9]+$)[a-z0-9àáâãéêíóôõúüç-]{2,26}(?<!-)")
AVISO = "A confirmação final é feita no registro."


def normalizar(nome: str) -> str:
    """"https://www.ConsultorioHelena.com.br/contato" -> "consultoriohelena.com.br"."""
    s = unicodedata.normalize("NFC", str(nome or "")).strip().lower()
    s = re.sub(r"^[a-z][a-z0-9+.-]*://", "", s)
    s = re.split(r"[/?#]", s, maxsplit=1)[0]
    s = re.sub(r"\s+", "", s).split("@")[-1].split(":")[0].strip(".")
    return s.removeprefix("www.")


def validar(host: str) -> tuple[str, str]:
    """(host, category) or 422 with what to fix. A bare name becomes .com.br."""
    if not host:
        raise HTTPException(422, "Escreva o domínio que você quer, por exemplo consultoriohelena.com.br.")
    if "." not in host:
        host += ".com.br"
    cat = next((c for c in sorted(CATEGORIAS, key=len, reverse=True) if host.endswith("." + c)), None)
    if not cat:
        if host.endswith(".br"):
            raise HTTPException(422, "Para .br, o Navid pede .com.br ou .psc.br (a categoria dos psicólogos).")
        raise HTTPException(422, "O Navid pede domínios .com.br, .psc.br ou .com. Escolha uma dessas terminações.")
    nome = host[: -len(cat) - 1]
    if not nome or "." in nome:
        raise HTTPException(422, "Use só o nome e a terminação, sem pontos no meio. Por exemplo consultoriohelena.com.br.")
    if "--" in nome:
        raise HTTPException(422, "Não use dois hífens seguidos.")
    if cat.endswith(".br"):
        if not BR_NOME.fullmatch(nome):
            raise HTTPException(422, "Use de 2 a 26 letras, números e hífen, sem hífen no começo ou no fim e sem ser só números.")
    elif not ROTULO.fullmatch(_ace(nome)) or len(nome) < 2:
        raise HTTPException(422, "Use letras, números e hífen, sem hífen no começo ou no fim.")
    return host, cat


def _http(url: str) -> tuple[int, dict | None]:
    """The one trip to the network (tests replace it): the status and the JSON body, or 0 when nobody answered."""
    req = urllib.request.Request(url, headers={"Accept": "application/json, application/rdap+json", "User-Agent": "Navid/1.0 (consulta de dominio)"})
    try:
        with urllib.request.urlopen(req, timeout=4) as r:  # a 303 from RDAP (a similar name is registered) is followed to its 200
            status, corpo = r.status, r.read(200_000)
    except urllib.error.HTTPError as e:
        return e.code, None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return 0, None
    try:
        return status, json.loads(corpo)
    except ValueError:
        return status, None


def _consultar(host: str) -> tuple[str, str]:
    """livre, ocupado or incerto, and why. .br asks Registro.br's own check first (it gives reasons), then RDAP;
    .com and .net ask Verisign's RDAP. 404 means no registration was found, which is "probably free"."""
    ace = _ace(host)
    if host.endswith(".br"):
        st, j = _http(f"https://registro.br/v2/ajax/avail/raw/{ace}")
        if st == 200 and isinstance(j, dict) and isinstance(j.get("status"), int):
            s, porque = j["status"], "; ".join(str(x) for x in j.get("reasons") or [] if x)
            if s == 0:
                return "livre", "O Registro.br diz que está disponível."
            if s == 2:
                return "ocupado", "Esse domínio já está registrado."
            if s == 3:
                return "ocupado", f"O Registro.br não libera esse nome{': ' + porque if porque else ''}."
            if s == 1:
                return "incerto", "Alguém já pediu esse domínio e o pedido ainda está em análise no Registro.br."
            if s in (5, 6, 7, 9):
                return "incerto", "Esse domínio está sendo liberado pelo Registro.br. Vale tentar de novo daqui a alguns dias."
            if s == 4:
                return "incerto", "O Registro.br não aceitou esse nome. Confira como ele foi escrito."
        st, _ = _http(f"https://rdap.registro.br/domain/{ace}")
    else:
        st, _ = _http(f"https://rdap.verisign.com/{host.rsplit('.', 1)[1]}/v1/domain/{ace}")
    if st in (200, 303):
        return "ocupado", "Esse domínio já está registrado."
    if st == 404:
        return "livre", "Não achamos registro desse domínio."
    return "incerto", "O registro não respondeu agora. Tente de novo em alguns minutos."


# answers kept 10 minutes; each consultório asks the registries at most 30 times an hour
CACHE_S = 600
LIMITE_HORA = 30
_cache: dict[str, tuple[float, dict]] = {}
_consultas: dict[str, list[float]] = {}
_trava = threading.Lock()


def verificar(host: str, slug: str) -> dict:
    agora = time.time()
    with _trava:
        for k in [k for k, v in _cache.items() if agora - v[0] >= CACHE_S]:
            del _cache[k]
        if host in _cache:
            return _cache[host][1]
        lista = [t for t in _consultas.get(slug, []) if agora - t < 3600]
        if len(lista) >= LIMITE_HORA:
            raise HTTPException(429, "Você já fez muitas consultas nesta hora. Tente de novo daqui a pouco.")
        _consultas[slug] = lista + [agora]
    if central.slug_do_dominio(_ace(host)):
        situacao, motivo = "ocupado", "Esse domínio já está ligado a uma clínica do Navid."
    else:
        situacao, motivo = _consultar(host)
    r = {"dominio": host, "situacao": situacao, "motivo": motivo, "verificado_em": db.iso(db.now(seconds=True))}
    if situacao != "incerto":  # a registry that didn't answer is asked again next time
        with _trava:
            _cache[host] = (agora, r)
    return r


def _em_cache(host: str) -> dict | None:
    with _trava:
        c = _cache.get(host)
        return c[1] if c and time.time() - c[0] < CACHE_S else None


@router.get("/dominio/verificar")
def verificar_dominio(nome: str = ""):
    host, cat = validar(normalizar(nome))
    return {**verificar(host, auth.slug_atual()), "categoria": cat, "preco": CATEGORIAS[cat], "aviso": AVISO}


# ------------------------------------------------------------------ the psychologist's side: the request to the team
DISPONIVEL = {"livre": "sim", "ocupado": "nao"}


@router.get("/dominio/pedidos")
def meus_pedidos():
    slug = auth.slug_atual()
    rs = central._q("SELECT * FROM pedidos_dominio WHERE slug = ? AND status != 'cancelado' ORDER BY id DESC", slug)
    return {"pedidos": [_pedido(r) for r in rs], "ligados": central.dominios_de(slug)}


@router.post("/dominio/pedidos")
def pedir_dominio(body: dict = Body(...)):
    slug = auth.slug_atual()
    host, _ = validar(normalizar(body.get("dominio") or ""))
    tipo = body.get("tipo") or "comprar"
    if tipo not in ("comprar", "apontar"):
        raise HTTPException(422, "Diga se o Navid compra o domínio ou se você já tem um.")
    alternativas = []
    for a in (body.get("alternativas") or [])[:5]:
        if not str(a or "").strip():
            continue
        h, _ = validar(normalizar(a))
        if h != host and h not in [x["dominio"] for x in alternativas]:
            v = _em_cache(h)
            alternativas.append({"dominio": h, "situacao": v["situacao"] if v else ""})
    contato = str(body.get("contato") or "").strip()[:40]
    if len(re.sub(r"\D", "", contato)) < 10:
        raise HTTPException(422, "Escreva um WhatsApp com DDD para a equipe falar com você.")
    abertos = central._q("SELECT dominio FROM pedidos_dominio WHERE slug = ? AND status IN ('novo', 'andamento')", slug)
    if any(r[0] == host for r in abertos):
        raise HTTPException(409, "Você já tem um pedido aberto para esse domínio.")
    if len(abertos) >= 5:
        raise HTTPException(429, "Você já tem pedidos demais em aberto. Espere a equipe responder.")
    v = _em_cache(host)
    if not v:
        try:
            v = verificar(host, slug)
        except HTTPException:
            v = None  # over the hour's limit: the team checks it by hand
    agora = db.iso(db.now())
    u = auth.eu() or {}
    central._w("INSERT INTO pedidos_dominio (slug, email, dominio, tipo, alternativas, disponivel, contato, observacao, status, criado_em, atualizado_em) "
               "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?, ?)", slug, u.get("email") or "", host, tipo,
               json.dumps(alternativas[:3], ensure_ascii=False), DISPONIVEL.get(v["situacao"], "") if v else "", contato,
               str(body.get("observacao") or "").strip()[:600], agora, agora)
    return meus_pedidos()


@router.delete("/dominio/pedidos/{pid}")
def cancelar_pedido(pid: int):
    r = central._q("SELECT status FROM pedidos_dominio WHERE id = ? AND slug = ?", pid, auth.slug_atual())
    if not r:
        raise HTTPException(404, "Pedido não encontrado.")
    if r[0][0] != "novo":
        raise HTTPException(409, "A equipe já está cuidando desse pedido, então ele não pode mais ser cancelado por aqui.")
    central._w("UPDATE pedidos_dominio SET status = 'cancelado', atualizado_em = ? WHERE id = ?", db.iso(db.now()), pid)
    return meus_pedidos()
