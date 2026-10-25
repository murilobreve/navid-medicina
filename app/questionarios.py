"""Questionnaires: the ready ones (free to use, in their validated Brazilian wording) and the ones the psychologist builds.

Each one reaches the patient as a pending item in the app and comes back as a row in `scales` (tipo = its key, the
answers as a list). A ready one has a key like "PHQ-9"; one the psychologist built is "q<id>" from `questionarios`.
Every definition goes out in the same shape, so the phone and the psychologist's screens draw any of them:

    {chave, nome, sobre, pergunta, itens: [{texto, opcoes: [{rotulo, valor}] | None}], max, faixas, subescalas,
     menor_melhor, fonte, proprio}

`opcoes` None is a written answer. The score is the sum of the chosen values (times `mult`, as in the WHO-5),
and a band (`faixas`, ascending ceilings) names it when the instrument has published cut-offs."""

import json

from fastapi import APIRouter, Body, HTTPException

from . import abordagens, db
from .db import iso

router = APIRouter(prefix="/api")

FREQ_2SEM = ["Nenhuma vez", "Vários dias", "Mais da metade dos dias", "Quase todos os dias"]


def _op(rotulos: list[str], valores: list[int] | None = None) -> list[dict]:
    return [{"rotulo": r, "valor": v} for r, v in zip(rotulos, valores if valores is not None else range(len(rotulos)))]


