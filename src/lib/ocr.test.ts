import { describe, expect, it } from "vitest";
import { wordsToRows, type OcrWord } from "./ocr";
import { parseDocument } from "./parse";

const w = (text: string, x0: number, y0: number, confidence = 90): OcrWord => ({
  text,
  confidence,
  bbox: { x0, y0, x1: x0 + text.length * 9, y1: y0 + 16 },
});

describe("OCR → filas", () => {
  it("agrupa las palabras por línea y en orden de arriba abajo", () => {
    const rows = wordsToRows([w("abajo", 10, 200), w("arriba", 10, 20), w("derecha", 300, 22)]);
    expect(rows.map((r) => r.map((c) => c.text))).toEqual([["arriba", "derecha"], ["abajo"]]);
  });

  it("ignora lo casi ilegible", () => {
    expect(wordsToRows([w("ruido", 0, 0, 10)])).toEqual([]);
  });

  it("una tabla leída de una foto se convierte en líneas de producto", () => {
    const row = (y: number, cells: [string, number][]) => cells.map(([t, x]) => w(t, x, y));
    const words = [
      ...row(20, [["Código", 10], ["Descripción", 200], ["Cantidad", 500], ["Precio", 650], ["Importe", 800]]),
      ...row(60, [["8410076472519", 10], ["Galletas", 200], ["2", 520], ["1,50", 660], ["3,00", 810]]),
      ...row(100, [["96385074", 10], ["Leche", 200], ["3", 520], ["0,90", 660], ["2,70", 810]]),
    ];
    const doc = parseDocument(wordsToRows(words));
    expect(doc.lines.map((l) => [l.ean, l.qty, l.price, l.total])).toEqual([
      ["8410076472519", 2, 1.5, 3],
      ["96385074", 3, 0.9, 2.7],
    ]);
  });
});
