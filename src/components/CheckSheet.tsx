/**
 * 对货: ventana que sale al escanear un producto del albarán. De un vistazo: lo que pone el papel, lo ya contado, cuánto se
 * suma (viene escrito lo que falta), lo que cuesta y a cuánto se vende. «Guardar» o «Salir».
 * Si ya estaba contado, hay dos casos: al escanearlo otra vez ha llegado otra caja y se SUMA (24 + 24 = 48);
 * al tocarlo en la lista se quiere corregir y se escribe el total.
 * Un número largo (la pistola de códigos) no se guarda nunca como cantidad: se abre ese producto.
 */
import { useEffect, useRef, useState } from "react";
import type { DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber, round } from "../lib/num";
import { interpretCount, MAX_TYPED_QTY, suggestedAdd, type CountMode } from "../lib/countInput";
import { looksLikeScannedCode } from "../lib/gun";
import { cambioRaro } from "../lib/precioCaja";
import { ask } from "./ConfirmDialog";
import { lastPurchasePrice, lastSalePrice } from "../lib/lookups";
import { canRemember } from "../lib/boxCodes";
import { priceChanged, realCost, sameButVat, unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { useBackToClose } from "../lib/backToClose";
import KeyboardScan from "./KeyboardScan";
import { KnownProduct } from "./MissingCode";

interface Props {
  line: DocLine;
  /** Ajustes de precios del albarán (IVA y descuento) */
  pricing: Pricing;
  /** Lo que hay ahora en Bohao para este producto (catálogo sincronizado), si existe */
  bohao?: CatalogProduct | null;
  /** Ya contado: «add» = ha llegado otra caja (se ha escaneado otra vez); «total» = se viene a corregir */
  start: CountMode;
  /** delta = lo que ha añadido (o quitado) esta persona */
  onConfirm: (salePrice: number | null, delta: number) => void;
  onUncheck: () => void;
  onClose: () => void;
  /** Se ha escaneado (o escrito) un código en vez de una cantidad. «same» = es este mismo producto. */
  onScanned: (code: string) => "opened" | "same" | "missing";
  /** Aviso al abrir (p. ej. «no se ha guardado lo del producto anterior») */
  notice?: string;
  /** Código recordado con el que se ha abierto este producto ("" = ninguno) */
  viaCode: string;
  /** «Es este producto»: recordar que ese código es de este producto */
  onRemember: (code: string) => Promise<void>;
  /** «No es este producto»: olvidar el código recordado y elegir otro */
  onWrongCode: () => void;
}

export default function CheckSheet({ line, pricing, bohao, start, onConfirm, onUncheck, onClose, onScanned, notice: initialNotice, viaCode, onRemember, onWrongCode }: Props) {
  useBackToClose(onClose);
  const checked = !!line.checkedAt;
  const already = checked ? line.received : 0;
  // Si el albarán ya trae más de 999 de este producto, una cantidad así no es un código
  const big = Math.max(line.qty ?? 0, already) > MAX_TYPED_QTY;
  const [mode, setMode] = useState<CountMode>(checked ? start : "add");
  const adding = checked && mode === "add";
  const initial = (m: CountMode) => (checked && m === "total" ? String(already).replace(".", ",") : suggestedAdd(line.qty, already, checked));
  /** Lo que la app deja escrito en la casilla (la pistola escribe detrás si no está seleccionado) */
  const [preset, setPreset] = useState(() => initial(mode));
  const [value, setValue] = useState(preset);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string; missing?: string } | null>(initialNotice ? { tone: "info", text: initialNotice } : null);
  // Lo que escribe la persona; null = no ha tocado el precio de venta
  const [typedPvp, setTypedPvp] = useState<string | null>(null);
  // Último precio de venta de este producto en otros albaranes (se precarga si ni esta línea ni Bohao tienen)
  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    lastSalePrice(line)
      .then((v) => !cancelled && v != null && setLast(v))
      .catch(console.error);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, line.key, line.ref]);
  // Lo que costó la vez anterior, para avisar si ha cambiado (si no hay otro albarán, lo que dice Bohao)
  const [lastCost, setLastCost] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    lastPurchasePrice(line)
      .then((v) => !cancelled && setLastCost(v))
      .catch(console.error);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, line.key, line.ref]);
  const cost = unitPrice(line, pricing);
  // En Bohao no se sabe si el coste lleva IVA: si solo se diferencia en eso, no ha cambiado
  const costBefore = lastCost === undefined ? null : (lastCost ?? (bohao?.cost && !sameButVat(cost, bohao.cost, line, pricing) ? bohao.cost : null));
  const costChanged = priceChanged(cost, costBefore);
  const inputRef = useRef<HTMLInputElement>(null);

  // La pistola escribe detrás de lo que ya había («2» + código): se quita para quedarse con el código
  const codeIn = (typed: string, before: string) => {
    const rest = before && typed.startsWith(before) ? typed.slice(before.length) : "";
    return [rest, typed].find(looksLikeScannedCode)?.replace(/\s/g, "");
  };
  const qtyCode = codeIn(value, preset);
  // Ya contado y casilla vacía: no se añade nada (para poder cambiar solo el precio de venta)
  const result = qtyCode ? ({ kind: "barcode", code: qtyCode } as const) : interpretCount(adding && !value.trim() ? "0" : value, already, mode, big);
  const total = result.kind === "ok" ? result.total : null;
  const prefilled = String(pvpInicial(line.salePrice, bohao?.pvp, last) ?? "").replace(".", ",");
  const pvp = typedPvp ?? prefilled;
  // Enseñar el precio de Bohao no es escribirlo: sin tocarlo, no se guarda ni se manda
  const soloDeBohao = typedPvp == null && line.salePrice == null && !!bohao?.pvp && bohao.pvp > 0;
  const pvpCode = codeIn(typedPvp ?? "", prefilled);
  // Un precio con muchos decimales que viene de Bohao no es un código: solo se mira lo escrito
  const pvpParsed = typedPvp == null ? { ok: true as const, value: parseNumber(pvp) } : parseSalePrice(typedPvp);
  const pvpOk = pvpParsed.ok || !!pvpCode;
  /** El precio de venta de antes (el de la caja; si no hay, el último que se puso): se enseña si no es el que está escrito */
  const pvpBefore = bohao?.pvp && bohao.pvp > 0 ? bohao.pvp : last;
  const pvpDiffers = pvpBefore != null && pvpParsed.ok && (pvpParsed.value == null || round(pvpParsed.value) !== round(pvpBefore));
  /** Otro móvil ha contado este producto mientras se contestaba la pregunta del precio: esta ventana ya no es la que se ve */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  async function confirmar(delta: number) {
    if (!pvpParsed.ok) return;
    const pvpNuevo = pvpParsed.value;
    // «350» en vez de «3,50» iba derecho a la caja: si el precio escrito es raro, se pregunta antes
    if (typedPvp != null && pvpNuevo != null && pvpNuevo > 0 && pvpNuevo !== line.salePrice) {
      const coste = realCost(line, pricing); // con su descuento y sus impuestos: el precio de lista no dice si se pierde dinero
      const raro = coste != null && pvpNuevo < coste ? "Es menos de lo que cuesta." : cambioRaro(line.salePrice || bohao?.pvp || last, pvpNuevo) || (coste != null && coste > 0 && pvpNuevo > coste * 20) ? "Es muy distinto del precio de ahora." : "";
      if (raro && !(await ask({ text: `${t("¿Seguro que se vende a")} ${formatEur(pvpNuevo)}?`, detail: raro.startsWith("Es menos") || line.salePrice || bohao?.pvp || last ? t(raro) : undefined, yes: t("Sí, está bien ese precio"), no: t("Volver a escribirlo"), preferNo: true }))) return;
      if (!alive.current) return;
    }
    onConfirm(soloDeBohao ? null : pvpNuevo, delta);
  }
  const diff = total != null && line.qty != null ? total - line.qty : 0;
  const step = (d: number) => {
    // Sumando se puede bajar hasta quitar todo lo que se lleva; corrigiendo, hasta 0
    const n = Math.max(adding ? -already : 0, (parseNumber(value) ?? 0) + d);
    setValue(String(Math.round(n * 1000) / 1000).replace(".", ","));
  };
  /** Deja la casilla como al abrirla: lo que falta (sumando) o lo que ya se lleva (corrigiendo) */
  const refill = (m: CountMode) => {
    setPreset(initial(m));
    setValue(initial(m));
  };

  /** Un código en lugar de una cantidad: abrir ese producto (lo escrito aquí no se guarda) */
  function handleCode(code: string) {
    const r = onScanned(code);
    if (r === "opened") return; // esta ventana se cierra y se abre la del otro producto
    refill(mode);
    if (pvpCode) setTypedPvp(null);
    setNotice(
      r === "same"
        ? { tone: "info", text: t("Ya estás en este producto: escribe cuántas.") }
        : { tone: "error", text: `${code} · ${t("No está en este albarán")}`, missing: code },
    );
    setTimeout(() => inputRef.current?.select(), 0);
  }
  const label = mode === "add" ? t("Sumar o restar") : t("Total que ha llegado");

  return (
    <div className="fixed inset-0 z-40 !m-0 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={line.description || t("Comprobar mercancía")}
        className="max-h-[100dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-full sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (result.kind === "barcode") return handleCode(result.code);
          if (pvpCode) return handleCode(pvpCode);
          if (result.kind === "ok") void confirmar(result.delta);
        }}
      >
        <KeyboardScan onCode={handleCode} />
        <div>
          <div className="line-clamp-3 text-2xl font-bold leading-snug text-slate-900">{line.description || "—"}</div>
          <div className="text-base text-slate-600">{line.ean || line.ref || t("Sin código")}</div>
        </div>
        {notice && (
          <p role="alert" className={`rounded-2xl p-3 text-center text-lg font-semibold ${notice.tone === "error" ? "bg-red-50 text-red-800" : "bg-blue-50 text-blue-900"}`}>
            {notice.text}
          </p>
        )}
        {notice?.missing && canRemember(notice.missing) && (
          <>
            <KnownProduct code={notice.missing} />
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={async () => {
                await onRemember(notice.missing!);
                setNotice(null);
              }}
            >
              {t("Es este producto")}
            </button>
          </>
        )}

        <dl className="flex gap-2 text-center">
          <Figure label={t("En papel")} value={line.qty} />
          <Figure label={t("Ya contado")} value={already} />
          {/* Solo las tiendas que tienen los productos de la caja en la app */}
          {bohao?.stock != null && <Figure label={t("Stock")} value={bohao.stock} />}
        </dl>

        <div className="space-y-2">
          <p className="text-center text-lg font-semibold text-slate-900">{label}</p>
          <div className="flex items-center gap-3">
            <button type="button" aria-label={t("Una menos")} className="btn-secondary h-18 w-18 shrink-0 text-4xl" onClick={() => step(-1)}>
              −
            </button>
            <input
              ref={inputRef}
              aria-label={label}
              autoComplete="off"
              className="input h-18 min-w-0 text-center text-4xl font-bold"
              inputMode="decimal"
              placeholder="0"
              onFocus={(e) => e.target.select()}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (notice?.tone === "error") setNotice(null);
              }}
            />
            <button type="button" aria-label={t("Una más")} className="btn-secondary h-18 w-18 shrink-0 text-4xl" onClick={() => step(1)}>
              +
            </button>
          </div>
          {result.kind === "barcode" && <p className="text-center text-lg font-bold text-amber-800">{t("Esto es un código de barras, no una cantidad")}</p>}
          {result.kind === "negative" && <p className="text-center text-lg font-bold text-red-700">{t("No puede quedar menos de 0")}</p>}
          {total != null && (
            <p className="text-center text-xl font-bold text-slate-900" aria-live="polite">
              {adding && result.kind === "ok" && result.delta !== 0 && already !== 0 && `${formatQty(already)} ${result.delta < 0 ? "−" : "+"} ${formatQty(Math.abs(result.delta))} = ${formatQty(total)}`}
              {diff !== 0 && (
                <span className="block text-lg text-amber-800">
                  {diff < 0 ? t("Faltan") : t("Sobran")} {formatQty(Math.abs(diff))}
                </span>
              )}
            </p>
          )}
        </div>

        <div className="divide-y divide-slate-200 border-y border-slate-200 text-lg">
          <div className="flex min-h-13 flex-wrap items-center justify-between gap-x-3 py-2">
            <span className="text-slate-700">{t("Precio de compra")}</span>
            <span className="text-right">
              {costChanged && <span className="mr-3 text-base text-slate-600">{`${t("Antes")} ${formatEur(costBefore)}`}</span>}
              <b className={`text-xl ${costChanged ? "text-red-700" : "text-slate-900"}`}>{formatEur(cost)}</b>
              {line.discount ? <span className="block text-base text-slate-600">{`${t("Dto %")}: ${formatQty(line.discount)}`}</span> : null}
            </span>
          </div>
          <div className="py-2">
            <label className="flex items-center justify-between gap-3">
              <span className="text-slate-700">{t("Precio de venta")}</span>
              <span className="flex items-center gap-3">
                {pvpDiffers && <span className="whitespace-nowrap text-right text-base text-slate-600">{`${t("Antes")} ${formatEur(pvpBefore)}`}</span>}
                <input
                  aria-label={t("Precio de venta (€)")}
                  autoComplete="off"
                  className={`input !w-28 shrink-0 text-right text-xl font-bold ${pvpOk ? "" : "border-red-600"}`}
                  inputMode="decimal"
                  value={pvp}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setTypedPvp(e.target.value)}
                />
              </span>
            </label>
            {!pvpOk && (
              <p role="alert" className="pt-2 text-base font-semibold text-red-700">
                {t("Escribe un precio válido, por ejemplo 3,50, o déjalo vacío.")}
              </p>
            )}
          </div>
        </div>

        {/* Siempre a la vista, aunque un aviso alargue la ventana */}
        <div className="sticky bottom-0 z-10 -mx-1 !mt-2 flex gap-3 bg-white px-1 py-2">
          <button type="button" className="btn-secondary min-h-18 flex-1 text-xl" onClick={onClose}>
            {t("Salir")}
          </button>
          <button type="submit" className="btn-primary min-h-18 flex-[2] text-2xl" disabled={!(total != null || result.kind === "barcode") || !pvpOk}>
            {result.kind === "barcode" || pvpCode ? t("Buscar") : t("Guardar")}
          </button>
        </div>
        {checked && (
          <div className="!mt-2">
            <button
              type="button"
              className="btn-text"
              onClick={() => {
                const next = adding ? "total" : "add";
                setMode(next);
                refill(next);
                setNotice(null);
              }}
            >
              {adding ? t("Corregir el total") : t("Ha llegado otra caja")}
            </button>
            {!adding && (
              <button type="button" className="btn-text" onClick={onUncheck}>
                {t("Dejarlo sin comprobar")}
              </button>
            )}
          </div>
        )}
        {viaCode && !notice?.missing && (
          <button type="button" className="btn-text !mt-2" onClick={onWrongCode}>
            {t("No es este producto")}
          </button>
        )}
      </form>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="min-w-0 flex-1 rounded-2xl bg-slate-100 px-2 py-2">
      <dt className="text-base leading-tight text-slate-600">{label}</dt>
      <dd className="text-3xl font-extrabold text-slate-900">{formatQty(value)}</dd>
    </div>
  );
}
