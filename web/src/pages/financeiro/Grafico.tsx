/** "Entradas, saídas e saldo": one column per day (or week), money in going up and money out going down from the same
 *  zero, what is still expected hatched, and the period's running result as a line on the same axis in reais. From
 *  today on the line is dashed: it adds what is expected to come in and go out. */
import { useEffect, useId, useRef, useState } from "react";
import { DIAS, DIAS_CURTOS, dm, monthShort, parse } from "../../lib/format";
import type { DiaFluxo, SemanaFluxo } from "../../lib/types";
import { reais } from "./comum";

export interface GrupoFluxo {
  chave: string; rotulo: string; titulo: string; de: string; ate: string;
  entrou: number; saiu: number; previsto_entrar: number; previsto_sair: number; acumulado: number; projetado: number | null;
}

/** The days of a week or month as the chart's groups ("seg. 5" in a week, "5" in a month). */
export function gruposDias(dias: DiaFluxo[], mes: boolean): GrupoFluxo[] {
  return dias.map((d) => {
    const x = parse(d.data);
    return { ...d, chave: d.data, de: d.data, ate: d.data, rotulo: mes ? String(x.getDate()) : `${DIAS_CURTOS[x.getDay()]} ${x.getDate()}`,
      titulo: `${DIAS[x.getDay()]}, ${dm(d.data)}` };
  });
}
/** The weeks of a month ("5 a 11"). */
export function gruposSemanas(semanas: SemanaFluxo[]): GrupoFluxo[] {
  return semanas.map((s) => {
    const a = parse(s.de), b = parse(s.ate);
    const rotulo = s.de === s.ate ? String(a.getDate()) : `${a.getDate()} a ${b.getDate()}`;
    return { ...s, chave: s.semana, rotulo, titulo: s.de === s.ate ? `${a.getDate()} de ${monthShort(a.getMonth())}` : `${rotulo} de ${monthShort(b.getMonth())}` };
  });
}

