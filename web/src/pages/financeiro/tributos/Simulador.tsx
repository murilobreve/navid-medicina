import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Chip, ErrorBox, Field, Kpi, Loading, useData } from "../../../components/ui";
import type { Regime, Simulacao } from "../../../lib/types";
import { Dinheiro, brl, pct } from "./comum";

type Campo = "faturamento" | "despesas" | "folha" | "contador" | "iss" | "cbs" | "preco";
type Entrada = Record<Campo, number | "">;
/** Each field's range, the same the field says and checks (the ISS of 2% to 5% of the law): out of it, nothing is asked. */
const FAIXA: Record<Campo, [number, number?]> = { faturamento: [0], despesas: [0], folha: [0], contador: [0], iss: [2, 5], cbs: [0, 30], preco: [0] };
const fora = (e: Entrada) => (Object.entries(e) as [Campo, number | ""][]).some(([k, v]) => v !== "" && (Number.isNaN(v) || v < FAIXA[k][0] || (FAIXA[k][1] != null && v > FAIXA[k][1]!)));

/** An empty amount is zero (never the average behind a blank field); an empty rate keeps the reference one, which
 *  the note under the price says. */
const consulta = (e: Entrada) => "?" + (Object.entries(e) as [Campo, number | ""][])
  .filter(([k, v]) => v !== "" || (k !== "iss" && k !== "cbs")).map(([k, v]) => `${k}=${v === "" ? 0 : v}`).join("&");

