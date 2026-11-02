import { navigate } from "../../lib/router";
import Resumo from "./tributos/Resumo";
import Simulador from "./tributos/Simulador";
import Calendario from "./tributos/Calendario";
import Contador from "./tributos/Contador";
import { SECOES_VISIVEIS, linkSecao, type Secao } from "./tributos/comum";
import "../../tributos.css";

/** Impostos (?aba=tributos): what is current about the clinic's taxes and the tools that estimate them. Each part is a
 *  section in the address (&secao=), the summary first. Navid Medicina do Trabalho: the clinic is a company, so the
 *  Carnê-Leão and the explainer written for psychologists stay out of the list (tributos/comum.tsx SECOES_VISIVEIS). */
export default function Tributos({ secao }: { secao: string | null }) {
  const atual: Secao = SECOES_VISIVEIS.find(([k]) => k === secao)?.[0] ?? "resumo";
  const ir = (s: Secao) => navigate(linkSecao(s), true);
  const nome = SECOES_VISIVEIS.find(([k]) => k === atual)?.[1] ?? "";
  return (
    <>
      <div className="trib">
        <nav className="trib-nav" aria-label="Partes de Impostos">
          {SECOES_VISIVEIS.map(([k, l]) => (
            <button key={k} type="button" aria-current={atual === k ? "page" : undefined} className={atual === k ? "on" : ""} onClick={() => ir(k)}>{l}</button>
          ))}
        </nav>
        <label className="trib-select field">
          <span className="sr-only">Parte de Impostos</span>
          <select className="input" value={atual} onChange={(e) => ir(e.target.value as Secao)}>
            {SECOES_VISIVEIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="trib-corpo" aria-label={nome}>
          {atual === "resumo" && <Resumo />}
          {atual === "simulador" && <Simulador />}
          {atual === "calendario" && <Calendario />}
          {atual === "contador" && <Contador />}
        </div>
      </div>
    </>
  );
}
