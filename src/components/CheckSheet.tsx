/**
 * 对货: ventana que sale al escanear un producto del albarán. Pregunta si ha llegado lo que pone el papel.
 * Si ya estaba contado, hay dos casos: al escanearlo otra vez ha llegado otra caja y se SUMA (24 + 24 = 48);
 * al tocarlo en la lista se quiere corregir y se escribe el total.
 * Un número largo (la pistola de códigos) no se guarda nunca como cantidad: se abre ese producto.
 */
import { useEffect, useRef, useState } from "react";
import type { DocLine } from "../lib/db";
import type { CatalogProduct } from "../lib/catalog";
import { parseSalePrice, pvpInicial } from "../lib/salePrice";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { interpretCount, MAX_TYPED_QTY, suggestedAdd, type CountMode } from "../lib/countInput";
import { looksLikeScannedCode } from "../lib/gun";
import { cambioRaro } from "../lib/precioCaja";
import { ask } from "./ConfirmDialog";
import { lastSalePrice } from "../lib/lookups";
import { canRemember } from "../lib/boxCodes";
import { realCost, unitPrice, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { useBackToClose } from "../lib/backToClose";
import Icon from "./Icon";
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
  const [mode, setMode] = useState<CountMode>(checked ? start : "total");
  const adding = checked && mode === "add";
  const initial = (m: CountMode) => (checked && m === "total" ? String(already).replace(".", ",") : suggestedAdd(line.qty, already, checked));
  /** Lo que la app deja escrito en la casilla (la pistola escribe detrás si no está seleccionado) */
  const [preset, setPreset] = useState(() => initial(mode));
  const [value, setValue] = useState(preset);
  // Lo normal es que llegue lo que pone el papel: se contesta con un toque. Contar solo sale si hace falta
  const [counting, setCounting] = useState(checked || line.qty == null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string; missing?: string } | null>(initialNotice ? { tone: "info", text: initialNotice } : null);
  const [editPvp, setEditPvp] = useState(false);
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
  const showPvpInput = editPvp || typedPvp != null;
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
        ? counting
          ? { tone: "info", text: t("Ya estás en este producto: escribe cuántas.") }
          : null
        : { tone: "error", text: `${code} · ${t("No está en este albarán")}`, missing: code },
    );
    setTimeout(() => inputRef.current?.select(), 0);
  }
  const question = adding ? t("¿Cuántas han llegado ahora?") : t("¿Cuántas han llegado?");

  const enBohao = bohao && (bohao.pvp != null || bohao.cost != null) && (
    <p className="text-base text-slate-600">
      {t("Ahora en Bohao")}: {bohao.pvp != null && <>{t("PVP")} {bohao.pvp > 0 ? formatEur(bohao.pvp) : t("Sin precio")}</>}
      {bohao.pvp != null && bohao.cost != null && " · "}
      {bohao.cost != null && <>{t("Coste")} {formatEur(bohao.cost)}</>}
    </p>
  );

  return (
    <div className="fixed inset-0 z-40 !m-0 flex items-end justify-center bg-black/40" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={line.description || t("Comprobar mercancía")}
        className="w-full max-h-[100dvh] max-w-3xl overflow-y-auto space-y-5 rounded-t-3xl bg-white p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (result.kind === "barcode") return handleCode(result.code);
          if (pvpCode) return handleCode(pvpCode);
          if (result.kind === "ok") void confirmar(result.delta);
        }}
      >
        <KeyboardScan onCode={handleCode} />
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-2xl font-bold leading-snug text-slate-900">{line.description || "—"}</div>
            <div className="text-base text-slate-600">
              {line.ean || line.ref || t("Sin código")}
            </div>
          </div>
          <button type="button" className="-mr-3 -mt-2 grid h-12 w-12 shrink-0 place-items-center text-slate-500" aria-label={t("Cerrar")} onClick={onClose}>
            <Icon name="x" className="h-7 w-7" />
          </button>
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

        {counting ? (
          <div className="space-y-2">
            {adding && (
              <p className="text-center text-xl text-slate-700">
                {t("Ya llevas")} <b>{formatQty(already)}</b>
                {line.checkedBy && ` (${line.checkedBy})`}
              </p>
            )}
            <p className="text-center text-2xl font-bold text-slate-900">{question}</p>
            <div className="flex items-center gap-3">
              <button type="button" aria-label={t("Una menos")} className="btn-secondary h-18 w-18 shrink-0 text-4xl" onClick={() => step(-1)}>
                −
              </button>
              <input
                ref={inputRef}
                aria-label={question}
                autoComplete="off"
                className="input h-18 min-w-0 text-center text-4xl font-bold"
                inputMode="decimal"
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
            {result.kind === "barcode" && (
              <p className="text-center text-lg font-bold text-amber-800">
                {t("Esto es un código de barras, no una cantidad")}
              </p>
            )}
            {result.kind === "negative" && <p className="text-center text-lg font-bold text-red-700">{t("No puede quedar menos de 0")}</p>}
            {adding && result.kind === "ok" && result.delta !== 0 && already !== 0 && (
              <p className="text-center text-2xl font-bold text-slate-900" aria-live="polite">
                {formatQty(already)} {result.delta < 0 ? "−" : "+"} {formatQty(Math.abs(result.delta))} = {formatQty(result.total)}
              </p>
            )}
            <p className={`text-center text-lg ${diff === 0 ? "text-slate-600" : "font-bold text-amber-800"}`}>
              {t("En el albarán pone")} {formatQty(line.qty)}
              {diff !== 0 && ` · ${diff < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(diff))}`}
            </p>
          </div>
        ) : (
          <p className="text-center text-2xl font-bold text-slate-900">
            {line.qty === 1 ? t("¿Ha llegado?") : t("¿Han llegado?")}
            <span className="block text-8xl font-extrabold leading-none">{formatQty(line.qty)}</span>
          </p>
        )}

        <div className="text-lg">
          {showPvpInput ? (
            <div className="space-y-2 py-3">
              <label className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-900">{t("Precio de venta (€)")}</span>
                <input
                  aria-label={t("Precio de venta (€)")}
                  className={`input max-w-32 text-right text-xl font-bold ${pvpOk ? "" : "border-red-600"}`}
                  inputMode="decimal"
                  autoFocus
                  value={pvp}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setTypedPvp(e.target.value)}
                />
              </label>
              {!pvpOk && <p role="alert" className="text-base font-semibold text-red-700">{t("Escribe un precio válido, por ejemplo 3,50, o déjalo vacío.")}</p>}
              <p className="text-base text-slate-600">
                {t("Precio de compra")}: {formatEur(unitPrice(line, pricing))}
                {line.discount ? ` · ${t("Dto %")}: ${line.discount}` : ""}
              </p>
              {enBohao}
            </div>
          ) : (
            <button type="button" className="flex min-h-12 w-full flex-wrap items-center justify-center gap-x-3 text-center" onClick={() => setEditPvp(true)}>
              <span className="text-slate-600">
                {pvpParsed.ok && pvpParsed.value != null ? (
                  <>
                    {t("Se vende a")} <b className="whitespace-nowrap">{formatEur(pvpParsed.value)}</b>
                  </>
                ) : (
                  t("Sin precio de venta")
                )}
              </span>
              <span className="shrink-0 font-semibold text-blue-700">{pvp === "" ? t("Poner") : t("Cambiar")}</span>
            </button>
          )}
          {/* Si el precio que se enseña no es el de la caja, se dice */}
          {!showPvpInput && !soloDeBohao && enBohao && <div className="text-center">{enBohao}</div>}
        </div>

        {counting ? (
          <>
            <button type="submit" className="btn-primary min-h-18 w-full text-2xl" disabled={!(total != null || result.kind === "barcode") || !pvpOk}>
              {result.kind === "barcode" || pvpCode ? t("Buscar") : total == null || (checked && result.kind === "ok" && result.delta === 0) ? t("Aceptar") : `${total === 1 ? t("Ha llegado") : t("Han llegado")} ${formatQty(total)}`}
            </button>
            {!checked && (
              <button type="button" className="btn-text disabled:opacity-50" disabled={!pvpOk} onClick={() => void confirmar(0)}>
                {t("No ha llegado nada")}
              </button>
            )}
          </>
        ) : (
          <>
            <button type="submit" className="btn-primary min-h-18 w-full text-2xl" disabled={!pvpOk}>
              {t("Sí")}
            </button>
            <button type="button" className="btn-secondary min-h-18 w-full text-2xl" onClick={() => setCounting(true)}>
              {t("No")}
            </button>
          </>
        )}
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
