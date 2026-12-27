/** Lectura de Excel/CSV (albaranes en Excel y catálogo exportado de Bohao). */
import * as XLSX from "xlsx";
import type { Row } from "./parse";

// Usamos el valor crudo: con el texto formateado, Excel muestra los EAN largos
// como "8,41E+12" y se pierden dígitos.
function cellText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim();
  // «="0012345678905"»: así protegen algunos programas los códigos en un CSV
  return /^="[^"]*"$/.test(s) ? s.slice(2, -1).trim() : s;
}

/**
 * Hoja → matriz de texto. Arreglos para Excel «raros»:
 * - Celdas combinadas en vertical (p. ej. un nombre que ocupa dos filas): el valor se copia a
 *   todas las filas, para que cada fila tenga su dato. En horizontal se deja solo en la primera
 *   columna, para no duplicar importes.
 * - Filas y columnas ocultas: se vacían (suelen ser cálculos o datos viejos del proveedor).
 * Las filas vacías se conservan como vacías: así el número de fila coincide con el del Excel.
 */
export function sheetMatrix(sheet: XLSX.WorkSheet): string[][] {
  const m = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: true });
  const ref = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : null;
  const r0 = ref?.s.r ?? 0;
  const c0 = ref?.s.c ?? 0;
  const out = m.map((r) => r.map(cellText));
  // Filas que tienen algún dato propio (antes de copiar las combinadas). Una fila que solo
  // tendría datos copiados de celdas combinadas es la mitad de abajo de una fila «alta» del
  // proveedor (toda la fila combinada con la de arriba): si se rellenara, el producto saldría dos veces.
  const hasOwn = out.map((r) => r.some((c) => c !== ""));
  for (const mg of sheet["!merges"] ?? []) {
    if (mg.e.r === mg.s.r) continue;
    const v = out[mg.s.r - r0]?.[mg.s.c - c0] ?? "";
    if (!v) continue;
    for (let r = mg.s.r + 1; r <= mg.e.r; r++) {
      const row = out[r - r0];
      if (!row || !hasOwn[r - r0]) continue;
      if (!row[mg.s.c - c0]) row[mg.s.c - c0] = v;
    }
  }
  (sheet["!rows"] ?? []).forEach((info, r) => {
    if (info?.hidden && out[r - r0]) out[r - r0] = out[r - r0].map(() => "");
  });
  (sheet["!cols"] ?? []).forEach((info, c) => {
    if (info?.hidden) for (const row of out) if (c - c0 < row.length && c - c0 >= 0) row[c - c0] = "";
  });
  // Sin filas vacías al final
  while (out.length && out[out.length - 1].every((c) => !c)) out.pop();
  return out;
}

/** ¿Son bytes de un libro de Excel (zip de .xlsx/.ods u OLE de .xls)? Si no, es texto (CSV). */
function isBinaryWorkbook(b: Uint8Array): boolean {
  const zip = b[0] === 0x50 && b[1] === 0x4b;
  const ole = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  return zip || ole;
}

/**
 * ¿Texto chino guardado en GBK (Excel en chino)? Cada carácter chino son dos bytes altos seguidos; en español las
 * tildes van sueltas entre letras normales, y dos seguidas («ÑÓ») son raras.
 */
function looksGbk(b: Uint8Array): boolean {
  let paired = 0;
  let single = 0;
  for (let i = 0; i < b.length; i++) {
    if (b[i] < 0x80) continue;
    if (b[i] >= 0xa1 && b[i] <= 0xf7 && b[i + 1] >= 0xa1) {
      paired++;
      i++;
    } else single++;
  }
  return paired >= 4 && paired > single * 4;
}

/**
 * Texto de un CSV: UTF-8 (sin BOM) o UTF-16 y, si no, GBK (Excel en chino) o windows-1252 (Excel en español).
 * Si no, las tildes, la ñ y el chino salen rotos («AlbarÃ¡n»).
 */
export function decodeCsv(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  const start = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  const body = b.subarray(start);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return new TextDecoder(looksGbk(body) ? "gb18030" : "windows-1252").decode(body);
  }
}

function readWorkbook(data: ArrayBuffer, cellStyles: boolean): XLSX.WorkBook {
  const bytes = new Uint8Array(data);
  // raw: que no interprete los números. Para la librería la coma es de miles: «1,50» acababa siendo 150
  if (!isBinaryWorkbook(bytes)) return XLSX.read(decodeCsv(bytes), { type: "string", raw: true, cellStyles });
  return XLSX.read(data, { type: "array", cellStyles });
}

/** Devuelve cada hoja como filas de celdas (x0 = índice de columna). */
export function readSpreadsheet(data: ArrayBuffer): { name: string; rows: Row[] }[] {
  const wb = readWorkbook(data, true);
  return wb.SheetNames.map((name) => ({
    name,
    rows: sheetMatrix(wb.Sheets[name]).filter((r) => r.some((c) => c)).map((r) =>
      r.map((text, i) => ({ text, x0: i, x1: i + 1 })).filter((c) => c.text !== ""),
    ),
  }));
}

/** Todas las hojas como matriz de texto (para elegir columnas al importar un albarán). */
export function readSheets(data: ArrayBuffer): { name: string; matrix: string[][] }[] {
  // cellStyles: para saber qué filas y columnas están ocultas
  const wb = readWorkbook(data, true);
  // Hojas ocultas fuera (suelen ser tablas auxiliares del proveedor)
  const hidden = new Set((wb.Workbook?.Sheets ?? []).filter((s) => s.Hidden).map((s) => s.name));
  return wb.SheetNames.filter((name) => !hidden.has(name))
    .map((name) => ({ name, matrix: sheetMatrix(wb.Sheets[name]) }))
    .filter((s) => s.matrix.some((r) => r.some((c) => c)));
}

/** Matriz de texto de la primera hoja con datos. */
export function readMatrix(data: ArrayBuffer): string[][] {
  const wb = readWorkbook(data, false);
  for (const name of wb.SheetNames) {
    const m = sheetMatrix(wb.Sheets[name]).filter((r) => r.some((c) => c));
    if (m.length > 0) return m;
  }
  return [];
}
