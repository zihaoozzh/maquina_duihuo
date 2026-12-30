/**
 * Sincronización entre el móvil (IndexedDB) y la base de datos compartida (Supabase).
 *
 * - La app siempre lee y escribe en el móvil, así funciona sin cobertura.
 * - Lo modificado aquí queda marcado (dirty) y se sube en cuanto hay conexión.
 * - Se bajan los cambios de los demás móviles cada poco tiempo.
 * - Si dos móviles cambian lo mismo, gana el último en subirlo. Excepto lo contado en 对货:
 *   cada cantidad es una fila de la lista de sumas (counts.ts) y los móviles suman entre sí.
 */
import { useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { db, getMeta, onLocalChange, recomputeFromCounts, touched, type CatalogMeta, type DeliveryDoc, type DocLine, type SavedMapping } from "./db";
import type { CountEvent } from "./counts";
import { BOX_PREFIX, type BoxCode } from "./boxCodes";
import { PRICE_RULE_KEY, type SavedPriceRule } from "./priceRule";
import { getClient, getUserId, isReady, subscribeCloud } from "./cloud";
import type { CatalogProduct } from "./catalog";
import { syncCommonSuppliers } from "./commonSuppliers";
import { addMissingSuppliers } from "./suppliers";
import { enviarApuntados } from "./bohaoAuto";

const BATCH = 500;
const PAGE = 1000;
/** Los borrados llevan los identificadores en la dirección web, que no puede ser muy larga: van de pocos en pocos */
const DELETE_BATCH = 100;
/** Margen al pedir cambios: transacciones que terminaron tarde con una hora anterior */
const OVERLAP_MS = 2 * 60 * 1000;

// ---------------------------------------------------------------------------
// Conversión de campos (móvil ↔ servidor)

type RemoteDoc = {
  id: string;
  supplier: string;
  number: string;
  date: string;
  file_name: string;
  source: string;
  created_at: number;
  line_count: number;
  total: number;
  /** Ruta del archivo original en Storage (ausente si la base de datos todavía no tiene la columna) */
  file_path?: string;
  deleted: boolean;
  updated_at?: string;
};

type RemoteLine = {
  id: string;
  doc_id: string;
  pos: number;
  key: string;
  ean: string;
  ref: string;
  description: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
  received?: number;
  checked_at?: number | null;
  checked_by?: string | null;
  /** PVP (columna nueva: puede no existir todavía en el servidor) */
  precio_venta?: number | null;
  iva?: number | null;
  recargo?: number | null;
  /** true = lo comprobado lo calcula el servidor con la lista de sumas (columna nueva: puede no existir) */
  con_lista?: boolean;
  deleted: boolean;
  updated_at?: string;
};

/** Una fila de la lista de sumas de 对货 (tabla `recuentos`, ver counts.ts) */
type RemoteCount = {
  id: string;
  line_id: string;
  tipo: "sumar" | "quitar";
  cantidad: number;
  en: number;
  por: string | null;
  updated_at?: string;
};

export const countToRemote = (c: CountEvent): RemoteCount => ({ id: c.id, line_id: c.lineId, tipo: c.kind, cantidad: c.qty, en: c.at, por: c.by ?? null });
export const countFromRemote = (r: RemoteCount): CountEvent => ({ id: r.id, lineId: r.line_id, kind: r.tipo === "quitar" ? "quitar" : "sumar", qty: Number(r.cantidad), at: Number(r.en), by: r.por ?? null, dirty: 0 });

/** Ajustes de precios de cada albarán: van en la tabla `meta` (clave `docopts:<id>`), que ya existe
 *  en todas las tiendas, así que no hace falta cambiar la base de datos. */
const OPTS_PREFIX = "docopts:"; // también si se quitó el aviso «No llegó todo» (shortagesSeenAt)
type DocOpts = Pick<DeliveryDoc, "pricesWithIva" | "ivaRate" | "discountOff" | "shortagesSeenAt"> & { bohaoId?: number | null };
export const docOptsOf = (d: DeliveryDoc): Required<DocOpts> => ({
  bohaoId: d.bohaoId ?? null,
  pricesWithIva: !!d.pricesWithIva,
  ivaRate: d.ivaRate ?? 21,
  discountOff: !!d.discountOff,
  shortagesSeenAt: d.shortagesSeenAt ?? null,
});
const optsFromRemote = (v: unknown): DocOpts => {
  const o = (v ?? {}) as Partial<DocOpts>;
  return { bohaoId: typeof o.bohaoId === "number" ? o.bohaoId : null, pricesWithIva: !!o.pricesWithIva, ivaRate: typeof o.ivaRate === "number" ? o.ivaRate : 21, discountOff: !!o.discountOff, shortagesSeenAt: typeof o.shortagesSeenAt === "number" ? o.shortagesSeenAt : null };
};

const num = (v: unknown): number | null => (v == null ? null : Number(v));

export const docToRemote = (d: DeliveryDoc): RemoteDoc => ({
  id: d.id,
  supplier: d.supplier,
  number: d.number,
  date: d.date,
  file_name: d.fileName,
  source: d.source,
  created_at: d.createdAt,
  line_count: d.lineCount,
  total: d.total,
  // Solo si ya se conoce: así un móvil que aún no lo sabe no lo borra al subir el albarán
  ...(d.filePath ? { file_path: d.filePath } : {}),
  deleted: false,
});

export const docFromRemote = (r: RemoteDoc): DeliveryDoc => ({
  id: r.id,
  supplier: r.supplier,
  number: r.number,
  date: r.date,
  fileName: r.file_name,
  source: r.source as DeliveryDoc["source"],
  createdAt: Number(r.created_at),
  lineCount: r.line_count,
  total: Number(r.total),
  ...(r.file_path ? { filePath: r.file_path } : {}),
  dirty: 0,
});

/**
 * Línea para subir. Lo comprobado en 对货 (received / checked_at) solo se envía si ha cambiado
 * en este móvil (checkDirty): si no, editar la descripción aquí pisaría el recuento que otro
 * móvil acaba de hacer. En una línea nueva, el servidor pone sus valores por defecto (0 / null).
 */
/** ¿Existe la columna precio_venta en el servidor? Se desactiva sola si el servidor responde que no. */
let pvpColumn = true;
/** Idem para las columnas iva y recargo (impuestos por línea) */
let taxColumns = true;

export const lineToRemote = (l: DocLine): RemoteLine => {
  const r = lineToRemoteFull(l);
  if (!l.checkDirty) {
    delete r.received;
    delete r.checked_at;
    delete r.checked_by;
  }
  return r;
};

const lineToRemoteFull = (l: DocLine): RemoteLine => ({
  id: l.id,
  doc_id: l.docId,
  pos: l.pos,
  key: l.key,
  ean: l.ean,
  ref: l.ref,
  description: l.description,
  qty: l.qty,
  price: l.price,
  discount: l.discount,
  total: l.total,
  received: l.received,
  checked_at: l.checkedAt ?? null,
  checked_by: l.checkedBy ?? null,
  ...(pvpColumn ? { precio_venta: l.salePrice ?? null } : {}),
  ...(taxColumns ? { iva: l.iva ?? null, recargo: l.recargo ?? null } : {}),
  deleted: false,
});

export const lineFromRemote = (r: RemoteLine): DocLine => ({
  ...(r.precio_venta !== undefined ? { salePrice: num(r.precio_venta) } : {}),
  ...(r.iva !== undefined ? { iva: num(r.iva), recargo: num(r.recargo) } : {}),
  id: r.id,
  docId: r.doc_id,
  pos: r.pos,
  key: r.key,
  ean: r.ean,
  ref: r.ref,
  description: r.description,
  qty: num(r.qty),
  price: num(r.price),
  discount: num(r.discount),
  total: num(r.total),
  received: Number(r.received ?? 0),
  checkedAt: r.checked_at == null ? null : Number(r.checked_at),
  checkedBy: r.checked_by ?? null,
  ...(r.con_lista ? { fromList: true } : {}),
  dirty: 0,
});

// ---------------------------------------------------------------------------
// Estado visible en la app

export type SyncState = { status: "off" | "idle" | "syncing" | "error"; lastSync: number | null; error: string };
let state: SyncState = { status: "off", lastSync: null, error: "" };
const listeners = new Set<() => void>();
function setState(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}
export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

// ---------------------------------------------------------------------------
// Subir

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

/** Sube líneas; si el servidor aún no tiene la columna del PVP, sube lo demás sin ella. */
async function upsertLines(sb: SupabaseClient, rows: DocLine[]) {
  let res = await sb.from("lines").upsert(rows.map(lineToRemote));
  if (res.error && pvpColumn && /precio_venta/i.test(res.error.message)) {
    pvpColumn = false;
    res = await sb.from("lines").upsert(rows.map(lineToRemote));
  }
  if (res.error && taxColumns && /\b(iva|recargo)\b/i.test(res.error.message)) {
    taxColumns = false;
    res = await sb.from("lines").upsert(rows.map(lineToRemote));
  }
  check(res);
}

/** Quita la marca de pendiente solo si el registro no ha vuelto a cambiar mientras se subía. */
async function clearDirty(table: typeof db.docs | typeof db.lines, sent: { id: string; rev?: number }[]) {
  await db.transaction("rw", table, async () => {
    for (const s of sent) {
      const cur = await table.get(s.id);
      if (cur && cur.rev === s.rev) await table.update(s.id, table === db.lines ? { dirty: 0, checkDirty: 0 } : { dirty: 0 });
    }
  });
}

async function pushDocsAndLines(sb: SupabaseClient) {
  // Borrados
  const tombs = await db.tombstones.toArray();
  for (const table of ["docs", "lines"] as const) {
    const ids = tombs.filter((t) => t.table === table).map((t) => t.id);
    for (let i = 0; i < ids.length; i += DELETE_BATCH) {
      const chunk = ids.slice(i, i + DELETE_BATCH);
      check(await sb.from(table).update({ deleted: true }).in("id", chunk));
      await db.tombstones.bulkDelete(chunk);
    }
  }

  // Albaranes (antes que sus líneas)
  const docs = await db.docs.where("dirty").equals(1).toArray();
  for (let i = 0; i < docs.length; i += BATCH) {
    const chunk = docs.slice(i, i + BATCH);
    check(await sb.from("docs").upsert(chunk.map(docToRemote)));
    check(await sb.from("meta").upsert(chunk.map((d) => ({ key: OPTS_PREFIX + d.id, value: docOptsOf(d) })), { onConflict: "shop_id,key" }));
    await clearDirty(db.docs, chunk);
  }

  await pushLines(sb);
}

async function pushLines(sb: SupabaseClient) {
  const lines = await db.lines.where("dirty").equals(1).toArray();
  for (let i = 0; i < lines.length; i += BATCH) {
    const chunk = lines.slice(i, i + BATCH);
    // Se suben por separado las que llevan recuento y las que no: en una misma petición todas
    // las filas deben tener las mismas columnas.
    const withCheck = chunk.filter((l) => l.checkDirty);
    const withoutCheck = chunk.filter((l) => !l.checkDirty);
    if (withCheck.length) await upsertLines(sb, withCheck);
    if (withoutCheck.length) await upsertLines(sb, withoutCheck);
    await clearDirty(db.lines, chunk);
  }
}

/**
 * ¿Existe la tabla de la lista de sumas en el servidor? Se desactiva sola si el servidor responde que no, y se vuelve a
 * mirar en cada sincronización: al aplicar la migración, los móviles que tengan la app abierta empiezan a usarla solos.
 */
let countsTable = true;
const missingCountsTable = (msg: string) => /recuentos/i.test(msg) && /(does not exist|not find|schema cache|no existe)/i.test(msg);

/**
 * Sube la lista de sumas de 对货 (después de las líneas). Cada fila tiene su identificador: si se
 * reintenta tras un corte, el servidor la ignora (no suma dos veces).
 * Si el servidor todavía no tiene la tabla (migración sin aplicar), la app funciona como antes:
 * el total de cada línea se sube como siempre y la lista de este móvil se descarta.
 */
async function pushCounts(sb: SupabaseClient) {
  const pending = await db.counts.where("dirty").equals(1).toArray();
  if (pending.length === 0) return;
  if (countsTable) {
    for (let i = 0; i < pending.length; i += BATCH) {
      const chunk = pending.slice(i, i + BATCH);
      const res = await sb.from("recuentos").upsert(chunk.map(countToRemote), { onConflict: "id", ignoreDuplicates: true });
      if (res.error && missingCountsTable(res.error.message)) {
        countsTable = false;
        break;
      }
      check(res);
      await db.counts.bulkUpdate(chunk.map((c) => ({ key: c.id, changes: { dirty: 0 } })));
    }
    if (countsTable) return;
  }
  // Sin tabla: se sube el total de cada línea (como antes) y se olvida la lista de este móvil
  const lineIds = [...new Set(pending.map((c) => c.lineId))];
  await db.transaction("rw", db.lines, db.counts, async () => {
    await db.counts.where("lineId").anyOf(lineIds).delete();
    for (const id of lineIds) if (await db.lines.get(id)) await db.lines.update(id, { checkDirty: 1, ...touched() });
  });
  await pushLines(sb);
}

async function push(sb: SupabaseClient) {
  await pushDocsAndLines(sb);
  await pushCounts(sb);

  await pushMappings(sb);
  await pushBoxCodes(sb);
  await pushPriceRule(sb);

  // Productos de la caja (importación de Bohao hecha en este móvil)
  const cat = await getMeta<CatalogMeta>("catalog");
  if (cat && cat.importId && !cat.pushed) {
    const products = await db.catalog.toArray();
    for (let i = 0; i < products.length; i += BATCH) {
      const chunk = products.slice(i, i + BATCH).map((p) => ({ ...p, import_id: cat.importId }));
      check(await sb.from("catalog").upsert(chunk, { onConflict: "shop_id,key" }));
    }
    check(await sb.from("catalog").delete().neq("import_id", cat.importId));
    const { pushed: _pushed, ...value } = cat;
    void _pushed;
    check(await sb.from("meta").upsert({ key: "catalog", value }, { onConflict: "shop_id,key" }));
    // Solo si sigue siendo la misma importación
    const now = await getMeta<CatalogMeta>("catalog");
    if (now?.importId === cat.importId) await db.meta.put({ key: "catalog", value: { ...cat, pushed: true } });
  }
}

// ---------------------------------------------------------------------------
// Archivos originales de los albaranes (Supabase Storage)

export const FILES_BUCKET = "albaranes";

/** Tamaño máximo que admite la nube. Un archivo mayor se queda en este dispositivo (el albarán sí se sube). */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Ruta en el bucket: <id de la tienda>/<id del albarán>/<nombre del archivo> */
export function filePathFor(shopId: string, docId: string, name: string): string {
  const clean = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "albaran";
  return `${shopId}/${docId}/${clean}`;
}

async function pushFiles(sb: SupabaseClient) {
  const shop = getUserId();
  if (!shop) return;
  let failed = "";
  // De uno en uno, sin cargar todos los archivos en memoria a la vez
  for (const docId of await db.files.toCollection().primaryKeys()) {
    const f = await db.files.get(docId);
    if (!f || f.blob.size > MAX_FILE_BYTES) continue;
    const doc = await db.docs.get(f.docId);
    if (!doc || doc.dirty) continue; // primero tiene que estar subido el albarán
    const path = filePathFor(shop, f.docId, f.name);
    const up = await sb.storage.from(FILES_BUCKET).upload(path, f.blob, { contentType: f.type, upsert: true });
    if (up.error) {
      failed = up.error.message; // se sigue con los demás
      continue;
    }
    check(await sb.from("docs").update({ file_path: path }).eq("id", f.docId));
    await db.transaction("rw", db.docs, db.files, async () => {
      await db.docs.update(f.docId, { filePath: path });
      await db.files.delete(f.docId); // ya está en la nube: se libera espacio en el móvil
    });
  }
  if (failed) throw new Error(failed);
}

/** Abre el archivo original: el del móvil si aún no se ha subido, o el de la nube. */
export async function originalFileUrl(doc: DeliveryDoc): Promise<string | null> {
  const local = await db.files.get(doc.id);
  if (local) return URL.createObjectURL(local.blob);
  const sb = getClient();
  if (!doc.filePath || !sb || !isReady()) return null;
  const res = await sb.storage.from(FILES_BUCKET).createSignedUrl(doc.filePath, 120);
  if (res.error) throw new Error(res.error.message);
  return res.data.signedUrl;
}

// ---------------------------------------------------------------------------
// Columnas recordadas de cada proveedor (se guardan en la tabla meta como «mapping:<clave>»)

const MAPPING_PREFIX = "mapping:";

async function pushMappings(sb: SupabaseClient) {
  const dirty = await db.mappings.where("dirty").equals(1).toArray();
  if (dirty.length === 0) return;
  check(
    await sb.from("meta").upsert(
      dirty.map((m) => ({ key: MAPPING_PREFIX + m.key, value: { supplier: m.supplier, mapping: m.mapping, updatedAt: m.updatedAt, ...(m.forgotten ? { forgotten: true } : {}) } })),
      { onConflict: "shop_id,key" },
    ),
  );
  await db.transaction("rw", db.mappings, async () => {
    for (const m of dirty) {
      const cur = await db.mappings.get(m.key);
      if (cur && cur.updatedAt === m.updatedAt) await db.mappings.update(m.key, { dirty: 0 });
    }
  });
}

async function pullMappings(sb: SupabaseClient) {
  const rows: { key: string; value: Omit<SavedMapping, "key" | "dirty"> }[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = check(await sb.from("meta").select("key,value").like("key", `${MAPPING_PREFIX}%`).order("key", { ascending: true }).range(from, from + PAGE - 1)) as typeof rows;
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  await db.transaction("rw", db.mappings, async () => {
    for (const r of rows) {
      const key = r.key.slice(MAPPING_PREFIX.length);
      const local = await db.mappings.get(key);
      // Gana el más reciente; lo cambiado aquí y sin subir no se pisa
      if (local && (local.dirty || local.updatedAt >= r.value.updatedAt)) continue;
      await db.mappings.put({ key, supplier: r.value.supplier, mapping: r.value.mapping, updatedAt: r.value.updatedAt, ...(r.value.forgotten ? { forgotten: true } : {}), dirty: 0 });
    }
  });
}

/** Los proveedores nuevos de Bohao (los sube el agente de la caja) se añaden solos a los de la tienda. */
async function pullBohaoSuppliers(sb: SupabaseClient) {
  const mark = await getMeta<string>("bohaoSuppliersAt");
  let q = sb.from("meta").select("value,updated_at").eq("key", "bohao_proveedores");
  if (mark) q = q.gt("updated_at", mark); // sin cambios desde la última vez: no se baja nada
  const [row] = check(await q) as { value: { list?: Parameters<typeof addMissingSuppliers>[0] } | null; updated_at: string }[];
  if (!row) return;
  await addMissingSuppliers((row.value?.list ?? []).filter((p) => typeof p.id === "number"));
  await db.meta.put({ key: "bohaoSuppliersAt", value: row.updated_at });
}

// ---------------------------------------------------------------------------
// Códigos recordados con «Es este producto» (tabla meta, «boxcode:<código>»; ver boxCodes.ts)

async function pushBoxCodes(sb: SupabaseClient) {
  const dirty = (await db.meta.where("key").startsWith(BOX_PREFIX).toArray()).filter((r) => (r.value as BoxCode).dirty);
  for (let i = 0; i < dirty.length; i += BATCH) {
    const chunk = dirty.slice(i, i + BATCH);
    const rows = chunk.map((r) => {
      const { dirty: _dirty, rev: _rev, ...value } = r.value as BoxCode;
      void _dirty;
      void _rev;
      return { key: r.key, value };
    });
    check(await sb.from("meta").upsert(rows, { onConflict: "shop_id,key" }));
    await db.transaction("rw", db.meta, async () => {
      for (const r of chunk) {
        const cur = (await db.meta.get(r.key))?.value as BoxCode | undefined;
        // Solo si no ha vuelto a cambiar mientras se subía
        if (cur && cur.rev === (r.value as BoxCode).rev) await db.meta.put({ key: r.key, value: { ...cur, dirty: 0 } });
      }
    });
  }
}

async function pullBoxCodes(sb: SupabaseClient) {
  const rows: { key: string; value: BoxCode }[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = check(await sb.from("meta").select("key,value").like("key", `${BOX_PREFIX}%`).order("key", { ascending: true }).range(from, from + PAGE - 1)) as { key: string; value: BoxCode }[];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  if (rows.length === 0) return;
  await db.transaction("rw", db.meta, async () => {
    const local = await db.meta.bulkGet(rows.map((r) => r.key));
    // Lo cambiado aquí y sin subir no se pisa: se subirá y ganará
    await db.meta.bulkPut(rows.filter((_, i) => !(local[i]?.value as BoxCode | undefined)?.dirty).map((r) => ({ key: r.key, value: r.value })));
  });
}

// ---------------------------------------------------------------------------
// Cómo guarda la tienda el precio de compra (tabla meta, «precio_compra»; ver priceRule.ts)

async function pushPriceRule(sb: SupabaseClient) {
  const saved = await getMeta<SavedPriceRule>(PRICE_RULE_KEY);
  if (!saved?.dirty) return;
  check(await sb.from("meta").upsert([{ key: PRICE_RULE_KEY, value: { rule: saved.rule } }], { onConflict: "shop_id,key" }));
  await db.transaction("rw", db.meta, async () => {
    const cur = await getMeta<SavedPriceRule>(PRICE_RULE_KEY);
    // Solo si no ha vuelto a cambiar mientras se subía
    if (cur?.rev === saved.rev) await db.meta.put({ key: PRICE_RULE_KEY, value: { rule: saved.rule } });
  });
}

async function pullPriceRule(sb: SupabaseClient) {
  const row = check(await sb.from("meta").select("value").eq("key", PRICE_RULE_KEY).maybeSingle()) as { value: SavedPriceRule } | null;
  if (!row) return;
  await db.transaction("rw", db.meta, async () => {
    // Lo cambiado aquí y sin subir no se pisa: se subirá y ganará
    if (!(await getMeta<SavedPriceRule>(PRICE_RULE_KEY))?.dirty) await db.meta.put({ key: PRICE_RULE_KEY, value: { rule: row.value.rule } });
  });
}

// ---------------------------------------------------------------------------
// Bajar

async function fetchSince<T extends { updated_at?: string }>(sb: SupabaseClient, table: string, since: string | null): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select("*").order("updated_at", { ascending: true }).order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (since) q = q.gt("updated_at", new Date(new Date(since).getTime() - OVERLAP_MS).toISOString());
    const rows = check(await q) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const maxUpdated = (rows: { updated_at?: string }[], prev: string | null) =>
  rows.reduce<string | null>((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), prev);

async function pull(sb: SupabaseClient) {
  const marks = (await getMeta<{ docs: string | null; lines: string | null; counts?: string | null }>("pulledAt")) ?? { docs: null, lines: null, counts: null };

  const remoteDocs = await fetchSince<RemoteDoc>(sb, "docs", marks.docs);
  const remoteLines = await fetchSince<RemoteLine>(sb, "lines", marks.lines);
  // Lista de sumas de 对货 (si el servidor ya tiene la tabla)
  let remoteCounts: RemoteCount[] = [];
  if (countsTable) {
    try {
      remoteCounts = await fetchSince<RemoteCount>(sb, "recuentos", marks.counts ?? null);
    } catch (e) {
      if (!(e instanceof Error && missingCountsTable(e.message))) throw e;
      countsTable = false;
    }
  }

  await db.transaction("rw", [db.docs, db.lines, db.tombstones], async () => {
    for (const r of remoteDocs) {
      const local = await db.docs.get(r.id);
      if (r.deleted) {
        if (local) await db.docs.delete(r.id);
        continue;
      }
      if (local?.dirty) continue; // lo de este móvil se subirá y ganará
      if (await db.tombstones.get(r.id)) continue;
      await db.docs.put({ ...docFromRemote(r), ...(local ? { pricesWithIva: local.pricesWithIva, ivaRate: local.ivaRate, discountOff: local.discountOff, bohaoId: local.bohaoId, shortagesSeenAt: local.shortagesSeenAt } : {}) });
    }
    for (const r of remoteLines) {
      const local = await db.lines.get(r.id);
      if (r.deleted) {
        if (local) await db.lines.delete(r.id);
        continue;
      }
      if (local?.dirty) continue;
      if (await db.tombstones.get(r.id)) continue;
      const fresh = lineFromRemote(r);
      // Si el servidor no trae el PVP (columna aún no creada), se conserva el de este móvil
      if (r.precio_venta === undefined && local?.salePrice != null) fresh.salePrice = local.salePrice;
      // Igual con el IVA y el recargo por línea (columnas aún no creadas)
      if (r.iva === undefined && local?.iva != null) Object.assign(fresh, { iva: local.iva, recargo: local.recargo ?? null });
      await db.lines.put(fresh);
    }
  });
  // Ajustes de precios de los albaranes (IVA, descuento): se bajan todos (uno por albarán, muy pocos datos)
  const optRows: { key: string; value: unknown }[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = check(await sb.from("meta").select("key,value").like("key", `${OPTS_PREFIX}%`).order("key", { ascending: true }).range(from, from + PAGE - 1)) as { key: string; value: unknown }[];
    optRows.push(...rows);
    if (rows.length < PAGE) break;
  }
  if (optRows.length) {
    await db.transaction("rw", db.docs, async () => {
      for (const r of optRows) {
        const local = await db.docs.get(r.key.slice(OPTS_PREFIX.length));
        if (!local || local.dirty) continue; // lo de este móvil se subirá y ganará
        const o = optsFromRemote(r.value);
        if (o.pricesWithIva !== !!local.pricesWithIva || o.ivaRate !== (local.ivaRate ?? 21) || o.discountOff !== !!local.discountOff || (o.bohaoId ?? null) !== (local.bohaoId ?? null) || (o.shortagesSeenAt ?? null) !== (local.shortagesSeenAt ?? null)) await db.docs.update(local.id, o);
      }
    });
  }
  if (remoteCounts.length) {
    await db.transaction("rw", db.counts, async () => {
      // Las filas no cambian nunca: las que ya hay aquí se quedan como están
      const have = new Set((await db.counts.bulkGet(remoteCounts.map((c) => c.id))).filter(Boolean).map((c) => c!.id));
      await db.counts.bulkPut(remoteCounts.filter((c) => !have.has(c.id)).map(countFromRemote));
    });
  }
  // Lo comprobado de cada línea sale de su lista de sumas (lo que trae la línea del servidor puede ir por detrás)
  await recomputeFromCounts([...remoteLines.map((r) => r.id), ...remoteCounts.map((c) => c.line_id)]);
  await db.meta.put({
    key: "pulledAt",
    value: { docs: maxUpdated(remoteDocs, marks.docs), lines: maxUpdated(remoteLines, marks.lines), counts: maxUpdated(remoteCounts, marks.counts ?? null) },
  });

  await pullMappings(sb);
  await pullBohaoSuppliers(sb); // después de lo recordado, para no repetir los que ya están
  await syncCommonSuppliers(sb); // nombres de proveedor de las demás tiendas
  await pullBoxCodes(sb);
  await pullPriceRule(sb);

  // Productos de la caja: si otro móvil (o el agente de Bohao) ha subido un catálogo más nuevo, bajarlo
  const metaRow = check(await sb.from("meta").select("value").eq("key", "catalog").maybeSingle()) as { value: Omit<CatalogMeta, "pushed"> } | null;
  const remoteCat = metaRow?.value;
  const localCat = await getMeta<CatalogMeta>("catalog");
  if (remoteCat?.importId && (localCat?.pushed ?? true)) {
    if (remoteCat.importId !== localCat?.importId) {
      await pullCatalogFull(sb, remoteCat);
    } else if (remoteCat.updatedAt && remoteCat.updatedAt !== localCat?.updatedAt) {
      // Mismo catálogo con cambios (el agente de Bohao actualiza precios sin cambiar de importación): bajar solo lo nuevo
      const ok = await pullCatalogChanges(sb, remoteCat, localCat!);
      if (!ok) await pullCatalogFull(sb, remoteCat);
    }
  }
}

const maxMark = (rows: { updated_at?: string }[], prev?: string) =>
  rows.reduce((m, r) => (r.updated_at && (!m || r.updated_at > m) ? r.updated_at : m), prev ?? "") || undefined;

async function pullCatalogFull(sb: SupabaseClient, remoteCat: Omit<CatalogMeta, "pushed">): Promise<void> {
  const products: CatalogProduct[] = [];
  let mark: string | undefined;
  for (let from = 0; ; from += PAGE) {
    const rows = check(
      await sb.from("catalog").select("key,ean,name,pvp,cost,stock,ref,updated_at").eq("import_id", remoteCat.importId).order("key").range(from, from + PAGE - 1),
    ) as (CatalogProduct & { updated_at?: string })[];
    mark = maxMark(rows, mark);
    products.push(...rows.map(({ updated_at: _u, ...p }) => ({ ...p, pvp: num(p.pvp), cost: num(p.cost), stock: num(p.stock) })));
    if (rows.length < PAGE) break;
  }
  await db.transaction("rw", db.catalog, db.meta, async () => {
    const current = await getMeta<CatalogMeta>("catalog");
    if (current && current.pushed === false) return; // se ha importado otro aquí mientras tanto
    await db.catalog.clear();
    await db.catalog.bulkPut(products);
    await db.meta.put({ key: "catalog", value: { ...remoteCat, pushed: true, mark } });
  });
}

/** Baja solo las filas cambiadas desde la última vez. Devuelve false si hay que bajar todo (p. ej. se borraron productos). */
async function pullCatalogChanges(sb: SupabaseClient, remoteCat: Omit<CatalogMeta, "pushed">, localCat: CatalogMeta): Promise<boolean> {
  if (!localCat.mark) return false;
  // El agente avisa en `meta` (updatedAt) solo cuando termina de subir, así que no hay filas a medias
  const since = localCat.mark;
  const changed: (CatalogProduct & { updated_at?: string })[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = check(
      await sb.from("catalog").select("key,ean,name,pvp,cost,stock,ref,updated_at").eq("import_id", remoteCat.importId).gt("updated_at", since).order("updated_at").order("key").range(from, from + PAGE - 1),
    ) as (CatalogProduct & { updated_at?: string })[];
    changed.push(...rows);
    if (rows.length < PAGE) break;
  }
  let result = true;
  await db.transaction("rw", db.catalog, db.meta, async () => {
    const current = await getMeta<CatalogMeta>("catalog");
    if (!current || current.pushed === false || current.importId !== remoteCat.importId) {
      result = true; // ha cambiado algo mientras tanto: no tocar
      return;
    }
    await db.catalog.bulkPut(changed.map(({ updated_at: _u, ...p }) => ({ ...p, pvp: num(p.pvp), cost: num(p.cost), stock: num(p.stock) })));
    // Si el número de productos no coincide con el de la tienda, hubo borrados o altas que no se ven así: bajar todo
    if ((await db.catalog.count()) !== remoteCat.count) {
      result = false;
      return;
    }
    await db.meta.put({ key: "catalog", value: { ...remoteCat, pushed: true, mark: maxMark(changed, current.mark) } });
  });
  return result;
}

// ---------------------------------------------------------------------------
// Cada cuenta es una tienda: si en este móvil entra otra cuenta, lo guardado de la anterior se borra
// (si no, se subiría a la tienda equivocada).

/** Devuelve true si se han borrado los datos locales por un cambio de cuenta. */
export async function ensureAccount(): Promise<boolean> {
  const id = getUserId();
  if (!id) return false;
  const stored = await getMeta<string>("accountId");
  if (stored === id) return false;
  // Sin cuenta guardada (móvil que ya se usaba antes de este cambio): se adopta sin borrar
  if (!stored) {
    await db.meta.put({ key: "accountId", value: id });
    return false;
  }
  await db.transaction("rw", [db.docs, db.lines, db.catalog, db.tombstones, db.meta, db.files, db.mappings, db.counts], async () => {
    await Promise.all([db.docs.clear(), db.lines.clear(), db.catalog.clear(), db.tombstones.clear(), db.meta.clear(), db.files.clear(), db.mappings.clear(), db.counts.clear()]);
    await db.meta.put({ key: "accountId", value: id });
  });
  return true;
}

// ---------------------------------------------------------------------------
// Bucle

let running: Promise<void> | null = null;
let again = false;

export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const sb = getClient();
      if (!sb || !isReady()) {
        setState({ status: "off" });
        return;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setState({ status: "error", error: "Sin conexión" });
        return;
      }
      setState({ status: "syncing", error: "" });
      try {
        await ensureAccount();
        countsTable = true;
        await push(sb);
        await pull(sb);
        // Lo último: si un archivo no se puede subir, los albaranes ya han subido y bajado igual
        await pushFiles(sb);
        setState({ status: "idle", lastSync: Date.now() });
        void enviarApuntados(); // albaranes terminados que esperaban a que subiera lo contado
      } catch (e) {
        console.error(e);
        setState({ status: "error", error: e instanceof Error ? e.message : String(e) });
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 1500);
  };
  onLocalChange(soon);
  // Al iniciar sesión o cambiar la configuración
  let wasReady = isReady();
  subscribeCloud(() => {
    const ready = isReady();
    if (ready !== wasReady) {
      wasReady = ready;
      if (ready) void ensureAccount().then(soon);
      else setState({ status: "off" });
    }
  });
  window.addEventListener("online", soon);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && soon());
  setInterval(() => document.visibilityState === "visible" && void syncNow(), 30_000);
  soon();
}
