/** Cuántas líneas de cada albarán están comprobadas (para «Continuar» y la lista de albaranes). */
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "./db";
import { isReturn } from "./returns";

export type Progress = { done: number; total: number };

export function useDocProgress(): Map<string, Progress> | undefined {
  return useLiveQuery(async () => {
    const m = new Map<string, Progress>();
    await db.lines.each((l) => {
      const p = m.get(l.docId) ?? { done: 0, total: 0 };
      p.total++;
      if (l.checkedAt || isReturn(l)) p.done++;
      m.set(l.docId, p);
    });
    return m;
  }, []);
}

export const isFinished = (p?: Progress) => !!p && p.total > 0 && p.done === p.total;
