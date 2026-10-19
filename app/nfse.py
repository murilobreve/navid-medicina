"""NFS-e (nota fiscal de serviço eletrônica) for psychologists with a CNPJ, issued through Focus NFe.

From 2026-11-01 an ME/EPP in the Simples Nacional issues NFS-e only in the national standard (Emissor Nacional, API
Sefin Nacional; Resolução CGSN 191/2026). The national API asks for each issuer's own ICP-Brasil A1 certificate and
has no proxy authorization, so Navid goes through Focus NFe, which keeps the certificate and answers REST and webhooks.
Psychology is LC 116 item 4.16, national tax code 041601. Psychologists who work as individuals (CPF) keep using
Receita Saúde (tributos.py) and never need this.

Server:
- NAVID_FOCUS_TOKEN: Navid's main token at Focus, for the companies API that registers each psychologist's company
  and hands back the company's own tokens. Without it the feature is off and the screens say so.
- NAVID_FOCUS_AMBIENTE: homologacao (default: test notes, no fiscal value) or producao. In producao each consultório
  still starts in homologação and switches when it is ready.
- NAVID_FOCUS_WEBHOOK_SEGREDO: the value Focus sends in the X-Navid-Segredo header with every notification
  (registered with each company's hook). Without it no hook is registered and the minute loop asks Focus instead.

Rules:
- The A1 certificate and its password go straight to Focus and are dropped: Navid stores neither. The company's own
  tokens come back and are kept encrypted with the master key (AAD "navid:focus").
- The tomador is whoever pays: the patient, or the responsável when the patient has responsavel_cpf. The description is
  always "Serviços de psicologia" and the month of the service: never anything clinical, never the session's date.
- Issuing is asynchronous: Focus answers 202 and the note stays "processando" until the webhook, or the minute loop
  (every 5 minutes, for 2 days at most), says autorizada or erro.
- A note issued on its own after a payment is queued inside the payment's transaction and sent by the minute loop:
  no network call runs while the database is locked.
- Every call out goes through `_http` (the tests replace it). The shapes Focus expects are in `_empresa` and `_dps`."""

import asyncio
import base64
import binascii
import hmac
import json
import os
import re
import secrets
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Body, HTTPException, Request

from . import auth, central, db, jornada, logic, transcricao, tributos
from .db import iso, log

router = APIRouter(prefix="/api")

BASES = {"homologacao": "https://homologacao.focusnfe.com.br", "producao": "https://api.focusnfe.com.br"}
EMPRESAS = BASES["producao"] + "/v2/empresas"  # the companies API runs in production only, for both environments
CODIGO_SERVICO = "041601"                      # LC 116 item 4.16, psicologia
DESCRICAO = "Serviços de psicologia"
CABECALHO_AVISO = "X-Navid-Segredo"
AAD = b"navid:focus"
CERTIFICADO_MAX = 64 * 1024                    # an A1 .pfx is a few KB
JUSTIFICATIVA_MIN, JUSTIFICATIVA_MAX = 15, 255  # the national cancel event's xMotivo
CONSULTA_MINUTOS = 5
CONSULTA_ATE_HORAS = 48
FILA_MINUTOS = 2                               # a send that got no answer waits this long before the next try
POR_MINUTO = 5                                 # notes sent and notes asked about, per consultório per minute
AVISO_CERTIFICADO_DIAS = 30
ATIVAS = ("fila", "processando", "autorizada")
LINK = "/financeiro?aba=cobranca&filtro=pagas"
AJUSTES = "/configuracoes?aba=nota-fiscal"

# key: (label, codigo_opcao_simples_nacional in the DPS, regime_tributario in Focus' company)
REGIMES = {"simples": ("Simples Nacional", 3, 1), "presumido": ("Lucro Presumido ou Real", 1, 3)}
UFS = {"RO": "11", "AC": "12", "AM": "13", "RR": "14", "PA": "15", "AP": "16", "TO": "17", "MA": "21", "PI": "22", "CE": "23",
       "RN": "24", "PB": "25", "PE": "26", "AL": "27", "SE": "28", "BA": "29", "MG": "31", "ES": "32", "RJ": "33", "SP": "35",
       "PR": "41", "SC": "42", "RS": "43", "MS": "50", "MT": "51", "GO": "52", "DF": "53"}
# what the psychologist types; everything else in profile.nfse is written by the server
CAMPOS = ("cnpj", "razao_social", "inscricao_municipal", "cep", "logradouro", "numero", "complemento", "bairro", "municipio", "uf",
          "codigo_municipio", "regime", "iss_no_das", "aliquota", "ambiente", "automatica")
OBRIGATORIOS = [("cnpj", "CNPJ"), ("razao_social", "razão social"), ("cep", "CEP"), ("logradouro", "endereço"), ("numero", "número"),
                ("bairro", "bairro"), ("municipio", "município"), ("uf", "estado"), ("codigo_municipio", "código IBGE do município")]
# what Focus keeps of the company: a change here goes to Focus before it is saved
NA_FOCUS = ("razao_social", "inscricao_municipal", "cep", "logradouro", "numero", "complemento", "bairro", "municipio", "uf", "regime")

DESLIGADA = "A emissão de nota fiscal ainda não foi ligada neste servidor."


# ------------------------------------------------------------------ the server and the network
def ligado() -> bool:
    return bool((os.environ.get("NAVID_FOCUS_TOKEN") or "").strip())


def ambiente_servidor() -> str:
    v = unicodedata.normalize("NFKD", os.environ.get("NAVID_FOCUS_AMBIENTE") or "").encode("ascii", "ignore").decode().strip().lower()
    return "producao" if v == "producao" else "homologacao"


def _segredo(slug: str | None = None) -> str:
    """The server's secret; with a slug, that consultório's own, derived from it (what its hook at Focus carries)."""
    base = (os.environ.get("NAVID_FOCUS_WEBHOOK_SEGREDO") or "").strip()
    if not base or slug is None:
        return base
    return hmac.new(base.encode(), f"nfse-aviso:{slug}".encode(), "sha256").hexdigest()


def _cab(token: str) -> dict:
    """HTTP Basic with the token as the user and an empty password, as Focus asks."""
    return {"Authorization": "Basic " + base64.b64encode(f"{token}:".encode()).decode()}


