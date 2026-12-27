/**
 * ¿Se puede guardar un albarán recién leído sin que nadie lo mire? Al guardarse, los precios de compra se mandan a la
 * caja, así que solo vale si las cuentas demuestran que cantidades y precios están bien leídos.
 */
import { discountIsIva, docTotalWithTax, rateOf, type PricedLine, type Pricing } from "./pricing";
import { RECARGO } from "./num";
import { checkTotals } from "./totals";

export function totalsProveIt(lines: PricedLine[], footerTotals: number[], adjustments: number, pricing: Pricing): boolean {
  const check = checkTotals(lines, footerTotals, adjustments);
  if (!check || check.kind === "mismatch") return false;
  // Más estricto que el aviso de la pantalla: en un albarán de 10.000 € allí se perdonan 10 €, que puede ser un producto
  // que falta. Aquí solo el redondeo (un céntimo por línea)
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.1, lines.length * 0.01) + 1e-9;
  const gross = lines.reduce((s, l) => s + (l.qty ?? 0) * (l.price ?? 0), 0);
  const calculated = lines.reduce((s, l) => s + (l.qty != null && l.price != null ? l.qty * l.price * (1 - (l.discount ?? 0) / 100) : (l.total ?? 0)), 0);
  const printed = lines.reduce((s, l) => s + (l.total ?? 0), 0);
  const nets = [calculated, printed].map((n) => n + adjustments);
  // Todo importe final del papel mayor que la suma tiene que tener explicación: el IVA que se va a guardar o el
  // descuento. Si no (IVA al 10 % y la app con el 21 %), que lo mire la persona
  const final = Math.max(...footerTotals);
  const iva = rateOf(pricing) / 100;
  const explained = [...nets, docTotalWithTax(lines, pricing) + adjustments * (pricing.pricesWithIva ? 1 : 1 + iva), gross, ...(discountIsIva(lines) ? nets.map((n) => n * (1 + iva)) : []), ...(pricing.pricesWithIva ? [] : [gross * (1 + iva), ...nets.map((n) => n * (1 + iva + RECARGO))])];
  // La suma de los productos sale en el papel tal cual, o el total es esa suma con el IVA
  const matches = footerTotals.some((f) => [...nets, ...nets.map((n) => n * (1 + iva)), ...nets.map((n) => n * (1 + iva + RECARGO))].some((n) => near(n, f)));
  return matches && explained.some((n) => near(n, final));
}
