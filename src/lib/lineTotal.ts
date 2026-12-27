/**
 * Al corregir una línea a mano, el importe acompaña a la cantidad, el precio y el descuento.
 * Antes se quedaba el importe viejo y el total del albarán salía mal.
 */
import { parseDiscount, parseNumber, round } from "./num";

export interface TypedAmounts {
  qty: string;
  price: string;
  discount: string;
  total: string;
}

function computed(l: TypedAmounts): number | null {
  const qty = parseNumber(l.qty);
  const price = parseNumber(l.price);
  if (qty == null || price == null) return null;
  return round(qty * price * (1 - (parseDiscount(l.discount) ?? 0) / 100));
}

/**
 * Importe que queda tras un cambio. Solo se recalcula si antes cuadraba con cantidad × precio (o estaba
 * vacío): si no cuadraba, el importe viene del papel y puede ser el dato bueno, así que no se toca.
 */
export function totalAfterEdit(prev: TypedAmounts, patch: Partial<TypedAmounts>): string {
  if (patch.total !== undefined) return patch.total;
  if (patch.qty === undefined && patch.price === undefined && patch.discount === undefined) return prev.total;
  const oldTotal = parseNumber(prev.total);
  if (oldTotal != null) {
    const before = computed(prev);
    // Margen: el precio del papel suele ir redondeado a céntimos
    const margin = Math.max(0.02, Math.abs(parseNumber(prev.qty) ?? 0) * 0.005 + 0.005);
    if (before == null || Math.abs(before - oldTotal) > margin) return prev.total;
  } else if (prev.total.trim() !== "") return prev.total;
  const now = computed({ ...prev, ...patch });
  return now == null ? "" : String(now).replace(".", ",");
}
