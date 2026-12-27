/**
 * Albarán leído y sin guardar. Se queda en memoria para que tocar otra pestaña o «Atrás» sin querer no
 * obligue a leerlo y corregirlo otra vez. Es de la cuenta que lo abrió: otra tienda no lo ve.
 */
import { holdReload, releaseReload } from "./appReload";

let draft: { owner: string | null; value: unknown } | null = null;

export function keepDraft(owner: string | null, value: unknown) {
  draft = { owner, value };
  holdReload("albaran-sin-guardar");
}
export function readDraft<T>(owner: string | null): T | null {
  return draft && draft.owner === owner ? (draft.value as T) : null;
}
export function dropDraft() {
  draft = null;
  releaseReload("albaran-sin-guardar");
}
