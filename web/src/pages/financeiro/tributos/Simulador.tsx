import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Chip, ErrorBox, Field, Kpi, Loading, useData } from "../../../components/ui";
import { Ajuda } from "../../../components/Ajuda";
import type { Regime, Simulacao } from "../../../lib/types";
import { Dinheiro, brl, pct } from "./comum";
import { AjudaTrib } from "./ajudas";

type Campo = "faturamento" | "despesas" | "folha" | "contador" | "iss" | "cbs" | "preco";
type Entrada = Record<Campo, number | "">;
type Ano = 2026 | 2027;
/** Each field's range, the same the field says and checks (the ISS of 2% to 5% of the law): out of it, nothing is asked. */
const FAIXA: Record<Campo, [number, number?]> = { faturamento: [0], despesas: [0], folha: [0], contador: [0], iss: [2, 5], cbs: [0, 30], preco: [0] };
const fora = (e: Entrada) => (Object.entries(e) as [Campo, number | ""][]).some(([k, v]) => v !== "" && (Number.isNaN(v) || v < FAIXA[k][0] || (FAIXA[k][1] != null && v > FAIXA[k][1]!)));

/** An empty amount is zero (never the average behind a blank field); an empty rate keeps the reference one, which
 *  the note under the price says. */
const consulta = (e: Entrada) => "?" + (Object.entries(e) as [Campo, number | ""][])
  .filter(([k, v]) => v !== "" || (k !== "iss" && k !== "cbs")).map(([k, v]) => `${k}=${v === "" ? 0 : v}`).join("&");

/** What the month costs in each option: the taxes and, with a company, its accountant. */
const custo = (r: Regime) => r.imposto + r.contador;
/** The regimes by the CPF: today's and 2027's, as a contributor of IBS and CBS. */
const ePf = (r: Regime) => r.chave === "pf" || r.chave === "pf_2027";

/** "Quanto de imposto a clínica pagaria em cada regime": a typical month in a few plain steps, the cheapest Simples
 *  Nacional and the Lucro Presumido side by side with what is left, one sentence with the answer, a bar per option, and
 *  the accounts behind it all under "Ver o cálculo". Then the CBS in the services' prices and the Fator R. Navid
 *  Medicina do Trabalho: the clinic is a company, so an individual's regimes (the server's "pf") stay out. */
