import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db, getMeta } from "../lib/db";
import { listSuppliers } from "../lib/suppliers";
import { t } from "../lib/i18n";
import { useCloud } from "../lib/cloud";
import { useSyncState } from "../lib/sync";
import { formatEur } from "../lib/num";
import Icon from "../components/Icon";

export default function HomePage() {
  const { session } = useCloud();
  const docCount = useLiveQuery(() => db.docs.count(), []);
  const recent = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().limit(3).toArray(), []);
  const catalog = useLiveQuery(() => getMeta<{ count: number; importedAt: number }>("catalog"), []);
  const suppliers = useLiveQuery(listSuppliers, []);
  const sync = useSyncState();
  // Cambios hechos en este móvil que todavía no están en la base de datos compartida
  const pending = useLiveQuery(
    async () => (await db.docs.where("dirty").equals(1).count()) + (await db.lines.where("dirty").equals(1).count()) + (await db.tombstones.count()),
    [],
  );

  return (
    <div className="space-y-5">
      {session && (pending ?? 0) > 0 && (
        <Link to="/ajustes" className="card flex items-center gap-3 bg-amber-50 text-sm text-amber-900 ring-amber-200">
          <Icon name="cloud" className="h-5 w-5 text-amber-600" />
          <span className="flex-1">
            {t("Cambios sin subir")}: <b>{pending}</b>
            {sync.status === "error" && ` · ${t(sync.error)}`}
            {sync.lastSync && ` · ${t("Última sincronización")}: ${new Date(sync.lastSync).toLocaleTimeString()}`}
          </span>
          <Icon name="chevron" className="h-4 w-4 text-amber-500" />
        </Link>
      )}

      <div className="grid gap-3">
        <Link to="/escanear" className="btn-primary min-h-24 justify-start gap-4 rounded-2xl px-5 text-left">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-white/15">
            <Icon name="scan" className="h-7 w-7" />
          </span>
          <span>
            <span className="block text-xl">{t("Escanear producto")}</span>
            <span className="block text-sm font-medium text-white/75">{t("Precio, stock y albaranes de un producto")}</span>
          </span>
        </Link>
        <Link to="/subir" className="btn-secondary min-h-20 justify-start gap-4 rounded-2xl px-5 text-left">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-[var(--brand)]">
            <Icon name="upload" className="h-6 w-6" />
          </span>
          <span>
            <span className="block text-lg">{t("Subir albarán")}</span>
            <span className="block text-sm font-medium text-slate-500">{t("PDF, Excel o foto del albarán o factura")}</span>
          </span>
        </Link>
        <Link to="/fotos" className="btn-secondary min-h-20 justify-start gap-4 rounded-2xl px-5 text-left">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-violet-50 text-violet-700">
            <Icon name="camera" className="h-6 w-6" />
          </span>
          <span>
            <span className="block text-lg">{t("Foto de albarán")}</span>
            <span className="block text-sm font-medium text-slate-500">{t("Albarán en papel: la IA lee las líneas")}</span>
          </span>
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Link to="/albaranes" className="card block transition active:scale-[0.98]">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <Icon name="file" className="h-4 w-4" /> {t("Albaranes")}
          </div>
          <div className="mt-1 text-3xl font-bold tracking-tight">{docCount ?? "…"}</div>
        </Link>
        <Link to="/productos" className="card block transition active:scale-[0.98]">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <Icon name="box" className="h-4 w-4" /> <span className="truncate">{t("Productos de la caja")}</span>
          </div>
          <div className="mt-1 text-3xl font-bold tracking-tight">{catalog?.count ?? 0}</div>
          <div className="truncate text-xs text-slate-400">
            {catalog ? new Date(catalog.importedAt).toLocaleDateString() : t("Importar Excel de Bohao")}
          </div>
        </Link>
        <Link to="/proveedores" className="card col-span-2 flex items-center gap-3 transition active:scale-[0.98]">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-[var(--brand)]">
            <Icon name="truck" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">{t("Proveedores")}</span>
            <span className="block truncate text-sm text-slate-500">{t("Lo que la app recuerda de cada uno")}</span>
          </span>
          <span className="text-2xl font-bold">{suppliers?.length ?? "…"}</span>
        </Link>
      </div>

      {recent && recent.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">{t("Últimos albaranes")}</h2>
          <ul className="card divide-y divide-slate-100 p-0">
            {recent.map((d) => (
              <li key={d.id}>
                <Link to={`/albaranes/${d.id}`} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{d.supplier || d.fileName}</span>
                    <span className="block text-xs text-slate-500">
                      {[d.number, d.date].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="text-sm font-semibold">{formatEur(d.total)}</span>
                  <Icon name="chevron" className="h-4 w-4 text-slate-300" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Link to="/ajustes" className="flex items-center justify-center gap-2 text-xs text-slate-500">
        <Icon name="cloud" className={`h-4 w-4 ${session ? "text-emerald-500" : "text-slate-400"}`} />
        {session ? t("Conectado a la base de datos compartida") : t("Los datos se guardan solo en este móvil. Conectar la base de datos compartida →")}
      </Link>
    </div>
  );
}
