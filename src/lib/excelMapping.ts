/**
 * Importar un Excel eligiendo qué columna es cada dato («mapeo de columnas»).
 *
 * En vez de corregir línea por línea, se decide UNA vez qué columna es el código, la cantidad,
 * el precio… y si los precios llevan IVA. La app propone lo que detecta sola, la persona lo
 * cambia si hace falta, y lo elegido se recuerda para la próxima vez del mismo proveedor.
 */
import { cleanBarcode, looksLikeBarcode } from "./ean";
import { parseDiscount, parseNumber, round } from "./num";
import { findHeader, LINE_HEADER_MATCHERS, normalizeText, parseDocument, stripCjk, type Cell, type LineField, type ParsedLine, type Row } from "./parse";

export type MapField = "ean" | "ref" | "description" | "qty" | "price" | "discount" | "total";
export const MAP_FIELDS: MapField[] = ["ean", "description", "qty", "price", "total", "discount", "ref"];

export interface ExcelMapping {
  /** Hoja del Excel */
  sheet: string;
  /** Fila de los títulos (0 = primera); -1 si no hay títulos */
  headerRow: number;
  /** Columna de cada dato (0 = A, 1 = B…) */
  columns: Partial<Record<MapField, number>>;
  /** Los precios del Excel ya llevan IVA (lo que se usa al final) */
  pricesWithIva: boolean;
  /** % de IVA */
  ivaRate: number;
  /** ¿Sumar el IVA? «auto» = lo decide la app mirando los totales; «si» / «no» = lo eligió la persona */
  ivaMode?: "auto" | "si" | "no";
  /** Filas que la persona quitó antes en este proveedor (código|nombre): se quitan solas */
  excluded?: string[];
  /** Lo que ha visto la IA sobre el IVA (se usa solo si los totales no lo aclaran) */
  aiPricesWithIva?: boolean;
}

export interface Sheet {
  name: string;
  /** Celdas como texto: matriz[fila][columna] */
  matrix: string[][];
}

/** Letra de Excel de una columna: 0 → A, 25 → Z, 26 → AA */
export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export const toRows = (matrix: string[][]): Row[] => matrix.map((r) => r.map((text, i): Cell => ({ text, x0: i, x1: i + 1 })).filter((c) => c.text !== ""));

/**
 * Títulos en chino → palabras que entiende el lector (igual que el conversor de proveedores).
 * El nombre en chino (中文品名) no es la descripción si hay nombre en español.
 */
const CN_HEADERS: [RegExp, string][] = [
  [/条形码|条码/g, " ean "],
  [/商品编号|货号|编号/g, " referencia "],
  [/西文名|西语名|西班牙文名|外文名/g, " descripcion "],
  [/中文品名|中文名/g, " chino "],
  [/品名/g, " descripcion "],
  [/数目|数量|件数/g, " cantidad "],
  [/单价|批发价|进价|价格/g, " precio "],
  [/折扣/g, " dto "],
  [/合价|小计|总价|金额/g, " importe "],
];

export function translateHeader(text: string): string {
  let s = text;
  for (const [re, w] of CN_HEADERS) s = s.replace(re, w);
  return s.replace(/\s+/g, " ").trim();
}

/** Columnas de cajas/paquetes: nunca son la cantidad ni el precio de una unidad */
const PACK_RE = /paq|pack|caja|cajint|master|inner|duns|dun14|pqte|paquete|envas|bulto|箱|每箱|包/i;
/** Título de precio que ya lleva IVA */
const CON_IVA_RE = /con iva|c\/ ?iva|iva incl|iva inc|incl\.? ?iva|含税/i;

/** Número de columnas de la hoja */
export const columnCount = (matrix: string[][]) => matrix.reduce((m, r) => Math.max(m, r.length), 0);

/**
 * Propuesta inicial: primero por los títulos de las columnas («Código», «Cantidad», «Precio»…);
 * si no hay títulos, se deduce comparando con lo que el lector automático ha sacado de cada fila.
 */
