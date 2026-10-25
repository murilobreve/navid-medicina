"""Session transcripts, only when the psychologist turned them on (and accepted the terms) and the patient agreed.

What is kept is text, never sound: the audio of each stretch lives in memory only while it is turned into text and is
then dropped. The text is encrypted (AES-256-GCM) before it reaches the database, with a key of the consultório's own
that is itself kept encrypted by a master key outside the database (NAVID_CHAVE_MESTRA, or the file chave-mestra.key
beside the data). A copy of the database alone does not open a single transcript. Each transcript goes away by itself
when the period the psychologist chose ends, and at any time with one click.

Two ways to turn speech into text:
- `navegador`: the psychologist's browser does it (Chrome and Edge speech recognition, which sends the sound to Google
  or Microsoft). Nothing to set up; it hears the psychologist's microphone, so it fits in-person sessions best.
- `servidor`: the browser sends short stretches of each side's audio and the server transcribes them, telling who
  spoke. With faster-whisper installed it runs on this machine, nothing leaves it; with NAVID_TRANSCRICAO_URL and
  NAVID_TRANSCRICAO_CHAVE it uses a Whisper-compatible service (OpenAI, Groq, a whisper server of your own).

A session on Google Meet happens in Meet's own tab: the psychologist shares that tab with the room's page, and its
sound (the patient: Meet does not play back one's own voice) goes with the microphone (the psychologist), always the
`servidor` way. The patient's authorization for this, and for the AI's draft (app/evolucao.py), must be one given
with the terms of VERSAO_PACIENTE or later: an older one still covers the Sala do Navid and in-person sessions."""

import base64
import json
import os
import secrets
import tempfile
import threading
import urllib.request
from datetime import timedelta
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from . import db
from .db import iso

VERSAO = "2026-10-18"
VERSAO_PACIENTE = "2026-10-18"  # the patient's terms that speak of Google Meet and the AI
RETENCOES = {30: "30 dias", 90: "90 dias", 180: "6 meses", 365: "1 ano", 1825: "5 anos (o prazo do prontuário)", 0: "Até eu apagar"}
QUEM = {"psi": "Psicólogo", "pac": "Paciente", "sala": "Sala"}

TERMO_PSI = [
    "A transcrição é uma ferramenta de apoio ao registro. Ela não substitui a evolução que você escreve no prontuário, e você responde pelo que guarda nela.",
    "Só transcrevo a sessão de quem autorizou, pelo aplicativo ou por termo assinado que eu guardo. O paciente pode retirar a autorização quando quiser.",
    "Aviso o paciente antes de começar. Na Sala do Navid ele vê o aviso na tela durante toda a transcrição. Pelo Google Meet, aviso em voz alta e no chat do Meet, e a página da sessão no Navid mostra o aviso.",
    "Não fica gravado nenhum áudio: só o texto, cifrado, pelo prazo que eu escolher. Apagar é definitivo.",
    "No modo navegador, o Chrome ou o Edge enviam o som ao serviço de voz do Google ou da Microsoft para virar texto. No modo servidor, isso acontece neste computador (faster-whisper) ou no serviço configurado. Pelo Google Meet, o Navid ouve a aba do Meet que eu compartilhar (a voz do paciente) e o meu microfone, sempre no modo servidor.",
    "Se eu ligar o rascunho com IA, o texto da transcrição e as minhas anotações da sessão vão para a IA da Anthropic só para sugerir um rascunho da evolução. O Navid não envia o nome nem os dados de cadastro do paciente, e pelos termos da Anthropic esses dados não treinam a IA. O rascunho é uma sugestão: eu reviso, corrijo e respondo pelo que vai para o prontuário.",
    "Os dados de saúde seguem a LGPD (dado sensível, art. 11) e o Código de Ética do Psicólogo (sigilo, art. 9º).",
]
TERMO_PACIENTE = [
    "Com a sua autorização, o que é dito nas sessões pode virar texto para ajudar quem atende você a registrar o atendimento.",
    "Não fica gravado nenhum áudio. O texto é guardado cifrado, só quem atende você pode ler, e ele é apagado no prazo combinado.",
    "Você é avisado antes de começar e vê o aviso na página da sessão no Navid. Pelo Google Meet, o aviso também vai no chat da chamada. Você pode pedir para parar a qualquer momento.",
    "Se quem atende você usar, uma IA da Anthropic lê o texto para sugerir um rascunho do registro, que é revisado antes de entrar no prontuário. Seu nome e seus dados de cadastro não vão junto, e o texto não é usado para treinar a IA.",
    "A autorização vale até você retirar, aqui mesmo, quando quiser. Retirar não muda nada no seu atendimento.",
]

