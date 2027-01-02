/**
 * Base de datos local del móvil (IndexedDB). Los identificadores son UUID para que
 * más adelante se puedan sincronizar con la base de datos compartida sin choques.
 */
import Dexie, { type EntityTable } from "dexie";
import type { CatalogProduct } from "./catalog";
import { barcodeKey, unitBarcode } from "./ean";
import { baseCountId, summarize, type CountEvent } from "./counts";

export type DocSource = "pdf" | "excel" | "manual" | "photo";

export interface DeliveryDoc {
  id: string;
  supplier: string;
  number: string;
  date: string; // yyyy-mm-dd o ""
  fileName: string;
  source: DocSource;
  createdAt: number;
  lineCount: number;
  total: number;
  /** Ajustes de precios (ver pricing.ts). Se guardan con el albarán y se sincronizan (tabla meta, docopts:<id>). */
  /** Los precios del albarán ya llevan IVA (no se suma). */
  pricesWithIva?: boolean;
  /** Tipo de IVA en % (por defecto 21; 0 = no se añade IVA) */
  ivaRate?: number;
  /** Proveedor de Bohao (EmpresaID) elegido para este albarán; si falta, se usa el enlazado en «Mis proveedores» */
  bohaoId?: number | null;
  /** Obsoleto: siempre false (el precio unitario es siempre sin descuento) */
  discountOff?: boolean;
  /** Cuándo se pulsó «Quitar aviso» en «No llegó todo» (Inicio): las faltas contadas antes ya no avisan */
  shortagesSeenAt?: number | null;
  /** Ruta del archivo original en Supabase Storage ("" o ausente = todavía no subido) */
  filePath?: string;
  /** 1 = cambios pendientes de subir a la base de datos compartida */
  dirty?: number;
  rev?: number;
}

export interface DocLine {
  id: string;
  docId: string;
  pos: number;
  key: string; // barcodeKey(ean) para buscar al escanear
  ean: string;
  ref: string;
  description: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
  /** Unidades comprobadas al recibir la mercancía (对货) */
  received: number;
  /** Momento en que se dio por comprobada (对过了); null/undefined = sin comprobar */
  checkedAt?: number | null;
  /** Nombre de quien la comprobó (el que se escribe en el móvil) */
  checkedBy?: string | null;
  /** 1 = lo comprobado en 对货 (received / checkedAt) ha cambiado aquí y falta subirlo.
   *  Si es 0, al subir la línea no se tocan esos dos campos en el servidor, para no pisar
   *  lo que otro móvil haya comprobado mientras tanto. */
  checkDirty?: number;
  /** true = en el servidor, lo comprobado de esta línea ya sale de la lista de sumas (ver counts.ts) */
  fromList?: boolean;
  /** Precio de venta (PVP, con IVA) escrito al comprobar; null/undefined = vacío */
  salePrice?: number | null;
  /** IVA de la línea en % (si el albarán lo trae por línea); null = el del albarán */
  iva?: number | null;
  /** Recargo de equivalencia de la línea en %; null = ninguno */
  recargo?: number | null;
  dirty?: number;
  rev?: number;
}

/** Borrados pendientes de subir */
export interface Tombstone {
  id: string;
  table: "docs" | "lines";
}

/**
 * Archivo original de un albarán guardado en el móvil. Se borra del móvil en cuanto se sube a la
 * base de datos compartida (para no llenar la memoria); sin sesión iniciada se queda aquí.
 */
export interface StoredFile {
  docId: string;
  name: string;
  type: string;
  blob: Blob;
}

/** Columnas recordadas de un proveedor (ver excelMapping.ts). key = huella de títulos o nombre */
export interface SavedMapping {
  key: string;
  supplier: string;
  mapping: import("./excelMapping").ExcelMapping;
  updatedAt: number;
  /** La persona pidió olvidarlo (se guarda así para que los demás móviles también lo olviden) */
  forgotten?: boolean;
  /** 1 = falta subirlo a la base de datos compartida */
  dirty?: number;
}

export interface MetaEntry {
  key: string;
  value: unknown;
}

export const db = new Dexie("maquina-duihuo") as Dexie & {
  docs: EntityTable<DeliveryDoc, "id">;
  lines: EntityTable<DocLine, "id">;
  catalog: EntityTable<CatalogProduct, "key">;
  meta: EntityTable<MetaEntry, "key">;
  tombstones: EntityTable<Tombstone, "id">;
  files: EntityTable<StoredFile, "docId">;
  mappings: EntityTable<SavedMapping, "key">;
  counts: EntityTable<CountEvent, "id">;
};

