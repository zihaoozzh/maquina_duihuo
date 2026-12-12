/** Fotos elegidas en «Foto de albarán» que se pasan a la pantalla de importar (misma pestaña). */
let pending: File[] = [];
export function setPendingPhotos(files: File[]) {
  pending = files;
}
export function takePendingPhotos(): File[] {
  const out = pending;
  pending = [];
  return out;
}