PRONTOS: dict[str, dict] = {
    "PHQ-9": {
        "nome": "PHQ-9",
        "sobre": "Sintomas de depressão",
        "pergunta": "Nas últimas duas semanas, com que frequência você foi incomodado(a) por:",
        "itens": [
            "Pouco interesse ou pouco prazer em fazer as coisas",
            "Sentir-se para baixo, deprimido(a) ou sem perspectiva",
            "Dificuldade para pegar no sono ou permanecer dormindo, ou dormir mais do que de costume",
            "Sentir-se cansado(a) ou com pouca energia",
            "Falta de apetite ou comer demais",
            "Sentir-se mal consigo mesmo(a), ou achar que é um fracasso ou que decepcionou a sua família ou a você mesmo(a)",
            "Dificuldade para se concentrar nas coisas, como ler o jornal ou ver televisão",
            "Lentidão para se movimentar ou falar, a ponto de outras pessoas perceberem, ou o oposto: ficar tão agitado(a) que anda de um lado para o outro muito mais do que de costume",
            "Pensar em se ferir de alguma maneira ou que seria melhor estar morto(a)",
        ],
        "opcoes": _op(FREQ_2SEM),
        "faixas": [(4, "mínima"), (9, "leve"), (14, "moderada"), (19, "moderadamente grave"), (27, "grave")],
        "fonte": "Kroenke, Spitzer e Williams (2001). Uso livre, sem necessidade de permissão (phqscreeners.com).",
    },
    "GAD-7": {
        "nome": "GAD-7",
        "sobre": "Sintomas de ansiedade",
        "pergunta": "Nas últimas duas semanas, com que frequência você foi incomodado(a) por:",
        "itens": [
            "Sentir-se nervoso(a), ansioso(a) ou muito tenso(a)",
            "Não ser capaz de impedir ou de controlar as preocupações",
            "Preocupar-se muito com diversas coisas",
            "Dificuldade para relaxar",
            "Ficar tão agitado(a) que se torna difícil permanecer sentado(a)",
            "Ficar facilmente aborrecido(a) ou irritado(a)",
            "Sentir medo como se algo horrível fosse acontecer",
        ],
        "opcoes": _op(FREQ_2SEM),
        "faixas": [(4, "mínima"), (9, "leve"), (14, "moderada"), (21, "grave")],
        "fonte": "Spitzer, Kroenke, Williams e Löwe (2006). Uso livre, sem necessidade de permissão (phqscreeners.com).",
    },
    "DASS-21": {
        "nome": "DASS-21",
        "sobre": "Depressão, ansiedade e estresse",
        "pergunta": "Por favor, leia cuidadosamente cada uma das afirmações abaixo e marque a resposta que indique o quanto ela se aplicou a você durante a última semana:",
        "itens": [
            "Achei difícil me acalmar",
            "Senti minha boca seca",
            "Não consegui vivenciar nenhum sentimento positivo",
            "Tive dificuldade em respirar em alguns momentos (ex. respiração ofegante, falta de ar, sem ter feito nenhum esforço físico)",
            "Achei difícil ter iniciativa para fazer as coisas",
            "Tive a tendência de reagir de forma exagerada às situações",
            "Senti tremores (ex. nas mãos)",
            "Senti que estava sempre nervoso",
            "Preocupei-me com situações em que eu pudesse entrar em pânico e parecesse ridículo (a)",
            "Senti que não tinha nada a desejar",
            "Senti-me agitado",
            "Achei difícil relaxar",
            "Senti-me depressivo (a) e sem ânimo",
            "Fui intolerante com as coisas que me impediam de continuar o que eu estava fazendo",
            "Senti que ia entrar em pânico",
            "Não consegui me entusiasmar com nada",
            "Senti que não tinha valor como pessoa",
            "Senti que estava um pouco emotivo/sensível demais",
            "Sabia que meu coração estava alterado mesmo não tendo feito nenhum esforço físico (ex. aumento da frequência cardíaca, disritmia cardíaca)",
            "Senti medo sem motivo",
            "Senti que a vida não tinha sentido",
        ],
        # the validated version's wording, its typo included ("por pouco de tempo"): the text is not to be altered
        "opcoes": _op(["Não se aplicou de maneira alguma", "Aplicou-se em algum grau, ou por pouco de tempo",
                       "Aplicou-se em um grau considerável, ou por uma boa parte do tempo", "Aplicou-se muito, ou na maioria do tempo"]),
        "mult": 2,
        "subescalas": [
            {"nome": "Depressão", "itens": [2, 4, 9, 12, 15, 16, 20], "mult": 2,
             "faixas": [(9, "normal"), (13, "leve"), (20, "moderada"), (27, "grave"), (42, "extremamente grave")]},
            {"nome": "Ansiedade", "itens": [1, 3, 6, 8, 14, 18, 19], "mult": 2,
             "faixas": [(7, "normal"), (9, "leve"), (14, "moderada"), (19, "grave"), (42, "extremamente grave")]},
            {"nome": "Estresse", "itens": [0, 5, 7, 10, 11, 13, 17], "mult": 2,
             "faixas": [(14, "normal"), (18, "leve"), (25, "moderado"), (33, "grave"), (42, "extremamente grave")]},
        ],
        "fonte": "Lovibond e Lovibond (1995), domínio público. Versão brasileira: Vignola e Tucci (2014), J Affect Disord 155:104-109. "
                 "As subescalas vêm multiplicadas por 2, como pede o manual; o total junta as três e serve só para acompanhar.",
    },
    "PCL-5": {
        "nome": "PCL-5",
        "sobre": "Sintomas de estresse pós-traumático",
        "pergunta": "Abaixo há uma lista de problemas que as pessoas às vezes apresentam em resposta a uma experiência muito estressante. "
                    "Por favor, leia cuidadosamente cada problema e marque o quanto você tem sido incomodado por este problema no último mês. "
                    "No último mês, quanto você foi incomodado por:",
        "itens": [
            "Lembranças indesejáveis, perturbadoras e repetitivas da experiência estressante?",
            "Sonhos perturbadores e repetitivos com a experiência estressante?",
            "De repente, sentindo ou agindo como se a experiência estressante estivesse, de fato, acontecendo de novo (como se você estivesse revivendo-a, de verdade, lá no passado)?",
            "Sentir-se muito chateado quando algo lembra você da experiência estressante?",
            "Ter reações físicas intensas quando algo lembra você da experiência estressante (por exemplo, coração apertado, dificuldades para respirar, suor excessivo)?",
            "Evitar lembranças, pensamentos, ou sentimentos relacionados à experiência estressante?",
            "Evitar lembranças externas da experiência estressante (por exemplo, pessoas, lugares, conversas, atividades, objetos ou situações)?",
            "Não conseguir se lembrar de partes importantes da experiência estressante?",
            "Ter crenças negativas intensas sobre você, outras pessoas ou o mundo (por exemplo, ter pensamentos tais como: \"Eu sou ruim\", \"existe algo seriamente errado comigo\", \"ninguém é confiável\", \"o mundo todo é perigoso\")?",
            "Culpar a si mesmo ou aos outros pela experiência estressante ou pelo que aconteceu depois dela?",
            "Ter sentimentos negativos intensos como medo, pavor, raiva, culpa ou vergonha?",
            "Perder o interesse em atividades que você costumava apreciar?",
            "Sentir-se distante ou isolado das outras pessoas?",
            "Dificuldades para vivenciar sentimentos positivos (por exemplo, ser incapaz de sentir felicidade ou sentimentos amorosos por pessoas próximas a você)?",
            "Comportamento irritado, explosões de raiva ou agir agressivamente?",
            "Correr muitos riscos ou fazer coisas que podem lhe causar algum mal?",
            "Ficar \"super\" alerta, vigilante ou de sobreaviso?",
            "Sentir-se apreensivo ou assustado facilmente?",
            "Ter dificuldades para se concentrar?",
            "Problemas para adormecer ou continuar dormindo?",
        ],
        "opcoes": _op(["De modo nenhum", "Um pouco", "Moderadamente", "Muito", "Extremamente"]),
        "faixas": [(35, "abaixo do ponto de corte"), (80, "acima do ponto de corte")],
        "subescalas": [
            {"nome": "Intrusão", "itens": [0, 1, 2, 3, 4]},
            {"nome": "Evitação", "itens": [5, 6]},
            {"nome": "Cognição e humor", "itens": [7, 8, 9, 10, 11, 12, 13]},
            {"nome": "Excitação", "itens": [14, 15, 16, 17, 18, 19]},
        ],
        "fonte": "National Center for PTSD (Weathers et al., 2013), domínio público. Versão brasileira: Osório et al. (2017), Arch Clin Psychiatry 44(1):10-19. "
                 "Ponto de corte 36 na validação brasileira (Pereira-Lima et al., 2019); uma queda de 10 pontos sugere resposta ao tratamento.",
    },
}

