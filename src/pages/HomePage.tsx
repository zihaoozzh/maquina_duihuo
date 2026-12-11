import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db, getMeta } from "../lib/db";
import { t } from "../lib/i18n";
import { useCloud } from "../lib/cloud";

export default function HomePage() {
  const { session } = useCloud();
  const docCount = useLiveQuery(() => db.docs.count(), []);
  const catalog = useLiveQuery(() => getMeta<{ count: number; importedAt: number }>("catalog"), []);
  return (
    <div className="space-y-4">
      <Link to="/escanear" className="btn-primary w-full py-7 text-2xl">
        {t("Escanear producto")}
      </Link>
      <Link to="/subir" className="btn-secondary w-full py-6 text-xl">
        {t("Subir albarán")}
      </Link>
      <div className="grid grid-cols-2 gap-3">
        <Link to="/albaranes" className="card block">
          <div className="text-base font-semibold text-slate-500">{t("Albaranes")}</div>
          <div className="text-4xl font-bold">{docCount ?? "…"}</div>
        </Link>
        <Link to="/productos" className="card block">
          <div className="text-base font-semibold text-slate-500">{t("Productos de la caja")}</div>
          <div className="text-4xl font-bold">{catalog?.count ?? 0}</div>
          <div className="text-sm text-slate-500">{catalog ? new Date(catalog.importedAt).toLocaleDateString() : t("Importar Excel de Bohao")}</div>
        </Link>
      </div>
      <Link to="/ajustes" className="block text-center text-sm text-slate-500 underline">
        {session ? `✓ ${t("Conectado a la base de datos compartida")}` : t("Los datos se guardan solo en este móvil. Conectar la base de datos compartida →")}
      </Link>
    </div>
  );
}
