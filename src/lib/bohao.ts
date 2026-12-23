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
  /** Siempre false: con true, el agente de la caja quita el IVA al precio de compra, y a Bohao tiene que llegar el que
   *  la app enseña al escanear (unitPrice), lleve o no IVA el albarán */
  prices_with_iva: false;
  /** Tipo de IVA del albarán en % (0 = sin IVA) */
  iva_rate: number;
  /** Precio unitario de cada línea según los ajustes del albarán (descuento aplicado o no); id de línea → precio */
  unit: Record<string, number>;
  /** Proveedor de Bohao (EmpresaID) con el que se inyecta el albarán */
  supplier_id: number | null;
  /** PVP escrito a mano por línea (id de línea → PVP) */
  pvp: Record<string, number>;
  /** Envío automático al terminar de comprobar: el agente simula y escribe sin pedir aprobación */
  auto?: boolean;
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

/** Filtro: los trabajos de alta de un producto (kind = producto) no cuentan como envío del albarán. */
const NOT_PRODUCT = "options->>kind.is.null";

/** Último trabajo de un albarán (o null). */
export async function latestJob(docId: string): Promise<BohaoJob | null> {
  const { data, error } = await client().from("bohao_queue").select("*").eq("doc_id", docId).or(NOT_PRODUCT).order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return ((data as BohaoJob[] | null) ?? [])[0] ?? null;
}

/** Crea un trabajo nuevo; los anteriores sin terminar de ese albarán se cancelan. */
export async function enqueue(docId: string, options: BohaoOptions): Promise<void> {
  const sb = client();
  const prev = await sb.from("bohao_queue").update({ status: "cancelado" }).eq("doc_id", docId).in("status", ["pendiente", "simulado"]).or(NOT_PRODUCT);
  if (prev.error) throw prev.error;
  const { error } = await sb.from("bohao_queue").insert({ doc_id: docId, status: "pendiente", options });
  if (error) throw error;
}

/** El usuario da el visto bueno a lo que dijo la simulación. */
export async function approve(jobId: string): Promise<void> {
  const { error } = await client().from("bohao_queue").update({ status: "aprobado" }).eq("id", jobId).eq("status", "simulado");
  if (error) throw error;
}

import type { BohaoSupplier } from "./bohaoSuppliers";
export { suggestBohaoSuppliers, bestBohaoSupplier, type BohaoSupplier } from "./bohaoSuppliers";

const SUPPLIERS_KEY = "bohao-suppliers";

/** Lista de proveedores de Bohao: la baja de la base de datos compartida y se guarda una copia en el móvil. */
export async function loadBohaoSuppliers(): Promise<BohaoSupplier[]> {
  const cached = (): BohaoSupplier[] => {
    try {
      return JSON.parse(localStorage.getItem(SUPPLIERS_KEY) ?? "[]") as BohaoSupplier[];
    } catch {
      return [];
    }
  };
  const c = getClient();
  if (!c) return cached();
  const { data, error } = await c.from("meta").select("value").eq("key", "bohao_proveedores").limit(1);
  if (error || !data?.length) return cached();
  const list = ((data[0].value as { list?: BohaoSupplier[] } | null)?.list ?? []).filter((p) => typeof p.id === "number");
  try {
    localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(list));
  } catch {
    /* ignorar */
  }
  return list;
}

const ALTA_KEY = "bohao-alta-al-comprobar";
/** ¿Dar de alta en Bohao los productos nuevos según se comprueba cada línea? (apagado por defecto) */
export const loadAltaAlComprobar = (): boolean => {
  try {
    return localStorage.getItem(ALTA_KEY) === "1";
  } catch {
    return false;
  }
};
export const saveAltaAlComprobar = (v: boolean) => {
  try {
    localStorage.setItem(ALTA_KEY, v ? "1" : "0");
  } catch {
    /* ignorar */
  }
};

export interface BohaoProductJob {
  kind: "producto";
  line_id: string;
  ean: string;
  ref: string;
  description: string;
  /** Precio unitario del albarán según sus ajustes (descuento aplicado o no) */
  unit: number | null;
  /** Siempre false (ver BohaoOptions) */
  prices_with_iva: false;
  iva_rate: number;
  margin_pct: number | null;
  supplier_id: number | null;
  /** PVP (con IVA) escrito al comprobar; null = sin PVP */
  pvp: number | null;
}

/** Pide al agente dar de alta ya un producto nuevo (sin esperar al final del albarán). */
export async function enqueueProduct(docId: string, job: BohaoProductJob): Promise<void> {
  const { error } = await client().from("bohao_queue").insert({ doc_id: docId, status: "pendiente", options: job });
  if (error) throw error;
}

/** Cambio de precio de un producto ya enviado: el agente actualiza en Bohao el coste (unit) y/o el PVP (pvp) que vengan. */
export interface BohaoPriceJob {
  kind: "precio";
  line_id: string;
  ean: string;
  ref: string;
  /** 单价: precio de lista, sin descuento (solo si ha cambiado el precio de compra) */
  unit?: number;
  /** Siempre false (ver BohaoOptions) */
  prices_with_iva: false;
  iva_rate: number;
  /** PVP con IVA (solo si ha cambiado el precio de venta) */
  pvp?: number;
}

/** `jobId`: para poder preguntar después cómo ha ido (ver estadoTrabajo). */
export async function enqueuePriceChange(docId: string, job: BohaoPriceJob, jobId?: string): Promise<void> {
  const { error } = await client().from("bohao_queue").insert({ ...(jobId ? { id: jobId } : {}), doc_id: docId, status: "pendiente", options: job });
  if (error) throw error;
}

/** Cómo va un trabajo de la cola (null = no está). */
export async function estadoTrabajo(jobId: string): Promise<Pick<BohaoJob, "status" | "result"> | null> {
  const { data, error } = await client().from("bohao_queue").select("status,result").eq("id", jobId).limit(1);
  if (error) throw error;
  return (data as Pick<BohaoJob, "status" | "result">[])[0] ?? null;
}

/** Líneas de un albarán cuyo precio de compra ya se dejó en la cola (al crear el producto o como cambio de precio). */
export async function lineasConPrecioEnviado(docId: string): Promise<Set<string>> {
  const { data, error } = await client().from("bohao_queue").select("options").eq("doc_id", docId).in("options->>kind", ["precio", "producto"]);
  if (error) throw error;
  const jobs = (data as { options: { line_id?: string; unit?: number | null } }[] | null) ?? [];
  return new Set(jobs.flatMap((j) => (j.options.unit != null && j.options.line_id ? [j.options.line_id] : [])));
}

/** Pide al agente cambiar el proveedor de un albarán que ya está escrito en Bohao. */
export async function enqueueSupplierChange(docId: string, supplierId: number): Promise<void> {
  const { error } = await client().from("bohao_queue").insert({ doc_id: docId, status: "pendiente", options: { kind: "cambiar_proveedor", supplier_id: supplierId } });
  if (error) throw error;
}
