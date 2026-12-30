/** Mensaje para el proveedor con lo que no ha llegado igual que en el albarán. */
import type { DeliveryDoc, DocLine } from "./db";
import { formatDate, formatQty } from "./num";
import { t } from "./i18n";
import { isReturn } from "./returns";

export const isDiff = (l: Pick<DocLine, "qty" | "received"> & { price?: number | null }) => l.qty != null && !isReturn(l) && l.received !== l.qty;

export function shortageText(doc: Pick<DeliveryDoc, "supplier" | "number" | "date">, lines: (Pick<DocLine, "description" | "ean" | "ref" | "qty" | "received"> & { price?: number | null })[]): string {
  const head = [`${t("Albarán")} ${doc.number}`.trim(), doc.supplier, formatDate(doc.date)].filter(Boolean).join(" · ");
  const rows = lines.filter(isDiff).map((l) => {
    const d = l.received - (l.qty ?? 0);
    const name = [l.description, l.ean || l.ref].filter(Boolean).join(" · ");
    return `- ${name}: ${d < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(d))} (${t("en el albarán")} ${formatQty(l.qty)}, ${t("han llegado")} ${formatQty(l.received)})`;
  });
  return [head, t("Hemos comprobado la mercancía y no coincide:"), ...rows].join("\n");
}

/** Abre «Compartir» del móvil (WeChat, WhatsApp…). Sin él, copia el texto. */
export async function sendShortage(text: string): Promise<"compartido" | "copiado" | "nada"> {
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return "compartido";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "nada"; // lo ha cerrado la persona
    }
  }
  await navigator.clipboard.writeText(text);
  return "copiado";
}
