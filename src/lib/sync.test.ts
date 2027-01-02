import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarize } from "./counts";

// --- Supabase simulado en memoria (solo lo que usa sync.ts) ---------------
type Row = Record<string, unknown>;
const tables: Record<string, Map<string, Row>> = {};
let clock = Date.parse("2026-01-01T00:00:00Z");
const pk = (t: string) => (t === "catalog" || t === "meta" ? "key" : "id");
const T = (name: string) => (tables[name] ??= new Map());

class Query {
  private filters: ((r: Row) => boolean)[] = [];
  private op: "select" | "update" | "delete" | "upsert" = "select";
  private payload: Row | Row[] | null = null;
  private rangeArg: [number, number] | null = null;
  private orders: string[] = [];
  private single = false;
  private ignoreDuplicates = false;
  constructor(private table: string) {}
  select() { this.op = this.op === "select" ? "select" : this.op; return this; }
  update(v: Row) { this.op = "update"; this.payload = v; return this; }
  delete() { this.op = "delete"; return this; }
  upsert(v: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) { this.op = "upsert"; this.payload = v; this.ignoreDuplicates = !!opts?.ignoreDuplicates; return this; }
  in(c: string, vals: unknown[]) { this.filters.push((r) => vals.includes(r[c])); return this; }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.filters.push((r) => r[c] !== v); return this; }
  like(c: string, v: string) { const pre = v.replace(/%$/, ""); this.filters.push((r) => String(r[c]).startsWith(pre)); return this; }
  gt(c: string, v: string) { this.filters.push((r) => String(r[c]) > v); return this; }
  order(c: string) { this.orders.push(c); return this; }
  range(a: number, b: number) { this.rangeArg = [a, b]; return this; }
  maybeSingle() { this.single = true; return this; }
  private run() {
    const t = T(this.table);
    const stamp = () => new Date((clock += 1000)).toISOString();
    const match = [...t.values()].filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "upsert") {
      for (const r of ([] as Row[]).concat(this.payload as Row)) {
        const k = String(r[pk(this.table)]);
        if (this.ignoreDuplicates && t.has(k)) continue;
        t.set(k, { ...(t.get(k) ?? {}), ...r, updated_at: stamp() });
        if (this.table === "recuentos") applyCountsTrigger(String(r.line_id));
      }
      return null;
    }
    if (this.op === "update") { match.forEach((r) => Object.assign(r, this.payload, { updated_at: stamp() })); return null; }
    if (this.op === "delete") { match.forEach((r) => t.delete(String(r[pk(this.table)]))); return null; }
    let rows = match.map((r) => ({ ...r }));
    for (const o of [...this.orders].reverse()) rows.sort((a, b) => String(a[o]).localeCompare(String(b[o])));
    if (this.rangeArg) rows = rows.slice(this.rangeArg[0], this.rangeArg[1] + 1);
    return this.single ? (rows[0] ?? null) : rows;
  }
  then(ok: (v: { data: unknown; error: { message: string } | null }) => unknown, bad?: (e: unknown) => unknown) {
    if (missingTables.has(this.table)) return Promise.resolve({ data: null, error: { message: `relation "public.${this.table}" does not exist` } }).then(ok, bad);
    return Promise.resolve({ data: this.run(), error: null }).then(ok, bad);
  }
}
/** Tablas que el servidor «todavía no tiene» (migración sin aplicar) */
const missingTables = new Set<string>();
/** Lo que hace el disparador de la migración 20261220000000: recalcula la línea con su lista de sumas */
function applyCountsTrigger(lineId: string) {
  const events = [...T("recuentos").values()]
    .filter((r) => r.line_id === lineId)
    .map((r) => ({ id: String(r.id), lineId, kind: r.tipo as "sumar" | "quitar", qty: Number(r.cantidad), at: Number(r.en), by: (r.por as string) ?? null }));
  const l = T("lines").get(lineId);
  if (!l) return;
  const sum = summarize(events);
  Object.assign(l, { received: sum.received, checked_at: sum.checkedAt, checked_by: sum.checkedBy, con_lista: true, updated_at: new Date((clock += 1000)).toISOString() });
}
const storage = new Map<string, Blob>();
// Lista común de proveedores (misma para todas las tiendas). null = migración sin aplicar
let common: Map<string, { clave: string; nombre: string; retirado: boolean; at: string }> | null = null;
const rpc = async (fn: string, args: { p_desde?: string | null; p_lista?: { clave: string; nombre: string }[] }) => {
  if (!common) return { data: null, error: { message: `function ${fn} does not exist` } };
  if (fn === "proveedores_comunes_publicar") {
    for (const r of args.p_lista!) if (!common.has(r.clave)) common.set(r.clave, { ...r, retirado: false, at: new Date((clock += 1000)).toISOString() });
    return { data: null, error: null };
  }
  const rows = [...common.values()].filter((r) => !args.p_desde || r.at > args.p_desde);
  return { data: { hasta: rows.map((r) => r.at).sort().at(-1) ?? null, lista: rows.map(({ at: _at, ...r }) => r) }, error: null };
};
const fakeClient = {
  rpc,
  from: (t: string) => new Query(t),
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, blob: Blob) => (storage.set(`${bucket}/${path}`, blob), { data: { path }, error: null }),
    }),
  },
};

