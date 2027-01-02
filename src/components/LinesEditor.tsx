import { useState } from "react";
import { parseDiscount, parseNumber, formatEur, round } from "../lib/num";
import { totalAfterEdit } from "../lib/lineTotal";
import { parseSalePrice } from "../lib/salePrice";
import { docTotal, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { DOUBTFUL } from "../lib/parse";
import { looksLikeBarcode, cleanBarcode } from "../lib/ean";
import Icon from "./Icon";

export interface EditableLine {
  /** Solo al editar un albarán ya guardado: id de la línea existente */
  id?: string;
  ean: string;
  ref: string;
  description: string;
  qty: string;
  price: string;
  discount: string;
  total: string;
  /** Precio de venta (opcional) */
  salePrice: string;
  /** IVA y recargo de la línea en % (no se editan a mano: vienen del albarán) */
  iva?: number | null;
  recargo?: number | null;
  warnings: string[];
  /** Fila desplegada para corregirla. Sin marcar: solo se despliega si tiene avisos (o si hay pocas líneas). */
  open?: boolean;
}

const fmt = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));

export function toEditable(l: {
  id?: string;
  ean: string;
  ref: string;
  description: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  total: number | null;
  salePrice?: number | null;
  iva?: number | null;
  recargo?: number | null;
  warnings?: string[];
}): EditableLine {
  return {
    id: l.id,
    ean: l.ean,
    ref: l.ref,
    description: l.description,
    qty: fmt(l.qty),
    price: fmt(l.price),
    discount: fmt(l.discount),
    total: fmt(l.total),
    salePrice: fmt(l.salePrice ?? null),
    iva: l.iva ?? null,
    recargo: l.recargo ?? null,
    warnings: l.warnings ?? [],
  };
}

export function emptyLine(): EditableLine {
  return { ean: "", ref: "", description: "", qty: "", price: "", discount: "", total: "", salePrice: "", warnings: [], open: true };
}

export function fromEditable(l: EditableLine) {
  const qty = parseNumber(l.qty);
  const price = parseNumber(l.price);
  const discount = parseDiscount(l.discount);
  let total = parseNumber(l.total);
  if (total == null && qty != null && price != null) total = round(qty * price * (1 - (discount ?? 0) / 100));
  const sp = parseSalePrice(l.salePrice);
  return { id: l.id, ean: cleanBarcode(l.ean), ref: l.ref.trim(), description: l.description.trim(), qty, price, discount, total, salePrice: sp.ok ? sp.value : null, iva: l.iva ?? null, recargo: l.recargo ?? null };
}

/**
 * Lo escrito en las líneas, para saber si hay cambios sin guardar: desplegar una línea o escribir «3,50» donde
 * ponía «3,5» no es un cambio; una línea añadida y vacía, tampoco (no se guarda).
 */
export function linesContent(lines: EditableLine[]): string {
  const content = lines.map((l) => {
    const f = fromEditable(l);
    const total = l.total.trim() && parseNumber(l.total) == null ? l.total.trim() : f.total;
    return [l.id, f.ean || l.ean.trim(), f.ref, f.description, f.qty ?? l.qty.trim(), f.price ?? l.price.trim(), f.discount ?? l.discount.trim(), total ?? "", f.salePrice ?? l.salePrice.trim()];
  });
  return JSON.stringify(content.filter((c) => c.some((v) => v != null && v !== "")));
}

/** Escrito algo que no es un número: se marca, porque al guardar se perdería */
const notNumber = (s: string) => s.trim() !== "" && parseNumber(s) == null;

interface Props {
  lines: EditableLine[];
  onChange: (lines: EditableLine[]) => void;
  /** Ajustes de precios del albarán (IVA y descuento) */
  pricing: Pricing;
  /** Solo enseña las líneas dudosas; el resto, con «Ver todos los productos» */
  summary?: boolean;
}

