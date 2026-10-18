import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "../lib/api";
import { money, monthName, monthShort, plural, dm } from "../lib/format";
import { onLink } from "../lib/router";
import { Kpi, Loading, PageHead, useAction, useData } from "../components/ui";
import type { Gestao, Profile } from "../lib/types";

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

/** One tooltip per chart: the value first, then what it is. */
type Linha = { cor?: string; valor: string; nome: string };
function useDica() {
  const [d, setD] = useState<{ x: number; y: number; titulo: string; linhas: Linha[] } | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const mostrar = (titulo: string, linhas: Linha[]) => (e: React.PointerEvent | React.FocusEvent) => {
    const box = caixa.current?.getBoundingClientRect();
    if (!box) return;
    const alvo = (e.target as Element).getBoundingClientRect();
    const px = "clientX" in e ? e.clientX : alvo.left + alvo.width / 2;
    const py = "clientY" in e ? e.clientY : alvo.top;
    setD({ x: px - box.left, y: py - box.top, titulo, linhas });
  };
  const esconder = () => setD(null);
  const no = (titulo: string, linhas: Linha[]) => ({
    tabIndex: 0, onPointerMove: mostrar(titulo, linhas), onPointerLeave: esconder, onFocus: mostrar(titulo, linhas), onBlur: esconder,
    "aria-label": `${titulo}: ${linhas.map((l) => `${l.nome} ${l.valor}`).join(", ")}`,
  });
  const balao = d && (
    <div className="g-dica" style={{ left: Math.min(d.x + 12, (caixa.current?.clientWidth ?? 0) - 180), top: Math.max(d.y - 12, 0) }} role="status">
      <span className="t">{d.titulo}</span>
      {d.linhas.map((l) => <span key={l.nome} className="r">{l.cor && <i style={{ background: l.cor }} />}<b>{l.valor}</b>{l.nome}</span>)}
    </div>
  );
  return { caixa, no, balao };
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
  const { caixa, no, balao } = useDica();
  const H = 220, esq = 64, dir = 8, topo = 12, base = 26;
  const valor = (m: Gestao["serie"][number], k: string) => Number((m as Record<string, unknown>)[k] ?? 0);
  const max = Math.max(0, ...meses.map((m) => (pilha ? series.reduce((s, x) => s + valor(m, x.chave), 0) : Math.max(...series.map((x) => valor(m, x.chave))))));
  const { topo: vmax, ticks } = escala(max);
  const area = Math.max(0, w - esq - dir), banda = meses.length ? area / meses.length : 0;
  const y = (v: number) => topo + (H - topo - base) * (1 - v / vmax);
  const larg = Math.min(24, (banda * 0.7) / (pilha ? 1 : series.length));
  const fmt = (v: number) => (dinheiro ? money(v) : String(v));
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label={titulo}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{compacto(t, !!dinheiro)}</text>
              </g>
            ))}
            {meses.map((m, i) => {
              const cx = esq + banda * i + banda / 2;
              const linhas = [...series.map((s) => ({ cor: s.cor, nome: s.nome, valor: fmt(valor(m, s.chave)) })), ...(extra?.(m) ?? [])];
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
                  <rect x={cx - banda / 2} y={topo} width={banda} height={H - topo - base} fill="transparent" className="g-alvo" {...no(mesLongo(m.mes), linhas)} />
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
  const { caixa, no, balao } = useDica();
  const n = (d: number, h: number) => mapa.celulas.find((c) => c.dia === d && c.hora === h)?.n ?? 0;
  const max = Math.max(1, ...mapa.celulas.map((c) => c.n));
  const tom = (v: number) => (v === 0 ? "var(--surface-2)" : `color-mix(in oklab, var(--viz-1) ${Math.round(18 + 82 * (v / max))}%, var(--surface))`);
  if (!mapa.dias.length) return <p className="small muted">Sem horários de atendimento definidos em Configurações, Atendimento.</p>;
  return (
    <div className="g-grafico" ref={caixa}>
      <div className="g-mapa" style={{ gridTemplateColumns: `44px repeat(${mapa.dias.length}, minmax(28px, 1fr))` }} role="img" aria-label="Sessões por dia da semana e hora">
        <span />
        {mapa.dias.map((d) => <span key={d} className="g-eixo c">{DIAS_SEMANA[d]}</span>)}
        {mapa.horas.map((h) => (
          <div key={h} style={{ display: "contents" }}>
            <span className="g-eixo r">{String(h).padStart(2, "0")}h</span>
            {mapa.dias.map((d) => {
              const v = n(d, h);
              return <span key={d} className="g-cel" style={{ background: tom(v) }} {...no(`${DIAS_SEMANA[d]} às ${h}h`, [{ nome: v === 1 ? "sessão" : "sessões", valor: String(v) }])} />;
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

/** A bar that fills toward a limit: accent while there is room, warning near it, danger past it. */
function Medidor({ valor, total, rotulo, alerta = 0.9 }: { valor: number; total: number; rotulo: string; alerta?: number }) {
  const r = total > 0 ? valor / total : 0;
  const tipo = r > 1 ? "bad" : r >= alerta ? "warn" : "ok";
  return (
    <div className={`g-medidor ${tipo}`} role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={valor} aria-label={rotulo}>
      <i style={{ width: `${Math.min(100, r * 100)}%` }} />
    </div>
  );
}

/** Goals the psychologist sets: revenue for the month and the sessions a week that are still healthy. */
function Metas({ perfil, onSalvo }: { perfil: Profile; onSalvo: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ receita: String(perfil.metas?.receita_mensal ?? ""), semana: String(perfil.metas?.sessoes_semana ?? 25) });
  const salvar = async () => {
    const ok = await act(() => api.put("/profile", { metas: { receita_mensal: f.receita ? Number(f.receita.replace(/\./g, "").replace(",", ".")) : null, sessoes_semana: Number(f.semana) || null } }), "Metas salvas.");
    if (ok) onSalvo();
  };
  return (
    <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
      <label className="field" style={{ minWidth: 150 }}><span>Meta de receita por mês</span>
        <input id="meta-receita" className="input" inputMode="decimal" placeholder="Ex.: 12000" value={f.receita} onChange={(e) => setF({ ...f, receita: e.target.value })} /></label>
      <label className="field" style={{ minWidth: 150 }}><span>Limite de sessões por semana</span>
        <input id="meta-semana" className="input" inputMode="numeric" value={f.semana} onChange={(e) => setF({ ...f, semana: e.target.value })} /></label>
      <button type="button" className="btn" onClick={salvar}>Salvar metas</button>
    </div>
  );
}

export default function GestaoPage() {
  const [periodo, setPeriodo] = useState<Gestao["periodo"]>("6");
  const { data: g, reload } = useData<Gestao>(`/gestao?periodo=${periodo}`, 0, true);
  const { data: perfil, reload: reloadPerfil } = useData<Profile>("/profile");
  const [tabela, setTabela] = useState(false);
  const [editarMetas, setEditarMetas] = useState(false);
  if (!g || !perfil) return <Loading />;
  const d = g.dinheiro, s = g.sessoes, p = g.pacientes;
  const previsao = d.recebido_mes + d.a_receber_mes;
  return (
    <>
      <PageHead eyebrow="Consultório" title="Gestão" sub="Dinheiro, agenda e pacientes, com os números do seu próprio consultório." />

      <section className="g-agora">
        <div className="card col" style={{ gap: 8 }}>
          <span className="small muted">Recebido este mês</span>
          <b className="g-heroi">{money(d.recebido_mes)}</b>
          <span className="small">Previsão até o fim do mês: <b>{money(previsao)}</b> ({money(d.a_receber_mes)} a receber)</span>
          {d.meta_mes ? (
            <>
              <Medidor valor={d.recebido_mes} total={d.meta_mes} rotulo="Recebido em relação à meta do mês" alerta={2} />
              <span className="small muted">{pct(d.recebido_mes / d.meta_mes)} da meta de {money(d.meta_mes)}{previsao >= d.meta_mes ? ". Com o que falta receber, a meta fecha." : `. Faltam ${money(d.meta_mes - previsao)} além do previsto.`}</span>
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
          <span className="small muted row" style={{ justifyContent: "space-between" }}>{d.lucro_mes >= 0 ? "Sobrou este mês" : "Faltou este mês"}<ArrowUpRight size={16} /></span>
          {d.tem_custos ? (
            <>
              <b className={`g-heroi ${d.lucro_mes < 0 ? "bad" : ""}`}>{money(Math.abs(d.lucro_mes))}</b>
              <span className="small">{money(d.recebido_mes)} recebidos, {money(d.custos_mes)} de custos</span>
              {d.equilibrio.sessoes ? (
                <>
                  <Medidor valor={d.realizadas_mes} total={d.equilibrio.sessoes} rotulo="Sessões feitas em relação às que pagam os custos do mês" alerta={2} />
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
        <a className="card col g-link" href="/financeiro" onClick={onLink("/financeiro")} style={{ gap: 8 }}>
          <span className="small muted row" style={{ justifyContent: "space-between" }}>Em atraso<ArrowUpRight size={16} /></span>
          <b className={`g-heroi ${d.atrasado > 0 ? "bad" : ""}`}>{money(d.atrasado)}</b>
          <span className="small muted">{d.atrasado > 0 ? "Cobranças vencidas e não pagas. Abra o Financeiro para cobrar." : "Nada vencido."}</span>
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
        <Kpi lead label="Recebido" value={money(d.recebido)} sub={`de ${money(d.previsto)} previstos`} />
        <Kpi label="Custos" value={money(d.custos)} href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")}
          sub={d.tem_custos ? `${plural(g.categorias.length, "categoria", "categorias")}` : "nenhum custo cadastrado"} />
        <Kpi label={d.lucro >= 0 ? "Sobrou" : "Faltou"} value={money(Math.abs(d.lucro))} bad={d.lucro < 0}
          sub={d.margem === null ? "recebido menos os custos" : d.margem >= 0 ? `${pct(d.margem)} do que entrou` : "os custos passaram do que entrou"} />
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
            extra={(m) => [{ nome: m.recebido - m.custos >= 0 ? "sobrou" : "faltou", valor: money(Math.abs(m.recebido - m.custos)) }]} />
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
            <thead><tr><th>Mês</th><th className="r">Recebido</th><th className="r">Previsto</th><th className="r">Custos</th><th className="r">Sobrou</th><th className="r">Realizadas</th><th className="r">Faltas</th><th className="r">Novos</th><th className="r">Altas</th></tr></thead>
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
            {p.sumidos.length === 0 ? <p className="small muted">Todos os pacientes ativos tiveram sessão no último mês ou têm uma marcada.</p> : (
              <ul className="g-lista">{p.sumidos.map((x) => (
                <li key={x.id}><a href={`/pacientes/${x.id}`} onClick={onLink(`/pacientes/${x.id}`)}>{x.nome}</a><span className="small muted">{x.ultima ? `última em ${dm(x.ultima)}` : "nenhuma sessão ainda"}</span></li>
              ))}</ul>
            )}
          </div>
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