let currentUser: string | null = "user-a";
vi.mock("./cloud", () => ({ getClient: () => fakeClient, isReady: () => true, getUserId: () => currentUser, subscribeCloud: () => () => {} }));

const { db, saveDocument, deleteDocument, checkLine, updateDocument, replaceCatalog, updatePricing, addCount, uncheckLine } = await import("./db");
const { syncNow, ensureAccount } = await import("./sync");
const { markArrived, undoArrived } = await import("./arrived");
const { createSupplier, forgetSupplier, listSuppliers } = await import("./suppliers");

/** Simula "otro móvil": borra la base de datos local */
async function otherPhone() {
  await Promise.all([db.docs.clear(), db.lines.clear(), db.catalog.clear(), db.meta.clear(), db.tombstones.clear(), db.files.clear(), db.mappings.clear(), db.counts.clear()]);
}

const line = (ean: string, qty: number, price: number) => ({ ean, ref: "", description: `P${ean}`, qty, price, discount: null, total: qty * price });

describe("sincronización", () => {
  beforeEach(async () => {
    for (const k of Object.keys(tables)) delete tables[k];
    storage.clear();
    await otherPhone();
  });

  it("«Es este producto»: el código recordado llega a los demás móviles, y olvidarlo también", async () => {
    const { rememberBoxCode, forgetBoxCode, loadBoxCodes } = await import("./boxCodes");
    const id = await saveDocument({ supplier: "Uno", number: "1", date: "", fileName: "", source: "excel" }, [line("8410000000012", 24, 1)]);
    const [l] = await db.lines.where("docId").equals(id).toArray();
    await rememberBoxCode("18410000000019", l, "Uno");
    await syncNow();
    expect(T("meta").get("boxcode:18410000000019")?.value).toEqual({ key: "8410000000012", ref: "", supplier: "Uno", description: "P8410000000012", lineId: l.id });
    expect((await loadBoxCodes()).get("18410000000019")?.dirty).toBeFalsy();

    await otherPhone();
    await syncNow();
    expect((await loadBoxCodes()).get("18410000000019")).toMatchObject({ key: "8410000000012" });
    await forgetBoxCode("18410000000019");
    await syncNow();

    await otherPhone();
    await syncNow();
    expect((await loadBoxCodes()).get("18410000000019")?.forgotten).toBe(true);
    // Volver a recordarlo quita el olvido
    await rememberBoxCode("18410000000019", l, "Uno");
    await syncNow();
    expect((T("meta").get("boxcode:18410000000019")?.value as Row).forgotten).toBeUndefined();
  });

  it("sube un albarán y otro móvil lo recibe", async () => {
    const id = await saveDocument({ supplier: "Prov", number: "A1", date: "2026-01-02", fileName: "a.pdf", source: "pdf" }, [line("8410076472519", 2, 1.5)]);
    await syncNow();
    expect(T("docs").get(id)).toMatchObject({ supplier: "Prov", line_count: 1, deleted: false });
    expect(T("lines").size).toBe(1);
    expect(await db.docs.get(id)).toMatchObject({ dirty: 0 });

    await otherPhone();
    await syncNow();
    expect(await db.docs.get(id)).toMatchObject({ supplier: "Prov", number: "A1" });
    expect(await db.lines.where("docId").equals(id).toArray()).toHaveLength(1);
  });

  it("los cambios de unidades recibidas y los borrados llegan al otro móvil", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 5, 1)]);
    await syncNow();
    const [l] = await db.lines.toArray();
    await checkLine(l.id, 3);
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 3 });
    expect(typeof T("lines").get(l.id)!.checked_at).toBe("number");

    await deleteDocument(id);
    await syncNow();
    expect(T("docs").get(id)).toMatchObject({ deleted: true });
    expect(T("lines").get(l.id)).toMatchObject({ deleted: true });
    expect(await db.tombstones.count()).toBe(0);
  });

  it("editar un albarán guardado conserva lo comprobado y sincroniza lo quitado", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [
      line("96385074", 5, 1),
      line("8410076472519", 2, 3),
    ]);
    await syncNow();
    const [a, b] = await db.lines.where("docId").equals(id).sortBy("pos");
    await checkLine(a.id, 5);
    await updateDocument(id, { supplier: "Nuevo", number: "N1", date: "2026-11-14" }, [
      { id: a.id, ean: "96385074", ref: "", description: "Cambiado", qty: 6, price: 1, discount: null, total: 6 },
      { ean: "4006381333931", ref: "", description: "Nueva", qty: 1, price: 2, discount: null, total: 2 },
    ]);
    const lines = await db.lines.where("docId").equals(id).sortBy("pos");
    expect(lines.map((l) => l.description)).toEqual(["Cambiado", "Nueva"]);
    expect(lines[0]).toMatchObject({ id: a.id, received: 5, qty: 6 });
    expect(lines[0].checkedAt).toBeTypeOf("number");
    expect(await db.docs.get(id)).toMatchObject({ supplier: "Nuevo", lineCount: 2, total: 8 });
    await syncNow();
    expect(T("lines").get(b.id)).toMatchObject({ deleted: true });
    expect(T("lines").get(a.id)).toMatchObject({ description: "Cambiado", received: 5 });
    expect(T("docs").get(id)).toMatchObject({ supplier: "Nuevo", line_count: 2 });
  });

  it("un cambio local sin subir no se pisa con lo que baja", async () => {
    await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 5, 1)]);
    await syncNow();
    const [l] = await db.lines.toArray();
    // Otro móvil cambia la línea en el servidor…
    T("lines").get(l.id)!.received = 9;
    T("lines").get(l.id)!.updated_at = new Date((clock += 1000)).toISOString();
    // …y aquí también, sin haber sincronizado
    await db.lines.update(l.id, { received: 1, checkDirty: 1, dirty: 1, rev: 42 });
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 1 });
    expect(await db.lines.get(l.id)).toMatchObject({ received: 1, dirty: 0 });
  });

  it("editar un albarán en un móvil no pisa el recuento hecho en otro", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [
      line("96385074", 5, 1),
      line("8410076472519", 2, 3),
    ]);
    await syncNow();
    const [a, b] = await db.lines.where("docId").equals(id).sortBy("pos");
    // Otro móvil comprueba las dos líneas y lo sube…
    for (const l of [a, b]) Object.assign(T("lines").get(l.id)!, { received: 4, checked_at: 123 });
    // …y aquí, sin haberlo recibido, se cambia solo la descripción de la primera
    await updateDocument(id, { supplier: "P", number: "", date: "" }, [
      { id: a.id, ean: "96385074", ref: "", description: "Otro nombre", qty: 5, price: 1, discount: null, total: 5 },
      { id: b.id, ean: "8410076472519", ref: "", description: b.description, qty: 2, price: 3, discount: null, total: 6 },
    ]);
    expect((await db.lines.get(b.id))?.dirty).toBe(0); // la que no cambió no se vuelve a subir
    await syncNow();
    expect(T("lines").get(a.id)).toMatchObject({ description: "Otro nombre", received: 4, checked_at: 123 });
    expect(T("lines").get(b.id)).toMatchObject({ received: 4, checked_at: 123 });
  });

  it("el archivo original se sube a la nube y se borra del móvil", async () => {
    const file = Object.assign(new Blob(["%PDF-1.4"], { type: "application/pdf" }), { name: "Albarán 12.pdf" });
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "Albarán 12.pdf", source: "pdf" }, [line("96385074", 1, 1)], file);
    expect(await db.files.get(id)).toBeTruthy();
    await syncNow();
    const path = `user-a/${id}/Albaran_12.pdf`;
    expect(storage.has(`albaranes/${path}`)).toBe(true);
    expect(T("docs").get(id)).toMatchObject({ file_path: path });
    expect(await db.files.get(id)).toBeUndefined();
    expect(await db.docs.get(id)).toMatchObject({ filePath: path });
  });

  it("si un archivo no se puede subir, los albaranes suben y bajan igual", async () => {
    T("docs").set("de-otro", { id: "de-otro", supplier: "Otro móvil", number: "", date: "", file_name: "", source: "pdf", created_at: 1, line_count: 0, total: 0, deleted: false, updated_at: new Date((clock += 1000)).toISOString() });
    const file = Object.assign(new Blob(["x"]), { name: "a.pdf" });
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "a.pdf", source: "pdf" }, [line("96385074", 1, 1)], file);
    const bucket = vi.spyOn(fakeClient.storage, "from").mockReturnValue({ upload: async () => ({ data: null, error: { message: "Bucket not found" } }) } as never);
    await syncNow();
    bucket.mockRestore();
    expect(T("docs").get(id)).toMatchObject({ supplier: "P" });
    expect(await db.docs.get("de-otro")).toMatchObject({ supplier: "Otro móvil" });
    expect(await db.files.get(id)).toBeTruthy(); // el archivo no se pierde
    await syncNow();
    expect(await db.files.get(id)).toBeUndefined(); // y se sube cuando se puede
  });

  it("borrar un albarán muy largo va en peticiones pequeñas", async () => {
    await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, Array.from({ length: 350 }, () => line("96385074", 1, 1)));
    await syncNow();
    const ids = vi.spyOn(Query.prototype, "in");
    await deleteDocument((await db.docs.toArray())[0].id);
    await syncNow();
    expect(Math.max(...ids.mock.calls.map((c) => c[1].length))).toBeLessThanOrEqual(100);
    ids.mockRestore();
    expect([...T("lines").values()].every((l) => l.deleted)).toBe(true);
    expect(await db.tombstones.count()).toBe(0);
  });

  it("quién comprobó la línea llega al otro móvil", async () => {
    await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 5, 1)]);
    await syncNow();
    const [l] = await db.lines.toArray();
    await checkLine(l.id, 5, " Ana ");
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ checked_by: "Ana", received: 5 });
    await otherPhone();
    await syncNow();
    expect(await db.lines.get(l.id)).toMatchObject({ checkedBy: "Ana" });
  });

  it("las columnas recordadas de un proveedor llegan al otro móvil", async () => {
    const { saveMapping, findSavedMapping } = await import("./mappings");
    const matrix = [["Código", "Artículo", "Uds", "Precio"], ["8410076472519", "Galletas", "2", "1,5"]];
    const mapping = { sheet: "A", headerRow: 0, columns: { ean: 0, description: 1, qty: 2, price: 3 }, pricesWithIva: true, ivaRate: 10 };
    await saveMapping(matrix, mapping, "Distribuciones Ejemplo S.L.");
    await syncNow();
    expect(await db.mappings.where("dirty").equals(1).count()).toBe(0);
    await otherPhone();
    await syncNow();
    expect((await findSavedMapping(matrix, 0, ""))?.mapping).toEqual(mapping);
    // Otro Excel del mismo proveedor con títulos distintos: se encuentra por el nombre
    expect((await findSavedMapping([["X", "Y"]], 0, "DISTRIBUCIONES EJEMPLO SL"))?.mapping).toEqual(mapping);
  });

  it("el catálogo de Bohao importado en un móvil llega al otro", async () => {
    const p = (ean: string) => ({ key: ean, ean, name: `N${ean}`, pvp: 1.95, cost: null, stock: 3, ref: "" });
    await replaceCatalog([p("8410076472519"), p("96385074")], "bohao.xlsx");
    await syncNow();
    expect(T("catalog").size).toBe(2);
    await replaceCatalog([p("96385074")], "bohao2.xlsx");
    await syncNow();
    expect([...T("catalog").keys()]).toEqual(["96385074"]);

    await otherPhone();
    await syncNow();
    expect(await db.catalog.count()).toBe(1);
    expect(await db.catalog.get("96385074")).toMatchObject({ name: "N96385074", pvp: 1.95 });
  });
});

