/**
 * Excel «raros» de proveedores: cada prueba crea un Excel de verdad (con la misma librería que usa
 * la app), lo lee como lo leería la app y comprueba que salen todas las filas y que el IVA no se
 * suma por error cuando la suma no cuadra.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { readSheets } = await import("./excel");
const { applyMapping, effectiveIva, guessMapping } = await import("./excelMapping");
const { prepareExcel } = await import("./importer");
const { checkTotals } = await import("./totals");
const { db } = await import("./db");

type Aoa = (string | number | null)[][];
interface SheetSpec {
  name?: string;
  aoa: Aoa;
  merges?: XLSX.Range[];
  hiddenRows?: number[];
  hiddenCols?: number[];
  hidden?: boolean;
}

/** Crea un .xlsx en memoria y lo devuelve como lo recibiría la app */
export function buildXlsx(sheets: SheetSpec[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  sheets.forEach((s, i) => {
    const ws = XLSX.utils.aoa_to_sheet(s.aoa);
    if (s.merges) ws["!merges"] = s.merges;
    if (s.hiddenRows) ws["!rows"] = s.aoa.map((_, r) => (s.hiddenRows!.includes(r) ? { hidden: true } : {}));
    if (s.hiddenCols) ws["!cols"] = (s.aoa[0] ?? []).map((_, c) => (s.hiddenCols!.includes(c) ? { hidden: true } : {}));
    XLSX.utils.book_append_sheet(wb, ws, s.name ?? `Hoja${i + 1}`);
  });
  wb.Workbook = { Sheets: sheets.map((s, i) => ({ name: s.name ?? `Hoja${i + 1}`, Hidden: s.hidden ? 1 : 0 })) };
  return XLSX.write(wb, { type: "array", bookType: "xlsx", cellStyles: true }) as ArrayBuffer;
}

const HEAD = ["Código", "Descripción", "Cantidad", "Precio", "Importe"];

/** Lee el Excel y aplica las columnas que detecta la app sola */
function read(sheets: SheetSpec[]) {
  const all = readSheets(buildXlsx(sheets));
  const sheet = all[0];
  const mapping = guessMapping(sheet);
  const result = applyMapping(sheet.matrix, mapping);
  const iva = effectiveIva(sheet.matrix, mapping, result.lines, result.unread.length);
  return { all, sheet, mapping, ...result, iva };
}

beforeEach(async () => {
  await db.mappings.clear();
});

describe("Excel raros: no se pierden filas", () => {
  it("un artículo con código del proveedor (sin código de barras) se importa y la suma cuadra", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas María 800g", 12, 1.35, 16.2],
          ["TA0329", "Cargador rápido 25W", 2, 4.2, 8.4],
          ["96385074", "Leche entera 1L", 24, 0.89, 21.36],
          [null, null, null, "Total", 45.96],
        ],
      },
    ]);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[1]).toMatchObject({ ean: "", ref: "TA0329", description: "Cargador rápido 25W", qty: 2 });
    expect(r.lines[1].warnings).toContain("Sin código de barras (tiene código del proveedor)");
    expect(r.unread).toEqual([]);
    // La suma es el total: los precios se quedan como están (no se suma el IVA)
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "iva_total" });
  });

  it("si una fila no se puede leer, avisa de cuál y NO suma el IVA; al incluirla, cuadra", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas María 800g", 12, 1.35, 16.2],
          // El proveedor ha puesto la cantidad y el importe fuera de su sitio
          ["", "Cesta mimbre grande (oferta)", "", "", "", 3, "29,70"],
          ["96385074", "Leche entera 1L", 24, 0.89, 21.36],
          [null, null, null, "Total", 67.26],
        ],
      },
    ]);
    expect(r.lines).toHaveLength(2);
    expect(r.unread).toHaveLength(1);
    expect(r.unread[0]).toMatchObject({ row: 2, reason: "sin_numeros" });
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "incompleto" });

    const fixed = applyMapping(r.sheet.matrix, r.mapping, [2]);
    expect(fixed.unread).toEqual([]);
    expect(fixed.lines[1]).toMatchObject({ description: "Cesta mimbre grande (oferta)", qty: 3, total: 29.7 });
    expect(checkTotals(fixed.lines, [67.26])).toMatchObject({ kind: "final", withIva: false });
  });

  it("totales, base, IVA y «suma y sigue» no son productos; portes y descuentos sí cuentan", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas María 800g", 100, 2, 200],
          ["", "", "", "Suma y sigue", 200],
          HEAD, // títulos repetidos en la página 2
          ["96385074", "Leche entera 1L", 100, 1, 100],
          ["", "Portes", "", "", 60],
          ["", "Descuento pronto pago", "", "", 15],
          ["", "", "", "Base imponible", 345],
          ["", "", "", "IVA 21%", 72.45],
          ["", "", "", "Total", 417.45],
          ["", "Banco: ES91 2100 0418 4502 0005 1332", "", "", ""],
        ],
      },
    ]);
    expect(r.lines.map((l) => l.description)).toEqual(["Galletas María 800g", "Leche entera 1L", "Portes", "Descuento pronto pago"]);
    expect(r.lines[2]).toMatchObject({ qty: 1, total: 60 });
    expect(r.lines[3]).toMatchObject({ qty: 1, total: -15 });
    expect(r.unread).toEqual([]);
    // 200 + 100 + 60 − 15 = 345 → el total del archivo es esa suma + IVA
    expect(r.iva).toEqual({ pricesWithIva: false, reason: "iva_sin" });
  });

  it("celdas combinadas, filas vacías, filas y hojas ocultas", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas María 800g", 12, 1.35, 16.2],
          [],
          ["8412345678905", "Cesta mimbre", 2, 5, 10],
          ["8412345678912", null, 3, 5, 15], // el nombre está combinado con la fila de arriba
          ["8401234567892", "Fila antigua oculta", 99, 99, 9801],
          [null, null, null, "Total", 41.2],
        ],
        merges: [{ s: { r: 3, c: 1 }, e: { r: 4, c: 1 } }],
        hiddenRows: [5],
      },
      { name: "Tarifas", aoa: [HEAD, ["8410076472519", "Galletas", 1, 1, 1]], hidden: true },
    ]);
    expect(r.all.map((s) => s.name)).toEqual(["Hoja1"]);
    expect(r.lines.map((l) => l.description)).toEqual(["Galletas María 800g", "Cesta mimbre", "Cesta mimbre"]);
    expect(r.unread).toEqual([]);
    expect(r.iva.reason).toBe("iva_total");
  });

  it("columnas ocultas no se leen", () => {
    const r = read([
      {
        aoa: [
          ["Código", "Descripción", "Precio antiguo", "Cantidad", "Precio", "Importe"],
          ["8410076472519", "Galletas María 800g", 9.99, 12, 1.35, 16.2],
        ],
        hiddenCols: [2],
      },
    ]);
    expect(r.sheet.matrix[1][2]).toBe("");
    expect(r.lines[0]).toMatchObject({ qty: 12, price: 1.35 });
  });
});

