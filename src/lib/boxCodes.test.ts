import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addCount, db, saveDocument, type DocLine } from "./db";
import { canRemember, findScannedLine, forgetBoxCode, knownProductName, loadBoxCodes, rememberBoxCode } from "./boxCodes";

const BOX = "18410000000019";
const line = (over: Partial<DocLine>) => ({ ean: "", ref: "", description: "", qty: 24, price: 1, discount: null, total: 24, ...over });
const doc = (supplier: string) => ({ supplier, number: "1", date: "2026-12-21", fileName: "", source: "excel" as const });
const linesOf = (id: string) => db.lines.where("docId").equals(id).sortBy("pos");

async function scan(code: string, docId: string) {
  const d = (await db.docs.get(docId))!;
  return findScannedLine(code, await linesOf(docId), d.supplier, await loadBoxCodes());
}

describe("«Es este producto»: códigos recordados", () => {
  beforeEach(async () => {
    await Promise.all([db.docs.clear(), db.lines.clear(), db.meta.clear(), db.counts.clear(), db.catalog.clear()]);
  });

  it("el código de la caja abre el producto, también en otro albarán de otro proveedor", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" }), line({ ean: "8410000000029", description: "Agua" })]);
    expect(await scan(BOX, a)).toBeUndefined();
    await rememberBoxCode(BOX, (await linesOf(a))[1], "Uno");
    expect(await scan(BOX, a)).toMatchObject({ remembered: true, line: { description: "Agua" } });
    const b = await saveDocument(doc("Dos"), [line({ ean: "8410000000029", description: "Agua 1L" })]);
    expect(await scan(BOX, b)).toMatchObject({ remembered: true, line: { description: "Agua 1L" } });
    const c = await saveDocument(doc("Dos"), [line({ ean: "8410000000012", description: "Leche" })]);
    expect(await scan(BOX, c)).toBeUndefined();
  });

  it("si el código ya es de otra línea del albarán, manda el albarán", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" })]);
    await rememberBoxCode(BOX, (await linesOf(a))[0], "Uno");
    const b = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" }), line({ ean: BOX, description: "Galletas" })]);
    expect(await scan(BOX, b)).toMatchObject({ remembered: false, line: { description: "Galletas" } });
    // Aunque esa línea ya esté comprobada y la recordada no
    await addCount((await linesOf(b))[1].id, 24);
    expect(await scan(BOX, b)).toMatchObject({ remembered: false, line: { description: "Galletas" } });
    // También si es la referencia de otra línea
    const c = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" }), line({ ref: BOX, description: "Pan" })]);
    expect(await scan(BOX, c)).toMatchObject({ remembered: false, line: { description: "Pan" } });
  });

  it("recordar no cambia el producto ni la cantidad", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" })]);
    const before = await linesOf(a);
    await rememberBoxCode(BOX, before[0], "Uno");
    expect(await linesOf(a)).toEqual(before);
    expect(await db.counts.count()).toBe(0);
  });

  it("se corrige: olvidar y elegir otro", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" }), line({ ean: "8410000000029", description: "Agua" })]);
    const [leche, agua] = await linesOf(a);
    await rememberBoxCode(BOX, leche, "Uno");
    expect(await knownProductName(BOX)).toBe("Leche");
    await forgetBoxCode(BOX);
    expect(await scan(BOX, a)).toBeUndefined();
    expect(await knownProductName(BOX)).toBe("");
    await rememberBoxCode(BOX, agua, "Uno");
    expect((await scan(BOX, a))?.line.id).toBe(agua.id);
  });

  it("producto sin código de barras: por referencia, solo del mismo proveedor (también en un albarán juntado)", async () => {
    const a = await saveDocument(doc("Bazar Uno S.L."), [line({ ref: "A-10", description: "Vaso" })]);
    await rememberBoxCode(BOX, (await linesOf(a))[0], "Bazar Uno S.L.");
    const same = await saveDocument(doc("BAZAR UNO"), [line({ ref: "a-10", description: "Vaso azul" })]);
    const other = await saveDocument(doc("Dos"), [line({ ref: "A-10", description: "Tornillo" })]);
    const merged = await saveDocument(doc("Dos + Bazar Uno"), [line({ ref: "A-10", description: "Vaso" })]);
    expect((await scan(BOX, same))?.line.description).toBe("Vaso azul");
    expect(await scan(BOX, other)).toBeUndefined();
    expect((await scan(BOX, merged))?.line.description).toBe("Vaso");
  });

  it("sin código ni referencia: por nombre, pero nunca si hay dos iguales", async () => {
    const a = await saveDocument(doc("Uno"), [line({ description: "Camiseta" }), line({ description: "Camiseta" })]);
    const second = (await linesOf(a))[1];
    await rememberBoxCode(BOX, second, "Uno");
    expect((await scan(BOX, a))?.line.id).toBe(second.id);
    const one = await saveDocument(doc("Uno"), [line({ description: "camiseta" })]);
    expect((await scan(BOX, one))?.line.description).toBe("camiseta");
    const two = await saveDocument(doc("Uno"), [line({ description: "Camiseta" }), line({ description: "Camiseta" })]);
    expect(await scan(BOX, two)).toBeUndefined();
  });

  it("un código «0» del albarán no identifica al producto", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "0", ref: "A1", description: "Vaso" })]);
    await rememberBoxCode(BOX, (await linesOf(a))[0], "Uno");
    const b = await saveDocument(doc("Uno"), [line({ ean: "0", ref: "B2", description: "Plato" })]);
    expect(await scan(BOX, b)).toBeUndefined();
  });

  it("abre primero la línea sin comprobar del mismo producto", async () => {
    const a = await saveDocument(doc("Uno"), [line({ ean: "8410000000012" }), line({ ean: "8410000000012" })]);
    const [first, second] = await linesOf(a);
    await rememberBoxCode(BOX, first, "Uno");
    await addCount(first.id, 24);
    expect((await scan(BOX, a))?.line.id).toBe(second.id);
  });

  it("avisa de que el código ya es de otro producto conocido", async () => {
    await saveDocument(doc("Uno"), [line({ ean: "8410000000012", description: "Leche" })]);
    expect(await knownProductName("8410000000012")).toBe("Leche");
    expect(await knownProductName(BOX)).toBe("");
  });

  it("solo se recuerdan códigos, no nombres ni números cortos", () => {
    expect([BOX, "CAJA-123", "08410"].map(canRemember)).toEqual([true, true, true]);
    expect(["", "24", "leche", "0000", "leche 1L"].map(canRemember)).toEqual([false, false, false, false, false]);
  });
});
