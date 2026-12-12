import { describe, expect, it } from "vitest";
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
