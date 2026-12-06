/**
 * Exportar a Excel: un albarán (con lo recibido en 对货, útil para reclamar al proveedor)
 * o todo lo guardado como copia de seguridad.
 * La librería de Excel se carga solo al exportar, para que la app arranque rápido.
 */
import { db, type DeliveryDoc, type DocLine } from "./db";
import { t } from "./i18n";
import { withIva } from "./num";

/** Nombre de archivo sin caracteres raros */
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").trim() || "albaran";

const today = () => new Date().toISOString().slice(0, 10);

function lineRow(l: DocLine, pricesWithIva?: boolean, ivaRate?: number) {
  const diff = l.checkedAt && l.qty != null ? l.received - l.qty : null;
  return {
    [t("Código de barras")]: l.ean,
    [t("Referencia")]: l.ref,
    [t("Descripción")]: l.description,
    [t("Cantidad")]: l.qty,
    [t("Precio")]: l.price,
    [t("Precio unitario con IVA")]: withIva(l.price, pricesWithIva, ivaRate),
    [t("Dto %")]: l.discount,
    [t("Importe")]: l.total,
    [t("Recibido")]: l.checkedAt ? l.received : null,
    [t("Diferencia")]: diff,
    [t("Comprobado")]: l.checkedAt ? new Date(l.checkedAt).toLocaleString() : "",
    [t("Comprobado por")]: l.checkedBy ?? "",
  };
}

export async function exportDocToExcel(doc: DeliveryDoc, lines: DocLine[]): Promise<void> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const sheet = XLSX.utils.json_to_sheet(lines.map((l) => lineRow(l, doc.pricesWithIva, doc.ivaRate)));
  XLSX.utils.book_append_sheet(wb, sheet, t("Albarán").slice(0, 31));
  XLSX.writeFile(wb, `${safe([doc.supplier, doc.number, doc.date].filter(Boolean).join(" "))}.xlsx`);
}

/** Copia de seguridad: todos los albaranes, sus líneas y los productos de la caja. */
export async function exportAllToExcel(): Promise<void> {
  const XLSX = await import("xlsx");
  const [docs, lines, catalog] = await Promise.all([db.docs.toArray(), db.lines.toArray(), db.catalog.toArray()]);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      docs.map((d) => ({
        id: d.id,
        [t("Proveedor")]: d.supplier,
        [t("Número")]: d.number,
        [t("Fecha")]: d.date,
        [t("Total")]: d.total,
        [t("los precios ya llevan IVA")]: d.pricesWithIva ? "✓" : "",
        [t("Archivo")]: d.fileName,
      })),
    ),
    "docs",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      lines
        .sort((a, b) => a.docId.localeCompare(b.docId) || a.pos - b.pos)
        .map((l) => {
          const d = byId.get(l.docId);
          return { doc_id: l.docId, [t("Proveedor")]: d?.supplier ?? "", [t("Número")]: d?.number ?? "", ...lineRow(l, d?.pricesWithIva, d?.ivaRate) };
        }),
    ),
    "lines",
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catalog), "catalog");
  XLSX.writeFile(wb, `duihuo-copia-${today()}.xlsx`);
}