# which ready questionnaires each approach suggests first; the others stay one click away
POR_ABORDAGEM = {
    "tcc": ["PHQ-9", "GAD-7", "DASS-21", "PCL-5"],
    "comportamental": ["PHQ-9", "GAD-7", "DASS-21", "PCL-5"],
    "contextuais": ["PHQ-9", "GAD-7", "DASS-21", "PCL-5"],
    "sistemica": ["PHQ-9", "GAD-7"],
    "humanista": [],
    "gestalt": [],
    "psicanalise": [],
    "junguiana": [],
    "socio_historica": [],
}

# the answer scales the psychologist can pick for a questionnaire of their own
ESCALAS_PROPRIAS = {
    "0a3": ("De 0 a 3 (frequência)", _op(["Nunca", "Às vezes", "Frequentemente", "Sempre"])),
    "0a4": ("De 0 a 4 (intensidade)", _op(["Nada", "Um pouco", "Moderadamente", "Muito", "Extremamente"])),
    "0a10": ("De 0 a 10", _op([str(i) for i in range(11)])),
    "simnao": ("Sim ou não", _op(["Não", "Sim"])),
}


def _pronto(chave: str) -> dict:
    d = PRONTOS[chave]
    itens = [{"texto": i, "opcoes": d["opcoes"]} if isinstance(i, str) else {"texto": i["texto"], "opcoes": i.get("opcoes", d["opcoes"])}
             for i in d["itens"]]
    mult = d.get("mult", 1)
    return {"chave": chave, "nome": d["nome"], "sobre": d["sobre"], "pergunta": d["pergunta"], "itens": itens,
            "max": mult * sum(max(o["valor"] for o in i["opcoes"]) for i in itens if i["opcoes"]),
            "faixas": [list(f) for f in d.get("faixas", [])], "mult": mult, "menor_melhor": d.get("menor_melhor", True),
            "subescalas": d.get("subescalas", []), "fonte": d.get("fonte", ""), "proprio": False, "arquivado": False}


def _proprio(r: dict) -> dict:
    nome_escala, opcoes = ESCALAS_PROPRIAS.get(r["escala"], ESCALAS_PROPRIAS["0a3"])
    itens = [{"texto": i["texto"], "opcoes": opcoes if i.get("tipo") != "texto" else None} for i in db.loads(r["itens"], [])]
    return {"chave": f"q{r['id']}", "nome": r["titulo"], "sobre": r["sobre"], "pergunta": r["pergunta"], "itens": itens,
            "max": sum(opcoes[-1]["valor"] for i in itens if i["opcoes"]), "faixas": [], "mult": 1, "menor_melhor": True,
            "subescalas": [], "fonte": "", "proprio": True, "escala": r["escala"], "arquivado": bool(r["arquivado"])}


