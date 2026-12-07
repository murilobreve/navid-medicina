"""Claude inside Navid. One place calls the model: it sends the request, keeps what each call cost (central.ia_uso,
shown in the admin area), holds each feature's requests (free and bought, central.conta_ia) and turns the API's
failures into words a psychologist reads.

ANTHROPIC_API_KEY turns it on. ANTHROPIC_WORKSPACE_ID is needed when the key is not tied to one workspace.
NAVID_IA_MODELO changes the model (Claude Sonnet 5.5 by default); a feature may ask for another one (app/evolucao.py).
On the models that have it, a request the model declines for safety is re-run by the API on a fallback model it picks
(server-side fallback, "default"): the psychologist gets an answer instead of an error."""

import json
import os
import re
import threading

import anthropic
import httpx2
from fastapi import HTTPException

from . import central, db

MODELO = os.environ.get("NAVID_IA_MODELO") or "claude-sonnet-5-5"
# US$ per million tokens: input, output, cache read, cache write (5 minutes)
PRECOS = {
    "claude-sonnet-5-5": (2.00, 10.00, 0.20, 2.50),
    "claude-opus-5-5": (4.00, 20.00, 0.20, 5.00),
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
}
# Haiku 5.5 has a second price card for prompts over 100,000 tokens
PRECOS_LONGOS = {"claude-haiku-5-5": (100_000, (0.50, 2.50, 0.05, 0.625))}
# the models that take the server-side fallback on a refusal ("default": the API picks the fallback by category)
COM_FALLBACK = {"claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-5", "claude-fable-5-1"}
BETA_FALLBACK = "server-side-fallback-2026-07-01"

_cliente: anthropic.Anthropic | None = None
_lock = threading.Lock()
_andando: set[str] = set()  # one request at a time per consultório: two clicks never spend two requests


# what carries patients' data (a session's transcript and notes, an import of the practice's records): off with
# NAVID_DADOS_NO_BRASIL=1 (db.so_no_brasil), since Claude runs outside the country. The site, the articles and the
# personalization carry only the psychologist's own material and stay on, and so do the calls that send only masked
# data (`mascarado`: the column titles and a few rows with initials and scrambled digits of an import, or its counts).
# A document's draft reads the record; importing one's own model of a document carries no patient (`mascarado`).
# The secretary reads the agenda, the names and the charges. The psychologist's notes in a file (manuscrito.py) are a
# record's content.
CLINICOS = {"sessao", "migracao", "migracao_extra", "documento", "secretaria", "manuscrito"}


def chave() -> str:
    """ANTHROPIC_API_KEY as it was meant: a secret set from a terminal often keeps quotes, spaces, a line break or even the
    "ANTHROPIC_API_KEY=" in front, and the API then answers 401."""
    k = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
    if k.upper().startswith("ANTHROPIC_API_KEY="):
        k = k.split("=", 1)[1].strip()
    return k.strip("\"'` ").strip()


def problema_chave() -> str | None:
    """What is wrong with the key, from its shape alone (the value itself never leaves the server)."""
    k = chave()
    if not k:
        return None
    if k.startswith("sk-ant-oat"):
        return "É o token de login do Claude (assinatura), não uma chave de API. Crie uma chave em console.anthropic.com, em API Keys."
    if k.startswith("sk-ant-admin"):
        return "É uma chave de administrador da Anthropic, que não faz pedidos à IA. Crie uma chave de API comum em console.anthropic.com."
    if not k.startswith("sk-ant-"):  # sk-ant-api03-, sk-ant-usr-: the API takes more than one kind
        return "Não parece uma chave da Anthropic: elas começam com sk-ant-."
    if re.search(r"[^A-Za-z0-9_-]", k):  # the dots of a masked key, an accent, a space in the middle
        return ("A chave guardada tem caracteres que não fazem parte de uma chave (como os pontinhos •••• de uma chave "
                "mascarada). Copie a chave inteira de onde ela foi criada e rode fly secrets set de novo.")
    if len(k) < 60:
        return "A chave guardada está curta demais: parece cortada. Copie a chave inteira e rode fly secrets set de novo."
    return None


def digital_chave() -> str:
    """Enough of the key to tell which one the server has, not enough to use it: its start, its end and its length."""
    k = chave()
    return f"{k[:14]}…{k[-4:]}, {len(k)} caracteres" if len(k) > 24 else f"{len(k)} caracteres"


