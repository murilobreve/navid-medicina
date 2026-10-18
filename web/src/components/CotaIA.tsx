import { useData } from "./ui";
import type { CotasIA } from "../lib/types";

/** The line every AI feature shows: the free requests left and the ones bought, with a way to buy more.
 *  (frente IA: pedidos comprados fills in the buying) */
export function CotaIA({ recurso, compacto }: { recurso: string; compacto?: boolean }) {
  const { data } = useData<CotasIA>("/ia/cotas");
  const c = data?.recursos[recurso];
  if (!data?.ia || !c) return null;
  return <span className={compacto ? "tiny muted" : "small muted"}>Você tem {c.restantes} pedidos de IA para {c.nome.toLowerCase()}.</span>;
}
