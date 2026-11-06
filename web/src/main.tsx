import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Falha, recarregarUmaVez } from "./components/Falha";
import { markIcon } from "./lib/mark";
import "./styles.css";

const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
if (icon) icon.href = markIcon();

// a piece of the previous version that no longer exists on the server (a new version went up): reload once
window.addEventListener("vite:preloadError", (e) => { if (recarregarUmaVez()) e.preventDefault(); });

// the test build for someone to try Navid on their own computer (ferramentas/pacote_teste.py): a button on every screen
// for what they would change (components/Anotacoes.tsx). Every other build leaves it out
const Anotacoes = import.meta.env.VITE_ANOTACOES === "1" ? lazy(() => import("./components/Anotacoes")) : null;

// each screen loads the first time it opens (App.tsx): meanwhile, nothing, as before the app answers who is here
createRoot(document.getElementById("root")!).render(<StrictMode><Falha><Suspense fallback={null}><App /></Suspense>
  {Anotacoes && <Suspense fallback={null}><Anotacoes /></Suspense>}</Falha></StrictMode>);

// the phone's notices and the page shown without internet (public/sw.js, which keeps no data). Only in the built app:
// `npm run dev` registers it on the first "Ativar" instead (components/Avisos.tsx)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { /* no notices on this browser */ }); });
}
