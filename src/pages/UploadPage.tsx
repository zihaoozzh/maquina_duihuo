import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import LinesEditor, { emptyLine, fromEditable, toEditable, type EditableLine } from "../components/LinesEditor";
import { parseDocument, type ParsedDocument, type Row } from "../lib/parse";
import { planPdf, withLearnedLayout } from "../lib/pdfTemplate";
import { formatEur } from "../lib/num";
import { checkTotals, type TotalsCheck } from "../lib/totals";
import PricingControls from "../components/PricingControls";
import { saveDocument, type DocSource } from "../lib/db";
import type { Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import { getUserId, useCloud } from "../lib/cloud";
import Icon from "../components/Icon";
import PageTitle from "../components/PageTitle";
import MoreOptions from "../components/MoreOptions";
import ColumnMapper, { type MapperMeta } from "../components/ColumnMapper";
import { lineKey, supplierKey, type ExcelMapping } from "../lib/excelMapping";
import { forgetMapping, mappingKeys, saveMapping } from "../lib/mappings";
import { prepareAiDocument, prepareExcel, type ExcelRead } from "../lib/importer";
import { aiAvailable, askAiDocumentPages, askAiExcel, type AiBlock, type AiDocResult } from "../lib/ai";
import { fileKey, ReadCache } from "../lib/readCache";
import { takePendingPhotos } from "../lib/pendingPhotos";
import type { ParsedLine } from "../lib/parse";
import { takeSharedFile } from "../lib/shared";
import { listSuppliers, type Supplier } from "../lib/suppliers";
import type { SharedFormat } from "../lib/sharedFormats";
import { useLiveQuery } from "dexie-react-hooks";
import { loadBohaoSuppliers } from "../lib/bohao";
import { useHoldReload } from "../lib/appReload";
import { dropDraft, keepDraft, readDraft } from "../lib/draft";
import { localDate } from "../lib/localDate";
import { findDuplicate } from "../lib/lookups";

/** Lo que se conserva si se sale de la pantalla sin guardar */
interface Draft {
  step: Step;
  files: File[];
  notice: string;
  footer: { totals: number[]; adjustments: number };
  lines: EditableLine[];
  meta: MapperMeta;
  excelRead: ExcelRead | null;
  excelChoice: ExcelChoice | null;
  pricingEdit: Pricing | null;
}

type ExcelChoice = { mapping: ExcelMapping; matrix: string[][]; original: ParsedLine[]; fromDocument?: boolean; shared?: SharedFormat };

type Step =
  | { kind: "pick" }
  | { kind: "reading"; progress: number; ai?: boolean }
  | { kind: "map"; excel: ExcelRead; manual?: boolean }
  | { kind: "review" };

/** Excel: se usa lo recordado del proveedor; si es nuevo, la IA propone las columnas. */
async function readExcel(file: File, useAi: boolean, supplier?: Supplier, ask?: typeof askAiExcel): Promise<ExcelRead> {
  const { readSheets } = await import("../lib/excel");
  return prepareExcel(readSheets(await file.arrayBuffer()), { useAi, supplier, ask });
}

/** Texto de un PDF con sus posiciones (null si es escaneado: no tiene texto) */
async function readPdfRows(file: File): Promise<Row[] | null> {
  const { readPdf } = await import("../lib/pdf");
  const pdf = await readPdf((await file.arrayBuffer()).slice(0));
  return pdf.scanned ? null : pdf.rows;
}

function kindOf(file: File): DocSource {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (/\.(xlsx|xls|xlsm|ods|csv)$/.test(name) || file.type.includes("sheet") || file.type.includes("excel") || file.type === "text/csv") return "excel";
  if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/.test(name)) return "photo";
  return "pdf";
}

const EMPTY: ParsedDocument = { lines: [], supplier: "", number: "", date: "", mode: "heuristic", footerTotals: [], adjustments: 0, dropped: 0 };

interface ReadResult {
  doc: ParsedDocument;
  notice: string;
}

const OCR_FAILED = "No se ha podido leer la foto. Añade las líneas a mano.";