/** The same month under each regime, today and in 2027, the CBS in the session's price, and the Fator R. */
export default function Simulador() {
  const [e, setE] = useState<Entrada | null>(null);
  const [q, setQ] = useState("");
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
  const max = Math.max(1, ...data.regimes.map((r) => r.imposto + r.contador));
  const menor = (ano: number) => data.regimes.find((r) => r.chave === data.menores[String(ano)]);
  const m26 = menor(2026), m27 = menor(2027);
  const fr = data.fator_r;
  const fat = data.entrada.faturamento;
  return (
    <>
      <section className="card col" style={{ gap: 14 }} aria-labelledby="sim-entrada">
        <div className="col trib-cab" style={{ gap: 4 }}>
          <h2 className="h3" id="sim-entrada">Um mês da sua clínica</h2>
          <p className="small muted">Os valores começam pela média dos últimos três meses. Mude à vontade: a comparação acompanha.</p>
        </div>
        <div className="trib-campos">
          <Field label="Faturamento por mês"><Dinheiro valor={e.faturamento} onChange={set("faturamento")} min={0} label="Faturamento por mês" /></Field>
          <Field label="Despesas dedutíveis por mês"><Dinheiro valor={e.despesas} onChange={set("despesas")} min={0} label="Despesas dedutíveis por mês" /></Field>
          <Field label="Pró-labore e salários por mês" hint="Só para os regimes com CNPJ."><Dinheiro valor={e.folha} onChange={set("folha")} min={0} label="Pró-labore e salários por mês" /></Field>
          <Field label="Contador da empresa por mês" hint="Opcional. Entra só nos regimes com CNPJ."><Dinheiro valor={e.contador} onChange={set("contador")} min={0} label="Contador da empresa por mês" /></Field>
          <Field label="ISS da empresa" hint="De 2% a 5%, no Lucro Presumido."><Dinheiro valor={e.iss} onChange={set("iss")} min={FAIXA.iss[0]} max={FAIXA.iss[1]} sufixo="%" label="ISS da empresa" /></Field>
          <Field label="CBS de referência" hint="Depende de resolução do Senado."><Dinheiro valor={e.cbs} onChange={set("cbs")} min={FAIXA.cbs[0]} max={FAIXA.cbs[1]} sufixo="%" label="CBS de referência" /></Field>
        </div>
        {error && !fora(e) && <div className="note small" role="alert">{error}</div>}
      </section>

      <section className="card col" style={{ gap: 16 }} aria-labelledby="sim-result">
        <div className="col trib-cab" style={{ gap: 4 }}>
          <h2 className="h3" id="sim-result">Imposto por mês, em cada regime</h2>
          {fat > 0 && m26 && m27 ? (
            <p className="small">Nesta estimativa, o menor hoje é <b>{m26.nome}</b>, com {brl(m26.imposto)} por mês ({pct(m26.efetivo, 1)}).
              {" "}Em 2027, é <b>{m27.nome}</b>, com {brl(m27.imposto)} ({pct(m27.efetivo, 1)}).
              {data.entrada.contador > 0 && " A comparação inclui o contador da empresa."}</p>
          ) : <p className="small muted">Informe um faturamento para comparar.</p>}
        </div>
        {[2026, 2027].map((ano) => (
          <div key={ano} className="col" style={{ gap: 8 }}>
            <h3 className="trib-ano">{ano === 2026 ? "Hoje, em 2026" : "Em 2027, com a CBS"}</h3>
            <div className="trib-regimes" role="list">
              {data.regimes.filter((r) => r.ano === ano).map((r) => <LinhaRegime key={r.chave} r={r} max={max} fat={fat} />)}
            </div>
          </div>
        ))}
        <p className="tiny muted">Toque num regime para ver a conta. Barra em azul: o menor custo do ano nesta estimativa.</p>
        <div className="callout small col" style={{ gap: 6 }}>
          <b>Antes de decidir</b>
          <ul className="trib-ul">
            <li>As contas não incluem o contador{data.entrada.contador > 0 ? " além do valor informado" : ""}, nem os custos de abrir e manter a empresa: CNPJ, alvará, certificado digital.</li>
            <li>A empresa de psicologia precisa de registro no CRP. O CNAE usual é 8650-0/03. Psicólogo não pode ser MEI.</li>
            <li>Com CNPJ, o pró-labore paga INSS de 11% do sócio (e 20% da empresa no Lucro Presumido). Lucros distribuídos até R$ 50 mil por mês da mesma empresa não têm retenção.</li>
            <li>2027 é uma estimativa: a alíquota da CBS depende de resolução do Senado (prazo até 15/12), e as contas são antes de créditos.</li>
            <li>IBS e CBS fora do DAS só costumam compensar quando quem paga é empresa e aproveita o crédito.</li>
          </ul>
          <span className="tiny muted">Nesta estimativa não há recomendação: converse com o seu contador antes de mudar de regime.</span>
        </div>
      </section>

      <div className="grid g-two" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 12 }} aria-labelledby="sim-preco">
          <h2 className="h3" id="sim-preco">CBS no preço da sessão</h2>
          <Field label="Preço da sessão hoje"><Dinheiro valor={e.preco} onChange={set("preco")} min={0} label="Preço da sessão hoje" /></Field>
          <dl className="trib-linhas">
            <div><dt>Mantendo o preço<span>{brl(data.preco.imposto_no_preco)} de CBS e IBS saem da sessão</span></dt><dd className="num">{brl(data.preco.liquido_no_preco)}</dd></div>
            <div className="total"><dt>Preço para sobrar o mesmo<span>{brl(data.preco.imposto_no_preco_novo)} de CBS e IBS por fora</span></dt><dd className="num">{brl(data.preco.preco_mesmo_liquido)}</dd></div>
          </dl>
          <p className="tiny muted">Alíquota usada: {pct(data.aliquota_2027 / 100, 2)}. É a CBS de referência ({String(data.entrada.cbs).replace(".", ",")}%) menos 0,1 ponto em 2027 e 2028, mais 0,1% de IBS, com a redução de 60% da psicologia (LC 214, Anexo III, cClassTrib 200029). A alíquota final depende de resolução do Senado.</p>
        </section>

        <section className="card col" style={{ gap: 12 }} aria-labelledby="sim-fator">
          <h2 className="h3" id="sim-fator">Fator R e DAS</h2>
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
              {data.empresa.acima_do_teto && <div className="note small">A receita passou do teto do Simples (R$ 4,8 milhões).</div>}
            </>
          ) : (
            <p className="small">Nesta simulação, o Fator R é <b>{pct(fr.fator_r, 1)}</b>: Anexo {fr.anexo}, com {pct(fr.aliquota_efetiva, 2)} efetivos.
              {fr.anexo === "V" && fat > 0 && <> Com pró-labore e salários de <b>{brl(fr.folha_28)}</b> por mês você chega aos 28% e passa para o Anexo III.</>}</p>
          )}
          <p className="tiny muted">Fator R é a folha dos últimos 12 meses (pró-labore e salários) dividida pela receita dos últimos 12 meses. Com 28% ou mais, a psicologia vai para o Anexo III; abaixo, Anexo V, a partir de 15,5%. O DAS vence no dia 20 do mês seguinte.</p>
        </section>
      </div>
    </>
  );
}

/** One regime: the bar (blue for the year's lowest, gray for the rest), the tax and what is left; opens to the account. */
function LinhaRegime({ r, max, fat }: { r: Regime; max: number; fat: number }) {
  const custo = r.imposto + r.contador;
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
        <span className="trilho" aria-hidden><i style={{ width: `${(custo / max) * 100}%` }} /></span>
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
