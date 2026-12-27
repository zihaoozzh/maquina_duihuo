/**
 * 对货: ventana que sale al escanear un producto del albarán. Pregunta cuántas han llegado.
 * La cantidad se SUMA a lo que ya se lleva (caja a caja: 24 y luego 24 = 48; un negativo resta),
 * y se puede pasar a «Corregir el total» para escribir el total directamente.
 * Un número largo (la pistola de códigos escribiendo aquí) no se guarda nunca como cantidad: se abre ese producto.
 */
import { useEffect, useRef, useState } from "react";
import type { DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { interpretCount, MAX_TYPED_QTY, suggestedAdd, type CountMode } from "../lib/countInput";
import { looksLikeScannedCode } from "../lib/gun";
import { unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { canRemember } from "../lib/boxCodes";
import { KnownProduct } from "./MissingCode";
import Icon from "./Icon";
import { lastSalePrice } from "../lib/lookups";

interface Props {
  line: DocLine;
  /** Ajustes de precios del albarán (IVA y descuento) */
  pricing: Pricing;
  /** Lo que hay ahora en Bohao para este producto (catálogo sincronizado), si existe */
  bohao?: CatalogProduct | null;
  /** received = total nuevo; delta = lo que ha añadido (o quitado) esta persona */
  onConfirm: (received: number, salePrice: number | null, delta: number) => void;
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

export default function CheckSheet({ line, pricing, bohao, onConfirm, onUncheck, onClose, onScanned, notice: initialNotice, viaCode, onRemember, onWrongCode }: Props) {
  const checked = !!line.checkedAt;
  const already = checked ? line.received : 0;
  // Si el albarán ya trae más de 999 de este producto, una cantidad así no es un código
  const big = Math.max(line.qty ?? 0, already) > MAX_TYPED_QTY;
  const [mode, setMode] = useState<CountMode>("add");
  /** Lo que la app deja escrito en la casilla (la pistola escribe detrás si no está seleccionado) */
  const [preset, setPreset] = useState(() => suggestedAdd(line.qty, already, checked));
  const [value, setValue] = useState(preset);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string; missing?: string } | null>(initialNotice ? { tone: "info", text: initialNotice } : null);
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

  // La pistola escribe detrás de lo que ya había («2» + código): se quita para quedarse con el código
  const codeIn = (typed: string, before: string) => {
    const rest = before && typed.startsWith(before) ? typed.slice(before.length) : "";
    return [rest, typed].find(looksLikeScannedCode)?.replace(/\s/g, "");
  };
  const qtyCode = codeIn(value, preset);
  // Ya contado y casilla vacía: no se añade nada (para poder cambiar solo el precio de venta)
  const typedQty = checked && mode === "add" && !value.trim() ? "0" : value;
  const result = qtyCode ? ({ kind: "barcode", code: qtyCode } as const) : interpretCount(typedQty, already, mode, big);
  const valid = result.kind === "ok";
  const newTotal = result.kind === "ok" ? result.total : null;
  const prefilled = String(pvpInicial(line.salePrice, bohao?.pvp, last) ?? "").replace(".", ",");
  const pvp = typedPvp ?? prefilled;
  // Enseñar el precio de Bohao no es escribirlo: sin tocarlo, no se guarda ni se manda
  const soloDeBohao = typedPvp == null && line.salePrice == null && !!bohao?.pvp && bohao.pvp > 0;
  const pvpCode = codeIn(typedPvp ?? "", prefilled);
  // Un precio con muchos decimales que viene de Bohao no es un código: solo se mira lo escrito
  const pvpParsed = typedPvp == null ? { ok: true as const, value: parseNumber(pvp) } : parseSalePrice(typedPvp);
  const pvpOk = pvpParsed.ok || !!pvpCode;
  const diff = newTotal != null && line.qty != null ? newTotal - line.qty : 0;
  const step = (d: number) => {
    const n = parseNumber(value) ?? 0;
    // Sumando se puede bajar hasta quitar todo lo que se lleva; corrigiendo, hasta 0
    const min = mode === "add" ? -already : 0;
    setValue(String(Math.round(Math.max(min, n + d) * 1000) / 1000).replace(".", ","));
  };
  /** Deja la casilla como al abrirla: lo que falta (sumando) o lo que ya se lleva (corrigiendo) */
  const refill = (m: CountMode) => {
    const v = m === "total" ? String(already).replace(".", ",") : suggestedAdd(line.qty, already, checked);
    setPreset(v);
    setValue(v);
  };
  const focusQty = () => setTimeout(() => inputRef.current?.select(), 0);

  /** Un código en lugar de una cantidad: abrir ese producto (lo escrito aquí no se guarda) */
  function handleCode(code: string) {
    const r = onScanned(code);
    if (r === "opened") return; // esta ventana se cierra y se abre la del otro producto
    refill(mode);
    if (pvpCode) setTypedPvp(null);
    setNotice(
      r === "same"
        ? { tone: "info", text: t("Ya estás en este producto: escribe cuántas.") }
        : { tone: "error", text: `${code} · ${t("No está en este albarán")}. ${t("Un número tan largo es un código de barras, no una cantidad.")}`, missing: code },
    );
    focusQty();
  }

  function switchMode(next: CountMode) {
    setMode(next);
    refill(next);
    setNotice(null);
    focusQty();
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
          if (result.kind === "barcode") return handleCode(result.code);
          if (pvpCode) return handleCode(pvpCode);
          if (result.kind === "ok" && pvpParsed.ok) onConfirm(result.total, soloDeBohao ? null : pvpParsed.value, result.delta);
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

        {notice && (
          <p role="alert" className={`rounded-2xl p-3 text-center text-base font-semibold ${notice.tone === "error" ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-900"}`}>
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
                focusQty();
              }}
            >
              {t("Es este producto")}
            </button>
          </>
        )}
        {viaCode && !notice?.missing && (
          <div className="rounded-2xl bg-blue-50 px-3 pt-3 text-center text-blue-900">
            <p className="text-base font-semibold">
              {t("Código recordado")}: <span className="font-mono">{viaCode}</span>
            </p>
            <button type="button" className="min-h-11 text-base font-semibold underline" onClick={onWrongCode}>
              {t("No es este producto")}
            </button>
          </div>
        )}

        {checked && (
          <div className="flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-3">
            <span className="text-lg font-semibold text-emerald-900">{t("Ya llevas")}</span>
            <span className="text-3xl font-bold text-emerald-900">
              {formatQty(already)}
              {line.checkedBy && <span className="ml-2 align-middle text-sm font-normal text-emerald-800">({line.checkedBy})</span>}
            </span>
          </div>
        )}

        <label className="block">
          <span className="label">{checked ? (mode === "add" ? t("¿Cuántas añades ahora?") : t("Total contado")) : t("¿Cuántas han llegado?")}</span>
          <div className="flex items-center gap-2">
            <button type="button" aria-label={t("Una menos")} className="btn-secondary w-14 text-2xl" onClick={() => step(-1)}>
              −
            </button>
            <input
              ref={inputRef}
              aria-label={checked ? (mode === "add" ? t("¿Cuántas añades ahora?") : t("Total contado")) : t("¿Cuántas han llegado?")}
              className="input text-center text-3xl font-bold"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (notice?.tone === "error") setNotice(null);
              }}
            />
            <button type="button" aria-label={t("Una más")} className="btn-secondary w-14 text-2xl" onClick={() => step(1)}>
              +
            </button>
          </div>
        </label>
        {result.kind === "barcode" && (
          <p className="text-center text-base font-semibold text-amber-800">
            {t("Esto es un código de barras, no una cantidad")} {!big && `(${t("máximo")} ${MAX_TYPED_QTY})`}
          </p>
        )}
        {result.kind === "negative" && <p className="text-center text-base font-semibold text-red-700">{t("No puede quedar menos de 0")}</p>}
        {checked && mode === "add" && value.trim() !== "" && result.kind === "ok" && (
          <p className="rounded-2xl bg-slate-50 p-3 text-center text-2xl font-bold" aria-live="polite">
            {formatQty(already)} {result.delta < 0 ? "−" : "+"} {formatQty(Math.abs(result.delta))} = <span className="text-blue-700">{formatQty(result.total)}</span>
          </p>
        )}
        {valid && line.qty != null && diff !== 0 && (
          <p className={`text-center font-semibold ${diff < 0 ? "text-red-600" : "text-amber-700"}`}>
            {diff < 0 ? `${t("Faltan")} ${formatQty(-diff)}` : `${t("Sobran")} ${formatQty(diff)}`}
          </p>
        )}
        {checked && (
          <div className="space-y-1 text-center">
            {mode === "add" && <p className="text-sm text-slate-600">{t("Escribe lo que hay en esta caja. Para quitar, pulsa − o pon un número negativo, por ejemplo -6.")}</p>}
            <button type="button" className="min-h-11 text-base font-semibold text-blue-700 underline" onClick={() => switchMode(mode === "add" ? "total" : "add")}>
              {mode === "add" ? t("Corregir el total") : t("Volver a sumar caja a caja")}
            </button>
          </div>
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
          <button type="submit" className="btn-primary flex-[2] py-4 text-lg" disabled={!(valid || result.kind === "barcode" || pvpCode) || !pvpOk}>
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
