/**
 * Lectura de albaranes con IA (OpenAI).
 *
 * El móvil no habla directamente con la IA: llama a la función «leer-albaran» de Supabase, que
 * guarda la clave en secreto, comprueba la sesión y limita las llamadas del día.
 *
 * - Excel de un proveedor NUEVO: se mandan solo los títulos y unas filas; la IA dice qué columna
 *   es cada dato. Después se recuerda para todos los móviles y ya no se vuelve a preguntar.
 * - PDF escaneados y fotos: se manda el documento y la IA devuelve las líneas. Es el extra de pago
 *   «IA para fotos»: la cuenta tiene que tenerlo activado (lo deciden los admins) y tiene un número
 *   de lecturas al mes. Lo comprueba el servidor; aquí solo se enseña el estado.
 *
 * Si no hay internet, la IA está desactivada en Ajustes o falla, se usa el método de siempre.
 */
import { getClient, isReady } from "./cloud";
import { columnCount, type ExcelMapping, type MapField, type Sheet } from "./excelMapping";
import { parseNumber } from "./num";

/** Filas que se mandan de un Excel (títulos + unas pocas líneas + algo del pie) */
const HEAD_ROWS = 40;
const TAIL_ROWS = 8;
/** Lo más grande que se manda (PDF o foto ya reducida) */
export const MAX_AI_BYTES = 9 * 1024 * 1024;

/**
 * Se puede intentar la IA ahora mismo (con sesión de la tienda y con internet). No hay interruptor en
 * la tienda: lo que incluye cada cuenta (IA para fotos y lecturas al mes) lo decide el administrador
 * y lo comprueba el servidor.
 */
export const aiAvailable = () => isReady() && (typeof navigator === "undefined" || navigator.onLine !== false);

/** Llamada a la función de Supabase. Se puede cambiar en las pruebas automáticas. */
export type AiCaller = (body: Record<string, unknown>) => Promise<unknown>;

/** Error de la IA con un código que la app entiende (extra no activado, lecturas del mes gastadas) */
export class AiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

let caller: AiCaller = async (body) => {
  const sb = getClient();
  if (!sb) throw new Error("sin base de datos");
  const { data, error } = await sb.functions.invoke("leer-albaran", { body });
  if (error) {
    // Respuesta de error de la función: puede traer un código (p. ej. «ia_fotos_no_activada»)
    const ctx = (error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const r = (await ctx.json().catch(() => null)) as { error?: string; code?: string } | null;
      if (r?.code) throw new AiError(r.error ?? r.code, r.code);
    }
    throw error;
  }
  const r = data as { result?: unknown; error?: string };
  if (r?.error) throw new Error(r.error);
  return r?.result;
};

export function setAiCaller(c: AiCaller) {
  caller = c;
}

// ---------------------------------------------------------------------------
// Excel

/** Lo que se manda de un Excel: las primeras filas y las últimas (donde suelen estar los totales) */
export function excelSample(matrix: string[][]): string[][] {
  const cut = (r: string[]) => r.map((c) => (c ?? "").slice(0, 80));
  if (matrix.length <= HEAD_ROWS + TAIL_ROWS) return matrix.map(cut);
  // Las filas del final se marcan para que la IA no confunda la posición
  return [...matrix.slice(0, HEAD_ROWS).map(cut), ["…"], ...matrix.slice(-TAIL_ROWS).map(cut)];
}

export interface AiExcelAnswer {
  header_row: number;
  columns: Partial<Record<MapField, number | null>>;
  prices_include_iva: boolean | null;
  iva_rate: number | null;
  supplier: string;
  number: string;
  date: string;
}

const IVA_RATES = [21, 10, 4];

/**
 * Convierte la respuesta de la IA en un mapeo de columnas, comprobando que tiene sentido
 * (columnas que existen y sin repetir). Si no sirve, null.
 */
