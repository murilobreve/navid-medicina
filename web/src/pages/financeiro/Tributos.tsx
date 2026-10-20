import type { ReactNode } from "react";
import { navigate } from "../../lib/router";
import { PageHead } from "../../components/ui";
import ReceitaSaude from "./ReceitaSaude";
import Resumo from "./tributos/Resumo";
import CarneLeao from "./tributos/CarneLeao";
import Simulador from "./tributos/Simulador";
import Calendario from "./tributos/Calendario";
import Contador from "./tributos/Contador";
import Entenda from "./tributos/Entenda";
import Regulatorio from "./tributos/Regulatorio";
import { SECOES, linkSecao, type Secao } from "./tributos/comum";
import "../../tributos.css";

/** Tributos: what is current about taxes for a psychologist, the tools that estimate them, and the Receita Saúde
 *  receipts. Each part is a section in the address (&secao=), the summary first. (frente tributos) */
export default function Tributos({ abas, secao }: { abas: ReactNode; secao: string | null }) {
  const atual: Secao = SECOES.find(([k]) => k === secao)?.[0] ?? "resumo";
  const ir = (s: Secao) => navigate(linkSecao(s), true);
  const nome = SECOES.find(([k]) => k === atual)?.[1] ?? "";
  return (
    <>
      <PageHead title="Tributos" sub="O que vale hoje, o que muda em 2027 e as contas do seu consultório." />
      {abas}
      <div className="trib">
        <nav className="trib-nav" aria-label="Partes de Tributos">
          {SECOES.map(([k, l]) => (
            <button key={k} type="button" aria-current={atual === k ? "page" : undefined} className={atual === k ? "on" : ""} onClick={() => ir(k)}>{l}</button>
          ))}
        </nav>
        <label className="trib-select field">
          <span className="sr-only">Parte de Tributos</span>
          <select className="input" value={atual} onChange={(e) => ir(e.target.value as Secao)}>
            {SECOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="trib-corpo" aria-label={nome}>
          {atual === "resumo" && <Resumo />}
          {atual === "receita" && <ReceitaSaude />}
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
