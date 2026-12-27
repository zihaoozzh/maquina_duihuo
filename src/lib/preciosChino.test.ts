import { afterEach, expect, it, vi } from "vitest";
import { detectCatalogColumns } from "./catalog";
import { guessMapping } from "./excelMapping";
import { costLabel, setLang, t } from "./i18n";

vi.stubGlobal("document", { documentElement: {} }); // setLang marca el idioma de la página
afterEach(() => setLang("zh"));

it("en chino, lo que nos cuesta es 进货价 y a lo que vendemos 零售价", () => {
  setLang("zh");
  expect([costLabel(), t("Coste"), t("Precio de compra")]).toEqual(["进货价", "进货价", "进货价"]);
  expect([t("PVP"), t("Precio de venta"), t("Se vende a")]).toEqual(["零售价", "零售价", "零售价"]);
  expect(t("Precio")).toBe("单价"); // la columna del papel
});

it("en español no cambia", () => {
  setLang("es");
  expect([costLabel(), t("Coste"), t("PVP")]).toEqual(["Precio", "Coste", "PVP"]);
});

it("un Excel con los títulos nuevos se lee igual que con los antiguos", () => {
  const columns = (cost: string, costIva: string, pvp: string) =>
    guessMapping({
      name: "S",
      matrix: [
        ["条码", "货号", "品名", "数量", cost, costIva, "折扣 %", "金额", pvp],
        ["8410076472519", "R-1", "Galletas", "12", "1.35", "1.63", "", "16.2", "2.5"],
        ["5449000000996", "R-2", "Refresco", "6", "1.6", "1.94", "", "9.6", "2.9"],
      ],
    }).columns;
  const now = columns("进货价", "进货价（含税）", "零售价");
  expect(now.price).toBe(4);
  expect(now).toEqual(columns("单价", "含税单价", "售价"));
});

it("el Excel de productos reconoce 进货价 y 零售价", () => {
  expect(detectCatalogColumns([["条码", "品名", "进货价", "零售价"], ["8410076472519", "Galletas", "1", "2"]]).columns).toMatchObject({ cost: 2, pvp: 3 });
});