export function mappingFromAi(sheet: Sheet, a: AiExcelAnswer, defaults: { ivaRate?: number } = {}): ExcelMapping | null {
  const cols = columnCount(sheet.matrix);
  // Las filas del final van detrás de «…»: si la IA dice una fila de ahí, no vale como título
  if (!Number.isInteger(a?.header_row) || a.header_row < -1 || a.header_row >= Math.min(sheet.matrix.length, HEAD_ROWS)) return null;
  const columns: ExcelMapping["columns"] = {};
  const used = new Set<number>();
  for (const [field, c] of Object.entries(a.columns ?? {}) as [MapField, number | null][]) {
    if (c == null) continue;
    if (!Number.isInteger(c) || c < 0 || c >= cols || used.has(c)) return null;
    used.add(c);
    columns[field] = c;
  }
  if (columns.qty == null || (columns.price == null && columns.total == null) || columns.description == null) return null;
  const rate = a.iva_rate != null && IVA_RATES.includes(a.iva_rate) ? a.iva_rate : (defaults.ivaRate ?? 21);
  return {
    sheet: sheet.name,
    headerRow: a.header_row,
    columns,
    pricesWithIva: a.prices_include_iva === true,
    ivaRate: rate,
    ivaMode: "auto",
    ...(a.prices_include_iva != null ? { aiPricesWithIva: a.prices_include_iva } : {}),
    excluded: [],
  };
}

/** Pregunta a la IA por las columnas de un Excel. Si algo falla, null (se usa la detección de siempre). */
export async function askAiExcel(sheet: Sheet): Promise<{ mapping: ExcelMapping; meta: Pick<AiExcelAnswer, "supplier" | "number" | "date"> } | null> {
  try {
    const answer = (await caller({ kind: "excel", rows: excelSample(sheet.matrix) })) as AiExcelAnswer;
    const mapping = mappingFromAi(sheet, answer);
    return mapping ? { mapping, meta: { supplier: answer.supplier ?? "", number: answer.number ?? "", date: answer.date ?? "" } } : null;
  } catch (e) {
    console.warn("IA (Excel):", e);
    return null;
  }
}

// ---------------------------------------------------------------------------
// PDF y fotos

export interface AiDocLine {
  ean: string;
  ref: string;
  description: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
}

export interface AiDocument {
  supplier: string;
  number: string;
  date: string;
  prices_include_iva: boolean | null;
  iva_rate: number | null;
  total_without_iva: number | null;
  total_with_iva: number | null;
  lines: AiDocLine[];
}

/** Columnas de la tabla que se monta con lo que lee la IA */
export const AI_TABLE_HEADER = ["Código de barras", "Referencia", "Descripción", "Cantidad", "Precio", "Dto %", "Importe"];
const AI_COLUMNS: ExcelMapping["columns"] = { ean: 0, ref: 1, description: 2, qty: 3, price: 4, discount: 5, total: 6 };

const num = (n: number | null | undefined) => {
  const v = typeof n === "number" ? n : parseNumber(n);
  return v == null || !Number.isFinite(v) ? "" : String(v).replace(".", ",");
};

/** Cantidades o precios que no pueden ser reales (para no importar basura sin avisar) */
export function absurdLine(l: AiDocLine): boolean {
  const bad = (v: number | null, max: number) => v != null && (!Number.isFinite(v) || v < 0 || v > max);
  return bad(l.qty, 100000) || bad(l.price, 100000) || bad(l.total, 1000000) || bad(l.discount, 100);
}

/**
 * Convierte lo que lee la IA en una «hoja» con columnas fijas, para usar la misma pantalla que
 * los Excel (resumen, IVA, comprobar totales, quitar filas).
 */
export function sheetFromAiDocument(doc: AiDocument, name = "IA"): { sheet: Sheet; mapping: ExcelMapping; footerTotals: number[]; absurd: number } {
  const lines = (doc.lines ?? []).filter((l) => l && (l.description || l.ean || l.ref));
  const matrix = [AI_TABLE_HEADER, ...lines.map((l) => [l.ean ?? "", l.ref ?? "", l.description ?? "", num(l.qty), num(l.price), num(l.discount), num(l.total)])];
  const footerTotals = [doc.total_without_iva, doc.total_with_iva].filter((v): v is number => typeof v === "number" && v > 0);
  return {
    sheet: { name, matrix },
    mapping: {
      sheet: name,
      headerRow: 0,
      columns: { ...AI_COLUMNS },
      pricesWithIva: doc.prices_include_iva === true,
      ivaRate: doc.iva_rate != null && IVA_RATES.includes(doc.iva_rate) ? doc.iva_rate : 21,
      ivaMode: "auto",
      ...(doc.prices_include_iva != null ? { aiPricesWithIva: doc.prices_include_iva } : {}),
      excluded: [],
    },
    footerTotals,
    absurd: lines.filter(absurdLine).length,
  };
}

