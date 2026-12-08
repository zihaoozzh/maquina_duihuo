import { describe, expect, it } from "vitest";
import { docTotal, lineAmount, netUnit, unitPrice, withVat, withoutVat, pricingOf } from "./pricing";

// Filas inventadas con la misma forma que un presupuesto con precio de lista, 15 % de descuento
// y un importe neto que ya incluye otro descuento implícito (neto 0,331 € sobre lista 0,41 €).
const lines = [
  { qty: 12, price: 0.41, discount: 15, total: 3.97 },
  { qty: 6, price: 2.69, discount: 15, total: 13.03 },
];

describe("ajustes de precios del albarán", () => {
  it("con descuento: precio neto e importe de la línea", () => {
    expect(netUnit(lines[0])).toBeCloseTo(0.3308, 3);
    expect(unitPrice(lines[0], {})).toBeCloseTo(0.3308, 3);
    expect(lineAmount(lines[0], {})).toBe(3.97);
    expect(docTotal(lines, {})).toBe(17);
  });
  it("sin descuento: precio de lista × cantidad", () => {
    const p = { discountOff: true };
    expect(unitPrice(lines[0], p)).toBe(0.41);
    expect(lineAmount(lines[0], p)).toBeCloseTo(4.92, 5);
    expect(docTotal(lines, p)).toBe(21.06);
  });
  it("IVA: se suma el tipo (21 % por defecto) salvo que los precios ya lo lleven", () => {
    expect(withVat(1302.9, {})).toBe(1576.51);
    expect(withVat(1302.9, pricingOf({}))).toBe(1576.51);
    expect(withVat(100, { ivaRate: 10 })).toBe(110);
    expect(withVat(100, { ivaRate: 0 })).toBe(100);
    expect(withVat(100, { pricesWithIva: true })).toBe(100);
    expect(withVat(null, {})).toBeNull();
  });
  it("combinaciones IVA × descuento", () => {
    expect(withVat(docTotal(lines, {}), {})).toBe(20.57);
    expect(withVat(docTotal(lines, { discountOff: true }), { discountOff: true })).toBe(25.48);
  });
  it("coste sin IVA cuando los precios lo llevan incluido", () => {
    expect(withoutVat(121, { pricesWithIva: true })).toBe(100);
    expect(withoutVat(121, { pricesWithIva: true, ivaRate: 10 })).toBe(110);
    expect(withoutVat(100, {})).toBe(100);
  });
  it("líneas sin importe usan cantidad × precio × (1 − dto)", () => {
    const l = { qty: 10, price: 2, discount: 10, total: null };
    expect(lineAmount(l, {})).toBe(18);
    expect(unitPrice(l, {})).toBe(1.8);
  });
});
