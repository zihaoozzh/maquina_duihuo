/** 对货: ventana que sale al escanear un producto del albarán. Pregunta cuántas han llegado. */
import { useEffect, useState } from "react";
import { db, type DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pickLastSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { useBackToClose } from "../lib/backToClose";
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
  useBackToClose(onClose);
  const initial = line.checkedAt ? line.received : (line.qty ?? 1);
  const [value, setValue] = useState(String(initial).replace(".", ","));
  // Lo normal es que llegue lo que pone el papel: se contesta con un toque. Contar solo sale si hace falta
  const [counting, setCounting] = useState(!!line.checkedAt || line.qty == null);
  const [editPvp, setEditPvp] = useState(false);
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

  const n = parseNumber(value);
  const valid = n != null && n >= 0;
  const pvp = typedPvp ?? String(pvpInicial(line.salePrice, bohao?.pvp, last) ?? "").replace(".", ",");
  // Enseñar el precio de Bohao no es escribirlo: sin tocarlo, no se guarda ni se manda
  const soloDeBohao = typedPvp == null && line.salePrice == null && !!bohao?.pvp && bohao.pvp > 0;
  const pvpParsed = parseSalePrice(pvp);
  const pvpOk = pvpParsed.ok;
  const showPvpInput = editPvp || typedPvp != null || pvp === "";
  const confirmar = (cuantas: number) => pvpParsed.ok && onConfirm(cuantas, soloDeBohao ? null : pvpParsed.value);
  const diff = valid && line.qty != null ? n - line.qty : 0;
  const step = (d: number) => setValue(String(Math.max(0, (n ?? 0) + d)).replace(".", ","));

  return (
    <div className="fixed inset-0 z-40 !m-0 flex items-end justify-center bg-black/40" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={line.description || t("Comprobar mercancía")}
        className="w-full max-h-[100dvh] max-w-3xl overflow-y-auto space-y-4 rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) confirmar(n);
        }}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-2xl font-bold leading-snug text-slate-900">{line.description || "—"}</div>
            <div className="text-base text-slate-600">
              {line.ean || t("Sin código")} {line.ref && `· ${line.ref}`}
            </div>
          </div>
          <button type="button" className="-mr-2 -mt-2 min-h-12 shrink-0 px-2 text-lg font-semibold text-blue-700" onClick={onClose}>
            {t("Cerrar")}
          </button>
        </div>
        {line.checkedAt ? <p className="rounded-2xl bg-emerald-50 px-3 py-2 text-base font-semibold text-emerald-900">{t("Este ya está comprobado. Puedes corregirlo.")}</p> : null}

        {counting ? (
          <div className="space-y-2">
            <span className="label">{t("¿Cuántas han llegado?")}</span>
            <div className="flex items-center gap-3">
              <button type="button" aria-label={t("Una menos")} className="btn-secondary h-18 w-18 shrink-0 text-4xl" onClick={() => step(-1)}>
                −
              </button>
              <input
                aria-label={t("¿Cuántas han llegado?")}
                className="input h-18 min-w-0 text-center text-4xl font-bold"
                inputMode="decimal"
                onFocus={(e) => e.target.select()}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
              <button type="button" aria-label={t("Una más")} className="btn-secondary h-18 w-18 shrink-0 text-4xl" onClick={() => step(1)}>
                +
              </button>
            </div>
            <p className={`text-center text-lg ${diff === 0 ? "text-slate-600" : "font-bold text-amber-800"}`}>
              {t("En el albarán")}: {formatQty(line.qty)}
              {diff !== 0 && ` · ${diff < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(diff))}`}
            </p>
          </div>
        ) : (
          <div className="py-1 text-center">
            <p className="text-lg text-slate-700">{t("En el albarán pone")}</p>
            <p className="text-7xl font-extrabold leading-none text-slate-900">
              {formatQty(line.qty)} <span className="text-2xl font-bold text-slate-600">{t("uds")}</span>
            </p>
          </div>
        )}

        <div className="divide-y divide-slate-200 rounded-2xl bg-slate-50 px-4">
          <div className="flex min-h-13 items-center justify-between gap-3 py-2 text-lg">
            <span className="text-slate-700">{t("Precio de compra")}</span>
            <span className="text-right font-bold text-slate-900">
              {formatEur(unitPrice(line, pricing))}
              {line.discount ? <span className="block text-base font-normal text-slate-600">{t("Dto %")}: {line.discount}</span> : null}
            </span>
          </div>
          {showPvpInput ? (
            <div className="space-y-1 py-3">
              <label className="flex items-center justify-between gap-3">
                <span className="text-lg text-slate-700">{t("Precio de venta (€)")}</span>
                <input
                  aria-label={t("Precio de venta (€)")}
                  className={`input max-w-36 text-right text-xl font-bold ${pvpOk ? "" : "border-red-600"}`}
                  inputMode="decimal"
                  placeholder={t("Opcional")}
                  autoFocus={editPvp}
                  value={pvp}
                  onFocus={(e) => {
                    setEditPvp(true);
                    e.target.select();
                  }}
                  onChange={(e) => setTypedPvp(e.target.value)}
                />
              </label>
              {!pvpOk && <p role="alert" className="text-base font-semibold text-red-700">{t("Escribe un precio válido, por ejemplo 3,50, o déjalo vacío.")}</p>}
            </div>
          ) : (
            <button type="button" className="flex min-h-13 w-full items-center justify-between gap-3 py-2 text-left text-lg" onClick={() => setEditPvp(true)}>
              <span className="text-slate-700">{t("Precio de venta")}</span>
              <span className="text-right font-bold text-slate-900">
                {pvpParsed.ok && formatEur(pvpParsed.value)} <span className="ml-2 font-semibold text-blue-700">{t("Cambiar")}</span>
              </span>
            </button>
          )}
          {bohao && (bohao.pvp != null || bohao.cost != null) && (
            <p className="py-2.5 text-base text-slate-600">
              {t("Ahora en Bohao")}: {bohao.pvp != null && <>{t("PVP")} {bohao.pvp > 0 ? formatEur(bohao.pvp) : t("Sin precio")}</>}
              {bohao.pvp != null && bohao.cost != null && " · "}
              {bohao.cost != null && <>{t("Coste")} {formatEur(bohao.cost)}</>}
            </p>
          )}
        </div>

        <button type="submit" className="btn-primary min-h-18 w-full text-2xl" disabled={!valid || !pvpOk}>
          <Icon name="check" className="h-7 w-7" /> {counting ? (valid ? `${n === 1 ? t("Ha llegado") : t("Han llegado")} ${formatQty(n)}` : t("Aceptar")) : `${n === 1 ? t("Sí, ha llegado") : t("Sí, han llegado")} ${formatQty(n)}`}
        </button>
        {!line.checkedAt && (
          <div className="flex gap-3">
            {!counting && (
              <button type="button" className="btn-secondary min-w-0 flex-1" onClick={() => setCounting(true)}>
                {t("Otra cantidad")}
              </button>
            )}
            <button type="button" className="btn-secondary min-w-0 flex-1" disabled={!pvpOk} onClick={() => confirmar(0)}>
              {t("No ha llegado")}
            </button>
          </div>
        )}
        {line.checkedAt ? (
          <button type="button" className="min-h-12 w-full text-base font-semibold text-slate-700 underline" onClick={onUncheck}>
            {t("Quitar la marca de comprobado")}
          </button>
        ) : null}
      </form>
    </div>
  );
}