def _http(metodo: str, url: str, headers: dict | None = None, corpo: dict | None = None) -> tuple[int, dict]:
    """The only door out (Focus NFe, and ViaCEP for the company's address): (HTTP status, the JSON answer), 0 when
    nothing answered. Never logs what it sends: the certificate and the tokens go through here."""
    cab = {"Accept": "application/json", "User-Agent": "Navid", **(headers or {})}
    dados = None
    if corpo is not None:
        dados, cab["Content-Type"] = json.dumps(corpo).encode(), "application/json"
    req = urllib.request.Request(url, data=dados, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            bruto, st = r.read(), r.status
    except urllib.error.HTTPError as e:
        bruto, st = e.read(), e.code
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, {}
    try:
        j = json.loads(bruto or b"{}")
    except ValueError:  # Focus answers a refused token in plain text
        return st, {"mensagem": bruto[:300].decode("utf-8", "replace").strip()}
    return st, j if isinstance(j, dict) else {"lista": j}


def _ok(st: int) -> bool:
    return 200 <= st < 300


def _mensagem(r: dict) -> str:
    """Focus' and Sefin's own words (already in Portuguese): each error with its fix, or the single message."""
    partes = []
    for e in (r.get("erros") if isinstance(r.get("erros"), list) else [])[:5]:
        if isinstance(e, dict):
            m = re.sub(r"\s+", " ", str(e.get("mensagem") or "")).strip()
            correcao = re.sub(r"\s+", " ", str(e.get("correcao") or "")).strip()
            if m:
                partes.append((m if m.endswith(".") else m + ".") + (f" {correcao}" if correcao else ""))
    if not partes and r.get("mensagem"):
        partes.append(re.sub(r"\s+", " ", str(r["mensagem"])).strip())
    return " ".join(p if p.endswith(".") else p + "." for p in partes if p)[:600]


def _erro_focus(st: int, r: dict, contexto: str) -> str:
    if st == 0:
        return "A Focus NFe não respondeu agora. Tente de novo em alguns minutos."
    if st == 401:
        return "A Focus NFe não aceitou a chave de acesso. Avise a equipe do Navid."
    if st == 429:
        return "A Focus NFe recebeu pedidos demais agora. Tente de novo em alguns minutos."
    if st >= 500:
        return "A Focus NFe está com problema agora. Tente de novo em alguns minutos."
    m = _mensagem(r)
    return f"{contexto} {m}".strip() if m else contexto


def _repassar(st: int, r: dict, contexto: str):
    raise HTTPException(422 if 400 <= st < 500 and st != 401 else 502, _erro_focus(st, r, contexto))


# ------------------------------------------------------------------ the company's tokens, encrypted
def _cifrar(d: dict) -> str:
    nonce = secrets.token_bytes(12)
    return base64.b64encode(nonce + AESGCM(transcricao._mestra()).encrypt(nonce, json.dumps(d).encode(), AAD)).decode()


def _decifrar(s: str | None) -> dict:
    if not s:
        return {}
    try:
        bruto = base64.b64decode(s)
        return json.loads(AESGCM(transcricao._mestra()).decrypt(bruto[:12], bruto[12:], AAD))
    except (InvalidTag, ValueError, binascii.Error):
        return {}


def _token(amb: str, salvo: dict | None = None) -> str:
    return str(_decifrar((salvo if salvo is not None else _salvo()).get("tokens")).get(amb) or "")


# ------------------------------------------------------------------ the settings
def _salvo(c=None) -> dict:
    v = (c.execute("SELECT nfse FROM profile WHERE id = 1").fetchone() or [None])[0] if c else db.value("SELECT nfse FROM profile WHERE id = 1")
    d = db.loads(v, {})
    return d if isinstance(d, dict) else {}


def config() -> dict:
    """What the psychologist typed, over what the fiscal profile and the consultório's address already say."""
    salvo = _salvo()
    fiscal = tributos.perfil()
    p = db.row("SELECT end_cep, end_logradouro, end_bairro FROM profile WHERE id = 1") or {}
    base = {"cnpj": fiscal["cnpj"], "razao_social": "", "inscricao_municipal": "", "cep": re.sub(r"\D", "", p.get("end_cep") or ""),
            "logradouro": p.get("end_logradouro") or "", "numero": "", "complemento": "", "bairro": p.get("end_bairro") or "",
            "municipio": fiscal["municipio"], "uf": fiscal["uf"], "codigo_municipio": "",
            "regime": "presumido" if fiscal["perfil"] == "presumido" else "simples",
            "iss_no_das": bool(fiscal["simples"]["dentro_das"]), "aliquota": "", "ambiente": "homologacao", "automatica": False}
    return {**base, **{k: salvo[k] for k in CAMPOS if k in salvo}}


def _ambiente(cfg: dict) -> str:
    return "producao" if ambiente_servidor() == "producao" and cfg.get("ambiente") == "producao" else "homologacao"


def _falta(cfg: dict) -> list[str]:
    return [nome for k, nome in OBRIGATORIOS if not str(cfg.get(k) or "").strip()]


def _cadastrada(salvo: dict, cfg: dict) -> bool:
    """Registered at Focus for this very CNPJ (a new CNPJ needs its own certificate)."""
    return bool(salvo.get("empresa_id")) and salvo.get("empresa_cnpj") == cfg.get("cnpj")


def _dias_certificado(salvo: dict) -> int | None:
    try:
        return (date.fromisoformat(salvo["certificado_ate"]) - db.now().date()).days
    except (KeyError, TypeError, ValueError):
        return None


def _pronta(cfg: dict, salvo: dict) -> bool:
    dias = _dias_certificado(salvo)
    return (ligado() and not _falta(cfg) and _cadastrada(salvo, cfg) and bool(_token(_ambiente(cfg), salvo))
            and (dias is None or dias >= 0))


def _texto(v, n: int) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def _validar(body: dict, atual: dict) -> dict:
    """The settings the screen sent, field by field, over the ones saved. Fields may stay empty until the certificate."""
    if not isinstance(body, dict):
        raise HTTPException(422, "Dados da nota fiscal inválidos.")
    f = dict(atual)
    if "cnpj" in body:
        cnpj = tributos._doc(body["cnpj"])
        if cnpj and not tributos.cnpj_valido(cnpj):
            raise HTTPException(422, "Esse CNPJ não confere. Confira os números.")
        f["cnpj"] = cnpj
    for k, n in (("razao_social", 150), ("logradouro", 120), ("numero", 60), ("complemento", 60), ("bairro", 60), ("municipio", 60)):
        if k in body:
            f[k] = _texto(body[k], n)
    if "inscricao_municipal" in body:
        im = _texto(body["inscricao_municipal"], 40)
        if im and not re.fullmatch(r"[0-9A-Za-z./-]{1,15}", im):
            raise HTTPException(422, "A inscrição municipal tem até 15 letras e números, como está no seu cadastro na prefeitura.")
        f["inscricao_municipal"] = im
    if "cep" in body:
        cep = re.sub(r"\D", "", str(body["cep"] or ""))
        if cep and len(cep) != 8:
            raise HTTPException(422, "O CEP tem 8 números.")
        f["cep"] = cep
    if "uf" in body:
        uf = str(body["uf"] or "").strip().upper()
        if uf and uf not in UFS:
            raise HTTPException(422, "O estado é a sigla de duas letras, por exemplo SP.")
        f["uf"] = uf
    if "codigo_municipio" in body:
        ibge = re.sub(r"\D", "", str(body["codigo_municipio"] or ""))
        if ibge and (len(ibge) != 7 or ibge[:2] not in UFS.values()):
            raise HTTPException(422, "O código IBGE do município tem 7 números. Use Buscar pelo CEP, ou procure no site do IBGE.")
        f["codigo_municipio"] = ibge
    if f.get("codigo_municipio") and f.get("uf") and f["codigo_municipio"][:2] != UFS[f["uf"]]:
        raise HTTPException(422, f"Esse código IBGE não é de um município de {f['uf']}. Confira o código ou o estado.")
    if "regime" in body:
        if body["regime"] not in REGIMES:
            raise HTTPException(422, "Escolha o regime da empresa: Simples Nacional ou Lucro Presumido.")
        f["regime"] = body["regime"]
    if "iss_no_das" in body:
        f["iss_no_das"] = bool(body["iss_no_das"])
    if "aliquota" in body:
        a = str(body["aliquota"] or "").strip().replace(",", ".")
        if a:
            try:
                n = float(a)
            except ValueError:
                n = -1
            if not 2 <= n <= 5:
                raise HTTPException(422, "A alíquota do ISS fica entre 2% e 5%. Deixe em branco para usar a do município.")
            a = f"{n:g}"
        f["aliquota"] = a
    if "ambiente" in body:
        if body["ambiente"] not in ("homologacao", "producao"):
            raise HTTPException(422, "Escolha entre notas de teste e notas que valem.")
        if body["ambiente"] == "producao" and ambiente_servidor() != "producao":
            raise HTTPException(422, "Este servidor emite só notas de teste (homologação).")
        f["ambiente"] = body["ambiente"]
    if "automatica" in body:
        f["automatica"] = bool(body["automatica"])
    return f


def _gravar(c, salvo: dict) -> None:
    c.execute("UPDATE profile SET nfse = ? WHERE id = 1", (json.dumps(salvo, ensure_ascii=False),))


def _eu() -> str:
    return (db.value("SELECT nome FROM profile WHERE id = 1") or "").strip() or "Psicólogo"


# ------------------------------------------------------------------ what Focus receives
def _empresa(cfg: dict) -> dict:
    """The company as Focus' companies API wants it (doc.focusnfe.com.br/reference/criar_empresa)."""
    p = db.row("SELECT email, telefone, nome_consultorio FROM profile WHERE id = 1") or {}
    d = {"nome": cfg["razao_social"], "nome_fantasia": ((p.get("nome_consultorio") or "").strip() or cfg["razao_social"])[:60],
         "cnpj": cfg["cnpj"], "regime_tributario": REGIMES[cfg["regime"]][2],
         "logradouro": cfg["logradouro"], "numero": cfg["numero"], "complemento": cfg["complemento"], "bairro": cfg["bairro"],
         "municipio": cfg["municipio"], "uf": cfg["uf"], "cep": cfg["cep"],
         "email": (p.get("email") or "").strip(), "telefone": re.sub(r"\D", "", p.get("telefone") or ""),
         "enviar_email_destinatario": False,  # the patient finds the note in the app: their e-mail doesn't leave Navid
         "habilita_nfsen_homologacao": True, "habilita_nfsen_producao": _ambiente(cfg) == "producao"}
    if cfg["inscricao_municipal"]:
        d["inscricao_municipal"] = cfg["inscricao_municipal"]
    return d


def descricao(competencia: date) -> str:
    """The note's description: the service and its month, nothing more (no date, no name, nothing clinical)."""
    return f"{DESCRICAO}. Competência: {tributos.MESES[competencia.month - 1]} de {competencia.year}."


def _competencia(ch: dict) -> date:
    """The day of the service: the session's, or the charge's due day; never after today (Sefin refuses it)."""
    dia = (ch.get("sessao_em") or ch.get("vencimento") or ch.get("pago_em") or "")[:10]
    try:
        d = date.fromisoformat(dia)
    except ValueError:
        d = db.now().date()
    return min(d, db.now().date())


def tomador(p: dict) -> dict:
    """Who pays: the responsável when the patient has one with a CPF, else the patient."""
    resp = re.sub(r"\D", "", p.get("responsavel_cpf") or "")
    if resp:
        return {"cpf": resp, "nome": (p.get("responsavel_nome") or "").strip(), "responsavel": True}
    return {"cpf": re.sub(r"\D", "", p.get("cpf") or ""), "nome": (p.get("nome") or "").strip(), "responsavel": False}


def _problema_tomador(tom: dict) -> str | None:
    quem = "do responsável" if tom["responsavel"] else "do paciente"
    if not jornada.cpf_valido(tom["cpf"]):
        return f"Falta o CPF {quem}, ou ele não confere. Corrija no cadastro do paciente e emita de novo."
    if not tom["nome"]:
        return f"Falta o nome {quem} no cadastro do paciente."
    return None


def _dps(cfg: dict, ch: dict, tom: dict) -> dict:
    """The national DPS as Focus' NFS-e Nacional API wants it (doc.focusnfe.com.br/reference/emitir_dps_nacional and
    campos.focusnfe.com.br/nfse_nacional/EmissaoDPSXml.html). Series and number are left to Focus."""
    _, opcao, _ = REGIMES[cfg["regime"]]
    emissao = (db.now(seconds=True) - timedelta(minutes=1)).replace(tzinfo=db.TZ)  # a clock a little ahead of Sefin's is refused
    comp = _competencia(ch)
    d = {"data_emissao": emissao.isoformat(), "data_competencia": comp.isoformat(),
         "codigo_municipio_emissora": int(cfg["codigo_municipio"]), "cnpj_prestador": cfg["cnpj"],
         "codigo_opcao_simples_nacional": opcao, "regime_especial_tributacao": 0,
         "cpf_tomador": tom["cpf"], "razao_social_tomador": tom["nome"][:150],
         "codigo_municipio_prestacao": cfg["codigo_municipio"],  # online or in person, the service happens where the company is
         "codigo_tributacao_nacional_iss": CODIGO_SERVICO, "descricao_servico": descricao(comp),
         "valor_servico": round(float(ch["valor"]), 2), "tributacao_iss": 1, "tipo_retencao_iss": 1}
    if cfg["inscricao_municipal"]:
        d["inscricao_municipal_prestador"] = cfg["inscricao_municipal"]
    if opcao == 3:  # ME/EPP: whether the ISS goes in the DAS (1) or is paid to the city apart (2)
        d["regime_tributario_simples_nacional"] = 1 if cfg["iss_no_das"] else 2
    if cfg["aliquota"]:
        d["percentual_aliquota_relativa_municipio"] = float(cfg["aliquota"])
    return d


# ------------------------------------------------------------------ the notes
def publica(n: dict) -> dict:
    return {k: n.get(k) for k in ("id", "charge_id", "patient_id", "status", "origem", "ambiente", "valor", "competencia", "tomador_nome",
                                  "numero", "url", "pdf", "xml", "erro", "criado_em", "autorizada_em", "cancelada_em")}


def _nota(nid: int) -> dict:
    n = db.row("SELECT * FROM notas_fiscais WHERE id = ?", nid)
    if not n:
        raise HTTPException(404, "Nota fiscal não encontrada.")
    return n


def _cobranca(c, cid: int):
    return c.execute("SELECT ch.*, p.nome, p.cpf, p.responsavel_nome, p.responsavel_cpf, substr(ap.inicio, 1, 10) sessao_em FROM charges ch "
                     "JOIN patients p ON p.id = ch.patient_id LEFT JOIN appointments ap ON ap.id = ch.appointment_id WHERE ch.id = ?",
                     (cid,)).fetchone()


def _impedimento(c, ch) -> str | None:
    if not ch:
        return "Cobrança não encontrada."
    if ch["convenio_id"] is not None:
        return "Essa sessão é paga pelo convênio. A nota vai em nome do convênio: emita pelo Emissor Nacional."
    if ch["cancelada_em"]:
        return "Essa cobrança foi cancelada."
    if not ch["pago_em"]:
        return "A nota sai depois do pagamento. Registre o recebimento primeiro."
    ativa = c.execute(f"SELECT status FROM notas_fiscais WHERE charge_id = ? AND status IN ({', '.join('?' * len(ATIVAS))}) LIMIT 1",
                      (ch["id"], *ATIVAS)).fetchone()
    if ativa:
        return "Essa cobrança já tem nota autorizada." if ativa[0] == "autorizada" else "A nota dessa cobrança já está sendo emitida."
    return None


def _enfileirar(c, ch, origem: str, amb: str) -> int:
    agora = iso(db.now())
    cur = c.execute("INSERT INTO notas_fiscais (ref, charge_id, patient_id, ambiente, status, origem, valor, competencia, tomador_nome, criado_em, atualizado_em) "
                    "VALUES (?, ?, ?, ?, 'fila', ?, ?, ?, '', ?, ?)",
                    (f"navid-{ch['id']}-{secrets.token_hex(5)}", ch["id"], ch["patient_id"], amb, origem, ch["valor"],
                     _competencia(dict(ch)).isoformat()[:7], agora, agora))
    return cur.lastrowid


def na_fila(c, charge_id: int) -> None:
    """After a payment (logic.depois_do_pagamento), inside its transaction: with "emitir sozinha" on, the note is queued
    for the minute loop. Only for a payment the psychologist registered: one a patient says they made waits to be checked."""
    if not ligado() or auth.paciente() is not None:
        return
    salvo = _salvo(c)
    if not salvo.get("automatica") or not salvo.get("empresa_id"):
        return
    cfg = config()
    ch = _cobranca(c, charge_id)
    if not _pronta(cfg, salvo) or _impedimento(c, ch):
        return
    _enfileirar(c, ch, "automatica", _ambiente(cfg))


def ao_desfazer(c, ch: dict) -> None:
    """A payment undone (financeiro.desfazer): a note not sent yet goes away; an authorized one must be cancelled."""
    c.execute("DELETE FROM notas_fiscais WHERE charge_id = ? AND status = 'fila' AND tentado_em IS NULL", (ch["id"],))
    # a queued note already tried may have reached Focus: the minute loop asks about it (_enviar) instead of forgetting it
    n = c.execute("SELECT numero FROM notas_fiscais WHERE charge_id = ? AND status IN ('fila', 'processando', 'autorizada') LIMIT 1", (ch["id"],)).fetchone()
    if n:
        logic.alertar(c, "aviso", "Cancele a nota fiscal desse pagamento",
                      f"O recebimento de {logic.reais(ch['valor'])} de {ch['nome']} foi desfeito, mas a nota fiscal{' nº ' + n[0] if n[0] else ''} "
                      "já foi pedida. Quando ela aparecer como emitida, cancele em Financeiro, Cobrança, filtro Todas.", ch["patient_id"],
                      "/financeiro?aba=cobranca&filtro=todas")


def _alerta_erro(c, n: dict, msg: str) -> None:
    quem = c.execute("SELECT nome FROM patients WHERE id = ?", (n["patient_id"],)).fetchone() if n.get("patient_id") else None
    logic.alertar(c, "aviso", f"A nota fiscal{' de ' + quem[0] if quem else ''} não saiu", msg + " Confira e emita de novo em Financeiro, Cobrança.",
                  n.get("patient_id"), LINK)


def _link(v, base: str = "") -> str:
    """Only https links from Focus reach a screen; a path is completed with the environment's address."""
    s = str(v or "").strip()
    if base and s.startswith("/"):
        s = base + s
    return s if s.startswith("https://") else ""


def _aplicar(c, n: dict, r: dict, avisar: bool) -> None:
    """What Focus says of a note (a query's answer or a webhook's body), applied without going backwards: a late
    "processando" never undoes an authorization, and a cancelled note stays cancelled."""
    st, agora = r.get("status"), iso(db.now())
    if n["status"] == "cancelada":
        return
    if st == "autorizado":
        c.execute("UPDATE notas_fiscais SET status = 'autorizada', numero = ?, codigo_verificacao = ?, url = ?, pdf = ?, xml = ?, erro = '', "
                  "autorizada_em = COALESCE(autorizada_em, ?), atualizado_em = ? WHERE id = ?",
                  (str(r.get("numero") or "")[:20], str(r.get("codigo_verificacao") or "")[:40], _link(r.get("url")), _link(r.get("url_danfse")),
                   _link(r.get("caminho_xml_nota_fiscal"), BASES[n["ambiente"]]), agora, agora, n["id"]))
        if n["status"] != "autorizada":
            log(c, "auto", logic.MARCA, f"Nota fiscal{' nº ' + str(r.get('numero')) if r.get('numero') else ''} autorizada ({logic.reais(n['valor'])}).")
    elif st == "cancelado":
        c.execute("UPDATE notas_fiscais SET status = 'cancelada', cancelada_em = COALESCE(cancelada_em, ?), atualizado_em = ? WHERE id = ?",
                  (agora, agora, n["id"]))
    elif st in ("erro_autorizacao", "negado") and n["status"] != "autorizada":
        msg = _mensagem(r) or "A nota foi recusada."
        c.execute("UPDATE notas_fiscais SET status = 'erro', erro = ?, atualizado_em = ? WHERE id = ?", (msg, agora, n["id"]))
        if avisar:
            _alerta_erro(c, n, msg)
    elif st == "processando_autorizacao" and n["status"] in ("fila", "processando"):
        c.execute("UPDATE notas_fiscais SET status = 'processando', enviado_em = COALESCE(enviado_em, ?), atualizado_em = ? WHERE id = ?",
                  (agora, agora, n["id"]))


def _enviar(nid: int, avisar: bool) -> tuple[dict | None, int]:
    """A queued note goes to Focus: (the note, Focus' status; 0 when it didn't answer and the note waits in the queue)."""
    agora = db.now()
    with db.tx() as c:
        antes = (c.execute("SELECT tentado_em FROM notas_fiscais WHERE id = ?", (nid,)).fetchone() or [None])[0]
        # one sender at a time: the request that clicked "Emitir nota" and the minute loop never send the same note twice
        pego = c.execute("UPDATE notas_fiscais SET tentado_em = ? WHERE id = ? AND status = 'fila' AND (tentado_em IS NULL OR tentado_em <= ?)",
                         (iso(agora), nid, iso(agora - timedelta(minutes=FILA_MINUTOS)))).rowcount
        n = dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone() or {})
        if not pego or not n:
            return (n or None), -1
        ch = _cobranca(c, n["charge_id"]) if n.get("charge_id") else None
        if not ch or not ch["pago_em"] or ch["cancelada_em"]:  # the payment was undone meanwhile: nothing to send
            if antes:  # an earlier try may have reached Focus: asked about before it is forgotten
                c.execute("UPDATE notas_fiscais SET status = 'processando', atualizado_em = ? WHERE id = ?", (iso(agora), nid))
                return dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone()), -1
            c.execute("DELETE FROM notas_fiscais WHERE id = ?", (nid,))
            return None, -1
        cfg, salvo = config(), _salvo(c)
        tom = tomador(dict(ch))
        problema = _problema_tomador(tom) or ("Falta preencher em Configurações, Nota fiscal: " + ", ".join(_falta(cfg)) + "." if _falta(cfg) else None)
        token = _token(n["ambiente"], salvo)
        if not problema and not token:
            problema = "A empresa não está cadastrada na Focus NFe. Envie o certificado em Configurações, Nota fiscal."
        c.execute("UPDATE notas_fiscais SET tomador_nome = ?, valor = ? WHERE id = ?", (tom["nome"][:150], ch["valor"], nid))
        if problema:
            c.execute("UPDATE notas_fiscais SET status = 'erro', erro = ?, atualizado_em = ? WHERE id = ?", (problema, iso(agora), nid))
            if avisar:
                _alerta_erro(c, n, problema)
            return dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone()), -1
        corpo = _dps(cfg, dict(ch), tom)
    # the network call, outside any transaction
    st, r = _http("POST", f"{BASES[n['ambiente']]}/v2/nfsen?ref={urllib.parse.quote(n['ref'])}", _cab(token), corpo)
    with db.tx() as c:
        n = dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone())
        if _ok(st):
            _aplicar(c, n, {**r, "status": r.get("status") or "processando_autorizacao"}, avisar)
        elif st == 422 and "refer" in _mensagem(r).lower() and "exist" in _mensagem(r).lower():
            _aplicar(c, n, {"status": "processando_autorizacao"}, avisar)  # an earlier try got there: ask about it
        elif st == 0 or st == 429 or st >= 500:
            pass  # Focus didn't take it: it stays in the queue and the minute loop tries again
        else:
            msg = _erro_focus(st, r, "A Focus NFe recusou a nota.")
            c.execute("UPDATE notas_fiscais SET status = 'erro', erro = ?, atualizado_em = ? WHERE id = ?", (msg, iso(db.now()), nid))
            if avisar:
                _alerta_erro(c, n, msg)
        return dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone()), st


