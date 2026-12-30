/**
 * Importar un Excel eligiendo qué columna es cada dato («mapeo de columnas»).
 *
 * En vez de corregir línea por línea, se decide UNA vez qué columna es el código, la cantidad,
 * el precio… y si los precios llevan IVA. La app propone lo que detecta sola, la persona lo
 * cambia si hace falta, y lo elegido se recuerda para la próxima vez del mismo proveedor.
 */
import { cleanBarcode, isFillerCode, looksLikeBarcode } from "./ean";
import { RECARGO, parseDiscount, parseNumber, round } from "./num";
import { discountIsIva, docTotalWithTax } from "./pricing";
import { parsePct, findDate, findHeader, LINE_HEADER_MATCHERS, normalizeText, parseDocument, stripCjk, type Cell, type LineField, type ParsedLine, type Row } from "./parse";

export type MapField = "ean" | "ref" | "description" | "qty" | "price" | "discount" | "total";
export const MAP_FIELDS: MapField[] = ["ean", "description", "qty", "price", "total", "discount", "ref"];

/** Plantilla de un PDF con texto aprendida de la IA (ver pdfTemplate.ts): zonas horizontales de cada columna */
export interface PdfLayout {
  cols: Partial<Record<"ean" | "ref" | "description" | "qty" | "price" | "discount" | "total", [number, number]>>;
  /** Columnas sin interés (%IVA, cajas…) */
  sinks?: [number, number][];
  /** Huella de los títulos de la cabecera del PDF */
  head?: string;
  /** Nombre del proveedor tal como lo lee el lector en la cabecera (para reconocerlo la próxima vez) */
  sup?: string;
}

export interface ExcelMapping {
  /** Hoja del Excel */
  sheet: string;
  /** Fila de los títulos (0 = primera); -1 si no hay títulos */
  headerRow: number;
  /** Columna de cada dato (0 = A, 1 = B…) */
  columns: Partial<Record<MapField, number>>;
  /**
   * Más columnas de descuento además de `columns.discount` («Dto 1», «Dto 2», «Dto 3»): se aplican
   * en cascada (20 % y luego 5 % = 24 %).
   */
  extraDiscounts?: number[];
  /**
   * Precio de una unidad ya con el descuento («Base con Dto», «NETO»), el que cuadra con el importe: el producto se guarda
   * con el precio de lista (`columns.price`) y el descuento de cada línea se calcula con esta columna.
   */
  netPrice?: number;
  /**
   * Columna con el mismo precio pero con IVA («Importe Impuestos», «M_PRECIO_IVA»). El producto se guarda con el precio de
   * lista tal como está en el papel; esta columna solo demuestra que ese precio va sin IVA, y así no hay que preguntarlo.
   */
  taxedPrice?: number;
  /**
   * Solo si la tienda guarda los precios con IVA (priceRule.ts): columna con el precio de una unidad ya con IVA. Se calcula
   * al abrir cada archivo y no se recuerda. `listed`: es un listado sin totales y el importe se calcula con ese precio.
   */
  taxedUnit?: { column: number; listed: boolean };
  /** Columnas de IVA y de recargo de equivalencia de cada línea (si el Excel las trae) */
  taxColumns?: { iva?: number; recargo?: number };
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
  /** Solo PDF con texto: dónde está cada dato en la página, para leerlo sin IA la próxima vez */
  layout?: PdfLayout;
  /** Proveedor de Bohao enlazado (EmpresaID) y su nombre, para inyectar los albaranes con el proveedor correcto */
  bohaoId?: number;
  bohaoName?: string;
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
  [/商品编[号码]|货号|短码|编[号码]/g, " referencia "],
  [/西文名|西语名|西班牙文名|外文名/g, " descripcion "],
  [/中文品名|中文名/g, " chino "],
  [/品名/g, " descripcion "],
  [/数目|数量/g, " cantidad "],
  // «件数» suelen ser cajas: solo es la cantidad si no hay otra columna
  [/件数/g, " unidades "],
  // El precio de venta al público no es el de compra (va antes de «单价» y «价格»)
  [/(建议)?(零售|销售)(单价|价格|价)|售价/g, " precio venta "],
  // «折后价» = precio ya con el descuento; «原价» = precio de lista (el que va a Bohao, con el descuento aparte)
  [/折后价/g, " precio final "],
  [/原价|单价|批发价|进货价|供货价|进价|价格/g, " precio "],
  [/折扣/g, " dto "],
  [/合价|小计|总价|总额|金额/g, " importe "],
];

export function translateHeader(text: string): string {
  // «Precio_Sin_Iva», «CODIGO_BARRAS»: los programas de facturación ponen guiones bajos en vez de espacios
  let s = text.replace(/_/g, " ");
  for (const [re, w] of CN_HEADERS) s = s.replace(re, w);
  return s.replace(/\s+/g, " ").trim();
}

/** Columnas de cajas/paquetes: nunca son la cantidad ni el precio de una unidad */
const PACK_RE = /paq|pack|caja|cajint|master|inner|duns|dun14|pqte|paquete|envas|bulto|箱|每箱|包/i;
/** Título de precio que ya lleva IVA */
const CON_IVA_RE = /con iva|c\/ ?iva|iva incl|iva inc|incl\.? ?iva|含税/i;

