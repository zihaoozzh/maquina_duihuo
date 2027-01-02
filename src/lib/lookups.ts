/** Búsquedas en lo guardado en este dispositivo. Usan los índices: no recorren todas las líneas. */
import { db, type DeliveryDoc, type DocLine } from "./db";
import { comparableKey } from "./compareSuppliers";
import { supplierKey } from "./excelMapping";
import { normalizeText } from "./parse";
import { localDate } from "./localDate";
import { round } from "./num";
import { lineIva, pricingOf, unitPrice } from "./pricing";
import { isReturn } from "./returns";
import { pickLastSalePrice } from "./salePrice";

/** Último precio de venta de este producto en otras líneas (mismo código o misma referencia) */
export async function lastSalePrice(line: Pick<DocLine, "id" | "key" | "ref">): Promise<number | null> {
  const ref = line.ref.trim();
  const [byKey, byRef] = await Promise.all([
    line.key ? db.lines.where("key").equals(line.key).toArray() : [],
    ref ? db.lines.where("ref").equalsIgnoreCase(ref).toArray() : [],
  ]);
  const same = [...new Map([...byKey, ...byRef].map((l) => [l.id, l])).values()].filter((l) => l.id !== line.id && l.salePrice != null);
  if (!same.length) return null;
  const docs = await db.docs.bulkGet([...new Set(same.map((l) => l.docId))]);
  const created = new Map(docs.filter((d) => d).map((d) => [d!.id, d!.createdAt]));
  return pickLastSalePrice(same.map((l) => ({ salePrice: l.salePrice, when: l.checkedAt ?? created.get(l.docId) ?? 0 })));
}

/**
 * Lo que costó este producto en el albarán anterior (precio de lista, con o sin IVA como en el albarán de ahora). Vale el de
 * otro proveedor si es el mismo código de barras; una referencia o un código corto solo dicen algo en el mismo proveedor.
 * No cuentan las devoluciones, lo regalado ni los albaranes más nuevos que este.
 */
export async function lastPurchasePrice(line: Pick<DocLine, "id" | "docId" | "key" | "ref" | "iva">): Promise<number | null> {
  const doc = await db.docs.get(line.docId);
  if (!doc) return null;
  const ref = line.ref.trim();
  const [byKey, byRef] = await Promise.all([
    line.key ? db.lines.where("key").equals(line.key).toArray() : [],
    ref ? db.lines.where("ref").equalsIgnoreCase(ref).toArray() : [],
  ]);
  const found = [...new Map([...byKey, ...byRef].map((l) => [l.id, l])).values()].filter((l) => l.docId !== line.docId && !isReturn(l));
  const docs = new Map((await db.docs.bulkGet([...new Set(found.map((l) => l.docId))])).flatMap((d) => (d ? [[d.id, d] as const] : [])));
  // Sin fecha en el papel, vale el día en que se guardó
  const when = (d: DeliveryDoc) => d.date || localDate(new Date(d.createdAt));
  const order = (a: DeliveryDoc, b: DeliveryDoc) => when(a).localeCompare(when(b)) || a.createdAt - b.createdAt;
  const supplier = supplierKey(doc.supplier);
  let best: { price: number; from: DeliveryDoc } | null = null;
  for (const l of found) {
    const from = docs.get(l.docId);
    if (!from || order(from, doc) >= 0) continue;
    const sameBarcode = line.key !== "" && l.key === line.key && comparableKey(line.key);
    if (!sameBarcode && (!supplier || supplierKey(from.supplier) !== supplier)) continue;
    // Misma referencia pero otro código de barras: es otro producto (otro color, otro tamaño)
    if (l.key !== line.key && l.key && line.key) continue;
    let price = unitPrice(l);
    if (!price || price <= 0) continue;
    const before = pricingOf(from);
    const now = pricingOf(doc);
    if (before.pricesWithIva && !now.pricesWithIva) price = round(price / (1 + lineIva(l, before) / 100), 4);
    if (!before.pricesWithIva && now.pricesWithIva) price = round(price * (1 + lineIva(line, now) / 100), 4);
    if (!best || order(from, best.from) > 0) best = { price, from };
  }
  return best?.price ?? null;
}

/** Albarán ya guardado del mismo proveedor y con el mismo número (sin número no se puede saber) */
export async function findDuplicate(supplier: string, number: string): Promise<DeliveryDoc | undefined> {
  const same = (n: string) => normalizeText(n).replace(/\s/g, "");
  const key = supplierKey(supplier);
  const num = same(number);
  if (!key || !num) return undefined;
  return db.docs.filter((d) => same(d.number) === num && supplierKey(d.supplier) === key).first();
}

/** ¿El albarán coincide con lo escrito en el buscador? (proveedor o número) */
export function docMatches(d: Pick<DeliveryDoc, "supplier" | "number" | "fileName">, query: string): boolean {
  const n = normalizeText(query);
  return [d.supplier || d.fileName, d.number].some((s) => normalizeText(s).includes(n));
}