def _consultar(nid: int, avisar: bool) -> tuple[dict, int]:
    n = _nota(nid)
    token = _token(n["ambiente"])
    if not token:
        return n, -1
    with db.tx() as c:
        c.execute("UPDATE notas_fiscais SET tentado_em = ?, consultas = consultas + 1 WHERE id = ?", (iso(db.now()), nid))
    st, r = _http("GET", f"{BASES[n['ambiente']]}/v2/nfsen/{urllib.parse.quote(n['ref'])}", _cab(token))
    with db.tx() as c:
        n = dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone())
        if _ok(st):
            _aplicar(c, n, r, avisar)
        elif st == 404 and n["status"] == "processando":
            # Focus never got it (the answer to the send was lost on the way): sent again with the same ref, or forgotten
            # when the payment was undone meanwhile
            ch = _cobranca(c, n["charge_id"]) if n.get("charge_id") else None
            if ch and ch["pago_em"] and not ch["cancelada_em"]:
                c.execute("UPDATE notas_fiscais SET status = 'fila', tentado_em = NULL WHERE id = ?", (nid,))
            else:
                c.execute("DELETE FROM notas_fiscais WHERE id = ?", (nid,))
                return n, st
        return dict(c.execute("SELECT * FROM notas_fiscais WHERE id = ?", (nid,)).fetchone()), st


