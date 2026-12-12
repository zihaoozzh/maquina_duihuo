import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Cliente de Supabase falso: guarda las llamadas a las funciones del catálogo común
const calls: { fn: string; args: Record<string, unknown> }[] = [];
let online = true;
vi.mock("./cloud", () => ({
  getClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: fn === "catalogo_publicar" ? "id-nuevo" : null, error: null };
    },
  }),
  isReady: () => online,
}));

const { setAiCaller } = await import("./ai");
const { prepareExcel, prepareAiDocument } = await import("./importer");
const { saveMapping } = await import("./mappings");
const { applyMapping } = await import("./excelMapping");
const { shareablePart } = await import("./sharedFormats");
const { db } = await import("./db");

const raro = [
  ["Comercial Yiwu Ejemplo"],
  ["A", "B", "C", "D", "E", "F", "G"],
  ["8410076472519", "Galletas María 800g", "2", "", "12", "1,35", "16,2"],
  ["96385074", "Leche entera 1L", "1", "", "24", "0,89", "21,36"],
  ["", "", "", "", "", "Total", "37,56"],
];
const columns = { ean: 0, description: 1, qty: 4, price: 5, total: 6 };
const common = {
  id: "f1",
  name: "Comercial Yiwu Ejemplo",
  mapping: { sheet: "Hoja1", headerRow: 1, columns, pricesWithIva: false, ivaRate: 21, ivaMode: "auto" as const },
  byHeader: true,
  confirmations: 4,
  rejections: 0, verified: false,
};

let aiCalls = 0;
beforeEach(async () => {
  calls.length = 0;
  online = true;
  aiCalls = 0;
  await db.mappings.clear();
  setAiCaller(async () => {
    aiCalls++;
    throw new Error("la IA no debería llamarse");
  });
});

describe("Catálogo común de proveedores", () => {
  it("si la tienda no lo conoce, usa el formato común (sin IA) y lo propone para confirmar", async () => {
    const read = await prepareExcel([{ name: "Hoja1", matrix: raro }], { useAi: true, findShared: async () => [common] });
    expect(aiCalls).toBe(0);
    expect(read.source).toBe("comun");
    expect(read.shared?.id).toBe("f1");
    expect(applyMapping(raro, read.mapping).lines.map((l) => l.qty)).toEqual([12, 24]);
  });

  it("lo de la tienda va antes que el catálogo común", async () => {
    await saveMapping(raro, { sheet: "Hoja1", headerRow: 1, columns: { ...columns, qty: 2 }, pricesWithIva: false, ivaRate: 21 }, "Comercial Yiwu Ejemplo");
    let asked = false;
    const read = await prepareExcel([{ name: "Hoja1", matrix: raro }], {
      useAi: true,
      findShared: async () => ((asked = true), [common]),
    });
    expect(read.source).toBe("recordado");
    expect(asked).toBe(false);
    expect(read.mapping.columns.qty).toBe(2);
  });

  it("un proveedor creado a mano (sin columnas) no impide usar el formato común de otras tiendas", async () => {
    const manual = { id: "p:alias propio", name: "Mi alias", keys: ["p:alias propio"], excel: { key: "p:alias propio", supplier: "Mi alias", mapping: { sheet: "", headerRow: -1, columns: {}, pricesWithIva: false, ivaRate: 21, ivaMode: "auto" as const }, updatedAt: 1 }, updatedAt: 1, docCount: 0 };
    const read = await prepareExcel([{ name: "Hoja1", matrix: raro }], { useAi: true, supplier: manual, findShared: async () => [common] });
    expect(aiCalls).toBe(0);
    expect(read.source).toBe("comun");
    expect(read.meta.supplier).toBe("Mi alias");
  });

  it("un formato común que no cuadra con el archivo no se usa", async () => {
    const malo = { ...common, mapping: { ...common.mapping, columns: { description: 1, qty: 2, price: 3 } } };
    const read = await prepareExcel([{ name: "Hoja1", matrix: raro }], { useAi: false, findShared: async () => [malo] });
    expect(read.source).toBe("auto");
  });

  it("al importar se guarda en la tienda y se confirma en el común; solo el formato, nunca filas ni precios", async () => {
    await saveMapping(raro, { ...common.mapping, excluded: ["96385074|Leche entera 1L"] }, "Comercial Yiwu Ejemplo S.L.", false, common);
    await new Promise((r) => setTimeout(r, 0));
    expect(await db.mappings.count()).toBeGreaterThan(0);
    expect(calls.map((c) => c.fn)).toEqual(["catalogo_publicar"]);
    const args = calls[0].args;
    expect(args).toMatchObject({ p_tipo: "excel", p_proveedor: "p:comercial yiwu ejemplo", p_huella: "h:a|b|c|d|e|f|g" });
    expect(JSON.stringify(args)).not.toContain("Leche");
    expect(JSON.stringify(args)).not.toContain("1,35");
    expect(args.p_formato).not.toHaveProperty("excluded");
  });

  it("si la persona corrige el formato común, se marca como incorrecto y se publica el bueno", async () => {
    await saveMapping(raro, { ...common.mapping, columns: { ...columns, total: undefined as unknown as number, price: 5 }, ivaMode: "si" }, "Comercial Yiwu Ejemplo", false, common);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.map((c) => c.fn)).toEqual(["catalogo_votar", "catalogo_publicar"]);
    expect(calls[0].args).toEqual({ p_id: "f1", p_voto: -1 });
  });

  it("sin sesión no se comparte nada", async () => {
    online = false;
    await saveMapping(raro, common.mapping, "Yiwu");
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([]);
  });

  it("en «auto» el IVA de cada archivo no forma parte del formato", () => {
    expect(shareablePart({ ...common.mapping, pricesWithIva: true })).not.toHaveProperty("pricesWithIva");
    expect(shareablePart({ ...common.mapping, ivaMode: "no", pricesWithIva: true })).toMatchObject({ ivaMode: "no", pricesWithIva: true });
  });

  it("PDF y fotos: se usa la regla de IVA del catálogo común", async () => {
    const doc = {
      supplier: "Bazar Común",
      number: "1",
      date: "2026-12-01",
      prices_include_iva: null,
      iva_rate: 21,
      total_without_iva: null,
      total_with_iva: null,
      lines: [{ ean: "96385074", ref: "", description: "Leche", qty: 1, price: 1, discount: null, total: 1 }],
    };
    const read = await prepareAiDocument(doc as never, "", async () => [{ ...common, mapping: { ...common.mapping, ivaMode: "no" as const } }]);
    expect(read.source).toBe("comun");
    expect(read.mapping.ivaMode).toBe("no");
  });
});
