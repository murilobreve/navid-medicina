import { useState } from "react";
import { ArrowRight, Plus } from "lucide-react";
import { useApp } from "../../App";
import { dm, plural } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { ErrorBox, Kpi, Loading, useData } from "../../components/ui";
import type { LinhaCobranca, ResumoFinanceiro } from "../../lib/types";
import { Barras, diaCurto, Ferramentas, reais, ReceberDrawer, rotuloPeriodo, SeletorPeriodo, useCobrarPix, usePeriodo, type ItemBarra } from "./comum";
import { GraficoFluxo, gruposDias, gruposSemanas } from "./Grafico";
import { LinhaMovimento } from "./Fluxo";

/** informado_em: the patient said they paid, waiting for the psychologist to find it in the bank. A bill's `link`: where
 *  it lives when it is not a cost's (a tax launched in the fluxo de caixa). */
type Antiga = LinhaCobranca & { informado_em?: string | null };
type Resumo = Omit<ResumoFinanceiro, "cobranca" | "contas"> & { cobranca: Omit<ResumoFinanceiro["cobranca"], "antigas"> & { n_avisados?: number; antigas: Antiga[] };
  contas: (ResumoFinanceiro["contas"][number] & { link?: string })[] };

/** Financeiro, the summary: the period's money at a glance, its chart, who owes and the next bills. Its numbers are
 *  the fluxo de caixa's (money that reached or left the bank), as their labels say. */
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
      {!data.chave_pix && (
        <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
          <span><b>Falta a sua chave Pix.</b> Sem ela, o paciente não vê o QR code para pagar.</span>
          <a className="btn sm primary" href="/configuracoes?aba=pagamentos" onClick={onLink("/configuracoes?aba=pagamentos")}>Cadastrar chave Pix</a>
        </div>
      )}
      <div className="kstrip">
        <Kpi lead label={`Entrou no caixa ${nome}`} value={reais(k.entrou)} sub={k.previsto_entrar > k.entrou ? `de ${reais(k.previsto_entrar)} previstos` : k.entrou > 0 ? "tudo o que era previsto" : "nada previsto"}
          hint="Tudo o que chegou ao banco no período: sessões e convênios (sem o que o convênio reteve ou glosou) e as outras entradas do fluxo de caixa." />
        {/* what is still open, for the period on the screen: up to today in the current one, what fell due in a past one, what is expected in a coming one */}
        {per.atual ? (
          <Kpi label="Em aberto até hoje" value={reais(k.a_receber)} sub={k.atrasado > 0 ? <span style={{ color: "var(--bad)" }}>{reais(k.atrasado)} em atraso</span> : "nada em atraso"}
            hint="Cobranças e entradas que venceram até hoje e ainda não chegaram ao banco, sem o que o convênio retém." href="/financeiro?aba=cobranca" onClick={onLink("/financeiro?aba=cobranca")} />
        ) : per.futuro ? (
          <Kpi label="Previsto a entrar" value={reais(aEntrar)} sub="vence no período" hint="Cobranças e entradas que vencem no período, sem o que o convênio retém." />
        ) : (
          <Kpi label="Ficou em aberto" value={reais(aEntrar)} bad={aEntrar > 0} sub={aEntrar > 0 ? "venceu no período e não entrou" : "tudo o que venceu entrou"}
            hint="Cobranças e entradas que venceram no período e ainda não chegaram ao banco." href="/financeiro?aba=cobranca&filtro=atrasadas" onClick={onLink("/financeiro?aba=cobranca&filtro=atrasadas")} />
        )}
        <Kpi label={`Saiu do caixa ${nome}`} value={reais(k.saiu)} sub={k.previsto_sair > k.saiu ? `de ${reais(k.previsto_sair)} previstos` : "custos e saídas pagos"}
          hint="Custos, impostos e outras saídas pagos no período, como no fluxo de caixa." />
        <Kpi label={k.sobrou >= 0 ? `Sobra ${sobra}` : `Faltou ${nome}`} value={reais(Math.abs(k.sobrou))} bad={k.sobrou < 0} sub="o que entrou no caixa menos o que saiu"
          hint="Entrou no caixa menos saiu do caixa, no período. É o mesmo número do fluxo de caixa." />
      </div>
      {(data.cobranca.n_avisados ?? 0) > 0 && (
        <div className="note row wrap" style={{ justifyContent: "space-between" }}>
          <span><b>{data.cobranca.n_avisados === 1 ? "Um paciente avisou que pagou." : `${data.cobranca.n_avisados} pacientes avisaram que pagaram.`}</b> Confira no banco e confirme o recebimento.</span>
          <a className="btn sm" href="/financeiro?aba=cobranca" onClick={onLink("/financeiro?aba=cobranca")}>Conferir</a>
        </div>
      )}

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
          <CobrancaConcisa data={data} />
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
      <p className="small">Cadastre as contas da clínica (aluguel, energia, internet) e o que entra além das sessões. Aqui aparece um gráfico do que entra, do que sai e do saldo.</p>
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