# ------------------------------------------------------------------ the minute loop
def minuto() -> None:
    """Inside a consultório's file (main._minuto): queued notes go out, notes still processing are asked about, and the
    certificate's expiry is announced 30 days ahead. Returns at once when the feature is off or not used here."""
    if not ligado():
        return
    salvo = _salvo()
    if not salvo.get("empresa_id"):
        return
    agora = db.now()
    _aviso_certificado(salvo)
    for r in db.rows("SELECT id FROM notas_fiscais WHERE status = 'fila' AND (tentado_em IS NULL OR tentado_em <= ?) ORDER BY id LIMIT ?",
                     iso(agora - timedelta(minutes=FILA_MINUTOS)), POR_MINUTO):
        if _enviar(r["id"], avisar=True)[1] == 0:
            return  # Focus is not answering: the rest waits for the next minute
    for r in db.rows("SELECT id FROM notas_fiscais WHERE status = 'processando' AND COALESCE(tentado_em, criado_em) <= ? "
                     "AND COALESCE(enviado_em, criado_em) >= ? ORDER BY COALESCE(tentado_em, criado_em) LIMIT ?",
                     iso(agora - timedelta(minutes=CONSULTA_MINUTOS)), iso(agora - timedelta(hours=CONSULTA_ATE_HORAS)), POR_MINUTO):
        if _consultar(r["id"], avisar=True)[1] == 0:
            return


