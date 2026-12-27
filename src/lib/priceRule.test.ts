/** Precio de compra «Como en el papel» o «Con IVA» (datos inventados) */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { applyMapping, effectiveIva, guessMapping, ivaAdvice } = await import("./excelMapping");
const { applyPriceRule, getPriceRule, setPriceRule, withPriceRule } = await import("./priceRule");
const { findSavedMapping, saveMapping } = await import("./mappings");
const { docTotalWithTax } = await import("./pricing");
const { db } = await import("./db");

const [A, B, C] = ["8410000000012", "8410000000029", "8410000000036"];

/** Un Excel, como lo guardaría la tienda con cada regla */
function stored(matrix: string[][], rule: "papel" | "con_iva", patch: Partial<ReturnType<typeof guessMapping>> = {}) {
  const sheets = [{ name: "h", matrix }];
  const mapping = withPriceRule(sheets, { ...guessMapping(sheets[0]), ...patch }, rule);
  const { lines } = applyMapping(matrix, mapping);
  const iva = effectiveIva(matrix, mapping, lines);
  const s = applyPriceRule(lines, { pricesWithIva: iva.pricesWithIva, ivaRate: mapping.ivaRate }, rule);
  return { mapping, lines: s.lines, pricing: s.pricing, total: docTotalWithTax(s.lines, s.pricing), advice: ivaAdvice(matrix, mapping, lines) };
}

const listing = [
  ["REFERENCIA", "EAN", "TÍTULO", "CANTIDAD", "PRECIO", "DTO", "IMPORTE", "Importe Impuestos"],
  ["1", A, "VASO", "10", "2", "0", "20", "2.42"],
  ["2", B, "COPA", "6", "3.7", "30", "15.54", "3.1339"], // con el descuento ya hecho
  ["3", C, "MANGO", "24", "0.5", "10", "10.8", "0.5445"], // no se confunde con 0,50 € + 10 % de IVA
];

const delivery = [
  ["Código de barras", "Descripción", "Cantidad", "Precio", "Dto", "CIVA", "Importe"],
  [A, "VASO", "10", "2", "24", "1.8392", "15.2"],
  [B, "COPA", "10", "1", "10", "1.089", "9"],
  ["", "", "", "", "", "Base imponible", "24.2"],
  ["", "", "", "", "", "Total", "29.28"],
];

const plain = [
  ["Código de barras", "Descripción", "Cantidad", "Precio", "Importe"],
  [A, "VASO", "10", "2", "20"],
  [B, "COPA", "10", "10", "100"],
  ["", "", "", "Base imponible", "120"],
  ["", "", "", "Total", "145.2"],
];

describe("cómo guarda la tienda el precio de compra", () => {
  beforeEach(async () => {
    await Promise.all([db.meta.clear(), db.mappings.clear()]);
  });

  it("sin elegir nada, el precio se guarda como en el papel", async () => {
    expect(await getPriceRule()).toBe("papel");
    expect(stored(listing, "papel").lines.map((l) => l.price)).toEqual([2, 3.7, 0.5]);
    expect(stored(delivery, "papel").lines.map((l) => l.price)).toEqual([2, 1]);
    expect(stored(plain, "papel")).toMatchObject({ pricing: { pricesWithIva: false }, total: 145.2 });
    await setPriceRule("con_iva");
    expect(await getPriceRule()).toBe("con_iva");
  });

  it("con IVA: usa el precio con IVA del listado, el de antes del descuento", () => {
    const r = stored(listing, "con_iva");
    expect(r.lines.map((l) => [l.price, l.discount, l.total])).toEqual([[2.42, 0, 24.2], [4.477, 30, 18.8], [0.605, 10, 13.07]]);
    expect(r.pricing.pricesWithIva).toBe(true);
  });

  it("con IVA: de «Precio» y «CIVA» guarda el más alto, sin sumarle otra vez el IVA", () => {
    const r = stored(delivery, "con_iva");
    expect(r.lines.map((l) => [l.price, l.discount, l.total])).toEqual([[2, 8.05, 18.39], [1.089, null, 10.89]]);
    expect(r.total).toBe(29.28);
  });

  it("con IVA: si el Excel no trae el precio con IVA, se suma (el de cada línea y su recargo)", () => {
    const r = stored(plain, "con_iva");
    expect(r.lines.map((l) => [l.price, l.total])).toEqual([[2.42, 24.2], [12.1, 121]]);
    expect(r.total).toBe(145.2);
    const own = applyPriceRule([{ qty: 2, price: 10, discount: null, total: 20, iva: 4, recargo: 0.5 }, { qty: 1, price: null, discount: null, total: null }], { ivaRate: 21 }, "con_iva");
    expect(own.lines).toMatchObject([{ price: 10.45, total: 20.9 }, { price: null, total: null }]);
  });

  it("si el precio del papel ya lleva IVA no se suma otra vez", () => {
    const lines = [{ qty: 2, price: 10, discount: null, total: 20 }];
    expect(applyPriceRule(lines, { pricesWithIva: true, ivaRate: 21 }, "con_iva")).toEqual({ lines, pricing: { pricesWithIva: true, ivaRate: 21 } });
  });

  it("cambiar de regla vale también para los proveedores ya guardados, y lo que se recuerda de ellos no cambia", async () => {
    // Lo aprendido con «Como en el papel»: a los precios de este proveedor hay que sumarles el IVA
    for (const m of [listing, delivery]) {
      expect(stored(m, "papel").advice.learn).toBe("si");
      const again = stored(m, "con_iva", { ivaMode: "si" });
      expect(again.lines).toEqual(stored(m, "con_iva").lines);
      expect(again.advice).toEqual({});
    }
    const { mapping } = stored(listing, "con_iva", { ivaMode: "si" });
    expect(mapping.taxedUnit).toEqual({ column: 7, listed: true });
    await saveMapping(listing, { ...mapping, pricesWithIva: true }, "Proveedor Ejemplo");
    const saved = (await findSavedMapping(listing, mapping.headerRow, ""))!.mapping;
    expect(saved).toEqual({ ...stored(listing, "papel").mapping, ivaMode: "si", pricesWithIva: false });
    expect(stored(listing, "papel", saved).lines.map((l) => l.price)).toEqual([2, 3.7, 0.5]);
  });
});
