/**
 * Conexión con la base de datos compartida (Supabase).
 * La dirección y la clave pública vienen integradas en la app. La sesión es la
 * cuenta de la tienda (email + contraseña), así nadie más puede leer los datos.
 */
import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";
import { readStoredSession } from "./authSession";
import { deviceName, getDeviceId, interpretRegistration, lastKnownStatus, rememberStatus, type DeviceCheck } from "./device";

export interface CloudConfig {
  url: string;
  anonKey: string;
}

// Proyecto de Supabase de la app. La URL y la clave publicable son públicas por diseño:
// los datos solo se leen con la sesión de cada tienda (políticas RLS por shop_id).
const config: CloudConfig = {
  url: import.meta.env.VITE_SUPABASE_URL ?? "https://trlzbqpxcvrhbkpuaxdg.supabase.co",
  anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? "sb_publishable_zK633GwVVmnujAuIe5dRsQ_B2BFNEBc",
};

// Versiones antiguas guardaban aquí otra dirección de base de datos (ya no se puede cambiar
// desde la app): se borra para que ningún móvil se quede apuntando a otra sin saberlo.
try {
  localStorage.removeItem("cloud-config");
} catch {
  /* ignorar */
}
let client: SupabaseClient | null = null;
let session: Session | null = null;

const listeners = new Set<() => void>();
/** ¿Este dispositivo está entre los permitidos de la cuenta? (límite de dispositivos) */
let device: DeviceCheck = { status: "pendiente", others: [] };
/** false mientras se comprueba si hay una sesión guardada (arranque) */
let loaded = false;
const emit = () => {
  snapshot = { config, session, device, loaded };
  listeners.forEach((f) => f());
};
let snapshot: { config: CloudConfig; session: Session | null; device: DeviceCheck; loaded: boolean } = { config, session, device, loaded };

let checking: Promise<void> | null = null;
/** Registra este dispositivo en la cuenta (al iniciar sesión y al volver a la app) */
export function checkDevice(): Promise<void> {
  if (checking) return checking;
  const sb = client;
  const userId = session?.user.id;
  if (!sb || !userId) return Promise.resolve();
  checking = (async () => {
    let next: DeviceCheck;
    try {
      const { data, error } = await sb.rpc("dispositivo_registrar", { p_dispositivo: getDeviceId(), p_nombre: deviceName() });
      next = interpretRegistration(data, error, lastKnownStatus(userId));
    } catch {
      next = { status: lastKnownStatus(userId), others: [] };
    }
    if (session?.user.id !== userId) return; // se cerró la sesión mientras tanto
    rememberStatus(userId, next.status);
    device = next;
    emit();
  })().finally(() => {
    checking = null;
  });
  return checking;
}

function setSession(s: Session | null) {
  const changed = s?.user.id !== session?.user.id;
  session = s;
  if (changed) device = { status: s ? lastKnownStatus(s.user.id) : "pendiente", others: [] };
  emit();
  if (s && changed) void checkDevice();
}

function makeClient() {
  client = createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "tienda-auth", storage: window.localStorage },
  });
  session = null;
  if (client) {
    const STORAGE_KEY = "tienda-auth";
    const finish = (s: Session | null) => {
      loaded = true;
      setSession(s);
    };
    client.auth
      .getSession()
      .then(({ data }) => {
        if (data.session) return finish(data.session);
        // Sin internet no se puede renovar el token y getSession no devuelve nada, pero la sesión sigue guardada
        // (si el servidor la hubiera rechazado, Supabase la habría borrado). Se abre con los datos locales.
        let raw: string | null = null;
        try {
          raw = localStorage.getItem(STORAGE_KEY);
        } catch {
          /* ignorar */
        }
        finish(readStoredSession(raw) as Session | null);
      })
      .catch(() => {
        let raw: string | null = null;
        try {
          raw = localStorage.getItem(STORAGE_KEY);
        } catch {
          /* ignorar */
        }
        finish(readStoredSession(raw) as Session | null);
      });
    // La sesión solo se cierra con "Cerrar sesión" (SIGNED_OUT); cualquier otro evento
    // (refresco de token, falta de red al arrancar...) no debe sacar al usuario.
    client.auth.onAuthStateChange((event, s) => {
      if (!s && event !== "SIGNED_OUT") return;
      // Iniciar sesión de nuevo en el mismo móvil = sesión nueva: hay que volver a registrarla
      if (event === "SIGNED_IN" && s && session?.user.id === s.user.id && s.access_token !== session.access_token) {
        session = s;
        emit();
        void checkDevice();
        return;
      }
      setSession(s);
    });
  }
}
makeClient();

// Pedir al navegador que no borre los datos guardados (incluida la sesión) y renovar el token al volver a la app.
try {
  navigator.storage?.persist?.();
} catch {
  /* ignorar */
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && client) {
    client.auth.getSession().catch(() => {});
    // Por si un admin ha quitado o añadido este dispositivo mientras tanto
    void checkDevice();
  }
});

window.addEventListener("online", () => {
  if (device.status === "pendiente") void checkDevice();
});

export function getClient(): SupabaseClient | null {
  return client;
}

export function isReady(): boolean {
  return !!client && !!session && device.status === "ok";
}

/** Id de la cuenta con la sesión iniciada (cada cuenta es una tienda). */
export function getUserId(): string | null {
  return session?.user.id ?? null;
}

export async function signIn(email: string, password: string) {
  if (!client) throw new Error("Falta configurar la base de datos.");
  const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

export async function signOut() {
  await client?.auth.signOut();
}

export function subscribeCloud(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useCloud() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot,
  );
}
