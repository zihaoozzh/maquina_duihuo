/**
 * Albarán leído pero sin guardar. Si se sale de la revisión (barra de abajo, botón «atrás» del móvil), no se pierde:
 * sale en Inicio como «Sin guardar» para seguir. Solo vive mientras la app está abierta y es de la cuenta que lo leyó.
 */
import { useSyncExternalStore } from "react";
import { holdReload, releaseReload } from "./appReload";
import { getUserId } from "./cloud";

export interface ReviewDraft {
  supplier: string;
  count: number;
  /** Estado de la pantalla de revisión, tal cual */
  state: unknown;
}

let current: { owner: string | null; draft: ReviewDraft } | null = null;
const listeners = new Set<() => void>();

export function setReviewDraft(d: ReviewDraft | null) {
  current = d && { owner: getUserId(), draft: d };
  // Está solo en memoria: mientras exista, la app no se recarga sola aunque haya versión nueva
  if (d) holdReload("albaran-sin-guardar");
  else releaseReload("albaran-sin-guardar");
  listeners.forEach((f) => f());
}
export const getReviewDraft = () => (current && current.owner === getUserId() ? current.draft : null);
export function useReviewDraft(): ReviewDraft | null {
  return useSyncExternalStore((cb) => (listeners.add(cb), () => listeners.delete(cb)), getReviewDraft);
}
