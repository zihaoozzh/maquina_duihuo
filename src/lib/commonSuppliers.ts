/**
 * Lista común de proveedores: los NOMBRES de proveedor de todas las tiendas. En cada sincronización se
 * añaden a esta tienda los nuevos de las demás y se comparten los de aquí. Solo viaja el nombre: nunca el
 * número de Bohao (cada tienda tiene el suyo), precios, artículos ni albaranes.
 *
 * Quitar un proveedor solo lo quita de esta tienda. Si la base de datos todavía no tiene la lista
 * (migración sin aplicar), todo sigue funcionando sin ella.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { db, getMeta } from "./db";
import { supplierKey } from "./excelMapping";
import { addMissingSuppliers, listSuppliers } from "./suppliers";

const META = "commonSuppliers";
const BATCH = 500;

interface CommonRow {
  clave: string;
  nombre: string;
  retirado?: boolean;
}
interface Seen {
  /** Hasta cuándo se ha bajado la lista (hora del servidor) */
  until: string | null;
  /** Claves que ya están en la lista común (también las retiradas): no se vuelven a enviar */
  keys: string[];
}

/** Títulos de columna que a veces se leen como si fueran el proveedor: no se comparten */
const NOT_A_NAME = /^p:(codigo|cod|codigo de barras|cod barras|ean|referencia|ref|descripcion|articulo|producto|cantidad|uds|unidades|precio|importe|total|fecha|numero|factura|albaran|cliente|proveedor)$/;
const shareable = (key: string, name: string) => key.length > 3 && key.length <= 130 && name.length <= 120 && !NOT_A_NAME.test(key);

export async function syncCommonSuppliers(sb: SupabaseClient): Promise<void> {
  const seen = (await getMeta<Seen>(META)) ?? { until: null, keys: [] };
  const { data, error } = await sb.rpc("proveedores_comunes_lista", { p_desde: seen.until });
  if (error || !data) return; // sin la migración o sin conexión: se intentará en la próxima
  const { hasta, lista } = data as { hasta: string | null; lista: CommonRow[] };
  const keys = new Set([...seen.keys, ...lista.map((r) => r.clave)]);
  await addMissingSuppliers(lista.filter((r) => !r.retirado).map((r) => ({ name: r.nombre })));

  const mine = (await listSuppliers())
    .map((s) => ({ clave: supplierKey(s.name), nombre: s.name.replace(/\s+/g, " ").trim() }))
    .filter((r) => shareable(r.clave, r.nombre) && !keys.has(r.clave));
  for (let i = 0; i < mine.length; i += BATCH) {
    const chunk = mine.slice(i, i + BATCH);
    if ((await sb.rpc("proveedores_comunes_publicar", { p_lista: chunk })).error) break;
    chunk.forEach((r) => keys.add(r.clave));
  }
  await db.meta.put({ key: META, value: { until: hasta ?? seen.until, keys: [...keys] } satisfies Seen });
}
