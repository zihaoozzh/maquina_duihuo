import { describe, expect, it, vi } from "vitest";
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));
import { conPrecioDeCompra, pvpAplicados, type TrabajoDeLinea } from "./bohao";
import { suggestBohaoSuppliers, type BohaoSupplier } from "./bohaoSuppliers";

const list: BohaoSupplier[] = [
  { id: 1, name: "VELAS MARTINEZ MORALES S.L.", nameCn: "VELA LUMAR", cif: "" },
  { id: 9, name: "ALJUAN, S.L.", nameCn: "HEGA", cif: "" },
  { id: 3, name: "丽丽", nameCn: "中信 /", cif: "" },
];

describe("proveedores de Bohao", () => {
  it("sugiere por nombre sin importar S.L. ni mayúsculas", () => {
    expect(suggestBohaoSuppliers("Aljuan SL", list)[0]?.id).toBe(9);
    expect(suggestBohaoSuppliers("velas martinez", list)[0]?.id).toBe(1);
  });
  it("también por el nombre chino y no inventa", () => {
    expect(suggestBohaoSuppliers("HEGA", list)[0]?.id).toBe(9);
    expect(suggestBohaoSuppliers("Proveedor desconocido", list)).toEqual([]);
  });
});

describe("qué ha llegado de verdad a Bohao", () => {
  const job = (line_id: string, o: Partial<TrabajoDeLinea["options"]>, status: TrabajoDeLinea["status"] = "hecho", text = "841: PVP 1.00 -> 2.00"): TrabajoDeLinea => ({ status, options: { line_id, ...o }, result: { text } });
  const yaExiste = "El producto 841 ya existe en Bohao (VASO): no se crea.";
  const noExiste = "El producto 841 no existe en Bohao: se creara con estos precios al comprobarlo.";
  it("un alta de algo que ya existía no ha mandado el precio de compra", () => {
    const r = conPrecioDeCompra([job("a", { unit: 1 }), job("b", { unit: 1 }, "hecho", yaExiste), job("c", { unit: 1 }, "error"), job("d", { unit: 1 }, "pendiente"), job("e", { pvp: 2 })]);
    expect([...r]).toEqual(["a", "d"]);
  });
  it("cuenta el PVP solo si el último trabajo de la línea se aplicó", () => {
    const r = pvpAplicados([
      job("a", { pvp: 3 }), job("a", { pvp: 2 }),
      job("b", { pvp: 3 }, "pendiente"), job("b", { pvp: 2 }),
      job("c", { pvp: 3 }, "hecho", noExiste),
      job("d", { pvp: 3 }, "hecho", yaExiste),
      job("e", { unit: 1 }), job("e", { pvp: 5 }),
    ]);
    expect([...r]).toEqual([["a", 3], ["e", 5]]);
  });
});
