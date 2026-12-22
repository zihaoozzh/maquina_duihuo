import { describe, expect, it } from "vitest";
import { guessNumbers, parseDocument, isBankRow, parseRows, stripCjk, DOUBTFUL, findSupplier, type Row } from "./parse";
import { parseDiscount, parseNumber } from "./num";
import { barcodeKey, isGtinChecksumValid } from "./ean";

/** Construye una fila a partir de [texto, x] con ancho proporcional al texto. */
const row = (...cells: [string, number][]): Row => cells.map(([text, x]) => ({ text, x0: x, x1: x + text.length * 5 }));

describe("parseNumber", () => {
  it.each([
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["3,5", 3.5],
    ["0.75", 0.75],
    ["12", 12],
    ["12,00 €", 12],
    ["-4,10", -4.1],
    ["abc", null],
    ["", null],
  ])("%s → %s", (input, out) => expect(parseNumber(input)).toBe(out));
});

describe("EAN", () => {
  it("valida el dígito de control", () => {
    expect(isGtinChecksumValid("8410076472519")).toBe(true);
    expect(isGtinChecksumValid("8410076472518")).toBe(false);
    expect(isGtinChecksumValid("96385074")).toBe(true);
  });
  it("UPC-A y EAN-13 con cero delante dan la misma clave", () => {
    expect(barcodeKey("036000291452")).toBe(barcodeKey("0036000291452"));
  });
});

describe("guessNumbers", () => {
  it("cantidad, precio, importe", () => {
    expect(guessNumbers([12, 1.5, 18])).toMatchObject({ qty: 12, price: 1.5, total: 18, consistent: true });
  });
  it("precio antes que cantidad", () => {
    expect(guessNumbers([0.85, 24, 20.4])).toMatchObject({ qty: 24, price: 0.85, total: 20.4, consistent: true });
  });
  it("con descuento", () => {
    expect(guessNumbers([10, 2, 10, 18])).toMatchObject({ qty: 10, price: 2, discount: 10, total: 18, consistent: true });
  });
  it("ignora números que no cuadran (IVA, cajas)", () => {
    expect(guessNumbers([2, 12, 1.25, 15, 21])).toMatchObject({ qty: 12, price: 1.25, total: 15, consistent: true });
  });
});

describe("parseRows con cabecera (PDF)", () => {
  const rows: Row[] = [
    row(["BAZAR SUMINISTROS S.L.", 40]),
    row(["Albarán nº: A-2024/0153", 40], ["Fecha: 12/03/2025", 400]),
    row(["Código", 40], ["EAN", 100], ["Descripción", 180], ["Cant.", 380], ["Precio", 430], ["Dto", 480], ["Importe", 520]),
    row(["R-001", 40], ["8410076472519", 100], ["TAZA CERAMICA 300ML", 180], ["12", 390], ["1,25", 435], ["15,00", 525]),
    row(["R-002", 40], ["96385074", 100], ["VASO CRISTAL", 180], ["24", 390], ["0,80", 435], ["10", 482], ["17,28", 525]),
    row(["COLOR AZUL SURTIDO", 180]),
    row(["R-003", 40], ["4006381333931", 100], ["BOLIGRAFO", 180], ["100", 385], ["0,12", 435], ["12,00", 525]),
    row(["Base imponible", 380], ["44,28", 525]),
    row(["IVA 21%", 380], ["9,30", 525]),
  ];

  it("lee todas las líneas", () => {
    const lines = parseRows(rows);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ ref: "R-001", ean: "8410076472519", description: "TAZA CERAMICA 300ML", qty: 12, price: 1.25, total: 15 });
    expect(lines[1]).toMatchObject({ ean: "96385074", qty: 24, price: 0.8, discount: 10, total: 17.28 });
    expect(lines[1].description).toBe("VASO CRISTAL COLOR AZUL SURTIDO");
    expect(lines[2]).toMatchObject({ qty: 100, price: 0.12, total: 12 });
    expect(lines.every((l) => l.warnings.length === 0)).toBe(true);
  });

  it("datos del documento", () => {
    const doc = parseDocument(rows);
    expect(doc.mode).toBe("header");
    expect(doc.date).toBe("2025-03-12");
    expect(doc.number).toBe("A-2024/0153");
    expect(doc.supplier).toBe("BAZAR SUMINISTROS S.L.");
  });
});

