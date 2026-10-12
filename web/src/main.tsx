import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { markIcon } from "./lib/mark";
import "./styles.css";

const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
if (icon) icon.href = markIcon();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