describe("catálogo mantenido por el agente de Bohao", () => {
  beforeEach(async () => {
    for (const k of Object.keys(tables)) delete tables[k];
    await otherPhone();
    currentUser = "user-a";
  });

  /** Lo que hace el agente: sube filas con la misma importación y avisa en meta */
  const agent = (rows: Row[], count: number, del: string[] = []) => {
    const stamp = () => new Date((clock += 1000)).toISOString();
    for (const r of rows) T("catalog").set(String(r.key), { ...(T("catalog").get(String(r.key)) ?? {}), ...r, import_id: "imp-1", updated_at: stamp() });
    del.forEach((k) => T("catalog").delete(k));
    const prev = (T("meta").get("catalog")?.value ?? {}) as Row;
    T("meta").set("catalog", { key: "catalog", value: { ...prev, fileName: "Bohao (automatico)", importId: "imp-1", count, updatedAt: stamp() }, updated_at: stamp() });
  };
  const prod = (k: string, pvp: number) => ({ key: k, ean: k, name: `N${k}`, pvp, cost: 1, stock: 2, ref: k });

  it("solo baja los productos cambiados y los nuevos", async () => {
    agent([prod("A", 1), prod("B", 2)], 2);
    await syncNow();
    expect(await db.catalog.count()).toBe(2);
    expect((await db.meta.get("catalog"))?.value).toMatchObject({ importId: "imp-1", pushed: true });

    await db.catalog.update("B", { name: "MARCA LOCAL" }); // si bajara todo, esto se perdería
    agent([prod("A", 1.5), prod("C", 3)], 3);
    await syncNow();
    expect(await db.catalog.get("A")).toMatchObject({ pvp: 1.5 });
    expect(await db.catalog.get("C")).toMatchObject({ pvp: 3 });
    expect(await db.catalog.get("B")).toMatchObject({ name: "MARCA LOCAL" });
    expect(await db.catalog.count()).toBe(3);
  });

  it("si el agente borra productos, baja el catálogo entero", async () => {
    agent([prod("A", 1), prod("B", 2), prod("C", 3)], 3);
    await syncNow();
    agent([], 2, ["B"]);
    await syncNow();
    expect((await db.catalog.toArray()).map((p) => p.key).sort()).toEqual(["A", "C"]);
  });
});

