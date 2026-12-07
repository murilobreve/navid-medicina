"""A avaliação dos fatores de risco psicossociais da NR-1 (em vigor desde 26/05/2026), como as ferramentas do mercado
oferecem: a clínica abre uma pesquisa anônima para uma empresa, os colaboradores respondem pelo celular num link
(sem nome, e-mail, IP nem hora: só o setor), e o resultado sai por fator e por setor, mostrado só quando o grupo tem
respostas suficientes para ninguém ser identificado. O resultado entra no inventário do PGR com a probabilidade e a
severidade sugeridas, para a equipe de SST revisar com os trabalhadores: o questionário sozinho não basta."""

from __future__ import annotations

import secrets
import threading
import time

from fastapi import APIRouter, Body, HTTPException, Request

from . import auth, central, db, folhas, normas
from .db import iso
from .ocupacional import empresa_row, erro, exigir, hoje, inteiro, registrar, txt

router = APIRouter(prefix="/api")

# answers from one address to one survey in an hour: a whole office behind one router fits; a script repeating does not
POR_HORA = 300
_envios: dict[tuple[str, str], list[float]] = {}
_envios_lock = threading.Lock()


def _conta_envio(token: str, ip: str) -> None:
    agora = time.time()
    with _envios_lock:
        lista = [t for t in _envios.get((token, ip), []) if agora - t < 3600]
        if len(lista) >= POR_HORA:
            raise HTTPException(429, "Muitas respostas deste endereço agora. Tente de novo mais tarde.")
        _envios[(token, ip)] = lista + [agora]


INTRO = ("Esta pesquisa é anônima: não pede nome, e-mail nem documento, e o resultado só aparece somado por setor, quando o "
         "setor tem respostas suficientes. Ela ajuda a empresa a cuidar das condições de trabalho (NR-1). Responda pensando nos "
         "últimos 6 meses. Leva uns 3 minutos.")


def _num(v: float) -> str:
    """54.2 as a Brazilian reads it: 54,2."""
    return f"{v:g}".replace(".", ",")


def pesquisa_row(pid: int) -> dict:
    p = db.row("SELECT * FROM psico_pesquisas WHERE id = ?", pid)
    if not p:
        erro("Pesquisa não encontrada.", 404)
    return p


def _setores(p: dict) -> list[dict]:
    escopo = db.loads(p["setores"], []) or []
    linhas = db.rows("SELECT id, nome FROM empresa_setores WHERE empresa_id = ? AND ativo = 1 ORDER BY nome", p["empresa_id"])
    return [s for s in linhas if not escopo or s["id"] in escopo]


def _ativos(p: dict) -> int:
    escopo = db.loads(p["setores"], []) or []
    sql = "SELECT COUNT(*) FROM trabalhadores WHERE empresa_id = ? AND status != 'desligado'"
    if escopo:
        sql += f" AND setor_id IN ({','.join(str(int(x)) for x in escopo)})"
    return db.value(sql, p["empresa_id"]) or 0


def resultado(p: dict) -> dict:
    """O resultado por fator, da empresa toda e de cada setor com respostas suficientes; os setores com menos ficam
    juntos em "outros setores" (se esse grupo tiver o mínimo), para ninguém ser identificado."""
    respostas = db.rows("SELECT setor_id, respostas FROM psico_respostas WHERE pesquisa_id = ?", p["id"])
    todas = [db.loads(r["respostas"], {}) for r in respostas]
    minimo = p["minimo"]
    n = len(todas)
    nomes = {s["id"]: s["nome"] for s in db.rows("SELECT id, nome FROM empresa_setores WHERE empresa_id = ?", p["empresa_id"])}
    por_setor: dict[int | None, list[dict]] = {}
    for r in respostas:
        por_setor.setdefault(r["setor_id"], []).append(db.loads(r["respostas"], {}))
    grupos, resto = [], []
    for sid, rs in sorted(por_setor.items(), key=lambda x: nomes.get(x[0] or 0, "")):
        if sid and len(rs) >= minimo:
            grupos.append({"setor_id": sid, "setor": nomes.get(sid, "Setor"), "n": len(rs), "fatores": normas.resultado_psicossocial(rs)})
        else:
            resto.extend(rs)
    if resto and len(resto) >= minimo and grupos:
        grupos.append({"setor_id": None, "setor": "Outros setores (juntos, para não identificar ninguém)", "n": len(resto),
                       "fatores": normas.resultado_psicossocial(resto)})
    ativos = _ativos(p)
    return {"respostas": n, "minimo": minimo, "ativos": ativos, "participacao": min(100.0, round(100 * n / ativos, 1)) if ativos else None,
            "acima_do_cadastro": bool(ativos) and n > ativos,
            "geral": normas.resultado_psicossocial(todas) if n >= minimo else None, "setores": grupos,
            "aviso": None if n >= minimo else f"O resultado aparece com pelo menos {minimo} respostas (hoje: {n})."}