export default function Simulador() {
  const [e, setE] = useState<Entrada | null>(null);
  const [q, setQ] = useState("");
  const [ano, setAno] = useState<Ano>(2026);
  const inicial = useRef<Entrada | null>(null);  // what the first answer filled in: asking again for it is the same answer
  const { data, error, reload } = useData<Simulacao>(`/tributos/simulador${q}`, 0, true);
  useEffect(() => {
    if (data && !e) { const x = { ...data.entrada, preco: data.preco.preco }; inicial.current = x; setE(x); }
  }, [data, e]);
  useEffect(() => {  // a pause in the typing asks again, not each key; nothing while a field can't be read or is out of range, nor for the first values
    if (!e || fora(e)) return;
    const t = window.setTimeout(() => setQ((atual) => (atual || consulta(e) !== consulta(inicial.current ?? e) ? consulta(e) : atual)), 350);
    return () => window.clearTimeout(t);
  }, [e]);
  if (!data && error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !e) return <Loading />;
  const set = (k: Campo) => (v: number | "") => setE({ ...e, [k]: v });
  const fr = data.fator_r;
  const fat = data.entrada.faturamento;
  // a clinic is a company: the year's company regimes only, the cheapest Simples beside the Lucro Presumido
  const doAno = data.regimes.filter((r) => r.ano === ano && !ePf(r));
  const porCusto = [...doAno].sort((a, b) => custo(a) - custo(b));
  const simples = porCusto.find((r) => r.chave.startsWith("simples"));
  const presumido = porCusto.find((r) => r.chave.startsWith("presumido"));
  const menor = porCusto[0]?.chave;
  const max = Math.max(1, ...doAno.map(custo));
  return (
    <>
      <section className="card col sim-entrada" style={{ gap: 16 }} aria-labelledby="sim-entrada">
        <div className="col trib-cab" style={{ gap: 6 }}>
          <h2 className="h3" id="sim-entrada">Quanto de imposto a clínica pagaria em cada regime</h2>
          <p className="small muted">Coloque os números de um mês comum da clínica. O simulador compara o Simples Nacional e o Lucro Presumido.
            Não sabe um número? Toque no <span className="sim-q" aria-hidden>?</span> ao lado dele.</p>
        </div>
        <fieldset className="sim-passo">
          <legend><span className="n" aria-hidden>1</span>O que entra e o que sai</legend>
          <div className="trib-campos dois">
            <Field label="Faturamento por mês" ajuda={<AjudaTrib k="faturamento" />}>
              <Dinheiro valor={e.faturamento} onChange={set("faturamento")} min={0} label="Faturamento por mês" />
            </Field>
            <Field label="Custos por mês" ajuda={<AjudaTrib k="despesas" />}>
              <Dinheiro valor={e.despesas} onChange={set("despesas")} min={0} label="Custos por mês" />
            </Field>
          </div>
        </fieldset>
        <fieldset className="sim-passo">
          <legend><span className="n" aria-hidden>2</span>Da empresa<span className="tiny muted">pró-labore, contador e ISS</span></legend>
          <div className="trib-campos">
            <Field label="Pró-labore e salários por mês" ajuda={<AjudaTrib k="folha" />}>
              <Dinheiro valor={e.folha} onChange={set("folha")} min={0} label="Pró-labore e salários por mês" />
            </Field>
            <Field label="Contador por mês" ajuda={<AjudaTrib k="contador" />}>
              <Dinheiro valor={e.contador} onChange={set("contador")} min={0} label="Contador por mês" />
            </Field>
            <Field label="ISS da clínica" ajuda={<AjudaTrib k="iss_pj" />}>
              <Dinheiro valor={e.iss} onChange={set("iss")} min={FAIXA.iss[0]} max={FAIXA.iss[1]} sufixo="%" label="ISS da clínica" />
            </Field>
          </div>
        </fieldset>
        <details className="sim-passo sim-ajuste">
          <summary><span className="n" aria-hidden>3</span>Ajuste de 2027<span className="tiny muted">não precisa mexer</span></summary>
          <div className="trib-campos">
            <Field label="CBS de referência" ajuda={<AjudaTrib k="cbs" />}>
              <Dinheiro valor={e.cbs} onChange={set("cbs")} min={FAIXA.cbs[0]} max={FAIXA.cbs[1]} sufixo="%" label="CBS de referência" />
            </Field>
          </div>
        </details>
        {error && !fora(e) && <div className="note small" role="alert">{error}</div>}
      </section>

      <section className="card col sim-result" style={{ gap: 18 }} aria-labelledby="sim-result">
        <div className="sim-result-cab">
          <h2 className="h3" id="sim-result">Quanto sobra para a clínica por mês</h2>
          <div className="toggle-row" role="group" aria-label="Ano">
            {([[2026, "Hoje, em 2026"], [2027, "Em 2027"]] as const).map(([a, l]) => (
              <button key={a} type="button" aria-pressed={ano === a} className={`opt ${ano === a ? "on" : ""}`} onClick={() => setAno(a)}>{l}</button>
            ))}
          </div>
        </div>
        {fat > 0 && simples && presumido ? (
          <>
            <Veredito a={simples} b={presumido} ano={ano} />
            <div className="sim-lados">
              <Lado r={simples} titulo="Simples Nacional" sub={simples.nome} fat={fat} melhor={custo(simples) <= custo(presumido)} />
              <Lado r={presumido} titulo="Lucro Presumido" sub="IRPJ, CSLL, PIS, Cofins e ISS separados" fat={fat} melhor={custo(presumido) < custo(simples)} />
            </div>
            <p className="tiny muted">“Sobra para a clínica” é o faturamento menos os custos, os impostos{data.entrada.contador > 0 ? " e o contador" : ""}.
              {ano === 2027 && " Em 2027, mantendo os preços de hoje."}</p>

            <div className="col" style={{ gap: 8 }}>
              <h3 className="sim-sub">Quanto vai para impostos em cada opção, por mês</h3>
              <ul className="sim-barras">
                {porCusto.map((r) => (
                  <li key={r.chave} className={r.chave === menor ? "menor" : ""}>
                    <span className="nome">{r.nome}{r.chave === menor && <> <Chip tone="brand">Mais barato</Chip></>}</span>
                    <span className="trilho" aria-hidden><i style={{ width: `${Math.max(1.5, (custo(r) / max) * 100)}%` }} /></span>
                    <span className="val num">{brl(custo(r))}<span className="tiny muted"> {pct(r.efetivo, 1)}</span></span>
                  </li>
                ))}
              </ul>
              {data.entrada.contador > 0 && <p className="tiny muted">A barra inclui o contador.</p>}
            </div>

            <details className="sim-calculo">
              <summary><ChevronRight size={15} className="seta" aria-hidden />Ver o cálculo</summary>
              <div className="col" style={{ gap: 10, paddingTop: 10 }}>
                <p className="small muted">Toque numa opção para ver cada imposto. Barra em azul: o menor custo do ano nesta estimativa.</p>
                <div className="trib-regimes" role="list">
                  {doAno.map((r) => <LinhaRegime key={r.chave} r={{ ...r, menor: r.chave === menor }} max={max} fat={fat} />)}
                </div>
              </div>
            </details>
          </>
        ) : <p className="small muted">Informe um faturamento para comparar.</p>}
        <div className="callout small col" style={{ gap: 6 }}>
          <b>Antes de decidir</b>
          <span>É uma estimativa para conversar com o contador{data.entrada.contador > 0 ? "" : " (a conta não inclui o contador)"}. A troca de regime tem prazo: no Simples Nacional, a opção é feita em janeiro, para o ano todo.</span>
          <details className="sim-mais">
            <summary>Mais detalhes</summary>
            <ul className="trib-ul">
              <li>O pró-labore paga INSS de 11% do sócio (e 20% da empresa no Lucro Presumido). Lucros distribuídos até R$ 50 mil por mês da mesma empresa não têm retenção.</li>
              <li>No Lucro Presumido, o simulador usa a base de 32% dos serviços. Serviços de auxílio diagnóstico, como exames complementares, de clínica organizada como sociedade empresária e dentro das normas da Anvisa, podem ter base menor: confirme com o contador.</li>
              <li>2027 é uma estimativa: a alíquota da CBS depende de resolução do Senado (prazo até 15/12), e as contas são antes de créditos.</li>
              <li>Quem paga a clínica são empresas: com IBS e CBS fora do DAS, elas podem aproveitar o crédito. Vale fazer a conta com o contador.</li>
            </ul>
          </details>
        </div>
      </section>

      <div className="grid g-two" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 12 }} aria-labelledby="sim-preco">
          <h2 className="h3" id="sim-preco">CBS no preço dos serviços, em 2027</h2>
          <Field label="Preço de um serviço hoje" ajuda={<AjudaTrib k="preco" />}><Dinheiro valor={e.preco} onChange={set("preco")} min={0} label="Preço de um serviço hoje" /></Field>
          <dl className="trib-linhas">
            <div><dt>Mantendo o preço<span>{brl(data.preco.imposto_no_preco)} de CBS e IBS saem do preço</span></dt><dd className="num">{brl(data.preco.liquido_no_preco)}</dd></div>
            <div className="total"><dt>Preço para sobrar o mesmo<span>{brl(data.preco.imposto_no_preco_novo)} de CBS e IBS por fora</span></dt><dd className="num">{brl(data.preco.preco_mesmo_liquido)}</dd></div>
          </dl>
          <p className="tiny muted">Alíquota usada: {pct(data.aliquota_2027 / 100, 2)}. É a CBS de referência ({String(data.entrada.cbs).replace(".", ",")}%) menos 0,1 ponto em 2027 e 2028, mais 0,1% de IBS, com a redução de 60% que a LC 214 (Anexo III) dá aos serviços de saúde. Serviços que não são de saúde, como os laudos de engenharia de segurança, podem ficar fora dela: o contador confirma cada um. A alíquota final depende de resolução do Senado.</p>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-labelledby="sim-fator">
          <h2 className="h3 com-ajuda"><span id="sim-fator">Fator R e DAS</span>
            <Ajuda titulo="Fator R" onde="Pró-labore e salários dos últimos 12 meses estão no holerite e na folha que o contador fecha; a receita, em Financeiro > Impostos > Resumo.">
              <p>Só vale para empresa no Simples. É a folha (pró-labore e salários) dos últimos 12 meses dividida pela receita dos últimos 12 meses. Com 28% ou mais, a clínica paga pelo Anexo III, a partir de 6%; abaixo, pelo Anexo V, a partir de 15,5%.</p>
            </Ajuda>
          </h2>
          {data.empresa ? (
            <>
              <div className="kstrip k3 trib-k">
                <Kpi label="Últimos 12 meses" value={brl(data.empresa.rbt12)}
                  sub={data.empresa.rbt12_meses === 0 ? "RBT12: a receita do mês vezes 12"
                    : data.empresa.rbt12_meses < 12 ? `RBT12: média de ${data.empresa.rbt12_meses} ${data.empresa.rbt12_meses === 1 ? "mês" : "meses"} vezes 12` : "receita bruta (RBT12)"} />
                <Kpi label="Fator R" value={pct(data.empresa.fator_r, 1)} sub={`Anexo ${data.empresa.anexo}`} />
                <Kpi label="DAS do mês" value={brl(data.empresa.das)} sub={`${pct(data.empresa.aliquota_efetiva, 2)} efetivos`} />
              </div>
              <p className="small">{data.empresa.anexo === "V"
                ? <>Com pró-labore e salários de <b>{brl(data.empresa.folha_28)}</b> por mês você chega aos 28% e passa para o Anexo III, que começa em 6%.</>
                : <>A folha está acima de 28% da receita: a empresa fica no Anexo III. Para continuar, a folha precisa ficar em pelo menos {brl(data.empresa.folha_28)} por mês.</>}</p>
              {data.empresa.acima_do_teto && <div className="note small">A receita passou do teto do Simples (R$ 4,8 milhões).</div>}
            </>
          ) : (
            <p className="small">Nesta simulação, o Fator R é <b>{pct(fr.fator_r, 1)}</b>: Anexo {fr.anexo}, com {pct(fr.aliquota_efetiva, 2)} efetivos.
              {fr.anexo === "V" && fat > 0 && <> Com pró-labore e salários de <b>{brl(fr.folha_28)}</b> por mês você chega aos 28% e passa para o Anexo III.</>}</p>
          )}
          <p className="tiny muted">Com 28% ou mais de folha, a clínica vai para o Anexo III; abaixo, Anexo V. O DAS vence no dia 20 do mês seguinte.</p>
        </section>
      </div>
    </>
  );
}

