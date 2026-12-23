import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { applyTextSize } from "./lib/prefs";
import { prepareSound } from "./lib/sound";
import { prepareVoice } from "./lib/voice";
import { keepCurrentVersion, reloadWhenFree } from "./lib/appReload";
import { startSync } from "./lib/sync";
import "./lib/install"; // escuchar pronto el aviso de «se puede instalar»
import { getLang } from "./lib/i18n";
import "./index.css";

// Buscar versión nueva también cuando la app ya estaba abierta en segundo plano: antes solo se miraba al
// arrancar, y un móvil que nunca la cierra se quedaba con la versión vieja durante días. Se mira en la pantalla
// de Inicio; si mientras se descarga se empieza un albarán, la recarga espera a que se termine (appReload.ts).
registerSW({
  immediate: true,
  onNeedReload: reloadWhenFree,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    if (registration.installing) keepCurrentVersion();
    registration.addEventListener("updatefound", keepCurrentVersion);
    const check = () => {
      const enInicio = ["", "#", "#/"].includes(window.location.hash);
      if (document.visibilityState === "visible" && enInicio && !registration.installing) registration.update().catch(() => {});
    };
    document.addEventListener("visibilitychange", check);
    setInterval(check, 60 * 60 * 1000);
  },
});

// Pedir almacenamiento persistente para que el navegador no borre los albaranes guardados
navigator.storage?.persist?.().catch(() => {});

document.documentElement.lang = getLang() === "zh" ? "zh-CN" : "es";
startSync();
applyTextSize();
prepareSound();
prepareVoice();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
