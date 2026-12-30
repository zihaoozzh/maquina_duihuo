/**
 * Devoluciones y descuentos: líneas en negativo del albarán (−7 unidades que se devolvieron, −5 € de descuento). Cuentan en
 * el total, pero no ha llegado nada: no se pregunta por ellas, no faltan ni sobran y no se mandan a la caja.
 */
import { addCount, type DocLine } from "./db";

export const isReturn = (l: Pick<DocLine, "qty"> & { price?: number | null }): boolean => (l.qty ?? 0) < 0 || (l.price ?? 0) < 0;

/**
 * Las deja comprobadas con 0 recibidas, como «No ha llegado nada»: el agente de Bohao espera a que lo estén todas.
 * Solo mientras queda algo por contar: en un albarán antiguo ya contado, abrirlo para mirarlo terminaría el envío a la
 * caja, y ese stock puede haberse metido a mano.
 */
export async function checkReturns(lines: Pick<DocLine, "id" | "qty" | "price" | "checkedAt">[]): Promise<void> {
  if (!lines.some((l) => !isReturn(l) && !l.checkedAt)) return;
  for (const l of lines) if (isReturn(l) && !l.checkedAt) await addCount(l.id, 0);
}
