"""Navid's server: the API under /api and the built screens (web/dist) for everything else.

Run with `uv run uvicorn app.main:app --port 8000` (or the rodar-local script)."""

import asyncio
import difflib
import gzip
import hashlib
import html
import json
import sqlite3
import os
import re
import threading
import unicodedata
import urllib.request
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse

from . import (abordagens, admin, agenda, artigos, asaas, auth, autenticador, backup, busca, calendario, central, contrato, contrato_ia, creditos, custos, db,
               documentos, documentos_ia, envio, equipe, estilo, evolucao, exclusao, exportar, financeiro, gestao, ia, jornada, logic, manuscrito, meusite, migracao, nfse, pendencias,
               personalizar, plano, push, questionario_inicial, questionarios, sala, secretaria, seed, transcricao, tributos, video, whatsapp, wiki)
# Navid Medicina do Trabalho: as empresas clientes, os atendimentos ocupacionais, SST e eSocial, o faturamento e o portal da empresa
from . import (atendimentos, comercial, elaborar, faturamento, indicadores_oc, ocupacional, painel_ocupacional, portal_empresa, psicossocial, recepcao,
               sst, sst_arquivos)
from . import anotacoes  # the test build for someone's own computer (ferramentas/pacote_teste.py): what they would change
from .auth import own_patient, paciente
from .db import iso, log

DIST = Path(__file__).resolve().parent.parent / "web" / "dist"

# every call out (e-mail, WhatsApp, push, backups, the video relay) goes with Navid's name: services behind Cloudflare
# refuse urllib's own "Python-urllib" (error 1010), and the call fails without a word. A request that names itself keeps it
_saida = urllib.request.build_opener()
_saida.addheaders = [("User-Agent", "Navid/1.0 (+https://navid.com.br)")]
urllib.request.install_opener(_saida)

# A minute of automations runs in a worker thread. Shutdown sets _parar and takes _rodando, so the minute that is
# running finishes before the database files close (closing them under it crashes the process) and none starts after.
_rodando = threading.Lock()
_parar = threading.Event()


def _minuto() -> None:
    """Every consultório's reminders, charges and follow-ups; one that fails doesn't stop the others."""
    for slug, arq in central.todos():
        try:
            with db.usar(arq):
                logic.run_automations()
                logic.emails_da_fila()       # the receipts just queued, by the server's e-mail to the patients with an address
                logic.riscos_por_email()     # a risk alert, also by e-mail: only that there is one
                asaas.vigiar()               # the Pix automático's safety net under the webhook
                whatsapp.enviar_fila(slug)   # the reminders just queued, by WhatsApp to the patients who agreed
                if logic.limpeza():          # once a day
                    auth.limpar()
                    migracao.limpar()        # files of imports left unfinished for 30 days
                nfse.minuto()                # notes queued by a payment, and the ones Focus NFe is still processing
                push.drenar()                # the phone's notices queued above and by the requests, sent outside any transaction
        except Exception as e:
            print(f"automações de {slug}:", e)
    backup.talvez()  # the night's encrypted copy outside Fly, when a bucket is set up


def _avisos() -> None:
    """On Fly, what is missing before patients' data goes in: printed at every start, also listed in the admin area."""
    if not os.environ.get("FLY_APP_NAME"):
        return
    faltas = [
        ("NAVID_CHAVE_MESTRA", "a chave mestra está no mesmo disco que os bancos (e nas cópias do disco)"),
        ("NAVID_CODIGO_CADASTRO", "qualquer pessoa cria uma clínica"),
        ("NAVID_ADMIN_SENHA_HASH", "a senha do admin embutido é a que está no código"),
        ("NAVID_BACKUP_URL", "nenhuma cópia sai do Fly"),
        ("NAVID_CONTATO_EMAIL", "a Política de Privacidade fica sem o e-mail do encarregado de dados"),
    ]
    if envio.dois_fatores():
        faltas.append(("NAVID_SMTP_HOST", "os códigos por e-mail não saem: ninguém conclui o cadastro nem entra de um aparelho novo"))
    for var, porque in faltas:
        if not os.environ.get(var):
            print(f"[atenção] sem {var}: {porque}.")


def _preparar() -> None:
    _avisos()
    central.garantir_admin_embutido()
    # the single consultório of the first versions becomes the first one in the index, where it is
    if not central.todos() and db.legado().exists():
        with db.usar(db.legado()):
            if db.value("SELECT 1 FROM users WHERE papel = 'psi'"):
                p = db.row("SELECT nome, nome_consultorio FROM profile WHERE id = 1") or {}
                slug = db.value("SELECT valor FROM meta WHERE chave = 'slug'") or central.novo_slug(p.get("nome_consultorio") or p.get("nome") or "consultorio")
                with db.tx() as c:
                    c.execute("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('slug', ?)", (slug,))
                central.registrar(slug, db.legado())
                for u in db.rows("SELECT email, papel FROM users"):
                    central.conta(u["email"], slug, u["papel"])
    for _, arq in central.todos():
        with db.usar(arq):
            seed.ensure()


def _minuto_seguro() -> None:
    with _rodando:
        if not _parar.is_set():
            _minuto()


async def _every_minute():
    while True:
        try:
            await asyncio.to_thread(_minuto_seguro)
        except Exception as e:  # a bad minute never stops the next one
            print("automações:", e)
        await asyncio.sleep(60)


@asynccontextmanager
async def lifespan(_app):
    _parar.clear()
    _preparar()
    task = asyncio.create_task(_every_minute())
    yield
    task.cancel()
    _parar.set()
    await asyncio.to_thread(_rodando.acquire)  # the minute that is running, if any, finishes first
    try:
        db.close()
        central.close()
    finally:
        _rodando.release()


# the route map (/docs, /redoc, /openapi.json) only on one's own computer: on the server it would hand out every route
_NO_SERVIDOR = bool(os.environ.get("FLY_APP_NAME"))
app = FastAPI(title="Navid", lifespan=lifespan, **({"docs_url": None, "redoc_url": None, "openapi_url": None} if _NO_SERVIDOR else {}))
app.middleware("http")(auth.gate)


# a spreadsheet of workers or of companies, in base64 (up to 10 MB), by the clinic or by the company's portal
IMPORTACOES_OC = ("/api/oc/importar/previa", "/api/oc/importar/confirmar", "/api/oc/importar/empresas", "/api/portal/importar/previa",
                  "/api/portal/importar/confirmar")


@app.middleware("http")
async def _tamanho(request: Request, call_next):
    """Refuse a body larger than the screens ever send before it is read: the photo of the consultório is
    under 400 KB and only the posts sent to the phone (up to ten images) are larger. The machine has 256 MB."""
    limite = 24 * 1024 * 1024 if request.url.path == "/api/posts/celular" else 2 * 1024 * 1024  # a stretch of audio is ~100 KB
    if migracao.ENVIO.fullmatch(request.url.path) or request.url.path in (contrato_ia.ROTA, "/api/secretaria/anexos", *IMPORTACOES_OC) \
            or manuscrito.ENVIO.fullmatch(request.url.path):
        limite = migracao.MAX_CORPO  # one file of a data import, the contract to import or a file for Íris (up to 10 MB), in base64
    if sst_arquivos.ENVIO.fullmatch(request.url.path) or elaborar.ENVIO.fullmatch(request.url.path):
        limite = sst_arquivos.MAX_CORPO  # a signed document, a PGR to read (up to 15 MB), in base64
    if request.headers.get("content-length") is None and "chunked" in request.headers.get("transfer-encoding", "").lower():
        # a body sent in pieces would get past the size check: the screens always say how big it is
        return JSONResponse({"detail": "Envie o tamanho do conteúdo."}, status_code=411)
    try:
        n = int(request.headers.get("content-length") or 0)
    except ValueError:
        return JSONResponse({"detail": "Tamanho do conteúdo inválido."}, status_code=400)
    if n > limite:
        return JSONResponse({"detail": "Arquivo grande demais."}, status_code=413)
    return await call_next(request)

# the API's answers, compressed as they go (level 5: some 4% larger than 9, for a quarter of the CPU); the built files are
# compressed once instead (_arquivo)
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=5)


def _endereco_principal(request: Request) -> str | None:
    """NAVID_HOST_PRINCIPAL (www.navid.com.br): the bare domain and the fly.dev address lead to it, so a login, its cookie
    and the camera's permission live at one address. Only pages and GETs: the health check and the API's writes stay."""
    principal = (os.environ.get("NAVID_HOST_PRINCIPAL") or "").strip().lower()
    if not principal or request.method not in ("GET", "HEAD") or request.url.path == "/api/health":
        return None
    host = (request.headers.get("host") or "").split(":")[0].lower()
    if host == principal or not (host == principal.removeprefix("www.") or host.endswith(".fly.dev")):
        return None
    return f"https://{principal}{request.url.path}" + (f"?{request.url.query}" if request.url.query else "")


@app.middleware("http")
async def _seguranca(request: Request, call_next):
    """The browser's own guards, on every answer: HTTPS from then on, no other site framing the consultório (clickjacking),
    no guessing of file types, the camera and the microphone for Navid alone, and, on the pages, scripts only from Navid.
    Invite links carry a token in the path: other sites get the origin only, never the path."""
    destino = _endereco_principal(request)
    r = RedirectResponse(destino, status_code=301) if destino else await call_next(request)
    h = r.headers
    h.setdefault("X-Content-Type-Options", "nosniff")
    h.setdefault("X-Frame-Options", "SAMEORIGIN")
    h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    h.setdefault("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()")
    if auth._https(request):
        h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    if h.get("content-type", "").startswith("text/html"):
        host = (request.headers.get("host") or "").split(":")[0]
        ws = f" wss://{host} ws://{host}" if re.fullmatch(r"[a-z0-9.-]+", host or "") else ""
        h.setdefault("Content-Security-Policy",
                     "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; "
                     f"font-src 'self' data:; connect-src 'self'{ws}; media-src 'self' blob:; frame-src 'self'; frame-ancestors 'self'; "
                     "object-src 'none'; base-uri 'self'; form-action 'self'")
    return r

app.include_router(auth.router)
app.include_router(anotacoes.router)
app.include_router(jornada.router)
app.include_router(sala.router)
app.include_router(questionarios.router)
app.include_router(questionario_inicial.router)
app.include_router(personalizar.router)
app.include_router(video.router)
app.include_router(admin.router)
app.include_router(plano.router)
app.include_router(autenticador.router)
app.include_router(secretaria.router)
app.include_router(whatsapp.router)
app.include_router(busca.router)
app.include_router(busca.api)
app.include_router(evolucao.router)
app.include_router(meusite.router)
app.include_router(artigos.router)
app.include_router(financeiro.router)
app.include_router(tributos.router)
app.include_router(agenda.router)
app.include_router(calendario.router)
app.include_router(migracao.router)
app.include_router(creditos.router)
app.include_router(pendencias.router)
app.include_router(contrato.router)
app.include_router(push.router)
app.include_router(nfse.router)
app.include_router(asaas.router)
app.include_router(contrato_ia.router)
app.include_router(documentos.router)
app.include_router(documentos_ia.router)
app.include_router(manuscrito.router)
app.include_router(equipe.router)
app.include_router(exportar.router)
app.include_router(exclusao.router)  # before /api/patients/{pid}: /api/patients/arquivados is its own route
app.include_router(ocupacional.router)
app.include_router(atendimentos.router)
app.include_router(sst.router)
app.include_router(sst_arquivos.router)
app.include_router(elaborar.router)
app.include_router(faturamento.router)
app.include_router(portal_empresa.router)
app.include_router(painel_ocupacional.router)
app.include_router(recepcao.router)
app.include_router(comercial.router)
app.include_router(indicadores_oc.router)
app.include_router(psicossocial.router)
app.add_exception_handler(ia.SemCota, creditos.sem_cota)  # an AI feature with no requests left: 402 that names it


@app.exception_handler(ValueError)
@app.exception_handler(KeyError)
@app.exception_handler(TypeError)
@app.exception_handler(AttributeError)
async def _dados_invalidos(req: Request, e: Exception):
    """A missing field or a date that doesn't parse is the form's fault, not a server crash."""
    print(f"dados inválidos em {req.method} {req.url.path}: {e!r}")
    return JSONResponse({"detail": "Confira os campos: algum ficou vazio ou num formato que não deu para ler."}, status_code=422)


@app.exception_handler(sqlite3.IntegrityError)
async def _repetido(req: Request, e: Exception):
    """Two clicks that both got through (an answer already saved): the first one counts."""
    print(f"repetido em {req.method} {req.url.path}: {e!r}")
    return JSONResponse({"detail": "Isso já foi registrado."}, status_code=409)


class _Json(JSONResponse):
    """A long answer written as JSON in the route's own thread. Returned as plain data, FastAPI's encoder would walk every
    value again in the event loop, holding up every other request (several times slower than json.dumps on a list)."""
    def render(self, content) -> bytes:
        return json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=jsonable_encoder).encode()


def _dia(d: str) -> tuple[str, str]:
    """A day as a range the inicio index can use: d <= inicio < the next day."""
    return d, (date.fromisoformat(d) + timedelta(days=1)).isoformat()


def _numero(v, nome: str, minimo: float, maximo: float) -> float:
    try:
        n = float(str(v).replace(",", "."))
    except ValueError:
        raise HTTPException(422, f"{nome}: escreva um número.") from None
    if not minimo <= n <= maximo:
        raise HTTPException(422, f"{nome} precisa ficar entre {minimo:g} e {maximo:g}.")
    return n


# ------------------------------------------------------------------ helpers
def _patient(pid: int) -> dict:
    p = db.row("SELECT * FROM patients WHERE id = ?", pid)
    if not p:
        raise HTTPException(404, "Paciente não encontrado.")
    return p


def _appt(aid: int) -> dict:
    a = db.row("SELECT a.*, p.nome, p.contato_emergencia, p.demanda, p.escala FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?", aid)
    if not a:
        raise HTTPException(404, "Sessão não encontrada.")
    return a


def _me() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


def _charge(ch: dict) -> dict:
    ch["status"] = logic.charge_status(ch)
    return ch


def _idade(nasc: str | None) -> int | None:
    try:
        n = date.fromisoformat(nasc) if nasc else None
    except ValueError:
        n = None
    if not n:
        return None
    h = db.now().date()
    return h.year - n.year - ((h.month, h.day) < (n.month, n.day))


# the session's columns a patient sees; the notes of the room (rascunho, rascunho_copiado), the psychologist's reading of
# the case and the Meet bookkeeping never leave the server for the patient's phone
PARA_PACIENTE = ("id", "patient_id", "inicio", "duracao", "status", "primeira", "confirmada_em", "sala_espera_em", "iniciada_em", "encerrada_em")


def _onde(pid: int) -> dict | None:
    """A patient seen at the consultório: the address, and whether the room still opens (a consultório that sees people
    both ways may have a session by video now and then; one that only sees them in person never does)."""
    if not logic.presencial(pid):
        return None
    p = db.row("SELECT modalidade, mostrar_endereco, end_logradouro FROM profile WHERE id = 1") or {}
    return {"endereco": logic.endereco_consultorio(), "video": meusite.modalidade(p) != "presencial"}


def _para_paciente(a: dict, cfg: dict | None = None, onde: dict | None | bool = False) -> dict:
    """An appointment as the patient may see it: without the notes the psychologist is typing in the room,
    and with where it happens (Navid's room or the Meet link: video.link_da_sessao; at the consultório: `presencial`).
    `onde`: _onde() read once for a list of the same patient's sessions."""
    out = {k: a[k] for k in PARA_PACIENTE if k in a}  # what it may see, named: a new column stays out until it's added here
    out["sala"] = video.link_da_sessao(a, cfg)
    out["presencial"] = _onde(a["patient_id"]) if onde is False and "patient_id" in a else (onde or None)
    return out


def _status_vivo(a: dict) -> dict:
    """An appointment as the screens show it: in progress while its room is open."""
    if a["status"] in ("agendada", "confirmada") and a.get("iniciada_em") and not a.get("encerrada_em"):
        a["status"] = "andamento"
    return a


# ------------------------------------------------------------------ overview
# the profile as the screens read it from the overview (the menu's name, photo and colours, the agenda's hours, the Pix
# key...); the rest, like the contract's text and the site's drafts, comes from /api/profile on the screens that use it
PERFIL_VISAO = ("nome", "nome_consultorio", "crp", "cidade", "titulo_prof", "email", "telefone", "cor", "cor_escura", "estilo", "foto",
                "foto_tipo", "foto_psi", "frase", "apresentacao", "boas_vindas", "instagram", "modalidade", "aceitando", "mostrar_horarios",
                "mostrar_whatsapp", "chave_pix", "valor_sessao", "duracao", "horarios", "antecedencia_cancelamento",
                "antecedencia_agendamento", "confirmar_quando", "abordagens", "slug", "dominio", "modo")


@app.get("/api/overview")
def overview():
    logic.em_dia(90)  # the minute loop runs them; this covers only a loop that fell behind
    agora = db.now()
    hoje = agora.date().isoformat()
    sessoes = [_status_vivo(a) for a in db.rows(
        "SELECT a.*, p.nome, p.demanda, p.status pstatus FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE a.inicio >= ? AND a.inicio < ? ORDER BY a.inicio", *_dia(hoje))]
    vivas = [a for a in sessoes if a["status"] in ("agendada", "confirmada", "andamento")
             and datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"]) > agora]
    proxima = vivas[0] if vivas else None
    mes, ant = hoje[:7], _mes_anterior(hoje[:7])
    # the Financeiro's own numbers (app/financeiro.py): what a plan refused never came in, a plan's session it will not
    # pay is not to receive, and "A receber" is the same as the Financeiro's card it opens
    recebido = financeiro.recebido(f"{mes}-01", hoje)
    recebido_ant = financeiro.recebido(f"{ant}-01", f"{ant}-{hoje[8:10]}")  # up to the same day (as text, the 31st of a shorter month too)
    receber = financeiro.a_receber(hoje)
    a_receber, atrasado = receber["a_receber"], receber["atrasado"]
    ativos = db.value("SELECT COUNT(*) FROM patients WHERE status = 'ativo'")
    semana_fim = (agora.date() + timedelta(days=7)).isoformat()
    semana = db.value("SELECT COUNT(*) FROM appointments WHERE status IN ('agendada', 'confirmada') AND inicio > ? AND substr(inicio, 1, 10) < ?",
                      iso(agora), semana_fim)
    alertas = equipe.filtrar_alertas(db.rows("SELECT * FROM alerts WHERE resolvido_em IS NULL ORDER BY CASE tipo WHEN 'risco' THEN 0 WHEN 'aviso' THEN 1 ELSE 2 END, criado_em DESC"))
    tarefas_pend = db.value("SELECT COUNT(*) FROM tasks WHERE feita_em IS NULL")
    tarefas_feitas = db.value("SELECT COUNT(*) FROM tasks WHERE feita_em >= ?", iso(agora - timedelta(days=7)))
    espera = db.value("SELECT COUNT(*) FROM waitlist")
    if equipe.eh_membro():
        # a member of the team sees the day by their switches: the agenda without what is clinical, the money with its switch
        sessoes = equipe.filtrar_sessoes(sessoes) if equipe.pode("agenda_ver") else []
        vivas = [a for a in sessoes if a["status"] in ("agendada", "confirmada", "andamento")
                 and datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"]) > agora]
        proxima = vivas[0] if vivas else None
        if not equipe.pode("financeiro_ver"):
            recebido = recebido_ant = a_receber = atrasado = 0
        if not equipe.ve_clinico(None):
            tarefas_pend = tarefas_feitas = 0
        if not equipe.pode("espera"):
            espera = 0
    perfil = _profile()
    eu = auth.eu()
    return _Json({
        "agora": iso(agora),
        "perfil": equipe.filtrar_perfil({k: v for k, v in perfil.items() if k in PERFIL_VISAO}),
        "sessoes": sessoes,
        "proxima": proxima,
        "kpis": {
            "sessoes_hoje": len([a for a in sessoes if a["status"] != "cancelada"]),
            "feitas_hoje": len([a for a in sessoes if a["status"] == "realizada"]),
            "recebido_mes": recebido, "recebido_mes_anterior": recebido_ant,
            "a_receber": a_receber, "atrasado": atrasado,
            "ativos": ativos, "proximos_7_dias": semana,
        },
        "alertas": alertas,
        "tarefas": {"pendentes": tarefas_pend, "feitas_7_dias": tarefas_feitas},
        "espera": espera,
        # the day's record names what each patient did (a questionnaire, a mood): for clinical access to everyone only.
        # The home shows the latest six; the whole record is in Automações
        "atividade": db.rows("SELECT * FROM activity WHERE quando >= ? AND quando < ? ORDER BY quando DESC, id DESC LIMIT 6", *_dia(hoje))
                     if equipe.ve_clinico(None) else [],
        "sala_espera": [a for a in sessoes if a.get("sala_espera_em") and a["status"] in ("agendada", "confirmada")],
        # with the rest, so the reminder to turn the authenticator app on shows in the first frame instead of pushing the screen
        "autenticador": bool(eu and autenticador.ativo(eu["id"])),
        # the new consultório's first steps: what the rest can't tell (new: no session done yet; the hours changed from the
        # default; the steps skipped)
        "primeiros_passos": None if equipe.eh_membro() else {
            "nova": not db.value("SELECT 1 FROM appointments WHERE status = 'realizada' LIMIT 1"),
            "horarios": perfil["horarios"] != seed.HORARIOS, "feitos": pendencias.passos_feitos(),
            # the way to the first session: a patient invited to the app, a session booked, and which patient to go to
            "convidou": bool(db.value("SELECT 1 FROM invites LIMIT 1") or db.value("SELECT 1 FROM users WHERE papel = 'pac' LIMIT 1")),
            "marcou": bool(db.value("SELECT 1 FROM appointments WHERE status != 'cancelada' LIMIT 1")),
            "paciente": db.value("SELECT id FROM patients WHERE status = 'ativo' ORDER BY id LIMIT 1")},
    })


def _mes_anterior(m: str) -> str:
    y, mm = int(m[:4]), int(m[5:7])
    return f"{y - 1}-12" if mm == 1 else f"{y}-{mm - 1:02d}"


# ------------------------------------------------------------------ profile
def _profile() -> dict:
    p = db.row("SELECT * FROM profile WHERE id = 1") or {}
    p["horarios"] = db.loads(p.get("horarios"), seed.HORARIOS)
    p["abordagens"] = abordagens.do_consultorio(p.get("abordagens"))
    p["mensagens"] = db.loads(p.get("mensagens"), {})
    p["estilo"] = estilo.com_padrao(p.get("estilo"))
    p["metas"] = db.loads(p.get("metas"), {})
    p["slug"] = auth.slug_atual()
    p["foto"], p["foto_psi"] = auth.url_foto("foto", p.get("foto"), p["slug"]), auth.url_foto("foto_psi", p.get("foto_psi"), p["slug"])
    p["dominio"] = auth.dominio()
    p["modo"] = db.value("SELECT valor FROM meta WHERE chave = 'modo'") or "vazio"
    p.pop("asaas", None)  # the Asaas key, encrypted: only asaas.py reads it, and GET /api/asaas tells the screen what it needs
    return p


@app.get("/api/profile")
def get_profile():
    return equipe.filtrar_perfil(_profile())


def _chave_pix_ok(chave: str) -> bool:
    """A key the Banco Central would take: CPF or CNPJ (with or without punctuation), e-mail, a phone with its area code
    (+55 or not) or a random key. web/src/lib/pix.ts writes it the bank's way in the code."""
    if "@" in chave:
        return bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", chave)) and len(chave) <= 77
    if re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", chave):
        return True
    if not re.fullmatch(r"[+\d\s().\-/]+", chave):
        return False
    d = re.sub(r"\D", "", chave)
    return (len(d) == 11 and (jornada.cpf_valido(d) or d[2] == "9")) or len(d) == 14 or len(d) == 10 or (len(d) in (12, 13) and d.startswith("55"))


def _hhmm(v) -> bool:
    return isinstance(v, str) and bool(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v))


def _horarios(v, duracao: int) -> str:
    """The working hours as the agenda and the public page read them (agenda.Expediente): HH:MM, at least one session
    between the first start and the end of the day, weekdays 0 (Monday) to 6 once each, and the lunch break inside the day.
    No day at all is allowed (the screen says the page then offers no times)."""
    if not isinstance(v, dict):
        raise HTTPException(422, "Os horários vieram num formato inesperado.")
    ini, fim, pausa = v.get("inicio"), v.get("fim"), v.get("intervalo") or []
    if not _hhmm(ini) or not _hhmm(fim):
        raise HTTPException(422, "Escreva os horários no formato 08:00.")
    minutos = lambda s: int(s[:2]) * 60 + int(s[3:])  # noqa: E731
    if minutos(fim) - minutos(ini) < duracao:
        raise HTTPException(422, f"A última sessão precisa terminar pelo menos {duracao} minutos depois do horário da primeira.")
    dias = v.get("dias") or []
    if not isinstance(dias, list) or any(type(d) is not int or not 0 <= d <= 6 for d in dias) or len(set(dias)) != len(dias):
        raise HTTPException(422, "Os dias de atendimento vieram num formato inesperado.")
    if pausa:
        if not isinstance(pausa, list) or len(pausa) != 2 or not all(_hhmm(x) for x in pausa):
            raise HTTPException(422, "Escreva o intervalo no formato 12:00.")
        if pausa[0] >= pausa[1]:
            raise HTTPException(422, "O intervalo precisa terminar depois de começar.")
        if pausa[0] < ini or pausa[1] > fim:
            raise HTTPException(422, f"O intervalo precisa ficar entre {ini} e {fim}, dentro do horário de atendimento.")
    return json.dumps({"dias": sorted(dias), "inicio": ini, "fim": fim, "intervalo": list(pausa)})


def _igual(a, b) -> bool:
    """One field of the profile as the screen holds it and as the file has it (160 and 160.0, None and '')."""
    if all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in (a, b)):
        return float(a) == float(b)
    if isinstance(a, (dict, list)) or isinstance(b, (dict, list)):
        return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
    return str("" if a is None else a) == str("" if b is None else b)


