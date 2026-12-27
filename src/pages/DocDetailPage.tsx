import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import CheckSheet from "../components/CheckSheet";
import MissingCode from "../components/MissingCode";
import BohaoEstado from "../components/BohaoEstado";
import LinesEditor, { fromEditable, toEditable, type EditableLine } from "../components/LinesEditor";
import MoreOptions from "../components/MoreOptions";
import PricingControls from "../components/PricingControls";
import { addCount, catalogProduct, countsPending, db, deleteDocument, uncheckLine, updateDocument, updatePricing, type DocLine } from "../lib/db";
import { altaSiProcede, enviarCambiosDePrecio, enviarPvpDeLinea } from "../lib/bohaoAlta";
import { sincronizarConBohao } from "../lib/bohaoAuto";
import type { CatalogProduct } from "../lib/catalog";
import { findScannedLine, forgetBoxCode, loadBoxCodes, rememberBoxCode } from "../lib/boxCodes";
import { formatEur, formatQty } from "../lib/num";
import { docTotal, docTotalWithTax, hasLineTaxes, lineAmount, pricingOf, showsIva, unitPrice } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { CheaperInDoc } from "../components/Cheaper";
import { exportDocToExcel } from "../lib/export";
import { originalFileUrl } from "../lib/sync";
import { setWorkerName, useWorkerName } from "../lib/worker";
import { useHoldReload } from "../lib/appReload";

