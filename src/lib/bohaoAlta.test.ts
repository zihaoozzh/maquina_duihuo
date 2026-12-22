import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const productos = vi.hoisted(() => vi.fn());
const precios = vi.hoisted(() => vi.fn());
const albaranes = vi.hoisted(() => vi.fn());
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));
vi.mock("./bohao", () => ({
  bestBohaoSupplier: () => null,
  loadBohaoSuppliers: async () => [],
  loadMargin: () => "",
  latestJob: async () => null,
  enqueue: albaranes,
  enqueueProduct: productos,
  enqueuePriceChange: precios,
}));

import { altaSiProcede, AUTO_DESDE, enviarPvpDeLinea } from "./bohaoAlta";
import { sincronizarConBohao } from "./bohaoAuto";
import { db, type DeliveryDoc, type DocLine } from "./db";
import { unitBarcode } from "./ean";

const doc = (createdAt: number): DeliveryDoc => ({ id: "d", supplier: "", number: "", date: "", fileName: "", source: "pdf", createdAt, lineCount: 1, total: 0, pricesWithIva: true, ivaRate: 21 });
const antiguo = doc(AUTO_DESDE - 1);
let n = 0;
const linea = (ean: string): DocLine => ({ id: `l${n++}`, docId: "d", pos: 0, key: ean, ean, ref: "", description: "X", qty: 6, price: 1.504, discount: null, total: null, received: 6, checkedAt: 1 }) as DocLine;

beforeEach(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  [productos, precios, albaranes].forEach((f) => f.mockReset());
  await db.catalog.clear();
  await db.catalog.put({ key: "8435216529809", ean: "8435216529809", name: "CASCANUECES", pvp: 5.99, cost: 2.85, stock: 0, ref: "" } as never);
});

describe("código de la caja grande", () => {
  it("da el de la unidad", () => {
    expect(unitBarcode("18435216529806")).toBe("8435216529809");
    expect(unitBarcode("38435133830324")).toBe("8435133830323");
  });
  it("no inventa con otros códigos", () => {
    expect(unitBarcode("8435216529809")).toBeNull();
    expect(unitBarcode("18435216529807")).toBeNull();
    expect(unitBarcode("")).toBeNull();
  });
});

describe("albarán anterior al envío automático", () => {
  it("crea el producto confirmado con precio, con el coste del albarán tal cual", async () => {
    await altaSiProcede(antiguo, linea("8413805256237"), 1.6);
    expect(productos).toHaveBeenCalledWith("d", expect.objectContaining({ ean: "8413805256237", unit: 1.504, prices_with_iva: false, pvp: 1.6 }));
  });
  it("sin precio de venta no crea nada", async () => {
    await altaSiProcede(antiguo, linea("8413805256237"), null);
    expect(productos).not.toHaveBeenCalled();
  });
  it("al abrirlo no manda nada, aunque esté todo comprobado: el stock no se suma", async () => {
    await sincronizarConBohao(antiguo, [linea("8413805256237")]);
    expect(productos).not.toHaveBeenCalled();
    expect(albaranes).not.toHaveBeenCalled();
  });
  it("con el código de la caja grande no duplica y cambia el PVP de la unidad", async () => {
    const l = linea("18435216529806");
    await altaSiProcede(antiguo, l, 6.5);
    await enviarPvpDeLinea(antiguo, l, 6.5);
    expect(productos).not.toHaveBeenCalled();
    expect(precios).toHaveBeenCalledWith("d", expect.objectContaining({ ean: "8435216529809", pvp: 6.5 }));
  });
});

it("un albarán nuevo sigue creando sin precio de venta", async () => {
  await altaSiProcede(doc(AUTO_DESDE), linea("8413805256237"), null);
  expect(productos).toHaveBeenCalledWith("d", expect.objectContaining({ prices_with_iva: true, pvp: null }));
});