describe("parseRows sin cabecera", () => {
  it("deduce por cantidad × precio = importe", () => {
    const rows: Row[] = [
      row(["8410076472519 TAZA CERAMICA 300ML", 40], ["6", 300], ["2,10", 350], ["12,60", 420]),
      row(["ABC-77 PLATO LLANO", 40], ["4", 300], ["3,00", 350], ["12,00", 420]),
    ];
    const lines = parseRows(rows);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ ean: "8410076472519", description: "TAZA CERAMICA 300ML", qty: 6, price: 2.1, total: 12.6 });
    expect(lines[1]).toMatchObject({ ref: "ABC-77", description: "PLATO LLANO", qty: 4, price: 3, total: 12, ean: "" });
  });
});

describe("Excel (columnas por índice)", () => {
  it("cabecera en chino", () => {
    const rows: Row[] = [
      ["条码", "品名", "数量", "单价", "金额"].map((text, i) => ({ text, x0: i, x1: i + 1 })),
      ["6901234567892", "毛巾", "10", "1.5", "15"].map((text, i) => ({ text, x0: i, x1: i + 1 })),
    ];
    expect(parseRows(rows)[0]).toMatchObject({ ean: "6901234567892", description: "毛巾", qty: 10, price: 1.5, total: 15 });
  });
});

describe("filas de banco", () => {
  it("no confunde el IBAN ni la cuenta con productos", () => {
    const rows: Row[] = [
      row(["Código", 40], ["Descripción", 180], ["Cant.", 380], ["Precio", 430], ["Importe", 520]),
      row(["8410076472519", 40], ["TAZA", 180], ["12", 390], ["1,25", 435], ["15,00", 525]),
      row(["IBAN: ES91 2100 0418 4502 0005 1332", 40]),
      row(["Banco Santander cuenta 0049 1500 0512 3456 7890", 40], ["1", 390], ["2", 435], ["2", 525]),
      row(["96385074", 40], ["BANCO MADERA JARDIN", 180], ["2", 390], ["19,90", 435], ["39,80", 525]),
    ];
    const lines = parseRows(rows);
    expect(lines.map((l) => l.description)).toEqual(["TAZA", "BANCO MADERA JARDIN"]);
  });
});


describe("parseDiscount", () => {
  it("cascada con % y comas", () => {
    expect(parseDiscount("15%,5%,8%")).toBe(25.71);
    expect(parseDiscount("5%,8%")).toBe(12.6);
  });
  it.each([
    ["5,00%", 5],
    ["17,35", 17.35],
    ["12+7+4", 21.43],
    ["10+5", 14.5],
    ["abc", null],
  ])("%s → %s", (input, out) => expect(parseDiscount(input)).toBe(out));
});