describe("proveedores de Bohao", () => {
  beforeEach(async () => {
    for (const k of Object.keys(tables)) delete tables[k];
    await otherPhone();
    currentUser = "user-a";
  });

  /** Lo que hace el agente: sube la lista entera cada 10 minutos */
  const agent = (...list: Row[]) => {
    const updated_at = new Date((clock += 1000)).toISOString();
    T("meta").set("bohao_proveedores", { key: "bohao_proveedores", value: { list, updatedAt: updated_at }, updated_at });
  };
  const prov = (id: number, name: string, extra: Row = {}) => ({ id, name, nameCn: "", cif: "", blocked: false, ...extra });
  const names = async () => (await listSuppliers()).map((s) => s.name).sort();

  it("salen solos, enlazados, y los nuevos de Bohao aparecen después", async () => {
    agent(prov(9, "ALJUAN, S.L."), prov(3, "", { nameCn: "丽丽" }), prov(4, "BLOQUEADO", { blocked: true }));
    await syncNow();
    expect(await names()).toEqual(["ALJUAN, S.L.", "丽丽"]);
    expect((await listSuppliers()).find((s) => s.name === "丽丽")?.bohaoId).toBe(3);

    agent(prov(9, "ALJUAN, S.L."), prov(148, "NUEVO \r\nS.L"));
    await syncNow();
    expect(await names()).toEqual(["ALJUAN, S.L.", "NUEVO S.L", "丽丽"]);
    await syncNow(); // se suben para los demás móviles
    expect(T("meta").get("mapping:p:nuevo")).toMatchObject({ value: { mapping: { bohaoId: 148 } } });
  });

  it("no repite ni toca los que ya están, aunque tengan otro nombre", async () => {
    const m = { sheet: "A", headerRow: 0, columns: { ean: 0 }, pricesWithIva: true, ivaRate: 10 };
    await createSupplier("Aljuan", m);
    await createSupplier("Las velas", { ...m, bohaoId: 1 });
    agent(prov(9, "ALJUAN, S.L."), prov(1, "VELAS MARTINEZ MORALES S.L."));
    await syncNow();
    expect(await names()).toEqual(["Aljuan", "Las velas"]);
    expect((await db.mappings.get("p:aljuan"))?.mapping).toEqual(m);
  });

  it("en un móvil nuevo respeta lo que ya guardó la tienda", async () => {
    const m = { sheet: "A", headerRow: 0, columns: { ean: 0 }, pricesWithIva: true, ivaRate: 10 };
    await createSupplier("Aljuan", m);
    await syncNow();
    agent(prov(9, "ALJUAN, S.L."));
    await otherPhone();
    await syncNow();
    await syncNow();
    expect(T("meta").get("mapping:p:aljuan")).toMatchObject({ value: { supplier: "Aljuan", mapping: m } });
    expect(await names()).toEqual(["Aljuan"]);
  });

  it("uno quitado a mano no vuelve", async () => {
    agent(prov(9, "ALJUAN, S.L."));
    await syncNow();
    await forgetSupplier((await listSuppliers())[0]);
    await syncNow();
    agent(prov(9, "ALJUAN, S.L."));
    await syncNow();
    expect(await names()).toEqual([]);
    await otherPhone();
    await syncNow();
    expect(await names()).toEqual([]);
  });
});

