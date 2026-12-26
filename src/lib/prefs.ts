/**
 * Lo que cada persona elige en su móvil: tamaño de la letra y si la app habla. Se guarda solo en el móvil.
 */
import { useSyncExternalStore } from "react";

export type TextSize = "normal" | "grande" | "enorme";
/** Tamaño base de la página: todo lo demás (letra, botones y huecos) se mide a partir de él */
const BASE: Record<TextSize, string> = { normal: "100%", grande: "112.5%", enorme: "125%" };

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento: vale para esta vez */
  }
};

const saved = read("letra");
let size: TextSize = saved === "grande" || saved === "enorme" ? saved : "normal";
let voice = read("voz") !== "no";
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb));

/** Pone el tamaño guardado. Se llama al arrancar, antes de pintar nada. */
export function applyTextSize() {
  document.documentElement.style.fontSize = BASE[size];
}

export function setTextSize(s: TextSize) {
  size = s;
  write("letra", s);
  applyTextSize();
  listeners.forEach((f) => f());
}
export const useTextSize = (): TextSize => useSyncExternalStore(subscribe, () => size);

export function setVoice(on: boolean) {
  voice = on;
  write("voz", on ? "si" : "no");
  listeners.forEach((f) => f());
}
export const voiceOn = () => voice;
export const useVoice = (): boolean => useSyncExternalStore(subscribe, voiceOn);
