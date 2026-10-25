"""The patient's first form, called "Questionário inicial" on the patient's side (the psychologist knows it as the anamnese).

- Navid's standard questions plus one or two of each approach (abordagens.py, "anamnese"), in the consultório's order
- the psychologist turns each one on or off, rewrites it, moves it, adds their own (short text, long text, one choice)
  and can switch the whole form off (Configurações, Questionário inicial)
- the answers stay in patients.anamnese ({chave: valor}, as always); patients.anamnese_perguntas keeps the wording the
  patient saw, so an answer still reads right after the question changes. Answers from before that keep the wording of now
"""

import json
import re
import secrets

from fastapi import APIRouter, Body, HTTPException

from . import abordagens, db, logic, questionarios
from .db import log

router = APIRouter(prefix="/api")

TIPOS = ("curta", "longa", "escolha")
MAX_PERGUNTAS = 40
MAX_OPCOES = 12
RESPOSTA_MAX = 4000  # each answer of the patient

# (chave, pergunta, tipo, dica, obrigatória): the keys are the ones the answers have always been saved with
PADRAO = [
    ("queixa", "O que te traz à terapia?", "longa", "", True),
    ("medicacao", "Usa alguma medicação?", "curta", "Qual e a dose, ou Nenhuma", False),
    ("acompanhamento", "Faz outro acompanhamento?", "curta", "Psiquiatra, nutricionista, nenhum", False),
    ("como_chegou", "Como chegou até aqui?", "curta", "", False),
]
_CHAVES_PADRAO = {c for c, *_ in PADRAO}
# the approach's questions: chave -> (approach, question)
_DA_ABORDAGEM = {c: (k, r) for k, a in abordagens.ABORDAGENS.items() for c, r in a["anamnese"]}
# short names the psychologist's page used before the wording was kept with the answers
_ANTIGOS = {"queixa": "O que traz à terapia", "medicacao": "Medicação", "acompanhamento": "Outros acompanhamentos", "como_chegou": "Como chegou"}


def _pergunta(chave: str, rotulo: str, tipo: str = "longa", dica: str = "", obrigatoria: bool = False, opcoes: list | None = None,
              ativa: bool = True) -> dict:
    origem, abordagem = ("padrao", "") if chave in _CHAVES_PADRAO else ("abordagem", _DA_ABORDAGEM[chave][0]) if chave in _DA_ABORDAGEM else ("propria", "")
    return {"chave": chave, "rotulo": rotulo, "tipo": tipo, "dica": dica, "obrigatoria": obrigatoria, "opcoes": opcoes or [],
            "ativa": ativa, "origem": origem, "abordagem": abordagem,
            "abordagem_nome": abordagens.ABORDAGENS[abordagem]["curto"] if abordagem else ""}


def padrao(lista: list[str] | None = None) -> list[dict]:
    """Navid's form for this consultório: the standard questions, its approaches' ones before "Como chegou até aqui?"."""
    lista = lista if lista is not None else logic.abordagens_do_consultorio()
    base = [_pergunta(c, r, t, d, o) for c, r, t, d, o in PADRAO]
    extras = [_pergunta(c, r, "longa") for k in lista for c, r in abordagens.ABORDAGENS[k]["anamnese"]]
    return base[:-1] + extras + base[-1:]


def _salvo() -> dict:
    v = db.loads(db.value("SELECT questionario_inicial FROM profile WHERE id = 1"), {})
    return v if isinstance(v, dict) else {}


def config() -> dict:
    """{ativo, perguntas, personalizado}: the consultório's form, with a new approach's questions joining an edited one."""
    s = _salvo()
    base = padrao()
    perguntas = s.get("perguntas")
    if not isinstance(perguntas, list):
        return {"ativo": s.get("ativo", True) is not False, "perguntas": base, "personalizado": False}
    lista = [_pergunta(q["chave"], q["rotulo"], q.get("tipo", "longa"), q.get("dica", ""), bool(q.get("obrigatoria")), q.get("opcoes") or [],
                       q.get("ativa", True) is not False) for q in perguntas if isinstance(q, dict) and q.get("chave") and q.get("rotulo")]
    tem = {q["chave"] for q in lista}
    for q in base:  # an approach chosen after the form was edited brings its questions, on
        if q["chave"] not in tem and q["origem"] == "abordagem":
            pos = next((i for i, x in enumerate(lista) if x["chave"] == "como_chegou"), len(lista))
            lista.insert(pos, q)
    return {"ativo": s.get("ativo", True) is not False, "perguntas": lista, "personalizado": True}


