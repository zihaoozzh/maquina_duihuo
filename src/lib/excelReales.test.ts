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
const { docTotalWithTax, linePricing, withVat } = await import("./pricing");
const { totalsProveIt } = await import("./autoSave");
const { unitCostNoVat } = await import("./compareSuppliers");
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
    // «Importe Impuestos» es el precio de una unidad con IVA y con el descuento ya hecho: da el importe, pero
    // el producto se guarda con el precio más alto (3,70 € + IVA, antes del 30 % de descuento)
    expect(r.lines[2]).toMatchObject({ qty: 6, price: 4.477, discount: 30, total: 18.8 });
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    // Lo recordado de una factura sin descuentos sirve para la siguiente que sí los trae
    const noDiscount = guessMapping({ name: "Sheet1", matrix: r.sheet.matrix.slice(0, 3) });
    expect(applyMapping(r.sheet.matrix, noDiscount).lines[2]).toMatchObject({ qty: 6, total: 18.8, warnings: [] });
    // 0,50 € − 10 % + 21 % = 0,5445 €: no se confunde con 0,50 € + 10 % de IVA (0,55 €)
    const cheap = read(build([...aoa.slice(0, 3), ["FV00000001", c, "MANGO EJEMPLO", "1" + c, "2", "12", "CAJ", 24, 0.5, 10, 0.45, 10.8, 0.5445]]));
    expect(cheap.lines[2]).toMatchObject({ price: 0.605, discount: 10, total: 13.07 });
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
    const sinIva = applyMapping(r.sheet.matrix, { ...r.mapping, ivaMode: "si" }).lines;
    expect(sinIva[0]).toMatchObject({ qty: 4, price: 7.505, discount: 24, total: 22.82, description: "JERSEY NAVIDAD 5-6 ROJO" });
    // «Precio» es más alto que «CIVA» y se guarda tal cual; el importe lleva IVA (22,82 + 21 %)
    expect(r.lines[0]).toMatchObject({ qty: 4, price: 7.505, discount: 8.03, total: 27.61 });
    expect(r.lines.every((l) => l.warnings.length === 0)).toBe(true);
    expect(checkTotals(r.lines, [77.27, 16.23, 93.5])).toMatchObject({ kind: "final", withIva: false });
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
  });

  it("factura con «UMV» como cantidad (sin columna «Cantidad»)", () => {
    const [a, b] = [ean13("844000000001"), ean13("844000000002")];
    const r = read(
      build([
        ["Articulo", "Descripcion", "EAN13", "UMV", "precio", "DTO linea", "Importe Neto"],
        ["LC0000001", "MANTEL ROLLO ROJO 1,2X5M PAPEL 1U", a, 50, 1.884, 0, 94.2],
        ["1172R", "PLATO LLANO BLANCO Ø17CM PS 20 UDS", b, 72, 1.558, 0, 112.18],
      ]),
    );
    expect(r.lines.map((l) => l.qty)).toEqual([50, 72]);
    expect(r.lines[1]).toMatchObject({ ean: b, ref: "1172R", price: 1.558, total: 112.18 });
  });

  it("«total: 8 palets» al final no es un importe: se suma el IVA como siempre", () => {
    const [a, b] = [ean13("845000000001"), ean13("845000000002")];
    const r = read(
      build([
        ["Artículo", "EAN", "Descripción", "Cantidad", "Precio", "Descuento", "Importe"],
        ["9706", a, "LOTE 6 CAJONERAS C/ Ruedas Negra", 2, 20.783, 0, 41.57],
        ["3014", b, "BARREÑO REDONDO 17 L.", 12, 1.949, 0, 23.39],
        [".", null, "total: 8 palets", 0, 0, 0, 0],
      ]),
    );
    expect(r.lines).toHaveLength(2);
    expect(r.unread).toEqual([]);
    expect(r.iva).toEqual({ pricesWithIva: false, reason: "iva_def" });
  });

  it("factura con «Proveedor | NOMBRE», «N.Factura | número», «Nombre» combinado y pie SubTotal/Dto/Neto", async () => {
    const [a, b] = [ean13("846000000001"), ean13("846000000002")];
    const row = (code: string, ean: string, name: string, qty: number, price: number, total: number) => [null, code, ean, name, null, null, qty, price, 0, total, price];
    const aoa: Aoa = [
      ["N.Factura", "2260000001", null, "Fecha", "08/10/2026", null, "Albarán", 1200000001, "Fec.Entrega", "08/10/2026"],
      ["Proveedor", "PROVEEDOR EJEMPLO", null, null, null, "Cliente", "PROV 000001"],
      [null, null, null, null, null, "TIENDA EJEMPLO S.L."],
      [null, null, null, null, null, "B00000000"],
      [],
      ["Foto", "Código", "C.Barras", "Nombre", null, null, "Cantidad", "Precio Bruto", "Dtos", "Total", "Precio Neto."],
      row("808387", a, "COJÍN POLIALGODÓN AZUL 45 X 45 CM", 6, 3.99, 23.94),
      row("807441", b, "ZAPATERO 3 PUERTAS 60 X 24 X 115 CM", 1, 27.8, 27.8),
      [],
      [null, null, null, null, null, null, null, null, "SubTotal", 51.74],
      [null, null, null, null, null, null, null, null, "Dto", 0],
      [null, null, null, null, null, null, null, null, "Neto", 51.74],
    ];
    // El nombre ocupa 3 columnas (D:F) en cada fila, como en el original
    const merges = [5, 6, 7].map((r) => ({ s: { r, c: 3 }, e: { r, c: 5 } }));
    const data = build(aoa, { merges, bookType: "xls" });
    const r = read(data);
    expect(r.lines.map((l) => l.description)).toEqual(["COJÍN POLIALGODÓN AZUL 45 X 45 CM", "ZAPATERO 3 PUERTAS 60 X 24 X 115 CM"]);
    expect(r.lines[0]).toMatchObject({ ean: a, ref: "808387", qty: 6, price: 3.99, total: 23.94 });
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    // El proveedor es el de «Proveedor», no el cliente; el número no es el NIF del cliente
    expect(prepared.meta).toMatchObject({ supplier: "PROVEEDOR EJEMPLO", number: "2260000001", date: "2026-10-08" });
    expect(checkTotals(r.lines, prepared.footerTotals)).toMatchObject({ kind: "final", withIva: false });
  });

  it("listado del programa de gestión: TARIFA, NETO y TOT_LINEA; NOMBRE es el cliente", async () => {
    const head = ["FECHA", "OPER", "CODCLI", "NOMBRE", "DELEGACION", "ARTICULO", "DESCRIPCION", "UNID_OPER", "TARIFA", null, null, null, null, null, null, null, "TOT_LINEA", "NETO", "BULTCAJASMAST", "UNIDADVTA", "UNID_CAJMASTER", "EAN13PC", "DUN14"];
    const [a, b] = [ean13("847000000001"), ean13("847000000002")];
    const row = (art: string, name: string, qty: number, tarifa: number, total: number, neto: number, ean: string): (string | number | null)[] =>
      ["06-oct-26", "AI00000001", 100001, "TIENDA EJEMPLO S.L.        ", "     ", art, name, qty, tarifa, 0, 0, 0, 2, 0, 0, 0, total, neto, 1, "Caja Externa", qty, ean, "9" + ean.slice(0, 13)];
    const data = build(
      [
        head,
        row("QT-000001", "SET 6PZS CUCHILLOS BISTEC FILO 11cm   ", 12, 1.703, 20.028, 1.669, a),
        row("BY0000002", "ACEITERA VIDRIO 220ML", 24, 0.867, 20.4, 0.85, b),
        ["06-oct-26", "AI00000001", 100001, "TIENDA EJEMPLO S.L.", null, "ZZVOL", "DESCUENTO POR VOLUMEN", 1, -4.04, 0, 0, 0, 0, 0, 0, 0, -4.04, -4.04],
      ],
      { bookType: "xls" },
    );
    const r = read(data);
    expect(r.lines).toHaveLength(3);
    // Precio = TARIFA (el más alto); el NETO da el 2 % de descuento y cuadra con TOT_LINEA
    expect(r.lines[0]).toMatchObject({ ean: a, ref: "QT-000001", description: "SET 6PZS CUCHILLOS BISTEC FILO 11cm", qty: 12, price: 1.703, discount: 2, total: 20.028 });
    expect(r.lines[0].warnings).toEqual([]);
    expect(r.lines[2]).toMatchObject({ description: "DESCUENTO POR VOLUMEN", total: -4.04 });
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta).toMatchObject({ supplier: "", number: "AI00000001", date: "2026-10-06" });
  });

  it("factura francesa: GENCOD, CTDAD, PU, unidades GRATIS, pie «IMPORTE DE BIENES» y «TOTAL C/ IVA» sin IVA", async () => {
    const [a, b, c] = [ean13("370000000001"), ean13("370000000002"), ean13("370000000003")];
    const at = (cells: Record<number, string | number>) => {
      const r: (string | number | null)[] = Array(15).fill(null);
      for (const [k, v] of Object.entries(cells)) r[Number(k)] = v;
      return r;
    };
    const line = (ref: string, name: string, ean: string, pack: string, qty: number, free: number, pu: string, total: number) =>
      at({ 2: ref, 3: name, 4: "100 BLANC", 5: ean, 6: "CN", 7: pack, 8: "3924900090", 9: 0.0179, 10: 6.8, 11: qty, 12: free, 13: pu, 14: total });
    const data = build([
      at({ 0: "1 RUE DE EJEMPLO", 2: "FACTURA : FC00000001" }),
      at({ 0: "42000 VILLE", 2: "28/09/2026" }),
      at({ 0: "DIRECCION DE FACTURACION", 2: "LUGAR DE ENTREGA" }),
      at({ 0: "TIENDA EJEMPLO SL GUADIX", 2: "TIENDA EJEMPLO SL GUADIX" }),
      at({ 0: "TIENDA EJEMPLO SL", 2: "TIENDA EJEMPLO SL" }),
      at({ 0: "N°26000000001 - 28/09/2026 - TIENDA EJEMPLO SL GUADIX - 18500 GUADIX" }),
      at({ 0: "VISUAL", 1: "CODIGO DE BARRAS", 2: "REFERENCE", 3: "DESCRIPCION", 4: "COLORES", 5: "GENCOD", 6: "EL ORIGEN", 7: "Ctdad Pqte", 8: "NDP", 9: "VOLUMEN", 10: "PVP", 11: "CTDAD", 12: "GRATIS", 13: "PU", 14: "Importe línea" }),
      line("1101100", "CORTINA DE DUCHA PEVA 180X200 CM - BLANCO", a, "12", 12, 0, "2,82", 33.84),
      line("2200100", "CONJUNTO DE 12 ANILLAS DE DUCHA PVC - BLANCO", b, "12", 24, 0, "0,45", 10.8),
      line("4407100", "TAPA WC PP 18 PULGADAS - BLANCO", c, "6", 1, 1, "4,9", 0),
      at({ 0: "TRANSPORTE - 100 KGS - 1 M3" }),
      at({ 13: "IMPORTE DE BIENES FI", 14: "44,64 EUR" }),
      at({ 13: "TOTAL PRECIO NETO S/IVA", 14: "44,64 EUR" }),
      at({ 13: "TOTAL C/ IVA", 14: "44,64 EUR" }),
      at({ 0: "La propiedad de los bienes está reservada a la empresa EJEMPLO hasta el pago total del precio acordado." }),
    ]);
    const r = read(data);
    expect(r.lines.map((l) => l.ean)).toEqual([a, b, c]);
    // El código está en GENCOD (la columna «CODIGO DE BARRAS» viene vacía): sin aviso de «otra columna»
    expect(r.lines[0]).toMatchObject({ ref: "1101100", qty: 12, price: 2.82, total: 33.84, warnings: [] });
    // Unidad de regalo: llega, pero no se cobra
    expect(r.lines[2]).toMatchObject({ qty: 1, price: 4.9, discount: 100, total: 0 });
    expect(r.lines[2].warnings).toContain("Unidades de regalo: no se cobran");
    expect(r.unread).toEqual([]);
    // «S/IVA» = «C/ IVA» = la suma: no han cobrado IVA (otro país de la UE), así que el precio va sin IVA y se suma
    expect(r.iva).toEqual({ pricesWithIva: false, reason: "sin_cobrar" });
    // Si solo pone «TOTAL C/ IVA», los precios ya lo llevan: no se suma dos veces
    const only = r.sheet.matrix.filter((x) => !x.some((v) => v.includes("S/IVA")));
    expect(effectiveIva(only, r.mapping, r.lines)).toEqual({ pricesWithIva: true, reason: "total_con_iva" });
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    // El proveedor no es el cliente (ni la línea que repite su nombre): sale del pie legal
    expect(prepared.meta).toMatchObject({ supplier: "EJEMPLO", number: "FC00000001", date: "2026-09-28" });
  });

  it("factura con «Nombre de Cliente:», descuentos en tanto por uno negativos (-0,15) e IVA 0,21", async () => {
    const [a, b] = [ean13("848000000001"), ean13("848000000002")];
    const data = build([
      ["Recibo", null, null, null, "CIF/NIF:", null, null, "B00000000"],
      [null, null, null, null, "Nombre de Cliente:", null, null, "TIENDA EJEMPLO S.L"],
      ["Nº Factura", null, "ES00000001", null, "Teléfono:", null, null, "+34900000000"],
      ["PAPELERIA EJEMPLO S.L.", null, "ESB00000000", null, "Dirección :", null, null, "AV. Ejemplo, 1"],
      ["Fecha documento", null, "18/09/2026"],
      ["Producto", "EAN", "EAN PAQ", "Descripción", "Cant", "IVA", "% Dto1", "% Dto2", "precio sin dto.", "precio sin iva", "precio con iva", "Importe \nNeto"],
      ["03235062001A", a, "4004764432455", "ROTULADOR NEGRO.", 10, 0.21, -0.15, null, 0.472, 0.401, 0.485, 4.01],
      ["PA203-01", b, "18435250907387", "FUNDA PARA FLAUTA.", 12, 0.21, -0.15, -0.1, 1.635, 1.251, 1.514, 15.01],
      ["Metodo de pago:", null, "Transf Recibida", null, null, null, "Importe ", null, null, "19.02 EUR"],
      [null, null, null, null, null, null, "Total", null, null, "19.02 EUR"],
      [null, null, null, null, null, null, "Impuestos", null, null, "3.99 EUR"],
      [null, null, null, null, null, null, "Total", null, null, "23.01 EUR"],
    ]);
    const r = read(data);
    expect(r.lines.map((l) => l.description)).toEqual(["ROTULADOR NEGRO.", "FUNDA PARA FLAUTA."]);
    // -0,15 = 15 %; -0,15 y -0,10 = 23,5 %
    const sinIva = applyMapping(r.sheet.matrix, { ...r.mapping, ivaMode: "si" }).lines;
    expect(sinIva[0]).toMatchObject({ ean: a, qty: 10, price: 0.472, discount: 15, total: 4.01, iva: 21, warnings: [] });
    expect(sinIva[1]).toMatchObject({ price: 1.635, discount: 23.5, total: 15.01, warnings: [] });
    // Se guarda el más alto de «precio con iva» y «precio sin dto.»
    expect(r.lines.map((l) => [l.price, l.discount, l.total])).toEqual([[0.485, null, 4.85], [1.635, 7.44, 18.16]]);
    expect(r.unread).toEqual([]);
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta).toMatchObject({ supplier: "PAPELERIA EJEMPLO S.L.", number: "ES00000001", date: "2026-09-18" });
  });

  it("títulos «TÍTULO» y «M_PRECIO_IVA»: hay nombre y el precio lleva IVA; «BRUTO» es el importe si no hay precio con IVA", () => {
    const [a, b] = [ean13("841000000071"), ean13("841000000072")];
    const aoa: Aoa = [
      ["REFERENCIA", "EAN", "TÍTULO", "BULTOS", "CANTIDAD_BULTO", "CANTIDAD", "PRECIO", "P_IVA", "M_PRECIO_IVA", "MONEDA", "DTO", "P_DTO_COM2", "BRUTO", "PROPIEDAD1", "PRECIO_NETO"],
      ["101", a, "CAJA EJEMPLO (10 L)", 6, 5, 30, 1.2345, 0.21, 1.493745, "EUR", 0, 0, 37.04, "02", 1.2345],
      ["102", b, "CUBO EJEMPLO", 3, 6, 18, 2.1111, 0.21, 2.554431, "EUR", 0, 0, 38, "02", 2.1111],
    ];
    const r = read(build(aoa));
    expect(r.lines[0]).toMatchObject({ ean: a, ref: "101", description: "CAJA EJEMPLO (10 L)", qty: 30, price: 1.4937, total: 44.81, warnings: [] });
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    const noTax = read(build(aoa.map((x) => x.filter((_, i) => i !== 8))));
    expect(noTax.lines[0]).toMatchObject({ price: 1.2345, total: 37.04, warnings: [] });
    expect(r.lines[1]).toMatchObject({ description: "CUBO EJEMPLO", qty: 18, total: 45.98, warnings: [] });
    // Con una unidad de cada cosa no se distingue el precio del importe: no se elige ninguna columna y se calcula
    const one = read(build([aoa[0].filter((_, i) => i !== 8), ["101", a, "CAJA", 1, 1, 1, 5, 0.21, "EUR", 0, 0, 5, "02", 5], ["102", b, "CUBO", 1, 1, 1, 3, 0.21, "EUR", 0, 0, 3, "02", 3]]));
    expect(one.mapping.columns.total).toBeUndefined();
    expect(one.lines.map((l) => l.total)).toEqual([5, 3]);
  });

  it("«Base» es el precio de lista y «Base con Dto» da el descuento de cada línea (no es un %)", () => {
    const [a, b, c] = [ean13("841000000081"), ean13("841000000082"), ean13("841000000083")];
    const head = ["Código", "Código de barras", "Descripción", "Cantidad", "Base", "Base con Dto", "Total"];
    const r = read(
      build([
        ["x"],
        [],
        head,
        [a, a, "VASO EJEMPLO", "10", "0,95€", "0,81€", "8,08€"],
        [b, b, "COPA EJEMPLO", "5", "4,00€", "3,20€", "16,00€"],
        [c, c, "SARTEN EJEMPLO", "3", "7,50€", "7,50€", "22,50€"],
      ]),
    );
    expect(r.lines.map((l) => [l.qty, l.price, l.discount, l.total])).toEqual([[10, 0.95, 14.95, 8.08], [5, 4, 20, 16], [3, 7.5, null, 22.5]]);
    expect(r.lines.every((l) => l.warnings.length === 0)).toBe(true);
    // Si «Base» es la base imponible de la línea, no es el precio: se calcula con el importe
    const base = read(build([["Código de barras", "Descripción", "Cantidad", "Base", "Total"], [a, "VASO", 10, 20, 24.2], [b, "COPA", 5, 30, 36.3]]));
    expect(base.mapping.columns.price).toBeUndefined();
    expect(base.lines[0]).toMatchObject({ qty: 10, price: 2.42, total: 24.2 });
  });

  it("«Ctd» es la cantidad, «Precio unitario neto» no es el importe y el cliente no es el proveedor", async () => {
    const [a, b] = [ean13("841000000091"), ean13("841000000092")];
    const data = build([
      ["Cliente : TIENDA EJEMPLO, S.L."],
      ["Factura : FVA0000001"],
      ["Código de barras,", "Descripción", "Dto 1", "Ctd", "Precio unitario", "Precio unitario neto", "Importe"],
      [a, "[00001] PEGAMENTO EJEMPLO", 0, 40, 0.55, 0.55, 22],
      [b, "[00002] BLOC EJEMPLO", 10, 12, 1, 0.9, 10.8],
    ]);
    const r = read(data);
    expect(r.lines[0]).toMatchObject({ ean: a, description: "PEGAMENTO EJEMPLO", qty: 40, price: 0.55, total: 22, warnings: [] });
    expect(r.lines[1]).toMatchObject({ qty: 12, price: 1, discount: 10, total: 10.8, warnings: [] });
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta).toMatchObject({ supplier: "", number: "FVA0000001" });
  });

  it("«Precio_Sin_Iva» y «Precio_Con_Iva»: se usa el precio con IVA y no hace falta preguntarlo", () => {
    const [a, b] = [ean13("841000000101"), ean13("841000000102")];
    const head = ["REFERENCIA", "CODIGO_BARRAS", "ARTICULO", "UNIDADES", "Precio_Sin_Iva", "Precio_Con_Iva", "UDS_PAQUETE"];
    const rows: Aoa = [["201", a, "GLOBO EJEMPLO A", 24, 0.7, 0.847, 12], ["202", b, "GLOBO EJEMPLO B", 12, 0.5, 0.605, 24]];
    const r = read(build([head, ...rows]));
    expect(r.lines[0]).toMatchObject({ ean: a, ref: "201", description: "GLOBO EJEMPLO A", qty: 24, price: 0.847, total: 20.33, warnings: [] });
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    // Con solo uno de los dos precios, se usa ese y el título dice si lleva IVA
    const without = (col: number) => read(build([head, ...rows].map((x) => x.filter((_, i) => i !== col))));
    expect(without(4).lines[0].price).toBe(0.847);
    expect(without(4).iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    expect(without(5).lines[0].price).toBe(0.7);
    expect(without(5).iva).toEqual({ pricesWithIva: false, reason: "header_sin" });
  });

  it("«Cdad.» es la cantidad, el «descuento» del 17,25 % es el IVA y un código con apóstrofo vale", async () => {
    const [a, b] = [ean13("841000000111"), ean13("841000000112")];
    const data = build([
      ["PROVEEDOR EJEMPLO, S.L."],
      ["Nº documento", "FVR0000001"],
      ["Fecha", 46316],
      [],
      ["Referencia", "Descripción", "EAN", "Cdad.", "P. unit.", "% Dto.", "Total sin IVA", "Total IVA incl."],
      ["1-1", "PLATO EJEMPLO", a, 36, 0.5, 17.25, 14.9, 18.02],
      ["1-2", "TAZA EJEMPLO", b + "'", 48, 1.5, 17.25, 59.58, 72.09],
      [],
      ["", "", "", "", "", "", "Total", 90.11],
    ]);
    const r = read(data);
    expect(r.lines.map((l) => [l.ean, l.qty, l.price, l.total, l.warnings])).toEqual([[a, 36, 0.5, 14.9, []], [b, 48, 1.5, 59.58, []]]);
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "dto_iva" });
    // Lo que se paga lleva IVA: 36 × 0,5 + 48 × 1,5 (no la suma con el «descuento»)
    expect(docTotalWithTax(r.lines, { pricesWithIva: true })).toBe(90);
    // 74,48 sin IVA son los 90,11 del papel: cuadra y se puede guardar solo
    expect(totalsProveIt(r.lines, [90.11], 0, { pricesWithIva: true })).toBe(true);
    // …y para comparar proveedores se quita el IVA una sola vez
    expect(unitCostNoVat(r.lines[0], { pricesWithIva: true })?.price).toBe(0.4132);
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta).toEqual({ supplier: "PROVEEDOR EJEMPLO, S.L.", number: "FVR0000001", date: "2026-10-21" });
  });

  it("«Vendedor» con el nombre de una persona no es el proveedor, y la fecha puede ir escrita con letras", async () => {
    const [a, b] = [ean13("841000000121"), ean13("841000000122")];
    const data = build([
      ["TIENDA EJEMPLO S.L", "", "", "MAYORISTA EJEMPLO S.L.U."],
      ["C/ UNA CALLE 1", "", "", "C/ OTRA CALLE 2"],
      ["", "", "", "Vendedor", "ANA PEREZ GARCIA"],
      ["Nº FACTURA", "VFR0000001"],
      ["Fecha de emisión documento", "17 de noviembre de 2026"],
      [],
      ["Nº", "Descripción", "Cód. barras", "Cantidad", "Precio ud.", "% IVA", "Importe línea"],
      ["001", "PERCHERO EJEMPLO", a, 10, 3, 21, 30],
      ["002", "CUBO EJEMPLO", b, 6, 1, 10, 6],
    ]);
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta).toEqual({ supplier: "MAYORISTA EJEMPLO S.L.U.", number: "VFR0000001", date: "2026-11-17" });
    expect(read(data).lines.map((l) => [l.qty, l.price, l.iva])).toEqual([[10, 3, 21], [6, 1, 10]]);
    // Cada producto con su IVA, aunque el del albarán sea el 21 %
    expect(read(data).lines.map((l) => withVat(l.price, linePricing(l, {})))).toEqual([3.63, 1.1]);
  });

  it("«Invoice No.» manda sobre el número de albarán, y la columna «FECHA» sobre otras fechas del texto", async () => {
    const [a, b] = [ean13("841000000131"), ean13("841000000132")];
    const invoice = build([
      ["MAYORISTA EJEMPLO S.L"],
      ["Fecha: 29/10/2026", "Invoice No.: 26FV000001"],
      ["Cód. Barras", "Descripción", "Cantidad", "Precio", "Importe"],
      ["", "Nº albarán 26ALB000002:"],
      [a, "DIADEMA EJEMPLO", 12, 0.5, 6],
      [b, "ALAS EJEMPLO", 10, 2, 20],
    ]);
    const first = await prepareExcel(readSheets(invoice), { useAi: false, findShared: async () => [] });
    expect(first.meta).toMatchObject({ number: "26FV000001", date: "2026-10-29" });
    const list = build([
      ["FECHA", "OPER", "OBSERVACIO", "ARTICULO", "DESCRIPCION", "UNID_OPER", "NETO", "TOT_LINEA", "EAN13"],
      ["07-oct-26", "FI00000001", "ENTREGA 01/10/2026", "R1", "CUCHILLO EJEMPLO", 8, 5, 40, a],
      ["07-oct-26", "FI00000001", "ENTREGA 01/10/2026", "R2", "PALO EJEMPLO", 12, 0.5, 6, b],
    ]);
    const second = await prepareExcel(readSheets(list), { useAi: false, findShared: async () => [] });
    expect(second.meta).toMatchObject({ number: "FI00000001", date: "2026-10-07" });
  });

  it("se guarda el precio más alto aunque otra columna diga «con IVA», y el que cuadra con el importe decide el IVA", () => {
    const [a, b] = [ean13("841000000141"), ean13("841000000142")];
    const r = read(build([["Código de barras", "Descripción", "Cantidad", "Precio", "Precio con IVA", "Importe"], [a, "VASO EJEMPLO", 10, 2, 1.5, 15], [b, "COPA EJEMPLO", 4, 5, 4, 16]]));
    expect(r.lines.map((l) => [l.price, l.discount, l.total, l.warnings])).toEqual([[2, 25, 15, []], [5, 20, 16, []]]);
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    // El precio de la caja (6 veces el de la unidad) no es un precio más alto del producto
    const box = read(build([["Código de barras", "Descripción", "Cantidad", "Precio", "Precio neto", "Importe"], [a, "VASO EJEMPLO", 12, 12, 2, 24], [b, "COPA EJEMPLO", 6, 30, 5, 30]]));
    expect(box.lines.map((l) => l.price)).toEqual([2, 5]);
  });

  it("«Precio» y «CIVA» con el importe sin IVA: se guarda el más alto de los dos, sin sumarle IVA, y el total lo lleva", async () => {
    const [a, b, c] = [ean13("841000000151"), ean13("841000000152"), ean13("841000000153")];
    const data = build([
      ["MAYORISTA EJEMPLO S.L"],
      ["Cód. Barras", "Descripción", "Cantidad", "Precio", "Dto 1", "Dto 2", "% IVA", "CIVA", "Importe"],
      [a, "DIADEMA EJEMPLO", 10, 2, 20, 5, 21, 1.839, 15.2],
      [b, "ROTULADOR EJEMPLO", 10, 1, 10, 0, 21, 1.089, 9],
      [c, "CUADERNO EJEMPLO", 5, 4, 0, 0, 4, 4.16, 20],
      ["", "Subtotal", "", "", "", "", "", "", 44.2],
      ["", "Total IVA incl.", "", "", "", "", "", "", 50.08],
    ]);
    const r = read(data);
    expect(r.lines.map((l) => [l.price, l.discount, l.total, l.warnings])).toEqual([[2, 8.05, 18.39, []], [1.089, null, 10.89, []], [4.16, null, 20.8, []]]);
    expect(r.iva).toEqual({ pricesWithIva: true, reason: "header_con" });
    expect(docTotalWithTax(r.lines, r.iva)).toBe(50.08);
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(totalsProveIt(r.lines, prepared.footerTotals, 0, { pricesWithIva: true })).toBe(true);
    // Si la persona dice que los precios no llevan IVA, la app lo suma sobre los importes de siempre
    const manual = applyMapping(r.sheet.matrix, { ...r.mapping, ivaMode: "si" });
    expect(docTotalWithTax(manual.lines, { pricesWithIva: false })).toBe(50.08);
  });

  it("albarán de una tienda china: «Unds.», «D.%» y el bloque «Cliente ID» no es el proveedor", async () => {
    const [a, b] = [ean13("841000000161"), ean13("841000000162")];
    const block = (v: string) => ["", "", "", "", "", "", "", "", "", v];
    const data = build([
      block("Albaran"),
      block("Cliente ID: 1000"),
      block("TIENDA EJEMPLO S.L"),
      block("CIF: B00000000"),
      ["Vendedor: CAJA2    Almacen: General"],
      ["CODIGO", "CO.BARRA", "DESCRIPCION", "", "Unds.", "Precio", "", "D.%", "", "SubTotal"],
      ["E-1", a, "LAZO EJEMPLO", "", 12, 0.5, "", 10, "", 5.4],
      ["E-2", b, "CEPILLO EJEMPLO", "", -1, 1, "", "", "", -1],
      ["", "", "", "", "", "", "", "", "Total: 4.40 €"],
    ]);
    const r = read(data);
    expect(r.mapping.columns).toMatchObject({ qty: 4, price: 5, discount: 7, total: 9 });
    expect(r.lines.map((l) => [l.qty, l.price, l.discount, l.total])).toEqual([[12, 0.5, 10, 5.4], [-1, 1, null, -1]]);
    const prepared = await prepareExcel(readSheets(data), { useAi: false, findShared: async () => [] });
    expect(prepared.meta.supplier).toBe("");
  });

  it("descuentos en cascada", () => {
    expect(cascadeDiscount([20, 5])).toBe(24);
    expect(cascadeDiscount([17.35, 0, 0])).toBe(17.35);
    expect(cascadeDiscount([null, null])).toBeNull();
    expect(cascadeDiscount([10])).toBe(10);
  });
});
