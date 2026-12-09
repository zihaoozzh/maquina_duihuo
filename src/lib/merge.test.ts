import { describe, expect, it } from "vitest";
import { mergedMeta } from "./db";

describe("mergedMeta", () => {
  it("junta proveedores y números distintos y toma la fecha más reciente", () => {
    const m = mergedMeta([
      { supplier: "中欧1", number: "A1", date: "2026-12-01", fileName: "a.pdf" },
      { supplier: "中欧2", number: "B2", date: "2026-12-03", fileName: "b.pdf" },
    ]);
    expect(m).toEqual({ supplier: "中欧1 + 中欧2", number: "A1 + B2", date: "2026-12-03" });
  });
  it("no repite el mismo proveedor", () => {
    const m = mergedMeta([
      { supplier: "X", number: "", date: "", fileName: "a" },
      { supplier: "X", number: "", date: "", fileName: "b" },
    ]);
    expect(m).toEqual({ supplier: "X", number: "", date: "" });
  });
});
