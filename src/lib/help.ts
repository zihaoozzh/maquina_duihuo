/** Ayuda de lo que se está viendo ahora mismo, cuando una misma pantalla pasa por varias situaciones (preguntas, terminado…). */
import { useEffect, useSyncExternalStore } from "react";

let current: string[] | null = null;
const listeners = new Set<() => void>();
const set = (lines: string[] | null) => {
  current = lines;
  listeners.forEach((f) => f());
};

/** La pantalla dice qué ayuda toca; `null`: la normal de esa pantalla. Al salir se quita sola. */
export function useHelp(lines: string[] | null) {
  const key = lines?.join("\n") ?? "";
  useEffect(() => {
    if (!key) return;
    set(key.split("\n"));
    return () => set(null);
  }, [key]);
}
export const useCurrentHelp = () => useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), () => current);
