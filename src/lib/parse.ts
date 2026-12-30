/**
 * Lectura de albaranes/facturas SIN IA.
 *
 * Entrada: filas de celdas con posición horizontal (vienen de un PDF con texto o de un Excel).
 * Salida: líneas de producto con código de barras, descripción, cantidad, precio e importe.
 *
 * Estrategia:
 *  1. Buscar la fila de cabecera (Código / Descripción / Cantidad / Precio / Importe…).
 *     Si existe, cada celda de las filas siguientes se asigna a la columna de cabecera
 *     que tiene encima.
 *  2. Siempre se comprueba la coherencia cantidad × precio ≈ importe. Si las columnas no
 *     cuadran (o no hay cabecera) se deducen los números por esa relación.
 */
import { parseDiscount, parseNumber, round } from "./num";
import { cleanBarcode, isFillerCode, looksLikeBarcode } from "./ean";

export interface Cell {
  text: string;
  /** Borde izquierdo y derecho (en PDF: puntos; en Excel: índice de columna y +1) */
  x0: number;
  x1: number;
}

export type Row = Cell[];

export type LineField = "ean" | "ref" | "description" | "description2" | "qty" | "price" | "discount" | "total" | "net" | "iva" | "recargo";

export interface ParsedLine {
  ean: string;
  ref: string;
  description: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
  /** IVA de la línea en % (21, 10, 4…), si el albarán lo trae por línea */
  iva?: number | null;
  /** Recargo de equivalencia de la línea en % (5,2, 1,4, 0,5), si el albarán lo trae */
  recargo?: number | null;
  /** Avisos para que la persona revise la línea */
  warnings: string[];
}

export interface ParsedDocument {
  lines: ParsedLine[];
  supplier: string;
  number: string;
  date: string; // ISO yyyy-mm-dd o ""
  /** "header" si se encontró la cabecera de columnas, "heuristic" si se dedujo */
  mode: "header" | "heuristic";
  /** Importes del pie del documento (base, total…), para comprobar la suma de líneas */
  footerTotals: number[];
  /** Descuentos globales / líneas negativas sin código de barras (no se guardan como producto) */
  adjustments: number;
  /** Filas sin código de barras que se han descartado por no parecer productos */
  dropped: number;
}

// ---------------------------------------------------------------------------
// Cabeceras

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type Matcher = (h: string) => number; // 0 = no coincide; más alto = más seguro

function kw(words: string[], score = 2): Matcher {
  return (h) => {
    for (const w of words) {
      if (w.length <= 3 && /^[a-z.]+$/.test(w)) {
        // palabras cortas: deben ser una palabra completa ("ud", "dto", "ean")
        const re = new RegExp(`(^|[^a-z])${w.replace(/\./g, "\\.")}([^a-z]|$)`);
        if (re.test(h)) return score;
      } else if (h.includes(w)) return score;
    }
    return 0;
  };
}

export const LINE_HEADER_MATCHERS: Record<LineField, Matcher[]> = {
  ean: [kw(["cod. barras", "cod.barras", "cod.barra", "cod barra", "codigo de barras", "codigo barras", "cod barras", "c.barras", "c. barras", "ean", "gtin", "barcode", "条码", "条形码", "gencod"], 4)],
  ref: [kw(["referencia", "reference", "ref.", "ref", "codigo", "cod.", "cod", "货号", "编号", "款号", "item"], 2), kw(["articulo", "art."], 1)],
  description: [
    (h) => (/(^|[^a-z])(cod|codigo|ref|local)([^a-z]|$)/.test(h) ? 0 : kw(["descripcion", "discripcion", "concepto", "denominacion", "detalle", "品名", "名称", "商品", "description"], 3)(h) || kw(["producto"], 2.5)(h)),
    // «Nombre» (del artículo) solo si no hay «Descripción»: en algunos listados «NOMBRE» es el del cliente
    (h) => (h === "nombre" || h === "nombre articulo" || h === "nombre producto" ? 2 : 0),
    kw(["articulo"], 1),
  ],
  // «Cantidad»/«CNT» ganan a «Uds/E» (unidades por embalaje) cuando hay las dos
  qty: [kw(["cantidad", "cant.", "cant", "cnt", "qty", "quantity", "pcs", "数量", "件数"], 3), (h) => (/pqte|paq|pack|caja|bulto|embal/.test(h) ? 0 : kw(["ctdad", "ctd."], 3)(h)), (h) => (/paq|pack|embal/.test(h) ? 0 : kw(["uds", "uds.", "unid", "unidades", "ud", "ud."], 2.5)(h)), kw(["unid_oper", "umv"], 2)],
  // «precio sin dto.» es el precio de tarifa (antes del descuento): sí es el precio
  price: [(h) => (/[+]|(^|[^a-z])(dto|dt|iva|final|neto)([^a-z]|$)/.test(h.replace(/sin (dto\.?|descuento)/, "")) ? 0 : kw(["precio", "€/ud", "eur/ud", "p.unit", "p. unit", "p.unidad", "p. unidad", "pr.unit", "p/u", "unitario", "price", "单价", "价格"], 3)(h)), (h) => (h === "tarifa" ? 2 : 0), (h) => (h === "pu" || h === "p.u." || h === "p.u" ? 3 : 0)],
  discount: [(h) => (/[+]/.test(h) ? 0 : kw(["dtos", "dto", "dto.", "desc.", "descuento", "% desc", "desc.%", "desc %", "%dto", "折扣"], 3)(h))],
  // «Imp.IVA» es el impuesto o el precio con él, no el importe de la línea: solo si no hay otra columna
  total: [(h) => (/[+]/.test(h) ? 0 : /^imp(orte|\.)? ?iva$/.test(h) ? 1 : kw(["importe", "imp", "total", "neto", "subtotal", "amount", "金额", "合计"], 3)(h)), kw(["tot_linea", "tot linea", "total linea", "importe linea"], 5)],
  // Precio ya con descuento (y a veces impuestos): "Precio+DTO", "Precio IVA+DT", "Pre.F"…
  net: [kw(["precio+dto", "precio + dto", "precio dto", "precio iva+dt", "iva+dt", "pre.f", "precio final", "precio neto", "civa", "c.iva", "precio con iva", "precio c/iva", "precio iva incl"], 4), (h) => (h === "neto" ? 2 : 0)],
  // IVA y recargo de equivalencia de cada línea («IVA», «IVA R», «% IVA», «Rec.»)
  iva: [(h) => (/^(% ?)?iva( ?%)?$|^tipo( de)? iva$|^iva ?%?$/.test(h) ? 3 : 0)],
  recargo: [(h) => (/^iva ?r$|^r\.? ?e\.?$|recargo|^rec\.?$|^req\.?$|^% ?(rec|re)\.?$/.test(h) ? 3 : 0)],
  // Segunda columna de descripción (p.ej. «Local Descripción» en español junto a la china)
  description2: [(h) => (/(^|[^a-z])(cod|codigo|ref)([^a-z]|$)/.test(h) ? 0 : kw(["local descripcion", "descripcion local", "descripcion espanol", "descripcion es", "nombre local"], 4)(h))],
};

