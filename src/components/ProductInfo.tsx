import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef, type ReactNode } from "react";
import { say } from "../lib/voice";
import { catalogProduct, db, findLinesByCode } from "../lib/db";
import { formatDate, formatEur, formatQty } from "../lib/num";
import { linePricing, pricingOf, unitPrice, withVat, withoutVat } from "../lib/pricing";
import { costLabel, t } from "../lib/i18n";
import CambiarPrecio from "./CambiarPrecio";
import MoreOptions from "./MoreOptions";
import { CheaperForCode } from "./Cheaper";

/** Todo lo que se sabe de un código: producto de la caja + líneas de albaranes. `children`: botón que va antes de los detalles. */
export default function ProductInfo({ code, children }: { code: string; children?: ReactNode }) {
  const product = useLiveQuery(async () => (await catalogProduct(code)) ?? null, [code]);
  const lines = useLiveQuery(() => findLinesByCode(code), [code]);
  // Muchas tiendas no tienen los productos de la caja en la app: ahí este aviso saldría siempre y no dice nada
  const hasCatalog = useLiveQuery(async () => (await db.catalog.count()) > 0, []);
  // El precio de venta se dice en voz alta una vez por producto (el de compra nunca: puede haber clientes delante)
  const said = useRef("");
  // Tiendas sin los productos de la caja: el precio de venta que se puso al comprobar la mercancía
  const ownPvp = product === null ? (lines?.find((l) => l.salePrice)?.salePrice ?? null) : null;
  const spoken = product?.pvp || ownPvp;
  useEffect(() => {
    if (!spoken || said.current === code) return;
    said.current = code;
    say(formatEur(spoken));
  }, [code, spoken]);
  if (lines === undefined) return <div className="card text-slate-600">…</div>;

  const latest = lines[0];
  const name = product?.name || latest?.description || "";
  // El coste es el precio unitario del último albarán según sus ajustes (descuento aplicado o no)
  const latestPricing = linePricing(latest ?? {}, pricingOf(latest?.doc));
  const lastCost = (latest ? unitPrice(latest, latestPricing) : null) ?? product?.cost ?? null;
  // Si el albarán lleva el IVA incluido, el coste sin IVA es el precio entre (1 + IVA)
  const costNoIva = latest ? withoutVat(lastCost, latestPricing) : lastCost;
  const margin = product?.pvp && costNoIva ? ((product.pvp / 1.21 - costNoIva) / costNoIva) * 100 : null;

  return (
    <div className="space-y-3">
      <div className="card space-y-3">
        <div>
          <div className="text-2xl font-bold leading-snug">{name || t("No conozco este producto")}</div>
          <div className="text-base text-slate-600">{code}</div>
        </div>
        {(product || ownPvp) && (
          <div className="py-3 text-center">
            <div className="text-lg text-slate-600">{t("Se vende a")}</div>
            <div className="text-[min(4.5rem,19vw)] font-extrabold leading-tight text-slate-900">{spoken ? formatEur(spoken) : t("Sin precio")}</div>
          </div>
        )}
        {product && <CambiarPrecio key={product.key} product={product} />}
        {!product && hasCatalog && <p className="text-base font-semibold text-amber-800">{t("No está en los productos de la caja.")}</p>}
      </div>

      {children}
      <CheaperForCode code={code} />

      {(product || latest) && (
        <MoreOptions title="Más detalles">
          <dl className="space-y-3 text-lg">
            <Pair label={t("Último coste")} value={formatEur(lastCost)} />
            <Pair label={product ? t("Stock") : t("Cantidad")} value={formatQty(product ? product.stock : latest!.qty)} />

            <Pair label={t("Último coste con IVA")} value={formatEur(latest ? withVat(lastCost, latestPricing) : withVat(lastCost, {}))} />
            <Pair label={t("Coste sin IVA")} value={formatEur(costNoIva)} />
            <Pair label={t("PVP sin IVA")} value={formatEur(product?.pvp ? Math.round((product.pvp / 1.21) * 100) / 100 : null)} />
            {margin != null && <Pair label={t("Margen")} value={`${margin.toFixed(0)}%`} />}
          </dl>
          <h2 className="pt-3 text-lg font-bold">{t("En qué albaranes está")}</h2>
        {lines.length === 0 ? (
          <p className="text-slate-600">{t("No aparece en ningún albarán.")}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lines.map((l) => (
              <li key={l.id} className="py-2">
                <Link to={`/albaranes/${l.docId}`} className="block">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-semibold">{l.doc?.supplier || "—"}</span>
                    <span className="shrink-0 text-sm text-slate-600">{formatDate(l.doc?.date ?? "")}</span>
                  </div>
                  <div className="text-sm text-slate-600">{l.description}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-sm">
                    <span>
                      {t("Cantidad")}: <b>{formatQty(l.qty)}</b>
                    </span>
                    <span>
                      {costLabel()}: <b>{formatEur(unitPrice(l, pricingOf(l.doc)))}</b>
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
        </MoreOptions>
      )}
    </div>
  );
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-600">{label}</dt>
      <dd className="font-bold">{value}</dd>
    </div>
  );
}
