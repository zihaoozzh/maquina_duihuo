import { describe, expect, it } from "vitest";
import { docTotal, lineAmount, realCost, unitPrice, withVat, withoutVat, pricingOf, priceChanged, sameButVat } from "./pricing";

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

describe("lo que cuesta de verdad una unidad, para avisar si el precio de venta es menor", () => {
  const l = (extra = {}) => ({ qty: 10, price: 10, discount: 50, total: 50, ...extra });
  it("cuenta el descuento, el IVA y el recargo", () => {
    expect(realCost(l(), {})).toBe(6.05); // vender a 9 no es perder dinero aunque el precio de lista sea 10
    expect(realCost(l({ recargo: 5.2 }), {})).toBe(6.31);
    expect(realCost(l({ iva: 4 }), {})).toBe(5.2);
    expect(realCost(l(), { pricesWithIva: true })).toBe(5);
  });
  it("un «descuento» que solo quita el IVA no abarata nada", () => expect(realCost(l({ price: 1, discount: 17.355, total: 8.26 }), { pricesWithIva: true })).toBe(1));
  it("sin precio no se sabe", () => expect(realCost({ qty: null, price: null, discount: null, total: null }, {})).toBeNull());
});

describe("¿ha cambiado el precio de compra?", () => {
  it("el redondeo no cuenta; un céntimo sí; en lo muy barato, el 2 %", () => {
    expect(priceChanged(1.64, 1.638)).toBe(false);
    expect(priceChanged(1.65, 1.64)).toBe(true);
    expect(priceChanged(0.035, 0.03)).toBe(true);
    expect(priceChanged(1, null)).toBe(false);
    expect(priceChanged(null, 1)).toBe(false);
    expect(priceChanged(1, 0)).toBe(false);
  });
  it("Bohao con IVA y el albarán sin él (o al revés) es el mismo precio", () => {
    expect(sameButVat(1, 1.21, {}, {})).toBe(true);
    expect(sameButVat(1.21, 1, {}, {})).toBe(true);
    expect(sameButVat(1, 1.1, { iva: 10 }, {})).toBe(true);
    expect(sameButVat(1, 1.3, {}, {})).toBe(false);
  });
});
