/**
 * Instalar la app en el móvil (Android/Chrome). Hace falta para que 对货 salga en el menú
 * «Compartir» de Weixin. Chrome avisa con el evento «beforeinstallprompt» cuando se puede instalar.
 */
import { useSyncExternalStore } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // la app enseña su propio botón
    deferred = e as InstallEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    emit();
  });
}

export type Platform = "android" | "ios" | "other";

export function detectPlatform(ua = typeof navigator !== "undefined" ? navigator.userAgent : "", touchMac = false): Platform {
  if (/iPhone|iPad|iPod/i.test(ua) || touchMac) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

export function currentPlatform(): Platform {
  const touchMac = typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return detectPlatform(undefined, touchMac);
}

/** ¿Se está usando la app instalada (no dentro del navegador)? */
export function isInstalled(): boolean {
  return typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true);
}

/** true cuando Chrome deja instalar la app con un botón */
export function useCanInstall(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => deferred !== null,
  );
}

export async function installApp(): Promise<void> {
  if (!deferred) return;
  await deferred.prompt();
  await deferred.userChoice.catch(() => undefined);
  deferred = null;
  emit();
}
