/**
 * Recargar la app cuando se publica una versión nueva, pero nunca a mitad de un trabajo: si se está
 * revisando un albarán o contando un producto, se espera a que se termine.
 */
import { useEffect } from "react";

const holds = new Set<string>();
let pending = false;
let reload = () => window.location.reload();

export function setReloadForTest(fn: () => void) {
  reload = fn;
  pending = false;
  holds.clear();
}

function tryReload() {
  // Un momento de margen: al guardar se pasa de una pantalla a otra
  setTimeout(() => {
    if (!pending || holds.size > 0) return;
    pending = false;
    reload();
  }, 400);
}

/** Hay una versión nueva lista */
export function reloadWhenFree() {
  pending = true;
  tryReload();
}
export function holdReload(key: string) {
  holds.add(key);
}
export function releaseReload(key: string) {
  if (holds.delete(key)) tryReload();
}

/** Mientras `busy` sea true, la app no se recarga sola */
export function useHoldReload(key: string, busy: boolean) {
  useEffect(() => {
    if (!busy) return;
    holdReload(key);
    return () => releaseReload(key);
  }, [key, busy]);
}
