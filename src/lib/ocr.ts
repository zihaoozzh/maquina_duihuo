/**
 * Lectura de fotos y PDF escaneados con OCR (reconocimiento de texto en imágenes) usando
 * tesseract.js, que funciona dentro del navegador.
 *
 * - La primera vez descarga el idioma español (unos MB), así que hace falta conexión.
 * - El OCR se equivoca más que un PDF con texto: todas las líneas salen marcadas para revisar.
 */
import type { Row } from "./parse";
import { itemsToRows, type Item } from "./rows";

export const OCR_WARNING = "Leído de una foto: revisa esta línea";

export interface OcrWord {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * Convierte las palabras del OCR (y crece hacia abajo) al formato de los PDF (y crece hacia
 * arriba) y las agrupa en filas y celdas. Se ignoran las palabras casi ilegibles.
 */
export function wordsToRows(words: OcrWord[], minConfidence = 30): Row[] {
  const items: Item[] = words
    .filter((w) => w.text.trim() && w.confidence >= minConfidence)
    .map((w) => {
      const h = Math.max(1, w.bbox.y1 - w.bbox.y0);
      return { text: w.text.trim(), x0: w.bbox.x0, x1: w.bbox.x1, y: -(w.bbox.y0 + w.bbox.y1) / 2, h };
    });
  return itemsToRows(items);
}

type ImageLike = HTMLCanvasElement | Blob;

/** Lee una o varias imágenes (páginas) y devuelve sus filas, una página detrás de otra. */
export async function ocrImages(images: ImageLike[], onProgress?: (fraction: number) => void): Promise<Row[]> {
  const { createWorker } = await import("tesseract.js");
  let page = 0;
  const worker = await createWorker("spa", undefined, {
    logger: (m) => {
      if (m.status === "recognizing text") onProgress?.((page + m.progress) / images.length);
    },
  });
  try {
    const rows: Row[] = [];
    for (; page < images.length; page++) {
      const { data } = await worker.recognize(images[page], {}, { blocks: true });
      const words: OcrWord[] = [];
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) words.push(...l.words);
      rows.push(...wordsToRows(words));
    }
    return rows;
  } finally {
    await worker.terminate();
  }
}