def testar() -> dict:
    """A request that costs nothing (the list of models), to tell a key that works from one the API refuses."""
    try:
        _client().models.list(limit=1)
        return {"ok": True, "texto": "A chave funciona."}
    except anthropic.AuthenticationError:
        return {"ok": False, "texto": (problema_chave() or "A Anthropic recusou a chave (401): confira em console.anthropic.com se "
                "ela está ativa e copie de novo, sem aspas.") + f" O servidor tem: {digital_chave()}."}
    except anthropic.PermissionDeniedError:
        return {"ok": False, "texto": "A chave não tem permissão (403): confira o workspace dela em console.anthropic.com."}
    except anthropic.APIStatusError as e:
        return {"ok": False, "texto": f"A Anthropic respondeu {e.status_code}. Tente de novo daqui a pouco."}
    except (anthropic.APIConnectionError, anthropic.APITimeoutError):
        return {"ok": False, "texto": "O servidor não conseguiu falar com a Anthropic agora."}


def clinica_desligada() -> bool:
    return db.so_no_brasil()


def configurada(recurso: str | None = None, mascarado: bool = False) -> bool:
    if recurso in CLINICOS and not mascarado and clinica_desligada():
        return False
    return bool(chave())


def _client() -> anthropic.Anthropic:
    global _cliente
    with _lock:
        if _cliente is None:
            # streamed (below), so a long answer never hits a read timeout; a retry only before anything came back
            _cliente = anthropic.Anthropic(api_key=chave(), timeout=anthropic.Timeout(600.0, connect=10.0), max_retries=2)
        return _cliente


def _enviar(**kw):
    """The one call to the API (tests replace it). Streamed: with images, thinking and reading the old site, one
    answer can take minutes, and a stream keeps the connection busy instead of waiting in silence."""
    if kw.get("model") in COM_FALLBACK:
        with _client().beta.messages.stream(**kw, betas=[BETA_FALLBACK], fallbacks="default") as s:
            return s.get_final_message()
    with _client().messages.stream(**kw) as s:
        return s.get_final_message()


def custo(modelo: str, uso) -> float:
    p = PRECOS.get(modelo, PRECOS["claude-sonnet-5-5"])
    n = lambda k: int(getattr(uso, k, 0) or 0)
    if modelo in PRECOS_LONGOS:
        limite, longo = PRECOS_LONGOS[modelo]
        if n("input_tokens") + n("cache_read_input_tokens") + n("cache_creation_input_tokens") > limite:
            p = longo
    um_hora = min(n("cache_1h"), n("cache_creation_input_tokens"))  # written to the 1-hour cache: twice the input's price
    return (n("input_tokens") * p[0] + n("output_tokens") * p[1] + n("cache_read_input_tokens") * p[2]
            + (n("cache_creation_input_tokens") - um_hora) * p[3] + um_hora * p[0] * 2) / 1_000_000


def _somar(total: dict, uso) -> None:
    for k in ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"):
        total[k] = total.get(k, 0) + int(getattr(uso, k, 0) or 0)
    cc = getattr(uso, "cache_creation", None)
    um_hora = cc.get("ephemeral_1h_input_tokens") if isinstance(cc, dict) else getattr(cc, "ephemeral_1h_input_tokens", 0)
    total["cache_1h"] = total.get("cache_1h", 0) + int(um_hora or 0)


def _juntar(textos: list[str], anuncios: set[int]) -> str:
    """The answer from every round's words, without the ones that only announced a lookup (when others remain)."""
    resto = [t for i, t in enumerate(textos) if i not in anuncios]
    return "\n\n".join(resto if resto else textos)


def _com_cache(msgs: list) -> list:
    """The messages with a cache breakpoint on the last block: the next round of the same turn reads it all back from
    the cache (a tenth of the price) instead of paying for it again."""
    if not msgs or not isinstance(msgs[-1], dict):
        return msgs
    ult = msgs[-1]
    blocos = [{"type": "text", "text": ult["content"]}] if isinstance(ult["content"], str) else list(ult["content"])
    if not blocos or not isinstance(blocos[-1], dict):
        return msgs
    blocos[-1] = {**blocos[-1], "cache_control": {"type": "ephemeral"}}
    return msgs[:-1] + [{**ult, "content": blocos}]


class Recusou(HTTPException):
    """The model declined the request for safety (stop_reason "refusal"), even after any server-side fallback."""


COMPRAR = "Compre mais em Configurações, Uso da IA."  # a member of the team reads who buys instead (creditos.sem_cota)


