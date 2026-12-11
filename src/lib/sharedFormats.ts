/**
 * Catálogo común de proveedores: el FORMATO de los archivos de cada proveedor (columnas, hoja, regla de
 * IVA), compartido entre todas las tiendas. Nunca se envían precios, artículos, albaranes ni las filas
 * quitadas: solo lo que dice «en este Excel la cantidad está en la columna E».
 *
 * Orden al importar: 1) lo recordado por la tienda, 2) este catálogo, 3) la IA.
 * Cada tienda confirma un formato al importar con él; si lo cambia antes de importar, se marca como
 * incorrecto y se publica el corregido. Así gana el formato que más tiendas confirman.
 *
 * Si la base de datos todavía no tiene el catálogo (migración sin aplicar) o no hay conexión, todo
 * sigue funcionando sin él.
 */
import { getClient, isReady } from "./cloud";
import { supplierKey, type ExcelMapping } from "./excelMapping";

export type FormatKind = "excel" | "doc";

const SETTING = "catalogo-comun";
/** Por si el navegador no deja guardar (modo privado): se recuerda mientras la app esté abierta */
let memory: boolean | null = null;
/** Interruptor de Ajustes: usar y compartir el catálogo común (activado salvo que se apague) */
export const sharedSettingOn = () => {
  if (memory != null) return memory;
  try {
    return localStorage.getItem(SETTING) !== "0";
  } catch {
    return true;
  }
};
export const setSharedSetting = (on: boolean) => {
  memory = on;
  try {
    localStorage.setItem(SETTING, on ? "1" : "0");
  } catch {
    /* ignorar */
  }
};

export interface SharedFormat {
  id: string;
  name: string;
  mapping: ExcelMapping;
  /** Coincide con los títulos del archivo (si no, solo con el nombre del proveedor) */
  byHeader: boolean;
  /** Tiendas que lo han confirmado */
  confirmations: number;
  rejections: number;
  /** Revisado por los administradores de la app: manda sobre los votos de las tiendas */
  verified: boolean;
}

/** Lo que se comparte de un mapeo: solo el formato (sin filas quitadas ni nada de la tienda) */
export function shareablePart(m: ExcelMapping): Partial<ExcelMapping> {
  const out: Partial<ExcelMapping> = {
    sheet: m.sheet,
    headerRow: m.headerRow,
    columns: m.columns,
    ivaRate: m.ivaRate,
    ivaMode: m.ivaMode ?? "auto",
    // En «auto» el IVA lo decide cada archivo con sus totales: no es parte del formato
    ...(m.ivaMode && m.ivaMode !== "auto" ? { pricesWithIva: m.pricesWithIva } : {}),
    // Plantilla de PDF: solo zonas de columnas y títulos de la cabecera (nunca precios ni artículos)
    ...(m.layout ? { layout: m.layout } : {}),
  };
  return JSON.parse(JSON.stringify(out));
}

/** ¿Son el mismo formato? (para saber si la persona ha corregido el del catálogo) */
export const sameFormat = (a: ExcelMapping, b: ExcelMapping) =>
  JSON.stringify(shareablePart({ ...a, sheet: "" })) === JSON.stringify(shareablePart({ ...b, sheet: "" }));

interface Row {
  id: string;
  nombre: string;
  formato: Partial<ExcelMapping>;
  por_huella: boolean;
  verificado?: boolean;
  confirmaciones: number;
  rechazos: number;
}

/** Busca en el catálogo común. [] si no hay conexión, sesión o catálogo. */
export async function findSharedFormats(kind: FormatKind, fingerprint: string, supplierKey: string): Promise<SharedFormat[]> {
  const sb = getClient();
  if (!sb || !isReady() || !sharedSettingOn() || (!fingerprint && !supplierKey)) return [];
  try {
    const { data, error } = await sb.rpc("catalogo_buscar", { p_tipo: kind, p_huella: fingerprint, p_proveedor: supplierKey });
    if (error || !Array.isArray(data)) return [];
    return (data as Row[]).map((r) => ({
      id: r.id,
      name: r.nombre,
      mapping: { sheet: "", headerRow: -1, columns: {}, pricesWithIva: false, ivaRate: 21, ivaMode: "auto", ...r.formato },
      byHeader: !!r.por_huella,
      confirmations: Number(r.confirmaciones) || 0,
      rejections: Number(r.rechazos) || 0,
      verified: !!r.verificado,
    }));
  } catch (e) {
    console.warn("Catálogo común no disponible", e);
    return [];
  }
}

