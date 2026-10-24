/** A form left halfway, kept in this browser so it can be picked up again: the window closed by mistake, or the
 *  psychologist had to stop in the middle. It holds personal data, so it belongs to one login, lasts 7 days and leaves
 *  on logout. Private windows and blocked storage just don't keep it. */
const PREFIXO = "navid:rascunho:";
const VALIDADE = 7 * 86400000;

export type Rascunho<T> = { dados: T; em: number };

export function lerRascunho<T>(chave: string): Rascunho<T> | null {
  try {
    const r = JSON.parse(localStorage.getItem(PREFIXO + chave) ?? "null") as Rascunho<T> | null;
    if (r && typeof r.em === "number" && Date.now() - r.em < VALIDADE) return r;
    localStorage.removeItem(PREFIXO + chave);
  } catch { /* nothing kept */ }
  return null;
}

/** `null` throws the draft away (saved, or started over). */
export function guardarRascunho<T>(chave: string, dados: T | null): void {
  try {
    if (dados === null) localStorage.removeItem(PREFIXO + chave);
    else localStorage.setItem(PREFIXO + chave, JSON.stringify({ dados, em: Date.now() }));
  } catch { /* full or blocked: the form still works, it just isn't kept */ }
}

export function limparRascunhos(): void {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIXO)).forEach((k) => localStorage.removeItem(k));
  } catch { /* nothing to clear */ }
}
