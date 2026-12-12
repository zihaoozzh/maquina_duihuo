/** Administración de tiendas: crear cuentas nuevas, cambiar contraseña y activar/desactivar (solo admins). */
import { getClient, isReady } from "./cloud";

export interface AdminShop {
  userId: string;
  email: string;
  name: string;
  active: boolean;
  created: string;
}

interface Row {
  user_id: string;
  email: string | null;
  nombre: string | null;
  activa: boolean | null;
  creado: string;
}

export function toShops(rows: Row[]): AdminShop[] {
  return rows.map((r) => ({ userId: r.user_id, email: r.email ?? "", name: r.nombre ?? "", active: r.activa !== false, created: r.creado }));
}

function client() {
  const sb = getClient();
  if (!sb || !isReady()) throw new Error("Necesita la base de datos compartida (sesión iniciada).");
  return sb;
}

/** Contraseña inicial aleatoria de 12 caracteres, sin letras que se confunden (0/O, 1/l/I) */
export function generatePassword(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const limit = 256 - (256 % chars.length); // sin sesgo
  let out = "";
  while (out.length < 12) {
    for (const b of random(24)) {
      if (b < limit && out.length < 12) out += chars[b % chars.length];
    }
  }
  return out;
}

export async function listShops(): Promise<AdminShop[]> {
  const { data, error } = await client().rpc("admin_tiendas");
  if (error) throw new Error(/admin_tiendas/.test(error.message) ? "Falta aplicar la migración «tiendas»." : error.message);
  return toShops((data ?? []) as Row[]);
}

async function call(body: Record<string, unknown>): Promise<void> {
  const { data, error } = await client().functions.invoke("admin-tiendas", { body });
  if (error) {
    // La función devuelve {error} con el motivo en español; supabase-js lo deja en error.context (Response)
    let msg = "No se pudo completar (¿está desplegada la función admin-tiendas?)";
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? ((await ctx.json()) as { error?: string }) : null;
      if (j?.error) msg = j.error;
    } catch {
      /* mensaje por defecto */
    }
    throw new Error(msg);
  }
  const d = data as { error?: string } | null;
  if (d?.error) throw new Error(d.error);
}

export const createShop = (name: string, email: string, password: string) => call({ action: "crear", nombre: name, email, password });
export const setShopPassword = (userId: string, password: string) => call({ action: "password", user_id: userId, password });
export const setShopActive = (userId: string, active: boolean) => call({ action: "activar", user_id: userId, activa: active });

export async function renameShop(userId: string, name: string): Promise<void> {
  const { error } = await client().rpc("admin_tienda_nombre", { p_user: userId, p_nombre: name });
  if (error) throw new Error(error.message);
}
