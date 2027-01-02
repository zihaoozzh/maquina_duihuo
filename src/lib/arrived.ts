/**
 * 对货 de una vez: marcar varios productos como llegados con la cantidad que pone el albarán.
 *
 * Solo los que nadie ha contado todavía. Dos personas pueden pulsar «han llegado todos» casi a la vez, y con la lista de
 * sumas eso daría el doble. Por eso la fila lleva el mismo identificador en todos los móviles (como «base:<línea>»): la
 * segunda que llega al servidor es la misma fila y no suma. Si la línea se desmarca, el identificador cambia.
 */
import { db, notifyLocalChange, recomputeFromCounts, touched, uuid, type DocLine } from "./db";
import { FULL_PREFIX, summarize, type CountEvent } from "./counts";
import { isReturn } from "./returns";

/** ¿Se puede marcar sin contarlo? Hace falta que esté pendiente y que el albarán diga cuántas son. */
export const canMarkArrived = (l: Pick<DocLine, "qty" | "price" | "checkedAt">): boolean => !l.checkedAt && !isReturn(l) && (l.qty ?? 0) > 0;

export interface ArrivedMark {
  lineId: string;
  countId: string;
}

const byLine = async (lineIds: string[]) => {
  const map = new Map<string, CountEvent[]>();
  for (const e of await db.counts.where("lineId").anyOf(lineIds).toArray()) map.set(e.lineId, [...(map.get(e.lineId) ?? []), e]);
  return map;
};
const lastReset = (events: CountEvent[]) => events.filter((e) => e.kind === "quitar").sort((a, b) => b.at - a.at || (b.id > a.id ? 1 : -1))[0];
/** Siempre posterior a lo que ya hay en la lista, por si el reloj del móvil va atrasado */
const after = (events: CountEvent[]) => events.reduce((m, e) => Math.max(m, e.at + 1), Date.now());

/**
 * Marca las líneas con la cantidad del albarán. Las que otro móvil haya contado mientras tanto se quedan como están.
 * `salePrices`: precio de venta que se guarda con la línea (si no está, no se toca). Devuelve lo marcado, para poder deshacerlo.
 */
export async function markArrived(lineIds: string[], by = "", salePrices: ReadonlyMap<string, number> = new Map()): Promise<ArrivedMark[]> {
  const marks: ArrivedMark[] = [];
  // Todo o nada: si falla a medias, no queda ninguno marcado
  await db.transaction("rw", db.lines, db.counts, async () => {
    const lines = await db.lines.bulkGet(lineIds);
    const lists = await byLine(lineIds);
    const added: CountEvent[] = [];
    for (const line of lines) {
      if (!line || !canMarkArrived(line)) continue;
      const events = lists.get(line.id) ?? [];
      if (summarize(events).checkedAt) continue;
      const id = `${FULL_PREFIX}${line.id}:${lastReset(events)?.id ?? "0"}`;
      added.push({ id, lineId: line.id, kind: "sumar", qty: line.qty!, at: after(events), by: by.trim() || null, dirty: 1 });
      marks.push({ lineId: line.id, countId: id });
      const salePrice = salePrices.get(line.id);
      if (salePrice != null) await db.lines.update(line.id, { salePrice, ...touched() });
    }
    await db.counts.bulkPut(added);
    await recomputeFromCounts(marks.map((m) => m.lineId));
  });
  if (marks.length) notifyLocalChange();
  return marks;
}

/**
 * Deshace lo anterior. Un producto que alguien ha vuelto a contar después no se toca: se perdería lo que ha contado.
 * Devuelve cuántos se han quedado así.
 */
export async function undoArrived(marks: ArrivedMark[], by = ""): Promise<number> {
  let kept = 0;
  await db.transaction("rw", db.lines, db.counts, async () => {
    const lists = await byLine(marks.map((m) => m.lineId));
    const added: CountEvent[] = [];
    for (const { lineId, countId } of marks) {
      const events = lists.get(lineId) ?? [];
      const resetAt = lastReset(events)?.at ?? -Infinity;
      const live = events.filter((e) => e.kind === "sumar" && e.at > resetAt);
      if (live.some((e) => e.id !== countId)) kept++;
      else if (live.length) added.push({ id: uuid(), lineId, kind: "quitar", qty: 0, at: after(events), by: by.trim() || null, dirty: 1 });
    }
    await db.counts.bulkAdd(added);
    await recomputeFromCounts(added.map((e) => e.lineId));
  });
  notifyLocalChange();
  return kept;
}
