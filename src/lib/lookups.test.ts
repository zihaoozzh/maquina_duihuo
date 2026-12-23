import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, saveDocument, type NewLine } from "./db";
import { lastSalePrice } from "./lookups";

const line = (x: Partial<NewLine>): NewLine => ({ ean: "", ref: "", description: "x", qty: 1, price: 1, discount: null, total: 1, ...x });
const save = (supplier: string, number: string, lines: NewLine[]) => saveDocument({ supplier, number, date: "2026-12-01", fileName: "a.xlsx", source: "excel" }, lines);

beforeEach(async () => {
  await db.docs.clear();
  await db.lines.clear();
});

describe("lastSalePrice", () => {
  it("lo encuentra por código o por referencia, sin contar la propia línea ni otros productos", async () => {
    await save("A", "1", [line({ ean: "8412345678905", salePrice: 3 }), line({ ref: "AB-1", salePrice: 5 }), line({ ref: "otro", salePrice: 9 })]);
    const id = await save("A", "2", [line({ ean: "8412345678905" }), line({ ref: "ab-1", salePrice: 7 }), line({})]);
    const [byCode, byRef, none] = await db.lines.where("docId").equals(id).sortBy("pos");
    expect(await lastSalePrice(byCode)).toBe(3);
    expect(await lastSalePrice(byRef)).toBe(5);
    expect(await lastSalePrice(none)).toBeNull();
  });
});
