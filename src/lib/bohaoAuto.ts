/**
 * Envío automático a Bohao, sin botones:
 *  1. Al abrir/subir un albarán: los productos que no están en Bohao se dan de alta (sin stock).
 *  2. Al terminar de comprobar todas las líneas: se deja UN trabajo «albarán» con lo realmente recibido; el agente lo
 *     simula y lo escribe solo (albarán, stock, coste y los PVP escritos). El stock entra solo aquí, nunca antes.
 */
import { countsPending, db, type DeliveryDoc, type DocLine } from "./db";
import { enqueue, latestJob, pvpYaEnviados, type BohaoOptions } from "./bohao";
import { altaSiProcede, enviarPreciosAlSubir, esAlbaranNuevo, resolverProveedor } from "./bohaoAlta";
import { pricingOf, rateOf, unitPrice } from "./pricing";

const SENT_KEY = "bohao-final-enviados";
const sent = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};

/** Llamar cuando cambia el albarán, sus líneas o el catálogo. Idempotente y sin lanzar errores.
 *  `reintento`: la persona ha pulsado «Reintentar» o ha elegido proveedor; solo así se vuelve a enviar tras un error.
 *  `contando`: se está comprobando ahora mismo. Se cuenta caja a caja, así que si aún falta algo no se da por terminado. */
export async function sincronizarConBohao(doc: DeliveryDoc, lines: DocLine[], proveedor?: number, reintento = false, contando = false): Promise<void> {
  try {
    if (lines.length === 0 || !esAlbaranNuevo(doc)) return;
    // Sin el catálogo de Bohao en este móvil, todo parecería nuevo: se espera a que baje
    if (await db.meta.get("catalog")) {
      for (const l of lines) await altaSiProcede(doc, l, l.salePrice ?? null);
      await enviarPreciosAlSubir(doc, lines);
    }
    if (!lines.every((l) => l.checkedAt)) return;
    // Esperar a que lo comprobado esté ya subido: el agente lo lee de la base de datos compartida
    if (lines.some((l) => l.checkDirty) || (await countsPending(lines.map((l) => l.id)))) return;
    // 24 de 48: puede venir otra caja. El envío es uno solo, así que espera a «Terminar de comprobar» (o a salir)
    if (contando && lines.some((l) => l.qty != null && l.received < l.qty)) return;
    const firma = lines.reduce((s, l) => s + (l.checkedAt ?? 0) + l.received * 1000 + (l.salePrice ?? 0) * 7, 0);
    const done = sent();
    const last = await latestJob(doc.id);
    // En marcha o ya hecho: nunca otro envío (el stock se sumaría dos veces). Tras un error, solo con «Reintentar».
    const viejoManual = !!last && !last.options?.auto && (last.status === "simulado" || last.status === "aprobado"); // restos del panel antiguo
    if (last && !viejoManual && last.status !== "cancelado" && !(last.status === "error" && reintento)) return;
    if (done[doc.id] === firma) return;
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