db.version(1).stores({
  docs: "id, createdAt, date, supplier",
  lines: "id, docId, key, ref",
  catalog: "key, ref, name",
  meta: "key",
});
db.version(2).stores({
  docs: "id, createdAt, date, supplier, dirty",
  lines: "id, docId, key, ref, dirty",
  catalog: "key, ref, name",
  meta: "key",
  tombstones: "id",
});

// v3: los ajustes de precios ahora se sincronizan; los albaranes que ya tenían alguno se marcan
// para subirlos y que los demás dispositivos vean lo mismo.
db.version(3)
  .stores({
    docs: "id, createdAt, date, supplier, dirty",
    lines: "id, docId, key, ref, dirty",
    catalog: "key, ref, name",
    meta: "key",
    tombstones: "id",
  })
  .upgrade((tx) =>
    tx
      .table("docs")
      .toCollection()
      .modify((d: DeliveryDoc) => {
        if (d.pricesWithIva) Object.assign(d, { dirty: 1, rev: Date.now() * 1000 });
      }),
  );

// v4: albaranes ya juntados que se quedaron con «sin descuento» del albarán más antiguo: la mayoría de
// documentos traen el importe neto en cada línea, así que se vuelve a aplicar el descuento.
db.version(4)
  .stores({
    docs: "id, createdAt, date, supplier, dirty",
    lines: "id, docId, key, ref, dirty",
    catalog: "key, ref, name",
    meta: "key",
    tombstones: "id",
  })
  .upgrade((tx) =>
    tx
      .table("docs")
      .toCollection()
      .modify((d: DeliveryDoc) => {
        if (d.discountOff && d.number.includes(" + ")) Object.assign(d, { discountOff: false, dirty: 1, rev: Date.now() * 1000 });
      }),
  );

// v5: el precio unitario es siempre sin descuento; el ajuste «sin descuento» ya no existe.
db.version(5)
  .stores({
    docs: "id, createdAt, date, supplier, dirty",
    lines: "id, docId, key, ref, dirty",
    catalog: "key, ref, name",
    meta: "key",
    tombstones: "id",
  })
  .upgrade((tx) =>
    tx
      .table("docs")
      .toCollection()
      .modify((d: DeliveryDoc) => {
        if (d.discountOff) Object.assign(d, { discountOff: false, dirty: 1, rev: Date.now() * 1000 });
      }),
  );

// v6: archivos originales de los albaranes y columnas recordadas de cada proveedor al importar Excel
db.version(6).stores({
  docs: "id, createdAt, date, supplier, dirty",
  lines: "id, docId, key, ref, dirty",
  catalog: "key, ref, name",
  meta: "key",
  tombstones: "id",
  files: "docId",
  mappings: "key, dirty",
});

// v7: lista de sumas de 对货 (cada cantidad aceptada es una fila; el total es la suma)
db.version(7).stores({
  docs: "id, createdAt, date, supplier, dirty",
  lines: "id, docId, key, ref, dirty",
  catalog: "key, ref, name",
  meta: "key",
  tombstones: "id",
  files: "docId",
  mappings: "key, dirty",
  counts: "id, lineId, dirty",
});

let revCounter = 0;
/** Marca un registro como modificado en este móvil (pendiente de subir). */
export const touched = () => ({ dirty: 1, rev: Date.now() * 1000 + (revCounter++ % 1000) });

/** Avisa al sincronizador de que hay cambios locales. */
type Listener = () => void;
const changeListeners = new Set<Listener>();
export function onLocalChange(fn: Listener) {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}
export function notifyLocalChange() {
  changeListeners.forEach((f) => f());
}

export const uuid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export type NewLine = Omit<DocLine, "id" | "docId" | "pos" | "key" | "received" | "checkedAt">;

export async function saveDocument(
  doc: Omit<DeliveryDoc, "id" | "createdAt" | "lineCount" | "total">,
  lines: NewLine[],
  file?: Blob & { name?: string },
): Promise<string> {
  const id = uuid();
  const total = lines.reduce((s, l) => s + (l.total ?? 0), 0);
  await db.transaction("rw", db.docs, db.lines, db.files, async () => {
    if (file) await db.files.put({ docId: id, name: file.name || doc.fileName || "albaran", type: file.type || "application/octet-stream", blob: file });
    await db.docs.add({ ...doc, id, createdAt: Date.now(), lineCount: lines.length, total: Math.round(total * 100) / 100, ...touched() });
    await db.lines.bulkAdd(
      lines.map((l, pos) => ({ ...l, id: uuid(), docId: id, pos, key: l.ean ? barcodeKey(l.ean) : "", received: 0, checkedAt: null, ...touched() })),
    );
  });
  notifyLocalChange();
  return id;
}