function CobrancaConcisa({ data }: { data: Resumo }) {
  const { cobrar, janela } = useCobrarPix();
  const [receber, setReceber] = useState<Antiga | null>(null);
  const c = data.cobranca;
  return (
    <section className="card fin-secao fin-concisa">
      <div className="fin-secao-h"><h2 className="h3">Cobrança</h2></div>
      {c.n_atrasadas === 0 ? <p className="small muted">Nada em atraso.</p> : (
        <>
          <p className="small"><b style={{ color: "var(--bad)" }}>{plural(c.n_atrasadas, "cobrança em atraso", "cobranças em atraso")}</b>, {reais(c.atrasado)}</p>
          <ul className="fin-mini">
            {c.antigas.map((x) => (
              <li key={x.id}>
                <span className="col" style={{ gap: 0, minWidth: 0 }}>
                  <a className="fin-link" href={`/pacientes/${x.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${x.patient_id}?aba=financeiro`)}>{x.nome}</a>
                  {/* the patient said they paid: it waits for the bank, never charged again meanwhile */}
                  {!x.convenio_id && x.informado_em ? <span className="tiny muted">Avisou que pagou em {dm(x.informado_em)}, aguardando confirmação</span>
                    : <span className="tiny muted">{plural(x.dias ?? 0, "dia", "dias")} de atraso{x.convenio_nome ? `, ${x.convenio_nome}` : ""}</span>}
                </span>
                <b className="num">{reais(x.valor)}</b>
                {!x.convenio_id && (x.informado_em ? <button type="button" className="btn sm" onClick={() => setReceber(x)}>Confirmar recebimento</button>
                  : <button type="button" className="btn sm" onClick={() => cobrar(x, x.nome.split(" ")[0])}>{x.cobrado_em ? "Cobrar de novo" : "Cobrar via Pix"}</button>)}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="small muted fin-rodape">Próximos 7 dias: <b className="num">{reais(c.proximos)}</b> em {plural(c.n_proximos, "sessão", "sessões")}</p>
      <a className="btn sm ghost fin-ver" href="/financeiro?aba=cobranca" onClick={onLink("/financeiro?aba=cobranca")}>Ver cobrança<ArrowRight size={14} /></a>
      {janela}
      {receber && <ReceberDrawer c={receber} onClose={() => setReceber(null)} />}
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

/** Where the money comes from (patients, plans, other sources) and where it goes (the five largest, then the rest). */
function DeOndeVem({ data }: { data: ResumoFinanceiro }) {
  const [previstos, setPrevistos] = useState(true);
  const entradas: ItemBarra[] = data.por_origem.map((o) => ({ chave: o.origem, nome: o.nome, valor: o.valor, previsto: o.previsto }));
  const todas = data.por_categoria.map((c) => ({ chave: c.categoria, nome: c.nome, valor: c.valor, previsto: c.previsto }));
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