/** Puntúa una celda de cabecera contra cada campo. */
function scoreHeaderCell<F extends string>(text: string, matchers: Record<F, Matcher[]>): Partial<Record<F, number>> {
  const h = normalizeText(text);
  const out: Partial<Record<F, number>> = {};
  if (!h || h.length > 40) return out;
  for (const field of Object.keys(matchers) as F[]) {
    const s = Math.max(0, ...matchers[field].map((m) => m(h)));
    if (s > 0) out[field] = s;
  }
  return out;
}

export interface HeaderMatch<F extends string> {
  rowIndex: number;
  columns: Partial<Record<F, Cell>>;
}

/**
 * Busca la fila de cabecera. Requiere al menos `minFields` campos distintos reconocidos
 * y que estén entre los `required` (al menos uno).
 */
export function findHeader<F extends string>(
  rows: Row[],
  matchers: Record<F, Matcher[]>,
  opts: { minFields?: number; required?: F[]; maxRows?: number } = {},
): HeaderMatch<F> | null {
  const minFields = opts.minFields ?? 3;
  let best: { score: number; match: HeaderMatch<F> } | null = null;
  const limit = Math.min(rows.length, opts.maxRows ?? rows.length);
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    // candidatos (campo, celda, puntuación), asignación voraz por puntuación
    const cands: { field: F; cell: Cell; score: number }[] = [];
    for (const cell of row) {
      const scores = scoreHeaderCell(cell.text, matchers);
      for (const f of Object.keys(scores) as F[]) cands.push({ field: f, cell, score: scores[f]! });
    }
    cands.sort((a, b) => b.score - a.score);
    const columns: Partial<Record<F, Cell>> = {};
    const usedCells = new Set<Cell>();
    let score = 0;
    for (const c of cands) {
      if (columns[c.field] || usedCells.has(c.cell)) continue;
      columns[c.field] = c.cell;
      usedCells.add(c.cell);
      score += c.score;
    }
    const n = Object.keys(columns).length;
    if (n < minFields) continue;
    if (opts.required && !opts.required.some((f) => columns[f])) continue;
    if (!best || score > best.score) best = { score, match: { rowIndex: r, columns } };
  }
  return best?.match ?? null;
}

/** Palabras de un título partido en varios renglones («precio» / «sin» / «dto.») */
const TITLE_WORD_RE = /^(%|precios?|sin|con|de|dtos?\.?\d?|descuento|iva|importe|neto|bruto|total|unitario|unidad|uds?\.?|cant\.?|cantidad|base)$/;
const isTitleRow = (row: Row) => row.length > 0 && row.every((c) => normalizeText(c.text).split(" ").every((w) => TITLE_WORD_RE.test(w)));

/**
 * Cabecera con los títulos partidos en varios renglones: «precio sin dto.», «precio sin iva» y «precio con iva» son tres
 * columnas, pero en el renglón de «Producto / EAN / Cant…» solo se lee «sin», «sin», «con». Junta cada título con lo que
 * tiene encima y debajo. null si la cabecera ya tiene su precio o no hay renglones que juntar.
 */
function stackedHeader(rows: Row[], h: HeaderMatch<LineField>): Partial<Record<LineField | `x${number}`, Cell>> | null {
  if (h.columns.price) return null;
  let from = h.rowIndex;
  let to = h.rowIndex;
  while (from > 0 && h.rowIndex - from < 3 && isTitleRow(rows[from - 1])) from--;
  while (to < rows.length - 1 && to - h.rowIndex < 3 && isTitleRow(rows[to + 1])) to++;
  if (from === to) return null;
  const titles: Cell[] = [];
  for (const row of rows.slice(from, to + 1))
    for (const cell of row)
      for (const c of isTitleRow([cell]) ? splitTokens([cell]) : [cell]) {
        const over = titles.find((x) => overlap(x.x0, x.x1, c.x0, c.x1) > Math.min(x.x1 - x.x0, c.x1 - c.x0) / 2);
        if (over) Object.assign(over, { text: `${over.text} ${c.text}`, x0: Math.min(over.x0, c.x0), x1: Math.max(over.x1, c.x1) });
        else titles.push({ ...c });
      }
  const found = findHeader<LineField>([titles], LINE_HEADER_MATCHERS, { minFields: 4, required: ["price"] });
  if (!found?.columns.price || !found.columns.qty || !found.columns.total) return null;
  // El precio con IVA no hace falta: ya está el de lista, con su descuento
  const { net: _net, ...columns } = found.columns;
  void _net;
  if (!columns.ref && columns.description) {
    const ref = titles.find((c) => /^(producto|articulo)$/.test(normalizeText(c.text)));
    if (ref && ref !== columns.description) columns.ref = ref;
  }
  const known = new Set<Cell>(Object.values(columns));
  const out: Partial<Record<LineField | `x${number}`, Cell>> = { ...columns };
  titles.forEach((c, i) => {
    if (!known.has(c)) out[`x${i}`] = c;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Asignación de celdas a columnas

function overlap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Asigna cada celda a la columna de cabecera más cercana. */
export function assignCells<F extends string>(row: Row, columns: Partial<Record<F, Cell>>): Partial<Record<F, string>> {
  const entries = Object.entries(columns) as [F, Cell][];
  entries.sort((a, b) => a[1].x0 - b[1].x0);
  const out: Partial<Record<F, string[]>> = {};
  for (const cell of row) {
    let bestField: F | null = null;
    let bestScore = -Infinity;
    const cc = (cell.x0 + cell.x1) / 2;
    for (let i = 0; i < entries.length; i++) {
      const [field, h] = entries[i];
      // Zona de la columna: desde la mitad del hueco con la anterior hasta la mitad con la siguiente
      const prev = entries[i - 1]?.[1];
      const next = entries[i + 1]?.[1];
      const zone0 = prev ? (prev.x1 + h.x0) / 2 : -Infinity;
      const zone1 = next ? (h.x1 + next.x0) / 2 : Infinity;
      const ov = overlap(cell.x0, cell.x1, h.x0, h.x1);
      const inZone = cc >= zone0 && cc < zone1;
      const hc = (h.x0 + h.x1) / 2;
      const score = ov * 10 + (inZone ? 5 : 0) - Math.abs(cc - hc) / 100;
      if (score > bestScore) {
        bestScore = score;
        bestField = field;
      }
    }
    if (bestField) (out[bestField] ??= []).push(cell.text);
  }
  const joined: Partial<Record<F, string>> = {};
  for (const f of Object.keys(out) as F[]) joined[f] = out[f]!.join(" ").trim();
  return joined;
}

// ---------------------------------------------------------------------------
// Deducción por coherencia numérica

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.011);

export interface NumericGuess {
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
  consistent: boolean;
}

/**
 * Dada la lista de números de una fila (en orden de izquierda a derecha), busca
 * cantidad, precio, (descuento) e importe tales que cantidad × precio × (1 − dto) ≈ importe.
 */
export function guessNumbers(nums: number[]): NumericGuess {
  const n = nums.length;
  let best: (NumericGuess & { rank: number }) | null = null;
  const consider = (g: NumericGuess, rank: number) => {
    if (!best || rank > best.rank) best = { ...g, rank };
  };
  for (let k = n - 1; k >= 0; k--) {
    const total = nums[k];
    if (total === 0) continue;
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const a = nums[i];
        const b = nums[j];
        // ¿Cuál es la cantidad? La entera; si ambas o ninguna, la primera.
        const aInt = Number.isInteger(a);
        const bInt = Number.isInteger(b);
        const [qty, price] = !aInt && bInt ? [b, a] : [a, b];
        // Preferimos el importe más a la derecha y los factores más cercanos a él
        const rankBase = k * 100 + j * 10 + i;
        if (close(qty * price, total)) {
          consider({ qty, price, discount: null, total, consistent: true }, rankBase + 10000);
          continue;
        }
        for (let d = 0; d < n; d++) {
          if (d === i || d === j || d === k) continue;
          const dto = nums[d];
          if (!(dto > 0 && dto < 100)) continue;
          if (close(qty * price * (1 - dto / 100), total)) {
            // El descuento suele ir entre el precio y el importe
            consider({ qty, price, discount: dto, total, consistent: true }, rankBase + (d > j ? 5000 : 1000));
          }
        }
      }
    }
    if (best) break; // el importe más a la derecha que cuadra
  }
  if (best) {
    const { rank: _rank, ...g } = best as NumericGuess & { rank: number };
    void _rank;
    return g;
  }
  // Sin coherencia: suposición simple
  if (n >= 3) return { qty: nums[0], price: nums[n - 2], discount: null, total: nums[n - 1], consistent: false };
  if (n === 2) {
    const [a, b] = nums;
    if (Number.isInteger(a) && a > 0 && a < 10000) return { qty: a, price: b, discount: null, total: null, consistent: false };
    return { qty: null, price: a, discount: null, total: b, consistent: false };
  }
  if (n === 1) return { qty: null, price: nums[0], discount: null, total: null, consistent: false };
  return { qty: null, price: null, discount: null, total: null, consistent: false };
}