PADRAO = {"ativa": False, "aceite_em": None, "versao": None, "retencao_dias": 180, "motor": "navegador", "ia": False}


# ------------------------------------------------------------------ keys
_mestra_lock = threading.Lock()


def _mestra() -> bytes:
    """The key that opens each consultório's key. From NAVID_CHAVE_MESTRA, or a file created once beside the data:
    keep it out of the backups of the database (or in a different place), and do not lose it."""
    env = os.environ.get("NAVID_CHAVE_MESTRA")
    if env:
        k = base64.urlsafe_b64decode(env.encode() + b"==")
        if len(k) != 32:
            raise RuntimeError("NAVID_CHAVE_MESTRA precisa ter 32 bytes em base64.")
        return k
    arq = Path(os.environ.get("NAVID_CHAVE_ARQUIVO") or db.pasta() / "chave-mestra.key")
    with _mestra_lock:
        if not arq.exists():
            arq.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(arq, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as f:
                f.write(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())
        return base64.urlsafe_b64decode(arq.read_text().strip().encode() + b"==")


def _chave() -> AESGCM:
    """The consultório's own key: random, created on first use, kept in its database encrypted by the master key."""
    mestra = AESGCM(_mestra())
    guardada = db.value("SELECT valor FROM chaves WHERE nome = 'transcricao'")
    if guardada:
        bruto = base64.b64decode(guardada)
        return AESGCM(mestra.decrypt(bruto[:12], bruto[12:], b"navid:chave:transcricao"))
    nova, nonce = secrets.token_bytes(32), secrets.token_bytes(12)
    with db.tx() as c:
        c.execute("INSERT OR IGNORE INTO chaves (nome, valor, criado_em) VALUES ('transcricao', ?, ?)",
                  (base64.b64encode(nonce + mestra.encrypt(nonce, nova, b"navid:chave:transcricao")).decode(), iso(db.now())))
    return _chave()  # the one stored, even if another request created it first


def cifrar(texto: str, tid: int, rotulo: str = "trecho") -> bytes:
    """`rotulo` binds the text to what it is (a stretch, the AI's draft) as well as to its transcript."""
    nonce = secrets.token_bytes(12)
    return nonce + _chave().encrypt(nonce, texto.encode(), f"{rotulo}:{tid}".encode())


def decifrar(bruto: bytes, tid: int, rotulo: str = "trecho") -> str:
    return _chave().decrypt(bruto[:12], bruto[12:], f"{rotulo}:{tid}".encode()).decode()


# ------------------------------------------------------------------ settings and consent
def config() -> dict:
    salvo = db.loads(db.value("SELECT transcricao FROM profile WHERE id = 1"), {})
    return {**PADRAO, **{k: v for k, v in salvo.items() if k in PADRAO}}


def motor_servidor() -> str | None:
    if os.environ.get("NAVID_TRANSCRICAO_CHAVE") or os.environ.get("NAVID_TRANSCRICAO_URL"):
        return "api"
    try:
        import faster_whisper  # noqa: F401
        return "local"
    except ImportError:
        return None


def salvar_config(body: dict) -> dict:
    """Turning it on needs the psychologist's acceptance of the terms of this version."""
    cfg = config()
    if "retencao_dias" in body:
        r = int(body["retencao_dias"])
        if r not in RETENCOES:
            raise ValueError("Prazo de guarda inválido.")
        cfg["retencao_dias"] = r
    if "motor" in body:
        if body["motor"] not in ("navegador", "servidor"):
            raise ValueError("Escolha como transcrever.")
        if body["motor"] == "servidor" and not motor_servidor():
            raise ValueError("O modo servidor precisa do faster-whisper instalado ou de NAVID_TRANSCRICAO_URL e NAVID_TRANSCRICAO_CHAVE.")
        cfg["motor"] = body["motor"]
    if "ia" in body:
        if body["ia"]:
            from . import ia
            if not ia.configurada("sessao"):
                raise ValueError("Neste servidor a IA não lê dados de pacientes: eles não saem do Brasil." if ia.clinica_desligada()
                                 else "A IA ainda não foi ligada neste servidor. Fale com a equipe do Navid.")
        cfg["ia"] = bool(body["ia"])
    if "ativa" in body:
        if body["ativa"]:
            if not body.get("aceito") and cfg.get("versao") != VERSAO:
                raise ValueError("Para ligar a transcrição, leia e aceite o termo.")
            if body.get("aceito"):
                cfg["aceite_em"], cfg["versao"] = iso(db.now()), VERSAO
        cfg["ativa"] = bool(body["ativa"])
    if cfg["ativa"] and cfg["motor"] == "navegador" and db.so_no_brasil():
        raise HTTPException(422, "Neste servidor a transcrição não usa o navegador: o Chrome e o Edge mandam o som ao Google ou à Microsoft, "
                            "fora do Brasil. Escolha o modo servidor.")
    with db.tx() as c:
        c.execute("UPDATE profile SET transcricao = ? WHERE id = 1", (json.dumps(cfg),))
    return cfg


def consentimento(pid: int) -> dict | None:
    """The patient's current authorization, if there is one in force."""
    return db.row("SELECT * FROM consentimentos WHERE patient_id = ? AND tipo = 'transcricao' AND revogado_em IS NULL "
                  "ORDER BY id DESC LIMIT 1", pid)


def consentir(c, pid: int, aceito: bool, via: str, por: str) -> None:
    agora = iso(db.now())
    c.execute("UPDATE consentimentos SET revogado_em = ? WHERE patient_id = ? AND tipo = 'transcricao' AND revogado_em IS NULL", (agora, pid))
    if aceito:
        c.execute("INSERT INTO consentimentos (patient_id, tipo, versao, via, registrado_por, aceito_em) VALUES (?, 'transcricao', ?, ?, ?, ?)",
                  (pid, VERSAO, via, por, agora))


def termo_novo(pid: int) -> bool:
    """Whether the authorization in force was given with the terms that speak of Google Meet and the AI."""
    c = consentimento(pid)
    return bool(c) and c["versao"] >= VERSAO_PACIENTE


def chave_parada(aid: int) -> str:
    """The patient's "Parar só nesta sessão", from the call (app/sala.py): this session is not transcribed again."""
    return f"transcricao:parada:{aid}"


def pode_transcrever(pid: int, meet: bool = False, aid: int | None = None) -> str | None:
    """Why a session of this patient (`aid`: this one) cannot be transcribed now (`meet`: through the Meet tab), or None."""
    cfg = config()
    if not cfg["ativa"]:
        return "A transcrição está desligada nas configurações."
    if cfg["versao"] != VERSAO:
        return "O termo da transcrição mudou: aceite de novo nas configurações."
    if not consentimento(pid):
        return "O paciente ainda não autorizou a transcrição (ou retirou a autorização)."
    if aid and db.value("SELECT 1 FROM meta WHERE chave = ?", chave_parada(aid)):
        return "O paciente pediu para parar a transcrição desta sessão. Na próxima, dá para transcrever de novo."
    if meet and not termo_novo(pid):
        return "Para transcrever pelo Google Meet, o paciente precisa renovar a autorização: o termo agora fala do Meet e da IA. O pedido já aparece no app dele."
    if db.so_no_brasil() and not meet and cfg["motor"] == "navegador":
        return "Neste servidor a transcrição não usa o navegador (o som iria ao Google ou à Microsoft, fora do Brasil): escolha o modo servidor nas configurações."
    if meet and not motor_servidor():
        return "Pelo Google Meet, a transcrição usa o modo servidor, que ainda não está pronto aqui: falta o faster-whisper ou um serviço de transcrição (veja o README)."
    return None


# ------------------------------------------------------------------ transcripts
def apagar_em(retencao: int):
    return iso(db.now() + timedelta(days=retencao)) if retencao else None


def resumo(t: dict) -> dict:
    n = db.value("SELECT COUNT(*) FROM transcricao_trechos WHERE transcricao_id = ?", t["id"])
    return {"id": t["id"], "appointment_id": t["appointment_id"], "patient_id": t["patient_id"], "motor": t["motor"], "via": t.get("via") or "",
            "iniciada_em": t["iniciada_em"], "encerrada_em": t["encerrada_em"], "apagar_em": t["apagar_em"], "trechos": n, "ia_em": t.get("ia_em"),
            "inicio_sessao": db.value("SELECT inicio FROM appointments WHERE id = ?", t["appointment_id"])}


def guardar(t: dict, quem: str, t_ms: int, texto: str) -> None:
    texto = " ".join(texto.split())[:4000]
    if texto:
        cifrado = cifrar(texto, t["id"])  # before the transaction: the first use creates the key in one of its own
        with db.tx() as c:
            c.execute("INSERT INTO transcricao_trechos (transcricao_id, quem, t_ms, texto, criado_em) VALUES (?, ?, ?, ?, ?)",
                      (t["id"], quem, max(0, int(t_ms)), cifrado, iso(db.now())))


def ler(t: dict) -> list[dict]:
    return [{"id": r["id"], "quem": r["quem"], "t_ms": r["t_ms"], "texto": decifrar(r["texto"], t["id"])}
            for r in db.rows("SELECT * FROM transcricao_trechos WHERE transcricao_id = ? ORDER BY t_ms, id", t["id"])]


def vencidas() -> int:
    """The transcripts whose period ended go away (part of the daily cleanup)."""
    with db.tx() as c:
        return c.execute("DELETE FROM transcricoes WHERE apagar_em IS NOT NULL AND apagar_em < ?", (iso(db.now()),)).rowcount


# ------------------------------------------------------------------ sound to text, on the server
_modelo = None
_modelo_lock = threading.Lock()


def transcrever(audio: bytes, tipo: str) -> str:
    """A stretch of sound (webm/ogg with opus, as the browser records it) to text, in Portuguese. The sound is not
    stored: it exists only in this call (and, for faster-whisper, in a temporary file deleted right after)."""
    motor = motor_servidor()
    ext = "ogg" if "ogg" in tipo else "mp4" if "mp4" in tipo else "webm"
    if motor == "api":
        url = os.environ.get("NAVID_TRANSCRICAO_URL") or "https://api.openai.com/v1/audio/transcriptions"
        modelo = os.environ.get("NAVID_TRANSCRICAO_MODELO") or "whisper-1"
        limite = "navid" + secrets.token_hex(12)
        partes = []
        for nome, valor in (("model", modelo), ("language", "pt"), ("response_format", "json")):
            partes.append(f'--{limite}\r\nContent-Disposition: form-data; name="{nome}"\r\n\r\n{valor}\r\n'.encode())
        partes.append(f'--{limite}\r\nContent-Disposition: form-data; name="file"; filename="trecho.{ext}"\r\nContent-Type: {tipo or "audio/webm"}\r\n\r\n'.encode()
                      + audio + f"\r\n--{limite}--\r\n".encode())
        req = urllib.request.Request(url, data=b"".join(partes), method="POST", headers={
            "Authorization": f"Bearer {os.environ.get('NAVID_TRANSCRICAO_CHAVE', '')}", "Content-Type": f"multipart/form-data; boundary={limite}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            return str(json.loads(r.read()).get("text") or "")
    if motor == "local":
        global _modelo
        from faster_whisper import WhisperModel
        with _modelo_lock:
            if _modelo is None:
                _modelo = WhisperModel(os.environ.get("NAVID_WHISPER_MODELO", "small"), device="cpu", compute_type="int8")
            fd, caminho = tempfile.mkstemp(suffix=f".{ext}")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(audio)
                partes, _ = _modelo.transcribe(caminho, language="pt", vad_filter=True)
                return " ".join(p.text.strip() for p in partes)
            finally:
                os.unlink(caminho)
    raise ValueError("Não há transcrição no servidor: instale o faster-whisper ou configure NAVID_TRANSCRICAO_URL e NAVID_TRANSCRICAO_CHAVE.")
