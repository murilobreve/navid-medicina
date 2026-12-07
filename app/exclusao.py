"""Excluir um paciente: the server decides what "excluir" means for each one.

- No clinical or financial history (no session held or missed, no evolution, document, questionnaire, record, answered
  task, anamnese, transcript, contract accepted, payment or invoice): the record goes entirely, with everything linked
  to it (future sessions, open charges, invites, the app's login), as if it was never there.
- With a history: the CFP asks to keep the registro documental for at least 5 years (Resolução CFP 01/2009, changed by
  05/2010, and 06/2019, art. 15), and the LGPD allows it (art. 16, I); payments are kept as long by tax law. The patient
  is archived instead (status 'arquivado'): out of the lists, the agenda, the searches, the day's list, the automations
  and the messages; the future sessions and open charges go, the app's access is closed. The record, the evolutions,
  the documents, the questionnaires and the payments stay, read only, for the psychologist alone (Pacientes, Arquivados),
  until guardar_ate (the last record plus 5 years). Past money still counts in the fluxo de caixa, the Carnê-Leão and
  the Receita Saúde.
- Only the psychologist in charge excludes, archives and brings back (equipe.py: MASTER); a member never sees an
  archived patient.
- NAVID_APAGAR_ARQUIVADOS=1 turns on the daily cleanup (logic.limpeza) that erases an archived patient once guardar_ate
  has passed. Off by default: the psychologist's own CRP may ask for longer.

Contract for other fronts: GET /api/patients/{pid}/exclusao says {modo: apagar | arquivar, motivos, guardar_ate};
DELETE /api/patients/{pid}?modo=... does it; GET /api/patients/arquivados and POST /api/patients/{pid}/desarquivar."""

import json
import os
import re
from datetime import date

from fastapi import APIRouter, HTTPException

from . import auth, central, db, equipe, logic
from .db import iso, log

router = APIRouter(prefix="/api")

ANOS = 5

# what makes a history, each with its words: (SQL counting it for the patient ?, singular, plural)
_HISTORICO = [
    ("SELECT COUNT(*) FROM appointments WHERE patient_id = ? AND (status = 'realizada' OR (iniciada_em IS NOT NULL AND status != 'faltou'))",
     "sessão realizada", "sessões realizadas"),
    ("SELECT COUNT(*) FROM appointments WHERE patient_id = ? AND status = 'faltou'", "falta registrada", "faltas registradas"),
    ("SELECT COUNT(*) FROM notes WHERE patient_id = ?", "evolução ou anotação no prontuário", "evoluções ou anotações no prontuário"),
    ("SELECT COUNT(*) FROM documentos WHERE patient_id = ?", "documento emitido", "documentos emitidos"),
    ("SELECT COUNT(*) FROM scales WHERE patient_id = ?", "questionário respondido", "questionários respondidos"),
    ("SELECT (SELECT COUNT(*) FROM registros WHERE patient_id = ?) + (SELECT COUNT(*) FROM moods WHERE patient_id = ?) "
     "+ (SELECT COUNT(*) FROM checkins WHERE patient_id = ?) + (SELECT COUNT(*) FROM retornos WHERE patient_id = ?) "
     "+ (SELECT COUNT(*) FROM medida_respostas r JOIN medidas m ON m.id = r.medida_id WHERE m.patient_id = ?)",
     "registro do paciente no app", "registros do paciente no app"),
    ("SELECT COUNT(*) FROM tasks WHERE patient_id = ? AND (feita_em IS NOT NULL OR resposta != '')", "tarefa respondida", "tarefas respondidas"),
    ("SELECT COUNT(*) FROM planos WHERE patient_id = ?", "plano de segurança", "planos de segurança"),
    ("SELECT COUNT(*) FROM transcricoes WHERE patient_id = ?", "transcrição de sessão", "transcrições de sessão"),
    ("SELECT (SELECT COUNT(*) FROM contratos WHERE patient_id = ? AND aceito_em IS NOT NULL) "
     "+ (SELECT COUNT(*) FROM patients WHERE id = ? AND contrato_aceito_em IS NOT NULL AND contrato_aceito_em != '' "
     "   AND NOT EXISTS (SELECT 1 FROM contratos WHERE patient_id = ? AND aceito_em IS NOT NULL))", "contrato aceito", "contratos aceitos"),
    # money that moved, or was said or billed: the tax records
    ("SELECT (SELECT COUNT(*) FROM charges WHERE patient_id = ? AND (pago_em IS NOT NULL OR informado_em IS NOT NULL OR enviado_em IS NOT NULL "
     "   OR receita_em IS NOT NULL)) + (SELECT COUNT(*) FROM lancamentos WHERE patient_id = ? AND pago_em IS NOT NULL)",
     "pagamento registrado", "pagamentos registrados"),
    ("SELECT COUNT(*) FROM notas_fiscais WHERE patient_id = ?", "nota fiscal emitida", "notas fiscais emitidas"),
]

