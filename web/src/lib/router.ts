import { useEffect, useState } from "react";

/** Screens with unsaved changes (ui.useAvisoAoSair): each says whether going to `to` would lose them. */
export const saidaGuardas = new Set<(to: string) => boolean>();

/** A small history router: paths like /pacientes/3 and a query string. */
export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  if ([...saidaGuardas].some((g) => g(to)) && !window.confirm("Há alterações não salvas nesta tela. Sair mesmo assim?")) return;
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  window.dispatchEvent(new Event("diva:nav"));
  if (!replace) window.scrollTo(0, 0);
}

export function useLocation() {
  const [loc, setLoc] = useState({ path: location.pathname, search: location.search });
  useEffect(() => {
    const on = () => setLoc({ path: location.pathname, search: location.search });
    window.addEventListener("popstate", on);
    window.addEventListener("diva:nav", on);
    return () => {
      window.removeEventListener("popstate", on);
      window.removeEventListener("diva:nav", on);
    };
  }, []);
  return { ...loc, params: new URLSearchParams(loc.search) };
}

/** A link that routes in the page (and still opens in a new tab with a modifier key). */
export function onLink(to: string) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
}