export default function DocDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const doc = useLiveQuery(() => db.docs.get(id), [id]);
  const lines = useLiveQuery(() => db.lines.where("docId").equals(id).sortBy("pos"), [id]);
  // Lo que hay ahora en Bohao (catálogo sincronizado) para cada línea
  const bohaoPorClave = useLiveQuery(async () => {
    const claves = [...new Set((lines ?? []).map((l) => l.key).filter((k) => k))];
    const prods = await Promise.all(claves.map(catalogProduct));
    return new Map(claves.flatMap((k, i) => (prods[i] ? [[k, prods[i]!] as const] : [])));
  }, [lines]) ?? new Map<string, CatalogProduct>();
  const hasLocalFile = useLiveQuery(async () => !!(await db.files.get(id)), [id]);
  const boxCodes = useLiveQuery(loadBoxCodes, []);
  const worker = useWorkerName();
  const [nameDraft, setNameDraft] = useState("");
  const [params] = useSearchParams();
  const [checking, setChecking] = useState(params.get("comprobar") === "1");
  const [open, setOpen] = useState<DocLine | null>(null);
  /** Aviso para la ventana de cantidad que se acaba de abrir */
  const [sheetNotice, setSheetNotice] = useState("");
  /** Código recordado («Es este producto») con el que se ha abierto la ventana; "" = se abrió con su propio código */
  const [viaCode, setViaCode] = useState("");
  /** Código escaneado que no está en el albarán */
  const [missing, setMissing] = useState<{ code: string; picking: boolean } | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<{ meta: { supplier: string; number: string; date: string }; lines: EditableLine[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [showPricing, setShowPricing] = useState(false);
  const [filter, setFilter] = useState<"all" | "todo" | "diff">(params.get("filtro") === "diferencias" ? "diff" : "all");

  useHoldReload("albaran", !!editing || !!open);

  // Envío automático a Bohao: alta de productos nuevos y, al terminar de comprobar, el albarán completo
  // (el catálogo puede terminar de bajar con el albarán ya abierto: entonces se vuelve a mirar)
  const hayCatalogo = useLiveQuery(async () => !!(await db.meta.get("catalog")), []);
  // Lo contado aquí y aún sin subir: el agente lee el total de la base de datos compartida, así que se espera a que suba
  const porSubir = useLiveQuery(async () => countsPending((lines ?? []).map((l) => l.id)), [lines]);
  useEffect(() => {
    if (doc && lines && porSubir === false) void sincronizarConBohao(doc, lines, undefined, false, checking);
  }, [doc, lines, hayCatalogo, porSubir, checking]);
  // Al salir de la pantalla se da por terminado de comprobar
  const alSalir = useRef<() => void>(() => {});
  alSalir.current = () => {
    if (doc && lines && checking) void sincronizarConBohao(doc, lines);
  };
  useEffect(() => () => alSalir.current(), []);

  /** Ejecuta una acción y, si falla, lo muestra en pantalla en vez de no hacer nada. */
  async function attempt(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (e) {
      console.error(e);
      setError(`${t("No se pudo guardar. Inténtalo de nuevo.")} ${e instanceof Error ? e.message : ""}`);
    }
  }

  if (doc === undefined || lines === undefined || boxCodes === undefined) return <div className="card text-slate-600">…</div>;
  if (!doc) return <div className="card">—</div>;

  const findLine = (code: string) => findScannedLine(code, lines, doc.supplier, boxCodes);

  /** Abre la ventana de cantidad. `via` = código recordado con el que se ha llegado (para poder corregirlo) */
  function openLine(line: DocLine, via = "", notice = "") {
    setFlash(null);
    setMissing(null);
    setSheetNotice(notice);
    setViaCode(via);
    setOpen(line);
  }

  function onScan(code: string) {
    const found = findLine(code);
    if (!found) {
      navigator.vibrate?.([80, 60, 80]);
      setFlash(null);
      setMissing({ code, picking: false });
      return;
    }
    openLine(found.line, found.remembered ? code : "");
  }

  /** «Es este producto»: se recuerda el código y se sigue contando con normalidad */
  async function rememberAs(code: string, line: DocLine) {
    await attempt(async () => {
      await rememberBoxCode(code, line, doc!.supplier);
      openLine(line, code);
    });
  }

  /** «No es este producto»: se olvida y se vuelve a preguntar cuál es */
  async function correctCode(code: string) {
    await attempt(async () => {
      await forgetBoxCode(code);
      setOpen(null);
      setMissing({ code, picking: true });
    });
  }

  /** Con la ventana de cantidad abierta llega un código (la pistola escribió en la casilla) */
  function onScanInSheet(current: DocLine, code: string): "opened" | "same" | "missing" {
    const found = findLine(code);
    if (!found) {
      navigator.vibrate?.([80, 60, 80]);
      return "missing";
    }
    const { line } = found;
    const via = found.remembered ? code : "";
    // Mismo producto: si tiene varias líneas, se sigue en la que está abierta
    if (line.id === current.id || (line.key !== "" && line.key === current.key)) {
      setViaCode(via);
      return "same";
    }
    // Otro producto: lo escrito para el anterior NO se guarda (no se sabe si era una cantidad de verdad)
    const name = `«${current.description || current.ean}»`;
    openLine(
      line,
      via,
      current.checkedAt
        ? `${t("Lo escrito para")} ${name} ${t("no se ha guardado")} (${t("se queda en")} ${formatQty(current.received)}). ${t("Ahora estás en este producto.")}`
        : `${name} ${t("sigue sin comprobar.")} ${t("Ahora estás en este producto.")}`,
    );
    return "opened";
  }

  async function confirmLine(line: DocLine, salePrice: number | null, delta: number) {
    await attempt(async () => {
      // Se guarda lo que ha contado esta persona (+24); si otro móvil cuenta a la vez, se suman
      const received = await addCount(line.id, delta, worker, salePrice);
      if (doc) void altaSiProcede(doc, line, salePrice);
      if (doc) void enviarPvpDeLinea(doc, line, salePrice);
      setOpen(null);
      const d = line.qty == null ? 0 : received - line.qty;
      // Si ya se llevaba algo, se enseña la suma: «+24 → 48 uds»
      const sum = line.checkedAt && delta !== received ? `${delta < 0 ? "−" : "+"}${formatQty(Math.abs(delta))} → ` : "";
      setFlash({
        ok: d === 0,
        text: `${line.description} · ${sum}${formatQty(received)} ${t("uds")}${d === 0 ? "" : ` · ${d < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(d))}`}`,
      });
    });
  }

  async function removeDoc() {
    if (!window.confirm(t("¿Borrar este albarán?"))) return;
    await attempt(async () => {
      await deleteDocument(id);
      navigate("/albaranes", { replace: true });
    });
  }

  async function saveEdit() {
    if (!editing) return;
    const clean = editing.lines.map(fromEditable).filter((l) => l.description || l.ean || l.ref);
    if (clean.length === 0) return;
    setSaving(true);
    await attempt(async () => {
      await updateDocument(id, editing.meta, clean);
      if (doc && lines) await enviarCambiosDePrecio(doc, lines, clean);
      setEditing(null);
    });
    setSaving(false);
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="card space-y-3">
          <h2 className="font-bold">{t("Editar albarán")}</h2>
          <div>
            <label className="label">{t("Proveedor")}</label>
            <input className="input" value={editing.meta.supplier} onChange={(e) => setEditing({ ...editing, meta: { ...editing.meta, supplier: e.target.value } })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">{t("Número")}</label>
              <input className="input" value={editing.meta.number} onChange={(e) => setEditing({ ...editing, meta: { ...editing.meta, number: e.target.value } })} />
            </div>
            <div>
              <label className="label">{t("Fecha")}</label>
              <input className="input" type="date" value={editing.meta.date} onChange={(e) => setEditing({ ...editing, meta: { ...editing.meta, date: e.target.value } })} />
            </div>
          </div>
        </div>
        {error && (
          <p className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
            <Icon name="alert" className="mt-0.5" /> {error}
          </p>
        )}
        <PricingControls value={pricingOf(doc)} onChange={(patch) => void attempt(() => updatePricing(doc.id, patch))} />
        <LinesEditor lines={editing.lines} onChange={(l) => setEditing({ ...editing, lines: l })} pricing={pricingOf(doc)} />
        <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2 flex gap-2">
          <button type="button" className="btn-secondary flex-1 !min-h-11 !py-2" onClick={() => setEditing(null)}>
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2] !min-h-[52px] !py-2" disabled={saving} onClick={saveEdit}>
            <Icon name="check" /> {t("Guardar")}
          </button>
        </div>
      </div>
    );
  }

  const done = lines.filter((l) => l.checkedAt).length;
  const pricing = pricingOf(doc);
  const total = docTotal(lines, pricing);
  const lineTaxes = hasLineTaxes(lines, pricing);

  async function openOriginal() {
    if (!doc) return;
    // Se abre la pestaña ya (si se abre después de esperar, el móvil la puede bloquear)
    const win = window.open("", "_blank");
    await attempt(async () => {
      const url = await originalFileUrl(doc);
      if (!url) {
        win?.close();
        setError(t("El archivo original solo se puede ver con conexión y la sesión iniciada."));
        return;
      }
      if (win) win.location.href = url;
      else window.location.href = url;
    });
  }

  const pct = lines.length ? Math.round((done / lines.length) * 100) : 0;
  const issues = lines.filter((l) => l.checkedAt && l.qty != null && l.received !== l.qty).length;
  const shown = lines.filter((l) => (filter === "todo" ? !l.checkedAt : filter === "diff" ? l.checkedAt && l.qty != null && l.received !== l.qty : true));

  return (
    <div className="space-y-4">
      {error && (
        <p className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
          <Icon name="alert" className="mt-0.5" /> {error}
        </p>
      )}

      <div className="card space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold leading-tight tracking-tight">{doc.supplier || doc.fileName}</h1>
            <p className="mt-0.5 text-sm text-slate-600">{[doc.number, doc.date].filter(Boolean).join(" · ") || "—"}</p>
          </div>
          <button
            type="button"
            className="btn-secondary shrink-0 px-4 py-2"
            onClick={() => setEditing({ meta: { supplier: doc.supplier, number: doc.number, date: doc.date }, lines: lines.map(toEditable) })}
          >
            {t("Editar")}
          </button>
        </div>
        <div className={`grid gap-2 text-center ${showsIva(pricing) ? "grid-cols-3" : "grid-cols-2"}`}>
          <div className="rounded-2xl bg-slate-50 px-2 py-2">
            <div className="text-sm font-medium text-slate-600">{t("líneas")}</div>
            <div className="text-lg font-bold">{doc.lineCount}</div>
          </div>
          <div className="rounded-2xl bg-slate-50 px-2 py-2">
            <div className="text-sm font-medium text-slate-600">{t("Total")}</div>
            <div className="text-lg font-bold">{formatEur(total)}</div>
          </div>
          {showsIva(pricing) && (
            <div className="rounded-2xl bg-blue-50 px-2 py-2">
              <div className="text-sm font-medium text-blue-800">
                {t("Total con IVA")}
                {pricing.pricesWithIva || lineTaxes ? "" : ` (${pricing.ivaRate}%)`}
              </div>
              <div className="text-lg font-bold text-[var(--brand)]">{formatEur(docTotalWithTax(lines, pricing))}</div>
            </div>
          )}
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between text-sm">
            <span className="font-medium text-slate-600">
              {t("Comprobado")} {done}/{lines.length}
            </span>
            {issues > 0 && <span className="chip bg-amber-100 text-amber-800">{issues} {t("con diferencias")}</span>}
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full rounded-full transition-all ${pct === 100 && !issues ? "bg-emerald-500" : "bg-[var(--brand)]"}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>

      {/* Un solo aviso, y no mientras se comprueba la mercancía (para no estorbar el 对货) */}
      {!checking && <CheaperInDoc docId={doc.id} />}

      {!checking &&
        (showPricing ? (
          <div className="space-y-2">
            <PricingControls value={pricing} onChange={(patch) => void attempt(() => updatePricing(doc.id, patch))} />
            <button type="button" className="btn-secondary w-full" onClick={() => setShowPricing(false)}>
              {t("Cerrar")}
            </button>
          </div>
        ) : (
          <div className="card flex items-center justify-between gap-3 py-3">
            <span className="text-base text-slate-700">
              {pricing.pricesWithIva ? t("Ya llevan IVA") : `${t("No llevan IVA (se suma)")} · ${pricing.ivaRate ?? 21}%`}
            </span>
            <button type="button" className="btn-secondary shrink-0 px-4 py-2" onClick={() => setShowPricing(true)}>
              {t("Cambiar")}
            </button>
          </div>
        ))}

      <button type="button" className={checking ? "btn-secondary w-full py-5 text-lg" : "btn-primary w-full py-6 text-xl"} onClick={() => setChecking(!checking)}>
        {checking ? (
          t("Terminar de comprobar")
        ) : (
          t("Comprobar mercancía")
        )}
      </button>

      {checking && !worker && (
        <form
          className="card space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (nameDraft.trim()) setWorkerName(nameDraft);
          }}
        >
          <label className="label flex items-center gap-1.5">
            <Icon name="user" className="h-4 w-4" /> {t("¿Quién comprueba? Escribe tu nombre")}
          </label>
          <div className="flex gap-2">
            <input className="input" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} autoFocus />
            <button className="btn-primary shrink-0" type="submit">
              {t("Guardar")}
            </button>
          </div>
        </form>
      )}

      {checking && worker && (
        <div className="card space-y-3">
          {done === 0 && <p className="rounded-2xl bg-blue-50 p-3 text-center text-lg font-bold text-blue-900">{t("Ahora coge cada producto de la caja y escanéalo")}</p>}
          <p className="text-center text-sm text-slate-600">{t("Escanea un producto o toca una línea")}</p>
          {!open && <KeyboardScan onCode={onScan} />}
          <div className="overflow-hidden rounded-2xl">
            <Scanner onCode={onScan} paused={!!open || !!missing?.picking} />
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!typed.trim()) return;
              onScan(typed.trim());
              setTyped("");
            }}
          >
            <input className="input" placeholder={t("Escribir código")} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" inputMode="numeric" />
            <button className="btn-secondary shrink-0 whitespace-nowrap" type="submit" aria-label={t("Buscar")}>
              <Icon name="search" />
            </button>
          </form>
          {missing && (
            <MissingCode
              key={missing.code}
              code={missing.code}
              lines={lines}
              picking={missing.picking}
              onPicking={(picking) => setMissing({ code: missing.code, picking })}
              onPick={(line) => void rememberAs(missing.code, line)}
            />
          )}
          {flash && (
            <p className={`flex items-center justify-center gap-2 rounded-2xl p-3 text-center font-semibold ${flash.ok ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>
              <Icon name={flash.ok ? "check" : "alert"} /> {flash.text}
            </p>
          )}
          <p className="text-center text-sm text-slate-600">
            <Icon name="user" className="mr-1 inline h-3.5 w-3.5" />
            {worker}
          </p>
        </div>
      )}

      {lines && <BohaoEstado doc={doc} lines={lines} />}

      {!checking && (
        <MoreOptions title="Más opciones: borrar, exportar, ver original">
          <button type="button" className="btn-danger w-full" onClick={removeDoc}>
            {t("Borrar")}
          </button>
          {(doc.filePath || hasLocalFile) && (
            <button type="button" className="btn-secondary w-full" onClick={openOriginal}>
              {t("Ver documento original")}
            </button>
          )}
          <button type="button" className="btn-secondary w-full" onClick={() => attempt(() => exportDocToExcel(doc, lines))}>
            {t("Exportar a Excel")}
          </button>
        </MoreOptions>
      )}

      {(lines.length > 8 || filter !== "all") && (
        <div className="flex gap-2" role="group" aria-label={t("líneas")}>
          {([["all", "Todas"], ["todo", "Pendientes"], ["diff", "Con diferencias"]] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              className={`flex-1 rounded-2xl px-2 py-3 text-base font-semibold ${filter === k ? "bg-blue-700 text-white" : "bg-white text-slate-700 ring-1 ring-slate-300"}`}
              onClick={() => setFilter(k)}
            >
              {t(label)}
            </button>
          ))}
        </div>
      )}
      <ul className="space-y-2">
        {shown.length === 0 && (
          <li className="card text-center text-base text-slate-600">
            {lines.length === 0 ? t("Este albarán no tiene líneas. Pulsa «Editar» para añadirlas.") : t("No hay líneas en este filtro")}
          </li>
        )}
        {shown.map((l) => {
          const diff = l.qty == null ? 0 : l.received - l.qty;
          const state = !l.checkedAt ? "todo" : diff === 0 ? "ok" : "diff";
          return (
            <li key={l.id}>
              <button
                type="button"
                className={`card relative block w-full overflow-hidden p-3 pl-4 text-left transition active:scale-[0.99] ${state === "ok" ? "bg-emerald-50/40" : state === "diff" ? "bg-amber-50/50" : ""}`}
                onClick={() => openLine(l)}
              >
                <span
                  className={`absolute inset-y-0 left-0 w-1 ${state === "ok" ? "bg-emerald-500" : state === "diff" ? "bg-amber-400" : "bg-transparent"}`}
                />
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold leading-snug">{l.description || "—"}</span>
                  {state === "ok" && (
                    <span className="chip shrink-0 bg-emerald-100 text-emerald-800">
                      <Icon name="check" className="h-3.5 w-3.5" /> {t("Comprobado")}
                    </span>
                  )}
                  {state === "diff" && (
                    <span className="chip shrink-0 bg-amber-100 text-amber-800">
                      {diff < 0 ? `${t("Faltan")} ${formatQty(-diff)}` : `${t("Sobran")} ${formatQty(diff)}`}
                    </span>
                  )}
                </div>
                <div className="font-mono text-sm text-slate-600">
                  {l.ean || t("Sin código")} {l.ref && `· ${l.ref}`}
                </div>
                <div className={`mt-2 grid gap-2 text-sm grid-cols-2`}>
                  <div>
                    <div className="text-sm text-slate-600">{t("Cantidad")}</div>
                    <div className="font-semibold">
                      {l.checkedAt ? (
                        <>
                          {formatQty(l.received)}
                          <span className="font-normal text-slate-600"> / {formatQty(l.qty)}</span>
                          <span className="block text-sm font-normal text-slate-600">{t("Toca para corregir")}</span>
                        </>
                      ) : (
                        formatQty(l.qty)
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-sm text-slate-600">{t("Precio")}</div>
                    <div className="font-semibold">{formatEur(unitPrice(l, pricing))}</div>
                  </div>
                </div>
                {(
                  <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-600">
                    {l.discount ? (
                      <span>
                        {t("Dto %")}: {l.discount}
                      </span>
                    ) : null}
                    {l.salePrice != null && (
                      <span className="text-sm font-semibold text-blue-700">
                        {t("PVP")} {formatEur(l.salePrice)}
                      </span>
                    )}
                    {bohaoPorClave.get(l.key)?.pvp != null && (
                      <span className="text-sm text-slate-700">
                        {t("Ahora en Bohao")}: {bohaoPorClave.get(l.key)!.pvp! > 0 ? formatEur(bohaoPorClave.get(l.key)!.pvp) : t("Sin precio")}
                      </span>
                    )}
                    <span>
                      {t("Importe")}: {formatEur(lineAmount(l, pricing))}
                    </span>
                    {l.checkedBy && (
                      <span>
                        <Icon name="user" className="mr-0.5 inline h-3 w-3" />
                        {l.checkedBy}
                      </span>
                    )}
                  </div>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {open && (
        <CheckSheet
          key={open.id}
          line={open}
          pricing={pricing}
          bohao={bohaoPorClave.get(open.key) ?? null}
          onClose={() => setOpen(null)}
          onConfirm={(_total, pvp, delta) => confirmLine(open, pvp, delta)}
          onScanned={(code) => onScanInSheet(open, code)}
          notice={sheetNotice}
          viaCode={viaCode}
          onRemember={(code) =>
            attempt(async () => {
              await rememberBoxCode(code, open, doc.supplier);
              setViaCode(code);
            })
          }
          onWrongCode={() => void correctCode(viaCode)}
          onUncheck={() =>
            attempt(async () => {
              await uncheckLine(open.id, worker);
              setOpen(null);
            })
          }
        />
      )}
    </div>
  );
}