def _aviso_certificado(salvo: dict) -> None:
    dias = _dias_certificado(salvo)
    if dias is None or dias > AVISO_CERTIFICADO_DIAS:
        return
    ate = salvo["certificado_ate"]
    quando = "venceu" if dias < 0 else "vence hoje" if dias == 0 else "vence amanhã" if dias == 1 else f"vence em {dias} dias"
    with db.tx() as c:
        if logic.once(c, f"nfse-certificado:{ate}:{'vencido' if dias < 0 else 'perto'}"):
            logic.alertar(c, "aviso", f"O certificado digital da empresa {quando}",
                          f"Vale até {ate[8:10]}/{ate[5:7]}/{ate[:4]}. Sem ele, as notas fiscais não saem. Renove o certificado A1 com a sua "
                          "certificadora e envie o arquivo novo em Configurações, Nota fiscal.", None, AJUSTES)


# ------------------------------------------------------------------ the webhook at Focus
def _origem(request: Request | None = None) -> str:
    """Navid's main address, from the configuration only: a request's Host is whatever the caller wrote, and the hook
    carries a secret. Without NAVID_HOST_PRINCIPAL there is no hook, and the minute loop asks Focus instead."""
    principal = (os.environ.get("NAVID_HOST_PRINCIPAL") or "").strip().lower()
    return f"https://{principal}" if principal else ""


