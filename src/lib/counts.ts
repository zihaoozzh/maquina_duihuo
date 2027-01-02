/**
 * 对货 con varios móviles a la vez: «lista de sumas».
 *
 * Cada vez que alguien acepta una cantidad no se guarda el total, sino lo que ha añadido
 * («+24 de Mamá a las 10:02»), como una fila aparte con su propio identificador. El total de la
 * línea es la suma de todas sus filas, así dos móviles que cuentan a la vez suman (24 + 24 = 48)
 * en vez de pisarse. Si se reintenta la subida tras un corte de internet, la fila tiene el mismo
 * identificador y el servidor no la vuelve a sumar.
 *
 * «Quitar la marca de comprobado» es una fila de tipo «quitar»: lo anterior deja de contar.
 * Las mismas reglas están en la base de datos (migración 20261220000000_lista_de_sumas.sql), que
 * mantiene al día lines.received / checked_at / checked_by para el agente de Bohao.
 */

export type CountKind = "sumar" | "quitar";

export interface CountEvent {
  /** Identificador único (uuid; «base:<línea>» para lo que ya estaba contado antes de la lista) */
  id: string;
  lineId: string;
  kind: CountKind;
  /** Lo que se suma (negativo = resta). 0 en «quitar». */
  qty: number;
  /** Momento (ms) en el móvil que lo hizo */
  at: number;
  /** Quién lo contó */
  by: string | null;
  /** 1 = falta subirlo a la base de datos compartida */
  dirty?: number;
}

export interface CountSummary {
  received: number;
  checkedAt: number | null;
  checkedBy: string | null;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Total de una línea a partir de su lista de sumas. */
export function summarize(events: CountEvent[]): CountSummary {
  const resetAt = events.reduce((m, e) => (e.kind === "quitar" && e.at > m ? e.at : m), -Infinity);
  const live = events.filter((e) => e.kind === "sumar" && e.at > resetAt);
  if (live.length === 0) return { received: 0, checkedAt: null, checkedBy: null };
  const last = live.reduce((a, b) => (b.at > a.at || (b.at === a.at && b.id > a.id) ? b : a));
  const total = round(live.reduce((s, e) => s + e.qty, 0));
  return { received: Math.max(0, total), checkedAt: last.at, checkedBy: last.by ?? null };
}

/** Identificador de la fila que recoge lo que ya estaba contado antes de usar la lista (el mismo en todos los móviles). */
export const baseCountId = (lineId: string) => `base:${lineId}`;

/** Fila de «han llegado todos» (arrived.ts): mismo identificador en todos los móviles, para que marcar lo mismo desde dos no sume el doble. */
export const FULL_PREFIX = "lleno:";
