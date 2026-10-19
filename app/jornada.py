"""The patient's journey around each session, and the psychologist's chores that come with it.

- horários livres: the same free slots feed the public page, the patient's rescheduling and the posts
- check-in before a session ("how do you arrive, what do you want to bring") and a short return after it
- the patient's own questions (medidas), answered on the phone once a day
- the safety plan (Stanley and Brown's six steps), written together and always on the patient's phone
- documents on the consultório's letterhead: declaration of attendance (Resolução CFP 06/2019),
  proof of payment and letters
- the Receita Saúde list: since 2025 the tax receipt of a self-employed psychologist is issued there
- pendências: what is left to do today
- posts sent to the phone, where Instagram is"""

import base64
import json
import re
import secrets
import threading
import time
from datetime import datetime, timedelta

from fastapi import APIRouter, Body, HTTPException, Response

from . import auth, db, logic, push
from .auth import own_patient, paciente
from .db import iso, log

router = APIRouter(prefix="/api")


def _psi() -> str:
    return logic.psicologo()


def _primeiro(nome: str) -> str:
    return logic.primeiro_nome(nome)


def _appt(aid: int) -> dict:
    a = db.row("SELECT a.*, p.nome, p.abordagem FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", aid)
    if not a:
        raise HTTPException(404, "Sessão não encontrada.")
    own_patient(a["patient_id"])
    return a


def _int(v, nome: str, lo: int = 0, hi: int = 10) -> int:
    try:
        n = int(v)
    except (TypeError, ValueError):
        raise HTTPException(422, f"{nome}: escolha um número de {lo} a {hi}.") from None
    if not lo <= n <= hi:
        raise HTTPException(422, f"{nome}: escolha um número de {lo} a {hi}.")
    return n


def cpf_valido(cpf: str) -> bool:
    d = re.sub(r"\D", "", cpf or "")
    if len(d) != 11 or d == d[0] * 11:
        return False
    for n in (9, 10):
        s = sum(int(d[i]) * (n + 1 - i) for i in range(n))
        if (s * 10 % 11) % 10 != int(d[n]):
            return False
    return True


def cpf_formatado(cpf: str) -> str:
    d = re.sub(r"\D", "", cpf or "")
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}" if len(d) == 11 else ""


# ------------------------------------------------------------------ free slots
@router.get("/livres")
def livres(dias: int = 14, publico: bool = False, sessao: int | None = None):
    """The psychologist sees every free slot; a patient (and a post, `publico`) those far enough ahead to take them,
    without the holidays when the psychologist doesn't work on them. Events that hold the time and slots held for
    requests from the site are taken for everyone. `sessao`: the session being moved (a patient's own): the times
    where it fits whole, at its own length."""
    p = db.row("SELECT duracao, antecedencia_agendamento FROM profile WHERE id = 1") or {}
    de_fora = paciente() is not None or publico
    minimo = max(2, p.get("antecedencia_agendamento") or 24) if de_fora else 0
    dur = ignorar = None
    if sessao:
        a = db.row("SELECT id, patient_id, duracao FROM appointments WHERE id = ?", sessao)
        if a and paciente() in (None, a["patient_id"]):
            dur, ignorar = a["duracao"], a["id"]
    return {"livres": logic.horarios_livres(max(1, min(dias, 28)), minimo, feriados=de_fora, dur=dur, ignorar=ignorar),
            "duracao": dur or p.get("duracao") or 50}


def remarcar_pelo_paciente(a: dict, inicio: str) -> None:
    """A patient moves their own session: within the cancellation rule, to a free slot where it fits whole (its own
    length, which may be longer than the usual one)."""
    agora = db.now()
    p = db.row("SELECT antecedencia_cancelamento, antecedencia_agendamento FROM profile WHERE id = 1") or {}
    limite = p.get("antecedencia_cancelamento") or 0
    if a["status"] not in ("agendada", "confirmada") or a.get("iniciada_em"):
        raise HTTPException(409, "Essa sessão não pode mais ser remarcada.")
    if limite and (datetime.fromisoformat(a["inicio"]) - agora).total_seconds() / 3600 < limite:
        raise HTTPException(409, f"Faltam menos de {limite} horas para a sessão. Para remarcar, fale com {_psi()}.")
    if inicio not in logic.horarios_livres(21, max(2, p.get("antecedencia_agendamento") or 24), ignorar=a["id"], feriados=True,
                                           dur=a.get("duracao")):
        raise HTTPException(409, "Esse horário não está mais livre. Escolha outro.")


