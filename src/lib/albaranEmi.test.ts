/** Albarán de un proveedor con «Uds/E», «CNT», «Precio», «CIVA» e «IMP Neto» (cabecera repetida en cada página, con las columnas movidas). */
import { describe, expect, it } from "vitest";
import { isBankRow, parseDocument, type Row } from "./parse";
import { dropWatermarks } from "./rows";
import { guessMapping, applyMapping } from "./excelMapping";

const cell = (text: string, x0: number, w = 30) => ({ text, x0, x1: x0 + w });
const head = (dx: number): Row => [cell("Ref", 50 + dx, 14), cell("Código Barras", 94 + dx, 63), cell("Local Descripción", 202 + dx, 78), cell("CNT", 321 + dx, 19), cell("Precio", 353 + dx, 28), cell("DTO", 403 + dx, 19), cell("CIVA", 447 + dx, 22), cell("IMP Neto", 486 + dx, 41), cell("IVA", 542 + dx, 16)];
const line = (ref: string, ean: string, name: string, qty: string, price: string, civa: string, imp: string, dx = 0): Row => [
  cell(ref, 32 + dx, 40), cell(ean, 82 + dx, 75), cell(name, 169 + dx, 100), cell(qty, 335 + dx, 6), cell(price, 360 + dx, 26), cell(civa, 451 + dx, 27), cell(imp, 508 + dx, 21), cell("21.00", 538 + dx, 26),
];

describe("albarán con precio con IVA y descuento", () => {
  const rows: Row[] = [
    head(0),
    line("8000401", "8052533004019", "Emi EMBUDO", "12", "0.750", "0.690", "6.84"),
    line("8001335", "8052533013356", "Emi FUNDA", "4", "2.750", "2.530", "8.36"),
    head(24), // página 2: las columnas se desplazan
    line("8008226", "8052533082260", "Emi BOTELLA DE AGUA PARA BIC", "12", "2.250", "2.070", "20.53", 24),
    line("8400054", "8052533300548", "Emi CORTINA", "6", "3.750", "3.450", "17.11", 24),
  ];

  it("lee todas las líneas, también las de las páginas con otra posición de columnas", () => {
    const doc = parseDocument(rows);
    expect(doc.lines.map((l) => [l.qty, l.total])).toEqual([[12, 6.84], [4, 8.36], [12, 20.53], [6, 17.11]]);
    expect(doc.lines.every((l) => l.warnings.length === 0)).toBe(true);
    expect(doc.lines[0].discount).toBe(8);
  });

  it("una línea con «BIC» en el nombre y su código de barras no es una fila del banco", () => {
    expect(isBankRow("8008226 8052533082260 Emi BOTELLA DE AGUA PARA BIC 12 2.250 2.070 20.53 21.00")).toBe(false);
    expect(isBankRow("Banco : BBVA ES55 2085 9257 3103 3099 9892")).toBe(true);
  });
});

describe("marcas de agua", () => {
  it("quita las letras enormes que se mezclan con las filas", () => {
    const small = Array.from({ length: 12 }, (_, i) => ({ text: `t${i}`, x0: 0, x1: 10, y: 100 - i, h: 9 }));
    const mark = { text: "FACTURA", x0: 172, x1: 300, y: 290, h: 64 };
    expect(dropWatermarks([...small, mark])).toHaveLength(12);
  });
});

describe("Excel con «Uds/E» y «CNT»", () => {
  it("cantidad = CNT, el precio más alto y descripción local", () => {
    const matrix = [
      ["Serie", "Ref", "Código Barras", "Local Descripción", "Uds/E", "Uds/C", "Caja", "CNT", "Precio", "DTO", "DTO 2", "DTO 3", "CIVA", "IMP(€)"],
      ["1", "8000401", "8052533004019", "Emi EMBUDO", "12", "48", "1", "12", "0.75", "", "", "", "0.69", "8.28"],
      ["2", "8000457", "8052533004576", "Emi BOMBA", "1", "30", "3", "3", "13.5", "", "", "", "12.419", "37.26"],
      ["3", "8001335", "8052533013356", "Emi FUNDA", "4", "12", "1", "4", "2.75", "", "", "", "2.53", "10.12"],
    ];
    const m = guessMapping({ name: "h", matrix });
    expect(m.columns).toMatchObject({ qty: 7, price: 8, description: 3, total: 13 });
    const { lines } = applyMapping(matrix, m);
    // Se guarda «Precio»; «CIVA» es el que cuadra con el importe y da el descuento
    expect(lines.map((l) => [l.price, l.discount])).toEqual([[0.75, 8], [13.5, 8], [2.75, 8]]);
    expect(lines.map((l) => [l.description, l.qty, l.total])).toEqual([["Emi EMBUDO", 12, 8.28], ["Emi BOMBA", 3, 37.26], ["Emi FUNDA", 4, 10.12]]);
    expect(lines.every((l) => l.warnings.length === 0)).toBe(true);
  });
});
