import { describe, expect, it } from "vitest";
import { decodeCsv, readSheets } from "./excel";

const utf8 = (s: string) => new TextEncoder().encode(s);
const buf = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;
const rows = (s: string) => readSheets(buf(utf8(s)))[0].matrix;

describe("CSV: los números se leen como están escritos", () => {
  it("la coma decimal no se pierde (1,50 no es 150)", () => {
    expect(rows("EAN;Nombre;Cant;Precio;Importe\n8412345678905;Vaso;10;1,50;15,00\n8412345678905;Taza;1000;1,50;1.500,00\n")).toEqual([
      ["EAN", "Nombre", "Cant", "Precio", "Importe"],
      ["8412345678905", "Vaso", "10", "1,50", "15,00"],
      ["8412345678905", "Taza", "1000", "1,50", "1.500,00"],
    ]);
  });
  it("conserva los ceros de delante y no convierte nombres en fechas", () => {
    expect(rows('EAN,Name,Qty,Price\n0012345678905,3-4,10,1.50\n8412345678905,"Taza, azul",2,"1,50"\n').slice(1)).toEqual([
      ["0012345678905", "3-4", "10", "1.50"],
      ["8412345678905", "Taza, azul", "2", "1,50"],
    ]);
  });
  it('quita el ="…" con el que algunos programas protegen los códigos', () => {
    expect(rows('EAN;Cant\n="0012345678905";2\n')[1]).toEqual(["0012345678905", "2"]);
  });
  it("un .xls que por dentro es una página web también conserva la coma", () => {
    const m = rows("<html><body><table><tr><td>EAN</td><td>Precio</td></tr><tr><td>8412345678905</td><td>1,50</td></tr></table></body></html>");
    expect(m[1]).toEqual(["8412345678905", "1,50"]);
  });
});

describe("CSV: letras", () => {
  it("chino guardado por Excel en chino (GBK)", () => {
    // 条码,品名,单价 / 杯子
    const gbk = new Uint8Array([0xcc, 0xf5, 0xc2, 0xeb, 0x2c, 0xc6, 0xb7, 0xc3, 0xfb, 0x2c, 0xb5, 0xa5, 0xbc, 0xdb, 0x0a, 0x31, 0x2c, 0xb1, 0xad, 0xd7, 0xd3, 0x2c, 0x32]);
    expect(decodeCsv(gbk)).toBe("条码,品名,单价\n1,杯子,2");
  });
  it("español guardado por Excel en español (windows-1252)", () => {
    const latin = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
    for (const s of ["Descripción;Código;Año", "PEQUEÑO ALBARÁN;Nº 3", "ÁÉ;x", "CIGÜEÑA;MUÑÓN"]) expect(decodeCsv(latin(s))).toBe(s);
  });
  it("«Texto Unicode» de Excel (UTF-16)", () => {
    const s = "条码\tCódigo";
    const b = new Uint8Array(2 + s.length * 2);
    b.set([0xff, 0xfe]);
    [...s].forEach((c, i) => b.set([c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8], 2 + i * 2));
    expect(decodeCsv(b)).toBe(s);
  });
});
