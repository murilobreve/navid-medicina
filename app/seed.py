"""A consultório's file, empty: the tables cleared and the working hours, approaches and automations to start with.
The address (the slug) survives. Every consultório starts empty: the psychologist adds their own patients."""

import hashlib
import json

from . import db, logic

# the money that is not a session (lancamentos: what patients and plans paid, with names and CPFs) and the data
# imports go with the patients, before them
# medicina do trabalho first: the company's portal logins, its workers' exams and invoices go before what they point at
OCUPACIONAIS = ["psico_respostas", "psico_pesquisas", "oc_chamadas", "fatura_itens", "faturas", "esocial_eventos", "cats", "pgr_acoes", "pgr_riscos", "sst_documentos", "atendimento_exames",
                "atendimentos", "afastamentos", "empresa_solicitacoes", "empresa_usuarios", "trabalhadores", "cargo_exames", "cargo_riscos",
                "empresa_cargos", "empresa_setores", "empresa_unidades", "empresas"]
TABLES = OCUPACIONAIS + ["push_fila", "contratos", "afazeres", "pendencias_marcas", "questionarios", "nota_versoes", "nota_anexos", "transcricao_trechos", "transcricoes", "consentimentos", "checkins", "retornos", "medida_respostas", "medidas", "planos", "documentos",
          "registros", "activity", "outbox", "automation_runs", "alerts", "moods", "scales", "notas_fiscais", "charges", "lancamentos", "tasks", "notes",
          "blocks", "eventos", "appointments", "waitlist", "migracao_itens", "migracao_arquivos", "migracoes", "patients", "automations", "profile", "meta"]

HORARIOS = {"dias": [0, 1, 2, 3, 4], "inicio": "08:00", "fim": "20:00", "intervalo": ["12:00", "13:00"]}



def reset(slug: str | None = None) -> None:
    """Empty the consultório's file. Its address (the slug) survives."""
    slug = slug or db.value("SELECT valor FROM meta WHERE chave = 'slug'")
    # the client companies' logins go with their companies, also from the index of e-mails
    portal = [r["email"] for r in db.rows("SELECT email FROM users WHERE papel = 'empresa'")] if _tem("users") else []
    with db.tx() as c:
        if portal:
            c.execute("DELETE FROM users WHERE papel = 'empresa'")
        # the receipts of those entries go with them (a cost's receipt stays with the cost)
        c.execute("DELETE FROM imagens WHERE papel = 'comprovante' AND id IN (SELECT comprovante FROM lancamentos) "
                  "AND id NOT IN (SELECT comprovante FROM despesas WHERE comprovante IS NOT NULL)")
        for t in TABLES:
            c.execute(f"DELETE FROM {t}")
        c.execute("INSERT INTO profile (id, horarios, chave_pix, abordagens, mostrar_horarios) VALUES (1, ?, '', ?, 0)",
                  (json.dumps(HORARIOS), json.dumps(["tcc"])))
        for chave, _, _ in logic.AUTOMACOES:
            c.execute("INSERT INTO automations (chave, ligada) VALUES (?, 1)", (chave,))
        c.execute("INSERT INTO meta (chave, valor) VALUES ('modo', 'vazio')")
        c.execute("INSERT INTO meta (chave, valor) VALUES ('cores_v3', '1')")
        if slug:
            c.execute("INSERT INTO meta (chave, valor) VALUES ('slug', ?)", (slug,))
    _tirar_do_indice(portal, slug)


def _tem(tabela: str) -> bool:
    return bool(db.value("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", tabela))


def _tirar_do_indice(emails: list[str], slug: str | None) -> None:
    if emails and slug:
        from . import central  # the index of e-mails (central builds on db only)
        for e in emails:
            central.tirar_conta(e, slug)


