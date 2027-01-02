import { describe, expect, it } from "vitest";
import { emptyLine, linesContent, toEditable } from "../components/LinesEditor";

const line = toEditable({ id: "a", ean: "8410000000017", ref: "R1", description: "Goma", qty: 24, price: 3.5, discount: null, total: 84 });
const before = linesContent([line]);

describe("cambios sin guardar en las líneas", () => {
  it("desplegar una línea o añadir una vacía no es un cambio", () => {
    expect(linesContent([{ ...line, open: true, warnings: [] }])).toBe(before);
    expect(linesContent([line, emptyLine()])).toBe(before);
  });
  it("el mismo número escrito de otra forma no es un cambio", () => {
    expect(linesContent([{ ...line, price: "3,50" }])).toBe(before);
  });
  it("cambiar, quitar o añadir sí", () => {
    expect(linesContent([{ ...line, qty: "48" }])).not.toBe(before);
    expect(linesContent([{ ...line, qty: "" }])).not.toBe(before);
    expect(linesContent([])).not.toBe(before);
    expect(linesContent([line, { ...emptyLine(), qty: "5" }])).not.toBe(before);
  });
  it("algo escrito que no es un número también se avisa", () => {
    const empty = { ...line, qty: "", total: "" };
    expect(linesContent([{ ...empty, qty: "docena" }])).not.toBe(linesContent([empty]));
  });
});