describe("Excel raros: números y códigos", () => {
  it("números escritos como texto: coma decimal, «€», espacios y puntos de miles", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas", " 12 ", "1,35 €", "16,20 €"],
          ["96385074", "Leche", "1.000", "0,89", "890,00"],
          ["8412345678905", "Cesta", "2", "1.234,50 €", "2.469,00 €"],
        ],
      },
    ]);
    expect(r.lines.map((l) => [l.qty, l.price, l.total])).toEqual([
      [12, 1.35, 16.2],
      [1000, 0.89, 890],
      [2, 1234.5, 2469],
    ]);
  });

  it("código de barras guardado como número: sin el cero de delante vale; en notación 8,41E+12 se avisa", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          [36000291452, "UPC sin el 0 de delante", 1, 2, 2],
          ["8,41007E+12", "EAN estropeado por Excel", 1, 3, 3],
          [8410076472519, "EAN como número", 1, 4, 4],
        ],
      },
    ]);
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0].warnings).not.toContain("Este código parece mal escrito: míralo en la etiqueta");
    expect(r.lines[1]).toMatchObject({ ean: "" });
    expect(r.lines[1].warnings).toContain("Código de barras dañado por Excel (pide el archivo original)");
    expect(r.lines[2].ean).toBe("8410076472519");
  });

  it("cantidad en cajas: se pasa a unidades con la columna «Uds/caja»", () => {
    const r = read([
      {
        aoa: [
          ["Código", "Descripción", "Uds/caja", "Cantidad", "Precio", "Importe"],
          ["8410076472519", "Galletas", 12, 2, 1.35, 32.4],
          ["96385074", "Leche", 6, 6, 0.89, 5.34],
        ],
      },
    ]);
    expect(r.lines[0]).toMatchObject({ qty: 24, price: 1.35, total: 32.4 });
    expect(r.lines[0].warnings).toContain("Cantidad: cajas × unidades por caja");
    // En la leche la cantidad ya está en unidades: no se toca
    expect(r.lines[1]).toMatchObject({ qty: 6 });
  });

  it("devoluciones con importe negativo se importan y restan", () => {
    const r = read([
      {
        aoa: [
          HEAD,
          ["8410076472519", "Galletas", 10, 2, 20],
          ["96385074", "Leche (devolución)", -2, 1, -2],
          [null, null, null, "Total", 18],
        ],
      },
    ]);
    expect(r.lines[1]).toMatchObject({ qty: -2, total: -2 });
    expect(r.lines[1].warnings).toContain("Devolución (importe negativo)");
    expect(r.iva.reason).toBe("iva_total");
  });

  it("descuento por línea: el importe ya lo lleva y la suma cuadra", () => {
    const r = read([
      {
        aoa: [
          ["Código", "Descripción", "Cantidad", "Precio", "Dto", "Importe"],
          ["8410076472519", "Galletas", 10, 2, "10%", 18],
          ["96385074", "Leche", 10, 1, "", 10],
          [null, null, null, null, "Total", 28],
        ],
      },
    ]);
    expect(r.lines[0]).toMatchObject({ discount: 10, total: 18 });
    expect(r.iva.reason).toBe("iva_total");
  });
});

