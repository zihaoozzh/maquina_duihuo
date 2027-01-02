/**
 * Importes de un albarán según sus ajustes de precios (se guardan con el albarán y se
 * sincronizan, para que todos los dispositivos vean lo mismo):
 *  - `pricesWithIva`: los precios del albarán ya llevan IVA (no se suma).
 *  - `ivaRate`: tipo de IVA en % (por defecto 21; 0 = no se añade IVA).
 *  - `discountOff`: obsoleto, se ignora.
 *
 * Regla: el PRECIO UNITARIO de cada línea es siempre el de lista (sin descuento); con IVA se muestra
 * sumándolo si hace falta. El descuento solo cuenta en los IMPORTES (línea y total), que sirven para
 * comprobar que la suma cuadra con el total del documento. Cada línea guarda su propio descuento,
 * así que al juntar albaranes con descuentos distintos no hay que recordar nada más.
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
  /** IVA propio de la línea en % (si falta, el del albarán) */
  iva?: number | null;
  /** Recargo de equivalencia propio de la línea en % (si falta, 0) */
  recargo?: number | null;
}

export const DEFAULT_IVA_RATE = 21;
export const IVA_RATES = [0, 4, 10, 21];

export const rateOf = (p: Pricing): number => p.ivaRate ?? DEFAULT_IVA_RATE;

/** Precio unitario neto (con el descuento aplicado): el importe de la línea entre la cantidad. */
export function netUnit(l: PricedLine): number | null {
  if (l.total != null && l.qty) return l.total / l.qty;
  if (l.price == null) return null;
  return l.price * (1 - (l.discount ?? 0) / 100);
}

/** Precio unitario SIN descuento (tal como está en el albarán: con o sin IVA). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function unitPrice(l: PricedLine, _p?: Pricing): number | null {
  if (l.price != null) return l.price;
  if (l.total != null && l.qty) return round(l.total / l.qty / (1 - (l.discount ?? 0) / 100), 4);
  return null;
}

/** Importe de la línea CON descuento (solo para comprobar el total). */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function lineAmount(l: PricedLine, _p?: Pricing): number {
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
  discountOff: false,
});

/** IVA de una línea en %: el suyo si lo trae el albarán; si no, el tipo del albarán. */
export const lineIva = (l: Pick<PricedLine, "iva">, p: Pricing): number => l.iva ?? rateOf(p);

/** Ajustes de precios con el IVA propio de la línea (un cuaderno al 4 % en un albarán al 21 %) */
export const linePricing = (l: Pick<PricedLine, "iva">, p: Pricing): Pricing => ({ ...p, ivaRate: lineIva(l, p) });

/**
 * ¿El «descuento» es en realidad el IVA? Hay proveedores que ponen el precio con IVA y un 17,25-17,36 % de descuento en
 * todas las líneas para dejarlo sin IVA. Lo que se paga es el precio de lista, no el importe con ese descuento.
 */
export const discountIsIva = (lines: Pick<PricedLine, "discount">[]): boolean =>
  lines.length > 0 && lines.filter((l) => l.discount != null && l.discount >= 17.1 && l.discount <= 17.5).length >= 0.95 * lines.length;

/** Lo que cuesta de verdad una unidad: con su descuento, su IVA y su recargo. Para comparar con el precio de venta. */
export function realCost(l: PricedLine, p: Pricing): number | null {
  const net = p.pricesWithIva && l.price != null && discountIsIva([l]) ? l.price : netUnit(l);
  if (net == null) return null;
  return round(p.pricesWithIva ? net : net * (1 + (lineIva(l, p) + (l.recargo ?? 0)) / 100), 4);
}

/**
 * Total del albarán con impuestos, línea a línea: importe × (1 + IVA de la línea + recargo de la línea).
 * Si los precios ya llevan IVA, el importe se deja tal cual. Así coincide con el total del proveedor
 * cuando hay líneas al 21 %, al 10 %… y recargo de equivalencia.
 */
export function docTotalWithTax(lines: PricedLine[], p: Pricing): number {
  if (p.pricesWithIva) return discountIsIva(lines) ? round(lines.reduce((s, l) => s + (l.qty ?? 0) * (l.price ?? 0), 0), 2) : docTotal(lines, p);
  return round(lines.reduce((s, l) => s + lineAmount(l, p) * (1 + (lineIva(l, p) + (l.recargo ?? 0)) / 100), 0), 2);
}

/**
 * ¿Ha cambiado el precio de compra? 1,638 → 1,64 es solo redondeo: cuenta a partir de 1 céntimo o, en lo muy barato
 * (0,030 → 0,035), a partir del 2 %.
 */
export function priceChanged(now: number | null, before: number | null): boolean {
  if (now == null || before == null || before <= 0) return false;
  const diff = Math.abs(now - before);
  return diff >= 0.00999 || diff / before >= 0.02;
}

/** ¿Son el mismo precio, uno con IVA y otro sin él? */
export function sameButVat(a: number | null, b: number | null, l: Pick<PricedLine, "iva">, p: Pricing): boolean {
  if (a == null || b == null) return false;
  const factor = 1 + lineIva(l, p) / 100;
  return Math.abs(a * factor - b) < 0.01 || Math.abs(b * factor - a) < 0.01;
}
