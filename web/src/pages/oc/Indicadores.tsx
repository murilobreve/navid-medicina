import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as PointerEventReact } from "react";
import { useAcesso } from "../../App";
import { areaPermitida } from "../../lib/acesso";
import { monthShort, plural } from "../../lib/format";
import { onLink, useLocation } from "../../lib/router";
import { ErrorBox, Hint, Kpi, Loading, PageHead, Vazio, useData } from "../../components/ui";
import { EmpresaSelect } from "../../components/Ocupacional";
import { reais, type TipoExame } from "../../lib/oc";
import { linhaClicavel, trocarEndereco } from "./Empresas";
import "./gestao.css";

/** Indicadores (/indicadores): the clinic's numbers over the last months, as the management panels of the market's
 *  tools: the exams of each month by type, absences, unfit workers, the companies' requests through the portal, the time
 *  from arrival to the ASO, the eSocial on time, hearing that got worse (PAINPSE) and the CATs; per company, who is up to
 *  date today; and, for whoever sees the finances, what was invoiced and received. The period and the company live in
 *  the address (?meses=12&empresa=3), so a reload or a link keeps them. (app/indicadores_oc.py) */

/* ---------------------------------------------------------------- the answer (GET /oc/indicadores) */
interface MesIndicador {
  mes: string; nome: string; exames: number; por_tipo: Partial<Record<TipoExame, number>>; aptos: number; inaptos: number; faltas: number;
  pedidos_portal: number; faturado?: number; recebido?: number;
}
interface ResumoIndicadores {
  exames: number; tempo_medio_min: number | null; taxa_faltas: number | null; inaptos_pct: number | null; pelo_portal_pct: number | null;
  esocial_no_prazo_pct: number | null; audiometrias: number; desencadeamentos: number; agravamentos: number; cats: number;
  faturado?: number; recebido?: number; a_receber?: number;
}
interface EmpresaIndicador {
  id: number; nome: string; colaboradores: number; em_dia: number; em_dia_pct: number | null; vencidos: number; vencendo: number; sem_aso: number;
  exames: number; faturado?: number;
}
interface DadosIndicadores {
  meses: string[]; por_mes: MesIndicador[]; resumo: ResumoIndicadores; empresas: EmpresaIndicador[]; dinheiro: boolean; tipos: Record<string, string>;
}

const PERIODOS = [3, 6, 12] as const;
type Periodo = (typeof PERIODOS)[number];

/** The types of exam as the chart stacks them, from the bottom: the periodic ones, the base of a clinic's work, first;
 *  the last one gathers the rest (retorno, mudança, monitoração, and any type the server adds). The colour follows the
 *  type (never its rank): a period or a company without demissionais keeps the others' colours. */
const SERIES_TIPO: { chave: string; nome: string; cor: string; tipos: TipoExame[] | null }[] = [
  { chave: "periodico", nome: "Periódico", cor: "var(--viz-1)", tipos: ["periodico"] },
  { chave: "admissional", nome: "Admissional", cor: "var(--viz-2)", tipos: ["admissional"] },
  { chave: "demissional", nome: "Demissional", cor: "var(--gt-viz-3)", tipos: ["demissional"] },
  { chave: "outros", nome: "Retorno, mudança de riscos e monitoração", cor: "var(--gt-viz-4)", tipos: null },
];
const PROPRIOS = new Set(SERIES_TIPO.flatMap((s) => s.tipos ?? []));

const num = (v: number) => v.toLocaleString("pt-BR");
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
/** "47 min", "1 h 25 min". */
const duracao = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);
const mesCurto = (k: string) => monthShort(Number(k.slice(5)) - 1);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const compacto = (v: number, dinheiro: boolean) => (!dinheiro ? num(v)
  : v >= 1_000_000 ? `R$ ${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`
  : v >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : `R$ ${Math.round(v)}`);
/** The month's exams of these types; null: every type without a series of its own. */
const doTipo = (m: MesIndicador, tipos: TipoExame[] | null) => Object.entries(m.por_tipo)
  .reduce((s, [t, n]) => s + ((tipos ? tipos.includes(t as TipoExame) : !PROPRIOS.has(t as TipoExame)) ? n ?? 0 : 0), 0);

