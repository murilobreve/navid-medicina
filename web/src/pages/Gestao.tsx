import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "../lib/api";
import { monthName, monthShort, plural, dm } from "../lib/format";
import { onLink } from "../lib/router";
import { abreConfig, PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { useAcesso } from "../App";
import { ErrorBox, Kpi, Loading, PageHead, useAction, useData } from "../components/ui";
import type { Gestao as GestaoBase, Profile } from "../lib/types";
import { numero, reais as money } from "./financeiro/comum";

/** sem_primeira: registered, never seen and nothing booked (app/gestao.py), apart from the ones drifting away. */
type Gestao = GestaoBase & { pacientes: GestaoBase["pacientes"] & { sem_primeira: { id: number; nome: string; desde: string | null }[] } };

const DIAS_SEMANA = ["seg.", "ter.", "qua.", "qui.", "sex.", "sáb.", "dom."];  // Python's weekday(): 0 is Monday
const PERIODOS: [Gestao["periodo"], string][] = [["3", "3 meses"], ["6", "6 meses"], ["12", "12 meses"]];
const pct = (v: number) => `${Math.round(v * 100)}%`;
const mesCurto = (k: string) => monthShort(Number(k.slice(5)) - 1);
const mesLongo = (k: string) => `${monthName(Number(k.slice(5)) - 1)} de ${k.slice(0, 4)}`;
const compacto = (v: number, dinheiro: boolean) =>
  v >= 1000 ? `${dinheiro ? "R$ " : ""}${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : dinheiro ? `R$ ${Math.round(v)}` : String(v);

/** The width a chart actually has, so text stays at its real size instead of scaling with a viewBox. */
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

/** One tooltip per chart: the value first, then what it is. The pointer shows it over a column or cell; the keyboard
 *  reaches the chart once (one Tab stop) and the arrows move along it, the tooltip being read aloud (role status). */
type Linha = { cor?: string; valor: string; nome: string };
function useDica() {
  const [d, setD] = useState<{ x: number; y: number; titulo: string; linhas: Linha[] } | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const mostrar = (titulo: string, linhas: Linha[]) => (e: React.PointerEvent) => {
    const box = caixa.current?.getBoundingClientRect();
    if (!box) return;
    setD({ x: e.clientX - box.left, y: e.clientY - box.top, titulo, linhas });
  };
  const esconder = () => setD(null);
  /** For the keyboard: the tooltip over an element of the chart. */
  const mostrarSobre = (el: Element | null | undefined, titulo: string, linhas: Linha[]) => {
    const box = caixa.current?.getBoundingClientRect(), r = el?.getBoundingClientRect();
    if (box && r) setD({ x: r.left + r.width / 2 - box.left, y: r.top - box.top + 8, titulo, linhas });
  };
  const no = (titulo: string, linhas: Linha[]) => ({ onPointerMove: mostrar(titulo, linhas), onPointerLeave: esconder });
  const balao = d && (
    <div className="g-dica" style={{ left: Math.min(d.x + 12, (caixa.current?.clientWidth ?? 0) - 180), top: Math.max(d.y - 12, 0) }} role="status">
      <span className="t">{d.titulo}</span>
      {d.linhas.map((l) => <span key={l.nome} className="r">{l.cor && <i style={{ background: l.cor }} />}<b>{l.valor}</b>{l.nome}</span>)}
    </div>
  );
  return { caixa, no, balao, mostrarSobre, esconder };
}

/** The arrows (and Home, End) along `n` items; null: the key is not one of them. */
function passo(e: KeyboardEvent, i: number, n: number, colunas = n): number | null {
  const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowDown" && colunas < n ? i + colunas
    : e.key === "ArrowUp" && colunas < n ? i - colunas : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
  if (j === null) return null;
  e.preventDefault();
  return Math.min(n - 1, Math.max(0, j));
}

/** Round ticks for the y axis: 0 and three steps up to just above the largest value. */
function escala(max: number) {
  if (max <= 0) return { topo: 1, ticks: [0, 1] };
  const bruto = max / 3;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto) ?? 10 * mag;
  const topo = passo * Math.ceil(max / passo);
  return { topo, ticks: Array.from({ length: Math.round(topo / passo) + 1 }, (_, i) => i * passo) };
}

/** A column whose top corners are rounded (the data end) and whose base sits square on the axis. */
const coluna = (x: number, y: number, w: number, h: number, r = 4) => {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};

type Serie = { chave: string; nome: string; cor: string };
function Colunas({ meses, series, pilha, dinheiro, titulo, extra }: {
  meses: Gestao["serie"]; series: Serie[]; pilha?: boolean; dinheiro?: boolean; titulo: string;
  extra?: (m: Gestao["serie"][number]) => Linha[];  // more lines in the tooltip (what was left)
}) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const { caixa, no, balao, mostrarSobre, esconder } = useDica();
  const [ativo, setAtivo] = useState<number | null>(null);  // the month the keyboard is on
  const svg = useRef<SVGSVGElement>(null);
  const H = 220, esq = 64, dir = 8, topo = 12, base = 26;
  const valor = (m: Gestao["serie"][number], k: string) => Number((m as Record<string, unknown>)[k] ?? 0);
  const max = Math.max(0, ...meses.map((m) => (pilha ? series.reduce((s, x) => s + valor(m, x.chave), 0) : Math.max(...series.map((x) => valor(m, x.chave))))));
  const { topo: vmax, ticks } = escala(max);
  const area = Math.max(0, w - esq - dir), banda = meses.length ? area / meses.length : 0;
  const y = (v: number) => topo + (H - topo - base) * (1 - v / vmax);
  const larg = Math.min(24, (banda * 0.7) / (pilha ? 1 : series.length));
  const fmt = (v: number) => (dinheiro ? money(v) : String(v));
  const linhasDe = (m: Gestao["serie"][number]) => [...series.map((s) => ({ cor: s.cor, nome: s.nome, valor: fmt(valor(m, s.chave)) })), ...(extra?.(m) ?? [])];
  const ir = (i: number) => { setAtivo(i); mostrarSobre(svg.current?.querySelector(`[data-i="${i}"]`), mesLongo(meses[i].mes), linhasDe(meses[i])); };
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && (
          <svg ref={svg} width={w} height={H} role="img" aria-label={`${titulo}. Use as setas para ler cada mês.`} tabIndex={0} className="g-svg"
            onFocus={() => ir(ativo ?? meses.length - 1)} onBlur={() => { setAtivo(null); esconder(); }}
            onKeyDown={(e) => { const j = passo(e, ativo ?? meses.length - 1, meses.length); if (j !== null) ir(j); }}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{compacto(t, !!dinheiro)}</text>
              </g>
            ))}
            {meses.map((m, i) => {
              const cx = esq + banda * i + banda / 2;
              const linhas = linhasDe(m);
              let acumulado = 0;
              return (
                <g key={m.mes}>
                  {series.map((s, j) => {
                    const v = valor(m, s.chave);
                    const ultimo = !pilha || series.slice(j + 1).every((x) => valor(m, x.chave) === 0);
                    let x0: number, y0: number, h: number;
                    if (pilha) {
                      x0 = cx - larg / 2;
                      h = y(acumulado) - y(acumulado + v) - (acumulado > 0 && v > 0 ? 2 : 0);  // 2px surface gap between segments
                      y0 = y(acumulado + v);
                      acumulado += v;
                    } else {
                      const total = series.length * larg + (series.length - 1) * 2;
                      x0 = cx - total / 2 + j * (larg + 2);
                      y0 = y(v);
                      h = y(0) - y(v);
                    }
                    if (h <= 0) return null;
                    return <path key={s.chave} d={ultimo ? coluna(x0, y0, larg, h) : `M${x0},${y0}h${larg}v${h}h${-larg}Z`} fill={s.cor} />;
                  })}
                  <rect x={cx - banda / 2} y={topo} width={banda} height={H - topo - base} fill="transparent" className={`g-alvo ${ativo === i ? "ativo" : ""}`} data-i={i}
                    {...no(mesLongo(m.mes), linhas)} />
                  <text x={cx} y={H - 8} textAnchor="middle" className="g-eixo">{mesCurto(m.mes)}</text>
                </g>
              );
            })}
            <line x1={esq} x2={w - dir} y1={y(0)} y2={y(0)} className="g-base" />
          </svg>
        )}
      </div>
      <div className="g-legenda">{series.map((s) => <span key={s.chave}><i style={{ background: s.cor }} />{s.nome}</span>)}</div>
      {balao}
    </div>
  );
}

/** When in the week the sessions happen: one hue, lighter to darker with the count. */
function Mapa({ mapa }: { mapa: Gestao["mapa"] }) {
  const { caixa, no, balao, mostrarSobre, esconder } = useDica();
  const acesso = useAcesso();
  const [ativo, setAtivo] = useState<number | null>(null);  // the cell the keyboard is on: hora x dia, row by row
  const grade = useRef<HTMLDivElement>(null);
  const n = (d: number, h: number) => mapa.celulas.find((c) => c.dia === d && c.hora === h)?.n ?? 0;
  const max = Math.max(1, ...mapa.celulas.map((c) => c.n));
  const tom = (v: number) => (v === 0 ? "var(--surface-2)" : `color-mix(in oklab, var(--viz-1) ${Math.round(18 + 82 * (v / max))}%, var(--surface))`);
  if (!mapa.dias.length) return <p className="small muted">Sem horários de atendimento definidos. {abreConfig(acesso, "atendimento")
    ? <>Defina em <a href="/configuracoes?aba=atendimento" onClick={onLink("/configuracoes?aba=atendimento")}>Configurações, Sessões e horários</a>.</> : PECA_AO_RESPONSAVEL}</p>;
  const nd = mapa.dias.length, total = nd * mapa.horas.length;
  const celula = (i: number) => {
    const d = mapa.dias[i % nd], h = mapa.horas[Math.floor(i / nd)], v = n(d, h);
    return [`${DIAS_SEMANA[d]} às ${h}h`, [{ nome: v === 1 ? "sessão" : "sessões", valor: String(v) }]] as const;
  };
  const ir = (i: number) => { setAtivo(i); const [t, l] = celula(i); mostrarSobre(grade.current?.querySelector(`[data-i="${i}"]`), t, [...l]); };
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={grade} className="g-mapa" style={{ gridTemplateColumns: `44px repeat(${mapa.dias.length}, minmax(28px, 1fr))` }} role="img"
        aria-label="Sessões por dia da semana e hora. Use as setas para ler cada horário." tabIndex={0}
        onFocus={() => ir(ativo ?? 0)} onBlur={() => { setAtivo(null); esconder(); }}
        onKeyDown={(e) => { const j = passo(e, ativo ?? 0, total, nd); if (j !== null) ir(j); }}>
        <span />
        {mapa.dias.map((d) => <span key={d} className="g-eixo c">{DIAS_SEMANA[d]}</span>)}
        {mapa.horas.map((h, k) => (
          <div key={h} style={{ display: "contents" }}>
            <span className="g-eixo r">{String(h).padStart(2, "0")}h</span>
            {mapa.dias.map((d, j) => {
              const v = n(d, h), i = k * nd + j;
              return <span key={d} data-i={i} className={`g-cel ${ativo === i ? "ativo" : ""}`} style={{ background: tom(v) }} {...no(`${DIAS_SEMANA[d]} às ${h}h`, [{ nome: v === 1 ? "sessão" : "sessões", valor: String(v) }])} />;
            })}
          </div>
        ))}
      </div>
      <div className="g-legenda"><span className="small muted">menos</span>{[0, 0.25, 0.5, 0.75, 1].map((p) => <i key={p} className="g-passo" style={{ background: tom(p * max) }} />)}<span className="small muted">mais</span></div>
      {balao}
    </div>
  );
}

/** Where the money goes: one bar per category, largest first, with its value and share written beside it. */
function Categorias({ categorias }: { categorias: Gestao["categorias"] }) {
  const total = categorias.reduce((a, c) => a + c.valor, 0);
  const max = Math.max(1, ...categorias.map((c) => c.valor));
  const mostradas = categorias.length > 9 ? [...categorias.slice(0, 8), { categoria: "resto", nome: `Outras ${categorias.length - 8} categorias`, grupo: "", valor: categorias.slice(8).reduce((a, c) => a + c.valor, 0) }] : categorias;
  return (
    <div className="g-barras" role="list" aria-label="Custos por categoria">
      {mostradas.map((c) => (
        <div key={c.categoria} className="g-barra" role="listitem" aria-label={`${c.nome}: ${money(c.valor)}, ${pct(c.valor / total)} dos custos`}>
          <span className="nome" title={c.nome}>{c.nome}</span>
          <span className="trilho"><i style={{ width: `${(c.valor / max) * 100}%` }} /></span>
          <span className="num small"><b>{money(c.valor)}</b> <span className="muted">{pct(c.valor / total)}</span></span>
        </div>
      ))}
    </div>
  );
}

/** A bar that fills toward a limit: accent while there is room, warning near it, danger past it. `acimaBom`: a goal, where
 *  reaching it is good (revenue, the sessions that pay the month's costs): never red, full and done once reached. */
function Medidor({ valor, total, rotulo, alerta = 0.9, acimaBom }: { valor: number; total: number; rotulo: string; alerta?: number; acimaBom?: boolean }) {
  const r = total > 0 ? valor / total : 0;
  const tipo = acimaBom ? (r >= 1 ? "ok cheio" : "ok") : r > 1 ? "bad" : r >= alerta ? "warn" : "ok";
  return (
    <div className={`g-medidor ${tipo}`} role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={valor} aria-label={rotulo}>
      <i style={{ width: `${Math.min(100, r * 100)}%` }} />
    </div>
  );
}

/** Goals the psychologist sets: revenue for the month and the sessions a week that are still healthy. */
function Metas({ perfil, onSalvo }: { perfil: Profile; onSalvo: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ receita: perfil.metas?.receita_mensal ? perfil.metas.receita_mensal.toLocaleString("pt-BR") : "", semana: String(perfil.metas?.sessoes_semana ?? 25) });
  const receita = f.receita.trim() ? numero(f.receita) : null;
  const semana = f.semana.trim() ? numero(f.semana) : null;
  const erroReceita = receita === null ? "" : Number.isNaN(receita) ? "Escreva só o valor, como 12.000." : receita <= 0 || receita > 10_000_000 ? "Use um valor entre R$ 1 e R$ 10 milhões." : "";
  const erroSemana = semana === null ? "" : Number.isNaN(semana) || !Number.isInteger(semana) ? "Escreva um número inteiro, como 25." : semana < 1 || semana > 60 ? "Use um número entre 1 e 60." : "";
  const salvar = async () => {
    if (await act(() => api.put("/profile", { metas: { receita_mensal: receita, sessoes_semana: semana } }), "Metas salvas.")) onSalvo();
  };
  return (
    <div className="row wrap g-metas" style={{ gap: 10, alignItems: "flex-start" }}>
      <label className="field" style={{ minWidth: 170 }}><span>Meta de receita por mês</span>
        <input id="meta-receita" className="input" inputMode="decimal" placeholder="Sem meta" value={f.receita} aria-invalid={!!erroReceita} onChange={(e) => setF({ ...f, receita: e.target.value })} />
        {erroReceita ? <span className="fin-lido erro" role="alert">{erroReceita}</span> : receita !== null && <span className="fin-lido">= {money(receita)}</span>}</label>
      <label className="field" style={{ minWidth: 170 }}><span>Limite de sessões por semana</span>
        <input id="meta-semana" className="input" inputMode="numeric" placeholder="Sem limite" value={f.semana} aria-invalid={!!erroSemana} onChange={(e) => setF({ ...f, semana: e.target.value })} />
        {erroSemana && <span className="fin-lido erro" role="alert">{erroSemana}</span>}</label>
      <button type="button" className="btn" style={{ marginTop: 22 }} disabled={!!erroReceita || !!erroSemana} onClick={salvar}>Salvar metas</button>
    </div>
  );
}

export default function GestaoPage() {
  const [periodo, setPeriodo] = useState<Gestao["periodo"]>("6");
  const { data: g, error, reload } = useData<Gestao>(`/gestao?periodo=${periodo}`, 0, true);
  const { data: perfil, error: erroPerfil, reload: reloadPerfil } = useData<Profile>("/profile");
  const [tabela, setTabela] = useState(false);
  const [editarMetas, setEditarMetas] = useState(false);
  const cabeca = <PageHead title="Gestão" sub="Dinheiro, agenda e pacientes, com os números da sua própria clínica." />;
  if ((error && !g) || (erroPerfil && !perfil)) return <>{cabeca}<ErrorBox msg={error ?? erroPerfil ?? ""} retry={() => { reload(); reloadPerfil(); }} /></>;
  if (!g || !perfil) return <>{cabeca}<Loading /></>;
  const d = g.dinheiro, s = g.sessoes, p = g.pacientes;
  const previsao = d.recebido_mes + d.a_receber_mes;
  return (
    <>
      {cabeca}

      <section className="g-agora">
        <div className="card col" style={{ gap: 8 }}>
          <span className="small muted">Recebido de sessões no mês</span>
          <b className="g-heroi">{money(d.recebido_mes)}</b>
          <span className="small">Previsão até o fim do mês: <b>{money(previsao)}</b> ({money(d.a_receber_mes)} a receber)</span>
          {d.meta_mes ? (
            <>
              <Medidor valor={d.recebido_mes} total={d.meta_mes} rotulo="Recebido em relação à meta do mês" acimaBom />
              <span className="small muted">{d.recebido_mes >= d.meta_mes
                ? `Meta do mês batida: ${pct(d.recebido_mes / d.meta_mes)} de ${money(d.meta_mes)}.${previsao > d.recebido_mes ? ` Com o que falta receber, o mês fecha em ${money(previsao)}.` : ""}`
                : `${pct(d.recebido_mes / d.meta_mes)} da meta de ${money(d.meta_mes)}. ${previsao >= d.meta_mes ? "Com o que falta receber, a meta fecha." : `Faltam ${money(d.meta_mes - previsao)} além do previsto.`}`}</span>
            </>
          ) : <span className="small muted">Sem meta definida.</span>}
        </div>
        <div className="card col" style={{ gap: 8 }}>
          <span className="small muted">Sessões esta semana</span>
          <b className="g-heroi">{s.semana} <small>de {s.limite_semana}</small></b>
          <Medidor valor={s.semana} total={s.limite_semana} rotulo="Sessões da semana em relação ao seu limite" />
          <span className="small muted">
            {s.semana > s.limite_semana ? "Acima do limite que você definiu. Vale proteger os próximos dias." : s.semana >= s.limite_semana * 0.9 ? "Perto do limite." : "Dentro do limite."}
            {" "}Próxima semana: {plural(s.proxima_semana, "sessão marcada", "sessões marcadas")}.
          </span>
        </div>
        <a className="card col g-link" href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")} style={{ gap: 8 }}>
          <span className="small muted row" style={{ justifyContent: "space-between" }}>Sessões menos custos, este mês<ArrowUpRight size={16} /></span>
          {d.tem_custos ? (
            <>
              <b className={`g-heroi ${d.lucro_mes < 0 ? "bad" : ""}`}>{d.lucro_mes < 0 ? "-" : ""}{money(Math.abs(d.lucro_mes))}</b>
              <span className="small">{money(d.recebido_mes)} recebidos, {money(d.custos_mes)} de custos</span>
              {d.equilibrio.sessoes ? (
                <>
                  <Medidor valor={d.realizadas_mes} total={d.equilibrio.sessoes} rotulo="Sessões feitas em relação às que pagam os custos do mês" acimaBom />
                  <span className="small muted">{d.realizadas_mes >= d.equilibrio.sessoes
                    ? `As ${d.equilibrio.sessoes} sessões que pagam os custos do mês já foram feitas.`
                    : `${d.equilibrio.sessoes} sessões pagam os custos do mês; ${d.realizadas_mes === 0 ? "nenhuma feita ainda" : `já foram ${d.realizadas_mes}`}.`}</span>
                </>
              ) : null}
            </>
          ) : (
            <>
              <b className="g-heroi">{money(d.recebido_mes)}</b>
              <span className="small muted">Cadastre aluguel, CRP, supervisão e os outros custos para ver quanto sobra de verdade.</span>
            </>
          )}
        </a>
      </section>
      <div className="row wrap" style={{ gap: 10, justifyContent: "center" }}>
        <button type="button" className="btn sm ghost" onClick={() => setEditarMetas((x) => !x)}>{editarMetas ? "Fechar metas" : "Definir metas"}</button>
      </div>
      {editarMetas && <div className="card"><Metas perfil={perfil} onSalvo={() => { reload(); reloadPerfil(); setEditarMetas(false); }} /></div>}

      <div className="toggle-row" role="group" aria-label="Período">
        <span className="small muted" style={{ alignSelf: "center", marginRight: 4 }}>Período</span>
        {PERIODOS.map(([k, l]) => <button key={k} type="button" aria-pressed={periodo === k} className={`opt ${periodo === k ? "on" : ""}`} onClick={() => setPeriodo(k)}>{l}</button>)}
      </div>

      <section className="kstrip k6" aria-label="Indicadores do período">
        <Kpi lead label="Recebido de sessões" value={money(d.recebido)} sub={`de ${money(d.previsto)} previstos`}
          hint="Cobranças de pacientes e convênios pagas no período, menos o que o convênio glosou. As outras entradas do caixa estão no fluxo de caixa." />
        <Kpi label="Custos" value={money(d.custos)} href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")}
          sub={d.tem_custos ? `${plural(g.categorias.length, "categoria", "categorias")}` : "nenhum custo cadastrado"} />
        <Kpi label="Sessões menos custos" value={`${d.lucro < 0 ? "-" : ""}${money(Math.abs(d.lucro))}`} bad={d.lucro < 0}
          hint="Recebido de sessões menos os custos do período, pagos ou não. Não é o caixa: a sobra do caixa está no Resumo do Financeiro."
          sub={d.margem === null ? "recebido de sessões menos os custos" : d.margem >= 0 ? `${pct(d.margem)} do recebido` : "os custos passaram do recebido"} />
        <Kpi label="Valor médio por sessão" value={money(d.ticket_medio)} sub="sobre os pagamentos recebidos" />
        <Kpi label="Custo por sessão" value={d.custo_por_sessao !== null ? money(d.custo_por_sessao) : "Sem sessões"} sub={d.custo_por_sessao !== null ? "custos divididos pelas sessões feitas" : "aparece quando houver sessões feitas"} />
        <Kpi label="Sessões realizadas" value={s.realizadas} sub={`${plural(s.futuras, "marcada", "marcadas")} até o fim do mês`} />
        <Kpi label="Faltas" value={pct(s.taxa_faltas)} sub={plural(s.faltas, "falta", "faltas")} />
        <Kpi label="Agenda ocupada" value={pct(s.ocupacao)} sub={`${s.horas_atendidas.toLocaleString("pt-BR")} h de ${s.horas_disponiveis.toLocaleString("pt-BR")} h disponíveis`} />
        <Kpi label="Pacientes ativos" value={p.ativos} sub={`${plural(p.novos, "novo", "novos")}, ${plural(p.altas, "alta", "altas")}`} />
      </section>

      <div className="grid g-two">
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Recebido e custos por mês</h2>
          <Colunas titulo="Dinheiro recebido e custos por mês" dinheiro meses={g.serie}
            series={[{ chave: "recebido", nome: "Recebido", cor: "var(--viz-1)" }, { chave: "custos", nome: "Custos", cor: "var(--viz-2)" }]}
            extra={(m) => [{ nome: "sessões menos custos", valor: `${m.recebido - m.custos < 0 ? "-" : ""}${money(Math.abs(m.recebido - m.custos))}` }]} />
        </section>
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Sessões por mês</h2>
          <Colunas titulo="Sessões realizadas e faltas por mês" pilha meses={g.serie}
            series={[{ chave: "realizadas", nome: "Realizadas", cor: "var(--viz-1)" }, { chave: "faltas", nome: "Faltas", cor: "var(--viz-2)" }]} />
        </section>
      </div>
      <div><button type="button" className="btn sm ghost" aria-expanded={tabela} onClick={() => setTabela((x) => !x)}>{tabela ? "Esconder a tabela" : "Ver os números em tabela"}</button></div>
      {tabela && (
        <section className="card flush" style={{ overflowX: "auto" }}>
          <table className="t">
            <thead><tr><th>Mês</th><th className="r">Recebido</th><th className="r">Previsto</th><th className="r">Custos</th><th className="r">Sessões menos custos</th><th className="r">Realizadas</th><th className="r">Faltas</th><th className="r">Novos</th><th className="r">Altas</th></tr></thead>
            <tbody>{g.serie.map((m) => (
              <tr key={m.mes}><td>{mesLongo(m.mes)}</td><td className="r num">{money(m.recebido)}</td><td className="r num">{money(m.previsto)}</td>
                <td className="r num">{money(m.custos)}</td><td className="r num">{money(m.recebido - m.custos)}</td>
                <td className="r num">{m.realizadas}</td><td className="r num">{m.faltas}</td><td className="r num">{m.novos}</td><td className="r num">{m.altas}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}

      {g.categorias.length > 0 && (
        <section className="card col" style={{ gap: 12 }}>
          <div className="row wrap" style={{ justifyContent: "space-between" }}>
            <h2 className="h3">Para onde vai o dinheiro</h2>
            <a className="small" href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")}>Ver e lançar custos</a>
          </div>
          <p className="small muted">Custos do período por categoria, somando {money(d.custos)}.</p>
          <Categorias categorias={g.categorias} />
        </section>
      )}

      <div className="grid g-two">
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Quando você atende</h2>
          <p className="small muted">Sessões por dia e hora no período, para ver onde a agenda aperta e onde sobra espaço.</p>
          <Mapa mapa={g.mapa} />
        </section>
        <section className="card col" style={{ gap: 14 }}>
          <div className="col" style={{ gap: 6 }}>
            <h2 className="h3">Sem sessão há 30 dias</h2>
            {p.sumidos.length === 0 ? <p className="small muted">Quem já começou teve sessão no último mês ou tem uma marcada.</p> : (
              <ul className="g-lista">{p.sumidos.map((x) => (
                <li key={x.id}><a href={`/pacientes/${x.id}`} onClick={onLink(`/pacientes/${x.id}`)}>{x.nome}</a><span className="small muted">última em {dm(x.ultima ?? "")}</span></li>
              ))}</ul>
            )}
          </div>
          {p.sem_primeira.length > 0 && (
            <div className="col" style={{ gap: 6 }}>
              <h2 className="h3">Cadastrados sem primeira sessão</h2>
              <ul className="g-lista">{p.sem_primeira.map((x) => (
                <li key={x.id}><a href={`/pacientes/${x.id}`} onClick={onLink(`/pacientes/${x.id}`)}>{x.nome}</a>
                  <span className="small muted">{x.desde ? `desde ${dm(x.desde)}, ` : ""}<a href={`/pacientes/${x.id}`} onClick={onLink(`/pacientes/${x.id}`)}>marcar a primeira</a></span></li>
              ))}</ul>
            </div>
          )}
          <div className="col" style={{ gap: 6 }}>
            <h2 className="h3">Faltaram 2 vezes ou mais</h2>
            {p.faltosos.length === 0 ? <p className="small muted">Ninguém faltou duas vezes no período.</p> : (
              <ul className="g-lista">{p.faltosos.map((x) => (
                <li key={x.id}><a href={`/pacientes/${x.id}`} onClick={onLink(`/pacientes/${x.id}`)}>{x.nome}</a><span className="small muted">{plural(x.faltas, "falta", "faltas")}</span></li>
              ))}</ul>
            )}
          </div>
          <p className="small muted">Em média, cada paciente fez {p.media_sessoes.toLocaleString("pt-BR")} sessões com você.</p>
        </section>
      </div>
    </>
  );
}
