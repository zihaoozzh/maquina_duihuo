/** Búsquedas en lo guardado en este dispositivo. Usan los índices: no recorren todas las líneas. */
import { db, type DeliveryDoc, type DocLine } from "./db";
import { supplierKey } from "./excelMapping";
import { normalizeText } from "./parse";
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
