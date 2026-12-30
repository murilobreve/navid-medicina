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
CREATE TABLE IF NOT EXISTS whatsapp_msgs (
  wamid TEXT PRIMARY KEY,                  -- a template sent by whatsapp.py: the answers and statuses find their consultório
  slug TEXT NOT NULL,
  outbox_id INTEGER NOT NULL,
  chave TEXT NOT NULL,                     -- the patient's number, the same with or without the ninth digit
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_msgs_chave ON whatsapp_msgs(chave, criado_em);
CREATE TABLE IF NOT EXISTS whatsapp_contatos (
  chave TEXT PRIMARY KEY,                  -- the "this number only sends reminders" answer, once a day per number
  respondido_em TEXT
);
CREATE TABLE IF NOT EXISTS backups (
  dia TEXT PRIMARY KEY,                    -- the night's copy outside Fly (backup.py)
  ok INTEGER NOT NULL,
  tentado_em REAL NOT NULL,                -- unix time of the last try: a failure tries again an hour later
  tamanho INTEGER NOT NULL DEFAULT 0,
  erro TEXT NOT NULL DEFAULT ''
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
CREATE TABLE IF NOT EXISTS ia_compras (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  recurso TEXT NOT NULL,                   -- the AI feature the requests are for (site, artigo, sessao...)
  qtd INTEGER NOT NULL,
  valor REAL NOT NULL,                     -- R$, the package's price on the day it was bought
  custo_usd REAL NOT NULL DEFAULT 0,       -- the AI's average cost per request then (US$): the admin area's margin
  dolar REAL NOT NULL DEFAULT 0,           -- the exchange rate then
  status TEXT NOT NULL DEFAULT 'informado', -- informado (the psychologist says it was paid), confirmado, recusado
  informado_em TEXT NOT NULL,
  resolvido_em TEXT,
  por TEXT NOT NULL DEFAULT '',            -- the admin who confirmed or refused
  observacao TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ia_compras_slug ON ia_compras(slug, recurso, status);
-- one purchase waiting for the team per feature: two clicks never become two notices
CREATE UNIQUE INDEX IF NOT EXISTS ia_compras_pendente ON ia_compras(slug, recurso) WHERE status = 'informado';
CREATE TABLE IF NOT EXISTS ia_dados (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL,
  recurso TEXT NOT NULL,
  qtd INTEGER NOT NULL,                    -- given by the team; negative: taken back (never more than was left)
  quando TEXT NOT NULL,
  por TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ia_dados_slug ON ia_dados(slug, recurso);
CREATE INDEX IF NOT EXISTS ia_uso_recurso ON ia_uso(recurso, quando);  -- the average cost per feature (the price)
CREATE INDEX IF NOT EXISTS ia_uso_quando ON ia_uso(quando);  -- the admin's spending by period, day and hour
-- what Navid's team did in the admin area: who, when, to which clinic, and what it was before and after
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  admin TEXT NOT NULL,
  acao TEXT NOT NULL,                      -- in words: "Estendeu o grátis em 7 dias"
  slug TEXT NOT NULL DEFAULT '',
  alvo TEXT NOT NULL DEFAULT '',           -- the account, domain or payment it touched
  antes TEXT NOT NULL DEFAULT '',
  depois TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS admin_log_slug ON admin_log(slug, id);
-- the free requests that held in each period of a feature (where its bought ones begin), kept at each request: a later
-- change of NAVID_IA_*_MES never rewrites a month, over or not, nor takes back or gives back the bought requests it spent
CREATE TABLE IF NOT EXISTS ia_gratis (
  slug TEXT NOT NULL,
  recurso TEXT NOT NULL,
  periodo TEXT NOT NULL,                   -- 2026-10, or 'sempre'
  gratis INTEGER NOT NULL,
  PRIMARY KEY (slug, recurso, periodo)
);
-- the prices per request each consultório's screens showed, by day: "Já paguei" with a price that changed meanwhile is
-- taken only when the screen really offered it
CREATE TABLE IF NOT EXISTS ia_precos_vistos (
  slug TEXT NOT NULL,
  recurso TEXT NOT NULL,
  preco REAL NOT NULL,                     -- R$ per request
  dia TEXT NOT NULL,                       -- 2026-10-19
  PRIMARY KEY (slug, recurso, preco, dia)
);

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
            for t, col, tipo in COLUNAS_NOVAS:
                if col not in {r[1] for r in _conn.execute(f"PRAGMA table_info({t})")}:
                    _conn.execute(f"ALTER TABLE {t} ADD COLUMN {col} {tipo}")
        return _conn


# columns that came after their table: an index from before gets them on opening
COLUNAS_NOVAS = [
    ("acessos", "motivo", "TEXT NOT NULL DEFAULT ''"),  # why a login failed: senha, codigo, bloqueado ('' = the password, before this)
]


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
        return "Esse endereço já é de outra clínica."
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
            for t in ("ia_uso", "ia_creditos", "pedidos_dominio", "assinaturas", "pagamentos", "celulares", "acessos",
                      "ia_compras", "ia_dados", "ia_gratis", "ia_precos_vistos", "admin_log"):  # its history, plan and credits follow it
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


def tem_conta(email: str) -> bool:
    """Any account under this e-mail, psychologist's or patient's, in any consultório."""
    return bool(_q("SELECT 1 FROM contas WHERE email = ?", email.lower()))


def psi_existe(email: str) -> bool:
    return bool(_q("SELECT 1 FROM contas WHERE email = ? AND papel = 'psi'", email.lower()))


def equipe_existe(email: str) -> bool:
    """A member of some consultório's team (equipe.py): that e-mail is theirs only."""
    return bool(_q("SELECT 1 FROM contas WHERE email = ? AND papel = 'equipe'", email.lower()))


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
ADMIN_SENHA_CODIGO = "scrypt$5c7013aa5305d8e0ed92ae2278b0b4ee$3bb1643dd3388f8b08cb69860622cd5f4ca8d2cc31b179bff9bca010026a7992"
ADMIN_SENHA_HASH = os.environ.get("NAVID_ADMIN_SENHA_HASH") or ADMIN_SENHA_CODIGO
ADMIN_SESSAO_HORAS = 12


def garantir_admin_embutido() -> None:
    _w("INSERT OR IGNORE INTO admins (email, senha, embutido, concedido_por, criado_em) VALUES (?, ?, 1, 'Navid', ?)",
       ADMIN_EMAIL, ADMIN_SENHA_HASH, db.iso(db.now()))
    # a server that started before NAVID_ADMIN_SENHA_HASH was set: the password from the code gives way to it
    # (a password the admin changed in the admin area stays)
    _w("UPDATE admins SET senha = ? WHERE email = ? AND embutido = 1 AND senha = ?", ADMIN_SENHA_HASH, ADMIN_EMAIL, ADMIN_SENHA_CODIGO)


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
    _w("DELETE FROM whatsapp_msgs WHERE criado_em < ?", db.iso(agora - timedelta(days=60)))  # answers come within days


# ------------------------------------------------------------------ who came in, and when
MOTIVOS_ACESSO = ("senha", "codigo", "bloqueado")  # the password, the second step's code, too many tries (a 429)


def registrar_acesso(email: str, slug: str, papel: str, ok: bool, ip: str = "", agente: str = "", motivo: str = "") -> None:
    """A login, right or wrong. A wrong one by an e-mail that has an account says whose (the team sees a psychologist
    whose password is being tried apart from a typo of an unknown e-mail)."""
    email = (email or "").strip().lower()[:200]
    if not ok and not papel:
        r = _q("SELECT papel FROM contas WHERE email = ? ORDER BY papel = 'psi' DESC LIMIT 1", email)
        papel = r[0][0] if r else ("admin" if admin(email) else "")
    _w("INSERT INTO acessos (quando, email, slug, papel, ok, ip, agente, motivo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
       db.iso(db.now(seconds=True)), email, slug or "", papel or "", int(bool(ok)), ip[:60], agente[:160],
       motivo if not ok and motivo in MOTIVOS_ACESSO else "")


# ------------------------------------------------------------------ what the team did in the admin area
def registrar_admin(por: str, acao: str, slug: str = "", alvo: str = "", antes: str = "", depois: str = "") -> None:
    _w("INSERT INTO admin_log (quando, admin, acao, slug, alvo, antes, depois) VALUES (?, ?, ?, ?, ?, ?, ?)",
       db.iso(db.now(seconds=True)), (por or "").strip().lower(), acao[:300], slug or "", (alvo or "")[:200], str(antes)[:300], str(depois)[:300])


def log_admin(slug: str | None = None, limite: int = 100) -> list[dict]:
    onde, args = ("WHERE slug = ?", (slug,)) if slug else ("", ())
    return [dict(r) for r in _q(f"SELECT * FROM admin_log {onde} ORDER BY id DESC LIMIT ?", *args, max(1, min(500, int(limite))))]


# ------------------------------------------------------------------ AI: what each call cost, and the requests left of each feature
GRATIS_DIAS = 30
IA_GRATIS = 5  # free personalization requests, once per consultório (RECURSOS_IA)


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
    """One feature's requests (conta_ia, below) in the shape Personalizar and the admin list have always read. Only
    requests that worked count. `extra` is what the team gave, `usados_extra` what was spent beyond the free ones."""
    c = conta_ia(slug, recurso)
    fim = assinatura(slug)["gratis_ate"]
    return {**c, "gratis_ate": fim, "no_mes_gratis": db.iso(db.now()) < fim, "extra": c["dados"], "usados_extra": c["gastos"]}


def ia_no_mes(slug: str, recurso: str) -> int:
    """The requests of this kind that worked in the current calendar month."""
    inicio = db.now().strftime("%Y-%m-01")
    return _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 AND quando >= ?", slug, recurso, inicio)[0][0]


def dar_creditos_ia(slug: str, n: int, por: str = "") -> None:
    """Personalização requests from the team (dar_pedidos_ia: every feature has its own now)."""
    dar_pedidos_ia(slug, "personalizacao", n, por)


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


def cobranca() -> bool:
    """The plan is charged only with NAVID_COBRANCA=1. Off (the test phase with real psychologists): no price anywhere,
    and no clinic ever waits for a payment."""
    return os.environ.get("NAVID_COBRANCA") == "1"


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
    if not cobranca():  # test phase: every clinic as if exempt
        status, ate, dias = "ativo", None, None
    # isento: what holds now (the test phase exempts everyone); isento_gravado: the team's own switch, kept for when it ends
    return {**a, "isento": bool(a["isento"]) or not cobranca(), "isento_gravado": bool(a["isento"]), "status": status, "ate": ate, "dias": dias,
            "nome": plano["nome"], "preco": plano["preco"], "pagamento_informado": dict(info[0]) if info else None, "cobranca": cobranca()}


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
# What each AI feature gives for free. "mes": every calendar month (the consultório's clock); "sempre": once per
# consultório. Personalização's five are for good: they used to belong to the free month only, so a consultório that
# paid the plan had none. The first import of data with AI is free. A feature not listed gets OUTROS_IA. The env vars
# are the ones the features read, read again on each call. `custo`: US$ per request until there are real numbers.
RECURSOS_IA: dict[str, dict] = {
    "personalizacao": {"nome": "Personalização", "para": "para a personalização", "periodo": "sempre", "gratis": IA_GRATIS, "custo": 0.12},
    "site": {"nome": "Site", "para": "para o site", "periodo": "mes", "gratis": 10, "env": "NAVID_IA_SITE_MES", "custo": 0.10},
    "artigo": {"nome": "Artigos", "para": "para artigos", "periodo": "mes", "gratis": 5, "env": "NAVID_IA_ARTIGOS_MES", "custo": 0.06},
    "sessao": {"nome": "Rascunho da evolução", "para": "para o rascunho da evolução", "periodo": "mes", "gratis": 100,
               "env": "NAVID_IA_SESSOES_MES", "custo": 0.01},
    "migracao": {"nome": "Importação de dados", "para": "para importar dados", "periodo": "sempre", "gratis": 1, "custo": 0.60,
                 "pacotes": (1, 3)},
    "contrato": {"nome": "Importar contrato", "para": "para importar o contrato", "periodo": "mes", "gratis": 3, "custo": 0.08},
    # the documents of the Resolução CFP 06/2019: a draft from the patient's record, or the psychologist's own model (app/documentos_ia.py)
    "documento": {"nome": "Documentos", "para": "para documentos", "periodo": "mes", "gratis": 10, "custo": 0.06},
    # the psychologist's notes in a file (a photographed page, a tablet's PDF) turned into text for a record (app/manuscrito.py)
    "manuscrito": {"nome": "Leitura de anotações", "para": "para ler anotações", "periodo": "mes", "gratis": 30,
                   "env": "NAVID_IA_MANUSCRITO_MES", "custo": 0.03},
    # each message to the AI secretary (app/secretaria.py) is one request, whatever it looked up to answer it
    "secretaria": {"nome": "Secretária", "para": "para a secretária", "periodo": "mes", "gratis": 300, "env": "NAVID_IA_SECRETARIA_MES",
                   "custo": 0.003},
    # a ready PGR read into the company's structure, and the text of an SST document drafted (app/elaborar.py)
    "sst": {"nome": "Documentos de SST", "para": "para documentos de SST", "periodo": "mes", "gratis": 20, "env": "NAVID_IA_SST_MES", "custo": 0.25},
}
OUTROS_IA = {"periodo": "mes", "gratis": 10, "custo": 0.05}
SEM_COTA_IA = {"migracao_extra"}  # helper calls of a request that already counted: only their cost, in the admin area
PACOTES_IA = (5, 10, 30)
AMOSTRAS_IA = 5          # requests that worked in 90 days before their average replaces the default cost
PRECO_MINIMO_IA = 0.50   # R$ per request


def _env_num(nome: str, padrao: float) -> float:
    try:
        return float((os.environ.get(nome) or "").strip().replace(",", ".") or padrao)
    except ValueError:
        return padrao


def dolar() -> float:
    """R$ per US$ (NAVID_DOLAR)."""
    return _env_num("NAVID_DOLAR", 5.50)


def margem_ia() -> float:
    """What Navid keeps on top of the AI's cost (NAVID_IA_MARGEM; 0.5 is 50%)."""
    return max(0.0, _env_num("NAVID_IA_MARGEM", 0.5))


def recurso_ia(recurso: str) -> dict:
    """A feature's name, its free requests and its packages; any feature, listed or not."""
    r = RECURSOS_IA.get(recurso)
    if r is None:
        nome = recurso.replace("_", " ").strip().capitalize() or "IA"
        r = {**OUTROS_IA, "nome": nome, "para": f"para {nome.lower()}"}
    gratis = int(_env_num(r["env"], r["gratis"])) if r.get("env") else r["gratis"]
    return {"recurso": recurso, "nome": r["nome"], "para": r["para"], "periodo": r["periodo"], "gratis": max(0, gratis),
            "pacotes": tuple(r.get("pacotes") or PACOTES_IA), "custo_padrao": r["custo"]}


def recursos_ia(slug: str) -> list[str]:
    """The listed features and any other this consultório used or bought."""
    vistos = [r[0] for r in _q("SELECT recurso FROM ia_uso WHERE slug = ? UNION SELECT recurso FROM ia_compras WHERE slug = ? "
                                "UNION SELECT recurso FROM ia_dados WHERE slug = ?", slug, slug, slug)]
    return list(RECURSOS_IA) + sorted(r for r in vistos if r not in RECURSOS_IA and r not in SEM_COTA_IA)


def _periodo(quando: str, periodo: str) -> str:
    return quando[:7] if periodo == "mes" else "sempre"


def _gratis_do_mes(fixo: int | None, gratis: int, usados: int) -> int:
    """Where the current month's free requests end and the bought ones begin, when the setting is `gratis` now and the
    month's last request was made under `fixo`. A lower setting counts from the next request on (the requests already
    made stay free); a higher one counts while the month has spent no bought request. Either way a change of the
    setting never takes a bought request away, nor gives one back, and the month closes as the screen showed it."""
    if fixo is None:
        return gratis
    if gratis >= fixo:
        return gratis if usados <= fixo else fixo
    return max(gratis, min(fixo, usados))


def _gratis_por_periodo(slug: str, recurso: str, gratis: int, periodo: str, usados: int | None = None) -> tuple[str, dict[str, int], int]:
    """The current period, the free count of each one (where its bought requests begin) and the free count the screen
    shows now. A month that is over keeps the one it had (ia_gratis); the current month follows a change of the
    setting as _gratis_do_mes says. A feature given once for good never gives less than it already gave (a smaller
    free count set later is for the consultórios that come next)."""
    atual = _periodo(db.iso(db.now()), periodo)
    fixos = dict(_q("SELECT periodo, gratis FROM ia_gratis WHERE slug = ? AND recurso = ?", slug, recurso))
    if periodo == "sempre":
        fixos[atual] = max(fixos.get(atual, 0), gratis)
        return atual, fixos, fixos[atual]
    if usados is None:
        usados = _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 AND substr(quando, 1, 7) = ?", slug, recurso, atual)[0][0]
    fixos[atual] = _gratis_do_mes(fixos.get(atual), gratis, usados)
    return atual, fixos, min(gratis, fixos[atual])


def fixar_gratis_ia(slug: str, recurso: str, gratis: int | None = None) -> None:
    """A request goes out under this period's free count (ia.gerar_json): it is kept, so a later change of the env var
    never rewrites this month once it is over, nor moves its bought requests (_gratis_do_mes). The months from before
    ia_gratis existed keep the count they were read with until now."""
    r = recurso_ia(recurso)
    g = r["gratis"] if gratis is None else max(0, int(gratis))
    atual, fixos, _ = _gratis_por_periodo(slug, recurso, g, r["periodo"])
    with db._lock:
        c = _c()
        if r["periodo"] == "mes":
            c.execute("INSERT OR IGNORE INTO ia_gratis (slug, recurso, periodo, gratis) SELECT DISTINCT ?, ?, substr(quando, 1, 7), ? "
                      "FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 AND quando < ?", (slug, recurso, g, slug, recurso, atual))
        c.execute("INSERT INTO ia_gratis (slug, recurso, periodo, gratis) VALUES (?, ?, ?, ?) "
                  "ON CONFLICT (slug, recurso, periodo) DO UPDATE SET gratis = excluded.gratis", (slug, recurso, atual, fixos[atual]))


def _contas_ia(slug: str, recurso: str, gratis: int, periodo: str) -> dict:
    """Computed from the history alone, never from a counter that can drift: period by period, the requests beyond the
    free ones of that period spend what was bought or given until then. A period that went over with nothing to spend
    takes nothing from a later purchase."""
    chave = "substr(quando, 1, 7)" if periodo == "mes" else "'sempre'"
    uso = dict(_q(f"SELECT {chave}, COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND ok = 1 GROUP BY 1", slug, recurso))
    atual, fixos, mostrado = _gratis_por_periodo(slug, recurso, gratis, periodo, uso.get(_periodo(db.iso(db.now()), periodo), 0))
    comprados: dict[str, int] = {}
    dados: dict[str, int] = {}
    for quando, qtd in _q("SELECT resolvido_em, qtd FROM ia_compras WHERE slug = ? AND recurso = ? AND status = 'confirmado'", slug, recurso):
        k = _periodo(quando or "", periodo)
        comprados[k] = comprados.get(k, 0) + qtd
    linhas = list(_q("SELECT quando, qtd FROM ia_dados WHERE slug = ? AND recurso = ?", slug, recurso))
    if recurso == "personalizacao":  # what the team gave before each feature had requests of its own to give
        linhas += _q("SELECT atualizado_em, extra FROM ia_creditos WHERE slug = ? AND extra != 0", slug)
    for quando, qtd in linhas:
        k = _periodo(quando, periodo)
        dados[k] = dados.get(k, 0) + qtd
    saldo = gastos = 0
    for p in sorted(set(uso) | set(comprados) | set(dados)):
        saldo = max(0, saldo + comprados.get(p, 0) + dados.get(p, 0))
        g = min(saldo, max(0, uso.get(p, 0) - fixos.get(p, gratis)))
        saldo, gastos = saldo - g, gastos + g
    return {"usados": uso.get(atual, 0), "gratis": mostrado, "creditos": saldo, "comprados": sum(comprados.values()),
            "dados": sum(dados.values()), "gastos": gastos}


def conta_ia(slug: str, recurso: str, gratis: int | None = None) -> dict:
    """The requests left of one feature: this period's free ones, then the bought and given ones (they never expire).
    `gratis` replaces the feature's own free count (ia.gerar_json's `por_mes`)."""
    r = recurso_ia(recurso)
    c = _contas_ia(slug, recurso, r["gratis"] if gratis is None else max(0, int(gratis)), r["periodo"])
    livres = max(0, c["gratis"] - c["usados"])
    return {"recurso": recurso, "nome": r["nome"], "para": r["para"], "periodo": r["periodo"], "gratis": c["gratis"], "usados": c["usados"],
            "restantes_gratis": livres, "creditos": c["creditos"], "restantes": livres + c["creditos"],
            "comprados": c["comprados"], "dados": c["dados"], "gastos": c["gastos"]}


def custo_medio_ia(recurso: str, dia: datetime | None = None) -> dict:
    """US$ per request: the average of the 90 days before `dia` (today by default, so the price holds still all day)
    once AMOSTRAS_IA requests worked, else the feature's default. An import also carries its helper calls
    (migracao_extra) made by the same consultório on the same day."""
    fim = (dia or db.now()).date()
    ini, ate = (fim - timedelta(days=90)).isoformat(), fim.isoformat()
    n, soma = _q("SELECT COUNT(*), COALESCE(SUM(custo_usd), 0) FROM ia_uso WHERE recurso = ? AND ok = 1 AND quando >= ? AND quando < ?",
                 recurso, ini, ate)[0]
    if recurso == "migracao" and n:
        soma += _q("SELECT COALESCE(SUM(e.custo_usd), 0) FROM ia_uso e WHERE e.recurso = 'migracao_extra' AND e.ok = 1 AND e.quando >= ? "
                   "AND e.quando < ? AND EXISTS (SELECT 1 FROM ia_uso m WHERE m.recurso = 'migracao' AND m.ok = 1 AND m.slug = e.slug "
                   "AND substr(m.quando, 1, 10) = substr(e.quando, 1, 10))", ini, ate)[0][0]
    if n >= AMOSTRAS_IA:
        return {"custo": round(soma / n, 6), "amostras": n, "padrao": False}
    return {"custo": recurso_ia(recurso)["custo_padrao"], "amostras": n, "padrao": True}


def preco_por_custo(custo_usd: float) -> float:
    """R$ per request: the cost in reais plus the margin, rounded up to the next ten cents, never below the minimum."""
    v = round(custo_usd * dolar() * (1 + margem_ia()) * 10, 6)
    return round(max(PRECO_MINIMO_IA, (int(v) + (v > int(v))) / 10), 2)


def preco_ia(recurso: str, dia: datetime | None = None) -> float:
    return preco_por_custo(custo_medio_ia(recurso, dia)["custo"])


def compra_pendente_ia(slug: str, recurso: str) -> dict | None:
    r = _q("SELECT id, qtd, valor, informado_em FROM ia_compras WHERE slug = ? AND recurso = ? AND status = 'informado' ORDER BY id DESC LIMIT 1",
           slug, recurso)
    return dict(r[0]) if r else None


def cota(slug: str, recurso: str, gratis: int | None = None) -> dict:
    """One feature as the screens show it (CotaRecurso in web/src/lib/types.ts): free, used, bought, left, the price
    of one request, the packages and a purchase waiting for the team."""
    c = conta_ia(slug, recurso, gratis)
    preco = preco_ia(recurso)
    _w("INSERT OR IGNORE INTO ia_precos_vistos (slug, recurso, preco, dia) VALUES (?, ?, ?, ?)", slug, recurso, preco, db.iso(db.now())[:10])
    return {**c, "preco": preco, "pacotes": [{"qtd": q, "preco": round(q * preco, 2)} for q in recurso_ia(recurso)["pacotes"]],
            "compra_pendente": compra_pendente_ia(slug, recurso)}


def preco_visto_ia(slug: str, recurso: str, qtd: int, valor: float, dias: int = 2) -> str | None:
    """The last day (in the last `dias`) this consultório's screen showed `valor` for a package of `qtd` requests
    (cota keeps every price it shows); None when no screen showed it."""
    desde = (db.now().date() - timedelta(days=dias)).isoformat()
    for preco, dia in _q("SELECT preco, MAX(dia) FROM ia_precos_vistos WHERE slug = ? AND recurso = ? AND dia >= ? GROUP BY preco ORDER BY 2 DESC",
                         slug, recurso, desde):
        if abs(round(qtd * preco, 2) - valor) < 0.005:
            return dia
    return None


def informar_compra_ia(slug: str, recurso: str, qtd: int, valor: float, observacao: str = "") -> int | None:
    """The psychologist says the Pix went out. None when a purchase of this feature is already waiting for the team."""
    custo = custo_medio_ia(recurso)["custo"]
    with db._lock:
        if _q("SELECT 1 FROM ia_compras WHERE slug = ? AND recurso = ? AND status = 'informado'", slug, recurso):
            return None
        cur = _c().execute("INSERT INTO ia_compras (slug, recurso, qtd, valor, custo_usd, dolar, status, informado_em, observacao) "
                           "VALUES (?, ?, ?, ?, ?, ?, 'informado', ?, ?)",
                           (slug, recurso, int(qtd), round(float(valor), 2), custo, dolar(), db.iso(db.now()), observacao[:300]))
        return cur.lastrowid


def resolver_compra_ia(cid: int, confirmar: bool, por: str, observacao: str = "") -> dict | None:
    """Confirmed, the requests count from now on (conta_ia reads the confirmed purchases). None when already resolved."""
    with db._lock:  # two clicks on "Confirmar" give the requests once
        r = _q("SELECT * FROM ia_compras WHERE id = ? AND status = 'informado'", cid)
        if not r or not _n("UPDATE ia_compras SET status = ?, resolvido_em = ?, por = ?, observacao = CASE WHEN ? != '' THEN ? ELSE observacao END "
                           "WHERE id = ? AND status = 'informado'",
                           "confirmado" if confirmar else "recusado", db.iso(db.now()), por, observacao, observacao[:300], cid):
            return None
    return {**dict(r[0]), "status": "confirmado" if confirmar else "recusado"}


def dar_pedidos_ia(slug: str, recurso: str, n: int, por: str = "") -> int:
    """Requests the team gives to one feature, or takes back: never more than are left of the bought and given ones,
    so a later gift is never swallowed by an old deficit. Returns what changed."""
    with db._lock:
        n = int(n)
        if n < 0:
            n = max(n, -conta_ia(slug, recurso)["creditos"])
        if n:
            _w("INSERT INTO ia_dados (slug, recurso, qtd, quando, por) VALUES (?, ?, ?, ?, ?)", slug, recurso, n, db.iso(db.now()), por)
        return n


# ------------------------------------------------------------------ migração (app/migracao.py)
MIGRACAO_GRATIS = 1  # data imports with the AI's help that every consultório gets, once and for good


def cota_migracao(slug: str) -> dict:
    """The AI imports left: {restantes, gratis, usados}, from the unified quota (bought requests included)."""
    c = cota(slug, "migracao")
    return {"restantes": int(c["restantes"]), "gratis": int(c["gratis"]), "usados": int(c["usados"])}


def ia_chamadas_do_dia(slug: str, recurso: str, modelo: str) -> int:
    """Calls of one feature and model a consultório made today, whether they worked or not: the daily cap of a
    helper call that spends no request (the import's check of the counts)."""
    hoje = db.iso(db.now())[:10]
    return _q("SELECT COUNT(*) FROM ia_uso WHERE slug = ? AND recurso = ? AND modelo LIKE ? AND quando >= ?",
              slug or "", recurso, f"{modelo}%", hoje)[0][0]
