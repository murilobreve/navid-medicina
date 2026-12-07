import { useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { dm, plural } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { ErrorBox, Kpi, Loading, useData } from "../../components/ui";
import type { Fatura } from "../../lib/oc";
import type { Movimento, ResumoFinanceiro } from "../../lib/types";
import { Barras, CATEGORIA_FATURAS, diaCurto, FaltaChavePix, Ferramentas, nomeCategoria, nomeCusto, nomeEntrada, reais, rotuloPeriodo, SeletorPeriodo, usePeriodo, type ItemBarra } from "./comum";
import { GraficoFluxo, gruposDias, gruposSemanas } from "./Grafico";
import { LinhaMovimento } from "./Fluxo";

/** A bill's `link`: where it lives when it is not a cost's (a tax launched in the fluxo de caixa). */
type Resumo = Omit<ResumoFinanceiro, "contas"> & { contas: (ResumoFinanceiro["contas"][number] & { link?: string })[] };
/** GET /api/oc/faturas (app/faturamento.py): the invoices, the companies still to invoice and the totals. */
interface ListaFaturas { faturas: Fatura[]; a_faturar: { empresa_id: number; empresa: string; competencia_nome: string; total: number }[];
  resumo: { abertas: number; atrasadas: number; pagas: number } }
const FATURAS = "/financeiro";

/** Financeiro, the summary: the period's money at a glance, its chart, the companies' invoices open and late, and the
 *  next bills. Its numbers are the fluxo de caixa's (money that reached or left the bank), as their labels say. */
export default function Geral() {
  const { ov } = useApp();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const per = usePeriodo(hoje);
  const { data, error, reload } = useData<Resumo>(hoje ? `/financeiro/resumo?periodo=${per.periodo}&data=${per.data}` : null, 0, true);
  const cabeca = <Ferramentas>{hoje && <SeletorPeriodo per={per} />}</Ferramentas>;
  if (error && !data) return <>{cabeca}<ErrorBox msg={error} retry={reload} /></>;
  if (!data || !ov) return <>{cabeca}<Loading /></>;
  const k = data.kpis;
  const nome = per.periodo === "dia" ? "no dia" : per.periodo === "semana" ? "na semana" : "no mês";
  const sobra = per.periodo === "dia" ? "do dia" : per.periodo === "semana" ? "da semana" : "do mês";
  const fluxoLink = `/financeiro?aba=fluxo${per.periodo !== "mes" ? `&periodo=${per.periodo}` : ""}${per.data !== hoje ? `&data=${per.data}` : ""}`;
  const aEntrar = data.grafico.totais.previsto_entrar;

  return (
    <div className={`fin-pagina ${data.de !== per.de ? "carregando-periodo" : ""}`}>
      {cabeca}
      {!data.chave_pix && <FaltaChavePix>Sem ela, as faturas das empresas saem sem o código Pix para pagar.</FaltaChavePix>}
      <div className="kstrip">
        <Kpi lead label={`Entrou no caixa ${nome}`} value={reais(k.entrou)} sub={k.previsto_entrar > k.entrou ? `de ${reais(k.previsto_entrar)} previstos` : k.entrou > 0 ? "tudo o que era previsto" : "nada previsto"}
          hint="Tudo o que chegou ao banco no período: as faturas pagas pelas empresas (sem o imposto que elas retiveram) e as outras entradas do fluxo de caixa." />
        {/* what is still open, for the period on the screen: up to today in the current one, what fell due in a past one, what is expected in a coming one */}
        {per.atual ? (
          <Kpi label="Em aberto até hoje" value={reais(k.a_receber)} sub={k.atrasado > 0 ? <span style={{ color: "var(--bad)" }}>{reais(k.atrasado)} em atraso</span> : "nada em atraso"}
            hint="Faturas e outras entradas que venceram até hoje e ainda não chegaram ao banco." href={FATURAS} onClick={onLink(FATURAS)} />
        ) : per.futuro ? (
          <Kpi label="Previsto a entrar" value={reais(aEntrar)} sub="vence no período" hint="Faturas e outras entradas que vencem no período." />
        ) : (
          <Kpi label="Ficou em aberto" value={reais(aEntrar)} bad={aEntrar > 0} sub={aEntrar > 0 ? "venceu no período e não entrou" : "tudo o que venceu entrou"}
            hint="Faturas e outras entradas que venceram no período e ainda não chegaram ao banco." href={FATURAS} onClick={onLink(FATURAS)} />
        )}
        <Kpi label={`Saiu do caixa ${nome}`} value={reais(k.saiu)} sub={k.previsto_sair > k.saiu ? `de ${reais(k.previsto_sair)} previstos` : "custos e saídas pagos"}
          hint="Custos, impostos e outras saídas pagos no período, como no fluxo de caixa." />
        <Kpi label={k.sobrou >= 0 ? `Sobra ${sobra}` : `Faltou ${nome}`} value={reais(Math.abs(k.sobrou))} bad={k.sobrou < 0} sub="o que entrou no caixa menos o que saiu"
          hint="Entrou no caixa menos saiu do caixa, no período. É o mesmo número do fluxo de caixa." />
      </div>

      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <div className="col" style={{ gap: 20, minWidth: 0 }}>
        <section className="card fin-secao">
          <div className="fin-secao-h">
            <div className="col" style={{ gap: 2 }}><h2 className="h3">{per.periodo === "dia" ? "O que entrou e saiu" : "Entradas, saídas e saldo"}</h2><span className="small muted">{rotuloPeriodo(per.periodo, data.de, data.ate, hoje)}</span></div>
            <a className="btn sm ghost" href={fluxoLink} onClick={onLink(fluxoLink)}>Abrir o fluxo de caixa<ArrowRight size={14} /></a>
          </div>
          {!data.tem_cadastro ? <Convite /> : !data.grafico.tem_dados ? (
            <p className="small muted">Nada entrou nem saiu {nome === "no dia" ? "neste dia" : nome === "na semana" ? "nesta semana" : "neste mês"}.</p>
          ) : per.periodo === "dia" ? <ListaDia data={data} hoje={hoje} link={fluxoLink} /> : (
            <GraficoFluxo compacto previstos hoje={hoje} titulo={`Entradas, saídas e saldo, ${rotuloPeriodo(per.periodo, data.de, data.ate, hoje)}`}
              grupos={per.periodo === "mes" ? gruposSemanas(data.grafico.semanas) : gruposDias(data.grafico.dias, false)} />
          )}
        </section>
        <DeOndeVem data={data} />
        </div>
        <div className="col" style={{ gap: 20, minWidth: 0 }}>
          <FaturasConcisa hoje={hoje} />
          <ProximasContas data={data} hoje={hoje} />
        </div>
      </div>
    </div>
  );
}

/** With no cost nor entry yet: a short invitation in the chart's place. */
function Convite() {
  return (
    <div className="fin-convite">
      <p className="small">Cadastre as contas da clínica (aluguel, energia, laboratório parceiro) e gere as faturas das empresas. Aqui aparece um gráfico do que entra, do que sai e do saldo.</p>
      <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
        <a className="btn sm primary" href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")}><Plus size={14} />Cadastrar custos</a>
        <a className="btn sm" href="/financeiro?aba=fluxo&novo=entrada" onClick={onLink("/financeiro?aba=fluxo&novo=entrada")}><Plus size={14} />Lançar uma entrada</a>
      </div>
    </div>
  );
}

/** A day has no chart: its movements, the first few, and the way to all of them in the fluxo. */
function ListaDia({ data, hoje, link }: { data: ResumoFinanceiro; hoje: string; link: string }) {
  return (
    <>
      <ul className="fin-movs">{data.movimentos.map((m) => <LinhaMovimento key={m.id} m={m} hoje={hoje} />)}</ul>
      {data.n_movimentos > data.movimentos.length && (
        <a className="small fin-rodape" href={link} onClick={onLink(link)}>Ver os {data.n_movimentos} movimentos do dia no fluxo de caixa</a>
      )}
    </>
  );
}

/** Whole days from a due date to today. */
const diasDesde = (d: string, hoje: string) => Math.max(0, Math.round((Date.parse(`${hoje}T12:00:00`) - Date.parse(`${d.slice(0, 10)}T12:00:00`)) / 86400000));

/** The companies' invoices at a glance: the late ones first (the oldest three), what is still open, and the companies
 *  with something to invoice. The invoices themselves are in their own tab (pages/oc/Faturamento.tsx). */
function FaturasConcisa({ hoje }: { hoje: string }) {
  const { data, error } = useData<ListaFaturas>("/oc/faturas");
  const atrasadas = (data?.faturas ?? []).filter((f) => f.situacao === "atrasada").sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const abertas = (data?.faturas ?? []).filter((f) => f.situacao === "aberta").length;
  return (
    <section className="card fin-secao fin-concisa">
      <div className="fin-secao-h"><h2 className="h3">Faturas das empresas</h2></div>
      {!data ? <p className="small muted">{error ?? "Carregando as faturas."}</p> : (
        <>
          {atrasadas.length === 0 ? <p className="small muted">Nenhuma fatura em atraso.</p> : (
            <>
              <p className="small"><b style={{ color: "var(--bad)" }}>{plural(atrasadas.length, "fatura em atraso", "faturas em atraso")}</b>, {reais(data.resumo.atrasadas)}</p>
              <ul className="fin-mini">
                {atrasadas.slice(0, 3).map((f) => (
                  <li key={f.id}>
                    <span className="col" style={{ gap: 0, minWidth: 0 }}>
                      <b className="ellipsis">{f.empresa}</b>
                      <span className="tiny muted">{f.competencia_nome}, venceu em {dm(f.vencimento)} ({plural(diasDesde(f.vencimento, hoje), "dia", "dias")})</span>
                    </span>
                    <b className="num">{reais(f.valor)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="small muted fin-rodape">Em aberto, no prazo: <b className="num">{reais(data.resumo.abertas)}</b> em {plural(abertas, "fatura", "faturas")}
            {data.a_faturar.length > 0 && <>. A faturar: {plural(data.a_faturar.length, "empresa", "empresas")}</>}</p>
        </>
      )}
      <a className="btn sm ghost fin-ver" href={FATURAS} onClick={onLink(FATURAS)}>Ver as faturas<ArrowRight size={14} /></a>
    </section>
  );
}

function ProximasContas({ data, hoje }: { data: Resumo; hoje: string }) {
  // a monthly cost is one line: its first bill still open (the overdue one, else the next), not one per month
  const contas = data.contas.filter((d, i, xs) => !d.custo_id || xs.findIndex((x) => x.custo_id === d.custo_id) === i).slice(0, 3);
  return (
    <section className="card fin-secao fin-concisa">
      <div className="fin-secao-h"><h2 className="h3">Próximas contas</h2></div>
      {contas.length === 0 ? <p className="small muted">Nenhuma conta a pagar por enquanto.</p> : (
        <ul className="fin-mini">
          {contas.map((d) => (
            <li key={`${d.link ? "l" : "d"}${d.id}`}>
              <button type="button" className="linkbtn mudo fin-conta" onClick={() => navigate(d.link ?? `/financeiro?aba=custos&mes=${d.data.slice(0, 7)}`)}>
                <span className="col" style={{ gap: 0, minWidth: 0, textAlign: "left" }}>
                  <b>{d.descricao}</b>
                  <span className="tiny" style={{ color: d.vencida ? "var(--bad)" : "var(--muted)" }}>{d.vencida ? `venceu ${dm(d.data)}` : d.data === hoje ? "vence hoje" : `vence ${diaCurto(d.data, hoje).toLowerCase()}`}</span>
                </span>
              </button>
              <b className="num">{reais(d.valor)}</b>
            </li>
          ))}
        </ul>
      )}
      <a className="btn sm ghost fin-ver" href="/financeiro?aba=custos" onClick={onLink("/financeiro?aba=custos")}>Ver custos<ArrowRight size={14} /></a>
    </section>
  );
}

/** The period's income by what it was: the companies' invoices apart from the other entries (the summary's own sum
 *  is by origin only, where the invoices are "Outras fontes"), from the fluxo de caixa's movements. */
function entradasPorCategoria(movs: Movimento[]): ItemBarra[] {
  const grupos = new Map<string, ItemBarra>();
  for (const m of movs) {
    if (m.tipo !== "entrada") continue;
    const fatura = m.origem === "externo" && m.categoria === CATEGORIA_FATURAS;
    const chave = fatura ? "faturas" : m.origem === "externo" ? `externo:${m.categoria}` : m.origem;
    const nome = fatura ? "Faturas das empresas" : m.origem === "externo" ? nomeEntrada(m.categoria, m.nome_categoria) : nomeCategoria(m);
    const g = grupos.get(chave) ?? { chave, nome, valor: 0, previsto: 0 };
    if (m.situacao === "realizado") g.valor += m.valor; else g.previsto += m.valor;
    grupos.set(chave, g);
  }
  return [...grupos.values()].sort((a, b) => b.valor + b.previsto - (a.valor + a.previsto));
}
/** A cost's category, or another outgoing's ("imposto:das"), in the clinic's words. */
const nomeSaida = (c: ResumoFinanceiro["por_categoria"][number]) => {
  const [origem, categoria] = c.categoria.includes(":") ? c.categoria.split(":") : ["custo", c.categoria];
  return origem === "custo" ? nomeCusto(categoria, c.nome) : nomeCategoria({ tipo: "saida", origem, categoria, nome_categoria: c.nome });
};

/** Where the money comes from (the companies' invoices, the other entries) and where it goes (the five largest, then the rest).
 *  The invoices apart need the fluxo's movements, which only whoever sees the cash reads (app/equipe.py): the others see
 *  the summary's own sum by origin, its "Outras fontes" named for what it holds here. */
function DeOndeVem({ data }: { data: ResumoFinanceiro }) {
  const [previstos, setPrevistos] = useState(true);
  const caixa = useAcesso().pode("financeiro_caixa");
  const { data: fluxo } = useData<{ movimentos: Movimento[] }>(caixa ? `/fluxo?de=${data.de}&ate=${data.ate}` : null, 0, true);
  const entradas: ItemBarra[] = caixa ? (fluxo ? entradasPorCategoria(fluxo.movimentos) : [])
    : data.por_origem.map((o) => ({ chave: o.origem, nome: o.origem === "externo" ? "Faturas das empresas e outras entradas" : o.nome, valor: o.valor, previsto: o.previsto }));
  const todas = data.por_categoria.map((c) => ({ chave: c.categoria, nome: nomeSaida(c), valor: c.valor, previsto: c.previsto }));
  const saidas: ItemBarra[] = todas.length > 6 ? [...todas.slice(0, 5), {
    chave: "outras", nome: `Outras ${todas.length - 5} categorias`, valor: todas.slice(5).reduce((t, c) => t + c.valor, 0), previsto: todas.slice(5).reduce((t, c) => t + c.previsto, 0),
  }] : todas;
  if (!entradas.length && !saidas.length) return null;
  const escala = Math.max(0, ...[...entradas, ...saidas].map((i) => i.valor + (previstos ? i.previsto : 0)));
  return (
    <section className="card fin-secao fin-onde-sec">
      <div className="fin-secao-h">
        <div className="col" style={{ gap: 2 }}><h2 className="h3">De onde vem e para onde vai</h2><span className="small muted">Em cor cheia, o que já aconteceu; listrado, o que ainda está previsto.</span></div>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={previstos} onChange={(e) => setPrevistos(e.target.checked)} />Mostrar previstos</label>
      </div>
      <div className="fin-onde">
        <div className="col" style={{ gap: 10 }}><h3 className="fin-sub">Entradas</h3><Barras itens={entradas} cor="var(--viz-1)" rotulo="Entradas por origem" previstos={previstos} escala={escala} /></div>
        <div className="col" style={{ gap: 10 }}><h3 className="fin-sub">Saídas</h3><Barras itens={saidas} cor="var(--viz-2)" rotulo="Saídas por categoria" previstos={previstos} escala={escala} /></div>
      </div>
    </section>
  );
}
