/**
 * Albarán leído pero sin guardar. Si se sale de la revisión (barra de abajo, botón «atrás» del móvil), no se pierde:
 * sale en Inicio como «Sin guardar» para seguir. Solo vive mientras la app está abierta.
 */
import { useSyncExternalStore } from "react";

export interface ReviewDraft {
  supplier: string;
  count: number;
  /** Estado de la pantalla de revisión, tal cual */
  state: unknown;
}

let current: ReviewDraft | null = null;
const listeners = new Set<() => void>();

export function setReviewDraft(d: ReviewDraft | null) {
  current = d;
  listeners.forEach((f) => f());
}
export const getReviewDraft = () => current;
export function useReviewDraft(): ReviewDraft | null {
  return useSyncExternalStore((cb) => (listeners.add(cb), () => listeners.delete(cb)), getReviewDraft);
}
