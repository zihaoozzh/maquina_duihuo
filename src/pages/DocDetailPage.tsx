import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import Scanner from "../components/Scanner";
import CheckSheet from "../components/CheckSheet";
import BohaoPanel from "../components/BohaoPanel";
import LinesEditor, { fromEditable, toEditable, type EditableLine } from "../components/LinesEditor";
import PricingControls from "../components/PricingControls";
import { checkLine, db, deleteDocument, updateDocument, updatePricing, type DocLine } from "../lib/db";
import { barcodeKey } from "../lib/ean";
import { formatEur, formatQty } from "../lib/num";
import { docTotal, lineAmount, pricingOf, showsIva, unitPrice, withVat } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { exportDocToExcel } from "../lib/export";
import { originalFileUrl } from "../lib/sync";
import { setWorkerName, useWorkerName } from "../lib/worker";

export default function DocDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const doc = useLiveQuery(() => db.docs.get(id), [id]);
  const lines = useLiveQuery(() => db.lines.where("docId").equals(id).sortBy("pos"), [id]);
  const hasLocalFile = useLiveQuery(async () => !!(await db.files.get(id)), [id]);
  const worker = useWorkerName();
  const [nameDraft, setNameDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState<DocLine | null>(null);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<{ meta: { supplier: string; number: string; date: string }; lines: EditableLine[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");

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
  const [showPricing, setShowPricing] = useState(false);

  if (doc === undefined || lines === undefined) return <div className="card text-slate-500">…</div>;
  if (!doc) return <div className="card">—</div>;

  function onScan(code: string) {
    const key = barcodeKey(code);
    const ref = code.trim().toLowerCase();
    const matches = (l: DocLine) => (key !== "" && l.key === key) || (ref !== "" && l.ref.trim().toLowerCase() === ref);
    // La primera línea con ese código (o referencia) que aún no esté comprobada
    const line = lines!.find((l) => matches(l) && !l.checkedAt) ?? lines!.find(matches);
    if (!line) {
      navigator.vibrate?.([80, 60, 80]);
      setFlash({ ok: false, text: `${code} · ${t("No está en este albarán")}` });
      return;
    }
    setFlash(null);
    setOpen(line);
  }

  async function confirmLine(line: DocLine, received: number) {
    await attempt(async () => {
      await checkLine(line.id, received, worker);
      setOpen(null);
      setFlash({ ok: true, text: `✓ ${line.description} · ${formatQty(received)}` });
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
        <div className="sticky bottom-[calc(4.6rem+env(safe-area-inset-bottom))] -mx-4 flex gap-2 bg-[var(--bg)]/90 px-4 py-3 backdrop-blur-md">
          <button type="button" className="btn-secondary flex-1" onClick={() => setEditing(null)}>
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2]" disabled={saving} onClick={saveEdit}>
            <Icon name="check" /> {t("Guardar")}
          </button>
        </div>
      </div>
    );
  }

  const done = lines.filter((l) => l.checkedAt).length;
  const pricing = pricingOf(doc);
  const total = docTotal(lines, pricing);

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
            <p className="mt-0.5 text-sm text-slate-500">{[doc.number, doc.date].filter(Boolean).join(" · ") || "—"}</p>
          </div>
          <div className="flex shrink-0 gap-1">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setEditing({ meta: { supplier: doc.supplier, number: doc.number, date: doc.date }, lines: lines.map(toEditable) })}
            >
              <Icon name="edit" className="h-4 w-4" /> {t("Editar")}
            </button>
            <button type="button" className="btn-ghost text-red-600" onClick={removeDoc}>
              <Icon name="trash" className="h-4 w-4" /> {t("Borrar")}
            </button>
          </div>
        </div>
        <div className={`grid gap-2 text-center ${showsIva(pricing) ? "grid-cols-3" : "grid-cols-2"}`}>
          <div className="rounded-xl bg-slate-50 px-2 py-2">
            <div className="text-[11px] font-medium text-slate-500">{t("líneas")}</div>
            <div className="text-lg font-bold">{doc.lineCount}</div>
          </div>
          <div className="rounded-xl bg-slate-50 px-2 py-2">
            <div className="text-[11px] font-medium text-slate-500">{t("Total")}</div>
            <div className="text-lg font-bold">{formatEur(total)}</div>
          </div>
          {showsIva(pricing) && (
            <div className="rounded-xl bg-blue-50 px-2 py-2">
              <div className="text-[11px] font-medium text-blue-700/70">
                {t("Total con IVA")}
                {pricing.pricesWithIva ? "" : ` (${pricing.ivaRate}%)`}
              </div>
              <div className="text-lg font-bold text-[var(--brand)]">{formatEur(withVat(total, pricing))}</div>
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

      <button type="button" className="btn-secondary w-full" onClick={() => setShowPricing(!showPricing)}>
        <Icon name="settings" /> {t("Ajustes de precios")}
      </button>
      {showPricing && <PricingControls value={pricing} onChange={(patch) => void attempt(() => updatePricing(doc.id, patch))} />}

      {!checking && <BohaoPanel doc={doc} lines={lines} />}

      <button type="button" className={checking ? "btn-secondary w-full" : "btn-primary w-full"} onClick={() => setChecking(!checking)}>
        {checking ? (
          <>
            <Icon name="x" /> {t("Terminar de comprobar")}
          </>
        ) : (
          <>
            <Icon name="scan" /> {t("Comprobar mercancía")}
          </>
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
          <p className="text-center text-sm text-slate-500">{t("Escanea un producto o toca una línea")}</p>
          <div className="overflow-hidden rounded-xl">
            <Scanner onCode={onScan} paused={!!open} />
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
          {flash && (
            <p className={`flex items-center justify-center gap-2 rounded-xl p-3 text-center font-semibold ${flash.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
              <Icon name={flash.ok ? "check" : "alert"} /> {flash.text}
            </p>
          )}
          <p className="text-center text-xs text-slate-400">
            <Icon name="user" className="mr-1 inline h-3.5 w-3.5" />
            {worker}
          </p>
        </div>
      )}

      <ul className="space-y-2">
        {lines.map((l) => {
          const diff = l.qty == null ? 0 : l.received - l.qty;
          const state = !l.checkedAt ? "todo" : diff === 0 ? "ok" : "diff";
          return (
            <li key={l.id}>
              <button
                type="button"
                className={`card relative block w-full overflow-hidden p-3 pl-4 text-left transition active:scale-[0.99] ${state === "ok" ? "bg-emerald-50/40" : state === "diff" ? "bg-amber-50/50" : ""}`}
                onClick={() => setOpen(l)}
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
                <div className="font-mono text-xs text-slate-400">
                  {l.ean || t("Sin código")} {l.ref && `· ${l.ref}`}
                </div>
                <div className={`mt-2 grid gap-2 text-sm ${showsIva(pricing) ? "grid-cols-3" : "grid-cols-2"}`}>
                  <div>
                    <div className="text-[11px] text-slate-400">{t("Cantidad")}</div>
                    <div className="font-semibold">
                      {l.checkedAt ? (
                        <>
                          {formatQty(l.received)}
                          <span className="font-normal text-slate-400"> / {formatQty(l.qty)}</span>
                        </>
                      ) : (
                        formatQty(l.qty)
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">{t("Precio")}</div>
                    <div className="font-semibold">{formatEur(unitPrice(l, pricing))}</div>
                  </div>
                  {showsIva(pricing) && (
                    <div>
                      <div className="text-[11px] text-slate-400">{t("Con IVA")}</div>
                      <div className="font-semibold text-[var(--brand)]">{formatEur(withVat(unitPrice(l, pricing), pricing))}</div>
                    </div>
                  )}
                </div>
                {(
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500">
                    {l.discount ? (
                      <span>
                        {t("Dto %")}: {l.discount}
                      </span>
                    ) : null}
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

      <div className="grid grid-cols-2 gap-2">
        {(doc.filePath || hasLocalFile) && (
          <button type="button" className="btn-secondary col-span-2" onClick={openOriginal}>
            <Icon name="file" /> {t("Ver documento original")}
          </button>
        )}
        <button type="button" className="btn-secondary col-span-2" onClick={() => attempt(() => exportDocToExcel(doc, lines))}>
          <Icon name="download" /> {t("Exportar a Excel")}
        </button>
      </div>

      {open && (
        <CheckSheet
          key={open.id}
          line={open}
          pricing={pricing}
          onClose={() => setOpen(null)}
          onConfirm={(n) => confirmLine(open, n)}
          onUncheck={() =>
            attempt(async () => {
              await checkLine(open.id, null);
              setOpen(null);
            })
          }
        />
      )}
    </div>
  );
}
