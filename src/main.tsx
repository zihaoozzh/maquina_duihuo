import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { applyTextSize } from "./lib/prefs";
import { prepareSound } from "./lib/sound";
import { prepareVoice } from "./lib/voice";
import { startSync } from "./lib/sync";
import "./lib/install"; // escuchar pronto el aviso de «se puede instalar»
import { getLang } from "./lib/i18n";
import "./index.css";

// Buscar versión nueva también cuando la app ya estaba abierta en segundo plano: antes solo se miraba al
// arrancar, y un móvil que nunca la cierra se quedaba con la versión vieja durante días. Al encontrarla la
// página se recarga sola, así que solo se mira en la pantalla de Inicio, donde no hay nada a medias.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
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
