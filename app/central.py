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
"""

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
    r = _q("SELECT caminho FROM consultorios WHERE slug = ?", slug)
    return Path(r[0][0]) if r else None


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
    while _q("SELECT 1 FROM consultorios WHERE slug = ?", slug):
        slug, n = f"{base}-{n}", n + 1
    return slug
