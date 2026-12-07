import { useState } from "react";
import { Check, Download, FileText } from "lucide-react";
import { useApp } from "../../../App";
import { api } from "../../../lib/api";
import { dm } from "../../../lib/format";
import { Chip, Drawer, ErrorBox, Loading, useAction, useData } from "../../../components/ui";
import type { CarneLeao as CarneLeaoT, CarneLeaoMes, LivroCaixaMes, SituacaoCarneLeao } from "../../../lib/types";
import { brl, dataBr, mesAno, mesNome } from "./comum";

const SITUACAO: Record<SituacaoCarneLeao, [string, "ok" | "warn" | "bad" | "brand" | "outline" | undefined]> = {
  pago: ["Pago", "ok"], a_pagar: ["A pagar", "warn"], vencido: ["Vencido", "bad"], acumula: ["Abaixo de R$ 10", "outline"],
  sem_imposto: ["Sem imposto", undefined], em_andamento: ["Mês em andamento", "brand"], futuro: ["", undefined],
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The year of the Carnê-Leão month by month, the way the Carnê-Leão Web asks for it, with each month's detail. */
export default function CarneLeao() {
  const { ov } = useApp();
  const anoAtual = Number((ov?.agora ?? "2026").slice(0, 4));
  const anos = Array.from({ length: Math.max(1, anoAtual - 2026 + 1) }, (_, i) => 2026 + i);
  const [ano, setAno] = useState(anoAtual);
  const [aberto, setAberto] = useState<string | null>(null);
  const { data, error, reload } = useData<CarneLeaoT>(`/tributos/carne-leao?ano=${ano}`, 0, true);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const pf = data.perfil === "pf" || data.perfil === "pf_2027";
  const feitos = data.meses.filter((m) => m.situacao !== "futuro");
  const t = data.totais;
  return (
    <>
      {!pf && (
        <div className="note small">Com CNPJ, o Carnê-Leão só vale para o que você recebe como pessoa física, fora da empresa. O que entra pela empresa paga os impostos da empresa: veja o Simulador.</div>
      )}
      <div className="callout small col" style={{ gap: 6 }}>
        <span><b>Como a conta é feita.</b> A base é o que você recebeu de pessoas físicas no mês, menos a dedução: o livro-caixa com o INSS pago, ou o desconto simplificado de R$ 607,20, o que for maior. Depois vem a tabela mensal e o redutor de 2026: até R$ 5 mil de rendimentos no mês o imposto zera, e de R$ 5.000,01 a R$ 7.350 ele diminui.</span>
        <span>O que veio de empresas e convênios já teve imposto retido e vai na declaração anual. O DARF tem código 0190 e vence no último dia útil do mês seguinte. Imposto abaixo de R$ 10 não gera DARF: soma no mês seguinte. Livro-caixa maior que o recebido passa para os meses seguintes do mesmo ano.</span>
      </div>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        {anos.length > 1 ? (
          <div className="toggle-row" role="group" aria-label="Ano">
            {anos.map((a) => <button key={a} type="button" aria-pressed={a === ano} className={`opt ${a === ano ? "on" : ""}`} onClick={() => setAno(a)}>{a}</button>)}
          </div>
        ) : <span className="small muted">{ano}, mês a mês</span>}
        <a className="btn sm" href={`/api/tributos/carne-leao.csv?ano=${ano}`} download><Download size={14} />Baixar CSV para o Carnê-Leão Web</a>
      </div>

      <section className="card flush trib-cl-box" aria-label={`Carnê-Leão de ${ano}`}>
        <div className="table-scroll trib-cl-tabela">
          <table className="t trib-cl">
            <thead>
              <tr>
                <th>Mês</th><th className="r">De pacientes</th><th className="r">De empresas</th><th className="r">Dedução</th><th className="r">Base</th>
                <th className="r">Imposto</th><th className="r">Redutor</th><th className="r">DARF e situação</th>
              </tr>
            </thead>
            <tbody>
              {data.meses.map((m) => m.situacao === "futuro" ? (
                <tr key={m.mes} className="futuro"><td>{cap(mesNome(m.mes))}</td><td colSpan={6} className="muted small">Ainda não começou</td><td className="r muted small">vence {dm(m.vencimento)}</td></tr>
              ) : (
                <tr key={m.mes} className="click" tabIndex={0} onClick={() => setAberto(m.mes)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAberto(m.mes); } }}
                  aria-label={`${mesNome(m.mes)}: DARF de ${brl(m.darf ?? 0)}. Abrir o detalhe`}>
                  <td className="strong">{cap(mesNome(m.mes))}</td>
                  <td className="r num">{brl((m.pf ?? 0) + (m.exterior ?? 0))}</td>
                  <td className="r num">{brl(m.pj ?? 0)}{m.retido ? <span className="tiny muted d">{brl(m.retido)} retidos</span> : null}</td>
                  <td className="r num">{brl(m.deducoes ?? 0)}<span className="tiny muted d">{m.deducao === "simplificado" ? "simplificado" : "livro-caixa"}</span></td>
                  <td className="r num">{brl(m.base ?? 0)}</td>
                  <td className="r num">{brl(m.imposto_tabela ?? 0)}</td>
                  <td className="r num">{m.redutor ? `-${brl(m.redutor)}` : brl(0)}</td>
                  <td className="r num darf"><b>{brl(m.darf ?? 0)}</b><Situacao m={m} /><Previsto m={m} /></td>
                </tr>
              ))}
            </tbody>
            {feitos.length > 0 && (
              <tfoot>
                <tr>
                  <td className="strong">Total</td><td className="r num">{brl((t.pf ?? 0) + (t.exterior ?? 0))}</td><td className="r num">{brl(t.pj ?? 0)}</td><td /><td />
                  <td className="r num">{brl(t.imposto_tabela ?? 0)}</td><td className="r num">{t.redutor ? `-${brl(t.redutor)}` : brl(0)}</td><td className="r num strong">{brl(t.darf ?? 0)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <ul className="trib-cl-lista" aria-label={`Carnê-Leão de ${ano}, mês a mês`}>
          {data.meses.filter((m) => m.situacao !== "futuro").map((m) => (
            <li key={m.mes}>
              <button type="button" onClick={() => setAberto(m.mes)}>
                <span className="col" style={{ gap: 2 }}>
                  <b>{cap(mesNome(m.mes))}</b>
                  <span className="tiny muted">{brl((m.pf ?? 0) + (m.exterior ?? 0))} de pacientes · base {brl(m.base ?? 0)}</span>
                </span>
                <span className="col" style={{ gap: 4, alignItems: "flex-end" }}>
                  <b className="num">{brl(m.darf ?? 0)}</b>
                  <Situacao m={m} />
                  <Previsto m={m} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {data.para_declaracao > 0 && <p className="small muted">{brl(data.para_declaracao)} ficaram abaixo de R$ 10 em dezembro e vão para a declaração anual.</p>}
      <p className="tiny muted">INSS: quando não há pagamento lançado no mês, a conta usa o valor do seu plano. Lance o pagamento em Custos ou no fluxo de caixa para usar o valor real. Toque num mês para ver as despesas do livro-caixa.</p>
      {aberto && <DetalheMes mes={aberto} hoje={ov.agora} onClose={() => setAberto(null)} />}
    </>
  );
}

/** The month in progress: its DARF so far, and if what is expected comes in (the calendar's number). */
function Previsto({ m }: { m: CarneLeaoMes & { darf_previsto?: number | null } }) {
  if (m.situacao !== "em_andamento" || m.darf_previsto == null) return null;
  return <span className="tiny muted d">até hoje; com o previsto, {brl(m.darf_previsto)}</span>;
}

/** The month's state; a DARF to pay says until when, and whether it is already in the fluxo de caixa. */
function Situacao({ m }: { m: CarneLeaoMes }) {
  const [rotulo, tom] = SITUACAO[m.situacao];
  const ate = m.situacao === "a_pagar" || m.situacao === "vencido" ? ` ${m.situacao === "vencido" ? "em" : "até"} ${dm(m.vencimento)}` : "";
  return (
    <span className="trib-sit">
      <Chip tone={tom}>{rotulo}{ate}</Chip>
      {m.lancado && !m.pago && m.situacao !== "pago" && <span className="tiny muted">no fluxo de caixa</span>}
    </span>
  );
}

/** One month: the account line by line, the deductible expenses (with their receipts) and what came in. */
function DetalheMes({ mes, hoje, onClose }: { mes: string; hoje: string; onClose: () => void }) {
  const { data, error } = useData<LivroCaixaMes>(`/tributos/livro-caixa?mes=${mes}`);
  const act = useAction();
  const titulo = `Carnê-Leão de ${mesAno(mes, hoje)}`;
  if (error) return <Drawer title={titulo} onClose={onClose}><p className="small">{error}</p></Drawer>;
  if (!data) return <Drawer title={titulo} onClose={onClose}><Loading /></Drawer>;
  const c: CarneLeaoMes & { darf_previsto?: number | null } = data.carne_leao;
  const podeLancar = (c.darf ?? 0) > 0 && !c.lancado && !c.pago && c.situacao !== "em_andamento";
  const lancar = () => act(() => api.post("/tributos/lancar", { data: c.vencimento, titulo: `DARF do Carnê-Leão de ${mesAno(mes, hoje)}`, valor: c.darf, categoria: "carne_leao", competencia: mes }),
    "DARF lançado no fluxo de caixa.");
  const pf = data.recebimentos.filter((r) => r.tipo !== "PJ");
  const pj = data.recebimentos.filter((r) => r.tipo === "PJ");
  const linhas: [string, string, string?][] = [
    ["Recebido de pessoas físicas", brl(c.rendimentos ?? 0)],
    ["Livro-caixa do mês", brl(c.livro_caixa ?? 0), (c.sobra_lc ?? 0) > 0 ? `${brl(c.sobra_lc ?? 0)} passam para o mês seguinte` : undefined],
    ["INSS", brl(c.inss ?? 0), c.inss_estimado ? "pelo seu plano, sem pagamento lançado" : "pago no mês"],
    ["Dedução usada", brl(c.deducoes ?? 0), c.deducao === "simplificado" ? "desconto simplificado" : "livro-caixa e INSS"],
    ["Base de cálculo", brl(c.base ?? 0)],
    ["Imposto pela tabela", brl(c.imposto_tabela ?? 0)],
    ["Redutor de 2026", c.redutor ? `-${brl(c.redutor)}` : brl(0), "Lei 15.270/2025"],
    ["Imposto do mês", brl(c.imposto ?? 0)],
  ];
  if (c.acumulado_anterior) linhas.push(["Abaixo de R$ 10 dos meses anteriores", brl(c.acumulado_anterior)]);
  return (
    <Drawer title={titulo} sub={(c.darf ?? 0) > 0 ? `DARF 0190 de ${brl(c.darf ?? 0)}, vence em ${dataBr(c.vencimento)}` : "Sem DARF neste mês"} onClose={onClose}
      footer={podeLancar ? <button type="button" className="btn primary" onClick={lancar}>Lançar o DARF no fluxo de caixa</button>
        : c.pago ? <Chip tone="ok"><Check size={12} />Pago</Chip> : c.lancado ? <Chip tone="brand"><Check size={12} />No fluxo de caixa</Chip> : undefined}>
      <dl className="trib-linhas">
        {linhas.map(([l, v, s]) => <div key={l}><dt>{l}{s && <span>{s}</span>}</dt><dd className="num">{v}</dd></div>)}
        <div className="total"><dt>{c.situacao === "em_andamento" ? "DARF até hoje" : "DARF"}<span>{(c.darf ?? 0) > 0 ? `vence em ${dataBr(c.vencimento)}` : (c.acumula ?? 0) > 0 ? `${brl(c.acumula ?? 0)} somam no mês seguinte` : "nada a pagar"}</span></dt><dd className="num">{brl(c.darf ?? 0)}</dd></div>
        {c.situacao === "em_andamento" && c.darf_previsto != null && (
          <div><dt>Se entrar o previsto<span>as sessões marcadas ou, se for maior, a média dos últimos três meses: é o valor usado em Prazos de impostos</span></dt><dd className="num">{brl(c.darf_previsto)}</dd></div>
        )}
      </dl>
      <h3 className="h3 trib-sub">Despesas do livro-caixa</h3>
      {data.despesas.length + data.calculados.length === 0 ? <p className="small muted">Nenhuma despesa dedutível paga neste mês. Marque as despesas como dedutíveis em Custos.</p> : (
        <ul className="trib-itens">
          {data.despesas.map((d) => (
            <li key={`${d.fonte}-${d.id}`}>
              <span className="col" style={{ gap: 1 }}><span>{d.descricao}</span><span className="tiny muted">{d.nome_categoria}, paga em {dm(d.paga_em)}</span></span>
              <span className="col" style={{ gap: 2, alignItems: "flex-end" }}>
                <b className="num">{brl(d.valor)}</b>
                {d.comprovante ? <a className="tiny" href={`/api/tributos/comprovante/${d.comprovante}`} target="_blank" rel="noreferrer"><FileText size={12} /> comprovante</a>
                  : <span className="tiny muted">sem comprovante</span>}
              </span>
            </li>
          ))}
          {data.calculados.map((d) => (
            <li key={`calc-${d.custo_id}`}>
              <span className="col" style={{ gap: 1 }}><span>{d.descricao}</span><span className="tiny muted">{d.nome_categoria}, {d.base}</span></span>
              <b className="num">{brl(d.valor)}</b>
            </li>
          ))}
        </ul>
      )}
      <h3 className="h3 trib-sub">Recebido de pessoas físicas ({pf.length})</h3>
      {pf.length === 0 ? <p className="small muted">Nada neste mês.</p> : (
        <ul className="trib-itens">
          {pf.map((r, i) => (
            <li key={i}><span className="col" style={{ gap: 1 }}><span>{r.pagador || r.paciente}</span><span className="tiny muted">{dm(r.data)}{r.doc ? `, CPF ${r.doc}` : ", sem CPF"}</span></span><b className="num">{brl(r.valor)}</b></li>
          ))}
        </ul>
      )}
      {pj.length > 0 && (
        <>
          <h3 className="h3 trib-sub">De empresas e convênios ({pj.length})</h3>
          <p className="tiny muted">Fora do Carnê-Leão: o imposto já foi retido e entra na declaração anual.</p>
          <ul className="trib-itens">
            {pj.map((r, i) => (
              <li key={i}><span className="col" style={{ gap: 1 }}><span>{r.pagador}</span><span className="tiny muted">{dm(r.data)}{r.doc ? `, CNPJ ${r.doc}` : ""}{r.retido ? `, ${brl(r.retido)} retidos` : ""}</span></span><b className="num">{brl(r.valor - r.glosa)}</b></li>
            ))}
          </ul>
        </>
      )}
    </Drawer>
  );
}