describe("Excel raros: el IVA", () => {
  it("unos céntimos de redondeo no hacen sumar el IVA", () => {
    const aoa: Aoa = [HEAD];
    for (let i = 0; i < 40; i++) aoa.push(["8410076472519", `Artículo ${i}`, 3, 1.333, 4]);
    aoa.push([null, null, null, "Total", 160.03]); // 40 × 4 = 160,00
    const r = read([{ aoa }]);
    expect(r.iva.reason).toBe("iva_total");
    expect(checkTotals(r.lines, [160.03])).toMatchObject({ kind: "final", withIva: false });
  });

  it("si hay total pero la suma no cuadra ni con IVA ni sin él, no se suma el IVA", () => {
    const r = read([
      {
        aoa: [HEAD, ["8410076472519", "Galletas", 10, 2, 20], ["96385074", "Leche", 10, 1, 10], [null, null, null, "Total", 75.5]],
      },
    ]);
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "no_cuadra" });
  });

  it("sin totales en el archivo, se suma el IVA por defecto", () => {
    const r = read([{ aoa: [HEAD, ["8410076472519", "Galletas", 10, 2, 20]] }]);
    expect(r.iva).toEqual({ pricesWithIva: false, reason: "iva_def" });
  });

  it("precio con IVA en el título: no se suma", () => {
    const r = read([{ aoa: [["Código", "Descripción", "Cantidad", "Precio con IVA", "Importe"], ["8410076472519", "Galletas", 10, 2.42, 24.2]] }]);
    expect(r.mapping.columns.price).toBe(3);
    expect(r.iva.pricesWithIva).toBe(true);
  });

  it("lo elegido para el proveedor manda sobre la detección y sobre las filas sin leer", () => {
    const aoa: Aoa = [HEAD, ["8410076472519", "Galletas", 10, 2, 20], ["", "Algo raro", "", "", "", 1, 5], [null, null, null, "Total", 25]];
    const sheet = readSheets(buildXlsx([{ aoa }]))[0];
    const m = guessMapping(sheet);
    const res = applyMapping(sheet.matrix, m);
    expect(effectiveIva(sheet.matrix, { ...m, ivaMode: "si" }, res.lines, res.unread.length)).toEqual({ pricesWithIva: false, reason: "user_si" });
    expect(effectiveIva(sheet.matrix, { ...m, ivaMode: "no" }, res.lines, res.unread.length)).toEqual({ pricesWithIva: true, reason: "user_no" });
  });
});

describe("Excel raros: varias hojas", () => {
  it("se elige la hoja con más productos", async () => {
    const sheets = readSheets(
      buildXlsx([
        { name: "Portada", aoa: [["Albarán 778"], ["Cliente: Tienda"]] },
        { name: "Detalle", aoa: [HEAD, ["8410076472519", "Galletas", 10, 2, 20], ["96385074", "Leche", 10, 1, 10]] },
      ]),
    );
    const read = await prepareExcel(sheets, { useAi: false });
    expect(read.mapping.sheet).toBe("Detalle");
  });
});