/**
 * Al importar: publica (o confirma) el formato usado. Si venía del catálogo y la persona lo ha
 * cambiado, el del catálogo se marca como incorrecto. No espera ni falla nunca: es una ayuda.
 */
export async function shareFormat(
  kind: FormatKind,
  info: { supplierKey: string; supplierName: string; fingerprint: string },
  mapping: ExcelMapping,
  fromShared?: { id: string; mapping: ExcelMapping },
): Promise<void> {
  const sb = getClient();
  if (!sb || !isReady() || !sharedSettingOn() || (!info.supplierKey && !info.fingerprint)) return;
  // Un formato de Excel sin columnas no ayuda a nadie
  if (kind === "excel" && Object.keys(mapping.columns ?? {}).length < 2) return;
  try {
    if (fromShared && !sameFormat(fromShared.mapping, mapping)) await sb.rpc("catalogo_votar", { p_id: fromShared.id, p_voto: -1 });
    await sb.rpc("catalogo_publicar", {
      p_tipo: kind,
      p_proveedor: info.supplierKey,
      p_nombre: info.supplierName,
      p_huella: kind === "excel" || mapping.layout ? info.fingerprint : "",
      p_formato: shareablePart(mapping),
    });
  } catch (e) {
    console.warn("No se pudo compartir el formato", e);
  }
}

/* ───────────── Administración (solo cuentas de la tabla «admins» en Supabase) ───────────── */

/** ¿La cuenta con la sesión iniciada es admin del catálogo? false si no hay conexión o migración. */
export async function isAdmin(): Promise<boolean> {
  const sb = getClient();
  if (!sb || !isReady()) return false;
  try {
    const { data, error } = await sb.rpc("soy_admin");
    return !error && data === true;
  } catch {
    return false;
  }
}

/** Publica un formato de Excel como verificado (lo hace un admin). Devuelve el error si falla. */
export async function publishVerified(info: { supplierName: string; fingerprint: string }, mapping: ExcelMapping): Promise<void> {
  const sb = getClient();
  if (!sb || !isReady()) throw new Error("Necesita la base de datos compartida (sesión iniciada).");
  const name = info.supplierName.trim();
  if (!name) throw new Error("Falta el nombre del proveedor.");
  const { error } = await sb.rpc("catalogo_publicar_verificado", {
    p_tipo: "excel",
    p_proveedor: supplierKey(name),
    p_nombre: name,
    p_huella: info.fingerprint,
    p_formato: shareablePart(mapping),
  });
  if (error) throw new Error(error.message);
}

export interface AdminFormat {
  id: string;
  kind: FormatKind;
  name: string;
  mapping: Partial<ExcelMapping>;
  verified: boolean;
  retired: boolean;
  confirmations: number;
  rejections: number;
  created: string;
}

/** Todos los formatos del catálogo, para que un admin los revise */
export async function listAllFormats(): Promise<AdminFormat[]> {
  const sb = getClient();
  if (!sb || !isReady()) return [];
  const { data, error } = await sb.rpc("catalogo_lista_admin");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; tipo: FormatKind; nombre: string; formato: Partial<ExcelMapping>; verificado: boolean; retirado: boolean; confirmaciones: number; rechazos: number; creado: string }[]).map((r) => ({
    id: r.id,
    kind: r.tipo,
    name: r.nombre,
    mapping: r.formato ?? {},
    verified: !!r.verificado,
    retired: !!r.retirado,
    confirmations: Number(r.confirmaciones) || 0,
    rejections: Number(r.rechazos) || 0,
    created: r.creado,
  }));
}

/** Retirar un formato malo (o volver a ponerlo). No se borra: se puede deshacer. */
export async function retireFormat(id: string, retired: boolean): Promise<void> {
  const sb = getClient();
  if (!sb || !isReady()) throw new Error("Necesita la base de datos compartida (sesión iniciada).");
  const { error } = await sb.rpc("catalogo_retirar", { p_id: id, p_retirado: retired });
  if (error) throw new Error(error.message);
}
