/** Pitido corto al leer un código, como en la caja: agudo si está en el albarán, grave si no. */
let ctx: AudioContext | null = null;

/** Los móviles solo dejan sonar después de un toque: se prepara con el primero */
export function prepareSound() {
  const unlock = () => {
    try {
      ctx ??= new AudioContext();
      void ctx.resume();
    } catch {
      /* sin sonido */
    }
  };
  window.addEventListener("pointerdown", unlock, { once: true });
}

export function beep(ok: boolean) {
  if (!ctx || ctx.state !== "running") return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const end = ctx.currentTime + (ok ? 0.12 : 0.4);
  osc.frequency.value = ok ? 1500 : 280;
  gain.gain.setValueAtTime(0.2, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, end);
  osc.connect(gain).connect(ctx.destination);
  osc.start();
  osc.stop(end);
}
