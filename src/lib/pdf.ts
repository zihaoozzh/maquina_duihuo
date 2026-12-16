/** Extrae el texto de un PDF con sus posiciones y lo agrupa en filas/celdas. */
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Row } from "./parse";
import { dropWatermarks, itemsToRows, type Item } from "./rows";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfText {
  rows: Row[];
  pages: number;
  /** true si casi no hay texto (PDF escaneado → hace falta leerlo como foto) */
  scanned: boolean;
}

export async function readPdf(data: ArrayBuffer): Promise<PdfText> {
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    cMapUrl: `${import.meta.env.BASE_URL}pdfjs/cmaps/`,
    cMapPacked: true,
  });
  const doc = await task.promise;
  const pages = doc.numPages;
  const rows: Row[] = [];
  let chars = 0;
  try {
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const text = raw.str;
        if (!text.trim()) continue;
        const [a, b, , , e, f] = raw.transform as number[];
        const h = raw.height || Math.hypot(a, b) || 10;
        items.push({ text, x0: e, x1: e + (raw.width || text.length * h * 0.5), y: f, h });
        chars += text.trim().length;
      }
      rows.push(...itemsToRows(dropWatermarks(items)));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return { rows, pages, scanned: chars < 30 * Math.max(1, pages) };
}


/** Dibuja las páginas de un PDF escaneado como imágenes, para leerlas con OCR (máximo `maxPages`). */
export async function renderPdfPages(data: ArrayBuffer, maxPages = 5): Promise<HTMLCanvasElement[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  const out: HTMLCanvasElement[] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      // Unos 2.000 px de ancho: suficiente para que el OCR lea letra pequeña
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, 2000 / base.width) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      out.push(canvas);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}
