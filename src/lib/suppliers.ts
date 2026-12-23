/**
 * Proveedores: lo que la tienda tiene guardado de cada proveedor (qué columna es cada dato en su
 * Excel, si sus precios llevan IVA, qué filas no son productos…). Así, al importar un albarán de un
 * proveedor conocido, sale bien a la primera y sin IA.
 *
 * No es una tabla nueva: se apoya en lo recordado al importar (tabla `mappings` del móvil, que se
 * sincroniza con la tabla `meta` de Supabase como «mapping:<clave>»). Un proveedor puede tener varias
 * claves: la de sus títulos de Excel (h:…), la de su nombre (p:…) y la de sus PDF y fotos (doc:p:…).
 */
import { db, notifyLocalChange, type DeliveryDoc, type SavedMapping } from "./db";
import { supplierKey, type ExcelMapping } from "./excelMapping";
import { docKey } from "./mappings";

export interface Supplier {
  /** Identificador estable: la clave del nombre (p:…) o, si no tiene nombre, la de sus títulos */
  id: string;
  name: string;
  /** Todas las claves guardadas de este proveedor */
  keys: string[];
  /** Lo recordado de su Excel (columnas, IVA, filas quitadas) */
  excel?: SavedMapping;
  /** Lo recordado de sus PDF y fotos (IVA y filas quitadas) */
  doc?: SavedMapping;
  updatedAt: number;
  /** Albaranes guardados de este proveedor */
  docCount: number;
  /** Proveedor de Bohao enlazado (número EmpresaID) */
  bohaoId?: number;
  bohaoName?: string;
}

/** Mapeo vacío para un proveedor creado a mano (las columnas se detectan solas la primera vez). */
export const emptyMapping = (): ExcelMapping => ({ sheet: "", headerRow: -1, columns: {}, pricesWithIva: false, ivaRate: 21, ivaMode: "auto" });

/** ¿Se ha creado a mano, sin un Excel de ejemplo? (no se sabe en qué fila están los títulos) */
export const isManual = (m: ExcelMapping) => m.sheet === "";

const groupId = (m: SavedMapping) => supplierKey(m.supplier) || m.key.replace(/^doc:/, "");

