/**
 * Preparar un albarán para la pantalla de «Importar»:
 *
 * 1. Proveedor ya conocido (alguien de la tienda ya lo importó): se usa lo recordado, sin IA.
 * 2. Proveedor nuevo: la IA propone las columnas; también se prueba la detección de siempre y
 *    se queda la que cuadra con los totales del documento.
 * 3. Sin IA (sin internet, desactivada o con error): la detección de siempre.
 */
import { askAiExcel, sheetFromAiDocument, type AiDocument } from "./ai";
import { applyMapping, guessMapping, headerFingerprint, metaFromColumns, supplierKey, toRows, type ExcelMapping, type Sheet } from "./excelMapping";
import { findSavedDocChoice, findSavedMapping } from "./mappings";
import { applySupplierMapping, type Supplier } from "./suppliers";
import { findSharedFormats, type SharedFormat } from "./sharedFormats";
import type { PriceRule } from "./priceRule";
import { parseDocument } from "./parse";
import { checkTotals } from "./totals";
import { localDate } from "./localDate";

/** De dónde salen las columnas que se muestran: de la tienda, del catálogo común, de la IA o detectadas */
export type MapSource = "recordado" | "comun" | "ia" | "auto";

export interface ImportMeta {
  supplier: string;
  number: string;
  date: string;
}

export interface ExcelRead {
  sheets: Sheet[];
  mapping: ExcelMapping;
  /** Lo detectado sin IA (para «Volver a la detección automática») */
  auto: ExcelMapping;
  source: MapSource;
  meta: ImportMeta;
  footerTotals: number[];
  /** Viene de un PDF o una foto leídos con IA (no hay columnas que recordar, solo el IVA y filas quitadas) */
  fromDocument?: boolean;
  /** Leído de una imagen (foto o PDF escaneado): siempre se revisa */
  fromImage?: boolean;
  /** Líneas con cantidades o precios imposibles */
  absurd?: number;
  /** Formato tomado del catálogo común (para confirmarlo o corregirlo al importar) */
  shared?: SharedFormat;
  /** Cómo guarda la tienda el precio de compra (lo pone la pantalla de subir) */
  rule?: PriceRule;
}

const today = () => localDate();

/** Cuánto se fía uno de unas columnas: 3 = cuadra con el total, 2 = no hay total, 1 = no cuadra, 0 = no sale nada */
export function scoreMapping(matrix: string[][], mapping: ExcelMapping, footerTotals: number[]): number {
  const { lines } = applyMapping(matrix, { ...mapping, excluded: [] });
  if (lines.length === 0) return 0;
  const check = checkTotals(lines, footerTotals);
  if (!check) return 2;
  return check.kind === "mismatch" ? 1 : 3;
}

/**
 * La fila de los títulos recordada puede no ser la de este archivo (una línea más o menos de dirección arriba): se usa
 * la detectada aquí si con ella salen más productos. Si no, se comía los primeros o no encontraba ninguno.
 */
function fitHeader(sheets: Sheet[], mapping: ExcelMapping, guess: ExcelMapping): ExcelMapping {
  if (guess.headerRow < 0 || mapping.headerRow === guess.headerRow || mapping.sheet !== guess.sheet) return mapping;
  const matrix = (sheets.find((x) => x.name === mapping.sheet) ?? sheets[0]).matrix;
  const here = { ...mapping, headerRow: guess.headerRow };
  const count = (m: ExcelMapping) => applyMapping(matrix, { ...m, excluded: [] }).lines.length;
  return count(here) > count(mapping) ? here : mapping;
}

/**
 * `supplier`: el proveedor que eligió la persona antes de abrir el archivo (sección Proveedores).
 * Si tiene columnas guardadas se usan directamente: ni se busca por los títulos ni se pregunta a la IA.
 */