describe("lista común de proveedores entre tiendas", () => {
  const shops: Record<string, Map<string, Row>> = {};
  /** Entra con la cuenta de una tienda en un móvil limpio (cada tienda solo ve su `meta`) y sincroniza */
  const enter = async (shop: string) => {
    currentUser = shop;
    await otherPhone();
    tables.meta = shops[shop] ??= new Map();
    await syncNow();
    await syncNow();
  };
  const names = async () => (await listSuppliers()).map((s) => s.name).sort();
  const bohao = (id: number, name: string) =>
    tables.meta.set("bohao_proveedores", { key: "bohao_proveedores", value: { list: [{ id, name, nameCn: "" }] }, updated_at: new Date((clock += 1000)).toISOString() });

  beforeEach(() => {
    for (const k of Object.keys(tables)) delete tables[k];
    for (const k of Object.keys(shops)) delete shops[k];
    common = new Map();
  });
  afterEach(() => {
    common = null;
    currentUser = "user-a";
  });

  it("otra tienda puede elegir los de la primera (también los de su Bohao), sin duplicados", async () => {
    await enter("user-a");
    bohao(9, "ALJUAN, S.L.");
    await createSupplier("Yiwu Norte", { sheet: "A", headerRow: 0, columns: { ean: 0 }, pricesWithIva: true, ivaRate: 10 });
    await createSupplier("Código de barras"); // un título leído como nombre: no se comparte
    await syncNow();
    expect([...common!.values()].map((r) => r.nombre).sort()).toEqual(["ALJUAN, S.L.", "Yiwu Norte"]);
    expect(JSON.stringify([...common!.values()])).not.toMatch(/bohao|columns/);

    await enter("user-b");
    expect(await names()).toEqual(["ALJUAN, S.L.", "Yiwu Norte"]);
    expect((await listSuppliers()).every((s) => s.bohaoId == null && !Object.keys(s.excel!.mapping.columns).length)).toBe(true);

    // Lo nuevo de la segunda llega a la primera; el que ya existe con otra escritura no se repite
    await createSupplier("Bazar Sur");
    await createSupplier("yiwu norte S.L.");
    await syncNow();
    await enter("user-a");
    expect(await names()).toEqual(["ALJUAN, S.L.", "Bazar Sur", "Código de barras", "Yiwu Norte"]);
    expect((await listSuppliers()).find((s) => s.name === "ALJUAN, S.L.")?.bohaoId).toBe(9);
  });

  it("quitar uno en una tienda no se lo quita a las demás ni vuelve a salir en esa", async () => {
    await enter("user-a");
    await createSupplier("Yiwu Norte");
    await syncNow();
    await enter("user-b");
    await forgetSupplier((await listSuppliers())[0]);
    await syncNow();
    await enter("user-b");
    expect(await names()).toEqual([]);
    await enter("user-a");
    expect(await names()).toEqual(["Yiwu Norte"]);
    await enter("user-c");
    expect(await names()).toEqual(["Yiwu Norte"]);
  });

  it("uno retirado de la lista común no se ofrece ni se vuelve a publicar", async () => {
    await enter("user-a");
    await createSupplier("Nombre malo");
    await syncNow();
    Object.assign(common!.get("p:nombre malo")!, { retirado: true, at: new Date((clock += 1000)).toISOString() });
    await enter("user-a");
    expect(common!.get("p:nombre malo")!.retirado).toBe(true);
    await enter("user-b");
    expect(await names()).toEqual([]);
  });

  it("sin la migración aplicada todo sigue igual", async () => {
    common = null;
    await enter("user-a");
    await createSupplier("Yiwu Norte");
    await syncNow();
    expect(await names()).toEqual(["Yiwu Norte"]);
    expect(T("meta").has("mapping:p:yiwu norte")).toBe(true);
  });
});

