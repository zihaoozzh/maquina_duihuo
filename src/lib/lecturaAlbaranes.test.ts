/**
 * Fallos encontrados al leer archivos reales de proveedores. Los datos son inventados: solo se copia la forma del papel.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Cell, Row } from "./parse";

vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { applyMapping, effectiveIva, guessMapping } = await import("./excelMapping");
const { prepareExcel } = await import("./importer");
const { parseDocument, findWrittenDate } = await import("./parse");
const { readsWell } = await import("./pdfTemplate");
const { checkTotals } = await import("./totals");
const { totalsProveIt } = await import("./autoSave");
const { docTotalWithTax } = await import("./pricing");
const { findScannedLine } = await import("./boxCodes");
const { checkReturns, isReturn } = await import("./returns");
const { isDiff } = await import("./shortage");
const { summarize, tallyLine } = await import("./home");
const { db, saveDocument } = await import("./db");

/** Código de barras EAN-13 válido a partir de 12 cifras */
function ean13(base12: string): string {
  const sum = [...base12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return base12 + ((10 - (sum % 10)) % 10);
}
const E = [1, 2, 3, 4].map((n) => ean13(`8410000000${n}0`));

const read = (matrix: string[][]) => {
  const sheet = { name: "Hoja1", matrix };
  const mapping = guessMapping(sheet);
  return { mapping, ...applyMapping(matrix, mapping) };
};

beforeEach(async () => {
  await Promise.all([db.docs.clear(), db.lines.clear(), db.meta.clear(), db.counts.clear(), db.mappings.clear()]);
});

describe("Excel de tienda: códigos", () => {
  const head = ["CODIGO", "CO.BARRA", "DESCRIPCION", "CANTIDAD", "PRECIO", "IMPORTE"];

  it("«0» y «1» son relleno: la línea queda sin código, no con un código mal escrito", () => {
    const { lines } = read([
      head,
      ["AB10", E[0], "VASO", "2", "1", "2"],
      ["", "0", "SARTEN", "12", "1,5", "18"],
      ["", "1", "PEINE", "7", "2", "14"],
      ["0", "0", "CEPILLO", "1", "3", "3"],
      ["", "21", "CESTA", "1", "3", "3"],
    ]);
    expect(lines.slice(1).map((l) => [l.ean, l.ref])).toEqual([["", ""], ["", ""], ["", ""], ["", "21"]]);
    expect(lines[1].warnings).toEqual(["Sin código de barras"]);
  });

  it("código de barras en la columna de al lado: se usa, sin aviso", () => {
    const { lines } = read([
      head,
      ["AB10", E[0], "VASO", "2", "1", "2"],
      [E[1], "", "PLATO", "2", "1", "2"],
      // Una referencia de 8 cifras puede parecer un código corto por casualidad: sigue siendo la referencia
      ["96385074", "", "TAZA", "2", "1", "2"],
      ["AB11", E[2], "JARRA", "2", "1", "2"],
    ]);
    expect(lines.map((l) => [l.ean, l.ref])).toEqual([[E[0], "AB10"], [E[1], ""], ["", "96385074"], [E[2], "AB11"]]);
    expect(lines[1].warnings).toEqual([]);
  });

  it("referencia con guion o sin él: se encuentra de las dos formas, y la exacta manda", () => {
    const line = (id: string, ref: string, key = "") => ({ id, key, ref, description: id, checkedAt: null });
    const find = (code: string, lines: ReturnType<typeof line>[]) => findScannedLine(code, lines, "", new Map())?.line.id;
    const lines = [line("a", "BT1505"), line("b", "XY-77")];
    expect(find("BT-1505", lines)).toBe("a");
    expect(find("bt 1505", lines)).toBe("a");
    expect(find("XY77", lines)).toBe("b");
    expect(find("7-2", [line("a", "72"), line("b", "7-2")])).toBe("b");
    expect(find("-", lines)).toBeUndefined();
    // El papel trae el código de la caja grande y se escanea una unidad
    expect(find("8435216529809", [line("caja", "", "18435216529806")])).toBe("caja");
  });
});

describe("devoluciones", () => {
  const line = (over: object) => ({ ean: "", ref: "", description: "", qty: 1, price: 1, discount: null, total: 1, ...over });

  it("no se preguntan: ni faltan ni sobran, y el albarán se termina con lo que sí ha llegado", async () => {
    const id = await saveDocument({ supplier: "Uno", number: "1", date: "2026-12-29", fileName: "", source: "excel" }, [
      line({ description: "Vaso", qty: 3, total: 3 }),
      line({ description: "Devuelto", qty: -7, total: -7 }),
      line({ description: "Descuento", qty: 1, price: -5, total: -5 }),
    ]);
    const all = () => db.lines.where("docId").equals(id).sortBy("pos");
    expect((await all()).map(isReturn)).toEqual([false, true, true]);
    const pending = async () => {
      const tallies = new Map();
      for (const l of await all()) tallyLine(tallies, l);
      return summarize(await db.docs.toArray(), tallies, Date.now());
    };
    expect((await pending()).pending[0].left).toBe(1);
    await checkReturns(await all());
    await checkReturns(await all());
    const after = await all();
    expect(after.map((l) => [!!l.checkedAt, l.received])).toEqual([[false, 0], [true, 0], [true, 0]]);
    expect(after.slice(1).some(isDiff)).toBe(false);
    expect(await db.counts.count()).toBe(2); // una vez cada una
    expect((await pending()).shortages).toEqual([]);
    // Albarán antiguo con todo contado menos la devolución: abrirlo no lo termina (el stock ya pudo meterse a mano)
    await checkReturns(after.map((l) => ({ ...l, checkedAt: isReturn(l) ? null : 1 })));
    expect(await db.counts.count()).toBe(2);
  });
});

describe("proforma con «Imp.IVA» (una unidad) e «Importe» (la línea, con IVA)", () => {
  const items: [string, number, number][] = [["LAMPARA", 12, 0.8], ["CESTA", 24, 1.5], ["ESPEJO", 6, 11.25]];
  const net = items.reduce((s, [, q, p]) => s + q * p * 0.9 * 0.95, 0);
  const final = (net * 1.21).toFixed(2);
  const pad = (r: string[]) => [...r, ...Array<string>(13).fill("")].slice(0, 13);
  const matrix = [
    pad(["FACTURA PROFORMA", "", "", "ABC2600000001"]),
    pad(["28 de diciembre de 2026", "", "", "", "", "", "", "TIENDA INVENTADA S.L"]),
    pad(["", "", "", "", "", "", "", "CIF/NIF", "", "B00000000"]),
    pad(["", "", "", "", "", "", "", "Nº Cliente", "", "1234"]),
    pad([]),
    ["Nº", "Cód. Barras", "Producto", "", "Cantidad", "Precio", "Dto 1", "Dto 2", "Dto 3", "% IVA", "", "Imp.IVA", "Importe"],
    ...items.map(([name, q, p], i) => {
      const unit = p * 0.9 * 0.95 * 1.21;
      return [String(100 + i), E[i], name, "", String(q), String(p), "10", "5", "0", "21", "", unit.toFixed(3), (q * unit).toFixed(2)];
    }),
    pad(["", "", "Total Cantidad", "", "42", "", "", "", "Total EUR IVA incl.", "", "", "", final.replace(".", ",")]),
  ];

  it("importe de la línea, IVA, número y fecha; el cliente no es el proveedor", async () => {
    const r = await prepareExcel([{ name: "Hoja1", matrix }], { useAi: false, findShared: async () => [] });
    expect(r.meta).toEqual({ supplier: "", number: "ABC2600000001", date: "2026-12-28" });
    expect(r.mapping.columns.total).toBe(12);
    const { lines } = applyMapping(matrix, r.mapping);
    expect(lines[1]).toMatchObject({ qty: 24, price: 1.5, discount: 14.5, total: 30.78, warnings: [] });
    const iva = effectiveIva(matrix, r.mapping, lines);
    expect(iva.pricesWithIva).toBe(false);
    expect(docTotalWithTax(lines, { ...iva, ivaRate: 21 })).toBeCloseTo(Number(final), 1);
    expect(checkTotals(lines, r.footerTotals)).toMatchObject({ kind: "final", withIva: true });
  });

  it("la fecha con letras", () => {
    expect(findWrittenDate("Madrid, 3 de Marzo del 2027")).toBe("2027-03-03");
    expect(findWrittenDate("Ley 3/2018, de 5 de diciembre")).toBe("");
    // La de una ley en el pie no es la del albarán
    expect(parseDocument([...matrix.slice(5), ["Reglamento de 27 de abril de 2016"]].map((r) => r.map((text, i) => ({ text, x0: i, x1: i + 1 })).filter((c) => c.text))).date).toBe("");
  });
});

describe("«cuadra» solo si lo que enseña la app es lo que pone en el papel", () => {
  it("cantidad × precio da el total, pero los importes de las líneas no", () => {
    const lines = [{ qty: 12, price: 10, discount: null, total: 10 }, { qty: 2, price: 5, discount: null, total: 5 }];
    expect(checkTotals(lines, [130])).toMatchObject({ kind: "mismatch", calculated: 15, final: 130 });
  });
  it("productos al 21 % y al 4 % en el mismo papel", () => {
    const lines = [{ qty: 1, price: 100, discount: null, total: 100, iva: 21 }, { qty: 1, price: 50, discount: null, total: 50, iva: 4 }];
    expect(checkTotals(lines, [150, 173])).toEqual({ kind: "final", final: 173, withIva: true });
    expect(totalsProveIt(lines, [150, 173], 0, { pricesWithIva: false, ivaRate: 21 })).toBe(true);
  });
});

describe("factura PDF con los títulos en tres renglones y letra pequeña en cada página", () => {
  const row = (...cells: [number, number, string][]): Row => cells.map(([x0, x1, text]): Cell => ({ x0, x1, text }));
  const head = (): Row[] => [
    row([439, 579, "precio precio precio Importe"]),
    row([377, 386, "%"], [407, 416, "%"]),
    row([16, 60, "Producto"], [79, 100, "EAN"], [145, 191, "EAN PAQ"], [215, 272, "Descripción"], [325, 368, "Cant IVA"], [439, 453, "sin"], [474, 488, "sin"], [509, 527, "con"], [542, 564, "Neto"]),
    row([377, 429, "Dto1 Dto2"]),
    row([439, 457, "dto."], [474, 488, "iva"], [509, 523, "iva"]),
  ];
  const item = (ref: string, ean: string, name: string, q: string, iva: string, dto: string, list: string, net: string, taxed: string, total: string): Row =>
    row([18, 63, ref], [79, 137, ean], [145, 207, "1" + ean], [215, 319, name], [340, 349, q], [359, 375, iva], [386, 405, dto], [450, 470, list], [485, 505, net], [520, 540, taxed], [557, 577, total]);
  const legal = [
    row([16, 521, "Estimado cliente, en caso de cualquier problema con los productos entregados, rogamos contacten dentro de los 3 días siguientes a la recepción de los"]),
    row([16, 86, "mismos. ¡Muchas gracias!"]),
    row([16, 465, 'Sociedad "Papel Inventado S.L.", inscrita en el Registro Mercantil de Madrid al tomo 12.345, folio 9, sección 8, hoja M1, inscripción: 1']),
  ];
  const twoDiscounts = item("P4", E[3], "PAPEL", "30", "21%", "-15%", "4", "1,7", "2,057", "51");
  twoDiscounts.splice(7, 0, { x0: 432, x1: 435, text: "-" });
  const glued: Row = row([18, 137, `99ZZZZ55555M${E[2]}`], [145, 207, "1" + E[2]], [215, 322, "BORRADOR 12"], [340, 349, "25"], [359, 375, "21%"], [386, 405, "-15%"], [450, 470, "0,9"], [485, 505, "0,765"], [520, 540, "0,926"], [557, 577, "19,13"]);
  const rows: Row[] = [
    row([16, 56, "Nº Factura"], [166, 212, "ES00000001"]),
    row([16, 84, "Fecha documento"], [166, 206, "29/12/2026"]),
    ...head(),
    item("A1", E[0], "ROTULADOR", "20", "21%", "-15%", "2,4", "2,04", "2,468", "40,8"),
    row([215, 302, "AZUL PUNTA 5"]),
    glued,
    row([18, 23, "P"], [215, 287, "CAJA 30"]),
    ...legal,
    ...head(),
    item("B2", E[1], "CUADERNO", "10", "4%", "-15%", "3", "2,55", "2,652", "25,5"),
    twoDiscounts,
    row([408, 435, "50%"]),
    row([18, 42, "R5"], [79, 137, ean13("841000000050")], [215, 306, "CALENDARIO"], [340, 349, "24"], [359, 375, "21%"], [382, 405, "-100%"], [454, 470, "2"], [501, 505, "0"], [536, 540, "0"], [573, 577, "0"]),
    row([16, 96, "Metodo de pago:"], [145, 215, "Transferencia"], [377, 414, "Importe"], [516, 579, "136.43 EUR"]),
    row([377, 399, "Total"], [516, 579, "136.43 EUR"]),
    row([377, 401, "Total"], [516, 579, "160.75 EUR"]),
    ...legal,
  ];
  const doc = parseDocument(rows);

  it("solo productos: ni la letra pequeña ni pegada a un nombre", () => {
    expect(doc.lines.map((l) => l.description)).toEqual(["ROTULADOR AZUL PUNTA 5", "BORRADOR 12 CAJA 30", "CUADERNO", "PAPEL", "CALENDARIO"]);
  });
  it("precio antes del descuento, con todos los descuentos", () => {
    expect(doc.lines.map((l) => [l.qty, l.price, l.discount, l.total, l.iva])).toEqual([
      [20, 2.4, 15, 40.8, 21],
      [25, 0.9, 15, 19.13, 21],
      [10, 3, 15, 25.5, 4],
      [30, 4, 57.5, 51, 21],
      [24, 2, 100, 0, 21],
    ]);
    expect(doc.lines.flatMap((l) => l.warnings)).toEqual([]);
  });
  it("código de la unidad aunque la referencia lo pise", () => {
    expect(doc.lines[1]).toMatchObject({ ean: E[2], ref: "99ZZZZ55555MP" });
  });
  it("las cuentas cuadran y no hace falta la IA", () => {
    expect(checkTotals(doc.lines, doc.footerTotals)).toMatchObject({ kind: "final", final: 160.75, withIva: true });
    expect(readsWell(doc)).toBe(true);
    // Los importes suman bien pero una cantidad está mal leída: que lo lea la IA
    expect(readsWell({ ...doc, lines: [{ ...doc.lines[0], qty: 15000, warnings: ["Cantidad × precio no coincide con el importe"] }, ...doc.lines.slice(1)] })).toBe(false);
  });
});
