import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import LinesEditor, { emptyLine, fromEditable, toEditable, type EditableLine } from "../components/LinesEditor";
import { parseDocument, type ParsedDocument, type Row } from "../lib/parse";
import { planPdf, withLearnedLayout } from "../lib/pdfTemplate";
import { formatDate, formatEur } from "../lib/num";
import { checkTotals, type TotalsCheck } from "../lib/totals";
import { totalsProveIt } from "../lib/autoSave";
import PricingControls from "../components/PricingControls";
import { db, saveDocument, type DocSource } from "../lib/db";
import { docTotalWithTax, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { ask } from "../components/ConfirmDialog";
import { getReviewDraft, setReviewDraft } from "../lib/reviewDraft";
import { normalizeText } from "../lib/parse";
import { useHelp } from "../lib/help";
import { useHoldReload } from "../lib/appReload";
import { localDate } from "../lib/localDate";
import { findDuplicate } from "../lib/lookups";
import PageTitle from "../components/PageTitle";
import MoreOptions from "../components/MoreOptions";
import ColumnMapper, { type IvaQuestion, type MapperMeta } from "../components/ColumnMapper";
import { decideIva, lineKey, supplierKey, type ExcelMapping } from "../lib/excelMapping";
import { applyPriceRule, getPriceRule, withPriceRule } from "../lib/priceRule";
import { forgetMapping, mappingKeys, saveMapping } from "../lib/mappings";
import { prepareAiDocument, prepareExcel, type ExcelRead } from "../lib/importer";
import { aiAvailable, askAiDocumentPages, askAiExcel, type AiBlock, type AiDocResult } from "../lib/ai";
import { fileKey, ReadCache } from "../lib/readCache";
import { takePendingPhotos } from "../lib/pendingPhotos";
import type { ParsedLine } from "../lib/parse";
import { takeSharedFile } from "../lib/shared";
import SupplierPicker from "../components/SupplierPicker";
import { bestBohaoSupplier, loadBohaoSuppliers, type BohaoSupplier } from "../lib/bohao";
import { createSupplier, listSuppliers, type Supplier } from "../lib/suppliers";
import type { SharedFormat } from "../lib/sharedFormats";
import { useLiveQuery } from "dexie-react-hooks";

type Step =
  | { kind: "pick" }
  | { kind: "reading"; progress: number; ai?: boolean }
  | { kind: "map"; excel: ExcelRead; manual?: boolean }
  | { kind: "review" };

/** Excel: se usa lo recordado del proveedor; si es nuevo, la IA propone las columnas. */
async function readExcel(file: File, useAi: boolean, supplier?: Supplier, ask?: typeof askAiExcel): Promise<ExcelRead> {
  const { readSheets } = await import("../lib/excel");
  const excel = await prepareExcel(readSheets(await file.arrayBuffer()), { useAi, supplier, ask });
  // La regla de precios de la tienda se aplica al final, vengan de donde vengan las columnas
  const rule = await getPriceRule();
  return { ...excel, rule, mapping: withPriceRule(excel.sheets, excel.mapping, rule), auto: withPriceRule(excel.sheets, excel.auto, rule) };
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

/** ¿Sale el nombre del proveedor en el Excel (o en el nombre del archivo)? */
function namedIn(supplier: string, matrix: string[][], fileName: string): boolean {
  const flat = (s: string) => normalizeText(s).replace(/[^\p{L}\p{N}]/gu, "");
  const name = flat(supplier.replace(COMPANY, ""));
  return name.length > 2 && flat(`${fileName} ${matrix.map((r) => r.join(" ")).join(" ")}`).includes(name);
}

const COMPANY = /\bS\.?\s?(L|A|C)\.?(\s?[UL]\.?)?\s*$|\b(LDA|GMBH|LTD|SARL|SRL)\b/i;

const askDuplicate = () => ask({ text: t("Este albarán ya está subido"), detail: t("Si lo guardas otra vez, saldrá dos veces."), yes: t("Guardar otra vez"), no: t("Abrir el que ya está"), preferNo: true });

export default function UploadPage() {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [params, setParams] = useSearchParams();
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState("");
  const [footer, setFooter] = useState<{ totals: number[]; adjustments: number }>({ totals: [], adjustments: 0 });
  const [lines, setLines] = useState<EditableLine[]>([]);
  const [meta, setMeta] = useState({ supplier: "", number: "", date: "" });
  const [saving, setSaving] = useState(false);
  /** Dos toques seguidos en «Guardar» no deben guardar dos albaranes */
  const savingRef = useRef(false);
  /** Excel importado con columnas elegidas: su IVA y el mapeo para recordarlo al guardar */
  /** Lectura del Excel de la pantalla de revisión: para volver a «Cambiar columnas» */
  const [excelRead, setExcelRead] = useState<ExcelRead | null>(null);
  const [excelChoice, setExcelChoice] = useState<{ mapping: ExcelMapping; matrix: string[][]; original: ParsedLine[]; fromDocument?: boolean; shared?: SharedFormat } | null>(null);
  /** Proveedor elegido antes de abrir el archivo (si ya está guardado, se usan sus columnas sin IA) */
  const suppliers = useLiveQuery(listSuppliers, []);
  const [supplierId] = useState(() => params.get("proveedor") ?? "");
  const chosen = suppliers?.find((s) => s.id === supplierId);
  const [bohaoList, setBohaoList] = useState<BohaoSupplier[]>([]);
  useEffect(() => {
    void loadBohaoSuppliers().then(setBohaoList).catch(() => {});
  }, []);
  /** Proveedor confirmado por la persona. Lo que pone el papel a veces es el nombre del cliente: si no es conocido, se pregunta. */
  const [confirmedSupplier, setConfirmedSupplier] = useState("");
  /** Proveedor recordado por las columnas del Excel, pero que no sale en él: dos proveedores pueden usar el mismo formato */
  const [guessed, setGuessed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  /** Excel sin totales para saber si lleva IVA, o que contradice lo recordado: se pregunta aquí mismo */
  const [ivaQuestion, setIvaQuestion] = useState<IvaQuestion | null>(null);
  /** Recién leído: si todo cuadra y no hay nada que preguntar, se guarda solo, sin pasar por la revisión */
  const [fresh, setFresh] = useState(false);
  /** Buscando lo que se recuerda del proveedor que se acaba de elegir */
  const [settling, setSettling] = useState(false);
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
    excel.fromImage = !rows;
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
  const [pricingEdit, setPricingEdit] = useState<Pricing | null>(null);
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
    setIvaQuestion(null);
    setFresh(true);
    setStep({ kind: "review" });
  }

  async function onFiles(list: FileList | File[] | null | undefined, supplier?: Supplier) {
    const picked = list ? Array.from(list) : [];
    if (picked.length === 0) return;
    supplierRef.current = supplier ?? chosen;
    const chosenNow = supplierRef.current;
    setFiles(picked);
    setConfirmedSupplier(supplier?.name ?? "");
    setExcelChoice(null);
    setExcelRead(null);
    setGuessed(false);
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
  async function changeSupplier(name: string) {
    setChoosing(false);
    setSettling(true);
    const before = supplierKey(meta.supplier);
    setConfirmedSupplier(name);
    setMeta({ ...meta, supplier: name });
    const sup = (await listSuppliers()).find((s) => supplierKey(s.name) === supplierKey(name));
    const knows = !!sup && (!!sup.doc || Object.keys(sup.excel?.mapping.columns ?? {}).length > 0);
    // Columnas recordadas de otro proveedor: su IVA no vale para este. Si los totales no lo aclaran, se pregunta
    // (si lo dice el título de la columna del precio, vale para cualquier proveedor y no se pregunta)
    const byTitle = !!excelChoice && /^header_/.test(decideIva(excelChoice.matrix, excelChoice.mapping, []).reason);
    if (excelChoice && guessed && !knows && !byTitle && before !== supplierKey(name) && check?.kind !== "final" && check?.kind !== "base") {
      setPricingEdit(null);
      setIvaQuestion("ask");
    }
    if (sup && knows && before !== supplierKey(name) && files.length && kindOf(files[0]) !== "photo") void onFiles(files, sup);
    setSettling(false);
  }

  const supplierKnown =
    !!meta.supplier.trim() &&
    (supplierKey(confirmedSupplier) === supplierKey(meta.supplier) ||
      (!guessed && (!!suppliers?.some((s) => supplierKey(s.name) === supplierKey(meta.supplier)) || !!bestBohaoSupplier(meta.supplier, bohaoList))));
  const ivaPending = !!ivaQuestion && !pricingEdit;
  // Nada que mirar: proveedor ya guardado o recién contestado, ninguna línea dudosa y el total igual que el del papel.
  // Sin total no se sabe si se ha cogido la columna que es (un Excel puede traer dos precios), así que se mira. Las
  // fotos y los PDF escaneados siempre se revisan.
  const supplierSure = supplierKnown && (supplierKey(confirmedSupplier) === supplierKey(meta.supplier) || !!suppliers?.some((s) => supplierKey(s.name) === supplierKey(meta.supplier)));
  const source = files[0] ? kindOf(files[0]) : null;
  const nothingToCheck =
    supplierSure &&
    !ivaPending &&
    !notice &&
    lines.every((l) => l.warnings.length === 0) &&
    source !== "photo" &&
    !excelRead?.fromImage &&
    totalsProveIt(lines.map(fromEditable), footer.totals, footer.adjustments, pricing);
  const asking = !supplierKnown || ivaPending;
  useEffect(() => {
    if (step.kind !== "review" || !fresh || settling || !suppliers || asking) return;
    setFresh(false);
    if (nothingToCheck) void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.kind, fresh, settling, suppliers, asking, nothingToCheck]);

  useHelp(
    step.kind !== "review"
      ? null
      : !supplierKnown
        ? ["Hay que decir qué proveedor ha mandado esta mercancía.", "Si no lo sabes, mira el nombre que sale arriba en el albarán."]
        : ivaPending
          ? ["Mira el final del albarán.", "Si al total le suman el IVA, pulsa «No, sin IVA». Si no aparece el IVA o pone «IVA incluido», pulsa «Sí, ya llevan IVA»."]
          : [check ? "Compara lo que está en amarillo con el albarán." : "Compara las cantidades y los precios con el albarán.", "Si algo está mal, tócalo y corrígelo. Si todo está bien, pulsa «Sí, guardar»."],
  );

  // Si se sale de la revisión sin guardar, lo leído queda en Inicio para seguir
  const savedRef = useRef(false);
  const reviewState = { step, files, notice, footer, lines, meta, excelRead, excelChoice, confirmedSupplier, guessed, ivaQuestion, pricingEdit };
  useHoldReload("leyendo", step.kind !== "pick");
  const latest = useRef({ reviewing: false, state: reviewState });
  latest.current = { reviewing: step.kind === "review" || step.kind === "map", state: reviewState };
  useEffect(
    () => () => {
      const { reviewing, state } = latest.current;
      if (reviewing && !savedRef.current) setReviewDraft({ supplier: state.confirmedSupplier, count: state.lines.length, state });
    },
    [],
  );
  const resume = params.get("seguir") === "1";
  useEffect(() => {
    if (!resume) return;
    setParams({}, { replace: true });
    const d = getReviewDraft()?.state as typeof reviewState | undefined;
    if (!d) return;
    setFiles(d.files);
    setNotice(d.notice);
    setFooter(d.footer);
    setLines(d.lines);
    setMeta(d.meta);
    setExcelRead(d.excelRead);
    setExcelChoice(d.excelChoice);
    setConfirmedSupplier(d.confirmedSupplier);
    setGuessed(d.guessed);
    setIvaQuestion(d.ivaQuestion);
    setPricingEdit(d.pricingEdit);
    setStep(d.step);
    setReviewDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume]);

  /** ¿Ya se ha subido este albarán? (mismo proveedor y número; sin número: misma fecha y los mismos productos y cantidades): dos veces sumaría el stock dos veces */
  async function alreadyUploaded(m: { supplier: string; number: string; date: string }, read: { ean: string; qty: number | null }[]): Promise<string | null> {
    if (m.number.trim()) return (await findDuplicate(m.supplier, m.number))?.id ?? null;
    const same = (await db.docs.toArray()).filter((d) => supplierKey(d.supplier) === supplierKey(m.supplier) && !d.number.trim());
    const products = (ls: { ean: string; qty: number | null }[]) => ls.map((l) => `${l.ean}×${l.qty}`).sort().join("|");
    for (const d of same) if (d.date === m.date && products(await db.lines.where("docId").equals(d.id).toArray()) === products(read)) return d.id;
    return null;
  }

  /** Si ya estaba subido, se pregunta. Al decir que no, se abre el que ya está: es lo que se venía a hacer */
  async function notRepeated(m: { supplier: string; number: string; date: string }, read: { ean: string; qty: number | null }[]): Promise<boolean> {
    const id = await alreadyUploaded(m, read);
    if (!id || (await askDuplicate())) return true;
    savedRef.current = true;
    setReviewDraft(null);
    navigate(`/albaranes/${id}`, { replace: true });
    return false;
  }

  const fileMeta = () => ({ fileName: files.map((f) => f.name).join(", "), source: kindOf(files[0]) === "photo" ? ("manual" as const) : kindOf(files[0]) });

  /** Excel con las columnas elegidas: se guarda directamente (y se recuerdan las columnas) */
  async function importExcel(mapping: ExcelMapping, parsed: ParsedLine[], m: MapperMeta, matrix: string[][], fromDocument?: boolean, shared?: SharedFormat) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      if (!(await notRepeated(m, parsed))) return;
      await saveMapping(matrix, mapping, m.supplier, fromDocument, shared);
      const stored = applyPriceRule(parsed, { pricesWithIva: mapping.pricesWithIva, ivaRate: mapping.ivaRate }, await getPriceRule());
      const id = await saveDocument(
        { ...m, ...fileMeta(), ...(stored.pricing.pricesWithIva ? { pricesWithIva: true } : {}), ivaRate: mapping.ivaRate },
        stored.lines.map(({ warnings: _w, ...l }) => (void _w, l)),
        files[0],
      );
      savedRef.current = true;
      setReviewDraft(null);
      navigate(`/albaranes/${id}`, { replace: true, state: { nuevo: true } });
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
    if (asking) return;
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      if (!(await notRepeated(meta, clean))) return;
      if (check?.kind === "mismatch" && !(await ask({ text: t("Las cuentas no cuadran con el papel"), detail: t("Mira si falta algún producto o hay algún precio mal."), yes: t("Guardar igualmente"), no: t("Volver a mirarlo"), preferNo: true }))) return;
      setSaving(true);
      if (excelChoice) {
        // Las filas que se han quitado a mano se recuerdan: la próxima vez de este proveedor se quitan solas
        const kept = new Set(clean.map((l) => lineKey(l)));
        const removed = excelChoice.original.map((l) => lineKey(l)).filter((k) => !kept.has(k));
        const excluded = [...new Set([...(excelChoice.mapping.excluded ?? []), ...removed])];
        // Si se ha cambiado el IVA aquí, también se recuerda para la próxima vez
        const iva = pricingEdit && excelChoice.mapping.taxedUnit == null ? { pricesWithIva: !!pricingEdit.pricesWithIva, ivaRate: pricingEdit.ivaRate ?? 21, ivaMode: pricingEdit.pricesWithIva ? ("no" as const) : ("si" as const) } : {};
        await saveMapping(excelChoice.matrix, { ...excelChoice.mapping, excluded, ...iva }, meta.supplier, excelChoice.fromDocument, excelChoice.shared);
      }
      // Queda en «Mis proveedores»: la próxima vez ya no se pregunta
      if (supplierKey(meta.supplier) && !(await listSuppliers()).some((s) => supplierKey(s.name) === supplierKey(meta.supplier))) await createSupplier(meta.supplier);
      const stored = applyPriceRule(clean, pricing, await getPriceRule());
      const id = await saveDocument({ ...meta, ...fileMeta(), pricesWithIva: !!stored.pricing.pricesWithIva, ivaRate: pricing.ivaRate ?? 21, discountOff: false }, stored.lines, files[0]);
      savedRef.current = true;
      setReviewDraft(null);
      navigate(`/albaranes/${id}`, { replace: true, state: { nuevo: true } });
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
      <div className="space-y-4">
        <div className="card flex flex-col items-center gap-4 py-12 text-center">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-blue-100 border-t-[var(--brand)]" />
        <p className="text-lg font-semibold text-slate-700">{t("Leyendo el albarán…")}</p>
        {step.ai && <p className="-mt-2 text-sm text-slate-600">{t("Suele tardar entre 10 y 40 segundos")}</p>}
        {step.progress > 0 && (
          <div className="w-full max-w-xs">
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-[var(--brand)] transition-all" style={{ width: `${Math.round(step.progress * 100)}%` }} />
            </div>
            <p className="mt-1 text-sm text-slate-600">{Math.round(step.progress * 100)}%</p>
          </div>
        )}
        </div>
      </div>
    );
  }

  if (step.kind === "map") {
    const { excel } = step;
    const matrixOf = (mp: ExcelMapping) => (excel.sheets.find((s) => s.name === mp.sheet) ?? excel.sheets[0]).matrix;
    return (
      <>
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
          prepare={(mp) => withPriceRule(excel.sheets, mp, excel.rule ?? "papel")}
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
          onReview={(mp, parsed, m, question) => {
            setExcelChoice({ mapping: mp, matrix: matrixOf(mp), original: parsed, fromDocument: excel.fromDocument, shared: excel.shared });
            setFooter({ totals: excel.footerTotals, adjustments: 0 });
            setLines(parsed.length ? parsed.map(toEditable) : [emptyLine()]);
            setMeta(m);
            setPricingEdit(null);
            setIvaQuestion(question ?? null);
            setFresh(!step.manual);
            setGuessed(!excel.fromDocument && !namedIn(m.supplier, matrixOf(mp), files[0]?.name ?? ""));
            setExcelRead(excel);
            if (excel.absurd) setNotice(`${excel.absurd} ${t("línea(s) con cantidades o precios raros.")}`);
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
        <p className="px-1 pt-2 text-2xl font-extrabold text-slate-900">{t("¿Cómo tienes el albarán?")}</p>
        <div className="space-y-3">
          <button
            type="button"
            className={`btn min-h-32 w-full !justify-start gap-5 !rounded-3xl bg-white px-6 !text-left ${dragging ? "ring-4 ring-blue-700" : ""}`}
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
            <Icon name="file" className="h-12 w-12 text-blue-700" />
            <span className="text-2xl font-bold text-slate-900">{t("Me lo han mandado")}</span>
          </button>
          <button type="button" className="btn min-h-32 w-full !justify-start gap-5 !rounded-3xl bg-white px-6 !text-left" onClick={() => navigate("/fotos")}>
            <Icon name="camera" className="h-12 w-12 text-blue-700" />
            <span className="text-2xl font-bold text-slate-900">{t("Lo tengo en papel")}</span>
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

  const cleanLines = lines.map(fromEditable).filter((l) => l.description || l.ean || l.ref);
  const cancel = async () => {
    if (!(await ask({ text: t("¿No guardar este albarán?"), detail: t("Se borrará lo que se ha leído."), yes: t("No guardarlo"), no: t("Seguir con él"), danger: true }))) return;
    setReviewDraft(null);
    setStep({ kind: "pick" });
  };
  const picker = choosing && <SupplierPicker onClose={() => setChoosing(false)} onPick={(name) => void changeSupplier(name)} />;

  // Recién leído y todavía decidiendo si hace falta revisarlo, o guardándose solo
  if ((fresh && (settling || !suppliers || !asking)) || (saving && nothingToCheck))
    return (
      <div className="card flex flex-col items-center gap-4 py-12 text-center">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-blue-100 border-t-[var(--brand)]" />
        <p className="text-lg font-semibold">{t("Guardando el albarán…")}</p>
      </div>
    );

  // Una pregunta cada vez, sola en la pantalla. Al contestar la última, o se guarda solo o se pasa a revisar lo dudoso
  if (asking) {
    const answer = "min-h-18 w-full text-2xl";
    // Solo se propone un nombre si es uno recordado o parece una empresa: a veces lo leído es el nombre del cliente
    const proposal = (guessed ? !!meta.supplier.trim() : COMPANY.test(meta.supplier)) ? meta.supplier : "";
    return (
      <div className="space-y-5">
        {picker}
        {!supplierKnown ? (
          <>
            <h1 className="px-1 text-3xl font-extrabold leading-tight text-slate-900">{proposal ? `${t("¿Es de")} ${proposal}?` : t("¿De qué proveedor es?")}</h1>
            {proposal ? (
              <>
                <button type="button" className={`btn-primary ${answer}`} onClick={() => setConfirmedSupplier(meta.supplier)}>
                  {t("Sí")}
                </button>
                <button type="button" className={`btn-secondary ${answer}`} onClick={() => setChoosing(true)}>
                  {t("No, es otro proveedor")}
                </button>
              </>
            ) : (
              <button type="button" className={`btn-primary ${answer}`} onClick={() => setChoosing(true)}>
                {t("Elegir proveedor")}
              </button>
            )}
          </>
        ) : (
          <>
            <h1 className="px-1 text-3xl font-extrabold leading-tight text-slate-900">{t("¿Los precios del albarán ya llevan IVA?")}</h1>
            <p className="px-1 text-lg text-slate-700">
              {ivaQuestion === "ask"
                ? t("Solo te lo pregunto esta vez: se recuerda para este proveedor.")
                : ivaQuestion === "no"
                  ? t("Atención: este proveedor tenía los precios SIN IVA, pero en este albarán los totales indican que SÍ llevan IVA.")
                  : t("Atención: este proveedor tenía los precios CON IVA, pero en este albarán los totales indican que NO llevan IVA.")}
            </p>
            <button type="button" className={`btn-secondary ${answer}`} onClick={() => setPricingEdit({ ...pricing, pricesWithIva: true })}>
              {t("Sí, ya llevan IVA")}
            </button>
            <button type="button" className={`btn-secondary ${answer}`} onClick={() => setPricingEdit({ ...pricing, pricesWithIva: false })}>
              {t("No, sin IVA")}
            </button>
          </>
        )}
        <button type="button" className="btn-text" onClick={() => void cancel()}>
          {t("Cancelar")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="px-1 text-2xl font-extrabold text-slate-900">{t("¿Está bien leído?")}</h1>
      {picker}
      <button type="button" className="card flex w-full items-center justify-between gap-3 text-left active:bg-slate-50" onClick={() => setChoosing(true)}>
        <span className="min-w-0">
          <span className="block text-base text-slate-600">{t("Proveedor")}</span>
          <span className="block text-xl font-bold text-slate-900">{meta.supplier}</span>
        </span>
        <span className="shrink-0 text-lg font-semibold text-blue-700">{t("Cambiar")}</span>
      </button>

      <div className="card space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xl font-bold text-slate-900">
            {cleanLines.length} {t("productos")}
          </span>
          <span className="text-xl font-bold text-slate-900">{formatEur(docTotalWithTax(cleanLines, pricing))}</span>
        </div>
        <p className="text-base text-slate-600">
          {[meta.number, formatDate(meta.date)].filter(Boolean).join(" · ")}
        </p>
        {check && check.kind !== "mismatch" && (
          <p className="flex items-center gap-2 text-base font-bold text-emerald-800">
            <Icon name="check" /> {t("Las cuentas cuadran con el papel")}
          </p>
        )}
      </div>
      {check?.kind === "mismatch" && <TotalsNotice check={check} onColumns={excelRead && excelChoice ? () => setStep({ kind: "map", excel: excelRead, manual: true }) : undefined} />}
      {notice && (
        <p className="card flex gap-2 bg-amber-50 text-amber-900 ring-amber-200">
          <Icon name="alert" className="mt-0.5" /> {notice}
        </p>
      )}

      {!check && cleanLines.length > 0 && (
        <p className="card flex gap-2 bg-amber-50 text-lg text-amber-950 ring-amber-300">
          <Icon name="alert" className="mt-1" /> {t("Este albarán no trae el total. Mira que las cantidades y los precios estén bien.")}
        </p>
      )}

      {/* Sin total con el que comparar, se enseñan todos: lo que hay que mirar son las cantidades y los precios */}
      <LinesEditor lines={lines} onChange={setLines} pricing={pricing} summary={!!check} />

      <MoreOptions title="Cambiar número, fecha o IVA">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor="doc-numero">{t("Número")}</label>
            <input id="doc-numero" className="input" value={meta.number} onChange={(e) => setMeta({ ...meta, number: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="doc-fecha">{t("Fecha")}</label>
            <input id="doc-fecha" className="input px-2" type="date" value={meta.date} onChange={(e) => setMeta({ ...meta, date: e.target.value })} />
          </div>
        </div>
        <PricingControls value={pricing} onChange={setPricingEdit} />
        {excelRead && excelChoice && (
          <button type="button" className="btn-secondary w-full" onClick={() => setStep({ kind: "map", excel: excelRead, manual: true })}>
            {t("Cambiar columnas")}
          </button>
        )}
      </MoreOptions>

      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 space-y-2 bg-[var(--bg)] px-4 py-2">
        <div className="flex gap-2">
          <button
            type="button"
            className="btn-secondary flex-1"
            onClick={() => void cancel()}
          >
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2]" disabled={saving || cleanLines.length === 0} onClick={save}>
            {t("Sí, guardar")}
          </button>
        </div>
      </div>
    </div>
  );
}

function TotalsNotice({ check, onColumns }: { check: Extract<TotalsCheck, { kind: "mismatch" }>; onColumns?: () => void }) {
  return (
    <div className="card space-y-1 bg-amber-50 text-amber-950 ring-amber-300">
      <p className="flex gap-2 text-lg font-bold">
        <Icon name="alert" className="mt-1" /> {t("Las cuentas no cuadran con el papel")}
      </p>
      <p className="text-base">
        {t("En el papel")}: <b>{formatEur(check.final)}</b> · {t("Sumando los productos")}: <b>{formatEur(check.calculated)}</b>
      </p>
      <p className="text-base">{t("Mira si falta algún producto o hay algún precio mal.")}</p>
      {onColumns && (
        <button type="button" className="min-h-12 text-base font-semibold text-blue-700 underline" onClick={onColumns}>
          {t("Están mal todos: cambiar columnas")}
        </button>
      )}
    </div>
  );
}
