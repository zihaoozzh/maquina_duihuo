import { describe, expect, it } from "vitest";
import { applyMapping, cleanName, columnLetter, decideIva, effectiveIva, ivaAdvice, guessMapping, headerFingerprint, lineKey, supplierKey, type ExcelMapping } from "./excelMapping";

// Proveedor 1: títulos claros, precios sin IVA, fila de totales al final
const conTitulos = [
  ["Distribuciones Ejemplo S.L."],
  ["Albarán A-2041", "", "Fecha 05/12/2026"],
  [],
  ["Código", "Descripción", "Cantidad", "Precio", "Importe"],
  ["8410076472519", "Galletas María 800g", "12", "1,35", "16,2"],
  ["96385074", "Leche entera 1L", "24", "0,89", "21,36"],
  [],
  ["", "", "", "Total", "37,56"],
];

// Proveedor 2: columnas en otro orden, con descuento y referencia, títulos en chino
const otroOrden = [
  ["货号", "条码", "品名", "单价", "数量", "折扣", "金额"],
  ["R-1", "4006381333931", "Rotulador negro", "0.75", "10", "10", "6.75"],
  ["R-2", "5449000000996", "Refresco cola 2L", "1.60", "6", "", "9.60"],
  ["", "", "", "", "", "合计", "16.35"],
];