class SemCota(HTTPException):
    """No requests left of a feature: a 402 that names it ({"detail", "cota"}: app/creditos.py), so the screen offers
    to buy more instead of asking again who is logged in (the plan's 402)."""

    def __init__(self, recurso: str, mensagem: str):
        super().__init__(402, mensagem)
        self.recurso = recurso


class _Uso:
    def __init__(self, d: dict):
        self.__dict__.update(d)


def gerar_json(slug: str, recurso: str, sistema: str, conteudo: list, schema: dict, *, ferramentas: list | None = None,
               esforco: str = "medium", max_tokens: int = 16000, modelo: str | None = None, por_mes: int | None = None,
               se_recusar: str | None = None, esforco_reserva: str | None = None, mascarado: bool = False) -> dict:
    """Ask the model for one JSON object that follows `schema` (structured outputs). Raises HTTPException with a
    message for the screen when it can't; a request that fails does not count against the quota. Every feature has
    its free requests and the ones bought (central.conta_ia), except the helper calls in central.SEM_COTA_IA. `por_mes`:
    the feature's free requests in a calendar month, when the caller sets its own. `se_recusar`: the model that gets
    the same request when the first one declines it (for a model with no server-side fallback)."""
    if recurso in CLINICOS and not mascarado and clinica_desligada():
        raise HTTPException(503, "Neste servidor a IA não lê dados de pacientes: eles não saem do Brasil.")
    if not configurada():
        raise HTTPException(503, "A IA ainda não foi ligada neste servidor. Fale com a equipe do Navid.")
    if recurso not in central.SEM_COTA_IA:
        c = central.conta_ia(slug, recurso, por_mes)
        if c["restantes"] <= 0:
            quando = "deste mês " if c["periodo"] == "mes" else ""
            raise SemCota(recurso, f"Os pedidos de IA {quando}{c['para']} acabaram. {COMPRAR}")
        central.fixar_gratis_ia(slug, recurso, c["gratis"])  # this month keeps its free count when the setting changes later
    chave = f"{slug}:{recurso}"
    with _lock:
        if chave in _andando:
            raise HTTPException(409, "Já tem um pedido sendo feito. Espere ele terminar.")
        _andando.add(chave)
    try:
        try:
            return _gerar(slug, recurso, sistema, conteudo, schema, ferramentas, esforco, max_tokens, modelo or MODELO)
        except Recusou:
            if not se_recusar or se_recusar == (modelo or MODELO):
                raise
            return _gerar(slug, recurso, sistema, conteudo, schema, ferramentas, esforco_reserva or esforco, max_tokens, se_recusar)
    finally:
        with _lock:
            _andando.discard(chave)


def montar(modelo: str, sistema: str, schema: dict, esforco: str, max_tokens: int, ferramentas: list | None = None) -> dict:
    """The request's fixed part, without the messages (also used by ferramentas/comparar_rascunhos.py)."""
    kw = {"model": modelo, "max_tokens": max_tokens, "system": sistema,
          "output_config": {"effort": esforco, "format": {"type": "json_schema", "schema": schema}}}
    if os.environ.get("ANTHROPIC_WORKSPACE_ID"):
        kw["workspace_id"] = os.environ["ANTHROPIC_WORKSPACE_ID"]
    if ferramentas:
        kw["tools"] = ferramentas
    return kw


