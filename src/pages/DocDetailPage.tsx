import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import CheckSheet from "../components/CheckSheet";
import MissingCode, { PickProduct } from "../components/MissingCode";
import { CheaperInDoc } from "../components/Cheaper";
import BohaoEstado from "../components/BohaoEstado";
import { ask, askOrClose, closeQuestion } from "../components/ConfirmDialog";
import { beep } from "../lib/sound";
import { say } from "../lib/voice";
import { useHelp } from "../lib/help";
import { isDiff, sendShortage, shortageText } from "../lib/shortage";
import CodeEntry from "../components/CodeEntry";
import LineRow from "../components/LineRow";
import SupplierPicker from "../components/SupplierPicker";
import LinesEditor, { fromEditable, linesContent, toEditable, type EditableLine } from "../components/LinesEditor";
import MoreOptions from "../components/MoreOptions";
import PricingControls from "../components/PricingControls";
import { addCount, catalogProduct, countsPending, db, deleteDocument, dismissShortages, uncheckLine, updateDocument, type DocLine } from "../lib/db";
import { altaSiProcede, enviarCambiosDePrecio, enviarPvpDeLinea } from "../lib/bohaoAlta";
import { sincronizarConBohao, terminarAlSalir } from "../lib/bohaoAuto";
import { normalizeText } from "../lib/parse";
import { refKey } from "../lib/ean";
import { checkReturns, isReturn } from "../lib/returns";
import type { CatalogProduct } from "../lib/catalog";
import { findScannedLine, forgetBoxCode, loadBoxCodes, rememberBoxCode } from "../lib/boxCodes";
import type { CountMode } from "../lib/countInput";
import { hasShortageNotice } from "../lib/home";
import { useHoldReload } from "../lib/appReload";
import { useLeaveGuard } from "../lib/backToClose";
import { formatDate, formatEur, formatQty } from "../lib/num";
import { docTotalWithTax, pricingOf, rateOf, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { exportDocToExcel } from "../lib/export";
import { originalFileUrl, syncNow } from "../lib/sync";
import { useWorkerName } from "../lib/worker";

interface Editing {
  meta: { supplier: string; number: string; date: string };
  pricing: Pricing;
  lines: EditableLine[];
}
const pricingContent = (p: Pricing) => `${!!p.pricesWithIva} ${rateOf(p)}`;
const editingContent = (e: Editing) => JSON.stringify([e.meta.supplier, e.meta.number, e.meta.date, pricingContent(e.pricing), linesContent(e.lines)]);

/** Mientras se edita: si se intenta salir con cambios sin guardar, pregunta. `onSave` dice si se ha podido guardar. */
function UnsavedGuard({ unsaved, onSave, onExit, leaveRef }: { unsaved: boolean; onSave: () => Promise<boolean>; onExit: () => void; leaveRef: { current: () => void } }) {
  const asking = useRef(false);
  async function leave(go: () => void) {
    if (asking.current) return closeQuestion(); // «atrás» con la pregunta abierta: se sigue editando
    if (unsaved) {
      asking.current = true;
      const save = await askOrClose({ text: t("No has guardado los cambios"), detail: t("Si sales sin guardar, se pierde lo que has cambiado."), yes: t("Guardar cambios"), no: t("Salir sin guardar") });
      asking.current = false;
      if (save === null || (save && !(await onSave()))) return;
    }
    go();
    onExit();
  }
  useLeaveGuard(unsaved, (go) => void leave(go));
  leaveRef.current = () => void leave(() => {});
  useEffect(() => () => void (asking.current && closeQuestion()), []);
  return null;
}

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
  const boxCodes = useLiveQuery(loadBoxCodes, []);
  const worker = useWorkerName();
  /** Producto abierto. via: código recordado con el que se ha llegado (para poder corregirlo) */
  const [open, setOpen] = useState<{ line: DocLine; start: CountMode; via: string; notice: string } | null>(null);
  /** Código escaneado que no está en el albarán; picking: se está diciendo qué producto es */
  const [missing, setMissing] = useState<{ code: string; picking: boolean } | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "diff"; text: string; lineId: string } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  /** Cómo estaba al empezar a editar */
  const [before, setBefore] = useState<Editing | null>(null);
  const leaveEdit = useRef<() => void>(() => {});
  const [saving, setSaving] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  /** El aviso para el proveedor se ha copiado (este aparato no tiene «Compartir») */
  const [noCamera, setNoCamera] = useState(false);
  const [sent, setSent] = useState(false);
  /** Terminado con faltas y llega otra caja: vuelve la cámara */
  const [moreBoxes, setMoreBoxes] = useState(false);
  /** Se ha entrado con productos por comprobar: al acabar se enseña «Todo comprobado» con el botón de volver */
  const wasPending = useRef(false);

  // Envío automático a Bohao: alta de productos nuevos y, al terminar de comprobar, el albarán completo
  // (el catálogo puede terminar de bajar con el albarán ya abierto: entonces se vuelve a mirar)
  const hayCatalogo = useLiveQuery(async () => !!(await db.meta.get("catalog")), []);
  // Lo contado aquí y aún sin subir: el agente lee el total de la base de datos compartida, así que se espera a que suba
  const porSubir = useLiveQuery(async () => countsPending((lines ?? []).map((l) => l.id)), [lines]);
  const allChecked = !!lines?.length && lines.every((l) => l.checkedAt || isReturn(l));
  if (lines?.length && !allChecked) wasPending.current = true;
  // Se ha estado comprobando ahora: si falta algo (24 de 48), puede venir otra caja. Bohao solo recibe un envío, así
  // que espera a que se salga de esta pantalla («Volver al inicio»)
  const counting = wasPending.current;
  useEffect(() => {
    if (doc && lines && porSubir === false) void sincronizarConBohao(doc, lines, undefined, false, counting);
  }, [doc, lines, hayCatalogo, porSubir, counting]);
  // Las devoluciones no se cuentan: se dan por comprobadas al abrir el albarán
  const returnsDone = useRef(false);
  useEffect(() => {
    if (!lines || returnsDone.current || !lines.some((l) => isReturn(l) && !l.checkedAt)) return;
    returnsDone.current = true;
    void checkReturns(lines)
      .catch(console.error)
      .finally(() => (returnsDone.current = false));
  }, [lines]);
  const onLeave = useRef<() => void>(() => {});
  onLeave.current = () => {
    if (counting) void terminarAlSalir(id);
  };
  useEffect(() => () => onLeave.current(), []);

  // Contando entre varios: cada móvil ve enseguida lo que cuentan los demás (el resto del tiempo se mira cada 30 s)
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => document.visibilityState === "visible" && void syncNow(), 8000);
    return () => clearInterval(timer);
  }, [counting]);
  // Otro móvil ha contado el producto que está abierto aquí: la pregunta «¿Han llegado 48?» ya no vale (serían 96)
  const savingLine = useRef(false);
  const live = open && lines?.find((l) => l.id === open.line.id);
  useEffect(() => {
    if (!open || !live || savingLine.current) return;
    if (live.received === open.line.received && !!live.checkedAt === !!open.line.checkedAt) return;
    const notice = live.checkedAt ? t("Otro móvil acaba de contar este producto. Pon solo lo que has contado tú.") : t("Otro móvil ha dejado este producto sin comprobar.");
    // Si mientras tanto se ha cerrado (lo ha guardado este móvil), se queda cerrada
    setOpen((now) => (now === open ? { ...open, line: live, start: live.checkedAt ? "add" : "total", notice } : now));
  }, [open, live]);

  useHoldReload("albaran", !!editing || !!open);
  useHelp(allChecked ? ["Este albarán ya está terminado. No tienes que hacer nada más.", "Si te has equivocado en algo, búscalo en «Más opciones» y corrígelo."] : null);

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

  if (doc === undefined || lines === undefined || boxCodes === undefined) return <div className="card text-slate-600">{t("Cargando…")}</div>;
  if (!doc)
    return (
      <div className="card space-y-4 text-center">
        <p className="text-lg font-semibold">{t("Este albarán ya no existe")}</p>
        <Link to="/albaranes" className="btn-primary w-full">
          {t("Ver mis albaranes")}
        </Link>
      </div>
    );

  const goods = lines.filter((l) => !isReturn(l));
  const returns = lines.filter(isReturn);
  const findLine = (code: string) => findScannedLine(code, goods, doc.supplier, boxCodes);

  /** Escrito a mano: también valen los últimos números del código (etiqueta rota o borrosa) o parte del nombre */
  const typedCode = typed.trim().toLowerCase();
  const matchesTyped = (l: DocLine) => typedCode.length < 3 || l.ean.endsWith(typedCode) || l.ref.toLowerCase().endsWith(typedCode) || (refKey(typedCode).length >= 3 && refKey(l.ref).endsWith(refKey(typedCode))) || normalizeText(l.description).includes(normalizeText(typedCode));

  /** Tocar un producto ya contado es corregirlo; escanearlo otra vez es que ha llegado otra caja */
  function openLine(line: DocLine, start: CountMode = "total", via = "", notice = "") {
    setFlash(null);
    setMissing(null);
    setOpen({ line, start, via, notice });
  }

  function notHere() {
    navigator.vibrate?.([80, 60, 80]);
    beep(false);
    say(t("No está en este albarán"));
  }

  /** `typedToo`: escrito a mano, vale también una parte del código o del nombre */
  function onCode(code: string, typedToo = false) {
    const found = findLine(code);
    const line = found?.line ?? (typedToo && code.length >= 3 ? (goods.find((l) => matchesTyped(l) && !l.checkedAt) ?? goods.find(matchesTyped)) : undefined);
    const returned = !line && findScannedLine(code, returns, doc!.supplier, boxCodes!)?.line;
    if (returned) {
      beep(false);
      setMissing(null);
      setFlash({ kind: "diff", lineId: returned.id, text: t("Es una devolución: no hay que contarla") });
      return;
    }
    if (!line) {
      notHere();
      setFlash(null);
      setMissing({ code, picking: false });
      return;
    }
    beep(true);
    say(line.checkedAt ? `${t("Ya llevas")} ${formatQty(line.received)}` : line.qty == null ? t("¿Cuántas han llegado?") : `${formatQty(line.qty)} ${line.qty === 1 ? t("unidad") : t("unidades")}`);
    openLine(line, "add", found?.remembered ? code : "");
  }

  /** Con un producto abierto llega otro código (la pistola del ordenador) */
  function onCodeInSheet(current: DocLine, code: string): "opened" | "same" | "missing" {
    const found = findLine(code);
    if (!found) {
      notHere();
      return "missing";
    }
    const { line } = found;
    beep(true);
    // Mismo producto: si tiene varias líneas, se sigue en la que está abierta
    if (line.id === current.id || (line.key !== "" && line.key === current.key)) return "same";
    // Otro producto: lo escrito para el anterior NO se guarda (no se sabe si era una cantidad de verdad)
    openLine(line, "add", found.remembered ? code : "", `«${current.description || current.ean}» ${current.checkedAt ? t("se queda como estaba.") : t("sigue sin comprobar.")}`);
    return "opened";
  }

  async function confirmLine(line: DocLine, salePrice: number | null, delta: number) {
    if (savingLine.current) return; // dos toques seguidos en «Sí» no son dos cajas
    savingLine.current = true;
    await attempt(async () => {
      // Se guarda lo que ha contado esta persona (+24); si otro móvil cuenta a la vez, se suman
      const received = await addCount(line.id, delta, worker, salePrice);
      if (doc) void altaSiProcede(doc, line, salePrice);
      if (doc) void enviarPvpDeLinea(doc, line, salePrice);
      setOpen(null);
      if (goods.every((l) => l.id === line.id || l.checkedAt)) say(t("Todo comprobado"));
      const d = line.qty == null ? 0 : received - line.qty;
      setFlash({
        kind: d === 0 ? "ok" : "diff",
        lineId: line.id,
        text: `${line.description} · ${formatQty(received)} ${t("uds")}${d === 0 ? "" : ` · ${d < 0 ? t("Faltan") : t("Sobran")} ${formatQty(Math.abs(d))}`}`,
      });
    });
    savingLine.current = false;
  }

  async function removeDoc() {
    if (!(await ask({ text: t("¿Borrar este albarán?"), detail: `${doc?.supplier ?? ""}\n${t("No se puede recuperar.")}`, yes: t("Sí, borrar"), danger: true }))) return;
    await attempt(async () => {
      await deleteDocument(id);
      navigate("/albaranes", { replace: true });
    });
  }

  function startEdit() {
    if (!doc || !lines) return;
    const now = { meta: { supplier: doc.supplier, number: doc.number, date: doc.date }, pricing: pricingOf(doc), lines: lines.map(toEditable) };
    setError("");
    setBefore(now);
    setEditing(now);
  }

  function closeEdit() {
    setError("");
    setChoosing(false);
    setEditing(null);
  }

  /** Devuelve si se ha guardado. No cierra la edición. */
  async function saveEdit(): Promise<boolean> {
    if (!editing || !before || saving) return false;
    const clean = editing.lines.map(fromEditable).filter((l) => l.description || l.ean || l.ref);
    if (clean.length === 0) {
      setError(t("El albarán no puede quedarse sin productos."));
      return false;
    }
    // El IVA solo si se ha cambiado aquí: otro móvil puede haberlo cambiado mientras tanto
    const pricing = pricingContent(editing.pricing) === pricingContent(before.pricing) ? {} : editing.pricing;
    let ok = false;
    setSaving(true);
    await attempt(async () => {
      await updateDocument(id, { ...editing.meta, ...pricing }, clean);
      if (doc && lines) await enviarCambiosDePrecio({ ...doc, ...pricing }, lines, clean);
      ok = true;
    });
    setSaving(false);
    return ok;
  }

  if (editing) {
    return (
      <div className="space-y-4">
        <UnsavedGuard unsaved={!!before && editingContent(editing) !== editingContent(before)} onSave={saveEdit} onExit={closeEdit} leaveRef={leaveEdit} />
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
        <PricingControls value={editing.pricing} onChange={(pricing) => setEditing({ ...editing, pricing })} />
        <LinesEditor lines={editing.lines} onChange={(l) => setEditing({ ...editing, lines: l })} pricing={editing.pricing} />
        <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2 flex flex-wrap gap-2">
          {/* Aquí abajo se ve siempre, aunque se esté a mitad de una lista larga */}
          {error && (
            <p role="alert" className="card flex w-full gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
              <Icon name="alert" className="mt-0.5" /> {error}
            </p>
          )}
          <button type="button" className="btn-secondary flex-1 !min-h-12 !py-2" onClick={() => leaveEdit.current()}>
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2] !min-h-[52px] !py-2" disabled={saving} onClick={async () => (await saveEdit()) && closeEdit()}>
            <Icon name="check" /> {t("Guardar")}
          </button>
        </div>
      </div>
    );
  }

  const pricing = pricingOf(doc);
  const todo = goods.filter((l) => !l.checkedAt);
  // Lo último comprobado arriba, para ver al momento lo que se acaba de hacer
  const done = goods.filter((l) => l.checkedAt).sort((a, b) => (b.checkedAt ?? 0) - (a.checkedAt ?? 0));
  const issues = done.filter(isDiff);
  // Llegó una caja y falta otra (24 de 48): se ve sin tener que acabar todo el albarán
  const short = issues.filter((l) => l.qty != null && l.received < l.qty);
  const finished = allChecked;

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

  const list = "divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white";
  const todoShown = todo.filter(matchesTyped);
  const doneShown = done.filter((l) => (finished ? !isDiff(l) : !short.includes(l)));
  const flashStyle = { ok: "bg-emerald-50 text-emerald-900", diff: "bg-amber-50 text-amber-900" };

  if (missing?.picking)
    return (
      <PickProduct
        code={missing.code}
        lines={goods}
        onClose={() => setMissing(null)}
        onPick={(line) =>
          void attempt(async () => {
            await rememberBoxCode(missing.code, line, doc.supplier);
            openLine(line, "add", missing.code);
          })
        }
      />
    );

  return (
    <div className="space-y-4">
      {!open && <KeyboardScan onCode={onCode} />}
      {error && (
        <p role="alert" className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
          <Icon name="alert" className="mt-0.5" /> {error}
        </p>
      )}

      <div className="space-y-2 px-1">
        <h1 className="line-clamp-2 text-2xl font-extrabold leading-tight text-slate-900">{doc.supplier || doc.fileName}</h1>
        {!finished && lines.length > 0 && (
          <p className="text-xl text-slate-700">
            {todo.length === 1 ? t("Queda") : t("Quedan")} <b>{todo.length}</b>
          </p>
        )}
      </div>

      {finished && (
        <div className="card space-y-3 py-6 text-center">
          <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-emerald-100 text-emerald-800">
            <Icon name="check" className="h-11 w-11" />
          </span>
          <p className="text-2xl font-bold text-slate-900">
            {t("Todo comprobado")}
          </p>
          <p className="text-xl text-slate-700">{!issues.length ? t("Ha llegado todo bien") : issues.length === 1 ? t("Un producto no coincide") : `${issues.length} ${t("productos no coinciden")}`}</p>
          {issues.length > 0 && (
            <button type="button" className="btn-secondary w-full" onClick={() => void attempt(async () => setSent((await sendShortage(shortageText(doc, issues))) === "copiado"))}>
              {t("Avisar al proveedor")}
            </button>
          )}
          {sent && (
            <p role="status" className="text-base font-semibold text-emerald-800">
              {t("Mensaje copiado. Pégalo en el chat del proveedor.")}
            </p>
          )}
          {!wasPending.current && hasShortageNotice(doc, lines) && (
            <button
              type="button"
              className="btn-text"
              onClick={async () => {
                if (await ask({ text: t("¿Quitar el aviso de Inicio?"), detail: t("Se quita en todos los móviles. El albarán no se borra."), yes: t("Quitar aviso") })) await attempt(() => dismissShortages(doc.id));
              }}
            >
              {t("Quitar el aviso de Inicio")}
            </button>
          )}
          {short.length > 0 && wasPending.current && !moreBoxes && (
            <button type="button" className="btn-secondary w-full" onClick={() => setMoreBoxes(true)}>
              {t("Ha llegado otra caja")}
            </button>
          )}
          {wasPending.current && (
            <Link to="/" className="btn-primary min-h-16 w-full">
              {t("Volver al inicio")}
            </Link>
          )}
        </div>
      )}

      {(!finished || (moreBoxes && short.length > 0)) && lines.length > 0 && (
        <div className="space-y-2">
          <Scanner onCode={onCode} paused={!!open} onNoCamera={() => setNoCamera(true)} compact />
          {missing ? (
            <MissingCode code={missing.code} onChoose={() => setMissing({ code: missing.code, picking: true })} />
          ) : flash ? (
            <button type="button" role="status" className={`flex min-h-13 w-full items-center justify-center gap-3 rounded-2xl px-3 py-2.5 text-lg font-semibold ${flashStyle[flash.kind]}`} onClick={() => {
              const l = goods.find((x) => x.id === flash.lineId);
              if (l) openLine(l);
            }}>
              <span>{flash.text}</span>
              {goods.some((x) => x.id === flash.lineId) && <span className="shrink-0 text-blue-700">{t("Corregir")}</span>}
            </button>
          ) : (
            <p role="status" className="px-3 py-2 text-center text-lg text-slate-700">
              {justSaved && !done.length && <span className="block text-emerald-800">{t("Albarán guardado")}</span>}
              {t("Enfoca el código de barras")}
            </p>
          )}
          <CodeEntry
            value={typed}
            onChange={(v) => {
              setTyped(v);
              setFlash(null);
              setMissing(null);
            }}
            noCamera={noCamera}
            label={t("Escribe los últimos números del código")}
            onSubmit={() => {
              if (!typedCode) return;
              // Con los últimos números puede haber varios: entonces se elige en la lista, que ya está filtrada
              if (todoShown.length > 1 && !findLine(typedCode)) return;
              onCode(typedCode, true);
              setTyped("");
            }}
          />
        </div>
      )}

      <BohaoEstado doc={doc} lines={lines} waiting={counting && goods.some((l) => l.qty != null && l.received < l.qty)} />
      {finished && !(moreBoxes && short.length > 0) && missing && <MissingCode code={missing.code} onChoose={() => setMissing({ code: missing.code, picking: true })} />}

      {lines.length === 0 && <p className="card text-center text-base text-slate-600">{t("Este albarán no tiene productos. Añádelos en «Más opciones», «Editar albarán».")}</p>}

      {!finished && lines.length > 0 && (
        <section className="space-y-2">
          <h2 className="sr-only">{t("Falta por comprobar")}</h2>
          {todoShown.length > 0 ? (
            <ul className={list}>
              {todoShown.map((l) => (
                <LineRow key={l.id} line={l} onClick={() => openLine(l)} />
              ))}
            </ul>
          ) : (
            <p className="px-1 text-base text-slate-600">{t("Ningún producto pendiente con ese código o nombre")}</p>
          )}
        </section>
      )}

      {!finished && short.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-lg text-slate-600">{t("Han llegado, pero faltan unidades")}</h2>
          <ul className={list}>
            {short.map((l) => (
              <LineRow key={l.id} line={l} onClick={() => openLine(l)} />
            ))}
          </ul>
        </section>
      )}

      {!finished && returns.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-lg text-slate-600">{t("Devoluciones y descuentos: no hay que contarlos")}</h2>
          <ul className={list}>
            {returns.map((l) => (
              <LineRow key={l.id} line={l} onClick={() => {}} />
            ))}
          </ul>
        </section>
      )}

      {issues.length > 0 && finished && (
        <section className="space-y-2">
          <h2 className="sr-only">{t("No coinciden")}</h2>
          <ul className={list}>
            {issues.map((l) => (
              <LineRow key={l.id} line={l} onClick={() => openLine(l)} />
            ))}
          </ul>
        </section>
      )}

      {/* No mientras se comprueba la mercancía, para no estorbar */}
      {finished && <CheaperInDoc docId={doc.id} />}

      <MoreOptions>
        {(doneShown.length > 0 || (finished && returns.length > 0)) && (
          <div className="pb-2">
            <h2 className="text-lg font-bold text-slate-900">{t("Ya comprobados")}</h2>
            <ul className="-mx-4 divide-y divide-slate-100">
              {[...doneShown, ...(finished ? returns : [])].map((l) => (
                <LineRow key={l.id} line={l} onClick={() => openLine(l)} />
              ))}
            </ul>
          </div>
        )}
        <p className="text-base text-slate-700">
          {[doc.number, formatDate(doc.date)].filter(Boolean).join(" · ")}
          <span className="block">
            {t("Total con IVA")}: <b>{formatEur(docTotalWithTax(lines, pricing))}</b>
          </span>
        </p>
        <button type="button" className="btn-secondary w-full" onClick={startEdit}>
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
          key={`${open.line.id}:${open.line.received}:${!!open.line.checkedAt}`}
          line={open.line}
          pricing={pricing}
          bohao={bohaoPorClave.get(open.line.key) ?? null}
          start={open.start}
          notice={open.notice}
          viaCode={open.via}
          onClose={() => setOpen(null)}
          onConfirm={(pvp, delta) => confirmLine(open.line, pvp, delta)}
          onScanned={(code) => onCodeInSheet(open.line, code)}
          onRemember={(code) =>
            attempt(async () => {
              await rememberBoxCode(code, open.line, doc.supplier);
              setOpen({ ...open, via: code });
            })
          }
          onWrongCode={() =>
            attempt(async () => {
              await forgetBoxCode(open.via);
              setOpen(null);
              setMissing({ code: open.via, picking: true });
            })
          }
          onUncheck={async () => {
            savingLine.current = true;
            await attempt(async () => {
              await uncheckLine(open.line.id, worker);
              setOpen(null);
            });
            savingLine.current = false;
          }}
        />
      )}
    </div>
  );
}