describe("mapeo de columnas", () => {
  it("letras de columna como en Excel", () => {
    expect([0, 1, 25, 26, 27].map(columnLetter)).toEqual(["A", "B", "Z", "AA", "AB"]);
  });

  it("propone las columnas por sus títulos", () => {
    const m = guessMapping({ name: "Hoja1", matrix: conTitulos });
    expect(m.headerRow).toBe(3);
    expect(m.columns).toMatchObject({ ean: 0, description: 1, qty: 2, price: 3, total: 4 });
  });

  it("entiende títulos en chino y otro orden", () => {
    const m = guessMapping({ name: "S", matrix: otroOrden });
    expect(m.headerRow).toBe(0);
    expect(m.columns).toMatchObject({ ref: 0, ean: 1, description: 2, price: 3, qty: 4, discount: 5, total: 6 });
  });

  it("sin títulos, deduce las columnas comparando con lo leído", () => {
    const sinTitulos = conTitulos.slice(4, 6);
    const m = guessMapping({ name: "S", matrix: sinTitulos });
    expect(m.headerRow).toBe(-1);
    expect(m.columns).toMatchObject({ ean: 0, qty: 2, price: 3, total: 4 });
  });

  it("aplica el mapeo, salta la fila de totales y calcula lo que falta", () => {
    const m = guessMapping({ name: "Hoja1", matrix: conTitulos });
    const { lines, skipped } = applyMapping(conTitulos, m);
    expect(lines.map((l) => [l.ean, l.description, l.qty, l.price, l.total])).toEqual([
      ["8410076472519", "Galletas María 800g", 12, 1.35, 16.2],
      ["96385074", "Leche entera 1L", 24, 0.89, 21.36],
    ]);
    expect(skipped).toBe(1);

    // Si la persona dice que no hay columna de importe, se calcula con cantidad × precio
    const sinImporte: ExcelMapping = { ...m, columns: { ...m.columns, total: undefined } };
    expect(applyMapping(conTitulos, sinImporte).lines[0].total).toBe(16.2);
  });

  it("cambiar una columna cambia TODAS las líneas a la vez", () => {
    const m = guessMapping({ name: "S", matrix: otroOrden });
    const mal: ExcelMapping = { ...m, columns: { ...m.columns, qty: 3, price: 4 } }; // cantidad y precio al revés
    expect(applyMapping(otroOrden, mal).lines.map((l) => l.qty)).toEqual([0.75, 1.6]);
    expect(applyMapping(otroOrden, m).lines.map((l) => [l.qty, l.price, l.discount, l.total])).toEqual([
      [10, 0.75, 10, 6.75],
      [6, 1.6, null, 9.6],
    ]);
  });

  it("huella de títulos y clave de proveedor", () => {
    expect(headerFingerprint(conTitulos, 3)).toBe("h:codigo|descripcion|cantidad|precio|importe");
    expect(headerFingerprint(conTitulos, -1)).toBe("");
    expect(supplierKey("Distribuciones Ejemplo, S.L.")).toBe(supplierKey("DISTRIBUCIONES EJEMPLO SL"));
    expect(supplierKey("")).toBe("");
  });

  it("como el conversor: títulos chinos 西文名/中文品名/件数 y columnas de cajas apartadas", () => {
    const m = [
      ["货号", "中文品名", "西文名", "条码", "箱数", "每箱", "件数", "进价", "合价"],
      ["A1", "杯子", "Taza", "8410076472519", "2", "12", "24", "1,2", "28,8"],
    ];
    const g = guessMapping({ name: "S", matrix: m });
    expect(g.columns).toMatchObject({ ref: 0, description: 2, ean: 3, qty: 6, price: 7, total: 8 });
  });

  it("limpia el nombre como el conversor", () => {
    expect(cleanName("[A12] 12 - Taza cerámica 杯子")).toBe("Taza cerámica");
    expect(cleanName("# Vaso")).toBe("Vaso");
  });

  it("si falta el código de la unidad, lo toma de otra columna (la de cajas, la última)", () => {
    const m = [
      ["Código", "EAN caja", "Descripción", "Cantidad", "Precio"],
      ["", "8410076472519", "Galletas", "2", "1"],
      ["96385074", "", "Leche", "1", "1"],
      ["8711327393432", "", "Agua", "1", "1"],
    ];
    const g = guessMapping({ name: "S", matrix: m });
    const r = applyMapping(m, { ...g, columns: { ...g.columns, ean: 0 } });
    expect(r.lines[0].ean).toBe("8410076472519");
    expect(r.lines[0].warnings).toContain("Código tomado de otra columna");
    expect(r.fromOtherColumn).toBe(1);
  });

  it("quita solas las filas que se quitaron antes en este proveedor", () => {
    const m = guessMapping({ name: "Hoja1", matrix: conTitulos });
    const first = applyMapping(conTitulos, m).lines[1];
    const r = applyMapping(conTitulos, { ...m, excluded: [lineKey(first)] });
    expect(r.lines.map((l) => l.description)).toEqual(["Galletas María 800g"]);
    expect(r.excluded).toBe(1);
  });

  describe("¿llevan IVA? (reglas del conversor)", () => {
    const base = (matrix: string[][]) => {
      const m = guessMapping({ name: "S", matrix });
      return decideIva(matrix, m, applyMapping(matrix, m).lines).reason;
    };
    const filas = [["Código", "Descripción", "Cantidad", "Precio", "Importe"], ["8410076472519", "Galletas", "100", "1", "100"]];
    it("el total es la suma × 1,21 → sin IVA", () => expect(base([...filas, ["", "", "", "Total", "121"]])).toBe("iva_sin"));
    it("la suma es el total y aparece la base → con IVA", () =>
      expect(base([...filas, ["", "", "", "Base imponible", "82,64"], ["", "", "", "Total", "100"]])).toBe("iva_con"));
    it("cuadra con el Total y no se habla de IVA → como están", () => expect(base([...filas, ["", "", "", "Total", "100"]])).toBe("iva_total"));
    it("sin totales → se suma el IVA por defecto", () => expect(base(filas)).toBe("iva_def"));
    it("el «descuento» de 17,36 % es el IVA", () =>
      expect(base([["Código", "Descripción", "Cantidad", "Precio", "Dto", "Importe"], ["8410076472519", "Galletas", "2", "1,21", "17,36", "2"]])).toBe("dto_iva"));
    it("título «单价(含税)» → con IVA", () => expect(base(otroOrden.map((r, i) => (i === 0 ? r.map((c) => (c === "单价" ? "单价(含税)" : c)) : r)))).toBe("header_con"));
    it("lo elegido por la persona manda", () => {
      const m = guessMapping({ name: "S", matrix: filas });
      expect(effectiveIva(filas, { ...m, ivaMode: "no" }, []).pricesWithIva).toBe(true);
      expect(effectiveIva(filas, { ...m, ivaMode: "si" }, []).pricesWithIva).toBe(false);
    });

    describe("consejo de IVA (recordar / avisar / preguntar)", () => {
      const adv = (matrix: string[][], extra: Partial<ReturnType<typeof guessMapping>> = {}) => {
        const m = { ...guessMapping({ name: "S", matrix }), ...extra };
        return ivaAdvice(matrix, m, applyMapping(matrix, m).lines);
      };
      it("totales claros sin IVA → se recuerda «sumar IVA»", () => expect(adv([...filas, ["", "", "", "Total", "121"]])).toEqual({ learn: "si" }));
      it("total con IVA + recargo también es «sin IVA»", () => expect(adv([...filas, ["", "", "", "Total", "126,2"]])).toEqual({ learn: "si" }));
      it("totales claros con IVA → se recuerda «ya lleva IVA»", () =>
        expect(adv([...filas, ["", "", "", "Base imponible", "82,64"], ["", "", "", "Total", "100"]])).toEqual({ learn: "no" }));
      it("lo recordado contradice los totales → aviso", () =>
        expect(adv([...filas, ["", "", "", "Total", "121"]], { ivaMode: "no" })).toEqual({ conflict: "si" }));
      it("lo recordado coincide → nada", () => expect(adv([...filas, ["", "", "", "Total", "121"]], { ivaMode: "si" })).toEqual({}));
      it("sin totales y sin nada recordado → pregunta una vez", () => expect(adv(filas)).toEqual({ ask: true }));
      it("sin totales pero ya recordado → no pregunta", () => expect(adv(filas, { ivaMode: "no" })).toEqual({}));
    });
  });
});

