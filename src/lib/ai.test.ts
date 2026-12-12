import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// La base de datos compartida no hace falta: la IA se simula (nunca se llama a la de verdad)
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { absurdLine, askAiExcel, excelSample, mappingFromAi, setAiCaller, sheetFromAiDocument } = await import("./ai");
const { prepareAiDocument, prepareExcel, scoreMapping } = await import("./importer");
const { forgetMapping, mappingKeys, saveMapping } = await import("./mappings");
const { applyMapping, effectiveIva } = await import("./excelMapping");
const { db } = await import("./db");

// Excel de un proveedor «raro»: sin títulos claros, cantidad en la columna E y cajas en la C
const raro = [
  ["Comercial Yiwu Ejemplo"],
  ["Nº 778", "", "2026-12-01"],
  ["A", "B", "C", "D", "E", "F", "G"],
  ["8410076472519", "Galletas María 800g", "2", "", "12", "1,35", "16,2"],
  ["96385074", "Leche entera 1L", "1", "", "24", "0,89", "21,36"],
  ["", "", "", "", "", "Total", "37,56"],
];
const sheet = { name: "Hoja1", matrix: raro };
const aiAnswer = {
  header_row: 2,
  columns: { ean: 0, ref: null, description: 1, qty: 4, price: 5, discount: null, total: 6 },
  prices_include_iva: null,
  iva_rate: 21,
  supplier: "Comercial Yiwu Ejemplo",
  number: "778",
  date: "2026-12-01",
};

beforeEach(async () => {
  await db.mappings.clear();
  setAiCaller(async () => {
    throw new Error("la IA no debería llamarse en esta prueba");
  });
});

describe("IA: columnas de un Excel", () => {
  it("convierte la respuesta en columnas y la aplica bien", () => {
    const m = mappingFromAi(sheet, aiAnswer)!;
    expect(m.columns).toEqual({ ean: 0, description: 1, qty: 4, price: 5, total: 6 });
    const { lines } = applyMapping(raro, m);
    expect(lines.map((l) => [l.ean, l.qty, l.price])).toEqual([
      ["8410076472519", 12, 1.35],
      ["96385074", 24, 0.89],
    ]);
  });

  it("rechaza respuestas sin sentido (columnas que no existen o repetidas)", () => {
    expect(mappingFromAi(sheet, { ...aiAnswer, columns: { ...aiAnswer.columns, qty: 40 } })).toBeNull();
    expect(mappingFromAi(sheet, { ...aiAnswer, columns: { ...aiAnswer.columns, price: 4 } })).toBeNull();
    expect(mappingFromAi(sheet, { ...aiAnswer, columns: { ...aiAnswer.columns, qty: null } })).toBeNull();
    expect(mappingFromAi(sheet, { ...aiAnswer, header_row: 99 })).toBeNull();
  });

  it("solo manda unas filas de un Excel grande", () => {
    const big = Array.from({ length: 500 }, (_, i) => [`fila ${i}`, "x".repeat(200)]);
    const sample = excelSample(big);
    expect(sample.length).toBeLessThan(60);
    expect(sample[0][1].length).toBe(80);
    expect(sample.at(-1)![0]).toBe("fila 499");
  });

  it("si la IA falla, devuelve null (se usa la detección de siempre)", async () => {
    setAiCaller(async () => {
      throw new Error("sin internet");
    });
    expect(await askAiExcel(sheet)).toBeNull();
  });
});