/** Cambia los ajustes de precios de un albarán (IVA incluido o no, tipo de IVA, descuento). */
export async function updatePricing(id: string, patch: Pick<DeliveryDoc, "pricesWithIva" | "ivaRate" | "discountOff">): Promise<void> {
  await db.docs.update(id, { ...patch, ...touched() });
  notifyLocalChange();
}

/** Inicio: quita el aviso «No llegó todo» de un albarán (en todos los móviles). */
export async function dismissShortages(id: string): Promise<void> {
  await db.docs.update(id, { shortagesSeenAt: Date.now(), ...touched() });
  notifyLocalChange();
}

export async function deleteDocument(id: string): Promise<void> {
  await db.transaction("rw", [db.docs, db.lines, db.tombstones, db.files], async () => {
    await db.files.delete(id);
    const lineIds = (await db.lines.where("docId").equals(id).primaryKeys()) as string[];
    await db.tombstones.bulkPut([{ id, table: "docs" }, ...lineIds.map((l) => ({ id: l, table: "lines" as const }))]);
    await db.lines.bulkDelete(lineIds);
    await db.docs.delete(id);
  });
  notifyLocalChange();
}

/** Datos del albarán resultante de juntar varios: proveedores, números y fecha (la más reciente). */
export function mergedMeta(docs: Pick<DeliveryDoc, "supplier" | "number" | "date" | "fileName">[]): Pick<DeliveryDoc, "supplier" | "number" | "date"> {
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  return {
    supplier: uniq(docs.map((d) => d.supplier || d.fileName)).join(" + "),
    number: uniq(docs.map((d) => d.number)).join(" + "),
    date: docs.map((d) => d.date).filter(Boolean).sort().pop() ?? "",
  };
}

/**
 * Ajustes de precios del albarán unido: no deben depender de cuál sea el más antiguo. Solo se
 * mantiene «ya lleva IVA» / «sin descuento» si TODOS los albaranes lo tenían; el tipo de IVA es el del primero.
 */
export function mergedPricing(docs: Pick<DeliveryDoc, "pricesWithIva" | "ivaRate" | "discountOff">[]): Required<Pick<DeliveryDoc, "pricesWithIva" | "ivaRate" | "discountOff">> {
  return {
    pricesWithIva: docs.every((d) => !!d.pricesWithIva),
    ivaRate: docs[0]?.ivaRate ?? 21,
    discountOff: false,
  };
}

/** Aviso «No llegó todo» del albarán unido: solo sigue quitado si se había quitado en TODOS. */
export function mergedShortagesSeenAt(docs: Pick<DeliveryDoc, "shortagesSeenAt">[]): number | null {
  const seen = docs.map((d) => d.shortagesSeenAt ?? 0);
  return Math.min(...seen) || null;
}

/**
 * Junta varios albaranes en uno: las líneas de los demás pasan al más antiguo (conservando lo
 * comprobado en 对货), se recalcula el total y los otros albaranes se borran. Devuelve el id del resultante.
 */
export async function mergeDocuments(ids: string[]): Promise<string> {
  const docs = (await db.docs.bulkGet(ids)).filter((d): d is DeliveryDoc => !!d).sort((a, b) => a.createdAt - b.createdAt);
  if (docs.length < 2) throw new Error("Elige al menos dos albaranes");
  const [target, ...others] = docs;
  await db.transaction("rw", [db.docs, db.lines, db.tombstones, db.files], async () => {
    const all: DocLine[] = [];
    for (const d of docs) all.push(...(await db.lines.where("docId").equals(d.id).sortBy("pos")));
    const rows = all.map((l, pos) => ({ ...l, docId: target.id, pos, ...touched() }));
    await db.lines.bulkPut(rows);
    await db.tombstones.bulkPut(others.map((d) => ({ id: d.id, table: "docs" as const })));
    await db.docs.bulkDelete(others.map((d) => d.id));
    await db.files.bulkDelete(others.map((d) => d.id));
    const total = rows.reduce((s, l) => s + (l.total ?? 0), 0);
    await db.docs.update(target.id, { ...mergedMeta(docs), ...mergedPricing(docs), shortagesSeenAt: mergedShortagesSeenAt(docs), lineCount: rows.length, total: Math.round(total * 100) / 100, ...touched() });
  });
  notifyLocalChange();
  return target.id;
}

/**
 * 对货 (forma antigua): guarda el TOTAL que ha llegado y marca la línea como comprobada (o la desmarca con null).
 * La app usa addCount / uncheckLine; esto queda para lo que aún trabaja con totales.
 */
