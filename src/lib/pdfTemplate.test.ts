/**
 * Plantillas de PDF: la IA enseña una vez y el lector propio lee el resto.
 * Primer PDF de un proveedor raro → IA + plantilla guardada; segundo PDF del mismo proveedor → sin IA.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => false, getUserId: () => null, notifyLocalChange: () => {} }));

const { planPdf, learnLayout, readWithLayout, readsWell } = await import("./pdfTemplate");
const { saveMapping } = await import("./mappings");
const { sheetFromAiDocument } = await import("./ai");
const { parseDocument } = await import("./parse");
const { db } = await import("./db");
type Row = import("./parse").Row;

/** Fila con celdas en zonas fijas: [texto, x0, x1] */
const row = (...cells: [string, number, number][]): Row => cells.map(([text, x0, x1]) => ({ text, x0, x1 }));

// Proveedor con columnas en orden raro y sin títulos: primero el importe, luego el precio y al final la cantidad.
// El lector de siempre las confunde; una plantilla aprendida de la IA las lee bien.
const layoutRows = (items: { ref: string; name: string; qty: string; price: string; total: string }[], total: string, supplier = "Distribuciones Raras S.L."): Row[] => [
  row([supplier, 40, 200]),
  row(["Albarán 4411", 40, 120], ["Fecha 05/12/2026", 300, 400]),
  ...items.map((i) => row([i.ref, 40, 70], [i.name, 90, 190], [i.total, 200, 230], [i.price, 255, 275], [i.qty, 300, 330])),
  row(["Total albarán", 300, 360], [total, 370, 400]),
];

const first = layoutRows(
  [
    { ref: "A1001", name: "Galletas Maria 800g", qty: "24", price: "1,35", total: "32,40" },
    { ref: "A1002", name: "Leche entera 1L", qty: "12", price: "0,89", total: "10,68" },
    { ref: "A1003", name: "Aceite girasol 1L", qty: "6", price: "2,10", total: "12,60" },
  ],
  "55,68",
);
const second = layoutRows(
  [
    { ref: "B2001", name: "Cafe molido 250g", qty: "10", price: "2,50", total: "25,00" },
    { ref: "B2002", name: "Azucar 1kg", qty: "12", price: "0,95", total: "11,40" },
    { ref: "B2003", name: "Arroz largo 1kg", qty: "20", price: "1,05", total: "21,00" },
  ],
  "57,40",
);

const aiLines = [
  { ean: "", ref: "A1001", description: "Galletas Maria 800g", qty: 24, price: 1.35, discount: null, total: 32.4 },
  { ean: "", ref: "A1002", description: "Leche entera 1L", qty: 12, price: 0.89, discount: null, total: 10.68 },
  { ean: "", ref: "A1003", description: "Aceite girasol 1L", qty: 6, price: 2.1, discount: null, total: 12.6 },
];

beforeEach(async () => {
  await db.mappings.clear();
});

describe("plantillas de PDF", () => {
  it("el primer PDF raro no se lee bien con el lector de siempre (hace falta la IA)", async () => {
    expect(readsWell(parseDocument(first))).toBe(false);
    const plan = await planPdf(first);
    expect(plan.kind).toBe("ai");
  });

  it("de la lectura de la IA se aprende una plantilla que lee bien el propio PDF", () => {
    const layout = learnLayout(first, aiLines, [55.68]);
    expect(layout).not.toBeNull();
    expect(Object.keys(layout!.cols).sort()).toEqual(["description", "price", "qty", "ref", "total"]);
    const doc = readWithLayout(first, layout!);
    expect(doc.lines.map((l) => [l.ref, l.qty, l.price, l.total])).toEqual([
      ["A1001", 24, 1.35, 32.4],
      ["A1002", 12, 0.89, 10.68],
      ["A1003", 6, 2.1, 12.6],
    ]);
    expect(readsWell(doc)).toBe(true);
  });

  it("segundo PDF del mismo proveedor: se lee con la plantilla, sin IA", async () => {
    // Primer documento: la IA lee y se guarda la plantilla al importar
    const layout = learnLayout(first, aiLines, [55.68])!;
    const ai = sheetFromAiDocument({ supplier: "Distribuciones Raras S.L.", number: "4411", date: "2026-12-05", prices_include_iva: false, iva_rate: 21, total_without_iva: 55.68, total_with_iva: null, lines: aiLines });
    await saveMapping(ai.sheet.matrix, { ...ai.mapping, layout }, "Distribuciones Raras S.L.", true);

    const plan = await planPdf(second);
    expect(plan.kind).toBe("local");
    if (plan.kind !== "local") return;
    expect(plan.via).toBe("plantilla");
    expect(plan.doc.lines.map((l) => [l.ref, l.qty, l.price, l.total])).toEqual([
      ["B2001", 10, 2.5, 25],
      ["B2002", 12, 0.95, 11.4],
      ["B2003", 20, 1.05, 21],
    ]);
  });

  it("si la plantilla falla con un documento nuevo, se vuelve a la IA (aprende otra vez)", async () => {
    const layout = learnLayout(first, aiLines, [55.68])!;
    const ai = sheetFromAiDocument({ supplier: "Distribuciones Raras S.L.", number: "1", date: "2026-12-05", prices_include_iva: false, iva_rate: 21, total_without_iva: 55.68, total_with_iva: null, lines: aiLines });
    await saveMapping(ai.sheet.matrix, { ...ai.mapping, layout }, "Distribuciones Raras S.L.", true);
    // Mismo proveedor, pero con otra maquetación (columnas movidas): la plantilla ya no cuadra
    const moved: Row[] = second.map((r) => r.map((c) => ({ ...c, x0: c.x0 + 60, x1: c.x1 + 60 })));
    const plan = await planPdf(moved);
    expect(plan.kind).toBe("ai");
  });

  it("no aprende si lo que lee la IA no se encuentra en el PDF", () => {
    const wrong = aiLines.map((l) => ({ ...l, qty: 999, price: 9.99, total: 9999 }));
    expect(learnLayout(first, wrong, [55.68])).toBeNull();
  });
});