/** Agrupa lo recordado por proveedor (solo lo que no se ha olvidado). */
export function groupSuppliers(saved: SavedMapping[], docs: Pick<DeliveryDoc, "supplier">[] = []): Supplier[] {
  const counts = new Map<string, number>();
  for (const d of docs) {
    const k = supplierKey(d.supplier);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const groups = new Map<string, Supplier>();
  for (const m of saved) {
    if (m.forgotten) continue;
    const id = groupId(m);
    const g = groups.get(id) ?? { id, name: m.supplier, keys: [], updatedAt: 0, docCount: counts.get(id) ?? 0 };
    g.keys.push(m.key);
    const slot = m.key.startsWith("doc:") ? "doc" : "excel";
    if (!g[slot] || g[slot].updatedAt < m.updatedAt) g[slot] = m;
    if (m.updatedAt >= g.updatedAt) {
      g.updatedAt = m.updatedAt;
      if (m.supplier) g.name = m.supplier;
    }
    if (m.mapping.bohaoId != null && (g.bohaoId == null || m.updatedAt >= g.updatedAt)) {
      g.bohaoId = m.mapping.bohaoId;
      g.bohaoName = m.mapping.bohaoName;
    }
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listSuppliers(): Promise<Supplier[]> {
  const [saved, docs] = await Promise.all([db.mappings.toArray(), db.docs.toArray()]);
  return groupSuppliers(saved, docs);
}

export async function getSupplier(id: string): Promise<Supplier | undefined> {
  return (await listSuppliers()).find((s) => s.id === id);
}

/**
 * Guarda los cambios de un proveedor: nombre, lo de su Excel y lo de sus PDF/fotos.
 * Si cambia el nombre, la clave del nombre cambia también (la antigua se olvida en todos los móviles).
 * Devuelve el id nuevo.
 */
export async function updateSupplier(s: Supplier, patch: { name?: string; excel?: ExcelMapping; doc?: Partial<ExcelMapping> }): Promise<string> {
  const name = (patch.name ?? s.name).trim();
  const now = Date.now();
  const newSk = supplierKey(name);
  await db.transaction("rw", db.mappings, async () => {
    const rows: SavedMapping[] = [];
    const forget: string[] = [];
    for (const key of s.keys) {
      const cur = await db.mappings.get(key);
      if (!cur || cur.forgotten) continue;
      const isDoc = key.startsWith("doc:");
      const mapping = isDoc ? (patch.doc ? { ...cur.mapping, ...patch.doc } : cur.mapping) : (patch.excel ?? cur.mapping);
      // Las claves que dependen del nombre se cambian si cambia el nombre
      let newKey = key;
      if (key.startsWith("p:") && newSk) newKey = newSk;
      if (isDoc && newSk) newKey = docKey(name);
      if (newKey !== key) forget.push(key);
      rows.push({ key: newKey, supplier: name, mapping, updatedAt: now, dirty: 1 });
    }
    // Un proveedor solo con títulos de Excel también se puede encontrar por su nombre a partir de ahora
    if (newSk && patch.excel && !rows.some((r) => r.key === newSk)) rows.push({ key: newSk, supplier: name, mapping: patch.excel, updatedAt: now, dirty: 1 });
    for (const key of forget) {
      const cur = await db.mappings.get(key);
      if (cur && !rows.some((r) => r.key === key)) await db.mappings.put({ ...cur, forgotten: true, updatedAt: now, dirty: 1 });
    }
    await db.mappings.bulkPut(rows);
  });
  notifyLocalChange();
  return newSk || s.id;
}

/** Crea un proveedor a mano: solo con su nombre y su IVA (las columnas se aprenden con su primer Excel). */
export async function createSupplier(name: string, mapping: ExcelMapping = emptyMapping()): Promise<string> {
  const sk = supplierKey(name);
  if (!sk) throw new Error("Escribe el nombre del proveedor");
  const now = Date.now();
  await db.mappings.put({ key: sk, supplier: name.trim(), mapping, updatedAt: now, dirty: 1 });
  notifyLocalChange();
  return sk;
}

/** Olvidar un proveedor (en este móvil y en los demás). Sus albaranes no se tocan. */
export async function forgetSupplier(s: Supplier): Promise<void> {
  const now = Date.now();
  await db.transaction("rw", db.mappings, async () => {
    for (const key of s.keys) {
      const cur = await db.mappings.get(key);
      if (cur) await db.mappings.put({ ...cur, forgotten: true, updatedAt: now, dirty: 1 });
    }
  });
  notifyLocalChange();
}

/**
 * Aplica lo guardado de un proveedor a un Excel nuevo. `auto` es lo que la app detecta sola en
 * ese Excel: si el proveedor se creó a mano (sin columnas o sin saber la fila de títulos), se
 * completa con eso.
 */
export function applySupplierMapping(saved: ExcelMapping, auto: ExcelMapping, sheetNames: string[]): ExcelMapping {
  const hasColumns = Object.keys(saved.columns ?? {}).length > 0;
  return {
    ...auto,
    ...saved,
    sheet: sheetNames.includes(saved.sheet) ? saved.sheet : auto.sheet,
    headerRow: isManual(saved) || !hasColumns ? auto.headerRow : saved.headerRow,
    columns: hasColumns ? saved.columns : auto.columns,
  };
}

/** Enlaza un proveedor de la tienda con uno de Bohao (o quita el enlace con null). No toca nada más. */
export async function setBohaoLink(s: Supplier, link: { id: number; name: string } | null): Promise<void> {
  const now = Date.now();
  await db.transaction("rw", db.mappings, async () => {
    for (const key of s.keys) {
      const cur = await db.mappings.get(key);
      if (!cur || cur.forgotten) continue;
      const mapping = { ...cur.mapping };
      if (link) {
        mapping.bohaoId = link.id;
        mapping.bohaoName = link.name;
      } else {
        delete mapping.bohaoId;
        delete mapping.bohaoName;
      }
      await db.mappings.put({ ...cur, mapping, updatedAt: now, dirty: 1 });
    }
  });
  notifyLocalChange();
}

/**
 * Trae proveedores de Bohao a «Mis proveedores» de golpe: crea los que faltan (mismo nombre, ya enlazados)
 * y enlaza los que ya existen con el mismo nombre. Devuelve cuántos se han creado y cuántos enlazado.
 */
export async function importBohaoSuppliers(list: { id: number; name: string; nameCn: string; blocked?: boolean }[]): Promise<{ created: number; linked: number }> {
  const now = Date.now();
  let created = 0;
  let linked = 0;
  await db.transaction("rw", db.mappings, async () => {
    const existing = new Map((await db.mappings.toArray()).filter((m) => !m.forgotten).map((m) => [m.key, m]));
    const seen = new Set<string>();
    const rows: SavedMapping[] = [];
    for (const p of list) {
      const name = (p.name || p.nameCn || "").trim();
      const sk = supplierKey(name);
      if (!sk || p.blocked || seen.has(sk)) continue;
      seen.add(sk);
      const cur = existing.get(sk);
      if (cur) {
        if (cur.mapping.bohaoId === p.id) continue;
        rows.push({ ...cur, mapping: { ...cur.mapping, bohaoId: p.id, bohaoName: name }, updatedAt: now, dirty: 1 });
        linked++;
      } else {
        rows.push({ key: sk, supplier: name, mapping: { ...emptyMapping(), bohaoId: p.id, bohaoName: name }, updatedAt: now, dirty: 1 });
        created++;
      }
    }
    await db.mappings.bulkPut(rows);
  });
  notifyLocalChange();
  return { created, linked };
}

/**
 * Añade solo los proveedores que faltan en la tienda (los de Bohao, con su número, o los de la lista común).
 * Se llama sola en cada sincronización. No cambia nombres, columnas ni enlaces de los que ya están, y no
 * vuelve a traer los que se quitaron a mano ni los bloqueados en Bohao. Devuelve cuántos ha añadido.
 */
export async function addMissingSuppliers(list: { id?: number; name: string; nameCn?: string; blocked?: boolean }[]): Promise<number> {
  const now = Date.now();
  const rows: SavedMapping[] = [];
  await db.transaction("rw", db.mappings, async () => {
    const saved = await db.mappings.toArray();
    // Por nombre (también los quitados) y por número de Bohao (por si aquí se le cambió el nombre)
    const keys = new Set(saved.flatMap((m) => [m.key, supplierKey(m.supplier)]));
    const linked = new Set(saved.filter((m) => !m.forgotten).map((m) => m.mapping.bohaoId));
    for (const p of list) {
      const name = (p.name?.trim() || p.nameCn || "").replace(/\s+/g, " ").trim();
      const key = supplierKey(name);
      if (!key || p.blocked || keys.has(key) || (p.id != null && linked.has(p.id))) continue;
      keys.add(key);
      const link = p.id != null ? { bohaoId: p.id, bohaoName: name } : {};
      // Los de la lista común van al final de la lista: primero, los que usa la tienda
      rows.push({ key, supplier: name, mapping: { ...emptyMapping(), ...link }, updatedAt: p.id != null ? now : 1, dirty: 1 });
    }
    await db.mappings.bulkPut(rows);
  });
  if (rows.length) notifyLocalChange();
  return rows.length;
}
