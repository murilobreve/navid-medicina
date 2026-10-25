import { ago, dm, hm } from "../lib/format";
import type { Registro } from "../lib/types";
import { Chip } from "./ui";

/** One record the patient wrote, as the prontuário and the portal show it. Its own module, so the portal does not
 *  load the patient's whole record screen with it. */
export function RegistroItem({ r, now, novo = true }: { r: Registro; now: string; novo?: boolean }) {
  return (
    <article className="reg">
      <div className="row wrap" style={{ gap: 8 }}><b>{r.nome}</b><span className="tiny muted">{ago(r.criado_em, now)}, {dm(r.criado_em)} às {hm(r.criado_em)}</span>{novo && !r.lido_em && <Chip tone="brand">Novo</Chip>}</div>
      <dl>{r.campos.map((c) => <div key={c.rotulo}><dt>{c.rotulo}</dt><dd>{c.valor}</dd></div>)}</dl>
    </article>
  );
}
