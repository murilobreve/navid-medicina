"""The index shared by every consultório: which consultórios exist, where each one's file is, and
which consultório an e-mail belongs to (so a login needs only the e-mail and the password).

Nothing clinical lives here: patients, notes and payments stay in each consultório's own file."""

import hashlib
import os
import re
import secrets
import sqlite3
import unicodedata
from datetime import datetime, time, timedelta
from pathlib import Path

from . import db

SCHEMA = """
CREATE TABLE IF NOT EXISTS consultorios (
  slug TEXT PRIMARY KEY,
  caminho TEXT NOT NULL,
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contas (
  email TEXT NOT NULL COLLATE NOCASE,
  slug TEXT NOT NULL REFERENCES consultorios(slug) ON DELETE CASCADE,
  papel TEXT NOT NULL,
  PRIMARY KEY (email, slug)
);
CREATE TABLE IF NOT EXISTS apelidos (
  antigo TEXT PRIMARY KEY,
  slug TEXT NOT NULL REFERENCES consultorios(slug) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS admins (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  senha TEXT NOT NULL DEFAULT '',          -- a password of its own (the built-in admin); '' = the consultório's password
  embutido INTEGER NOT NULL DEFAULT 0,
  concedido_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessoes (
  token TEXT PRIMARY KEY,                  -- sha256 of the cookie's token
  email TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS acessos (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  email TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  papel TEXT NOT NULL DEFAULT '',          -- psi, pac, admin; '' when the password didn't match
  ok INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT '',             -- shortened: the network, not the device
  agente TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS acessos_quando ON acessos(quando);
CREATE TABLE IF NOT EXISTS ia_uso (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  recurso TEXT NOT NULL,
  modelo TEXT NOT NULL,
  entrada INTEGER NOT NULL DEFAULT 0,
  saida INTEGER NOT NULL DEFAULT 0,
  cache_leitura INTEGER NOT NULL DEFAULT 0,
  cache_escrita INTEGER NOT NULL DEFAULT 0,
  custo_usd REAL NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL,
  erro TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ia_uso_slug ON ia_uso(slug, recurso, quando);
CREATE TABLE IF NOT EXISTS ia_creditos (
  slug TEXT PRIMARY KEY,
  extra INTEGER NOT NULL DEFAULT 0,        -- requests the team gave beyond the free month's
  atualizado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dominios (
  host TEXT PRIMARY KEY COLLATE NOCASE,    -- consultoriohelena.com.br, already pointed at Navid
  slug TEXT NOT NULL REFERENCES consultorios(slug) ON DELETE CASCADE,
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assinaturas (
  slug TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'basico',
  gratis_ate TEXT NOT NULL,                -- the free month ends here
  pago_ate TEXT,                           -- paid through this day (the team confirms each payment)
  isento INTEGER NOT NULL DEFAULT 0,       -- Navid's own team and tests: never blocked
  atualizado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pagamentos (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  valor REAL NOT NULL,
  meses INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'informado', -- informado (the psychologist says it was paid), confirmado, recusado
  informado_em TEXT NOT NULL,
  resolvido_em TEXT,
  por TEXT NOT NULL DEFAULT '',            -- the admin who confirmed or refused
  observacao TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS codigos (
  id INTEGER PRIMARY KEY,
  finalidade TEXT NOT NULL,                -- cadastro (the new account's e-mail and phone) or entrar (a new device)
  canal TEXT NOT NULL,                     -- email or celular
  destino TEXT NOT NULL,
  codigo TEXT NOT NULL,                    -- sha256 of the six digits
  ref TEXT NOT NULL DEFAULT '',            -- what the code unlocks: the pending sign-up's or login's token hash
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  usado_em TEXT
);
CREATE INDEX IF NOT EXISTS codigos_ref ON codigos(ref);
CREATE TABLE IF NOT EXISTS dispositivos (
  token TEXT PRIMARY KEY,                  -- sha256 of the "trust this device" cookie
  email TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS celulares (
  celular TEXT PRIMARY KEY,                -- one free month per phone: confirmed at sign-up
  email TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  verificado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pedidos_dominio (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  dominio TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'comprar',    -- comprar (Navid buys it) or apontar (they already have it)
  alternativas TEXT NOT NULL DEFAULT '[]',
  disponivel TEXT NOT NULL DEFAULT '',     -- sim, nao or '' (not checked)
  contato TEXT NOT NULL DEFAULT '',
  observacao TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'novo',     -- novo, andamento, concluido, recusado, cancelado
  resposta TEXT NOT NULL DEFAULT '',       -- what the team tells the psychologist
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
-- IA: pedidos comprados (app/creditos.py)

-- migração (app/migracao.py)

"""

