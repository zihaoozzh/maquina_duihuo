import { describe, expect, it } from "vitest";
import { totalAfterEdit } from "./lineTotal";

const line = { qty: "10", price: "2", discount: "", total: "20" };

describe("totalAfterEdit", () => {
  it("cambiar la cantidad o el precio cambia el importe", () => {
    expect(totalAfterEdit(line, { qty: "12" })).toBe("24");
    expect(totalAfterEdit(line, { price: "2,55" })).toBe("25,5");
    expect(totalAfterEdit({ ...line, discount: "50", total: "10" }, { qty: "4" })).toBe("4");
  });
  it("descuentos encadenados", () => {
    expect(totalAfterEdit(line, { discount: "10+10" })).toBe("16,2");
  });
  it("letra a letra: borrar la cantidad y escribir otra", () => {
    let l = { ...line };
    for (const qty of ["1", "", "3", "35"]) l = { ...l, qty, total: totalAfterEdit(l, { qty }) };
    expect(l.total).toBe("70");
  });
  it("si el importe del papel no cuadraba, no se toca", () => {
    expect(totalAfterEdit({ ...line, total: "24" }, { qty: "12" })).toBe("24");
    expect(totalAfterEdit({ qty: "", price: "2", discount: "", total: "24" }, { qty: "12" })).toBe("24");
  });
  it("acepta el redondeo del papel", () => {
    expect(totalAfterEdit({ qty: "100", price: "0,33", discount: "", total: "33,33" }, { qty: "200" })).toBe("66");
  });
  it("escribir el importe o cambiar otro dato no recalcula nada", () => {
    expect(totalAfterEdit(line, { total: "19" })).toBe("19");
    expect(totalAfterEdit(line, {})).toBe("20");
  });
});
