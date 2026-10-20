import type { ReactNode } from "react";
import { navigate, useLocation } from "../lib/router";
import { useAcesso } from "../App";
import Custos from "./Custos";
import Geral from "./financeiro/Geral";
import Fluxo from "./financeiro/Fluxo";
import Cobranca from "./financeiro/Cobranca";
import Tributos from "./financeiro/Tributos";

const ABAS = [["geral", "Visão geral"], ["fluxo", "Fluxo de caixa"], ["cobranca", "Cobrança"], ["custos", "Custos"], ["tributos", "Tributos"]] as const;
type Aba = (typeof ABAS)[number][0];

/** Financeiro: the overview, the fluxo de caixa, the charges, the costs and the taxes, each a tab (?aba=). */
export default function Finance() {
  const loc = useLocation();
  // a member of the team: the cash, the costs and the taxes with their own switch (app/equipe.py)
  const caixa = useAcesso().pode("financeiro_caixa");
  const lista = ABAS.filter(([k]) => caixa || k === "geral" || k === "cobranca");
  const pedida = loc.params.get("aba");
  // the old Receita Saúde tab lives inside Tributos now
  const qual: Aba = pedida === "receita" ? "tributos" : (ABAS.find(([k]) => k === pedida)?.[0] ?? "geral");
  const aba: Aba = lista.some(([k]) => k === qual) ? qual : "geral";
  const abas: ReactNode = (
    <div className="toggle-row" role="tablist">
      {lista.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/financeiro${k === "geral" ? "" : `?aba=${k}`}`, true)}>{l}</button>
      ))}
    </div>
  );
  if (aba === "fluxo") return <Fluxo abas={abas} />;
  if (aba === "cobranca") return <Cobranca abas={abas} />;
  if (aba === "custos") return <Custos abas={abas} />;
  if (aba === "tributos") return <Tributos abas={abas} secao={pedida === "receita" ? "receita" : loc.params.get("secao")} />;
  return <Geral abas={abas} />;
}
