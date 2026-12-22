/** 对货: ventana que sale al escanear un producto del albarán. Pregunta cuántas han llegado. */
import { useEffect, useRef, useState } from "react";
import { db, type DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pickLastSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "./Icon";

interface Props {
  line: DocLine;
  /** Ajustes de precios del albarán (IVA y descuento) */
  pricing: Pricing;
  /** Lo que hay ahora en Bohao para este producto (catálogo sincronizado), si existe */
  bohao?: CatalogProduct | null;
  onConfirm: (received: number, salePrice: number | null) => void;
  onUncheck: () => void;
  onClose: () => void;
}

export default function CheckSheet({ line, pricing, bohao, onConfirm, onUncheck, onClose }: Props) {
  const initial = line.checkedAt ? line.received : (line.qty ?? 1);
  const [value, setValue] = useState(String(initial).replace(".", ","));
  // Lo que escribe la persona; null = no ha tocado el precio de venta
  const [typedPvp, setTypedPvp] = useState<string | null>(null);
  // Último precio de venta de este producto en otros albaranes (se precarga si ni esta línea ni Bohao tienen)
  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ref = line.ref.trim().toLowerCase();
      const same = (await db.lines.toArray()).filter((l) => l.id !== line.id && l.salePrice != null && ((line.key !== "" && l.key === line.key) || (ref !== "" && l.ref.trim().toLowerCase() === ref)));
      if (!same.length) return;
      const docs = await db.docs.bulkGet([...new Set(same.map((l) => l.docId))]);
      const created = new Map(docs.filter((d) => d).map((d) => [d!.id, d!.createdAt]));
      const v = pickLastSalePrice(same.map((l) => ({ salePrice: l.salePrice, when: l.checkedAt ?? created.get(l.docId) ?? 0 })));
      if (!cancelled && v != null) setLast(v);
    })().catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [line.id, line.key, line.ref]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.select();
  }, []);

  const n = parseNumber(value);
  const valid = n != null && n >= 0;
  const pvp = typedPvp ?? String(pvpInicial(line.salePrice, bohao?.pvp, last) ?? "").replace(".", ",");
  // Enseñar el precio de Bohao no es escribirlo: sin tocarlo, no se guarda ni se manda
  const soloDeBohao = typedPvp == null && line.salePrice == null && !!bohao?.pvp && bohao.pvp > 0;
  const pvpParsed = parseSalePrice(pvp);
  const pvpOk = pvpParsed.ok;
  const diff = valid && line.qty != null ? n - line.qty : 0;
  const step = (d: number) => setValue(String(Math.max(0, (n ?? 0) + d)).replace(".", ","));

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={line.description || t("Comprobar mercancía")}
        className="w-full max-h-[100dvh] max-w-3xl overflow-y-auto space-y-3 rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && pvpParsed.ok) onConfirm(n, soloDeBohao ? null : pvpParsed.value);
        }}
      >
        <div className="mx-auto -mt-2 h-1.5 w-10 rounded-full bg-slate-200" />
        <div>
          <div className="text-xl font-bold">{line.description || "—"}</div>
          <div className="font-mono text-sm text-slate-600">
            {line.ean || t("Sin código")} {line.ref && `· ${line.ref}`}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="rounded-2xl bg-slate-50 p-2">
            <div className="text-sm font-semibold text-slate-600">{t("Precio")}</div>
            <div className="text-2xl font-bold text-blue-700">{formatEur(unitPrice(line, pricing))}</div>
            {line.discount ? (
              <div className="text-sm text-slate-600">
                {t("Dto %")}: {line.discount}
              </div>
            ) : null}
          </div>
          <div className="rounded-2xl bg-slate-50 p-2">
            <div className="text-sm font-semibold text-slate-600">{t("Cantidad en el albarán")}</div>
            <div className="text-2xl font-bold">{formatQty(line.qty)}</div>
          </div>
        </div>

        <label className="block">
          <span className="label">{t("¿Cuántas han llegado?")}</span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label={t("Una menos")} className="btn-secondary w-14 text-2xl" onClick={() => step(-1)}>
              −
            </button>
            <input
              ref={inputRef}
              aria-label={t("¿Cuántas han llegado?")}
              className="input text-center text-3xl font-bold"
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <button type="button" aria-label={t("Una más")} className="btn-secondary w-14 text-2xl" onClick={() => step(1)}>
              +
            </button>
          </div>
        </label>
        {valid && line.qty != null && diff !== 0 && (
          <p className={`text-center font-semibold ${diff < 0 ? "text-red-600" : "text-amber-700"}`}>
            {diff < 0 ? `${t("Faltan")} ${formatQty(-diff)}` : `${t("Sobran")} ${formatQty(diff)}`}
          </p>
        )}

        <label className="block">
          <span className="label">{t("Precio de venta (€)")}</span>
          <input
            aria-label={t("Precio de venta (€)")}
            className={`input text-lg ${pvpOk ? "" : "border-red-500"}`}
            inputMode="decimal"
            placeholder={t("Opcional")}
            value={pvp}
            onChange={(e) => setTypedPvp(e.target.value)}
          />
          {!pvpOk && <span role="alert" className="mt-1 block text-base font-semibold text-red-700">{t("Escribe un precio válido, por ejemplo 3,50, o déjalo vacío.")}</span>}
          {bohao && (bohao.pvp != null || bohao.cost != null) && (
            <span className="mt-1 block text-base font-semibold text-blue-700">
              {t("Ahora en Bohao")}: {bohao.pvp != null && <>{t("PVP")} {bohao.pvp > 0 ? formatEur(bohao.pvp) : t("Sin precio")}</>}
              {bohao.pvp != null && bohao.cost != null && " · "}
              {bohao.cost != null && <>{t("Coste")} {formatEur(bohao.cost)}</>}
            </span>
          )}
          {pvpOk && last != null && <span className="mt-1 block text-sm text-slate-600">{t("Último precio de venta")}: {formatEur(last)}</span>}
        </label>

        <div className="flex gap-2">
          <button type="button" className="btn-secondary flex-1" onClick={onClose}>
            {t("Cancelar")}
          </button>
          <button type="submit" className="btn-primary flex-[2] py-4 text-lg" disabled={!valid || !pvpOk}>
            <Icon name="check" /> {t("Aceptar")}
          </button>
        </div>
        {line.checkedAt ? (
          <button type="button" className="min-h-11 w-full text-base font-semibold text-slate-700 underline" onClick={onUncheck}>
            {t("Quitar la marca de comprobado")}
          </button>
        ) : null}
      </form>
    </div>
  );
}
