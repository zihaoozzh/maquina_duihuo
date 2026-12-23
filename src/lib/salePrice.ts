/** Precio de venta (PVP, con IVA) que se escribe al comprobar la mercancía. Opcional. */
import { looksLikeScannedCode } from "./gun";
import { parseNumber } from "./num";

export type SalePriceInput = { ok: true; value: number | null } | { ok: false };

/** Vacío = sin precio (válido). Acepta coma o punto. Negativo, texto raro o un código de la pistola = no válido. */
export function parseSalePrice(raw: string): SalePriceInput {
  if (raw.trim() === "") return { ok: true, value: null };
  if (looksLikeScannedCode(raw)) return { ok: false };
  const n = parseNumber(raw);
  if (n == null || !Number.isFinite(n) || n < 0) return { ok: false };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

/**
 * Precio de venta que sale ya escrito al abrir una línea: el de la línea; si no, el que hay ahora en Bohao; y solo si Bohao
 * no tiene ninguno (o 0), el último escrito en otros albaranes, que puede ser viejo.
 */
export const pvpInicial = (linea: number | null | undefined, bohao: number | null | undefined, ultimo: number | null): number | null =>
  linea ?? (bohao != null && bohao > 0 ? bohao : ultimo);

/** De varias líneas con PVP, el más reciente (por la fecha en que se comprobó o se creó el albarán). */
export function pickLastSalePrice(cands: { salePrice?: number | null; when: number }[]): number | null {
  let best: { salePrice: number; when: number } | null = null;
  for (const c of cands) {
    if (c.salePrice == null) continue;
    if (!best || c.when > best.when) best = { salePrice: c.salePrice, when: c.when };
  }
  return best ? best.salePrice : null;
}
