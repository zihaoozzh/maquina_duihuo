/** Un producto del albarán en una fila: nombre, código, y cuántas. Los precios salen al tocarlo. Se toca para comprobarlo o corregirlo. */
import type { DocLine } from "../lib/db";
import { formatEur, formatQty } from "../lib/num";
import { t } from "../lib/i18n";
import { isReturn } from "../lib/returns";
import Icon from "./Icon";

export default function LineRow({ line: l, onClick }: { line: DocLine; onClick: () => void }) {
  if (isReturn(l))
    return (
      <li className="flex min-h-[72px] items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-lg font-semibold leading-snug text-slate-900">{l.description || "—"}</span>
          <span className="block truncate text-base text-slate-600">{l.ean || l.ref || t("Sin código")}</span>
        </span>
        <span className="shrink-0 text-2xl font-bold leading-tight text-slate-900">{(l.qty ?? 0) < 0 ? formatQty(l.qty) : formatEur(l.price)}</span>
      </li>
    );
  const diff = l.qty == null ? 0 : l.received - l.qty;
  return (
    <li>
      <button type="button" className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50" onClick={onClick}>
        {l.checkedAt && diff === 0 ? <Icon name="check" className="h-7 w-7 shrink-0 text-emerald-700" /> : null}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-lg font-semibold leading-snug text-slate-900">{l.description || "—"}</span>
          <span className="block truncate text-base text-slate-600">{l.ean || l.ref || t("Sin código")}</span>
          {l.checkedAt && diff !== 0 ? (
            <span className="block text-base font-bold text-amber-800">{diff < 0 ? `${t("Faltan")} ${formatQty(-diff)}` : `${t("Sobran")} ${formatQty(diff)}`}</span>
          ) : null}
          {l.checkedAt && l.salePrice != null && (
            <span className="block text-base font-semibold text-blue-700">
              {t("Se vende a")} {formatEur(l.salePrice)}
            </span>
          )}
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-2xl font-bold leading-tight text-slate-900">
            {formatQty(l.checkedAt ? l.received : l.qty)}
          </span>
        </span>
      </button>
    </li>
  );
}