const toBase64 = async (blob: Blob): Promise<string> => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Fotos: se reducen (lado mayor 2000 px, JPEG) para que pesen poco y cuesten menos */
async function shrinkImage(file: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("foto"))), "image/jpeg", 0.85));
}

/** Fotos como máximo por albarán (páginas) */
export const MAX_PHOTO_PAGES = 6;

/** Por qué no se ha podido leer con IA: el extra no está activado o ya se han usado las lecturas del mes */
export type AiBlock = "no_activada" | "limite_mes";
export type AiDocResult = { doc: AiDocument } | { blocked: AiBlock } | null;

function blockOf(e: unknown): AiBlock | null {
  if (!(e instanceof AiError)) return null;
  return e.code === "ia_fotos_no_activada" ? "no_activada" : e.code === "ia_fotos_limite_mes" ? "limite_mes" : null;
}

/**
 * Pide a la IA las líneas de un PDF o de una o varias fotos del MISMO albarán (páginas).
 * null si algo falla (se usa el OCR de siempre); `blocked` si la cuenta no tiene el extra o lecturas.
 */
export async function askAiDocumentPages(files: File[], kind: "pdf" | "photo", opts: { noText?: boolean } = {}): Promise<AiDocResult> {
  try {
    const pages: { media_type: string; data: string }[] = [];
    let size = 0;
    // PDF sin texto: se manda cada página como imagen nítida (si no, la IA recibe el PDF sin texto a baja calidad)
    let asImages = false;
    if (kind === "pdf" && opts.noText && files[0]) {
      try {
        const { renderPdfJpegs } = await import("./pdf");
        const r = await renderPdfJpegs((await files[0].arrayBuffer()).slice(0), MAX_PHOTO_PAGES);
        if (r.complete && r.pages.length > 0) {
          asImages = true;
          for (const blob of r.pages) {
            size += blob.size;
            pages.push({ media_type: "image/jpeg", data: await toBase64(blob) });
          }
        }
      } catch (e) {
        console.warn("PDF a imágenes:", e); // se manda el PDF tal cual
      }
    }
    if (!asImages) {
      for (const file of files.slice(0, kind === "pdf" ? 1 : MAX_PHOTO_PAGES)) {
        const blob = kind === "photo" ? await shrinkImage(file) : file;
        size += blob.size;
        pages.push({ media_type: kind === "pdf" ? "application/pdf" : blob.type || "image/jpeg", data: await toBase64(blob) });
      }
    }
    if (size > MAX_AI_BYTES) return null;
    // `sin_texto`: PDF sin capa de texto → la función usa el modelo/razonamiento configurado para estos casos
    const extra = kind === "pdf" && opts.noText ? { sin_texto: true } : {};
    const body = pages.length === 1 ? { kind: "documento", ...pages[0], ...extra } : { kind: "documento", pages, ...extra };
    const doc = (await caller(body)) as AiDocument;
    return doc && Array.isArray(doc.lines) && doc.lines.length > 0 ? { doc } : null;
  } catch (e) {
    const blocked = blockOf(e);
    if (blocked) return { blocked };
    console.warn("IA (documento):", e);
    return null;
  }
}

/** Una sola foto o un PDF (compatibilidad). */
export async function askAiDocument(file: File, kind: "pdf" | "photo"): Promise<AiDocument | null> {
  const r = await askAiDocumentPages([file], kind);
  return r && "doc" in r ? r.doc : null;
}

export interface PhotoAiStatus {
  enabled: boolean;
  limit: number;
  used: number;
}

/**
 * ¿Tiene esta cuenta el extra «IA para fotos»? null si no se sabe (sin conexión o la base de datos
 * todavía no tiene el extra: entonces se intenta y decide el servidor).
 */
export async function photoAiStatus(): Promise<PhotoAiStatus | null> {
  const sb = getClient();
  if (!sb || !isReady()) return null;
  try {
    const { data, error } = await sb.rpc("ia_fotos_estado");
    if (error || !data) return null;
    const r = data as { activado?: boolean; limite?: number; usadas?: number };
    return { enabled: !!r.activado, limit: Number(r.limite) || 0, used: Number(r.usadas) || 0 };
  } catch {
    return null;
  }
}

/** Lecturas que quedan este mes (0 si no está activado) */
export const photoReadsLeft = (s: PhotoAiStatus) => (s.enabled ? Math.max(0, s.limit - s.used) : 0);
