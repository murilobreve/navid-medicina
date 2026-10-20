"""A copy of every database each night, outside Fly: encrypted here, then sent to an S3-compatible bucket (Cloudflare R2,
Backblaze B2, AWS S3). Fly's own daily snapshots of the volume stay; this is the copy that survives losing the volume,
the app or the Fly account.

- NAVID_BACKUP_URL: the bucket, path style: https://<conta>.r2.cloudflarestorage.com/navid-copias
- NAVID_BACKUP_CHAVE_ID and NAVID_BACKUP_SEGREDO: an access key that can only write to that bucket
- NAVID_BACKUP_REGIAO: read from an S3 or B2 address (https://navid-copias.s3.sa-east-1.amazonaws.com), else 'auto' (R2)
- The copy is encrypted (AES-256-GCM, in 1 MB pieces) with NAVID_BACKUP_CIFRA (32 bytes in base64), or, without it, a key
  derived from NAVID_CHAVE_MESTRA. A master key kept only in the file beside the data is not enough: losing the volume
  would lose the key with it, so the copy is skipped (and the admin area says so). Whoever holds only the bucket reads
  nothing.

What goes: navid.db (the index) and each consultório's file, each through SQLite's online backup (consistent while the
app writes), in one tar.gz. Never the master key. Daily at diario/AAAA-MM-DD.navid after 3h, and on the 1st also
mensal/AAAA-MM.navid. Keeping them is the bucket's lifecycle rule: diario/ 35 days, mensal/ 6 years (the CFP asks
for the record for at least 5).

    uv run python -m app.backup agora                       # one copy now
    uv run python -m app.backup abrir copia.navid destino   # decrypt and unpack a copy"""

import base64
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import struct
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from . import central, db

MAGICO = b"NAVIDBK1"
PEDACO = 1 << 20
HORA = 3            # the copy goes after this hour (Brasília), when nobody is in session
ESPERA_ERRO = 3600  # after a failure, the next try an hour later
TIMEOUT = 300


def _env(k: str) -> str:
    return (os.environ.get(k) or "").strip()


def configurado() -> bool:
    return bool(_env("NAVID_BACKUP_URL") and _env("NAVID_BACKUP_CHAVE_ID") and _env("NAVID_BACKUP_SEGREDO"))


def _cifra() -> bytes | None:
    """The copy's key: NAVID_BACKUP_CIFRA, or one derived from the master key when it comes from the environment."""
    if _env("NAVID_BACKUP_CIFRA"):
        k = base64.urlsafe_b64decode(_env("NAVID_BACKUP_CIFRA").encode() + b"==")
        if len(k) != 32:
            raise RuntimeError("NAVID_BACKUP_CIFRA precisa ter 32 bytes em base64.")
        return k
    if _env("NAVID_CHAVE_MESTRA"):
        from . import transcricao
        return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=b"navid:backup").derive(transcricao._mestra())
    return None


# ------------------------------------------------------------------ encryption in pieces
def cifrar(origem: Path, destino: Path, chave: bytes) -> None:
    """MAGICO, a random id, then pieces of [length][nonce][ciphertext+tag]. Each piece's AAD carries the id, its number
    and whether it is the last: pieces can't be swapped, reordered, or cut off at the end without the opening failing."""
    aes, fid = AESGCM(chave), secrets.token_bytes(16)
    with open(origem, "rb") as e, open(destino, "wb") as s:
        s.write(MAGICO + fid)
        i, atual = 0, e.read(PEDACO)
        while True:
            prox = e.read(PEDACO)
            nonce = secrets.token_bytes(12)
            ct = aes.encrypt(nonce, atual, fid + struct.pack(">QB", i, not prox))
            s.write(struct.pack(">I", len(ct)) + nonce + ct)
            if not prox:
                return
            i, atual = i + 1, prox


def decifrar(origem: Path, destino: Path, chave: bytes) -> None:
    aes = AESGCM(chave)
    with open(origem, "rb") as e, open(destino, "wb") as s:
        if e.read(len(MAGICO)) != MAGICO:
            raise ValueError("Este arquivo não é uma cópia do Navid.")
        fid, i = e.read(16), 0
        while True:
            cab = e.read(4)
            if len(cab) < 4:
                raise ValueError("A cópia está incompleta.")
            n = struct.unpack(">I", cab)[0]
            nonce, ct = e.read(12), e.read(n)
            try:
                s.write(aes.decrypt(nonce, ct, fid + struct.pack(">QB", i, False)))
            except Exception:
                s.write(aes.decrypt(nonce, ct, fid + struct.pack(">QB", i, True)))  # the last piece
                if e.read(1):
                    raise ValueError("A cópia tem dados depois do fim.")
                return
            i += 1


# ------------------------------------------------------------------ the bucket (AWS Signature V4, standard library only)
def _regiao(host: str) -> str:
    if _env("NAVID_BACKUP_REGIAO"):
        return _env("NAVID_BACKUP_REGIAO")
    m = re.search(r"(?:^|\.)s3[.-]([a-z0-9-]+)\.(?:amazonaws\.com|backblazeb2\.com)$", host)
    return m.group(1) if m else "auto"


def _assinar(chave: bytes, msg: str) -> bytes:
    return hmac.new(chave, msg.encode(), hashlib.sha256).digest()