export function guessMapping(sheet: Sheet, defaults: { pricesWithIva?: boolean; ivaRate?: number } = {}): ExcelMapping {
  const rows = toRows(sheet.matrix);
  const base = { sheet: sheet.name, pricesWithIva: defaults.pricesWithIva ?? false, ivaRate: defaults.ivaRate ?? 21, ivaMode: "auto" as const };
  // Para buscar los títulos: chino traducido y columnas de cajas apartadas
  const headerRows = rows.slice(0, 40).map((r) => r.map((c) => ({ ...c, text: PACK_RE.test(c.text) ? "·" : translateHeader(c.text) })));
  const header = findHeader<LineField>(headerRows, LINE_HEADER_MATCHERS, { minFields: 2, required: ["qty", "price", "total", "ean", "description"] });
  if (header) {
    const columns: ExcelMapping["columns"] = {};
    for (const f of MAP_FIELDS) {
      const c = header.columns[f];
      if (c) columns[f] = c.x0;
    }
    // "Artículo" como única columna de texto es la descripción
    if (columns.ref != null && columns.description == null && /^art/.test(normalizeText(header.columns.ref!.text))) {
      columns.description = columns.ref;
      delete columns.ref;
    }
    if (columns.price == null && header.columns.net) columns.price = header.columns.net.x0;
    // Si no hay columna de código de barras con título, la que tenga más códigos válidos
    if (columns.ean == null) {
      const eanCol = mostBarcodes(sheet.matrix.slice(header.rowIndex + 1));
      if (eanCol != null && eanCol === columns.ref) {
        // La columna «Código» tiene códigos de barras: es el código de barras, no la referencia
        columns.ean = eanCol;
        delete columns.ref;
      } else if (eanCol != null && !Object.values(columns).includes(eanCol)) columns.ean = eanCol;
    }
    // toRows conserva una fila por cada fila de la hoja, así que el índice es el mismo
    return { ...base, headerRow: header.rowIndex, columns };
  }
  return { ...base, headerRow: -1, columns: inferFromParsed(sheet.matrix) };
}

function barcodeCounts(matrix: string[][]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const r of matrix.slice(0, 300)) r.forEach((v, i) => looksLikeBarcode(cleanBarcode(v)) && counts.set(i, (counts.get(i) ?? 0) + 1));
  return counts;
}