def _garantir_gatilho(request: Request | None) -> None:
    """The company's hook for this environment at Focus, once: Focus posts each note's news to /api/nfse/aviso/<slug>
    with the secret in a header. Only on an https address (Focus can't reach one's own computer); without it, polling."""
    segredo, origem = _segredo(auth.slug_atual()), _origem(request)
    if not segredo or not origem.startswith("https://"):
        return
    salvo, cfg = _salvo(), config()
    amb = _ambiente(cfg)
    gatilhos = salvo.get("gatilhos") if isinstance(salvo.get("gatilhos"), dict) else {}
    token = _token(amb, salvo)
    if gatilhos.get(amb) or not token:
        return
    st, r = _http("POST", f"{BASES[amb]}/v2/hooks", _cab(token), {"cnpj": cfg["cnpj"], "event": "nfsen", "url": f"{origem}/api/nfse/aviso/{auth.slug_atual()}",
                                                                   "authorization": segredo, "authorization_header": CABECALHO_AVISO})
    if not _ok(st) or not r.get("id"):
        print(f"nfse: gatilho não cadastrado na Focus ({st}); as notas são consultadas a cada {CONSULTA_MINUTOS} minutos.")
        return
    with db.tx() as c:
        s = _salvo(c)
        s["gatilhos"] = {**(s.get("gatilhos") if isinstance(s.get("gatilhos"), dict) else {}), amb: str(r["id"])}
        _gravar(c, s)


def _aplicar_aviso(arq, r: dict) -> None:
    with db.usar(arq):
        n = db.row("SELECT * FROM notas_fiscais WHERE ref = ?", str(r.get("ref") or ""))
        cnpj = tributos._doc(r.get("cnpj_prestador"))
        if not n or (cnpj and cnpj != config()["cnpj"]):
            return  # not one of this consultório's notes: nothing for Focus to try again
        with db.tx() as c:
            _aplicar(c, n, r, avisar=True)


# ------------------------------------------------------------------ routes
def _estado() -> dict:
    cfg, salvo = config(), _salvo()
    dias = _dias_certificado(salvo)
    notas = [publica(n) for n in db.rows("SELECT * FROM notas_fiscais ORDER BY id DESC LIMIT 8")]
    return {
        "servidor": ligado(), "ambiente_servidor": ambiente_servidor(), "aviso_por_gatilho": bool(_segredo()),
        "perfil_pj": not tributos.e_pf(tributos.perfil()),
        "config": {**cfg, "cnpj_formatado": tributos.cnpj_formatado(cfg["cnpj"])},
        "falta": _falta(cfg), "ambiente": _ambiente(cfg), "pronta": _pronta(cfg, salvo),
        "empresa": {"cadastrada": _cadastrada(salvo, cfg), "cnpj_mudou": bool(salvo.get("empresa_id")) and not _cadastrada(salvo, cfg),
                    "certificado_ate": salvo.get("certificado_ate"), "dias": dias, "cadastrada_em": salvo.get("cadastrada_em")},
        "regimes": [[k, v[0]] for k, v in REGIMES.items()], "notas": notas,
    }