export async function prepareExcel(
  sheets: Sheet[],
  options: { useAi: boolean; ask?: typeof askAiExcel; supplier?: Supplier; findShared?: typeof findSharedFormats },
): Promise<ExcelRead> {
  if (sheets.length === 0) throw new Error("No se ha encontrado ninguna línea de producto.");
  // La hoja con más líneas de producto
  const { s: sheet, doc } = sheets.map((s) => ({ s, doc: parseDocument(toRows(s.matrix)) })).sort((a, b) => b.doc.lines.length - a.doc.lines.length)[0];
  const guess = guessMapping(sheet);
  const fromCols = metaFromColumns(sheet.matrix, guess.headerRow, doc.supplier);
  const meta: ImportMeta = { supplier: fromCols.supplier, number: doc.number || fromCols.number, date: fromCols.date || doc.date || today() };
  const base = { sheets, auto: guess, footerTotals: doc.footerTotals };

  const names = sheets.map((x) => x.name);
  // Un proveedor creado a mano en «Mis proveedores» sin columnas ni IVA fijado no cuenta como «recordado»,
  // así sigue buscando el formato en el catálogo común (por huella de las cabeceras) y, si no, en la IA.
  const ex = options.supplier?.excel;
  const chosen = ex && (Object.keys(ex.mapping.columns ?? {}).length > 0 || (ex.mapping.ivaMode ?? "auto") !== "auto") ? ex : undefined;
  if (options.supplier && chosen) {
    const mapping = fitHeader(sheets, applySupplierMapping(chosen.mapping, guess, names), guess);
    return { ...base, mapping, source: "recordado", meta: { ...meta, supplier: options.supplier.name } };
  }
  // Proveedor elegido pero sin Excel guardado todavía: se detecta como siempre y se guarda con su nombre
  const withName = options.supplier ? { ...meta, supplier: options.supplier.name } : meta;

  const saved = options.supplier ? undefined : await findSavedMapping(sheet.matrix, guess.headerRow, meta.supplier);
  if (saved) {
    const mapping = fitHeader(sheets, applySupplierMapping(saved.mapping, guess, names), guess);
    return { ...base, mapping, source: "recordado", meta: meta.supplier ? meta : { ...meta, supplier: saved.supplier } };
  }

  // Catálogo común: otra tienda ya importó este formato. Se usa el más confirmado que cuadre.
  const shared = await (options.findShared ?? findSharedFormats)("excel", headerFingerprint(sheet.matrix, guess.headerRow), supplierKey(withName.supplier || meta.supplier));
  for (const f of shared) {
    const mapping = fitHeader(sheets, applySupplierMapping(f.mapping, guess, names), guess);
    const target = sheets.find((x) => x.name === mapping.sheet) ?? sheet;
    if (scoreMapping(target.matrix, mapping, doc.footerTotals) >= 2)
      return { ...base, mapping, source: "comun", shared: { ...f, mapping }, meta: withName.supplier ? withName : { ...withName, supplier: f.name } };
  }

  if (options.useAi) {
    const ai = await (options.ask ?? askAiExcel)(sheet);
    if (ai && scoreMapping(sheet.matrix, ai.mapping, doc.footerTotals) >= scoreMapping(sheet.matrix, guess, doc.footerTotals)) {
      return {
        ...base,
        mapping: ai.mapping,
        source: "ia",
        meta: {
          supplier: withName.supplier || ai.meta.supplier,
          number: meta.number || ai.meta.number,
          date: doc.date || (/^\d{4}-\d{2}-\d{2}$/.test(ai.meta.date) ? ai.meta.date : today()),
        },
      };
    }
  }
  return { ...base, mapping: guess, source: "auto", meta: withName };
}

/** PDF o foto leídos con IA → la misma pantalla que un Excel. Se aplica lo recordado del proveedor (IVA, filas quitadas). */
export async function prepareAiDocument(doc: AiDocument, supplierName = "", findShared: typeof findSharedFormats = findSharedFormats): Promise<ExcelRead> {
  const { sheet, mapping, footerTotals, absurd } = sheetFromAiDocument(doc);
  const meta: ImportMeta = {
    supplier: supplierName || doc.supplier || "",
    number: doc.number ?? "",
    date: /^\d{4}-\d{2}-\d{2}$/.test(doc.date ?? "") ? doc.date : today(),
  };
  const saved = await findSavedDocChoice(meta.supplier);
  if (saved) {
    const remembered: ExcelMapping = { ...mapping, ivaMode: saved.mapping.ivaMode ?? "auto", ivaRate: saved.mapping.ivaRate ?? mapping.ivaRate, excluded: saved.mapping.excluded ?? [] };
    return { sheets: [sheet], mapping: remembered, auto: mapping, source: "recordado", meta, footerTotals, fromDocument: true, absurd };
  }
  // Catálogo común: la regla de IVA que usan otras tiendas con este proveedor
  const [f] = await findShared("doc", "", supplierKey(meta.supplier));
  if (f) {
    const common: ExcelMapping = { ...mapping, ivaMode: f.mapping.ivaMode ?? "auto", ivaRate: f.mapping.ivaRate ?? mapping.ivaRate };
    return { sheets: [sheet], mapping: common, auto: mapping, source: "comun", shared: { ...f, mapping: common }, meta, footerTotals, fromDocument: true, absurd };
  }
  return { sheets: [sheet], mapping, auto: mapping, source: "ia", meta, footerTotals, fromDocument: true, absurd };
}
