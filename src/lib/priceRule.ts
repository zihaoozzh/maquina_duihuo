/**
 * Cómo guarda la tienda el precio de compra (Ajustes → Más opciones):
 *  - `papel`: el precio de lista tal como está en el papel, sin sumar ni quitar IVA (lo de siempre).
 *  - `con_iva`: siempre con IVA. Si el Excel ya trae escrito el precio con IVA se usa ese; si no, se suma.
 *
 * Solo cambia los albaranes nuevos. Lo que se recuerda de cada proveedor y lo que se comparte en el catálogo común es
 * igual en los dos casos: la regla se aplica después de leer las columnas.
 *
 * Se guarda en la tabla `meta`, que ya existe en todas las tiendas y se comparte entre móviles (ver sync.ts).
 */
import { db, getMeta, notifyLocalChange } from "./db";
import { findTaxedUnit, type ExcelMapping, type Sheet } from "./excelMapping";
import { round } from "./num";
import { lineIva, type PricedLine, type Pricing } from "./pricing";

export type PriceRule = "papel" | "con_iva";

export const PRICE_RULE_KEY = "precio_compra";

export interface SavedPriceRule {
  rule: PriceRule;
  /** 1 = falta subirlo a la base de datos compartida */
  dirty?: number;
  rev?: number;
}

export const getPriceRule = async (): Promise<PriceRule> => ((await getMeta<SavedPriceRule>(PRICE_RULE_KEY))?.rule === "con_iva" ? "con_iva" : "papel");

export async function setPriceRule(rule: PriceRule): Promise<void> {
  await db.meta.put({ key: PRICE_RULE_KEY, value: { rule, dirty: 1, rev: Date.now() } satisfies SavedPriceRule });
  notifyLocalChange();
}

/** Columnas de un Excel según la regla de la tienda: con `con_iva`, además, la del precio con IVA (si la hay) */
export function withPriceRule(sheets: Sheet[], mapping: ExcelMapping, rule: PriceRule): ExcelMapping {
  const { taxedUnit: _old, ...paper } = mapping;
  void _old;
  if (rule !== "con_iva") return paper;
  const matrix = (sheets.find((s) => s.name === mapping.sheet) ?? sheets[0]).matrix;
  const taxedUnit = findTaxedUnit(matrix, paper);
  return taxedUnit == null ? paper : { ...paper, taxedUnit };
}

/** Líneas y ajustes de precios con los que se guarda el albarán */
export function applyPriceRule<L extends PricedLine>(lines: L[], pricing: Pricing, rule: PriceRule): { lines: L[]; pricing: Pricing } {
  if (rule !== "con_iva" || pricing.pricesWithIva) return { lines, pricing };
  return {
    lines: lines.map((l) => {
      const k = 1 + (lineIva(l, pricing) + (l.recargo ?? 0)) / 100;
      return { ...l, price: l.price == null ? null : round(l.price * k, 4), total: l.total == null ? null : round(l.total * k, 2) };
    }),
    pricing: { ...pricing, pricesWithIva: true },
  };
}