describe("títulos de mayoristas chinos", () => {
  const read = (titles: string, row: string) => {
    const matrix = [titles.split("|"), row.split("|")];
    const [l] = applyMapping(matrix, guessMapping({ name: "Hoja", matrix })).lines;
    return { ean: l.ean, ref: l.ref, name: l.description, qty: l.qty, price: l.price };
  };
  const cup = { ean: "8412345678905", ref: "", name: "杯子", qty: 48, price: 1.5 };

  it("el precio de venta al público no se toma como el de compra, esté donde esté", () => {
    expect(read("条码|品名|零售价格|数量|单价|金额", "8412345678905|杯子|3|48|1.5|72")).toEqual(cup);
    expect(read("条码|品名|数量|零售价|进货价", "8412345678905|杯子|48|3|1.5")).toEqual(cup);
    expect(read("EAN|Descripción|Cantidad|Precio venta|Precio", "8412345678905|杯子|48|3|1.5")).toEqual(cup);
    expect(read("EAN|Descripción|Cantidad|Precio PVP recomendado|Precio compra", "8412345678905|杯子|48|3|1.5")).toEqual(cup);
  });
  it("si es el único precio, sí se usa", () => {
    expect(read("条码|品名|数量|售价", "8412345678905|杯子|48|1.5")).toEqual(cup);
    expect(read("EAN|Descripción|Cantidad|Precio de venta", "8412345678905|杯子|48|1.5")).toEqual(cup);
  });
  it("«商品编码» con códigos de barras es el código, no el nombre", () => {
    expect(read("商品编码|商品名称|数量|单价|金额", "8412345678905|杯子|48|1.5|72")).toEqual(cup);
  });
  it("«件数» (cajas) no gana a «数量», pero vale si está sola", () => {
    expect(read("条码|品名|件数|数量|单价", "8412345678905|杯子|2|48|1.5")).toEqual(cup);
    expect(read("条码|品名|件数|单价|金额", "8412345678905|杯子|48|1.5|72")).toEqual(cup);
  });
});
