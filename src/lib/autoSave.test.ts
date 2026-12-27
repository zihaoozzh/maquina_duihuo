import { describe, expect, it } from "vitest";
import { totalsProveIt } from "./autoSave";

const line = (qty: number, price: number, extra = {}) => ({ qty, price, discount: null, total: Math.round(qty * price * 100) / 100, ...extra });
const lines = [line(10, 5), line(10, 5)]; // 100 €
const sinIva = { pricesWithIva: false, ivaRate: 21 };
const conIva = { pricesWithIva: true, ivaRate: 21 };

describe("guardar un albarán sin que nadie lo mire", () => {
  it("sin total en el papel, nunca", () => expect(totalsProveIt(lines, [], 0, sinIva)).toBe(false));
  it("si el total no cuadra, nunca", () => expect(totalsProveIt(lines, [150], 0, sinIva)).toBe(false));
  it("si cuadra, con IVA aparte, incluido o con recargo", () => {
    expect(totalsProveIt(lines, [100, 21, 121], 0, sinIva)).toBe(true);
    expect(totalsProveIt(lines, [121], 0, sinIva)).toBe(true);
    expect(totalsProveIt(lines, [100], 0, conIva)).toBe(true);
    expect(totalsProveIt(lines, [100, 21, 5.2, 126.2], 0, sinIva)).toBe(true);
  });
  it("IVA al 10 % con la app en el 21 %: lo mira la persona; con el 10 % puesto, vale", () => {
    expect(totalsProveIt(lines, [100, 110], 0, sinIva)).toBe(false);
    expect(totalsProveIt(lines, [100, 110], 0, conIva)).toBe(false); // un PDF: se tomaba 100 como total con IVA
    expect(totalsProveIt(lines, [100, 110], 0, { pricesWithIva: false, ivaRate: 10 })).toBe(true);
  });
  it("IVA distinto en cada línea, si lo trae el papel", () =>
    expect(totalsProveIt([line(10, 5, { iva: 21 }), line(10, 5, { iva: 10 })], [100, 115.5], 0, sinIva)).toBe(true));
  it("el precio ya lleva IVA pero el papel lo suma: lo mira la persona", () => expect(totalsProveIt(lines, [100, 121], 0, conIva)).toBe(false));
  it("descuentos: el papel enseña también el subtotal antes del descuento", () =>
    expect(totalsProveIt([line(10, 10, { discount: 20, total: 80 })], [100, 80], 0, conIva)).toBe(true));
  it("albarán grande al que le falta un producto de 8 €: antes se daba por bueno", () => {
    const big = Array.from({ length: 50 }, () => line(100, 2));
    expect(totalsProveIt(big, [10008], 0, conIva)).toBe(false);
    expect(totalsProveIt(big, [10000.3], 0, conIva)).toBe(true); // redondeos
  });
  it("descuento del pie", () => expect(totalsProveIt(lines, [90], -10, conIva)).toBe(true));
});
