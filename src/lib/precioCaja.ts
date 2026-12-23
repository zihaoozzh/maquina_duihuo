/**
 * Cambiar el precio de venta de un producto desde «Escanear producto», sin albarán.
 * Se deja el mismo trabajo «precio» que usan los albaranes y el agente de la caja pone el PVP en Bohao. El catálogo de
 * este móvil no cambia hasta que la caja contesta: así nunca se enseña un precio que la caja no tiene.
 */
import { enqueuePriceChange, estadoTrabajo } from "./bohao";
import type { CatalogProduct } from "./catalog";
import { db, notifyLocalChange, touched, uuid } from "./db";
import { barcodeKey, unitBarcode } from "./ean";

export interface CambioDePrecio {
  pvp: number;
  /** Trabajo en la cola de Bohao */
  jobId: string;
  at: number;
  estado: "enviando" | "hecho" | "error";
}

const metaKey = (key: string) => `precio-caja:${key}`;

export async function cambioDePrecio(key: string): Promise<CambioDePrecio | null> {
  return ((await db.meta.get(metaKey(key)))?.value as CambioDePrecio | undefined) ?? null;
}

/** ¿Es tan distinto del precio de ahora que parece un error al escribir (350 en vez de 3,50)? */
export const cambioRaro = (antes: number | null | undefined, nuevo: number): boolean => !!antes && antes > 0 && (nuevo >= antes * 3 || nuevo <= antes / 3);

/** Manda el precio nuevo a la caja. Lanza un error si no se ha podido dejar en la cola (sin conexión). */
export async function cambiarPrecioDeVenta(product: CatalogProduct, pvp: number): Promise<void> {
  const jobId = uuid();
  // La cola pide un id de albarán, pero en un cambio de precio el agente no lo mira: aquí va uno que no es de ninguno
  await enqueuePriceChange(uuid(), { kind: "precio", line_id: "", ean: product.ean, ref: product.ref, prices_with_iva: false, iva_rate: 21, pvp }, jobId);
  await db.transaction("rw", db.meta, db.lines, async () => {
    await db.meta.put({ key: metaKey(product.key), value: { pvp, jobId, at: Date.now(), estado: "enviando" } satisfies CambioDePrecio });
    // El PVP ya escrito en los albaranes también cambia: si no, al terminar uno a medias o al comprobar el siguiente
    // (que propone el último precio) se volvería a mandar a la caja el precio viejo.
    await db.lines
      .filter((l) => l.salePrice != null && l.salePrice !== pvp && (l.key === product.key || barcodeKey(unitBarcode(l.ean) ?? "") === product.key))
      .modify((l) => void Object.assign(l, { salePrice: pvp, ...touched() }));
  });
  notifyLocalChange();
}

/** Pregunta si la caja ya ha puesto el precio y, si es así, lo cambia en el catálogo de este móvil. */
export async function revisarCambioDePrecio(key: string): Promise<void> {
  const c = await cambioDePrecio(key);
  if (c?.estado !== "enviando") return;
  const job = await estadoTrabajo(c.jobId);
  if (!job || job.status === "pendiente") return;
  // El agente da por «hecho» también el producto que no ha encontrado en Bohao
  const hecho = job.status === "hecho" && !/no existe/i.test(job.result?.text ?? "");
  await db.transaction("rw", db.meta, db.catalog, async () => {
    if ((await cambioDePrecio(key))?.jobId !== c.jobId) return; // mientras tanto se ha mandado otro precio
    await db.meta.put({ key: metaKey(key), value: { ...c, estado: hecho ? "hecho" : "error" } satisfies CambioDePrecio });
    if (hecho) await db.catalog.update(key, { pvp: c.pvp });
  });
}
