import type { ReactNode } from "react";
import { PageHead } from "../../components/ui";

/** The fluxo de caixa: everything that came in and went out, by day, week or month. (frente financeiro) */
export default function Fluxo({ abas }: { abas: ReactNode }) {
  return (
    <>
      <PageHead title="Fluxo de caixa" />
      {abas}
    </>
  );
}
