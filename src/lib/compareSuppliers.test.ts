import { describe, expect, it } from "vitest";
import { cheaperElsewhere, compareSuppliers, pctLess, supplierKey, unitCostNoVat, type CompareDoc, type CompareLine } from "./compareSuppliers";

const EAN = "8412345678905";
let n = 0;
const line = (docId: string, price: number | null, extra: Partial<CompareLine> = {}): CompareLine => ({
  id: `l${++n}`,
  docId,
  key: EAN,
  ean: EAN,
  description: "Pegamento",
  qty: 10,
  price,
  discount: null,
  total: null,
  ...extra,
});
const doc = (id: string, supplier: string, date = "2026-12-01", extra: Partial<CompareDoc> = {}): CompareDoc => ({ id, supplier, date, createdAt: 0, ...extra });

describe("compareSuppliers", () => {
  it("dice qué proveedor es más barato y por cuánto", () => {
    const docs = [doc("a", "Proveedor A"), doc("b", "Proveedor B")];
    const res = compareSuppliers([line("a", 1.2), line("b", 1.05)], docs);
    expect(res).toHaveLength(1);
    expect(res[0].offers.map((o) => o.supplier)).toEqual(["Proveedor B", "Proveedor A"]);
    expect(res[0].offers[0].price).toBe(1.05);
    expect(res[0].saving).toBe(0.15);
    expect(res[0].doubts).toEqual([]);
  });

  it("no muestra nada con un solo proveedor o con el mismo precio", () => {
    expect(compareSuppliers([line("a", 1.2), line("a2", 1.1)], [doc("a", "A"), doc("a2", "a.")])).toEqual([]);
    expect(compareSuppliers([line("a", 1.2), line("b", 1.2)], [doc("a", "A"), doc("b", "B")])).toEqual([]);
  });

  it("usa el albarán más reciente de cada proveedor", () => {
    const docs = [doc("a1", "A", "2026-01-01"), doc("a2", "A", "2026-06-01"), doc("b", "B", "2026-03-01")];
    const res = compareSuppliers([line("a1", 0.9), line("a2", 1.3), line("b", 1.0)], docs);
    expect(res[0].offers.map((o) => [o.supplier, o.price])).toEqual([["B", 1.0], ["A", 1.3]]);
  });

  it("aplica el descuento y quita el IVA si el albarán lo trae incluido (marcado como aproximado)", () => {
    const docs = [doc("a", "A", "2026-01-01", { pricesWithIva: true, ivaRate: 21 }), doc("b", "B")];
    // A: 1,21 con IVA → 1,00 sin IVA. B: 1,25 con 20 % de descuento → 1,00. Iguales: nada que decir.
    expect(compareSuppliers([line("a", 1.21), line("b", 1.25, { discount: 20 })], docs)).toEqual([]);
    const res = compareSuppliers([line("a", 1.21), line("b", 1.5, { discount: 20 })], docs);
    expect(res[0].offers[0].supplier).toBe("A");
    expect(res[0].saving).toBe(0.2);
    expect(res[0].doubts).toContain("approx");
  });

  it("usa el importe de la línea entre la cantidad cuando lo hay (descuentos en cascada)", () => {
    expect(unitCostNoVat({ qty: 10, price: 2, discount: 10, total: 15 }, {})).toEqual({ price: 1.5, approx: false });
  });

  it("ignora gratis, sin precio, referencias internas y albaranes sin proveedor", () => {
    const docs = [doc("a", "A"), doc("b", "B"), doc("c", "")];
    expect(compareSuppliers([line("a", 1), line("b", 0)], docs)).toEqual([]);
    expect(compareSuppliers([line("a", 1), line("b", null)], docs)).toEqual([]);
    expect(compareSuppliers([line("a", 1, { key: "REF12" }), line("b", 2, { key: "REF12" })], docs)).toEqual([]);
    expect(compareSuppliers([line("a", 1), line("c", 2)], docs)).toEqual([]);
  });

  it("avisa de que puede ser precio por caja si uno es más de 3 veces el otro", () => {
    const res = compareSuppliers([line("a", 1), line("b", 12)], [doc("a", "A"), doc("b", "B")]);
    expect(res[0].doubts).toContain("box");
  });

  it("agrupa el mismo proveedor escrito distinto", () => {
    expect(supplierKey("  Bazar  Cañón, S.L. ")).toBe(supplierKey("bazar cañon sl"));
  });
});

describe("cheaperElsewhere", () => {
  it("lista los productos del albarán que otro proveedor vende más barato", () => {
    const docs = [doc("a", "A"), doc("b", "B"), doc("c", "C")];
    const lines = [line("a", 1.2), line("b", 1.05), line("c", 1.1), line("a", 3, { key: "8410000000001", ean: "8410000000001", description: "Cinta" }), line("b", 3.5, { key: "8410000000001", ean: "8410000000001", description: "Cinta" })];
    const res = cheaperElsewhere("a", lines, docs);
    expect(res).toHaveLength(1);
    expect(res[0].comparison.name).toBe("Pegamento");
    expect(res[0].best.supplier).toBe("B");
    expect(res[0].diff).toBe(0.15);
    // En el albarán de B el pegamento es el más barato, pero la cinta es más barata en A
    expect(cheaperElsewhere("b", lines, docs).map((r) => [r.comparison.name, r.best.supplier, r.diff])).toEqual([["Cinta", "A", 0.5]]);
    // En el de C, B es más barato; la Cinta no está en C
    expect(cheaperElsewhere("c", lines, docs).map((r) => [r.comparison.name, r.best.supplier, r.diff])).toEqual([["Pegamento", "B", 0.05]]);
  });

  it("compara con el precio de este albarán aunque sea antiguo", () => {
    const docs = [doc("a1", "A", "2026-01-01"), doc("a2", "A", "2026-06-01"), doc("b", "B")];
    const lines = [line("a1", 1.5), line("a2", 1.0), line("b", 1.2)];
    expect(cheaperElsewhere("a1", lines, docs)[0].diff).toBe(0.3);
    expect(cheaperElsewhere("a2", lines, docs)).toEqual([]);
  });

  it("porcentaje", () => {
    expect(pctLess(1.2, 1.08)).toBe(10);
    expect(pctLess(0, 1)).toBe(0);
  });
});