def ativo() -> bool:
    return config()["ativo"]


def do_paciente(abordagem: str) -> list[dict]:
    """The questions this patient answers: the ones on, the approach's only for a patient in that approach."""
    cfg = config()
    if not cfg["ativo"]:
        return []
    return [{k: q[k] for k in ("chave", "rotulo", "tipo", "dica", "obrigatoria", "opcoes")}
            for q in cfg["perguntas"] if q["ativa"] and (not q["abordagem"] or q["abordagem"] == abordagem)]


def respostas(p: dict) -> list[dict]:
    """[{chave, rotulo, valor}] in the order asked: with the wording the patient saw, or today's for older answers."""
    an = p["anamnese"] if isinstance(p.get("anamnese"), dict) else db.loads(p.get("anamnese"), {})
    if not isinstance(an, dict) or not an:
        return []
    vistas = db.loads(p.get("anamnese_perguntas"), [])
    rot = {**_ANTIGOS, **{c: r for c, (_, r) in _DA_ABORDAGEM.items()}, **{q["chave"]: q["rotulo"] for q in config()["perguntas"]}}
    ordem = [q["chave"] for q in vistas] if vistas else [q["chave"] for q in config()["perguntas"]]
    if vistas:
        rot.update({q["chave"]: q["rotulo"] for q in vistas})
    chaves = [c for c in ordem if c in an] + [c for c in an if c not in ordem]
    return [{"chave": c, "rotulo": rot.get(c, c), "valor": str(an[c] or "")} for c in chaves]


def abordagem(p: dict) -> str:
    lista = logic.abordagens_do_consultorio()
    return p["abordagem"] if p.get("abordagem") in lista else lista[0]


def do_paciente_api(p: dict) -> dict:
    """What get_patient sends: whether it is on, the questions to answer and the answers given."""
    return {"ativo": ativo(), "perguntas": do_paciente(abordagem(p)), "respostas": respostas(p)}


def resposta_do_paciente(p: dict, corpo) -> tuple[str, str]:
    """The patient sending the form: only its questions, each answer as text (a choice among its options).
    Returns (anamnese, anamnese_perguntas) as JSON."""
    perguntas = do_paciente(abordagem(p))
    if not perguntas:
        raise HTTPException(409, "O questionário inicial não está ativo.")
    if not isinstance(corpo, dict):
        raise HTTPException(422, "As respostas vieram num formato inesperado.")
    if db.loads(p.get("anamnese"), {}):  # answered once: a second send would overwrite what the psychologist read
        raise HTTPException(409, "Você já respondeu o questionário inicial.")
    out = {}
    for q in perguntas:
        v = re.sub(r"[ \t]+", " ", str(corpo.get(q["chave"]) or "")).strip()
        if len(v) > RESPOSTA_MAX:  # refused, never cut: the end of the answer would be lost behind a "sent"
            raise HTTPException(422, f"A resposta de \"{q['rotulo']}\" passou de {questionarios.milhar(RESPOSTA_MAX)} caracteres.")
        if q["tipo"] == "escolha" and v and v not in q["opcoes"]:
            raise HTTPException(422, f"Escolha uma das opções em \"{q['rotulo']}\".")
        if q["obrigatoria"] and not v:
            raise HTTPException(422, f"Responda \"{q['rotulo']}\".")
        out[q["chave"]] = v
    return (json.dumps(out, ensure_ascii=False),
            json.dumps([{"chave": q["chave"], "rotulo": q["rotulo"]} for q in perguntas], ensure_ascii=False))