# how the conflict message names each field the settings screen saves
ROTULOS_PERFIL = {"nome": "o nome profissional", "crp": "o CRP", "email": "o e-mail", "telefone": "o WhatsApp", "nome_consultorio": "o nome da clínica",
                  "cor": "as cores", "cor_escura": "as cores", "apresentacao": "a apresentação", "boas_vindas": "a mensagem de boas-vindas",
                  "estilo": "o layout", "mensagens": "as mensagens", "abordagens": "as abordagens", "valor_sessao": "o valor da sessão",
                  "duracao": "a duração da sessão", "antecedencia_cancelamento": "a regra de cancelamento",
                  "antecedencia_agendamento": "a antecedência para marcar", "horarios": "os horários", "chave_pix": "a chave Pix", "cidade": "a cidade"}


@app.put("/api/profile")
def put_profile(body: dict = Body(...)):
    # `_antes`: what the screen loaded for each field it changes. Another tab or person saved one of them meanwhile:
    # nothing is saved, instead of silently undoing their change
    antes = body.pop("_antes", None)
    if isinstance(antes, dict) and antes:
        atual = equipe.filtrar_perfil(_profile())
        mudaram = list(dict.fromkeys(ROTULOS_PERFIL.get(k, "uma configuração") for k, v in antes.items()
                                     if k in body and k in atual and not _igual(v, atual[k])))
        if mudaram:
            nomes = ", ".join(mudaram[:-1]) + (" e " if len(mudaram) > 1 else "") + mudaram[-1]
            raise HTTPException(409, f"Enquanto você editava, {nomes} {'mudaram' if len(mudaram) > 1 or nomes.startswith(('os ', 'as ')) else 'mudou'} "
                                     "em outra aba ou com outra pessoa. Para não desfazer essa mudança, nada foi salvo. Recarregue a página para ver como ficou.")
    body = equipe.corpo_do_perfil(body)  # a member changes only what their switches cover
    campos = ["nome", "crp", "abordagem", "email", "telefone", "valor_sessao", "duracao", "chave_pix", "cidade", "antecedencia_cancelamento",
              "nome_consultorio", "apresentacao", "boas_vindas", "cor", "cor_escura", "foto", "foto_tipo", "foto_psi", "instagram", "aceitando", "mostrar_whatsapp", "titulo_prof",
              "contrato_texto", "mostrar_horarios", "antecedencia_agendamento", "confirmar_quando",
              "end_logradouro", "end_bairro", "end_uf", "end_cep", "mostrar_endereco", "seo_titulo", "seo_descricao"]
    sets = {k: body[k] for k in campos if k in body}
    for k, limite in (("nome_consultorio", 80), ("apresentacao", 1200), ("boas_vindas", 600)):
        if k in sets:
            sets[k] = str(sets[k] or "").strip()[:limite]
    # what goes on documents and into the patients' Pix code is checked here, not discovered by a patient's bank
    if "nome" in sets:
        sets["nome"] = re.sub(r"\s+", " ", str(sets["nome"] or "")).strip()[:120]
        if len(sets["nome"]) < 3:  # it signs the messages, receipts, the contract and the Pix code
            raise HTTPException(422, "Escreva o seu nome profissional, com pelo menos 3 letras.")
    if "email" in sets:
        sets["email"] = str(sets["email"] or "").strip().lower()
        if sets["email"] and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", sets["email"]):
            raise HTTPException(422, "Esse e-mail não parece certo. Confira.")
    if "crp" in sets:
        sets["crp"] = str(sets["crp"] or "").strip().upper()
        if db.value("SELECT ramo FROM profile WHERE id = 1") == "medicina_trabalho":
            # Navid Medicina do Trabalho: the field holds the CRM of the clinic's technical director, with the UF
            if sets["crp"] and not re.fullmatch(r"(CRM[\s/-]*)?([A-Z]{2}[\s/-]*)?\d{3,7}([\s/-]*[A-Z]{2})?", sets["crp"]):
                raise HTTPException(422, "Escreva o CRM com o número e a UF, por exemplo 123456/SP.")
        elif sets["crp"] and not re.fullmatch(r"\d{2}\s*/\s*\d{3,6}(-?[A-Z])?", sets["crp"]):
            raise HTTPException(422, "Escreva o CRP com a região e o número, por exemplo 06/123456.")
    if "chave_pix" in sets:
        sets["chave_pix"] = str(sets["chave_pix"] or "").strip()
        if sets["chave_pix"] and not _chave_pix_ok(sets["chave_pix"]):
            raise HTTPException(422, "Essa chave Pix não parece certa. Use o CPF, o CNPJ, o e-mail, o celular com DDD ou a chave aleatória.")
    if "instagram" in sets:
        sets["instagram"] = str(sets["instagram"] or "").strip().lstrip("@").split("/")[-1][:30]
        if sets["instagram"] and not re.fullmatch(r"[A-Za-z0-9._]{1,30}", sets["instagram"]):
            raise HTTPException(422, "O Instagram tem só letras, números, ponto e sublinhado.")
    if "contrato_texto" in sets:
        sets["contrato_texto"] = str(sets["contrato_texto"] or "").strip()[:6000]
        if sets["contrato_texto"] == ((db.value("SELECT contrato_texto FROM profile WHERE id = 1") or "").strip()):
            del sets["contrato_texto"]  # unchanged: patients don't need to accept it again
        else:
            sets["contrato_em"] = iso(db.now())
            sets["contrato_versao"] = contrato.nova_versao(db.row("SELECT contrato_versao FROM profile WHERE id = 1") or {})
    if "confirmar_quando" in sets and not sets["confirmar_quando"]:
        del sets["confirmar_quando"]  # the whole profile sent back before a choice: nothing chosen yet
    if "confirmar_quando" in sets and sets["confirmar_quando"] not in logic.CONFIRMAR:
        raise HTTPException(422, "Escolha quando confirmar as sessões.")
    if "antecedencia_agendamento" in sets:
        sets["antecedencia_agendamento"] = int(_numero(sets["antecedencia_agendamento"], "A antecedência para agendar", 2, 168))
    for k, limite in (("end_logradouro", 120), ("end_bairro", 60), ("seo_titulo", 70), ("seo_descricao", 160)):
        if k in sets:
            sets[k] = re.sub(r"\s+", " ", str(sets[k] or "")).strip()[:limite]
    if "end_uf" in sets:
        sets["end_uf"] = str(sets["end_uf"] or "").strip().upper()
        if sets["end_uf"] and not re.fullmatch(r"[A-Z]{2}", sets["end_uf"]):
            raise HTTPException(422, "O estado é a sigla de duas letras, por exemplo SP.")
    if "end_cep" in sets:
        sets["end_cep"] = re.sub(r"\D", "", str(sets["end_cep"] or ""))
        if sets["end_cep"] and len(sets["end_cep"]) != 8:
            raise HTTPException(422, "O CEP tem 8 números.")
    for k in ("aceitando", "mostrar_whatsapp", "mostrar_horarios", "mostrar_endereco"):
        if k in sets:
            sets[k] = int(bool(sets[k]))
    if "titulo_prof" in sets and sets["titulo_prof"] not in ("", "Psicóloga", "Psicólogo"):
        raise HTTPException(422, "Assinatura desconhecida.")
    for k in ("cor", "cor_escura"):
        if k in sets and sets[k] and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(sets[k])):
            raise HTTPException(422, "A cor precisa estar no formato #RRGGBB.")
    if "foto_tipo" in sets and sets["foto_tipo"] not in ("foto", "logo"):
        raise HTTPException(422, "A imagem é uma foto ou um logo.")
    for k in ("foto", "foto_psi"):
        if k in sets and not str(sets[k] or "").startswith("data:"):
            # the address the profile shows it at, sent back: a picture comes only as a data URL (or by /fotos/perfil)
            del sets[k]
            if k == "foto":
                sets.pop("foto_tipo", None)
        if sets.get(k) and (not re.fullmatch(r"data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+", sets[k]) or len(sets[k]) > 400_000):
            raise HTTPException(422, "A imagem precisa ser JPG, PNG ou WebP de até 300 KB.")
    antigo = db.row("SELECT telefone, foto, foto_psi, chave_pix FROM profile WHERE id = 1") or {}
    if "telefone" in sets:
        fone = re.sub(r"\D", "", str(sets["telefone"] or ""))
        # checked when it changes (the site's wizard and the page's WhatsApp button need the area code)
        if fone and fone != re.sub(r"\D", "", antigo.get("telefone") or "") and not 10 <= len(fone) <= 13:
            raise HTTPException(422, "Escreva o WhatsApp com DDD, por exemplo (11) 98765-4321.")
    trocadas = [k for k in ("foto", "foto_psi") if k in sets and (sets[k] or "") != (antigo.get(k) or "")]  # their crops no longer apply
    if "estilo" in body:
        try:
            sets["estilo"] = estilo.valida({**estilo.com_padrao(db.value("SELECT estilo FROM profile WHERE id = 1")), **(body["estilo"] or {})})
        except (ValueError, TypeError) as e:
            raise HTTPException(422, str(e) or "Opção de aparência desconhecida.")
    if "metas" in body:
        try:
            sets["metas"] = gestao.valida_metas(body["metas"])
        except ValueError as e:
            raise HTTPException(422, str(e) if str(e)[:1].isupper() else "Meta inválida.")
        except TypeError:
            raise HTTPException(422, "Meta inválida.")
    if "mensagens" in body:
        if not isinstance(body["mensagens"], dict) or set(body["mensagens"]) - set(logic.MENSAGENS):
            raise HTTPException(422, "Mensagem desconhecida.")
        for k, v in body["mensagens"].items():  # a word this message never fills would reach the patient as typed
            if estranhas := logic.palavras_estranhas(k, str(v)):
                raise HTTPException(422, f"A mensagem \"{logic.MENSAGENS[k][0]}\" não preenche " + ", ".join("{" + w + "}" for w in estranhas)
                                    + ". Use só: " + ", ".join("{" + w + "}" for w in sorted(logic.palavras_da(k))) + ".")
        sets["mensagens"] = json.dumps({k: str(v).strip()[:1500] for k, v in body["mensagens"].items() if str(v).strip()})
    if "valor_sessao" in sets:
        sets["valor_sessao"] = _numero(sets["valor_sessao"], "O valor da sessão", 1, 100000)
    if "duracao" in sets:
        sets["duracao"] = int(_numero(sets["duracao"], "A duração da sessão", 15, 240))
    if "antecedencia_cancelamento" in sets:
        sets["antecedencia_cancelamento"] = int(_numero(sets["antecedencia_cancelamento"], "A antecedência para desmarcar", 0, 168))
    if "horarios" in body:
        sets["horarios"] = _horarios(body["horarios"], int(sets.get("duracao") or db.value("SELECT duracao FROM profile WHERE id = 1") or 50))
    novas = None
    if "abordagens" in body:
        novas = abordagens.valida(body["abordagens"])
        if not novas:
            raise HTTPException(422, "Escolha pelo menos uma abordagem.")
        sets.pop("abordagem", None)  # the text follows the list
    soltos: list[str] = []
    rotulados = [k for k in sets if k in ROTULOS_PERFIL]  # what the history names as changed
    antes_perfil = (db.row(f"SELECT {', '.join(rotulados)} FROM profile WHERE id = 1") or {}) if rotulados else {}
    if sets or novas:
        with db.tx() as c:
            if sets:
                c.execute(f"UPDATE profile SET {', '.join(k + ' = ?' for k in sets)} WHERE id = 1", tuple(sets.values()))
            if trocadas:
                soltos = meusite.soltar_recortes(c, trocadas)
            if "contrato_em" in sets:  # the first screen's text: who had accepted gets the new one, as before
                contrato.modelo_mudou(c, reenviar=True)
            if "chave_pix" in sets and sets["chave_pix"] != (antigo.get("chave_pix") or ""):
                logic.trocar_chave_pix(c, antigo.get("chave_pix") or "", sets["chave_pix"])
                if equipe.eh_membro():  # where the patients' money goes: the psychologist hears of it
                    logic.alertar(c, "aviso", "A chave Pix mudou", f"{(db.quem.get() or {}).get('nome') or 'Alguém da equipe'} trocou a chave Pix da clínica para "
                                  f"{sets['chave_pix'] or 'nenhuma'}. Confira se está certa.", link="/configuracoes?aba=pagamentos")
            if novas and novas != logic.abordagens_do_consultorio():
                logic.definir_abordagens(c, novas)
                log(c, "psi", _me(), "Mudou as abordagens da clínica: " + ", ".join(abordagens.ABORDAGENS[k]["curto"] for k in novas) + ".")
            mudou = list(dict.fromkeys(ROTULOS_PERFIL[k] for k in sets if k in ROTULOS_PERFIL and k in antes_perfil and not _igual(sets[k], antes_perfil[k])))
            log(c, "psi", _me() if "nome" not in sets else (sets["nome"] or "Psicólogo"), "Atualizou as configurações da clínica"
                + (": " + ", ".join(mudou) + "." if mudou else "."))
    meusite.descartar_originais(soltos)
    return equipe.filtrar_perfil(_profile())


@app.get("/api/gestao")
def painel_gestao(periodo: str = "6"):
    """The practice as a business: money, sessions, no-shows, how full the week is, who is drifting away."""
    return gestao.painel(periodo)


# ------------------------------------------------------------------ what the practice costs
def _custo(cid: int) -> dict:
    r = db.row("SELECT * FROM custos WHERE id = ?", cid)
    if not r:
        raise HTTPException(404, "Custo não encontrado.")
    return r


def _despesa(did: int) -> dict:
    d = db.row("SELECT * FROM despesas WHERE id = ?", did)
    if not d:
        raise HTTPException(404, "Conta não encontrada.")
    return d


def _custos(fn, *args):
    """custos.py says what is wrong with a ValueError; the screen gets that message, not the generic one."""
    try:
        return fn(*args)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


def _comprovante_existe(body: dict) -> None:
    if body.get("comprovante") and not db.value("SELECT 1 FROM imagens WHERE id = ? AND papel = 'comprovante'", str(body["comprovante"])):
        raise HTTPException(422, "O comprovante não foi encontrado. Envie de novo.")


@app.get("/api/custos")
def listar_custos(mes: str = ""):
    """A month's costs: the bills (from rules and one-offs), what was worked out from sessions and payments, and
    every rule, with the catalog of categories for the form."""
    m = _custos(custos.valida_mes, mes) if mes else custos.atual()
    return {**custos.do_mes(m), "atual": custos.atual(), "regras": custos.regras(), "catalogo": custos.catalogo(),
            "tipos": [{"chave": k, "nome": v} for k, v in custos.TIPOS.items()]}


@app.post("/api/custos")
def criar_custo(body: dict = Body(...)):
    _comprovante_existe(body)
    out = _custos(custos.criar, body)
    with db.tx() as c:
        log(c, "psi", _me(), f"Registrou um custo: {body.get('descricao', '').strip()[:60]}.")
    return out


@app.put("/api/custos/{cid}")
def editar_custo(cid: int, body: dict = Body(...)):
    """A rule's changes; a new way of repeating ends it the day before `a_partir_de` and answers the new rule's id."""
    novo = _custos(custos.editar, _custo(cid), body)
    return {"ok": True, **(novo or {})}


@app.post("/api/custos/{cid}/encerrar")
def encerrar_custo(cid: int, body: dict = Body(...)):
    """`ultimo_mes` (AAAA-MM) or, for a rule by day, `ultimo_dia` (AAAA-MM-DD): the last time it counts."""
    _custos(custos.encerrar, _custo(cid), str(body.get("ultimo_dia") or body.get("ultimo_mes") or ""))
    return {"ok": True}


@app.delete("/api/custos/{cid}")
def apagar_custo(cid: int):
    custos.apagar(_custo(cid))
    return {"ok": True}


@app.put("/api/despesas/{did}")
def editar_despesa(did: int, body: dict = Body(...)):
    _comprovante_existe(body)
    _custos(custos.editar_despesa, _despesa(did), body)
    return {"ok": True}


@app.delete("/api/despesas/{did}")
def remover_despesa(did: int):
    custos.remover_despesa(_despesa(did))
    return {"ok": True}


# ------------------------------------------------------------------ session transcripts
def _transcricao(tid: int) -> dict:
    t = db.row("SELECT * FROM transcricoes WHERE id = ?", tid)
    if not t:
        raise HTTPException(404, "Transcrição não encontrada.")
    return t


def _nome(pid: int) -> str:
    return db.value("SELECT nome FROM patients WHERE id = ?", pid) or "paciente"


@app.get("/api/transcricao")
def config_transcricao():
    return {**transcricao.config(), "versao_atual": transcricao.VERSAO, "termo": transcricao.TERMO_PSI, "termo_paciente": transcricao.TERMO_PACIENTE,
            "retencoes": [{"dias": k, "nome": v} for k, v in transcricao.RETENCOES.items()], "servidor": transcricao.motor_servidor(),
            "ia_disponivel": ia.configurada(evolucao.RECURSO), "ia_por_mes": evolucao.POR_MES,
            "so_no_brasil": db.so_no_brasil()}


@app.put("/api/transcricao")
def salvar_transcricao(body: dict = Body(...)):
    antes = transcricao.config()
    cfg = transcricao.salvar_config(body)
    if cfg["ativa"] != antes["ativa"] or cfg["aceite_em"] != antes["aceite_em"]:
        with db.tx() as c:
            log(c, "psi", _me(), "Ligou a transcrição das sessões e aceitou o termo." if cfg["ativa"] else "Desligou a transcrição das sessões.")
    if cfg["ia"] != antes["ia"]:
        with db.tx() as c:
            log(c, "psi", _me(), "Ligou o rascunho da evolução com IA." if cfg["ia"] else "Desligou o rascunho da evolução com IA.")
    return config_transcricao()


@app.post("/api/patients/{pid}/transcricao/consentimento")
def consentir_transcricao(pid: int, body: dict = Body(...)):
    """The patient authorizes (or takes it back) in their app; the psychologist records a signed paper term, or
    takes the authorization back for them. Taking it back stops a transcript running now."""
    own_patient(pid)
    _patient(pid)
    aceito = bool(body.get("aceito"))
    pelo_paciente = paciente() is not None
    if aceito and not transcricao.config()["ativa"]:
        raise HTTPException(409, "A transcrição não está ligada nesta clínica.")
    nome = _nome(pid)
    with db.tx() as c:
        transcricao.consentir(c, pid, aceito, "app" if pelo_paciente else "termo assinado", nome if pelo_paciente else _me())
        if not aceito:
            c.execute("UPDATE transcricoes SET ativa = 0, encerrada_em = COALESCE(encerrada_em, ?) WHERE patient_id = ? AND ativa = 1", (iso(db.now()), pid))
        if pelo_paciente:
            log(c, "pac", nome, "Autorizou a transcrição das sessões." if aceito else "Retirou a autorização para transcrever as sessões.")
            if not aceito:
                logic.alertar(c, "transcricao", f"{nome} retirou a autorização de transcrição",
                              "Nenhuma sessão nova será transcrita. As transcrições já feitas continuam até o prazo, e você pode apagá-las no prontuário.",
                              pid, f"/pacientes/{pid}?aba=prontuario")
        else:
            log(c, "psi", _me(), f"Registrou o termo de transcrição assinado por {nome}." if aceito else f"Retirou a autorização de transcrição de {nome}.")
    return _transcricao_do_paciente(pid)


@app.post("/api/appointments/{aid}/transcricao")
def transcrever_sessao(aid: int, body: dict = Body(default={})):
    """Start (or resume) the transcript of a session, or pause it (`parar`). `meet`: the session is on Google Meet and
    the sound comes from Meet's tab (the patient) and the microphone, always transcribed on the server."""
    a = _appt(aid)
    meet = bool(body.get("meet"))
    t = db.row("SELECT * FROM transcricoes WHERE appointment_id = ?", aid)
    agora = iso(db.now())
    if body.get("parar"):
        if t:
            with db.tx() as c:
                c.execute("UPDATE transcricoes SET ativa = 0, encerrada_em = ? WHERE id = ?", (agora, t["id"]))
        return {"ativa": False, "id": t["id"] if t else None}
    if a["status"] in ("cancelada", "faltou"):
        raise HTTPException(409, "Essa sessão não aconteceu.")
    motivo = transcricao.pode_transcrever(a["patient_id"], meet=meet, aid=aid)
    if motivo:
        raise HTTPException(409, motivo)
    cfg = transcricao.config()
    motor = "servidor" if meet else cfg["motor"]
    with db.tx() as c:
        if t:
            if meet:
                c.execute("UPDATE transcricoes SET ativa = 1, encerrada_em = NULL, motor = 'servidor', via = 'meet' WHERE id = ?", (t["id"],))
            else:
                c.execute("UPDATE transcricoes SET ativa = 1, encerrada_em = NULL WHERE id = ?", (t["id"],))
            tid = t["id"]
        else:
            tid = c.execute("INSERT INTO transcricoes (appointment_id, patient_id, motor, via, iniciada_em, apagar_em, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)",
                            (aid, a["patient_id"], motor, "meet" if meet else "", agora, transcricao.apagar_em(cfg["retencao_dias"]), agora)).lastrowid
            log(c, "psi", _me(), f"Começou a transcrever a sessão de {_nome(a['patient_id'])}" + (" pelo Google Meet." if meet else "."))
    t = _transcricao(tid)
    return {"ativa": True, "id": tid, "motor": t["motor"], "iniciada_em": t["iniciada_em"]}


def _aberta(tid: int) -> dict:
    """A transcript taking new text: running (or paused less than a minute and a half ago: the last stretch is still on
    its way), and the patient's authorization still in force."""
    t = _transcricao(tid)
    if not t["ativa"] and not (t["encerrada_em"] and t["encerrada_em"] >= iso(db.now() - timedelta(seconds=90))):
        raise HTTPException(409, "A transcrição foi pausada.")
    if not transcricao.consentimento(t["patient_id"]) or not transcricao.config()["ativa"]:
        with db.tx() as c:
            c.execute("UPDATE transcricoes SET ativa = 0, encerrada_em = ? WHERE id = ?", (iso(db.now()), tid))
        raise HTTPException(409, "A autorização para transcrever não está mais valendo.")
    return t


def _quem(q) -> str:
    if q not in transcricao.QUEM:
        raise HTTPException(422, "Quem falou: psi, pac ou sala.")
    return q


@app.post("/api/transcricoes/{tid}/trechos")
def trecho_transcrito(tid: int, body: dict = Body(...)):
    """Text the browser already transcribed (the `navegador` way)."""
    t = _aberta(tid)
    transcricao.guardar(t, _quem(body.get("quem")), int(body.get("t_ms") or 0), str(body.get("texto") or ""))
    return {"ok": True}


@app.post("/api/transcricoes/{tid}/audio")
async def audio_para_transcrever(tid: int, request: Request, quem: str = "psi", t_ms: int = 0):
    """A short stretch of one side's sound (the `servidor` way). It is turned into text here and not kept."""
    t = _aberta(tid)
    q = _quem(quem)
    audio = await request.body()
    if not audio:
        raise HTTPException(422, "Sem áudio.")
    try:
        texto = await asyncio.to_thread(transcricao.transcrever, audio, request.headers.get("content-type", ""))
    except ValueError:
        raise
    except Exception as e:
        print("transcrição:", e)
        raise HTTPException(502, "O serviço de transcrição não respondeu. O trecho foi perdido; os próximos continuam.")
    finally:
        del audio
    transcricao.guardar(t, q, t_ms, texto)
    return {"ok": True, "texto": texto}


@app.get("/api/transcricoes/{tid}")
def ler_transcricao(tid: int):
    """The text, for the psychologist only. Each opening goes to the activity log."""
    t = _transcricao(tid)
    trechos = transcricao.ler(t)
    with db.tx() as c:
        log(c, "psi", _me(), f"Abriu a transcrição da sessão de {_nome(t['patient_id'])}.")
    return {**transcricao.resumo(t), "nome": _nome(t["patient_id"]), "trechos": trechos, "quem": transcricao.QUEM,
            "ia": evolucao.guardado(t), "ia_estado": evolucao.estado(t, t["patient_id"])}


