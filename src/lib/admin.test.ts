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

describe("IA para fotos (extra de pago)", () => {
  it("varias fotos van juntas como páginas de un albarán", async () => {
    const { setAiCaller, askAiDocumentPages } = await import("./ai");
    const bodies: Record<string, unknown>[] = [];
    setAiCaller(async (body) => {
      bodies.push(body);
      return { supplier: "X", number: "", date: "", prices_include_iva: null, iva_rate: null, total_without_iva: null, total_with_iva: null, lines: [{ ean: "", ref: "", description: "Galletas", qty: 2, price: 1, discount: null, total: 2 }] };
    });
    const photos = [1, 2, 3].map((i) => new File([new Uint8Array([i])], `p${i}.jpg`, { type: "image/jpeg" }));
    const r = await askAiDocumentPages(photos, "photo");
    expect(r && "doc" in r && r.doc.lines.length).toBe(1);
    expect((bodies[0].pages as unknown[]).length).toBe(3);
    // Una sola foto: como antes
    await askAiDocumentPages([photos[0]], "photo");
    expect(bodies[1].data).toBeTypeOf("string");
  });

  it("si la cuenta no tiene el extra o no le quedan lecturas, se sabe por qué (sin error técnico)", async () => {
    const { setAiCaller, askAiDocumentPages, AiError } = await import("./ai");
    const photo = new File([new Uint8Array([1])], "p.jpg", { type: "image/jpeg" });
    setAiCaller(async () => {
      throw new AiError("no", "ia_fotos_no_activada");
    });
    expect(await askAiDocumentPages([photo], "photo")).toEqual({ blocked: "no_activada" });
    setAiCaller(async () => {
      throw new AiError("no", "ia_fotos_limite_mes");
    });
    expect(await askAiDocumentPages([photo], "photo")).toEqual({ blocked: "limite_mes" });
    setAiCaller(async () => {
      throw new Error("red");
    });
    expect(await askAiDocumentPages([photo], "photo")).toBeNull();
  });

  it("estado de la cuenta y lecturas que quedan", async () => {
    const { photoAiStatus, photoReadsLeft } = await import("./ai");
    answer = { data: { activado: true, limite: 100, usadas: 98 }, error: null };
    const s = await photoAiStatus();
    expect(s).toEqual({ enabled: true, limit: 100, used: 98 });
    expect(photoReadsLeft(s!)).toBe(2);
    expect(photoReadsLeft({ enabled: false, limit: 100, used: 0 })).toBe(0);
    answer = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    expect(await photoAiStatus()).toBeNull();
  });

  it("admin: el extra se junta con cada cuenta", async () => {
    const { withPhotoAi } = await import("./adminAccounts");
    const accounts = toAccounts([
      { user_id: "u1", email: "a@x.es", limite: 1, dispositivos: [] },
      { user_id: "u2", email: "b@x.es", limite: 1, dispositivos: [] },
    ]);
    const merged = withPhotoAi(accounts, [{ user_id: "u1", activado: true, limite: 100, usadas: 7 }]);
    expect(merged[0].photoAi).toEqual({ enabled: true, limit: 100, used: 7 });
    expect(merged[1].photoAi).toBeNull();
  });
});

describe("tiendas (admin)", () => {
  it("convierte las filas de admin_tiendas", async () => {
    const { toShops, generatePassword } = await import("./adminShops");
    expect(toShops([{ user_id: "u1", email: "a@b.es", nombre: null, activa: null, creado: "2026-12-11" }])).toEqual([
      { userId: "u1", email: "a@b.es", name: "", active: true, created: "2026-12-11" },
    ]);
    expect(toShops([{ user_id: "u2", email: null, nombre: "Tienda Sol", activa: false, creado: "x" }])[0]).toMatchObject({ name: "Tienda Sol", active: false });
    const p = generatePassword();
    expect(p).toHaveLength(12);
    expect(p).toMatch(/^[A-Za-z2-9]+$/);
    expect(p).not.toMatch(/[0OIl1]/);
  });
});

describe("IP de dispositivos", () => {
  it("avisa solo si hay muchas más IPs que dispositivos permitidos", async () => {
    const { toAccounts, manyIps } = await import("./adminAccounts");
    const mk = (limit: number, ips: number) => toAccounts([{ user_id: "u", email: "a@x.es", limite: limit, dispositivos: [{ id: "d", nombre: "m", tipo: "app", creado: "", visto: "", ip: "1.2.3.4" }], ips_24h: ips }])[0];
    expect(mk(2, 3).devices[0].ip).toBe("1.2.3.4");
    expect(manyIps(mk(2, 3))).toBe(false);
    expect(manyIps(mk(2, 4))).toBe(true);
    expect(manyIps(toAccounts([{ user_id: "u", email: "", limite: 1, dispositivos: [] }])[0])).toBe(false);
  });
});
