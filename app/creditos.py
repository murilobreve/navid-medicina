"""AI requests: what each feature gives for free, and extra requests bought by Pix (the cost of the AI plus the
margin), confirmed by Navid's team.

The counting lives in central (conta_ia, cota, preco_ia): one row per request in ia_uso, the confirmed purchases in
ia_compras, what the team gave in ia_dados and the free count each month had in ia_gratis. The psychologist sees
requests and reais; tokens and dollars stay in the admin area. The payment is the plan's: Navid's static Pix,
"Já paguei", and the team confirms it."""

import os
import re

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import JSONResponse

from . import auth, central, db, ia, plano

router = APIRouter(prefix="/api")


async def sem_cota(request: Request, exc: ia.SemCota) -> JSONResponse:
    """ia.SemCota's answer (installed in app/main.py): the feature goes with the message, so the screen opens the
    purchase of that feature instead of asking again who is logged in, as the plan's 402 does. Buying is the
    psychologist's: a member of the team reads who to ask (Configurações, Uso da IA is not on their screen)."""
    u = auth.eu()
    detalhe = exc.detail.replace(ia.COMPRAR, "Peça ao(à) responsável pela clínica para comprar mais.") if u and u["papel"] == "equipe" else exc.detail
    return JSONResponse({"detail": detalhe, "cota": exc.recurso}, status_code=402)


def reais(v: float) -> str:
    """"R$ 1.234,50"."""
    return "R$ " + f"{v:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")


def _slug() -> str:
    return auth.eu()["slug"]


def _compras(slug: str) -> list[dict]:
    rs = central._q("SELECT id, recurso, qtd, valor, status, informado_em, resolvido_em, observacao FROM ia_compras "
                    "WHERE slug = ? ORDER BY id DESC LIMIT 60", slug)
    return [{**dict(r), "nome": central.recurso_ia(r["recurso"])["nome"]} for r in rs]


@router.get("/ia/cotas")
def cotas():
    """Every feature's requests, and how to pay for more (Navid's Pix, or the team's WhatsApp when there is no key)."""
    slug = _slug()
    return {"ia": ia.configurada(), "recursos": {r: central.cota(slug, r) for r in central.recursos_ia(slug)},
            "pix": plano._pix(), "suporte": re.sub(r"\D", "", os.environ.get("NAVID_SUPORTE_WHATSAPP") or ""), "slug": slug,
            "compra": central.cobranca()}   # the test phase: no purchase, only the free requests


@router.get("/ia/compras")
def compras():
    return {"compras": _compras(_slug())}


@router.post("/ia/compras")
def comprar(body: dict = Body(...)):
    """"Já paguei": the psychologist says the Pix of a package went out. One purchase waits per feature."""
    slug = _slug()
    if not central.cobranca():
        raise HTTPException(403, "Na fase de testes não há compra de pedidos. Fale com a equipe do Navid para liberar mais.")
    recurso = str(body.get("recurso") or "")
    if recurso not in central.recursos_ia(slug):
        raise HTTPException(422, "Escolha para qual parte da IA são os pedidos.")
    r = central.recurso_ia(recurso)
    q = body.get("qtd")  # a whole number of requests: 5.5 or true are not a package
    qtd = q if isinstance(q, int) and not isinstance(q, bool) else int(q) if isinstance(q, str) and q.strip().isdigit() else 0
    if qtd not in r["pacotes"]:
        raise HTTPException(422, f"Escolha um dos pacotes: {', '.join(map(str, r['pacotes']))} pedidos.")
    valor = round(qtd * central.preco_ia(recurso), 2)
    obs = str(body.get("observacao") or "").strip()
    if body.get("valor") is not None:
        # the Pix was made with the price on the screen. It holds still all day, but midnight or a new exchange rate
        # or margin changes it at once: whoever already paid is not turned away, when this consultório's screen really
        # showed that price in the last days (central.cota keeps them). The value paid is kept, with a note for the team
        # to check in the statement. A value no screen showed is refused
        try:
            visto = round(float(body["valor"]), 2)
        except (TypeError, ValueError, OverflowError):
            visto = -1.0
        if abs(visto - valor) >= 0.005:
            dia = central.preco_visto_ia(slug, recurso, qtd, visto)
            if not dia:
                raise HTTPException(409, f"O preço desse pacote agora é {reais(valor)}. Confira o valor antes de pagar.")
            obs = (f"Pago pelo preço que a tela mostrou em {dia[8:10]}/{dia[5:7]}. Na hora do aviso, o pacote custava {reais(valor)}. "
                   f"{obs}").strip()
        valor = visto
    if central.compra_pendente_ia(slug, recurso) or central.informar_compra_ia(slug, recurso, qtd, valor, obs) is None:
        raise HTTPException(409, "Você já avisou uma compra desses pedidos. A equipe confirma em até 1 dia útil.")
    with db.tx() as c:
        db.log(c, "psi", auth.eu()["nome"], f"Avisou a compra de {qtd} {'pedido' if qtd == 1 else 'pedidos'} de IA {r['para']} ({reais(valor)}).")
    return {"cota": central.cota(slug, recurso), "compras": _compras(slug)}
