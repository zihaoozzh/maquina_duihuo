import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import CheckSheet from "../components/CheckSheet";
import BohaoEstado from "../components/BohaoEstado";
import { ask } from "../components/ConfirmDialog";
import { beep } from "../lib/sound";
import { say } from "../lib/voice";
import { isDiff, sendShortage, shortageText } from "../lib/shortage";
import Steps from "../components/Steps";
import LineRow from "../components/LineRow";
import SupplierPicker from "../components/SupplierPicker";
import LinesEditor, { fromEditable, toEditable, type EditableLine } from "../components/LinesEditor";
import MoreOptions from "../components/MoreOptions";
import PricingControls from "../components/PricingControls";
import { catalogProduct, checkLine, db, deleteDocument, updateDocument, updatePricing, type DocLine } from "../lib/db";
import { altaSiProcede, enviarCambiosDePrecio, enviarPvpDeLinea } from "../lib/bohaoAlta";
import { sincronizarConBohao } from "../lib/bohaoAuto";
import { normalizeText } from "../lib/parse";
import type { CatalogProduct } from "../lib/catalog";
import { barcodeKey } from "../lib/ean";
import { formatDate, formatEur, formatQty } from "../lib/num";
import { docTotalWithTax, pricingOf } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { exportDocToExcel } from "../lib/export";
import { originalFileUrl } from "../lib/sync";
import { useWorkerName } from "../lib/worker";
import { useBackToClose } from "../lib/backToClose";
import { useHoldReload } from "../lib/appReload";

/** Aparte de la ventana: al pasar de un producto a otro con la pistola, «atrás» sigue siendo un solo paso */
function BackToClose({ onClose }: { onClose: () => void }) {
  useBackToClose(onClose);
  return null;
}

