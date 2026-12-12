import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Sin base de datos compartida ni IA de verdad
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { setAiCaller } = await import("./ai");
const { prepareExcel } = await import("./importer");
const { saveMapping } = await import("./mappings");
const { applyMapping } = await import("./excelMapping");
const { createSupplier, forgetSupplier, getSupplier, groupSuppliers, listSuppliers, updateSupplier } = await import("./suppliers");
const { db } = await import("./db");

// Excel sin títulos claros: la app sola no sabe qué columna es la cantidad
const raro = [
  ["Comercial Yiwu Ejemplo"],
  ["A", "B", "C", "D", "E", "F", "G"],
  ["8410076472519", "Galletas María 800g", "2", "", "12", "1,35", "16,2"],
  ["96385074", "Leche entera 1L", "1", "", "24", "0,89", "21,36"],
  ["", "", "", "", "", "Total", "37,56"],
];
const sheet = { name: "Hoja1", matrix: raro };
const columns = { ean: 0, description: 1, qty: 4, price: 5, total: 6 };

let aiCalls = 0;
beforeEach(async () => {
  await db.mappings.clear();
  await db.docs.clear();
  aiCalls = 0;
  setAiCaller(async () => {
    aiCalls++;
    throw new Error("la IA no debería llamarse en esta prueba");
  });
});

describe("Proveedores", () => {
  it("agrupa lo recordado de un mismo proveedor (títulos, nombre y PDF)", async () => {
    const m = { sheet: "Hoja1", headerRow: 1, columns, pricesWithIva: false, ivaRate: 21 };
    await saveMapping(raro, m, "Comercial Yiwu Ejemplo S.L.");
    await saveMapping(raro, m, "Comercial Yiwu Ejemplo", true);
    await db.docs.put({ id: "d1", supplier: "COMERCIAL YIWU EJEMPLO", number: "", date: "", fileName: "", source: "excel", createdAt: 1, lineCount: 0, total: 0 });
    const list = await listSuppliers();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "p:comercial yiwu ejemplo", docCount: 1 });
    expect(list[0].excel?.mapping.columns).toEqual(columns);
    expect(list[0].doc).toBeTruthy();
  });

  it("lo olvidado no sale en la lista", () => {
    const now = Date.now();
    const m = { sheet: "", headerRow: -1, columns: {}, pricesWithIva: false, ivaRate: 21 };
    expect(groupSuppliers([{ key: "p:x", supplier: "X", mapping: m, updatedAt: now, forgotten: true }])).toEqual([]);
  });

  it("elegir el proveedor al importar usa sus columnas, sin IA", async () => {
    await saveMapping(raro, { sheet: "Hoja1", headerRow: 1, columns, pricesWithIva: false, ivaRate: 10, ivaMode: "si" }, "Comercial Yiwu Ejemplo");
    // Otro Excel del mismo proveedor con títulos distintos: por los títulos no se reconocería
    const otro = raro.map((r, i) => (i === 1 ? ["Cod", "Art", "Cajas", "", "Uds", "Precio", "Importe"] : r));
    const s = (await listSuppliers())[0];
    const read = await prepareExcel([{ name: "Hoja1", matrix: otro }], { useAi: true, supplier: s });
    expect(aiCalls).toBe(0);
    expect(read.source).toBe("recordado");
    expect(read.meta.supplier).toBe("Comercial Yiwu Ejemplo");
    expect(read.mapping.ivaRate).toBe(10);
    expect(applyMapping(otro, read.mapping).lines.map((l) => l.qty)).toEqual([12, 24]);
  });

  it("un proveedor creado a mano guarda su IVA y deja que las columnas se detecten solas", async () => {
    const id = await createSupplier("Bazar Nuevo");
    const s = (await getSupplier(id))!;
    await updateSupplier(s, { excel: { ...s.excel!.mapping, ivaMode: "no", pricesWithIva: true } });
    const read = await prepareExcel([sheet], { useAi: false, supplier: (await getSupplier(id))! });
    expect(read.mapping.ivaMode).toBe("no");
    expect(read.mapping.headerRow).toBe(read.auto.headerRow);
    expect(read.mapping.columns).toEqual(read.auto.columns);
  });

  it("cambiar el nombre mueve lo guardado y olvida el nombre antiguo", async () => {
    await saveMapping(raro, { sheet: "Hoja1", headerRow: 1, columns, pricesWithIva: false, ivaRate: 21 }, "Yiwu");
    const s = (await listSuppliers())[0];
    const newId = await updateSupplier(s, { name: "Comercial Yiwu" });
    expect(newId).toBe("p:comercial yiwu");
    expect((await db.mappings.get("p:yiwu"))?.forgotten).toBe(true);
    const list = await listSuppliers();
    expect(list.map((x) => x.name)).toEqual(["Comercial Yiwu"]);
    expect(list[0].excel?.mapping.columns).toEqual(columns);
  });

  it("olvidar un proveedor lo quita de todos los móviles (queda marcado para subir)", async () => {
    await saveMapping(raro, { sheet: "Hoja1", headerRow: 1, columns, pricesWithIva: false, ivaRate: 21 }, "Yiwu");
    await forgetSupplier((await listSuppliers())[0]);
    expect(await listSuppliers()).toEqual([]);
    expect((await db.mappings.toArray()).every((m) => m.forgotten && m.dirty === 1)).toBe(true);
  });
});
