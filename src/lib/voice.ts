/**
 * La app dice en voz alta lo importante al escanear, para no tener que leer la pantalla con las manos ocupadas.
 * Usa la voz que ya trae el móvil. Nunca dice precios de compra: puede haber clientes delante.
 */
import { getLang } from "./i18n";
import { voiceOn } from "./prefs";

export const canSpeak = () => typeof window !== "undefined" && "speechSynthesis" in window;

/** `always`: se ha pedido oírlo («Escuchar»), aunque la voz esté apagada. Con texto vacío, se calla. */
export function say(text: string, always = false) {
  if ((!voiceOn() && !always) || !canSpeak()) return;
  try {
    window.speechSynthesis.cancel(); // si aún hablaba del producto anterior, manda el nuevo
    if (!text) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = getLang() === "zh" ? "zh-CN" : "es-ES";
    window.speechSynthesis.speak(u);
  } catch {
    /* sin voz en este móvil */
  }
}

/** El iPhone solo deja hablar si la primera vez es justo después de un toque: se gasta con una frase vacía. */
export function prepareVoice() {
  if (!canSpeak()) return;
  window.addEventListener("pointerdown", () => window.speechSynthesis.speak(new SpeechSynthesisUtterance("")), { once: true });
}
