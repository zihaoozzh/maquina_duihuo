import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, saveDocument, type NewLine } from "./db";
import { docMatches, findDuplicate, lastPurchasePrice, lastSalePrice } from "./lookups";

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

describe("lastPurchasePrice", () => {
  const EAN = "8412345678905";
  const at = (supplier: string, date: string, l: Partial<NewLine>, pricing = {}) => saveDocument({ supplier, number: date, date, fileName: "a.xlsx", source: "excel", ...pricing }, [line(l)]);
  const before = async (docId: string) => lastPurchasePrice((await db.lines.where("docId").equals(docId).first())!);

  it("el del albarán anterior más reciente, no el de uno más nuevo", async () => {
    await at("A", "2026-10-01", { ean: EAN, price: 1 });
    await at("B", "2026-11-01", { ean: EAN, price: 1.5 });
    const id = await at("A", "2026-12-01", { ean: EAN, price: 2 });
    await at("A", "2026-12-20", { ean: EAN, price: 9 });
    expect(await before(id)).toBe(1.5);
  });
  it("no cuentan devoluciones, regalos ni otro producto con la misma referencia en otro proveedor", async () => {
    await at("A", "2026-10-01", { ean: EAN, qty: -2, price: 1 });
    await at("A", "2026-10-02", { ean: EAN, price: 0, total: 0 });
    await at("B", "2026-10-03", { ref: "R-1", price: 7 });
    expect(await before(await at("A", "2026-12-01", { ean: EAN, ref: "R-1", price: 2 }))).toBeNull();
  });
  it("la misma referencia vale en el mismo proveedor, salvo que el código de barras sea otro", async () => {
    await at("A", "2026-10-01", { ref: "R-1", price: 3 });
    await at("A", "2026-10-02", { ref: "R-1", ean: "8412345678912", price: 5 });
    expect(await before(await at("A", "2026-12-01", { ean: EAN, ref: "r-1", price: 2 }))).toBe(3);
  });
  it("si un albarán lleva IVA y el otro no, se comparan igual", async () => {
    await at("A", "2026-10-01", { ean: EAN, price: 1.21 }, { pricesWithIva: true });
    expect(await before(await at("A", "2026-12-01", { ean: EAN, price: 1 }))).toBe(1);
    expect(await before(await at("A", "2026-12-02", { ean: EAN, price: 1.21 }, { pricesWithIva: true }))).toBe(1.21);
  });
});

describe("findDuplicate", () => {
  it("mismo proveedor y número, aunque cambien mayúsculas o espacios", async () => {
    const id = await save("Yanling Zhou", "A 123", [line({})]);
    expect((await findDuplicate("YANLING ZHOU", "a123"))?.id).toBe(id);
  });
  it("no molesta con otro proveedor, otro número o sin número", async () => {
    await save("Yanling Zhou", "123", [line({})]);
    await save("Yanling Zhou", "", [line({})]);
    expect(await findDuplicate("Otro", "123")).toBeUndefined();
    expect(await findDuplicate("Yanling Zhou", "124")).toBeUndefined();
    expect(await findDuplicate("Yanling Zhou", "")).toBeUndefined();
  });
});

it("docMatches busca por proveedor, archivo o número", () => {
  const d = { supplier: "Jardín Sol", number: "F-2332", fileName: "x.pdf" };
  expect(docMatches(d, "jardin")).toBe(true);
  expect(docMatches(d, "2332")).toBe(true);
  expect(docMatches(d, "x.pdf")).toBe(false);
  expect(docMatches({ ...d, supplier: "" }, "x.pdf")).toBe(true);
});
