import { describe, expect, it } from "vitest";
import { parseSalePrice, pickLastSalePrice, pvpInicial } from "./salePrice";

describe("parseSalePrice", () => {
  it("vacío es válido y significa sin precio", () => {
    expect(parseSalePrice("")).toEqual({ ok: true, value: null });
    expect(parseSalePrice("  ")).toEqual({ ok: true, value: null });
  });
  it("acepta coma y punto", () => {
    expect(parseSalePrice("3,5")).toEqual({ ok: true, value: 3.5 });
    expect(parseSalePrice("3.50")).toEqual({ ok: true, value: 3.5 });
    expect(parseSalePrice("0")).toEqual({ ok: true, value: 0 });
  });
  it("rechaza negativos y texto", () => {
    expect(parseSalePrice("-2")).toEqual({ ok: false });
    expect(parseSalePrice("abc")).toEqual({ ok: false });
  });
});

describe("pickLastSalePrice", () => {
  it("elige el más reciente con precio", () => {
    expect(pickLastSalePrice([{ salePrice: 2, when: 1 }, { salePrice: 3, when: 5 }, { salePrice: null, when: 9 }])).toBe(3);
  });
  it("sin precios devuelve null", () => {
    expect(pickLastSalePrice([{ salePrice: null, when: 1 }, { when: 2 }])).toBeNull();
    expect(pickLastSalePrice([])).toBeNull();
  });
});

describe("pvpInicial (lo que sale escrito al abrir una línea)", () => {
  it("manda el de la línea, luego el de Bohao y al final el último de otros albaranes", () => {
    expect(pvpInicial(2.5, 3, 4)).toBe(2.5);
    expect(pvpInicial(null, 3, 4)).toBe(3);
    expect(pvpInicial(null, 0, 4)).toBe(4);
    expect(pvpInicial(undefined, null, null)).toBeNull();
  });
});
