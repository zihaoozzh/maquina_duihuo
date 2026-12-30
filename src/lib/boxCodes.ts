/**
 * 对货: códigos recordados con «Es este producto».
 *
 * A veces la caja grande trae un código de barras distinto al del producto. La persona dice una vez
 * qué producto es y la app lo recuerda. Es solo un atajo para ABRIR el producto: no cambia el código
 * de barras de la línea ni la cantidad (una caja no se convierte sola en 24 unidades).
 *
 * Se guarda en la tabla `meta` con la clave `boxcode:<código>`, que ya existe en todas las tiendas y se
 * comparte entre móviles (ver sync.ts), así que no hace falta cambiar la base de datos.
 */
import { db, notifyLocalChange, touched, type DocLine } from "./db";
import { barcodeKey, refKey, unitBarcode } from "./ean";
import { supplierKey } from "./excelMapping";
import { normalizeText } from "./parse";

export const BOX_PREFIX = "boxcode:";

/** Qué producto es. Si tiene código de barras, manda ese código; si no, el proveedor y su referencia o nombre. */
export interface BoxTarget {
  key: string;
  ref: string;
  supplier: string;
  description: string;
  /** Solo se usa si el producto no tenía código de barras */
  lineId: string;
}

export interface BoxCode extends BoxTarget {
  /** La persona dijo «No es este producto» (se guarda así para que los demás móviles también lo olviden) */
  forgotten?: boolean;
  /** 1 = falta subirlo a la base de datos compartida */
  dirty?: number;
  rev?: number;
}

type Line = Pick<DocLine, "id" | "key" | "ref" | "description" | "checkedAt">;

const refOf = (s: string) => s.trim().toLowerCase();
/** «0» o vacío no identifican a ningún producto */
const realKey = (key: string) => (/^0*$/.test(key) ? "" : key);

/** ¿Se puede recordar lo escaneado? Un nombre o unas pocas cifras escritas a mano no son un código. */
export function canRemember(code: string): boolean {
  if (/\s/.test(code.trim()) && /[^\d\s]/.test(code)) return false; // «leche 1L»
  const key = barcodeKey(code);
  return /^[0-9A-Z]{4,}$/.test(key) && /\d/.test(key) && realKey(key) !== "";
}

export function targetOf(line: Line, supplier: string): BoxTarget {
  return { key: realKey(line.key), ref: line.ref.trim(), supplier, description: line.description, lineId: line.id };
}

function matcherFor(target: BoxTarget, docSupplier: string, lines: Line[]): (l: Line) => boolean {
  if (target.key) return (l) => l.key === target.key;
  // Sin código de barras: la misma referencia o nombre puede ser otra cosa en otro proveedor.
  // Un albarán juntado lleva varios proveedores («A + B»).
  const wanted = supplierKey(target.supplier);
  const suppliers = [docSupplier, ...docSupplier.split(" + ")].map(supplierKey);
  const sameSupplier = wanted !== "" && suppliers.includes(wanted);
  const ref = refOf(target.ref);
  const name = normalizeText(target.description);
  let same: (l: Line) => boolean = () => false;
  if (sameSupplier && ref) same = (l) => refOf(l.ref) === ref;
  // Solo con el nombre: si hay varias líneas que se llaman igual no se sabe cuál es
  else if (sameSupplier && name) {
    const byName = lines.filter((l) => !l.ref.trim() && normalizeText(l.description) === name);
    if (byName.length === 1) same = (l) => l === byName[0];
  }
  return (l) => l.id === target.lineId || same(l);
}

/** Primero una línea que aún no esté comprobada */
const pick = <L extends Line>(lines: L[], matches: (l: Line) => boolean) => lines.find((l) => matches(l) && !l.checkedAt) ?? lines.find(matches);

/**
 * La línea del albarán que corresponde a lo escaneado (código de barras o referencia).
 * Lo que dice el albarán manda siempre; lo recordado solo se usa si el código no está en ninguna línea.
 * `remembered` = se ha encontrado gracias a un código recordado.
 */
export function findScannedLine<L extends Line>(
  code: string,
  lines: L[],
  docSupplier: string,
  remembered: ReadonlyMap<string, BoxCode>,
): { line: L; remembered: boolean } | undefined {
  const key = barcodeKey(code);
  const ref = refOf(code);
  const loose = refKey(code);
  const own =
    pick(lines, (l) => (key !== "" && l.key === key) || (ref !== "" && refOf(l.ref) === ref)) ??
    // «BT-1505» en la etiqueta y «BT1505» en el albarán, o al revés
    (loose !== "" ? pick(lines, (l) => refKey(l.ref) === loose) : undefined) ??
    // El albarán trae el código de la caja grande y se escanea una unidad
    (key !== "" ? pick(lines, (l) => barcodeKey(unitBarcode(l.key)) === key) : undefined);
  if (own) return { line: own, remembered: false };
  const box = remembered.get(key);
  if (!box || box.forgotten) return undefined;
  const line = pick(lines, matcherFor(box, docSupplier, lines));
  return line && { line, remembered: true };
}

export async function loadBoxCodes(): Promise<Map<string, BoxCode>> {
  const rows = await db.meta.where("key").startsWith(BOX_PREFIX).toArray();
  return new Map(rows.map((r) => [r.key.slice(BOX_PREFIX.length), r.value as BoxCode]));
}

/** «Es este producto»: a partir de ahora ese código abre este producto (sustituye a lo recordado antes). */
export async function rememberBoxCode(code: string, line: Line, supplier: string): Promise<void> {
  if (!canRemember(code)) return;
  await db.meta.put({ key: BOX_PREFIX + barcodeKey(code), value: { ...targetOf(line, supplier), ...touched() } satisfies BoxCode });
  notifyLocalChange();
}

/** «No es este producto»: se olvida el código, también en los demás móviles. */
export async function forgetBoxCode(code: string): Promise<void> {
  const key = BOX_PREFIX + barcodeKey(code);
  await db.transaction("rw", db.meta, async () => {
    const cur = (await db.meta.get(key))?.value as BoxCode | undefined;
    if (cur) await db.meta.put({ key, value: { ...cur, forgotten: true, ...touched() } satisfies BoxCode });
  });
  notifyLocalChange();
}

/** Nombre del producto que ya se conoce con ese código (recordado, de otro albarán o de la caja); "" si ninguno. */
export async function knownProductName(code: string): Promise<string> {
  const key = barcodeKey(code);
  if (!realKey(key)) return "";
  const box = (await db.meta.get(BOX_PREFIX + key))?.value as BoxCode | undefined;
  if (box && !box.forgotten && box.description) return box.description;
  const line = await db.lines.where("key").equals(key).first();
  return line?.description || (await db.catalog.get(key))?.name || "";
}