# ------------------------------------------------------------------ before and after a session
@router.post("/appointments/{aid}/checkin")
def checkin(aid: int, body: dict = Body(...)):
    a = _appt(aid)
    if a["status"] not in ("agendada", "confirmada") or a.get("encerrada_em"):
        raise HTTPException(409, "O check-in é para uma sessão que ainda vai acontecer.")
    if datetime.fromisoformat(a["inicio"]) - db.now() > timedelta(hours=24):
        raise HTTPException(409, "O check-in abre 24 horas antes da sessão.")
    chegada = _int(body.get("chegada"), "Como você chega") if body.get("chegada") is not None else None
    trazer = (body.get("trazer") or "").strip()[:600]
    with db.tx() as c:
        c.execute("INSERT INTO checkins (appointment_id, patient_id, chegada, trazer, criado_em) VALUES (?, ?, ?, ?, ?) "
                  "ON CONFLICT(appointment_id) DO UPDATE SET chegada = excluded.chegada, trazer = excluded.trazer, criado_em = excluded.criado_em",
                  (aid, a["patient_id"], chegada, trazer, iso(db.now())))
        log(c, "pac", _primeiro(a["nome"]), "Fez o check-in da sessão" + (f": chega {chegada} de 10." if chegada is not None else "."))
    return {"ok": True}


@router.post("/appointments/{aid}/retorno")
def retorno(aid: int, body: dict = Body(...)):
    """Two questions after the session, for the psychologist only: a low answer is worth talking about."""
    a = _appt(aid)
    if a["status"] != "realizada":
        raise HTTPException(409, "O retorno é sobre uma sessão que já aconteceu.")
    if db.value("SELECT 1 FROM retornos WHERE appointment_id = ?", aid):
        raise HTTPException(409, "Você já respondeu sobre essa sessão.")
    ouvido = _int(body.get("ouvido"), "Se sentiu ouvido")
    importante = _int(body.get("importante"), "Trabalharam no que importa")
    comentario = (body.get("comentario") or "").strip()[:600]
    with db.tx() as c:
        c.execute("INSERT INTO retornos (appointment_id, patient_id, ouvido, importante, comentario, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
                  (aid, a["patient_id"], ouvido, importante, comentario, iso(db.now())))
        log(c, "pac", _primeiro(a["nome"]), "Respondeu como foi a sessão.")
        if min(ouvido, importante) <= 6:
            partes = ([f"se sentir ouvido(a): {ouvido} de 10"] if ouvido <= 6 else []) + ([f"trabalhar no que importa: {importante} de 10"] if importante <= 6 else [])
            logic.alertar(c, "aviso", f"Retorno de {_primeiro(a['nome'])} sobre a sessão de {logic.fmt_dia(a['inicio'][:10])}",
                          "Nota baixa em " + " e ".join(partes) + "." + (f' Comentário: "{comentario}"' if comentario else "")
                          + " Vale abrir esse assunto na próxima sessão.", a["patient_id"], f"/pacientes/{a['patient_id']}")
    return {"ok": True}


# ------------------------------------------------------------------ the patient's own questions
def medidas_do_paciente(pid: int, dias: int = 60) -> list[dict]:
    desde = (db.now().date() - timedelta(days=dias)).isoformat()
    ms = db.rows("SELECT * FROM medidas WHERE patient_id = ? ORDER BY ativa DESC, id", pid)
    resp: dict[int, list] = {}
    for r in db.rows("SELECT r.medida_id, r.data, r.valor FROM medida_respostas r JOIN medidas m ON m.id = r.medida_id "
                     "WHERE m.patient_id = ? AND r.data >= ? ORDER BY r.data", pid, desde):
        resp.setdefault(r["medida_id"], []).append({"data": r["data"], "valor": r["valor"]})
    for m in ms:
        m["respostas"] = resp.get(m["id"], [])
    return ms


