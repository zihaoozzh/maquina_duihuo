import type { SyncState } from "./sync";

/** Sin internet, cada navegador da un mensaje distinto */
const OFFLINE = /sin conexi[oó]n|failed to fetch|load failed|networkerror|network request failed/i;

/** Texto del estado en Ajustes. «Todo guardado» solo si de verdad no queda nada por subir. */
export function syncStatusKey(sync: Pick<SyncState, "status" | "error">, pending: number): string {
  if (sync.status === "syncing") return "Sincronizando…";
  if (sync.status === "error") return OFFLINE.test(sync.error) ? "Sin conexión" : "No se ha podido guardar en la nube";
  return pending > 0 || sync.status === "off" ? "Falta subir cambios a la nube" : "Todo guardado";
}
