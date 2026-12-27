import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { setupTheme } from "../obr/env";
import "./styles.css";

// Pop-out panels keep their frame see-through (see .panel-page in styles.css), and so does the bar over the map
if (["panel", "placing"].includes(new URLSearchParams(location.search).get("view") ?? "")) document.documentElement.classList.add("panel-page");

void setupTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