export async function checkLine(lineId: string, received: number | null, by = "", salePrice?: number | null): Promise<void> {
  await db.lines.update(lineId, {
    ...(salePrice !== undefined ? { salePrice } : {}),
    received: received == null ? 0 : Math.max(0, received),
    checkedAt: received == null ? null : Date.now(),
    checkedBy: received == null ? null : by.trim() || null,
    checkDirty: 1,
    ...touched(),
  });
  notifyLocalChange();
}

/** Producto de la caja con ese código; si es el de la caja grande (14 cifras), el de la unidad. */
export async function catalogProduct(code: string): Promise<CatalogProduct | undefined> {
  const key = barcodeKey(code);
  const unidad = unitBarcode(code);
  return (key ? await db.catalog.get(key) : undefined) ?? (unidad ? await db.catalog.get(barcodeKey(unidad)) : undefined);
}

/** Vuelve a calcular lo comprobado de unas líneas a partir de su lista de sumas (las que no tienen lista no se tocan). */
export async function recomputeFromCounts(lineIds: Iterable<string>): Promise<void> {
  await db.transaction("rw", db.lines, db.counts, async () => {
    for (const id of new Set(lineIds)) {
      const events = await db.counts.where("lineId").equals(id).toArray();
      if (events.length === 0) continue;
      const line = await db.lines.get(id);
      if (!line) continue;
      const sum = summarize(events);
      if (sum.received !== line.received || (sum.checkedAt ?? null) !== (line.checkedAt ?? null) || (sum.checkedBy ?? null) !== (line.checkedBy ?? null))
        await db.lines.update(id, { received: sum.received, checkedAt: sum.checkedAt, checkedBy: sum.checkedBy });
    }
  });
}

/** ¿Queda algo contado en estas líneas sin subir a la base de datos compartida? */
export const countsPending = async (lineIds: string[]): Promise<boolean> => (await db.counts.where("lineId").anyOf(lineIds).toArray()).some((c) => c.dirty);

/** Añade una fila a la lista de sumas de una línea (dentro de una transacción con lines y counts). */
async function addCountEvent(line: DocLine, event: Omit<CountEvent, "id" | "lineId" | "at" | "dirty">) {
  // Lo que ya estaba contado antes de usar la lista pasa a ser la primera fila, con el mismo
  // identificador en todos los móviles (y en la base de datos), así no se cuenta dos veces.
  const hasEvents = (await db.counts.where("lineId").equals(line.id).count()) > 0;
  if (!hasEvents && !line.fromList && line.checkedAt && line.received) {
    await db.counts.put({ id: baseCountId(line.id), lineId: line.id, kind: "sumar", qty: line.received, at: line.checkedAt, by: line.checkedBy ?? null, dirty: 1 });
  }
  // Un momento siempre posterior a los de la lista (por si el reloj del móvil va atrasado)
  const latest = (await db.counts.where("lineId").equals(line.id).toArray()).reduce((m, e) => Math.max(m, e.at), 0);
  await db.counts.add({ ...event, id: uuid(), lineId: line.id, at: Math.max(Date.now(), latest + 1), dirty: 1 });
}

/**
 * 对货: suma (o resta, si es negativo) lo que ha contado esta persona. Varios móviles a la vez
 * suman entre sí. Devuelve el total nuevo de la línea en este móvil.
 */
export async function addCount(lineId: string, delta: number, by = "", salePrice?: number | null): Promise<number> {
  await db.transaction("rw", db.lines, db.counts, async () => {
    const line = await db.lines.get(lineId);
    if (!line) throw new Error("Línea no encontrada");
    await addCountEvent(line, { kind: "sumar", qty: delta, by: by.trim() || null });
    if (salePrice !== undefined) await db.lines.update(lineId, { salePrice, ...touched() });
  });
  await recomputeFromCounts([lineId]);
  notifyLocalChange();
  return (await db.lines.get(lineId))?.received ?? 0;
}

/** 对货: quita la marca de comprobado (lo contado hasta ahora deja de contar, también en los demás móviles). */
export async function uncheckLine(lineId: string, by = ""): Promise<void> {
  await db.transaction("rw", db.lines, db.counts, async () => {
    const line = await db.lines.get(lineId);
    if (!line) throw new Error("Línea no encontrada");
    await addCountEvent(line, { kind: "quitar", qty: 0, by: by.trim() || null });
  });
  await recomputeFromCounts([lineId]);
  notifyLocalChange();
}

/** Línea editada: con id si ya existía en el albarán. */
export type EditedLine = NewLine & { id?: string };