# addresses no consultório can take: Navid's own pages and the subdomains a site needs
RESERVADOS = {"www", "app", "api", "admin", "administrador", "mail", "email", "smtp", "ftp", "suporte", "ajuda", "blog", "status",
              "entrar", "criar", "sobre", "navid", "paciente", "pacientes", "static", "assets", "cdn", "dev", "teste", "root",
              "psicologo", "psicologa", "consultorio", "clinica", "login", "conta", "pagamento", "pix"}
FORMATO = re.compile(r"[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]")

_conn: sqlite3.Connection | None = None


def _c() -> sqlite3.Connection:
    global _conn
    with db._lock:
        if _conn is None:
            _conn = db.abrir(db.pasta() / "navid.db")
            _conn.executescript(SCHEMA)
        return _conn


def close() -> None:
    global _conn
    with db._lock:
        if _conn is not None:
            _conn.close()
            _conn = None


def _q(sql: str, *args) -> list[sqlite3.Row]:
    with db._lock:
        return _c().execute(sql, args).fetchall()


def _w(sql: str, *args) -> None:
    with db._lock:
        _c().execute(sql, args)


def _n(sql: str, *args) -> int:
    """A write that says how many rows it changed: a guard in the WHERE makes it happen only once."""
    with db._lock:
        return _c().execute(sql, args).rowcount


def caminho(slug: str | None) -> Path | None:
    if not slug or not re.fullmatch(r"[a-z0-9-]{1,60}", slug):
        return None
    r = _q("SELECT caminho FROM consultorios WHERE slug = ?", slug) or _q(
        "SELECT c.caminho FROM apelidos a JOIN consultorios c ON c.slug = a.slug WHERE a.antigo = ?", slug)
    return Path(r[0][0]) if r else None


def canonico(slug: str | None) -> str | None:
    """The consultório's current address, also from one it had before (old links and old cookies keep working)."""
    if not slug or not re.fullmatch(r"[a-z0-9-]{1,60}", slug):
        return None
    r = _q("SELECT slug FROM consultorios WHERE slug = ?", slug) or _q("SELECT slug FROM apelidos WHERE antigo = ?", slug)
    return r[0][0] if r else None


def disponivel(slug: str, de: str | None = None) -> str | None:
    """None when the address can be taken (by `de`, the consultório changing its own); otherwise why not."""
    if not FORMATO.fullmatch(slug or ""):
        return "Use de 3 a 40 letras minúsculas, números e hífen, sem hífen no começo ou no fim."
    if "--" in slug:
        return "Não use dois hífens seguidos."
    if slug in RESERVADOS:
        return "Esse endereço é reservado. Escolha outro."
    dono = canonico(slug)
    if dono and dono != de:
        return "Esse endereço já é de outro consultório."
    return None


