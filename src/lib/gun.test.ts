import { describe, expect, it } from "vitest";
import { createKeyBuffer, isNotQty, looksLikeScannedCode } from "./gun";
import { parseSalePrice } from "./salePrice";

describe("código escaneado en una casilla de número", () => {
  it("un código nunca es una cantidad ni un precio", () => {
    for (const c of ["8412345678905", "96385074", "3,508412345678905", "108412345678905", "8412345678905 8412345678905"]) {
      expect(looksLikeScannedCode(c)).toBe(true);
      expect(parseSalePrice(c)).toEqual({ ok: false });
    }
  });
  it("las cantidades y precios de verdad pasan, también los grandes de mayorista", () => {
    for (const c of ["0", "12", "1200", "25000", "3,50", "1.234,56", "0,125"]) expect(looksLikeScannedCode(c)).toBe(false);
    expect(parseSalePrice("1.234,56")).toEqual({ ok: true, value: 1234.56 });
  });
});

describe("límite de cantidad: 999", () => {
  it("más de 999 no se toma como cantidad", () => {
    for (const ok of ["999", "12,5", "0"]) expect(isNotQty(ok, 24)).toBe(false);
    expect(isNotQty("1000", 24)).toBe(true);
    expect(isNotQty("1000", null)).toBe(true);
  });
  it("si el albarán ya trae más de 999, se puede escribir, pero nunca un código de barras", () => {
    expect(isNotQty("1150", 1200)).toBe(false);
    expect(isNotQty("8412345678905", 1200)).toBe(true);
  });
});

describe("pistola con el cursor fuera de las casillas", () => {
  const type = (b: ReturnType<typeof createKeyBuffer>, keys: string[], from = 0, gap = 5) => keys.map((k, i) => b.feed(k, from + i * gap)).at(-1);
  it("junta las cifras hasta el Intro y queda lista para el siguiente", () => {
    const b = createKeyBuffer();
    expect(type(b, [..."8412345678905", "Enter"], 5000)).toBe("8412345678905");
    expect(type(b, [..."96385074", "Enter"], 5200)).toBe("96385074");
  });
  it("ignora las mayúsculas sueltas, un Intro solo y las teclas viejas", () => {
    const b = createKeyBuffer();
    expect(type(b, ["Shift", "T", "A", "0", "3", "2", "Enter"], 5000)).toBe("TA032");
    expect(b.feed("Enter", 5100)).toBeNull();
    b.feed("7", 6000);
    expect(type(b, [..."96385074", "Enter"], 9000)).toBe("96385074");
  });
});
