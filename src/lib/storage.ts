/** localStorage sin sorpresas: si el navegador no deja guardar (modo privado, sin sitio…), la app sigue sin ello. */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sin almacenamiento: vale para esta vez */
  }
}

export function readLocalJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(readLocal(key) ?? "") as T;
  } catch {
    return fallback;
  }
}