def renomear(antigo: str, novo: str) -> None:
    """The consultório moves to a new address; the old one becomes an alias that leads to it."""
    with db._lock:
        c = _c()
        c.execute("BEGIN")
        try:
            c.execute("PRAGMA defer_foreign_keys = ON")  # parent and children change together; checked at COMMIT
            c.execute("DELETE FROM apelidos WHERE antigo = ?", (novo,))  # taking back an address it had before
            c.execute("UPDATE consultorios SET slug = ? WHERE slug = ?", (novo, antigo))
            c.execute("UPDATE contas SET slug = ? WHERE slug = ?", (novo, antigo))
            c.execute("UPDATE apelidos SET slug = ? WHERE slug = ?", (novo, antigo))
            c.execute("UPDATE dominios SET slug = ? WHERE slug = ?", (novo, antigo))
            for t in ("ia_uso", "ia_creditos", "pedidos_dominio", "assinaturas", "pagamentos", "celulares", "acessos"):  # its history, plan and credits follow it
                c.execute(f"UPDATE {t} SET slug = ? WHERE slug = ?", (novo, antigo))
            c.execute("INSERT OR REPLACE INTO apelidos (antigo, slug) VALUES (?, ?)", (antigo, novo))
            c.execute("COMMIT")
        except Exception:
            c.execute("ROLLBACK")
            raise


def todos() -> list[tuple[str, Path]]:
    return [(r[0], Path(r[1])) for r in _q("SELECT slug, caminho FROM consultorios ORDER BY criado_em")]


def registrar(slug: str, caminho_: Path) -> None:
    _w("INSERT OR IGNORE INTO consultorios (slug, caminho, criado_em) VALUES (?, ?, ?)", slug, str(caminho_), db.iso(db.now()))


def conta(email: str, slug: str, papel: str) -> None:
    _w("INSERT OR REPLACE INTO contas (email, slug, papel) VALUES (?, ?, ?)", email.lower(), slug, papel)


def tirar_conta(email: str, slug: str) -> None:
    _w("DELETE FROM contas WHERE email = ? AND slug = ?", email.lower(), slug)


def consultorios_do_email(email: str) -> list[str]:
    return [r[0] for r in _q("SELECT slug FROM contas WHERE email = ? ORDER BY papel = 'psi' DESC", email.lower())]


def psi_existe(email: str) -> bool:
    return bool(_q("SELECT 1 FROM contas WHERE email = ? AND papel = 'psi'", email.lower()))


def novo_slug(nome: str) -> str:
    """"Consultório Helena Duarte" -> "helena-duarte"; a number at the end when it is taken."""
    base = unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode().lower()
    base = re.sub(r"\b(consultorio|psicologia|psicologa|psicologo|dra?|clinica)\b", " ", base)
    base = re.sub(r"[^a-z0-9]+", "-", base).strip("-")[:40] or "consultorio"
    slug, n = base, 2
    while slug in RESERVADOS or canonico(slug):
        slug, n = f"{base}-{n}", n + 1
    return slug


# ------------------------------------------------------------------ Navid's own team: the admin area
# The built-in admin. The password is kept only as its scrypt hash (auth.hash_senha's format); NAVID_ADMIN_EMAIL and
# NAVID_ADMIN_SENHA_HASH replace them on a server of its own. The admin changes the password in the admin area.
ADMIN_EMAIL = (os.environ.get("NAVID_ADMIN_EMAIL") or "murilo_breve@hotmail.com").strip().lower()
ADMIN_SENHA_HASH = os.environ.get("NAVID_ADMIN_SENHA_HASH") or \
    "scrypt$5c7013aa5305d8e0ed92ae2278b0b4ee$3bb1643dd3388f8b08cb69860622cd5f4ca8d2cc31b179bff9bca010026a7992"
ADMIN_SESSAO_HORAS = 12


def garantir_admin_embutido() -> None:
    _w("INSERT OR IGNORE INTO admins (email, senha, embutido, concedido_por, criado_em) VALUES (?, ?, 1, 'Navid', ?)",
       ADMIN_EMAIL, ADMIN_SENHA_HASH, db.iso(db.now()))


def admin(email: str) -> dict | None:
    r = _q("SELECT email, senha, embutido, concedido_por, criado_em FROM admins WHERE email = ?", (email or "").strip().lower())
    return dict(r[0]) if r else None


def admins() -> list[dict]:
    return [dict(r) for r in _q("SELECT email, embutido, concedido_por, criado_em, senha != '' AS senha_propria FROM admins ORDER BY embutido DESC, criado_em")]


