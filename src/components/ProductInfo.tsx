import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useRef } from "react";
import { say } from "../lib/voice";
import { catalogProduct, findLinesByCode } from "../lib/db";
import { formatDate, formatEur, formatQty } from "../lib/num";
import { pricingOf, unitPrice, withVat, withoutVat } from "../lib/pricing";
import { costLabel, t } from "../lib/i18n";
import CambiarPrecio from "./CambiarPrecio";
import MoreOptions from "./MoreOptions";

/** Todo lo que se sabe de un código: producto de la caja + líneas de albaranes. */
export default function ProductInfo({ code, onEditing }: { code: string; onEditing?: (editing: boolean) => void }) {
  const product = useLiveQuery(() => catalogProduct(code), [code]);
  const lines = useLiveQuery(() => findLinesByCode(code), [code]);
  // El precio de venta se dice en voz alta una vez por producto (el de compra nunca: puede haber clientes delante)
  const said = useRef("");
  useEffect(() => {
    if (!product?.pvp || said.current === code) return;
    said.current = code;
    say(formatEur(product.pvp));
  }, [code, product]);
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
      <div className="card space-y-3">
        <div>
          <div className="text-2xl font-bold leading-snug">{name || t("No conozco este producto")}</div>
          <div className="text-base text-slate-600">{code}</div>
        </div>
        {product && (
          <div className="rounded-2xl bg-blue-50 px-3 py-4 text-center">
            <div className="text-base font-semibold text-slate-700">{t("Se vende a")}</div>
            <div className="text-6xl font-extrabold leading-tight text-blue-800">{product.pvp ? formatEur(product.pvp) : t("Sin precio")}</div>
          </div>
        )}
        {product && <CambiarPrecio key={product.key} product={product} onEditing={onEditing} />}
        {(product || latest) && (
          <div className="grid grid-cols-2 gap-2 text-center">
            <Stat label={t("Último coste")} value={formatEur(lastCost)} />
            <Stat label={product ? t("Stock") : t("Cantidad")} value={formatQty(product ? product.stock : latest!.qty)} />
          </div>
        )}
        {!product && <p className="text-base font-semibold text-amber-800">{t("No está en los productos de la caja.")}</p>}
      </div>

      {(lastCost != null || product?.pvp != null) && (
        <MoreOptions title="Ver IVA y margen">
          <dl className="space-y-2 text-base">
            <Pair label={t("Último coste con IVA")} value={formatEur(latest ? withVat(lastCost, latestPricing) : withVat(lastCost, {}))} />
            <Pair label={t("Coste sin IVA")} value={formatEur(costNoIva)} />
            <Pair label={t("PVP sin IVA")} value={formatEur(product?.pvp ? Math.round((product.pvp / 1.21) * 100) / 100 : null)} />
            {margin != null && <Pair label={t("Margen")} value={`${margin.toFixed(0)}%`} />}
          </dl>
        </MoreOptions>
      )}

      <MoreOptions title="En qué albaranes está">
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-slate-50 p-2">
      <div className="text-sm font-semibold text-slate-600">{label}</div>
      <div className="text-xl font-bold">{value}</div>
    </div>
  );
}
