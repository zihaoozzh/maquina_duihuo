/**
 * Plantillas de PDF con texto: la IA solo ENSEÑA, el lector propio es el que lee.
 *
 * - La primera vez que llega un PDF que el lector propio no lee bien (no saca líneas o la suma no cuadra
 *   con el total), se pregunta a la IA. De lo que la IA ha leído se aprende DÓNDE está cada dato en la
 *   página (en qué zona horizontal va el código, la cantidad, el precio, el importe…): la «plantilla».
 * - La plantilla se guarda con el proveedor (en la tienda y en el catálogo común) y la próxima vez el
 *   lector propio la usa sin llamar a la IA.
 * - Se da por buena una lectura si saca líneas y los totales cuadran (o no hay totales que comparar).
 *   Si la plantilla falla con un documento nuevo del mismo proveedor, se vuelve a aprender con la IA.
 *
 * Solo se guarda geometría (zonas de columnas) y los títulos de la cabecera: nunca precios ni artículos.
 * Fotos y PDF escaneados no usan plantillas: sus posiciones dependen de cada foto, así que la IA sigue siendo su lectura.
 */
import { AMOUNT_MISMATCH, findHeader, findSupplier, LINE_HEADER_MATCHERS, normalizeText, parseDocument, type Cell, type ForcedColumns, type LineField, type ParsedDocument, type Row } from "./parse";
import type { AiDocLine } from "./ai";
import { findSavedDocLayout } from "./mappings";
import { cleanBarcode } from "./ean";
import { parseDiscount, parseNumber } from "./num";
import { supplierKey, type ExcelMapping, type PdfLayout } from "./excelMapping";
import { findSharedFormats, type SharedFormat } from "./sharedFormats";
import { checkTotals } from "./totals";

const FIELDS = ["ean", "ref", "description", "qty", "price", "discount", "total"] as const;
type LF = (typeof FIELDS)[number];

/**
 * ¿Se ha leído bien? Saca líneas y los totales cuadran (si no hay totales en el documento, vale). La suma de los importes
 * puede cuadrar con cantidades mal leídas: entonces en esa línea cantidad × precio no da su importe.
 */
export function readsWell(doc: ParsedDocument): boolean {
  if (doc.lines.length === 0 || doc.lines.some((l) => l.warnings.includes(AMOUNT_MISMATCH))) return false;
  return checkTotals(doc.lines, doc.footerTotals, doc.adjustments)?.kind !== "mismatch";
}

/** Huella de los títulos de la cabecera de un PDF: «h:codigo|descripcion|cantidad|…» ('' si no se reconoce) */
export function pdfHeadFingerprint(rows: Row[]): string {
  const h = findHeader<LineField>(rows, LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] });
  if (!h) return "";
  const cells = rows[h.rowIndex].map((c) => normalizeText(c.text)).filter(Boolean);
  return cells.length >= 3 ? `h:${cells.join("|")}` : "";
}

export function layoutColumns(layout: PdfLayout): ForcedColumns {
  const out: ForcedColumns = {};
  for (const f of FIELDS) {
    const z = layout.cols[f];
    if (z) out[f] = { text: f, x0: z[0], x1: z[1] };
  }
  (layout.sinks ?? []).forEach((z, i) => {
    out[`x${i}`] = { text: "", x0: z[0], x1: z[1] };
  });
  return out;
}

/** Lee un PDF con texto usando una plantilla */
export const readWithLayout = (rows: Row[], layout: PdfLayout): ParsedDocument => parseDocument(rows, layoutColumns(layout));

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r1 = (n: number) => Math.round(n * 10) / 10;
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.006, Math.abs(b) * 0.001);
const squash = (s: string) => normalizeText(s).replace(/[^a-z0-9]+/g, "");

/**
 * Aprende la plantilla comparando lo que ha leído la IA con las filas del PDF: para cada línea de la IA
 * busca su fila (por cantidad, precio e importe) y apunta en qué zona está cada celda.
 * null si no se puede aprender con garantías (se comprueba leyendo el propio PDF con la plantilla).
 */
