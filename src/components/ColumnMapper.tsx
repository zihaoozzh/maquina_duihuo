/**
 * Importar un Excel: se elige UNA vez qué columna es cada dato y si los precios llevan IVA,
 * y se ve al momento cómo quedan las líneas. No hace falta corregir línea por línea.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyMapping,
  columnCount,
  columnLetter,
  effectiveIva,
  ivaAdvice,
  MAP_FIELDS,
  type ExcelMapping,
  type MapField,
  type Sheet,
} from "../lib/excelMapping";
import { formatEur, formatQty, ivaLabel, withIva } from "../lib/num";
import { checkTotals } from "../lib/totals";
import { t } from "../lib/i18n";
import type { ParsedLine } from "../lib/parse";
import Icon from "./Icon";
import type { MapSource } from "../lib/importer";
import { useLiveQuery } from "dexie-react-hooks";
import { applySupplierMapping, listSuppliers } from "../lib/suppliers";
import { supplierKey } from "../lib/excelMapping";

export const FIELD_LABEL: Record<MapField, string> = {
  ean: "Código de barras",
  description: "Descripción",
  qty: "Cantidad",
  price: "Precio",
  total: "Importe",
  discount: "Dto %",
  ref: "Referencia",
};

const FIELD_HINT: Record<MapField, string> = {
  ean: "El número largo que se escanea",
  description: "El nombre del producto",
  qty: "Cuántas unidades",
  price: "Precio de una unidad",
  total: "Cantidad × precio (si no hay, se calcula)",
  discount: "Si no hay, déjalo vacío",
  ref: "Código del proveedor (opcional)",
};

const IVA_OPTIONS = [21, 10, 4];

/** Por qué la app ha decidido sumar o no el IVA (mismos motivos que el conversor de proveedores) */
const IVA_REASON: Record<string, string> = {
  iva_sin: "El total del archivo es la suma × IVA: los precios no llevan IVA.",
  iva_con:
    "La suma es el total y aparece la base sin IVA: los precios ya llevan IVA.",
  iva_total:
    "La suma coincide con el total del albarán y no se habla de IVA: se dejan los precios como están.",
  total_con_iva: "El total «con IVA» del archivo es la suma: no hay IVA que sumar (p. ej. factura de otro país de la UE).",
  iva_def: "No hay totales con los que comparar: se suma el IVA por defecto.",
  no_cuadra:
    "La suma no cuadra con el total del archivo (ni con IVA ni sin él): no se suma el IVA. Revisa las columnas o elige abajo.",
  incompleto:
    "Hay filas que no se han podido leer: la suma no es de fiar y no se suma el IVA. Arregla esas filas o elige abajo.",
  dto_iva:
    "El «descuento» (~17,3 %) es en realidad el IVA: el precio ya lleva IVA.",
  header_con: "La columna del precio dice que lleva IVA.",
  sin_cobrar: "El proveedor no ha cobrado IVA (factura de otro país de la UE): se suma el IVA al precio.",
  header_sin: "Los títulos de las columnas dicen que el precio no lleva IVA.",
  doc_con_req: "El archivo dice que los precios ya llevan IVA y recargo de equivalencia.",
  user_si: "Lo has elegido tú.",
  user_no: "Lo has elegido tú.",
  ia_con: "La IA ha leído en el documento que los precios ya llevan IVA.",
  ia_sin: "La IA ha leído en el documento que los precios no llevan IVA.",
};

/** Pregunta de IVA pendiente: no hay totales para saberlo («ask») o contradicen lo recordado («si» = sumarlo, «no» = ya lo llevan) */
export type IvaQuestion = "ask" | "si" | "no";

export interface MapperMeta {
  supplier: string;
  number: string;
  date: string;
}

