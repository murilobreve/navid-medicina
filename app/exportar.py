"""Every record of the clinic in one file, for the psychologist to keep or take elsewhere (LGPD, art. 18, V): the
patients, the sessions, the charges and the payments as spreadsheets, and each patient's prontuário as text. Only the
psychologist in charge downloads it (equipe.py), and the download goes to the team's history.

Contract for other fronts: GET /api/exportar answers a ZIP (Configurações, Dados)."""

import csv
import io
import re
import unicodedata
import zipfile

from fastapi import APIRouter, Response

from . import db, logic
from .db import log

router = APIRouter(prefix="/api")

PACIENTES = [("id", "Código"), ("nome", "Nome"), ("cpf", "CPF"), ("nascimento", "Nascimento"), ("telefone", "Celular"), ("email", "E-mail"),
             ("status", "Situação"), ("desde", "Desde"), ("alta_em", "Alta em"), ("tipo", "Particular ou convênio"), ("carteirinha", "Carteirinha"),
             ("valor", "Valor da sessão"), ("frequencia", "Frequência"), ("abordagem", "Abordagem"), ("endereco", "Endereço"),
             ("contato_emergencia", "Contato de emergência"), ("responsavel_nome", "Responsável"), ("responsavel_cpf", "CPF do responsável"),
             ("demanda", "Demanda"), ("contrato_aceito_em", "Contrato aceito em")]
SESSOES = [("id", "Código"), ("patient_id", "Código do paciente"), ("nome", "Paciente"), ("inicio", "Início"), ("duracao", "Duração (min)"),
           ("status", "Situação"), ("iniciada_em", "Começou em"), ("encerrada_em", "Terminou em")]
COBRANCAS = [("id", "Código"), ("patient_id", "Código do paciente"), ("nome", "Paciente"), ("descricao", "Descrição"), ("valor", "Valor"),
             ("vencimento", "Vencimento"), ("pago_em", "Pago em"), ("forma", "Forma"), ("cancelada_em", "Cancelada em"),
             ("convenio", "Convênio"), ("receita_em", "Recibo do Receita Saúde em")]
PAGAMENTOS = [("data", "Data"), ("origem", "Origem"), ("nome", "Paciente ou pagador"), ("descricao", "Descrição"), ("valor", "Valor"), ("forma", "Forma")]


def _celula(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.2f}".replace(".", ",")
    s = str(v)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s  # a name typed as =SOMA(...) stays text


def _planilha(colunas: list[tuple[str, str]], linhas: list[dict]) -> str:
    """Semicolons and decimal comma, UTF-8 with BOM: the way a Brazilian spreadsheet opens it."""
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";", lineterminator="\r\n")
    w.writerow([r for _, r in colunas])
    w.writerows([[_celula(linha.get(k)) for k, _ in colunas] for linha in linhas])
    return "﻿" + buf.getvalue()


def _arquivo(nome: str) -> str:
    """"Ana Lúcia Souza" -> "ana-lucia-souza": a file name every system opens."""
    s = unicodedata.normalize("NFD", nome or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60] or "paciente"


def montar() -> bytes:
    from .main import assemble_record  # late: main imports this module
    pacientes = db.rows("SELECT * FROM patients ORDER BY nome, id")
    sessoes = db.rows("SELECT a.*, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id ORDER BY a.inicio, a.id")
    cobrancas = db.rows("SELECT ch.*, p.nome, COALESCE(cv.nome, '') convenio FROM charges ch JOIN patients p ON p.id = ch.patient_id "
                        "LEFT JOIN convenios cv ON cv.id = ch.convenio_id ORDER BY ch.vencimento, ch.id")
    pagamentos = [{"data": c["pago_em"], "origem": "Cobrança", "nome": c["nome"], "descricao": c["descricao"], "valor": c["valor"] - (c["glosa"] or 0),
                   "forma": c["forma"]} for c in cobrancas if c["pago_em"]]
    pagamentos += [{"data": l["pago_em"], "origem": "Fluxo de caixa", "nome": l["paciente"] or l["pagador"] or "", "descricao": l["descricao"],
                    "valor": l["valor"], "forma": ""}
                   for l in db.rows("SELECT l.*, p.nome paciente FROM lancamentos l LEFT JOIN patients p ON p.id = l.patient_id "
                                    "WHERE l.tipo = 'entrada' AND l.pago_em IS NOT NULL")]
    pagamentos.sort(key=lambda x: x["data"] or "")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("pacientes.csv", _planilha(PACIENTES, pacientes))
        z.writestr("sessoes.csv", _planilha(SESSOES, sessoes))
        z.writestr("cobrancas.csv", _planilha(COBRANCAS, cobrancas))
        z.writestr("pagamentos.csv", _planilha(PAGAMENTOS, pagamentos))
        for p in pacientes:  # the record as the CFP lists it, with the finished evolutions
            z.writestr(f"prontuarios/{p['id']}-{_arquivo(p['nome'])}.txt", assemble_record(p["id"])["texto"] + "\n")
        z.writestr("LEIA-ME.txt", "Dados da clínica exportados do Navid em " + db.now().strftime("%d/%m/%Y às %H:%M") + ".\n\n"
                   "pacientes.csv, sessoes.csv, cobrancas.csv e pagamentos.csv abrem em qualquer planilha (separadas por ponto e vírgula).\n"
                   "Em prontuarios/, o prontuário de cada paciente, com as evoluções finalizadas.\n\n"
                   "São dados de saúde, protegidos pelo sigilo profissional e pela LGPD: guarde este arquivo em lugar seguro.\n")
    return buf.getvalue()


@router.get("/exportar")
def exportar():
    """The ZIP, made in this request's thread (a big clinic takes a few seconds), never kept on the server."""
    dados = montar()
    n = db.value("SELECT COUNT(*) FROM patients") or 0
    with db.tx() as c:
        log(c, "psi", logic.psicologo(), f"Baixou todos os dados da clínica: {n} {'paciente' if n == 1 else 'pacientes'}, com sessões, cobranças e prontuários.")
    nome = f"navid-dados-{db.now().date().isoformat()}.zip"
    return Response(dados, media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{nome}"', "Cache-Control": "no-store"})
