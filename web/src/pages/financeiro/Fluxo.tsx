import { useEffect, useState } from "react";
import { Download, Minus, Plus } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { dm } from "../../lib/format";
import { navigate, useLocation } from "../../lib/router";
import { Chip, ErrorBox, Kpi, Loading, Vazio, useAction, useData } from "../../components/ui";
import type { Fluxo as FluxoT, Movimento, TotaisFluxo } from "../../lib/types";
import { diaCurto, diaLongo, Ferramentas, nomeCategoria, nomeForma, reais, ReceberDrawer, rotuloPeriodo, SeletorPeriodo, SITUACAO, usePeriodo, Valor } from "./comum";
import { GraficoFluxo, gruposDias } from "./Grafico";
import { EditarLancamento, NovaEntrada, NovaSaida, SaldoInicial } from "./Lancar";

type Filtro = "tudo" | "entrada" | "saida";
const PREVISTOS = "navid:fluxo:previstos";
/** saldo_previsto_fim: the bank at the end of a period not over yet (app/financeiro.saldo_previsto). */
type Dados = FluxoT & { totais: TotaisFluxo & { saldo_previsto_fim: number | null } };

/** The fluxo de caixa: everything that came in and went out, by day, week or month. (frente financeiro) */
export default function Fluxo() {
  const { ov } = useApp();
  const loc = useLocation();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const per = usePeriodo(hoje);
  const { data, error, reload } = useData<Dados>(hoje ? `/fluxo?de=${per.de}&ate=${per.ate}` : null, 0, true);
  const [anteriores, setAnteriores] = useState(false);  // the days before today that only have what already happened
  const [filtro, setFiltro] = useState<Filtro>("tudo");
  const [previstos, setPrevistosEstado] = useState(() => { try { return localStorage.getItem(PREVISTOS) !== "0"; } catch { return true; } });
  const setPrevistos = (v: boolean) => { setPrevistosEstado(v); try { localStorage.setItem(PREVISTOS, v ? "1" : "0"); } catch { /* private window */ } };
  const [novo, setNovo] = useState<"entrada" | "saida" | null>(() => (loc.params.get("novo") === "entrada" ? "entrada" : loc.params.get("novo") === "saida" ? "saida" : null));
  const [editar, setEditar] = useState<number | null>(null);
  const [saldo, setSaldo] = useState(false);
  // "Lançar uma entrada" from the overview opens the panel once; the address forgets it so Back does not reopen it
  useEffect(() => {
    if (!loc.params.get("novo")) return;
    const q = new URLSearchParams(loc.search);
    q.delete("novo");
    history.replaceState(null, "", `${loc.path}?${q}`);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const cabeca = (
    <Ferramentas acoes={<>
      <button type="button" className="btn" onClick={() => setNovo("entrada")}><Plus size={15} />Nova entrada</button>
      <button type="button" className="btn" onClick={() => setNovo("saida")}><Minus size={15} />Nova saída</button>
    </>}>
      {hoje && <SeletorPeriodo per={per} />}
    </Ferramentas>
  );
  const paineis = (
    <>
      {novo === "entrada" && <NovaEntrada hoje={hoje} onClose={() => setNovo(null)} />}
      {novo === "saida" && <NovaSaida hoje={hoje} onClose={() => setNovo(null)} />}
      {editar !== null && <EditarLancamento id={editar} hoje={hoje} onClose={() => setEditar(null)} />}
      {saldo && data && <SaldoInicial atual={data.saldo_config} hoje={hoje} onClose={() => setSaldo(false)} />}
    </>
  );
  if (error && !data) return <>{cabeca}<ErrorBox msg={error} retry={reload} />{paineis}</>;
  if (!data) return <>{cabeca}<Loading />{paineis}</>;
  const t = data.totais;
  const movs = data.movimentos.filter((m) => (filtro === "tudo" || m.tipo === filtro) && (previstos || m.situacao === "realizado"));
  // a month is long: in the current period, what already happened before today folds away; what is late stays in sight
  const dobra = per.periodo !== "dia" && per.atual && !anteriores;
  const escondidos = dobra ? movs.filter((m) => m.data < hoje && m.situacao === "realizado") : [];
  const dias = new Map<string, Movimento[]>();
  for (const m of movs) if (!escondidos.includes(m)) dias.set(m.data, [...(dias.get(m.data) ?? []), m]);
  const saldoDia = new Map(data.dias.map((d) => [d.data, d.saldo]));
  const csv = `/api/fluxo.csv?de=${data.de}&ate=${data.ate}`;
  const nome = per.periodo === "dia" ? "do dia" : per.periodo === "semana" ? "da semana" : "do mês";
  const no = per.periodo === "dia" ? "no dia" : per.periodo === "semana" ? "na semana" : "no mês";
  const passado = data.ate < hoje;

  return (
    <div className={`fin-pagina ${data.de !== per.de ? "carregando-periodo" : ""}`}>
      {cabeca}
      {!data.tem_saldo && (
        <div className="callout row wrap fin-saldo-convite">
          <span>Quanto havia em caixa? Informe uma vez e o fluxo mostra o saldo de cada dia. Sem isso, aparece o resultado do período.</span>
          <button type="button" className="btn sm" onClick={() => setSaldo(true)}>Informar saldo</button>
        </div>
      )}
      <div className="kstrip k6">
        <Kpi lead label="Entrou no caixa" value={reais(t.entrou)} sub={`recebido ${nome}`} hint="As faturas pagas pelas empresas (sem o imposto que elas retiveram) e as outras entradas, no dia em que chegaram." />
        <Kpi label="Saiu do caixa" value={reais(t.saiu)} sub={`pago ${nome}`} hint="Custos, impostos e outras saídas, no dia em que foram pagos." />
        <Kpi label={t.resultado >= 0 ? `Sobra ${nome}` : `Faltou ${no}`} value={reais(Math.abs(t.resultado))} bad={t.resultado < 0} sub="entrou menos saiu" />
        <Kpi label="A entrar" value={reais(t.previsto_entrar)} sub={t.atrasado_entrar ? <span style={{ color: "var(--bad)" }}>{reais(t.atrasado_entrar)} em atraso</span> : `ainda a receber ${nome}`} />
        <Kpi label="A pagar" value={reais(t.previsto_sair)} sub={t.atrasado_sair ? <span style={{ color: "var(--bad)" }}>{reais(t.atrasado_sair)} vencido</span> : `ainda a pagar ${nome}`} />
        {!data.tem_saldo ? <Kpi label="Resultado previsto" value={reais(t.resultado + t.previsto_entrar - t.previsto_sair)} sub="com o que ainda vem" />
          : passado ? <Kpi label="Saldo em caixa" value={reais(t.saldo_final)} bad={t.saldo_final < 0} sub={<>no fim {nome}, <button type="button" className="linkish" onClick={() => setSaldo(true)}>ajustar</button></>} />
          : <Kpi label="Saldo previsto" value={reais(t.saldo_previsto_fim ?? t.saldo_final)} bad={(t.saldo_previsto_fim ?? t.saldo_final) < 0}
              hint="O saldo de hoje mais o que ainda deve entrar e sair até o fim do período, os atrasados incluídos."
              sub={<>no fim {nome}; hoje, {reais(per.atual ? t.saldo_final : data.saldo_inicial ?? 0)} (<button type="button" className="linkish" onClick={() => setSaldo(true)}>ajustar</button>)</>} />}
      </div>

      <div className="fin-filtros">
        <div className="toggle-row" role="group" aria-label="Mostrar">
          {([["tudo", "Tudo"], ["entrada", "Entradas"], ["saida", "Saídas"]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filtro === k} className={`opt ${filtro === k ? "on" : ""}`} onClick={() => setFiltro(k)}>{l}</button>
          ))}
        </div>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={previstos} onChange={(e) => setPrevistos(e.target.checked)} />Mostrar previstos</label>
        <a className="btn sm ghost" href={csv} download><Download size={14} />Exportar</a>
      </div>

      {per.periodo !== "dia" && data.movimentos.length > 0 && (
        <section className="card fin-secao">
          <div className="fin-secao-h"><div className="col" style={{ gap: 2 }}><h2 className="h3">Entradas, saídas e saldo</h2><span className="small muted">{rotuloPeriodo(per.periodo, data.de, data.ate, hoje)}, dia a dia</span></div></div>
          <GraficoFluxo grupos={gruposDias(data.dias, per.periodo === "mes")} hoje={hoje} previstos={previstos} titulo={`Entradas, saídas e saldo, ${rotuloPeriodo(per.periodo, data.de, data.ate, hoje)}`}
            emCaixa={data.tem_saldo} previstoFim={t.saldo_previsto_fim} />
        </section>
      )}

      <section className="card fin-secao fin-lista-sec">
        <div className="fin-secao-h">
          <h2 className="h3">{per.periodo !== "dia" ? "Dia a dia" : ["Hoje", "Ontem", "Amanhã"].includes(diaCurto(data.de, hoje)) ? diaCurto(data.de, hoje) : diaLongo(data.de, hoje)}</h2>
          <span className="small muted">
            {movs.length === 1 ? "1 movimento" : `${movs.length} movimentos`}
            {per.periodo === "dia" && data.de <= hoje && <>{data.tem_saldo ? ", saldo no fim do dia " : ", saldo do dia "}<b className="num">{reais(data.dias[0]?.saldo ?? 0)}</b></>}
          </span>
        </div>
        {movs.length === 0 ? (
          <Vazio compacto cena="faturas" titulo={data.movimentos.length ? "Nada com esse filtro" : "Nenhum movimento neste período"}
            acao={!data.movimentos.length ? <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}><button type="button" className="btn sm" onClick={() => setNovo("entrada")}><Plus size={14} />Nova entrada</button><button type="button" className="btn sm" onClick={() => setNovo("saida")}><Minus size={14} />Nova saída</button></div> : undefined}>
            {data.movimentos.length ? "Mude o filtro ou ligue os previstos." : "As faturas das empresas, as contas e o que você lançar aparecem aqui, dia a dia."}
          </Vazio>
        ) : (
          <div className="fin-dias">
            {escondidos.length > 0 && (
              <button type="button" className="btn sm ghost fin-anteriores" aria-expanded={false} onClick={() => setAnteriores(true)}>
                Mostrar os {escondidos.length === 1 ? "1 movimento" : `${escondidos.length} movimentos`} já realizados antes de hoje
              </button>
            )}
            {[...dias.entries()].map(([dia, lista]) => (
              <div key={dia} className={`fin-dia-bloco ${dia === hoje ? "hoje" : ""}`}>
                {per.periodo !== "dia" && <div className="fin-dia-h">
                  <b>{diaCurto(dia, hoje)}{diaCurto(dia, hoje) === "Hoje" || diaCurto(dia, hoje) === "Ontem" || diaCurto(dia, hoje) === "Amanhã" ? <span className="muted">, {dm(dia)}</span> : null}</b>
                  {dia <= hoje && <span className="tiny muted">{data.tem_saldo ? "saldo no fim do dia" : "saldo do período até aqui"} <b className="num">{reais(saldoDia.get(dia) ?? 0)}</b></span>}
                </div>}
                <ul className="fin-movs">
                  {lista.map((m) => <LinhaMovimento key={m.id} m={m} hoje={hoje} onEditar={setEditar} />)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
      {paineis}
    </div>
  );
}

/** One movement: what it was, from where or to what, who, how much, and whether it happened. A click opens it where
 *  it lives (Custos, or the entry here); what is expected has its "Registrar recebimento" or "pagamento" at hand. */
export function LinhaMovimento({ m, hoje, onEditar }: { m: Movimento; hoje: string; onEditar?: (id: number) => void }) {
  const acesso = useAcesso();
  const pode = acesso.pode(m.fonte === "cobranca" ? "financeiro_cobrar" : "financeiro_caixa");  // what the server lets this person register
  const act = useAction();
  const [receber, setReceber] = useState(false);
  const aberto = m.situacao !== "realizado";
  const abrir = () => {
    if (m.fonte !== "lancamento") navigate(m.link);
    else if (onEditar) onEditar(m.ref);
    else navigate(`/financeiro?aba=fluxo&periodo=dia&data=${m.data}`);
  };
  const rapido = () => {
    if (m.fonte === "cobranca") setReceber(true);
    else if (m.fonte === "despesa") act(() => api.put(`/despesas/${m.ref}`, { paga: true }), "Conta paga.");
    else if (m.fonte === "lancamento") act(() => api.post(`/lancamentos/${m.ref}/pagar`, {}), m.tipo === "entrada" ? "Entrada recebida." : "Saída paga.");
  };
  const [sit, tom] = SITUACAO[m.situacao];
  const quando = aberto && m.data < hoje ? `venceu ${dm(m.data)}` : "";
  // a session reads by whom it was with; anything else by what it was
  const sessao = m.fonte === "cobranca";
  const titulo = sessao ? m.quem : m.descricao, detalhe = sessao ? m.descricao : m.quem;
  const categoria = nomeCategoria(m);  // in the clinic's words (comum.tsx)
  return (
    <li className={`fin-mov ${m.tipo} ${aberto && m.fonte !== "calculado" ? "aberto" : ""}`}>
      <button type="button" className="fin-mov-corpo" onClick={abrir}>
        <span className="fin-mov-t">
          <b>{titulo}</b>
          <span className="fin-mov-meta">
            {detalhe && <span className="small muted">{detalhe}</span>}
            {m.nome_categoria !== "Sessão" && categoria !== titulo && <Chip tone="outline">{categoria}</Chip>}
            {m.fonte === "calculado" && m.base && <span className="tiny muted">{m.base}</span>}
            {m.retido > 0 && <span className="tiny muted">{reais(m.retido)} retido</span>}
            {m.glosa > 0 && <span className="tiny muted">{reais(m.glosa)} de glosa</span>}
          </span>
        </span>
      </button>
      <span className="fin-mov-v">
        <Valor tipo={m.tipo} valor={m.valor} previsto={aberto} />
        {aberto ? (
          <span className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
            {quando && <span className="tiny" style={{ color: "var(--bad)" }}>{quando}</span>}
            <Chip tone={tom}>{sit}</Chip>
          </span>
        ) : <span className="tiny muted">{sit}{m.forma && m.forma !== "convenio" ? `, ${nomeForma(m.forma)}` : ""}</span>}
      </span>
      {aberto && pode && m.fonte !== "calculado" && (
        <button type="button" className="btn sm fin-mov-acao" onClick={rapido}>{m.tipo === "entrada" ? "Registrar recebimento" : "Registrar pagamento"}</button>
      )}
      {receber && <ReceberDrawer c={{ id: m.ref, descricao: m.descricao, valor: m.bruto, vencimento: m.vencimento, convenio_id: m.convenio_id, nome: m.quem }} onClose={() => setReceber(false)} />}
    </li>
  );
}