// ---------------------------------------------------------------------------
// Filas → líneas

const PAGE_RE = /^(page|p[aá]gina|p[aá]g\.?)\s*:?\s*\d+\s*(\/|de|of)\s*\d+\s*$/i;

const STOP_WORDS = /^(suma|total|sub ?total|base imponible|iva|i\.v\.a|recargo|portes|importe total|total albaran|total factura|forma de pago|vencimiento|observaciones|合计|总计)/;

/** Letra pequeña del pie de cada página: lleva números («tomo 28, folio 9») pero nunca es un producto */
const LEGAL_RE = /registro mercantil|proteccion de datos|^(estimad[oa]s? client|metodo de pago|fecha vencimiento)|\bley \d+\/\d{4}/;

function isFooterRow(text: string): boolean {
  const n = normalizeText(text);
  return STOP_WORDS.test(n) || (LEGAL_RE.test(n) && !text.split(/\s+/).some(looksLikeBarcode));
}

/**
 * Filas de datos bancarios o de la empresa (IBAN, cuenta para transferencia, SWIFT…):
 * tienen números largos que no son productos.
 */
export function isBankRow(text: string): boolean {
  // IBAN español: ES + 22 dígitos (con o sin espacios)
  if (/ES\d{22}(?!\d)/.test(text.toUpperCase().replace(/[\s-]/g, ""))) return true;
  // "Cuenta / Banco / IBAN / SWIFT…" junto a un número largo que no es un EAN-13
  const n = normalizeText(text);
  if (!/\b(iban|swift|bic|cuenta|cta|ccc|banco|entidad|transferencia|domiciliacion)\b/.test(n)) return false;
  // Los grupos de un IBAN/CCC son de 4 dígitos o menos; así no se une una referencia de 7 dígitos
  // con el EAN que la sigue (un artículo «BANCO TORNEADO» no es una fila del banco).
  // Una línea de producto («… PARA BIC…» con su código de barras) no es una fila del banco
  if (text.split(/\s+/).some((w) => w.length >= 8 && looksLikeBarcode(w))) return false;
  const runs = text.replace(/(?<!\d)(\d{1,4})[\s.-](?=\d)/g, "$1").match(/\d{10,}/g) ?? [];
  return runs.some((r) => r.length !== 13);
}

export function rowText(row: Row): string {
  return row.map((c) => c.text).join(" ").trim();
}

/** «AB12M8412345678905»: la referencia no cabe en su columna y pisa el código de barras. Se separan. */
function splitGluedCode(row: Row, ref?: Cell, ean?: Cell): Row {
  if (!ref || !ean) return row;
  return row.flatMap((c) => {
    const m = overlap(c.x0, c.x1, ref.x0, ref.x1) && overlap(c.x0, c.x1, ean.x0, ean.x1) ? /^(\S*[a-z]\S*?)(\d{13})$/i.exec(c.text) : null;
    if (!m || !looksLikeBarcode(m[2])) return c;
    return [
      { text: m[1], x0: c.x0, x1: ref.x1 },
      { text: m[2], x0: ean.x0, x1: c.x1 },
    ];
  });
}

/** Divide una celda en palabras manteniendo una posición aproximada para cada una. */
function splitTokens(row: Row): Cell[] {
  const out: Cell[] = [];
  for (const c of row) {
    const parts = c.text.split(/\s+/).filter(Boolean);
    if (parts.length <= 1) {
      if (parts.length) out.push({ ...c, text: parts[0] });
      continue;
    }
    const totalLen = parts.reduce((s, p) => s + p.length + 1, -1);
    let pos = 0;
    for (const p of parts) {
      const x0 = c.x0 + ((c.x1 - c.x0) * pos) / totalLen;
      pos += p.length;
      const x1 = c.x0 + ((c.x1 - c.x0) * pos) / totalLen;
      pos += 1;
      out.push({ text: p, x0, x1 });
    }
  }
  return out;
}

