"""Every record of the clinic in one file, for the psychologist to keep or take elsewhere (LGPD, art. 18, V): the
patients, the sessions, the charges and the payments as spreadsheets, each patient's prontuário as text, and every file
attached to a record (manuscrito.py), decrypted, as it was sent: the photographed page, the child's drawing, the tablet's
PDF. With it the psychologist can throw the paper away and still own everything. Only the psychologist in charge
downloads it (equipe.py), and the download goes to the team's history.

The ZIP is written to a temporary file, one attachment decrypted at a time, and streamed from there: a big clinic's
files never sit in memory together.

Contract for other fronts: GET /api/exportar answers a ZIP (Configurações, Dados)."""

import csv
import io
import re
import tempfile
import unicodedata
import zipfile

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from . import db, logic, manuscrito
from .db import log

router = APIRouter(prefix="/api")

PACIENTES = [("id", "Código"), ("nome", "Nome"), ("cpf", "CPF"), ("nascimento", "Nascimento"), ("telefone", "Celular"), ("email", "E-mail"),
             ("status", "Situação"), ("desde", "Desde"), ("alta_em", "Alta em"), ("tipo", "Particular ou convênio"), ("carteirinha", "Carteirinha"),
             ("valor", "Valor da sessão"), ("frequencia", "Frequência"), ("abordagem", "Abordagem"), ("endereco", "Endereço"),
             ("contato_emergencia", "Contato de emergência"), ("responsavel_nome", "Responsável"), ("responsavel_cpf", "CPF do responsável"),
             ("demanda", "Demanda"), ("contrato_aceito_em", "Contrato aceito em"),
             ("arquivado_em", "Arquivado em"), ("guardar_ate", "Guardar até")]  # an archived patient is here too (exclusao.py)
SESSOES = [("id", "Código"), ("patient_id", "Código do paciente"), ("nome", "Paciente"), ("inicio", "Início"), ("duracao", "Duração (min)"),
           ("status", "Situação"), ("iniciada_em", "Começou em"), ("encerrada_em", "Terminou em")]
COBRANCAS = [("id", "Código"), ("patient_id", "Código do paciente"), ("nome", "Paciente"), ("descricao", "Descrição"), ("valor", "Valor"),
             ("vencimento", "Vencimento"), ("pago_em", "Pago em"), ("forma", "Forma"), ("cancelada_em", "Cancelada em"),
             ("convenio", "Convênio"), ("receita_em", "Recibo do Receita Saúde em")]
PAGAMENTOS = [("data", "Data"), ("origem", "Origem"), ("nome", "Paciente ou pagador"), ("descricao", "Descrição"), ("valor", "Valor"), ("forma", "Forma")]
ANEXOS = [("patient_id", "Código do paciente"), ("paciente", "Paciente"), ("data", "Data do registro"), ("registro", "Registro"),
          ("situacao", "Situação"), ("nome", "Nome do arquivo enviado"), ("tipo", "Tipo"), ("bytes", "Tamanho (bytes)"),
          ("criado_em", "Enviado em"), ("caminho", "Arquivo neste ZIP")]
TIPO_ANEXO = {"imagem": "Foto ou imagem", "pdf": "PDF", "documento": "Word", "texto": "Texto"}
EXTENSAO = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/heic": ".heic",
            "application/pdf": ".pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx", "text/plain": ".txt"}
JA_COMPRIMIDO = ("imagem", "pdf", "documento")   # a photo, a PDF or a Word goes in as it is: deflating them again only costs time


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


def _nome_arquivo(nome: str, mime: str) -> str:
    """The name the psychologist gave the file, safe in any system's folder, with its kind's extension."""
    s = re.sub(r'[\x00-\x1f<>:"/\\|?*]+', "_", unicodedata.normalize("NFC", nome or "")).strip(" .")[:90] or "arquivo"
    ext = EXTENSAO.get(mime.split(";")[0], "")
    return s if not ext or s.lower().endswith(ext) or (ext == ".jpg" and s.lower().endswith(".jpeg")) else s + ext