describe("PDF con código partido, números en la descripción y precio con IVA", () => {
  // Cada fila: Ref | EAN (partido por un espacio) | Descripción | Ud | Precio | Dtos | Precio IVA+DT | Subtotal
  const head = row(["Ref", 35], ["Cod.Barra", 100], ["Descripción", 180], ["Ud", 331], ["Precio", 368], ["Dtos", 425], ["Precio IVA+DT", 453], ["Subtotal", 526]);
  const rows: Row[] = [
    row(["PROVEEDOR EJEMPLO, S.L.", 40], ["CLIENTE DE PRUEBA", 330]),
    row(["Nº de pedido: PED-1001", 40]),
    head,
    row(["AB123", 32], ["84100000000 16", 98], ["BOMBILLA LED 9W E14…", 176], ["12", 335], ["0.87", 379], ["12+7+4", 417], ["0.71", 484], ["8.55", 544]),
    row(["CD456", 32], ["84100000000 23", 98], ["CABLE 5 MTS", 176], ["10", 335], ["4.03", 379], ["12+7+4", 417], ["3.30", 484], ["33.02", 539]),
    row(["EF789", 32], ["84100000000 30", 98], ["VELA 1", 176], ["6", 340], ["1.10", 379], ["12+7+4", 417], ["0.90", 484], ["5.40", 544]),
    row(["PEP5", 32], ["PEP5", 98], ["DESCUENTO 2.6%", 176], ["-1", 337], ["21.38", 374], ["22.30", 479], ["-22.30", 537]),
    row(["Total Neto", 42], ["Base imponible", 285], ["Total", 515]),
    row(["840.26", 65], ["840.26", 310], ["1,060.40", 506]),
  ];

  it("une el código partido, conserva números de la descripción y no cuela el descuento global", () => {
    const doc = parseDocument(rows);
    expect(doc.lines).toHaveLength(3);
    expect(doc.lines[0]).toMatchObject({ ref: "AB123", ean: "8410000000016", qty: 12, price: 0.87, discount: 21.43, total: 8.55 });
    expect(doc.lines[2]).toMatchObject({ ean: "8410000000030", description: "VELA 1", qty: 6, price: 1.1 });
    expect(doc.lines.every((l) => l.warnings.length === 0)).toBe(true);
    expect(doc.adjustments).toBe(-22.3);
    expect(doc.supplier).toBe("PROVEEDOR EJEMPLO, S.L.");
    expect(doc.number).toBe("PED-1001");
  });
});

describe("Excel con la cabecera lejos del principio", () => {
  const cell = (text: string, i: number) => ({ text, x0: i, x1: i + 1 });
  const r = (...vals: string[]): Row => vals.map(cell).filter((c) => c.text !== "");
  const rows: Row[] = [
    r("", "Pedido"),
    ...Array.from({ length: 14 }, (_, i) => r("", `Línea de dirección ${i + 1}`)),
    r("", "Fecha emision", "Nº de documento", "Comercial"),
    r("", "10/11/2026", "PED-2002", "756"),
    r("", "Imagen", "Ref", "Cod.Barra", "Descripcion", "Unidades", "Precio", "Dtos", "Precio+DTO", "U/B", "Caja"),
    r("", "", "AB123", "8410000000016", "BOMBILLA LED", "12", "0.87", "12+7+4", "0.712902", "144", "0.08"),
    r("", "", "CD456", "8410000000023", "CABLE 5 MTS", "10", "4.03", "12+7+4", "3.302295", "40", "0.25"),
    r("", "", "PEP5", "PEP5", "DESCUENTO 2.6%", "-1", "21.38", "", "22.298809", "1", "-1"),
    r("", "Total Neto", "Base imponible", "Total"),
    r("", "840.26", "840.26", "1060.4"),
  ];

  it("encuentra la cabecera, no mezcla columnas sobrantes y calcula el importe", () => {
    const doc = parseDocument(rows);
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0]).toMatchObject({ ref: "AB123", ean: "8410000000016", qty: 12, price: 0.87, discount: 21.43, total: 8.55 });
    expect(doc.lines[1]).toMatchObject({ qty: 10, price: 4.03, total: 33.02 });
    expect(doc.number).toBe("PED-2002");
    expect(doc.date).toBe("2026-11-10");
    expect(doc.adjustments).toBe(-22.3);
  });
});