function useLargura<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Round ticks from below the smallest value (the outgoings go under zero) to above the largest. */
function escala(min: number, max: number) {
  const span = Math.max(max - min, 1);
  const bruto = span / 4;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto) ?? 10 * mag;
  const lo = Math.floor(min / passo) * passo, hi = Math.max(lo + passo, Math.ceil(max / passo) * passo);
  return { lo, hi, ticks: Array.from({ length: Math.round((hi - lo) / passo) + 1 }, (_, i) => lo + i * passo) };
}
const compacto = (v: number) => {
  const a = Math.abs(v);
  return `${v < 0 ? "-" : ""}R$ ${a >= 1000 ? `${(a / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : Math.round(a)}`;
};

/** A column with its outer end rounded (the data end) and the end on the axis square. */
function coluna(x: number, y0: number, w: number, h: number, cima: boolean, redondo: boolean) {
  if (h <= 0) return "";
  const r = redondo ? Math.min(4, w / 2, h) : 0;
  if (cima) return `M${x},${y0 + h}V${y0 + r}Q${x},${y0} ${x + r},${y0}H${x + w - r}Q${x + w},${y0} ${x + w},${y0 + r}V${y0 + h}Z`;
  return `M${x},${y0}V${y0 + h - r}Q${x},${y0 + h} ${x + r},${y0 + h}H${x + w - r}Q${x + w},${y0 + h} ${x + w},${y0 + h - r}V${y0}Z`;
}

type Linha = { cor?: string; traco?: boolean; valor: string; nome: string };

export function GraficoFluxo({ grupos, hoje, previstos, compacto: pequeno, titulo }: {
  grupos: GrupoFluxo[]; hoje: string; previstos: boolean; compacto?: boolean; titulo: string;
}) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const caixa = useRef<HTMLDivElement>(null);
  const [dica, setDica] = useState<{ x: number; y: number; i: number } | null>(null);
  const [tabela, setTabela] = useState(false);
  const uid = useId().replace(/:/g, "");
  const n = grupos.length;
  // which groups are past (solid line) and which come from today on (dashed, with what is expected)
  const iHoje = grupos.findIndex((g) => g.de <= hoje && hoje <= g.ate);
  const ultimoReal = iHoje >= 0 ? iHoje : grupos.length && grupos[0].de > hoje ? -1 : n - 1;
  const temProjecao = previstos && ultimoReal < n - 1;
  const saldoDe = (i: number) => (i <= ultimoReal || !temProjecao ? grupos[i].acumulado : grupos[i].projetado ?? grupos[i].acumulado);

  const H = pequeno ? 210 : 260, esq = 62, dir = 14, topo = 18, base = 28;
  const valores = grupos.flatMap((g, i) => [g.entrou + (previstos ? g.previsto_entrar : 0), -(g.saiu + (previstos ? g.previsto_sair : 0)), saldoDe(i)]);
  const { lo, hi, ticks } = escala(Math.min(0, ...valores), Math.max(0, ...valores));
  const area = Math.max(0, w - esq - dir), banda = n ? area / n : 0;
  const y = (v: number) => topo + (H - topo - base) * ((hi - v) / (hi - lo));
  const larg = Math.max(2, Math.min(24, banda * 0.62));
  const cx = (i: number) => esq + banda * i + banda / 2;
  const passoRotulo = Math.max(1, Math.ceil((pequeno ? 40 : 34) / Math.max(banda, 1)));

  const pontos = (de: number, ate: number) => grupos.slice(de, ate + 1).map((_, k) => `${k ? "L" : "M"}${cx(de + k).toFixed(1)},${y(saldoDe(de + k)).toFixed(1)}`).join("");
  const solida = ultimoReal >= 0 ? pontos(0, ultimoReal) : "";
  const tracejada = temProjecao ? pontos(Math.max(0, ultimoReal), n - 1) : "";
  const fim = n - 1;
  // the line's last value, written beside its point on the side the line does not come from (it would cross the text)
  const iRotulo = temProjecao ? fim : Math.max(0, ultimoReal);
  const desce = iRotulo > 0 && saldoDe(iRotulo - 1) > saldoDe(iRotulo);
  const yRotulo = n ? Math.min(H - base - 4, Math.max(topo + 10, y(saldoDe(iRotulo)) + (desce ? 20 : -10))) : 0;
  const linhas = (i: number): Linha[] => {
    const g = grupos[i];
    const l: Linha[] = [{ cor: "var(--viz-1)", nome: "entrou", valor: reais(g.entrou) }];
    if (previstos && g.previsto_entrar) l.push({ cor: "var(--viz-1)", traco: true, nome: "a entrar", valor: reais(g.previsto_entrar) });
    l.push({ cor: "var(--viz-2)", nome: "saiu", valor: reais(g.saiu) });
    if (previstos && g.previsto_sair) l.push({ cor: "var(--viz-2)", traco: true, nome: "a pagar", valor: reais(g.previsto_sair) });
    l.push({ cor: "var(--ink)", nome: i > ultimoReal && temProjecao ? "saldo do período previsto" : "saldo do período", valor: reais(saldoDe(i)) });
    return l;
  };
  const mostrar = (i: number) => (e: React.PointerEvent | React.FocusEvent) => {
    const box = caixa.current?.getBoundingClientRect();
    if (!box) return;
    const alvo = (e.target as Element).getBoundingClientRect();
    const px = "clientX" in e ? e.clientX : alvo.left + alvo.width / 2;
    const py = "clientY" in e ? e.clientY : alvo.top + 20;
    setDica({ x: px - box.left, y: py - box.top, i });
  };

  return (
    <div className="g-grafico fin-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && n > 0 && (
          <svg width={w} height={H} role="img" aria-label={titulo}>
            <defs>
              {(["viz-1", "viz-2"] as const).map((c) => (
                <pattern key={c} id={`${uid}-${c}`} patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(45)">
                  <rect width="5" height="5" style={{ fill: `color-mix(in oklab, var(--${c}) 22%, var(--surface))` }} />
                  <line x1="0" y1="0" x2="0" y2="5" style={{ stroke: `var(--${c})`, strokeWidth: 2 }} />
                </pattern>
              ))}
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{compacto(t)}</text>
              </g>
            ))}
            {iHoje >= 0 && n > 1 && (
              <g className="fin-hoje" aria-hidden>
                <line x1={cx(iHoje)} x2={cx(iHoje)} y1={topo - 6} y2={H - base} />
                <text x={cx(iHoje)} y={topo - 8} textAnchor="middle">hoje</text>
              </g>
            )}
            {grupos.map((g, i) => {
              const x = cx(i) - larg / 2, zero = y(0);
              const pe = previstos ? g.previsto_entrar : 0, ps = previstos ? g.previsto_sair : 0;
              // money in: what came (solid) then, 2px above, what is expected (hatched); the outer one rounded
              const hE = g.entrou > 0 ? Math.max(1, zero - y(g.entrou) - 1) : 0;
              const hPE = pe > 0 ? Math.max(1, y(g.entrou) - y(g.entrou + pe) - (hE ? 2 : 1)) : 0;
              const hS = g.saiu > 0 ? Math.max(1, y(-g.saiu) - zero - 1) : 0;
              const hPS = ps > 0 ? Math.max(1, y(-g.saiu - ps) - y(-g.saiu) - (hS ? 2 : 1)) : 0;
              return (
                <g key={g.chave}>
                  {hE > 0 && <path d={coluna(x, zero - 1 - hE, larg, hE, true, !hPE)} fill="var(--viz-1)" />}
                  {hPE > 0 && <path d={coluna(x, zero - 1 - hE - (hE ? 2 : 0) - hPE, larg, hPE, true, true)} fill={`url(#${uid}-viz-1)`} />}
                  {hS > 0 && <path d={coluna(x, zero + 1, larg, hS, false, !hPS)} fill="var(--viz-2)" />}
                  {hPS > 0 && <path d={coluna(x, zero + 1 + hS + (hS ? 2 : 0), larg, hPS, false, true)} fill={`url(#${uid}-viz-2)`} />}
                  {i % passoRotulo === 0 && <text x={cx(i)} y={H - 9} textAnchor="middle" className={`g-eixo ${g.de <= hoje && hoje <= g.ate ? "fin-eixo-hoje" : ""}`}>{g.rotulo}</text>}
                </g>
              );
            })}
            <line x1={esq} x2={w - dir} y1={y(0)} y2={y(0)} className="g-base" />
            {solida && <path d={solida} className="fin-linha" />}
            {tracejada && <path d={tracejada} className="fin-linha proj" />}
            {ultimoReal >= 0 && <circle cx={cx(ultimoReal)} cy={y(saldoDe(ultimoReal))} r={4} className="fin-ponto" />}
            {temProjecao && <circle cx={cx(fim)} cy={y(saldoDe(fim))} r={4} className="fin-ponto proj" />}
            {(solida || tracejada) && <text x={cx(iRotulo) + (iRotulo > n / 2 ? -8 : 8)} y={yRotulo} textAnchor={iRotulo > n / 2 ? "end" : "start"} className="fin-rotulo">{compacto(saldoDe(iRotulo))}</text>}
            {grupos.map((g, i) => (
              <rect key={g.chave} x={esq + banda * i} y={topo} width={banda} height={H - topo - base} fill="transparent" className="g-alvo"
                tabIndex={0} onPointerMove={mostrar(i)} onPointerLeave={() => setDica(null)} onFocus={mostrar(i)} onBlur={() => setDica(null)}
                aria-label={`${g.titulo}: ${linhas(i).map((l) => `${l.nome} ${l.valor}`).join(", ")}`} />
            ))}
          </svg>
        )}
      </div>
      <div className="g-legenda">
        <span><i style={{ background: "var(--viz-1)" }} />Entradas</span>
        <span><i style={{ background: "var(--viz-2)" }} />Saídas</span>
        {previstos && <span><i className="fin-hachura" />Previsto</span>}
        <span><i className="fin-traco" />Saldo do período</span>
        {temProjecao && <span><i className="fin-traco proj" />Com o previsto</span>}
        <button type="button" className="linkish small" onClick={() => setTabela(!tabela)} aria-expanded={tabela}>{tabela ? "Esconder a tabela" : "Ver em tabela"}</button>
      </div>
      {dica && (
        <div className="g-dica" role="status" style={{ left: Math.max(0, Math.min(dica.x + 12, (caixa.current?.clientWidth ?? 0) - 200)), top: Math.max(dica.y - 12, 0) }}>
          <span className="t">{grupos[dica.i].titulo}</span>
          {linhas(dica.i).map((l) => <span key={l.nome} className="r"><i style={{ background: l.cor, opacity: l.traco ? 0.45 : 1 }} /><b>{l.valor}</b>{l.nome}</span>)}
        </div>
      )}
      {tabela && (
        <div className="fin-tabela-wrap">
          <table className="t fin-t">
            <thead><tr><th>{grupos[0]?.de !== grupos[0]?.ate ? "Semana" : "Dia"}</th><th className="r">Entrou</th>{previstos && <th className="r">A entrar</th>}<th className="r">Saiu</th>{previstos && <th className="r">A pagar</th>}<th className="r">Saldo do período</th></tr></thead>
            <tbody>
              {grupos.map((g, i) => (
                <tr key={g.chave}>
                  <td data-rotulo="">{g.titulo}</td>
                  <td className="r num" data-rotulo="Entrou">{reais(g.entrou)}</td>
                  {previstos && <td className="r num" data-rotulo="A entrar">{reais(g.previsto_entrar)}</td>}
                  <td className="r num" data-rotulo="Saiu">{reais(g.saiu)}</td>
                  {previstos && <td className="r num" data-rotulo="A pagar">{reais(g.previsto_sair)}</td>}
                  <td className="r num" data-rotulo="Saldo do período">{reais(saldoDe(i))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
