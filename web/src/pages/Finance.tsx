import { useEffect, useRef } from "react";
import { navigate, useLocation } from "../lib/router";
import { useAcesso } from "../App";
import { PageHead } from "../components/ui";
import Custos from "./Custos";
import Geral from "./financeiro/Geral";
import Fluxo from "./financeiro/Fluxo";
import Cobranca from "./financeiro/Cobranca";
import Convenios from "./financeiro/Convenios";
import ReceitaSaude from "./financeiro/ReceitaSaude";
import Tributos from "./financeiro/Tributos";
import Faturamento from "./oc/Faturamento";

// medicina do trabalho: the companies' invoices first; the psychology tabs (charges per session, health plans, Receita Saúde) stay
const ABAS = [["faturamento", "Faturas das empresas"], ["geral", "Resumo"], ["fluxo", "Fluxo de caixa"], ["custos", "Custos"], ["tributos", "Impostos"],
  ["cobranca", "Cobrança"], ["convenios", "Convênios"], ["receita", "Receita Saúde"]] as const;
type Aba = (typeof ABAS)[number][0];

/** Financeiro: the summary, the charges, the health plans, the Receita Saúde receipts, the fluxo de caixa, the costs and
 *  the taxes, each a tab (?aba=). The title and the tabs stay in place; each tab's actions sit on its first line. */
export default function Finance() {
  const loc = useLocation();
  // a member of the team: the cash, the costs and the taxes with their own switch (app/equipe.py)
  const caixa = useAcesso().pode("financeiro_caixa");
  const lista = ABAS.filter(([k]) => caixa || k === "faturamento" || k === "geral" || k === "cobranca" || k === "convenios");
  const pedida = loc.params.get("aba");
  // the Receita Saúde used to be a section of Tributos: its old links still open it
  const qual: Aba = pedida === "tributos" && loc.params.get("secao") === "receita" ? "receita" : (ABAS.find(([k]) => k === pedida)?.[0] ?? "faturamento");
  const aba: Aba = lista.some(([k]) => k === qual) ? qual : "faturamento";
  const barra = useRef<HTMLDivElement>(null);
  const ir = (k: Aba) => navigate(`/financeiro${k === "faturamento" ? "" : `?aba=${k}`}`, true);
  useEffect(() => { barra.current?.querySelector(".opt.on")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba]);
  // the arrows move along the tabs and Enter opens one, as in every row of tabs (components/ui.tsx)
  // the refund report is a sheet to print: no title nor tabs around it
  if (aba === "cobranca" && loc.params.get("reembolso")) return <Cobranca />;
  return (
    <>
      <PageHead title="Financeiro" sub="As faturas das empresas, o fluxo de caixa, os custos e os impostos da clínica." />
      <div className="toggle-row" role="tablist" aria-label="Partes do Financeiro" ref={barra}>
        {lista.map(([k, l]) => (
          <button key={k} type="button" role="tab" id={`fin-aba-${k}`} aria-controls="fin-painel" data-aba={k} aria-selected={aba === k} tabIndex={aba === k ? 0 : -1}
            className={`opt ${aba === k ? "on" : ""}`} onClick={() => ir(k)}>{l}</button>
        ))}
      </div>
      <div role="tabpanel" id="fin-painel" aria-labelledby={`fin-aba-${aba}`} className="fin-aba">
        {aba === "faturamento" ? <Faturamento /> : aba === "fluxo" ? <Fluxo /> : aba === "cobranca" ? <Cobranca /> : aba === "convenios" ? <Convenios /> : aba === "receita" ? <ReceitaSaude />
          : aba === "custos" ? <Custos /> : aba === "tributos" ? <Tributos secao={loc.params.get("secao")} /> : <Geral />}
      </div>
    </>
  );
}