describe("Descripción en dos líneas y pie con totales", () => {
  const rows: Row[] = [
    row(["Artículo", 40], ["Descripción", 200], ["%IVA", 330], ["Cantidad", 380], ["Precio", 430], ["%Dto.", 470], ["Importe", 520]),
    row(["8410000000016", 36], ["FILM TRANSPARENTE 50mm", 200], ["21,00", 335], ["6,00", 385], ["3,900", 435], ["17,35", 475], ["19,34", 525]),
    row(["APROX.", 87]),
    row(["8410000000023", 36], ["PORTALAPICES", 200], ["21,00", 335], ["11,00", 385], ["1,040", 435], ["17,35", 475], ["9,46", 525]),
    row(["Total Bruto", 40], ["Total Base", 200], ["Total Factura €", 480]),
    row(["28,80", 40], ["28,80", 200], ["34,85", 480]),
  ];
  it("une la continuación y recoge los importes del pie", () => {
    const doc = parseDocument(rows);
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0]).toMatchObject({ ean: "8410000000016", description: "FILM TRANSPARENTE 50mm APROX.", qty: 6, price: 3.9, discount: 17.35, total: 19.34 });
    expect(doc.footerTotals).toContain(34.85);
    expect(doc.footerTotals).toContain(28.8);
  });
});

describe("albarán Excel con bloque de cliente y línea sin código", () => {
  const c = (text: string, i: number) => ({ text, x0: i, x1: i + 1 });
  const r = (...v: string[]) => v.map((t, i) => c(t, i)).filter((x) => x.text !== "");
  const rows: Row[] = [
    r("", "", "", "", "", "", "", "", "Albaran"),
    r("", "", "", "", "", "", "", "", "Cliente ID: 1234567890"),
    r("", "", "", "", "", "", "", "", "JUAN PEREZ"),
    r("№ Albaran: 261100000001  Fecha：17-11-2026"),
    r("CODIGO", "DESCRIPCION", "", "Unds.", "Precio", "", "D.%", "", "SubTotal"),
    r("0", "0", "", "1", "42", "", "", "", "42"),
    r("8410000000016", "BANDEJA", "", "12", "1.8", "", "5", "", "20.52"),
    r("8410000000023", "EMBUDO", "", "10", "1.05", "", "", "", "10.5"),
    r("8410000000030", "CUBO", "", "6", "2.5", "", "", "", "15"),
    r("", "Sub Total: 88.02", "", "", "", "", "", "Total: 88.02 €", ""),
  ];
  it("no toma al cliente como proveedor y conserva la línea sin código", () => {
    const doc = parseDocument(rows);
    expect(doc.supplier).toBe("");
    expect(doc.number).toBe("261100000001");
    expect(doc.lines).toHaveLength(4);
    expect(doc.lines[0]).toMatchObject({ ean: "", qty: 1, price: 42, total: 42 });
    expect(doc.lines[0].warnings).toContain(DOUBTFUL);
    expect(doc.adjustments).toBe(0);
    expect(doc.dropped).toBe(0);
    expect(doc.footerTotals).toContain(88.02);
  });
});

describe("stripCjk", () => {
  it("quita los caracteres chinos de la descripción", () => {
    expect(stripCjk("BANDEJA MAGNUM BLANCO 塑料托盘")).toBe("BANDEJA MAGNUM BLANCO");
    expect(stripCjk("CAJA 3 3号塑料盒")).toBe("CAJA 3 3");
    expect(stripCjk("PLATO 25CM")).toBe("PLATO 25CM");
  });
});

describe("Pie con importes de un solo decimal (Excel)", () => {
  it("recoge 162.7 como importe del pie", () => {
    const rows: Row[] = [
      row(["Cod.Barra", 0], ["Descripcion", 1], ["Unidades", 2], ["Precio", 3], ["Importe", 4]),
      row(["8410000000016", 0], ["BOMBILLA", 1], ["12", 2], ["0.87", 3], ["10.44", 4]),
      row(["Base imponible", 0], ["Total", 2]),
      row(["10.44", 0], ["12.6", 2]),
    ];
    expect(parseDocument(rows).footerTotals).toEqual(expect.arrayContaining([10.44, 12.6]));
  });
});