@app.delete("/api/transcricoes/{tid}")
def apagar_transcricao(tid: int):
    t = _transcricao(tid)
    with db.tx() as c:
        c.execute("DELETE FROM transcricoes WHERE id = ?", (tid,))
        log(c, "psi", _me(), f"Apagou a transcrição da sessão de {_nome(t['patient_id'])}.")
    return {"ok": True}


# ------------------------------------------------------------------ the consultório's address
@app.get("/api/endereco/disponivel")
def endereco_disponivel(slug: str = ""):
    slug = slug.strip().lower()
    motivo = central.disponivel(slug, de=auth.slug_atual())
    return {"slug": slug, "livre": motivo is None, "motivo": motivo or ""}


@app.post("/api/endereco")
def trocar_endereco(request: Request, response: Response, body: dict = Body(...)):
    """A new address for the consultório. The old one keeps working and leads to the new one."""
    novo = str(body.get("slug") or "").strip().lower()
    atual = auth.slug_atual()
    if novo == atual:
        return _profile()
    motivo = central.disponivel(novo, de=atual)
    if motivo:
        raise HTTPException(422, motivo)
    central.renomear(atual, novo)
    with db.tx() as c:
        c.execute("UPDATE meta SET valor = ? WHERE chave = 'slug'", (novo,))
        log(c, "psi", _me(), f"Mudou o endereço da clínica de {atual} para {novo}.")
    auth.renovar_cookie(response, request, novo)
    return _profile()


@app.get("/api/mensagens")
def mensagens_padrao():
    """Each message the consultório sends: when it goes out, the default text and the words that fill it."""
    return {"mensagens": [{"chave": k, "assunto": a, "quando": q, "padrao": logic.padrao_msg(k), "palavras": sorted(logic.palavras_da(k))}
                          for k, (a, q, t) in logic.MENSAGENS.items()],
            "campos": logic.CAMPOS_MSG,
            # what fills the preview of the text being typed: the same date, Pix (or "Me avise como prefere pagar") and
            # signature as the rules' previews and the real message (logic.previa_campos)
            "exemplo": {**logic.previa_campos(), "nome": "Marina", "psicologo": logic.psicologo(),
                        "consultorio": (db.value("SELECT nome_consultorio FROM profile WHERE id = 1") or "").strip() or logic.psicologo()}}


# ------------------------------------------------------------------ approaches
@app.get("/api/abordagens")
def catalogo_abordagens():
    """Public: the account-creation screen shows them before anyone is logged in."""
    return abordagens.catalogo()


@app.get("/api/abordagens/{chave}/wiki")
def wiki_abordagem(chave: str):
    """The approach's wiki page, for the psychologist (patients don't reach it)."""
    w = wiki.pagina(chave)
    if not w:
        raise HTTPException(404, "Esta abordagem ainda não tem wiki.")
    return w


@app.get("/api/abordagens/consultorio")
def abordagens_consultorio():
    """The full setup of each approach this consultório works with, the main one first."""
    return [abordagens.config(k) for k in logic.abordagens_do_consultorio()]


def _abordagem(valor, padrao: str | None = None) -> str:
    lista = logic.abordagens_do_consultorio()
    if valor in lista:
        return valor
    if valor:
        raise HTTPException(422, "Essa abordagem não está entre as da clínica. Inclua em Configurações, Abordagens.")
    return padrao if padrao in lista else lista[0]


def _registro(r: dict) -> dict:
    """A patient's entry with its form's labels, so any screen can show it."""
    f = abordagens.REGISTROS.get(r["tipo"], abordagens.REGISTROS["livre"])
    campos = db.loads(r["campos"], {})
    r["nome"] = f["nome"]
    r["campos"] = [{"rotulo": l, "valor": campos.get(c, "")} for c, l, _ in f["campos"] if campos.get(c)]
    return r


# ------------------------------------------------------------------ patients
@app.get("/api/patients")
def list_patients():
    """The list in a handful of queries, whatever the number of patients (it was 8 per patient)."""
    agora = db.now()
    hoje_d = agora.date()
    hoje = hoje_d.isoformat()
    pacs = db.rows(
        "SELECT p.id, p.nome, p.nascimento, p.telefone, p.email, p.demanda, p.frequencia, p.valor, p.escala, p.status, p.desde, p.abordagem, p.tipo, p.convenio_id, "
        "(SELECT COUNT(*) FROM registros r WHERE r.patient_id = p.id AND r.lido_em IS NULL AND r.privado = 0) registros_novos, "
        "(SELECT MIN(inicio) FROM appointments a WHERE a.patient_id = p.id AND a.status IN ('agendada', 'confirmada') AND a.inicio > ?) proxima, "
        "(SELECT MAX(inicio) FROM appointments a WHERE a.patient_id = p.id AND a.status = 'realizada') ultima, "
        "(SELECT COUNT(*) FROM appointments a WHERE a.patient_id = p.id AND a.status = 'realizada') sessoes, "
        "(SELECT tipo FROM alerts al WHERE al.patient_id = p.id AND al.resolvido_em IS NULL ORDER BY al.tipo = 'risco' DESC LIMIT 1) alerta, "
        # what the patient owes: not the plan's charges (the plan pays them), nor one the patient said they paid
        "(SELECT COALESCE(SUM(valor), 0) FROM charges ch WHERE ch.patient_id = p.id AND ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.vencimento < ? "
        " AND ch.convenio_id IS NULL AND ch.informado_em IS NULL) em_aberto, "
        "CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.patient_id = p.id) THEN 'ativo' "
        "     WHEN EXISTS (SELECT 1 FROM invites i WHERE i.patient_id = p.id AND i.usado_em IS NULL AND i.expira_em > ?) THEN 'convidado' "
        "     WHEN EXISTS (SELECT 1 FROM invites i WHERE i.patient_id = p.id AND i.usado_em IS NULL) THEN 'vencido' "
        "     ELSE 'sem' END acesso "
        "FROM patients p WHERE p.status != 'arquivado' ORDER BY p.status = 'ativo' DESC, p.nome", iso(agora), hoje, iso(agora))  # archived: exclusao.py
    pontos: dict[int, list] = {}
    for e in db.rows("SELECT s.patient_id, s.pontos, s.data FROM scales s JOIN patients p ON p.id = s.patient_id AND p.escala = s.tipo ORDER BY s.data, s.id"):
        pontos.setdefault(e["patient_id"], []).append((e["data"], e["pontos"]))
    mede = set(abordagens.com_recurso("questionarios"))
    # what is waiting in each patient's app (the list's discreet "2 tarefas pendentes")
    tarefas = {t["patient_id"]: t for t in db.rows("SELECT patient_id, COUNT(*) pendentes, SUM(prazo IS NOT NULL AND prazo < ?) atrasadas "
                                                  "FROM tasks WHERE feita_em IS NULL GROUP BY patient_id", hoje)}
    convenios = {cv["id"]: cv for cv in db.rows("SELECT * FROM convenios WHERE ativo = 1")}
    for p in pacs:
        p["idade"] = _idade(p["nascimento"])
        # what each session will charge, and who pays it: a plan pays its own value (financeiro.cobranca_da_sessao)
        cv = convenios.get(p["convenio_id"]) if p["tipo"] == "convenio" else None
        p["valor_cobranca"] = financeiro.cobranca_da_sessao(p, hoje_d, cv)[0]
        p["convenio_nome"] = cv["nome"] if cv else ""
        p["tarefas_pendentes"] = tarefas.get(p["id"], {}).get("pendentes", 0)
        p["tarefas_atrasadas"] = tarefas.get(p["id"], {}).get("atrasadas", 0)
        serie = pontos.get(p["id"], [])
        p["pontos"] = [x for _, x in serie]
        p["fora_trajetoria"] = bool(p["status"] == "ativo" and p["abordagem"] in mede and logic.trajetoria(serie))
    # the CPF, for the search by it and the sign-up's check of a CPF already in a record, only to whoever sees the sign-up
    cpfs = {r["id"]: r["cpf"] or "" for r in db.rows("SELECT id, cpf FROM patients WHERE status != 'arquivado'")}
    ve_cpf = not equipe.eh_membro() or equipe.pode("pacientes_ver")
    for p in pacs:
        p["cpf"] = cpfs.get(p["id"], "") if ve_cpf else ""
        p["cpf_fim"] = cpfs.get(p["id"], "")[-3:]  # tells apart two people of the same name in Nova sessão
    # SQLite orders by bytes, which puts Ângela and Ítalo after Zélia: order as people read names
    pacs.sort(key=lambda p: (p["status"] != "ativo", _sem_acento(p["nome"])))
    return _Json(equipe.filtrar_lista(pacs))