def _exigir_servidor() -> None:
    if not ligado():
        raise HTTPException(503, DESLIGADA)


@router.get("/nfse")
def ver():
    return _estado()


@router.put("/nfse")
def salvar(request: Request, body: dict = Body(...)):
    antes, salvo = config(), _salvo()
    novo = _validar(body, antes)
    # a registered company whose data Focus keeps: Focus first, so both say the same
    mudou = any(antes[k] != novo[k] for k in NA_FOCUS) or _ambiente(antes) != _ambiente(novo)
    if ligado() and _cadastrada(salvo, novo) and mudou:
        if _falta(novo):
            raise HTTPException(422, "Preencha também: " + ", ".join(_falta(novo)) + ".")
        st, r = _http("PUT", f"{EMPRESAS}/{salvo['empresa_id']}", _cab(os.environ["NAVID_FOCUS_TOKEN"].strip()), _empresa(novo))
        if not _ok(st):
            _repassar(st, r, "A Focus NFe não aceitou os dados da empresa.")
    with db.tx() as c:
        s = _salvo(c)
        s.update({k: novo[k] for k in CAMPOS})
        _gravar(c, s)
        log(c, "psi", _eu(), "Atualizou os dados da nota fiscal" + (": emitir sozinha ao registrar o pagamento ligado." if novo["automatica"] and not antes["automatica"] else "."))
    if ligado() and _cadastrada(_salvo(), novo):
        _garantir_gatilho(request)
    return _estado()


@router.get("/nfse/cep/{cep}")
def buscar_cep(cep: str):
    """The company's address from its CEP, with the city's IBGE code (ViaCEP). Only the CEP leaves Navid."""
    cep = re.sub(r"\D", "", cep)
    if len(cep) != 8:
        raise HTTPException(422, "O CEP tem 8 números.")
    st, r = _http("GET", f"https://viacep.com.br/ws/{cep}/json/")
    if not _ok(st) or r.get("erro") or not re.fullmatch(r"\d{7}", str(r.get("ibge") or "")):
        raise HTTPException(404, "Não achei esse CEP. Preencha o endereço e o código IBGE à mão.")
    return {"cep": cep, "logradouro": r.get("logradouro") or "", "bairro": r.get("bairro") or "", "municipio": r.get("localidade") or "",
            "uf": r.get("uf") or "", "codigo_municipio": r["ibge"]}


def _certificado(body: dict) -> tuple[str, str]:
    bruto = re.sub(r"\s", "", str(body.get("arquivo") or ""))
    bruto = bruto.split(",", 1)[1] if bruto.startswith("data:") and "," in bruto else bruto
    senha = str(body.get("senha") or "")
    if not bruto:
        raise HTTPException(422, "Escolha o arquivo do certificado A1 (.pfx ou .p12).")
    if len(bruto) > CERTIFICADO_MAX * 4 // 3 + 8:
        raise HTTPException(413, "Esse arquivo é grande demais para um certificado A1. Confira se escolheu o arquivo .pfx certo.")
    try:
        dados = base64.b64decode(bruto, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "Não deu para ler o arquivo. Escolha o certificado A1 (.pfx ou .p12) de novo.") from None
    if not dados or dados[0] != 0x30:  # a PKCS#12 file starts with an ASN.1 SEQUENCE
        raise HTTPException(422, "Esse arquivo não é um certificado A1. Escolha o arquivo .pfx ou .p12 que a certificadora entregou.")
    if not senha:
        raise HTTPException(422, "Escreva a senha do certificado.")
    if len(senha) > 200:
        raise HTTPException(422, "A senha do certificado pode ter no máximo 200 caracteres.")
    return base64.b64encode(dados).decode(), senha


@router.post("/nfse/certificado")
def enviar_certificado(request: Request, body: dict = Body(...)):
    """The A1 and its password go to Focus with the company's data (a new company, or the same one with a new
    certificate) and are dropped here. Focus answers with the company's tokens and the certificate's expiry."""
    _exigir_servidor()
    cfg, salvo = config(), _salvo()
    if _falta(cfg):
        raise HTTPException(422, "Antes do certificado, preencha e salve: " + ", ".join(_falta(cfg)) + ".")
    arquivo, senha = _certificado(body)
    principal = os.environ["NAVID_FOCUS_TOKEN"].strip()
    emp = salvo.get("empresa_id") if _cadastrada(salvo, cfg) else None
    st, r = _http("PUT" if emp else "POST", f"{EMPRESAS}/{emp}" if emp else EMPRESAS, _cab(principal),
                  {**_empresa(cfg), "arquivo_certificado_base64": arquivo, "senha_certificado": senha})
    del arquivo, senha, body  # never kept, never logged
    if not _ok(st):
        _repassar(st, r, "A Focus NFe não aceitou o certificado.")
    empresa_id = str(r.get("id") or emp or "")
    tokens = _decifrar(salvo.get("tokens")) if emp else {}
    novos = {k: str(r.get(f"token_{k}") or "") for k in BASES}
    if not any(novos.values()) and empresa_id and not tokens:  # an answer without the tokens: the company's own page has them
        st2, r2 = _http("GET", f"{EMPRESAS}/{empresa_id}", _cab(principal))
        if _ok(st2):
            novos = {k: str(r2.get(f"token_{k}") or "") for k in BASES}
            r = {**r2, **{k: v for k, v in r.items() if v not in (None, "")}}
    tokens.update({k: v for k, v in novos.items() if v})
    if not empresa_id or not tokens.get(_ambiente(cfg)):
        raise HTTPException(502, "A Focus NFe recebeu o certificado, mas não devolveu a chave de acesso da empresa. Avise a equipe do Navid.")
    ate = str(r.get("certificado_valido_ate") or "")[:10]
    with db.tx() as c:
        s = _salvo(c)
        if not emp:
            s.pop("gatilhos", None)
        s.update({"empresa_id": empresa_id, "empresa_cnpj": cfg["cnpj"], "tokens": _cifrar(tokens), "cadastrada_em": iso(db.now()),
                  "certificado_ate": ate if re.fullmatch(r"\d{4}-\d{2}-\d{2}", ate) else None})
        _gravar(c, s)
        log(c, "psi", _eu(), "Enviou o certificado digital da empresa para a Focus NFe" + (f" (vale até {ate[8:10]}/{ate[5:7]}/{ate[:4]})." if s["certificado_ate"] else "."))
    _garantir_gatilho(request)
    return _estado()