describe("una cuenta = una tienda", () => {
  beforeEach(async () => {
    for (const k of Object.keys(tables)) delete tables[k];
    await otherPhone();
    currentUser = "user-a";
  });

  it("un móvil sin cuenta guardada adopta la actual sin borrar nada", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 1, 1)]);
    expect(await ensureAccount()).toBe(false);
    expect(await db.docs.get(id)).toBeTruthy();
    expect((await db.meta.get("accountId"))?.value).toBe("user-a");
  });

  it("la misma cuenta no borra nada", async () => {
    await ensureAccount();
    await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 1, 1)]);
    expect(await ensureAccount()).toBe(false);
    expect(await db.docs.count()).toBe(1);
  });

  it("al entrar otra cuenta se borran los datos locales y no se suben a su tienda", async () => {
    await ensureAccount();
    await saveDocument({ supplier: "Tienda A", number: "", date: "", fileName: "", source: "manual" }, [line("96385074", 1, 1)]);
    currentUser = "user-b";
    await syncNow();
    expect(await db.docs.count()).toBe(0);
    expect(await db.lines.count()).toBe(0);
    expect(T("docs").size).toBe(0); // nada de la tienda A llegó al servidor
    expect((await db.meta.get("accountId"))?.value).toBe("user-b");
  });

  it("quitar el aviso «No llegó todo» llega a otro móvil y no toca el IVA", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "excel", pricesWithIva: true, ivaRate: 10 }, [line("96385074", 5, 1)]);
    await syncNow();
    const { dismissShortages } = await import("./db");
    await dismissShortages(id);
    const seen = (await db.docs.get(id))!.shortagesSeenAt;
    expect(seen).toBeGreaterThan(0);
    await syncNow();
    await otherPhone();
    await syncNow();
    expect(await db.docs.get(id)).toMatchObject({ shortagesSeenAt: seen, pricesWithIva: true, ivaRate: 10 });
    await syncNow();
    expect((await db.docs.get(id))!.shortagesSeenAt).toBe(seen);
  });

  it("los ajustes de precios (IVA y descuento) llegan a otro móvil", async () => {
    const id = await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "excel", pricesWithIva: true, ivaRate: 10, discountOff: true }, [line("96385074", 5, 1)]);
    await syncNow();
    expect(T("meta").get(`docopts:${id}`)).toMatchObject({ value: { pricesWithIva: true, ivaRate: 10, discountOff: true } });
    await otherPhone();
    await syncNow();
    expect(await db.docs.get(id)).toMatchObject({ pricesWithIva: true, ivaRate: 10, discountOff: true });

    // Cambio hecho en el segundo móvil: vuelve al primero
    await updatePricing(id, { pricesWithIva: false, ivaRate: 21, discountOff: false });
    await syncNow();
    await db.docs.update(id, { pricesWithIva: true, ivaRate: 4, discountOff: true, dirty: 0 }); // el primero seguía con lo antiguo
    await syncNow();
    expect(await db.docs.get(id)).toMatchObject({ pricesWithIva: false, ivaRate: 21, discountOff: false });
  });
});

