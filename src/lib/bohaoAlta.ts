/**
 * Alta de productos nuevos en Bohao al comprobar cada línea: si el producto no está en el catálogo de Bohao
 * (que mantiene el agente), se deja un trabajo «producto» en la cola. El agente lo crea al momento si la
 * escritura está activada en el PC de la caja; si no, lo descarta sin tocar nada.
 */
import { db, type DeliveryDoc, type DocLine } from "./db";
import { enqueueProduct, loadAltaAlComprobar, loadMargin } from "./bohao";
import { barcodeKey } from "./ean";
import { parseNumber } from "./num";
import { pricingOf, rateOf, unitPrice } from "./pricing";
import { listSuppliers } from "./suppliers";
import { supplierKey } from "./excelMapping";

const SENT_KEY = "bohao-alta-enviadas";
const sentSet = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
};

/** Llamar al confirmar una línea. Nunca lanza: el alta en Bohao no debe estorbar a la comprobación. */
export async function altaSiProcede(doc: DeliveryDoc, line: DocLine, salePrice: number | null): Promise<void> {
  try {
    if (!loadAltaAlComprobar()) return;
    const code = (line.ean || line.ref || "").trim();
    if (!code) return;
    const sent = sentSet();
    if (sent.has(line.id)) return;
    // Si el catálogo (de Bohao) ya lo tiene, no hay nada que crear
    if (line.ean && (await db.catalog.get(barcodeKey(line.ean)))) return;
    const pricing = pricingOf(doc);
    const mine = (await listSuppliers()).find((s) => supplierKey(s.name) === supplierKey(doc.supplier));
    await enqueueProduct(doc.id, {
      kind: "producto",
      line_id: line.id,
      ean: line.ean,
      ref: line.ref,
      description: line.description,
      unit: unitPrice(line, pricing),
      prices_with_iva: !!pricing.pricesWithIva,
      iva_rate: rateOf(pricing),
      margin_pct: parseNumber(loadMargin()),
      supplier_id: mine?.bohaoId ?? null,
      pvp: salePrice != null && salePrice > 0 ? salePrice : null,
    });
    sent.add(line.id);
    localStorage.setItem(SENT_KEY, JSON.stringify([...sent].slice(-2000)));
  } catch (e) {
    console.warn("Alta en Bohao no enviada", e);
  }
}
