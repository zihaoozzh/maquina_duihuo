import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const enviar = vi.hoisted(() => vi.fn());
const estado = vi.hoisted(() => vi.fn());
vi.mock("./bohao", () => ({ enqueuePriceChange: enviar, estadoTrabajo: estado }));

import { db, type DocLine } from "./db";
import { cambiarPrecioDeVenta, cambioDePrecio, cambioRaro, revisarCambioDePrecio } from "./precioCaja";

const KEY = "8435216529809";
const producto = { key: KEY, ean: KEY, name: "CASCANUECES", pvp: 5.99, cost: 2.85, stock: 3, ref: KEY };
const linea = (id: string, ean: string, salePrice: number | null) => ({ id, docId: "d", pos: 0, key: ean, ean, ref: "", description: "", qty: 1, price: 1, discount: null, total: 1, received: 0, salePrice, dirty: 0 }) as DocLine;
const pvpDe = async (id: string) => (await db.lines.get(id))!.salePrice;

beforeEach(async () => {
  enviar.mockReset().mockResolvedValue(undefined);
  estado.mockReset();
  await Promise.all([db.catalog.clear(), db.lines.clear(), db.meta.clear()]);
  await db.catalog.put(producto);
});

describe("cambiar el precio al escanear", () => {
  it("manda a la caja solo el PVP, y el catálogo no cambia hasta que la caja contesta", async () => {
    await cambiarPrecioDeVenta(producto, 6.5);
    const [, job, jobId] = enviar.mock.calls[0];
    expect(job).toMatchObject({ kind: "precio", ean: KEY, pvp: 6.5 });
    expect(job).not.toHaveProperty("unit");
    estado.mockResolvedValue({ status: "pendiente", result: null });
    await revisarCambioDePrecio(KEY);
    expect((await db.catalog.get(KEY))!.pvp).toBe(5.99);
    estado.mockResolvedValue({ status: "hecho", result: { text: "PVP 5.99 -> 6.50" } });
    await revisarCambioDePrecio(KEY);
    expect(estado).toHaveBeenLastCalledWith(jobId);
    expect((await db.catalog.get(KEY))!.pvp).toBe(6.5);
    expect((await cambioDePrecio(KEY))!.estado).toBe("hecho");
  });

  it.each([
    { status: "error", result: { error: "x" } },
    { status: "cancelado", result: null },
    { status: "hecho", result: { text: "El producto 1 no existe en Bohao: se creara con estos precios al comprobarlo." } },
  ])("si la caja no lo cambia ($status), se avisa y sigue el precio de antes", async (job) => {
    await cambiarPrecioDeVenta(producto, 6.5);
    estado.mockResolvedValue(job);
    await revisarCambioDePrecio(KEY);
    expect((await cambioDePrecio(KEY))!.estado).toBe("error");
    expect((await db.catalog.get(KEY))!.pvp).toBe(5.99);
  });

  it("los albaranes no vuelven a mandar el precio viejo", async () => {
    await db.lines.bulkPut([linea("a", KEY, 5.99), linea("caja", "18435216529806", 5.99), linea("vacia", KEY, null), linea("otro", "8413805256237", 5.99)]);
    await cambiarPrecioDeVenta(producto, 6.5);
    expect([await pvpDe("a"), await pvpDe("caja"), await pvpDe("vacia"), await pvpDe("otro")]).toEqual([6.5, 6.5, null, 5.99]);
    expect((await db.lines.get("a"))!.dirty).toBe(1);
  });

  it("sin conexión no cambia nada", async () => {
    await db.lines.put(linea("a", KEY, 5.99));
    enviar.mockRejectedValue(new Error("sin red"));
    await expect(cambiarPrecioDeVenta(producto, 6.5)).rejects.toThrow();
    expect(await cambioDePrecio(KEY)).toBeNull();
    expect(await pvpDe("a")).toBe(5.99);
  });

  it("si se cambia dos veces seguidas, vale el último", async () => {
    await cambiarPrecioDeVenta(producto, 6.5);
    estado.mockImplementation(async () => {
      await cambiarPrecioDeVenta(producto, 7);
      return { status: "hecho", result: null };
    });
    await revisarCambioDePrecio(KEY);
    expect(await cambioDePrecio(KEY)).toMatchObject({ pvp: 7, estado: "enviando" });
  });
});

it("avisa si el precio parece mal escrito", () => {
  expect(cambioRaro(3.5, 350)).toBe(true);
  expect(cambioRaro(3.5, 0.35)).toBe(true);
  expect(cambioRaro(3.5, 4.5)).toBe(false);
  expect(cambioRaro(null, 350)).toBe(false);
});
