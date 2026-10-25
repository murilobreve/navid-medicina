import { navigate } from "../../lib/router";
import Resumo from "./tributos/Resumo";
import CarneLeao from "./tributos/CarneLeao";
import Simulador from "./tributos/Simulador";
import Calendario from "./tributos/Calendario";
import Contador from "./tributos/Contador";
import Entenda from "./tributos/Entenda";
import Regulatorio from "./tributos/Regulatorio";
import { SECOES, linkSecao, type Secao } from "./tributos/comum";
import "../../tributos.css";

/** Impostos (?aba=tributos): what is current about taxes for a psychologist and the tools that estimate them. Each part
 *  is a section in the address (&secao=), the summary first; the Receita Saúde receipts are a tab of their own. */
export default function Tributos({ secao }: { secao: string | null }) {
  const atual: Secao = SECOES.find(([k]) => k === secao)?.[0] ?? "resumo";
  const ir = (s: Secao) => navigate(linkSecao(s), true);
  const nome = SECOES.find(([k]) => k === atual)?.[1] ?? "";
  return (
    <>
      <div className="trib">
        <nav className="trib-nav" aria-label="Partes de Impostos">
          {SECOES.map(([k, l]) => (
            <button key={k} type="button" aria-current={atual === k ? "page" : undefined} className={atual === k ? "on" : ""} onClick={() => ir(k)}>{l}</button>
          ))}
        </nav>
        <label className="trib-select field">
          <span className="sr-only">Parte de Impostos</span>
          <select className="input" value={atual} onChange={(e) => ir(e.target.value as Secao)}>
            {SECOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="trib-corpo" aria-label={nome}>
          {atual === "resumo" && <Resumo />}
          {atual === "carne-leao" && <CarneLeao />}
          {atual === "simulador" && <Simulador />}
          {atual === "calendario" && <Calendario />}
          {atual === "contador" && <Contador />}
          {atual === "entenda" && <Entenda />}
          {atual === "regulatorio" && <Regulatorio />}
        </div>
      </div>
    </>
  );
}