def enviar(arquivo: Path, nome: str) -> None:
    base = _env("NAVID_BACKUP_URL").rstrip("/")
    u = urllib.parse.urlsplit(f"{base}/{nome}")
    regiao = _regiao(u.netloc)
    h = hashlib.sha256()
    with open(arquivo, "rb") as f:
        for bloco in iter(lambda: f.read(PEDACO), b""):
            h.update(bloco)
    sha = h.hexdigest()
    quando = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    dia = quando[:8]
    caminho = urllib.parse.quote(u.path, safe="/-_.~")
    assinados = "host;x-amz-content-sha256;x-amz-date"
    pedido = "\n".join(["PUT", caminho, "", f"host:{u.netloc}", f"x-amz-content-sha256:{sha}", f"x-amz-date:{quando}", "", assinados, sha])
    escopo = f"{dia}/{regiao}/s3/aws4_request"
    texto = "\n".join(["AWS4-HMAC-SHA256", quando, escopo, hashlib.sha256(pedido.encode()).hexdigest()])
    k = _assinar(("AWS4" + _env("NAVID_BACKUP_SEGREDO")).encode(), dia)
    for parte in (regiao, "s3", "aws4_request"):
        k = _assinar(k, parte)
    assinatura = hmac.new(k, texto.encode(), hashlib.sha256).hexdigest()
    with open(arquivo, "rb") as f:
        req = urllib.request.Request(f"{u.scheme}://{u.netloc}{caminho}", data=f, method="PUT", headers={
            "Authorization": f"AWS4-HMAC-SHA256 Credential={_env('NAVID_BACKUP_CHAVE_ID')}/{escopo}, SignedHeaders={assinados}, Signature={assinatura}",
            "x-amz-content-sha256": sha, "x-amz-date": quando, "Content-Length": str(arquivo.stat().st_size),
            "Content-Type": "application/octet-stream"})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                if not 200 <= r.status < 300:
                    raise RuntimeError(f"o bucket respondeu {r.status}")
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"o bucket respondeu {e.code}: {e.read()[:300].decode(errors='replace')}") from None


# ------------------------------------------------------------------ the copy
def _arquivos() -> list[tuple[str, Path]]:
    out = [("navid.db", db.pasta() / "navid.db")]
    for slug, arq in central.todos():
        out.append((f"consultorios/{slug}.db", Path(arq)))
    return [(nome, p) for nome, p in out if p.exists()]


def fazer(nomes: list[str]) -> int:
    """One copy now, sent under each of `nomes`. Returns its size in bytes."""
    chave = _cifra()
    if chave is None:
        raise RuntimeError("Sem NAVID_BACKUP_CIFRA nem NAVID_CHAVE_MESTRA no ambiente: a cópia não abriria sem o disco.")
    with tempfile.TemporaryDirectory(prefix="navid-copia-") as tmp:
        pasta = Path(tmp)
        tar = pasta / "copia.tar.gz"
        with tarfile.open(tar, "w:gz") as t:
            for nome, arq in _arquivos():
                copia = pasta / "db" / nome
                copia.parent.mkdir(parents=True, exist_ok=True)
                src, dst = sqlite3.connect(arq), sqlite3.connect(copia)
                try:
                    src.backup(dst)
                finally:
                    dst.close()
                    src.close()
                t.add(copia, arcname=nome)
                copia.unlink()
        final = pasta / "copia.navid"
        cifrar(tar, final, chave)
        for nome in nomes:
            enviar(final, nome)
        return final.stat().st_size


def talvez() -> None:
    """Called every minute with the automations: once a day after HORA, again an hour after a failure."""
    if not configurado():
        return
    agora = db.now()
    dia = agora.date().isoformat()
    if agora.hour < HORA:
        return
    r = central._q("SELECT ok, tentado_em FROM backups WHERE dia = ?", dia)
    if r and (r[0][0] or time.time() - r[0][1] < ESPERA_ERRO):
        return
    nomes = [f"diario/{dia}.navid"] + ([f"mensal/{dia[:7]}.navid"] if agora.day == 1 else [])
    try:
        tamanho = fazer(nomes)
        central._w("INSERT OR REPLACE INTO backups (dia, ok, tentado_em, tamanho, erro) VALUES (?, 1, ?, ?, '')", dia, time.time(), tamanho)
        print(f"[cópia] {', '.join(nomes)}: {tamanho // 1024} KB")
    except Exception as e:  # never stops the automations; the admin area shows it
        central._w("INSERT OR REPLACE INTO backups (dia, ok, tentado_em, tamanho, erro) VALUES (?, 0, ?, 0, ?)", dia, time.time(), repr(e)[:300])
        print(f"[cópia] falhou: {e!r}")


def ultima() -> dict | None:
    r = central._q("SELECT dia, ok, tamanho, erro FROM backups ORDER BY dia DESC LIMIT 1")
    return dict(r[0]) if r else None


def main() -> None:
    if sys.argv[1:2] == ["agora"]:
        nome = f"manual/{db.now().strftime('%Y-%m-%dT%H-%M')}.navid"
        print(f"Cópia enviada: {nome} ({fazer([nome]) // 1024} KB)")
    elif sys.argv[1:2] == ["abrir"] and len(sys.argv) == 4:
        chave = _cifra()
        if chave is None:
            sys.exit("Defina NAVID_BACKUP_CIFRA (ou NAVID_CHAVE_MESTRA) com a mesma chave do servidor.")
        destino = Path(sys.argv[3])
        destino.mkdir(parents=True, exist_ok=True)
        tar = destino / "copia.tar.gz"
        decifrar(Path(sys.argv[2]), tar, chave)
        with tarfile.open(tar) as t:
            t.extractall(destino, filter="data")
        tar.unlink()
        print(f"Cópia aberta em {destino}: navid.db e a pasta consultorios. Para voltar ao servidor, com o Navid parado, "
              "copie os dois para /data (o mesmo lugar de antes: o índice guarda o caminho de cada consultório).")
    else:
        print(__doc__.split("\n\n")[-1])


if __name__ == "__main__":
    main()
