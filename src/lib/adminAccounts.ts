/** Administración de cuentas: límite de dispositivos y quitar dispositivos (solo admins). */
import { getClient, isReady } from "./cloud";

export interface AdminDevice {
  id: string;
  name: string;
  kind: "app" | "agente";
  created: string;
  seen: string;
}

export interface AdminAccount {
  userId: string;
  email: string;
  limit: number;
  devices: AdminDevice[];
}

function client() {
  const sb = getClient();
  if (!sb || !isReady()) throw new Error("Necesita la base de datos compartida (sesión iniciada).");
  return sb;
}

interface Row {
  user_id: string;
  email: string | null;
  limite: number;
  dispositivos: { id: string; nombre: string; tipo: "app" | "agente"; creado: string; visto: string }[] | null;
}

export function toAccounts(rows: Row[]): AdminAccount[] {
  return rows.map((r) => ({
    userId: r.user_id,
    email: r.email ?? "",
    limit: Number(r.limite) || 0,
    devices: (r.dispositivos ?? []).map((d) => ({ id: d.id, name: d.nombre, kind: d.tipo, created: d.creado, seen: d.visto })),
  }));
}

/** Dispositivos que cuentan para el límite (el agente Bohao no cuenta) */
export const usedSlots = (a: AdminAccount) => a.devices.filter((d) => d.kind === "app").length;

export async function listAccounts(): Promise<AdminAccount[]> {
  const { data, error } = await client().rpc("admin_cuentas");
  if (error) throw new Error(error.message);
  return toAccounts((data ?? []) as Row[]);
}

export async function setDeviceLimit(userId: string, limit: number): Promise<void> {
  const { error } = await client().rpc("admin_limite", { p_user: userId, p_max: Math.max(0, Math.min(100, Math.round(limit))) });
  if (error) throw new Error(error.message);
}

export async function removeDevice(id: string): Promise<void> {
  const { error } = await client().rpc("admin_quitar_dispositivo", { p_id: id });
  if (error) throw new Error(error.message);
}
