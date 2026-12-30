import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const productos = vi.hoisted(() => vi.fn());
const precios = vi.hoisted(() => vi.fn());
const enviadas = vi.hoisted(() => vi.fn());
const albaranes = vi.hoisted(() => vi.fn());
const ultimo = vi.hoisted(() => vi.fn());
const puestos = vi.hoisted(() => vi.fn());
vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));
vi.mock("./bohao", () => ({
  bestBohaoSupplier: () => null,
  loadBohaoSuppliers: async () => [],
  latestJob: ultimo,
  pvpYaEnviados: puestos,
  enqueue: albaranes,
  enqueueProduct: productos,
  enqueuePriceChange: precios,
  lineasConPrecioEnviado: enviadas,
}));

import { altaSiProcede, AUTO_DESDE, enviarCambiosDePrecio, enviarPreciosAlSubir, enviarPvpDeLinea } from "./bohaoAlta";
import { enviarApuntados, reintentarEnvio, sincronizarConBohao, terminarAlSalir } from "./bohaoAuto";
import { db, type DeliveryDoc, type DocLine } from "./db";
import { unitBarcode } from "./ean";

const doc = (createdAt: number): DeliveryDoc => ({ id: "d", supplier: "", number: "", date: "", fileName: "", source: "pdf", createdAt, lineCount: 1, total: 0, pricesWithIva: true, ivaRate: 21 });
const antiguo = doc(AUTO_DESDE - 1);
let n = 0;
const linea = (ean: string): DocLine => ({ id: `l${n++}`, docId: "d", pos: 0, key: ean, ean, ref: "", description: "X", qty: 6, price: 1.504, discount: null, total: null, received: 6, checkedAt: 1 }) as DocLine;

beforeEach(async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  [productos, precios, albaranes].forEach((f) => f.mockReset());
  enviadas.mockReset().mockResolvedValue(new Set());
  ultimo.mockReset().mockResolvedValue(null);
  puestos.mockReset().mockResolvedValue(new Map());
  await db.meta.put({ key: "catalog", value: {} });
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
  expect(productos).toHaveBeenCalledWith("d", expect.objectContaining({ unit: 1.504, prices_with_iva: false, pvp: null }));
});

describe("precio de compra al subir el albarán", () => {
  const subido = (id: string, hace = 0) => ({ ...doc(Date.now() - hace), id });
  it("manda el de los productos que ya existen, una sola vez aunque la pantalla llame a la vez", async () => {
    const d = subido("p1");
    const ls = [linea("8435216529809"), linea("8413805256237")];
    await Promise.all([enviarPreciosAlSubir(d, ls), enviarPreciosAlSubir(d, ls)]);
    expect(precios).toHaveBeenCalledTimes(1);
    expect(precios).toHaveBeenCalledWith("p1", expect.objectContaining({ kind: "precio", ean: "8435216529809", unit: 1.504, prices_with_iva: false }));
  });
  it("no repite lo que ya mandó otro móvil", async () => {
    const l = linea("8435216529809");
    enviadas.mockResolvedValue(new Set([l.id]));
    await enviarPreciosAlSubir(subido("p2"), [l]);
    expect(precios).not.toHaveBeenCalled();
  });
  it("abrir un albarán de hace días no pisa el precio de Bohao", async () => {
    await enviarPreciosAlSubir(subido("p3", 3 * 24 * 3600 * 1000), [linea("8435216529809")]);
    expect(precios).not.toHaveBeenCalled();
  });
  it("si falla la conexión, lo vuelve a intentar", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = subido("p4"), l = linea("8435216529809");
    enviadas.mockRejectedValueOnce(new Error("sin red"));
    await enviarPreciosAlSubir(d, [l]);
    await enviarPreciosAlSubir(d, [l]);
    expect(precios).toHaveBeenCalledTimes(1);
  });
});

describe("albarán con el IVA incluido: a Bohao va el precio tal cual, sin quitarle el IVA", () => {
  it("al terminar de comprobar", async () => {
    const l = { ...linea("8435216529809"), discount: 15 };
    await sincronizarConBohao({ ...doc(AUTO_DESDE), bohaoId: 135 }, [l]);
    expect(albaranes).toHaveBeenCalledWith("d", expect.objectContaining({ unit: { [l.id]: 1.504 }, prices_with_iva: false }));
  });
  it("al corregir el precio de una línea", async () => {
    const l = linea("8435216529809");
    await enviarCambiosDePrecio(doc(AUTO_DESDE), [l], [{ ...l, price: 1.69 }]);
    expect(precios).toHaveBeenCalledWith("d", expect.objectContaining({ unit: 1.69, prices_with_iva: false }));
  });
});