# Earlier default messages, known by their SHA-256 (the old wording is kept out of the code on purpose): from before the
# platform was called "Navid Plataforma de Psicologia"; the welcome that said "aqui está o seu acesso" with no link in
# it; the two that came after it, one still saying "anamnese" (now "questionário inicial"); and the ones that named
# the platform to the patient, the charge without its value and due day, and the receipt "referente à" anything. A
# saved copy the psychologist never changed leaves the saved ones, so the default (whichever applies) takes its place.
TEXTOS_ANTIGOS = {"cadastro": {"2ca60e075e2a005869e5657a8b13b744d98321753ad7ca6aa3bdd32b72d1b17c",
                              "016b105dbe7ad9deb3819b6a2f0b622c7ffde055ca2a052e926a9101077654e2",
                              "e0d6aa42800f4ad73db4958ccc97f9611f7974daad1d4829cf9a7583421dbda3",
                              "bc3107b81cb989ebf242acca5b1c77e7c027dd9eeae6c83eaf4b1e79f667d315",
                              "cf0e488150804762438249a7b71a3fbc6e5cc99e68f4aa2797985180589fba38",
                              "686271010d1ada977eadc8f935686f3c662fe1ab1309857dc9bebfdfa2b0070f"},
                  "convite": {"01d8e1066c522e9f066b774a56062a32f6a0ae7833136a51cbc473bfac3245db"},
                  "cobranca": {"7bc92e228ac1a2d4f0aedafcd6d40094ae70e7f0300ac12ff29c0a79aa6e6803"},
                  "recibo": {"577e0d36475e22f7fa9b8966ed1059ace224012a975b11fd58bd0f399dfb4bc3"}}


def _nome_da_plataforma(c) -> None:
    salvo = c.execute("SELECT mensagens FROM profile WHERE id = 1").fetchone()
    msgs = db.loads(salvo[0] if salvo else None, {})
    if not isinstance(msgs, dict):
        return
    antigos = [k for k, hs in TEXTOS_ANTIGOS.items()
               if isinstance(msgs.get(k), str) and hashlib.sha256(msgs[k].strip().encode()).hexdigest() in hs]
    if antigos:
        c.execute("UPDATE profile SET mensagens = ? WHERE id = 1",
                  (json.dumps({k: v for k, v in msgs.items() if k not in antigos}, ensure_ascii=False),))


def apagar_dados() -> None:
    """Erase the patients, sessions, notes, payments and cash-flow entries, and the data imports; the psychologist's own
    settings (name, CRP, photo, colours, messages, approaches, hours) and costs stay. Also clears the invented patients earlier versions put in a new consultório."""
    antes = db.row("SELECT * FROM profile WHERE id = 1") or {}
    reset()
    manter = {k: v for k, v in antes.items() if k != "id"}
    if manter:
        with db.tx() as c:
            c.execute(f"UPDATE profile SET {', '.join(k + ' = ?' for k in manter)} WHERE id = 1", tuple(manter.values()))


def ensure() -> None:
    if db.value("SELECT COUNT(*) FROM profile") and not db.value("SELECT 1 FROM meta WHERE chave = 'cores_v3'"):
        # Navid's own look became "Noite azul" (soft blues, Inter Tight titles): a consultório still on an earlier
        # default (yellow and graphite, then blue and black, the serif titles) follows the new one, once; a choice
        # made after this is kept
        with db.tx() as c:
            c.execute("UPDATE profile SET cor = '', cor_escura = '' WHERE (upper(cor) IN ('', '#FFD21A') AND upper(cor_escura) IN ('', '#1C1E21')) "
                      "OR (upper(cor) = '#2962FF' AND upper(cor_escura) = '#000000')")
            for pid, est in c.execute("SELECT id, estilo FROM profile").fetchall():
                e = db.loads(est, {})
                if e.get("fonte") == "editorial":
                    e.pop("fonte")
                    c.execute("UPDATE profile SET estilo = ? WHERE id = ?", (json.dumps(e), pid))
            c.execute("INSERT OR IGNORE INTO meta (chave, valor) VALUES ('cores_v3', '1')")
    if db.value("SELECT COUNT(*) FROM profile") == 0:
        reset()
        return
    # the relationship options gained the feminine form
    with db.tx() as c:
        c.execute("UPDATE patients SET emergencia_vinculo = emergencia_vinculo || '(a)' WHERE emergencia_vinculo IN ('Filho', 'Amigo')")
        # "No dia da sessão" became "A cada sessão"
        c.execute("UPDATE patients SET dia_pagamento = 'cada_sessao' WHERE dia_pagamento = 'sessao'")
    with db.tx() as c:
        _nome_da_plataforma(c)
        # a questionnaire is known by its column: the monthly ones from before it existed get it
        c.execute(f"UPDATE tasks SET questionario = substr(titulo, 11) WHERE questionario = '' AND titulo IN ({', '.join('?' * len(logic.ESCALAS))})",
                  tuple(f"Responder {k}" for k in logic.ESCALAS))
    if db.value("SELECT valor FROM meta WHERE chave = 'modo'") == "exemplo":
        apagar_dados()
    elif db.value("SELECT 1 FROM patients WHERE abordagem = '' LIMIT 1"):
        # a consultório from before the approaches: everyone starts in the main one
        with db.tx() as c:
            logic.definir_abordagens(c, logic.abordagens_do_consultorio())