/** Código de barras partido en trozos por un espacio ("84357306305 00"): une números seguidos. */
function findSplitBarcode(tokens: Cell[]): { code: string; used: string[] } | null {
  for (let i = 0; i < tokens.length; i++) {
    if (!/^\d+$/.test(tokens[i].text)) continue;
    let code = "";
    const used: string[] = [];
    for (let j = i; j < tokens.length && /^\d+$/.test(tokens[j].text) && code.length < 14; j++) {
      code += tokens[j].text;
      used.push(tokens[j].text);
      if (used.length > 1 && code.length >= 8 && looksLikeBarcode(code)) return { code, used };
    }
  }
  return null;
}

export const AMOUNT_MISMATCH = "Cantidad × precio no coincide con el importe";

/** `listPrice`: la cabecera dice que el precio es el de antes del descuento; si no cuadra, falta contar otro descuento */
function finishLine(fields: Partial<Record<LineField, string>>, fallbackTokens: Cell[], listPrice = false): ParsedLine | null {
  const warnings: string[] = [];
  let ean = cleanBarcode(fields.ean ?? "");
  if (isFillerCode(ean)) ean = "";
  let ref = (fields.ref ?? "").trim();
  const rawDescription = (fields.description ?? "").trim();
  // Sin caracteres chinos; si el nombre es solo chino, se conserva para no dejarlo vacío
  let description = stripCjk(rawDescription) || rawDescription;
  // Hay una segunda descripción (la local, en español) junto a la china: manda esa, y de la
  // china solo se conservan las medidas/modelo («3.5x20MM 60G»), no restos sueltos («6», «3 4»).
  const local = (fields.description2 ?? "").trim();
  if (local) {
    const rest = stripCjk(rawDescription);
    description = /[a-z]\d|\d[a-z]/i.test(rest) && !local.toLowerCase().includes(rest.toLowerCase()) ? `${local} ${rest}` : local;
  }

  // Si el EAN está en otra columna (ref o descripción), lo encontramos igualmente
  if (!looksLikeBarcode(ean)) {
    const fromOther = fallbackTokens.find((t) => looksLikeBarcode(t.text));
    if (fromOther) {
      ean = cleanBarcode(fromOther.text);
      if (ref === fromOther.text) ref = "";
      description = description.replace(fromOther.text, "").trim();
    } else if (findSplitBarcode(fallbackTokens)) {
      const split = findSplitBarcode(fallbackTokens)!;
      ean = split.code;
      // lo que sobra de la celda del código (p.ej. una referencia pegada) pasa a ser la referencia
      const leftover = (fields.ean ?? "").split(/\s+/).filter((w) => w && !split.used.includes(w)).join(" ");
      if (leftover && !ref) ref = leftover;
      description = description.replace(split.used.join(" "), "").trim();
    } else if (ean && !/^\d{6,14}$/.test(ean)) {
      // no es un código numérico: probablemente es la referencia
      if (!ref) ref = ean;
      ean = "";
    }
  }

  // Un código de barras que cae en la columna del importe no es un importe
  const amount = (v?: string) => (v && v.length >= 12 && looksLikeBarcode(v) ? null : parseNumber(v));
  let qty = amount(fields.qty);
  let price = amount(fields.price);
  let discount = parseDiscount(fields.discount);
  let total = amount(fields.total);
  // Si el documento no trae columna de importe pero sí "Precio+DTO", el importe es cantidad × ese precio
  const net = parseNumber(fields.net);
  const totalFromNet = total == null && net != null && qty != null;
  if (totalFromNet) total = round(qty! * net!, 2);

  const consistent = (q: number | null, p: number | null, d: number | null, t: number | null) =>
    q != null && p != null && t != null && close(q * p * (1 - (d ?? 0) / 100), t);

  // «-15%» es un descuento del 15 %, si así cuadra
  if (discount != null && discount < 0 && consistent(qty, price, -discount, total)) discount = -discount;
  if (listPrice && qty && price && total != null && total >= 0 && total < qty * price && !consistent(qty, price, discount, total)) discount = round((1 - total / (qty * price)) * 100, 2);

  const netMatchesTotal = net != null && qty != null && total != null && close(qty * net, total);
  // «Precio» y «CIVA» (precio con IVA y descuentos) con el importe en base: cantidad × CIVA = importe × (1 + IVA)
  const [q0, t0, p0] = [qty, total, price];
  const netWithIva =
    !netMatchesTotal && net != null && q0 != null && t0 != null && p0 != null && p0 > 0 && net < p0 &&
    [21, 10, 4].some((r) => close(q0 * net, t0 * (1 + r / 100)));
  if (netWithIva) discount = round((1 - net! / price!) * 100, 2);
  if (!totalFromNet && !netMatchesTotal && !netWithIva && !consistent(qty, price, discount, total)) {
    // Recoger todos los números de la fila (salvo códigos) y deducir
    const nums = fallbackTokens
      .map((t) => t.text)
      .filter((t) => !looksLikeBarcode(t) && !(t === ref) && !/^\d{6,}$/.test(t))
      .map((t) => parseNumber(t.replace(/%$/, "")))
      .filter((v): v is number => v != null);
    const g = guessNumbers(nums);
    if (g.consistent) {
      qty = g.qty;
      price = g.price;
      discount = g.discount;
      total = g.total;
    } else {
      qty ??= g.qty;
      price ??= g.price;
      total ??= g.total;
      if (qty != null && price != null && total != null) warnings.push(AMOUNT_MISMATCH);
    }
  }

  // Si la cantidad no salió de su columna (quedó pegada al final de la descripción por falta de
  // hueco: "… 110cm 12"), se quita de la descripción.
  if (qty != null && parseNumber(fields.qty) == null && description.endsWith(` ${qty}`)) {
    description = description.slice(0, -String(qty).length).trim();
  }

  if (qty == null && price != null && total != null && price !== 0) {
    const q = total / price;
    if (Math.abs(q - Math.round(q)) < 0.01) qty = Math.round(q);
  }
  if (price == null && qty && total != null) price = round(total / qty / (1 - (discount ?? 0) / 100), 4);
  if (total == null && qty != null && price != null) total = round(qty * price * (1 - (discount ?? 0) / 100), 2);

  if (!description && !ean && !ref) return null;
  if (qty == null && price == null) return null;
  if (!ean) warnings.push("Sin código de barras");
  else if (!looksLikeBarcode(ean)) warnings.push("Este código parece mal escrito: míralo en la etiqueta");
  if (qty == null) warnings.push("Falta la cantidad");
  if (price == null) warnings.push("Falta el precio");

  const iva = parsePct(fields.iva);
  const recargo = parsePct(fields.recargo);
  return { ean, ref, description, qty, price, discount, total, ...(iva != null ? { iva } : {}), ...(recargo != null ? { recargo } : {}), warnings };
}