describe("envío del albarán al terminar", () => {
  const nuevo = () => ({ ...doc(AUTO_DESDE), bohaoId: 135 });
  it("tras un error no se reenvía solo, aunque se abra en otro móvil; con «Reintentar» sí", async () => {
    ultimo.mockResolvedValue({ status: "error", options: { auto: true } });
    const ls = [linea("8435216529809")];
    await sincronizarConBohao(nuevo(), ls);
    expect(albaranes).not.toHaveBeenCalled();
    await reintentarEnvio(nuevo(), ls);
    expect(albaranes).toHaveBeenCalledTimes(1);
  });
  it("espera a que lo contado esté subido: el agente lee la cantidad de la base de datos compartida", async () => {
    const l = linea("8435216529809");
    await db.counts.put({ id: "c1", lineId: l.id, kind: "sumar", qty: 6, at: 1, by: null, dirty: 1 });
    await sincronizarConBohao(nuevo(), [l]);
    expect(albaranes).not.toHaveBeenCalled();
    await db.counts.update("c1", { dirty: 0 });
    await sincronizarConBohao(nuevo(), [l]);
    expect(albaranes).toHaveBeenCalledTimes(1);
  });
  it("lo devuelto no se da de alta ni manda su precio, y no retrasa el envío", async () => {
    const devuelto = { ...linea("8413805256237"), qty: -7, received: 0 };
    await sincronizarConBohao(nuevo(), [linea("8435216529809"), devuelto], undefined, false, true);
    expect(productos).not.toHaveBeenCalled();
    expect(albaranes).toHaveBeenCalledTimes(1);
    albaranes.mockReset();
    await sincronizarConBohao(nuevo(), [devuelto]);
    expect(albaranes).not.toHaveBeenCalled();
  });
  it("caja a caja: con 2 de 6 aún comprobando no se da por terminado; al terminar sí", async () => {
    const l = { ...linea("8435216529809"), received: 2 };
    await sincronizarConBohao(nuevo(), [l], undefined, false, true);
    expect(albaranes).not.toHaveBeenCalled();
    await sincronizarConBohao(nuevo(), [l]);
    expect(albaranes).toHaveBeenCalledTimes(1);
  });
  it("si ha llegado todo, se envía sin esperar a «Terminar de comprobar»", async () => {
    await sincronizarConBohao(nuevo(), [linea("8435216529809")], undefined, false, true);
    expect(albaranes).toHaveBeenCalledTimes(1);
  });
  describe("sale del albarán antes de que suba lo contado", () => {
    const guardar = async (received = 6) => {
      const l = { ...linea("8435216529809"), received };
      await Promise.all([db.docs.clear(), db.lines.clear(), db.counts.clear(), db.meta.delete("bohao-por-enviar")]);
      await db.docs.put(nuevo());
      await db.lines.put(l);
      await db.counts.put({ id: "s1", lineId: l.id, kind: "sumar", qty: received, at: 1, by: null, dirty: 1 });
      return l;
    };
    const subido = () => db.counts.update("s1", { dirty: 0 });
    it("se envía solo, una vez, cuando ha subido", async () => {
      await guardar();
      await terminarAlSalir("d");
      await enviarApuntados();
      expect(albaranes).not.toHaveBeenCalled();
      await subido();
      await enviarApuntados();
      await enviarApuntados();
      expect(albaranes).toHaveBeenCalledTimes(1);
    });
    it("si falla el envío, se vuelve a intentar", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      await guardar();
      await subido();
      albaranes.mockRejectedValueOnce(new Error("sin red"));
      await terminarAlSalir("d");
      await enviarApuntados();
      expect(albaranes).toHaveBeenCalledTimes(2);
    });
    it("si vuelve a entrar a seguir contando, no se envía a medias", async () => {
      const l = await guardar(2);
      await terminarAlSalir("d");
      await sincronizarConBohao(nuevo(), [l], undefined, false, true);
      await subido();
      await enviarApuntados();
      expect(albaranes).not.toHaveBeenCalled();
    });
    it("si se desmarca algo, ya no está terminado", async () => {
      const l = await guardar();
      await terminarAlSalir("d");
      await db.lines.update(l.id, { checkedAt: null });
      await subido();
      await enviarApuntados();
      expect(albaranes).not.toHaveBeenCalled();
    });
  });
  it("dos llamadas a la vez dejan un solo envío", async () => {
    albaranes.mockImplementation(async () => void ultimo.mockResolvedValue({ status: "pendiente", options: { auto: true } }));
    const ls = [linea("8435216529809")];
    await Promise.all([sincronizarConBohao(nuevo(), ls), sincronizarConBohao(nuevo(), ls)]);
    expect(albaranes).toHaveBeenCalledTimes(1);
  });
  it("ya hecho no se repite ni con «Reintentar»: el stock se sumaría dos veces", async () => {
    ultimo.mockResolvedValue({ status: "hecho", options: { auto: true } });
    await reintentarEnvio(nuevo(), [linea("8435216529809")]);
    expect(albaranes).not.toHaveBeenCalled();
  });
  it("no repite un PVP ya puesto: si se cambió después en la caja, se queda el de la caja", async () => {
    const a = { ...linea("8435216529809"), salePrice: 5.99 }, b = { ...linea("8413805256237"), salePrice: 2 };
    puestos.mockResolvedValue(new Map([[a.id, 5.99], [b.id, 1.5]]));
    await sincronizarConBohao(nuevo(), [a, b]);
    expect(albaranes).toHaveBeenCalledWith("d", expect.objectContaining({ pvp: { [a.id]: null, [b.id]: 2 } }));
  });
  it("sin el catálogo en el móvil no da por nuevo lo que ya existe", async () => {
    await db.meta.delete("catalog");
    await sincronizarConBohao(nuevo(), [{ ...linea("8435216529809"), checkedAt: null }]);
    expect(productos).not.toHaveBeenCalled();
    expect(precios).not.toHaveBeenCalled();
  });
});
