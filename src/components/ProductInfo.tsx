import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { catalogProduct, db, findLinesByCode } from "../lib/db";
import { formatEur, formatQty } from "../lib/num";
import { pricingOf, unitPrice, withVat, withoutVat } from "../lib/pricing";
import { t } from "../lib/i18n";
import CambiarPrecio from "./CambiarPrecio";
import { CheaperForCode } from "./Cheaper";

/** Todo lo que se sabe de un código: producto de la caja + líneas de albaranes. */
export default function ProductInfo({ code, onEditing }: { code: string; onEditing?: (editing: boolean) => void }) {
  const product = useLiveQuery(() => catalogProduct(code), [code]);
  const lines = useLiveQuery(() => findLinesByCode(code), [code]);
  // Muchas tiendas no tienen los productos de la caja en la app: ahí este aviso saldría siempre y no dice nada
  const hasCatalog = useLiveQuery(async () => (await db.catalog.count()) > 0, []);
  if (lines === undefined) return <div className="card text-slate-600">…</div>;

  const latest = lines[0];
  const name = product?.name || latest?.description || "";
  // El coste es el precio unitario del último albarán según sus ajustes (descuento aplicado o no)
  const latestPricing = pricingOf(latest?.doc);
  const lastCost = (latest ? unitPrice(latest, latestPricing) : null) ?? product?.cost ?? null;
  // Si el albarán lleva el IVA incluido, el coste sin IVA es el precio entre (1 + IVA)
  const costNoIva = latest ? withoutVat(lastCost, latestPricing) : lastCost;
  const margin = product?.pvp && costNoIva ? ((product.pvp / 1.21 - costNoIva) / costNoIva) * 100 : null;

  return (
    <div className="space-y-3">
      <div className="card">
        <div className="font-mono text-sm text-slate-600">{code}</div>
        <div className="text-xl font-bold">{name || "—"}</div>
        {product ? (
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <Stat label={t("PVP")} value={product.pvp ? formatEur(product.pvp) : t("Sin precio")} strong />
            <Stat label={t("Último coste")} value={formatEur(lastCost)} />
            <Stat label={t("Stock")} value={formatQty(product.stock)} />
          </div>
        ) : (
          <>
            {latest && (
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <Stat label={t("Último coste")} value={formatEur(lastCost)} strong />
                <Stat label={t("Cantidad")} value={formatQty(latest.qty)} />
              </div>
            )}
            {hasCatalog && <p className="mt-2 text-sm text-amber-700">{t("No está en los productos de la caja.")}</p>}
          </>
        )}
        {product && <CambiarPrecio key={product.key} product={product} onEditing={onEditing} />}
        {margin != null && (
          <p className="mt-2 text-sm text-slate-600">
            {t("Margen")}: {margin.toFixed(0)}% ({t("PVP sin IVA 21%")})
          </p>
        )}
      </div>

      <CheaperForCode code={code} />

      {(lastCost != null || product?.pvp != null) && (
        <div className="card">
          <h3 className="mb-2 font-bold">{t("Precios con IVA")} (21%)</h3>
          <div className="grid grid-cols-2 gap-2 text-center">
            <Stat label={t("Último coste con IVA")} value={formatEur(latest ? withVat(lastCost, latestPricing) : withVat(lastCost, {}))} />
            <Stat label={t("PVP con IVA")} value={formatEur(product?.pvp ?? null)} strong />
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {t("Coste sin IVA")}: {formatEur(costNoIva)} · {t("PVP sin IVA")}:{" "}
            {formatEur(product?.pvp ? Math.round((product.pvp / 1.21) * 100) / 100 : null)}
          </p>
        </div>
      )}

      <div className="card">
        <h3 className="mb-2 font-bold">{t("En albaranes")}</h3>
        {lines.length === 0 ? (
          <p className="text-slate-600">{t("No aparece en ningún albarán.")}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lines.map((l) => (
              <li key={l.id} className="py-2">
                <Link to={`/albaranes/${l.docId}`} className="block">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-semibold">{l.doc?.supplier || "—"}</span>
                    <span className="shrink-0 text-sm text-slate-600">{l.doc?.date || ""}</span>
                  </div>
                  <div className="text-sm text-slate-600">{l.description}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                    <span>
                      {t("Cantidad")}: <b>{formatQty(l.qty)}</b>
                    </span>
                    <span>
                      {t("Precio")}: <b>{formatEur(unitPrice(l, pricingOf(l.doc)))}</b>
                    </span>
                    {l.discount ? <span>{t("Dto %")}: {l.discount}</span> : null}
                    <span>
                      {t("Importe")}: {formatEur(l.total)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-2xl bg-slate-50 p-2">
      <div className="text-sm font-semibold text-slate-600">{label}</div>
      <div className={strong ? "text-xl font-bold text-blue-700" : "text-lg font-semibold"}>{value}</div>
    </div>
  );
}
