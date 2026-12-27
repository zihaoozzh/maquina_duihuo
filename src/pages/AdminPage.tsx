/**
 * Administración (solo cuentas admin): carga masiva del catálogo común de proveedores, lista de
 * formatos con «Retirar», y cuentas con sus dispositivos.
 */
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Row, { Group } from "../components/Row";
import ColumnMapper from "../components/ColumnMapper";
import Icon from "../components/Icon";
import PageTitle from "../components/PageTitle";
import { t } from "../lib/i18n";
import { useCloud } from "../lib/cloud";
import { canPublish, fingerprintOf, isSpreadsheetName, prepareBulkItem, scoreItem, type BulkItem, type BulkStatus } from "../lib/adminCatalog";
import { isAdmin, listAllFormats, publishVerified, retireFormat, type AdminFormat } from "../lib/sharedFormats";
import { columnLetter } from "../lib/excelMapping";
import MoreOptions from "../components/MoreOptions";
import { ask } from "../components/ConfirmDialog";
import AdminShops from "../components/AdminShops";

const STATUS: Record<BulkStatus, { text: string; cls: string }> = {
  cuadra: { text: "Cuadra con el total", cls: "bg-emerald-50 text-emerald-800" },
  sin_total: { text: "Sin total para comprobar", cls: "bg-amber-50 text-amber-800" },
  revisar: { text: "Revisar columnas", cls: "bg-red-50 text-red-700" },
  revisado: { text: "Revisado", cls: "bg-emerald-50 text-emerald-800" },
  error: { text: "No se pudo leer", cls: "bg-red-50 text-red-700" },
  publicado: { text: "Publicado", cls: "bg-sky-50 text-sky-800" },
};

const FIELD_SHORT: Record<string, string> = { ean: "EAN", ref: "Ref", description: "Desc", qty: "Cant", price: "Precio", total: "Total", discount: "Dto" };

function columnsSummary(columns: Record<string, number | undefined> | undefined) {
  return Object.entries(columns ?? {})
    .filter(([, c]) => c != null && c >= 0)
    .map(([f, c]) => `${FIELD_SHORT[f] ?? f} ${columnLetter(c as number)}`)
    .join(" · ");
}

export default function AdminPage() {
  const { session } = useCloud();
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [params] = useSearchParams();
  const section = params.get("ver");

  useEffect(() => {
    let alive = true;
    setAdmin(null);
    void isAdmin().then((a) => alive && setAdmin(a));
    return () => {
      alive = false;
    };
  }, [session?.user.id]);

  if (admin === null) return <div className="card text-slate-600">…</div>;
  if (!admin)
    return (
      <div className="card space-y-2 text-center text-slate-600">
        <Icon name="shield" className="mx-auto h-10 w-10 text-slate-300" />
        <p className="font-semibold">{t("Solo para las cuentas de administración.")}</p>
        <Link to="/ajustes" className="inline-flex min-h-12 items-center text-base underline">
          {t("Volver")}
        </Link>
      </div>
    );
  if (section === "formatos")
    return (
      <div className="space-y-6">
        <PageTitle>{t("Formatos compartidos")}</PageTitle>
        <BulkUpload />
        <FormatList />
      </div>
    );
  return (
    <div className="space-y-4">
      <PageTitle>{t("Tiendas")}</PageTitle>
      {!params.get("tienda") && <p className="px-1 text-base text-slate-700">{t("Aquí decides qué tiendas pueden usar la aplicación. Solo lo ves tú: las tiendas no ven esta pantalla.")}</p>}
      <AdminShops />
      {!params.get("tienda") && (
        <MoreOptions title="Opciones técnicas">
          <p className="text-base text-slate-600">{t("Casi nunca hacen falta: la aplicación aprende sola cómo es el albarán de cada proveedor.")}</p>
          <Group>
            <Row title={t("Cómo se lee cada proveedor")} subtitle={t("Columnas e IVA de sus albaranes")} to="/proveedores" />
            <Row title={t("Formatos compartidos")} subtitle={t("Lo aprendido, para todas las tiendas")} to="/admin?ver=formatos" />
            <Row title={t("Productos de la tienda")} subtitle={t("Importar a mano desde Bohao")} to="/productos" />
          </Group>
        </MoreOptions>
      )}
    </div>
  );
}

