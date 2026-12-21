import { describe, expect, it } from "vitest";
import { applyMapping, decideIva, effectiveIva, guessMapping, toRows } from "./excelMapping";
import { findSupplier, parseDocument, type Row } from "./parse";
import { checkTotals } from "./totals";
import { unitPrice } from "./pricing";

/** Excel de una plataforma china (datos inventados, mismo formato que el albarán real 2332). */
const EXCEL: string[][] = [
  ["客户编号", "9999", "", "", "", "邮箱", "", "", "", "", "", "", ""],
  ["客户姓名", "CLIENTE PRUEBA", "", "", "", "邮政编码", "07000", "", "", "", "", "", ""],
  ["联系电话", "600000000", "", "", "", "公司", "CLIENTE PRUEBA", "", "", "", "", "", ""],
  ["客户类型", "价格包含IVA和REQ", "", "", "", "导出日期", "2026-12-19 14:30:58", "", "", "", "", "", ""],
  ["收银机-操作员", "Top-8-BLACK", "", "", "", "总额", "33.95€", "", "", "", "", "", ""],
  ["短码", "条码", "商品名称(西文)", "商品名称(中文)", "数量", "原价(€)", "折扣值", "折后价(€)", "小计(€)", "", "", "", ""],
  ["20084260", "6941215842600", "GANCHO CON VENTOSA", "透明吸钩", "12", "0.50", "5%", "0.48", "5.70", "", "", "", ""],
  ["13280420", "8424038804201", "L/1 PLATO BLANCO 32", "纸盘", "24", "0.42", "15%", "0.36", "8.57", "", "", "", ""],
  ["16754430", "8414926544302", "PLATO CLASSIC 22 CM", "盘子", "24", "0.82", "0", "0.82", "19.68", "", "", "", ""],
];

describe("Excel chino con precios con IVA y recargo (albarán 2332)", () => {
  const matrix = EXCEL;
  const mapping = guessMapping({ name: "Sheet 1", matrix });
  const { lines } = applyMapping(matrix, mapping);
  const doc = parseDocument(toRows(matrix));

  it("lee 原价 como precio (exacto, de lista) y 短码 como referencia", () => {
    expect(mapping.columns.price).toBe(5);
    expect(mapping.columns.ref).toBe(0);
    expect(lines.map((l) => l.price)).toEqual([0.5, 0.42, 0.82]);
    expect(lines.map((l) => l.discount)).toEqual([5, 15, 0]);
    expect(lines.map((l) => l.ref)).toEqual(["20084260", "13280420", "16754430"]);
  });

  it("el precio que se guarda y se manda a Bohao es el de lista, igual que el que se ve al escanear", () => {
    expect(lines.map((l) => unitPrice(l, { pricesWithIva: true }))).toEqual([0.5, 0.42, 0.82]);
  });

  it("«价格包含IVA和REQ» → precios con IVA, sin preguntar", () => {
    expect(effectiveIva(matrix, mapping, lines)).toEqual({ pricesWithIva: true, reason: "doc_con_req" });
    expect(decideIva(matrix, mapping, lines).pricesWithIva).toBe(true);
  });

  it("el cliente no es el proveedor; la fecha sale de 导出日期; el total de 总额", () => {
    expect(doc.supplier).toBe("");
    expect(doc.date).toBe("2026-12-19");
    expect(doc.footerTotals).toEqual([33.95]);
    expect(checkTotals(lines, doc.footerTotals)).toMatchObject({ kind: "final", withIva: false });
  });
});

const row = (...cells: [string, number][]): Row => cells.map(([text, x]) => ({ text, x0: x, x1: x + text.length * 5 }));

describe("Factura con letra distinta (albarán 2332 en PDF)", () => {
  const rows: Row[] = [
    row(["PAG:1/3", 500]),
    row(["FACTURA", 200]),
    row(["TOP CREATIONS S,L", 10]),
    row(["N.FACTURA:FA26020193", 10], ["FECHA:19/12/2026", 300]),
    row(["REF.", 10], ["CODI.BARRA", 80], ["DISCRIPCION", 160], ["PRECIO", 330], ["CANT.", 380], ["DTO%", 420], ["IVA%", 460], ["SUMA", 500]),
    row(["20084260", 10], ["6941215842600", 80], ["GANCHO CON VENTOSA", 160], ["0,50", 330], ["12", 380], ["5", 420], ["21", 460], ["5,70", 500]),
    row(["13280420", 10], ["8424038804201", 80], ["L/1 PLATO BLANCO 32", 160], ["0,42", 330], ["24", 380], ["15", 420], ["21", 460], ["8,57", 500]),
    row(["Subtotal", 10], ["14,270", 100], ["2,997", 200]),
  ];
  const doc = parseDocument(rows);

  it("entiende la cabecera «DISCRIPCION» (con errata)", () => {
    expect(doc.lines.map((l) => l.description)).toEqual(["GANCHO CON VENTOSA", "L/1 PLATO BLANCO 32"]);
  });

  it("proveedor «S,L» y sin confundir «PAG:1/3»", () => {
    expect(findSupplier(rows)).toBe("TOP CREATIONS S,L");
  });

  it("importes del pie con tres decimales", () => {
    expect(doc.footerTotals).toEqual(expect.arrayContaining([14.27, 3]));
  });
});
