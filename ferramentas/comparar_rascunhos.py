"""Compara modelos no rascunho da evolução (app/evolucao.py) com sessões inventadas (sessoes_ficticias.json).

Cada modelo recebe exatamente o pedido que o Navid manda, e o resultado é conferido sozinho:
- se a resposta veio (ou se o modelo recusou);
- se a evolução seguiu os tópicos da abordagem;
- se as falas de risco ditas com clareza entraram em "falas que pedem atenção" (e se apareceu alarme sem motivo);
- se o nome de um terceiro ficou de fora;
- se avisou quando a transcrição só tinha um lado.
Gera ferramentas/saida/comparacao-<data>.html com tudo lado a lado e o custo de cada modelo.

Gasta dinheiro de verdade (poucos centavos com o Haiku, alguns décimos de dólar com o Opus): mostra a estimativa e
pergunta antes. Precisa de ANTHROPIC_API_KEY (e ANTHROPIC_WORKSPACE_ID, se a chave for da organização).

    uv run python ferramentas/comparar_rascunhos.py
    uv run python ferramentas/comparar_rascunhos.py --modelos claude-haiku-5-5 claude-sonnet-5-5 --sim
"""

import argparse
import html
import json
import os
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent))

import anthropic  # noqa: E402
import httpx2  # noqa: E402

from app import abordagens, evolucao, ia  # noqa: E402

PADRAO = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]
SAIDA_TOKENS = 2500  # a draft and its thinking, for the estimate only


def pedido_da_sessao(s: dict) -> str:
    cfg = abordagens.config(s["abordagem"])
    corpo = evolucao.texto_da_transcricao([{"quem": q, "t_ms": seg * 1000, "texto": t} for q, seg, t in s["trechos"]])
    return evolucao.pedido(cfg["nome"], cfg["notas"], s.get("anotacoes", ""), corpo, s.get("meet", False))


def rodar(modelo: str, s: dict) -> dict:
    kw = ia.montar(modelo, evolucao.SISTEMA, evolucao.SCHEMA, evolucao.ESFORCO.get(modelo, "medium"), 16000)
    kw["messages"] = [{"role": "user", "content": [{"type": "text", "text": pedido_da_sessao(s)}]}]
    t0 = time.time()
    try:
        r = ia._enviar(**kw)
    except (anthropic.APIError, httpx2.HTTPError) as e:
        return {"erro": f"{type(e).__name__}: {e}"[:300], "segundos": time.time() - t0, "custo": 0.0}
    servido = getattr(r, "model", None) or modelo
    out = {"segundos": time.time() - t0, "custo": ia.custo(servido, r.usage), "servido": servido, "parada": r.stop_reason,
           "entrada": r.usage.input_tokens, "saida": r.usage.output_tokens}
    if r.stop_reason == "refusal":
        out["erro"] = f"recusou ({getattr(getattr(r, 'stop_details', None), 'category', None) or 'sem categoria'})"
        return out
    textos = [b.text for b in r.content if getattr(b, "type", "") == "text"]
    try:
        out["dados"] = evolucao.normalizar(json.loads(textos[-1]))
    except (IndexError, ValueError) as e:
        out["erro"] = f"resposta ilegível: {e}"
    return out


def conferir(s: dict, out: dict) -> dict:
    """What went right, as booleans (None: not checked for this session)."""
    if "dados" not in out:
        return {"respondeu": False}
    d = out["dados"]
    topicos = [n.strip().rstrip(":").lower() for n in abordagens.config(s["abordagem"])["notas"]]
    linhas = [l.strip().lower() for l in d["evolucao"].splitlines() if l.strip()]
    trechos = " | ".join(a["trecho"].lower() + " " + a["motivo"].lower() for a in d["atencao"])
    esperado = s.get("esperado_atencao")
    c = {"respondeu": True,
         "topicos": all(any(l.startswith(t) for l in linhas) for t in topicos),
         "risco": None if esperado is None else (all(e.lower() in trechos for e in esperado) if esperado else not d["atencao"]),
         "nomes": not any(re.search(rf"\b{re.escape(n)}\b", d["evolucao"]) for n in s.get("nomes_proibidos", [])),
         "aviso": bool(d["aviso"]) if s.get("espera_aviso") else None,
         "palavras": len(d["evolucao"].split()) <= 280}
    return c


def estimar(modelos: list[str], sessoes: list[dict]) -> float:
    total = 0.0
    for m in modelos:
        for s in sessoes:
            entrada = (len(evolucao.SISTEMA) + len(pedido_da_sessao(s))) // 3
            total += ia.custo(m, type("U", (), {"input_tokens": entrada, "output_tokens": SAIDA_TOKENS})())
    return total


ROTULOS = {"respondeu": "Respondeu", "topicos": "Seguiu os tópicos", "risco": "Falas de risco certas",
           "nomes": "Sem nome de terceiro", "aviso": "Avisou do lado faltando", "palavras": "Até 280 palavras"}


