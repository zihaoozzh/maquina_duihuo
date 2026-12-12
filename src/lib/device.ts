/**
 * Este dispositivo: un id propio (guardado en el navegador) y un nombre para reconocerlo.
 * Cada cuenta tiene un número de dispositivos (1 por defecto). La comprobación de verdad la hace la
 * base de datos; aquí solo se registra el dispositivo y se interpreta la respuesta.
 */
import { getWorkerName } from "./worker";

const ID_KEY = "dispositivo-id";
let memoryId = "";

/** Id de este dispositivo (se crea la primera vez y no cambia) */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = `d-${crypto.randomUUID()}`;
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    memoryId ||= `d-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    return memoryId;
  }
}

/** «iPhone», «Android», «Windows»… a partir del navegador */
export function platformName(ua: string): string {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android" : "Tablet Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "Linux";
  return "Navegador";
}

/** Nombre para la lista de dispositivos: «Mamá · iPhone» (el nombre es el de Ajustes) */
export function deviceName(): string {
  const platform = platformName(typeof navigator !== "undefined" ? navigator.userAgent : "");
  const who = getWorkerName();
  return who ? `${who} · ${platform}` : platform;
}

export type DeviceStatus = "pendiente" | "ok" | "bloqueado";

export interface DeviceCheck {
  status: DeviceStatus;
  limit?: number;
  /** Los otros dispositivos de la cuenta (nombre y última vez que se usaron) */
  others: { name: string; seen: string }[];
}

interface RpcAnswer {
  ok?: boolean;
  limite?: number;
  otros?: { nombre?: string; visto?: string }[];
}

/**
 * Qué hacer con la respuesta de `dispositivo_registrar`:
 * - función que no existe (migración sin aplicar): sin límite, todo sigue como antes
 * - otro error (sin conexión…): lo último que se supo de este dispositivo
 */
export function interpretRegistration(data: unknown, error: { code?: string; message?: string } | null, lastKnown: DeviceStatus): DeviceCheck {
  if (error) {
    const missing = error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message ?? "");
    return { status: missing ? "ok" : lastKnown, others: [] };
  }
  const r = (data ?? {}) as RpcAnswer;
  return {
    status: r.ok ? "ok" : "bloqueado",
    limit: typeof r.limite === "number" ? r.limite : undefined,
    others: (r.otros ?? []).map((o) => ({ name: o.nombre || "", seen: o.visto || "" })),
  };
}

const STATUS_KEY = "dispositivo-estado";
/** Lo último que se supo (para poder abrir la app sin conexión) */
export function lastKnownStatus(userId: string): DeviceStatus {
  try {
    const v = localStorage.getItem(`${STATUS_KEY}:${userId}`);
    return v === "ok" || v === "bloqueado" ? v : "pendiente";
  } catch {
    return "pendiente";
  }
}
export function rememberStatus(userId: string, status: DeviceStatus) {
  if (status === "pendiente") return;
  try {
    localStorage.setItem(`${STATUS_KEY}:${userId}`, status);
  } catch {
    /* ignorar */
  }
}
