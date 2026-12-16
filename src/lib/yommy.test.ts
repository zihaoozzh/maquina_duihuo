/** Albarán de Yommy (LETOEUROPA): «€/UD C.IVA» es el neto tras descuentos en cascada («15%,5%,8%»), sin IVA. */
import { describe, expect, it } from "vitest";
import { parseDocument, type Row } from "./parse";
import { docTotalWithTax, unitWithLineIva } from "./pricing";

const c = (text: string, x0: number, w = 30) => ({ text, x0, x1: x0 + w });
const head: Row = [c("EAN", 30, 20), c("REF", 130, 20), c("DESCRIPCION", 230, 80), c("UD PAQ.", 400, 25), c("UD", 440, 10), c("€/UD", 470, 25), c("DESC.", 520, 25), c("€/UD C.IVA", 580, 40), c("TOTAL C.IVA", 640, 45), c("IVA", 700, 15), c("IVA R", 730, 20)];
const line = (ean: string, ref: string, d: string, paq: string, qty: string, p: string, dto: string, net: string, tot: string, iva: string, r: string): Row => [
  c(ean, 20, 90), c(ref, 125, 40), c(d, 200, 150), c(paq, 408, 6), c(qty, 436, 25), c(p, 472, 25), c(dto, 515, 50), c(net, 585, 25), c(tot, 645, 25), c(iva, 700, 18), c(r, 730, 20),
];

describe("albarán Yommy", () => {
  const rows: Row[] = [
    head,
    line("3435419402466", "YM0246", "Guantes de ducha con masajeador", "1", "12.00", "1,043", "15%,5%,8%", "0,774", "9,29", "21%", "5.2%"),
    line("3435419415688", "YM1568", "MANTA PARA MASCOTAS 60*80cm", "1", "8.00", "4,130", "5%,8%", "3,609", "28,87", "21%", "5.2%"),
    line("3435419465225", "YM6522", "EMPAPADORES PARA MASCOTAS", "4", "40.00", "2,373", "15%,5%,8%", "1,763", "70,51", "21%", "5.2%"),
    line("3435419427506", "YM2750", "Hueso prensado piel", "1", "12.00", "1,153", "5%,8%", "1,008", "12,10", "10%", "1.4%"),
    line("3435419448297", "YM4829-4", "CUNA REDONDA DE MASCOTA", "1", "1.00", "36,100", "5%,8%", "31,550", "31,55", "21%", "5.2%"),
  ];
  it("lee precio de lista, descuento en cascada e importe", () => {
    const doc = parseDocument(rows);
    expect(doc.lines.map((l) => [l.qty, l.price, l.discount, l.total])).toEqual([
      [12, 1.043, 25.71, 9.29],
      [8, 4.13, 12.6, 28.87],
      [40, 2.373, 25.71, 70.51],
      [12, 1.153, 12.6, 12.1],
      [1, 36.1, 12.6, 31.55],
    ]);
  });

  it("lee el IVA y el recargo de cada línea", () => {
    const doc = parseDocument(rows);
    expect(doc.lines.map((l) => [l.iva, l.recargo])).toEqual([[21, 5.2], [21, 5.2], [21, 5.2], [10, 1.4], [21, 5.2]]);
  });

  it("el total con impuestos usa el IVA y el recargo de cada línea", () => {
    const lines = parseDocument(rows).lines;
    const p = { pricesWithIva: false, ivaRate: 21 };
    // 9,29+28,87+70,51+31,55 (=140,22) al 26,2 % y 12,10 al 11,4 %
    expect(docTotalWithTax(lines, p)).toBe(Math.round((140.22 * 1.262 + 12.1 * 1.114) * 100) / 100);
  });

  it("a Bohao va el precio de lista sin descuento y con el IVA de la línea", () => {
    const [a, , , h] = parseDocument(rows).lines;
    const p = { pricesWithIva: false, ivaRate: 21 };
    expect(unitWithLineIva(a, p)).toBe(1.2620);
    expect(unitWithLineIva(h, p)).toBe(1.2683);
  });
});