export default function LinesEditor({ lines, onChange, pricing, summary }: Props) {
  const [showAll, setShowAll] = useState(false);

  const update = (i: number, patch: Partial<EditableLine>) =>
    onChange(lines.map((l, j) => (j === i ? { ...l, ...patch, total: totalAfterEdit(l, patch), warnings: [], open: true } : l)));
  const remove = (i: number) => onChange(lines.filter((_, j) => j !== i));

  const toReview = lines.filter((l) => l.warnings.length > 0).length;
  // Con muchas líneas, solo se despliegan las que tienen avisos; el resto, en una fila que se toca para corregir
  // Si más de la mitad tienen aviso, no se despliegan todas (obligaría a un scroll enorme)
  const many = toReview > lines.length / 2;
  const hideRest = !!summary && !showAll && lines.length > 6;
  // Si casi todas tienen aviso, se enseñan las primeras; el resto, con el botón de abajo
  const hidden = (l: EditableLine, i: number) => hideRest && !l.open && (many ? i >= 5 : l.warnings.length === 0);
  const hiddenCount = lines.filter(hidden).length;
  return (
    <div className="space-y-2">
      {toReview > 0 ? (
        <p className="flex gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-base font-semibold text-amber-900">
          <Icon name="alert" className="mt-0.5" />
          <span>
            {t("Por revisar")}: {toReview}. {t("Compáralas con el papel y toca la que esté mal.")}
          </span>
        </p>
      ) : (
        !hiddenCount && <p className="px-1 text-base text-slate-600">{t("Toca una línea para corregirla")}</p>
      )}
      {lines.map((l, i) => {
        if (hidden(l, i)) return null;
        const eanBad = l.ean !== "" && !looksLikeBarcode(l.ean);
        const doubtful = l.warnings.includes(DOUBTFUL);
        const expanded = l.open ?? (l.warnings.length > 0 && !many);
        if (!expanded) {
          const f = fromEditable(l);
          return (
            <button
              key={i}
              type="button"
              onClick={() => update(i, {})}
              className="card flex w-full items-center gap-3 p-3 text-left active:scale-[0.99]"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{l.description || "—"}</span>
                <span className="block text-sm text-slate-600">
                  {l.qty || "—"} × {l.price || "—"} = <b>{formatEur(f.total)}</b>
                </span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-blue-700">{t("Editar")}</span>
            </button>
          );
        }
        return (
          <div key={i} className={`card space-y-2 p-3 ${doubtful ? "bg-amber-50 ring-2 ring-amber-400" : l.warnings.length ? "ring-2 ring-amber-200" : ""}`}>
            <div className="flex items-start gap-2">
              <span className="mt-2 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{i + 1}</span>
              <input
                className="input font-semibold"
                value={l.description}
                placeholder={t("Descripción")}
                onChange={(e) => update(i, { description: e.target.value })}
              />
              <button type="button" className="mt-0.5 grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-slate-600 hover:bg-red-50 hover:text-red-600" onClick={() => remove(i)} aria-label={t("Quitar")}>
                <Icon name="trash" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pl-8">
              <Field label={t("Código de barras")} value={l.ean} onChange={(v) => update(i, { ean: v })} mono bad={eanBad} inputMode="numeric" />
              <Field label={t("Referencia")} value={l.ref} onChange={(v) => update(i, { ref: v })} mono />
            </div>
            <div className="grid grid-cols-2 gap-2 pl-8 min-[420px]:grid-cols-4">
              <Field label={t("Cantidad")} value={l.qty} onChange={(v) => update(i, { qty: v })} inputMode="decimal" bad={notNumber(l.qty)} />
              <Field label={t("Precio")} value={l.price} onChange={(v) => update(i, { price: v })} inputMode="decimal" bad={notNumber(l.price)} />
              <Field label={t("Dto %")} value={l.discount} onChange={(v) => update(i, { discount: v })} inputMode="decimal" bad={l.discount.trim() !== "" && parseDiscount(l.discount) == null} />
              <Field label={t("Importe")} value={l.total} onChange={(v) => update(i, { total: v })} inputMode="decimal" bad={notNumber(l.total)} />
            </div>
            <div className="grid grid-cols-2 gap-2 pl-8">
              <Field label={t("Precio de venta")} value={l.salePrice} onChange={(v) => update(i, { salePrice: v })} inputMode="decimal" placeholder={t("Opcional")} bad={!parseSalePrice(l.salePrice).ok} />
            </div>
            {l.warnings.length > 0 && (
              <p className="ml-8 flex gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-sm font-semibold text-amber-800">
                <Icon name="alert" className="mt-0.5 h-4 w-4" /> {l.warnings.map(t).join(" · ")}
              </p>
            )}
          </div>
        );
      })}
      {hiddenCount > 0 && (
        <button type="button" className="btn-secondary w-full" onClick={() => setShowAll(true)}>
          {t("Ver todos los productos")} ({lines.length})
        </button>
      )}
      {!hiddenCount && <div className="flex items-center justify-between gap-3">
        <button type="button" className="btn-secondary" onClick={() => onChange([...lines, emptyLine()])}>
          <Icon name="plus" /> {t("Añadir línea")}
        </button>
        {!summary && (
          <span className="text-sm text-slate-600">
            {lines.length} {t("líneas")} · {t("Total")}: <b>{formatEur(docTotal(lines.map(fromEditable), pricing))}</b>
          </span>
        )}
      </div>}
    </div>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  mono?: boolean;
  bad?: boolean;
  inputMode?: "numeric" | "decimal";
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-600">{props.label}</span>
      <input
        className={`input px-2 py-2 text-base ${props.mono ? "font-mono" : ""} ${props.bad ? "border-amber-500 bg-amber-50" : ""}`}
        value={props.value}
        inputMode={props.inputMode}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}
