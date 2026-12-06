/**
 * Recordar las columnas de cada proveedor: la próxima vez que llegue un Excel con los mismos
 * títulos (o del mismo proveedor), sale ya bien y basta con pulsar «Importar».
 * Se guarda en el móvil y se comparte con los demás móviles de la tienda (tabla meta de Supabase).
 */
import { db, notifyLocalChange, type SavedMapping } from "./db";
import { headerFingerprint, supplierKey, type ExcelMapping } from "./excelMapping";

/** Busca un mapeo recordado: primero por los títulos del Excel, si no por el proveedor. */
export async function findSavedMapping(matrix: string[][], headerRow: number, supplier: string): Promise<SavedMapping | undefined> {
  const fp = headerFingerprint(matrix, headerRow);
  if (fp) {
    const byHeader = await db.mappings.get(fp);
    if (byHeader) return byHeader;
  }
  const sk = supplierKey(supplier);
  return sk ? db.mappings.get(sk) : undefined;
}

/** Guarda el mapeo usado, con las dos claves (títulos y proveedor). */
export async function saveMapping(matrix: string[][], mapping: ExcelMapping, supplier: string): Promise<void> {
  const keys = [headerFingerprint(matrix, mapping.headerRow), supplierKey(supplier)].filter(Boolean);
  if (keys.length === 0) return;
  const now = Date.now();
  await db.mappings.bulkPut(keys.map((key) => ({ key, supplier, mapping, updatedAt: now, dirty: 1 })));
  notifyLocalChange();
}
