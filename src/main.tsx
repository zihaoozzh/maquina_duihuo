import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { reloadWhenFree } from "./lib/appReload";
import { startSync } from "./lib/sync";
import "./lib/install"; // escuchar pronto el aviso de «se puede instalar»
import { getLang } from "./lib/i18n";
import "./index.css";

// Versión nueva: se carga sola, pero nunca a mitad de un albarán
registerSW({ immediate: true, onNeedReload: reloadWhenFree });

// Pedir almacenamiento persistente para que el navegador no borre los albaranes guardados
navigator.storage?.persist?.().catch(() => {});

document.documentElement.lang = getLang() === "zh" ? "zh-CN" : "es";
startSync();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