def _sem_acento(nome: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", nome or "") if unicodedata.category(ch) != "Mn").casefold()


@app.post("/api/patients")
def create_patient(body: dict = Body(...)):
    return _novo_paciente(equipe.corpo_do_paciente(None, body), conferir=True)


def _email_paciente(v) -> str:
    """The patient's e-mail, optional: when there is one, it has to look like an e-mail (the invite uses it)."""
    s = str(v or "").strip()
    if s and (len(s) > 200 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", s)):
        raise HTTPException(422, "Confira o e-mail do paciente.")
    return s


def _nascimento(v) -> str | None:
    """A birth date: a real day, not in the future and not before 1900. Empty means unknown."""
    s = str(v or "").strip()[:10]
    if not s:
        return None
    try:
        d = date.fromisoformat(s)
    except ValueError:
        raise HTTPException(422, "Confira a data de nascimento.") from None
    if d > db.now().date() or d.year < 1900:
        raise HTTPException(422, "A data de nascimento precisa ser um dia que já passou.")
    return d.isoformat()


def _responsavel(body: dict) -> dict:
    """The guardian of a minor (or whoever pays): the name and a CPF that holds, with its own message."""
    out = {}
    if "responsavel_nome" in body:
        out["responsavel_nome"] = str(body["responsavel_nome"] or "").strip()[:120]
    if "responsavel_cpf" in body:
        out["responsavel_cpf"] = re.sub(r"\D", "", str(body["responsavel_cpf"] or ""))
        if out["responsavel_cpf"] and not jornada.cpf_valido(out["responsavel_cpf"]):
            raise HTTPException(422, "O CPF do responsável não confere. Confira os números.")
    return out


def _cpf_unico(cpf: str | None, pid: int) -> None:
    """One record per CPF in the consultório: a second one would split the same person's history in two."""
    if cpf and (outro := db.row("SELECT nome, status FROM patients WHERE cpf = ? AND id != ?", cpf, pid)):
        if outro["status"] == "arquivado":  # only the psychologist sees the archive (exclusao.py)
            raise HTTPException(409, "Esse CPF já está num cadastro arquivado. A pessoa responsável pela clínica pode desarquivar em Pacientes, Arquivados."
                                if equipe.eh_membro() else f"Esse CPF já está no cadastro arquivado de {outro['nome']}. Desarquive em Pacientes, Arquivados.")
        raise HTTPException(409, f"Esse CPF já está no cadastro de {outro['nome']}. Abra o cadastro dele(a) em vez de criar outro.")


def _novo_paciente(body: dict, conferir: bool) -> dict:
    """`conferir`: the psychologist's own sign-up, where the mobile number is required; someone coming from the waiting
    list keeps the number they left, to be fixed in their record."""
    nome = (body.get("nome") or "").strip()[:120]
    if not nome:
        raise HTTPException(422, "Escreva o nome do paciente.")
    if conferir:
        body = {**body, "telefone": celular(body.get("telefone")), "email": _email_paciente(body.get("email"))}
        nascimento = _nascimento(body.get("nascimento"))
    else:  # what the waiting list kept is fixed later in the record: a date that does not hold is left out
        try:
            nascimento = _nascimento(body.get("nascimento"))
        except HTTPException:
            nascimento = None
    perfil = _profile()
    abord = _abordagem(body.get("abordagem"))
    with db.tx() as c:
        cur = c.execute(
            "INSERT INTO patients (nome, nascimento, telefone, email, contato_emergencia, demanda, frequencia, valor, escala, status, desde, abordagem) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ativo', ?, ?)",
            (nome, nascimento, body.get("telefone", ""), str(body.get("email") or "").strip()[:200], body.get("contato_emergencia", ""),
             str(body.get("demanda") or "").strip()[:4000], body.get("frequencia", "semanal"), _numero(body.get("valor") or perfil["valor_sessao"], "O valor da sessão", 1, 100000),
             body.get("escala") if body.get("escala") in logic.ESCALAS else "PHQ-9", db.now().date().isoformat(), abord))
        pid = cur.lastrowid
        extra = {**_cadastro(body), **_responsavel(body)}
        _cpf_unico(extra.get("cpf"), pid)
        if "endereco" in extra:
            extra["endereco"] = _endereco_linha(extra)
        if extra:
            c.execute(f"UPDATE patients SET {', '.join(k + ' = ?' for k in extra)} WHERE id = ?", (*extra.values(), pid))
        log(c, "psi", _me(), f"Cadastrou {nome}.")
        contrato.ao_cadastrar(c, pid)  # first: the welcome speaks of the contract only when it really went
        logic.enviar(c, pid, "WhatsApp", logic.assunto("cadastro"), logic.texto("cadastro", nome, pid=pid), "cadastro")
    return {"id": pid}


FREQUENCIAS = {"semanal": 7, "quinzenal": 14, "mensal": 28}  # monthly: every 4 weeks, on the same weekday
CONTATOS = ("whatsapp", "ligacao", "email")
ENDERECO = ("cep", "rua", "numero", "complemento", "bairro", "cidade", "uf", "pais")
VINCULOS = ("Cônjuge ou companheiro(a)", "Mãe", "Pai", "Irmão ou irmã", "Filho ou filha", "Amigo ou amiga", "Outro")
VINCULOS_ANTES = {"Filho(a)": "Filho ou filha", "Amigo(a)": "Amigo ou amiga", "Outros": "Outro"}  # older records and screens
ESCOLHAS = {  # the closed lists of the sign-up; the screens show the same ones
    "genero": ("Feminino", "Masculino", "Não binário", "Outro", "Prefere não informar"),
    "estado_civil": ("Solteiro(a)", "Casado(a)", "União estável", "Separado(a)", "Divorciado(a)", "Viúvo(a)"),
    "religiao": ("Católica", "Evangélica", "Espírita", "Umbanda", "Candomblé", "Judaica", "Islâmica", "Budista", "Sem religião", "Outra", "Prefere não informar"),
    "escolaridade": ("Fundamental incompleto", "Fundamental completo", "Médio incompleto", "Médio completo", "Técnico", "Superior incompleto",
                     "Superior completo", "Pós-graduação", "Mestrado", "Doutorado"),
}
CADASTRO = ("genero", "estado_civil", "religiao", "religiao_outra", "profissao", "escolaridade", "contato_preferido", "emergencia_nome", "emergencia_vinculo", "emergencia_telefone", "tipo", "convenio", "cpf", "disponibilidade", "modalidade", "dia_pagamento", "forma_pagamento", *ENDERECO)
MODALIDADES = ("online", "presencial", "tanto_faz")
FORMAS_PAGAMENTO = ("dinheiro", "pix", "debito", "credito")


def disponibilidade(v) -> dict:
    """The hours a patient can come, per weekday (0 = Monday ... 6 = Sunday), each hour from 6 to 22."""
    if isinstance(v, str):
        v = db.loads(v, {})
    if not isinstance(v, dict):
        raise HTTPException(422, "A disponibilidade veio num formato inesperado.")
    out = {}
    for d, horas in v.items():
        if str(d) not in "0123456" or len(str(d)) != 1 or not isinstance(horas, list):
            raise HTTPException(422, "Dia da semana inválido na disponibilidade.")
        hs = sorted({int(h) for h in horas if isinstance(h, (int, float, str)) and str(h).isdigit() and 6 <= int(h) <= 22})
        if hs:
            out[str(d)] = hs
    return out
DDDS = {11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
        51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89,
        91, 92, 93, 94, 95, 96, 97, 98, 99}
UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
       "RS", "RO", "RR", "SC", "SP", "SE", "TO"}


def celular(v, nome: str = "O WhatsApp") -> str:
    """A Brazilian mobile number with its area code: 11 digits, like 11987654321 (the WhatsApp button will use it).
    A number from abroad starts with + and its country code (+351912345678): kept as typed, 8 to 15 digits."""
    bruto = str(v or "").strip()
    n = re.sub(r"\D", "", bruto)
    if bruto.startswith("+") and not n.startswith("55"):
        if not 8 <= len(n) <= 15:
            raise HTTPException(422, f"{nome} de fora do Brasil: + o código do país e o número, por exemplo +351912345678.")
        return "+" + n
    if len(n) == 13 and n.startswith("55"):
        n = n[2:]
    if len(n) != 11 or int(n[:2]) not in DDDS or n[2] != "9":
        raise HTTPException(422, f"{nome} precisa ter DDD e os 9 números do celular, só números: por exemplo 11987654321.")
    return n


def _endereco_linha(d: dict) -> str:
    rua = ", ".join(x for x in (d.get("rua"), d.get("numero"), d.get("complemento")) if x)
    cidade = "/".join(x for x in (d.get("cidade"), d.get("uf")) if x)
    fora = (d.get("pais") or "Brasil") != "Brasil"
    cep = d.get("cep") and (d["cep"] if fora else f"CEP {d['cep'][:5]}-{d['cep'][5:]}")
    return " - ".join(x for x in (rua, d.get("bairro"), cidade, cep, fora and d.get("pais")) if x)


def _cadastro(body: dict) -> dict:
    """The sign-up fields beyond the first ones, checked. The emergency contact is kept as name and phone, and as
    the one line the session room and the safety plan show."""
    out: dict = {}
    if "frequencia" in body:
        if body["frequencia"] not in FREQUENCIAS:
            raise HTTPException(422, "Frequência: semanal, quinzenal ou mensal.")
        out["frequencia"] = body["frequencia"]
    for k, opcoes in ESCOLHAS.items():
        if k in body:
            if body[k] not in ("", *opcoes):
                raise HTTPException(422, f"Opção desconhecida em {k.replace('_', ' ')}.")
            out[k] = body[k]
    if out.get("religiao", body.get("religiao")) != "Outra" and ("religiao" in out):
        out["religiao_outra"] = ""
    for k in ("religiao_outra", "profissao", "emergencia_nome", "convenio", "rua", "numero", "complemento", "bairro", "cidade", "pais", "nome_social"):
        if k in body:
            out[k] = str(body[k] or "").strip()[:200]
    if body.get("emergencia_telefone"):
        out["emergencia_telefone"] = celular(body["emergencia_telefone"], "O celular do contato de emergência")
    elif "emergencia_telefone" in body:
        out["emergencia_telefone"] = ""
    brasil = (str(body.get("pais") or "Brasil").strip() or "Brasil") == "Brasil"
    if "cep" in body:
        if brasil:
            out["cep"] = re.sub(r"\D", "", str(body["cep"] or ""))
            if out["cep"] and len(out["cep"]) != 8:
                raise HTTPException(422, "O CEP tem 8 números.")
        else:  # a postal code from abroad, as it is written there
            out["cep"] = str(body["cep"] or "").strip()[:20]
    if "uf" in body:
        if brasil:
            out["uf"] = str(body["uf"] or "").upper()
            if out["uf"] and out["uf"] not in UFS:
                raise HTTPException(422, "Estado desconhecido.")
        else:
            out["uf"] = str(body["uf"] or "").strip()[:80]
    if "cpf" in body:
        out["cpf"] = re.sub(r"\D", "", str(body["cpf"] or ""))
        if out["cpf"] and not jornada.cpf_valido(out["cpf"]):
            raise HTTPException(422, "Esse CPF não confere. Confira os números.")
    if any(k in out for k in ENDERECO):
        out["endereco"] = None  # filled in below, from the whole address
    if "disponibilidade" in body:
        out["disponibilidade"] = json.dumps(disponibilidade(body["disponibilidade"]))
    if "modalidade" in body:
        if body["modalidade"] not in ("", *MODALIDADES):
            raise HTTPException(422, "Modalidade: online, presencial ou tanto faz.")
        out["modalidade"] = body["modalidade"]
    if "forma_pagamento" in body:
        if body["forma_pagamento"] not in ("", *FORMAS_PAGAMENTO):
            raise HTTPException(422, "Forma de pagamento: dinheiro, Pix, cartão de débito ou cartão de crédito.")
        out["forma_pagamento"] = body["forma_pagamento"]
    if "dia_pagamento" in body:
        dia = str(body["dia_pagamento"] or "").strip()
        if dia == "sessao":  # the old "No dia da sessão"
            dia = "cada_sessao"
        if dia not in ("", "cada_sessao") and not (dia.isdigit() and 1 <= int(dia) <= 31):
            raise HTTPException(422, "Melhor dia para pagamento: a cada sessão ou um dia do mês, de 1 a 31.")
        out["dia_pagamento"] = str(int(dia)) if dia.isdigit() else dia
    if "contato_preferido" in body:
        if body["contato_preferido"] not in CONTATOS:
            raise HTTPException(422, "Forma de contato: WhatsApp, ligação ou e-mail.")
        out["contato_preferido"] = body["contato_preferido"]
    if "tipo" in body:
        if body["tipo"] not in ("particular", "convenio"):
            raise HTTPException(422, "O paciente é particular ou de convênio.")
        out["tipo"] = body["tipo"]
        if body["tipo"] == "particular":
            out["convenio"] = ""
    if "emergencia_vinculo" in body:
        vinc = VINCULOS_ANTES.get(body["emergencia_vinculo"], body["emergencia_vinculo"])
        if vinc not in ("", *VINCULOS):
            raise HTTPException(422, "Vínculo: cônjuge ou companheiro(a), mãe, pai, irmão ou irmã, filho ou filha, amigo ou amiga, ou outro.")
        out["emergencia_vinculo"] = vinc
    out.update(financeiro.cadastro_convenio(body, out))
    if "emergencia_nome" in out or "emergencia_telefone" in out or "emergencia_vinculo" in out:
        nome = out.get("emergencia_nome", body.get("emergencia_nome") or "")
        vinc = out.get("emergencia_vinculo", "")
        quem = f"{nome} ({vinc})" if nome and vinc and vinc != "Outro" else nome
        out["contato_emergencia"] = ", ".join(x for x in (quem, out.get("emergencia_telefone", "")) if x)
    return out


_ceps: dict[str, dict] = {}


def _buscar_cep(cep: str) -> dict | None:
    """BrasilAPI first, ViaCEP if it fails; only the CEP leaves, no patient data. Answers are kept in memory."""
    import urllib.request
    fontes = [(f"https://brasilapi.com.br/api/cep/v1/{cep}", lambda j: {"rua": j.get("street"), "bairro": j.get("neighborhood"), "cidade": j.get("city"), "uf": j.get("state")}),
              (f"https://viacep.com.br/ws/{cep}/json/", lambda j: None if j.get("erro") else {"rua": j.get("logradouro"), "bairro": j.get("bairro"), "cidade": j.get("localidade"), "uf": j.get("uf")})]
    for url, ler in fontes:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Navid"}), timeout=4) as r:
                d = ler(json.loads(r.read()))
            if d:
                return {k: (v or "") for k, v in d.items()}
        except Exception:
            continue
    return None


@app.get("/api/cep/{cep}")
def consultar_cep(cep: str):
    cep = re.sub(r"\D", "", cep)
    if len(cep) != 8:
        raise HTTPException(422, "O CEP tem 8 números.")
    if cep not in _ceps:
        d = _buscar_cep(cep)
        if d is None:
            raise HTTPException(404, "Não achei esse CEP. Preencha o endereço à mão.")
        if len(_ceps) > 5000:
            _ceps.clear()
        _ceps[cep] = d
    return {"cep": cep, **_ceps[cep], "pais": "Brasil"}


@app.get("/api/patients/{pid}")
def get_patient(pid: int):
    own_patient(pid)
    p = _patient(pid)
    p.pop("acesso_encerrado", None)  # the closed login's password hash (exclusao.py) never leaves the server
    p["idade"] = _idade(p["nascimento"])
    p["anamnese"] = db.loads(p["anamnese"], {})
    p["sessoes"] = [_status_vivo(a) for a in db.rows("SELECT * FROM appointments WHERE patient_id = ? ORDER BY inicio DESC", pid)]
    p["notas"] = db.rows("SELECT * FROM notes WHERE patient_id = ? ORDER BY data DESC, id DESC", pid)
    anexos = manuscrito.por_nota([n["id"] for n in p["notas"]])
    for n in p["notas"]:
        n["anexos"] = anexos.get(n["id"], [])
    p["leitura_ia"] = manuscrito.estado()  # "Transformar em texto com IA" on a record's files
    p["tarefas"] = db.rows("SELECT * FROM tasks WHERE patient_id = ? ORDER BY feita_em IS NOT NULL, enviada_em DESC", pid)
    p["cobrancas"] = logic.com_recibo_enviado([_charge(c) for c in db.rows("SELECT * FROM charges WHERE patient_id = ? ORDER BY vencimento DESC", pid)])
    p["escalas"] = db.rows("SELECT id, tipo, pontos, respostas, data FROM scales WHERE patient_id = ? ORDER BY data, id", pid)
    defs: dict = {}
    for e in p["escalas"]:
        d = defs.setdefault(e["tipo"], questionarios.definicao(e["tipo"]))
        e["respostas"] = db.loads(e["respostas"], [])
        e["faixa"] = questionarios.faixa(e["tipo"], e["pontos"], d) if d else ""
        e["subescalas"] = questionarios.pontuar(d, e["respostas"])[1] if d and len(e["respostas"]) == len(d["itens"]) else []
    p["humor"] = db.rows("SELECT * FROM moods WHERE patient_id = ? ORDER BY criado_em DESC LIMIT 30", pid)
    p["alertas"] = db.rows("SELECT * FROM alerts WHERE patient_id = ? AND resolvido_em IS NULL", pid)
    p["mensagens"] = db.rows("SELECT * FROM outbox WHERE patient_id = ? ORDER BY quando DESC, id DESC LIMIT 20", pid)
    for m in p["mensagens"]:
        m["email_status"] = db.loads(m.get("dados"), {}).get("email", "")  # as /api/outbox: enviado, falhou, sem_email
    p["acesso"] = auth.acesso(pid)
    p["whatsapp"] = whatsapp.estado_paciente(p)
    lista = logic.abordagens_do_consultorio()
    p["abordagem"] = p["abordagem"] if p["abordagem"] in lista else lista[0]
    p["config"] = abordagens.config(p["abordagem"])
    p["questionarios_sugeridos"] = questionarios.POR_ABORDAGEM.get(p["abordagem"], [])
    p["formulacao"] = db.loads(p["formulacao"], {})
    # what was written under an earlier approach: shown apart, never lost after a change
    p["formulacao_outras"] = [f for f in abordagens.formulacao_completa(p["abordagem"], p["formulacao"]) if f["outra"] or f["chave"] not in
                              {c["chave"] for c in abordagens.config(p["abordagem"])["formulacao"]}]
    p["questionario_inicial"] = questionario_inicial.do_paciente_api(p)
    p.pop("anamnese_perguntas", None)
    # what the patient kept "só para mim" reaches only the patient
    so_enviados = "" if paciente() is not None else " AND privado = 0"
    p["registros"] = [_registro(r) for r in db.rows(f"SELECT * FROM registros WHERE patient_id = ?{so_enviados} ORDER BY criado_em DESC, id DESC LIMIT 100", pid)]
    p["checkins"] = db.rows("SELECT * FROM checkins WHERE patient_id = ? ORDER BY criado_em DESC LIMIT 30", pid)
    p["medidas"] = jornada.medidas_do_paciente(pid)
    p["plano"] = jornada.plano_do_paciente(pid)
    p["documentos"] = jornada.documentos_do_paciente(pid)
    if paciente() is None:  # what became of each one: hidden, annulled, replaced by a new version
        p["documentos"] = documentos.com_estado(p["documentos"])
    # what the patient has to accept: the contract sent and still waiting (sending is the psychologist's call)
    pend = contrato.pendente(pid)
    p["contrato_pendente"] = bool(pend)
    p["contrato_atual"] = {k: pend[k] for k in ("id", "versao", "enviado_em", "menor")} if pend else None
    p["contrato_texto"] = pend["texto"] if pend else contrato.texto_final(contrato.para_paciente(p))
    p["contratos_aceitos"] = contrato.aceitos(pid)
    serie = [(e["data"], e["pontos"]) for e in p["escalas"] if e["tipo"] == p["escala"]]
    p["trajetoria"] = logic.trajetoria(serie) if p["config"]["recursos"]["questionarios"] else None
    p["cpf_ok"] = jornada.cpf_valido(p["cpf"]) or jornada.cpf_valido(p["responsavel_cpf"])
    p["pix_automatico"] = asaas.ligado()  # the portal shows each charge's own Pix (asaas.py) instead of the static one
    p["transcricao"] = _transcricao_do_paciente(pid)
    p["disponibilidade"] = db.loads(p.get("disponibilidade"), {})
    if paciente() is not None:
        # the patient's own space: never the psychologist's notes, case formulation, alerts, emergency contact or readings of progress
        p["notas"], p["alertas"], p["mensagens"] = [], [], []
        p["cobrancas"] = [c for c in p["cobrancas"] if c.get("convenio_id") is None]  # the plan pays those
        cfg_video = video.config()  # read once for every session
        onde = _onde(pid)
        p["sessoes"] = [_para_paciente(a, cfg_video, onde) for a in p["sessoes"]]
        p["contato_emergencia"] = ""
        p["demanda"] = ""  # the psychologist's own words for why the patient came
        p["formulacao"], p["formulacao_outras"] = {}, []
        p["trajetoria"] = None
        p["alta_followup_em"] = None
        # the answers without the psychologist's reading of them (bands, subscales)
        p["escalas"] = [{k: v for k, v in e.items() if k not in ("faixa", "subescalas")} for e in p["escalas"]]
        # only what the portal shows: the approach's switches and forms, not its guides for the psychologist
        p["config"] = {k: p["config"][k] for k in ("chave", "nome", "curto", "recursos", "registros", "tarefas")}
        return _Json(p)
    return _Json(equipe.filtrar_paciente(p))  # a member of the team: the clinical part only with clinical access to this patient


def _transcricao_do_paciente(pid: int) -> dict:
    """Whether the consultório transcribes, what this patient authorized, and the sessions being transcribed now
    (the patient's screen shows it). The patient never gets the transcripts themselves."""
    cfg = transcricao.config()
    ok = transcricao.consentimento(pid)
    out = {"disponivel": cfg["ativa"], "autorizada": bool(ok), "autorizada_em": ok["aceito_em"] if ok else None, "via": ok["via"] if ok else None,
           "termo_novo": transcricao.termo_novo(pid),
           "termo": transcricao.TERMO_PACIENTE, "agora": [r["appointment_id"] for r in db.rows(
               "SELECT appointment_id FROM transcricoes WHERE patient_id = ? AND ativa = 1", pid)]}
    if paciente() is None:
        out["lista"] = [transcricao.resumo(t) for t in db.rows("SELECT * FROM transcricoes WHERE patient_id = ? ORDER BY iniciada_em DESC", pid)]
    return out


@app.get("/api/patients/{pid}/espaco")
def patient_space(pid: int):
    """What the patient's menu needs: their approach's switches and what is waiting for them."""
    own_patient(pid)
    p = _patient(pid)
    cfg = abordagens.config(p["abordagem"])
    pend = db.rows("SELECT questionario FROM tasks WHERE patient_id = ? AND feita_em IS NULL", pid)
    # after the discharge, questionnaires only when one was sent and still waits
    recursos = {**cfg["recursos"], "questionarios": False} if p["status"] == "alta" else cfg["recursos"]
    return {
        "abordagem": cfg["chave"], "recursos": recursos, "registros": [r["nome"] for r in cfg["registros"]],
        "tarefas": len([t for t in pend if not t["questionario"]]),
        "questionarios": len([t for t in pend if t["questionario"]]),
        "tem_tarefas": bool(db.value("SELECT 1 FROM tasks WHERE patient_id = ?", pid)),
        "tem_plano": bool(db.value("SELECT 1 FROM planos WHERE patient_id = ?", pid)),
        "documentos": (db.value("SELECT COUNT(*) FROM documentos WHERE patient_id = ? AND visivel = 1", pid) or 0)
                      + (db.value("SELECT COUNT(*) FROM contratos WHERE patient_id = ? AND aceito_em IS NOT NULL", pid) or 0),
        "contrato": bool(contrato.pendente(pid)),
    }


# what the patient's app shows, summed up: a change in any of it changes `versao` (patient_pulse)
_PULSO = ("SELECT (SELECT COUNT(*) || ':' || TOTAL(id) || ':' || GROUP_CONCAT(status || inicio || COALESCE(confirmada_em, '') || COALESCE(sala_espera_em, '') "
          "        || COALESCE(iniciada_em, '') || COALESCE(encerrada_em, ''), '|') FROM appointments WHERE patient_id = :p AND inicio >= :desde) proximas, "
          "(SELECT COUNT(*) || ':' || TOTAL(status = 'realizada') || ':' || TOTAL(status = 'faltou') || ':' || TOTAL(status = 'cancelada') "
          "        FROM appointments WHERE patient_id = :p) sessoes, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) || ':' || COUNT(feita_em) FROM tasks WHERE patient_id = :p) tarefas, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) || ':' || COUNT(pago_em) || ':' || COUNT(cancelada_em) || ':' || COUNT(informado_em) || ':' || TOTAL(valor) "
          "        || ':' || COUNT(recibo_em) || ':' || COALESCE(MAX(vencimento), '') FROM charges WHERE patient_id = :p) cobrancas, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) || ':' || TOTAL(visivel) FROM documentos WHERE patient_id = :p) documentos, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) || ':' || COUNT(aceito_em) || ':' || COUNT(cancelado_em) FROM contratos WHERE patient_id = :p) contratos, "
          "(SELECT COALESCE(MAX(atualizado_em), '') FROM planos WHERE patient_id = :p) plano, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) FROM registros WHERE patient_id = :p) registros, "
          "(SELECT COUNT(*) || ':' || TOTAL(id) || ':' || TOTAL(ativa) FROM medidas WHERE patient_id = :p) medidas, "
          "(SELECT COUNT(*) FROM scales WHERE patient_id = :p) escalas, "
          "(SELECT status || abordagem || COALESCE(contrato_aceito_em, '') || COALESCE(wa_autorizado_em, '') || COALESCE(wa_saiu_em, '') "
          "        || length(anamnese) || cpf || responsavel_cpf FROM patients WHERE id = :p) paciente, "
          "(SELECT chave_pix || nome || nome_consultorio FROM profile WHERE id = 1) perfil")


@app.get("/api/patients/{pid}/pulso")
def patient_pulse(pid: int):
    """What the patient's app asks every minute, in a few hundred bytes instead of the whole record: the next session
    (with the waiting room), what waits for them, and `versao`, which changes with anything the app shows. The app asks
    for the whole record (GET /patients/{pid}) only when `versao` changed."""
    own_patient(pid)
    agora = db.now()
    desde = iso(agora - timedelta(hours=6))
    proxima = db.row("SELECT id, inicio, duracao, status, confirmada_em, sala_espera_em, iniciada_em, encerrada_em FROM appointments "
                     "WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND encerrada_em IS NULL AND inicio >= ? ORDER BY inicio LIMIT 1",
                     pid, desde)
    with db.trava():
        marca = tuple(db.connect().execute(_PULSO, {"p": pid, "desde": desde}).fetchone())
    abertas = db.value("SELECT COUNT(*) FROM charges WHERE patient_id = ? AND pago_em IS NULL AND cancelada_em IS NULL AND informado_em IS NULL "
                       "AND convenio_id IS NULL AND vencimento <= ?", pid, agora.date().isoformat())
    pend = db.rows("SELECT questionario FROM tasks WHERE patient_id = ? AND feita_em IS NULL", pid)
    return {"agora": iso(agora), "versao": hashlib.sha256(repr(marca).encode()).hexdigest()[:16],
            "proxima": _para_paciente(_status_vivo(proxima), onde=_onde(pid)) if proxima else None,
            "tarefas": len([t for t in pend if not t["questionario"]]), "questionarios": len([t for t in pend if t["questionario"]]),
            "cobrancas_abertas": abertas, "contrato": bool(contrato.pendente(pid))}


@app.patch("/api/patients/{pid}")
def patch_patient(pid: int, request: Request, body: dict = Body(...)):
    own_patient(pid)
    if paciente() is not None:
        body = {k: v for k, v in body.items() if k in ("anamnese", "contrato", "cpf", "responsavel_nome", "responsavel_cpf")}
    else:
        body = equipe.corpo_do_paciente(pid, body)  # a member: the sign-up with its switch, the care with clinical access
    p = _patient(pid)
    campos = ["nome", "nascimento", "telefone", "email", "contato_emergencia", "demanda", "frequencia", "valor", "escala", "status",
              "cpf", "responsavel_nome", "responsavel_cpf"]
    sets = {k: body[k] for k in campos if k in body}
    if paciente() is None:
        sets.update(_cadastro(body))
        if "endereco" in sets:
            sets["endereco"] = _endereco_linha({**p, **sets})
        if "telefone" in sets:
            sets["telefone"] = celular(sets["telefone"])
    if "cpf" in sets:
        sets["cpf"] = re.sub(r"\D", "", str(sets["cpf"] or ""))
        if sets["cpf"] and not jornada.cpf_valido(sets["cpf"]):
            raise HTTPException(422, "Esse CPF não confere. Confira os números.")
    sets.update(_responsavel(sets))
    if sets.get("cpf") and sets["cpf"] != p.get("cpf"):
        _cpf_unico(sets["cpf"], pid)
    if "status" in sets and sets["status"] not in ("ativo", "alta"):  # archiving is DELETE /api/patients/{pid} (exclusao.py)
        raise HTTPException(422, "Situação desconhecida.")
    desmarcar: list[int] = []
    if sets.get("status") == "alta" and p["status"] != "alta":
        sets["alta_em"] = iso(db.now())
        sets["alta_mensagem"] = str(body.get("alta_mensagem") or "").strip()[:3000]
        sets["alta_followup_em"] = (db.now().date() + timedelta(days=90)).isoformat() if body.get("alta_followup") else None
        if body.get("alta_desmarcar"):  # the sessions still on the agenda go away with the discharge
            desmarcar = [a["id"] for a in db.rows("SELECT id FROM appointments WHERE patient_id = ? AND status IN ('agendada', 'confirmada') AND inicio > ?",
                                                  pid, iso(db.now()))]
    elif sets.get("status") == "ativo" and p["status"] == "alta":
        sets["alta_followup_em"] = None
    if "nascimento" in sets:
        sets["nascimento"] = _nascimento(sets["nascimento"])
    if "nome" in sets:
        sets["nome"] = str(sets["nome"] or "").strip()[:120]
    if "email" in sets:
        sets["email"] = _email_paciente(sets["email"])
    if "demanda" in sets:
        sets["demanda"] = str(sets["demanda"] or "").strip()[:4000]
    if "nome" in sets and not sets["nome"]:
        raise HTTPException(422, "O nome não pode ficar vazio.")
    if "valor" in sets:
        sets["valor"] = _numero(sets["valor"], "O valor da sessão", 1, 100000)
    if "escala" in sets and sets["escala"] not in logic.ESCALAS:
        raise HTTPException(422, "Questionário desconhecido.")
    if "abordagem" in body:
        sets["abordagem"] = _abordagem(body["abordagem"], p["abordagem"])
    if "formulacao" in body:
        if not isinstance(body["formulacao"], dict):
            raise HTTPException(422, "A formulação do caso veio num formato inesperado.")
        sets["formulacao"] = json.dumps({str(k): str(v)[:8000] for k, v in body["formulacao"].items()})
    if "anamnese" in body:
        if paciente() is not None:  # the questionário inicial: only its questions, with the wording the patient saw
            sets["anamnese"], sets["anamnese_perguntas"] = questionario_inicial.resposta_do_paciente(p, body["anamnese"])
        else:
            if not isinstance(body["anamnese"], dict):
                raise HTTPException(422, "A anamnese veio num formato inesperado.")
            sets["anamnese"] = json.dumps({str(k)[:40]: str(v or "")[:4000] for k, v in body["anamnese"].items()}, ensure_ascii=False)
    aceite = bool(body.get("contrato")) and paciente() is not None
    if aceite:
        sets["contrato_aceito_em"] = ""  # set below, with the contract it accepts
    if sets:
        with db.tx() as c:
            if aceite:
                sets["contrato_aceito_em"] = contrato.aceitar_legado(c, pid, request)
            c.execute(f"UPDATE patients SET {', '.join(k + ' = ?' for k in sets)} WHERE id = ?", (*sets.values(), pid))
            if any(k in sets and sets[k] != p.get(k) for k in ("tipo", "convenio_id")):
                financeiro.reajustar_cobrancas(c, pid)
            elif "valor" in sets and sets["valor"] != p.get("valor"):
                # a new price reaches the sessions already booked: the open charges at the old price (one priced by hand
                # for that session keeps its own), not paid, not billed to a plan
                c.execute("UPDATE charges SET valor = ? WHERE patient_id = ? AND convenio_id IS NULL AND pago_em IS NULL AND cancelada_em IS NULL "
                          "AND enviado_em IS NULL AND valor = ? AND appointment_id IN (SELECT id FROM appointments WHERE patient_id = ? "
                          "AND status IN ('agendada', 'confirmada') AND inicio > ?)", (sets["valor"], pid, p.get("valor"), pid, iso(db.now())))
            if "nome" in sets and sets["nome"] != p["nome"]:
                # the corrected name in the messages still waiting to go ("Oi, Joao" to someone now called Mariana)
                velho, novo = logic.primeiro_nome(p["nome"]), logic.primeiro_nome(sets["nome"])
                if velho and novo and velho != novo:
                    for o in c.execute("SELECT id, texto FROM outbox WHERE patient_id = ? AND enviada_em IS NULL "
                                       "AND wa_status NOT IN ('enviando', 'enviado', 'entregue', 'lido')", (pid,)).fetchall():
                        c.execute("UPDATE outbox SET texto = ? WHERE id = ?", (re.sub(rf"\b{re.escape(velho)}\b", novo, o["texto"]), o["id"]))
            if sets.get("status") == "alta":
                for aid in desmarcar:
                    c.execute("UPDATE appointments SET status = 'cancelada' WHERE id = ?", (aid,))
                    c.execute("UPDATE charges SET cancelada_em = ?, pela_sessao = 1 WHERE appointment_id = ? AND pago_em IS NULL AND cancelada_em IS NULL "
                              "AND informado_em IS NULL", (iso(db.now()), aid))
                log(c, "psi", _me(), f"Deu alta para {p['nome']}." + (f" {len(desmarcar)} {'sessão futura desmarcada' if len(desmarcar) == 1 else 'sessões futuras desmarcadas'}." if desmarcar else ""))
            elif "formulacao" in sets:
                log(c, "psi", _me(), f"Atualizou a formulação do caso de {p['nome']}.")
            elif "abordagem" in sets and sets["abordagem"] != p["abordagem"]:
                log(c, "psi", _me(), f"Passou {p['nome']} para {abordagens.ABORDAGENS[sets['abordagem']]['curto']}.")
            elif "anamnese" in sets:
                log(c, "pac", logic.primeiro_nome(p["nome"]), "Respondeu o questionário inicial (anamnese).")
            elif "contrato_aceito_em" in sets:
                log(c, "pac", logic.primeiro_nome(p["nome"]), "Aceitou o contrato.")
            elif paciente() is not None:
                log(c, "pac", logic.primeiro_nome(p["nome"]), "Atualizou os dados para o recibo.")
            else:
                log(c, "psi", _me(), f"Atualizou o cadastro de {p['nome']}.")
    return get_patient(pid)


# ------------------------------------------------------------------ appointments
@app.get("/api/appointments")
def list_appointments(inicio: str, fim: str):
    """`cobranca` on each session (its value and whether it is open, paid or called off), for whoever sees the money:
    the agenda's window says what a missed or cancelled session does to it."""
    sessoes = equipe.filtrar_sessoes([_status_vivo(a) for a in db.rows(
        "SELECT a.*, p.nome, p.status pstatus FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE a.inicio >= ? AND a.inicio < ? ORDER BY a.inicio", inicio[:10], _dia(fim[:10])[1])])
    if sessoes and equipe.pode("financeiro_ver"):
        cob = {r["appointment_id"]: r for r in db.rows(
            "SELECT appointment_id, valor, pago_em, cancelada_em, convenio_id FROM charges WHERE appointment_id IN (SELECT id FROM appointments "
            "WHERE inicio >= ? AND inicio < ?) ORDER BY id DESC", inicio[:10], _dia(fim[:10])[1])}
        for a in sessoes:
            ch = cob.get(a["id"])
            a["cobranca"] = {"valor": ch["valor"], "estado": "pago" if ch["pago_em"] else "cancelada" if ch["cancelada_em"] else "aberta",
                             "convenio": ch["convenio_id"] is not None} if ch else None
    return {
        "sessoes": sessoes,
        "bloqueios": db.rows("SELECT * FROM blocks WHERE substr(inicio, 1, 10) <= ? AND substr(fim, 1, 10) >= ? ORDER BY inicio", fim, inicio),
    }


def _conflito(c, inicio: datetime, dur: int, ignorar: int | None = None, ignorar_pedido: int | None = None, forcar: bool = False,
              forcar_firme: bool = False) -> str | None:
    """Why a session can't go there: another session or a block (unless `forcar_firme`), an event that holds the time or
    a slot held for a request from the site (unless `forcar`: the psychologist chose to book over it). agenda.conflito
    reads it all; inside a transaction it sees what this one already wrote (same connection)."""
    r = agenda.conflito(inicio, dur, ignorar=ignorar, ignorar_pedido=ignorar_pedido, forcar=forcar, forcar_firme=forcar_firme)
    return r[0] if r else None


def _aviso_paciente(c, pid: int, modelo: bool) -> dict:
    """What the screen says about the message just queued for the patient: Navid's WhatsApp sends it by itself (a
    template message, WhatsApp on, the patient agreed, a usable number: whatsapp.py), or it waits for the psychologist's
    own WhatsApp, with the text, the number and the id to mark it sent (/outbox/{id}/enviada)."""
    o = c.execute("SELECT id, texto FROM outbox WHERE patient_id = ? ORDER BY id DESC LIMIT 1", (pid,)).fetchone()
    p = dict(c.execute("SELECT nome, telefone, wa_autorizado_em, wa_saiu_em FROM patients WHERE id = ?", (pid,)).fetchone())
    auto = modelo and whatsapp.ligado() and whatsapp.autorizado(p) and bool(whatsapp.telefone(p["telefone"]))
    return {"automatico": auto, "texto": o["texto"] if o else "", "telefone": p["telefone"] or "", "outbox_id": o["id"] if o else None, "nome": p["nome"]}


@app.post("/api/appointments")
def create_appointment(body: dict = Body(...)):
    """One session or a series (`repetir`, at the patient's frequency, or at `frequencia` when the screen picked one: a fixed
    time every 15 days for someone who comes weekly). The first date must be free, unless `forcar`: the psychologist saw
    the warning and books it over whatever is there (another session too: the agenda warns, it never forbids). A later
    date with a conflict is skipped and comes back in `puladas`, so the screen can say which; `forcar` books those over
    an event or a held request only (never a second session on every date of a series). `pular_feriados` skips the repeats that fall on a national holiday. `realizada`: a session that
    already happened, recorded after the fact (no message, and its charge is due from today, not overdue at once).
    A date already gone never gets the "marcada" message."""
    try:
        pid = int(body["patient_id"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "Escolha o paciente.") from None
    p = _patient(pid)
    exclusao.recusar_arquivado(p)
    try:
        inicio = datetime.fromisoformat(str(body["inicio"]))
        dur = int(body.get("duracao") or _profile()["duracao"])
        repetir = max(1, min(int(body.get("repetir") or 1), 26))
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "Confira o dia, o horário e quantas vezes repetir.") from None
    if body.get("duracao") and not 15 <= dur <= 240:
        raise HTTPException(422, "A duração vai de 15 minutos a 4 horas.")
    agora = db.now()
    realizada = bool(body.get("realizada"))
    if realizada:
        if inicio >= agora:
            raise HTTPException(422, "Só dá para registrar como realizada uma sessão que já passou.")
        repetir = 1
    if body.get("frequencia") and str(body["frequencia"]) not in FREQUENCIAS:
        raise HTTPException(422, "Escolha a frequência: toda semana, a cada 2 semanas ou a cada 4 semanas.")
    passo = FREQUENCIAS.get(body.get("frequencia") or p["frequencia"], 7)
    conv = financeiro.convenio_do_paciente(p)  # the plan pays: its value, after its payment term
    wid = int(body["waitlist_id"]) if body.get("waitlist_id") else None
    forcar, pular_feriados = bool(body.get("forcar")), bool(body.get("pular_feriados"))
    criadas, puladas, futuras = [], [], []
    aviso = None
    # a patient with no account yet: the "sessão marcada" message carries the link to create it (made here, before the
    # transaction below)
    convite = auth.link_convite(pid) if not realizada and inicio > agora and not logic.presencial(pid) else None
    with db.tx() as c:
        for i in range(repetir):
            ini = inicio + timedelta(days=passo * i)
            nome_feriado = agenda.feriado(ini.date()) if i and pular_feriados else None
            conflito = f"Feriado ({nome_feriado})." if nome_feriado else _conflito(c, ini, dur, ignorar_pedido=wid, forcar=forcar, forcar_firme=forcar and i == 0)
            if conflito:
                if i == 0:
                    raise HTTPException(409, conflito)
                puladas.append({"inicio": iso(ini), "motivo": conflito})
                continue
            primeira = not c.execute("SELECT 1 FROM appointments WHERE patient_id = ? AND status = 'realizada'", (pid,)).fetchone() and i == 0
            cur = c.execute("INSERT INTO appointments (patient_id, inicio, duracao, status, primeira) VALUES (?, ?, ?, ?, ?)",
                            (pid, iso(ini), dur, "realizada" if realizada else "agendada", int(primeira)))
            # recorded after the fact, it is due from today: the collection message doesn't go out at once for an old date
            valor, vencimento, convenio_id = financeiro.cobranca_da_sessao(p, max(ini.date(), agora.date()) if realizada and not conv else ini.date(), conv)
            credito = None if realizada or conv else c.execute(
                "SELECT id, valor FROM charges WHERE patient_id = ? AND credito = 1 AND pago_em IS NOT NULL ORDER BY pago_em, id LIMIT 1", (pid,)).fetchone()
            if credito:  # a session paid and then called off: its payment is this session's (never charged twice)
                c.execute("UPDATE charges SET appointment_id = ?, descricao = ?, vencimento = ?, credito = 0 WHERE id = ?",
                          (cur.lastrowid, f"Sessão de {ini.strftime('%d/%m')}", vencimento, credito["id"]))
                log(c, "psi", _me(), f"O pagamento de {logic.reais(credito['valor'])} de uma sessão desmarcada de {p['nome']} ficou para a de {ini.strftime('%d/%m')}.")
            else:
                c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, convenio_id) VALUES (?, ?, ?, ?, ?, ?)",
                          (pid, cur.lastrowid, f"Sessão de {ini.strftime('%d/%m')}", valor, vencimento, convenio_id))
            criadas.append(cur.lastrowid)
            if ini > agora:
                futuras.append(cur.lastrowid)
        if wid:
            c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
            logic.retirar_ofertas(c, wid)
        quando = logic.dia_hora(iso(inicio))
        mais = len(criadas) - 1
        if realizada:
            log(c, "psi", _me(), f"Registrou a sessão de {p['nome']} de {logic.dia_hora(iso(inicio))} como realizada.")
        else:
            log(c, "psi", _me(), f"Marcou {p['nome']} {quando}" + (f" e mais {mais} {'sessão' if mais == 1 else 'sessões'}" if mais else "")
                + (f", {len(puladas)} {'data ficou' if len(puladas) == 1 else 'datas ficaram'} de fora." if puladas else "."))
        if futuras and inicio > agora:  # a date already gone gets no "sua sessão ficou para..."
            # the way in goes with it: the room's link, or the one to create the account (never a link promised for later)
            texto = logic.com_link_da_sessao(logic.texto("marcada", p["nome"], quando=quando, hora=logic.hora_txt(inicio)), pid, criadas[0], convite)
            logic.enviar(c, pid, "WhatsApp", logic.assunto("marcada"), texto, "agenda", dados={"modelo": "navid_horario_marcado", "aid": criadas[0]})
            logic.ja_avisada(c, criadas[0], inicio)  # booked for later today: no reminder in the same minute
            aviso = _aviso_paciente(c, pid, True)
    video.depois_de_marcar(futuras, pid, p["nome"])  # the Meet room, when Google creates one per session (after the commit: no lock held on the network)
    return {"ids": criadas, "puladas": puladas, "aviso": aviso}


