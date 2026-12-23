/**
 * Pistola de códigos (escáner físico conectado al ordenador): «teclea» el código y pulsa Intro, como si fuera un
 * teclado. Escribe donde esté el cursor, así que puede acabar en la casilla de la cantidad o en la del precio.
 */

import { parseNumber } from "./num";

/** ¿Lo escrito en una casilla de cantidad o de precio es un código escaneado? El más corto (EAN-8) tiene 8 cifras. */
export function looksLikeScannedCode(raw: string): boolean {
  return /^[\d.,\s]+$/.test(raw) && raw.replace(/\D/g, "").length >= 8;
}

/** La mayor cantidad que se puede escribir. Si el propio albarán trae más de ese producto, ahí no se aplica. */
export const MAX_QTY = 999;

/** ¿Lo escrito como cantidad es en realidad un código, o un número demasiado grande para ser una cantidad? */
export function isNotQty(raw: string, inDoc: number | null): boolean {
  const n = parseNumber(raw);
  return looksLikeScannedCode(raw) || (n != null && n > MAX_QTY && (inDoc ?? 0) <= MAX_QTY);
}

/**
 * Junta las teclas que llegan con el cursor fuera de cualquier casilla y, al pulsar Intro, devuelve el código.
 * La pistola escribe muy seguido: si pasa un rato entre teclas, se empieza de nuevo.
 */
export function createKeyBuffer(maxGapMs = 1000, minLength = 4) {
  let buf = "";
  let last = 0;
  return {
    feed(key: string, now: number): string | null {
      if (now - last > maxGapMs) buf = "";
      last = now;
      if (key === "Enter") {
        const code = buf;
        buf = "";
        return code.length >= minLength ? code : null;
      }
      // Mayúsculas y demás teclas especiales no cuentan (la pistola las manda en códigos con letras)
      if (key.length === 1) buf = /[0-9A-Za-z./_-]/.test(key) ? buf + key : "";
      return null;
    },
  };
}