/** Precio de venta al público (PVP): solo se toma como precio de compra si no hay ningún otro */
const RETAIL_RE = /venta|p\.?v\.?p|recomendad|publico/;
/** «Base con Dto», «Precio con descuento»: es un precio, no un % de descuento */
const WITH_DISCOUNT_RE = /con (dto|descuento)/;
/** «Precio total»: el importe de la línea, no lo que cuesta una unidad */
const LINE_PRICE_RE = /^precio total/;
const EXCEL_HEADER_MATCHERS: typeof LINE_HEADER_MATCHERS = {
  ...LINE_HEADER_MATCHERS,
  description: [...LINE_HEADER_MATCHERS.description, (h) => (h === "titulo" ? 2 : 0)],
  qty: [...LINE_HEADER_MATCHERS.qty, (h) => (/^(c(tda?|dad)|unds)\.?$/.test(h) ? 3 : 0)],
  price: [
    ...LINE_HEADER_MATCHERS.price.map((m) => (h: string) => (LINE_PRICE_RE.test(h) ? 0 : RETAIL_RE.test(h) ? Math.min(1, m(h)) : m(h))),
    // Por debajo de «Precio» y de «precio sin dto.», que son el precio de lista
    (h) => (/^precio (unitario |unidad )?sin iva$/.test(h) ? 2.5 : 0),
    // «Base» también puede ser la base imponible de la línea: solo se queda si cuadra con el importe
    (h) => (h === "base" ? 1 : 0),
  ],
  discount: [...LINE_HEADER_MATCHERS.discount.map((m) => (h: string) => (WITH_DISCOUNT_RE.test(h) ? 0 : m(h))), (h) => (/^d\. ?%$/.test(h) ? 3 : 0)],
  // «Precio unitario neto» es lo que cuesta una unidad, no el importe de la línea
  total: LINE_HEADER_MATCHERS.total.map((m) => (h: string) => (/precio/.test(h) && !LINE_PRICE_RE.test(h) ? 0 : m(h))),
  net: [...LINE_HEADER_MATCHERS.net, (h) => (/^(base|precio( unitario| unidad)?) (con (dto|descuento)|neto)$/.test(h) ? 2 : 0)],
};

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
  const header = findHeader<LineField>(headerRows, EXCEL_HEADER_MATCHERS, { minFields: 2, required: ["qty", "price", "total", "ean", "description"] });
  if (header) {
    const columns: ExcelMapping["columns"] = {};
    for (const f of MAP_FIELDS) {
      const c = header.columns[f];
      if (c) columns[f] = c.x0;
    }
    const taxColumns: NonNullable<ExcelMapping["taxColumns"]> = {};
    if (header.columns.iva) taxColumns.iva = header.columns.iva.x0;
    if (header.columns.recargo) taxColumns.recargo = header.columns.recargo.x0;
    // "Artículo" como única columna de texto es la descripción
    if (columns.ref != null && columns.description == null && /^art/.test(normalizeText(header.columns.ref!.text))) {
      columns.description = columns.ref;
      delete columns.ref;
    }
    if (columns.price == null && header.columns.net) columns.price = header.columns.net.x0;
    // Sin «Descripción» propia, la segunda («Local Descripción»)
    if (columns.description == null && header.columns.description2) columns.description = header.columns.description2.x0;
    // Hay «Precio» y precio ya con descuento/IVA («CIVA»…): el que cuadre con el importe de más filas.
    // Si hay columna de descuento, el precio de lista también cuenta con su descuento: así «原价» + «折扣»
    // (que es el precio exacto) no pierde contra «折后价», que viene redondeado a céntimos.
    const body = sheet.matrix.slice(header.rowIndex + 1);
    /** Filas en las que cantidad × precio (− descuento) da el importe */
    const fits = (col: number, withDiscount: boolean, totalCol = columns.total!) =>
      body.filter((r) => {
        const q = parseNumber(r[columns.qty!] ?? ""), p = parseNumber(r[col] ?? ""), t = parseNumber(r[totalCol] ?? "");
        const d = withDiscount && columns.discount != null ? (parseDiscount(r[columns.discount] ?? "") ?? 0) : 0;
        return q != null && p != null && t != null && Math.abs(q * p * (1 - d / 100) - t) <= Math.max(0.05, Math.abs(t) * 0.01);
      }).length;
    let netPrice: number | undefined;
    if (columns.price != null && header.columns.net && columns.qty != null && columns.total != null) {
      const net = header.columns.net.x0;
      if (fits(net, false) > fits(columns.price, true)) {
        // «Base» y «Base con Dto», «TARIFA» y «NETO»: el producto se guarda con el precio de lista, y la otra columna (la
        // que cuadra con el importe) da el descuento de la línea. «CIVA» no: ahí la diferencia mezcla descuento e IVA
        if (!NET_WITH_TAX_RE.test(translatedTitle(sheet.matrix, header.rowIndex, net)) && isListPrice(body, columns.price, net)) {
          netPrice = net;
          delete columns.discount;
        } else columns.price = net;
      }
    }
    if (columns.price != null && translatedTitle(sheet.matrix, header.rowIndex, columns.price) === "base") {
      const rows = body.filter((r) => parseNumber(r[columns.price!] ?? "") != null).length;
      if (netPrice == null && (columns.qty == null || columns.total == null || fits(columns.price, true) * 2 < rows)) delete columns.price;
    }
    if (columns.total == null && columns.qty != null && columns.price != null) {
      const found = findTotalColumn(body, columns, (col) => fits(columns.price!, true, col));
      if (found != null) columns.total = found;
    }
    // Listado sin totales que trae también el precio con IVA: el de lista va sin IVA y no hay que preguntarlo
    const taxedPrice = columns.price != null && !hasTotalsRow(body) ? findTaxedPrice(sheet.matrix, header.rowIndex, columns) : undefined;
    // Columna «Código de barras» vacía y los códigos en otra («GENCOD»): se usa la que los tiene
    if (columns.ean != null) {
      const counts = barcodeCounts(sheet.matrix.slice(header.rowIndex + 1));
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const own = counts.get(columns.ean) ?? 0;
      if (best && best[0] !== columns.ean && own * 5 < best[1] && !Object.values(columns).includes(best[0])) columns.ean = best[0];
    }
    // Si no hay columna de código de barras con título, la que tenga más códigos válidos
    if (columns.ean == null) {
      const eanCol = mostBarcodes(sheet.matrix.slice(header.rowIndex + 1));
      if (eanCol != null && eanCol === columns.ref) {
        // La columna «Código» tiene códigos de barras: es el código de barras, no la referencia
        columns.ean = eanCol;
        delete columns.ref;
      } else if (eanCol != null && !Object.values(columns).includes(eanCol)) columns.ean = eanCol;
    }
    const extraDiscounts = columns.discount != null ? findExtraDiscounts(sheet.matrix, header.rowIndex, columns) : [];
    // toRows conserva una fila por cada fila de la hoja, así que el índice es el mismo
    return {
      ...base,
      headerRow: header.rowIndex,
      columns,
      ...(extraDiscounts.length ? { extraDiscounts } : {}),
      ...(netPrice != null ? { netPrice } : {}),
      ...(taxedPrice != null ? { taxedPrice } : {}),
      ...(Object.keys(taxColumns).length ? { taxColumns } : {}),
    };
  }
  return { ...base, headerRow: -1, columns: inferFromParsed(sheet.matrix) };
}

const translatedTitle = (matrix: string[][], headerRow: number, col: number) => normalizeText(translateHeader(matrix[headerRow]?.[col] ?? ""));

/**
 * ¿`list` es el precio antes del descuento de `net`? Nunca más barato y más caro en alguna fila. Si cuesta más del
 * doble en casi todas, no es un descuento: es el precio de la caja o del paquete.
 */