def _texto(v, nome: str, minimo: int, maximo: int) -> str:
    s = re.sub(r"\s+", " ", str(v or "")).strip()
    if len(s) < minimo:
        raise HTTPException(422, f"{nome} está vazia." if minimo == 1 else f"{nome} está curta demais.")
    if len(s) > maximo:
        raise HTTPException(422, f"{nome} passou de {maximo} caracteres.")
    return s


def valida(perguntas) -> list[dict]:
    if not isinstance(perguntas, list):
        raise HTTPException(422, "As perguntas vieram num formato inesperado.")
    if len(perguntas) > MAX_PERGUNTAS:
        raise HTTPException(422, f"O questionário tem no máximo {MAX_PERGUNTAS} perguntas.")
    out, vistas = [], set()
    for i, q in enumerate(perguntas, 1):
        if not isinstance(q, dict):
            raise HTTPException(422, "As perguntas vieram num formato inesperado.")
        chave = str(q.get("chave") or "")
        if not chave:  # a question of the psychologist's own, new
            chave = "p_" + secrets.token_hex(4)
        elif not (chave in _CHAVES_PADRAO or chave in _DA_ABORDAGEM or re.fullmatch(r"p_[a-z0-9]{4,16}", chave)):
            raise HTTPException(422, "Pergunta desconhecida.")
        if chave in vistas:
            raise HTTPException(422, "Uma pergunta apareceu duas vezes.")
        vistas.add(chave)
        tipo = q.get("tipo") or "longa"
        if tipo not in TIPOS:
            raise HTTPException(422, "Tipo de resposta desconhecido.")
        opcoes = []
        if tipo == "escolha":
            bruto = q.get("opcoes") if isinstance(q.get("opcoes"), list) else []
            opcoes = [_texto(o, f"Uma opção da pergunta {i}", 1, 80) for o in bruto if str(o or "").strip()]
            if len(opcoes) < 2:
                raise HTTPException(422, f"A pergunta {i} precisa de pelo menos duas opções.")
            if len(opcoes) > MAX_OPCOES:
                raise HTTPException(422, f"A pergunta {i} tem no máximo {MAX_OPCOES} opções.")
            if len(set(opcoes)) != len(opcoes):
                raise HTTPException(422, f"A pergunta {i} tem opções repetidas.")
        out.append({"chave": chave, "rotulo": _texto(q.get("rotulo"), f"A pergunta {i}", 3, 300), "tipo": tipo,
                    "dica": re.sub(r"\s+", " ", str(q.get("dica") or "")).strip()[:120], "obrigatoria": bool(q.get("obrigatoria")),
                    "opcoes": opcoes, "ativa": q.get("ativa", True) is not False})
    return out


@router.get("/questionario-inicial")
def ver():
    return {**config(), "padrao": padrao(), "max": MAX_PERGUNTAS}


@router.put("/questionario-inicial")
def salvar(body: dict = Body(...)):
    """{ativo?, perguntas?}: perguntas null puts Navid's form back."""
    s = _salvo()
    if "ativo" in body:
        s["ativo"] = bool(body["ativo"])
    if "perguntas" in body:
        if body["perguntas"] is None:
            s.pop("perguntas", None)
        else:
            s["perguntas"] = valida(body["perguntas"])
    atual = {**config(), **({"perguntas": s["perguntas"]} if "perguntas" in s else {"perguntas": padrao()})}
    if s.get("ativo", True) is not False and not any(q.get("ativa", True) for q in atual["perguntas"]):
        raise HTTPException(422, "Deixe pelo menos uma pergunta ligada, ou desligue o questionário inicial.")
    with db.tx() as c:
        c.execute("UPDATE profile SET questionario_inicial = ? WHERE id = 1", (json.dumps(s, ensure_ascii=False),))
        if "perguntas" in body:
            log(c, "psi", logic.psicologo(), "Voltou o questionário inicial ao padrão." if body["perguntas"] is None else "Mudou as perguntas do questionário inicial.")
        elif "ativo" in body:
            log(c, "psi", logic.psicologo(), "Ligou o questionário inicial." if s["ativo"] else "Desligou o questionário inicial.")
    return ver()