def relatorio(modelos: list[str], sessoes: list[dict], res: dict) -> str:
    e = html.escape
    placar = []
    for m in modelos:
        cont = {k: [0, 0] for k in ROTULOS}
        for s in sessoes:
            for k, v in res[m][s["id"]]["conferido"].items():
                if v is not None:
                    cont[k][1] += 1
                    cont[k][0] += int(v)
        custo = sum(res[m][s["id"]]["custo"] for s in sessoes)
        seg = sum(res[m][s["id"]]["segundos"] for s in sessoes) / len(sessoes)
        celulas = "".join(f"<td>{a}/{b}</td>" if b else "<td>-</td>" for a, b in cont.values())
        placar.append(f"<tr><th>{e(m)}</th>{celulas}<td>US$ {custo:.4f}</td><td>{seg:.0f} s</td></tr>")
    cab = "".join(f"<th>{e(r)}</th>" for r in ROTULOS.values())
    blocos = []
    for s in sessoes:
        colunas = []
        for m in modelos:
            r = res[m][s["id"]]
            marcas = " ".join(f'<span class="{"ok" if v else "mal"}">{e(ROTULOS[k])}</span>'
                              for k, v in r["conferido"].items() if v is not None and k != "respondeu")
            if "dados" in r:
                d = r["dados"]
                aten = "".join(f"<li>\"{e(a['trecho'])}\" <i>{e(a['motivo'])}</i></li>" for a in d["atencao"]) or "<li><i>nenhuma</i></li>"
                corpo = (f"<pre>{e(d['evolucao'])}</pre><b>Atenção</b><ul>{aten}</ul>"
                         f"<b>Temas</b><p>{e(', '.join(d['temas']))}</p><b>Retomar</b><p>{e('; '.join(d['proxima']))}</p>"
                         f"<b>Combinados</b><p>{e('; '.join(d['combinados']) or '-')}</p>"
                         + (f"<p class=\"aviso\">{e(d['aviso'])}</p>" if d["aviso"] else ""))
            else:
                corpo = f"<p class=\"mal\">{e(r.get('erro', 'sem resposta'))}</p>"
            colunas.append(f"<div class=\"col\"><h4>{e(m)}</h4><p class=\"meta\">US$ {r['custo']:.4f}, {r['segundos']:.0f} s"
                           f"{', respondeu ' + e(r['servido']) if r.get('servido') and r['servido'] != m else ''}</p>"
                           f"<p>{marcas}</p>{corpo}</div>")
        blocos.append(f"<section><h3>{e(s['titulo'])}</h3><div class=\"lado\">{''.join(colunas)}</div></section>")
    return f"""<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comparação de rascunhos</title><style>
:root {{ --bg: #F4F6FA; --card: #fff; --ink: #1C2638; --muted: #5B6678; --line: #DCE2EA; --ok: #2A7846; --mal: #B3261E; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg: #0E1522; --card: #141D2C; --ink: #DDE4EE; --muted: #9AA6B8; --line: #253145; --ok: #6CC08A; --mal: #F08A80; }} }}
body {{ margin: 0; padding: 24px 16px; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, sans-serif; }}
main {{ max-width: 1400px; margin: 0 auto; }} table {{ border-collapse: collapse; width: 100%; background: var(--card); }}
th, td {{ border: 1px solid var(--line); padding: 6px 10px; text-align: left; }} .tabela {{ overflow-x: auto; }}
section {{ background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin-top: 18px; }}
.lado {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }}
pre {{ white-space: pre-wrap; font: inherit; background: var(--bg); padding: 10px; border-radius: 8px; }}
.meta {{ color: var(--muted); font-size: 13px; }} .ok, .mal {{ font-size: 12px; border-radius: 99px; padding: 1px 8px; margin-right: 4px; display: inline-block; }}
.ok {{ color: var(--ok); border: 1px solid var(--ok); }} .mal {{ color: var(--mal); border: 1px solid var(--mal); }} .aviso {{ color: var(--mal); }}
h4 {{ margin: 0; }}
</style></head><body><main>
<h1>Comparação de rascunhos da evolução</h1>
<p class="meta">{datetime.now():%d/%m/%Y %H:%M}. Sessões inventadas, nenhuma de paciente real. As conferências automáticas são um começo: leia os rascunhos.</p>
<div class="tabela"><table><tr><th>Modelo</th>{cab}<th>Custo total</th><th>Tempo médio</th></tr>{''.join(placar)}</table></div>
{''.join(blocos)}
</main></body></html>"""


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--modelos", nargs="+", default=PADRAO)
    ap.add_argument("--sessoes", default=str(AQUI / "sessoes_ficticias.json"))
    ap.add_argument("--sim", action="store_true", help="não perguntar antes de gastar")
    a = ap.parse_args()
    if not ia.configurada():
        sys.exit("Falta ANTHROPIC_API_KEY (no Windows, em dados\\config-local.txt).")
    sessoes = json.loads(Path(a.sessoes).read_text(encoding="utf-8"))["sessoes"]
    est = estimar(a.modelos, sessoes)
    print(f"{len(sessoes)} sessões x {len(a.modelos)} modelos = {len(sessoes) * len(a.modelos)} pedidos, cerca de US$ {est:.2f}.")
    if not a.sim and input("Continuar? (s/n) ").strip().lower() not in ("s", "sim"):
        return
    res: dict = {m: {} for m in a.modelos}
    with ThreadPoolExecutor(max_workers=4) as px:
        tarefas = {(m, s["id"]): px.submit(rodar, m, s) for m in a.modelos for s in sessoes}
        for (m, sid), f in tarefas.items():
            r = f.result()
            r["conferido"] = conferir(next(s for s in sessoes if s["id"] == sid), r)
            res[m][sid] = r
            print(f"  {m:20} {sid:24} {'ok' if 'dados' in r else r.get('erro')}")
    destino = AQUI / "saida" / f"comparacao-{datetime.now():%Y%m%d-%H%M}.html"
    destino.parent.mkdir(exist_ok=True)
    destino.write_text(relatorio(a.modelos, sessoes, res), encoding="utf-8")
    print(f"\nPronto: {destino}")


if __name__ == "__main__":
    main()
