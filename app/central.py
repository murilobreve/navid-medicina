"""The index shared by every consultório: which consultórios exist, where each one's file is, and
which consultório an e-mail belongs to (so a login needs only the e-mail and the password).

Nothing clinical lives here: patients, notes and payments stay in each consultório's own file."""

import re
import sqlite3
import unicodedata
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
