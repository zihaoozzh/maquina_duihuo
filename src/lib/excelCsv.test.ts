import { describe, expect, it } from "vitest";
import { decodeCsv, readMatrix } from "./excel";

const bytes = (a: number[]) => new Uint8Array(a);

describe("CSV con tildes", () => {
  it("lee UTF-8 y quita el BOM", () => {
    const enc = new TextEncoder().encode("﻿Descripción;Cantidad\nAlbarán ñ;2");
    expect(decodeCsv(enc)).toBe("Descripción;Cantidad\nAlbarán ñ;2");
  });
  it("lee windows-1252 cuando no es UTF-8 válido", () => {
    // «Descripción» con ó = 0xF3 en windows-1252
    expect(decodeCsv(bytes([0x44, 0x65, 0x73, 0x63, 0x72, 0x69, 0x70, 0x63, 0x69, 0xf3, 0x6e]))).toBe("Descripción");
  });
  it("readMatrix devuelve las tildes bien en un CSV", () => {
    const buf = new TextEncoder().encode("﻿Descripción,Cantidad\nPañuelo,3").buffer as ArrayBuffer;
    expect(readMatrix(buf)).toEqual([["Descripción", "Cantidad"], ["Pañuelo", "3"]]);
  });
});