/**
 * Editar un albarán ya guardado: actualiza las líneas que siguen (conservando lo
 * comprobado en 对货), añade las nuevas y borra las quitadas.
 */
export async function updateDocument(
  id: string,
  meta: Pick<DeliveryDoc, "supplier" | "number" | "date"> & Partial<Pick<DeliveryDoc, "pricesWithIva" | "ivaRate" | "discountOff">>,
  lines: EditedLine[],
): Promise<void> {
  await db.transaction("rw", [db.docs, db.lines, db.tombstones], async () => {
    const existing = await db.lines.where("docId").equals(id).toArray();
    const byId = new Map(existing.map((l) => [l.id, l]));
    const keep = new Set<string>();
    const changed: DocLine[] = [];
    let total = 0;
    lines.forEach((l, pos) => {
      const prev = l.id ? byId.get(l.id) : undefined;
      if (prev) keep.add(prev.id);
      const { id: _id, ...data } = l;
      void _id;
      total += l.total ?? 0;
      const key = l.ean ? barcodeKey(l.ean) : "";
      // Solo se marcan como cambiadas las líneas que de verdad han cambiado: así, al subir,
      // no se pisa lo que otro móvil haya hecho en las demás.
      if (prev && !lineDataChanged(prev, { ...data, pos, key })) return;
      changed.push({
        ...data,
        id: prev?.id ?? uuid(),
        docId: id,
        pos,
        key,
        // Lo comprobado (对货) se conserva tal cual; editar no lo cambia
        received: prev?.received ?? 0,
        checkedAt: prev?.checkedAt ?? null,
        checkedBy: prev?.checkedBy ?? null,
        checkDirty: prev?.checkDirty ?? 0,
        ...touched(),
      });
    });
    const removed = existing.filter((l) => !keep.has(l.id)).map((l) => l.id);
    await db.tombstones.bulkPut(removed.map((l) => ({ id: l, table: "lines" as const })));
    await db.lines.bulkDelete(removed);
    await db.lines.bulkPut(changed);
    await db.docs.update(id, { ...meta, lineCount: lines.length, total: Math.round(total * 100) / 100, ...touched() });
  });
  notifyLocalChange();
}

const LINE_DATA_FIELDS = ["pos", "key", "ean", "ref", "description", "qty", "price", "discount", "total", "salePrice", "iva", "recargo"] as const;

/** ¿Ha cambiado algo de la línea (sin contar lo comprobado en 对货)? */
function lineDataChanged(prev: DocLine, next: Partial<Pick<DocLine, (typeof LINE_DATA_FIELDS)[number]>>): boolean {
  return LINE_DATA_FIELDS.some((f) => (prev[f] ?? null) !== (next[f] ?? null));
}

export interface LineWithDoc extends DocLine {
  doc: DeliveryDoc | undefined;
}

/** Todas las líneas de albarán de un código, de la más reciente a la más antigua. */
export async function findLinesByCode(code: string): Promise<LineWithDoc[]> {
  const key = barcodeKey(code);
  let lines = await db.lines.where("key").equals(key).toArray();
  if (lines.length === 0) {
    // Por si se ha escrito la referencia del proveedor en lugar del código de barras
    lines = await db.lines.where("ref").equalsIgnoreCase(code.trim()).toArray();
  }
  const docs = await db.docs.bulkGet([...new Set(lines.map((l) => l.docId))]);
  const byId = new Map(docs.filter(Boolean).map((d) => [d!.id, d!]));
  return lines
    .map((l) => ({ ...l, doc: byId.get(l.docId) }))
    .sort((a, b) => (b.doc?.date || "").localeCompare(a.doc?.date || "") || (b.doc?.createdAt ?? 0) - (a.doc?.createdAt ?? 0));
}

export async function replaceCatalog(products: CatalogProduct[], fileName: string): Promise<void> {
  await db.transaction("rw", db.catalog, db.meta, async () => {
    await db.catalog.clear();
    await db.catalog.bulkPut(products);
    await db.meta.put({ key: "catalog", value: { fileName, importedAt: Date.now(), count: products.length, importId: uuid(), pushed: false } satisfies CatalogMeta });
  });
  notifyLocalChange();
}

export interface CatalogMeta {
  fileName: string;
  importedAt: number;
  count: number;
  /** Identifica cada importación para saber si otro móvil tiene una más nueva */
  importId: string;
  /** false = falta subirla a la base de datos compartida */
  pushed: boolean;
  /** Hora de la última actualización de precios/stock hecha por el agente de Bohao (la pone el agente) */
  updatedAt?: string;
  /** Última fila (updated_at del servidor) ya bajada a este móvil, para bajar después solo los cambios */
  mark?: string;
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}