_JA_ESTA = {"realizada": "Essa sessão já foi registrada como realizada.", "faltou": "Essa sessão já está registrada como falta.",
            "cancelada": "Essa sessão já foi desmarcada."}


@app.patch("/api/appointments/{aid}")
def patch_appointment(aid: int, body: dict = Body(...)):
    a = _appt(aid)
    pelo_paciente = paciente() is not None
    if pelo_paciente:
        own_patient(a["patient_id"])
        if "inicio" in body:
            jornada.remarcar_pelo_paciente(a, str(body["inicio"]))
            body = {"inicio": body["inicio"], "por": "pac"}
        elif body.get("status") in ("sala_espera", "saiu_espera"):
            # the room's own rule (late, past the planned end, or past midnight): someone who arrives late still waits,
            # and the agenda shows it, until the session is ended, missed or the room closes
            if not sala.sala_aberta(a, db.now()):
                raise HTTPException(409, "A sala de espera desta sessão não está aberta agora.")
            body = {"status": body["status"], "por": "pac"}
        elif body.get("status") in ("confirmada", "cancelada"):
            # only a session still to happen: one that is over, missed or cancelled stays as it is
            fim = datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"])
            if a["status"] not in ("agendada", "confirmada") or a.get("encerrada_em") or fim <= db.now():
                raise HTTPException(409, "Essa sessão não pode mais ser mudada pelo seu acesso.")
            if body["status"] == "cancelada" and a.get("iniciada_em"):
                raise HTTPException(409, "A sessão já começou.")
            body = {"status": body["status"], "por": "pac"}
        else:
            raise HTTPException(403, "Pelo seu acesso dá para confirmar, remarcar, entrar na sala de espera ou desmarcar.")
    elif equipe.eh_membro():
        # a member of the team: the room's notes are clinical; moving or cancelling needs the agenda's switch
        if "rascunho" in body:
            equipe.exigir_clinico(a["patient_id"])
        if "inicio" in body or "duracao" in body or body.get("status") in ("cancelada", "faltou", "reabrir", "realizada"):
            equipe.exigir("agenda_editar")
        elif body.get("status") in ("confirmada", "sala_espera") and not equipe.pode("agenda_editar"):
            equipe.exigir("agenda_confirmar")
    agora = db.now()
    st = body.get("status")
    inicio_dt = datetime.fromisoformat(a["inicio"])
    if not pelo_paciente:
        # what each change starts from: a session that happened, was missed or was called off isn't reopened by a stray
        # "confirmada", and only a missed or cancelled one goes back on the agenda (reabrir, the screen's "Desfazer")
        vivas = ("agendada", "confirmada")
        if st in ("confirmada", "faltou", "realizada", "cancelada") and a["status"] not in vivas:
            raise HTTPException(409, _JA_ESTA.get(a["status"], "Essa sessão não pode mais ser mudada."))
        if st in ("faltou", "realizada") and inicio_dt > agora:
            raise HTTPException(409, "Essa sessão ainda não aconteceu.")
        if st == "reabrir":
            # a session recorded as done by the button (never in the room) can be taken back too
            if a["status"] not in ("faltou", "cancelada") and not (a["status"] == "realizada" and not a.get("iniciada_em") and not a.get("encerrada_em")):
                raise HTTPException(409, "Só uma falta, uma sessão desmarcada ou uma registrada à mão volta para a agenda.")
            if a["status"] == "cancelada" and inicio_dt + timedelta(minutes=a["duracao"]) <= agora:
                raise HTTPException(409, "Essa sessão desmarcada já passou. Para registrar que aconteceu, marque uma sessão nova como realizada.")
    # a new length (the psychologist only): 15 minutes to 4 hours, for a session still to happen or under way
    dur = a["duracao"]
    if "duracao" in body and not pelo_paciente:
        try:
            dur = int(body["duracao"])
        except (TypeError, ValueError):
            raise HTTPException(422, "A duração vai de 15 minutos a 4 horas.") from None
        if not 15 <= dur <= 240:
            raise HTTPException(422, "A duração vai de 15 minutos a 4 horas.")
        if dur != a["duracao"] and a["status"] not in ("agendada", "confirmada", "andamento"):
            raise HTTPException(409, "Essa sessão já aconteceu ou foi desmarcada: a duração dela fica como está.")
    # the psychologist saw the warning and moves it over whatever is there (another session too); the patient never
    forcar = bool(body.get("forcar")) and not pelo_paciente
    try:
        novo = datetime.fromisoformat(str(body["inicio"])) if "inicio" in body else None
    except ValueError:
        raise HTTPException(422, "Confira o dia e o horário.") from None
    aviso = oferta = None
    with db.tx() as c:
        atual = dict(c.execute("SELECT inicio, status, duracao FROM appointments WHERE id = ?", (aid,)).fetchone())
        if "rascunho" in body:
            c.execute("UPDATE appointments SET rascunho = ? WHERE id = ?", (body["rascunho"], aid))
        if dur != atual["duracao"] and (novo is None or iso(novo) == atual["inicio"]):
            # only the length: what it now runs into is said first, unless confirmed
            conflito = _conflito(c, datetime.fromisoformat(atual["inicio"]), dur, ignorar=aid, forcar=forcar, forcar_firme=forcar)
            if conflito:
                raise HTTPException(409, conflito)
            c.execute("UPDATE appointments SET duracao = ? WHERE id = ?", (dur, aid))
            log(c, "psi", _me(), f"Mudou a sessão de {a['nome']} de {logic.dia_hora(atual['inicio'])} para {dur} minutos.")
        # read again inside the transaction: a second click (or two requests at once) on the same new time changes
        # nothing, logs nothing and sends no second message
        if novo is not None and iso(novo) != atual["inicio"]:
            if atual["status"] in ("realizada", "faltou", "cancelada"):
                # its note, its charge and the patient's history belong to that day: a new time is a new session
                raise HTTPException(409, "Essa sessão já aconteceu ou foi desmarcada. Para outro horário, marque uma sessão nova.")
            if novo < agora:  # no "remarcada para" a day gone, nor a charge overdue the moment it moves
                raise HTTPException(409, "Esse horário já passou.")
            conflito = _conflito(c, novo, dur, ignorar=aid, forcar=forcar, forcar_firme=forcar)
            if conflito:
                # the reason is for the psychologist only: it names another patient, an event of their own, a block
                raise HTTPException(409, conflito if not pelo_paciente else "Esse horário não está mais livre. Escolha outro.")
            c.execute("UPDATE appointments SET inicio = ?, duracao = ?, status = 'agendada', confirmada_em = NULL, confirmada_por = '', lembrete_enviado_em = NULL "
                      "WHERE id = ?", (iso(novo), dur, aid))
            # the reminders go out again for the new time; what was prepared for the old one, and not sent, goes away
            c.execute("DELETE FROM automation_runs WHERE chave IN (?, ?)", (f"lembrete24:{aid}", f"lembrete1h:{aid}"))
            descartadas = logic.descartar_da_sessao(c, aid)
            # the description follows the new date, paid or not (the record, the portal and the receipts say which session)
            c.execute("UPDATE charges SET descricao = ? WHERE appointment_id = ? AND descricao LIKE 'Sessão de %'", (f"Sessão de {novo.strftime('%d/%m')}", aid))
            # a charge already billed to the plan keeps the batch's due day
            c.execute("UPDATE charges SET vencimento = ? WHERE appointment_id = ? AND pago_em IS NULL AND enviado_em IS NULL", (novo.date().isoformat(), aid))
            c.execute("UPDATE charges SET vencimento = date(vencimento, '+' || (SELECT prazo_dias FROM convenios WHERE id = charges.convenio_id) || ' days') "
                      "WHERE appointment_id = ? AND pago_em IS NULL AND enviado_em IS NULL AND convenio_id IN (SELECT id FROM convenios)", (aid,))
            quem = body.get("por", "psi")
            log(c, quem, _me() if quem == "psi" else logic.primeiro_nome(a["nome"]),
                f"Remarcou a sessão de {a['nome']} de {logic.dia_hora(atual['inicio'])} para {logic.dia_hora(iso(novo))}.")
            if quem == "psi":
                if "navid_horario_marcado" in descartadas:  # the patient never got the first time: one "marcada", with the new one
                    logic.enviar(c, a["patient_id"], "WhatsApp", logic.assunto("marcada"),
                                 logic.com_link_da_sessao(logic.texto("marcada", a["nome"], quando=logic.dia_hora(iso(novo)), hora=logic.hora_txt(novo)),
                                                          a["patient_id"], aid), "agenda",
                                 dados={"modelo": "navid_horario_marcado", "aid": aid})
                else:
                    logic.enviar(c, a["patient_id"], "WhatsApp", "Sessão remarcada",
                                 logic.com_link_da_sessao(f"Oi, {logic.primeiro_nome(a['nome'])}. Sua sessão foi remarcada para {logic.dia_hora(iso(novo))}.",
                                                          a["patient_id"], aid), "agenda",
                                 dados={"modelo": "navid_horario_remarcado", "aid": aid})
                logic.ja_avisada(c, aid, novo)
                aviso = _aviso_paciente(c, a["patient_id"], True)
            else:
                logic.alertar(c, "ok", f"{logic.primeiro_nome(a['nome'])} remarcou a sessão",
                              f"De {logic.dia_hora(atual['inicio'])} para {logic.dia_hora(iso(novo))}, pelo celular, dentro da regra de antecedência.",
                              a["patient_id"], "/agenda")
        if st == "confirmada":
            # who: the drawer says "Confirmada por Helena" or "pela paciente"
            por = "pac" if pelo_paciente else ((auth.eu() or {}).get("nome") or _me())
            c.execute("UPDATE appointments SET status = 'confirmada', confirmada_em = COALESCE(confirmada_em, ?), "
                      "confirmada_por = CASE WHEN status = 'confirmada' AND confirmada_por != '' THEN confirmada_por ELSE ? END WHERE id = ?",
                      (iso(agora), por, aid))
            if atual["status"] != "confirmada":
                if pelo_paciente:
                    log(c, "pac", logic.primeiro_nome(a["nome"]), f"Confirmou a sessão de {logic.dia_hora(a['inicio'])}.")
                else:  # the patient said yes on the phone or in person: the psychologist (or the team) records it
                    log(c, "psi", _me(), f"Marcou a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])} como confirmada.")
        elif st == "sala_espera":
            c.execute("UPDATE appointments SET sala_espera_em = ? WHERE id = ?", (iso(agora), aid))
            log(c, "pac", logic.primeiro_nome(a["nome"]), "Entrou na sala de espera.")
        elif st == "saiu_espera":  # left before the session began: no longer waiting, on both screens
            c.execute("UPDATE appointments SET sala_espera_em = NULL WHERE id = ? AND iniciada_em IS NULL", (aid,))
            log(c, "pac", logic.primeiro_nome(a["nome"]), "Saiu da sala de espera.")
        elif st == "cancelada" and atual["status"] != "cancelada":
            # `por`: who called it off. The psychologist may record that the patient did (by WhatsApp, in person): then the
            # rule of hours applies, unless `cobrar` is false ("Não cobrar desta vez")
            quem = body.get("por") or ("pac" if pelo_paciente else "psi")
            antecedencia = (inicio_dt - agora).total_seconds() / 3600
            limite = _profile()["antecedencia_cancelamento"]
            c.execute("UPDATE appointments SET status = 'cancelada' WHERE id = ?", (aid,))
            cobra = quem == "pac" and antecedencia < limite
            perdoa = cobra and not pelo_paciente and body.get("cobrar") is False
            if perdoa:
                cobra = False
            if not cobra:
                # only what this cancellation calls off (one cancelled by hand stays so when it is undone); a payment the
                # patient said they made stays to be confirmed or not; one already paid becomes credit for the next session
                c.execute("UPDATE charges SET cancelada_em = ?, pela_sessao = 1 WHERE appointment_id = ? AND pago_em IS NULL "
                          "AND cancelada_em IS NULL AND informado_em IS NULL", (iso(agora), aid))
                c.execute("UPDATE charges SET credito = 1 WHERE appointment_id = ? AND pago_em IS NOT NULL AND convenio_id IS NULL", (aid,))
            else:
                c.execute("UPDATE charges SET mantida = 1 WHERE appointment_id = ? AND cancelada_em IS NULL", (aid,))
            regra = f" Menos de {limite} horas antes: a sessão continua cobrada." if cobra else f" Menos de {limite} horas antes, sem cobrança desta vez." if perdoa else ""
            if pelo_paciente:
                log(c, "pac", logic.primeiro_nome(a["nome"]), f"Desmarcou a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}.{regra}")
            elif quem == "pac":
                log(c, "psi", _me(), f"Registrou que {a['nome']} desmarcou a sessão de {logic.dia_hora(a['inicio'])}.{regra}")
            else:
                log(c, "psi", _me(), f"Desmarcou a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}.")
            if inicio_dt > agora:
                if not pelo_paciente:  # in Pendências and Automações, for the psychologist's WhatsApp
                    texto = (f"Oi, {logic.primeiro_nome(a['nome'])}. A sua sessão de {logic.dia_hora(a['inicio'])} foi desmarcada. "
                             f"{logic.psicologo()} vai combinar um novo horário com você." if quem == "psi" else
                             f"Oi, {logic.primeiro_nome(a['nome'])}. Combinado: a sua sessão de {logic.dia_hora(a['inicio'])} foi desmarcada."
                             + (f" Como foi com menos de {limite} horas de antecedência, ela continua cobrada, pela regra que combinamos." if cobra else ""))
                    # `desmarcada`, not `aid`: Pendências still offers it, and an undo ("reabrir") takes it back while unsent
                    logic.enviar(c, a["patient_id"], "WhatsApp", "Sessão desmarcada", texto, "agenda", dados={"desmarcada": aid})
                    aviso = _aviso_paciente(c, a["patient_id"], False)
                else:  # the patient's screen says the psychologist was told: this is how
                    logic.alertar(c, "aviso", f"{logic.primeiro_nome(a['nome'])} desmarcou a sessão",
                                  f"A sessão de {logic.dia_hora(a['inicio'])} foi desmarcada pelo celular."
                                  + (f" Menos de {limite} horas antes: continua cobrada." if cobra else ""), a["patient_id"], "/agenda")
                logic.depois_do_cancelamento(c, a)
        elif st == "faltou" and atual["status"] in ("agendada", "confirmada"):
            c.execute("UPDATE appointments SET status = 'faltou' WHERE id = ?", (aid,))
            log(c, "psi", _me(), f"Registrou falta de {a['nome']} na sessão de {logic.dia_hora(a['inicio'])}.")
        elif st == "realizada" and atual["status"] in ("agendada", "confirmada"):  # happened outside the room (in person, by phone): no notes from the room, the evolution goes in the prontuário
            c.execute("UPDATE appointments SET status = 'realizada' WHERE id = ?", (aid,))
            log(c, "psi", _me(), f"Registrou a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])} como realizada.")
        elif st == "reabrir" and atual["status"] in ("faltou", "cancelada", "realizada"):
            if atual["status"] == "faltou":
                # a plan's missed session passed on to the patient ("Faltas"): undoing the miss gives it back to the plan
                pac = dict(c.execute("SELECT * FROM patients WHERE id = ?", (a["patient_id"],)).fetchone())
                conv = financeiro.convenio_do_paciente(pac)
                if conv:
                    valor, venc, cid = financeiro.cobranca_da_sessao(pac, inicio_dt.date(), conv)
                    c.execute("UPDATE charges SET valor = ?, vencimento = ?, convenio_id = ? WHERE appointment_id = ? AND pago_em IS NULL "
                              "AND cancelada_em IS NULL AND enviado_em IS NULL", (valor, venc, cid, aid))
            if atual["status"] == "cancelada":
                conflito = _conflito(c, inicio_dt, a["duracao"], ignorar=aid, forcar=True)
                if conflito:
                    raise HTTPException(409, f"Não dá para desfazer: {conflito[0].lower()}{conflito[1:]}")
                # the charge the cancellation called off comes back (one cancelled by hand before it stays so); a payment that
                # had become credit is this session's again; a message still unsent about it goes away
                volta = c.execute("UPDATE charges SET cancelada_em = NULL, pela_sessao = 0 WHERE appointment_id = ? AND pago_em IS NULL AND pela_sessao = 1",
                                  (aid,)).rowcount
                c.execute("UPDATE charges SET mantida = 0, credito = 0 WHERE appointment_id = ?", (aid,))
                if not volta and not c.execute("SELECT 1 FROM charges WHERE appointment_id = ?", (aid,)).fetchone():
                    # its credit went to another session meanwhile: this one is charged again
                    pac = dict(c.execute("SELECT * FROM patients WHERE id = ?", (a["patient_id"],)).fetchone())
                    valor, venc, cid = financeiro.cobranca_da_sessao(pac, inicio_dt.date(), financeiro.convenio_do_paciente(pac))
                    c.execute("INSERT INTO charges (patient_id, appointment_id, descricao, valor, vencimento, convenio_id) VALUES (?, ?, ?, ?, ?, ?)",
                              (a["patient_id"], aid, f"Sessão de {inicio_dt.strftime('%d/%m')}", valor, venc, cid))
                apagadas = c.execute("DELETE FROM outbox WHERE json_extract(dados, '$.desmarcada') = ? AND enviada_em IS NULL AND wa_status = ''",
                                     (aid,)).rowcount
                if inicio_dt > agora and not apagadas and c.execute("SELECT 1 FROM outbox WHERE json_extract(dados, '$.desmarcada') = ?", (aid,)).fetchone():
                    logic.enviar(c, a["patient_id"], "WhatsApp", "Sessão mantida",
                                 f"Oi, {logic.primeiro_nome(a['nome'])}. Pode desconsiderar a mensagem anterior: a sua sessão de "
                                 f"{logic.dia_hora(a['inicio'])} continua marcada.", "agenda", dados={"aid": aid})
                    aviso = _aviso_paciente(c, a["patient_id"], False)
                # the time offered to the waiting list is taken: an offer not sent goes away with its alert; one already
                # sent is said on the screen (oferta_enviada), for the psychologist to tell that person
                for o in c.execute("SELECT id, para, enviada_em, wa_status, json_extract(dados, '$.waitlist_id') wid FROM outbox "
                                   "WHERE origem = 'espera' AND json_extract(dados, '$.vaga') = ?", (aid,)).fetchall():
                    if o["enviada_em"] or o["wa_status"] in ("enviando", "enviado", "entregue", "lido"):
                        oferta = o["para"]
                        continue
                    c.execute("DELETE FROM outbox WHERE id = ?", (o["id"],))
                    c.execute("DELETE FROM alerts WHERE link = ? AND resolvido_em IS NULL", (f"/pacientes?aba=espera&w={o['wid']}&h={a['inicio']}",))
            c.execute("UPDATE appointments SET status = CASE WHEN confirmada_em IS NOT NULL THEN 'confirmada' ELSE 'agendada' END WHERE id = ?", (aid,))
            desfeito = {"faltou": "a falta", "cancelada": "o cancelamento", "realizada": "o registro como realizada"}[atual["status"]]
            log(c, "psi", _me(), f"Desfez {desfeito} da sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}.")
    out = _status_vivo(_appt(aid))
    if pelo_paciente:
        return _para_paciente(out)
    out["aviso"] = aviso
    out["oferta_enviada"] = oferta  # who on the waiting list already got the offer of this time (undoing a cancellation)
    return out


def _segundos() -> str:
    """Now to the second: the room's timer counts from when the session really began (or ended)."""
    return db.now(seconds=True).isoformat(timespec="seconds")


def _nao_aconteceu(a: dict) -> None:
    if a["status"] == "cancelada":
        raise HTTPException(409, "Esta sessão foi desmarcada. Para atender, marque uma sessão nova.")
    if a["status"] == "faltou":
        raise HTTPException(409, "Esta sessão foi registrada como falta.")


@app.post("/api/appointments/{aid}/iniciar")
def start_appointment(aid: int):
    a = _appt(aid)
    _nao_aconteceu(a)
    if a["status"] == "realizada":
        raise HTTPException(409, "Esta sessão já foi encerrada.")
    with db.tx() as c:
        c.execute("UPDATE appointments SET iniciada_em = COALESCE(iniciada_em, ?) WHERE id = ?", (_segundos(), aid))
        log(c, "psi", _me(), f"Entrou na sala com {a['nome']}.")
    return _status_vivo(_appt(aid))


RETOMAR_HORAS = 3


@app.post("/api/appointments/{aid}/retomar")
def resume_appointment(aid: int):
    """A session ended by mistake (a click on the wrong button): back in progress, for the room to open again, within a
    few hours of the end. The evolution already made stays; closing it again only adds what the room has beyond it."""
    a = _appt(aid)
    if a["status"] != "realizada" or not a["encerrada_em"] or not a["iniciada_em"]:
        raise HTTPException(409, "Esta sessão não está encerrada.")
    if db.now() - datetime.fromisoformat(a["encerrada_em"]) > timedelta(hours=RETOMAR_HORAS):
        raise HTTPException(409, f"A sessão foi encerrada há mais de {RETOMAR_HORAS} horas e não pode mais ser reaberta. Marque uma sessão nova na agenda.")
    with db.tx() as c:
        # the room's notes come back as they were at the end (the evolution's text): what is typed next joins them, and
        # closing again keeps the whole (it does not replace the evolution with only the new lines)
        c.execute("UPDATE appointments SET status = CASE WHEN confirmada_em IS NOT NULL THEN 'confirmada' ELSE 'agendada' END, "
                  "encerrada_em = NULL, rascunho = COALESCE(NULLIF(rascunho_copiado, ''), rascunho) WHERE id = ?", (aid,))
        log(c, "psi", _me(), f"Reabriu a sessão com {a['nome']}, encerrada às {a['encerrada_em'][11:16]}.")
    return _status_vivo(_appt(aid))