function mostBarcodes(matrix: string[][]): number | undefined {
  return [...barcodeCounts(matrix).entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Sin títulos: para cada dato, la columna cuyas celdas coinciden más veces con lo leído automáticamente */
function inferFromParsed(matrix: string[][]): ExcelMapping["columns"] {
  const lines = parseDocument(toRows(matrix)).lines;
  const columns: ExcelMapping["columns"] = {};
  const n = columnCount(matrix);
  const used = new Set<number>();
  const value = (l: ParsedLine, f: MapField): string => {
    const v = l[f];
    return v == null || v === "" ? "" : String(v);
  };
  const cellValue = (cell: string, f: MapField): string => {
    if (f === "ean") return cleanBarcode(cell);
    if (f === "description" || f === "ref") return cell.trim();
    const num = f === "discount" ? parseDiscount(cell) : parseNumber(cell);
    return num == null ? "" : String(num);
  };
  for (const f of ["ean", "qty", "price", "total", "discount", "description", "ref"] as MapField[]) {
    let best = -1;
    let bestHits = 0;
    for (let c = 0; c < n; c++) {
      if (used.has(c)) continue;
      let hits = 0;
      for (const l of lines) {
        const want = value(l, f);
        if (!want) continue;
        if (matrix.some((r) => cellValue(r[c] ?? "", f) === want && (f !== "description" || r[c].includes(want)))) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        best = c;
      }
    }
    if (best >= 0 && bestHits >= Math.max(1, Math.floor(lines.length / 2))) {
      columns[f] = best;
      used.add(best);
    }
  }
  return columns;
}

/** Filas de totales, base imponible, IVA… (no son productos) */
const TOTALS_RE = /(^|\s)(total|sub ?total|suma|base imponible|i\.?v\.?a\.?|recargo|descuento global|合计|总计|小计)(\s|:|$)/i;

/** Clave de una fila para recordar que se quitó: código|nombre */
export const lineKey = (l: { ean: string; ref?: string; description: string }) => `${l.ean || l.ref || ""}|${l.description}`;

/** Quita del principio del nombre restos como «[A1]», «(x)», «#», «12 - » (igual que el conversor) */
const NAME_PREFIX_RE = /^(\[[^\]]*\]|\([^)]*\)|#|-|[>*.:;,_+=~|\\/]|\d+\s*-)\s*/;
export function cleanName(name: string): string {
  let n = (stripCjk(name) || name).replace(/\s+/g, " ").trim();
  for (let prev = ""; prev !== n; ) {
    prev = n;
    n = n.replace(NAME_PREFIX_RE, "").trim();
  }
  return n || name.trim();
}

export interface MappedResult {
  lines: ParsedLine[];
  /** Filas de la hoja que se han usado como línea (para marcarlas en la vista previa) */
  usedRows: Set<number>;
  /** Filas saltadas por ser totales o no tener datos de producto */
  skipped: number;
  /** Filas quitadas porque la persona las quitó otra vez en este proveedor */
  excluded: number;
  /** Filas cuyo código de barras se ha tomado de otra columna */
  fromOtherColumn: number;
}

/** Aplica el mapeo: cada fila con datos de producto debajo de los títulos es una línea. */
export function applyMapping(matrix: string[][], m: ExcelMapping): MappedResult {
  const lines: ParsedLine[] = [];
  const usedRows = new Set<number>();
  let skipped = 0;
  let excluded = 0;
  let fromOtherColumn = 0;
  const excludedSet = new Set(m.excluded ?? []);
  const get = (r: string[], f: MapField) => (m.columns[f] == null ? "" : (r[m.columns[f]!] ?? "").trim());
  // Otras columnas con códigos de barras (p. ej. el de la caja): por si en una fila falta el de la unidad.
  // Las de cajas/paquetes van al final.
  const mapped = new Set(Object.values(m.columns));
  const headerCells = m.headerRow >= 0 ? (matrix[m.headerRow] ?? []) : [];
  const altEan = [...barcodeCounts(matrix.slice(m.headerRow + 1)).entries()]
    .filter(([c]) => !mapped.has(c))
    .sort((a, b) => Number(PACK_RE.test(headerCells[a[0]] ?? "")) - Number(PACK_RE.test(headerCells[b[0]] ?? "")) || b[1] - a[1])
    .map(([c]) => c);
  for (let i = m.headerRow + 1; i < matrix.length; i++) {
    const r = matrix[i];
    if (!r || r.every((c) => !c.trim())) continue;
    const rawEan = get(r, "ean");
    let ean = cleanBarcode(rawEan);
    let otherColumn = false;
    if (!looksLikeBarcode(ean)) {
      const alt = altEan.map((c) => cleanBarcode(r[c] ?? "")).find((v) => looksLikeBarcode(v));
      if (alt) {
        ean = alt;
        otherColumn = true;
      }
    }
    const ref = get(r, "ref");
    const rawDescription = get(r, "description");
    const description = rawDescription ? cleanName(rawDescription) : "";
    let qty = parseNumber(get(r, "qty"));
    let price = parseNumber(get(r, "price"));
    const discount = parseDiscount(get(r, "discount"));
    let total = parseNumber(get(r, "total"));
    const isTotals = !looksLikeBarcode(ean) && r.some((c) => TOTALS_RE.test(normalizeText(c)));
    const hasNumbers = qty != null || price != null || total != null;
    if (isTotals || !hasNumbers || (!ean && !ref && !description)) {
      skipped++;
      continue;
    }
    if (total == null && qty != null && price != null) total = round(qty * price * (1 - (discount ?? 0) / 100));
    if (price == null && qty && total != null) price = round(total / qty / (1 - (discount ?? 0) / 100), 4);
    if (qty == null && price && total != null) qty = round(total / (price * (1 - (discount ?? 0) / 100)), 3);
    if (excludedSet.size && excludedSet.has(lineKey({ ean, ref, description }))) {
      excluded++;
      continue;
    }
    if (otherColumn) fromOtherColumn++;
    const warnings: string[] = [];
    if (otherColumn) warnings.push("Código tomado de otra columna");
    if (!ean) warnings.push("Sin código de barras");
    else if (!looksLikeBarcode(ean)) warnings.push("Código de barras dudoso");
    if (qty == null) warnings.push("Falta la cantidad");
    if (price == null) warnings.push("Falta el precio");
    if (qty != null && price != null && total != null && Math.abs(qty * price * (1 - (discount ?? 0) / 100) - total) > Math.max(0.05, Math.abs(total) * 0.02))
      warnings.push("Cantidad × precio no coincide con el importe");
    lines.push({ ean, ref, description, qty, price, discount, total, warnings });
    usedRows.add(i);
  }
  return { lines, usedRows, skipped, excluded, fromOtherColumn };
}

// ---------------------------------------------------------------------------
// ¿Los precios llevan IVA? (mismas reglas que el conversor de proveedores)

export type IvaReason = "iva_sin" | "iva_con" | "iva_total" | "iva_def" | "dto_iva" | "header_con";

const numbersIn = (v: string): number[] => {
  const n = parseNumber(v);
  if (n != null) return [n];
  return (v.match(/\d[\d.,]*\d/g) ?? []).map((x) => parseNumber(x)).filter((x): x is number => x != null);
};

/**
 * Decide si hay que sumar el IVA mirando los importes del archivo:
 * - el total del archivo es la suma × (1 + IVA) → precios SIN IVA
 * - la suma es el total y además aparece la base (suma ÷ (1 + IVA)) → precios CON IVA
 * - la suma coincide con un «Total» y el archivo no habla de IVA → se dejan como están
 * - el «descuento» es ~17,3 % en todas las filas → en realidad es el IVA (precio con IVA)
 * - el título del precio dice «con IVA» / «含税» → precio con IVA
 * - si no, se suma el IVA por defecto.
 */
export function decideIva(matrix: string[][], m: ExcelMapping, lines: ParsedLine[]): { pricesWithIva: boolean; reason: IvaReason } {
  const rate = 1 + m.ivaRate / 100;
  const priceTitle = m.headerRow >= 0 && m.columns.price != null ? (matrix[m.headerRow]?.[m.columns.price] ?? "") : "";
  if (CON_IVA_RE.test(normalizeText(priceTitle)) || /含税/.test(priceTitle)) return { pricesWithIva: true, reason: "header_con" };
  if (lines.length && lines.filter((l) => l.discount != null && l.discount >= 17.1 && l.discount <= 17.5).length >= 0.95 * lines.length)
    return { pricesWithIva: true, reason: "dto_iva" };
  const sumList = lines.reduce((s, l) => s + (l.qty ?? 0) * (l.price ?? 0), 0);
  const sumNet = lines.every((l) => l.total != null) ? lines.reduce((s, l) => s + (l.total ?? 0), 0) : 0;
  const sums = [sumNet, sumList].filter((x) => x > 0);
  const nums: number[] = [];
  const texts: string[] = [];
  for (const r of matrix)
    for (const v of r) {
      if (!v) continue;
      texts.push(v);
      for (const n of numbersIn(v)) if (n > 50) nums.push(n);
    }
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.01 * b;
  for (const S of sums) if (nums.some((n) => near(n, S * rate))) return { pricesWithIva: false, reason: "iva_sin" };
  for (const S of sums) if (nums.some((n) => near(n, S)) && nums.some((n) => near(n, S / rate))) return { pricesWithIva: true, reason: "iva_con" };
  const talksIva = texts.some((t) => /\biva\b|neto|impuesto|base imponible|税/i.test(t));
  const totals: number[] = [];
  for (const r of matrix)
    r.forEach((v, c) => {
      if (!v || !/^\s*(total\b|总金额|合计|总计)/i.test(v)) return;
      let ns = numbersIn(v);
      if (!ns.length) for (let k = c + 1; k < r.length; k++) if (r[k]) { ns = numbersIn(r[k]); break; }
      totals.push(...ns);
    });
  if (!talksIva) for (const S of sums) if (totals.some((n) => Math.abs(n - S) <= 0.005 * S)) return { pricesWithIva: true, reason: "iva_total" };
  return { pricesWithIva: false, reason: "iva_def" };
}

/** IVA que se usa al final: lo elegido por la persona o, en «auto», lo que decide la app */
export function effectiveIva(matrix: string[][], m: ExcelMapping, lines: ParsedLine[]): { pricesWithIva: boolean; reason: IvaReason | "user_si" | "user_no" | "ia_con" | "ia_sin" } {
  if (m.ivaMode === "si") return { pricesWithIva: false, reason: "user_si" };
  if (m.ivaMode === "no") return { pricesWithIva: true, reason: "user_no" };
  const decided = decideIva(matrix, m, lines);
  // Sin totales con los que comparar, vale más lo que ha leído la IA en el documento
  if (decided.reason === "iva_def" && m.aiPricesWithIva != null) return { pricesWithIva: m.aiPricesWithIva, reason: m.aiPricesWithIva ? "ia_con" : "ia_sin" };
  return decided;
}

/**
 * «Huella» de un Excel: los títulos de sus columnas. Dos Excel del mismo proveedor suelen tener
 * los mismos títulos aunque cambien los productos; así se reconoce y se reutiliza el mapeo.
 */
export function headerFingerprint(matrix: string[][], headerRow: number): string {
  if (headerRow < 0) return "";
  const cells = (matrix[headerRow] ?? []).map((c) => normalizeText(c)).filter(Boolean);
  return cells.length >= 2 ? `h:${cells.join("|")}` : "";
}

/** Clave para recordar por nombre de proveedor */
export const supplierKey = (supplier: string) => {
  const n = normalizeText(supplier)
    .replace(/\b(s\.?l\.?u?|s\.?a\.?|s\.?c\.?|sociedad limitada)\b\.?/g, "")
    .replace(/[^a-z0-9一-鿿]+/g, " ")
    .trim();
  return n ? `p:${n}` : "";
};
