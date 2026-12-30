import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { db } from "./db";

const OLD = { docs: "id, createdAt, date, supplier", lines: "id, docId, key, ref", catalog: "key, ref, name", meta: "key" };

/** Un móvil que lleva tiempo sin abrir la app tiene la base de datos de una versión anterior: no se puede perder nada. */
describe("abrir una base de datos antigua", () => {
  it.each([1, 2, 4, 6])("desde la versión %i", async (v) => {
    db.close();
    await Dexie.delete("maquina-duihuo");
    const old = new Dexie("maquina-duihuo");
    old.version(v).stores({
      ...OLD,
      ...(v >= 2 ? { docs: `${OLD.docs}, dirty`, lines: `${OLD.lines}, dirty`, tombstones: "id" } : {}),
      ...(v >= 6 ? { files: "docId", mappings: "key, dirty" } : {}),
    });
    await old.table("docs").bulkAdd([
      { id: "iva", createdAt: 1, number: "1", pricesWithIva: true, dirty: 0 },
      { id: "dto", createdAt: 2, number: "2 + 3", discountOff: true, dirty: 0 },
      { id: "nada", createdAt: 3, number: "4", dirty: 0 },
    ]);
    await old.table("lines").add({ id: "l", docId: "iva", key: "8412345678905", received: 5 });
    old.close();

    await db.open();
    expect(db.verno).toBe(7);
    expect(await db.lines.where("docId").equals("iva").toArray()).toMatchObject([{ id: "l", received: 5 }]);
    expect(await db.docs.get("iva")).toMatchObject({ pricesWithIva: true, dirty: v < 3 ? 1 : 0 });
    expect(await db.docs.get("dto")).toMatchObject(v < 5 ? { discountOff: false, dirty: 1 } : { dirty: 0 });
    expect(await db.docs.get("nada")).toMatchObject({ dirty: 0 });
    await db.counts.add({ id: "c", lineId: "l", kind: "sumar", qty: 1, at: 1, by: null, dirty: 1 });
    expect(await db.docs.where("dirty").equals(1).count()).toBe(v < 3 ? 2 : v < 5 ? 1 : 0);
  });
});