def publica(p: dict, com_resultado: bool = True) -> dict:
    e = empresa_row(p["empresa_id"])
    n = db.value("SELECT COUNT(*) FROM psico_respostas WHERE pesquisa_id = ?", p["id"]) or 0
    ativos = _ativos(p)
    out = {**{k: p[k] for k in ("id", "empresa_id", "titulo", "status", "minimo", "criado_em", "criado_por", "encerrada_em", "aplicada_em")},
           "empresa": e["nome_fantasia"] or e["razao_social"], "setores": _setores(p), "todos_os_setores": not db.loads(p["setores"], []),
           "link": f"/c/{auth.slug_atual()}/pesquisa/{p['token']}", "respostas": n, "ativos": ativos,
           "participacao": min(100.0, round(100 * n / ativos, 1)) if ativos else None}
    if com_resultado:
        out["resultado"] = resultado(p)
    return out


# ------------------------------------------------------------------ pela clínica
@router.get("/oc/psicossocial")
def listar(empresa_id: int | None = None):
    exigir("pgr", "psicossocial", "documentos_sst", "empresas_ver")
    sql, args = "SELECT * FROM psico_pesquisas", []
    if empresa_id:
        sql += " WHERE empresa_id = ?"
        args.append(empresa_id)
    return {"pesquisas": [publica(p, False) for p in db.rows(sql + " ORDER BY id DESC", *args)],
            "fatores": {k: v[0] for k, v in normas.FATORES_PSICOSSOCIAIS.items()}, "itens": len(normas.ITENS_PSICOSSOCIAIS)}


