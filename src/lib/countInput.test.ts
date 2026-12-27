import { describe, expect, it } from "vitest";
import { createKeyBuffer, interpretCount, looksLikeBarcode, looksLikeScannedCode, suggestedAdd } from "./countInput";

describe("looksLikeBarcode", () => {
  it("un EAN-13 o EAN-8 es un código", () => {
    expect(looksLikeBarcode("8436539078173")).toBe(true);
    expect(looksLikeBarcode("96385074")).toBe(true);
  });
  it("5 cifras o más es un código", () => {
    expect(looksLikeBarcode("12345")).toBe(true);
    expect(looksLikeBarcode("10000")).toBe(true);
  });
  it("más de 999 es un código (umbral claro)", () => {
    expect(looksLikeBarcode("999")).toBe(false);
    expect(looksLikeBarcode("1000")).toBe(true);
    expect(looksLikeBarcode("4321")).toBe(true);
  });
  it("si empieza por 0 y tiene más de una cifra es un código", () => {
    expect(looksLikeBarcode("0")).toBe(false);
    expect(looksLikeBarcode("01")).toBe(true);
    expect(looksLikeBarcode("0012")).toBe(true);
  });
  it("las cantidades normales no son códigos", () => {
    for (const q of ["1", "6", "24", "48", "120", "500", "999", "0,5", "12,5", "-6", " 24 "]) expect(looksLikeBarcode(q)).toBe(false);
  });
});

describe("looksLikeScannedCode (precio de venta)", () => {
  it("8 cifras o más es un código; un precio no", () => {
    expect(looksLikeScannedCode("8436539078173")).toBe(true);
    expect(looksLikeScannedCode("3,50")).toBe(false);
    expect(looksLikeScannedCode("1250")).toBe(false);
  });
});

describe("interpretCount", () => {
  it("primera caja: lo escrito es el total", () => {
    expect(interpretCount("24", 0, "add")).toEqual({ kind: "ok", total: 24, delta: 24 });
  });
  it("segunda caja: se suma a lo que ya se lleva (24 + 24 = 48)", () => {
    expect(interpretCount("24", 24, "add")).toEqual({ kind: "ok", total: 48, delta: 24 });
  });
  it("un negativo resta (48 − 6 = 42)", () => {
    expect(interpretCount("-6", 48, "add")).toEqual({ kind: "ok", total: 42, delta: -6 });
  });
  it("no se puede quedar por debajo de 0", () => {
    expect(interpretCount("-30", 24, "add")).toEqual({ kind: "negative", total: -6 });
  });
  it("decimales con coma (kilos)", () => {
    expect(interpretCount("0,5", 1, "add")).toEqual({ kind: "ok", total: 1.5, delta: 0.5 });
  });
  it("corregir el total: lo escrito reemplaza", () => {
    expect(interpretCount("40", 48, "total")).toEqual({ kind: "ok", total: 40, delta: -8 });
    expect(interpretCount("-1", 48, "total")).toEqual({ kind: "invalid" });
  });
  it("un código de barras nunca se guarda como cantidad", () => {
    expect(interpretCount("8436539078173", 0, "add")).toEqual({ kind: "barcode", code: "8436539078173" });
    expect(interpretCount("8436539078173", 24, "total")).toEqual({ kind: "barcode", code: "8436539078173" });
    // Lo que había escrito + el código pegado detrás también es un código, no 248436539078173 unidades
    expect(interpretCount("248436539078173", 0, "add").kind).toBe("barcode");
  });
  it("vacío o texto raro", () => {
    expect(interpretCount("", 0, "add")).toEqual({ kind: "empty" });
    expect(interpretCount("abc", 0, "add")).toEqual({ kind: "invalid" });
    expect(interpretCount("-1000", 2000, "add")).toEqual({ kind: "invalid" });
  });
});

describe("suggestedAdd", () => {
  it("primera vez: la cantidad del albarán", () => {
    expect(suggestedAdd(48, 0, false)).toBe("48");
    expect(suggestedAdd(null, 0, false)).toBe("1");
    expect(suggestedAdd(2.5, 0, false)).toBe("2,5");
  });
  it("ya contado y faltan: lo que falta", () => {
    expect(suggestedAdd(48, 24, true)).toBe("24");
  });
  it("ya completo o sin cantidad: vacío", () => {
    expect(suggestedAdd(48, 48, true)).toBe("");
    expect(suggestedAdd(48, 50, true)).toBe("");
    expect(suggestedAdd(null, 5, true)).toBe("");
  });
});

describe("createKeyBuffer (pistola sin casilla)", () => {
  it("junta las teclas y devuelve el código al pulsar Intro", () => {
    const b = createKeyBuffer();
    let out: string | null = null;
    "8436539078173".split("").forEach((k, i) => (out = b.feed(k, i * 5)));
    expect(out).toBeNull();
    expect(b.feed("Enter", 100)).toBe("8436539078173");
  });
  it("teclas sueltas o muy separadas no forman un código", () => {
    const b = createKeyBuffer(1000);
    b.feed("1", 0);
    b.feed("2", 5000);
    expect(b.feed("Enter", 5010)).toBeNull();
  });
  it("Mayúsculas (códigos con letras) no corta el código; un espacio sí", () => {
    const b = createKeyBuffer();
    ["Shift", "A", "B", "1", "2"].forEach((k, i) => b.feed(k, i));
    expect(b.feed("Enter", 10)).toBe("AB12");
    ["1", "2", " ", "3", "4"].forEach((k, i) => b.feed(k, 20 + i));
    expect(b.feed("Enter", 30)).toBeNull();
  });
});
