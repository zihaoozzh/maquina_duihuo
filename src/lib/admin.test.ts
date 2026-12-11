/**
 * Modo admin y límite de dispositivos: carga masiva de formatos verificados, cuentas y la
 * respuesta del registro de dispositivos.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { fn: string; args: Record<string, unknown> }[] = [];
let answer: { data: unknown; error: { code?: string; message: string } | null } = { data: null, error: null };
vi.mock("./cloud", () => ({
  getClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return answer;
    },
  }),
  isReady: () => true,
}));

const { canPublish, fingerprintOf, nameFromFile, prepareBulkItem, statusFromScore } = await import("./adminCatalog");
const { findSharedFormats, publishVerified, isAdmin, listAllFormats } = await import("./sharedFormats");
const { toAccounts, usedSlots, setDeviceLimit } = await import("./adminAccounts");
const { interpretRegistration, platformName } = await import("./device");
const { db } = await import("./db");

const sheet = (rows: string[][]) => [{ name: "Hoja1", matrix: rows }];
const yiwu = [
  ["Comercial Yiwu Ejemplo"],
  ["Código", "Descripción", "Cantidad", "Precio", "Importe"],
  ["8410076472519", "Galletas María 800g", "24", "1,35", "32,40"],
  ["96385074", "Leche entera 1L", "12", "0,89", "10,68"],
  ["", "", "", "Total", "43,08"],
];

beforeEach(async () => {
  calls.length = 0;
  answer = { data: null, error: null };
  await db.mappings.clear();
});

describe("carga masiva del catálogo", () => {
  it("saca el nombre del proveedor del archivo si el Excel no lo dice", () => {
    expect(nameFromFile("proveedores/Hermanos Chen_2024-03-01.xlsx")).toBe("Hermanos Chen");
    expect(nameFromFile("YIWU.xls")).toBe("YIWU");
  });

  it("detecta columnas, comprueba con el total y deja publicar", async () => {
    const item = await prepareBulkItem("1", "yiwu.xlsx", sheet(yiwu));
    expect(item.status).toBe("cuadra");
    expect(item.mapping?.columns.qty).toBe(2);
    expect(fingerprintOf(item)).toMatch(/^h:codigo\|descripcion/);
    expect(canPublish(item)).toBe(true);
    expect(canPublish({ ...item, name: "  " })).toBe(false);
    expect(canPublish({ ...item, status: "revisar" })).toBe(false);
    expect(canPublish({ ...item, status: "revisado" })).toBe(true);
  });

  it("un archivo que no se puede leer queda marcado, sin romper los demás", async () => {
    const item = await prepareBulkItem("2", "vacio.xlsx", []);
    expect(item.status).toBe("error");
    expect(canPublish(item)).toBe(false);
  });

  it("estado según la puntuación", () => {
    expect(statusFromScore(3)).toBe("cuadra");
    expect(statusFromScore(2)).toBe("sin_total");
    expect(statusFromScore(1)).toBe("revisar");
  });

  it("publica solo el formato, como verificado", async () => {
    const item = await prepareBulkItem("1", "yiwu.xlsx", sheet(yiwu));
    await publishVerified({ supplierName: item.name, fingerprint: fingerprintOf(item) }, { ...item.mapping!, excluded: ["x|Galletas"] });
    expect(calls[0].fn).toBe("catalogo_publicar_verificado");
    expect(calls[0].args.p_proveedor).toBe("p:comercial yiwu ejemplo");
    expect(JSON.stringify(calls[0].args.p_formato)).not.toContain("Galletas");
  });

  it("un error del servidor (no es admin) se avisa", async () => {
    answer = { data: null, error: { message: "solo admin" } };
    await expect(publishVerified({ supplierName: "X", fingerprint: "" }, { sheet: "", headerRow: 0, columns: { qty: 1, price: 2 }, pricesWithIva: false, ivaRate: 21 })).rejects.toThrow("solo admin");
    await expect(listAllFormats()).rejects.toThrow("solo admin");
    expect(await isAdmin()).toBe(false);
  });

  it("los formatos verificados llegan marcados al importar", async () => {
    answer = { data: [{ id: "a", nombre: "Yiwu", formato: { headerRow: 1, columns: { qty: 2 } }, por_huella: true, verificado: true, confirmaciones: 0, rechazos: 2 }], error: null };
    const [f] = await findSharedFormats("excel", "h:x", "");
    expect(f.verified).toBe(true);
  });
});

describe("cuentas y dispositivos", () => {
  it("el agente Bohao no cuenta para el límite", () => {
    const [a] = toAccounts([
      {
        user_id: "u1",
        email: "tienda@x.es",
        limite: 1,
        dispositivos: [
          { id: "d1", nombre: "Mamá · iPhone", tipo: "app", creado: "", visto: "" },
          { id: "d2", nombre: "Agente Bohao (PC)", tipo: "agente", creado: "", visto: "" },
        ],
      },
    ]);
    expect(usedSlots(a)).toBe(1);
    expect(a.devices[1].kind).toBe("agente");
  });

  it("el límite se queda entre 0 y 100", async () => {
    await setDeviceLimit("u1", 250);
    expect(calls[0].args).toEqual({ p_user: "u1", p_max: 100 });
  });

  it("dispositivo permitido o bloqueado según la base de datos", () => {
    expect(interpretRegistration({ ok: true, limite: 1, otros: [] }, null, "pendiente").status).toBe("ok");
    const blocked = interpretRegistration({ ok: false, limite: 1, otros: [{ nombre: "Mamá · iPhone", visto: "2026-12-10" }] }, null, "ok");
    expect(blocked.status).toBe("bloqueado");
    expect(blocked.others[0].name).toBe("Mamá · iPhone");
  });

  it("sin la migración aplicada todo sigue funcionando; sin conexión vale lo último que se supo", () => {
    expect(interpretRegistration(null, { code: "PGRST202", message: "Could not find the function" }, "pendiente").status).toBe("ok");
    expect(interpretRegistration(null, { message: "Failed to fetch" }, "ok").status).toBe("ok");
    expect(interpretRegistration(null, { message: "Failed to fetch" }, "bloqueado").status).toBe("bloqueado");
    expect(interpretRegistration(null, { message: "Failed to fetch" }, "pendiente").status).toBe("pendiente");
  });

  it("nombre del dispositivo según el navegador", () => {
    expect(platformName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("iPhone");
    expect(platformName("Mozilla/5.0 (Linux; Android 14; SM-A546B) Mobile Safari")).toBe("Android");
    expect(platformName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
  });
});
