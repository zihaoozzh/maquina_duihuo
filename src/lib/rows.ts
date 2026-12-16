/** Agrupa trozos de texto con su posición (de un PDF o de una foto leída con OCR) en filas y celdas. */
import type { Cell, Row } from "./parse";

export interface Item {
  text: string;
  x0: number;
  x1: number;
  y: number;
  h: number;
}

export function itemsToRows(items: Item[]): Row[] {
  // Agrupar por línea: misma altura (y) con tolerancia según el tamaño de letra
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const lines: Item[][] = [];
  for (const it of sorted) {
    const line = lines[lines.length - 1];
    const ref = line?.[0];
    if (line && Math.abs(ref.y - it.y) <= Math.max(2, Math.min(ref.h, it.h) * 0.45)) line.push(it);
    else lines.push([it]);
  }
  return lines.map((line) => {
    line.sort((a, b) => a.x0 - b.x0);
    const cells: Cell[] = [];
    for (const it of line) {
      const prev = cells[cells.length - 1];
      const gap = prev ? it.x0 - prev.x1 : Infinity;
      if (prev && gap < it.h * 0.8) {
        prev.text = gap > it.h * 0.15 ? `${prev.text} ${it.text}` : `${prev.text}${it.text}`;
        prev.x1 = Math.max(prev.x1, it.x1);
      } else {
        cells.push({ text: it.text, x0: it.x0, x1: it.x1 });
      }
    }
    return cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() })).filter((c) => c.text);
  });
}

/**
 * Marcas de agua («FACTURA» enorme detrás de la tabla): letras mucho más grandes que el resto de la página
 * que se mezclan con las filas de producto y las estropean.
 */
export function dropWatermarks(items: Item[]): Item[] {
  if (items.length < 10) return items;
  const hs = items.map((i) => i.h).sort((a, b) => a - b);
  const median = hs[Math.floor(hs.length / 2)];
  return items.filter((i) => !(i.h > 30 && i.h > median * 3));
}
