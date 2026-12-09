import { describe, expect, it } from "vitest";
import { mergedMeta, mergedPricing } from "./db";

describe("mergedMeta", () => {
  it("junta proveedores y números distintos y toma la fecha más reciente", () => {
    const m = mergedMeta([
      { supplier: "中欧1", number: "A1", date: "2026-12-01", fileName: "a.pdf" },
      { supplier: "中欧2", number: "B2", date: "2026-12-03", fileName: "b.pdf" },
    ]);
    expect(m).toEqual({ supplier: "中欧1 + 中欧2", number: "A1 + B2", date: "2026-12-03" });
  });
  it("no repite el mismo proveedor", () => {
    const m = mergedMeta([
      { supplier: "X", number: "", date: "", fileName: "a" },
      { supplier: "X", number: "", date: "", fileName: "b" },
    ]);
    expect(m).toEqual({ supplier: "X", number: "", date: "" });
  });
});

describe("mergedPricing", () => {
  it("el descuento solo queda desactivado si lo estaba en todos", () => {
    expect(mergedPricing([{ discountOff: true, ivaRate: 21 }, { discountOff: false }]).discountOff).toBe(false);
    expect(mergedPricing([{ discountOff: true }, { discountOff: true }]).discountOff).toBe(true);
  });
  it("«ya lleva IVA» solo si todos lo llevan", () => {
    expect(mergedPricing([{ pricesWithIva: true }, { pricesWithIva: false }]).pricesWithIva).toBe(false);
    expect(mergedPricing([{ pricesWithIva: true, ivaRate: 10 }, { pricesWithIva: true }])).toEqual({ pricesWithIva: true, ivaRate: 10, discountOff: false });
  });
});
