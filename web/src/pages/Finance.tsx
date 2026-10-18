import type { ReactNode } from "react";
import { navigate, useLocation } from "../lib/router";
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
  const pedida = loc.params.get("aba");
  // the old Receita Saúde tab lives inside Tributos now
  const aba: Aba = pedida === "receita" ? "tributos" : (ABAS.find(([k]) => k === pedida)?.[0] ?? "geral");
  const abas: ReactNode = (
    <div className="toggle-row" role="tablist">
      {ABAS.map(([k, l]) => (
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
