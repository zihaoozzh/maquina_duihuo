import { describe, expect, it } from "vitest";
import { mergedShortagesSeenAt, type DeliveryDoc } from "./db";
import { SHORTAGE_DAYS, summarize, tallyLine, type Tallies } from "./home";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const doc = (id: string, extra: Partial<DeliveryDoc> = {}): DeliveryDoc => ({
  id, supplier: id, number: "", date: "", fileName: "", source: "excel", createdAt: 0, lineCount: 0, total: 0, ...extra,
});
const line = (docId: string, qty: number | null, received: number | null, checkedAt = NOW - DAY) => ({
  docId, description: "Pegamento", qty, received: received ?? 0, checkedAt: received == null ? null : checkedAt,
});
function home(docs: DeliveryDoc[], lines: ReturnType<typeof line>[]) {
  const tallies: Tallies = new Map();
  lines.forEach((l) => tallyLine(tallies, l));
  return summarize(docs, tallies, NOW);
}

describe("Inicio: por comprobar", () => {
  it("cuenta los productos que faltan por contar, en el orden recibido", () => {
    const r = home([doc("a"), doc("b"), doc("c")], [line("a", 5, null), line("a", 5, 5), line("a", 1, null), line("b", 1, 1), line("c", 2, null)]);
    expect(r.pending.map((p) => [p.doc.id, p.total, p.left])).toEqual([["a", 3, 2], ["c", 1, 1]]);
  });
  it("un albarán sin líneas sigue pendiente", () => {
    expect(home([doc("a")], []).pending).toMatchObject([{ total: 0, left: 0 }]);
  });
  it("sin albaranes no hay nada", () => {
    expect(home([], [])).toEqual({ docCount: 0, pending: [], shortages: [] });
  });
});

describe("Inicio: no llegó todo", () => {
  it("avisa solo cuando el albarán está terminado", () => {
    expect(home([doc("a")], [line("a", 10, 4), line("a", 1, null)]).shortages).toEqual([]);
    const r = home([doc("a")], [line("a", 10, 4), line("a", 1, 1)]);
    expect(r.pending).toEqual([]);
    expect(r.shortages).toMatchObject([{ missing: [{ description: "Pegamento", missing: 6 }] }]);
  });
  it("no avisa si llegó todo, sobra o no se sabe la cantidad", () => {
    expect(home([doc("a")], [line("a", 5, 5), line("a", 5, 7), line("a", null, 0)]).shortages).toEqual([]);
  });
  it("cuenta como falta lo que no llegó nada y redondea los decimales", () => {
    expect(home([doc("a")], [line("a", 3, 0), line("a", 0.3, 0.1)]).shortages[0].missing.map((m) => m.missing)).toEqual([3, 0.2]);
  });
  it("se quita al descartarlo y vuelve si después se cuenta otra falta", () => {
    const seen = doc("a", { shortagesSeenAt: NOW - DAY });
    expect(home([seen], [line("a", 5, 1, NOW - 2 * DAY)]).shortages).toEqual([]);
    expect(home([seen], [line("a", 5, 1, NOW - 2 * DAY), line("a", 8, 6, NOW)]).shortages).toMatchObject([{ missing: [{ missing: 2 }] }]);
  });
  it("desaparece solo pasados los días", () => {
    expect(home([doc("a")], [line("a", 5, 1, NOW - (SHORTAGE_DAYS - 1) * DAY)]).shortages).toHaveLength(1);
    expect(home([doc("a")], [line("a", 5, 1, NOW - (SHORTAGE_DAYS + 1) * DAY)]).shortages).toEqual([]);
  });
  it("al juntar albaranes, sigue quitado solo si lo estaba en todos", () => {
    expect(mergedShortagesSeenAt([{ shortagesSeenAt: 5 }, { shortagesSeenAt: 9 }])).toBe(5);
    expect(mergedShortagesSeenAt([{ shortagesSeenAt: 5 }, {}])).toBeNull();
  });
});