/** «21%», «5.2%», «10» → 21, 5.2, 10 (0 a 100); otra cosa → null. */
export function parsePct(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = typeof raw === "number" ? raw : parseNumber(String(raw).replace(/%/g, "").trim());
  return n != null && n >= 0 && n <= 100 ? n : null;
}

/** Quita los caracteres chinos (y su puntuación) de un texto y normaliza los espacios. */
export function stripCjk(s: string): string {
  return s.replace(/[\u2E80-\u2FDF\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Aviso de las filas sin código de barras que se conservan: la persona decide si las quita. */
export const DOUBTFUL = "Revisa si es un producto: si no lo es, quítala con ✕";

/** «…» marca el recorte visible de la descripción en el PDF: lo que sigue es texto oculto. */
function cutAtEllipsis(d: string): string {
  const i = d.indexOf("…");
  return i < 0 ? d : d.slice(0, i + 1);
}

export function parseRows(rows: Row[]): ParsedLine[] {
  return parseRowsDetailed(rows).lines;
}

/** Columnas fijadas desde fuera (plantilla aprendida de un proveedor): sustituyen a la cabecera detectada. */
export type ForcedColumns = Partial<Record<LineField | `x${number}`, Cell>>;

/**
 * Como `parseRows`, y además devuelve los ajustes (descuentos globales, líneas con importe
 * negativo y sin código de barras) que no se guardan como producto pero cuentan en el total.
 */
export function parseRowsDetailed(rows: Row[], forced?: ForcedColumns): { lines: ParsedLine[]; adjustments: number; dropped: number } {
  const res = parseRowsRaw(rows, forced);
  for (const l of res.lines) l.description = cutAtEllipsis(l.description);
  return res;
}

function parseRowsRaw(rows: Row[], forced?: ForcedColumns): { lines: ParsedLine[]; adjustments: number; dropped: number } {
  const detected = findHeader<LineField>(rows, LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] });
  // Con plantilla: las columnas son las aprendidas; la cabecera detectada (si la hay) solo marca dónde empiezan las líneas
  const header: HeaderMatch<LineField> | null = forced
    ? { rowIndex: detected?.rowIndex ?? -1, columns: Object.fromEntries(Object.entries(forced).filter(([k]) => !/^x\d+$/.test(k))) as Partial<Record<LineField, Cell>> }
    : detected;
  // "Artículo" como única columna de texto es la descripción; si además hay "Descripción", es la referencia/código
  const fixArticulo = (h: HeaderMatch<LineField>) => {
    if (h.columns.ref && !h.columns.description && /^art/.test(normalizeText(h.columns.ref.text))) {
      h.columns.description = h.columns.ref;
      delete h.columns.ref;
    }
  };
  if (header) fixArticulo(header);
  const lines: ParsedLine[] = [];
  const start = header ? header.rowIndex + 1 : 0;
  // Las columnas de la cabecera que no nos interesan (U/B, %IVA, Caja…) también reciben sus
  // celdas, para que no se mezclen con la columna reconocida más cercana.
  const withSinks = (h: HeaderMatch<LineField>): Partial<Record<LineField | `x${number}`, Cell>> => {
    const cols: Partial<Record<LineField | `x${number}`, Cell>> = { ...h.columns };
    const known = new Set(Object.values(h.columns));
    rows[h.rowIndex].forEach((c, i) => {
      if (!known.has(c)) cols[`x${i}`] = c;
    });
    return cols;
  };
  let columnsWithSinks: Partial<Record<LineField | `x${number}`, Cell>> = { ...(header?.columns ?? {}) };
  let stacked = false;
  const setHeader = (h: HeaderMatch<LineField>) => {
    const joined = stackedHeader(rows, h);
    stacked = !!joined;
    columnsWithSinks = joined ?? withSinks(h);
  };
  if (forced) {
    for (const [k, c] of Object.entries(forced)) if (/^x\d+$/.test(k)) columnsWithSinks[k as `x${number}`] = c;
  } else if (header) {
    setHeader(header);
  }
  let last: ParsedLine | null = null;
  /** Línea con la referencia pegada al código de barras: lo que no cabía sigue en el renglón de abajo */
  let glued: ParsedLine | null = null;
  let inFooter = false;

  for (let r = start; r < rows.length; r++) {
    const row = splitGluedCode(rows[r], columnsWithSinks.ref, columnsWithSinks.ean);
    const text = rowText(row);
    if (!text || (stacked && isTitleRow(row))) continue;
    if (isBankRow(text)) {
      last = null;
      continue;
    }
    // «Page: 1 / 2»: salto de página; no corta la descripción de la línea anterior
    if (PAGE_RE.test(text)) continue;
    if (lines.length > 0 && isFooterRow(text)) {
      // el pie de página no termina el documento si hay otra cabecera (página siguiente)
      last = null;
      inFooter = true;
      continue;
    }
    // Cabecera repetida en la siguiente página (o siguiente albarán dentro del mismo PDF)
    const again = header && r !== header.rowIndex ? findHeader([row], LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] }) : null;
    if (again) {
      // Cada página puede traer las columnas en otro sitio: se usan las de esta cabecera
      if (!forced) {
        const h: HeaderMatch<LineField> = { rowIndex: r, columns: again.columns };
        fixArticulo(h);
        setHeader(h);
      }
      last = null;
      inFooter = false;
      continue;
    }
    const tokens = splitTokens(row);
    // Pie del documento («Total / Dto. P.P. / …», «Cantidad total», «Vendedor», dirección…): hasta
    // que no vuelva una cabecera o una fila con código de barras, nada de lo que sigue es producto.
    if (inFooter) {
      if (tokens.some((t) => looksLikeBarcode(t.text))) inFooter = false;
      else continue;
    }
    const hasNumber = tokens.some((t) => parseNumber(t.text) != null);
    let fields: Partial<Record<LineField, string>>;
    if (header) {
      fields = assignCells<LineField | `x${number}`>(row, columnsWithSinks) as Partial<Record<LineField, string>>;
    } else {
      // Sin cabecera: el texto no numérico es la descripción
      const textTokens = tokens.filter((t) => parseNumber(t.text) == null && !looksLikeBarcode(t.text));
      fields = { description: textTokens.map((t) => t.text).join(" ") };
      // Una referencia alfanumérica al principio (p.ej. "AB-123")
      const first = tokens[0]?.text ?? "";
      if (/^[A-Z0-9][A-Z0-9./-]{2,}$/i.test(first) && /\d/.test(first) && !looksLikeBarcode(first)) {
        fields.ref = first;
        fields.description = textTokens.filter((t) => t.text !== first).map((t) => t.text).join(" ");
      }
    }

    // Con cabecera, una fila que solo trae texto en la columna de descripción (sin referencia,
    // código, cantidad, precio ni importe) es la continuación de la línea de arriba, aunque lleve
    // números («, 1 puerto PD, Sin Cable 25W…»). El texto tras «…» es el que el PDF recorta.
    if (header && last && !fields.ean && !fields.ref && !fields.qty && !fields.price && !fields.discount && !fields.total && !fields.net && fields.description) {
      const cut = fields.description.split("…")[0] + (fields.description.includes("…") ? "…" : "");
      last.description = `${last.description} ${stripCjk(cut)}`.replace(/\s+/g, " ").trim();
      continue;
    }

    if (last && last === glued && /^[a-z0-9-]{1,6}$/i.test(fields.ref ?? "") && !fields.ean && !fields.qty && !fields.price && !fields.total) {
      last.ref += fields.ref;
      last.description = `${last.description} ${stripCjk(fields.description ?? "")}`.trim();
      glued = null;
      continue;
    }

    // Con plantilla, solo es una línea si hay cantidad e importe/precio en sus zonas (nada de títulos ni cabeceras del documento)
    const looksLikeLine = !forced || (parseNumber(fields.qty ?? "") != null && (parseNumber(fields.price ?? "") != null || parseNumber(fields.total ?? "") != null));
    const line = hasNumber && looksLikeLine ? finishLine(fields, tokens, stacked) : null;
    if (line) {
      if (row.length > rows[r].length) glued = line;
      lines.push(line);
      last = line;
    } else if (last && !hasNumber && (fields.description || fields.ref) && text.length < 80 && /[a-záéíóúñ]{3,}/i.test(text) && !/albar[aá]n|factura|pedido|fecha|p[aá]gina|\d+\s+de\s+\d+/i.test(text)) {
      // Continuación de la descripción en la línea de abajo
      last.description = `${last.description} ${stripCjk(text)}`.trim();
    } else {
      last = null;
    }
  }
  // Si casi todas las líneas tienen código de barras válido, las que no lo tienen no son
  // productos (teléfonos, cuentas, descuentos globales, pies de página…).
  const withEan = lines.filter((l) => looksLikeBarcode(l.ean));
  const rest = lines.filter((l) => !looksLikeBarcode(l.ean));
  const named = rest.filter((l) => l.description);
  if (withEan.length >= 2 && withEan.length >= (withEan.length + named.length) * 0.6) {
    // Las filas sin código de barras pero con nombre e importe se conservan como línea marcada
    // (portes, recargos, artículos sin código…) y decide la persona si las quita. Los descuentos
    // globales (importe negativo) cuentan en el total como ajuste; las filas sin importe
    // (teléfonos, cuentas…) se descartan.
    const isCharge = (l: ParsedLine) =>
      l.total != null && l.total > 0 && l.qty != null && l.price != null &&
      Math.abs(l.qty * l.price * (1 - (l.discount ?? 0) / 100) - l.total) <= Math.max(0.05, l.total * 0.005);
    const charges = new Set(rest.filter((l) => isCharge(l) || (l.total != null && l.total > 0 && (l.qty ?? 0) > 0 && l.description !== "")));
    const adjustments = rest.filter((l) => l.total != null && l.total < 0).reduce((sum, l) => sum + (l.total ?? 0), 0);
    const dropped = named.filter((l) => !charges.has(l) && !(l.total != null && l.total < 0)).length;
    // conservando el orden del documento
    const kept = lines.filter((l) => looksLikeBarcode(l.ean) || charges.has(l)).map((l) => (looksLikeBarcode(l.ean) ? l : { ...l, ean: "", warnings: [...l.warnings.filter((w) => w !== DOUBTFUL), DOUBTFUL] }));
    return { lines: kept, adjustments: round(adjustments, 2), dropped };
  }
  return { lines, adjustments: 0, dropped: 0 };
}

