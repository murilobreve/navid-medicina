import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { markIcon } from "./lib/mark";
import "./styles.css";

const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
if (icon) icon.href = markIcon();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// the phone's notices (public/sw.js, which caches nothing). Only in the built app: `npm run dev` registers it on the
// first "Ativar" instead (components/Avisos.tsx)
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => { /* no notices on this browser */ }); });
}
