/**
 * Anti-rebote del escáner: el mismo código no se repite hasta que lleva `windowMs` sin verse. Si el producto
 * sigue delante de la cámara no vuelve a saltar (antes se reabría la ventana del que se acababa de aceptar).
 */
export function createDedupe(windowMs = 2500) {
  let lastCode = "";
  let lastSeen = 0;
  return {
    /** true si el código debe emitirse ahora. */
    accept(code: string, now: number): boolean {
      const repeated = code === lastCode && now - lastSeen < windowMs;
      lastCode = code;
      lastSeen = now;
      return !repeated;
    },
    /** La cámara lo está viendo mientras hay una ventana abierta: cuenta como visto, pero no se emite. */
    seen(code: string, now: number): void {
      if (code === lastCode) lastSeen = now;
    },
  };
}
