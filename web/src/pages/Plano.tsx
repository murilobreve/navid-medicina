import type { PlanoNavid } from "../lib/types";

/** The free month ended and nothing was paid: the psychologist's area waits here (the patients keep coming in). */
export function PlanoBloqueado({ assinatura: _a, sair: _s }: { assinatura: PlanoNavid; sair: () => void }) {
  return <div className="card">Plano</div>;
}

/** Configurações, Plano: the free month, the price, paying and what was paid. */
export function PlanoAba() {
  return <div className="card">Plano</div>;
}

/** A thin notice at the top while the free month runs out. */
export function AvisoPlano({ assinatura: _a }: { assinatura: PlanoNavid | null | undefined }) {
  return null;
}