def _gerar(slug, recurso, sistema, conteudo, schema, ferramentas, esforco, max_tokens, modelo) -> dict:
    kw = montar(modelo, sistema, schema, esforco, max_tokens, ferramentas)
    mensagens = [{"role": "user", "content": conteudo}]
    total: dict = {}

    servido = [modelo]  # the model that answered: another one when the fallback ran

    def falhou(status: int, msg: str, erro: str, tipo=HTTPException):
        central.registrar_ia(slug, recurso, servido[0], total.get("input_tokens", 0), total.get("output_tokens", 0),
                             total.get("cache_read_input_tokens", 0), total.get("cache_creation_input_tokens", 0),
                             custo(servido[0], _Uso(total)), ok=False, erro=erro)
        return tipo(status, msg)

    r = None
    for _ in range(4):  # a server tool (reading the old site) may pause the turn: send it back to continue
        try:
            r = _enviar(**kw, messages=mensagens)
        except anthropic.AuthenticationError as e:
            raise falhou(502, "A chave da IA foi recusada. Avise a equipe do Navid.", f"auth: {e}")
        except anthropic.PermissionDeniedError as e:
            raise falhou(502, "A chave da IA não tem permissão para esse pedido. Avise a equipe do Navid.", f"permissao: {e}")
        except anthropic.RateLimitError as e:
            raise falhou(429, "A IA está com muitos pedidos agora. Tente de novo em um minuto.", f"limite: {e}")
        except anthropic.BadRequestError as e:
            raise falhou(502, "A IA não aceitou esse pedido. Tente com menos imagens ou outras imagens.", f"pedido: {e}")
        except anthropic.APIStatusError as e:
            raise falhou(502, "A IA está fora do ar agora. Tente de novo daqui a pouco.", f"status {e.status_code}: {e}")
        except (anthropic.APIConnectionError, anthropic.APITimeoutError, httpx2.HTTPError) as e:
            # httpx2: the connection dropped while the stream was being read (the SDK's retries only cover its start)
            raise falhou(504, "Não deu para falar com a IA agora. Tente de novo daqui a pouco.", f"conexao: {e}")
        _somar(total, r.usage)
        servido[0] = getattr(r, "model", None) or modelo
        if r.stop_reason != "pause_turn":
            break
        mensagens = mensagens + [{"role": "assistant", "content": r.content}]
    if r.stop_reason == "refusal":
        categoria = getattr(getattr(r, "stop_details", None), "category", None)
        raise falhou(422, "A IA não quis seguir com esse material. " + ("Tente com outras imagens ou outro texto." if recurso == "personalizacao"
                                                                        else "Desta vez, escreva sem o rascunho."),
                     f"recusa: {categoria}" if categoria else "recusa", Recusou)
    if r.stop_reason == "max_tokens":
        raise falhou(502, "A resposta da IA ficou longa demais. Tente de novo com menos material.", "max_tokens")
    textos = [b.text for b in r.content if getattr(b, "type", "") == "text"]
    try:
        dados = json.loads(textos[-1])
        if not isinstance(dados, dict):
            raise ValueError("não é um objeto")
    except (IndexError, ValueError) as e:
        raise falhou(502, "A IA respondeu num formato que não deu para ler. Tente de novo.", f"json: {e}")
    central.registrar_ia(slug, recurso, servido[0], total.get("input_tokens", 0), total.get("output_tokens", 0),
                         total.get("cache_read_input_tokens", 0), total.get("cache_creation_input_tokens", 0),
                         custo(servido[0], _Uso(total)), ok=True)
    return dados


def _erro_da_api(e: Exception) -> tuple[int, str, str] | None:
    """An API failure as (status, what the screen says, what the admin area keeps); None: not the API's."""
    if isinstance(e, anthropic.AuthenticationError):
        return 502, "A chave da IA foi recusada. Avise a equipe do Navid.", f"auth: {e}"
    if isinstance(e, anthropic.PermissionDeniedError):
        return 502, "A chave da IA não tem permissão para esse pedido. Avise a equipe do Navid.", f"permissao: {e}"
    if isinstance(e, anthropic.RateLimitError):
        return 429, "A IA está com muitos pedidos agora. Tente de novo em um minuto.", f"limite: {e}"
    if isinstance(e, anthropic.BadRequestError):
        return 502, "A IA não aceitou esse pedido. Tente de novo com outras palavras.", f"pedido: {e}"
    if isinstance(e, anthropic.APIStatusError):
        return 502, "A IA está fora do ar agora. Tente de novo daqui a pouco.", f"status {e.status_code}: {e}"
    if isinstance(e, (anthropic.APIConnectionError, anthropic.APITimeoutError, httpx2.HTTPError)):
        return 504, "Não deu para falar com a IA agora. Tente de novo daqui a pouco.", f"conexao: {e}"
    return None