/** Fotos y PDF escaneados: OCR (lee las letras de la imagen). Todas las líneas quedan para revisar. */
async function readWithOcr(images: (Blob | HTMLCanvasElement)[], onProgress: (f: number) => void): Promise<ParsedDocument> {
  const { ocrImages, OCR_WARNING } = await import("../lib/ocr");
  const doc = parseDocument(await ocrImages(images, onProgress));
  return { ...doc, lines: doc.lines.map((l) => ({ ...l, warnings: [OCR_WARNING, ...l.warnings.filter((w) => w !== OCR_WARNING)] })) };
}

/** Lectura automática (sin IA): PDF con texto o Excel; fotos y escaneados con OCR. */
async function readFiles(files: File[], onProgress: (f: number) => void): Promise<ReadResult> {
  const file = files[0];
  const kind = kindOf(file);
  if (kind === "photo") {
    // Varias fotos = páginas del mismo albarán
    const doc = await readWithOcr(files.filter((f) => kindOf(f) === "photo"), onProgress).catch((e) => (console.error(e), EMPTY));
    return { doc, notice: doc.lines.length ? t("Leído de una foto: revisa bien cada línea antes de guardar.") : t(OCR_FAILED) };
  }
  const data = await file.arrayBuffer();
  let doc: ParsedDocument;
  if (kind === "excel") {
    const { readSpreadsheet } = await import("../lib/excel");
    // La hoja con más líneas de producto
    doc = readSpreadsheet(data).map((s) => parseDocument(s.rows)).sort((a, b) => b.lines.length - a.lines.length)[0] ?? EMPTY;
  } else {
    const { readPdf } = await import("../lib/pdf");
    const pdf = await readPdf(data.slice(0)); // copia: el lector de PDF se queda con el original
    if (pdf.scanned) {
      const { renderPdfPages } = await import("../lib/pdf");
      const doc = await renderPdfPages(data)
        .then((pages) => readWithOcr(pages, onProgress))
        .catch((e) => (console.error(e), EMPTY));
      return { doc, notice: doc.lines.length ? t("Leído de una foto: revisa bien cada línea antes de guardar.") : t(OCR_FAILED) };
    }
    doc = parseDocument(pdf.rows);
  }
  const dropped = doc.dropped > 0 ? `${t("Filas sin código de barras descartadas (revísalas en el documento)")}: ${doc.dropped}` : "";
  return { doc, notice: doc.lines.length ? dropped : t("No se ha encontrado ninguna línea de producto.") };
}

