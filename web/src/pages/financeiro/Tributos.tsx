import type { ReactNode } from "react";
import { PageHead } from "../../components/ui";
import ReceitaSaude from "./ReceitaSaude";

/** Tributos: what is current about taxes for a psychologist, the tools that estimate them, and the Receita Saúde
 *  receipts. (frente tributos) */
export default function Tributos({ abas, secao }: { abas: ReactNode; secao: string | null }) {
  if (secao === "receita") return <ReceitaSaude abas={abas} />;
  return (
    <>
      <PageHead title="Tributos" />
      {abas}
    </>
  );
}
