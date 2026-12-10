import { describe, expect, it } from "vitest";
import { docTotal, lineAmount, unitPrice, withVat, withoutVat, pricingOf } from "./pricing";

// Filas inventadas con la misma forma que un presupuesto con precio de lista, 15 % de descuento
// y un importe neto que ya incluye otro descuento implícito (neto 0,331 € sobre lista 0,41 €).
const lines = [
  { qty: 12, price: 0.41, discount: 15, total: 3.97 },
  { qty: 6, price: 2.69, discount: 15, total: 13.03 },
];

describe("ajustes de precios del albarán", () => {
  it("precio unitario siempre sin descuento; importes con descuento", () => {
    expect(unitPrice(lines[0], {})).toBe(0.41);
    expect(unitPrice(lines[0], { discountOff: true })).toBe(0.41);
    expect(lineAmount(lines[0], {})).toBe(3.97);
    expect(docTotal(lines, {})).toBe(17);
  });
  it("sin precio: se deduce del importe sin descuento", () => {
    expect(unitPrice({ qty: 10, price: null, discount: 10, total: 18 }, {})).toBe(2);
  });
  it("albaranes unidos: cada línea conserva su precio y su descuento", () => {
    const merged = [
      { qty: 10, price: 5, discount: null, total: 50 },
      { qty: 10, price: 5, discount: 10, total: 45 },
    ];
    expect(merged.map((l) => unitPrice(l, {}))).toEqual([5, 5]);
    expect(docTotal(merged, {})).toBe(95);
  });
  it("IVA: se suma el tipo (21 % por defecto) salvo que los precios ya lo lleven", () => {
    expect(withVat(1302.9, {})).toBe(1576.51);
    expect(withVat(1302.9, pricingOf({}))).toBe(1576.51);
    expect(withVat(100, { ivaRate: 10 })).toBe(110);
    expect(withVat(100, { ivaRate: 0 })).toBe(100);
    expect(withVat(100, { pricesWithIva: true })).toBe(100);
    expect(withVat(null, {})).toBeNull();
  });
  it("IVA sobre el total con descuento", () => {
    expect(withVat(docTotal(lines, {}), {})).toBe(20.57);
  });
  it("coste sin IVA cuando los precios lo llevan incluido", () => {
    expect(withoutVat(121, { pricesWithIva: true })).toBe(100);
    expect(withoutVat(121, { pricesWithIva: true, ivaRate: 10 })).toBe(110);
    expect(withoutVat(100, {})).toBe(100);
  });
  it("líneas sin importe usan cantidad × precio × (1 − dto)", () => {
    const l = { qty: 10, price: 2, discount: 10, total: null };
    expect(lineAmount(l, {})).toBe(18);
    expect(unitPrice(l, {})).toBe(2);
  });
});