describe("对货 con varios móviles: lista de sumas", () => {
  beforeEach(async () => {
    for (const k of Object.keys(tables)) delete tables[k];
    missingTables.clear();
    await otherPhone();
    currentUser = "user-a";
  });

  /** Otro móvil sube una caja (como hace la app: una fila con su propio id) */
  const otherPhoneAdds = (lineId: string, qty: number, by = "Papá") => {
    T("recuentos").set(`otro-${qty}-${clock}`, { id: `otro-${qty}-${clock}`, line_id: lineId, tipo: "sumar", cantidad: qty, en: Date.now() - 1000, por: by, updated_at: new Date((clock += 1000)).toISOString() });
    applyCountsTrigger(lineId);
  };

  async function oneLine(qty = 48) {
    await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("8436539078173", qty, 1)]);
    await syncNow();
    return (await db.lines.toArray())[0];
  }

  it("caja a caja en el mismo móvil: 24 + 24 = 48", async () => {
    const l = await oneLine();
    expect(await addCount(l.id, 24, "Mamá")).toBe(24);
    expect(await addCount(l.id, 24, "Mamá")).toBe(48);
    expect(await addCount(l.id, -6, "Mamá")).toBe(42);
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 42, checked_by: "Mamá", con_lista: true });
    expect(T("recuentos").size).toBe(3);
  });

  it("dos móviles a la vez suman en vez de pisarse (24 + 24 = 48)", async () => {
    const l = await oneLine();
    await addCount(l.id, 24, "Mamá"); // este móvil, todavía sin subir
    otherPhoneAdds(l.id, 24); // el otro móvil ya lo ha subido
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 48 });
    expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
    expect(await db.counts.where("dirty").equals(1).count()).toBe(0);
  });

  describe("marcar varios como llegados", () => {
    /** El otro móvil marca lo mismo sin haber visto lo de este (`id`: el que crearía la app) */
    const otherPhoneMarks = (lineId: string, qty: number, reset = "0", at = Date.now() + 5000) => {
      const id = `lleno:${lineId}:${reset}`;
      if (T("recuentos").has(id)) return;
      T("recuentos").set(id, { id, line_id: lineId, tipo: "sumar", cantidad: qty, en: at, por: "Papá", updated_at: new Date((clock += 1000)).toISOString() });
      applyCountsTrigger(lineId);
    };

    it("cada uno con lo que pone el albarán; no toca devoluciones, lo ya contado ni lo que no dice cuántas", async () => {
      const noQty = { ...line("4", 1, 1), qty: null as number | null };
      await saveDocument({ supplier: "P", number: "", date: "", fileName: "", source: "manual" }, [line("1", 48, 1), line("2", 12, 1), line("3", -7, 1), noQty, line("5", 24, 1)]);
      const ids = (await db.lines.orderBy("id").toArray()).sort((a, b) => a.pos - b.pos).map((l) => l.id);
      await addCount(ids[4], 10, "Mamá"); // a medias
      const marks = await markArrived(ids, "Mamá", new Map([[ids[0], 2.5]]));
      expect(marks.map((m) => m.lineId)).toEqual([ids[0], ids[1]]);
      await syncNow();
      const r = (i: number) => T("lines").get(ids[i]);
      expect(r(0)).toMatchObject({ received: 48, checked_by: "Mamá", precio_venta: 2.5 });
      expect(r(1)).toMatchObject({ received: 12 });
      expect(r(2)?.checked_at ?? null).toBeNull();
      expect(r(3)?.checked_at ?? null).toBeNull();
      expect(r(4)).toMatchObject({ received: 10 });
    });

    it("dos móviles marcan lo mismo a la vez: 48, no 96", async () => {
      const l = await oneLine();
      await markArrived([l.id], "Mamá");
      otherPhoneMarks(l.id, 48);
      await syncNow();
      expect(T("lines").get(l.id)).toMatchObject({ received: 48, checked_by: "Papá" });
      expect(await db.lines.get(l.id)).toMatchObject({ received: 48, checkedBy: "Papá" });
    });

    it("pulsar dos veces no suma dos veces", async () => {
      const l = await oneLine();
      await Promise.all([markArrived([l.id]), markArrived([l.id])]);
      expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
    });

    it("deshacer, y volver a marcar después", async () => {
      const l = await oneLine();
      expect(await undoArrived(await markArrived([l.id]))).toBe(0);
      expect(await db.lines.get(l.id)).toMatchObject({ received: 0, checkedAt: null });
      await syncNow();
      expect(T("lines").get(l.id)).toMatchObject({ received: 0, checked_at: null });
      await markArrived([l.id]);
      await syncNow();
      expect(T("lines").get(l.id)).toMatchObject({ received: 48 });
    });

    it("deshacer no borra lo que otro ha contado después", async () => {
      const l = await oneLine();
      const marks = await markArrived([l.id]);
      otherPhoneAdds(l.id, 24);
      await syncNow();
      expect(await undoArrived(marks)).toBe(1);
      expect(await db.lines.get(l.id)).toMatchObject({ received: 72 });
    });

    it("el otro móvil lo marcó y lo deshizo mientras este estaba sin internet: los dos ven lo mismo", async () => {
      const l = await oneLine();
      const t0 = Date.now() - 10_000;
      otherPhoneMarks(l.id, 48, "0", t0);
      T("recuentos").set("quita", { id: "quita", line_id: l.id, tipo: "quitar", cantidad: 0, en: t0 + 1, por: "Papá", updated_at: new Date((clock += 1000)).toISOString() });
      applyCountsTrigger(l.id);
      await markArrived([l.id], "Mamá");
      await syncNow();
      expect(T("lines").get(l.id)).toMatchObject({ received: 0, checked_at: null });
      expect(await db.lines.get(l.id)).toMatchObject({ received: 0, checkedAt: null });
    });
  });

  it("reintentar la subida tras un corte no suma dos veces", async () => {
    const l = await oneLine();
    await addCount(l.id, 24, "Mamá");
    await syncNow();
    // Como si la respuesta del servidor se hubiera perdido: la misma fila vuelve a subirse
    await db.counts.toCollection().modify({ dirty: 1 });
    await syncNow();
    await syncNow();
    expect(T("recuentos").size).toBe(1);
    expect(T("lines").get(l.id)).toMatchObject({ received: 24 });
  });

  it("quitar la marca de comprobado vale para todos los móviles", async () => {
    const l = await oneLine();
    await addCount(l.id, 24, "Mamá");
    await syncNow();
    await uncheckLine(l.id, "Mamá");
    expect(await db.lines.get(l.id)).toMatchObject({ received: 0, checkedAt: null });
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 0, checked_at: null });
    await otherPhone();
    await syncNow();
    expect(await db.lines.get(l.id)).toMatchObject({ received: 0, checkedAt: null });
  });

  it("lo contado antes de la lista se conserva y no se cuenta dos veces", async () => {
    const l = await oneLine();
    await checkLine(l.id, 24, "Ana"); // forma antigua: total
    await syncNow();
    await addCount(l.id, 24, "Mamá");
    expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
    // La migración ya había creado la misma fila «base» en el servidor
    T("recuentos").set(`base:${l.id}`, { id: `base:${l.id}`, line_id: l.id, tipo: "sumar", cantidad: 24, en: 1, por: "Ana" });
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 48 });
    expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
  });

  it("una línea que ya sale de la lista no crea otra fila «base» (evita 24 + 24 + 24)", async () => {
    const l = await oneLine();
    otherPhoneAdds(l.id, 24);
    await syncNow(); // baja la línea (con_lista) y la fila del otro móvil
    await db.counts.clear(); // como un móvil que aún no tenía la fila pero sí la línea
    await addCount(l.id, 24, "Mamá");
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 48 });
    expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
  });

  it("sin la tabla en el servidor (migración sin aplicar) funciona como antes", async () => {
    missingTables.add("recuentos");
    const l = await oneLine();
    await addCount(l.id, 24, "Mamá");
    await addCount(l.id, 24, "Mamá");
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 48, checked_by: "Mamá" });
    expect(await db.counts.count()).toBe(0);
    expect(await db.lines.get(l.id)).toMatchObject({ received: 48 });
    // Y se puede seguir sumando: lo ya contado pasa a ser la base
    await addCount(l.id, -8, "Mamá");
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 40 });
    // Se aplica la migración con la app abierta: se usa la lista sin tener que cerrar la app
    missingTables.clear();
    T("recuentos").set(`base:${l.id}`, { id: `base:${l.id}`, line_id: l.id, tipo: "sumar", cantidad: 40, en: 1, por: "Mamá" });
    await addCount(l.id, 8, "Mamá");
    otherPhoneAdds(l.id, 24);
    await syncNow();
    expect(T("lines").get(l.id)).toMatchObject({ received: 72 });
    expect(await db.lines.get(l.id)).toMatchObject({ received: 72 });
  });
});