interface Props {
  sheets: Sheet[];
  fileName: string;
  initial: ExcelMapping;
  /** Lo que detecta la app sola (para «Volver a la detección automática») */
  auto: ExcelMapping;
  /** Regla de precios de la tienda: se vuelve a aplicar cada vez que se cambian las columnas */
  prepare?: (mapping: ExcelMapping) => ExcelMapping;
  /** De dónde salen las columnas: recordadas del proveedor, propuestas por la IA o detectadas */
  source: MapSource;
  /** PDF o foto leídos con IA (no hay columnas que elegir) */
  fromDocument?: boolean;
  /** Líneas con cantidades o precios imposibles */
  absurd: number;
  /** Formato del catálogo común (cuántas tiendas lo usan) */
  shared?: { confirmations: number; verified?: boolean };
  /** Texto del botón principal (por defecto «Importar N productos») */
  actionLabel?: string;
  /** El archivo no dice quién es el proveedor: no se importa hasta que la persona lo ponga (y se recuerda para ese formato) */
  requireSupplier?: boolean;
  meta: MapperMeta;
  footerTotals: number[];
  saving: boolean;
  onImport: (
    mapping: ExcelMapping,
    lines: ParsedLine[],
    meta: MapperMeta,
  ) => void;
  /** Sin él no se ofrece «Revisar línea a línea» (pantalla de admin) */
  onReview?: (
    mapping: ExcelMapping,
    lines: ParsedLine[],
    meta: MapperMeta,
    question?: IvaQuestion,
  ) => void;
  /** Si todo cuadra («Listo»), pasa solo a la pantalla de revisión común (la misma que PDF y fotos) sin mostrar esta tarjeta */
  autoReview?: boolean;
  onCancel: () => void;
  /** «Olvidar lo recordado de este proveedor» */
  onForget?: (mapping: ExcelMapping, meta: MapperMeta) => void;
}