@router.post("/oc/empresas/{eid}/psicossocial")
def nova(eid: int, body: dict = Body(...)):
    """{titulo?, setores?: [ids], minimo?: 5..50}: abre a pesquisa e devolve o link para a empresa distribuir."""
    exigir("pgr", "psicossocial")
    e = empresa_row(eid)
    validos = {r["id"] for r in db.rows("SELECT id FROM empresa_setores WHERE empresa_id = ?", eid)}
    setores = [int(x) for x in (body.get("setores") or []) if str(x).isdigit() and int(x) in validos]
    minimo = inteiro(body.get("minimo"), "O mínimo de respostas por grupo", normas.MINIMO_PSICOSSOCIAL, 50) or normas.MINIMO_PSICOSSOCIAL
    titulo = txt(body.get("titulo"), 120) or f"Pesquisa de fatores psicossociais {hoje().year}: {e['nome_fantasia'] or e['razao_social']}"
    with db.tx() as c:
        pid = c.execute("INSERT INTO psico_pesquisas (empresa_id, titulo, setores, token, minimo, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (eid, titulo, db.dumps(setores), secrets.token_urlsafe(12), minimo, (auth.eu() or {}).get("nome") or "", iso(db.now()))).lastrowid
        registrar(c, f"Abriu a pesquisa de fatores psicossociais da {e['razao_social']}.")
    return publica(pesquisa_row(pid))


@router.get("/oc/psicossocial/{pid}")
def ver(pid: int):
    exigir("pgr", "psicossocial", "documentos_sst", "empresas_ver")
    return publica(pesquisa_row(pid))


@router.post("/oc/psicossocial/{pid}/{acao}")
def acao(pid: int, acao: str, body: dict = Body(default={})):
    """encerrar | reabrir | aplicar (o resultado vai para o inventário do PGR)."""
    exigir("pgr", "psicossocial")
    p = pesquisa_row(pid)
    if acao in ("encerrar", "reabrir"):
        with db.tx() as c:
            c.execute("UPDATE psico_pesquisas SET status = ?, encerrada_em = ? WHERE id = ?",
                      ("encerrada" if acao == "encerrar" else "aberta", iso(db.now()) if acao == "encerrar" else None, pid))
            registrar(c, f"{'Encerrou' if acao == 'encerrar' else 'Reabriu'} a pesquisa de fatores psicossociais.")
        return publica(pesquisa_row(pid))
    if acao == "aplicar":
        return {"incluidos": aplicar(p), **publica(pesquisa_row(pid))}
    erro("Ação desconhecida.", 404)


def aplicar(p: dict) -> int:
    """Os fatores com nível moderado ou mais vão para o inventário do PGR (tipo psicossocial), por setor quando o setor
    tem resultado próprio e da empresa toda nos demais casos. Um fator que já veio desta pesquisa é atualizado."""
    r = resultado(p)
    if not r["geral"]:
        erro(r["aviso"] or "Ainda não há respostas suficientes.", 409)
    # each sector with its own result; the sectors below the minimum together (as the company, setor vazio); with no
    # sector of its own, the whole company
    grupos = [(g["setor_id"], g["fatores"], g["n"]) for g in r["setores"]] or [(None, r["geral"], r["respostas"])]
    fonte_base = f"Pesquisa psicossocial anônima nº {p['id']} ({folhas.dmy(p['criado_em'])})"
    n = 0
    agora = iso(db.now())
    with db.tx() as c:
        for setor_id, fatores, quantos in grupos:
            for chave, f in fatores.items():
                if (f["nivel"]["pontos"] or 0) <= 4:  # baixo: fica no relatório, não pede ação
                    continue
                agravos = normas.AGRAVOS_PSICOSSOCIAIS.get(chave, "Transtornos mentais")
                outros = " (setores com poucas respostas, juntos)" if setor_id is None and r["setores"] else ""
                fonte = f"{fonte_base}{outros}, {quantos} respostas, pontuação {_num(f['pontos'])} de 100"
                existe = c.execute("SELECT id FROM pgr_riscos WHERE empresa_id = ? AND tipo = 'psicossocial' AND agente = ? AND setor_id IS ? "
                                   "AND fonte LIKE ?", (p["empresa_id"], f["nome"], setor_id, f"Pesquisa psicossocial anônima nº {p['id']} %")).fetchone()
                if existe:
                    c.execute("UPDATE pgr_riscos SET fonte = ?, probabilidade = ?, severidade = ?, lesoes = ?, atualizado_em = ? WHERE id = ?",
                              (fonte, f["probabilidade"], f["severidade"], agravos, agora, existe["id"]))
                else:
                    c.execute("INSERT INTO pgr_riscos (empresa_id, setor_id, cargos, tipo, agente, fonte, lesoes, exposicao, probabilidade, severidade, "
                              "controle_medico, criado_em) VALUES (?, ?, '[]', 'psicossocial', ?, ?, ?, 'habitual', ?, ?, 0, ?)",
                              (p["empresa_id"], setor_id, f["nome"], fonte, agravos, f["probabilidade"], f["severidade"], agora))
                n += 1
        c.execute("UPDATE psico_pesquisas SET aplicada_em = ? WHERE id = ?", (agora, p["id"]))
        registrar(c, f"Levou o resultado da pesquisa psicossocial ao inventário do PGR ({n} fator(es)).")
    return n


@router.delete("/oc/psicossocial/{pid}")
def apagar(pid: int):
    exigir("pgr", "psicossocial")
    pesquisa_row(pid)
    with db.tx() as c:
        c.execute("DELETE FROM psico_pesquisas WHERE id = ?", (pid,))
        registrar(c, "Apagou uma pesquisa de fatores psicossociais.")
    return {"ok": True}


def relatorio_html(p: dict):
    r = resultado(p)
    e = empresa_row(p["empresa_id"])
    x = folhas.e

    def tabela(fatores: dict) -> str:
        linhas = sorted(fatores.values(), key=lambda f: -f["pontos"])
        return folhas.tabela(["Fator de risco (guia do MTE)", "Pontuação (0 a 100)", "Nível sugerido"],
                             [[f["nome"], _num(f["pontos"]), folhas.Html(f'<b class="{"bad" if f["nivel"]["tom"] == "bad" else ""}">{x(f["nivel"]["nivel"])}</b>')]
                              for f in linhas], (1,))
    corpo = (folhas.cabecalho(folhas.dmy(hoje()))
             + "<h1>AVALIAÇÃO DOS FATORES DE RISCO PSICOSSOCIAIS</h1>"
             + f'<div class="sub">NR-1 (GRO/PGR) · {x(e["razao_social"])}</div>'
             + "<h2>Participação</h2><div class=\"grade\">" + folhas.campo("Respostas", r["respostas"])
             + folhas.campo("Colaboradores no escopo", r["ativos"]) + folhas.campo("Participação", f"{_num(r['participacao'])}%" if r["participacao"] is not None else "—")
             + folhas.campo("Período", f"{folhas.dmy(p['criado_em'])} a {folhas.dmy(p['encerrada_em']) or 'em aberto'}") + "</div>"
             + ("<h2>Empresa toda</h2>" + tabela(r["geral"]) if r["geral"] else f"<p>{x(r['aviso'])}</p>")
             + "".join(f"<h2>{x(g['setor'])} ({g['n']} respostas)</h2>" + tabela(g["fatores"]) for g in r["setores"])
             + "<h2>Como ler</h2><div class=\"pequeno\">Pesquisa anônima com afirmações sobre a frequência de cada situação nos últimos 6 meses "
               "(nunca a sempre). A pontuação vai de 0 (nunca) a 100 (sempre). O nível sugerido combina a probabilidade (pela pontuação) com "
               "a severidade de cada fator na matriz do PGR da clínica. Setores com menos de "
             + f"{r['minimo']} respostas não aparecem sozinhos. O resultado é um ponto de partida: a NR-1 pede que a avaliação considere "
               "a organização do trabalho e ouça os trabalhadores (rodas de conversa, entrevistas, dados de afastamentos), e que o plano de "
               "ação trate as causas.</div>"
             + "<footer>Nenhuma resposta individual é guardada com nome, e-mail, IP ou horário.</footer>")
    return folhas.pagina(f"Psicossocial {e['nome_fantasia'] or e['razao_social']}", corpo)


@router.get("/oc/psicossocial/{pid}/relatorio")
def relatorio(pid: int):
    exigir("pgr", "psicossocial", "documentos_sst", "empresas_ver")
    return relatorio_html(pesquisa_row(pid))


# ------------------------------------------------------------------ o link que os colaboradores respondem (sem login)
def _por_token(token: str) -> dict:
    p = db.row("SELECT * FROM psico_pesquisas WHERE token = ?", token)
    if not p:
        raise HTTPException(404, "Esta pesquisa não existe mais. Confira o link com o RH da sua empresa.")
    return p


@router.get("/c/{slug}/pesquisa/{token}")
def abrir(slug: str, token: str):
    with auth._no_consultorio(central.canonico(slug) or slug):
        p = _por_token(token)
        e = empresa_row(p["empresa_id"])
        return {"titulo": p["titulo"], "empresa": e["nome_fantasia"] or e["razao_social"], "aberta": p["status"] == "aberta",
                "clinica": folhas.clinica()["nome"], "marca": auth.marca(), "intro": INTRO, "setores": _setores(p),
                "itens": [{"id": i, "texto": t} for i, _, t in normas.ITENS_PSICOSSOCIAIS], "escala": normas.ESCALA_PSICOSSOCIAL}


@router.post("/c/{slug}/pesquisa/{token}")
def responder(slug: str, token: str, request: Request, body: dict = Body(...)):
    """{setor_id, respostas: {item: 0..4}}: todas as afirmações respondidas. Guarda só o setor, as respostas e o dia."""
    _conta_envio(token, auth._ip(request))
    with auth._no_consultorio(central.canonico(slug) or slug):
        p = _por_token(token)
        if p["status"] != "aberta":
            raise HTTPException(409, "Esta pesquisa já foi encerrada. Obrigado pelo interesse!")
        setores = {s["id"] for s in _setores(p)}
        setor = int(body["setor_id"]) if str(body.get("setor_id") or "").isdigit() else None
        if setores and setor not in setores:
            raise HTTPException(422, "Escolha o seu setor.")
        bruto = body.get("respostas") if isinstance(body.get("respostas"), dict) else {}
        respostas = {}
        for i, _, _ in normas.ITENS_PSICOSSOCIAIS:
            v = bruto.get(i)
            if not isinstance(v, int) or isinstance(v, bool) or not 0 <= v <= 4:
                raise HTTPException(422, "Responda todas as afirmações.")
            respostas[i] = v
        with db.tx() as c:
            c.execute("INSERT INTO psico_respostas (pesquisa_id, setor_id, respostas, criado_em) VALUES (?, ?, ?, ?)",
                      (p["id"], setor, db.dumps(respostas), hoje().isoformat()))
    return {"ok": True, "mensagem": "Obrigado! Sua resposta foi registrada, sem o seu nome."}

