/**
 * Nombre de la persona que usa este móvil (para saber quién ha comprobado cada línea en 对货).
 * Se guarda solo en el móvil; no hace falta contraseña.
 */
import { useSyncExternalStore } from "react";

const KEY = "worker-name";
const listeners = new Set<() => void>();

let current = (() => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
})();

export function getWorkerName(): string {
  return current;
}

export function setWorkerName(name: string) {
  current = name.trim().slice(0, 40);
  try {
    localStorage.setItem(KEY, current);
  } catch {
    /* ignorar */
  }
  listeners.forEach((f) => f());
}

export function useWorkerName(): string {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
