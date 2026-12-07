"""Anotações do teste: no Navid montado para alguém testar no próprio computador (ferramentas/pacote_teste.py, com
NAVID_ANOTACOES=1), um botão em toda tela guarda o que a pessoa mudaria, com a tela, quem estava usando e a hora. Fica em
dados/anotacoes-do-teste.txt, legível, para a pessoa mandar de volta (e em .jsonl, para a lista na tela). Sem
NAVID_ANOTACOES=1 as rotas não existem (404): o servidor de verdade nunca guarda nada aqui."""

from __future__ import annotations

import json
import os
import re
import threading
from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import Response

from . import db

router = APIRouter(prefix="/api")
_trava = threading.Lock()
MAX_TEXTO = 4000      # caracteres numa anotação
MAX_ANOTACOES = 2000  # um teste longo cabe; um robô enchendo o disco, não
PAPEIS = {"psi": "clínica", "equipe": "equipe", "empresa": "portal da empresa", "pac": "paciente"}


def ligado() -> bool:
    return os.environ.get("NAVID_ANOTACOES") == "1"


def _exigir() -> None:
    if not ligado():
        raise HTTPException(404, "Rota desconhecida.")


def _jsonl():
    return db.pasta() / "anotacoes-do-teste.jsonl"


def _txt():
    return db.pasta() / "anotacoes-do-teste.txt"


def _limpo(v: object, n: int) -> str:
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", str(v or "")).strip()[:n]


def lista() -> list[dict]:
    try:
        linhas = _jsonl().read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return []
    out = []
    for linha in linhas:
        try:
            out.append(json.loads(linha))
        except ValueError:
            continue  # uma linha quebrada (o computador desligou no meio) não apaga as outras
    return out


def texto(notas: list[dict]) -> str:
    """O arquivo que a pessoa manda de volta: uma anotação depois da outra, com a tela e quem estava usando."""
    if not notas:
        return "Anotações do teste do Navid Medicina do Trabalho\n\nNenhuma anotação ainda.\n"
    dias = sorted({n["quando"][:10] for n in notas})
    periodo = _data(dias[0]) if len(dias) == 1 else f"{_data(dias[0])} a {_data(dias[-1])}"
    partes = [f"Anotações do teste do Navid Medicina do Trabalho\n{periodo}, {len(notas)} anotaç{'ão' if len(notas) == 1 else 'ões'}"]
    for i, n in enumerate(notas, 1):
        onde = " · ".join(x for x in (n.get("titulo"), n.get("tela")) if x)
        cab = f"{i}. {_data(n['quando'][:10])} {n['quando'][11:16]} · {onde}" + (f" · {n['quem']}" if n.get("quem") else "")
        corpo = "\n".join("   " + linha for linha in n["texto"].splitlines())
        partes.append(f"{cab}\n{corpo}")
    return "\n\n".join(partes) + "\n"


def _data(iso: str) -> str:
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"


def _gravar(notas: list[dict]) -> None:
    _jsonl().write_text("".join(json.dumps(n, ensure_ascii=False) + "\n" for n in notas), encoding="utf-8")
    _txt().write_text(texto(notas), encoding="utf-8-sig")  # com BOM: o Bloco de Notas antigo abre com os acentos certos


@router.get("/anotacoes")
def ver() -> dict:
    _exigir()
    return {"anotacoes": lista()}


@router.post("/anotacoes")
def anotar(body: dict = Body(...)) -> dict:
    _exigir()
    t = _limpo(body.get("texto"), MAX_TEXTO)
    if not t:
        raise HTTPException(422, "Escreva o que você mudaria.")
    quem = _limpo(body.get("nome"), 80)
    papel = PAPEIS.get(str(body.get("papel") or ""), "")
    funcao = _limpo(body.get("funcao"), 40)
    if quem and (funcao or papel):
        quem = f"{quem} ({funcao or papel})"
    with _trava:
        notas = lista()
        if len(notas) >= MAX_ANOTACOES:
            raise HTTPException(409, "Já são muitas anotações. Mande o arquivo e comece outro.")
        nota = {"id": max((n.get("id", 0) for n in notas), default=0) + 1, "quando": db.iso(db.now(seconds=True)),
                "tela": _limpo(body.get("tela"), 200), "titulo": _limpo(body.get("titulo"), 120), "quem": quem, "texto": t}
        notas.append(nota)
        _gravar(notas)
    return {"ok": True, "anotacao": nota, "total": len(notas)}


@router.delete("/anotacoes/{aid}")
def apagar(aid: int) -> dict:
    _exigir()
    with _trava:
        notas = lista()
        resto = [n for n in notas if n.get("id") != aid]
        if len(resto) == len(notas):
            raise HTTPException(404, "Essa anotação não existe mais.")
        _gravar(resto)
    return {"ok": True, "total": len(resto)}


@router.get("/anotacoes/arquivo")
def arquivo() -> Response:
    """Para baixar e mandar de volta (o mesmo que fica em dados/anotacoes-do-teste.txt)."""
    _exigir()
    nome = f"anotacoes-navid-{db.now():%Y-%m-%d}.txt"
    return Response(texto(lista()), media_type="text/plain; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{nome}"'})