def dar_admin(email: str, por: str) -> None:
    _w("INSERT OR IGNORE INTO admins (email, senha, embutido, concedido_por, criado_em) VALUES (?, '', 0, ?, ?)",
       email.strip().lower(), por, db.iso(db.now()))


def tirar_admin(email: str) -> bool:
    """False for the built-in admin, who always stays."""
    with db._lock:
        cur = _c().execute("DELETE FROM admins WHERE email = ? AND embutido = 0", (email.strip().lower(),))
        if cur.rowcount:
            _c().execute("DELETE FROM admin_sessoes WHERE email = ?", (email.strip().lower(),))
        return bool(cur.rowcount)


def senha_admin(email: str, hash_: str) -> None:
    _w("UPDATE admins SET senha = ? WHERE email = ?", hash_, email.strip().lower())


def _h(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def nova_sessao_admin(email: str) -> str:
    token = secrets.token_urlsafe(32)
    agora = db.now()
    _w("INSERT INTO admin_sessoes (token, email, criado_em, expira_em) VALUES (?, ?, ?, ?)",
       _h(token), email.strip().lower(), db.iso(agora), db.iso(agora + timedelta(hours=ADMIN_SESSAO_HORAS)))
    return token


def sessao_admin(token: str | None) -> str | None:
    """The admin's e-mail for a valid admin cookie (and still an admin), else None."""
    if not token:
        return None
    r = _q("SELECT s.email FROM admin_sessoes s JOIN admins a ON a.email = s.email WHERE s.token = ? AND s.expira_em > ?",
           _h(token), db.iso(db.now()))
    return r[0][0] if r else None


def sair_admin(token: str | None) -> None:
    if token:
        _w("DELETE FROM admin_sessoes WHERE token = ?", _h(token))


def limpar_central() -> None:
    """Expired admin logins and codes, and access records older than a year. Run once a day."""
    agora = db.now()
    _w("DELETE FROM admin_sessoes WHERE expira_em <= ?", db.iso(agora))
    _w("DELETE FROM codigos WHERE expira_em <= ?", db.iso(agora - timedelta(days=1)))
    _w("DELETE FROM dispositivos WHERE expira_em <= ?", db.iso(agora))
    _w("DELETE FROM acessos WHERE quando < ?", db.iso(agora - timedelta(days=365)))


# ------------------------------------------------------------------ who came in, and when
def registrar_acesso(email: str, slug: str, papel: str, ok: bool, ip: str = "", agente: str = "") -> None:
    _w("INSERT INTO acessos (quando, email, slug, papel, ok, ip, agente) VALUES (?, ?, ?, ?, ?, ?, ?)",
       db.iso(db.now(seconds=True)), (email or "").strip().lower()[:200], slug or "", papel or "", int(bool(ok)), ip[:60], agente[:160])


# ------------------------------------------------------------------ AI: what each call cost, and the free month's requests
GRATIS_DIAS = 30
IA_GRATIS = 5  # personalization requests in the free month


def registrar_ia(slug: str, recurso: str, modelo: str, entrada: int = 0, saida: int = 0, cache_leitura: int = 0,
                 cache_escrita: int = 0, custo_usd: float = 0.0, ok: bool = True, erro: str = "") -> None:
    _w("INSERT INTO ia_uso (quando, slug, recurso, modelo, entrada, saida, cache_leitura, cache_escrita, custo_usd, ok, erro) "
       "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", db.iso(db.now(seconds=True)), slug or "", recurso, modelo, int(entrada), int(saida),
       int(cache_leitura), int(cache_escrita), round(float(custo_usd), 6), int(bool(ok)), (erro or "")[:300])


def ia_nao_contar(slug: str, recurso: str, erro: str) -> None:
    """The last answer of this kind came back unusable: its cost stays in the admin, out of the month's requests."""
    _w("UPDATE ia_uso SET ok = 0, erro = ? WHERE id = (SELECT MAX(id) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1)",
       erro[:300], slug or "", recurso)


def criado_em(slug: str) -> str | None:
    r = _q("SELECT criado_em FROM consultorios WHERE slug = ?", slug)
    return r[0][0] if r else None


def cota_ia(slug: str, recurso: str = "personalizacao") -> dict:
    """The requests left: the free month's IA_GRATIS (usable only during that month, the plan's own: a consultório
    from before plans gets them with its month) plus what the team gave (any time). Only requests that worked count."""
    fim = assinatura(slug)["gratis_ate"]
    no_mes = _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 AND quando < ?", slug, recurso, fim)[0][0]
    total = _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1", slug, recurso)[0][0]
    extra = (_q("SELECT extra FROM ia_creditos WHERE slug = ?", slug) or [[0]])[0][0]
    usados_gratis = min(no_mes, IA_GRATIS)
    no_mes_gratis = db.iso(db.now()) < fim
    restantes = (IA_GRATIS - usados_gratis if no_mes_gratis else 0) + max(0, extra - (total - usados_gratis))
    return {"usados": total, "gratis": IA_GRATIS, "gratis_ate": fim, "no_mes_gratis": no_mes_gratis, "extra": extra, "restantes": restantes,
            "usados_extra": total - usados_gratis}


def ia_no_mes(slug: str, recurso: str) -> int:
    """The requests of this kind that worked in the current calendar month."""
    inicio = db.now().strftime("%Y-%m-01")
    return _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 AND quando >= ?", slug, recurso, inicio)[0][0]


def dar_creditos_ia(slug: str, n: int) -> None:
    """`extra` is everything the team ever gave. Taking some back never goes below what was already spent of it,
    so a later gift is never swallowed by an old deficit."""
    with db._lock:
        c = cota_ia(slug)
        novo = c["extra"] + int(n) if n >= 0 else max(c["usados_extra"], c["extra"] + int(n))
        _w("INSERT INTO ia_creditos (slug, extra, atualizado_em) VALUES (?, ?, ?) "
           "ON CONFLICT(slug) DO UPDATE SET extra = excluded.extra, atualizado_em = excluded.atualizado_em",
           slug, max(0, novo), db.iso(db.now()))


# ------------------------------------------------------------------ the consultório at a domain of its own
def slug_do_dominio(host: str) -> str | None:
    r = _q("SELECT slug FROM dominios WHERE host = ?", (host or "").strip().lower().removeprefix("www."))
    return r[0][0] if r else None


def ligar_dominio(host: str, slug: str) -> None:
    _w("INSERT OR REPLACE INTO dominios (host, slug, criado_em) VALUES (?, ?, ?)", host.strip().lower().removeprefix("www."), slug, db.iso(db.now()))


def desligar_dominio(host: str) -> None:
    _w("DELETE FROM dominios WHERE host = ?", host.strip().lower().removeprefix("www."))


def dominios_de(slug: str) -> list[str]:
    return [r[0] for r in _q("SELECT host FROM dominios WHERE slug = ? ORDER BY criado_em", slug)]


# ------------------------------------------------------------------ the plan: a free month, then the Plano Básico
PLANOS = {"basico": {"nome": "Plano Básico", "preco": 49.90}}


def _ultimo_minuto(d: datetime) -> datetime:
    """Periods end with their last day, never in the middle of it (nor of a session)."""
    return datetime.combine(d.date(), time(23, 59))


def iniciar_assinatura(slug: str, plano: str = "basico") -> None:
    """A new consultório: the free month starts now and lasts 30 more whole days. A consultório from before plans
    existed gets its month from the first time it is asked about, so nobody is blocked the day this arrives."""
    agora = db.now()
    _w("INSERT OR IGNORE INTO assinaturas (slug, plano, gratis_ate, atualizado_em) VALUES (?, ?, ?, ?)",
       slug, plano, db.iso(_ultimo_minuto(agora + timedelta(days=GRATIS_DIAS))), db.iso(agora))


def assinatura(slug: str) -> dict:
    """gratis (in the free month), ativo (paid) or bloqueado (the psychologist's area waits for a payment)."""
    if not _q("SELECT 1 FROM assinaturas WHERE slug = ?", slug):
        iniciar_assinatura(slug)
    a = dict(_q("SELECT plano, gratis_ate, pago_ate, isento FROM assinaturas WHERE slug = ?", slug)[0])
    agora = db.iso(db.now())
    if a["isento"]:
        status, ate = "ativo", None
    elif a["pago_ate"] and agora < a["pago_ate"]:
        status, ate = "ativo", a["pago_ate"]
    elif agora < a["gratis_ate"]:
        status, ate = "gratis", a["gratis_ate"]
    else:
        status, ate = "bloqueado", None
    dias = max(0, (datetime.fromisoformat(ate).date() - db.now().date()).days) if ate else None  # 0: the last day is today
    info = _q("SELECT id, informado_em FROM pagamentos WHERE slug = ? AND status = 'informado' ORDER BY id DESC LIMIT 1", slug)
    plano = PLANOS.get(a["plano"], PLANOS["basico"])
    return {**a, "isento": bool(a["isento"]), "status": status, "ate": ate, "dias": dias, "nome": plano["nome"], "preco": plano["preco"],
            "pagamento_informado": dict(info[0]) if info else None}


def informar_pagamento(slug: str, meses: int = 1, observacao: str = "") -> int | None:
    """None when a notice is already waiting for the team (two clicks never become two payments)."""
    a = assinatura(slug)
    with db._lock:
        if _q("SELECT 1 FROM pagamentos WHERE slug = ? AND status = 'informado'", slug):
            return None
        cur = _c().execute("INSERT INTO pagamentos (slug, valor, meses, status, informado_em, observacao) VALUES (?, ?, ?, 'informado', ?, ?)",
                           (slug, round(PLANOS.get(a["plano"], PLANOS["basico"])["preco"] * meses, 2), meses, db.iso(db.now()), observacao[:300]))
        return cur.lastrowid


def resolver_pagamento(pid: int, confirmar: bool, por: str, observacao: str = "") -> dict | None:
    """Confirmed: the plan is paid through one more month per month paid, counted from today or from the end
    of what was already paid, whichever is later."""
    with db._lock:  # two clicks on "Confirmar" extend the plan once
        r = _q("SELECT * FROM pagamentos WHERE id = ? AND status = 'informado'", pid)
        if not r:
            return None
        p = dict(r[0])
        agora = db.now()
        if not _n("UPDATE pagamentos SET status = ?, resolvido_em = ?, por = ?, observacao = CASE WHEN ? != '' THEN ? ELSE observacao END "
                  "WHERE id = ? AND status = 'informado'",
                  "confirmado" if confirmar else "recusado", db.iso(agora), por, observacao, observacao[:300], pid):
            return None
        if confirmar:
            estender_pago(p["slug"], 30 * p["meses"])
    return p


def estender_pago(slug: str, dias: int) -> None:
    a = assinatura(slug)
    agora = db.now()
    # paid during the free month: the paid month starts when the free one ends
    base = max([agora, datetime.fromisoformat(a["gratis_ate"])] + ([datetime.fromisoformat(a["pago_ate"])] if a["pago_ate"] else []))
    _w("UPDATE assinaturas SET pago_ate = ?, atualizado_em = ? WHERE slug = ?", db.iso(_ultimo_minuto(base + timedelta(days=dias))), db.iso(agora), slug)


def estender_gratis(slug: str, dias: int) -> None:
    a = assinatura(slug)
    agora = db.now()
    base = max(agora, datetime.fromisoformat(a["gratis_ate"]))
    _w("UPDATE assinaturas SET gratis_ate = ?, atualizado_em = ? WHERE slug = ?", db.iso(_ultimo_minuto(base + timedelta(days=dias))), db.iso(agora), slug)


def isentar(slug: str, isento: bool) -> None:
    assinatura(slug)
    _w("UPDATE assinaturas SET isento = ?, atualizado_em = ? WHERE slug = ?", int(bool(isento)), db.iso(db.now()), slug)


# ------------------------------------------------------------------ IA: pedidos comprados (app/creditos.py)


# ------------------------------------------------------------------ migração (app/migracao.py)