# the date of each kind of record: the 5 years count from the latest one
_DATAS = ("SELECT MAX(d) FROM ("
          "SELECT inicio d FROM appointments WHERE patient_id = :p AND (status IN ('realizada', 'faltou') OR iniciada_em IS NOT NULL) "
          "UNION ALL SELECT MAX(COALESCE(editada_em, ''), COALESCE(finalizada_em, ''), criada_em, data) FROM notes WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM documentos WHERE patient_id = :p "
          "UNION ALL SELECT data FROM scales WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM registros WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM moods WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM checkins WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM retornos WHERE patient_id = :p "
          "UNION ALL SELECT r.criado_em FROM medida_respostas r JOIN medidas m ON m.id = r.medida_id WHERE m.patient_id = :p "
          "UNION ALL SELECT feita_em FROM tasks WHERE patient_id = :p "
          "UNION ALL SELECT atualizado_em FROM planos WHERE patient_id = :p "
          "UNION ALL SELECT iniciada_em FROM transcricoes WHERE patient_id = :p "
          "UNION ALL SELECT aceito_em FROM contratos WHERE patient_id = :p "
          "UNION ALL SELECT MAX(COALESCE(pago_em, ''), COALESCE(informado_em, ''), COALESCE(enviado_em, ''), COALESCE(receita_em, '')) "
          "  FROM charges WHERE patient_id = :p "
          "UNION ALL SELECT pago_em FROM lancamentos WHERE patient_id = :p "
          "UNION ALL SELECT criado_em FROM notas_fiscais WHERE patient_id = :p "
          "UNION ALL SELECT contrato_aceito_em FROM patients WHERE id = :p "
          "UNION ALL SELECT alta_em FROM patients WHERE id = :p) WHERE d IS NOT NULL AND d != ''")


def _plural(n: int, um: str, varios: str) -> str:
    return f"1 {um}" if n == 1 else f"{n} {varios}"


def motivos(p: dict) -> list[str]:
    """What this patient's record holds that the CFP (or the tax law) asks to keep, in words. Empty: nothing."""
    out = []
    for sql, um, varios in _HISTORICO:
        n = db.value(sql, *[p["id"]] * sql.count("?")) or 0
        if n:
            out.append(_plural(n, um, varios))
    if any(str(v or "").strip() for v in db.loads(p.get("anamnese"), {}).values()):
        out.append("anamnese respondida")
    if any(str(v or "").strip() for v in db.loads(p.get("formulacao"), {}).values()):
        out.append("formulação do caso")
    return out


def ultimo_registro(pid: int) -> date:
    """The day of the latest record (today when only the anamnese or the case formulation, which have no date, are there)."""
    with db.trava():
        d = db.connect().execute(_DATAS, {"p": pid}).fetchone()[0]
    try:
        return date.fromisoformat(str(d)[:10])
    except (TypeError, ValueError):
        return db.now().date()


def mais_anos(d: date, anos: int = ANOS) -> date:
    try:
        return d.replace(year=d.year + anos)
    except ValueError:  # 29 February
        return d.replace(year=d.year + anos, day=28)


def _so_o_dono() -> None:
    if equipe.eh_membro():
        raise HTTPException(403, "Só o(a) responsável pela clínica pode excluir ou arquivar um paciente.")


def _paciente(pid: int) -> dict:
    p = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    return p


def arquivado(pid: int) -> bool:
    return bool(db.value("SELECT 1 FROM patients WHERE id = ? AND status = 'arquivado'", pid))


def recusar_arquivado(p: dict | None) -> None:
    """A new session, charge or task for an archived patient: never (the record is read only)."""
    if p and p.get("status") == "arquivado":
        raise HTTPException(409, f"O cadastro de {p['nome']} está arquivado. Para marcar ou mudar algo, desarquive em Pacientes, Arquivados.")


@router.get("/patients/arquivados")
def listar():
    _so_o_dono()
    return db.rows("SELECT id, nome, status_antes, alta_em, arquivado_em, guardar_ate FROM patients WHERE status = 'arquivado' "
                   "ORDER BY arquivado_em DESC, nome")