function isListPrice(body: string[][], list: number, net: number): boolean {
  const pairs = body.map((r) => [parseNumber(r[list] ?? ""), parseNumber(r[net] ?? "")]).filter((p): p is [number, number] => p[0] != null && p[1] != null);
  return pairs.every(([l, n]) => l >= n) && pairs.some(([l, n]) => l > n) && pairs.filter(([l, n]) => n > 0 && l > n * 2).length <= pairs.length * 0.1;
}

const hasTotalsRow = (body: string[][]) => body.some((r) => !r.some((c) => looksLikeBarcode(cleanBarcode(c))) && r.some((c) => TOTALS_RE.test(normalizeText(c))));

/** Precio neto que además lleva el IVA */
const NET_WITH_TAX_RE = /iva/;

/** Título de una columna que puede ser el precio de una unidad con IVA (se comprueba con los números) */
const TAXED_TITLE_RE = /precio (con )?iva$|^(importe|precio) (con )?impuestos$/;

/** Lo que falta para que `taxed` sea `base` más IVA (21, 10 o 4 %) */
const taxedError = (base: number, taxed: number) => Math.min(...[1.21, 1.1, 1.04].map((k) => Math.abs(base * k - taxed)));
/** ¿`taxed` es `base` más IVA? */
const isTaxed = (base: number, taxed: number) => taxedError(base, taxed) <= Math.max(0.006, taxed * 0.002);

/** Columna con el precio de una unidad con IVA: en casi todas las filas es el precio (o el precio con su descuento) más IVA */
function findTaxedPrice(matrix: string[][], headerRow: number, columns: ExcelMapping["columns"]): number | undefined {
  const used = new Set(Object.values(columns));
  const body = matrix.slice(headerRow + 1).filter((r) => parseNumber(r[columns.price!] ?? ""));
  const discounts = columns.discount != null ? [columns.discount, ...findExtraDiscounts(matrix, headerRow, columns)] : [];
  for (let c = 0; c < (matrix[headerRow]?.length ?? 0); c++) {
    if (used.has(c) || !TAXED_TITLE_RE.test(translatedTitle(matrix, headerRow, c))) continue;
    const ok = body.filter((r) => {
      const p = parseNumber(r[columns.price!] ?? "")!, t = parseNumber(r[c] ?? "");
      const d = cascadeDiscount(discounts.map((k) => parseDiscount(r[k] ?? ""))) ?? 0;
      return !!t && (isTaxed(p, t) || isTaxed(p * (1 - d / 100), t));
    }).length;
    if (body.length && ok >= body.length * 0.9) return c;
  }
  return undefined;
}

/** «0,21» o «21» → 21 */
const taxRate = (raw: string | undefined): number | null => {
  const v = parsePct(raw ?? "");
  return v != null && v > 0 && v < 1 ? round(v * 100, 2) : v;
};

/** Columna «CIVA» / «precio con iva» de un documento con el importe sin IVA: cantidad × ese precio es el importe más su IVA */
function findTaxedNet(matrix: string[][], m: ExcelMapping): number | undefined {
  const { qty, price, total } = m.columns;
  if (qty == null || price == null || total == null) return undefined;
  const used = new Set(Object.values(m.columns));
  const rows = matrix.slice(m.headerRow + 1).filter((r) => parseNumber(r[qty] ?? "") && parseNumber(r[price] ?? "") && parseNumber(r[total] ?? ""));
  for (let c = 0; c < (matrix[m.headerRow]?.length ?? 0); c++) {
    if (used.has(c) || !/^(c\.? ?iva|precio (con |c\/ ?)iva)$/.test(translatedTitle(matrix, m.headerRow, c))) continue;
    const ok = rows.filter((r) => {
      const p = parseNumber(r[c] ?? "");
      const rate = (m.taxColumns?.iva != null ? taxRate(r[m.taxColumns.iva]) : null) ?? m.ivaRate;
      const unit = (parseNumber(r[total] ?? "")! * (1 + rate / 100)) / parseNumber(r[qty] ?? "")!;
      return rate > 0 && p != null && Math.abs(unit - p) <= Math.max(0.006, p * 0.005);
    }).length;
    if (rows.length && ok >= rows.length * 0.9) return c;
  }
  return undefined;
}

/** Columna con el precio de una unidad ya con IVA, comprobada con los números (para las tiendas que lo guardan así) */
export function findTaxedUnit(matrix: string[][], m: ExcelMapping): ExcelMapping["taxedUnit"] {
  if (m.headerRow < 0 || m.columns.price == null) return undefined;
  const listed = hasTotalsRow(matrix.slice(m.headerRow + 1)) ? undefined : findTaxedPrice(matrix, m.headerRow, m.columns);
  if (listed != null) return { column: listed, listed: true };
  const net = m.netPrice == null ? findTaxedNet(matrix, m) : undefined;
  return net == null ? undefined : { column: net, listed: false };
}

/**
 * La línea con el precio con IVA escrito en el papel (`taxed`). Se guarda el más alto: si ese precio ya lleva el descuento
 * de la línea y el de lista más IVA no está escrito, se quita el descuento.
 */
function taxLine(l: ParsedLine, taxed: number | null, m: ExcelMapping): void {
  const k = 1 + ((l.iva ?? m.ivaRate) + (l.recargo ?? 0)) / 100;
  const { qty, price: base } = l;
  const off = l.discount && l.discount < 100 ? l.discount / 100 : 0;
  if (!taxed || base == null) {
    // Sin precio con IVA en su fila (portes, descuentos del albarán): el suyo más IVA
    if (base != null) l.price = round(base * k, 4);
    if (l.total != null) l.total = round(l.total * k);
  } else if (m.taxedUnit?.listed) {
    // Se comparan las dos: un 10 % de descuento con el 21 % de IVA se parece mucho a un 10 % de IVA sin descuento
    const net = base * (1 - off);
    const included = off > 0 && isTaxed(net, taxed) && taxedError(net, taxed) < taxedError(base, taxed);
    l.price = round(included ? taxed / (1 - off) : taxed, 4);
    if (qty != null && l.discount !== 100) l.total = round(qty * (included ? taxed : taxed * (1 - off)));
  } else {
    if (l.total != null) l.total = round(l.total * k);
    l.price = Math.max(base, round(taxed, 4));
    const rest = qty && l.total != null ? round((1 - l.total / (qty * l.price)) * 100, 2) : 0;
    // Menos de un 1 % es el redondeo del precio, no un descuento
    l.discount = rest >= 1 ? rest : null;
  }
}

