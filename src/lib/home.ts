/**
 * Inicio: «¿qué tengo que hacer ahora?». Qué albaranes faltan por comprobar y en cuáles no llegó todo.
 *
 * Un albarán está terminado cuando todas sus líneas están comprobadas (checkedAt), igual que en la
 * lista de albaranes. El aviso «No llegó todo» desaparece al pulsar «Quitar aviso» (shortagesSeenAt,
 * compartido entre móviles) o solo, a los SHORTAGE_DAYS días. Si después se cuenta otra falta, vuelve.
 */
import { useLiveQuery } from "dexie-react-hooks";
import { db, type DeliveryDoc, type DocLine } from "./db";
import { isReturn } from "./returns";

export const SHORTAGE_DAYS = 30;

type CountedLine = Pick<DocLine, "docId" | "description" | "qty" | "received" | "checkedAt"> & { price?: number | null };

interface MissingLine {
  description: string;
  missing: number;
  checkedAt: number;
}

interface Tally {
  total: number;
  done: number;
  missing: MissingLine[];
}

export type Tallies = Map<string, Tally>;

export interface PendingDoc {
  doc: DeliveryDoc;
  /** Productos del albarán y cuántos faltan por contar */
  total: number;
  left: number;
}

export interface ShortageDoc {
  doc: DeliveryDoc;
  missing: MissingLine[];
}

export interface HomeSummary {
  docCount: number;
  pending: PendingDoc[];
  shortages: ShortageDoc[];
}

/** Suma una línea a la cuenta de su albarán (así no hay que cargar todas las líneas en memoria). */
export function tallyLine(tallies: Tallies, l: CountedLine): void {
  const entry = tallies.get(l.docId) ?? { total: 0, done: 0, missing: [] };
  tallies.set(l.docId, entry);
  entry.total++;
  if (l.checkedAt || isReturn(l)) entry.done++;
  if (!l.checkedAt || isReturn(l)) return;
  if (l.qty != null && l.received < l.qty) {
    // Redondeo: 0,3 − 0,1 no debe salir como 0,19999…
    entry.missing.push({ description: l.description, missing: Math.round((l.qty - l.received) * 1000) / 1000, checkedAt: l.checkedAt });
  }
}

/** `docs` ya viene de más nuevo a más viejo y ese orden se mantiene. */
export function summarize(docs: DeliveryDoc[], tallies: Tallies, now: number): HomeSummary {
  const pending: PendingDoc[] = [];
  const shortages: ShortageDoc[] = [];
  const oldest = now - SHORTAGE_DAYS * 24 * 60 * 60 * 1000;
  for (const doc of docs) {
    const entry = tallies.get(doc.id);
    if (!entry || entry.done < entry.total) {
      const total = entry?.total ?? 0;
      pending.push({ doc, total, left: total - (entry?.done ?? 0) });
      continue;
    }
    const since = Math.max(oldest, doc.shortagesSeenAt ?? 0);
    const missing = entry.missing.filter((m) => m.checkedAt > since);
    if (missing.length) shortages.push({ doc, missing });
  }
  return { docCount: docs.length, pending, shortages };
}

/** ¿Este albarán tiene ahora mismo el aviso «No llegó todo» en Inicio? */
export function hasShortageNotice(doc: DeliveryDoc, lines: CountedLine[]): boolean {
  const tallies: Tallies = new Map();
  for (const l of lines) tallyLine(tallies, l);
  return summarize([doc], tallies, Date.now()).shortages.length > 0;
}

export function useHomeSummary(): HomeSummary | undefined {
  return useLiveQuery(async () => {
    const docs = await db.docs.orderBy("createdAt").reverse().toArray();
    const tallies: Tallies = new Map();
    await db.lines.each((l) => tallyLine(tallies, l));
    return summarize(docs, tallies, Date.now());
  }, []);
}