/** The answer in one sentence: which regime costs less, and by how much a month. */
function Veredito({ a, b, ano }: { a: Regime; b: Regime; ano: Ano }) {
  const dif = Math.abs(custo(a) - custo(b));
  const quando = ano === 2026 ? "hoje" : "em 2027";
  if (dif < 1) return <p className="sim-veredito">Para a clínica, {quando}, os dois regimes ficam praticamente iguais.</p>;
  const ganha = custo(a) <= custo(b) ? a.nome : b.nome;
  return <p className="sim-veredito">Para a clínica, {quando}, <b>{ganha}</b> sai mais barato por <b className="num">{brl(dif)}</b> por mês.</p>;
}

/** One side of the comparison: what is left, big, and what went to taxes. */
function Lado({ r, titulo, sub, fat, melhor }: { r: Regime; titulo: string; sub: string; fat: number; melhor: boolean }) {
  return (
    <div className={`sim-lado ${melhor ? "melhor" : ""}`}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, alignItems: "start" }}>
        <span className="col" style={{ gap: 2, minWidth: 0 }}><b className="t">{titulo}</b><span className="tiny muted">{sub}</span></span>
        {melhor && <Chip tone="brand">Mais barato</Chip>}
      </div>
      <span className="small muted fica">Sobra para a clínica</span>
      <span className="v num">{brl(r.liquido)}<span className="small muted"> por mês</span></span>
      <span className="small">Impostos: <b className="num">{brl(r.imposto)}</b> por mês{fat > 0 && <span className="muted">, {pct(r.efetivo, 1)} do que entrou</span>}</span>
      {r.contador > 0 && <span className="small muted">Contador: {brl(r.contador)} por mês</span>}
    </div>
  );
}