export function learnLayout(rows: Row[], lines: AiDocLine[], footerTotals: number[] = []): PdfLayout | null {
  const wanted = lines.filter((l) => l && (l.description || l.ean || l.ref));
  if (wanted.length < 2) return null;
  const zones: Partial<Record<LF, Cell[]>> = {};
  const otherCells: Cell[] = [];
  let matched = 0;
  let from = 0;
  for (const l of wanted) {
    const numbers = (c: Cell) => parseNumber(c.text);
    let found = -1;
    let assigned: Partial<Record<LF, Cell>> = {};
    for (let r = from; r < rows.length && found < 0; r++) {
      const row = rows[r];
      const used = new Set<Cell>();
      const pick = (want: number | null | undefined, pct = false): Cell | undefined => {
        if (want == null) return undefined;
        const c = row.find((x) => !used.has(x) && (pct ? parseDiscount(x.text) : numbers(x)) != null && near((pct ? parseDiscount(x.text) : numbers(x)) as number, want));
        if (c) used.add(c);
        return c;
      };
      const total = pick(l.total);
      const price = pick(l.price);
      const qty = pick(l.qty);
      if (!qty || !(price || total)) continue;
      const a: Partial<Record<LF, Cell>> = { qty };
      if (price) a.price = price;
      if (total) a.total = total;
      if (l.discount) {
        const d = pick(l.discount, true);
        if (d) a.discount = d;
      }
      const ean = cleanBarcode(l.ean);
      if (ean) {
        const c = row.find((x) => !used.has(x) && x.text.replace(/\D/g, "").includes(ean));
        if (c) {
          a.ean = c;
          used.add(c);
        }
      }
      if (l.ref) {
        const c = row.find((x) => !used.has(x) && squash(x.text) === squash(l.ref!));
        if (c) {
          a.ref = c;
          used.add(c);
        }
      }
      const d = squash(l.description ?? "");
      if (d.length >= 3) {
        const c = row.find((x) => !used.has(x) && numbers(x) == null && squash(x.text).length >= 3 && (d.includes(squash(x.text)) || squash(x.text).includes(d.slice(0, 12))));
        if (c) {
          a.description = c;
          used.add(c);
        }
      }
      found = r;
      assigned = a;
      for (const c of row) if (!used.has(c)) otherCells.push(c);
    }
    if (found < 0) continue;
    from = found + 1;
    matched++;
    for (const f of Object.keys(assigned) as LF[]) (zones[f] ??= []).push(assigned[f]!);
  }
  if (matched < Math.max(2, Math.ceil(wanted.length * 0.5)) || !zones.qty || !(zones.price || zones.total)) return null;

  const cols: PdfLayout["cols"] = {};
  for (const f of FIELDS) {
    const cs = zones[f];
    // un campo solo cuenta si aparece en la mayoría de las líneas encontradas
    if (cs && cs.length >= Math.max(2, Math.ceil(matched * 0.6))) cols[f] = [r1(median(cs.map((c) => c.x0))), r1(median(cs.map((c) => c.x1)))];
  }
  // Columnas que no interesan: zonas donde caen celdas en la mayoría de las líneas
  const buckets = new Map<number, Cell[]>();
  for (const c of otherCells) {
    if (parseNumber(c.text) == null) continue;
    const k = Math.round(((c.x0 + c.x1) / 2) / 6);
    buckets.set(k, [...(buckets.get(k) ?? []), c]);
  }
  const sinks: [number, number][] = [];
  for (const cs of buckets.values()) if (cs.length >= Math.ceil(matched * 0.6)) sinks.push([r1(median(cs.map((c) => c.x0))), r1(median(cs.map((c) => c.x1)))]);
  const layout: PdfLayout = { cols, ...(sinks.length ? { sinks: sinks.slice(0, 6) } : {}), head: pdfHeadFingerprint(rows), sup: findSupplier(rows) };

  // Prueba de fuego: la plantilla, aplicada al propio PDF, tiene que dar casi las mismas líneas que la IA y cuadrar con los totales
  const doc = readWithLayout(rows, layout);
  const diff = Math.abs(doc.lines.length - wanted.length);
  if (!readsWell({ ...doc, footerTotals: doc.footerTotals.length ? doc.footerTotals : footerTotals }) || diff > Math.max(1, wanted.length * 0.1)) return null;
  return layout;
}

export interface FoundLayout {
  layout: PdfLayout;
  source: "recordado" | "comun";
  shared?: SharedFormat;
}

/** Busca una plantilla para este PDF: por los títulos de la cabecera o por el proveedor; primero la de la tienda, luego el catálogo común. */
export async function findDocLayout(rows: Row[], chosenName = ""): Promise<FoundLayout | null> {
  const head = pdfHeadFingerprint(rows);
  const names = [chosenName, findSupplier(rows)].filter(Boolean);
  const saved = await findSavedDocLayout(head, names);
  if (saved?.mapping.layout) return { layout: saved.mapping.layout, source: "recordado" };
  const shared = await findSharedFormats("doc", head, names.map(supplierKey).find(Boolean) ?? "");
  const f = shared.find((x) => x.mapping.layout);
  return f ? { layout: f.mapping.layout!, source: "comun", shared: f } : null;
}

export type PdfPlan =
  | { kind: "local"; doc: ParsedDocument; via: "plantilla" | "lector"; found?: FoundLayout }
  | { kind: "ai"; base: ParsedDocument };

/**
 * Qué hacer con un PDF con texto: 1) plantilla guardada del proveedor, 2) lector de siempre, 3) IA (solo
 * si las dos primeras no leen bien: la IA enseña una plantilla nueva). Nunca llama a la IA si el lector lee bien.
 */
export async function planPdf(rows: Row[], chosenName = ""): Promise<PdfPlan> {
  const found = await findDocLayout(rows, chosenName);
  if (found) {
    const doc = readWithLayout(rows, found.layout);
    if (readsWell(doc)) return { kind: "local", doc, via: "plantilla", found };
  }
  const base = parseDocument(rows);
  if (readsWell(base)) return { kind: "local", doc: base, via: "lector" };
  return { kind: "ai", base };
}

/** Añade la plantilla aprendida al formato de un documento leído por la IA (se guarda al importar) */
export function withLearnedLayout(mapping: ExcelMapping, rows: Row[], lines: AiDocLine[], footerTotals: number[]): ExcelMapping {
  const layout = learnLayout(rows, lines, footerTotals);
  return layout ? { ...mapping, layout } : mapping;
}

export type { PdfLayout };
