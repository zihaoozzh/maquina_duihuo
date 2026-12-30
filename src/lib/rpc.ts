/** Funciones de la base de datos compartida. */
import { getClient, isReady } from "./cloud";

/** Conexión con la sesión iniciada; lanza si no la hay. */
export function readyClient() {
  const sb = getClient();
  if (!sb || !isReady()) throw new Error("Necesita la base de datos compartida (sesión iniciada).");
  return sb;
}

/** Llama a una función de la base de datos; lanza si no hay sesión o si la función falla. */
export async function rpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await readyClient().rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