// ---------------------------------------------------------------------------
// Datos del documento

// Sin \b al final: en Excel la fecha puede ir pegada al texto siguiente («30/11/2026Documento»)
const DATE_RE = /(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/;

export function findDate(text: string): string {
  const m = DATE_RE.exec(text);
  if (!m) return "";
  let [, d, mo, y] = m;
  if (y.length === 2) y = `20${y}`;
  const dd = Number(d);
  const mm = Number(mo);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return "";
  return `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «28 de diciembre de 2026» → 2026-12-28 */
export function findWrittenDate(text: string): string {
  const m = new RegExp(`(?<!\\d)(\\d{1,2}) (?:de )?(${MONTH_NAMES.join("|")}|setiembre),? (?:del? )?(\\d{4})(?!\\d)`).exec(normalizeText(text));
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 31) return "";
  const month = m[2] === "setiembre" ? 9 : MONTH_NAMES.indexOf(m[2]) + 1;
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

export function findDocNumber(text: string): string {
  const re = /(albar[aá]n|factura(?:\s+proforma)?|proforma|n[ºo°]\s*(de)?\s*(albar[aá]n|factura|documento|doc\.?)|documento|pedido)\s*(n[ºo°.]*|num\.?|número|numero)?\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{2,})/gi;
  for (const m of text.matchAll(re)) if (/\d/.test(m[5])) return m[5];
  return "";
}

const CUSTOMER_LABEL_RE = /^(direccion de facturacion|direccion de entrega|lugar de entrega|cliente|cliente id\s*:?\s*\w+|nombre( de(l)?)? cliente|datos (del )?cliente|direccion envio factura|facturar a|enviar a|destinatario)\s*:?$/;
// «S.L.», «SL» y también «S,L» (hay facturas que escriben la coma en vez del punto)
const COMPANY_RE = /\b(S[.,]?\s?L[.,]?\s?U?|S\.?\s?A\.?\s?U?|S[.,]?\s?L[.,]?\s?L|S\.?\s?C\.?|C\.?\s?B\.?)\.?(?=\s|,|$)/i;
const DOC_TITLE_RE = /^(factura|albaran|albarán|pedido|presupuesto|duplicado|original|hoja)\b/i;

/** Proveedor: primera celda con forma de empresa (S.L., S.A.…); si no hay, la primera que no sea el título. */
export function findSupplier(rows: Row[]): string {
  // Excel de una plataforma china con el bloque del cliente arriba («客户编号», «客户姓名», «公司» = la empresa del
  // cliente): la empresa que sale ahí es el cliente, nunca el proveedor. Solo vale un «供应商 / 供货商 / 卖方» explícito.
  const flat = rows.slice(0, 25).flat();
  if (flat.some((c) => /^客户/.test(c.text.trim()))) {
    const i = flat.findIndex((c) => /^(供应商|供货商|卖方)/.test(c.text.trim()));
    const value = i >= 0 ? flat.slice(i + 1).find((c) => c.text.trim()) : undefined;
    return value ? value.text.trim().slice(0, 60) : "";
  }
  // «Proveedor | UNIMASA» (título en una celda y el nombre en la de al lado)
  for (const row of rows.slice(0, 25)) {
    const i = row.findIndex((c) => /^(proveedor|supplier|vendedor|emisor)\s*:?$/i.test(c.text.trim()));
    const name = i >= 0 ? row[i + 1]?.text.trim() : "";
    if (!name || !/[a-zA-Z]{3,}/.test(name) || name.length > 80) continue;
    // «Vendedor | JUAN PÉREZ» es la persona que vende: el proveedor es la empresa que hay encima, en la misma columna
    if (/^vendedor/i.test(row[i].text.trim()) && !COMPANY_RE.test(name)) {
      const above = rows.slice(0, rows.indexOf(row)).flat().filter((c) => c.x0 === row[i].x0 && COMPANY_RE.test(c.text) && c.text.length <= 80);
      if (above.length) return above[above.length - 1].text.trim();
      continue;
    }
    return name;
  }
  // Bloque del cliente («DIRECCIÓN DE FACTURACIÓN», «LUGAR DE ENTREGA», «Cliente»…): lo que va debajo
  // del título, en la misma columna, es la tienda que compra, no el proveedor.
  const customer = new Set<Cell>();
  let onlyCustomer = false;
  rows.slice(0, 25).forEach((row, r) => {
    for (const label of row.filter((c) => CUSTOMER_LABEL_RE.test(normalizeText(c.text))))
    {
      for (const next of rows.slice(r + 1, r + 6)) for (const c of next) {
        if (Math.abs(c.x0 - label.x0) < 0.5) customer.add(c);
        // En un PDF el nombre puede no empezar justo donde el título
        else if (COMPANY_RE.test(c.text) && overlap(c.x0, c.x1, label.x0, label.x1) > 0) {
          customer.add(c);
          onlyCustomer = true;
        }
      }
      // «Nombre de Cliente: | NING JIE ZHOU S.L» (el nombre a la derecha)
      const right = row.filter((c) => c.x0 >= label.x1).sort((a, b) => a.x0 - b.x0)[0];
      if (right) customer.add(right);
    }
  });
  // El nombre sin título, con «Nº Cliente» debajo en la misma columna: también es el bloque del cliente
  rows.slice(0, 25).forEach((row, r) => {
    for (const c of row) {
      if (customer.has(c) || !COMPANY_RE.test(c.text) || c.text.length > 80) continue;
      const below = rows.slice(r + 1, r + 5).flat().filter((x) => Math.abs(x.x0 - c.x0) < 0.5);
      if (!below.some((x) => /^(n[ºo°.]*|numero|num\.?|cod(igo|\.)?) ?(de(l)? )?cliente\s*:?$/.test(normalizeText(x.text)))) continue;
      customer.add(c);
      onlyCustomer = true;
    }
  });
  const customerNames = [...customer].map((c) => normalizeText(c.text)).filter((t) => COMPANY_RE.test(t) && t.length >= 6);
  // "Proveedor: ACME S.L." → "ACME S.L." (la etiqueta no forma parte del nombre)
  const cells = rows
    .slice(0, 25)
    .flat()
    .filter((c) => !customer.has(c))
    .map((c) => c.text.trim().replace(/^(proveedor|supplier|vendedor|emisor)\s*:\s*/i, ""))
    .filter((t) => /[a-zA-Z]{3,}/.test(t) && !/^(p[aá]gina|page|pag|operario|operador)\b/i.test(t))
    // …ni una línea que repite el nombre del cliente («N°2600… - NING JIE ZHOU SL GUADIX»)
    .filter((t) => !customerNames.some((n) => t !== n && normalizeText(t).includes(n)));
  // Albarán que solo trae el bloque del cliente ("Cliente ID: …"): el proveedor no consta
  if (!cells.some((t) => COMPANY_RE.test(t) && t.length <= 80 && !/^[\d\s]+$/.test(t)) && cells.some((t) => /^cliente\b/i.test(t))) return "";
  // Solo sale el nombre del cliente (el del proveedor va en el logo, que es una imagen): no consta y se pregunta
  if (onlyCustomer && !cells.some((t) => COMPANY_RE.test(t) && t.length <= 80)) return "";
  const company = cells.find((t) => COMPANY_RE.test(t) && t.length <= 80 && !/^[\d\s]+$/.test(t));
  // Presupuesto/albarán que solo trae el bloque del cliente («Código del Cliente : …»)
  if (!company && cells.some((t) => /^c[oó]digo del cliente/i.test(t))) return "";
  if (company) {
    const m = COMPANY_RE.exec(company);
    return company.slice(0, m ? m.index + m[0].length : 60).trim().replace(/[,;]$/, "");
  }
  // Sin nombre en la cabecera (va en el logo): «…reservada a la empresa TENDANCE hasta el pago…» del pie
  const all = rows.flat().map((c) => c.text);
  for (const t of all) {
    const m = /reservad[ao] a (?:la empresa|favor de) ([A-ZÑ0-9][A-ZÑ0-9&.' -]{1,40}?)(?= hasta| en | y |,|\.|$)/.exec(t);
    if (m) return m[1].trim();
  }
  // Sin empresa a la vista: vale el primer texto que haya ANTES de la tabla. Los títulos de las columnas
  // («Código de barras», «Descripción»…) no son un proveedor: si no hay nada más, no consta y se pregunta.
  const header = findHeader<LineField>(rows, LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] });
  const above = header ? new Set(rows.slice(0, header.rowIndex).flat().map((c) => c.text.trim())) : null;
  return (cells.find((t) => !DOC_TITLE_RE.test(t) && (!above || above.has(t))) ?? "").slice(0, 60);
}

/** NIF/CIF español (B19511807, 12345678Z): no es un número de factura */
const NIF_RE = /^([A-HJ-NP-SUVW]\d{7}[0-9A-J]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/i;

/** Número del documento: el que está bajo la cabecera "Factura / Fecha / Cliente" o "Nº de documento". */
export function findNumberUnderHeader(rows: Row[]): string {
  const label = /^(factura|albaran|pedido|presupuesto|numero|num\.?|n[ºo°.]? ?(de )?(factura|albaran|pedido|documento|doc\.?))$/;
  for (let r = 0; r < rows.length - 1; r++) {
    const heads = rows[r].filter((c) => label.test(normalizeText(c.text)));
    if (heads.length === 0 || !rows[r].some((c) => /^fecha/.test(normalizeText(c.text)))) continue;
    // «N.Factura | 2260004803 | Fecha | …»: el número va justo a la derecha de su título
    for (const h of heads) {
      const next = rows[r].filter((c) => c.x0 >= h.x1).sort((a, b) => a.x0 - b.x0)[0];
      if (next && /^(?=.*\d)[A-Z0-9][\w/.-]{3,}$/i.test(next.text) && !DATE_RE.test(next.text) && !NIF_RE.test(next.text)) return next.text;
    }
    for (const h of heads) {
      const hc = (h.x0 + h.x1) / 2;
      for (let j = r + 1; j <= r + 4 && j < rows.length; j++) {
        let best: Cell | null = null;
        let bd = Infinity;
        for (const c of rows[j]) {
          if (!/^(?=.*\d)[A-Z0-9][\w/.-]{3,}$/i.test(c.text) || DATE_RE.test(c.text) || NIF_RE.test(c.text)) continue;
          const d = Math.abs((c.x0 + c.x1) / 2 - hc);
          if (d < bd) {
            bd = d;
            best = c;
          }
        }
        if (best && bd <= Math.max(h.x1 - h.x0, best.x1 - best.x0) * 1.5 + 1) return best.text;
      }
    }
  }
  return "";
}

/** Importe del pie: 1-2 decimales, o 3 con coma («1436,662»: hay facturas que llevan la base con tres decimales) */
const FOOTER_AMOUNT_RE = /\d[.,]\d{1,2}$|\d,\d{3}$/;

/** Importes del pie del documento (base, total…) para comprobar que la suma de líneas cuadra. */
export function findFooterTotals(rows: Row[], fromRow: number): number[] {
  const out = new Set<number>();
  for (let r = fromRow; r < rows.length; r++) {
    const text = rowText(rows[r]);
    if (isBankRow(text)) continue;
    for (const c of rows[r]) {
      if (/%/.test(c.text)) continue;
      for (const tok of c.text.split(/\s+/)) {
        const n = FOOTER_AMOUNT_RE.test(tok) ? parseNumber(tok.replace(/[()]/g, "")) : null;
        if (n != null && n > 0) out.add(round(n, 2));
      }
    }
  }
  return [...out];
}

const FOOTER_NOISE = /cantidad total|numero de lineas|vendedor|direccion de entrega|pedido|forma de pago|banco/;

/**
 * PDF con varios albaranes seguidos (cada uno con su cabecera y su «Total»): importe final de
 * cada uno. Con un solo bloque no hace falta (devuelve []).
 */
export function findFooterBlockTotals(rows: Row[]): number[] {
  const finals: number[] = [];
  let seenLine = false;
  let block: number[] | null = null;
  const close = () => {
    if (block && block.length) finals.push(Math.max(...block));
    block = null;
  };
  for (const row of rows) {
    const text = rowText(row);
    const hasBarcode = splitTokens(row).some((t) => looksLikeBarcode(t.text));
    if (hasBarcode || findHeader([row], LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] })) {
      close();
      if (hasBarcode) seenLine = true;
      continue;
    }
    const norm = normalizeText(text);
    if (seenLine && /^total\b/.test(norm)) {
      close();
      block = [];
      continue;
    }
    if (!block || FOOTER_NOISE.test(norm) || isBankRow(text)) continue;
    for (const c of row) {
      if (/%/.test(c.text)) continue;
      for (const tok of c.text.split(/\s+/)) {
        const n = FOOTER_AMOUNT_RE.test(tok) ? parseNumber(tok) : null;
        if (n != null && n > 0) block.push(round(n, 2));
      }
    }
  }
  close();
  return finals.length > 1 ? finals : [];
}

export function parseDocument(rows: Row[], forced?: ForcedColumns): ParsedDocument {
  const { lines, adjustments, dropped } = parseRowsDetailed(rows, forced);
  const header = findHeader<LineField>(rows, LINE_HEADER_MATCHERS, { minFields: 3, required: ["qty", "price", "total"] });
  const allText = rows.map(rowText).join("\n");
  // El pie del documento empieza después de la fila de la última línea de producto
  let lastLineRow = header?.rowIndex ?? 0;
  const lastEan = lines.length ? lines[lines.length - 1].ean : "";
  if (lastEan) {
    for (let r = rows.length - 1; r >= 0; r--) {
      if (rowText(rows[r]).replace(/\s/g, "").includes(lastEan)) {
        lastLineRow = r;
        break;
      }
    }
  }
  // «Invoice No.: 26FV…» es la factura; el albarán («Nº albarán …») sale más abajo
  const invoice = /invoice\s*(?:no|n[ºo°]|number)\.?\s*:\s*([A-Z0-9][\w/.-]{2,})/i.exec(allText)?.[1];
  const labelled = invoice ?? /(?:n[úu]mero|n[ºo°])\s*de\s*(?:factura|albar[aá]n|pedido|documento)\s*:\s*([A-Z0-9][\w/.-]{2,})/i.exec(allText)?.[1];
  // Varios albaranes en el mismo PDF: se leen juntos; el número es el del pedido que comparten
  // (si lo hay) y el total esperado es la suma de los totales de cada albarán.
  const blockTotals = findFooterBlockTotals(rows);
  const order = blockTotals.length ? /pedido\s*:\s*([A-Z0-9]{5,})/i.exec(allText)?.[1] : undefined;
  const footerTotals = findFooterTotals(rows, lastLineRow + 1);
  if (blockTotals.length) footerTotals.push(round(blockTotals.reduce((a, b) => a + b, 0), 2));
  // Excel de plataformas chinas: el total («总额 1813.07€») y la fecha («导出日期 2026-12-19») están en la cabecera
  const cells = rows.flat();
  const after = (label: RegExp) => {
    const i = cells.findIndex((c) => label.test(c.text.trim()));
    return i >= 0 ? cells.slice(i + 1).find((c) => c.text.trim())?.text.trim() : undefined;
  };
  const headTotal = parseNumber(after(/^总额$/));
  if (headTotal != null && headTotal > 0 && !footerTotals.includes(round(headTotal, 2))) footerTotals.push(round(headTotal, 2));
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(after(/^(导出日期|日期)$/) ?? "");
  return {
    lines,
    supplier: findSupplier(rows),
    number: labelled ?? order ?? (findNumberUnderHeader(rows) || findDocNumber(allText)),
    // La fecha escrita con letras solo se busca encima de la tabla: en el pie suele ser la de una ley
    date: iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : findDate(allText) || findWrittenDate(rows.slice(0, header?.rowIndex ?? 15).map(rowText).join("\n")),
    mode: header ? "header" : "heuristic",
    footerTotals,
    adjustments,
    dropped,
  };
}
