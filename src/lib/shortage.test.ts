import { expect, it, vi } from "vitest";
import { setLang } from "./i18n";
import { shortageText } from "./shortage";

vi.stubGlobal("document", { documentElement: {} });
setLang("es");

const line = (description: string, qty: number | null, received: number) => ({ description, ean: "8410000000024", ref: "", qty, received });

it("solo salen los productos que no coinciden, con lo que falta o sobra", () => {
  const text = shortageText({ supplier: "HOGAR IMPORT SL", number: "F-2041", date: "2026-12-18" }, [
    line("Plato llano", 24, 0),
    line("Bandeja", 6, 6),
    line("Vaso", 12, 13),
    line("Sin cantidad", null, 3),
  ]);
  expect(text.split("\n")).toEqual([
    "Albarán F-2041 · HOGAR IMPORT SL · 18/12/2026",
    "Hemos comprobado la mercancía y no coincide:",
    "- Plato llano · 8410000000024: Faltan 24 (en el albarán 24, han llegado 0)",
    "- Vaso · 8410000000024: Sobran 1 (en el albarán 12, han llegado 13)",
  ]);
});

it("un albarán sin número no deja huecos", () => {
  expect(shortageText({ supplier: "BAZAR", number: "", date: "2026-12-18" }, []).split("\n")[0]).toBe("Albarán · BAZAR · 18/12/2026");
});
