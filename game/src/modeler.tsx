import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import ModelLab from "./components/ModelLab";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div className="fixed inset-0 overflow-hidden bg-[#05070c] text-white">
      <ModelLab />
    </div>
  </StrictMode>,
);