describe("proveedor", () => {
  it("quita la etiqueta «Proveedor:» del nombre", () => {
    expect(findSupplier([[{ text: "Proveedor: Distribuciones Ejemplo S.L.", x0: 0, x1: 1 }]])).toBe("Distribuciones Ejemplo S.L.");
  });

  it("la cabecera de la tabla no es un proveedor", () => {
    const row = (...texts: string[]) => texts.map((text, i) => ({ text, x0: i * 10, x1: i * 10 + 8 }));
    expect(findSupplier([row("Código de barras", "Descripción", "Cantidad", "Precio"), row("8426013102999", "BIKINI", "1", "1,00")])).toBe("");
  });
});

describe("PDF con varios albaranes seguidos (ONE PLUS: Referencia / Código+descripción / Pre.Uni.)", () => {
  const head = (n: string) => [
    row(["ONE PLUS 2015 S.L", 212]),
    row(["*** ALBARAN ***", 39]),
    row(["Forma de Pago: Pago 30 dias", 30], ["Fecha", 320], ["Número", 396]),
    row(["Banco: SABADELL ES51 0081 0386 1600 0159 5061", 30], ["04/12/2026", 308], [n, 378]),
    row(["Referencia", 30], ["Código", 83], ["Descripción artículo", 150], ["Cantidad", 328], ["Precio", 392], ["Dto.", 443], ["Pre.Uni.", 481], ["TOTAL", 537]),
  ];
  const foot = (total: string, lines: number) => [
    row(["Total", 119], ["Dto. P.P.", 204], ["Importe P.P.", 287], ["TOTAL", 471]),
    row([`${total} €`, 109], ["0,0%", 210], ["0,00 €", 298], [`${total} €`, 461]),
    row(["Cantidad total: 60,0", 40], [`Número de líneas: ${lines}`, 140]),
    row(["Vendedor: 朱相荻内岛", 40], ["Dirección de entrega: CALLE CECILIO METELO 6 BAJO 07460 / POLLENSA 07460", 149]),
    row(["Pedido: YGO2611146222-2026.11.30", 40]),
    row(["Page: 1 / 1", 275]),
  ];
  const rows: Row[] = [
    ...head("INV/2026/22277"),
    row(["0053291", 30], ["8435606757263 TA0329 BL Cargador de Red Rapida Fay", 83], ["12,000", 336], ["4,20 €", 393], ["10,000", 431], ["3,78 €", 488], ["45,36 €", 536]),
    row([", 1 puerto PD, Sin Cable 25W/3.4A(Ma…", 153]),
    row(["0054061", 30], ["8435606765107 TA0406 BL Luxury Cargador de Red", 83], ["12,000", 336], ["3,00 €", 393], ["10,000", 431], ["2,70 €", 488], ["32,40 €", 536]),
    row(["Ayme, 1 puerto USB-A, Sin Cable,…Blanco", 153]),
    ...foot("77,76", 2),
    ...head("INV/2026/21987"),
    row(["0055271", 30], ["8447258049375 TA0527 BL Cargador Inalambrico para", 83], ["6,000", 341], ["4,60 €", 393], ["0,000", 437], ["4,60 €", 488], ["27,60 €", 536]),
    row(["Movil 15W, Blanco", 153]),
    row(["Page: 1 / 2", 275]),
    row(["0055621", 30], ["8447258123273 TA0562 BL 25W Cargador GaN", 83], ["12,000", 336], ["6,15 €", 393], ["0,000", 437], ["6,15 €", 488], ["73,81 €", 536]),
    ...foot("101,41", 2),
  ];

  it("lee solo las líneas de producto y no el pie ni la dirección", () => {
    const doc = parseDocument(rows);
    expect(doc.lines.map((l) => l.ean)).toEqual(["8435606757263", "8435606765107", "8447258049375", "8447258123273"]);
    expect(doc.lines[0]).toMatchObject({ ref: "0053291", qty: 12, price: 4.2, discount: 10, total: 45.36 });
    expect(doc.lines[3]).toMatchObject({ qty: 12, price: 6.15, total: 73.81 });
    expect(doc.lines.every((l) => l.warnings.length === 0)).toBe(true);
  });
  it("une las líneas de continuación (aunque lleven números) y corta tras «…»", () => {
    const doc = parseDocument(rows);
    expect(doc.lines[0].description).toBe("TA0329 BL Cargador de Red Rapida Fay , 1 puerto PD, Sin Cable 25W/3.4A(Ma…");
    expect(doc.lines[1].description).toBe("TA0406 BL Luxury Cargador de Red Ayme, 1 puerto USB-A, Sin Cable,…");
  });
  it("número = pedido común y total esperado = suma de los albaranes", () => {
    const doc = parseDocument(rows);
    expect(doc.number).toBe("YGO2611146222");
    expect(doc.date).toBe("2026-12-04");
    expect(doc.footerTotals).toContain(179.17);
  });
});

