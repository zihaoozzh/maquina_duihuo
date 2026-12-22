import { expect, it } from "vitest";
import { dropDraft, keepDraft, readDraft } from "./draft";

it("guarda lo que se dejó a medias hasta que se guarda o se descarta", () => {
  keepDraft("tienda-1", { a: 1 });
  expect(readDraft("tienda-1")).toEqual({ a: 1 });
  expect(readDraft("tienda-1")).toEqual({ a: 1 });
  dropDraft();
  expect(readDraft("tienda-1")).toBeNull();
});

it("otra tienda en el mismo móvil no ve el albarán de la anterior", () => {
  keepDraft("tienda-1", { a: 1 });
  expect(readDraft("tienda-2")).toBeNull();
  dropDraft();
});