def definicao(chave: str) -> dict | None:
    if chave in PRONTOS:
        return _pronto(chave)
    if chave.startswith("q") and chave[1:].isdigit():
        r = db.row("SELECT * FROM questionarios WHERE id = ?", int(chave[1:]))
        return _proprio(r) if r else None
    return None


def catalogo() -> dict[str, dict]:
    out = {k: _pronto(k) for k in PRONTOS}
    for r in db.rows("SELECT * FROM questionarios ORDER BY id"):
        out[f"q{r['id']}"] = _proprio(r)
    return out


def faixa(chave: str, pontos: int | None, d: dict | None = None) -> str:
    d = d or definicao(chave)
    if not d or not d["faixas"] or pontos is None:
        return ""
    for teto, nome in d["faixas"]:
        if pontos <= teto:
            return nome
    return d["faixas"][-1][1]


def pontuar(d: dict, respostas: list) -> tuple[int, list[dict]]:
    """The total and, when the instrument has them, each subscale with its band."""
    num = [r if isinstance(r, int) else 0 for r in respostas]
    total = d["mult"] * sum(num)
    subs = []
    for s in d["subescalas"]:
        p = s.get("mult", 1) * sum(num[i] for i in s["itens"])
        f = next((n for teto, n in s.get("faixas", []) if p <= teto), s["faixas"][-1][1] if s.get("faixas") else "")
        subs.append({"nome": s["nome"], "pontos": p, "faixa": f})
    return total, subs


TEXTO_MAX = 4000  # a written answer


def milhar(n: int) -> str:
    """A limit as the patient reads it in a refusal: 4000 as "4.000"."""
    return f"{n:_}".replace("_", ".")


def validar(d: dict, bruto: list) -> list:
    """The answers, one per item: a value among the item's options, or a text when the item asks for writing
    (refused over the limit, never cut)."""
    if not isinstance(bruto, list) or len(bruto) != len(d["itens"]):
        raise HTTPException(422, "Responda todas as perguntas.")
    out: list = []
    for i, (item, r) in enumerate(zip(d["itens"], bruto), 1):
        if item["opcoes"] is None:
            texto = str(r or "").strip()
            if len(texto) > TEXTO_MAX:
                raise HTTPException(422, f"A resposta da pergunta {i} passou de {milhar(TEXTO_MAX)} caracteres.")
            out.append(texto)
            continue
        try:
            v = int(r)
        except (TypeError, ValueError):
            raise HTTPException(422, "Responda todas as perguntas.") from None
        if v not in {o["valor"] for o in item["opcoes"]}:
            raise HTTPException(422, "Responda todas as perguntas.")
        out.append(v)
    return out


def disponivel(p: dict, chave: str) -> bool:
    """What the patient may answer: one sent and still waiting, or their usual one while in care and their approach
    uses questionnaires (a page opened by its address does not open the others)."""
    from . import logic  # logic imports this module
    if db.value("SELECT 1 FROM tasks WHERE patient_id = ? AND feita_em IS NULL AND questionario = ?", p["id"], chave):
        return True
    lista = logic.abordagens_do_consultorio()
    abordagem = p["abordagem"] if p["abordagem"] in lista else lista[0]
    return p["status"] != "alta" and chave == p["escala"] and abordagens.config(abordagem)["recursos"]["questionarios"]


# ------------------------------------------------------------------ the psychologist's own questionnaires
def _ler_proprio(body: dict) -> dict:
    titulo = str(body.get("titulo") or "").strip()[:120]
    escala = body.get("escala") if body.get("escala") in ESCALAS_PROPRIAS else "0a3"
    itens = [{"texto": str(i.get("texto") or "").strip()[:400], "tipo": "texto" if i.get("tipo") == "texto" else "escala"}
             for i in (body.get("itens") or []) if isinstance(i, dict) and str(i.get("texto") or "").strip()]
    if not titulo:
        raise HTTPException(422, "Dê um nome ao questionário.")
    if not itens:
        raise HTTPException(422, "Escreva pelo menos uma pergunta.")
    if len(itens) > 60:
        raise HTTPException(422, "Até 60 perguntas por questionário.")
    return {"titulo": titulo, "sobre": str(body.get("sobre") or "").strip()[:200], "pergunta": str(body.get("pergunta") or "").strip()[:400],
            "escala": escala, "itens": json.dumps(itens, ensure_ascii=False)}