@router.get("/patients/{pid}/exclusao")
def ver(pid: int):
    """What "Excluir" will do to this patient, for the screen to say it before."""
    _so_o_dono()
    p = _paciente(pid)
    if p["status"] == "arquivado":
        return {"modo": "arquivado", "motivos": motivos(p), "guardar_ate": p["guardar_ate"], "arquivado_em": p["arquivado_em"]}
    m = motivos(p)
    agora = iso(db.now())
    out = {"modo": "arquivar" if m else "apagar", "motivos": m, "guardar_ate": None, "ultimo_registro": None,
           "futuras": db.value("SELECT COUNT(*) FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') "
                               "AND iniciada_em IS NULL AND inicio > ?", pid, agora) or 0,
           "cobrancas_abertas": db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                                         "AND informado_em IS NULL AND enviado_em IS NULL", pid) or 0,
           "acesso": bool(db.value("SELECT 1 FROM users WHERE patient_id = ? AND papel = 'pac'", pid))}
    if m:
        ult = ultimo_registro(pid)
        out["ultimo_registro"], out["guardar_ate"] = ult.isoformat(), mais_anos(ult).isoformat()
    return out


@router.delete("/patients/{pid}")
def excluir(pid: int, modo: str = ""):
    """`modo`: what the screen showed (GET .../exclusao). When the record changed in between (a session was held), the
    server says so instead of doing something else than what the psychologist read."""
    _so_o_dono()
    p = _paciente(pid)
    if p["status"] == "arquivado":
        raise HTTPException(409, f"O cadastro de {p['nome']} já está arquivado e fica guardado até {_dia(p['guardar_ate'])}.")
    m = motivos(p)
    certo = "arquivar" if m else "apagar"
    if modo and modo != certo:
        raise HTTPException(409, "O cadastro mudou desde que você abriu esta janela. Feche e tente de novo para ver o que acontece agora.")
    if certo == "apagar":
        apagar(pid)
        return {"modo": "apagar"}
    ate = arquivar(p)
    return {"modo": "arquivar", "guardar_ate": ate}


@router.post("/patients/{pid}/desarquivar")
def desarquivar(pid: int):
    _so_o_dono()
    p = _paciente(pid)
    if p["status"] != "arquivado":
        raise HTTPException(409, "Esse cadastro não está arquivado.")
    volta = p["status_antes"] if p["status_antes"] in ("ativo", "alta") else "alta"
    with db.tx() as c:
        c.execute("UPDATE patients SET status = ?, status_antes = '', arquivado_em = NULL, guardar_ate = NULL, acesso_encerrado = '' WHERE id = ?",
                  (volta, pid))
        log(c, "psi", logic.psicologo(), f"Desarquivou o cadastro de {p['nome']}.")
    return {"ok": True, "status": volta}


def _dia(s: str | None) -> str:
    return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if s and len(s) >= 10 else ""


def _futuras(c, pid: int, agora: str) -> list[int]:
    return [r[0] for r in c.execute("SELECT id FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') "
                                    "AND iniciada_em IS NULL AND inicio > ?", (pid, agora)).fetchall()]


def _sem_espera(c, pid: int) -> None:
    """The patient's requests on the waiting list (or from the site) go, with the offers waiting to be sent."""
    for (wid,) in c.execute("SELECT id FROM waitlist WHERE patient_id = ?", (pid,)).fetchall():
        c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
        logic.retirar_ofertas(c, wid)


