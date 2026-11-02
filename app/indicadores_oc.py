"""Os indicadores da clínica de medicina do trabalho, como os painéis gerenciais das ferramentas do mercado: exames
por mês e por tipo, aptos e inaptos, faltas, pedidos pelo portal, tempo da chegada ao ASO, eSocial no prazo,
audiometrias com desencadeamento ou agravamento, CATs, e por empresa a conformidade (quem está com o exame em dia)
e o faturamento. O dinheiro só para quem vê o financeiro."""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime

from fastapi import APIRouter

from . import db, normas, ocupacional
from .faturamento import nome_mes
from .ocupacional import erro, exigir, hoje, pode

router = APIRouter(prefix="/api")


def _meses(n: int) -> list[str]:
    d = hoje().replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y-%m"))
        d = date(d.year - (d.month == 1), (d.month - 2) % 12 + 1, 1)
    return list(reversed(out))


def indicadores(meses: int = 6, empresa_id: int | None = None) -> dict:
    ms = _meses(meses)
    de, ate = ms[0], ms[-1]
    filtro, args = ("AND a.empresa_id = ?", (empresa_id,)) if empresa_id else ("", ())
    dinheiro = pode("financeiro_ver")
    concl = db.rows(f"SELECT a.id, a.empresa_id, a.tipo, a.conclusao, a.aso_data, a.chegada_em, a.concluido_em, a.origem FROM atendimentos a "
                    f"WHERE a.status = 'concluido' AND substr(a.aso_data, 1, 7) BETWEEN ? AND ? {filtro}", de, ate, *args)
    faltas = db.rows(f"SELECT substr(a.agendado_para, 1, 7) m, COUNT(*) n FROM atendimentos a WHERE a.status = 'faltou' "
                     f"AND substr(a.agendado_para, 1, 7) BETWEEN ? AND ? {filtro} GROUP BY m", de, ate, *args)
    portal = db.rows(f"SELECT substr(a.solicitado_em, 1, 7) m, COUNT(*) n FROM atendimentos a WHERE a.origem = 'portal' "
                     f"AND substr(a.solicitado_em, 1, 7) BETWEEN ? AND ? {filtro} GROUP BY m", de, ate, *args)
    faltas_m = {r["m"]: r["n"] for r in faltas}
    portal_m = {r["m"]: r["n"] for r in portal}
    fat_m: dict[str, float] = {}
    rec_m: dict[str, float] = {}
    if dinheiro:
        f_filtro, f_args = ("AND f.empresa_id = ?", (empresa_id,)) if empresa_id else ("", ())
        for r in db.rows(f"SELECT f.competencia m, SUM(f.valor) v FROM faturas f WHERE f.status != 'cancelada' AND f.competencia BETWEEN ? AND ? {f_filtro} "
                         f"GROUP BY m", de, ate, *f_args):
            fat_m[r["m"]] = round(r["v"] or 0, 2)
        for r in db.rows(f"SELECT substr(l.pago_em, 1, 7) m, SUM(l.valor) v FROM faturas f JOIN lancamentos l ON l.id = f.lancamento_id "
                         f"WHERE f.status != 'cancelada' AND l.pago_em IS NOT NULL AND substr(l.pago_em, 1, 7) BETWEEN ? AND ? {f_filtro} GROUP BY m",
                         de, ate, *f_args):
            rec_m[r["m"]] = round(r["v"] or 0, 2)
    por_mes = []
    for m in ms:
        doms = [a for a in concl if a["aso_data"][:7] == m]
        linha = {"mes": m, "nome": nome_mes(m), "exames": len(doms), "por_tipo": dict(Counter(a["tipo"] for a in doms)),
                 "aptos": sum(a["conclusao"] == "apto" for a in doms), "inaptos": sum(a["conclusao"] == "inapto" for a in doms),
                 "faltas": faltas_m.get(m, 0), "pedidos_portal": portal_m.get(m, 0)}
        if dinheiro:
            linha.update({"faturado": fat_m.get(m, 0.0), "recebido": rec_m.get(m, 0.0)})
        por_mes.append(linha)
    tempos = []
    for a in concl:
        if a["chegada_em"] and a["concluido_em"] and a["concluido_em"][:10] == a["chegada_em"][:10] and a["concluido_em"] > a["chegada_em"]:
            tempos.append((datetime.fromisoformat(a["concluido_em"][:16]) - datetime.fromisoformat(a["chegada_em"][:16])).total_seconds() / 60)
    n_concl, n_faltas = len(concl), sum(faltas_m.values())
    ev = db.rows(f"SELECT v.prazo, v.enviado_em FROM esocial_eventos v WHERE v.status = 'enviado' AND substr(v.enviado_em, 1, 7) BETWEEN ? AND ? "
                 + ("AND v.empresa_id = ?" if empresa_id else ""), de, ate, *args)
    audios = db.rows(f"SELECT e.valores FROM atendimento_exames e JOIN atendimentos a ON a.id = e.atendimento_id WHERE e.exame = 'audiometria' "
                     f"AND e.status = 'realizado' AND a.status = 'concluido' AND substr(COALESCE(e.data, a.aso_data), 1, 7) BETWEEN ? AND ? {filtro}",
                     de, ate, *args)
    evol = Counter()
    for x in audios:
        cls = (db.loads(x["valores"], {}) or {}).get("classificacao") or {}
        for lado in ("od", "oe"):
            if (cls.get(lado) or {}).get("evolucao") in ("desencadeamento", "agravamento"):
                evol[(cls.get(lado) or {})["evolucao"]] += 1
                break
    resumo = {"exames": n_concl, "tempo_medio_min": round(sum(tempos) / len(tempos)) if tempos else None,
              "taxa_faltas": round(100 * n_faltas / (n_faltas + n_concl), 1) if n_faltas + n_concl else None,
              "inaptos_pct": round(100 * sum(a["conclusao"] == "inapto" for a in concl) / n_concl, 1) if n_concl else None,
              "pelo_portal_pct": round(100 * sum(a["origem"] == "portal" for a in concl) / n_concl, 1) if n_concl else None,
              "esocial_no_prazo_pct": round(100 * sum(v["enviado_em"][:10] <= v["prazo"] for v in ev) / len(ev), 1) if ev else None,
              "audiometrias": len(audios), "desencadeamentos": evol["desencadeamento"], "agravamentos": evol["agravamento"],
              "cats": db.value("SELECT COUNT(*) FROM cats WHERE substr(data_acidente, 1, 7) BETWEEN ? AND ?" + (" AND empresa_id = ?" if empresa_id else ""),
                               de, ate, *args) or 0}
    if dinheiro:
        resumo.update({"faturado": round(sum(fat_m.values()), 2), "recebido": round(sum(rec_m.values()), 2),
                       "a_receber": round(db.value("SELECT COALESCE(SUM(l.valor), 0) FROM faturas f JOIN lancamentos l ON l.id = f.lancamento_id "
                                                   "WHERE f.status != 'cancelada' AND l.pago_em IS NULL" + (" AND f.empresa_id = ?" if empresa_id else ""),
                                                   *args) or 0, 2)})
    # by company: how many are up to date (the compliance the client sees), and what each one brought
    sits = ocupacional.situacoes(*ocupacional.acompanhados())
    por_emp: dict[int, Counter] = {}
    for s in sits.values():
        por_emp.setdefault(s["empresa_id"], Counter())[s["situacao"]] += 1
    exames_emp = Counter(a["empresa_id"] for a in concl)
    empresas = []
    for e in db.rows("SELECT id, COALESCE(NULLIF(nome_fantasia, ''), razao_social) nome FROM empresas WHERE status = 'ativa' ORDER BY nome"):
        if empresa_id and e["id"] != empresa_id:
            continue
        c = por_emp.get(e["id"], Counter())
        total = sum(v for k, v in c.items() if k != "desligado")
        linha = {"id": e["id"], "nome": e["nome"], "colaboradores": total, "em_dia": c.get("em_dia", 0),
                 "em_dia_pct": round(100 * c.get("em_dia", 0) / total, 1) if total else None,
                 "vencidos": c.get("vencido", 0) + c.get("pendente", 0), "vencendo": c.get("vencendo", 0), "sem_aso": c.get("sem_aso", 0),
                 "exames": exames_emp.get(e["id"], 0)}
        if dinheiro:
            linha["faturado"] = round(db.value("SELECT COALESCE(SUM(valor), 0) FROM faturas WHERE empresa_id = ? AND status != 'cancelada' "
                                               "AND competencia BETWEEN ? AND ?", e["id"], de, ate) or 0, 2)
        empresas.append(linha)
    empresas.sort(key=lambda x: (-(x.get("faturado") or 0), -x["colaboradores"]))
    return {"meses": ms, "por_mes": por_mes, "resumo": resumo, "empresas": empresas, "dinheiro": dinheiro,
            "tipos": {k: v[0] for k, v in normas.TIPOS_EXAME.items()}}


@router.get("/oc/indicadores")
def ver_indicadores(meses: int = 6, empresa_id: int | None = None):
    exigir("empresas_ver", "atend_ver", "financeiro_ver")
    if not 1 <= meses <= 24:
        erro("O período: de 1 a 24 meses.")
    return indicadores(meses, empresa_id)
