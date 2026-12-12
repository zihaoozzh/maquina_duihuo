/**
 * Carga masiva del catálogo común (solo admins): se sube una carpeta con un Excel de ejemplo de
 * cada proveedor, la app detecta las columnas de cada uno y el admin publica los buenos como
 * «verificados». Aquí está la lógica sin pantalla (para poder probarla).
 */
import { headerFingerprint, type ExcelMapping, type Sheet } from "./excelMapping";
import { prepareExcel, scoreMapping, type ExcelRead } from "./importer";

export type BulkStatus = "cuadra" | "sin_total" | "revisar" | "revisado" | "error" | "publicado";

export interface BulkItem {
  id: string;
  fileName: string;
  /** Nombre del proveedor (editable) */
  name: string;
  read?: ExcelRead;
  mapping?: ExcelMapping;
  status: BulkStatus;
  error?: string;
}

export const isSpreadsheetName = (name: string) => /\.(xlsx|xls|xlsm|ods|csv)$/i.test(name);

/** «Albarán Yiwu SL 2024-03.xlsx» → «Albarán Yiwu SL»: el nombre del archivo como pista del proveedor */
export function nameFromFile(fileName: string): string {
  return fileName
    .replace(/^.*[\\/]/, "")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\b\d{1,4}[-./]\d{1,2}([-./]\d{1,4})?\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 3 = cuadra con el total, 2 = no hay total para comprobar, 0–1 = hay que mirarlo */
export const statusFromScore = (score: number): BulkStatus => (score >= 3 ? "cuadra" : score === 2 ? "sin_total" : "revisar");

const matrixOf = (read: ExcelRead, mapping: ExcelMapping) => (read.sheets.find((s) => s.name === mapping.sheet) ?? read.sheets[0]).matrix;

export function scoreItem(read: ExcelRead, mapping: ExcelMapping): BulkStatus {
  return statusFromScore(scoreMapping(matrixOf(read, mapping), mapping, read.footerTotals));
}

/** Prepara un archivo: detección automática, sin IA y sin mirar el catálogo (se parte de cero) */
export async function prepareBulkItem(id: string, fileName: string, sheets: Sheet[]): Promise<BulkItem> {
  try {
    const read = await prepareExcel(sheets, { useAi: false, findShared: async () => [] });
    const name = read.meta.supplier || nameFromFile(fileName);
    return { id, fileName, name, read, mapping: read.mapping, status: scoreItem(read, read.mapping) };
  } catch (e) {
    return { id, fileName, name: nameFromFile(fileName), status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}

/** La huella (títulos de columnas) con la que se reconocerá este formato en otras tiendas */
export function fingerprintOf(item: BulkItem): string {
  if (!item.read || !item.mapping) return "";
  return headerFingerprint(matrixOf(item.read, item.mapping), item.mapping.headerRow);
}

/** Se puede publicar: tiene columnas, nombre y cuadra o el admin lo ha revisado a mano */
export const canPublish = (item: BulkItem) =>
  !!item.mapping && !!item.name.trim() && (item.status === "cuadra" || item.status === "sin_total" || item.status === "revisado") && Object.keys(item.mapping.columns ?? {}).length >= 2;