@router.get("/questionarios/escalas")
def escalas_proprias():
    return [{"chave": k, "nome": n, "opcoes": o} for k, (n, o) in ESCALAS_PROPRIAS.items()]


@router.post("/questionarios")
def criar(body: dict = Body(...)):
    q = _ler_proprio(body)
    with db.tx() as c:
        cur = c.execute("INSERT INTO questionarios (titulo, sobre, pergunta, escala, itens, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
                        (q["titulo"], q["sobre"], q["pergunta"], q["escala"], q["itens"], iso(db.now())))
    return definicao(f"q{cur.lastrowid}")


@router.patch("/questionarios/{qid}")
def mudar(qid: int, body: dict = Body(...)):
    """Edit the questions while nobody answered it yet; afterwards only archive, so old answers keep their meaning."""
    r = db.row("SELECT * FROM questionarios WHERE id = ?", qid)
    if not r:
        raise HTTPException(404, "Questionário não encontrado.")
    with db.tx() as c:
        if "arquivado" in body:
            c.execute("UPDATE questionarios SET arquivado = ? WHERE id = ?", (int(bool(body["arquivado"])), qid))
        if "itens" in body or "titulo" in body:
            if db.value("SELECT 1 FROM scales WHERE tipo = ?", f"q{qid}"):
                raise HTTPException(409, "Este questionário já tem respostas. Para mudar as perguntas, crie um novo.")
            q = _ler_proprio({**{"titulo": r["titulo"], "sobre": r["sobre"], "pergunta": r["pergunta"], "escala": r["escala"],
                                 "itens": db.loads(r["itens"], [])}, **body})
            c.execute("UPDATE questionarios SET titulo = ?, sobre = ?, pergunta = ?, escala = ?, itens = ? WHERE id = ?",
                      (q["titulo"], q["sobre"], q["pergunta"], q["escala"], q["itens"], qid))
    return definicao(f"q{qid}")


@router.post("/patients/{pid}/questionarios")
def enviar(pid: int, body: dict = Body(...)):
    """{chave, prazo?}: the questionnaire goes to the patient's app as a pending item, with the same notice a task gets,
    and the deadline a task can have (today or later)."""
    from . import logic, main  # both import this module
    from .db import log
    p = db.row("SELECT id, nome FROM patients WHERE id = ?", pid)
    d = definicao(str(body.get("chave") or ""))
    if not p or not d or d["arquivado"]:
        raise HTTPException(404, "Questionário não encontrado.")
    prazo = main._prazo(body.get("prazo"))
    # one's own questionnaire has a name of its own ("Como foi a semana"): "o questionário ..." reads right either way
    o_nome = f"o questionário \"{d['nome']}\"" if d.get("proprio") else f"o {d['nome']}"
    n = len(d["itens"])
    with db.tx() as c:
        # checked in the transaction: two quick clicks send it once
        if c.execute("SELECT 1 FROM tasks WHERE patient_id = ? AND feita_em IS NULL AND questionario = ?", (pid, d["chave"])).fetchone():
            raise HTTPException(409, f"{o_nome[0].upper()}{o_nome[1:]} já está esperando resposta.")
        cur = c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em, questionario, prazo) VALUES (?, ?, ?, ?, ?, ?)",
                        (pid, f"Responder {o_nome}" if d.get("proprio") else f"Responder {d['nome']}", (d["sobre"] + ". " if d["sobre"] else "") + (f"{n} perguntas." if n != 1 else "1 pergunta."),
                         iso(db.now()), d["chave"], prazo))
        log(c, "psi", (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo", f"Enviou {o_nome} para {logic.primeiro_nome(p['nome'])}.")
        logic.enviar(c, pid, "WhatsApp", logic.assunto("questionario"),
                     logic.texto("questionario", p["nome"], sem_acesso=not logic.tem_acesso(pid), questionario=d["nome"]), "questionario")
    return {"id": cur.lastrowid}
