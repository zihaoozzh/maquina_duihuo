import { describe, expect, it } from "vitest";
import { summarize, type CountEvent } from "./counts";

const ev = (id: string, kind: "sumar" | "quitar", qty: number, at: number, by = "Mamá"): CountEvent => ({ id, lineId: "L", kind, qty, at, by });

describe("summarize (lista de sumas)", () => {
  it("sin filas: sin comprobar", () => {
    expect(summarize([])).toEqual({ received: 0, checkedAt: null, checkedBy: null });
  });
  it("suma las cajas de varios móviles", () => {
    expect(summarize([ev("a", "sumar", 24, 1, "Mamá"), ev("b", "sumar", 24, 2, "Papá")])).toEqual({ received: 48, checkedAt: 2, checkedBy: "Papá" });
  });
  it("un negativo resta y nunca baja de 0", () => {
    expect(summarize([ev("a", "sumar", 24, 1), ev("b", "sumar", -6, 2)]).received).toBe(18);
    expect(summarize([ev("a", "sumar", 5, 1), ev("b", "sumar", -6, 2)]).received).toBe(0);
  });
  it("«quitar» borra lo anterior; lo de después cuenta", () => {
    const list = [ev("a", "sumar", 24, 1), ev("b", "quitar", 0, 2)];
    expect(summarize(list)).toEqual({ received: 0, checkedAt: null, checkedBy: null });
    expect(summarize([...list, ev("c", "sumar", 10, 3)]).received).toBe(10);
  });
  it("el orden de llegada no importa", () => {
    const list = [ev("c", "sumar", 10, 3), ev("a", "sumar", 24, 1), ev("b", "quitar", 0, 2)];
    expect(summarize(list).received).toBe(10);
  });
  it("cantidad 0 también marca como comprobado (no ha llegado nada)", () => {
    expect(summarize([ev("a", "sumar", 0, 5)])).toEqual({ received: 0, checkedAt: 5, checkedBy: "Mamá" });
  });
  it("decimales", () => {
    expect(summarize([ev("a", "sumar", 0.1, 1), ev("b", "sumar", 0.2, 2)]).received).toBe(0.3);
  });
});
