import { expect, it } from "vitest";
import { syncStatusKey } from "./syncStatus";

it("solo dice «Todo guardado» cuando es verdad", () => {
  expect(syncStatusKey({ status: "idle", error: "" }, 0)).toBe("Todo guardado");
  expect(syncStatusKey({ status: "idle", error: "" }, 2)).toBe("Falta subir cambios a la nube");
  expect(syncStatusKey({ status: "off", error: "" }, 2)).toBe("Falta subir cambios a la nube");
});

it("distingue no tener internet de un fallo", () => {
  expect(syncStatusKey({ status: "error", error: "Sin conexión" }, 1)).toBe("Sin conexión");
  expect(syncStatusKey({ status: "error", error: "TypeError: Failed to fetch" }, 1)).toBe("Sin conexión");
  expect(syncStatusKey({ status: "error", error: "Bucket not found" }, 1)).toBe("No se ha podido guardar en la nube");
});
