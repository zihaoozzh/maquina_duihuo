import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import Scanner from "../components/Scanner";
import CheckSheet from "../components/CheckSheet";
import BohaoEstado from "../components/BohaoEstado";
import { ask } from "../components/ConfirmDialog";
import { beep } from "../lib/sound";
import { say } from "../lib/voice";
import { useHelp } from "../lib/help";
import { isDiff, sendShortage, shortageText } from "../lib/shortage";
import CodeEntry from "../components/CodeEntry";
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

export default function DocDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  /** Se acaba de guardar: lo primero que se ve es que ha salido bien */
  const justSaved = !!(useLocation().state as { nuevo?: boolean } | null)?.nuevo;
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
  const [flash, setFlash] = useState<{ kind: "ok" | "diff" | "bad"; text: string; lineId?: string } | null>(null);
  const [editing, setEditing] = useState<{ meta: { supplier: string; number: string; date: string }; lines: EditableLine[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  /** El aviso para el proveedor se ha copiado (este aparato no tiene «Compartir») */
  const [noCamera, setNoCamera] = useState(false);
  const [sent, setSent] = useState(false);
  /** Se ha entrado con productos por comprobar: al acabar se enseña «Todo comprobado» con el botón de volver */
  const wasPending = useRef(false);

  // Envío automático a Bohao: alta de productos nuevos y, al terminar de comprobar, el albarán completo
  // (el catálogo puede terminar de bajar con el albarán ya abierto: entonces se vuelve a mirar)
  const hayCatalogo = useLiveQuery(async () => !!(await db.meta.get("catalog")), []);
  useEffect(() => {
    if (doc && lines) void sincronizarConBohao(doc, lines);
  }, [doc, lines, hayCatalogo]);

  const allChecked = !!lines?.length && lines.every((l) => l.checkedAt);
  useHelp(allChecked ? ["Este albarán ya está terminado. No tienes que hacer nada más.", "Si te has equivocado en algo, toca el producto y corrígelo."] : null);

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

  function openCode(code: string, matches: (l: DocLine) => boolean) {
    // La primera línea con ese código (o referencia) que aún no esté comprobada
    const line = lines!.find((l) => matches(l) && !l.checkedAt) ?? lines!.find(matches);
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
    setOpen(line);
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
        lineId: line.id,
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
  const doneShown = finished ? done.filter((l) => !isDiff(l)) : done;
  const flashStyle = { ok: "bg-emerald-50 text-emerald-900", diff: "bg-amber-50 text-amber-900", bad: "bg-red-50 text-red-800" };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
          <Icon name="alert" className="mt-0.5" /> {error}
        </p>
      )}

      <div className="space-y-2 px-1">
        <h1 className="line-clamp-2 text-2xl font-extrabold leading-tight text-slate-900">{doc.supplier || doc.fileName}</h1>
        {!finished && lines.length > 0 && (
          <p className="text-xl font-bold text-blue-700">
            {todo.length === 1 ? t("Queda") : t("Quedan")} {todo.length} {t("de")} {lines.length}
          </p>
        )}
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
          <Scanner onCode={(code) => openCode(code, (l) => matchesCode(l, code))} paused={!!open} onNoCamera={() => setNoCamera(true)} compact />
          {flash ? (
            <button type="button" role="status" className={`flex min-h-13 w-full items-center justify-center gap-3 rounded-2xl px-3 py-2.5 text-lg font-semibold ${flashStyle[flash.kind]}`} disabled={!flash.lineId} onClick={() => setOpen(lines.find((l) => l.id === flash.lineId) ?? null)}>
              <span>{flash.text}</span>
              {flash.lineId && <span className="shrink-0 text-blue-700">{t("Corregir")}</span>}
            </button>
          ) : (
            <p role="status" className="px-3 py-2 text-center text-lg font-semibold text-slate-700">
              {justSaved && !done.length && (
                <span className="mb-1 flex items-center justify-center gap-2 text-emerald-800">
                  <Icon name="check" className="h-6 w-6" /> {t("Albarán guardado")}: {lines.length} {t("productos")}
                </span>
              )}
              {t("Enfoca el código de barras o toca un producto de la lista")}
            </p>
          )}
          <CodeEntry
            value={typed}
            onChange={(v) => {
              setTyped(v);
              setFlash(null);
            }}
            noCamera={noCamera}
            label={t("Escribe los últimos números del código")}
            onSubmit={() => {
              if (!typedCode) return;
              // Con los últimos números puede haber varios: entonces se elige en la lista, que ya está filtrada
              if (todoShown.length > 1 && !lines.some((l) => matchesCode(l, typedCode))) return;
              openCode(typedCode, lines.some((l) => matchesCode(l, typedCode)) ? (l) => matchesCode(l, typedCode) : (l) => typedCode.length >= 3 && matchesTyped(l));
              setTyped("");
            }}
          />
        </div>
      )}

      <BohaoEstado doc={doc} lines={lines} />

      {lines.length === 0 && <p className="card text-center text-base text-slate-600">{t("Este albarán no tiene productos. Añádelos en «Más opciones», «Editar albarán».")}</p>}

      {!finished && lines.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">
            {t("Falta por comprobar")}
          </h2>
          {todoShown.length > 0 ? (
            <ul className={list}>
              {todoShown.map((l) => (
                <LineRow key={l.id} line={l} onClick={() => setOpen(l)} />
              ))}
            </ul>
          ) : (
            <p className="px-1 text-base text-slate-600">{t("Ningún producto pendiente con ese código o nombre")}</p>
          )}
        </section>
      )}

      {issues.length > 0 && finished && (
        <section className="space-y-2">
          <h2 className="section-title">{t("No coinciden")}</h2>
          <ul className={list}>
            {issues.map((l) => (
              <LineRow key={l.id} line={l} onClick={() => setOpen(l)} />
            ))}
          </ul>
        </section>
      )}

      {doneShown.length > 0 && (
        <MoreOptions key={finished ? "fin" : "a-medias"} title={`${t("Ya comprobados")} (${doneShown.length})`}>
          <ul className="-m-4 divide-y divide-slate-200">
            {doneShown.map((l) => (
              <LineRow key={l.id} line={l} onClick={() => setOpen(l)} />
            ))}
          </ul>
        </MoreOptions>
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

      {open && (
        <CheckSheet
          key={open.id}
          line={open}
          pricing={pricing}
          bohao={bohaoPorClave.get(open.key) ?? null}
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
