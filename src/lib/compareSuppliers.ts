/**
 * Comparar proveedores: cuando el mismo producto (mismo código de barras) aparece en albaranes de
 * dos o más proveedores, dice dónde es más barato y por cuánto.
 *
 * Reglas (pensadas para que el resultado sea fácil de entender y no engañe):
 *  - Solo se comparan códigos de barras de verdad (8 o más cifras). Las referencias internas de cada
 *    proveedor no sirven: dos proveedores pueden usar la misma referencia para cosas distintas.
 *  - Se compara lo que se paga por UNA unidad, con el descuento ya aplicado y SIN IVA en los dos
 *    lados. Si un albarán trae los precios con IVA incluido, se le quita el IVA de su línea; como ahí
 *    hay que hacer una cuenta, el resultado se marca como «aproximado».
 *  - De cada proveedor cuenta su albarán más reciente (el último precio que nos hizo).
 *  - Las líneas gratis (precio 0) y sin precio no cuentan.
 *  - Si un precio es más de 3 veces el otro, seguramente uno es por caja y el otro por unidad: se
 *    marca como «revisar» en lugar de afirmar que es más barato.
 */
import { discountIsIva, lineIva, netUnit, pricingOf, type Pricing, type PricedLine } from "./pricing";
import { round } from "./num";

export interface CompareLine extends PricedLine {
  id: string;
  docId: string;
  key: string;
  ean: string;
  description: string;
}

export interface CompareDoc extends Pricing {
  id: string;
  supplier: string;
  date: string;
  createdAt: number;
}

export interface Offer {
  supplier: string;
  /** Precio por unidad, con descuento y sin IVA */
  price: number;
  date: string;
  docId: string;
  lineId: string;
  /** El albarán traía el IVA incluido y se ha quitado con una cuenta */
  approx: boolean;
}

export type Doubt = "approx" | "box";

export interface Comparison {
  key: string;
  ean: string;
  name: string;
  /** Un precio por proveedor, del más barato al más caro */
  offers: Offer[];
  /** Diferencia entre el más caro y el más barato (€ por unidad) */
  saving: number;
  /** Por qué el dato podría no ser fiable (vacío = fiable) */
  doubts: Doubt[];
}

/** Diferencias más pequeñas que esto no se muestran (redondeos). */
const MIN_DIFF = 0.01;
/** Si un precio es más de este número de veces el otro, probablemente uno es por caja. */
const BOX_RATIO = 3;

/** Nombre de proveedor para agrupar: sin mayúsculas, puntos ni espacios de más. */
export function supplierKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** ¿Es un código de barras que se puede comparar entre proveedores? */
export const comparableKey = (key: string): boolean => /^\d{8,14}$/.test(key);

/** Precio por unidad con descuento y sin IVA. null si no hay precio útil. */
export function unitCostNoVat(line: PricedLine, doc: Pricing): { price: number; approx: boolean } | null {
  // Precio con IVA y un «descuento» que solo lo quita: ese descuento no abarata nada
  const net = doc.pricesWithIva && line.price != null && discountIsIva([line]) ? line.price : netUnit(line);
  if (net == null || !Number.isFinite(net) || net <= 0) return null;
  const p = pricingOf(doc);
  if (!p.pricesWithIva) return { price: round(net, 4), approx: false };
  return { price: round(net / (1 + lineIva(line, p) / 100), 4), approx: true };
}

const newer = (a: { date: string; createdAt: number }, b: { date: string; createdAt: number }) =>
  (a.date || "").localeCompare(b.date || "") || a.createdAt - b.createdAt;

/**
 * Todas las comparaciones posibles: productos con precio en al menos dos proveedores distintos y
 * con alguna diferencia de precio. Ordenadas por lo que se ahorra (más arriba = más diferencia).
 */
export function compareSuppliers(lines: CompareLine[], docs: CompareDoc[]): Comparison[] {
  const docById = new Map(docs.map((d) => [d.id, d]));
  // código → proveedor → la línea más reciente de ese proveedor
  const byKey = new Map<string, Map<string, { line: CompareLine; doc: CompareDoc; cost: { price: number; approx: boolean } }>>();
  for (const line of lines) {
    if (!comparableKey(line.key)) continue;
    const doc = docById.get(line.docId);
    if (!doc) continue;
    const sk = supplierKey(doc.supplier || "");
    if (!sk) continue;
    const cost = unitCostNoVat(line, doc);
    if (!cost) continue;
    let bySupplier = byKey.get(line.key);
    if (!bySupplier) byKey.set(line.key, (bySupplier = new Map()));
    const prev = bySupplier.get(sk);
    if (!prev || newer(doc, prev.doc) > 0) bySupplier.set(sk, { line, doc, cost });
  }

  const out: Comparison[] = [];
  for (const [key, bySupplier] of byKey) {
    if (bySupplier.size < 2) continue;
    const entries = [...bySupplier.values()];
    const offers: Offer[] = entries
      .map(({ line, doc, cost }) => ({ supplier: doc.supplier.trim(), price: cost.price, date: doc.date, docId: doc.id, lineId: line.id, approx: cost.approx }))
      .sort((a, b) => a.price - b.price);
    const saving = round(offers[offers.length - 1].price - offers[0].price, 2);
    if (saving < MIN_DIFF) continue;
    const doubts: Doubt[] = [];
    if (offers.some((o) => o.approx)) doubts.push("approx");
    if (offers[offers.length - 1].price > offers[0].price * BOX_RATIO) doubts.push("box");
    // El nombre y el código, del albarán más reciente
    const latest = entries.reduce((a, b) => (newer(b.doc, a.doc) > 0 ? b : a));
    out.push({ key, ean: latest.line.ean || key, name: latest.line.description, offers, saving, doubts });
  }
  return out.sort((a, b) => b.saving - a.saving || a.name.localeCompare(b.name));
}

export interface CheaperElsewhere {
  comparison: Comparison;
  /** Lo que se pagó en ESTE albarán (por unidad, sin IVA) */
  paid: number;
  /** El proveedor más barato (otro distinto al de este albarán) */
  best: Offer;
  /** Cuánto menos por unidad */
  diff: number;
}

/**
 * Productos de un albarán que otro proveedor vende más barato. Se compara el precio de ESTE
 * albarán con el último precio de los demás proveedores.
 */
export function cheaperElsewhere(docId: string, lines: CompareLine[], docs: CompareDoc[], comparisons = compareSuppliers(lines, docs)): CheaperElsewhere[] {
  const doc = docs.find((d) => d.id === docId);
  if (!doc) return [];
  const own = supplierKey(doc.supplier || "");
  const byKey = new Map(comparisons.map((c) => [c.key, c]));
  const seen = new Set<string>();
  const out: CheaperElsewhere[] = [];
  for (const line of lines) {
    if (line.docId !== docId || seen.has(line.key)) continue;
    const comparison = byKey.get(line.key);
    if (!comparison) continue;
    const cost = unitCostNoVat(line, doc);
    if (!cost) continue;
    const best = comparison.offers.find((o) => supplierKey(o.supplier) !== own);
    if (!best) continue;
    const diff = round(cost.price - best.price, 2);
    if (diff < MIN_DIFF) continue;
    seen.add(line.key);
    out.push({ comparison, paid: cost.price, best, diff });
  }
  return out.sort((a, b) => b.diff - a.diff);
}

/** Diferencia en %, redondeada (para «−12 %»). */
export const pctLess = (paid: number, best: number): number => (paid > 0 ? Math.round(((paid - best) / paid) * 100) : 0);