def _novo_na_sala(copiado: str, sala: str) -> str:
    """What the room's notes have beyond `copiado`, the part already in the evolution: what was typed after it, or, when
    the room's earlier lines changed too, the lines added or changed (never the whole text again)."""
    if not copiado:
        return sala
    if sala.startswith(copiado):
        return sala[len(copiado):].strip()
    antes, depois = copiado.splitlines(), sala.splitlines()
    partes = difflib.SequenceMatcher(None, antes, depois, autojunk=False).get_opcodes()
    return "\n".join(l for op, _, _, j0, j1 in partes if op in ("insert", "replace") for l in depois[j0:j1]).strip()


@app.post("/api/appointments/{aid}/encerrar")
def finish_appointment(aid: int, body: dict = Body(default={})):
    a = _appt(aid)
    _nao_aconteceu(a)
    # what the screen sends is final, even empty (the notes were cleared); no body: the saved draft
    texto = ((body["nota"] if "nota" in body else a["rascunho"]) or "").strip()
    # a "Notas pessoais" part typed into the notes joins the personal notes, never the evolution
    texto, pessoais = sala.separar_pessoais(texto, abordagens.config(db.value("SELECT abordagem FROM patients WHERE id = ?", a["patient_id"]))["notas"])
    antes = sala.notas_pessoais(aid) if pessoais else ""
    if pessoais and pessoais not in antes:  # closing again (a retry) does not add the same part twice
        sala.guardar_pessoais(aid, f"{antes}\n\n{pessoais}")
    if a["status"] == "realizada":
        # already closed (a retry, or a tab left open): nothing changes; notes it has beyond the evolution are refused
        # in words, never written over it (reopen the session, or edit the evolution in the record)
        atual = (db.value("SELECT texto FROM notes WHERE appointment_id = ? ORDER BY id LIMIT 1", aid) or "").strip()
        if texto and texto not in atual:
            raise HTTPException(409, "Esta sessão já foi encerrada. Para acrescentar estas anotações, reabra a sessão ou edite a evolução no prontuário.")
        return {"ok": True, "nota": False, "evolucao": bool(atual), "pessoais": bool(pessoais)}
    agora, fim = iso(db.now()), _segundos()
    comeco = fim
    hora_fim = datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"])
    if not a["iniciada_em"] and hora_fim <= db.now():
        # recorded after its time, never begun in the room (the prontuário's "Realizada"): the session's own hours, not now
        comeco, fim = datetime.fromisoformat(a["inicio"]).isoformat(timespec="seconds"), hora_fim.isoformat(timespec="seconds")
    with db.tx() as c:
        copiado = (c.execute("SELECT rascunho_copiado FROM appointments WHERE id = ?", (aid,)).fetchone()[0] or "").strip()
        # from now on all of the room's notes are in the evolution: closing again adds nothing
        c.execute("UPDATE appointments SET status = 'realizada', encerrada_em = ?, iniciada_em = COALESCE(iniciada_em, ?), rascunho = '', "
                  "rascunho_copiado = CASE WHEN ? != '' THEN ? ELSE rascunho_copiado END WHERE id = ?", (fim, comeco, texto, texto, aid))
        ja = c.execute("SELECT id, texto, rascunho, finalizada_em, editada_em, criada_em FROM notes WHERE appointment_id = ? ORDER BY id LIMIT 1", (aid,)).fetchone()
        atual = (ja["texto"] or "").strip() if ja else ""
        # the evolution was already opened in the prontuário during the session (from the room's notes, `copiado`): only
        # what the room has beyond that joins it, however the evolution was edited since
        novo = _novo_na_sala(copiado, texto) if ja else texto
        if texto and not ja:
            c.execute("INSERT INTO notes (patient_id, appointment_id, data, texto, criada_em, finalizada_em) VALUES (?, ?, ?, ?, ?, ?)",
                      (a["patient_id"], aid, a["inicio"][:10], texto, agora, agora))
        elif novo and novo not in atual:
            # never a second evolution for the same session; a finished one keeps its previous text in the history.
            # Untouched since it came from the room, it simply becomes the room's notes as they are now
            junto = texto if copiado and atual == copiado else f"{atual}\n\n{novo}" if atual else novo
            if ja["rascunho"]:
                c.execute("UPDATE notes SET texto = ? WHERE id = ?", (junto, ja["id"]))
            else:
                c.execute("INSERT INTO nota_versoes (note_id, texto, salva_em) VALUES (?, ?, ?)",
                          (ja["id"], ja["texto"], ja["editada_em"] or ja["finalizada_em"] or ja["criada_em"]))
                c.execute("UPDATE notes SET texto = ?, editada_em = ? WHERE id = ?", (junto, agora, ja["id"]))
        c.execute("UPDATE transcricoes SET ativa = 0, encerrada_em = ? WHERE appointment_id = ? AND ativa = 1", (agora, aid))
        log(c, "psi", _me(), f"Encerrou a sessão com {a['nome']}." + (" Evolução salva no prontuário." if texto else ""))
    # `evolucao`: the session has one, new or opened in the prontuário during it
    return {"ok": True, "nota": bool(texto), "evolucao": bool(texto) or ja is not None, "pessoais": bool(pessoais)}


def _outras_agora(aid: int | None, agora: datetime | None = None) -> list[dict]:
    """The other sessions happening right now: one under way in its room, or one whose booked time holds this minute.
    Opening a session (or a new one on top) only warns about them: two at once is the psychologist's call."""
    agora = agora or db.now()
    out = []
    for s in db.rows("SELECT a.id, a.inicio, a.duracao, a.iniciada_em, a.encerrada_em, a.status, p.nome FROM appointments a "
                     "JOIN patients p ON p.id = a.patient_id WHERE a.id != ? AND a.status IN ('agendada', 'confirmada') "
                     "AND a.inicio >= ? AND a.inicio <= ? ORDER BY a.inicio", aid or 0, iso(agora - timedelta(hours=8)), iso(agora + timedelta(minutes=1))):
        ini = datetime.fromisoformat(s["inicio"])
        andamento = bool(s["iniciada_em"]) and not s["encerrada_em"]
        if andamento or ini <= agora < ini + timedelta(minutes=s["duracao"]):
            out.append({"id": s["id"], "nome": s["nome"], "inicio": s["inicio"], "andamento": andamento})
    return out


def _aviso_agora(outras: list[dict]) -> str | None:
    if not outras:
        return None
    o = outras[0]
    return (f"A sessão de {o['nome']} está em andamento agora." if o["andamento"]
            else f"Você tem a sessão de {o['nome']} às {o['inicio'][11:16]} agora.")


@app.post("/api/appointments/agora")
def appointment_now(body: dict = Body(...)):
    """A session starting this minute, for the same patient or another (right after ending one, or in its place): the
    psychologist opens the room and goes. What is happening now (another session, an event, a block) comes back in
    `conflito` with nothing created, unless `forcar`: then it is booked over it all."""
    try:
        pid = int(body["patient_id"])
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "Escolha o paciente.") from None
    p = _patient(pid)
    if p["status"] != "ativo":
        raise HTTPException(409, f"{p['nome']} não está em atendimento. Reative o cadastro para marcar uma sessão.")
    try:
        dur = int(body.get("duracao") or _profile()["duracao"])
    except (TypeError, ValueError):
        raise HTTPException(422, "A duração vai de 15 minutos a 4 horas.") from None
    if not 15 <= dur <= 240:
        raise HTTPException(422, "A duração vai de 15 minutos a 4 horas.")
    agora = db.now()
    if not body.get("forcar"):
        aviso = _aviso_agora(_outras_agora(None, agora))
        with db.tx() as c:
            aviso = aviso or _conflito(c, agora, dur)
        if aviso:
            return {"id": None, "conflito": aviso}
    r = create_appointment({"patient_id": pid, "inicio": iso(agora), "duracao": dur, "forcar": True})
    return {"id": r["ids"][0], "conflito": None}


def _por_que_nao_excluir(a: dict) -> str | None:
    """What keeps a session from being deleted: its clinical or financial history (an evolution, personal notes, a
    payment made, said or billed). One still to happen can be called off ("Desmarcar"), which keeps the record."""
    fica = " Dá para desmarcar, e o registro fica." if a["status"] in ("agendada", "confirmada") else " O registro dela fica no histórico."
    if a["iniciada_em"] and not a["encerrada_em"] and a["status"] in ("agendada", "confirmada", "andamento"):
        return "A sessão está em andamento. Encerre a sessão antes de excluir."
    if db.value("SELECT 1 FROM notes WHERE appointment_id = ?", a["id"]):
        return "Essa sessão tem evolução no prontuário, então não pode ser excluída." + fica
    if db.value("SELECT 1 FROM meta WHERE chave = ?", f"sala:pessoal:{a['id']}"):
        return "Essa sessão tem notas pessoais suas, então não pode ser excluída." + fica
    if db.value("SELECT 1 FROM charges WHERE appointment_id = ? AND (pago_em IS NOT NULL OR informado_em IS NOT NULL OR enviado_em IS NOT NULL "
                "OR (asaas_id != '' AND cancelada_em IS NULL))", a["id"]):
        return "A cobrança dessa sessão já foi paga, informada ou enviada, então ela não pode ser excluída." + fica
    return None


def _seguintes(a: dict) -> list[dict]:
    """The patient's next sessions at the same weekday and time, still to happen: "esta e as próximas"."""
    ini = datetime.fromisoformat(a["inicio"])
    return [s for s in db.rows("SELECT * FROM appointments WHERE patient_id = ? AND id != ? AND status IN ('agendada', 'confirmada') "
                               "AND iniciada_em IS NULL AND inicio > ? ORDER BY inicio", a["patient_id"], a["id"], a["inicio"])
            if datetime.fromisoformat(s["inicio"]).weekday() == ini.weekday() and s["inicio"][11:16] == a["inicio"][11:16]
            and _por_que_nao_excluir(s) is None]


@app.get("/api/appointments/{aid}/exclusao")
def appointment_delete_check(aid: int):
    """Before the "Tem certeza da exclusão?": whether it can go, and how many of the next ones at its time could go with it."""
    a = _appt(aid)
    motivo = _por_que_nao_excluir(a)
    return {"pode": motivo is None, "motivo": motivo, "seguintes": 0 if motivo else len(_seguintes(a))}


@app.delete("/api/appointments/{aid}")
def delete_appointment(aid: int, seguintes: bool = False):
    """A session booked by mistake goes away, with its charge still open and the messages about it not sent yet. One
    with clinical or financial history is refused (_por_que_nao_excluir): it is called off instead. `seguintes`: the
    patient's next sessions at the same weekday and time go too. Nobody is told: the screen says so."""
    if equipe.eh_membro():
        equipe.exigir("agenda_editar")
    a = _appt(aid)
    motivo = _por_que_nao_excluir(a)
    if motivo:
        raise HTTPException(409, motivo)
    ids = [aid] + ([s["id"] for s in _seguintes(a)] if seguintes else [])
    with db.tx() as c:
        for i in ids:
            logic.descartar_da_sessao(c, i)
            c.execute("DELETE FROM outbox WHERE json_extract(dados, '$.desmarcada') = ? AND enviada_em IS NULL AND wa_status = ''", (i,))
            c.execute("DELETE FROM automation_runs WHERE chave IN (?, ?)", (f"lembrete24:{i}", f"lembrete1h:{i}"))
            c.execute("DELETE FROM charges WHERE appointment_id = ? AND pago_em IS NULL AND informado_em IS NULL AND enviado_em IS NULL", (i,))
            c.execute("DELETE FROM appointments WHERE id = ?", (i,))
        mais = len(ids) - 1
        log(c, "psi", _me(), f"Excluiu a sessão de {a['nome']} de {logic.dia_hora(a['inicio'])}"
            + (f" e as {mais} seguintes no mesmo horário." if mais > 1 else " e a seguinte no mesmo horário." if mais else "."))
    return {"ok": True, "excluidas": len(ids)}


@app.get("/api/appointments/{aid}")
def get_appointment(aid: int):
    a = _status_vivo(_appt(aid))
    a["notas"] = db.rows("SELECT * FROM notes WHERE patient_id = ? AND rascunho = 0 ORDER BY data DESC, id DESC LIMIT 3", a["patient_id"])
    # this session's own evolution, finished or still a draft: what the closed room points to; and the psychologist's
    # personal notes, kept out of it (never for the team)
    a["evolucao"] = db.row("SELECT data, rascunho FROM notes WHERE appointment_id = ? ORDER BY id LIMIT 1", aid)
    a["notas_pessoais"] = "" if equipe.eh_membro() else sala.notas_pessoais(aid)
    a["tarefas"] = db.rows("SELECT * FROM tasks WHERE patient_id = ? AND (feita_em IS NULL OR feita_em > ?) ORDER BY enviada_em DESC",
                           a["patient_id"], iso(db.now() - timedelta(days=14)))
    a["escala_pontos"] = [e["pontos"] for e in db.rows("SELECT pontos FROM scales WHERE patient_id = ? AND tipo = ? ORDER BY data, id", a["patient_id"], a["escala"])]
    a["humor"] = db.rows("SELECT * FROM moods WHERE patient_id = ? ORDER BY criado_em DESC LIMIT 3", a["patient_id"])
    a["agora"] = db.now(seconds=True).isoformat(timespec="seconds")
    # the other sessions happening right now: opening this one only warns about them
    a["outras_agora"] = _outras_agora(aid)
    cfg = abordagens.config(db.value("SELECT abordagem FROM patients WHERE id = ?", a["patient_id"]))
    a["abordagem"] = {k: cfg[k] for k in ("chave", "curto", "notas", "roteiro", "recursos")}
    a["checkin"] = db.row("SELECT chegada, trazer, criado_em FROM checkins WHERE appointment_id = ?", aid)
    a["medidas"] = [m for m in jornada.medidas_do_paciente(a["patient_id"], 14) if m["ativa"]]
    a["tem_plano"] = bool(db.value("SELECT 1 FROM planos WHERE patient_id = ?", a["patient_id"]))
    t = db.row("SELECT * FROM transcricoes WHERE appointment_id = ?", aid)
    a["transcricao"] = {"motivo": transcricao.pode_transcrever(a["patient_id"], aid=aid), "motivo_meet": transcricao.pode_transcrever(a["patient_id"], meet=True, aid=aid),
                        "motor": t["motor"] if t else transcricao.config()["motor"], "via": t["via"] if t else "",
                        "id": t["id"] if t else None, "ativa": bool(t and t["ativa"]), "servidor": transcricao.motor_servidor(),
                        "trechos": db.value("SELECT COUNT(*) FROM transcricao_trechos WHERE transcricao_id = ?", t["id"]) if t else 0,
                        "ia": evolucao.estado(t, a["patient_id"])}
    return equipe.filtrar_sessao(a)


# ------------------------------------------------------------------ blocks
@app.post("/api/blocks")
def create_block(body: dict = Body(...)):
    """A stretch of time closed (a whole holiday too: `fim` can be days later). The sessions already booked in it stay;
    they come back in `sessoes` so the screen warns, and the agenda's suggestions offer to move them. With `id`, that
    block changes (its days, hours or reason) instead of a new one."""
    try:
        ini, fim = datetime.fromisoformat(str(body["inicio"])), datetime.fromisoformat(str(body["fim"]))
        bid = int(body["id"]) if body.get("id") else None
    except (KeyError, TypeError, ValueError):
        raise HTTPException(422, "Confira o dia e o horário do começo e do fim.") from None
    if fim <= ini:
        raise HTTPException(422, "O fim precisa ser depois do início.")
    motivo = str(body.get("motivo") or "").strip()[:120]
    ate = fim.strftime('%H:%M') if fim.date() == ini.date() else logic.dia_hora(iso(fim))
    with db.tx() as c:
        if bid:
            if not c.execute("SELECT 1 FROM blocks WHERE id = ?", (bid,)).fetchone():
                raise HTTPException(404, "Bloqueio não encontrado.")
            c.execute("UPDATE blocks SET inicio = ?, fim = ?, motivo = ? WHERE id = ?", (iso(ini), iso(fim), motivo, bid))
            log(c, "psi", _me(), f"Mudou o bloqueio para {logic.dia_hora(iso(ini))} até {ate}.")
        else:
            bid = c.execute("INSERT INTO blocks (inicio, fim, motivo) VALUES (?, ?, ?)", (iso(ini), iso(fim), motivo)).lastrowid
            log(c, "psi", _me(), f"Bloqueou {logic.dia_hora(iso(ini))} até {ate}.")
    sob = [{"id": a["id"], "inicio": a["inicio"], "nome": a["nome"]} for a in db.rows(
        "SELECT a.id, a.inicio, a.duracao, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
        "WHERE a.status IN ('agendada', 'confirmada') AND a.inicio >= ? AND a.inicio < ? ORDER BY a.inicio",
        iso(ini - timedelta(hours=4)), iso(fim))
        if datetime.fromisoformat(a["inicio"]) + timedelta(minutes=a["duracao"]) > ini]
    return {"id": bid, "sessoes": sob}


@app.delete("/api/blocks/{bid}")
def delete_block(bid: int):
    b = db.row("SELECT * FROM blocks WHERE id = ?", bid)
    if not b:
        raise HTTPException(404, "Bloqueio não encontrado.")
    with db.tx() as c:
        c.execute("DELETE FROM blocks WHERE id = ?", (bid,))
        log(c, "psi", _me(), f"Liberou {logic.dia_hora(b['inicio'])}.")
    return {"ok": True}