describe("importar: proveedor nuevo vs recordado", () => {
  it("proveedor nuevo: pregunta a la IA y usa sus columnas si cuadran con el total", async () => {
    const calls: unknown[] = [];
    setAiCaller(async (body) => (calls.push(body), aiAnswer));
    const read = await prepareExcel([sheet], { useAi: true });
    expect(calls).toHaveLength(1);
    expect((calls[0] as { kind: string }).kind).toBe("excel");
    expect(read.source).toBe("ia");
    expect(scoreMapping(raro, read.mapping, read.footerTotals)).toBe(3); // cuadra con 37,56
  });

  it("proveedor recordado (otro móvil ya lo importó): no se llama a la IA", async () => {
    await saveMapping(raro, mappingFromAi(sheet, aiAnswer)!, "Comercial Yiwu Ejemplo");
    const read = await prepareExcel([sheet], { useAi: true });
    expect(read.source).toBe("recordado");
    expect(read.mapping.columns.qty).toBe(4);
  });

  it("«Olvidar» hace que vuelva a ser nuevo (y se sincroniza como olvidado)", async () => {
    const m = mappingFromAi(sheet, aiAnswer)!;
    await saveMapping(raro, m, "Comercial Yiwu Ejemplo");
    await forgetMapping(mappingKeys(raro, m, "Comercial Yiwu Ejemplo"));
    const saved = await db.mappings.toArray();
    expect(saved.every((s) => s.forgotten && s.dirty === 1)).toBe(true);
    setAiCaller(async () => aiAnswer);
    expect((await prepareExcel([sheet], { useAi: true })).source).toBe("ia");
  });

  it("si la IA no cuadra y la detección de siempre sí, gana la de siempre", async () => {
    const claro = [
      ["Código", "Descripción", "Cantidad", "Precio", "Importe"],
      ["8410076472519", "Galletas María 800g", "12", "1,35", "16,2"],
      ["96385074", "Leche entera 1L", "24", "0,89", "21,36"],
      ["", "", "", "Total", "37,56"],
    ];
    // La IA se equivoca: toma el importe como precio
    setAiCaller(async () => ({ ...aiAnswer, header_row: 0, columns: { ean: 0, ref: null, description: 1, qty: 2, price: 4, discount: null, total: null } }));
    const read = await prepareExcel([{ name: "H", matrix: claro }], { useAi: true });
    expect(read.source).toBe("auto");
    expect(read.mapping.columns.price).toBe(3);
  });

  it("sin IA (desactivada o sin internet): detección de siempre, sin llamar", async () => {
    const read = await prepareExcel([sheet], { useAi: false });
    expect(read.source).toBe("auto");
  });
});

describe("IA: PDF y fotos", () => {
  const doc = {
    supplier: "Bazar Ejemplo",
    number: "F-12",
    date: "2026-12-02",
    prices_include_iva: false,
    iva_rate: 21,
    total_without_iva: 37.56,
    total_with_iva: 45.45,
    lines: [
      { ean: "8410076472519", ref: "", description: "Galletas María 800g", qty: 12, price: 1.35, discount: null, total: 16.2 },
      { ean: "96385074", ref: "", description: "Leche entera 1L", qty: 24, price: 0.89, discount: null, total: 21.36 },
    ],
  };

  it("las líneas leídas pasan por la misma pantalla que un Excel y cuadran con el total", async () => {
    const read = await prepareAiDocument(doc);
    expect(read.fromDocument).toBe(true);
    expect(read.source).toBe("ia");
    const matrix = read.sheets[0].matrix;
    const { lines } = applyMapping(matrix, read.mapping);
    expect(lines.map((l) => [l.qty, l.price, l.total])).toEqual([
      [12, 1.35, 16.2],
      [24, 0.89, 21.36],
    ]);
    expect(scoreMapping(matrix, read.mapping, read.footerTotals)).toBe(3);
    expect(effectiveIva(matrix, read.mapping, lines).pricesWithIva).toBe(false);
  });

  it("sin totales, el IVA lo decide lo que leyó la IA", () => {
    const { sheet: s, mapping } = sheetFromAiDocument({ ...doc, total_with_iva: null, total_without_iva: null, prices_include_iva: true });
    const { lines } = applyMapping(s.matrix, mapping);
    expect(effectiveIva(s.matrix, mapping, lines)).toEqual({ pricesWithIva: true, reason: "ia_con" });
  });

  it("marca cantidades o precios imposibles", () => {
    expect(absurdLine({ ...doc.lines[0], qty: -3 })).toBe(true);
    expect(absurdLine({ ...doc.lines[0], price: 5e6 })).toBe(true);
    expect(absurdLine(doc.lines[0])).toBe(false);
    expect(sheetFromAiDocument({ ...doc, lines: [{ ...doc.lines[0], qty: 1e9 }] }).absurd).toBe(1);
  });

  it("recuerda el IVA y las filas quitadas del proveedor, no las columnas", async () => {
    const first = await prepareAiDocument(doc);
    await saveMapping(first.sheets[0].matrix, { ...first.mapping, ivaMode: "no", excluded: ["96385074|Leche entera 1L"] }, "Bazar Ejemplo", true);
    expect((await db.mappings.toArray()).map((m) => m.key)).toEqual(["doc:p:bazar ejemplo"]);
    const again = await prepareAiDocument(doc);
    expect(again.source).toBe("recordado");
    expect(again.mapping.ivaMode).toBe("no");
    expect(applyMapping(again.sheets[0].matrix, again.mapping).lines).toHaveLength(1);
  });
});
