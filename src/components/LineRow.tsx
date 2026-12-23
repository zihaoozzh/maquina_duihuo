/** Un producto del albarán en una fila: nombre, código, cuántas y precio. Se toca para comprobarlo o corregirlo. */
import type { DocLine } from "../lib/db";
import { formatEur, formatQty } from "../lib/num";
import { unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "./Icon";

/** `bohaoPvp`: precio de venta que tiene ahora ese producto en Bohao, si existe */
export default function LineRow({ line: l, pricing, bohaoPvp, onClick }: { line: DocLine; pricing: Pricing; bohaoPvp?: number | null; onClick: () => void }) {
  const diff = l.qty == null ? 0 : l.received - l.qty;
  return (
    <li>
      <button type="button" className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50" onClick={onClick}>
        {l.checkedAt ? (
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-white ${diff === 0 ? "bg-emerald-700" : "bg-amber-700"}`}>
            <Icon name={diff === 0 ? "check" : "alert"} />
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-lg font-semibold leading-snug text-slate-900">{l.description || "—"}</span>
          <span className="block truncate text-base text-slate-600">{l.ean || l.ref || t("Sin código")}</span>
          {l.checkedAt && diff !== 0 ? (
            <span className="block text-base font-bold text-amber-800">{diff < 0 ? `${t("Faltan")} ${formatQty(-diff)}` : `${t("Sobran")} ${formatQty(diff)}`}</span>
          ) : null}
          {l.salePrice != null && (
            <span className="block text-base font-semibold text-blue-700">
              {t("Precio de venta")}: {formatEur(l.salePrice)}
            </span>
          )}
          {bohaoPvp != null && (
            <span className="block text-base text-slate-600">
              {t("Ahora en Bohao")}: {bohaoPvp > 0 ? formatEur(bohaoPvp) : t("Sin precio")}
            </span>
          )}
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-2xl font-bold leading-tight text-slate-900">
            {formatQty(l.checkedAt ? l.received : l.qty)} <span className="text-base font-semibold text-slate-600">{t("uds")}</span>
          </span>
          <span className="block text-base text-slate-600">{formatEur(unitPrice(l, pricing))}</span>
        </span>
      </button>
    </li>
  );
}