/** One regime: the bar (blue for the year's lowest, gray for the rest), the tax and what is left; opens to the account. */
function LinhaRegime({ r, max, fat }: { r: Regime; max: number; fat: number }) {
  return (
    <details className={`trib-regime ${r.menor ? "menor" : ""}`} role="listitem">
      <summary aria-label={`${r.nome}: ${brl(r.imposto)} de imposto por mês, ${pct(r.efetivo, 1)}, sobram ${brl(r.liquido)}${r.menor ? ". O menor do ano nesta estimativa" : ""}`}>
        <span className="nome">
          <ChevronRight size={14} className="seta" aria-hidden />
          <span className="col" style={{ gap: 1 }}>
            <span>{r.nome}{r.menor && <> <Chip tone="brand">Menor</Chip></>}</span>
            {r.nota && <span className="tiny muted">{r.nota}</span>}
          </span>
        </span>
        <span className="trilho" aria-hidden><i style={{ width: `${(custo(r) / max) * 100}%` }} /></span>
        <span className="val num"><b>{brl(r.imposto)}</b><span className="muted"> {fat > 0 ? pct(r.efetivo, 1) : ""}</span></span>
        <span className="liq num"><span className="tiny muted">sobra </span>{brl(r.liquido)}</span>
      </summary>
      <ul className="trib-itens conta">
        {r.itens.map((i) => <li key={i.nome}><span>{i.nome}</span><span className="num">{brl(i.valor)}</span></li>)}
        {r.itens.length === 0 && <li><span className="muted">Nenhum imposto neste valor</span><span className="num">{brl(0)}</span></li>}
        {r.contador > 0 && <li><span>Contador (não é imposto)</span><span className="num">{brl(r.contador)}</span></li>}
      </ul>
    </details>
  );
}
