import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import {App} from "./App";
import "@/core/design-system/tokens.css";
import "@/features/analysis/analysis.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
