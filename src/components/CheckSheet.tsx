/** 对货: ventana que sale al escanear un producto del albarán. Pregunta cuántas han llegado. */
import { useEffect, useRef, useState } from "react";
import type { DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { looksLikeScannedCode } from "../lib/gun";
import { unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "./Icon";
import { lastSalePrice } from "../lib/lookups";

interface Props {
  line: DocLine;
  /** Ajustes de precios del albarán (IVA y descuento) */
  pricing: Pricing;
  /** Lo que hay ahora en Bohao para este producto (catálogo sincronizado), si existe */
  bohao?: CatalogProduct | null;
  onConfirm: (received: number, salePrice: number | null) => void;
  /** La pistola ha escrito un código en la cantidad o en el precio: abre ese producto o devuelve por qué no */
  onScanned: (code: string) => string | null;
  /** Aviso con el que se abre la ventana */
  notice?: string;
  onUncheck: () => void;
  onClose: () => void;
}

export default function CheckSheet({ line, pricing, bohao, onConfirm, onScanned, notice: firstNotice = "", onUncheck, onClose }: Props) {
  const initial = String(line.checkedAt ? line.received : (line.qty ?? 1)).replace(".", ",");
  const [value, setValue] = useState(initial);
  const [notice, setNotice] = useState(firstNotice);
  // Lo que escribe la persona; null = no ha tocado el precio de venta
  const [typedPvp, setTypedPvp] = useState<string | null>(null);
  // Último precio de venta de este producto en otros albaranes (se precarga si ni esta línea ni Bohao tienen)
  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const v = await lastSalePrice(line);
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
  const valid = n != null && n >= 0 && !looksLikeScannedCode(value);
  const prefilled = String(pvpInicial(line.salePrice, bohao?.pvp, last) ?? "").replace(".", ",");
  const pvp = typedPvp ?? prefilled;
  // Enseñar el precio de Bohao no es escribirlo: sin tocarlo, no se guarda ni se manda
  const soloDeBohao = typedPvp == null && line.salePrice == null && !!bohao?.pvp && bohao.pvp > 0;
  // La pistola escribe detrás de lo que ya había («2» + código): se quita para quedarse con el código
  const codeIn = (typed: string, before: string) => {
    const rest = typed.startsWith(before) ? typed.slice(before.length) : "";
    return [rest, typed].find(looksLikeScannedCode);
  };
  const scanned = codeIn(value, initial) ?? codeIn(typedPvp ?? "", prefilled);
  // Un precio con muchos decimales que viene de Bohao no es un código: solo se mira lo escrito
  const pvpParsed = typedPvp == null ? { ok: true as const, value: parseNumber(pvp) } : parseSalePrice(typedPvp);
  const pvpOk = pvpParsed.ok;
  const diff = valid && line.qty != null ? n - line.qty : 0;
  const step = (d: number) => setValue(String(Math.max(0, (n ?? 0) + d)).replace(".", ","));

  function takeScanned(code: string) {
    const why = onScanned(code);
    if (why == null) return; // se ha abierto el otro producto
    setValue(initial);
    if (typedPvp != null && looksLikeScannedCode(typedPvp)) setTypedPvp(null);
    setNotice(why);
    setTimeout(() => inputRef.current?.select(), 0);
  }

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
          if (scanned) return takeScanned(scanned.replace(/\s/g, ""));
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
        {notice && <p role="alert" className="rounded-2xl bg-amber-50 p-3 text-center text-base font-semibold text-amber-900">{notice}</p>}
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
          <button type="submit" className="btn-primary flex-[2] py-4 text-lg" disabled={!scanned && (!valid || !pvpOk)}>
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
