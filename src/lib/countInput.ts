/**
 * 对货: reglas de lo que se escribe en la casilla de cantidad.
 *
 * 1) Un número largo es un código de barras, nunca una cantidad. La pistola (escáner físico del
 *    ordenador) escribe el código como si fuera un teclado y pulsa Intro: si la ventana de cantidad
 *    está abierta, antes se guardaba «8436539078173 unidades».
 * 2) La cantidad se suma: se escribe lo que hay en cada caja (24, luego 24) y la app lleva el total.
 *    Un número negativo resta (−6).
 */
import { parseNumber } from "./num";

/** La mayor cantidad que se puede escribir de una vez. 1000 o más se trata como código de barras. */
export const MAX_TYPED_QTY = 999;

/**
 * ¿Lo escrito en la casilla de cantidad es un código de barras y no una cantidad?
 * Solo cuentan los textos de cifras sin coma, punto ni signo («0,5», «-6» o «12,5» son cantidades):
 * - 5 cifras o más (ningún albarán trae 10.000 unidades de una línea; los EAN tienen 8 o 13),
 * - más de 999 (MAX_TYPED_QTY),
 * - o que empieza por 0 y tiene más de una cifra («0» sí es cantidad; «08410…» es un código).
 */
export function looksLikeBarcode(raw: string): boolean {
  const s = raw.replace(/\s+/g, "");
  if (!/^\d+$/.test(s)) return false;
  if (s.length >= 5) return true;
  if (s.length > 1 && s.startsWith("0")) return true;
  return Number(s) > MAX_TYPED_QTY;
}

/** ¿Lo escrito en la casilla del precio de venta es un código escaneado? (8 cifras o más, como un EAN-8) */
export function looksLikeScannedCode(raw: string): boolean {
  return /^\d{8,}$/.test(raw.replace(/\s+/g, ""));
}

export type CountMode = "add" | "total";

export type CountResult =
  | { kind: "empty" }
  | { kind: "barcode"; code: string }
  | { kind: "invalid" }
  /** total no puede bajar de 0 */
  | { kind: "negative"; total: number }
  | { kind: "ok"; total: number; delta: number };

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Interpreta lo escrito. `already` = lo que ya se lleva contado de esa línea.
 * - mode "add": lo escrito se suma (negativo resta).
 * - mode "total": lo escrito es el total (corregir); no se admiten negativos.
 * `big` = el albarán trae más de 999 de este producto: ahí 1200 es una cantidad y solo es código lo que
 * tiene 8 cifras o más o empieza por 0.
 * Devuelve el total nuevo y cuánto cambia (delta), que es lo que de verdad ha contado esta persona.
 */
export function interpretCount(raw: string, already: number, mode: CountMode, big = false): CountResult {
  const text = raw.trim();
  if (!text) return { kind: "empty" };
  if (big ? looksLikeScannedCode(text) || /^0\d/.test(text) : looksLikeBarcode(text)) return { kind: "barcode", code: text.replace(/\s+/g, "") };
  const n = parseNumber(text);
  if (n == null) return { kind: "invalid" };
  if (!big && Math.abs(n) > MAX_TYPED_QTY) return { kind: "invalid" };
  if (mode === "total") {
    if (n < 0) return { kind: "invalid" };
    return { kind: "ok", total: round(n), delta: round(n - already) };
  }
  const total = round(already + n);
  if (total < 0) return { kind: "negative", total };
  return { kind: "ok", total, delta: round(n) };
}

/**
 * Qué se propone en la casilla al abrir un producto:
 * - primera vez: lo que dice el albarán (si todo ha llegado, basta con pulsar Aceptar);
 * - ya contado y aún faltan: lo que falta (la segunda caja de 24 → 24);
 * - ya completo o sin cantidad en el albarán: vacío, para escribir lo que se añade.
 */
export function suggestedAdd(qty: number | null, already: number, checked: boolean): string {
  if (!checked) return String(qty ?? 1).replace(".", ",");
  if (qty == null) return "";
  const missing = round(qty - already);
  return missing > 0 ? String(missing).replace(".", ",") : "";
}

/**
 * Pistola de códigos con el foco fuera de cualquier casilla (p. ej. justo después de aceptar):
 * junta las teclas que llegan y, al pulsar Intro, devuelve el código. Si pasa mucho rato entre
 * teclas, empieza de nuevo (así unas teclas sueltas no se mezclan con el siguiente código).
 */
export function createKeyBuffer(maxGapMs = 1000, minLength = 4) {
  let buf = "";
  let last = 0;
  return {
    /** Devuelve el código al pulsar Intro, o null. */
    feed(key: string, now: number): string | null {
      if (now - last > maxGapMs) buf = "";
      last = now;
      if (key === "Enter") {
        const code = buf;
        buf = "";
        return code.length >= minLength ? code : null;
      }
      // Las teclas especiales (Mayúsculas que manda la pistola en códigos con letras, etc.) se ignoran
      if (key.length === 1) buf = /[0-9A-Za-z-]/.test(key) ? buf + key : "";
      return null;
    },
  };
}
