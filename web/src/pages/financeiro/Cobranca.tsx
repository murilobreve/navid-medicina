import type { ReactNode } from "react";
import { PageHead } from "../../components/ui";

/** Cobrança: every charge of the patients and the health plans, with the actions to collect. (frente financeiro) */
export default function Cobranca({ abas }: { abas: ReactNode }) {
  return (
    <>
      <PageHead title="Cobrança" />
      {abas}
    </>
  );
}