export default function DocDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const doc = useLiveQuery(async () => (await db.docs.get(id)) ?? null, [id]);
  const lines = useLiveQuery(() => db.lines.where("docId").equals(id).sortBy("pos"), [id]);
  // Lo que hay ahora en Bohao (catálogo sincronizado) para cada línea
  const bohaoPorClave = useLiveQuery(async () => {
    const claves = [...new Set((lines ?? []).map((l) => l.key).filter((k) => k))];
    const prods = await Promise.all(claves.map(catalogProduct));
    return new Map(claves.flatMap((k, i) => (prods[i] ? [[k, prods[i]!] as const] : [])));
  }, [lines]) ?? new Map<string, CatalogProduct>();
  const hasLocalFile = useLiveQuery(async () => !!(await db.files.get(id)), [id]);
  const worker = useWorkerName();
  const [open, setOpen] = useState<DocLine | null>(null);
  /** Aviso para la ventana del producto que se acaba de abrir */
  const [sheetNotice, setSheetNotice] = useState("");
  const [flash, setFlash] = useState<{ kind: "ok" | "diff" | "bad"; text: string } | null>(null);
  const [editing, setEditing] = useState<{ meta: { supplier: string; number: string; date: string }; lines: EditableLine[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  /** El aviso para el proveedor se ha copiado (este aparato no tiene «Compartir») */
  const [sent, setSent] = useState(false);
  /** Se ha entrado con productos por comprobar: al acabar se enseña «Todo comprobado» con el botón de volver */
  const wasPending = useRef(false);

  useHoldReload("albaran", !!editing || !!open);

  // Envío automático a Bohao: alta de productos nuevos y, al terminar de comprobar, el albarán completo
  // (el catálogo puede terminar de bajar con el albarán ya abierto: entonces se vuelve a mirar)
  const hayCatalogo = useLiveQuery(async () => !!(await db.meta.get("catalog")), []);
  useEffect(() => {
    if (doc && lines) void sincronizarConBohao(doc, lines);
  }, [doc, lines, hayCatalogo]);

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

  if (doc === undefined || lines === undefined) return <div className="card text-slate-600">{t("Cargando…")}</div>;
  if (!doc)
    return (
      <div className="card space-y-4 text-center">
        <p className="text-lg font-semibold">{t("Este albarán ya no existe")}</p>
        <Link to="/albaranes" className="btn-primary w-full">
          {t("Ver mis albaranes")}
        </Link>
      </div>
    );

  const matchesCode = (l: DocLine, code: string) => {
    const key = barcodeKey(code);
    const ref = code.trim().toLowerCase();
    return (key !== "" && l.key === key) || (ref !== "" && l.ref.trim().toLowerCase() === ref);
  };

  /** Escrito a mano: también valen los últimos números del código (etiqueta rota o borrosa) o parte del nombre */
  const typedCode = typed.trim().toLowerCase();
  const matchesTyped = (l: DocLine) => typedCode.length < 3 || matchesCode(l, typedCode) || l.ean.endsWith(typedCode) || l.ref.toLowerCase().endsWith(typedCode) || normalizeText(l.description).includes(normalizeText(typedCode));

  function openSheet(line: DocLine) {
    setSheetNotice("");
    setOpen(line);
  }

  /** La primera línea con ese código (o referencia) que aún no esté comprobada */
  const findLine = (matches: (l: DocLine) => boolean) => lines!.find((l) => matches(l) && !l.checkedAt) ?? lines!.find(matches);

  /** Código de la pistola con la ventana de un producto abierta: nunca se guarda como cantidad ni como precio */
  function onScanInSheet(current: DocLine, code: string): string | null {
    const line = findLine((l) => matchesCode(l, code));
    beep(!!line);
    if (!line) return `${code} · ${t("No está en este albarán")}`;
    if (line.id === current.id || (line.key !== "" && line.key === current.key)) return t("Ya estás en este producto: escribe cuántas.");
    setFlash(null);
    setSheetNotice(current.checkedAt ? "" : `${current.description || current.ean}: ${t("sigue sin comprobar.")}`);
    setOpen(line);
    return null;
  }

  function openCode(code: string, matches: (l: DocLine) => boolean) {
    const line = findLine(matches);
    if (!line) {
      navigator.vibrate?.([80, 60, 80]);
      beep(false);
      say(t("No está en este albarán"));
      setFlash({ kind: "bad", text: `${code} · ${t("No está en este albarán")}` });
      return;
    }
    beep(true);
    say(line.checkedAt ? t("Este ya está comprobado") : line.qty == null ? t("¿Cuántas han llegado?") : `${formatQty(line.qty)} ${line.qty === 1 ? t("unidad") : t("unidades")}`);
    setFlash(null);
    openSheet(line);
  }

  async function confirmLine(line: DocLine, received: number, salePrice: number | null) {
    await attempt(async () => {
      await checkLine(line.id, received, worker, salePrice);
      if (doc) void altaSiProcede(doc, line, salePrice);
      if (doc) void enviarPvpDeLinea(doc, line, salePrice);
      setOpen(null);
      if (lines!.every((l) => l.id === line.id || l.checkedAt)) say(t("Todo comprobado"));
      const d = line.qty == null ? 0 : received - line.qty;
      setFlash({
        kind: d === 0 ? "ok" : "diff",
        text: `${line.description} · ${formatQty(received)} ${t("uds")}${d === 0 ? "" : ` · ${d < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(d))}`}`,
      });
    });
  }

  async function removeDoc() {
    if (!(await ask({ text: t("¿Borrar este albarán?"), detail: `${doc?.supplier ?? ""}\n${t("No se puede recuperar.")}`, yes: t("Sí, borrar"), danger: true }))) return;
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
            <div className="label">{t("Proveedor")}</div>
            <button type="button" className="input flex items-center justify-between gap-2 text-left" onClick={() => setChoosing(true)}>
              <span className="min-w-0 truncate">{editing.meta.supplier || "—"}</span>
              <span className="shrink-0 text-base font-semibold text-blue-700">{t("Cambiar")}</span>
            </button>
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
        {choosing && (
          <SupplierPicker
            onClose={() => setChoosing(false)}
            onPick={(name) => {
              setEditing({ ...editing, meta: { ...editing.meta, supplier: name } });
              setChoosing(false);
            }}
          />
        )}
        {error && (
          <p className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
            <Icon name="alert" className="mt-0.5" /> {error}
          </p>
        )}
        <PricingControls value={pricingOf(doc)} onChange={(patch) => void attempt(() => updatePricing(doc.id, patch))} />
        <LinesEditor lines={editing.lines} onChange={(l) => setEditing({ ...editing, lines: l })} pricing={pricingOf(doc)} />
        <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2 flex gap-2">
          <button type="button" className="btn-secondary flex-1 !min-h-12 !py-2" onClick={() => setEditing(null)}>
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2] !min-h-[52px] !py-2" disabled={saving} onClick={saveEdit}>
            <Icon name="check" /> {t("Guardar")}
          </button>
        </div>
      </div>
    );
  }

  const pricing = pricingOf(doc);
  const todo = lines.filter((l) => !l.checkedAt);
  // Lo último comprobado arriba, para ver al momento lo que se acaba de hacer
  const done = lines.filter((l) => l.checkedAt).sort((a, b) => (b.checkedAt ?? 0) - (a.checkedAt ?? 0));
  const issues = done.filter(isDiff);
  const finished = lines.length > 0 && todo.length === 0;
  if (lines.length > 0 && !finished) wasPending.current = true;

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

  const list = "divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white";
  const pct = lines.length ? Math.round((done.length / lines.length) * 100) : 0;
  const todoShown = todo.filter(matchesTyped);
  const doneShown = finished ? [...issues, ...done.filter((l) => !isDiff(l))] : done.filter(matchesTyped);
  const flashStyle = { ok: "bg-emerald-50 text-emerald-900", diff: "bg-amber-50 text-amber-900", bad: "bg-red-50 text-red-800" };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
          <Icon name="alert" className="mt-0.5" /> {error}
        </p>
      )}

      {!finished && lines.length > 0 && <Steps now={3} />}

      <div className="space-y-2 px-1">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="min-w-0 truncate text-2xl font-extrabold text-slate-900">{doc.supplier || doc.fileName}</h1>
          {!finished && lines.length > 0 && (
            <span className="shrink-0 text-xl font-bold text-blue-700">
              {t("Quedan")} {todo.length}
            </span>
          )}
        </div>
        {!finished && (
          <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("Comprobado")}>
            <div className="h-full rounded-full bg-blue-700 transition-all" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      {finished && (
        <div className="card space-y-4 py-6 text-center">
          <p>
            <span className="stamp">{t("Comprobado")}</span>
          </p>
          <p className={`text-xl font-bold ${issues.length ? "text-amber-800" : "text-slate-900"}`}>
            {issues.length ? `${t("Productos que no coinciden")}: ${issues.length}` : t("Ha llegado todo bien")}
          </p>
          {issues.length > 0 && (
            <button type="button" className="btn-secondary w-full" onClick={() => void attempt(async () => setSent((await sendShortage(shortageText(doc, issues))) === "copiado"))}>
              <Icon name="share" /> {t("Avisar al proveedor")}
            </button>
          )}
          {sent && (
            <p role="status" className="text-base font-semibold text-emerald-800">
              {t("Mensaje copiado. Pégalo en el chat del proveedor.")}
            </p>
          )}
          {wasPending.current && (
            <Link to="/" className="btn-primary min-h-16 w-full">
              {t("Volver al inicio")}
            </Link>
          )}
        </div>
      )}

      {!finished && lines.length > 0 && (
        <div className="space-y-2">
          {!open && <KeyboardScan onCode={(code) => openCode(code, (l) => matchesCode(l, code))} />}
          <Scanner onCode={(code) => openCode(code, (l) => matchesCode(l, code))} paused={!!open} compact />
          <p role="status" className={`rounded-2xl px-3 py-2.5 text-center text-base font-semibold ${flash ? flashStyle[flash.kind] : "text-slate-700"}`}>
            {flash ? flash.text : t("Enfoca el código de barras o toca un producto de la lista")}
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!typedCode) return;
              // Con los últimos números puede haber varios: entonces se elige en la lista, que ya está filtrada
              if (todoShown.length > 1 && !lines.some((l) => matchesCode(l, typedCode))) return;
              openCode(typedCode, lines.some((l) => matchesCode(l, typedCode)) ? (l) => matchesCode(l, typedCode) : (l) => typedCode.length >= 3 && matchesTyped(l));
              setTyped("");
            }}
          >
            <input className="input" placeholder={t("O escribe el código")} aria-label={t("O escribe el código")} value={typed} onChange={(e) => { setTyped(e.target.value); setFlash(null); }} autoComplete="off" inputMode="numeric" />
            <button className="btn-secondary shrink-0" type="submit">
              {t("Buscar")}
            </button>
          </form>
        </div>
      )}

      <BohaoEstado doc={doc} lines={lines} />

      {lines.length === 0 && <p className="card text-center text-base text-slate-600">{t("Este albarán no tiene productos. Añádelos en «Más opciones», «Editar albarán».")}</p>}

      {!finished && lines.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">
            {t("Por comprobar")} ({todo.length})
          </h2>
          {todoShown.length > 0 ? (
            <ul className={list}>
              {todoShown.map((l) => (
                <LineRow key={l.id} line={l} pricing={pricing} bohaoPvp={bohaoPorClave.get(l.key)?.pvp} onClick={() => openSheet(l)} />
              ))}
            </ul>
          ) : (
            <p className="px-1 text-base text-slate-600">{t("Ningún producto pendiente con ese código o nombre")}</p>
          )}
        </section>
      )}

      {doneShown.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">
            {t("Comprobados")} ({done.length}) · {t("toca uno para corregirlo")}
          </h2>
          <ul className={list}>
            {doneShown.map((l) => (
              <LineRow key={l.id} line={l} pricing={pricing} bohaoPvp={bohaoPorClave.get(l.key)?.pvp} onClick={() => openSheet(l)} />
            ))}
          </ul>
        </section>
      )}

      {!finished && lines.length > 0 && <p className="px-1 text-center text-base text-slate-600">{t("Se guarda solo. Puedes salir y seguir más tarde.")}</p>}

      <MoreOptions>
        <p className="text-base text-slate-700">
          {[doc.number, formatDate(doc.date)].filter(Boolean).join(" · ")}
          <span className="block">
            {t("Total con IVA")}: <b>{formatEur(docTotalWithTax(lines, pricing))}</b>
          </span>
        </p>
        <button type="button" className="btn-secondary w-full" onClick={() => setEditing({ meta: { supplier: doc.supplier, number: doc.number, date: doc.date }, lines: lines.map(toEditable) })}>
          {t("Editar albarán")}
        </button>
        {(doc.filePath || hasLocalFile) && (
          <button type="button" className="btn-secondary w-full" onClick={openOriginal}>
            {t("Ver documento original")}
          </button>
        )}
        <button type="button" className="btn-secondary w-full" onClick={() => attempt(() => exportDocToExcel(doc, lines))}>
          {t("Exportar a Excel")}
        </button>
        <BohaoEstado doc={doc} lines={lines} full />
        <button type="button" className="btn-danger w-full" onClick={removeDoc}>
          {t("Borrar albarán")}
        </button>
      </MoreOptions>

      {open && <BackToClose onClose={() => setOpen(null)} />}
      {open && (
        <CheckSheet
          key={open.id}
          line={open}
          pricing={pricing}
          bohao={bohaoPorClave.get(open.key) ?? null}
          notice={sheetNotice}
          onScanned={(code) => onScanInSheet(open, code)}
          onClose={() => setOpen(null)}
          onConfirm={(n, pvp) => confirmLine(open, n, pvp)}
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
