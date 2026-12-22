/**
 * Criterios de «hay sesión» y mensajes del inicio de sesión (separados de la red para poder probarlos).
 */

export interface StoredSession {
  access_token: string;
  refresh_token: string;
  user: { id: string; email?: string };
  [k: string]: unknown;
}

/**
 * Sesión guardada en el navegador (la que deja Supabase en localStorage). Sirve para abrir la app sin
 * internet: si el token no se puede renovar por falta de red, la sesión sigue ahí y se usan los datos
 * locales. Si el servidor rechaza la sesión, Supabase la borra y esto devuelve null.
 */
export function readStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const s = (parsed.currentSession ?? parsed) as Partial<StoredSession> | null;
    if (s && typeof s.access_token === "string" && typeof s.refresh_token === "string" && s.user && typeof s.user.id === "string") return s as StoredSession;
  } catch {
    /* sesión corrupta: se ignora */
  }
  return null;
}

export const WRONG_LOGIN = "Email o contraseña incorrectos";

/** Lo que falta por escribir antes de intentar entrar (null = todo escrito) */
export function loginFieldError(email: string, password: string): { field: "email" | "password"; message: string } | null {
  if (!email.trim()) return { field: "email", message: "Escribe tu email" };
  if (!email.includes("@")) return { field: "email", message: "Al email le falta la @" };
  if (!password) return { field: "password", message: "Escribe la contraseña" };
  return null;
}

/** Texto (en español sencillo) para un error al iniciar sesión */
export function loginErrorMessage(err: unknown, online: boolean): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  const name = err instanceof Error ? err.name : "";
  if (!online || /failed to fetch|networkerror|load failed|network request failed/i.test(message) || name === "AuthRetryableFetchError")
    return "Sin conexión: para entrar la primera vez hace falta internet";
  if (/invalid login credentials|invalid_credentials|email not confirmed/i.test(message)) return WRONG_LOGIN;
  if (/rate limit|too many/i.test(message)) return "Demasiados intentos. Espera un minuto y vuelve a probar";
  return "No se ha podido entrar. Inténtalo de nuevo";
}
