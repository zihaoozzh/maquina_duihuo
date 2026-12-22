import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { t } from "../lib/i18n";
import { useDocProgress } from "../lib/progress";
import { useSyncState } from "../lib/sync";
import PageTitle from "../components/PageTitle";
import Row, { Group } from "../components/Row";
import { useCheaperCount } from "../components/Cheaper";

export default function HomePage() {
  const docs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
  const sync = useSyncState();
  const cheaper = useCheaperCount();
  // Albaranes sin terminar de comprobar (los más nuevos primero)
  const pending = (docs ?? []).filter((d) => {
    const p = progress?.get(d.id);
    return !p || p.total === 0 || p.done < p.total;
  });
  const shown = pending.slice(0, 4);
  return (
    <div className="space-y-5">
      <PageTitle>{t("Inicio")}</PageTitle>
      {sync.status === "error" && (
        <Link to="/ajustes" className="card block bg-amber-50 text-base font-semibold text-amber-900 ring-amber-200">
          {t("No se han podido guardar tus datos en la nube. Toca aquí para ver qué pasa.")}
        </Link>
      )}
      <Link to="/subir" className="btn-primary min-h-[60px] w-full">
        {t("Ha llegado mercancía")}
      </Link>

      <div className="space-y-2">
        <h2 className="px-1 text-[15px] font-semibold text-slate-600">{t("Por comprobar")}</h2>
        {shown.length === 0 ? (
          <p className="px-1 text-base text-slate-600">{t("No hay albaranes por comprobar")}</p>
        ) : (
          <Group>
            {shown.map((d) => {
              const p = progress?.get(d.id);
              const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
              return (
                <Link key={d.id} to={`/albaranes/${d.id}?comprobar=1`} className="block space-y-2 px-4 py-3 active:bg-slate-50">
                  <span className="flex items-center justify-between gap-3">
                    <span className="min-w-0 flex-1 truncate text-lg font-semibold text-slate-900">{d.supplier || d.fileName}</span>
                    <span className="shrink-0 text-base font-bold text-blue-700">{p ? `${p.done}/${p.total}` : `0/${d.lineCount}`}</span>
                  </span>
                  <span className="block h-2 overflow-hidden rounded-full bg-slate-200">
                    <span className="block h-full rounded-full bg-blue-700" style={{ width: `${pct}%` }} />
                  </span>
                </Link>
              );
            })}
            {pending.length > shown.length && <Row title={t("Ver todos")} to="/albaranes" />}
          </Group>
        )}
      </div>

      <Group>
        <Row icon="scan" title={t("Escanear producto")} to="/escanear" />
        {/* Solo aparece cuando hay productos con precio en dos o más proveedores */}
        {cheaper > 0 && <Row icon="store" title={t("Dónde es más barato")} subtitle={t("Mismo producto, otro proveedor")} value={cheaper} to="/mas-barato" />}
      </Group>
    </div>
  );
}
