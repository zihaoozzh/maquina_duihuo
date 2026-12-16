/**
 * Envío automático a Bohao, sin botones:
 *  1. Al abrir/subir un albarán: los productos que no están en Bohao se dan de alta (sin stock).
 *  2. Al terminar de comprobar todas las líneas: se deja UN trabajo «albarán» con lo realmente recibido; el agente lo
 *     simula y lo escribe solo (albarán, stock, coste y los PVP escritos). El stock entra solo aquí, nunca antes.
 */
import { type DeliveryDoc, type DocLine } from "./db";
import { enqueue, latestJob, loadMargin, type BohaoOptions } from "./bohao";
import { altaSiProcede, esAlbaranNuevo, resolverProveedor } from "./bohaoAlta";
import { parseNumber } from "./num";
import { pricingOf, unitWithLineIva } from "./pricing";

const SENT_KEY = "bohao-final-enviados";
const sent = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
};

/** Llamar cuando cambia el albarán o sus líneas. Idempotente y sin lanzar errores. */
export async function sincronizarConBohao(doc: DeliveryDoc, lines: DocLine[], proveedor?: number): Promise<void> {
  try {
    if (lines.length === 0 || !esAlbaranNuevo(doc)) return;
    for (const l of lines) await altaSiProcede(doc, l, l.salePrice ?? null);
    if (!lines.every((l) => l.checkedAt)) return;
    // Esperar a que lo comprobado esté ya subido: el agente lo lee de la base de datos compartida
    if (lines.some((l) => l.checkDirty)) return;
    const firma = lines.reduce((s, l) => s + (l.checkedAt ?? 0) + l.received * 1000 + (l.salePrice ?? 0) * 7, 0);
    const done = sent();
    const last = await latestJob(doc.id);
    // En marcha o ya hecho: nunca otro envío (el stock se sumaría dos veces). Tras un error, solo con «Reintentar».
    const viejoManual = !!last && !last.options?.auto && (last.status === "simulado" || last.status === "aprobado"); // restos del panel antiguo
    if (last && !viejoManual && last.status !== "error" && last.status !== "cancelado") return;
    if (done[doc.id] === firma) return;
    const pricing = pricingOf(doc);
    const unit: Record<string, number> = {};
    const pvp: Record<string, number> = {};
    for (const l of lines) {
      const u = unitWithLineIva(l, pricing); // precio de lista (sin descuento) con el IVA de la línea
      if (u != null) unit[l.id] = u;
      if (l.salePrice != null && l.salePrice > 0) pvp[l.id] = l.salePrice;
    }
    const options: BohaoOptions = {
      auto: true,
      update_prices: true,
      margin_pct: parseNumber(loadMargin()),
      // El coste que va a Bohao ya lleva IVA (el de cada línea): el agente no debe quitarlo ni sumarlo
      prices_with_iva: false,
      iva_rate: 0,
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
  await sincronizarConBohao(doc, lines, proveedor);
}