describe("Excel con CNT / IMP(€) / CIVA / «Local Descripción»", () => {
  const xrow = (...cells: [string, number][]): Row => cells.map(([text, x]) => ({ text, x0: x, x1: x + 1 }));
  const rows: Row[] = [
    xrow(["PRESUPUESTO", 0]),
    xrow(["TIGO / YANLING ZHOU", 0]),
    xrow(["Código del Cliente : 195252Fecha : 30/11/2026Documento : 20261130-0066", 0]),
    xrow(["Ref", 0], ["Código Barras", 1], ["P.Código Barras", 2], ["Descripción", 3], ["Local Descripción", 4], ["CNT", 5], ["Precio", 6], ["DTO", 7], ["CIVA", 8], ["IMP(€)", 9]),
    xrow(["620231", 0], ["6923550202318", 1], ["16923550202315", 2], ["黑干壁钉3.5x20MM 60G", 3], ["TORNILLOS", 4], ["12", 5], ["0.41", 6], ["15", 7], ["0.331", 8], ["3.97", 9]),
    xrow(["620497", 0], ["6923550204978", 1], ["16923550204975", 2], ["6功能喷枪", 3], ["PULVERIZADOR DE JARDIN", 4], ["6", 5], ["2.69", 6], ["15", 7], ["2.172", 8], ["13.03", 9]),
    xrow(["Total", 0], ["Sub Total 20.0", 1]),
    xrow(["DTO.P.P", 0], ["Total (€)", 2]),
    xrow(["0.05", 0], ["17", 2]),
  ];
  it("usa la descripción en español, la cantidad y el importe de sus columnas", () => {
    const doc = parseDocument(rows);
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0]).toMatchObject({ ref: "620231", ean: "6923550202318", description: "TORNILLOS 3.5x20MM 60G", qty: 12, price: 0.41, discount: 15, total: 3.97 });
    expect(doc.lines[1]).toMatchObject({ ean: "6923550204978", description: "PULVERIZADOR DE JARDIN", qty: 6, total: 13.03 });
    expect(doc.lines.every((l) => l.warnings.length === 0)).toBe(true);
  });
  it("lee la fecha pegada al texto y no inventa proveedor con el nombre del cliente", () => {
    const doc = parseDocument(rows);
    expect(doc.date).toBe("2026-11-30");
    expect(doc.number).toBe("20261130-0066");
    expect(doc.supplier).toBe("");
  });
});

describe("isBankRow", () => {
  it("no confunde un artículo «BANCO» (referencia + EAN) con una fila del banco", () => {
    expect(isBankRow("3238121 1867415881216 BANCO TORNEADO 25X35X70. 2,00 14,984 29,97 14,984")).toBe(false);
  });
  it("sigue detectando IBAN y cuentas con grupos de 4 dígitos", () => {
    expect(isBankRow("Banco Santander IBAN ES91 2100 0418 4502 0005 1332")).toBe(true);
    expect(isBankRow("Cuenta: 2100 0418 45 0200051332")).toBe(true);
  });
});
