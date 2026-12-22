/** Comparación de proveedores con los datos guardados en el móvil (se recalcula sola al cambiar). */
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "./db";
import { compareSuppliers, type CompareDoc, type CompareLine, type Comparison } from "./compareSuppliers";

export interface CompareData {
  comparisons: Comparison[];
  lines: CompareLine[];
  docs: CompareDoc[];
}

export function useComparisons(): CompareData | undefined {
  return useLiveQuery(async () => {
    const [lines, docs] = await Promise.all([db.lines.toArray(), db.docs.toArray()]);
    return { comparisons: compareSuppliers(lines, docs), lines, docs };
  }, []);
}
