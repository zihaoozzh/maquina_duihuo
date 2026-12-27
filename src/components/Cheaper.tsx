/**
 * «Dónde es más barato»: avisos sencillos (letra grande, pocas palabras) cuando el mismo producto
 * tiene precio en dos o más proveedores. Si no hay nada que comparar, no se muestra nada.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { cheaperElsewhere, type Comparison, type Doubt } from "../lib/compareSuppliers";
import { barcodeKey } from "../lib/ean";
import { formatEur as fmt, round } from "../lib/num";
import { t } from "../lib/i18n";
import { useComparisons } from "../lib/useCompare";
import Icon from "./Icon";

/** Euros con 2 decimales (los precios sin IVA calculados pueden tener más) */
const formatEur = (n: number) => fmt(round(n, 2));
const minus = (n: number) => `−${formatEur(n)}`;

/** Avisos de que el dato puede no ser exacto. */
export function DoubtNote({ doubts }: { doubts: Doubt[] }) {
  if (doubts.length === 0) return null;
  return (
    <p className="mt-2 flex gap-2 rounded-xl bg-amber-50 p-2 text-base text-amber-900">
      <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0" />
      <span>
        {doubts.includes("box")
          ? t("Revisa: la diferencia es muy grande. Puede que un precio sea por caja y el otro por unidad.")
          : t("Precio aproximado: un albarán traía el IVA incluido.")}
      </span>
    </p>
  );
}

/** Lista de proveedores de un producto, del más barato al más caro. */
function OfferList({ c }: { c: Comparison }) {
  const best = c.offers[0].price;
  return (
    <ul className="mt-2 divide-y divide-slate-100">
      {c.offers.map((o, i) => (
        <li key={o.docId} className="flex items-baseline justify-between gap-3 py-2">
          <span className={`min-w-0 flex-1 break-words text-lg leading-snug ${i === 0 ? "font-bold text-emerald-800" : "text-slate-800"}`}>
            {i === 0 && <Icon name="check" className="mr-1 inline h-5 w-5" />}
            {o.supplier}
          </span>
          <span className={`shrink-0 text-lg ${i === 0 ? "font-bold text-emerald-800" : "font-semibold"}`}>{formatEur(o.price)}</span>
          {i > 0 && <span className="w-20 shrink-0 text-right text-base text-red-700">+{formatEur(o.price - best)}</span>}
          {i === 0 && <span className="w-20 shrink-0" />}
        </li>
      ))}
    </ul>
  );
}

/** En «Escanear producto»: dónde es más barato este código. */
export function CheaperForCode({ code }: { code: string }) {
  const data = useComparisons();
  const key = barcodeKey(code);
  const c = data?.comparisons.find((x) => x.key === key);
  if (!c) return null;
  return (
    <div className="card bg-emerald-50 ring-emerald-200">
      <p className="text-base font-semibold text-emerald-900">{t("Más barato en")}</p>
      <p className="text-2xl font-bold leading-tight text-emerald-900">{c.offers[0].supplier}</p>
      <p className="mt-1 text-sm text-slate-600">{t("Precio por unidad, sin IVA, del último albarán de cada proveedor")}</p>
      <OfferList c={c} />
      <DoubtNote doubts={c.doubts} />
    </div>
  );
}

/** En un albarán: un solo aviso «Hay N productos más baratos en otro proveedor»; al tocarlo se ve cuáles. */
export function CheaperInDoc({ docId }: { docId: string }) {
  const data = useComparisons();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  const items = cheaperElsewhere(docId, data.lines, data.docs, data.comparisons);
  if (items.length === 0) return null;
  return (
    <div className="card bg-emerald-50 ring-emerald-200">
      <button type="button" data-cheaper-toggle className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-600 text-xl font-bold text-white">€</span>
        <span className="min-w-0 flex-1 text-lg font-bold leading-snug text-emerald-900">
          {items.length === 1 ? t("Hay 1 producto más barato en otro proveedor") : `${t("Productos más baratos en otro proveedor")}: ${items.length}`}
        </span>
        <Icon name="chevron" className={`h-6 w-6 shrink-0 text-emerald-800 transition ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <ul className="mt-3 space-y-2">
          {items.map((it) => (
            <li key={it.comparison.key} className="rounded-2xl bg-white p-3">
              <div className="text-lg font-semibold leading-snug">{it.comparison.name || it.comparison.ean}</div>
              <div className="mt-1 text-base text-slate-700">
                {t("Aquí")}: <b>{formatEur(it.paid)}</b>
              </div>
              <div className="text-lg font-bold text-emerald-800">
                {it.best.supplier}: {formatEur(it.best.price)} <span className="whitespace-nowrap">({minus(it.diff)})</span>
              </div>
              <DoubtNote doubts={it.comparison.doubts} />
            </li>
          ))}
          <li className="text-center text-sm text-slate-600">{t("Precio por unidad, sin IVA")}</li>
          {data.comparisons.length > items.length && (
            <li>
              <Link to="/mas-barato" className="btn-secondary w-full">
                {t("Dónde es más barato")}: {t("Ver todos").toLowerCase()} ({data.comparisons.length})
              </Link>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Pantalla «Dónde es más barato»: todos los productos que tienen precio en más de un proveedor. */
export function CheaperList() {
  const data = useComparisons();
  if (!data) return <div className="card text-slate-600">…</div>;
  if (data.comparisons.length === 0)
    return <p className="card text-lg text-slate-700">{t("Todavía no hay productos con precio en dos proveedores.")}</p>;
  return (
    <div className="space-y-3">
      <p className="px-1 text-base text-slate-600">{t("Precio por unidad, sin IVA, del último albarán de cada proveedor")}</p>
      {data.comparisons.map((c) => (
        <div key={c.key} className="card">
          <Link to={`/escanear?codigo=${encodeURIComponent(c.ean)}`} className="block">
            <div className="text-xl font-bold leading-snug">{c.name || c.ean}</div>
            <div className="text-lg text-emerald-800">
              {t("Más barato en")} <b>{c.offers[0].supplier}</b> <span className="whitespace-nowrap">({minus(c.saving)})</span>
            </div>
          </Link>
          <OfferList c={c} />
          <DoubtNote doubts={c.doubts} />
        </div>
      ))}
    </div>
  );
}
