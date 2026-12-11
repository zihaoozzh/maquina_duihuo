/** Administración de cuentas: límite de dispositivos y quitar dispositivos (solo admins). */
import { getClient, isReady } from "./cloud";

export interface AdminDevice {
  id: string;
  name: string;
  kind: "app" | "agente";
  created: string;
  seen: string;
  /** Última IP pública vista por el servidor ('' si no se sabe). Solo informativa */
  ip: string;
}

export interface AdminAccount {
  userId: string;
  email: string;
  limit: number;
  devices: AdminDevice[];
  /** IPs públicas distintas de los móviles en las últimas 24 h (aviso si es más que dispositivos permitidos) */
  ips24h: number;
  /** Extra «IA para fotos» (null si la base de datos todavía no lo tiene) */
  photoAi: { enabled: boolean; limit: number; used: number } | null;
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
  dispositivos: { id: string; nombre: string; tipo: "app" | "agente"; creado: string; visto: string; ip?: string }[] | null;
  ips_24h?: number | null;
}

export function toAccounts(rows: Row[]): AdminAccount[] {
  return rows.map((r) => ({
    userId: r.user_id,
    email: r.email ?? "",
    limit: Number(r.limite) || 0,
    devices: (r.dispositivos ?? []).map((d) => ({ id: d.id, name: d.nombre, kind: d.tipo, created: d.creado, seen: d.visto, ip: d.ip ?? "" })),
    ips24h: Number(r.ips_24h) || 0,
    photoAi: null,
  }));
}

interface IaRow {
  user_id: string;
  activado: boolean;
  limite: number;
  usadas: number;
}

/** Junta el extra «IA para fotos» de cada cuenta con su lista de dispositivos */
export function withPhotoAi(accounts: AdminAccount[], rows: IaRow[]): AdminAccount[] {
  const by = new Map(rows.map((r) => [r.user_id, r]));
  return accounts.map((a) => {
    const r = by.get(a.userId);
    return r ? { ...a, photoAi: { enabled: !!r.activado, limit: Number(r.limite) || 0, used: Number(r.usadas) || 0 } } : a;
  });
}

/** Dispositivos que cuentan para el límite (el agente Bohao no cuenta) */
export const usedSlots = (a: AdminAccount) => a.devices.filter((d) => d.kind === "app").length;

export async function listAccounts(): Promise<AdminAccount[]> {
  const sb = client();
  const [{ data, error }, ia] = await Promise.all([sb.rpc("admin_cuentas"), sb.rpc("admin_ia_cuentas")]);
  if (error) throw new Error(error.message);
  const accounts = toAccounts((data ?? []) as Row[]);
  // Si la migración del extra aún no está aplicada, se ve la lista igual (sin la parte de IA)
  return ia.error ? accounts : withPhotoAi(accounts, (ia.data ?? []) as IaRow[]);
}

/** Activar / desactivar «IA para fotos» y su límite de lecturas al mes */
export async function setPhotoAi(userId: string, enabled: boolean, limit: number): Promise<void> {
  const { error } = await client().rpc("admin_ia_fotos", { p_user: userId, p_activado: enabled, p_limite: Math.max(0, Math.min(100000, Math.round(limit))) });
  if (error) throw new Error(error.message);
}

export async function setDeviceLimit(userId: string, limit: number): Promise<void> {
  const { error } = await client().rpc("admin_limite", { p_user: userId, p_max: Math.max(0, Math.min(100, Math.round(limit))) });
  if (error) throw new Error(error.message);
}

export async function removeDevice(id: string): Promise<void> {
  const { error } = await client().rpc("admin_quitar_dispositivo", { p_id: id });
  if (error) throw new Error(error.message);
}

/** ¿Hay más IPs distintas que dispositivos permitidos (más una de margen: wifi + datos)? Solo un aviso, nunca bloquea. */
export const manyIps = (a: AdminAccount) => a.ips24h > a.limit + 1;