/**
 * Ningún título dice cuál es el importe («BRUTO»): vale la columna en la que cantidad × precio cuadra en casi
 * todas las filas. Solo cuentan las filas con más de una unidad: con una, el precio y el importe son iguales.
 */
function findTotalColumn(body: string[][], columns: ExcelMapping["columns"], fits: (col: number) => number): number | undefined {
  const rows = body.filter((r) => parseNumber(r[columns.qty!] ?? "") != null && parseNumber(r[columns.price!] ?? "") != null);
  const several = rows.filter((r) => Math.abs(parseNumber(r[columns.qty!] ?? "")!) > 1).length;
  if (several < 2) return undefined;
  const used = new Set(Object.values(columns));
  for (let c = 0; c < columnCount(body); c++) if (!used.has(c) && fits(c) >= rows.length * 0.9) return c;
  return undefined;
}

/**
 * Datos del documento que vienen en las columnas (Excel «listado» sin cabecera de documento):
 * - si lo que se ha tomado por proveedor es en realidad un título de columna («Número de Factura»)
 *   o un dato que se repite en las filas (el nombre del cliente en la columna «NOMBRE»), no vale;
 * - el número de factura/albarán y la fecha, si hay una columna con ese título y el mismo valor en todas las filas.
 */
export function metaFromColumns(matrix: string[][], headerRow: number, supplier: string): { supplier: string; number: string; date: string } {
  const head = headerRow >= 0 ? (matrix[headerRow] ?? []) : [];
  const titles = head.map((c) => normalizeText(c));
  const body = headerRow >= 0 ? matrix.slice(headerRow + 1) : [];
  const sup = normalizeText(supplier);
  const inBody = sup ? body.filter((r) => r.some((c) => normalizeText(c) === sup)).length : 0;
  // «Cliente : TIENDA, S.L.» es quien compra, no el proveedor
  const supplierOk = supplier && !/^cliente\b/.test(sup) && !titles.includes(sup) && inBody < 2 ? supplier : "";
  const single = (re: RegExp): string => {
    const c = titles.findIndex((t) => re.test(t));
    if (c < 0) return "";
    const values = new Set(body.map((r) => (r[c] ?? "").trim()).filter(Boolean));
    return values.size === 1 ? [...values][0] : "";
  };
  const n = single(/^(n(u|ú)mero|num\.?|n[ºo°.]?)? ?(de )?(factura|albaran|documento|doc\.?|oper|operacion)$/);
  const number = /\d/.test(n) && n.length <= 30 ? n : "";
  return { supplier: supplierOk, number, date: columnDate(single(/^fecha( (factura|albaran|documento|doc\.?))?$/)) || headDate(matrix, headerRow) };
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «06-oct-26», «17 de noviembre de 2026», «08/10/2026», «2026-10-08» o «46303» (el número con que Excel guarda los días) → 2026-10-08 */
function columnDate(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (/^4\d{4}$/.test(v)) return new Date(Date.UTC(1899, 11, 30 + Number(v))).toISOString().slice(0, 10);
  const m = /^(\d{1,2})(?:[-/ .]| de )([a-z]{3})[a-z]*\.?(?:[-/ .]| de )(\d{2}|\d{4})$/i.exec(normalizeText(v));
  if (m) {
    const mm = MONTHS.indexOf(m[2]) + 1;
    if (mm < 1 || Number(m[1]) < 1 || Number(m[1]) > 31) return "";
    return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${String(mm).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return findDate(v);
}

/** Fecha del documento: la que está a la derecha o debajo de un título «Fecha» («Fecha de emisión», «Fecha factura»…), antes de la tabla */
function headDate(matrix: string[][], headerRow: number): string {
  const label = /^fecha( (de )?(emision|factura|albaran|documento|doc\.?))*\s*:?$/;
  for (let r = 0; r < headerRow; r++)
    for (let c = 0; c < matrix[r].length; c++) {
      if (!label.test(normalizeText(matrix[r][c]))) continue;
      const right = matrix[r].slice(c + 1).find((v) => v.trim()) ?? "";
      const date = columnDate(right.trim()) || columnDate((matrix[r + 1]?.[c] ?? "").trim());
      if (date) return date;
    }
  return "";
}

/**
 * Otras columnas de descuento («Dto 2», «Dto 3»…) además de la elegida: título de descuento que no
 * sea un precio ni un importe («Precio con descuento») y valores que parezcan porcentajes.
 */
function findExtraDiscounts(matrix: string[][], headerRow: number, columns: ExcelMapping["columns"]): number[] {
  const used = new Set(Object.values(columns));
  const score = (f: LineField, h: string) => Math.max(0, ...LINE_HEADER_MATCHERS[f].map((fn) => fn(h)));
  const body = matrix.slice(headerRow + 1, headerRow + 301);
  const out: number[] = [];
  (matrix[headerRow] ?? []).forEach((cell, c) => {
    const h = normalizeText(cell);
    if (used.has(c) || !h || score("discount", h) === 0 || score("price", h) > 0 || score("total", h) > 0 || score("net", h) > 0) return;
    const values = body.map((r) => parseDiscount(r[c] ?? "")).filter((v): v is number => v != null);
    if (values.length && values.every((v) => Math.abs(v) < 100)) out.push(c);
  });
  return out;
}

/** Descuento total de varios descuentos en cascada: 20 y 5 → 24 */
export function cascadeDiscount(parts: (number | null)[]): number | null {
  const ds = parts.filter((d): d is number => d != null);
  if (!ds.length) return null;
  if (ds.length === 1) return ds[0];
  return round((1 - ds.reduce((acc, d) => acc * (1 - d / 100), 1)) * 100, 4);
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

/** Filas de totales, base imponible, IVA… (no son productos ni cuentan como línea) */
const TOTALS_RE = /(^|\s)(totales|total|sub ?total|importe de (los )?bienes|importe|m[eé]todo de pago|forma de pago|suma( y sigue)?|base imponible|i\.?v\.?a\.?|recargo|合计|总计|小计)(\s|:|$)/i;
/** Gastos que el proveedor suma al total: portes, envases, embalaje… (cuentan en el total) */
const CHARGE_RE = /(^|\s)(portes?|transporte|env[ií]o|envases?|embalajes?|gastos|palets?|运费|包装费)(\s|:|$)/i;
/** Descuentos y abonos del albarán (restan del total) */
const DISCOUNT_RE = /(^|\s)(descuento|dto\.? ?(p\.? ?p|pronto|global|comercial)|pronto pago|rappel|abono|bonificaci[oó]n|折扣|优惠)/i;
/** Título de la columna «unidades por caja» */
const PER_BOX_RE = /(u(ds|nid(ades)?)?\.?\s*(\/|x|por|p\/)\s*(caja|bulto|pack|paq))|unid\w*\s+caja|每箱|装箱|箱规/i;
/**
 * Excel guarda los códigos como número y quita los ceros de delante (036000291452 → 36000291452).
 * Si poniéndolos sale un código de barras válido, se ponen.
 */
export function restoreLeadingZeros(code: string): string {
  if (!/^\d{6,13}$/.test(code) || looksLikeBarcode(code)) return code;
  for (const len of [8, 12, 13]) if (len > code.length && len - code.length <= 2 && looksLikeBarcode(code.padStart(len, "0"))) return code.padStart(len, "0");
  return code;
}

/** «1.000» en la columna de cantidad casi siempre son mil (punto de miles), no uno */
const thousands = (raw: string) => (/^\d{1,3}(\.\d{3})+$/.test(raw.trim()) ? Number(raw.trim().replace(/\./g, "")) : null);

/** Código del proveedor (no de barras): letras y números, sin espacios raros */
const INTERNAL_CODE_RE = /^[a-z0-9][a-z0-9./_-]{1,24}$/i;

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

/** Una fila que parece de producto pero no se ha podido leer (no se ha importado) */
export interface UnreadRow {
  /** Índice de la fila en la hoja (0 = primera) */
  row: number;
  /** Texto de la fila, para enseñarlo */
  text: string;
  reason: "sin_numeros" | "sin_nombre";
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
  /**
   * Filas que parecen productos pero no se han podido leer. Mientras haya alguna, la suma no
   * es de fiar: no se decide el IVA con ella y se avisa a la persona.
   */
  unread: UnreadRow[];
}

/**
 * IVA que llevan los importes cuando el precio va sin él: cantidad × precio (− descuentos) × 1,21 = importe en casi todas
 * las filas. null si no es así. Con los importes sin IVA, como el precio, las cuentas y las líneas dicen lo mismo.
 */
function ivaInTotals(matrix: string[][], m: ExcelMapping, discountCols: number[]): ((r: string[]) => number) | null {
  const { qty, price, total } = m.columns;
  if (qty == null || price == null || total == null) return null;
  const rateOfRow = (r: string[]) => (m.taxColumns?.iva != null ? parsePct(r[m.taxColumns.iva]) : null) ?? m.ivaRate;
  let rows = 0;
  let taxed = 0;
  for (const r of matrix.slice(m.headerRow + 1)) {
    const q = parseNumber(r[qty] ?? ""), p = parseNumber(r[price] ?? ""), t = parseNumber(r[total] ?? "");
    if (!q || !p || !t) continue;
    rows++;
    const net = q * p * (1 - (cascadeDiscount(discountCols.map((c) => parseDiscount(r[c] ?? ""))) ?? 0) / 100);
    const rate = rateOfRow(r);
    if (rate >= 1 && Math.abs(net * (1 + rate / 100) - t) <= Math.max(0.02, Math.abs(t) * 0.005)) taxed++;
  }
  return rows >= 2 && taxed >= rows * 0.9 ? rateOfRow : null;
}

const rowText = (r: string[]) => r.map((c) => c.trim()).filter(Boolean).join(" · ");

/**
 * Aplica el mapeo: cada fila con datos de producto debajo de los títulos es una línea.
 * `include`: filas que no se habían podido leer y que la persona ha pedido incluir igualmente.
 */
export function applyMapping(matrix: string[][], m: ExcelMapping, include: number[] = []): MappedResult {
  const lines: ParsedLine[] = [];
  const usedRows = new Set<number>();
  const unread: UnreadRow[] = [];
  const forced = new Set(include);
  let skipped = 0;
  let excluded = 0;
  let fromOtherColumn = 0;
  const excludedSet = new Set(m.excluded ?? []);
  const get = (r: string[], f: MapField) => (m.columns[f] == null ? "" : (r[m.columns[f]!] ?? "").trim());
  // Otras columnas con códigos de barras (p. ej. el de la caja): por si en una fila falta el de la unidad.
  // Las de cajas/paquetes van al final.
  const mapped = new Set(Object.values(m.columns));
  // Más descuentos en cascada («Dto 2», «Dto 3»): solo si hay columna de descuento y no son otra columna elegida
  const extraDiscountCols = m.columns.discount != null ? (m.extraDiscounts ?? []).filter((c) => !mapped.has(c)) : [];
  const totalIva = ivaInTotals(matrix, m, m.columns.discount != null ? [m.columns.discount, ...extraDiscountCols] : []);
  const headerCells = m.headerRow >= 0 ? (matrix[m.headerRow] ?? []) : [];
  const headerKey = headerCells.map((c) => normalizeText(c)).join("|");
  const perBoxCol = headerCells.findIndex((c, i) => !mapped.has(i) && PER_BOX_RE.test(c));
  // Unidades de regalo («GRATIS»): llegan a la tienda pero no se cobran
  const freeCol = headerCells.findIndex((c, i) => !mapped.has(i) && /^(gratis|regalo|sin cargo|free|uds? gratis)$/.test(normalizeText(c)));
  const altEan = [...barcodeCounts(matrix.slice(m.headerRow + 1)).entries()]
    .filter(([c]) => !mapped.has(c))
    .sort((a, b) => Number(PACK_RE.test(headerCells[a[0]] ?? "")) - Number(PACK_RE.test(headerCells[b[0]] ?? "")) || b[1] - a[1])
    .map(([c]) => c);
  // Después de una fila de totales viene el pie (datos del banco, sumas…), salvo que vuelva a
  // haber productos (albaranes de varias páginas con «suma y sigue»).
  let inFooter = false;
  for (let i = m.headerRow + 1; i < matrix.length; i++) {
    const r = matrix[i];
    if (!r || r.every((c) => !c.trim())) continue;
    // Títulos repetidos en cada página
    if (headerKey && r.map((c) => normalizeText(c)).join("|") === headerKey) {
      inFooter = false;
      continue;
    }
    const rawEan = get(r, "ean");
    let ean = restoreLeadingZeros(cleanBarcode(rawEan));
    if (isFillerCode(ean)) ean = "";
    let ref = get(r, "ref");
    if (/^0+$/.test(ref)) ref = "";
    let otherColumn = false;
    // El código de barras está en la columna de la referencia, y en la suya nada (o el código de la tienda). Solo los
    // largos: una referencia de 8 cifras puede parecer un código corto por casualidad
    const inRef = cleanBarcode(ref);
    if (!looksLikeBarcode(ean) && inRef.length >= 12 && looksLikeBarcode(inRef)) {
      ref = ean;
      ean = inRef;
    } else if (!looksLikeBarcode(ean)) {
      const alt = altEan.map((c) => cleanBarcode(r[c] ?? "")).find((v) => looksLikeBarcode(v));
      if (alt) {
        ean = alt;
        otherColumn = true;
      }
    }
    const warnings: string[] = [];
    const barcode = looksLikeBarcode(ean);
    if (barcode) inFooter = false;
    if (ean && !barcode) {
      if (/e\+\d+$/i.test(rawEan) || /^\d[\d.,]*e\+?\d+$/i.test(rawEan)) {
        // «8,41E+12»: Excel ha guardado el código como número y se han perdido cifras
        warnings.push("Código de barras dañado por Excel (pide el archivo original)");
        ean = "";
      } else if (INTERNAL_CODE_RE.test(ean) && (!/^\d+$/.test(ean) || ean.length < 8)) {
        // Código interno del proveedor (p. ej. «TA0329»): va como referencia, no se tira la fila
        if (!ref) ref = ean;
        ean = "";
      }
    }
    const rawDescription = get(r, "description");
    let description = rawDescription ? cleanName(rawDescription) : "";
    let qty = parseNumber(get(r, "qty"));
    let price = parseNumber(get(r, "price"));
    const discountParts = [parseDiscount(get(r, "discount")), ...extraDiscountCols.map((c) => parseDiscount((r[c] ?? "").trim()))];
    let discount = cascadeDiscount(discountParts);
    let total = parseNumber(get(r, "total"));
    if (totalIva && total != null && qty != null && price != null) total = round(total / (1 + totalIva(r) / 100));
    const texts = r.map((c) => normalizeText(c));
    const numbers = r.map((c) => parseNumber(c)).filter((n): n is number => n != null);
    const hasNumbers = qty != null || price != null || total != null;

    if (!barcode && texts.some((c) => TOTALS_RE.test(c))) {
      skipped++;
      inFooter = true;
      continue;
    }
    // Portes, envases y descuentos: cuentan en el total, así que se conservan como línea
    // (solo si no traen una cantidad de verdad: «Envase cristal 1L × 12» es un producto)
    const single = qty == null || qty === 1;
    const isCharge = !barcode && single && texts.some((c) => CHARGE_RE.test(c));
    const isDiscount = !barcode && single && !isCharge && texts.some((c) => DISCOUNT_RE.test(c));
    if (isCharge || isDiscount) {
      let amount = total ?? (qty != null && price != null ? qty * price : (price ?? numbers.pop() ?? null));
      if (amount == null || amount === 0) {
        skipped++;
        continue;
      }
      if (isDiscount && amount > 0) amount = -amount;
      amount = round(amount);
      if (!description) description = rowText(r.filter((c) => parseNumber(c) == null)) || (isCharge ? "Portes" : "Descuento");
      lines.push({
        ean: "",
        ref,
        description,
        qty: 1,
        price: amount,
        discount: null,
        total: amount,
        warnings: [isCharge ? "Portes o envases: cuenta en el total" : "Descuento del albarán: resta del total"],
      });
      usedRows.add(i);
      continue;
    }
    if (inFooter && !forced.has(i)) {
      skipped++;
      continue;
    }

    if (!hasNumbers || (!ean && !ref && !description)) {
      // ¿Parece un producto que no se ha podido leer? (texto y números, pero no en sus columnas)
      const hasText = r.some((c) => c.trim() && parseNumber(c) == null);
      const looksProduct = hasNumbers ? !ean && !ref && !description : hasText && numbers.length > 0 && (!!description || !!ref || !!ean);
      if (looksProduct && forced.has(i)) {
        const amount = total ?? numbers[numbers.length - 1];
        description = description || rowText(r.filter((c) => parseNumber(c) == null));
        qty = qty ?? (numbers.length >= 2 ? numbers[0] : 1);
        total = amount;
        price = price ?? (qty ? round(amount / qty, 4) : amount);
        warnings.push("Revisa esta fila: no se ha podido leer sola");
      } else {
        if (looksProduct) unread.push({ row: i, text: rowText(r), reason: hasNumbers ? "sin_nombre" : "sin_numeros" });
        else skipped++;
        continue;
      }
    }
    // «1.000» unidades: si con mil cuadra el importe y con uno no, son mil
    const qtyK = thousands(get(r, "qty"));
    if (qtyK != null && qty != null && price != null && total != null) {
      const f = 1 - (discount ?? 0) / 100;
      if (Math.abs(qty * price * f - total) > 0.05 && Math.abs(qtyK * price * f - total) <= Math.max(0.05, Math.abs(total) * 0.01)) qty = qtyK;
    }
    // Cantidad en cajas: si cuadra multiplicando por las unidades de cada caja, se pasa a unidades
    if (perBoxCol >= 0 && qty != null && price != null && total != null) {
      const perBox = parseNumber(r[perBoxCol]);
      const f = 1 - (discount ?? 0) / 100;
      const tol = Math.max(0.05, Math.abs(total) * 0.01);
      if (perBox && perBox > 1 && Math.abs(qty * price * f - total) > tol && Math.abs(qty * perBox * price * f - total) <= tol) {
        qty = round(qty * perBox, 3);
        warnings.push("Cantidad: cajas × unidades por caja");
      }
    }
    // Descuento en tanto por uno y con signo («-0,15» = 15 %): si así cuadra con el importe y tal cual no
    if (discount != null && discount !== 0 && discountParts.every((d) => d == null || Math.abs(d) < 1) && qty && price && total != null) {
      const tol = Math.max(0.05, Math.abs(total) * 0.01);
      const asIs = Math.abs(qty * price * (1 - discount / 100) - total) <= tol;
      const frac = cascadeDiscount(discountParts.map((d) => (d == null ? null : Math.abs(d) * 100)))!;
      if (!asIs && Math.abs(qty * price * (1 - frac / 100) - total) <= tol) discount = round(frac, 4);
    }
    // Con unidades gratis el importe es (cantidad − gratis) × precio: se cuenta como descuento de la línea
    if (freeCol >= 0 && qty && price && total != null) {
      const free = parseNumber(r[freeCol]);
      const f = 1 - (discount ?? 0) / 100;
      if (free && free > 0 && free <= qty && Math.abs((qty - free) * price * f - total) <= Math.max(0.05, Math.abs(total) * 0.01)) {
        discount = round((1 - total / (qty * price)) * 100, 4);
        warnings.push("Unidades de regalo: no se cobran");
      }
    }
    // «Base» y «Base con Dto» sin columna de %: el descuento es lo que baja el importe
    if (discount == null && m.netPrice != null && !mapped.has(m.netPrice) && qty && price && total != null) {
      const net = parseNumber(r[m.netPrice] ?? "");
      if (net != null && net < price && Math.abs(qty * net - total) <= Math.max(0.05, Math.abs(total) * 0.01)) discount = round((1 - total / (qty * price)) * 100, 2);
    }
    if (total == null && qty != null && price != null) total = round(qty * price * (1 - (discount ?? 0) / 100));
    if (price == null && qty && total != null) price = round(total / qty / (1 - (discount ?? 0) / 100), 4);
    if (qty == null && price && total != null) qty = round(total / (price * (1 - (discount ?? 0) / 100)), 3);
    // «2,1183333333333336»: Excel guarda todos los decimales de una división
    if (price != null) price = round(price, 4);
    if (excludedSet.size && excludedSet.has(lineKey({ ean, ref, description }))) {
      excluded++;
      continue;
    }
    if (otherColumn) fromOtherColumn++;
    if (otherColumn) warnings.push("Código tomado de otra columna");
    if (!ean) warnings.push(ref ? "Sin código de barras (tiene código del proveedor)" : "Sin código de barras");
    else if (!looksLikeBarcode(ean)) warnings.push("Este código parece mal escrito: míralo en la etiqueta");
    if (qty == null) warnings.push("Falta la cantidad");
    if (price == null) warnings.push("Falta el precio");
    if ((total ?? 0) < 0 || (qty ?? 0) < 0) warnings.push("Devolución (importe negativo)");
    if (qty != null && price != null && total != null && Math.abs(qty * price * (1 - (discount ?? 0) / 100) - total) > Math.max(0.05, Math.abs(total) * 0.02))
      warnings.push("Cantidad × precio no coincide con el importe");
    // «0,21» en vez de «21»: el IVA viene en tanto por uno
    const ivaRaw = m.taxColumns?.iva != null ? parsePct(r[m.taxColumns.iva]) : null;
    const iva = ivaRaw != null && ivaRaw > 0 && ivaRaw < 1 ? round(ivaRaw * 100, 2) : ivaRaw;
    const recargo = m.taxColumns?.recargo != null ? parsePct(r[m.taxColumns.recargo]) : null;
    lines.push({ ean, ref, description, qty, price, discount, total, ...(iva != null ? { iva } : {}), ...(recargo != null ? { recargo } : {}), warnings });
    usedRows.add(i);
  }
  if (m.taxedUnit != null) {
    const rows = [...usedRows];
    lines.forEach((l, i) => taxLine(l, parseNumber(matrix[rows[i]][m.taxedUnit!.column] ?? ""), m));
  }
  return { lines, usedRows, skipped, excluded, fromOtherColumn, unread };
}

// ---------------------------------------------------------------------------
// ¿Los precios llevan IVA? (mismas reglas que el conversor de proveedores)

export type IvaReason = "iva_sin" | "iva_con" | "iva_total" | "total_con_iva" | "iva_def" | "no_cuadra" | "dto_iva" | "header_con" | "header_sin" | "sin_cobrar" | "doc_con_req";

/** El propio archivo dice que los precios ya llevan IVA y recargo de equivalencia («价格包含IVA和REQ»). */
const CON_IVA_REQ_RE = /价格含?包?含?\s*IVA\s*(和|及|与)\s*REQ|precios?\s+(incluyen?|con)\s+iva\s+(y|\+)\s+(req|recargo)|iva\s+y\s+(req|recargo)\s+incluid/i;
export const includesIvaAndReq = (matrix: string[][]): boolean => matrix.slice(0, 40).some((r) => r.some((c) => CON_IVA_REQ_RE.test(c)));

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
 * - el título del precio dice «con IVA» / «含税» → precio con IVA (y «sin IVA» → precio sin IVA)
 * - hay un total en el archivo pero la suma no cuadra ni con IVA ni sin él → no se suma nada y se
 *   avisa (casi siempre falta alguna fila o una columna está mal: sumar el IVA sería adivinar)
 * - si el archivo no tiene totales, se suma el IVA por defecto.
 */
export function decideIva(matrix: string[][], m: ExcelMapping, lines: ParsedLine[]): { pricesWithIva: boolean; reason: IvaReason } {
  const rate = 1 + m.ivaRate / 100;
  if (includesIvaAndReq(matrix)) return { pricesWithIva: true, reason: "doc_con_req" };
  const priceTitle = m.headerRow >= 0 && m.columns.price != null ? (matrix[m.headerRow]?.[m.columns.price] ?? "") : "";
  const title = normalizeText(translateHeader(priceTitle));
  if (m.taxedUnit != null) return { pricesWithIva: true, reason: "header_con" };
  if (m.taxedPrice != null) return { pricesWithIva: false, reason: "header_sin" };
  if (CON_IVA_RE.test(title) || CON_IVA_RE.test(normalizeText(priceTitle)) || TAXED_TITLE_RE.test(title) || /含税/.test(priceTitle)) return { pricesWithIva: true, reason: "header_con" };
  if (/^precio (unitario |unidad )?sin iva$/.test(title)) return { pricesWithIva: false, reason: "header_sin" };
  if (discountIsIva(lines))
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
  // Sin IVA: el total es la suma + IVA (o + IVA + recargo de equivalencia)
  const rateRec = rate + RECARGO;
  for (const S of sums) if (nums.some((n) => near(n, S * rate) || near(n, S * rateRec))) return { pricesWithIva: false, reason: "iva_sin" };
  // Productos al 21 % y al 4 % en el mismo albarán: el total es la suma con el IVA de cada línea
  if (lines.some((l) => l.iva != null && l.iva !== m.ivaRate)) {
    const taxed = docTotalWithTax(lines, { pricesWithIva: false, ivaRate: m.ivaRate });
    if (Math.abs(taxed - sumNet) > 0.1 && nums.some((n) => Math.abs(n - taxed) <= Math.max(0.05, 0.001 * taxed))) return { pricesWithIva: false, reason: "iva_sin" };
  }
  for (const S of sums) if (nums.some((n) => near(n, S)) && nums.some((n) => near(n, S / rate))) return { pricesWithIva: true, reason: "iva_con" };
  // «TOTAL S/IVA 16,80» y «TOTAL C/ IVA 16,80»: el proveedor (de otro país de la UE) no ha cobrado IVA. Los precios van
  // sin IVA: se suma, para que el coste se pueda comparar con el de los demás proveedores
  const totalAfter = (re: RegExp) => {
    for (const r of matrix)
      for (let c = 0; c < r.length; c++) {
        if (!r[c] || !re.test(r[c])) continue;
        const ns = numbersIn(r[c]);
        const n = ns.length ? ns : numbersIn(r.slice(c + 1).find(Boolean) ?? "");
        if (sums.some((S) => n.some((x) => Math.abs(x - S) <= Math.max(0.05, 0.005 * S)))) return true;
      }
    return false;
  };
  if (totalAfter(/total.*(s\/ ?iva|sin iva)/i) && totalAfter(/total.*(c\/ ?iva|con iva)/i)) return { pricesWithIva: false, reason: "sin_cobrar" };
  // «TOTAL C/ IVA 4907,05» y la suma es 4907,05: el documento ya es el total final, no hay IVA que sumar
  // (facturas de otro país de la UE, sin IVA español)
  for (const r of matrix)
    for (let c = 0; c < r.length; c++) {
      if (!r[c] || !/total.*(c\/ ?iva|con iva|iva incl)|iva incluido/i.test(r[c])) continue;
      let ns = numbersIn(r[c]);
      if (!ns.length) for (let k = c + 1; k < r.length; k++) if (r[k]) { ns = numbersIn(r[k]); break; }
      for (const S of sums) if (ns.some((n) => Math.abs(n - S) <= Math.max(0.05, 0.005 * S))) return { pricesWithIva: true, reason: "total_con_iva" };
    }
  const talksIva = texts.some((t) => /\biva\b|neto|impuesto|base imponible|税/i.test(t));
  const totals: number[] = [];
  for (const r of matrix)
    r.forEach((v, c) => {
      if (!v || !/^\s*(total\b|总金额|合计|总计)/i.test(v)) return;
      // «total: 8 palets», «Total bultos 12»: no es un importe
      if (/palet|bult|caja|uds|unid|kg|peso|art[ií]culos|l[ií]neas|cantidad/i.test(v)) return;
      let ns = numbersIn(v);
      if (!ns.length) for (let k = c + 1; k < r.length; k++) if (r[k]) { ns = numbersIn(r[k]); break; }
      totals.push(...ns);
    });
  if (!talksIva) for (const S of sums) if (totals.some((n) => Math.abs(n - S) <= Math.max(0.05, 0.005 * S))) return { pricesWithIva: true, reason: "iva_total" };
  // Albaranes de menos de 50 €: arriba no se miran los importes pequeños, pero junto a «Total» no hay duda de lo que son
  for (const S of sums) if (totals.some((n) => [rate, rateRec].some((k) => Math.abs(n - S * k) <= Math.max(0.03, 0.001 * S)))) return { pricesWithIva: false, reason: "iva_sin" };
  if (totals.length) return { pricesWithIva: true, reason: "no_cuadra" };
  return { pricesWithIva: false, reason: "iva_def" };
}

/**
 * IVA que se usa al final:
 * 1. Lo que eligió la persona para este proveedor («sí» / «no»): siempre manda.
 * 2. Si hay filas que no se han podido leer, la suma no es de fiar: no se decide con ella (no se
 *    suma el IVA) y la pantalla avisa de qué filas faltan.
 * 3. Si no, lo que decide la app con los totales (o lo que leyó la IA, si no hay totales).
 */
export function effectiveIva(
  matrix: string[][],
  m: ExcelMapping,
  lines: ParsedLine[],
  unreadRows = 0,
): { pricesWithIva: boolean; reason: IvaReason | "user_si" | "user_no" | "ia_con" | "ia_sin" | "incompleto" } {
  // Las líneas ya salen con el precio con IVA, diga lo que diga lo recordado (que habla de la columna sin IVA)
  if (m.taxedUnit != null) return { pricesWithIva: true, reason: "header_con" };
  if (m.ivaMode === "si") return { pricesWithIva: false, reason: "user_si" };
  if (m.ivaMode === "no") return { pricesWithIva: true, reason: "user_no" };
  if (unreadRows > 0) return { pricesWithIva: m.aiPricesWithIva ?? true, reason: "incompleto" };
  const decided = decideIva(matrix, m, lines);
  // Sin totales con los que comparar (o si no cuadran), vale más lo que ha leído la IA en el documento
  if ((decided.reason === "iva_def" || decided.reason === "no_cuadra") && m.aiPricesWithIva != null)
    return { pricesWithIva: m.aiPricesWithIva, reason: m.aiPricesWithIva ? "ia_con" : "ia_sin" };
  return decided;
}

/**
 * Consejo sobre el IVA de este albarán, mirando solo los totales:
 * - `learn`: los totales lo dejan claro y la persona no ha fijado nada → se recuerda para el proveedor.
 * - `conflict`: el proveedor tenía fijado un IVA y los totales de ESTE albarán dicen lo contrario → avisar.
 * - `ask`: no hay nada con lo que comparar (ni totales ni IA ni lo recordado) → preguntar una sola vez.
 */
export interface IvaAdvice {
  learn?: "si" | "no";
  conflict?: "si" | "no";
  ask?: boolean;
}

export function ivaAdvice(matrix: string[][], m: ExcelMapping, lines: ParsedLine[], unreadRows = 0): IvaAdvice {
  if (unreadRows > 0 || lines.length === 0 || m.taxedUnit != null) return {};
  const d = decideIva(matrix, m, lines);
  // «si» = sumar el IVA (los precios no lo llevan); «no» = los precios ya lo llevan
  const sure = d.reason === "iva_sin" || d.reason === "iva_con" || d.reason === "header_con" || d.reason === "header_sin" || d.reason === "sin_cobrar" || d.reason === "dto_iva" || d.reason === "doc_con_req" ? (d.pricesWithIva ? "no" : "si") : undefined;
  const mode = m.ivaMode ?? "auto";
  if (mode === "auto") {
    if (sure) return { learn: sure };
    if (d.reason === "iva_def" && m.aiPricesWithIva == null) return { ask: true };
    return {};
  }
  // Solo los totales (no los títulos) contradicen de verdad a lo recordado
  const byTotals = d.reason === "iva_sin" || d.reason === "iva_con";
  if (byTotals && sure && sure !== mode) return { conflict: sure };
  return {};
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
