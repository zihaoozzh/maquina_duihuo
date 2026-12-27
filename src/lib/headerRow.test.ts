import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";

// Sin base de datos compartida
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { applyMapping, guessMapping } = await import("./excelMapping");
const { prepareExcel } = await import("./importer");
const { saveMapping } = await import("./mappings");

const titles = ["Código de barras", "Descripción", "Cantidad", "Precio", "Importe"];
const rows = [
  ["2999000000012", "PLATO", "1", "1", "1"],
  ["2999000000029", "VASO", "2", "2", "4"],
  ["2999000000036", "TAZA", "1", "3", "3"],
];

it("lo recordado de un proveedor vale aunque los títulos estén en otra fila", async () => {
  const before = { name: "Hoja1", matrix: [["HOGAR SL"], ["Albarán", "H-1"], ["Fecha", "27/12/2026"], [], titles, ...rows] };
  await saveMapping(before.matrix, guessMapping(before), "HOGAR SL");
  const now = { name: "Hoja1", matrix: [titles, ...rows] };
  const read = await prepareExcel([now], { useAi: false, findShared: async () => [] });
  expect(read.source).toBe("recordado");
  expect(applyMapping(now.matrix, read.mapping).lines.map((l) => l.description)).toEqual(["PLATO", "VASO", "TAZA"]);
});
