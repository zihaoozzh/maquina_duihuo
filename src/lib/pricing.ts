/**
 * Importes de un albarán según sus ajustes de precios (se guardan con el albarán y se
 * sincronizan, para que todos los dispositivos vean lo mismo):
 *  - `pricesWithIva`: los precios del albarán ya llevan IVA (no se suma).
 *  - `ivaRate`: tipo de IVA en % (por defecto 21; 0 = no se añade IVA).
 *  - `discountOff`: no aplicar el descuento → precio de lista × cantidad. Con el descuento
 *    aplicado (por defecto) se usa el neto: el importe de la línea tal como viene en el documento.
 */
import { round } from "./num";

export interface Pricing {
  pricesWithIva?: boolean;
  ivaRate?: number;
  discountOff?: boolean;
}

export interface PricedLine {
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
}

export const DEFAULT_IVA_RATE = 21;
export const IVA_RATES = [0, 4, 10, 21];

export const rateOf = (p: Pricing): number => p.ivaRate ?? DEFAULT_IVA_RATE;

/** ¿Hay que mostrar importes con IVA aparte? (con 0 % no se añade nada). */
export const showsIva = (p: Pricing): boolean => rateOf(p) > 0;

/** Precio unitario neto (con el descuento aplicado): el importe de la línea entre la cantidad. */
export function netUnit(l: PricedLine): number | null {
  if (l.total != null && l.qty) return l.total / l.qty;
  if (l.price == null) return null;
  return l.price * (1 - (l.discount ?? 0) / 100);
}

/** Precio unitario según el ajuste de descuento (tal como está en el albarán: con o sin IVA). */
export function unitPrice(l: PricedLine, p: Pricing): number | null {
  if (p.discountOff) return l.price;
  const n = netUnit(l);
  return n == null ? null : round(n, 4);
}

/** Importe de la línea según el ajuste de descuento. */
export function lineAmount(l: PricedLine, p: Pricing): number {
  if (p.discountOff) return l.qty != null && l.price != null ? l.qty * l.price : (l.total ?? 0);
  if (l.total != null) return l.total;
  return l.qty != null && l.price != null ? l.qty * l.price * (1 - (l.discount ?? 0) / 100) : 0;
}

export const docTotal = (lines: PricedLine[], p: Pricing): number => round(lines.reduce((s, l) => s + lineAmount(l, p), 0), 2);

/** Precio con IVA: si los precios ya lo llevan se deja igual; si no, se suma el tipo del albarán. */
export function withVat(n: number | null | undefined, p: Pricing): number | null {
  if (n == null) return null;
  return p.pricesWithIva ? n : round(n * (1 + rateOf(p) / 100), 2);
}

/** Precio sin IVA (para coste y márgenes): si los precios llevan IVA, se quita el tipo del albarán. */
export function withoutVat(n: number | null | undefined, p: Pricing): number | null {
  if (n == null) return null;
  return p.pricesWithIva ? round(n / (1 + rateOf(p) / 100), 2) : n;
}

/** Solo los ajustes de precios de un albarán. */
export const pricingOf = (d: Pricing | undefined | null): Pricing => ({
  pricesWithIva: !!d?.pricesWithIva,
  ivaRate: d?.ivaRate ?? DEFAULT_IVA_RATE,
  discountOff: !!d?.discountOff,
});
