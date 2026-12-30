/**
 * Envío automático a Bohao, sin botones:
 *  1. Al abrir/subir un albarán: los productos que no están en Bohao se dan de alta (sin stock).
 *  2. Al terminar de comprobar todas las líneas: se deja UN trabajo «albarán» con lo realmente recibido; el agente lo
 *     simula y lo escribe solo (albarán, stock, coste y los PVP escritos). El stock entra solo aquí, nunca antes.
 */
import { countsPending, db, type DeliveryDoc, type DocLine } from "./db";
import { enqueue, latestJob, pvpYaEnviados, type BohaoOptions } from "./bohao";
import { altaSiProcede, enviarPreciosAlSubir, esAlbaranNuevo, resolverProveedor } from "./bohaoAlta";
import { isReturn } from "./returns";
import { pricingOf, rateOf, unitPrice } from "./pricing";

const SENT_KEY = "bohao-final-enviados";
const sent = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};

/**
 * Albaranes terminados cuyo envío aún no ha podido salir (lo contado no había subido, sin internet…). Se apuntan en
 * este móvil y se reintentan al acabar cada sincronización, aunque la persona ya no esté en esa pantalla.
 */
const POR_ENVIAR = "bohao-por-enviar";
const apuntados = async (): Promise<string[]> => ((await db.meta.get(POR_ENVIAR))?.value as string[] | undefined) ?? [];
const apuntar = (docId: string, si: boolean) =>
  db.transaction("rw", db.meta, async () => {
    const ids = await apuntados();
    if (ids.includes(docId) !== si) await db.meta.put({ key: POR_ENVIAR, value: si ? [...ids, docId] : ids.filter((x) => x !== docId) });
  });

/** Los envíos de un mismo albarán van de uno en uno: el segundo ya ve el trabajo del primero y no duplica el stock. */
const enCurso = new Map<string, Promise<void>>();

/** Llamar cuando cambia el albarán, sus líneas o el catálogo. Idempotente y sin lanzar errores.
 *  `reintento`: la persona ha pulsado «Reintentar» o ha elegido proveedor; solo así se vuelve a enviar tras un error.
 *  `contando`: se está comprobando ahora mismo. Se cuenta caja a caja, así que si aún falta algo no se da por terminado. */
export async function sincronizarConBohao(doc: DeliveryDoc, lines: DocLine[], proveedor?: number, reintento = false, contando = false): Promise<void> {
  const turno = (enCurso.get(doc.id) ?? Promise.resolve()).then(() => sincronizar(doc, lines, proveedor, reintento, contando));
  enCurso.set(doc.id, turno);
  await turno;
  if (enCurso.get(doc.id) === turno) enCurso.delete(doc.id);
}

async function sincronizar(doc: DeliveryDoc, lines: DocLine[], proveedor: number | undefined, reintento: boolean, contando: boolean): Promise<void> {
  try {
    // Lo que se devuelve no entra en la caja: ni se da de alta ni cambia su precio de compra
    const goods = lines.filter((l) => !isReturn(l));
    if (goods.length === 0 || !esAlbaranNuevo(doc)) return;
    // Sin el catálogo de Bohao en este móvil, todo parecería nuevo: se espera a que baje
    if (await db.meta.get("catalog")) {
      for (const l of goods) await altaSiProcede(doc, l, l.salePrice ?? null);
      await enviarPreciosAlSubir(doc, goods);
    }
    if (!lines.every((l) => l.checkedAt)) return;
    // 24 de 48: puede venir otra caja. El envío es uno solo, así que espera a «Terminar de comprobar» (o a salir)
    if (contando && goods.some((l) => l.qty != null && l.received < l.qty)) return await apuntar(doc.id, false);
    await apuntar(doc.id, true); // hasta que salga
    // Esperar a que lo comprobado esté ya subido: el agente lo lee de la base de datos compartida
    if (lines.some((l) => l.checkDirty) || (await countsPending(lines.map((l) => l.id)))) return;
    const firma = lines.reduce((s, l) => s + (l.checkedAt ?? 0) + l.received * 1000 + (l.salePrice ?? 0) * 7, 0);
    const done = sent();
    const last = await latestJob(doc.id);
    // En marcha o ya hecho: nunca otro envío (el stock se sumaría dos veces). Tras un error, solo con «Reintentar».
    const viejoManual = !!last && !last.options?.auto && (last.status === "simulado" || last.status === "aprobado"); // restos del panel antiguo
    if (last && !viejoManual && last.status !== "cancelado" && !(last.status === "error" && reintento)) return await apuntar(doc.id, false);
    if (done[doc.id] === firma) return await apuntar(doc.id, false);
    const pricing = pricingOf(doc);
    const unit: Record<string, number> = {};
    const pvp: Record<string, number | null> = {};
    // El PVP ya puesto al comprobar no se repite: si alguien lo ha cambiado después en la caja, manda la caja
    const puestos = await pvpYaEnviados(doc.id);
    for (const l of lines) {
      const u = unitPrice(l, pricing); // 单价: precio de lista, sin descuento y sin IVA añadido
      if (u != null) unit[l.id] = u;
      if (l.salePrice != null && l.salePrice > 0) pvp[l.id] = puestos.get(l.id) === l.salePrice ? null : l.salePrice;
    }
    const options: BohaoOptions = {
      auto: true,
      update_prices: true,
      margin_pct: null,
      prices_with_iva: false, // aunque el albarán lleve IVA: el agente no debe quitárselo al precio de compra
      iva_rate: rateOf(pricing),
      unit,
      pvp,
      supplier_id: proveedor ?? (await resolverProveedor(doc)),
    };
    await enqueue(doc.id, options);
    done[doc.id] = firma;
    localStorage.setItem(SENT_KEY, JSON.stringify(done));
    await apuntar(doc.id, false);
  } catch (e) {
    console.warn("Bohao: envío automático pendiente", e);
  }
}

/** «Reintentar» tras un error (por ejemplo, proveedor sin enlazar): vuelve a enviar con lo que haya ahora. */
export async function reintentarEnvio(doc: DeliveryDoc, lines: DocLine[], proveedor?: number): Promise<void> {
  const done = sent();
  delete done[doc.id];
  localStorage.setItem(SENT_KEY, JSON.stringify(done));
  await sincronizarConBohao(doc, lines, proveedor, true);
}

/** Al salir de la pantalla de comprobar: se da por terminado con lo que haya guardado en el móvil. */
export async function terminarAlSalir(docId: string): Promise<void> {
  const doc = await db.docs.get(docId);
  if (doc) await sincronizarConBohao(doc, await db.lines.where("docId").equals(docId).toArray());
}

/** Llamar al acabar cada sincronización: envía lo apuntado que ya se pueda enviar. Nunca lanza. */
export async function enviarApuntados(): Promise<void> {
  try {
    for (const id of await apuntados()) {
      const lines = await db.lines.where("docId").equals(id).toArray();
      // Borrado, o se ha desmarcado algo: ya no está terminado
      if (!(await db.docs.get(id)) || !lines.length || !lines.every((l) => l.checkedAt)) await apuntar(id, false);
      else await terminarAlSalir(id);
    }
  } catch (e) {
    console.warn("Bohao: envíos pendientes sin revisar", e);
  }
}