@router.post("/patients/{pid}/medidas")
def nova_medida(pid: int, body: dict = Body(...)):
    p = db.row("SELECT nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    pergunta = (body.get("pergunta") or "").strip()[:160]
    if not pergunta:
        raise HTTPException(422, "Escreva a pergunta.")
    with db.tx() as c:
        # counted in the transaction: two quick clicks don't make a fourth one
        if c.execute("SELECT COUNT(*) FROM medidas WHERE patient_id = ? AND ativa = 1", (pid,)).fetchone()[0] >= 3:
            raise HTTPException(409, "Até 3 perguntas ativas por paciente: responder precisa levar só alguns segundos.")
        cur = c.execute("INSERT INTO medidas (patient_id, pergunta, rotulo_min, rotulo_max, criada_em) VALUES (?, ?, ?, ?, ?)",
                        (pid, pergunta, (body.get("rotulo_min") or "").strip()[:30], (body.get("rotulo_max") or "").strip()[:30], iso(db.now())))
        log(c, "psi", _psi(), f"Criou a pergunta diária \"{pergunta}\" para {p['nome']}.")
    return {"id": cur.lastrowid}


@router.patch("/medidas/{mid}")
def mudar_medida(mid: int, body: dict = Body(...)):
    m = db.row("SELECT * FROM medidas WHERE id = ?", mid)
    if not m:
        raise HTTPException(404, "Pergunta não encontrada.")
    sets = {}
    if "ativa" in body:
        sets["ativa"] = int(bool(body["ativa"]))
    for k, lim in (("pergunta", 160), ("rotulo_min", 30), ("rotulo_max", 30)):
        if k in body:
            sets[k] = (body[k] or "").strip()[:lim]
    if sets.get("pergunta") == "":
        raise HTTPException(422, "Escreva a pergunta.")
    if sets:
        with db.tx() as c:
            if sets.get("ativa") and c.execute("SELECT COUNT(*) FROM medidas WHERE patient_id = ? AND ativa = 1 AND id != ?",
                                               (m["patient_id"], mid)).fetchone()[0] >= 3:
                raise HTTPException(409, "Até 3 perguntas ativas por paciente.")
            c.execute(f"UPDATE medidas SET {', '.join(k + ' = ?' for k in sets)} WHERE id = ?", (*sets.values(), mid))
    return {"ok": True}


@router.post("/patients/{pid}/medidas/respostas")
def responder_medidas(pid: int, body: dict = Body(...)):
    own_patient(pid)
    validas = {m["id"]: m for m in db.rows("SELECT id, pergunta FROM medidas WHERE patient_id = ? AND ativa = 1", pid)}
    respostas = body.get("respostas") or {}
    if not isinstance(respostas, dict) or not respostas:
        raise HTTPException(422, "Responda pelo menos uma pergunta.")
    hoje = db.now().date().isoformat()
    nome = db.value("SELECT nome FROM patients WHERE id = ?", pid) or ""
    with db.tx() as c:
        for k, v in respostas.items():
            mid = int(k)
            if mid not in validas:
                raise HTTPException(422, "Pergunta desconhecida.")
            c.execute("INSERT INTO medida_respostas (medida_id, data, valor, criado_em) VALUES (?, ?, ?, ?) "
                      "ON CONFLICT(medida_id, data) DO UPDATE SET valor = excluded.valor, criado_em = excluded.criado_em",
                      (mid, hoje, _int(v, validas[mid]["pergunta"]), iso(db.now())))
        log(c, "pac", _primeiro(nome), "Respondeu as perguntas do dia.")
    return {"ok": True}


# ------------------------------------------------------------------ safety plan
PLANO = [
    ("sinais", "Sinais de que uma crise pode estar começando"),
    ("estrategias", "O que eu posso fazer sozinho para atravessar o momento"),
    ("distracoes", "Pessoas e lugares que me ajudam a mudar o foco"),
    ("contatos", "Pessoas para quem eu posso pedir ajuda"),
    ("profissionais", "Profissionais e serviços para procurar numa crise"),
    ("ambiente", "Como deixar o ambiente mais seguro"),
    ("razoes", "O que é importante para mim e vale a pena"),
]


def plano_do_paciente(pid: int) -> dict | None:
    r = db.row("SELECT * FROM planos WHERE patient_id = ?", pid)
    if not r:
        return None
    return {"campos": db.loads(r["campos"], {}), "atualizado_em": r["atualizado_em"], "atualizado_por": r["atualizado_por"], "versao": r["versao"]}


@router.put("/patients/{pid}/plano")
def salvar_plano(pid: int, body: dict = Body(...)):
    """Written together in session; the patient can also add to it. It lives on their phone."""
    own_patient(pid)
    p = db.row("SELECT nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    campos = body.get("campos") or {}
    if not isinstance(campos, dict):
        raise HTTPException(422, "O plano veio num formato inesperado.")
    atual = db.value("SELECT versao FROM planos WHERE patient_id = ?", pid) or 0
    if "versao" in body and int(body["versao"] or 0) != atual:
        raise HTTPException(409, "O plano mudou enquanto você escrevia (a outra pessoa também salvou). Abra de novo para ver a versão nova.")
    limpo: dict = {}
    for k, _ in PLANO:
        if k == "contatos":
            cs = campos.get(k) or []
            limpo[k] = [{"nome": str(x.get("nome", "")).strip()[:60], "telefone": str(x.get("telefone", "")).strip()[:30]}
                        for x in cs[:6] if isinstance(x, dict) and (str(x.get("nome", "")).strip() or str(x.get("telefone", "")).strip())]
        else:
            limpo[k] = str(campos.get(k) or "").strip()[:1500]
    quem = "pac" if paciente() is not None else "psi"
    with db.tx() as c:
        c.execute("INSERT INTO planos (patient_id, campos, atualizado_em, atualizado_por, versao) VALUES (?, ?, ?, ?, ?) "
                  "ON CONFLICT(patient_id) DO UPDATE SET campos = excluded.campos, atualizado_em = excluded.atualizado_em, "
                  "atualizado_por = excluded.atualizado_por, versao = excluded.versao",
                  (pid, json.dumps(limpo), iso(db.now()), quem, atual + 1))
        log(c, quem, _primeiro(p["nome"]) if quem == "pac" else _psi(),
            "Atualizou o próprio plano de segurança." if quem == "pac" else f"Atualizou o plano de segurança de {p['nome']}.")
    return plano_do_paciente(pid)


# ------------------------------------------------------------------ documents
TIPOS_DOC = {"declaracao": "Declaração", "comprovante": "Comprovante de pagamento", "carta": "Carta", "prontuario": "Prontuário psicológico"}


@router.post("/patients/{pid}/documentos")
def novo_documento(pid: int, body: dict = Body(...)):
    p = db.row("SELECT nome FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    tipo = body.get("tipo")
    if tipo not in TIPOS_DOC:
        raise HTTPException(422, "Tipo de documento desconhecido.")
    texto = (body.get("texto") or "").strip()[:400000 if tipo == "prontuario" else 8000]
    if not texto:
        raise HTTPException(422, "Escreva o texto do documento.")
    titulo = (body.get("titulo") or TIPOS_DOC[tipo]).strip()[:120]
    visivel = int(bool(body.get("visivel", tipo not in ("carta", "prontuario"))))
    with db.tx() as c:
        cur = c.execute("INSERT INTO documentos (patient_id, tipo, titulo, texto, visivel, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
                        (pid, tipo, titulo, texto, visivel, iso(db.now())))
        log(c, "psi", _psi(), f"Emitiu {TIPOS_DOC[tipo].lower()} para {p['nome']}.")
        if visivel:  # only what the patient can open: the notice never names the document
            push.ao_paciente(c, pid, "documento")
    return {"id": cur.lastrowid}


@router.get("/documentos/{did}")
def ver_documento(did: int):
    d = db.row("SELECT d.*, p.nome paciente FROM documentos d JOIN patients p ON p.id = d.patient_id WHERE d.id = ?", did)
    if not d or (paciente() is not None and (paciente() != d["patient_id"] or not d["visivel"])):
        raise HTTPException(404, "Documento não encontrado.")
    perfil = db.row("SELECT nome, crp, titulo_prof, email, telefone, cidade FROM profile WHERE id = 1") or {}
    return {**d, "marca": auth.marca(), "assinatura": perfil}


def documentos_do_paciente(pid: int) -> list[dict]:
    q = "SELECT id, tipo, titulo, visivel, criado_em FROM documentos WHERE patient_id = ?" + (" AND visivel = 1" if paciente() is not None else "")
    return db.rows(q + " ORDER BY criado_em DESC, id DESC", pid)


# ------------------------------------------------------------------ Receita Saúde
@router.get("/receita")
def receita(mes: str | None = None):
    """Paid sessions of a month with what the Receita Saúde form asks: payer, beneficiary, value, date."""
    mes = mes if mes and re.fullmatch(r"\d{4}-\d{2}", mes) else db.now().date().isoformat()[:7]
    linhas = db.rows("SELECT ch.id, ch.valor, ch.descricao, ch.pago_em, ch.receita_em, p.id patient_id, p.nome, p.cpf, p.responsavel_nome, p.responsavel_cpf "
                     "FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE substr(ch.pago_em, 1, 7) = ? AND ch.cancelada_em IS NULL AND ch.convenio_id IS NULL "
                     "ORDER BY ch.pago_em, ch.id", mes)
    for r in linhas:
        r["cpf"] = cpf_formatado(r["cpf"])
        r["responsavel_cpf"] = cpf_formatado(r["responsavel_cpf"])
    return {"mes": mes, "linhas": linhas, "faltam": len([r for r in linhas if not r["receita_em"]]),
            "sem_cpf": len({r["patient_id"] for r in linhas if not r["cpf"] and not r["responsavel_cpf"]})}


@router.patch("/charges/{cid}/receita")
def marcar_receita(cid: int, body: dict = Body(...)):
    if not db.value("SELECT 1 FROM charges WHERE id = ? AND pago_em IS NOT NULL", cid):
        raise HTTPException(404, "Pagamento não encontrado.")
    with db.tx() as c:
        c.execute("UPDATE charges SET receita_em = ? WHERE id = ?", (iso(db.now()) if body.get("emitido") else None, cid))
    return {"ok": True}


# ------------------------------------------------------------------ what is left to do
def pendencias() -> list[dict]:
    """The psychologist's list for the end of the day: each item says how many and where to go."""
    agora = db.now()
    out: list[dict] = []
    sem_nota = db.rows(
        "SELECT a.id, a.inicio, p.id patient_id, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE a.status = 'realizada' AND a.inicio >= ? AND a.inicio <= ? AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.appointment_id = a.id) "
        "ORDER BY a.inicio DESC LIMIT 20", iso(agora - timedelta(days=7)), iso(agora))
    if sem_nota:
        nomes = ", ".join(dict.fromkeys(_primeiro(r["nome"]) for r in sem_nota))
        out.append({"chave": "evolucoes", "n": len(sem_nota), "titulo": f"{len(sem_nota)} {'evolução' if len(sem_nota) == 1 else 'evoluções'} para escrever",
                    "texto": f"Sessões da última semana sem registro no prontuário: {nomes}.", "link": f"/pacientes/{sem_nota[0]['patient_id']}?aba=prontuario",
                    "itens": [{"nome": r["nome"], "inicio": r["inicio"], "link": f"/pacientes/{r['patient_id']}?aba=prontuario"} for r in sem_nota[:6]]})
    rec = db.value("SELECT COUNT(*) FROM charges WHERE pago_em IS NOT NULL AND receita_em IS NULL AND cancelada_em IS NULL AND convenio_id IS NULL AND pago_em >= ?",
                   iso(agora - timedelta(days=62)))
    if rec:
        out.append({"chave": "receita", "n": rec, "titulo": f"{rec} {'recibo' if rec == 1 else 'recibos'} para emitir no Receita Saúde",
                    "texto": "Pagamentos recebidos sem o recibo do Receita Saúde. Os dados estão prontos para copiar.", "link": "/financeiro?aba=receita"})
    pedidos = db.value("SELECT COUNT(*) FROM waitlist WHERE origem = 'pagina' AND contatado_em IS NULL")
    if pedidos:
        out.append({"chave": "pedidos", "n": pedidos, "titulo": f"{pedidos} {'pessoa' if pedidos == 1 else 'pessoas'} pela sua página esperando resposta",
                    "texto": "Responda pelo WhatsApp e confirme o horário que pediram.", "link": "/agenda?aba=pedidos"})
    regs = db.value("SELECT COUNT(*) FROM registros WHERE lido_em IS NULL AND privado = 0")
    if regs:
        out.append({"chave": "registros", "n": regs, "titulo": f"{regs} {'registro novo' if regs == 1 else 'registros novos'} de pacientes",
                    "texto": "Diários, registros de pensamentos e sonhos que chegaram e você ainda não leu.", "link": "/pacientes"})
    return out


# ------------------------------------------------------------------ posts sent to the phone
_posts: dict[str, dict] = {}
_posts_lock = threading.Lock()
POSTS_TTL = 30 * 60
POSTS_MAX_BYTES = 30 * 1024 * 1024  # all pending posts together, so a busy afternoon can't fill the memory


def _limpar_posts(agora: float, chegando: int = 0) -> None:
    """Drop what expired and, if the new post would go over the cap, the oldest ones first."""
    for k in [k for k, v in _posts.items() if v["expira"] < agora]:
        del _posts[k]
    while _posts and sum(v["bytes"] for v in _posts.values()) + chegando > POSTS_MAX_BYTES:
        del _posts[min(_posts, key=lambda k: _posts[k]["expira"])]


@router.post("/posts/celular")
def mandar_para_celular(body: dict = Body(...)):
    """The images just drawn, kept for 30 minutes behind a random link the phone opens by QR code."""
    imagens = body.get("imagens") or []
    if not isinstance(imagens, list) or not 1 <= len(imagens) <= 10:
        raise HTTPException(422, "Mande de 1 a 10 imagens.")
    brutas = []
    for im in imagens:
        m = re.fullmatch(r"data:image/png;base64,([A-Za-z0-9+/=]+)", str(im))
        if not m:
            raise HTTPException(422, "As imagens precisam ser PNG.")
        b = base64.b64decode(m.group(1))
        if len(b) > 4 * 1024 * 1024:
            raise HTTPException(422, "Imagem grande demais.")
        brutas.append(b)
    tamanho = sum(len(b) for b in brutas)
    if tamanho > POSTS_MAX_BYTES // 2:
        raise HTTPException(413, "Imagens grandes demais. Mande menos de uma vez.")
    token = secrets.token_urlsafe(16)
    agora = time.time()
    with _posts_lock:
        _limpar_posts(agora, tamanho)
        _posts[token] = {"imagens": brutas, "legenda": str(body.get("legenda") or "")[:2200], "expira": agora + POSTS_TTL,
                         "bytes": sum(len(b) for b in brutas), "marca": auth.marca()["nome_consultorio"]}
    return {"token": token, "caminho": f"/p/{token}", "expira_em_min": POSTS_TTL // 60}


def _post(token: str) -> dict:
    with _posts_lock:
        _limpar_posts(time.time())
        p = _posts.get(token)
    if not p:
        raise HTTPException(404, "Este link venceu. Gere de novo no computador.")
    return p


@router.get("/p/{token}")
def ver_post(token: str):
    p = _post(token)
    return {"n": len(p["imagens"]), "legenda": p["legenda"], "consultorio": p["marca"]}


@router.get("/p/{token}/{i}.png")
def imagem_post(token: str, i: int):
    p = _post(token)
    if not 0 <= i < len(p["imagens"]):
        raise HTTPException(404, "Imagem não encontrada.")
    return Response(p["imagens"][i], media_type="image/png", headers={"Cache-Control": "private, max-age=1800"})