def _anexos(z: zipfile.ZipFile, pastas: dict[int, str]) -> list[dict]:
    """Every file attached to a record goes into its patient's folder, decrypted, one at a time:
    pacientes/<código-nome>/anexos/<data>_<registro>_<nome>. A finished record's file taken out of it (still in its
    history, as an annulled document is) goes to anexos/removidos/. The list returned is the index, anexos.csv."""
    linhas, usados = [], set()
    for a in db.rows("SELECT a.id, a.note_id, a.nome, a.tipo, a.mime, a.bytes, a.criado_em, a.removido_em, n.patient_id, n.data, "
                     "n.avulsa, n.appointment_id, n.rascunho, p.nome paciente FROM nota_anexos a JOIN notes n ON n.id = a.note_id "
                     "JOIN patients p ON p.id = n.patient_id ORDER BY p.nome, p.id, n.data, n.id, a.ordem, a.id"):
        avulso = a["avulsa"] or not a["appointment_id"]
        registro = f"{'registro-avulso' if avulso else 'evolucao'}-{a['note_id']}"
        pasta = f"pacientes/{pastas.get(a['patient_id']) or a['patient_id']}/anexos" + ("/removidos" if a["removido_em"] else "")
        caminho = f"{pasta}/{(a['data'] or '')[:10]}_{registro}_{_nome_arquivo(a['nome'], a['mime'])}"
        if caminho in usados:  # two files of the same name in one record
            base, ponto, ext = caminho.rpartition(".")
            caminho = f"{base}-{a['id']}.{ext}" if ponto and "/" not in ext else f"{caminho}-{a['id']}"
        usados.add(caminho)
        bruto = db.value("SELECT dados FROM nota_anexos WHERE id = ?", a["id"])
        try:
            dados = manuscrito._decifrar(bruto, a["id"], a["note_id"])
        except Exception as e:  # noqa: BLE001 - a file that can't be opened is listed as such, never stops the export
            print("exportar, anexo:", type(e).__name__)
            dados, caminho = None, ""
        if dados is not None:
            info = zipfile.ZipInfo(caminho, date_time=_quando_zip(a["criado_em"]))
            info.external_attr = 0o644 << 16  # readable once extracted
            info.compress_type = zipfile.ZIP_STORED if a["tipo"] in JA_COMPRIMIDO else zipfile.ZIP_DEFLATED
            z.writestr(info, dados)
        situacao = (f"Tirado do registro em {_dia(a['removido_em'])} (guardado no histórico)" if a["removido_em"]
                    else "Rascunho" if a["rascunho"] else "No prontuário")
        linhas.append({"patient_id": a["patient_id"], "paciente": a["paciente"], "data": _dia(a["data"]),
                       "registro": ("Registro avulso" if avulso else "Evolução da sessão") + f" de {_dia(a['data'])}",
                       "situacao": situacao if dados is not None else "Não deu para abrir este arquivo", "nome": a["nome"],
                       "tipo": TIPO_ANEXO.get(a["tipo"], a["tipo"]), "bytes": a["bytes"], "criado_em": _dia(a["criado_em"]), "caminho": caminho})
    return linhas


def _quando_zip(s: str | None) -> tuple[int, int, int, int, int, int]:
    """When the file was sent, as the ZIP keeps it (and the folder shows it once extracted)."""
    try:
        return (max(1980, int(s[:4])), int(s[5:7]), int(s[8:10]), int(s[11:13] or 0), int(s[14:16] or 0), int(s[17:19] or 0))
    except (TypeError, ValueError, IndexError):
        return (1980, 1, 1, 0, 0, 0)


def _dia(s: str | None) -> str:
    return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if s and len(s) >= 10 else ""


