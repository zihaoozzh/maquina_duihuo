/**
 * Memoria de lo ya leído de un archivo: al elegir o cambiar el proveedor en la revisión se vuelve a
 * preparar el albarán, pero el documento (texto del PDF, respuesta de la IA) no cambia. Así no se lee dos veces.
 */
export const fileKey = (files: { name: string; size: number; lastModified?: number }[], kind = ""): string =>
  `${kind}|${files.map((f) => `${f.name}:${f.size}:${f.lastModified ?? 0}`).join("|")}`;

export class ReadCache<T> {
  private key = "";
  private value: T | undefined;
  private has = false;

  get(key: string): { value: T } | undefined {
    return this.has && this.key === key ? { value: this.value as T } : undefined;
  }

  set(key: string, value: T) {
    this.key = key;
    this.value = value;
    this.has = true;
  }

  /** Devuelve lo guardado para esta clave o lo calcula una sola vez. No guarda `null` (fallo: se puede reintentar). */
  async getOrLoad(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.get(key);
    if (hit) return hit.value;
    const value = await load();
    if (value != null) this.set(key, value);
    return value;
  }
}