export default function ColumnMapper({
  sheets,
  fileName,
  initial,
  auto,
  prepare,
  source,
  fromDocument,
  absurd,
  shared,
  actionLabel,
  requireSupplier,
  meta: initialMeta,
  footerTotals,
  saving,
  onImport,
  onReview,
  autoReview,
  onCancel,
  onForget,
}: Props) {
  const [mapping, setRaw] = useState<ExcelMapping>(initial);
  const setMapping = (next: ExcelMapping | ((m: ExcelMapping) => ExcelMapping)) =>
    setRaw((m) => {
      const changed = typeof next === "function" ? next(m) : next;
      return prepare ? prepare(changed) : changed;
    });
  const [src, setSrc] = useState(source);
  const [forgotten, setForgotten] = useState(false);
  const [meta, setMeta] = useState(initialMeta);
  // Proveedores guardados: se pueden elegir de la lista y, si tienen columnas guardadas, se aplican
  const suppliers = useLiveQuery(listSuppliers, []);
  const typed = supplierKey(meta.supplier);
  const known = suppliers?.find((s) => s.id === typed && (fromDocument ? s.doc : s.excel));
  const sheet = sheets.find((s) => s.name === mapping.sheet) ?? sheets[0];
  const matrix = sheet.matrix;
  // Filas que no se han podido leer: la persona puede incluirlas o decir que no son productos
  const [include, setInclude] = useState<number[]>([]);
  const [ignored, setIgnored] = useState<number[]>([]);
  const { lines, usedRows, skipped, excluded, fromOtherColumn, unread: unreadAll } = useMemo(
    () => applyMapping(matrix, mapping, include),
    [matrix, mapping, include],
  );
  const unread = unreadAll.filter((u) => !ignored.includes(u.row));
  // Para comparar con los totales del documento cuentan también las filas quitadas a mano
  const allLines = useMemo(
    () =>
      excluded
        ? applyMapping(matrix, { ...mapping, excluded: [] }, include).lines
        : lines,
    [matrix, mapping, lines, excluded, include],
  );
  const iva = useMemo(
    () => effectiveIva(matrix, mapping, allLines, unread.length),
    [matrix, mapping, allLines, unread.length],
  );
  const columnsMissing =
    lines.length === 0 ||
    mapping.columns.qty == null ||
    (mapping.columns.price == null && mapping.columns.total == null) ||
    mapping.columns.description == null;
  const check = useMemo(
    () => checkTotals(allLines, footerTotals),
    [allLines, footerTotals],
  );
  // «Listo» solo si todo cuadra: si no, se pide ayuda (una vez; luego se recuerda)
  const needsHelp = columnsMissing || check?.kind === "mismatch" || absurd > 0 || unread.length > 0;
  const [showColumns, setShowColumns] = useState(columnsMissing);
  const advice = useMemo(() => ivaAdvice(matrix, mapping, allLines, unread.length), [matrix, mapping, allLines, unread.length]);
  const [conflictDismissed, setConflictDismissed] = useState(false);
  const askIva = !!advice.ask;
  const ivaConflict = advice.conflict && !conflictDismissed ? advice.conflict : undefined;
  const needsIvaHelp = askIva || !!ivaConflict;
  // Si los totales lo dejan claro, el IVA se recuerda para este proveedor sin preguntar
  const final = { ...mapping, pricesWithIva: iva.pricesWithIva, ...(advice.learn ? { ivaMode: advice.learn } : {}) };
  const total = lines.reduce((s, l) => s + (l.total ?? 0), 0);
  const cols = columnCount(matrix);
  const set = (patch: Partial<ExcelMapping>) =>
    setMapping((m) => ({ ...m, ...patch }));
  const setColumn = (f: MapField, c: number | undefined) =>
    setMapping((m) => {
      const columns = { ...m.columns };
      // Una columna solo puede ser un dato: si ya era otro, ese se queda sin columna
      for (const k of Object.keys(columns) as MapField[])
        if (c != null && columns[k] === c) delete columns[k];
      if (c == null) delete columns[f];
      else columns[f] = c;
      return { ...m, columns };
    });

  /** Nombre de una columna en los desplegables: «C · Cantidad» o «C · 12» (primer dato) */
  const columnName = (c: number) => {
    const title =
      mapping.headerRow >= 0
        ? (matrix[mapping.headerRow]?.[c] ?? "").trim()
        : "";
    const sample =
      matrix.slice(mapping.headerRow + 1).find((r) => (r[c] ?? "").trim())?.[
        c
      ] ?? "";
    return `${columnLetter(c)} · ${(title || sample || "—").slice(0, 24)}`;
  };
  const fieldOfColumn = (c: number) =>
    MAP_FIELDS.find((f) => mapping.columns[f] === c);
  const firstRow = Math.max(0, mapping.headerRow - 1);
  const previewRows = matrix.slice(firstRow, firstRow + 12);

  const ok =
    lines.length > 0 &&
    mapping.columns.qty != null &&
    (mapping.columns.price != null || mapping.columns.total != null);
  const matches = check?.kind === "final" || check?.kind === "base";

  const question: IvaQuestion | undefined = askIva ? "ask" : ivaConflict;
  // Excel con productos: misma pantalla de revisión que un PDF o una foto. Si algo no cuadra se avisa allí, y las filas
  // que no se han podido leer solas van marcadas como dudosas
  const needsSupplier = !!requireSupplier && !meta.supplier.trim();
  const skip = !!autoReview && !!onReview && ok;
  const [manual, setManual] = useState(false);
  const reviewed = useRef(false);
  useEffect(() => {
    if (!skip || reviewed.current) return;
    reviewed.current = true;
    onReview?.(final, unread.length ? applyMapping(matrix, mapping, unread.map((u) => u.row)).lines : lines, meta, question);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);
  if (skip) return null;
  // No se reconoce nada: primero lo sencillo (otro archivo), y las columnas solo si la persona quiere
  if (autoReview && onReview && !manual)
    return (
      <div className="card space-y-4">
        <p className="text-xl font-bold text-slate-900">{t("No encuentro los productos en este archivo")}</p>
        <p className="text-lg text-slate-700">{t("Puede que no sea el albarán, o que el proveedor lo haga de otra manera.")}</p>
        <p className="break-all text-base text-slate-600">{fileName}</p>
        <button type="button" className="btn-primary w-full" onClick={onCancel}>
          {t("Elegir otro archivo")}
        </button>
        <button type="button" className="btn-secondary w-full" onClick={() => setManual(true)}>
          {t("Es el albarán: decir yo qué es cada columna")}
        </button>
      </div>
    );

  return (
    <div className="space-y-4">
      {/* Resultado (como la tarjeta del conversor) */}
      <section className="card space-y-3">
        <div className="flex items-center gap-2">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">
            <Icon name="file" />
          </span>
          <span className="min-w-0 flex-1 truncate font-semibold">
            {fileName}
          </span>
          <span
            className={`chip max-w-[45%] text-center ${needsHelp ? "bg-red-50 text-red-700" : "bg-emerald-100 text-emerald-800"}`}
          >
            {needsHelp ? t("Necesito tu ayuda con las columnas") : t("Listo")}
          </span>
        </div>
        {askIva && !needsHelp && (
          <div className="space-y-3 rounded-2xl bg-amber-50 px-3 py-3 text-amber-900">
            <p className="text-base font-bold">{t("¿Los precios de este albarán ya llevan IVA?")}</p>
            <p className="text-sm">{t("El albarán no trae totales para comprobarlo. Solo te lo pregunto esta vez: se recuerda para este proveedor.")}</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-primary !min-h-[52px]" onClick={() => set({ ivaMode: "no" })}>
                {t("Sí, ya llevan IVA")}
              </button>
              <button type="button" className="btn-ghost !min-h-[52px] bg-white" onClick={() => set({ ivaMode: "si" })}>
                {t("No, sin IVA")}
              </button>
            </div>
          </div>
        )}
        {ivaConflict && !needsHelp && (
          <div className="space-y-3 rounded-2xl bg-amber-50 px-3 py-3 text-amber-900">
            <p className="text-base font-bold">
              {ivaConflict === "no"
                ? t("Atención: este proveedor tenía los precios SIN IVA, pero en este albarán los totales indican que SÍ llevan IVA.")
                : t("Atención: este proveedor tenía los precios CON IVA, pero en este albarán los totales indican que NO llevan IVA.")}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-primary !min-h-[52px]" onClick={() => set({ ivaMode: ivaConflict })}>
                {ivaConflict === "no" ? t("Usar «con IVA»") : t("Usar «sin IVA»")}
              </button>
              <button type="button" className="btn-ghost !min-h-[52px] bg-white" onClick={() => setConflictDismissed(true)}>
                {t("Dejarlo como estaba")}
              </button>
            </div>
          </div>
        )}
        {src === "recordado" && !needsHelp && !needsIvaHelp && (
          <p className="flex items-start gap-2 rounded-2xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
            <Icon name="check" className="mt-0.5 h-4 w-4" />
            {fromDocument
              ? t(
                  "Proveedor conocido: se usa lo que se eligió la otra vez. Si todo está bien, pulsa «Importar».",
                )
              : t(
                  "Columnas recordadas de este proveedor. Si todo está bien, pulsa «Importar».",
                )}
          </p>
        )}
        {src === "comun" && (
          <p className="flex items-start gap-2 rounded-2xl bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800">
            <Icon name="globe" className="mt-0.5 h-4 w-4" />
            <span>
              {shared?.verified ? t("Formato verificado de este proveedor") : t("Formato de este proveedor que ya usan otras tiendas")}
              {shared && !shared.verified && shared.confirmations > 0 ? ` (${shared.confirmations})` : ""}.{" "}
              {needsHelp ? t("Revisa lo que se marca abajo.") : t("Si todo está bien, pulsa «Importar»: quedará guardado en tus Proveedores.")}
            </span>
          </p>
        )}
        {src === "ia" && !needsHelp && (
          <p className="flex items-start gap-2 rounded-2xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-800">
            <Icon name="sparkle" className="mt-0.5 h-4 w-4" />{" "}
            {t(
              "Leído con IA. Si todo está bien, pulsa «Importar» y se recordará para todos los móviles.",
            )}
          </p>
        )}
        {needsHelp && (
          <p className="flex items-start gap-2 rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-800">
            <Icon name="alert" className="mt-0.5 h-4 w-4" />
            {unread.length > 0 && !columnsMissing ? (
              <span>
                <b>
                  {unread.length} {t("fila(s) parecen productos pero no se han podido leer.")}
                </b>{" "}
                {t("Mira abajo cuáles son. Mientras falten, la suma no cuadra y no se toca el IVA.")}
              </span>
            ) : columnsMissing ? (
              <span>
                <b>{t("Hay columnas que no he reconocido.")}</b>{" "}
                {t(
                  "Elígelas tú abajo; la próxima vez de este proveedor me acordaré.",
                )}
              </span>
            ) : absurd > 0 ? (
              <span>
                <b>
                  {absurd} {t("línea(s) con cantidades o precios raros.")}
                </b>{" "}
                {t("Revísalas con «Revisar línea a línea» antes de importar.")}
              </span>
            ) : (
              <span>
                <b>{t("Los números no cuadran con el total del documento.")}</b>{" "}
                {fromDocument
                  ? t(
                      "Revisa las líneas con «Revisar línea a línea» antes de importar.",
                    )
                  : t("Revisa las columnas de cantidad y precio abajo.")}
              </span>
            )}
          </p>
        )}
        {src === "recordado" && !forgotten && onForget && (
          <button
            type="button"
            className="text-xs font-semibold text-slate-600 underline"
            onClick={() => {
              onForget(mapping, meta);
              setForgotten(true);
              setSrc("auto");
              setMapping({ ...auto, excluded: [] });
            }}
          >
            {t("Olvidar lo recordado de este proveedor")}
          </button>
        )}
        {forgotten && (
          <p className="text-xs text-slate-600">
            {t("Olvidado. Al importar se guardará lo que elijas ahora.")}
          </p>
        )}

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-slate-50 p-2">
            <div className="text-sm font-medium text-slate-600">
              {t("productos")}
            </div>
            <div className="text-lg font-bold">{lines.length}</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-2">
            <div className="text-sm font-medium text-slate-600">
              {t("Total")}
            </div>
            <div className="text-lg font-bold">{formatEur(total)}</div>
          </div>
          <div className="rounded-2xl bg-blue-50 p-2">
            <div className="text-sm font-medium text-blue-700/70">
              {t("Con IVA")}
            </div>
            <div className="text-lg font-bold text-[var(--brand)]">
              {formatEur(withIva(total, iva.pricesWithIva, mapping.ivaRate))}
            </div>
          </div>
        </div>

        {check && (
          <p
            className={`flex items-start gap-2 rounded-2xl px-3 py-2 text-sm font-semibold ${matches ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}
          >
            <Icon
              name={matches ? "check" : "alert"}
              className="mt-0.5 h-4 w-4"
            />
            {matches
              ? `${t("Cuadra con el total del documento")} (${formatEur(check.kind === "base" ? check.base : check.final)})`
              : `${t("No cuadra con el total del documento")} (${formatEur(check.final)}). ${t("Revisa las columnas de cantidad y precio.")}`}
          </p>
        )}

        {/* Filas que no se han podido leer: qué son y qué hacer con ellas */}
        {unread.length > 0 && (
          <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200">
            <p className="flex items-start gap-2 font-bold text-amber-900">
              <Icon name="alert" className="mt-0.5" />
              {t("La suma no cuadra por")} {unread.length} {t("fila(s) que no se han podido leer")}
            </p>
            <ul className="space-y-2">
              {unread.map((u) => (
                <li key={u.row} className="rounded-2xl bg-white p-3 ring-1 ring-amber-100">
                  <div className="text-xs font-semibold text-slate-400">
                    {t("Fila")} {u.row + 1}
                  </div>
                  <div className="break-words text-sm font-semibold">{u.text}</div>
                  <div className="text-xs text-amber-800">
                    {u.reason === "sin_numeros"
                      ? t("No tiene cantidad ni precio en las columnas elegidas.")
                      : t("No tiene nombre ni código en las columnas elegidas.")}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <button type="button" className="btn-primary py-3" onClick={() => setInclude([...include, u.row])}>
                      <Icon name="plus" /> {t("Incluir")}
                    </button>
                    <button type="button" className="btn-secondary py-3" onClick={() => setIgnored([...ignored, u.row])}>
                      <Icon name="x" /> {t("No es un producto")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Avisos */}
        {(fromOtherColumn > 0 || skipped > 0 || excluded > 0) && (
          <ul className="space-y-1 text-sm text-amber-800">
            {fromOtherColumn > 0 && (
              <li className="flex gap-2">
                <Icon name="alert" className="mt-0.5 h-4 w-4" />{" "}
                {fromOtherColumn}{" "}
                {t(
                  "fila(s) con el código tomado de otra columna (conviene revisarlas)",
                )}
              </li>
            )}
            {skipped > 0 && (
              <li className="flex gap-2 text-slate-600">
                <Icon name="list" className="mt-0.5 h-4 w-4" /> {skipped}{" "}
                {t(
                  "fila(s) que no son productos (títulos, totales…), no incluidas",
                )}
              </li>
            )}
            {excluded > 0 && (
              <li className="flex flex-wrap items-center gap-2">
                <Icon name="trash" className="h-4 w-4" /> {excluded}{" "}
                {t("fila(s) que quitaste antes en este proveedor")}
                <button
                  type="button"
                  className="chip bg-white text-[var(--brand)] ring-1 ring-blue-200"
                  onClick={() => set({ excluded: [] })}
                >
                  {t("Volver a incluirlas")}
                </button>
              </li>
            )}
          </ul>
        )}

        <h3 className="pt-1 text-sm font-semibold text-slate-600">
          {t("Las primeras filas")}
        </h3>
        <ul className="divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-100">
          {lines.slice(0, 5).map((l, i) => (
            <li key={i} className="px-3 py-2">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 truncate font-semibold">
                  {l.description || "—"}
                </span>
                {l.warnings.length > 0 && (
                  <Icon name="alert" className="h-4 w-4 text-amber-500" />
                )}
              </div>
              <div className="font-mono text-xs text-slate-400">
                {l.ean || l.ref || t("Sin código")}
              </div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-sm">
                <span>
                  <b>{formatQty(l.qty)}</b> × {formatEur(l.price)}
                  {l.discount ? (
                    <span className="text-slate-600"> −{l.discount}%</span>
                  ) : null}
                </span>
                <span className="text-slate-600">= {formatEur(l.total)}</span>
                <span className="ml-auto font-semibold text-[var(--brand)]">
                  {t("Con IVA")}:{" "}
                  {formatEur(
                    withIva(l.price, iva.pricesWithIva, mapping.ivaRate),
                  )}
                </span>
              </div>
            </li>
          ))}
          {lines.length === 0 && (
            <li className="p-3 text-center text-sm text-amber-700">
              {t("No sale ningún producto: elige las columnas abajo.")}
            </li>
          )}
          {lines.length > 5 && (
            <li className="px-3 py-2 text-center text-xs text-slate-400">
              + {lines.length - 5} {t("productos más")}
            </li>
          )}
        </ul>
      </section>

      {/* IVA: ¿sumarlo? (las tres opciones del conversor) */}
      <section className="card space-y-3">
        <h2 className="font-bold">{t("¿Sumar el IVA?")}</h2>
        <p
          className={`rounded-2xl px-3 py-2 text-sm ${iva.pricesWithIva ? "bg-slate-50 text-slate-700" : "bg-blue-50 text-blue-900"}`}
        >
          <b>
            {iva.pricesWithIva
              ? t("No se suma IVA (el precio ya lo lleva)")
              : `${t("Se suma el IVA al precio")} (${ivaLabel(mapping.ivaRate)})`}
          </b>
          <br />
          <span className="text-xs opacity-80">
            {t(IVA_REASON[iva.reason])}
          </span>
        </p>
        <div className="grid gap-2">
          {(
            [
              ["auto", t("Que lo decida la app")],
              ["si", `${t("Sí, sumar el IVA")} (${ivaLabel(mapping.ivaRate)})`],
              ["no", t("No, el precio ya lleva IVA")],
            ] as const
          ).map(([mode, label]) => {
            const active = (mapping.ivaMode ?? "auto") === mode;
            return (
              <button
                key={mode}
                type="button"
                className={`flex min-h-12 items-center gap-3 rounded-2xl px-4 text-left font-semibold ring-1 transition ${active ? "bg-blue-50 text-[var(--brand)] ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200"}`}
                onClick={() => set({ ivaMode: mode })}
              >
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full ring-2 ${active ? "ring-[var(--brand)]" : "ring-slate-300"}`}
                >
                  {active && (
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--brand)]" />
                  )}
                </span>
                {label}
              </button>
            );
          })}
        </div>
        {!iva.pricesWithIva && (
          <div>
            <div className="label">{t("% de IVA")}</div>
            <div className="flex gap-2">
              {IVA_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`h-12 flex-1 rounded-2xl text-base font-bold ring-1 transition ${mapping.ivaRate === r ? "bg-[var(--brand)] text-white ring-[var(--brand)]" : "bg-white text-slate-700 ring-slate-200"}`}
                  onClick={() => set({ ivaRate: r })}
                >
                  {r}%
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-slate-400">
          {t(
            "Lo que elijas se recuerda: la próxima vez, en este proveedor, se usará solo.",
          )}
        </p>
      </section>

      {/* Columnas (no en PDF ni fotos: ahí la IA ya ha separado los datos) */}
      {!fromDocument && (
        <section className="card space-y-3">
          <button
            type="button"
            className="flex w-full items-center justify-between"
            onClick={() => setShowColumns(!showColumns)}
          >
            <h2 className="text-left font-bold">
              {t(
                "Columnas que usa este proveedor (puedes cambiarlas y se recuerdan)",
              )}
            </h2>
            <span className="chip bg-slate-100 text-slate-600">
              {showColumns ? t("Ocultar") : t("Cambiar")}
              <Icon
                name="chevron"
                className={`h-3.5 w-3.5 transition ${showColumns ? "rotate-90" : ""}`}
              />
            </span>
          </button>
          {showColumns && (
            <>
              <button
                type="button"
                className="btn-ghost w-full"
                onClick={() =>
                  setMapping({ ...auto, excluded: mapping.excluded })
                }
              >
                <Icon name="refresh" className="h-4 w-4" />{" "}
                {t("Volver a la detección automática")}
              </button>
              {sheets.length > 1 && (
                <label className="block">
                  <span className="label">{t("Hoja")}</span>
                  <select
                    className="input"
                    value={sheet.name}
                    onChange={(e) => set({ sheet: e.target.value })}
                  >
                    {sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className="label">{t("Fila de los títulos")}</span>
                <select
                  className="input"
                  value={mapping.headerRow}
                  onChange={(e) => set({ headerRow: Number(e.target.value) })}
                >
                  <option value={-1}>
                    {t("No hay títulos (los productos empiezan arriba)")}
                  </option>
                  {matrix.slice(0, 30).map((r, i) =>
                    r.some((c) => c.trim()) ? (
                      <option key={i} value={i}>
                        {t("Fila")} {i + 1}:{" "}
                        {r
                          .filter((c) => c.trim())
                          .join(" · ")
                          .slice(0, 50)}
                      </option>
                    ) : null,
                  )}
                </select>
              </label>
              <div className="space-y-2">
                {MAP_FIELDS.map((f) => (
                  <label
                    key={f}
                    className="grid grid-cols-[1fr_1.2fr] items-center gap-2"
                  >
                    <span>
                      <span className="block font-semibold">
                        {t(FIELD_LABEL[f])}
                      </span>
                      <span className="block text-xs text-slate-400">
                        {t(FIELD_HINT[f])}
                      </span>
                    </span>
                    <select
                      className={`input py-2 ${mapping.columns[f] == null ? "text-slate-400" : "font-semibold"}`}
                      value={mapping.columns[f] ?? ""}
                      onChange={(e) =>
                        setColumn(
                          f,
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                        )
                      }
                    >
                      <option value="">— {t("No hay")} —</option>
                      {Array.from({ length: cols }, (_, c) => (
                        <option key={c} value={c}>
                          {columnName(c)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              {/* El Excel tal cual, con las columnas elegidas marcadas */}
              <div>
                <div className="label">{t("Tu Excel")}</div>
                <div className="overflow-x-auto rounded-2xl ring-1 ring-slate-200">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50">
                        <th className="sticky left-0 bg-slate-50 px-2 py-1.5 text-slate-400">
                          #
                        </th>
                        {Array.from({ length: cols }, (_, c) => {
                          const f = fieldOfColumn(c);
                          return (
                            <th
                              key={c}
                              className={`whitespace-nowrap px-2 py-1.5 text-left ${f ? "bg-blue-100 text-blue-900" : "text-slate-400"}`}
                            >
                              {columnLetter(c)}
                              {f && (
                                <span className="ml-1 font-bold">
                                  {t(FIELD_LABEL[f])}
                                </span>
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows.map((r, k) => {
                        const i = firstRow + k;
                        const kind =
                          i === mapping.headerRow
                            ? "header"
                            : usedRows.has(i)
                              ? "used"
                              : "skip";
                        return (
                          <tr
                            key={i}
                            className={
                              kind === "header"
                                ? "bg-slate-100 font-bold"
                                : kind === "skip"
                                  ? "text-slate-300"
                                  : ""
                            }
                          >
                            <td className="sticky left-0 bg-white px-2 py-1 text-slate-400">
                              {i + 1}
                            </td>
                            {Array.from({ length: cols }, (_, c) => (
                              <td
                                key={c}
                                className={`max-w-[10rem] truncate whitespace-nowrap border-t border-slate-100 px-2 py-1 ${fieldOfColumn(c) && kind === "used" ? "bg-blue-50/60" : ""}`}
                              >
                                {r[c] ?? ""}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {t(
                    "En gris: filas que no son productos (títulos, totales…).",
                  )}
                </p>
              </div>
            </>
          )}
        </section>
      )}

      {/* Datos del documento */}
      <section className="card space-y-3">
        <h2 className="font-bold">{t("Datos del documento")}</h2>
        <div>
          <label className="label">{t("Proveedor")}</label>
          <input
            className="input"
            list="proveedores-guardados"
            value={meta.supplier}
            onChange={(e) => setMeta({ ...meta, supplier: e.target.value })}
          />
          {needsSupplier && <p className="mt-1 text-sm font-semibold text-red-700">{t("Escribe o elige el proveedor para poder importar.")}</p>}
          <datalist id="proveedores-guardados">
            {suppliers?.map((s) => (
              <option key={s.id} value={s.name} />
            ))}
          </datalist>
          {known && src !== "recordado" && (
            <button
              type="button"
              className="btn-secondary mt-2 w-full"
              onClick={() => {
                const saved = fromDocument ? known.doc! : known.excel!;
                setMapping(
                  fromDocument
                    ? { ...mapping, ivaMode: saved.mapping.ivaMode ?? "auto", ivaRate: saved.mapping.ivaRate, excluded: saved.mapping.excluded ?? [] }
                    : applySupplierMapping(saved.mapping, auto, sheets.map((x) => x.name)),
                );
                setMeta({ ...meta, supplier: known.name });
                setSrc("recordado");
              }}
            >
              <Icon name="truck" /> {t("Usar lo guardado de este proveedor")}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">{t("Número")}</label>
            <input
              className="input"
              value={meta.number}
              onChange={(e) => setMeta({ ...meta, number: e.target.value })}
            />
          </div>
          <div>
            <label className="label">{t("Fecha")}</label>
            <input
              className="input"
              type="date"
              value={meta.date}
              onChange={(e) => setMeta({ ...meta, date: e.target.value })}
            />
          </div>
        </div>
      </section>

      <div className="flex justify-center gap-4 text-sm font-semibold text-slate-600">
        <button type="button" className="px-2 py-2" onClick={onCancel}>
          {t("Cancelar")}
        </button>
        {onReview && (
          <button
            type="button"
            className="px-2 py-2 text-[var(--brand)]"
            disabled={!lines.length}
            onClick={() => onReview(final, lines, meta, question)}
          >
            <Icon name="edit" className="mr-1 inline h-4 w-4" />
            {t("Revisar línea a línea")}
          </button>
        )}
      </div>

      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2">
        <button
          type="button"
          className="btn-primary w-full !min-h-[52px] !py-2 text-lg"
          disabled={!ok || saving || askIva || needsSupplier}
          onClick={() => onImport(final, lines, meta)}
        >
          <Icon name="check" /> {actionLabel ?? `${t("Importar")} ${lines.length} ${t("productos")}`}
        </button>
      </div>
    </div>
  );
}