def clinico(p: dict) -> str:
    """Everything else the record holds about one patient, in plain text: what the screens show and the CFP asks to keep
    (documents issued, questionnaires, what the patient sent, the anamnese, the safety plan, the contracts accepted) and
    the psychologist's personal notes of each session. A private registro (the patient's "só para mim") stays out, as
    on every screen."""
    from . import contrato, documentos, jornada, questionario_inicial, sala  # late: they build on main's modules
    pid, partes = p["id"], [f"Dados clínicos de {p['nome']}", f"Exportado em {db.now().strftime('%d/%m/%Y às %H:%M')}."]
    def secao(titulo: str, linhas: list[str]):
        if linhas:
            partes.extend(["", titulo.upper(), *linhas])
    docs = documentos.com_estado(db.rows("SELECT id, tipo, titulo, texto, criado_em FROM documentos WHERE patient_id = ? ORDER BY criado_em, id", pid))
    secao("Documentos emitidos", [f"\n{d['titulo']} ({d['tipo']}), {_dia(d['criado_em'])}"
                                  + (f". ANULADO em {_dia(d['anulado_em'])}: {d['anulado_motivo']}" if d.get("anulado_em") else "")
                                  + (f". Substituído pela versão de {_dia(d['substituido_por']['criado_em'])}" if d.get("substituido_por") else "")
                                  + f"\n{d['texto'].strip()}" for d in docs])
    secao("Questionários", [f"{_dia(e['data'])}: {e['tipo']}, {e['pontos']} pontos. Respostas: {e['respostas']}"
                            for e in db.rows("SELECT tipo, pontos, respostas, data FROM scales WHERE patient_id = ? ORDER BY data, id", pid)])
    secao("Questionário inicial (anamnese)", [f"{r['rotulo']}: {r['valor'].strip()}" for r in questionario_inicial.respostas(p) if str(r["valor"]).strip()])
    regs = db.rows("SELECT tipo, campos, criado_em FROM registros WHERE patient_id = ? AND COALESCE(privado, 0) = 0 ORDER BY criado_em, id", pid)
    secao("Registros enviados pelo paciente", [f"{_dia(r['criado_em'])}, {r['tipo']}: "
                                               + "; ".join(f"{c.get('rotulo', c.get('chave', ''))}: {c.get('valor', '')}" if isinstance(c, dict) else str(c)
                                                           for c in (db.loads(r["campos"], []) if isinstance(db.loads(r["campos"], []), list) else [db.loads(r["campos"], {})]))
                                               for r in regs])
    secao("Humor", [f"{_dia(m['criado_em'])}: {m['valor']} de 10" + (f". {m['texto']}" if m["texto"] else "")
                    for m in db.rows("SELECT valor, texto, criado_em FROM moods WHERE patient_id = ? ORDER BY criado_em", pid)])
    secao("Check-ins antes das sessões", [f"{_dia(c['criado_em'])}: chega {c['chegada'] if c['chegada'] is not None else '-'} de 10" + (f". Quer trazer: {c['trazer']}" if c["trazer"] else "")
                                          for c in db.rows("SELECT chegada, trazer, criado_em FROM checkins WHERE patient_id = ? ORDER BY criado_em", pid)])
    secao("Tarefas", [f"{_dia(t['enviada_em'])}: {t['titulo']}" + (f", feita em {_dia(t['feita_em'])}" if t["feita_em"] else ", não feita") + (f". Resposta: {t['resposta']}" if t["resposta"] else "")
                      for t in db.rows("SELECT titulo, enviada_em, feita_em, resposta FROM tasks WHERE patient_id = ? ORDER BY enviada_em", pid)])
    plano = jornada.plano_do_paciente(pid)
    if plano:
        secao(f"Plano de segurança (versão {plano['versao']}, {_dia(plano['atualizado_em'])})",
              [f"{k}: {v if isinstance(v, str) else '; '.join(map(str, v)) if isinstance(v, list) else v}" for k, v in plano["campos"].items() if v])
    secao("Contratos aceitos", [f"\nVersão {c['versao']}, aceito em {_dia(c['aceito_em'])} por {c['aceito_por'] or 'paciente'}\n{(c['texto'] or '').strip()}"
                                for c in contrato.aceitos(pid)])
    pessoais = []
    for a in db.rows("SELECT id, inicio FROM appointments WHERE patient_id = ? ORDER BY inicio", pid):
        n = sala.notas_pessoais(a["id"])
        if n.strip():
            pessoais.append(f"Sessão de {_dia(a['inicio'])}: {n.strip()}")
    secao("Notas pessoais do psicólogo (fora do prontuário)", pessoais)
    return "\n".join(partes) + "\n"