/** A tile without a number yet (no exam in the period, no event sent): a dash on the screen, words for a screen reader. */
function SemDado() {
  return <><span aria-hidden>—</span><span className="sr-only">sem dados no período</span></>;
}

/** "de junho a novembro de 2026", "de dezembro de 2025 a novembro de 2026". */
function nomePeriodo(meses: MesIndicador[]): string {
  const de = meses[0]?.nome ?? "", ate = meses[meses.length - 1]?.nome ?? "";
  if (!de || de === ate) return de ? `em ${de}` : "";
  return de.slice(-4) === ate.slice(-4) ? `de ${de.replace(/ de \d{4}$/, "")} a ${ate}` : `de ${de} a ${ate}`;
}

export default function Indicadores() {
  const loc = useLocation();
  const acesso = useAcesso();
  const pedido = Number(loc.params.get("meses"));
  const meses: Periodo = (PERIODOS as readonly number[]).includes(pedido) ? (pedido as Periodo) : 6;
  const empresa = /^\d+$/.test(loc.params.get("empresa") ?? "") ? loc.params.get("empresa") ?? "" : "";
  const caminho = `/oc/indicadores?meses=${meses}${empresa ? `&empresa_id=${empresa}` : ""}`;
  const { data, error, reload } = useData<DadosIndicadores>(caminho, 0, true);
  // the filters changed and the answer is still on its way: the previous numbers stay, faded, instead of a blank
  const [deQual, setDeQual] = useState(caminho);
  useEffect(() => { if (data) setDeQual(caminho); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  const antigo = !!data && deQual !== caminho;
  const [tabela, setTabela] = useState(false);

  const cabeca = <PageHead title="Indicadores" sub="Os exames de cada mês, a qualidade do atendimento, o eSocial e como estão as empresas clientes." />;
  const filtros = (
    <div className="gt-filtros">
      <div className="toggle-row" role="group" aria-label="Período">
        <span className="small muted gt-filtro-rot">Período</span>
        {PERIODOS.map((m) => (
          <button key={m} type="button" aria-pressed={meses === m} className={`opt ${meses === m ? "on" : ""}`}
            onClick={() => trocarEndereco({ meses: m === 6 ? null : String(m) })}>{m} meses</button>
        ))}
      </div>
      <EmpresaSelect todas value={empresa} onChange={(v) => trocarEndereco({ empresa: v || null })} />
    </div>
  );
  if (error && (!data || antigo)) return <>{cabeca}{filtros}<ErrorBox msg={error} retry={reload} /></>;
  if (!data) return <>{cabeca}{filtros}<Loading /></>;

  const d = data, r = d.resumo;
  const soma = (k: "faltas" | "pedidos_portal" | "aptos" | "inaptos") => d.por_mes.reduce((s, m) => s + (m[k] ?? 0), 0);
  const faltas = soma("faltas"), pedidos = soma("pedidos_portal"), aptos = soma("aptos"), inaptos = soma("inaptos");
  const colaboradores = d.empresas.reduce((s, e) => s + e.colaboradores, 0);
  const emDia = d.empresas.reduce((s, e) => s + e.em_dia, 0);
  const emDiaPct = colaboradores ? Math.round((1000 * emDia) / colaboradores) / 10 : null;
  const piora = r.desencadeamentos + r.agravamentos;
  const dinheiro = d.dinheiro;
  const temDinheiro = !!(r.faturado || r.recebido);
  const nada = !r.exames && !faltas && !pedidos && !d.empresas.length && !temDinheiro && !r.a_receber && !r.cats && !r.audiometrias
    && r.esocial_no_prazo_pct === null;
  const esmaece = { opacity: antigo ? 0.55 : 1, transition: "opacity .15s" };
  const periodo = nomePeriodo(d.por_mes);
  const podeEsocial = areaPermitida(acesso, "esocial");
  const podeFinanceiro = areaPermitida(acesso, "financeiro");
  const series = SERIES_TIPO.filter((s) => d.por_mes.some((m) => doTipo(m, s.tipos) > 0));

  if (nada) return (
    <>
      {cabeca}
      {filtros}
      <div className="card" style={esmaece} aria-busy={antigo}>
        <Vazio cena="gestao" titulo={empresa ? "Nenhum número desta empresa no período" : "Ainda não há números para mostrar"}
          acao={meses < 12 || empresa ? (
            <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
              {meses < 12 && <button type="button" className="btn sm" onClick={() => trocarEndereco({ meses: "12" })}>Ver os últimos 12 meses</button>}
              {empresa && <button type="button" className="btn sm" onClick={() => trocarEndereco({ empresa: null })}>Ver todas as empresas</button>}
            </div>
          ) : undefined}>
          Os indicadores aparecem conforme a clínica conclui exames, recebe pedidos das empresas e gera as faturas do mês.
        </Vazio>
      </div>
    </>
  );

  return (
    <>
      {cabeca}
      {filtros}
      {periodo && <p className="small muted gt-periodo" aria-live="polite">{cap(periodo)}, com o mês atual até hoje.</p>}

      <section className="kstrip k6" aria-label="Números do período" aria-busy={antigo} style={esmaece}>
        <Kpi lead label="Exames no período" value={num(r.exames)} hint="ASOs concluídos no período, de todos os tipos."
          sub={r.exames ? `${plural(aptos, "apto", "aptos")} e ${plural(inaptos, "inapto", "inaptos")}` : "nenhum ASO concluído"} />
        <Kpi label="Colaboradores em dia" value={emDiaPct === null ? <SemDado /> : pct(emDiaPct)}
          hint="Hoje: os colaboradores ativos das empresas ativas com todos os exames dentro da validade. Quem vence nos próximos 30 dias ainda não conta como em dia."
          sub={colaboradores ? `${num(emDia)} de ${plural(colaboradores, "colaborador ativo", "colaboradores ativos")}` : "nenhum colaborador ativo"} />
        <Kpi label="Tempo médio de atendimento" value={r.tempo_medio_min === null ? <SemDado /> : duracao(r.tempo_medio_min)}
          hint="Da chegada do colaborador na recepção até o ASO pronto, nos atendimentos concluídos no mesmo dia."
          sub={r.tempo_medio_min === null ? "sem chegada registrada no período" : "da chegada ao ASO pronto"} />
        <Kpi label="Faltas" value={r.taxa_faltas === null ? <SemDado /> : pct(r.taxa_faltas)} sub={`${plural(faltas, "falta", "faltas")} no período`}
          hint="Quem tinha exame marcado e não veio, entre os exames marcados do período (feitos ou não)." />
        <Kpi label="Inaptos" value={r.inaptos_pct === null ? <SemDado /> : pct(r.inaptos_pct)} sub={plural(inaptos, "ASO inapto", "ASOs inaptos")}
          hint="ASOs com a conclusão inapto, entre os concluídos no período." />
        <Kpi label="Pedidos pelo portal" value={r.pelo_portal_pct === null ? <SemDado /> : pct(r.pelo_portal_pct)}
          hint="Exames que a própria empresa pediu pelo portal, entre os concluídos no período. Quanto mais pelo portal, menos telefonema e digitação na recepção."
          sub={`dos exames · ${plural(pedidos, "pedido", "pedidos")} no período`} />
        <Kpi label="eSocial no prazo" value={r.esocial_no_prazo_pct === null ? <SemDado /> : pct(r.esocial_no_prazo_pct)}
          bad={r.esocial_no_prazo_pct !== null && r.esocial_no_prazo_pct < 90}
          hint="Eventos de SST (S-2210, S-2220 e S-2240) marcados como enviados no período até o prazo de cada um. Evento fora do prazo pode gerar multa para a empresa."
          sub={r.esocial_no_prazo_pct === null ? "nenhum evento enviado no período" : "dos eventos enviados no período"}
          href={podeEsocial ? "/esocial" : undefined} onClick={podeEsocial ? onLink("/esocial") : undefined} />
        <Kpi label="Audiometrias com piora" value={num(piora)} bad={piora > 0}
          hint="Audiometrias que, comparadas com o exame de referência, indicam o início (desencadeamento) ou a piora (agravamento) de perda auditiva induzida por ruído, a PAINPSE da NR-7 (Anexo II)."
          sub={r.audiometrias ? `${plural(r.desencadeamentos, "desencadeamento", "desencadeamentos")} e ${plural(r.agravamentos, "agravamento", "agravamentos")} em ${plural(r.audiometrias, "audiometria", "audiometrias")}`
            : "nenhuma audiometria no período"} />
        <Kpi label="CATs" value={num(r.cats)} sub={r.cats ? `${r.cats === 1 ? "acidente de trabalho registrado" : "acidentes de trabalho registrados"}` : "nenhum acidente registrado"}
          hint="Comunicações de acidente de trabalho com o acidente no período." />
      </section>

      {dinheiro && (
        <section className="kstrip k3" aria-label="Faturamento do período" aria-busy={antigo} style={esmaece}>
          <Kpi label="Faturado" value={reais(r.faturado)} sub="faturas do período, pelo mês dos serviços"
            hint="A soma das faturas das empresas com a competência no período, sem as canceladas." />
          <Kpi label="Recebido" value={reais(r.recebido)} sub="pagamentos que entraram no período"
            hint="O que as empresas pagaram no período, de faturas de qualquer mês." />
          <Kpi label="A receber" value={reais(r.a_receber)} sub="faturas em aberto hoje" hint="Todas as faturas ainda sem pagamento, de qualquer mês, em aberto ou em atraso."
            href={podeFinanceiro ? "/financeiro" : undefined} onClick={podeFinanceiro ? onLink("/financeiro") : undefined} />
        </section>
      )}

      <div className={`grid ${dinheiro ? "g-two" : ""}`} style={esmaece} aria-busy={antigo}>
        <section className="card col" style={{ gap: 10 }} aria-labelledby="gt-exames-h">
          <h2 className="h3" id="gt-exames-h">Exames por mês</h2>
          <p className="small muted gt-sub">Os ASOs concluídos em cada mês, por tipo de exame.</p>
          {r.exames ? (
            <Colunas titulo="Exames concluídos por mês, por tipo de exame" meses={d.por_mes} pilha totais
              series={series.map(({ chave, nome, cor }) => ({ chave, nome, cor }))}
              valor={(m, chave) => { const serie = SERIES_TIPO.find((x) => x.chave === chave); return serie ? doTipo(m, serie.tipos) : 0; }}
              extra={(m) => [{ nome: m.inaptos === 1 ? "inapto" : "inaptos", valor: num(m.inaptos) }, { nome: m.faltas === 1 ? "falta" : "faltas", valor: num(m.faltas) }]} />
          ) : <Vazio compacto cena="agenda" titulo="Nenhum exame concluído no período">Os ASOs concluídos aparecem aqui, mês a mês.</Vazio>}
        </section>
        {dinheiro && (
          <section className="card col" style={{ gap: 10 }} aria-labelledby="gt-dinheiro-h">
            <h2 className="h3" id="gt-dinheiro-h">Faturado e recebido por mês</h2>
            <p className="small muted gt-sub">Faturado pelo mês dos serviços; recebido pelo dia do pagamento.</p>
            {temDinheiro ? (
              <Colunas titulo="Valor faturado e valor recebido por mês" meses={d.por_mes} dinheiro
                series={[{ chave: "faturado", nome: "Faturado", cor: "var(--viz-1)" }, { chave: "recebido", nome: "Recebido", cor: "var(--viz-2)" }]}
                valor={(m, chave) => (chave === "faturado" ? m.faturado ?? 0 : m.recebido ?? 0)} />
            ) : <Vazio compacto cena="custos" titulo="Nenhuma fatura no período">As faturas das empresas aparecem aqui pelo mês dos serviços.</Vazio>}
          </section>
        )}
      </div>
      <div className="gt-ver-tabela">
        <button type="button" className="btn sm ghost" aria-expanded={tabela} aria-controls="gt-tabela-meses" onClick={() => setTabela((x) => !x)}>
          {tabela ? "Esconder a tabela" : "Ver os números em tabela"}
        </button>
      </div>
      {tabela && <TabelaMeses d={d} />}

      <TabelaEmpresas d={d} filtrada={!!empresa} podeAbrir={areaPermitida(acesso, "empresas")} antigo={antigo} />
    </>
  );
}

/* ---------------------------------------------------------------- the columns */
type Linha = { cor?: string; valor: string; nome: string };
type Serie = { chave: string; nome: string; cor: string };

/** The width a chart actually has, so its text keeps its real size instead of scaling with a viewBox. */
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

/** Round ticks for the y axis, from 0 to just above the largest value; whole steps for counts. */
function escala(max: number, inteiro: boolean) {
  if (max <= 0) return { topo: 1, ticks: [0, 1] };
  const bruto = max / 3;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const opcoes = [1, 2, 2.5, 5, 10].map((m) => m * mag).filter((p) => !inteiro || (p >= 1 && Number.isInteger(p)));
  const passo = opcoes.find((p) => p >= bruto) ?? (inteiro ? Math.max(1, Math.ceil(bruto)) : 10 * mag);
  const topo = passo * Math.ceil(max / passo);
  return { topo, ticks: Array.from({ length: Math.round(topo / passo) + 1 }, (_, i) => i * passo) };
}

/** A column whose top corners are rounded (the data end) and whose base sits square on the axis. */
const coluna = (x: number, y: number, w: number, h: number, r = 4) => {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};

/** One column per month, stacked (`pilha`) or side by side, with the app's chart pieces (styles.css, g-): the legend
 *  under it, one tooltip per month with every series (the pointer over the month, or the keyboard: one Tab stop, the
 *  arrows walk the months and the tooltip is read aloud). `totais`: the month's total on top of its column when it fits. */
function Colunas({ meses, series, valor, pilha, dinheiro, titulo, extra, totais }: {
  meses: MesIndicador[]; series: Serie[]; valor: (m: MesIndicador, chave: string) => number; pilha?: boolean; dinheiro?: boolean; titulo: string;
  extra?: (m: MesIndicador) => Linha[]; totais?: boolean;
}) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const caixa = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [dica, setDica] = useState<{ x: number; y: number; i: number } | null>(null);
  const [ativo, setAtivo] = useState<number | null>(null);  // the month the keyboard is on
  const toque = useRef(false);  // the tooltip came from a finger: it stays until the next touch elsewhere
  useEffect(() => {
    if (!dica || !toque.current) return;
    const fora = (e: PointerEvent) => { if (!caixa.current?.contains(e.target as Node)) { toque.current = false; setDica(null); } };
    document.addEventListener("pointerdown", fora);
    return () => document.removeEventListener("pointerdown", fora);
  }, [dica]);
  const n = meses.length;
  const H = 232, esq = dinheiro ? 72 : 38, dir = 8, topo = totais ? 22 : 12, base = 26;
  const soma = (m: MesIndicador) => series.reduce((s, x) => s + valor(m, x.chave), 0);
  const max = Math.max(0, ...meses.map((m) => (pilha ? soma(m) : Math.max(0, ...series.map((x) => valor(m, x.chave))))));
  const { topo: vmax, ticks } = escala(max, !dinheiro);
  const area = Math.max(0, w - esq - dir), banda = n ? area / n : 0;
  const y = (v: number) => topo + (H - topo - base) * (1 - v / vmax);
  const larg = Math.max(3, Math.min(24, pilha ? banda * 0.6 : (banda * 0.7 - 2 * (series.length - 1)) / Math.max(1, series.length)));
  const passoRotulo = Math.max(1, Math.ceil(34 / Math.max(banda, 1)));  // on a narrow phone, every other month's name
  const comTotais = !!totais && banda >= 26;
  const fmt = (v: number) => (dinheiro ? reais(v) : num(v));
  const linhas = (m: MesIndicador): Linha[] => [...series.map((s) => ({ cor: s.cor, nome: s.nome, valor: fmt(valor(m, s.chave)) })), ...(extra?.(m) ?? [])];
  const mostrar = (i: number) => (e: PointerEventReact) => {
    const box = caixa.current?.getBoundingClientRect();
    toque.current = e.pointerType !== "mouse";
    if (box) setDica({ x: e.clientX - box.left, y: e.clientY - box.top, i });
  };
  const ir = (i: number) => {
    setAtivo(i);
    const box = caixa.current?.getBoundingClientRect(), r = svg.current?.querySelector(`[data-i="${i}"]`)?.getBoundingClientRect();
    if (box && r) setDica({ x: r.left + r.width / 2 - box.left, y: r.top - box.top + 8, i });
  };
  const tecla = (e: KeyboardEvent) => {
    const i = ativo ?? n - 1;
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
    if (j === null) return;
    e.preventDefault();
    ir(Math.min(n - 1, Math.max(0, j)));
  };
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%", minHeight: H }}>
        {w > 0 && n > 0 && (
          <svg ref={svg} width={w} height={H} role="img" aria-label={`${titulo}. Use as setas para ler cada mês.`} tabIndex={0}
            onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) ir(ativo ?? n - 1); }}
            onBlur={() => { setAtivo(null); setDica(null); }} onKeyDown={tecla}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{compacto(t, !!dinheiro)}</text>
              </g>
            ))}
            {meses.map((m, i) => {
              const cx = esq + banda * i + banda / 2;
              const total = soma(m);
              let acumulado = 0;
              return (
                <g key={m.mes}>
                  {series.map((s, j) => {
                    const v = valor(m, s.chave);
                    if (v <= 0) return null;
                    // the outer end is rounded: the top of the stack, or each column side by side
                    const ultimo = !pilha || series.slice(j + 1).every((x) => valor(m, x.chave) <= 0);
                    let x0: number, y0: number, h: number;
                    if (pilha) {
                      x0 = cx - larg / 2;
                      h = y(acumulado) - y(acumulado + v) - (acumulado > 0 ? 2 : 0);  // a 2px surface gap between segments
                      y0 = y(acumulado + v);
                      acumulado += v;
                    } else {
                      const todas = series.length * larg + (series.length - 1) * 2;
                      x0 = cx - todas / 2 + j * (larg + 2);
                      y0 = y(v);
                      h = y(0) - y(v);
                    }
                    if (h <= 0) return null;
                    return <path key={s.chave} d={ultimo ? coluna(x0, y0, larg, h) : `M${x0},${y0}h${larg}v${h}h${-larg}Z`} fill={s.cor} />;
                  })}
                  {comTotais && total > 0 && <text x={cx} y={y(total) - 7} textAnchor="middle" className="g-eixo gt-topo">{fmt(total)}</text>}
                  <rect x={cx - banda / 2} y={topo} width={banda} height={H - topo - base} fill="transparent" className={`g-alvo ${ativo === i ? "ativo" : ""}`} data-i={i}
                    onPointerMove={mostrar(i)} onPointerDown={mostrar(i)}
                    onPointerLeave={(e) => { if (e.pointerType === "mouse" && ativo === null) setDica(null); }} />
                  {(n - 1 - i) % passoRotulo === 0 && <text x={cx} y={H - 8} textAnchor="middle" className="g-eixo">{mesCurto(m.mes)}</text>}
                </g>
              );
            })}
            <line x1={esq} x2={w - dir} y1={y(0)} y2={y(0)} className="g-base" />
          </svg>
        )}
      </div>
      <div className="g-legenda">{series.map((s) => <span key={s.chave}><i style={{ background: s.cor }} />{s.nome}</span>)}</div>
      {dica && meses[dica.i] && (
        <div className="g-dica" role="status" style={{ left: Math.max(0, Math.min(dica.x + 12, (caixa.current?.clientWidth ?? 0) - 210)), top: Math.max(dica.y - 12, 0) }}>
          <span className="t">{cap(meses[dica.i].nome)}</span>
          {linhas(meses[dica.i]).map((l) => <span key={l.nome} className="r">{l.cor && <i style={{ background: l.cor }} />}<b>{l.valor}</b>{l.nome}</span>)}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- the numbers of each month, as a table */
function TabelaMeses({ d }: { d: DadosIndicadores }) {
  // in the server's order (d.tipos), then any type it did not name; only the ones with exams in the period
  const nomeados = Object.keys(d.tipos);
  const todos = [...nomeados, ...d.por_mes.flatMap((m) => Object.keys(m.por_tipo)).filter((t, i, xs) => !nomeados.includes(t) && xs.indexOf(t) === i)];
  const tipos = todos.filter((t) => d.por_mes.some((m) => (m.por_tipo[t as TipoExame] ?? 0) > 0)) as TipoExame[];
  const soma = (f: (m: MesIndicador) => number) => d.por_mes.reduce((s, m) => s + f(m), 0);
  const linha = (rotulo: string, f: (k: (m: MesIndicador) => number) => number, chave: string) => (
    <tr key={chave}>
      <td className="gt-mes">{rotulo}</td>
      <td className="r num">{num(f((m) => m.exames))}</td>
      {tipos.map((t) => <td key={t} className="r num">{num(f((m) => m.por_tipo[t] ?? 0))}</td>)}
      <td className="r num">{num(f((m) => m.aptos))}</td>
      <td className="r num">{num(f((m) => m.inaptos))}</td>
      <td className="r num">{num(f((m) => m.faltas))}</td>
      <td className="r num">{num(f((m) => m.pedidos_portal))}</td>
      {d.dinheiro && <><td className="r num">{reais(f((m) => m.faturado ?? 0))}</td><td className="r num">{reais(f((m) => m.recebido ?? 0))}</td></>}
    </tr>
  );
  return (
    <section className="card flush" id="gt-tabela-meses" aria-label="Os números de cada mês">
      <div className="table-scroll">
        <table className="t gt-t">
          <thead>
            <tr>
              <th>Mês</th><th className="r">Exames</th>{tipos.map((t) => <th key={t} className="r">{d.tipos[t] ?? t}</th>)}
              <th className="r">Aptos</th><th className="r">Inaptos</th><th className="r">Faltas</th><th className="r">Pedidos pelo portal</th>
              {d.dinheiro && <><th className="r">Faturado</th><th className="r">Recebido</th></>}
            </tr>
          </thead>
          <tbody>{d.por_mes.map((m) => linha(cap(m.nome), (f) => f(m), m.mes))}</tbody>
          {d.por_mes.length > 1 && <tfoot>{linha("Total do período", soma, "total")}</tfoot>}
        </table>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- the companies */
const ORDENS = [
  ["faturado", "Maior faturamento"], ["colaboradores", "Mais colaboradores"], ["em_dia", "Menos em dia primeiro"], ["vencidos", "Mais vencidos"],
  ["nome", "Nome (A a Z)"],
] as const;
type Ordem = (typeof ORDENS)[number][0];

const comparar: Record<Ordem, (a: EmpresaIndicador, b: EmpresaIndicador) => number> = {
  faturado: (a, b) => (b.faturado ?? 0) - (a.faturado ?? 0) || b.colaboradores - a.colaboradores,
  colaboradores: (a, b) => b.colaboradores - a.colaboradores || a.nome.localeCompare(b.nome, "pt-BR"),
  // without workers (no percentage) at the end
  em_dia: (a, b) => (a.em_dia_pct ?? 101) - (b.em_dia_pct ?? 101) || b.vencidos - a.vencidos,
  vencidos: (a, b) => b.vencidos - a.vencidos || (a.em_dia_pct ?? 101) - (b.em_dia_pct ?? 101),
  nome: (a, b) => a.nome.localeCompare(b.nome, "pt-BR"),
};

function TabelaEmpresas({ d, filtrada, podeAbrir, antigo }: { d: DadosIndicadores; filtrada: boolean; podeAbrir: boolean; antigo: boolean }) {
  const [ordem, setOrdem] = useState<Ordem>(d.dinheiro ? "faturado" : "colaboradores");
  const ordens = ORDENS.filter(([k]) => k !== "faturado" || d.dinheiro);
  const lista = [...d.empresas].sort(comparar[ordem]);
  return (
    <section className="card flush" aria-labelledby="gt-empresas-h" aria-busy={antigo} style={{ opacity: antigo ? 0.55 : 1, transition: "opacity .15s" }}>
      <div className="gt-card-h">
        <div className="col">
          <h2 className="h3" id="gt-empresas-h">Empresas</h2>
          <span className="small muted">Quem está com os exames em dia hoje, e os exames{d.dinheiro ? " e o faturamento" : ""} de cada empresa no período.</span>
        </div>
        {lista.length > 1 && (
          <label className="gt-ordem">
            <span className="small muted">Ordenar por</span>
            <select className="input" value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)}>
              {ordens.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        )}
      </div>
      {lista.length === 0 ? (
        filtrada ? (
          <Vazio compacto cena="atencao-em-dia" titulo="Esta empresa não está ativa"
            acao={<button type="button" className="btn sm" onClick={() => trocarEndereco({ empresa: null })}>Ver todas as empresas</button>}>
            Quem está em dia aparece só para as empresas ativas. Os exames e as faturas do período estão nos números acima.
          </Vazio>
        ) : (
          <Vazio compacto cena="inicio-endereco" titulo="Nenhuma empresa ativa"
            acao={podeAbrir ? <a className="btn sm" href="/empresas" onClick={onLink("/empresas")}>Ver as empresas</a> : undefined}>
            As empresas clientes ativas aparecem aqui, cada uma com quem está em dia e os exames do período.
          </Vazio>
        )
      ) : (
        <div className="table-scroll">
          <table className="t gt-t gt-cartoes">
            <thead>
              <tr>
                <th>Empresa</th>
                <th className="r">Colaboradores</th>
                <th>Em dia <Hint text="Os colaboradores ativos com todos os exames dentro da validade hoje. Os afastados contam no total." /></th>
                <th className="r">Vencidos</th>
                <th className="r">Vencem em 30 dias</th>
                <th className="r">Sem ASO</th>
                <th className="r">Exames no período</th>
                {d.dinheiro && <th className="r">Faturado</th>}
              </tr>
            </thead>
            <tbody>{lista.map((e) => <LinhaEmpresa key={e.id} e={e} dinheiro={d.dinheiro} podeAbrir={podeAbrir} />)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LinhaEmpresa({ e, dinheiro, podeAbrir }: { e: EmpresaIndicador; dinheiro: boolean; podeAbrir: boolean }) {
  const href = `/empresas/${e.id}`;
  return (
    <tr {...(podeAbrir ? linhaClicavel(href) : {})}>
      <td className="gt-cel-titulo" style={{ minWidth: 180 }}>
        {podeAbrir ? <a className="gt-nome" href={href} onClick={onLink(href)}>{e.nome}</a> : <b className="gt-nome">{e.nome}</b>}
      </td>
      <td className="r num" data-rotulo="Colaboradores">{num(e.colaboradores)}</td>
      <td className="gt-cel-inteira" data-rotulo="Em dia"><EmDia e={e} /></td>
      <td className={`r num ${e.vencidos ? "gt-ruim" : ""}`} data-rotulo="Vencidos">{num(e.vencidos)}</td>
      <td className={`r num ${e.vencendo ? "gt-atencao" : ""}`} data-rotulo="Vencem em 30 dias">{num(e.vencendo)}</td>
      <td className={`r num ${e.sem_aso ? "gt-atencao" : ""}`} data-rotulo="Sem ASO">{num(e.sem_aso)}</td>
      <td className="r num" data-rotulo="Exames no período">{num(e.exames)}</td>
      {dinheiro && <td className="r num" data-rotulo="Faturado">{reais(e.faturado)}</td>}
    </tr>
  );
}

/** How many are up to date: a bar (accent while 90% or more, warning from 70%, danger below) and the numbers as text,
 *  which are what a screen reader reads. */
function EmDia({ e }: { e: EmpresaIndicador }) {
  if (e.em_dia_pct === null) return <span className="tiny faint">Sem colaboradores ativos</span>;
  const tom = e.em_dia_pct >= 90 ? "" : e.em_dia_pct >= 70 ? "warn" : "bad";
  return (
    <span className="gt-emdia">
      <span className={`g-medidor ${tom}`} aria-hidden><i style={{ width: `${Math.min(100, Math.max(0, e.em_dia_pct))}%` }} /></span>
      <b>{pct(e.em_dia_pct)}</b>
      <span className="tiny muted">{num(e.em_dia)} de {num(e.colaboradores)}</span>
    </span>
  );
}
