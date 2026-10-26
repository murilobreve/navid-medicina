import { onLink } from "../lib/router";

/** The Terms and the Privacy Policy under every door and in the patient's space. In a new tab: what was typed in the
 *  form stays. Its own module, so the portal shows it without loading the sign-in screens (pages/Auth re-exports it). */
export function LinksLegais({ mesmaAba }: { mesmaAba?: boolean }) {
  const a = (para: string, rotulo: string) => mesmaAba ? <a href={para} onClick={onLink(para)}>{rotulo}</a> : <a href={para} target="_blank" rel="noopener">{rotulo}</a>;
  return <nav className="links-legais" aria-label="Termos e privacidade">{a("/termos", "Termos de Uso")}{a("/privacidade", "Política de Privacidade")}</nav>;
}