def montar(destino=None):
    """The ZIP, written into `destino` (a file open for writing); without one, its bytes."""
    if destino is None:
        buf = io.BytesIO()
        montar(buf)
        return buf.getvalue()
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
    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("pacientes.csv", _planilha(PACIENTES, pacientes))
        z.writestr("sessoes.csv", _planilha(SESSOES, sessoes))
        z.writestr("cobrancas.csv", _planilha(COBRANCAS, cobrancas))
        z.writestr("pagamentos.csv", _planilha(PAGAMENTOS, pagamentos))
        for p in pacientes:  # the record as the CFP lists it, with the finished evolutions; and the rest of what it holds
            z.writestr(f"prontuarios/{p['id']}-{_arquivo(p['nome'])}.txt", assemble_record(p["id"])["texto"] + "\n")
            z.writestr(f"dados-clinicos/{p['id']}-{_arquivo(p['nome'])}.txt", clinico(p))
        anexos = _anexos(z, {p["id"]: f"{p['id']}-{_arquivo(p['nome'])}" for p in pacientes})
        z.writestr("anexos.csv", _planilha(ANEXOS, anexos))
        ocupacional = _ocupacional(z)
        z.writestr("LEIA-ME.txt", "Dados da clínica exportados do Navid em " + db.now().strftime("%d/%m/%Y às %H:%M") + ".\n\n"
                   "pacientes.csv, sessoes.csv, cobrancas.csv e pagamentos.csv abrem em qualquer planilha (separadas por ponto e vírgula).\n"
                   "Em prontuarios/, o prontuário de cada paciente, com as evoluções finalizadas.\n"
                   "Em dados-clinicos/, o resto do que a clínica guarda de cada paciente: documentos emitidos (os anulados marcados), "
                   "questionários, anamnese, registros, humor, check-ins, tarefas, plano de segurança, contratos aceitos e as suas notas pessoais.\n"
                   "Em pacientes/, a pasta de cada paciente com anexos/: cada arquivo anexado a um registro do prontuário (fotos de anotações, "
                   "desenhos, PDFs, Word), no formato em que foi enviado, com o nome começando pela data e pelo registro. Os arquivos tirados "
                   "de um registro já salvo ficam em anexos/removidos/. A lista de todos, com o registro de cada um, está em anexos.csv.\n\n"
                   + ("Em medicina-do-trabalho/, uma planilha por tabela da medicina do trabalho (" + ", ".join(ocupacional) + "): empresas, "
                      "estrutura, riscos e PCMSO, colaboradores, afastamentos, atendimentos e exames com os resultados, ASOs, PGR, documentos, CATs, "
                      "eventos do eSocial, faturas, pedidos das empresas, os acessos do portal (sem senhas) e as pesquisas psicossociais anônimas. "
                      "Em medicina-do-trabalho/documentos/, os arquivos de cada documento de SST (a pasta é o id em sst_documentos.csv). "
                      "O prontuário ocupacional fica guardado por 20 anos depois do desligamento (NR-7).\n\n" if ocupacional else "")
                   + "São dados de saúde, protegidos pelo sigilo profissional e pela LGPD: guarde este arquivo em lugar seguro.\n")