def arquivar(p: dict) -> str:
    """Out of every list, with the history kept: returns guardar_ate."""
    pid = p["id"]
    agora = iso(db.now())
    ate = mais_anos(ultimo_registro(pid)).isoformat()
    conta = db.row("SELECT email, senha FROM users WHERE patient_id = ? AND papel = 'pac'", pid)
    with db.tx() as c:
        futuras = _futuras(c, pid, agora)
        # the open charges are called off (the plan's ones already billed wait for the plan); a paid one stays, also
        # when it was for a session ahead
        c.execute("UPDATE charges SET cancelada_em = ? WHERE patient_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                  "AND informado_em IS NULL AND enviado_em IS NULL", (agora, pid))
        c.execute("DELETE FROM lancamentos WHERE patient_id = ? AND pago_em IS NULL", (pid,))
        for aid in futuras:  # never held: nothing of them is a record
            c.execute("DELETE FROM meta WHERE chave = ?", (f"sala:pessoal:{aid}",))
            c.execute("DELETE FROM appointments WHERE id = ?", (aid,))
        c.execute("DELETE FROM tasks WHERE patient_id = ? AND feita_em IS NULL AND resposta = ''", (pid,))
        c.execute("UPDATE medidas SET ativa = 0 WHERE patient_id = ?", (pid,))
        c.execute("UPDATE alerts SET resolvido_em = ? WHERE patient_id = ? AND resolvido_em IS NULL", (agora, pid))
        c.execute("UPDATE transcricoes SET ativa = 0 WHERE patient_id = ?", (pid,))
        _sem_espera(c, pid)
        # the app: the account goes (its sessions with it), the invites too; the login says it was closed
        c.execute("DELETE FROM invites WHERE patient_id = ?", (pid,))
        c.execute("DELETE FROM users WHERE patient_id = ? AND papel = 'pac'", (pid,))
        encerrado = json.dumps({"email": conta["email"].lower(), "senha": conta["senha"]}) if conta else ""
        c.execute("UPDATE patients SET status_antes = ?, status = 'arquivado', arquivado_em = ?, guardar_ate = ?, alta_followup_em = NULL, "
                  "acesso_encerrado = ? WHERE id = ?", (p["status"] if p["status"] in ("ativo", "alta") else "alta", agora, ate, encerrado, pid))
        log(c, "psi", logic.psicologo(), f"Arquivou o cadastro de {p['nome']}. O prontuário e os pagamentos ficam guardados até {_dia(ate)}."
            + (f" {_plural(len(futuras), 'sessão futura cancelada', 'sessões futuras canceladas')}." if futuras else ""))
    if conta:
        central.tirar_conta(conta["email"], auth.slug_atual())
    return ate


def apagar(pid: int, motivo: str = "Excluiu um cadastro sem atendimentos.") -> None:
    """The record and everything linked to it, gone. The day's record keeps one line that names no one."""
    p = _paciente(pid)
    conta = db.value("SELECT email FROM users WHERE patient_id = ? AND papel = 'pac'", pid)
    with db.tx() as c:
        for (aid,) in c.execute("SELECT id FROM appointments WHERE patient_id = ?", (pid,)).fetchall():
            c.execute("DELETE FROM meta WHERE chave = ?", (f"sala:pessoal:{aid}",))
        _sem_espera(c, pid)
        # what points to the patient without going with it (ON DELETE SET NULL, or no link at all)
        c.execute("DELETE FROM imagens WHERE papel = 'comprovante' AND id IN (SELECT comprovante FROM lancamentos WHERE patient_id = ?) "
                  "AND id NOT IN (SELECT comprovante FROM despesas WHERE comprovante IS NOT NULL)", (pid,))
        c.execute("DELETE FROM lancamentos WHERE patient_id = ?", (pid,))
        c.execute("DELETE FROM notas_fiscais WHERE patient_id = ?", (pid,))
        c.execute("DELETE FROM afazeres WHERE patient_id = ?", (pid,))
        c.execute("DELETE FROM patients WHERE id = ?", (pid,))  # sessions, charges, invites, the app's account... (ON DELETE CASCADE)
        # the lines of the day's record that named them ("Cadastrou Ana Souza.")
        nome = p["nome"].strip()
        if nome:
            for i, t in c.execute("SELECT id, texto FROM activity WHERE instr(texto, ?) > 0", (nome,)).fetchall():
                if re.search(rf"(?<!\w){re.escape(nome)}(?!\w)", t):
                    c.execute("DELETE FROM activity WHERE id = ?", (i,))
        log(c, "psi", logic.psicologo(), motivo)
    if conta:
        central.tirar_conta(conta, auth.slug_atual())


def ligada() -> bool:
    return os.environ.get("NAVID_APAGAR_ARQUIVADOS") == "1"


def apagar_vencidos() -> int:
    """logic.limpeza, once a day, only with NAVID_APAGAR_ARQUIVADOS=1: the archived patients whose 5 years are over."""
    if not ligada():
        return 0
    hoje = db.now().date().isoformat()
    ids = [r["id"] for r in db.rows("SELECT id FROM patients WHERE status = 'arquivado' AND guardar_ate IS NOT NULL AND guardar_ate < ?", hoje)]
    for pid in ids:
        apagar(pid, "Apagou um cadastro arquivado depois do prazo de guarda.")
    return len(ids)


def encerrado(email: str, senha: str) -> bool:
    """At the clinic's door: this e-mail and password were an archived patient's login (auth.entrar says so)."""
    email = (email or "").strip().lower()
    if not email:
        return False
    for r in db.rows("SELECT acesso_encerrado FROM patients WHERE status = 'arquivado' AND acesso_encerrado != '' "
                     "AND json_extract(acesso_encerrado, '$.email') = ?", email):
        d = db.loads(r["acesso_encerrado"], {})
        if d.get("senha") and auth.confere_senha(senha or "", d["senha"]):
            return True
    return False