function BulkUpload() {
  const [items, setItems] = useState<BulkItem[]>([]);
  const [reading, setReading] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [message, setMessage] = useState("");
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // «Elegir carpeta»: atributo no estándar que React no conoce
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  async function addFiles(list: FileList | null) {
    const files = [...(list ?? [])].filter((f) => isSpreadsheetName(f.name));
    if (!files.length) return;
    setMessage("");
    setReading((n) => n + files.length);
    const { readSheets } = await import("../lib/excel");
    for (const f of files) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let item: BulkItem;
      try {
        item = await prepareBulkItem(id, f.webkitRelativePath || f.name, readSheets(await f.arrayBuffer()));
      } catch (e) {
        item = { id, fileName: f.name, name: f.name, status: "error", error: e instanceof Error ? e.message : String(e) };
      }
      setItems((prev) => [...prev, item]);
      setReading((n) => n - 1);
    }
  }

  const update = (id: string, patch: Partial<BulkItem>) => setItems((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const ready = items.filter(canPublish);

  async function publishAll() {
    if (!(await ask({ text: t("¿Publicar estos formatos para todas las tiendas?"), detail: t("Mandarán sobre lo que hayan aprendido ellas."), yes: t("Sí, publicar") }))) return;
    setPublishing(true);
    setMessage("");
    let ok = 0;
    const errors: string[] = [];
    for (const item of ready) {
      try {
        await publishVerified({ supplierName: item.name, fingerprint: fingerprintOf(item) }, item.mapping!);
        update(item.id, { status: "publicado" });
        ok++;
      } catch (e) {
        console.error(e);
        errors.push(`${item.fileName}: ${t("No se ha podido guardar. Inténtalo de nuevo.")}`);
      }
    }
    setPublishing(false);
    setMessage(`${ok} ${t("formatos publicados como verificados.")}${errors.length ? `\n${errors.join("\n")}` : ""}`);
    window.dispatchEvent(new Event("catalogo-cambiado"));
  }

  const current = items.find((x) => x.id === editing);
  if (current?.read && current.mapping) {
    const read = current.read;
    return (
      <ColumnMapper
        sheets={read.sheets}
        fileName={current.fileName}
        initial={current.mapping}
        auto={read.auto}
        source="auto"
        absurd={0}
        meta={{ ...read.meta, supplier: current.name }}
        footerTotals={read.footerTotals}
        saving={false}
        actionLabel={t("Guardar formato")}
        onCancel={() => setEditing(null)}
        onImport={(mapping, _lines, meta) => {
          const status = scoreItem(read, mapping);
          // Si el admin lo ha mirado y lo da por bueno, vale aunque no cuadre con el total
          update(current.id, { mapping, name: meta.supplier || current.name, status: status === "revisar" ? "revisado" : status });
          setEditing(null);
        }}
      />
    );
  }

  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="shield" className="text-[var(--brand)]" /> {t("Enseñar formatos nuevos")}
      </h2>
      <p className="text-sm text-slate-600">
        {t("Elige una carpeta (o varios archivos) con un Excel de ejemplo de cada proveedor. Se publican como «verificados»: mandan sobre lo que voten las tiendas. Solo se envía el formato (columnas e IVA), nunca precios ni artículos.")}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="btn-secondary cursor-pointer">
          <Icon name="upload" /> {t("Elegir carpeta")}
          <input ref={folderInput} type="file" multiple className="hidden" onChange={(e) => void addFiles(e.target.files).then(() => (e.target.value = ""))} />
        </label>
        <label className="btn-secondary cursor-pointer">
          <Icon name="file" /> {t("Elegir archivos")}
          <input type="file" multiple accept=".xlsx,.xls,.xlsm,.ods,.csv" className="hidden" onChange={(e) => void addFiles(e.target.files).then(() => (e.target.value = ""))} />
        </label>
      </div>
      {reading > 0 && (
        <p className="text-sm text-slate-600">
          {t("Leyendo")} {reading}…
        </p>
      )}

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className="space-y-2 rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-sm text-slate-600">{item.fileName}</span>
                <span className={`chip shrink-0 ${STATUS[item.status].cls}`}>{t(STATUS[item.status].text)}</span>
              </div>
              <input
                className="input"
                aria-label={t("Nombre del proveedor")}
                placeholder={t("Nombre del proveedor")}
                value={item.name}
                disabled={item.status === "publicado"}
                onChange={(e) => update(item.id, { name: e.target.value })}
              />
              {item.mapping && <p className="text-sm text-slate-600">{columnsSummary(item.mapping.columns as Record<string, number | undefined>)}</p>}
              {item.error && <p className="text-sm text-red-700">{t(item.error)}</p>}
              <div className="flex gap-3 text-sm font-semibold">
                {item.read && item.status !== "publicado" && (
                  <button type="button" className="min-h-12 px-2 text-[var(--brand)]" onClick={() => setEditing(item.id)}>
                    <Icon name="edit" className="mr-1 inline h-4 w-4" />
                    {t("Revisar columnas")}
                  </button>
                )}
                {item.status !== "publicado" && (
                  <button type="button" className="min-h-12 px-2 text-slate-600" onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}>
                    {t("Quitar")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {message && <p className="whitespace-pre-line text-sm font-semibold text-slate-700">{message}</p>}
      {items.length > 0 && (
        <button type="button" className="btn-primary w-full py-4 text-lg" disabled={!ready.length || publishing} onClick={() => void publishAll()}>
          <Icon name="check" /> {t("Publicar")} {ready.length} {t("como verificados")}
        </button>
      )}
    </section>
  );
}

function FormatList() {
  const [formats, setFormats] = useState<AdminFormat[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");

  async function load() {
    try {
      setFormats(await listAllFormats());
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }
  useEffect(() => {
    void load();
    const again = () => void load();
    window.addEventListener("catalogo-cambiado", again);
    return () => window.removeEventListener("catalogo-cambiado", again);
  }, []);

  async function toggle(f: AdminFormat) {
    if (!f.retired && !(await ask({ text: t("¿Retirar este formato?"), detail: t("Dejará de usarse en todas las tiendas. Se puede volver a poner."), yes: t("Sí, retirar"), danger: true }))) return;
    try {
      await retireFormat(f.id, !f.retired);
      await load();
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  const q = filter.trim().toLowerCase();
  const shown = (formats ?? []).filter((f) => !q || f.name.toLowerCase().includes(q));

  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="globe" className="text-sky-600" /> {t("Formatos guardados")}
      </h2>
      <p className="text-sm text-slate-600">{t("Los retirados ya no se usan en ninguna tienda. Se pueden volver a poner.")}</p>
      <input className="input" placeholder={t("Buscar proveedor")} value={filter} onChange={(e) => setFilter(e.target.value)} />
      {error && <p className="text-sm font-semibold text-red-700">{t(error)}</p>}
      {formats === null ? (
        <p className="text-slate-600">…</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-slate-600">{t("Todavía no hay formatos.")}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {shown.map((f) => (
            <li key={f.id} className={`flex items-center gap-3 py-2 ${f.retired ? "opacity-50" : ""}`}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-semibold">
                  <span className="truncate">{f.name || t("Sin nombre")}</span>
                  {f.verified && <Icon name="shield" className="h-4 w-4 shrink-0 text-emerald-600" aria-label={t("Verificado")} />}
                </span>
                <span className="block text-sm text-slate-600">
                  {f.kind === "doc" ? t("PDF / foto") : columnsSummary(f.mapping.columns as Record<string, number | undefined>)} · ✓ {f.confirmations} · ✗ {f.rejections}
                </span>
              </span>
              <button type="button" className="min-h-12 shrink-0 px-2 text-base font-semibold text-[var(--brand)]" onClick={() => void toggle(f)}>
                {f.retired ? t("Volver a poner") : t("Retirar")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
