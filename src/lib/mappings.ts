/**
 * Recordar las columnas de cada proveedor: la próxima vez que llegue un Excel con los mismos
 * títulos (o del mismo proveedor), sale ya bien y basta con pulsar «Importar».
 * Se guarda en el móvil y se comparte con los demás móviles de la tienda (tabla meta de Supabase),
 * así que un proveedor que ya ha importado una persona no es «nuevo» para las demás.
 */
import { db, notifyLocalChange, type SavedMapping } from "./db";
import { headerFingerprint, supplierKey, type ExcelMapping } from "./excelMapping";
import { shareFormat } from "./sharedFormats";

const usable = (m: SavedMapping | undefined) => (m && !m.forgotten ? m : undefined);

/** Clave para lo recordado de un proveedor en PDF y fotos (IVA y filas quitadas; no hay columnas) */
export const docKey = (supplier: string) => {
  const sk = supplierKey(supplier);
  return sk ? `doc:${sk}` : "";
};

/** Busca un mapeo recordado: primero por los títulos del Excel, si no por el proveedor. */
export async function findSavedMapping(matrix: string[][], headerRow: number, supplier: string): Promise<SavedMapping | undefined> {
  const fp = headerFingerprint(matrix, headerRow);
  if (fp) {
    const byHeader = usable(await db.mappings.get(fp));
    if (byHeader) return byHeader;
  }
  const sk = supplierKey(supplier);
  return sk ? usable(await db.mappings.get(sk)) : undefined;
}

/** Lo recordado de un proveedor para PDF y fotos */
export async function findSavedDocChoice(supplier: string): Promise<SavedMapping | undefined> {
  const key = docKey(supplier);
  return key ? usable(await db.mappings.get(key)) : undefined;
}

/** Plantilla de PDF recordada: primero por los títulos de la cabecera, luego por el nombre del proveedor */
export async function findSavedDocLayout(head: string, names: string[]): Promise<SavedMapping | undefined> {
  const keys = [head ? `dochead:${head}` : "", ...names.map(docKey)].filter(Boolean);
  for (const key of keys) {
    const m = usable(await db.mappings.get(key));
    if (m?.mapping.layout) return m;
  }
  return undefined;
}

/** Claves con las que se guarda: títulos y proveedor (Excel) o solo el proveedor (PDF y fotos) */
export const mappingKeys = (matrix: string[][], mapping: ExcelMapping, supplier: string, fromDocument = false) =>
  (fromDocument ? [docKey(supplier), mapping.layout?.head ? `dochead:${mapping.layout.head}` : "", mapping.layout?.sup ? docKey(mapping.layout.sup) : ""] : [headerFingerprint(matrix, mapping.headerRow), supplierKey(supplier)]).filter(Boolean);

/**
 * Guarda el mapeo usado (al pulsar «Importar», nunca antes) en los Proveedores de la tienda y
 * comparte su formato en el catálogo común (sin esperar: si no hay conexión, no pasa nada).
 * `fromShared`: el formato del catálogo común que se propuso, para saber si se ha corregido.
 */
export async function saveMapping(
  matrix: string[][],
  mapping: ExcelMapping,
  supplier: string,
  fromDocument = false,
  fromShared?: { id: string; mapping: ExcelMapping },
): Promise<void> {
  const keys = mappingKeys(matrix, mapping, supplier, fromDocument);
  if (keys.length === 0) return;
  const now = Date.now();
  await db.mappings.bulkPut(keys.map((key) => ({ key, supplier, mapping, updatedAt: now, dirty: 1 })));
  notifyLocalChange();
  void shareFormat(
    fromDocument ? "doc" : "excel",
    { supplierKey: supplierKey(supplier), supplierName: supplier.trim(), fingerprint: fromDocument ? (mapping.layout?.head ?? "") : headerFingerprint(matrix, mapping.headerRow) },
    mapping,
    fromShared,
  );
}

/** Cambia lo recordado con esas claves y lo deja pendiente de subir (null = esa no se toca). */
export async function patchMappings(keys: string[], patch: (cur: SavedMapping) => Partial<SavedMapping> | null): Promise<void> {
  const updatedAt = Date.now();
  await db.transaction("rw", db.mappings, async () => {
    for (const cur of await db.mappings.bulkGet(keys)) {
      const p = cur && patch(cur);
      if (p) await db.mappings.put({ ...cur, ...p, updatedAt, dirty: 1 });
    }
  });
  notifyLocalChange();
}

/** «Olvidar lo recordado de este proveedor»: en este móvil y en los demás. */
export const forgetMapping = (keys: string[]) => patchMappings(keys, () => ({ forgotten: true }));
