/**
 * Envío de albaranes a Bohao. La web no puede hablar con la base de datos de la caja: deja un trabajo en
 * `bohao_queue` (Supabase) y el agente del ordenador de la caja lo recoge.
 * Estados: pendiente → simulado (el agente dice qué haría) → aprobado → hecho | error | cancelado.
 */
import { getClient } from "./cloud";
import { barcodeKey } from "./ean";
import { round } from "./num";

export type BohaoStatus = "pendiente" | "simulado" | "aprobado" | "hecho" | "error" | "cancelado";

export interface BohaoOptions {
  /** Actualizar también coste y PVP de los productos que ya existen en Bohao */
  update_prices: boolean;
  /** Margen en % sobre el coste sin IVA (100 = el doble), solo para productos nuevos sin PVP propio. El PVP lleva IVA. */
  margin_pct: number | null;
  /** Los precios del albarán ya llevan IVA */
  prices_with_iva: boolean;
  /** Tipo de IVA del albarán en % (0 = sin IVA) */
  iva_rate: number;
  /** Precio unitario de cada línea según los ajustes del albarán (descuento aplicado o no); id de línea → precio */
  unit: Record<string, number>;
  /** PVP escrito a mano por línea (id de línea → PVP) */
  pvp: Record<string, number>;
}

export interface BohaoJob {
  id: string;
  doc_id: string;
  status: BohaoStatus;
  options: BohaoOptions;
  /** Lo que escribe el agente: { text, resumen, avisos… } */
  result: { text?: string; resumen?: Record<string, unknown>; error?: string } | null;
  created_at: string;
  updated_at: string;
}

const MARGIN_KEY = "bohao-margin";
export const loadMargin = (): string => {
  try {
    return localStorage.getItem(MARGIN_KEY) ?? "";
  } catch {
    return "";
  }
};
export const saveMargin = (v: string) => {
  try {
    localStorage.setItem(MARGIN_KEY, v);
  } catch {
    /* ignorar */
  }
};

/** Coste unitario sin IVA a partir del precio unitario del albarán (ya con el ajuste de descuento). */
export function costNoIva(price: number | null, pricesWithIva: boolean, ivaRate = 21): number | null {
  if (price == null) return null;
  return round(pricesWithIva ? price / (1 + ivaRate / 100) : price, 4);
}

/** PVP (con IVA) sugerido para un producto nuevo: coste sin IVA + margen %, más IVA, a céntimos. */
export function suggestedPvp(price: number | null, pricesWithIva: boolean, marginPct: number | null, ivaRate = 21): number | null {
  const c = costNoIva(price, pricesWithIva, ivaRate);
  return c == null || marginPct == null || marginPct <= 0 ? null : round(c * (1 + marginPct / 100) * (1 + ivaRate / 100), 2);
}

export const lineKey = (ean: string) => barcodeKey(ean);

function client() {
  const c = getClient();
  if (!c) throw new Error("Falta configurar la base de datos.");
  return c;
}

/** Último trabajo de un albarán (o null). */
export async function latestJob(docId: string): Promise<BohaoJob | null> {
  const { data, error } = await client().from("bohao_queue").select("*").eq("doc_id", docId).order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return ((data as BohaoJob[] | null) ?? [])[0] ?? null;
}

/** Crea un trabajo nuevo; los anteriores sin terminar de ese albarán se cancelan. */
export async function enqueue(docId: string, options: BohaoOptions): Promise<void> {
  const sb = client();
  const prev = await sb.from("bohao_queue").update({ status: "cancelado" }).eq("doc_id", docId).in("status", ["pendiente", "simulado"]);
  if (prev.error) throw prev.error;
  const { error } = await sb.from("bohao_queue").insert({ doc_id: docId, status: "pendiente", options });
  if (error) throw error;
}

/** El usuario da el visto bueno a lo que dijo la simulación. */
export async function approve(jobId: string): Promise<void> {
  const { error } = await client().from("bohao_queue").update({ status: "aprobado" }).eq("id", jobId).eq("status", "simulado");
  if (error) throw error;
}
