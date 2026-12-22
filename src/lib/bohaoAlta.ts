/**
 * Alta automática de productos nuevos en Bohao (al subir el albarán o al comprobar la línea): si el producto no está en el catálogo de Bohao
 * (que mantiene el agente), se deja un trabajo «producto» en la cola. El agente lo crea al momento si la
 * escritura está activada en el PC de la caja; si no, lo descarta sin tocar nada.
 */
import { db, type DeliveryDoc, type DocLine } from "./db";
import { bestBohaoSupplier, enqueuePriceChange, enqueueProduct, lineasConPrecioEnviado, loadBohaoSuppliers, loadMargin } from "./bohao";
import { barcodeKey, unitBarcode } from "./ean";
import { parseNumber } from "./num";
import { pricingOf, rateOf, unitPrice } from "./pricing";
import { createSupplier, listSuppliers, setBohaoLink } from "./suppliers";
import { supplierKey } from "./excelMapping";

const SENT_KEY = "bohao-alta-enviadas";
const sentSet = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
};

/** Solo los albaranes subidos desde que se activó el envío automático (los antiguos ya se metieron a mano en Bohao). */
export const AUTO_DESDE = Date.parse("2026-12-12T20:20:00Z");
/** (o aquellos para los que se ha elegido proveedor de Bohao a mano: eso los apunta al envío automático) */
export const esAlbaranNuevo = (doc: DeliveryDoc) => doc.createdAt >= AUTO_DESDE || doc.bohaoId != null;

/** Código con el que Bohao conoce la línea: el suyo o, si el albarán trae el de la caja grande, el de la unidad. null = no está. */
async function codigoEnBohao(line: DocLine): Promise<string | null> {
  if (!line.ean) return null;
  if (await db.catalog.get(barcodeKey(line.ean))) return line.ean;
  const unidad = unitBarcode(line.ean);
  return unidad && (await db.catalog.get(barcodeKey(unidad))) ? unidad : null;
}

/** Proveedor de Bohao (EmpresaID) del albarán: el enlazado en «Mis proveedores» o, si no hay, el que se parece
 *  sin dudas (nombre igual o único parecido), que además se deja enlazado para los próximos albaranes. */
export async function resolverProveedor(doc: DeliveryDoc): Promise<number | null> {
  if (doc.bohaoId != null) return doc.bohaoId; // elegido para este albarán
  const key = supplierKey(doc.supplier);
  const mine = (await listSuppliers()).find((s) => supplierKey(s.name) === key);
  if (mine?.bohaoId != null) return mine.bohaoId;
  if (!key) return null;
  const best = bestBohaoSupplier(doc.supplier, await loadBohaoSuppliers().catch(() => []));
  if (!best) return null;
  try {
    const s = mine ?? (await createSupplier(doc.supplier), (await listSuppliers()).find((x) => supplierKey(x.name) === key));
    if (s) await setBohaoLink(s, { id: best.id, name: best.name || best.nameCn });
  } catch (e) {
    console.warn("No se pudo recordar el proveedor de Bohao", e);
  }
  return best.id;
}

/**
 * Llamar tras editar un albarán: cada línea cuyo precio o descuento ha cambiado deja un trabajo «precio» para que el agente
 * ponga el coste nuevo en Bohao (solo albaranes del envío automático). Nunca lanza.
 */
export async function enviarCambiosDePrecio(doc: DeliveryDoc, antes: DocLine[], despues: { id?: string; ean: string; ref: string; price: number | null; discount: number | null; total: number | null; salePrice?: number | null }[]): Promise<void> {
  try {
    if (!esAlbaranNuevo(doc)) return;
    const pricing = pricingOf(doc);
    const prev = new Map(antes.map((l) => [l.id, l]));
    for (const l of despues) {
      const old = l.id ? prev.get(l.id) : undefined;
      if (!old || (!l.ean && !l.ref)) continue;
      const buyChanged = (old.price ?? null) !== (l.price ?? null) || (old.discount ?? null) !== (l.discount ?? null);
      const sellChanged = (l.salePrice ?? null) !== (old.salePrice ?? null) && l.salePrice != null && l.salePrice > 0;
      if (!buyChanged && !sellChanged) continue;
      const unit = buyChanged ? unitPrice({ qty: null, price: l.price, discount: l.discount, total: l.total }, pricing) : null;
      const compra = unit != null && unit > 0 ? unit : undefined;
      const venta = sellChanged ? (l.salePrice as number) : undefined;
      if (compra == null && venta == null) continue;
      await enqueuePriceChange(doc.id, { kind: "precio", line_id: old.id, ean: l.ean, ref: l.ref, prices_with_iva: !!pricing.pricesWithIva, iva_rate: rateOf(pricing), ...(compra != null ? { unit: compra } : {}), ...(venta != null ? { pvp: venta } : {}) });
    }
  } catch (e) {
    console.warn("Cambio de precio no enviado a Bohao", e);
  }
}

