import { useState } from "react";
import { Download } from "lucide-react";
import { useApp } from "../../../App";
import { isoDate, parse, plural } from "../../../lib/format";
import { onLink } from "../../../lib/router";
import { ErrorBox, Field, Loading, useData } from "../../../components/ui";
import type { ContadorResumo, DmedResumo } from "../../../lib/types";
import { brl, dataBr } from "./comum";
import { AjudaTrib } from "./ajudas";

type Atalho = "mes" | "mes_passado" | "ano" | "ano_passado";

function periodo(a: Atalho, hoje: string): [string, string] {
  const d = parse(hoje);
  const y = d.getFullYear(), m = d.getMonth();
  if (a === "mes") return [isoDate(new Date(y, m, 1)), hoje];
  if (a === "mes_passado") return [isoDate(new Date(y, m - 1, 1)), isoDate(new Date(y, m, 0))];
  if (a === "ano_passado") return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  return [`${y}-01-01`, hoje];
}

/** What the accountant asks for: the period's payments with who paid, the expenses with what is deductible, the
 *  entries of the fluxo de caixa, the receipts issued, and the DMED. */
export default function Contador() {
  const { ov } = useApp();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const [atalho, setAtalho] = useState<Atalho | null>("ano");
  const [faixa, setFaixa] = useState<[string, string] | null>(null);
  const [de, ate] = faixa ?? (hoje ? periodo("ano", hoje) : ["", ""]);
  const { data, error, reload } = useData<ContadorResumo>(de && ate && de <= ate ? `/tributos/contador?de=${de}&ate=${ate}` : null, 0, true);
  const anoPassado = Number(hoje.slice(0, 4)) - 1;
  const [anoDmed, setAnoDmed] = useState<number | null>(null);
  const dmedAno = anoDmed ?? anoPassado;
  const { data: dmed } = useData<DmedResumo>(hoje ? `/tributos/dmed?ano=${dmedAno}` : null, 0, true);
  if (!ov) return <Loading />;
  const escolher = (a: Atalho) => { setAtalho(a); setFaixa(periodo(a, hoje)); };
  const q = `de=${de}&ate=${ate}`;
  const arquivos: [string, string, string][] = data ? [
    ["recebimentos", "Recebimentos", `${plural(data.recebimentos.n, "pagamento", "pagamentos")}, ${brl(data.recebimentos.total)}: com o CPF ou CNPJ de quem pagou, a retenção e a glosa${data.recebimentos.sem_doc ? `. ${data.recebimentos.sem_doc} sem documento` : ""}`],
    ["despesas", "Despesas", `${plural(data.despesas.n, "despesa", "despesas")}, ${brl(data.despesas.total)}, sendo ${brl(data.despesas.dedutivel)} dedutíveis no livro-caixa`],
    ["lancamentos", "Lançamentos do fluxo de caixa", `${plural(data.lancamentos.n, "lançamento", "lançamentos")}: convênios, outras entradas, impostos e retiradas`],
    ["recibos", "Recibos do Receita Saúde", `${plural(data.recibos.n, "recibo emitido", "recibos emitidos")}, com os dois CPFs`],
  ] : [];
  return (
    <>
      <section className="card col" style={{ gap: 14 }} aria-labelledby="cont-periodo">
        <h2 className="h3" id="cont-periodo">Arquivos do período</h2>
        <div className="row wrap trib-periodo" style={{ gap: 12, alignItems: "flex-end" }}>
          <div className="toggle-row" role="group" aria-label="Período">
            {([["mes", "Este mês"], ["mes_passado", "Mês passado"], ["ano", "Este ano"], ["ano_passado", "Ano passado"]] as [Atalho, string][]).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={atalho === k} className={`opt ${atalho === k ? "on" : ""}`} onClick={() => escolher(k)}>{l}</button>
            ))}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <Field label="De" ajuda={<AjudaTrib k="periodo" />}><input className="input" type="date" value={de} max={ate} onChange={(e) => { setAtalho(null); setFaixa([e.target.value, ate]); }} /></Field>
            <Field label="Até" ajuda={<AjudaTrib k="periodo" />}><input className="input" type="date" value={ate} min={de} onChange={(e) => { setAtalho(null); setFaixa([de, e.target.value]); }} /></Field>
          </div>
        </div>
        {!de || !ate ? <p className="small muted">Escolha o começo e o fim do período.</p>
          : de > ate ? <div className="note small" role="alert">A data inicial vem depois da final. Ajuste o período.</div>
          : error ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
          <ul className="trib-arquivos">
            {arquivos.map(([tipo, titulo, texto]) => (
              <li key={tipo}>
                <span className="col" style={{ gap: 2 }}><b>{titulo}</b><span className="small muted">{texto}.</span></span>
                <a className="btn sm" href={`/api/tributos/exportar.csv?${q}&tipo=${tipo}`} download><Download size={14} />Baixar CSV</a>
              </li>
            ))}
          </ul>
        )}
        <p className="tiny muted">CSV com ponto e vírgula e vírgula nos centavos: abre direto no Excel e no LibreOffice. De {de ? dataBr(de) : ""} a {ate ? dataBr(ate) : ""}.</p>
      </section>

      <section className="card col" style={{ gap: 12 }} aria-labelledby="cont-dmed">
        <h2 className="h3" id="cont-dmed">DMED</h2>
        <p className="small">A Declaração de Serviços Médicos e de Saúde lista o que pessoas físicas pagaram no ano, por CPF de quem pagou e de quem foi atendido. Entregam a <b>empresa (CNPJ)</b> e os equiparados a ela. O autônomo individual não entrega, mas vários profissionais da mesma formação recebendo por um só podem ser equiparados.</p>
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 12 }}>
          <div className="toggle-row" role="group" aria-label="Ano da DMED">
            {[anoPassado, anoPassado + 1].map((a) => <button key={a} type="button" aria-pressed={dmedAno === a} className={`opt ${dmedAno === a ? "on" : ""}`} onClick={() => setAnoDmed(a)}>{a}</button>)}
          </div>
          <a className="btn sm primary" href={`/api/tributos/dmed.csv?ano=${dmedAno}`} download><Download size={14} />Baixar a DMED de {dmedAno}</a>
        </div>
        {dmed && (
          <p className="small muted">{dmed.linhas ? `${plural(dmed.responsaveis, "responsável", "responsáveis")} pelo pagamento, somando ${brl(dmed.total)}.` : `Nenhum pagamento de pessoa física em ${dmed.ano}.`} Entrega até {dataBr(dmed.prazo)}, o último dia útil de fevereiro.</p>
        )}
        {dmed && dmed.sem_cpf.length > 0 && (
          <div className="note small">
            <b>{dmed.sem_cpf.length === 1 ? "Um responsável sem CPF" : `${dmed.sem_cpf.length} responsáveis sem CPF`}.</b> Complete no cadastro:{" "}
            {dmed.sem_cpf.map((p, i) => <span key={`${p.patient_id}-${i}`}>{i ? ", " : ""}<a href={`/pacientes/${p.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${p.patient_id}?aba=cadastro`)}>{p.nome}</a></span>)}.
          </div>
        )}
      </section>
    </>
  );
}