# ------------------------------------------------------------------ notes, tasks, scales, moods
@app.post("/api/patients/{pid}/notes")
def create_note(pid: int, body: dict = Body(...)):
    """An evolution: of a session (appointment_id) or a loose record (avulsa). `rascunho`: started, not finished yet;
    the session's evolution opens once the session has begun (or its time has come)."""
    p = _patient(pid)
    texto = (body.get("texto") or "").strip()
    rascunho = bool(body.get("rascunho"))
    if not texto and not rascunho:
        raise HTTPException(422, "Escreva a evolução antes de salvar.")
    aid = body.get("appointment_id")
    data = body.get("data") or db.now().date().isoformat()
    if aid:
        a = db.row("SELECT * FROM appointments WHERE id = ? AND patient_id = ?", aid, pid)
        if not a:
            raise HTTPException(404, "Sessão não encontrada.")
        if not (a["iniciada_em"] or a["status"] in ("andamento", "realizada", "faltou") or a["inicio"] <= db.now().isoformat(timespec="minutes")):
            raise HTTPException(409, "A evolução abre quando a sessão começa.")
        data = a["inicio"][:10]
    agora = iso(db.now())
    with db.tx() as c:
        # checked here, in the transaction: two clicks (or the room closing at the same time) make one evolution
        if aid and c.execute("SELECT 1 FROM notes WHERE appointment_id = ?", (aid,)).fetchone():
            raise HTTPException(409, "Esta sessão já tem evolução. Abra a que existe para continuar ou editar.")
        copiado = ""
        if aid and not texto:
            # what was noted in the room starts the draft; kept, so closing the room adds only what comes after it. A
            # "Notas pessoais" part stays in the room's draft: /encerrar keeps it apart, encrypted, never in the evolution
            bruto = (c.execute("SELECT rascunho FROM appointments WHERE id = ?", (aid,)).fetchone()[0] or "").strip()
            copiado = texto = sala.separar_pessoais(bruto, abordagens.config(p.get("abordagem"))["notas"])[0]
        if aid:
            c.execute("UPDATE appointments SET rascunho_copiado = ? WHERE id = ?", (copiado, aid))
        cur = c.execute("INSERT INTO notes (patient_id, appointment_id, data, texto, criada_em, rascunho, finalizada_em, avulsa) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (pid, aid, data, texto, agora, int(rascunho), None if rascunho else agora, int(bool(body.get("avulsa")) and not aid)))
        if not rascunho:
            log(c, "psi", _me(), f"Salvou evolução no prontuário de {p['nome']}.")
    return {"id": cur.lastrowid, "texto": texto, "criada_em": agora}


def _nota_aberta(nid: int, patient_id, appointment_id=None, criada_em=None) -> dict:
    """The evolution an editor opened, checked against what it says it opened (the patient, the session, when it was
    created): a tab left open on a draft thrown away elsewhere never writes into another record."""
    n = db.row("SELECT * FROM notes WHERE id = ?", nid)
    if not n:
        raise HTTPException(404, "Esta evolução não existe mais: foi descartada em outra aba ou aparelho. Recarregue a página.")
    try:
        outra = ((patient_id not in (None, "") and int(patient_id) != n["patient_id"])
                 or (appointment_id not in (None, "") and int(appointment_id) != n["appointment_id"])
                 or (bool(criada_em) and criada_em != n["criada_em"]))
    except (TypeError, ValueError):
        raise HTTPException(422, "Evolução inválida.")
    if outra:
        raise HTTPException(409, "Esta evolução não existe mais: foi descartada em outra aba ou aparelho. Recarregue a página.")
    return n


@app.patch("/api/notes/{nid}")
def update_note(nid: int, body: dict = Body(...)):
    """While a draft: saved as it is typed, then `finalizar`. Once finished, a change keeps the previous text in
    nota_versoes and marks the note as edited: nothing written in a record is lost. The editor sends the patient, the
    session and `criada_em` it opened (_nota_aberta)."""
    n = _nota_aberta(nid, body.get("patient_id"), body.get("appointment_id"), body.get("criada_em"))
    if body.get("rascunho") and not n["rascunho"]:  # a draft editor left open while another tab finished it
        raise HTTPException(409, "Esta evolução já foi finalizada em outra aba ou aparelho. Recarregue a página.")
    p = _patient(n["patient_id"])
    texto = (body["texto"] if "texto" in body else n["texto"] or "").strip()
    finalizar = bool(body.get("finalizar"))
    agora = iso(db.now())
    quando = f"{n['data'][8:10]}/{n['data'][5:7]}"
    with db.tx() as c:
        if n["rascunho"]:
            if finalizar and not texto and not manuscrito.tem_anexos(nid):  # a record made of its files alone is one
                raise HTTPException(422, "Escreva a evolução ou anexe o arquivo dela antes de finalizar.")
            c.execute("UPDATE notes SET texto = ?, rascunho = ?, finalizada_em = ? WHERE id = ?",
                      (texto, 0 if finalizar else 1, agora if finalizar else None, nid))
            if finalizar:
                log(c, "psi", _me(), f"Finalizou a evolução de {quando} de {p['nome']}.")
        else:
            if not texto and not manuscrito.tem_anexos(nid):
                raise HTTPException(422, "A evolução não pode ficar vazia.")
            if texto != n["texto"]:
                c.execute("INSERT INTO nota_versoes (note_id, texto, salva_em) VALUES (?, ?, ?)",
                          (nid, n["texto"], n["editada_em"] or n["finalizada_em"] or n["criada_em"]))
                c.execute("UPDATE notes SET texto = ?, editada_em = ? WHERE id = ?", (texto, agora, nid))
                log(c, "psi", _me(), f"Editou a evolução de {quando} de {p['nome']}. A versão anterior ficou no histórico.")
    return db.row("SELECT * FROM notes WHERE id = ?", nid)


@app.delete("/api/notes/{nid}")
def delete_draft(nid: int, patient_id: int | None = None, appointment_id: int | None = None, criada_em: str | None = None):
    """Only a draft can be thrown away; a finished evolution stays in the record."""
    n = _nota_aberta(nid, patient_id, appointment_id, criada_em)
    if not n["rascunho"]:
        raise HTTPException(409, "Uma evolução finalizada fica no prontuário. Dá para editar, e a versão anterior fica no histórico.")
    with db.tx() as c:
        c.execute("DELETE FROM notes WHERE id = ?", (nid,))
    return {"ok": True}


@app.get("/api/notes/{nid}/versoes")
def note_versions(nid: int):
    n = db.row("SELECT * FROM notes WHERE id = ?", nid)
    if not n:
        raise HTTPException(404, "Evolução não encontrada.")
    return db.rows("SELECT texto, salva_em FROM nota_versoes WHERE note_id = ? ORDER BY id DESC", nid)


@app.get("/api/patients/{pid}/prontuario/montar")
def assemble_record(pid: int):
    """The record as the CFP lists it (Resolução 001/2009): who, the demand and goals, the evolution of each
    session, referrals or closing, the documents. Only finished evolutions; the psychologist edits it before saving."""
    p = _patient(pid)
    def d(s):
        return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if s else ""
    linhas = ["1. Identificação", f"Nome: {p['nome']}"]
    if p.get("nascimento"):
        linhas.append(f"Nascimento: {d(p['nascimento'])}")
    if p.get("cpf"):
        linhas.append(f"CPF: {p['cpf'][:3]}.{p['cpf'][3:6]}.{p['cpf'][6:9]}-{p['cpf'][9:]}")
    contato = ", ".join(x for x in (p.get("telefone"), p.get("email")) if x)
    if contato:
        linhas.append(f"Contato: {contato}")
    if p.get("endereco"):
        linhas.append(f"Endereço: {p['endereco']}")
    if p.get("contato_emergencia"):
        linhas.append(f"Contato de emergência: {p['contato_emergencia']}")
    linhas.append(f"Início do acompanhamento: {d(p['desde'])}")
    cfg = abordagens.config(p.get("abordagem"))
    linhas.append(f"Abordagem: {cfg['nome']}")
    linhas += ["", "2. Demanda e objetivos", (p.get("demanda") or "").strip() or "Demanda a descrever."]
    form = db.loads(p.get("formulacao"), {}) if isinstance(p.get("formulacao"), str) else (p.get("formulacao") or {})
    for f in abordagens.formulacao_completa(p.get("abordagem"), form):  # also what was written under an earlier approach
        if f["valor"]:
            linhas.append(f"{f['rotulo']}{f' ({f['outra']})' if f['outra'] else ''}: {f['valor']}")
    linhas += ["", "3. Evolução"]
    notas = db.rows("SELECT * FROM notes WHERE patient_id = ? AND rascunho = 0 ORDER BY data, id", pid)
    if not notas:
        linhas.append("Nenhuma evolução registrada.")
    anexos = manuscrito.por_nota([n["id"] for n in notas])
    for n in notas:
        rot = f"{d(n['data'])}" + (" (registro fora de sessão)" if n["avulsa"] else "")
        arquivos = ", ".join(a["nome"] for a in anexos.get(n["id"], []))
        texto = n["texto"].strip() or (f"registro em arquivo anexo ({arquivos})." if arquivos else "")
        linhas.append(f"{rot}: {texto}" + (f" Arquivos anexos: {arquivos}." if arquivos and n["texto"].strip() else ""))
    linhas += ["", "4. Encaminhamentos e encerramento"]
    if p.get("status") == "alta":
        linhas.append(f"Alta em {d(p.get('alta_em') or '')}." if p.get("alta_em") else "Acompanhamento encerrado (alta).")
    else:
        linhas.append("Acompanhamento em curso.")
    docs = db.rows("SELECT titulo, criado_em, extra FROM documentos WHERE patient_id = ? AND tipo != 'prontuario' ORDER BY criado_em", pid)
    # an annulled one says so (the record keeps it, as the CFP asks, but never as if it were valid)
    linhas += ["", "5. Documentos emitidos"] + ([f"{x['titulo']}, {d(x['criado_em'])}"
                                                 + (f" (anulado em {d(db.loads(x['extra'], {}).get('anulado_em'))})" if db.loads(x["extra"], {}).get("anulado_em") else "")
                                                 for x in docs] or ["Nenhum."])
    return {"texto": "\n".join(linhas), "evolucoes": len(notas)}


@app.get("/api/tasks")
def list_tasks():
    return db.rows("SELECT t.*, p.nome FROM tasks t JOIN patients p ON p.id = t.patient_id ORDER BY t.feita_em IS NOT NULL, t.enviada_em DESC")


def _prazo(v) -> str | None:
    """A task's deadline: a day, today or later. Empty means none."""
    s = str(v or "").strip()
    if not s:
        return None
    try:
        d = date.fromisoformat(s[:10])
    except ValueError:
        raise HTTPException(422, "Escolha uma data válida para o prazo.") from None
    if d < db.now().date():
        raise HTTPException(422, "O prazo precisa ser hoje ou depois.")
    return d.isoformat()


@app.post("/api/tasks")
def create_task(body: dict = Body(...)):
    try:
        p = _patient(int(body.get("patient_id")))
    except (TypeError, ValueError):
        raise HTTPException(422, "Escolha o paciente.") from None
    equipe.exigir_clinico(p["id"])
    exclusao.recusar_arquivado(p)
    titulo = str(body.get("titulo") or "").strip()[:200]
    if not titulo:
        raise HTTPException(422, "Dê um nome para a tarefa.")
    prazo = _prazo(body.get("prazo"))
    with db.tx() as c:
        cur = c.execute("INSERT INTO tasks (patient_id, titulo, descricao, enviada_em, prazo) VALUES (?, ?, ?, ?, ?)",
                        (p["id"], titulo, str(body.get("descricao") or "").strip()[:4000], iso(db.now()), prazo))
        log(c, "psi", _me(), f"Enviou \"{titulo}\" para {p['nome']}.")
        logic.enviar(c, p["id"], "WhatsApp", logic.assunto("tarefa"),
                     logic.texto("tarefa", p["nome"], sem_acesso=not logic.tem_acesso(p["id"]), titulo=titulo), "tarefa")
    return {"id": cur.lastrowid}


def _tarefa(tid: int) -> dict:
    t = db.row("SELECT t.*, p.nome FROM tasks t JOIN patients p ON p.id = t.patient_id WHERE t.id = ?", tid)
    if not t:  # a patient with an old screen open: the psychologist cancelled it meanwhile
        raise HTTPException(404, "Esta tarefa não está mais na sua lista." if paciente() is not None else "Tarefa não encontrada.")
    return t


TAREFA_MAX = 4000  # the patient's comment on a task


@app.patch("/api/tasks/{tid}")
def patch_task(tid: int, body: dict = Body(...)):
    """The patient marks their own task done, with a comment. The psychologist can also mark it done (it is recorded as
    theirs, never as the patient's), undo that, or change the deadline. A questionnaire is done only by its answers
    (POST /api/patients/{pid}/scales). Each change is checked against the row as it is inside the transaction: the
    other side may have just changed it."""
    t = _tarefa(tid)
    pac = paciente() is not None
    if pac:
        own_patient(t["patient_id"])
        body = {k: v for k, v in body.items() if k in ("feita", "resposta")}
    elif body.get("apagar"):
        return cancelar_tarefa(tid)
    if "feita" in body and t["questionario"]:
        raise HTTPException(409, "Responda o questionário para concluir." if pac
                            else "Um questionário fica feito quando é respondido. Para tirar do app, cancele.")
    if pac and len(str(body.get("resposta") or "")) > TAREFA_MAX:  # refused, never cut
        raise HTTPException(422, f"O comentário passou de {questionarios.milhar(TAREFA_MAX)} caracteres.")
    nome = logic.primeiro_nome(t["nome"])
    agora = iso(db.now())
    with db.tx() as c:
        if "feita" in body:
            feita = bool(body["feita"])
            if pac and feita:
                resposta = str(body.get("resposta", t["resposta"]) or "")
                if c.execute("UPDATE tasks SET feita_em = ?, resposta = ?, feita_por = 'pac' WHERE id = ? AND feita_em IS NULL",
                             (agora, resposta, tid)).rowcount:
                    log(c, "pac", nome, f"Concluiu a tarefa \"{t['titulo']}\".")
                elif "resposta" in body:  # already done (perhaps marked by the psychologist): the comment still arrives
                    c.execute("UPDATE tasks SET resposta = ? WHERE id = ?", (resposta, tid))
            elif pac:
                # only what the patient did can be undone by them; the psychologist's mark stays theirs
                if not c.execute("UPDATE tasks SET feita_em = NULL, feita_por = '' WHERE id = ? AND feita_por IN ('pac', '')", (tid,)).rowcount:
                    raise HTTPException(409, f"{logic.psicologo()} marcou esta tarefa como feita. Ela fica como está.")
            elif feita:
                if c.execute("UPDATE tasks SET feita_em = ?, feita_por = 'psi' WHERE id = ? AND feita_em IS NULL", (agora, tid)).rowcount:
                    log(c, "psi", _me(), f"Marcou \"{t['titulo']}\" de {t['nome']} como feita.")
            elif c.execute("UPDATE tasks SET feita_em = NULL, feita_por = '' WHERE id = ? AND feita_em IS NOT NULL AND feita_por = 'psi'", (tid,)).rowcount:
                log(c, "psi", _me(), f"Voltou \"{t['titulo']}\" de {t['nome']} para pendente.")
            elif c.execute("SELECT 1 FROM tasks WHERE id = ? AND feita_em IS NOT NULL", (tid,)).fetchone():
                # what the patient did stays theirs: only a mark the psychologist made can be undone
                raise HTTPException(409, f"{nome} fez esta tarefa. Ela fica como está.")
        if "prazo" in body and not pac:
            c.execute("UPDATE tasks SET prazo = ? WHERE id = ?", (_prazo(body["prazo"]), tid))
    return {"ok": True}


@app.delete("/api/tasks/{tid}")
def cancelar_tarefa(tid: int):
    """Cancel what was sent and is not done yet: it leaves the patient's app at once. A done one stays as history,
    even one the patient finished a moment ago (the delete itself checks it)."""
    t = _tarefa(tid)
    with db.tx() as c:
        if not c.execute("DELETE FROM tasks WHERE id = ? AND feita_em IS NULL", (tid,)).rowcount:
            if c.execute("SELECT 1 FROM tasks WHERE id = ?", (tid,)).fetchone():
                raise HTTPException(409, "Esta tarefa já foi feita e fica no histórico.")
            return {"ok": True}  # cancelled meanwhile, by another click
        log(c, "psi", _me(), f"Cancelou \"{t['titulo']}\", que estava com {t['nome']}.")
    return {"ok": True}


@app.get("/api/scales")
def scales_catalog():
    return questionarios.catalogo()


@app.post("/api/patients/{pid}/scales")
def answer_scale(pid: int, body: dict = Body(...)):
    own_patient(pid)
    p = _patient(pid)
    tipo = str(body.get("tipo") or p["escala"])
    d = questionarios.definicao(tipo)
    if not d:
        raise HTTPException(422, "Questionário desconhecido.")
    if paciente() is not None and not questionarios.disponivel(p, tipo):
        raise HTTPException(409, "Este questionário não está disponível para você agora.")
    resp = questionarios.validar(d, body.get("respostas"))
    pontos, subs = questionarios.pontuar(d, resp)
    with db.tx() as c:
        c.execute("INSERT INTO scales (patient_id, tipo, pontos, respostas, data) VALUES (?, ?, ?, ?, ?)",
                  (pid, tipo, pontos, json.dumps(resp, ensure_ascii=False), db.now().date().isoformat()))
        c.execute("UPDATE tasks SET feita_em = ?, feita_por = 'pac' WHERE patient_id = ? AND feita_em IS NULL AND questionario = ?",
                  (iso(db.now()), pid, tipo))
        log(c, "pac", logic.primeiro_nome(p["nome"]), f"Respondeu o {d['nome']}" + (f": {pontos} pontos." if d["max"] else "."))
        if tipo in logic.ESCALAS:
            logic.depois_da_escala(c, pid, p["nome"], tipo, pontos, resp)
    item9 = tipo == "PHQ-9" and resp[8] > 0
    if paciente() is not None:  # the patient's thanks screen, without the psychologist's reading (band, subscales)
        return {"pontos": pontos, "item9": item9}
    return {"pontos": pontos, "faixa": questionarios.faixa(tipo, pontos, d), "subescalas": subs, "item9": item9}


HUMOR_MAX = 1000  # the comment that comes with a mood


@app.post("/api/patients/{pid}/moods")
def add_mood(pid: int, body: dict = Body(...)):
    own_patient(pid)
    p = _patient(pid)
    try:
        v = int(body.get("valor", -1))
    except (TypeError, ValueError):
        v = -1
    if not 0 <= v <= 10:
        raise HTTPException(422, "Escolha um valor de 0 a 10.")
    texto = str(body.get("texto") or "").strip()
    if len(texto) > HUMOR_MAX:
        raise HTTPException(422, f"O comentário passou de {questionarios.milhar(HUMOR_MAX)} caracteres. Encurte um pouco ou escreva o resto em Registros.")
    with db.tx() as c:
        c.execute("INSERT INTO moods (patient_id, valor, texto, criado_em) VALUES (?, ?, ?, ?)", (pid, v, texto, iso(db.now())))
        c.execute("UPDATE tasks SET feita_em = ?, feita_por = 'pac' WHERE patient_id = ? AND feita_em IS NULL AND questionario = '' "
                  "AND titulo = 'Diário de humor' AND enviada_em < ?",
                  (iso(db.now()), pid, iso(db.now() - timedelta(days=6))))
        log(c, "pac", logic.primeiro_nome(p["nome"]), f"Registrou humor {v} de 10.")
        logic.depois_do_humor(c, pid, p["nome"], v)
    return {"ok": True}


@app.post("/api/patients/{pid}/registros")
def add_registro(pid: int, body: dict = Body(...)):
    """A form the patient fills in on the phone: thought record, dream diary, ABC..."""
    own_patient(pid)
    p = _patient(pid)
    tipo = str(body.get("tipo") or "")
    bruto = body.get("campos") or {}
    if not isinstance(bruto, dict):
        raise HTTPException(422, "O registro veio num formato inesperado.")
    # a text over the limit is refused, never cut: what the patient wrote is not lost behind a "saved"
    for chave, rotulo, tipo_campo in abordagens.REGISTROS.get(tipo, {}).get("campos", []):
        maximo = abordagens.campo_max(tipo_campo)  # what abordagens.registro_valido keeps
        if len(str(bruto.get(chave) or "").strip()) > maximo:
            raise HTTPException(422, f"\"{rotulo}\" passou de {questionarios.milhar(maximo)} caracteres. Divida o texto em dois registros.")
    try:
        campos = abordagens.registro_valido(p["abordagem"], tipo, bruto)
    except ValueError:
        raise HTTPException(422, "Preencha pelo menos um campo do registro.") from None
    privado = bool(body.get("privado"))
    with db.tx() as c:
        cur = c.execute("INSERT INTO registros (patient_id, tipo, campos, criado_em, privado) VALUES (?, ?, ?, ?, ?)",
                        (pid, tipo, json.dumps(campos), iso(db.now()), int(privado)))
        if not privado:
            _registro_enviado(c, p, tipo)
    return {"id": cur.lastrowid}


def _registro_enviado(c, p: dict, tipo: str) -> None:
    """A record reaches the psychologist: the task that asked for it is done, and the activity says so.
    One kept "só para mim" leaves no trace on the psychologist's side until the patient sends it."""
    nome = abordagens.REGISTROS[tipo]["nome"]
    ligadas = [t for t, _, r in abordagens.ABORDAGENS[p["abordagem"]]["tarefas"] if r == tipo]
    if ligadas:
        c.execute(f"UPDATE tasks SET feita_em = ?, feita_por = 'pac' WHERE patient_id = ? AND feita_em IS NULL AND questionario = '' "
                  f"AND titulo IN ({', '.join('?' * len(ligadas))})",
                  (iso(db.now()), p["id"], *ligadas))
    log(c, "pac", logic.primeiro_nome(p["nome"]), f"Enviou um registro: {nome[0].lower() + nome[1:]}.")


def _meu_registro(rid: int) -> dict:
    """Only the patient touches their own records; the psychologist never changes what the patient wrote."""
    r = db.row("SELECT * FROM registros WHERE id = ?", rid)
    if not r or paciente() is None or paciente() != r["patient_id"]:
        raise HTTPException(404, "Registro não encontrado.")
    return r


@app.patch("/api/registros/{rid}")
def enviar_registro(rid: int, body: dict = Body(...)):
    """A record kept "só para mim" sent to the psychologist later (once sent, it stays sent)."""
    r = _meu_registro(rid)
    if body.get("privado") is not False:
        raise HTTPException(422, "Um registro enviado continua enviado.")
    if r["privado"]:
        with db.tx() as c:
            c.execute("UPDATE registros SET privado = 0 WHERE id = ?", (rid,))
            _registro_enviado(c, _patient(r["patient_id"]), r["tipo"])
    return {"ok": True}


@app.delete("/api/registros/{rid}")
def apagar_registro(rid: int):
    """The patient may erase what they kept for themselves; what was sent is part of the care and stays."""
    r = _meu_registro(rid)
    if not r["privado"]:
        raise HTTPException(409, "Um registro enviado não pode ser apagado.")
    with db.tx() as c:
        c.execute("DELETE FROM registros WHERE id = ?", (rid,))
    return {"ok": True}


@app.post("/api/patients/{pid}/registros/lidos")
def read_registros(pid: int):
    _patient(pid)
    with db.tx() as c:
        c.execute("UPDATE registros SET lido_em = ? WHERE patient_id = ? AND lido_em IS NULL AND privado = 0", (iso(db.now()), pid))
    return {"ok": True}


# ------------------------------------------------------------------ money
@app.get("/api/charges")
def list_charges(limit: int = 500):
    return logic.com_recibo_enviado([_charge(c) for c in db.rows(
        "SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id ORDER BY ch.vencimento DESC, ch.id DESC LIMIT ?", min(limit, 2000))])


@app.get("/api/finance")
def finance():
    agora = db.now()
    hoje = agora.date().isoformat()
    semana = (agora.date() + timedelta(days=7)).isoformat()
    chaves = []
    y, m = agora.year, agora.month
    for i in range(5, -1, -1):
        mm, yy = m - i, y
        while mm <= 0:
            mm += 12
            yy -= 1
        chaves.append(f"{yy}-{mm:02d}")
    # the Financeiro's rules (app/financeiro.py), month by month: what a plan refused never came, and a plan's session
    # it will not pay is neither expected nor owed
    meses = [{"mes": k, "recebido": financeiro.recebido(f"{k}-01", f"{k}-31"), "previsto": financeiro.previsto(f"{k}-01", f"{k}-31")} for k in chaves]
    ontem, amanha = (agora.date() - timedelta(days=1)).isoformat(), (agora.date() + timedelta(days=1)).isoformat()
    t = {"a_receber": financeiro.em_aberto(hoje), "atrasado": financeiro.em_aberto(ontem), "agendado": financeiro.em_aberto(semana, amanha)}
    st = {r["status"]: r["n"] for r in db.rows(
        "SELECT status, COUNT(*) n FROM appointments WHERE inicio >= ? AND inicio <= ? GROUP BY status", hoje[:7] + "-01", iso(agora))}
    # every open charge (oldest first), then the most recent paid or cancelled ones
    abertas = db.rows("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id "
                      "WHERE ch.pago_em IS NULL AND ch.cancelada_em IS NULL AND ch.vencimento <= ? ORDER BY ch.vencimento, ch.id LIMIT 400", semana)
    outras = db.rows("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id "
                     "WHERE (ch.pago_em IS NOT NULL OR ch.cancelada_em IS NOT NULL) AND ch.vencimento <= ? ORDER BY ch.vencimento DESC, ch.id DESC LIMIT 300", semana)
    return {
        "meses": meses,
        "recebido_mes": meses[-1]["recebido"],
        "previsto_mes": meses[-1]["previsto"],
        **t,
        "faltas_mes": st.get("faltou", 0),
        "sessoes_mes": st.get("realizada", 0),
        "cobrancas": logic.com_recibo_enviado([_charge(c) for c in abertas + outras]),
        "chave_pix": _profile()["chave_pix"],
    }


@app.post("/api/charges/{cid}/{acao}")
def charge_action(cid: int, acao: str, body: dict = Body(default={})):
    """pagar (with forma, pago_em and, for a plan's session, glosa), cobrar (sem_pix: without a Pix key, a reminder that
    asks how the patient prefers to pay), recibo, cancelar (not a paid one), reabrir (a cancelled one), desfazer (a payment
    registered by mistake), particular (a plan's session the plan won't pay, charged to the patient) and nao-encontrei
    (the payment the patient informed is not in the bank). The patient's "pagar" only informs it (financeiro.informar):
    {ok, informado}; with desfazer, the patient takes it back."""
    ch = db.row("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.id = ?", cid)
    if not ch:
        raise HTTPException(404, "Cobrança não encontrada.")
    if paciente() is not None:
        own_patient(ch["patient_id"])
        if ch["convenio_id"] is not None:
            raise HTTPException(403, "Essa sessão é paga pelo convênio.")
        body = {"por": "pac", "desfazer": bool(body.get("desfazer"))}
    # the message of "cobrar" carries the charge's own Pix when Asaas is on (asaas.py): asked before the write, never inside it
    # (sent by hand from Pendências, the text the psychologist's WhatsApp opened with: the charge's Pix is in the portal)
    pix = (logic.pix_da_cobranca(ch["valor"], ch["patient_id"]) if body.get("manual") and asaas.ligado() else asaas.pix_texto(ch)) if acao == "cobrar" else None
    # and who sends it: Navid's WhatsApp by itself (whatsapp.py), or the psychologist, whose WhatsApp the screen opens
    pac = db.row("SELECT * FROM patients WHERE id = ?", ch["patient_id"]) if acao == "cobrar" else None
    zap_auto = bool(pac) and whatsapp.ligado() and whatsapp.autorizado(pac) and bool(whatsapp.telefone(pac["telefone"]))
    with db.tx() as c:
        if acao == "pagar":
            if ch["pago_em"]:
                return logic.com_recibo_enviado([_charge(ch)])[0]
            if ch["cancelada_em"]:
                raise HTTPException(409, "Essa cobrança foi cancelada.")
            if body.get("por") == "pac" and paciente() is not None:  # nothing is paid until the psychologist confirms it
                informado = financeiro.informar(c, ch, bool(body.get("desfazer")))
                return {"ok": True, "informado": bool(informado), "informado_em": informado}
            financeiro.receber(c, ch, body, "psi", _me())
        elif acao == "nao-encontrei":
            financeiro.nao_encontrei(c, ch)
        elif acao == "desfazer":
            if not ch["pago_em"]:
                raise HTTPException(409, "Essa cobrança não está paga.")
            financeiro.desfazer(c, ch)
        elif acao == "particular":
            financeiro.para_o_paciente(c, ch)
        elif acao == "cobrar":
            if ch["convenio_id"] is not None:
                raise HTTPException(409, "Essa sessão é paga pelo convênio: o pagamento vem pelo faturamento, não por Pix.")
            if ch["pago_em"] or ch["cancelada_em"]:
                raise HTTPException(409, "Essa cobrança não está em aberto.")
            if ch["informado_em"]:
                raise HTTPException(409, f"{logic.primeiro_nome(ch['nome'])} avisou que já pagou. Confira no extrato e confirme o recebimento, "
                                         "ou toque em Não encontrei.")
            chave = c.execute("SELECT chave_pix FROM profile WHERE id = 1").fetchone()[0] or ""
            if not pix and not chave and not body.get("sem_pix"):  # a "Pix" with nowhere to pay: the screen offers the key or a plain reminder
                raise HTTPException(409, "Falta a sua chave Pix. Cadastre em Configurações, Pagamentos, ou envie só o lembrete do pagamento.")
            c.execute("UPDATE charges SET cobrado_em = ? WHERE id = ?", (iso(db.now()), cid))
            texto_cobranca = logic.texto("cobranca", ch["nome"], descricao=financeiro.descricao_msg(ch["descricao"]),
                                         pix=pix or (logic.pix_texto(ch["valor"]) if chave else financeiro.SEM_PIX),
                                         valor=logic.reais(ch["valor"]), vencimento=logic.fmt_dia(ch["vencimento"]))
            logic.enviar(c, ch["patient_id"], "WhatsApp", logic.assunto("cobranca"), texto_cobranca, "cobranca",
                         dados={"modelo": "navid_pagamento", "charge_id": cid})
            if body.get("manual") and not zap_auto:  # going out now from the psychologist's WhatsApp, with the older ones it covers
                c.execute("UPDATE outbox SET enviada_em = COALESCE(enviada_em, ?) WHERE patient_id = ? AND origem = 'cobranca'",
                          (iso(db.now()), ch["patient_id"]))
            como = "com o Pix" if pix or chave else "sem chave Pix"
            log(c, "psi", _me(), f"Cobrou {ch['nome']} ({logic.reais(ch['valor'])}) pelo WhatsApp do Navid, {como}." if zap_auto else
                f"Cobrou {ch['nome']} ({logic.reais(ch['valor'])}) pelo seu WhatsApp, {como}." if body.get("manual") else
                f"Preparou a cobrança de {ch['nome']} ({logic.reais(ch['valor'])}), {como}, para enviar em Automações, Mensagens.")
        elif acao == "recibo":
            if not ch["pago_em"]:  # "Recebi de... a quantia de..." only for what came in
                raise HTTPException(409, "Registre o pagamento antes de preparar o comprovante.")
            logic.emitir_recibo(c, ch, "psi")
        elif acao == "cancelar":
            if ch["pago_em"]:
                raise HTTPException(409, "Essa cobrança já foi paga. Desfaça o recebimento antes de cancelar.")
            c.execute("UPDATE charges SET cancelada_em = COALESCE(cancelada_em, ?) WHERE id = ?", (iso(db.now()), cid))
            financeiro.fechar_aviso(c, cid)
            log(c, "psi", _me(), f"Cancelou a cobrança de {ch['nome']} ({ch['descricao']}).")
        elif acao == "reabrir":
            if not ch["cancelada_em"]:
                raise HTTPException(409, "Essa cobrança não está cancelada.")
            c.execute("UPDATE charges SET cancelada_em = NULL WHERE id = ?", (cid,))
            log(c, "psi", _me(), f"Reabriu a cobrança de {ch['nome']} ({ch['descricao']}).")
        else:
            raise HTTPException(404, "Ação desconhecida.")
    asaas.depois_da_acao(cid, acao)  # paid by hand or cancelled: the pending Pix automático goes (best effort)
    out = logic.com_recibo_enviado([_charge(db.row("SELECT ch.*, p.nome FROM charges ch JOIN patients p ON p.id = ch.patient_id WHERE ch.id = ?", cid))])[0]
    if acao == "cobrar":
        out["cobranca"] = {"automatico": zap_auto, "texto": texto_cobranca, "telefone": pac["telefone"] or ""}
    return out


# ------------------------------------------------------------------ alerts, automations, log
@app.get("/api/alerts")
def list_alerts(resolvidos: int = 0, patient_id: int | None = None):
    """The open alerts; `resolvidos`: those resolved in the last N days instead (up to 90), of one patient with `patient_id`."""
    if resolvidos > 0:
        desde = iso(db.now() - timedelta(days=min(resolvidos, 90)))
        lista = db.rows("SELECT * FROM alerts WHERE resolvido_em >= ? AND (? IS NULL OR patient_id = ?) ORDER BY resolvido_em DESC",
                        desde, patient_id, patient_id)
    else:
        lista = db.rows("SELECT * FROM alerts WHERE resolvido_em IS NULL AND (? IS NULL OR patient_id = ?) ORDER BY criado_em DESC",
                        patient_id, patient_id)
    return equipe.filtrar_alertas(lista)


@app.post("/api/alerts/{aid}/resolver")
def resolve_alert(aid: int, body: dict | None = Body(default=None)):
    """Marks an alert resolved; {desfazer: true} opens it again (the "Desfazer" of the notice)."""
    a = db.row("SELECT * FROM alerts WHERE id = ?", aid)
    if not a:
        raise HTTPException(404, "Alerta não encontrado.")
    desfazer = bool((body or {}).get("desfazer"))
    with db.tx() as c:
        if desfazer:
            if a["resolvido_em"]:
                c.execute("UPDATE alerts SET resolvido_em = NULL WHERE id = ?", (aid,))
                log(c, "psi", _me(), f"Reabriu o aviso: {a['titulo']}.")
        else:
            c.execute("UPDATE alerts SET resolvido_em = COALESCE(resolvido_em, ?) WHERE id = ?", (iso(db.now()), aid))
            log(c, "psi", _me(), f"Marcou como resolvido: {a['titulo']}.")
    return {"ok": True}


# sent: by the psychologist (marked), by the server's e-mail, or by Navid's WhatsApp
_ENVIADA = "(o.enviada_em IS NOT NULL OR o.wa_status IN ('enviado', 'entregue', 'lido'))"


@app.get("/api/automations")
def list_automations():
    """Each rule, how its message leaves on this server, what it prepared in 30 days (and how much of it went out), and
    its messages as Marina would get them."""
    lig = {r["chave"]: bool(r["ligada"]) for r in db.rows("SELECT * FROM automations")}
    contagem = {r["origem"]: (r["n"], r["enviadas"]) for r in db.rows(
        f"SELECT o.origem, COUNT(*) n, SUM({_ENVIADA}) enviadas FROM outbox o WHERE o.quando >= ? GROUP BY o.origem", iso(db.now() - timedelta(days=30)))}
    return [{"chave": k, "titulo": t, "descricao": d, "ligada": lig.get(k, True), "envios_30d": contagem.get(k, (0, 0))[0],
             "enviadas_30d": contagem.get(k, (0, 0))[1] or 0,
             "mensagens": [{"chave": m, "assunto": logic.assunto(m), "previa": logic.previa_msg(m)} for m in logic.MENSAGENS_DA_REGRA.get(k, [])]}
            for k, t, d in logic.automacoes()]


@app.patch("/api/automations/{chave}")
def toggle_automation(chave: str, body: dict = Body(...)):
    nomes = {k: t for k, t, _ in logic.AUTOMACOES}
    if chave not in nomes:
        raise HTTPException(404, "Automação desconhecida.")
    with db.tx() as c:
        c.execute("INSERT INTO automations (chave, ligada) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET ligada = excluded.ligada",
                  (chave, int(bool(body.get("ligada")))))
        log(c, "psi", _me(), f"{'Ligou' if body.get('ligada') else 'Desligou'} a automação \"{nomes[chave]}\".")
    return list_automations()


@app.get("/api/outbox")
def outbox(limit: int = 200, estado: str = "todas", canal: str = "", busca: str = "", antes: str = ""):
    """The messages the consultório prepared, newest first, with where each can go (the patient's phone and e-mail).
    estado: pendentes (still to send), enviadas or todas; antes: "quando|id" of the last one shown (Carregar mais)."""
    onde, args = ["1"], []
    vale, vale_args = logic.mensagem_vale(db.now())
    if estado == "pendentes":  # what Navid's WhatsApp is sending, or dropped (the session passed), is not asked again
        onde.append(f"NOT {_ENVIADA} AND o.wa_status NOT IN ('enviando', 'vencido') AND {vale}")
        args += vale_args
    elif estado == "enviadas":
        onde.append(_ENVIADA)
    if canal in ("WhatsApp", "E-mail"):
        onde.append("o.canal = ?")
        args.append(canal)
    if busca.strip():
        alvo = _sem_acento(busca.strip())
        pids = [p["id"] for p in db.rows("SELECT id, nome FROM patients") if alvo in _sem_acento(p["nome"])]
        paras = [r["para"] for r in db.rows("SELECT DISTINCT para FROM outbox WHERE para != ''") if alvo in _sem_acento(r["para"])]
        onde.append(f"(o.patient_id IN ({', '.join('?' * len(pids)) or 'NULL'}) OR o.para IN ({', '.join('?' * len(paras)) or 'NULL'}))")
        args += pids + paras
    quando, _, oid = antes.rpartition("|")
    if quando and oid.isdigit():
        onde.append("(o.quando < ? OR (o.quando = ? AND o.id < ?))")
        args += [quando, quando, int(oid)]
    out = db.rows(f"SELECT o.*, COALESCE(p.nome, NULLIF(o.para, '')) AS nome, COALESCE(p.email, '') AS email, COALESCE(p.telefone, '') AS telefone, "
                  f"{vale} AS vale FROM outbox o LEFT JOIN patients p ON p.id = o.patient_id WHERE {' AND '.join(onde)} "
                  "ORDER BY o.quando DESC, o.id DESC LIMIT ?", *vale_args, *args, max(1, min(limit, 1000)))
    # a member sees only what their switches let them see elsewhere: no charges without the money's, no task titles or
    # questionnaires without clinical access to that patient
    out = [m for m in out if equipe.ve_mensagem(m["origem"], m["patient_id"])]
    for m in out:
        # not sent and no longer holding (the session called off or past, the charge paid, the payment undone): dispensed,
        # as whatsapp.py marks what it drops, never offered to send
        if not m.pop("vale") and not m["enviada_em"] and m["wa_status"] in ("", "falhou", "sem_autorizacao"):
            m["wa_status"] = "vencido"
        d = db.loads(m.get("dados"), {})
        m["telefone"] = m["telefone"] or str(d.get("telefone") or "")  # someone on the waiting list is not a patient yet
        m["email_status"] = d.get("email", "")  # logic.emails_da_fila: enviado, falhou, sem_email
    return out


@app.get("/api/activity")
def activity(limit: int = 200):
    return db.rows("SELECT * FROM activity ORDER BY quando DESC, id DESC LIMIT ?", min(limit, 1000))


# ------------------------------------------------------------------ waiting list
CAMPOS_ESPERA = ("email", "nascimento", "demanda", "contato_emergencia", "frequencia", "valor", "escala", "abordagem", "convenio_id", "carteirinha",
                 "responsavel_nome", "responsavel_cpf", *CADASTRO)


@app.get("/api/waitlist")
def waitlist():
    out = []
    for w in db.rows("SELECT * FROM waitlist ORDER BY criado_em, id"):
        d = db.loads(w.get("dados"), {})
        if "disponibilidade" in d:
            d["disponibilidade"] = db.loads(d["disponibilidade"], {})
        out.append({**w, "dados": d})
    return out


def _ficha(w: dict) -> dict:
    """The patient a waiting-list entry becomes: what was filled in when they joined the list. A request from the site
    brings the frequency asked for and, when the preference names days or times, the availability read from it."""
    d = db.loads(w.get("dados"), {})
    ficha = {**{k: d[k] for k in CAMPOS_ESPERA if d.get(k) not in (None, "")}, "nome": w["nome"], "telefone": w["telefone"],
             "demanda": d.get("demanda") or (w.get("mensagem") or "").strip() or "A definir na triagem"}
    try:
        ficha["telefone"] = celular(w["telefone"])  # the number as the WhatsApp button needs it, when it reads as a mobile
    except HTTPException:
        pass
    if "frequencia" not in ficha and w.get("frequencia") in FREQUENCIAS:
        ficha["frequencia"] = w["frequencia"]
    if "disponibilidade" not in ficha and (w.get("preferencia") or "").strip():
        lida = agenda.disponibilidade(w["preferencia"])
        if lida:
            ficha["disponibilidade"] = agenda.disp_json(lida)
    # a plan deleted while the person waited: found by its name, if one has it now, instead of blocking the sign-up
    cid = str(ficha.get("convenio_id") or "")
    if cid and not (cid.isdigit() and db.value("SELECT 1 FROM convenios WHERE id = ?", int(cid))):
        ficha.pop("convenio_id")
    return ficha


@app.post("/api/waitlist")
def add_waitlist(body: dict = Body(...)):
    nome = (body.get("nome") or "").strip()
    if not nome:
        raise HTTPException(422, "Escreva o nome.")
    telefone = celular(body.get("telefone"))
    dados = body.get("dados") if isinstance(body.get("dados"), dict) else {}
    if "disponibilidade" in dados:
        dados["disponibilidade"] = json.dumps(disponibilidade(dados["disponibilidade"]))
    dados = {k: str(dados[k])[:2000] for k in CAMPOS_ESPERA if dados.get(k) not in (None, "", "{}")}
    _conferir_espera(dados)
    with db.tx() as c:
        c.execute("INSERT INTO waitlist (nome, telefone, preferencia, criado_em, dados) VALUES (?, ?, ?, ?, ?)",
                  (nome, telefone, body.get("preferencia", ""), iso(db.now()), json.dumps(dados)))
        log(c, "psi", _me(), f"Pôs {nome} na lista de espera.")
    return waitlist()


def _conferir_espera(dados: dict) -> None:
    if "convenio_id" in dados and not (dados["convenio_id"].isdigit() and db.value("SELECT 1 FROM convenios WHERE id = ?", int(dados["convenio_id"]))):
        raise HTTPException(422, "Esse convênio não está cadastrado.")
    for k, quem in (("cpf", "Esse CPF"), ("responsavel_cpf", "O CPF do responsável")):
        if dados.get(k) and not jornada.cpf_valido(re.sub(r"\D", "", dados[k])):
            raise HTTPException(422, f"{quem} não confere. Confira os números.")


@app.patch("/api/waitlist/{wid}")
def edit_waitlist(wid: int, body: dict = Body(...)):
    """Correcting what someone left on the list (a number typed wrong, the CPF, the demand). What is not sent stays;
    a field sent empty is cleared."""
    w = db.row("SELECT * FROM waitlist WHERE id = ?", wid)
    if not w:
        raise HTTPException(404, "Essa pessoa não está mais na lista.")
    nome = str(body.get("nome", w["nome"]) or "").strip()[:120]
    if not nome:
        raise HTTPException(422, "Escreva o nome.")
    telefone = celular(body["telefone"]) if "telefone" in body else w["telefone"]
    dados = db.loads(w.get("dados"), {})
    novos = body.get("dados") if isinstance(body.get("dados"), dict) else {}
    if "disponibilidade" in novos:
        novos["disponibilidade"] = json.dumps(disponibilidade(novos["disponibilidade"]))
    for k in CAMPOS_ESPERA:
        if k in novos:
            if novos[k] in (None, "", "{}"):
                dados.pop(k, None)
            else:
                dados[k] = str(novos[k])[:2000]
    _conferir_espera(dados)
    preferencia = str(body.get("preferencia", w["preferencia"]) or "")[:500]
    with db.tx() as c:
        c.execute("UPDATE waitlist SET nome = ?, telefone = ?, preferencia = ?, dados = ? WHERE id = ?", (nome, telefone, preferencia, json.dumps(dados), wid))
        log(c, "psi", _me(), f"Corrigiu os dados de {nome} na lista de espera.")
    return waitlist()


@app.post("/api/waitlist/{wid}/contatado")
def waitlist_contacted(wid: int):
    with db.tx() as c:
        c.execute("UPDATE waitlist SET contatado_em = COALESCE(contatado_em, ?) WHERE id = ?", (iso(db.now()), wid))
    return waitlist()


@app.delete("/api/waitlist/{wid}")
def remove_waitlist(wid: int):
    with db.tx() as c:
        c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
        logic.retirar_ofertas(c, wid)
    return waitlist()


def _de_paciente(w: dict) -> int | None:
    """A request from someone already in care ("Já sou paciente" on the page): the record it points to, or 0 when the
    number matched no single record. None: someone new."""
    pid = w.get("patient_id")
    if pid and db.value("SELECT 1 FROM patients WHERE id = ?", pid):
        return int(pid)
    return 0 if w.get("tipo") == "recorrente" else None


@app.post("/api/waitlist/{wid}/agendar")
def book_waitlist(wid: int, body: dict = Body(...)):
    w = db.row("SELECT * FROM waitlist WHERE id = ?", wid)
    if not w:
        raise HTTPException(404, "Essa pessoa não está mais na lista.")
    body = {**body, "inicio": body.get("inicio") or w.get("horario")}  # the slot they asked for on the page
    if not body["inicio"]:
        raise HTTPException(422, "Escolha o dia e a hora da sessão.")
    ja = _de_paciente(w)
    if ja == 0 and body.get("novo"):  # "Já sou paciente" with a number on no record, and the psychologist says it is someone new
        ja = None
    if ja is not None:
        # never a second record (and a second series) for someone already in care: their own record, by the request's path
        if not ja:
            raise HTTPException(409, f"{w['nome']} disse que já é paciente. Confirme em Agenda, Pedidos de horário, e escolha quem é.")
        return agenda.confirmar_pedido(wid, {"inicio": body["inicio"], "forcar": bool(body.get("forcar")), "repetir": body.get("repetir")})
    try:
        inicio = datetime.fromisoformat(str(body["inicio"]))
    except ValueError:
        raise HTTPException(422, "Confira o dia e a hora da sessão.") from None
    # a request for a fixed time books the series; a first conversation, one session
    repetir = int(body.get("repetir") or (12 if w.get("frequencia") in FREQUENCIAS else 1))
    forcar = bool(body.get("forcar"))
    # the slot first: a taken slot must not leave a new patient behind (and one more on every retry); its own hold doesn't count
    with db.tx() as c:
        conflito = _conflito(c, inicio, int(_profile()["duracao"]), ignorar_pedido=wid, forcar=forcar)
    if conflito:
        raise HTTPException(409, conflito)
    novo = _novo_paciente(_ficha(w), conferir=False)
    try:
        r = create_appointment({"patient_id": novo["id"], "inicio": body["inicio"], "waitlist_id": wid, "repetir": repetir, "forcar": forcar,
                                "pular_feriados": agenda.preferencias()["feriados"]})
    except Exception:
        with db.tx() as c:  # the slot was taken meanwhile: the patient just created goes away with its welcome message
            c.execute("DELETE FROM outbox WHERE patient_id = ?", (novo["id"],))
            c.execute("DELETE FROM patients WHERE id = ?", (novo["id"],))
        raise
    with db.tx() as c:
        c.execute("UPDATE alerts SET resolvido_em = ? WHERE resolvido_em IS NULL AND (titulo = ? OR titulo LIKE ?)",
                  (iso(db.now()), f"Horário oferecido para {w['nome']}", f"{w['nome']} quer marcar%"))
    return {"patient_id": novo["id"], "ids": r["ids"], "puladas": r["puladas"], "novo": True}


@app.post("/api/waitlist/{wid}/cadastrar")
def start_waitlist(wid: int):
    """A slot opened without a fixed time yet: the person leaves the list and becomes a patient in care."""
    w = db.row("SELECT * FROM waitlist WHERE id = ?", wid)
    if not w:
        raise HTTPException(404, "Essa pessoa não está mais na lista.")
    if _de_paciente(w) is not None:
        raise HTTPException(409, f"{w['nome']} disse que já é paciente: responda em Agenda, Pedidos de horário.")
    novo = _novo_paciente(_ficha(w), conferir=False)
    with db.tx() as c:
        c.execute("DELETE FROM waitlist WHERE id = ?", (wid,))
        logic.retirar_ofertas(c, wid)
    return {"patient_id": novo["id"]}


# ------------------------------------------------------------------ data
@app.post("/api/reset")
def reset(body: dict = Body(...)):
    """Erase every patient, session, note and payment; the psychologist's own settings stay. Only with APAGAR typed and
    the password (and the authenticator's code, when it is on): a session left open somewhere can't wipe the records."""
    u = auth.eu()
    if str(body.get("confirmar") or "").strip().upper() != "APAGAR":
        raise HTTPException(422, "Para apagar, digite APAGAR no campo de confirmação.")
    autenticador._senha(u, body.get("senha"))
    if autenticador.ativo(u["id"]):
        autenticador._codigo_atual(u, body.get("codigo"))
    n = db.value("SELECT COUNT(*) FROM patients") or 0
    seed.apagar_dados()
    logic.esquecer_ultima()
    texto = f"Apagou todos os dados clínicos da clínica: {n} {'paciente' if n == 1 else 'pacientes'}, com as sessões, os prontuários e os pagamentos."
    with db.tx() as c:
        log(c, "psi", _me(), texto)  # also in the team's history (db.log), which the reset keeps
    return _profile()


@app.get("/api/health")
def health():
    # retransmissao: the video's TURN relay is set up (sala.py); without it, calls across strict networks don't connect
    return {"ok": True, "agora": iso(db.now()), "retransmissao": sala.retransmissao_configurada()}


# ------------------------------------------------------------------ the screens
# what is worth compressing (text, scripts, styles, JSON, SVG); fonts and pictures come compressed already
_COMPRIMIR = re.compile(r"text/|application/(javascript|json|manifest\+json)|image/svg\+xml")
_gzip: dict[str, tuple[int, int, bytes]] = {}  # each built file gzipped once: it changes only with a new build
# a path that names a file: when it is not there the answer is 404, never the app's page in its place (a cache would keep it)
_ARQUIVO = re.compile(r"(^assets/.*|\.(js|mjs|css|map|json|webmanifest|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|ico|txt|xml|gz|br))$")


def _comprimido(f: Path, st: os.stat_result, aceita: str) -> tuple[bytes, str] | None:
    """The file in an encoding the browser takes: the build's .br or .gz beside it when there, else gzipped here once."""
    aceitas = {p.split(";")[0].strip() for p in aceita.lower().split(",") if not re.search(r";q=0(\.0*)?$", p.replace(" ", ""))}
    if "br" in aceitas and (br := f.with_name(f.name + ".br")).is_file():
        return br.read_bytes(), "br"
    if "gzip" not in aceitas:
        return None
    if (gz := f.with_name(f.name + ".gz")).is_file():
        return gz.read_bytes(), "gzip"
    feito = _gzip.get(str(f))
    if not feito or feito[:2] != (st.st_mtime_ns, st.st_size):
        feito = _gzip[str(f)] = (st.st_mtime_ns, st.st_size, gzip.compress(f.read_bytes(), compresslevel=9, mtime=0))
    return feito[2], "gzip"


def _nao_mudou(request: Request, etag: str, mtime: float) -> bool:
    """The browser's copy is still this one: its ETag, or else its date."""
    pedidas = [t.strip().removeprefix("W/") for t in request.headers.get("if-none-match", "").split(",") if t.strip()]
    if pedidas:
        return etag in pedidas or "*" in pedidas
    try:
        return parsedate_to_datetime(request.headers["if-modified-since"]).timestamp() >= int(mtime)
    except (KeyError, TypeError, ValueError):
        return False


def _arquivo(request: Request, f: Path, cab: dict, media_type: str | None = None) -> Response:
    """A built file with its cache rule: 304 with no body when the browser has it, and compressed once, not on every visit."""
    st = f.stat()
    r = FileResponse(f, media_type=media_type, stat_result=st, headers=cab)
    vary = {"Vary": "Accept-Encoding"} if _COMPRIMIR.match(r.media_type or "") else {}
    cod = (_comprimido(f, st, request.headers.get("accept-encoding", ""))
           if vary and st.st_size >= 1000 and "range" not in request.headers else None)
    etag = r.headers["etag"][:-1] + f'-{cod[1]}"' if cod else r.headers["etag"]
    if _nao_mudou(request, etag, st.st_mtime):
        return Response(status_code=304, headers={**cab, "ETag": etag, **vary})
    if not cod:
        return r  # GZipMiddleware adds the Vary from 1000 bytes on; a smaller file goes as it is
    return Response(cod[0], media_type=r.media_type, headers={**cab, "ETag": etag, "Last-Modified": r.headers["last-modified"],
                                                              "Content-Encoding": cod[1], **vary})


_MODULOS: dict[float, tuple[str, ...]] = {}


def _modulos_do_site(index: Path) -> tuple[str, ...]:
    """The built script of the site's pages (pages/Site.tsx and the text it draws), for the page to fetch at once."""
    feito = index.stat().st_mtime
    if feito not in _MODULOS:
        _MODULOS.clear()
        _MODULOS[feito] = tuple(f"/assets/{f.name}" for nome in ("Site", "Corpo")
                                for f in sorted((DIST / "assets").glob(f"{nome}-*.js"), key=lambda f: f.stat().st_mtime)[-1:])
    return _MODULOS[feito]


def _com_previa(index: Path, slug: str, request: Request, lista: bool = False, artigo: str | None = None) -> HTMLResponse | None:
    """The consultório's page (or its articles, or one of them) with its own title, description, link preview
    (Instagram, WhatsApp) and the data Google reads (busca.py). An article that is not on the air answers 404."""
    r = busca.cabecalho(index.read_text(encoding="utf-8"), slug, request, lista, artigo, _modulos_do_site(index))
    if not r:
        return None
    pagina, status = r
    return HTMLResponse(pagina, status_code=status, headers={"Cache-Control": "no-cache"} | ({"X-Robots-Tag": "noindex"} if status == 404 else {}))


# the installable app (web/public): their own types, and checked again on every visit so a new worker or icon reaches the phones
PWA = {"sw.js": "text/javascript; charset=utf-8", "manifest.webmanifest": "application/manifest+json"}
# no hash in the name and a new content at each build: asked again every time (the ETag makes it a 304), never a week of
# an index.html that points at chunks gone, or of an old tema.js
SEM_HASH = {"index.html", "tema.js", "offline.html"}


@app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)  # HEAD: link checkers and CDNs
def spa(path: str, request: Request):
    if path.startswith("api/"):
        raise HTTPException(404, "Rota desconhecida.")
    f = DIST / path
    if path in PWA and f.is_file():
        return _arquivo(request, f, {"Cache-Control": "no-cache"}, PWA[path])
    if path and f.is_file() and DIST in f.resolve().parents:
        # the build's files have the content's hash in their name (assets/): a year. The others (fonts, icons, the lists of
        # institutions and places) a week, then asked again with the ETag
        cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache" if path in SEM_HASH else "public, max-age=604800"
        return _arquivo(request, f, {"Cache-Control": cache})
    if _ARQUIVO.search(path):
        raise HTTPException(404, "Arquivo não encontrado.")
    index = DIST / "index.html"
    if index.exists():
        # the consultório's page and its articles: at /c/slug..., or at the root of its own address (subdomain or a domain of its own)
        rota = busca.ROTA.fullmatch(path)
        slug = (rota["slug"] or auth.slug_do_endereco(request)) if rota else None
        if slug and (r := _com_previa(index, slug, request, bool(rota["lista"]), rota["artigo"])):
            return r
        if rota and rota["slug"]:  # /c/<a consultório that does not exist>: the page says so, and it is not a page to index
            return FileResponse(index, status_code=404, headers={"Cache-Control": "no-cache", "X-Robots-Tag": "noindex"})
        # the app's screens (and invites) stay out of search engines; the front page and the consultórios' pages don't
        cab = {"Cache-Control": "no-cache"} | ({} if busca.PUBLICAS.fullmatch(path) else {"X-Robots-Tag": "noindex"})
        return _arquivo(request, index, cab)
    return HTMLResponse("<p style='font:16px system-ui;padding:40px'>As telas ainda não foram montadas. "
                        "Rode <code>npm --prefix web install</code> e <code>npm --prefix web run build</code>, "
                        "ou use o arquivo rodar-local.</p>", status_code=503)
