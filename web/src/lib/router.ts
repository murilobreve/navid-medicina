import { useMemo, useSyncExternalStore } from "react";

/** Screens with unsaved changes (ui.useAvisoAoSair): each says whether going from `de` to `to` would lose them. */
export const saidaGuardas = new Set<(to: string, de: string) => boolean>();

/** How the app asks before throwing unsaved changes away: in its own window once a ToastHost is up (ui.tsx), the
 *  browser's before that. definirPergunta returns what takes it back. */
const perguntas: (() => Promise<boolean>)[] = [];
export function definirPergunta(fn: () => Promise<boolean>) {
  perguntas.push(fn);
  return () => { const i = perguntas.lastIndexOf(fn); if (i >= 0) perguntas.splice(i, 1); };
}
const perguntar = () => perguntas[perguntas.length - 1]?.() ?? Promise.resolve(window.confirm("Há alterações não salvas nesta tela. Sair mesmo assim?"));

const endereco = () => location.pathname + location.search;
let atual = endereco();   // the address the screens show
let liberado = false;     // the next Back was already confirmed (the person chose to leave)
const perde = (to: string) => [...saidaGuardas].some((g) => g(to, atual));

// registered before any screen listens: the address changed by navigate() or by a screen of its own (mudarEndereco)
window.addEventListener("diva:nav", () => { atual = endereco(); });
// Back and Forward (also the phone's back gesture): with unsaved changes the address goes back to this screen at once,
// so nothing changes under the question, and only a "Sair sem salvar" goes on to where the person was going
window.addEventListener("popstate", (e) => {
  const to = endereco();
  if (to === atual) return;   // only the #fragment changed
  if (liberado || !perde(to)) { liberado = false; atual = to; return; }
  e.stopImmediatePropagation();
  history.pushState(null, "", atual);
  void perguntar().then((sair) => { if (sair) { liberado = true; history.back(); } });
});

/** Whether the screen may go to `to`: at once without unsaved changes, else the person's answer. */
export const podeSair = (to: string) => (perde(to) ? perguntar() : Promise.resolve(true));

/** A small history router: paths like /pacientes/3 and a query string. `forcar`: already asked (logging out). */
export function navigate(to: string, replace = false, forcar = false) {
  if (to === endereco()) return;
  if (forcar || !perde(to)) { ir(to, replace); return; }
  void perguntar().then((sair) => { if (sair) ir(to, replace); });
}
function ir(to: string, replace: boolean) {
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  window.dispatchEvent(new Event("diva:nav"));
  if (!replace) window.scrollTo(0, 0);
}

function assinar(mudou: () => void) {
  window.addEventListener("popstate", mudou);
  window.addEventListener("diva:nav", mudou);
  return () => {
    window.removeEventListener("popstate", mudou);
    window.removeEventListener("diva:nav", mudou);
  };
}

/** The address now. Read from the browser on every render, so a screen that changes it while the app is still mounting
 *  (an old address redirected by a child) is never missed. */
export function useLocation() {
  const s = useSyncExternalStore(assinar, endereco);
  return useMemo(() => {
    const i = s.indexOf("?");
    const search = i < 0 ? "" : s.slice(i);
    return { path: i < 0 ? s : s.slice(0, i), search, params: new URLSearchParams(search) };
  }, [s]);
}

/** A link that routes in the page (and still opens in a new tab with a modifier key). */
export function onLink(to: string) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
}