def conversar(slug: str, recurso: str, sistema: list, mensagens: list, ferramentas: list, executar, *, modelo: str,
              esforco: str = "medium", max_tokens: int = 8000, voltas: int = 8, trava: str | None = None,
              terminais=frozenset(), cache_turno: bool = False, pensar: bool = True, narracao=None) -> str:
    """One turn of a conversation that uses tools (app/secretaria.py): the model asks for tools, `executar(nome,
    entrada)` answers each one ((texto, erro)), until it writes its answer. The whole turn is one request of the
    feature, whatever it looked up; what each call cost is kept once, summed. Returns the answer's text: what it wrote
    in every round (words written beside a tool call are part of the answer too).

    `terminais`: tools that end the work (a card prepared, a button), a set of names or `f(nome, entrada) -> bool`: a
    round that calls only these, all answered without error, ends the turn there, with the words that came with them;
    the round that would only say "prepared" is never paid. `cache_turno`: each round marks its last block for the prompt cache, so the next round of the same
    turn reads what came before at a tenth of the price. `pensar=False` turns the model's thinking off (Haiku 5.5 takes it
    at effort "high" or below): for routine work, the thinking was most of what each round wrote. `narracao(texto)`:
    whether words written beside lookups only announce them ("Vou procurar..."): those are left out when a later round
    wrote the answer."""
    if recurso in CLINICOS and clinica_desligada():
        raise HTTPException(503, "Neste servidor a IA não lê dados de pacientes: eles não saem do Brasil.")
    if not configurada():
        raise HTTPException(503, "A IA ainda não foi ligada neste servidor. Fale com a equipe do Navid.")
    c = central.conta_ia(slug, recurso)
    if c["restantes"] <= 0:
        raise SemCota(recurso, f"Os pedidos de IA deste mês {c['para']} acabaram. {COMPRAR}")
    central.fixar_gratis_ia(slug, recurso, c["gratis"])
    chave_trava = trava or f"{slug}:{recurso}"
    with _lock:
        if chave_trava in _andando:
            raise HTTPException(409, "Ainda estou respondendo a mensagem anterior. Espere um instante.")
        _andando.add(chave_trava)
    terminal = terminais if callable(terminais) else (lambda nome, _e: nome in terminais)
    kw = {"model": modelo, "max_tokens": max_tokens, "system": sistema, "tools": ferramentas, "output_config": {"effort": esforco}}
    if not pensar:
        kw["thinking"] = {"type": "disabled"}
    if os.environ.get("ANTHROPIC_WORKSPACE_ID"):
        kw["workspace_id"] = os.environ["ANTHROPIC_WORKSPACE_ID"]
    total: dict = {}
    servido = [modelo]

    def guardar(ok: bool, erro: str = "") -> None:
        central.registrar_ia(slug, recurso, servido[0], total.get("input_tokens", 0), total.get("output_tokens", 0),
                             total.get("cache_read_input_tokens", 0), total.get("cache_creation_input_tokens", 0),
                             custo(servido[0], _Uso(total)), ok=ok, erro=erro)

    try:
        msgs = list(mensagens)
        r = None
        textos: list[str] = []
        anuncios: set[int] = set()  # the indexes in textos of words that only announced a lookup
        for _ in range(voltas):
            try:
                r = _enviar(**kw, messages=_com_cache(msgs) if cache_turno else msgs)
            except Exception as e:  # noqa: BLE001 - only the API's own failures are turned into words; the rest goes up
                falha = _erro_da_api(e)
                if not falha:
                    raise
                guardar(False, falha[2])
                raise HTTPException(falha[0], falha[1]) from None
            _somar(total, r.usage)
            servido[0] = getattr(r, "model", None) or modelo
            desta = [b.text.strip() for b in r.content if getattr(b, "type", "") == "text" and (b.text or "").strip()]
            primeiro = len(textos)
            textos += desta
            if r.stop_reason != "tool_use":
                break
            # the answer as it came (thinking blocks included, unchanged), then every tool's result in one message
            msgs.append({"role": "assistant", "content": r.content})
            resultados, finais, falhou = [], [], False
            for b in r.content:
                if getattr(b, "type", "") != "tool_use":
                    continue
                entrada = b.input if isinstance(b.input, dict) else {}
                texto, erro = executar(b.name, entrada)
                resultados.append({"type": "tool_result", "tool_use_id": b.id, "content": texto, **({"is_error": True} if erro else {})})
                finais.append(terminal(b.name, entrada))
                falhou = falhou or erro
            msgs.append({"role": "user", "content": resultados})
            if finais and not falhou and all(finais):
                guardar(True)
                return _juntar(textos, anuncios)  # empty: the caller says something that fits
            if narracao and not any(finais):
                anuncios |= {i for i in range(primeiro, len(textos)) if narracao(textos[i])}
        if r is None or r.stop_reason == "tool_use":
            guardar(False, "voltas")
            return "Essa ficou comprida demais para mim. Pode me pedir por partes?"
        if r.stop_reason == "refusal":
            guardar(False, "recusa")
            return "Não consigo ajudar com isso. Posso cuidar da agenda, dos pacientes, das cobranças e das configurações do Navid."
        guardar(r.stop_reason != "max_tokens", "max_tokens" if r.stop_reason == "max_tokens" else "")
        return _juntar(textos, anuncios)  # empty: the caller says something that fits
    finally:
        with _lock:
            _andando.discard(chave_trava)
