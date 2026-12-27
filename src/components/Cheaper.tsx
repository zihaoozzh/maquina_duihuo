/**
 * «Dónde es más barato»: avisos sencillos (letra grande, pocas palabras) cuando el mismo producto
 * tiene precio en dos o más proveedores. Si no hay nada que comparar, no se muestra nada.
 */
import { useState, type ReactNode } from "react";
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

/** Una línea tranquila que se abre al tocarla: los precios de compra no se ven sin pedirlos (puede haber clientes delante) */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="overflow-hidden rounded-2xl bg-white">
      <button type="button" className="flex min-h-15 w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="min-w-0 flex-1 text-lg font-semibold leading-snug text-emerald-800">{title}</span>
        <Icon name="chevron" className={`h-6 w-6 shrink-0 text-slate-400 transition ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && <div className="space-y-2 px-4 pb-4">{children}</div>}
    </section>
  );
}

/** En «Ver un precio»: dónde es más barato este código. */
export function CheaperForCode({ code }: { code: string }) {
  const data = useComparisons();
  const key = barcodeKey(code);
  const c = data?.comparisons.find((x) => x.key === key);
  if (!c) return null;
  return (
    <Fold title={`${t("Más barato en")} ${c.offers[0].supplier}`}>
      <OfferList c={c} />
      <DoubtNote doubts={c.doubts} />
      <p className="text-base text-slate-600">{t("Precio por unidad, sin IVA, del último albarán de cada proveedor")}</p>
    </Fold>
  );
}

/** En un albarán terminado: una sola línea; al tocarla se ve qué productos. */
export function CheaperInDoc({ docId }: { docId: string }) {
  const data = useComparisons();
  if (!data) return null;
  const items = cheaperElsewhere(docId, data.lines, data.docs, data.comparisons);
  if (items.length === 0) return null;
  return (
    <Fold title={items.length === 1 ? t("Hay 1 producto más barato en otro proveedor") : `${t("Productos más baratos en otro proveedor")}: ${items.length}`}>
      <ul className="divide-y divide-slate-100">
        {items.map((it) => (
          <li key={it.comparison.key} className="py-3 first:pt-0">
            <div className="text-lg font-semibold leading-snug">{it.comparison.name || it.comparison.ean}</div>
            <div className="text-lg text-slate-700">
              {t("Aquí")}: {formatEur(it.paid)}
            </div>
            <div className="text-lg font-bold text-emerald-800">
              {it.best.supplier}: {formatEur(it.best.price)} <span className="whitespace-nowrap">({minus(it.diff)})</span>
            </div>
            <DoubtNote doubts={it.comparison.doubts} />
          </li>
        ))}
      </ul>
      <p className="text-base text-slate-600">{t("Precio por unidad, sin IVA")}</p>
      {data.comparisons.length > items.length && (
        <Link to="/mas-barato" className="btn-text">
          {t("Ver todos")} ({data.comparisons.length})
        </Link>
      )}
    </Fold>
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