export default function UploadPage() {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [params, setParams] = useSearchParams();
  const [dragging, setDragging] = useState(false);
  // «Enviar a Bohao» solo se nombra en las tiendas que usan Bohao (las que tienen su lista de proveedores)
  const { session } = useCloud();
  const [usesBohao, setUsesBohao] = useState(false);
  useEffect(() => {
    let alive = true;
    if (session) void loadBohaoSuppliers().then((l) => alive && setUsesBohao(l.length > 0)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [session]);
  // Si se salió sin querer con un albarán a medias, se sigue donde estaba (salvo que se venga con otro archivo)
  const [draft] = useState(() => (["compartido", "fotos", "proveedor"].some((p) => params.has(p)) ? null : readDraft<Draft>(getUserId())));
  const [resumed, setResumed] = useState(!!draft);
  const [step, setStep] = useState<Step>(draft?.step ?? { kind: "pick" });
  const [files, setFiles] = useState<File[]>(draft?.files ?? []);
  const [notice, setNotice] = useState(draft?.notice ?? "");
  const [footer, setFooter] = useState<{ totals: number[]; adjustments: number }>(draft?.footer ?? { totals: [], adjustments: 0 });
  const [lines, setLines] = useState<EditableLine[]>(draft?.lines ?? []);
  const [meta, setMeta] = useState(draft?.meta ?? { supplier: "", number: "", date: "" });
  const [saving, setSaving] = useState(false);
  /** Dos toques seguidos en «Guardar» no deben guardar dos albaranes */
  const savingRef = useRef(false);
  /** Excel importado con columnas elegidas: su IVA y el mapeo para recordarlo al guardar */
  /** Lectura del Excel de la pantalla de revisión: para volver a «Cambiar columnas» */
  const [excelRead, setExcelRead] = useState<ExcelRead | null>(draft?.excelRead ?? null);
  const [excelChoice, setExcelChoice] = useState<ExcelChoice | null>(draft?.excelChoice ?? null);
  /** Proveedor elegido antes de abrir el archivo (si ya está guardado, se usan sus columnas sin IA) */
  const suppliers = useLiveQuery(listSuppliers, []);
  const [supplierId] = useState(() => params.get("proveedor") ?? "");
  const chosen = suppliers?.find((s) => s.id === supplierId);
  /** Proveedor con el que se está leyendo ahora (el elegido en la revisión o el de la dirección) */
  const supplierRef = useRef<Supplier | undefined>(undefined);
  /** ¿Se puede usar la IA? (activada en Ajustes, con sesión e internet) */
  async function allowAi(): Promise<boolean> {
    return aiAvailable();
  }

  /** Por qué no se ha usado la IA en fotos/PDF (extra de pago no activado o lecturas del mes gastadas) */
  const blockedRef = useRef<AiBlock | null>(null);
  /** Lo ya leído del archivo: al elegir proveedor en la revisión no se vuelve a leer ni a llamar a la IA */
  const aiDocCache = useRef(new ReadCache<AiDocResult>());
  const aiExcelCache = useRef(new ReadCache<Awaited<ReturnType<typeof askAiExcel>>>());
  const pdfRowsCache = useRef(new ReadCache<Row[] | null>());

  /** PDF escaneado o fotos leídos con IA: misma pantalla que un Excel. false si la IA no ha podido. */
  /** `rows`: texto del PDF (si lo tiene): de lo que lea la IA se aprende una plantilla para leer este proveedor sin IA la próxima vez */
  async function tryAiDocument(picked: File[], kind: "pdf" | "photo", rows?: Row[]): Promise<boolean> {
    blockedRef.current = null;
    if (!(await allowAi())) return false;
    const key = fileKey(picked, kind);
    // Si ya se leyó con IA este mismo archivo, se reutiliza: ni espera ni otra lectura de pago
    if (!aiDocCache.current.get(key)) setStep({ kind: "reading", progress: 0, ai: true });
    // Sin texto en el PDF (`rows` sin definir): la IA recibe imágenes de las páginas y se usa el modelo configurado para estos casos
    const r = await aiDocCache.current.getOrLoad(key, () => askAiDocumentPages(picked, kind, { noText: kind === "pdf" && !rows }));
    if (!r) return false;
    if ("blocked" in r) {
      blockedRef.current = r.blocked;
      return false;
    }
    setNotice("");
    const excel = await prepareAiDocument(r.doc, supplierRef.current?.name);
    if (rows) excel.mapping = withLearnedLayout(excel.mapping, rows, r.doc.lines, excel.footerTotals);
    setStep({ kind: "map", excel });
    return true;
  }

  const check = useMemo(
    () => checkTotals(lines.map(fromEditable), footer.totals, footer.adjustments),
    [lines, footer],
  );

  // Ajustes de precios del albarán. Punto de partida: en un Excel, lo que dijo la persona al elegir las
  // columnas; si no, si la suma cuadra tal cual con el total del documento, se propone que los precios
  // ya llevan IVA. Se puede cambiar aquí o después en el albarán.
  const [pricingEdit, setPricingEdit] = useState<Pricing | null>(draft?.pricingEdit ?? null);
  useEffect(() => {
    if (step.kind === "pick") dropDraft();
    else if (step.kind !== "reading") keepDraft(getUserId(), { step, files, notice, footer, lines, meta, excelRead, excelChoice, pricingEdit } satisfies Draft);
  }, [step, files, notice, footer, lines, meta, excelRead, excelChoice, pricingEdit]);
  useHoldReload("leyendo", step.kind === "reading");
  // Si la suma no cuadra (falta alguna fila o hay algo mal leído), no se suma el IVA por adivinar.
  const suggestedWithIva = excelChoice ? !!excelChoice.mapping.pricesWithIva : check?.kind === "mismatch" || (check?.kind === "final" && !check.withIva);
  const pricing: Pricing = pricingEdit ?? { pricesWithIva: suggestedWithIva, ivaRate: excelChoice?.mapping.ivaRate ?? 21, discountOff: false };

  /** Pantalla de revisión común (Excel, PDF y foto) con un documento ya leído */
  function showReview(doc: ParsedDocument, notice = "") {
    if (notice) setNotice(notice);
    setFooter({ totals: doc.footerTotals, adjustments: doc.adjustments });
    setLines(doc.lines.length ? doc.lines.map(toEditable) : [emptyLine()]);
    setMeta({ supplier: supplierRef.current?.name || doc.supplier, number: doc.number, date: doc.date || localDate() });
    setPricingEdit(null);
    setStep({ kind: "review" });
  }

  async function onFiles(list: FileList | File[] | null | undefined, supplier?: Supplier) {
    const picked = list ? Array.from(list) : [];
    if (picked.length === 0) return;
    supplierRef.current = supplier ?? chosen;
    const chosenNow = supplierRef.current;
    setFiles(picked);
    setResumed(false);
    setExcelChoice(null);
    setStep({ kind: "reading", progress: 0 });
    try {
      const kind = kindOf(picked[0]);
      if (kind === "excel") {
        setNotice("");
        // Proveedor elegido con columnas guardadas: no hace falta la IA
        const key = fileKey(picked, "excel");
        const ask: typeof askAiExcel = (sheet) => aiExcelCache.current.getOrLoad(key, () => askAiExcel(sheet));
        setStep({ kind: "map", excel: await readExcel(picked[0], chosenNow?.excel ? false : await allowAi(), chosenNow, ask) });
        return;
      }
      if (kind === "photo" && (await tryAiDocument(picked.filter((f) => kindOf(f) === "photo"), "photo"))) return;
      if (kind === "pdf") {
        // PDF con texto: 1) plantilla guardada del proveedor, 2) lector de siempre. La IA solo entra si ninguno lo lee
        // bien (sin líneas o la suma no cuadra) y de su lectura se aprende la plantilla de este proveedor.
        const rows = await pdfRowsCache.current.getOrLoad(fileKey(picked, "pdfrows"), () => readPdfRows(picked[0]).catch(() => null));
        if (rows) {
          const plan = await planPdf(rows, chosenNow?.name);
          if (plan.kind === "local") {
            showReview(plan.doc, plan.doc.dropped > 0 ? `${t("Filas sin código de barras descartadas (revísalas en el documento)")}: ${plan.doc.dropped}` : "");
            return;
          }
          if (await tryAiDocument([picked[0]], "pdf", rows)) return;
        } else if (await tryAiDocument([picked[0]], "pdf")) return; // escaneado: la IA es la lectura (o el OCR de respaldo)
      }
      setStep({ kind: "reading", progress: 0 });
      const { doc, notice } = await readFiles(picked, (progress) => setStep({ kind: "reading", progress }));
      const blocked = blockedRef.current;
      setNotice(
        blocked === "no_activada"
          ? `${t("Leer fotos con IA es un extra que no está activado en tu cuenta (contacta con nosotros si lo quieres). Se ha leído con el lector básico.")} ${notice}`
          : blocked === "limite_mes"
            ? `${t("Ya has usado las lecturas con IA de este mes. Se ha leído con el lector básico.")} ${notice}`
            : notice,
      );
      showReview(doc);
    } catch (e) {
      console.error(e);
      setNotice(t("No se ha podido abrir el archivo. Comprueba que es un Excel o PDF de albarán."));
      setStep({ kind: "pick" });
    }
  }

  // Archivo compartido desde otra app (Weixin → 用其他应用打开 → 对货): se lee sin más pasos
  const shared = params.get("compartido") === "1";
  useEffect(() => {
    if (!shared) return;
    setParams({}, { replace: true });
    void takeSharedFile().then((file) => {
      if (file) void onFiles([file]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

  // Fotos hechas en «Foto de albarán» (una o varias páginas)
  const fromPhotos = params.get("fotos") === "1";
  useEffect(() => {
    if (!fromPhotos) return;
    setParams({}, { replace: true });
    const photos = takePendingPhotos();
    if (photos.length) void onFiles(photos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromPhotos]);

  // También se puede pegar un archivo copiado (ordenador o tableta)
  useEffect(() => {
    if (step.kind !== "pick") return;
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files;
      if (files?.length) void onFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind]);

  /** El proveedor elegido en la revisión: se vuelve a leer con lo que la app recuerda de él (sin IA) */
  function changeSupplier(id: string) {
    const sup = suppliers?.find((s) => s.id === id);
    if (!sup) {
      setMeta({ ...meta, supplier: "" });
      return;
    }
    setMeta({ ...meta, supplier: sup.name });
    if (files.length && kindOf(files[0]) !== "photo") void onFiles(files, sup);
  }

  const fileMeta = () => ({ fileName: files.map((f) => f.name).join(", "), source: kindOf(files[0]) === "photo" ? ("manual" as const) : kindOf(files[0]) });

  /** El mismo albarán subido dos veces contaría la mercancía dos veces: se pregunta antes */
  async function confirmDuplicate(supplier: string, number: string): Promise<boolean> {
    const dup = await findDuplicate(supplier, number).catch(() => undefined);
    if (!dup) return true;
    return window.confirm(`${t("Este albarán ya está guardado")}:\n${[dup.supplier, dup.number, dup.date].filter(Boolean).join(" · ")}\n\n${t("¿Guardarlo otra vez?")}`);
  }

  const resumedNotice = resumed && (
    <p className="card mb-4 flex gap-2 bg-blue-50 text-base font-semibold text-blue-900 ring-blue-200">
      <Icon name="file" className="mt-0.5" /> {t("Este albarán se quedó sin guardar. Sigue por donde lo dejaste.")}
    </p>
  );

  /** Excel con las columnas elegidas: se guarda directamente (y se recuerdan las columnas) */
  async function importExcel(mapping: ExcelMapping, parsed: ParsedLine[], m: MapperMeta, matrix: string[][], fromDocument?: boolean, shared?: SharedFormat) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (!(await confirmDuplicate(m.supplier, m.number))) return;
      await saveMapping(matrix, mapping, m.supplier, fromDocument, shared);
      const id = await saveDocument(
        { ...m, ...fileMeta(), ...(mapping.pricesWithIva ? { pricesWithIva: true } : {}), ivaRate: mapping.ivaRate },
        parsed.map(({ warnings: _w, ...l }) => (void _w, l)),
        files[0],
      );
      dropDraft();
      navigate(`/albaranes/${id}?comprobar=1`, { replace: true });
    } catch (e) {
      console.error(e);
      setNotice(`${t("No se pudo guardar. Inténtalo de nuevo.")} ${e instanceof Error ? e.message : ""}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function save() {
    const clean = lines.map(fromEditable).filter((l) => l.description || l.ean || l.ref);
    if (clean.length === 0 || files.length === 0) return;
    if (check?.kind === "mismatch" && !window.confirm(t("Las cifras no cuadran con el total del albarán. ¿Seguro que las líneas están bien?"))) return;
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (!(await confirmDuplicate(meta.supplier, meta.number))) return;
      if (excelChoice) {
        // Las filas que se han quitado a mano se recuerdan: la próxima vez de este proveedor se quitan solas
        const kept = new Set(clean.map((l) => lineKey(l)));
        const removed = excelChoice.original.map((l) => lineKey(l)).filter((k) => !kept.has(k));
        const excluded = [...new Set([...(excelChoice.mapping.excluded ?? []), ...removed])];
        // Si se ha cambiado el IVA aquí, también se recuerda para la próxima vez
        const iva = pricingEdit ? { pricesWithIva: !!pricingEdit.pricesWithIva, ivaRate: pricingEdit.ivaRate ?? 21, ivaMode: pricingEdit.pricesWithIva ? ("no" as const) : ("si" as const) } : {};
        await saveMapping(excelChoice.matrix, { ...excelChoice.mapping, excluded, ...iva }, meta.supplier, excelChoice.fromDocument, excelChoice.shared);
      }
      const id = await saveDocument({ ...meta, ...fileMeta(), pricesWithIva: !!pricing.pricesWithIva, ivaRate: pricing.ivaRate ?? 21, discountOff: false }, clean, files[0]);
      dropDraft();
      navigate(`/albaranes/${id}?comprobar=1`, { replace: true });
    } catch (e) {
      console.error(e);
      setNotice(`${t("No se pudo guardar. Inténtalo de nuevo.")} ${e instanceof Error ? e.message : ""}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (step.kind === "reading") {
    return (
      <div className="card flex flex-col items-center gap-4 py-12 text-center">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-blue-100 border-t-[var(--brand)]" />
        <p className="text-lg font-semibold text-slate-700">{step.ai ? t("Leyendo con IA…") : t("Leyendo documento…")}</p>
        {step.ai && <p className="-mt-2 text-sm text-slate-500">{t("Suele tardar entre 10 y 40 segundos")}</p>}
        {step.progress > 0 && (
          <div className="w-full max-w-xs">
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-[var(--brand)] transition-all" style={{ width: `${Math.round(step.progress * 100)}%` }} />
            </div>
            <p className="mt-1 text-sm text-slate-500">{Math.round(step.progress * 100)}%</p>
          </div>
        )}
      </div>
    );
  }

  if (step.kind === "map") {
    const { excel } = step;
    const matrixOf = (mp: ExcelMapping) => (excel.sheets.find((s) => s.name === mp.sheet) ?? excel.sheets[0]).matrix;
    return (
      <>
        {resumedNotice}
        {notice && (
          <p className="card mb-4 flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
            <Icon name="alert" className="mt-0.5" /> {notice}
          </p>
        )}
        <ColumnMapper
          sheets={excel.sheets}
          fileName={files[0]?.name ?? ""}
          initial={step.manual && excelChoice ? excelChoice.mapping : excel.mapping}
          autoReview={!step.manual}
          auto={excel.auto}
          source={excel.source}
          fromDocument={excel.fromDocument}
          absurd={excel.absurd ?? 0}
          requireSupplier
          meta={excel.meta}
          footerTotals={excel.footerTotals}
          saving={saving}
          onCancel={() => setStep({ kind: "pick" })}
          onForget={(mp, m) => void forgetMapping(mappingKeys(matrixOf(mp), mp, m.supplier, excel.fromDocument))}
          shared={excel.shared}
          onImport={(mp, parsed, m) => void importExcel(mp, parsed, m, matrixOf(mp), excel.fromDocument, excel.shared)}
          onReview={(mp, parsed, m) => {
            setExcelChoice({ mapping: mp, matrix: matrixOf(mp), original: parsed, fromDocument: excel.fromDocument, shared: excel.shared });
            setFooter({ totals: excel.footerTotals, adjustments: 0 });
            setLines(parsed.length ? parsed.map(toEditable) : [emptyLine()]);
            setMeta(m);
            setExcelRead(excel);
            setStep({ kind: "review" });
          }}
        />
      </>
    );
  }

  if (step.kind === "pick") {
    return (
      <div className="space-y-4">
        <PageTitle>{t("Subir albarán")}</PageTitle>
        <div className="card space-y-3 text-center">
          <button
            type="button"
            className={`flex w-full flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-10 transition active:scale-[0.99] ${dragging ? "border-[var(--brand)] bg-blue-100" : "border-blue-200 bg-blue-50/50"}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void onFiles(e.dataTransfer.files);
            }}
          >
            <span className="text-2xl font-bold text-[var(--brand)]">{t("Elegir archivo")}</span>
            <span className="text-sm text-slate-500">{t("PDF o Excel del albarán o factura")}</span>
          </button>
          <button type="button" className="btn-secondary w-full py-5 text-lg" onClick={() => navigate("/fotos")}>
            {t("Hacer fotos")}
          </button>
          {/* Solo documentos: así el iPhone abre directamente «Archivos» (sin el menú de fotos) */}
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            accept="application/pdf,.pdf,.xlsx,.xls,.xlsm,.ods,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            onChange={(e) => {
              onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        {notice && (
          <p className="card flex gap-2 bg-amber-50 text-amber-800 ring-amber-200">
            <Icon name="alert" className="mt-0.5" /> {notice}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageTitle>{t("Revisar albarán")}</PageTitle>
      {resumedNotice}
      <div className="card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">{t("Datos del documento")}</h2>
          <span className="chip max-w-[55%] truncate bg-slate-100 text-slate-600">
            <Icon name="file" className="h-3.5 w-3.5" />
            <span className="truncate">{files.map((f) => f.name).join(", ")}</span>
          </span>
        </div>
        <div className="space-y-2">
          <label className="block text-lg font-bold text-slate-700">{t("Proveedor")}</label>
          <select
            className="input py-3 text-lg"
            value={suppliers?.find((s) => supplierKey(s.name) === supplierKey(meta.supplier))?.id ?? ""}
            onChange={(e) => changeSupplier(e.target.value)}
          >
            <option value="">{t("Proveedor nuevo")}</option>
            {suppliers?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || t("Sin nombre")}
              </option>
            ))}
          </select>
          {!suppliers?.some((s) => supplierKey(s.name) === supplierKey(meta.supplier)) && (
            <input className="input py-3 text-lg" placeholder={t("Nombre del proveedor")} value={meta.supplier} onChange={(e) => setMeta({ ...meta, supplier: e.target.value })} />
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">{t("Número")}</label>
            <input className="input" value={meta.number} onChange={(e) => setMeta({ ...meta, number: e.target.value })} />
          </div>
          <div>
            <label className="label">{t("Fecha")}</label>
            <input className="input" type="date" value={meta.date} onChange={(e) => setMeta({ ...meta, date: e.target.value })} />
          </div>
        </div>
      </div>
      <PricingControls value={pricing} onChange={setPricingEdit} />
      {notice && (
        <p className="card flex gap-2 bg-amber-50 text-amber-800 ring-amber-200">
          <Icon name="alert" className="mt-0.5" /> {notice}
        </p>
      )}
      {check && <TotalsNotice check={check} />}
      {session && usesBohao && (
        <p className="card text-base text-slate-700">
          {t("Mira que las líneas, cantidades y precios estén bien. No se envía nada a Bohao hasta que confirmes.")}
        </p>
      )}
      <div className="px-1">
        <h2 className="text-lg font-bold">{t("Revisa las líneas antes de guardar")}</h2>
      </div>
      <LinesEditor lines={lines} onChange={setLines} pricing={pricing} />
      <MoreOptions open={check?.kind === "mismatch"}>
        {excelRead && excelChoice && (
          <button type="button" className="btn-secondary w-full" onClick={() => setStep({ kind: "map", excel: excelRead, manual: true })}>
            {t("Cambiar columnas")}
          </button>
        )}
      </MoreOptions>
      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2 flex gap-2">
        <button
          type="button"
          className="btn-secondary flex-1 !min-h-11 !py-2"
          onClick={() => {
            if (window.confirm(t("¿Descartar este albarán? Se perderá lo leído."))) setStep({ kind: "pick" });
          }}
        >
          {t("Cancelar")}
        </button>
        <button type="button" className="btn-primary flex-[2] !min-h-[52px] !py-2 text-xl" disabled={saving} onClick={save}>
          {session && usesBohao ? t("Confirmar y enviar a Bohao") : t("Guardar albarán")}
        </button>
      </div>
    </div>
  );
}

function TotalsNotice({ check }: { check: TotalsCheck }) {
  if (check.kind === "mismatch") {
    return (
      <div className="card space-y-1 bg-amber-50 text-amber-900 ring-amber-200">
        <p className="flex gap-2 font-semibold">
          <Icon name="alert" className="mt-0.5" /> {t("El importe calculado no coincide con el importe final del documento")}
        </p>
        <p className="text-sm">
          {t("Importe final del documento")}: <b>{formatEur(check.final)}</b>
        </p>
        <p className="text-sm">
          {t("Calculado con los precios")}: <b>{formatEur(check.calculated)}</b> · {t("con IVA 21%")}: <b>{formatEur(check.calculatedIva)}</b>
        </p>
        <p className="text-sm">
          {t("Diferencia")}: <b>{formatEur(Math.round((check.final - check.calculated) * 100) / 100)}</b>
        </p>
      </div>
    );
  }
  const text =
    check.kind === "base"
      ? `${t("La suma de las líneas cuadra con la base")} ${formatEur(check.base)} (${t("importe final")} ${formatEur(check.final)})`
      : check.withIva
        ? `${t("Cuadra con el importe final")} ${formatEur(check.final)} (${check.recargo ? t("precios sin IVA + IVA 21% + recargo de equivalencia 5,2%") : t("precios sin IVA + IVA 21%")})`
        : `${t("Cuadra con el importe final")} ${formatEur(check.final)} (${t("los precios ya llevan IVA")})`;
  return (
    <p className="card flex gap-2 bg-emerald-50 font-semibold text-emerald-800 ring-emerald-200">
      <Icon name="check" className="mt-0.5" /> {text}
    </p>
  );
}