/** El precio de compra solo se manda recién subido el albarán: abrir uno viejo no debe pisar en Bohao un precio más nuevo. */
const PRECIO_RECIENTE_MS = 24 * 60 * 60 * 1000;
/** Albaranes ya mirados en esta sesión (la pantalla llama muchas veces mientras se comprueba) */
const preciosMirados = new Set<string>();

/**
 * Al subir un albarán: el precio de compra (单价) de cada línea cuyo producto YA existe en Bohao se manda ya, sin esperar a la
 * comprobación. Los productos nuevos se crean con su coste por `altaSiProcede`. Lo ya enviado se mira en la cola compartida, así
 * que otro móvil no lo repite. Nunca lanza.
 */
export async function enviarPreciosAlSubir(doc: DeliveryDoc, lines: DocLine[]): Promise<void> {
  if (!esAlbaranNuevo(doc) || Date.now() - doc.createdAt > PRECIO_RECIENTE_MS || preciosMirados.has(doc.id)) return;
  preciosMirados.add(doc.id);
  try {
    const pricing = pricingOf(doc);
    const enviadas = await lineasConPrecioEnviado(doc.id);
    for (const l of lines) {
      if (enviadas.has(l.id)) continue;
      const unit = unitPrice(l, pricing);
      if (unit == null || unit <= 0) continue;
      const ean = await codigoEnBohao(l);
      if (!ean) continue; // nuevo: lo crea altaSiProcede
      await enqueuePriceChange(doc.id, { kind: "precio", line_id: l.id, ean, ref: l.ref, unit, prices_with_iva: !!pricing.pricesWithIva, iva_rate: rateOf(pricing) });
    }
  } catch (e) {
    preciosMirados.delete(doc.id); // sin conexión: se vuelve a intentar
    console.warn("Precios no enviados a Bohao", e);
  }
}

/** Llamar al confirmar una línea con un precio de venta distinto del que tenía: el agente lo pone como PVP en Bohao (si el producto existe).
 *  También en los albaranes antiguos: es un precio escrito ahora y no toca el stock. */
export async function enviarPvpDeLinea(doc: DeliveryDoc, line: DocLine, salePrice: number | null): Promise<void> {
  try {
    if (salePrice == null || salePrice <= 0 || salePrice === (line.salePrice ?? null)) return;
    if (!line.ean && !line.ref) return;
    const pricing = pricingOf(doc);
    await enqueuePriceChange(doc.id, { kind: "precio", line_id: line.id, ean: (await codigoEnBohao(line)) ?? line.ean, ref: line.ref, prices_with_iva: !!pricing.pricesWithIva, iva_rate: rateOf(pricing), pvp: salePrice });
  } catch (e) {
    console.warn("PVP no enviado a Bohao", e);
  }
}

/** Llamar al confirmar una línea. Nunca lanza: el alta en Bohao no debe estorbar a la comprobación.
 *  En los albaranes antiguos (sin envío automático) solo se crea lo que se confirma con precio de venta: nunca a 0. */
export async function altaSiProcede(doc: DeliveryDoc, line: DocLine, salePrice: number | null): Promise<void> {
  try {
    const antiguo = !esAlbaranNuevo(doc);
    if (antiguo && !(salePrice != null && salePrice > 0)) return;
    const code = (line.ean || line.ref || "").trim();
    if (!code) return;
    const sent = sentSet();
    if (sent.has(line.id)) return;
    // Si el catálogo (de Bohao) ya lo tiene, no hay nada que crear
    if (await codigoEnBohao(line)) return;
    const pricing = pricingOf(doc);
    const supplierId = await resolverProveedor(doc);
    await enqueueProduct(doc.id, {
      kind: "producto",
      line_id: line.id,
      ean: line.ean,
      ref: line.ref,
      description: line.description,
      unit: unitPrice(line, pricing), // 单价: precio de lista, sin descuento y sin IVA añadido
      // En los antiguos siempre hay PVP escrito, así que esto solo decide el coste: el del albarán, sin quitarle el IVA
      prices_with_iva: !antiguo && !!pricing.pricesWithIva,
      iva_rate: rateOf(pricing),
      margin_pct: parseNumber(loadMargin()),
      supplier_id: supplierId,
      pvp: salePrice != null && salePrice > 0 ? salePrice : null,
    });
    sent.add(line.id);
    localStorage.setItem(SENT_KEY, JSON.stringify([...sent].slice(-2000)));
  } catch (e) {
    console.warn("Alta en Bohao no enviada", e);
  }
}