@router.get("/nfse/cobrancas")
def das_cobrancas(ids: str = ""):
    """The latest note of each charge on the screen, and whether notes can be issued here."""
    lista = [int(x) for x in re.findall(r"\d+", ids)][:500]
    notas: dict[int, dict] = {}
    if lista:
        for n in db.rows(f"SELECT * FROM notas_fiscais WHERE charge_id IN ({', '.join('?' * len(lista))}) ORDER BY id", *lista):
            notas[n["charge_id"]] = publica(n)  # the newest wins
    cfg, salvo = config(), _salvo()
    return {"servidor": ligado(), "pronta": _pronta(cfg, salvo), "perfil_pj": not tributos.e_pf(tributos.perfil()),
            "ambiente": _ambiente(cfg), "notas": notas}


@router.post("/nfse/emitir")
def emitir(body: dict = Body(...)):
    """"Emitir nota" on a paid charge: queued and sent right away; Focus answers later (webhook or the minute loop)."""
    _exigir_servidor()
    cfg, salvo = config(), _salvo()
    if not _pronta(cfg, salvo):
        dias = _dias_certificado(salvo)
        raise HTTPException(409, "O certificado digital venceu. Envie o novo em Configurações, Nota fiscal." if dias is not None and dias < 0
                            else "Antes da primeira nota, complete Configurações, Nota fiscal, e envie o certificado.")
    try:
        cid = int(body.get("charge_id") or 0)
    except (TypeError, ValueError):
        cid = 0
    with db.tx() as c:
        ch = _cobranca(c, cid)
        problema = _impedimento(c, ch)
        if problema:
            raise HTTPException(404 if not ch else 409, problema)
        nid = _enfileirar(c, ch, "manual", _ambiente(cfg))
        log(c, "psi", _eu(), f"Pediu a nota fiscal do pagamento de {ch['nome']} ({logic.reais(ch['valor'])}).")
    n, st = _enviar(nid, avisar=False)
    aviso = "A Focus NFe não respondeu agora. A nota ficou na fila e sai sozinha em alguns minutos." if st == 0 else ""
    return {"nota": publica(n) if n else None, "aviso": aviso}


@router.post("/nfse/notas/{nid}/atualizar")
def atualizar(nid: int):
    """Asks Focus now (a note still processing, or a cancellation asked for); a queued one is sent."""
    _exigir_servidor()
    n = _nota(nid)
    if n["status"] == "fila":
        n = _enviar(nid, avisar=False)[0] or n
    elif n["status"] in ("processando", "autorizada"):
        n = _consultar(nid, avisar=False)[0]
    return publica(n)


@router.post("/nfse/notas/{nid}/cancelar")
def cancelar(nid: int, body: dict = Body(...)):
    _exigir_servidor()
    n = _nota(nid)
    if n["status"] != "autorizada":
        raise HTTPException(409, "Só uma nota autorizada pode ser cancelada.")
    just = _texto(body.get("justificativa"), 1000)
    if len(just) < JUSTIFICATIVA_MIN:
        raise HTTPException(422, f"Escreva o motivo do cancelamento com pelo menos {JUSTIFICATIVA_MIN} letras.")
    if len(just) > JUSTIFICATIVA_MAX:
        raise HTTPException(422, f"O motivo do cancelamento pode ter no máximo {JUSTIFICATIVA_MAX} letras.")
    token = _token(n["ambiente"])
    if not token:
        raise HTTPException(409, "A empresa não está cadastrada na Focus NFe. Envie o certificado em Configurações, Nota fiscal.")
    st, r = _http("DELETE", f"{BASES[n['ambiente']]}/v2/nfsen/{urllib.parse.quote(n['ref'])}", _cab(token), {"justificativa": just})
    if not _ok(st):
        _repassar(st, r, "A nota não foi cancelada.")
    if r.get("status") == "erro_cancelamento":
        raise HTTPException(422, ("A nota não foi cancelada. " + _mensagem(r)).strip())
    with db.tx() as c:
        c.execute("UPDATE notas_fiscais SET justificativa = ?, atualizado_em = ? WHERE id = ?", (just, iso(db.now()), nid))
        if r.get("status") == "cancelado":
            _aplicar(c, dict(n), r, avisar=False)
            log(c, "psi", _eu(), f"Cancelou a nota fiscal{' nº ' + n['numero'] if n['numero'] else ''} ({logic.reais(n['valor'])}).")
    n = _nota(nid)
    aviso = "" if n["status"] == "cancelada" else "O pedido de cancelamento foi para a Focus NFe. Use Atualizar em alguns minutos para conferir."
    return {"nota": publica(n), "aviso": aviso}


@router.get("/patients/{pid}/notas-fiscais")
def do_paciente(pid: int):
    """The patient's authorized notes (their own only), for the payments in the app."""
    auth.own_patient(pid)
    return [{"charge_id": n["charge_id"], "numero": n["numero"], "pdf": n["pdf"], "url": n["url"], "competencia": n["competencia"],
             "valor": n["valor"], "teste": n["ambiente"] != "producao"}
            for n in db.rows("SELECT * FROM notas_fiscais WHERE patient_id = ? AND status = 'autorizada' ORDER BY id DESC LIMIT 200", pid)]


@router.post("/nfse/aviso/{slug}")
async def aviso(slug: str, request: Request):
    """Focus' webhook: public, with the secret in the header. Applies the note's news and answers at once."""
    segredo = _segredo(slug)  # derived from the address the hook was registered with, an old one included
    if not segredo:
        raise HTTPException(404, "Não encontrado.")
    chave = f"nfse-aviso|{auth._ip(request)}"
    auth._limite(chave)
    if not hmac.compare_digest((request.headers.get(CABECALHO_AVISO) or "").encode(), segredo.encode()):
        auth._falhou(chave)
        raise HTTPException(401, "Aviso sem a senha combinada.")
    try:
        r = json.loads(await request.body() or b"{}")
    except ValueError:
        raise HTTPException(400, "O aviso não veio em JSON.") from None
    arq = central.caminho(slug)
    if isinstance(r, dict) and arq:
        await asyncio.to_thread(_aplicar_aviso, arq, r)
    return {"ok": True}