# Navid Medicina do Trabalho: every table of the clinic's occupational work, as it is kept (the portal's logins without
# their passwords nor invite codes)
TABELAS_OC = ["empresas", "empresa_unidades", "empresa_setores", "empresa_cargos", "cargo_riscos", "cargo_exames", "exames_catalogo", "trabalhadores",
              "afastamentos", "atendimentos", "atendimento_exames", "pgr_riscos", "pgr_acoes", "sst_documentos", "cats", "esocial_eventos", "faturas",
              "fatura_itens", "empresa_solicitacoes", "psico_pesquisas", "psico_respostas"]


def _ocupacional(z: zipfile.ZipFile) -> list[str]:
    feitas = []
    for t in TABELAS_OC:
        linhas = db.rows(f"SELECT * FROM {t} ORDER BY id") if t != "exames_catalogo" else db.rows("SELECT * FROM exames_catalogo ORDER BY chave")
        if not linhas:
            continue
        cols = [(c, c) for c in linhas[0] if c != "folha_emitida"]
        z.writestr(f"medicina-do-trabalho/{t}.csv", _planilha(cols, linhas))
        feitas.append(t)
    from . import sst_arquivos  # the files of the SST documents, as they were sent (the signed PDFs), and the sheets issued
    arquivos = db.rows(f"SELECT {sst_arquivos.COLUNAS} FROM sst_arquivos ORDER BY documento_id, id")
    for a in arquivos:
        _, dados = sst_arquivos.conteudo(a["id"])
        z.writestr(f"medicina-do-trabalho/documentos/{a['documento_id']}/{a['id']}-{re.sub(r'[^A-Za-z0-9._ -]+', '_', a['nome'])[:100]}", dados)
    if arquivos:
        z.writestr("medicina-do-trabalho/sst_arquivos.csv", _planilha([(c, c) for c in arquivos[0]], arquivos))
        feitas.append("sst_arquivos")
    for d in db.rows("SELECT id, tipo, folha_emitida FROM sst_documentos WHERE folha_emitida != ''"):
        z.writestr(f"medicina-do-trabalho/documentos/{d['id']}/{d['tipo']}-emitido.html", d["folha_emitida"])
    acessos = db.rows("SELECT a.empresa_id, u.nome, u.email, a.master, a.permissoes, a.setores, a.unidades, a.cargo, a.ativo, a.convidado_em "
                      "FROM empresa_usuarios a JOIN users u ON u.id = a.user_id ORDER BY a.empresa_id, u.nome")
    if acessos:
        z.writestr("medicina-do-trabalho/acessos_do_portal.csv", _planilha([(c, c) for c in acessos[0]], acessos))
        feitas.append("acessos_do_portal")
    return feitas


def _pedacos(f, tamanho: int = 1024 * 1024):
    try:
        while bloco := f.read(tamanho):
            yield bloco
    finally:
        f.close()


@router.get("/exportar")
def exportar():
    """The ZIP, made in this request's thread (a big clinic takes a few seconds) into a temporary file that goes away
    once sent: never kept on the server."""
    arq = tempfile.TemporaryFile()
    try:
        montar(arq)
        tamanho = arq.tell()
        arq.seek(0)
    except BaseException:
        arq.close()
        raise
    n = db.value("SELECT COUNT(*) FROM patients") or 0
    with db.tx() as c:
        log(c, "psi", logic.psicologo(), f"Baixou todos os dados da clínica: {n} {'paciente' if n == 1 else 'pacientes'}, com sessões, cobranças e prontuários.")
    nome = f"navid-dados-{db.now().date().isoformat()}.zip"
    return StreamingResponse(_pedacos(arq), media_type="application/zip",
                             headers={"Content-Disposition": f'attachment; filename="{nome}"', "Cache-Control": "no-store",
                                      "Content-Length": str(tamanho)})
