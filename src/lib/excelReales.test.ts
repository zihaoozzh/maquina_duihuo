/**
 * Formatos sacados de Excel reales de proveedores (con datos inventados: ni nombres, ni NIF, ni IBAN
 * de verdad). Cada prueba copia la forma del archivo original: títulos, celdas combinadas,
 * descuentos y pie de totales.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

vi.mock("./cloud", () => ({ getClient: () => null, isReady: () => true }));

const { readSheets } = await import("./excel");
const { applyMapping, effectiveIva, guessMapping, cascadeDiscount } = await import("./excelMapping");
const { prepareExcel } = await import("./importer");
const { checkTotals } = await import("./totals");
const { db } = await import("./db");

type Aoa = (string | number | null)[][];

function build(aoa: Aoa, opts: { merges?: XLSX.Range[]; bookType?: XLSX.BookType } = {}): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (opts.merges) ws["!merges"] = opts.merges;
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  return XLSX.write(wb, { type: "array", bookType: opts.bookType ?? "xlsx" }) as ArrayBuffer;
}

/** Código de barras EAN-13 válido a partir de 12 cifras */
function ean13(base12: string): string {
  const sum = [...base12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return base12 + ((10 - (sum % 10)) % 10);
}

function read(data: ArrayBuffer) {
  const sheets = readSheets(data);
  const sheet = sheets[0];
  const mapping = guessMapping(sheet);
  const result = applyMapping(sheet.matrix, mapping);
  const iva = effectiveIva(sheet.matrix, mapping, result.lines, result.unread.length);
  return { sheets, sheet, mapping, ...result, iva };
}

beforeEach(async () => {
  await db.mappings.clear();
});

describe("Excel reales de proveedores", () => {
  it("listado .xls antiguo con filas «altas» (toda la fila combinada con la de abajo): cada producto una vez", async () => {
    const head = ["Número de Factura", "Referencia", "Descripción", "DUNS 14 Master", "Unidades de envasado", "Unidad por envasado", "Tipo envasado", "Unidades", "Precio Unidad", "Dto (%)", "Precio  con descuento", "Importe Neto", "Importe Impuestos"];
    const [a, b, c] = [ean13("841000000001"), ean13("841000000002"), ean13("841000000003")];
    const aoa: Aoa = [
      head,
      ["FV00000001", a, "VASO AGUA 50CL", "1" + a, "1", "12", "CAJ", 12, 1.42, 0, 1.42, 17.04, 1.7182],
      ["FV00000001", b, "CANVAS CON MARCO 60X60 2 SURT", "1" + b, "1", "6", "CAJ", 6, 8.65, 0, 8.65, 51.9, 10.4665],
      [], // mitad de abajo de la fila «alta»
      ["FV00000001", c, "CONJUNTO ROSAS 9-55CM", "1" + c, "1", "6", "CAJ", 6, 3.7, 30, 2.59, 15.54, 3.1339],
    ];
    // Todas las columnas de la fila 3 combinadas con la 4 (como en el archivo del proveedor)
    const merges = head.map((_, col) => ({ s: { r: 2, c: col }, e: { r: 3, c: col } }));
    const data = build(aoa, { merges, bookType: "xls" });
    const r = read(data);
    expect(r.lines.map((l) => l.ean)).toEqual([a, b, c]);
    expect(r.lines[2]).toMatchObject({ qty: 6, price: 3.7, discount: 30, total: 15.54 });
    // «Precio con descuento» es un precio, no otro descuento
    expect(r.mapping.extraDiscounts ?? []).toEqual([]);
    expect(r.lines.every((l) => l.warnings.length === 0)).toBe(true);
    // Sin cabecera de documento: el proveedor no es «Número de Factura» y el número sale de su columna
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta.supplier).toBe("");
    expect(prepared.meta.number).toBe("FV00000001");
  });

  it("una celda combinada en vertical sigue copiándose a la fila de abajo si esa fila tiene datos", () => {
    const [a, b] = [ean13("841000000011"), ean13("841000000012")];
    const r = read(
      build(
        [
          ["Código", "Descripción", "Cantidad", "Precio", "Importe"],
          [a, "Cesta mimbre", 2, 5, 10],
          [b, null, 3, 5, 15],
        ],
        { merges: [{ s: { r: 1, c: 1 }, e: { r: 2, c: 1 } }] },
      ),
    );
    expect(r.lines.map((l) => l.description)).toEqual(["Cesta mimbre", "Cesta mimbre"]);
  });

  it("listado de facturas con cabecera de la factura, «P.Unidad», Dto.1-3 y fila «Totales:»", () => {
    const [a, b, c] = [ean13("842000000001"), ean13("842000000002"), ean13("842000000003")];
    const r = read(
      build([
        ["MAYORISTA EJEMPLO S.L."],
        ["Usuario: [Supervisor]"],
        ["Fecha: 19/11/2026 - 11:59:52"],
        ["Listado de facturas"],
        [],
        ["S.", "Num.", "Fecha", "Cliente", "Alm.", "Est.", "For. pag.", 0, "Base", "IVA", "Rec.", "Total"],
        ["4", "400001", 46344, "000001-TIENDA EJEMPLO S.L.", "GEN", "Pendi", "010", null, 152.73, 32.07, 0, 184.8],
        [],
        [null, "Código", "Descripción", "Doc. Origen", "Cantidad", "P.Unidad", "I.I.", "Dto.1", "Dto.2", "Dto.3", "Total"],
        [null, a, "SPRAY COPO DE NIEVE 150ml", "4-000001", 24, 0.45, null, 17.35, 0, 0, 8.93],
        [null, b, "PINTURA SPRAY ORO 520c", "4-000001", 72, 2.12, null, 17.35, 0, 0, 126.16],
        [null, c, "CEPILLO MANO ROPA", "4-000001", 24, 0.88, null, 17.35, 0, 0, 17.64],
        [null, null, null, null, null, null, "Totales:", null, 152.73, 32.07, 0, 184.8],
      ]),
    );
    expect(r.lines).toHaveLength(3);
    expect(r.lines[0]).toMatchObject({ ean: a, qty: 24, price: 0.45, discount: 17.35, total: 8.93 });
    // «Totales:» es el pie, no un producto sin leer
    expect(r.unread).toEqual([]);
    // El «descuento» de 17,35 % en todas las filas es el IVA: P.Unidad ya lleva IVA
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "dto_iva" });
  });

  it("factura con Dto 1 y Dto 2 en cascada, precios con 3 decimales como texto y pie «Total € IVA incl.»", () => {
    const [a, b] = [ean13("843000000001"), ean13("843000000002")];
    const row = (n: string, code: string, name: string, qty: string, price: string, civa: string, total: string) => {
      const r: (string | number | null)[] = Array(33).fill(null);
      [r[0], r[2], r[6], r[13], r[15], r[18], r[21], r[26], r[31], r[32]] = [n, code, name, qty, price, 20, 5, "21", civa, total];
      return r;
    };
    const at = (cells: Record<number, string | number>) => {
      const r: (string | number | null)[] = Array(33).fill(null);
      for (const [k, v] of Object.entries(cells)) r[Number(k)] = v;
      return r;
    };
    const r = read(
      build([
        at({ 25: "Page 1 / 1" }),
        at({ 1: "INVOICE" }),
        at({ 1: "PROVEEDOR EJEMPLO 2010 S.L", 20: "TIENDA EJEMPLO S.L" }),
        at({ 1: "Nº Cliente: 100001", 8: "Fecha: 30/10/2026", 20: "Invoice No.: 26FV000001" }),
        at({ 0: "Nº", 2: "Cód. Barras", 6: "Descripción", 13: "Cantidad", 15: "Precio", 18: "Dto 1", 21: "Dto 2", 26: "% IVA", 31: "CIVA", 32: "Importe" }),
        at({ 6: "Nº albarán 26ALB000001:" }),
        row("26573", a, "  JERSEY NAVIDAD 5-6 ROJO", "4", "7.505", "6.903", "22.82"),
        row("26576", b, "  JERSEY NAVIDAD S ROJO ", "8", "8.955", "8.236", "54.45"),
        at({ 0: "Total Cantidad", 13: 12 }),
        at({ 0: "VAT Identifier", 5: "VAT %", 9: "VAT Base", 14: "VAT Amount" }),
        at({ 0: "IVA21", 5: 21, 9: 77.27, 14: 16.23 }),
        at({ 12: "Subtotal", 22: "77,27" }),
        at({ 12: "VAT Amount", 22: "16,23" }),
        at({ 12: "Total € IVA incl.", 22: "93,50" }),
      ]),
    );
    expect(r.lines.map((l) => l.ean)).toEqual([a, b]);
    // 20 % y luego 5 % = 24 %: 4 × 7,505 × 0,76 = 22,82
    expect(r.lines[0]).toMatchObject({ qty: 4, price: 7.505, discount: 24, total: 22.82, description: "JERSEY NAVIDAD 5-6 ROJO" });
    expect(r.lines.every((l) => l.warnings.length === 0)).toBe(true);
    expect(checkTotals(r.lines, [77.27, 16.23, 93.5])).toMatchObject({ kind: "final", withIva: true });
    expect(r.iva).toEqual({ pricesWithIva: false, reason: "iva_sin" });
  });

  it("descuentos en cascada", () => {
    expect(cascadeDiscount([20, 5])).toBe(24);
    expect(cascadeDiscount([17.35, 0, 0])).toBe(17.35);
    expect(cascadeDiscount([null, null])).toBeNull();
    expect(cascadeDiscount([10])).toBe(10);
  });
});
