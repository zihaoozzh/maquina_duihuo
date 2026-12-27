/**
 * Proveedores: lo que la tienda tiene guardado de cada proveedor. Con esto, un albarán de un
 * proveedor conocido se importa bien a la primera y sin IA, en todos los móviles de la tienda.
 */
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { createSupplier, listSuppliers } from "../lib/suppliers";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";

export default function SuppliersPage() {
  const suppliers = useLiveQuery(listSuppliers, []);
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function add() {
    setError("");
    try {
      const id = await createSupplier(name);
      navigate(`/proveedores/${encodeURIComponent(id)}`);
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : String(e));
    }
  }

  return (
    <div className="space-y-4">
      <p className="px-1 text-sm text-slate-600">
        {t("Aquí está lo que la app recuerda de cada proveedor. Al importar un albarán suyo, sale bien a la primera y sin IA, en todos los móviles.")}
      </p>
      <p className="flex items-start gap-2 px-1 text-xs text-slate-600">
        <Icon name="globe" className="mt-0.5 h-4 w-4" />
        {t("Si otra tienda ya usa un proveedor, su formato llega solo (columnas e IVA, nunca precios). Lo que cambies aquí solo cambia en tu tienda.")}
      </p>

      {adding ? (
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="label" htmlFor="nuevo-proveedor">
            {t("Nombre del proveedor")}
          </label>
          <input id="nuevo-proveedor" className="input py-3 text-lg" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          {error && <p className="text-sm font-semibold text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary flex-1" onClick={() => setAdding(false)}>
              {t("Cancelar")}
            </button>
            <button type="submit" className="btn-primary flex-[2]" disabled={!name.trim()}>
              <Icon name="check" /> {t("Crear")}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn-secondary w-full py-4 text-lg" onClick={() => setAdding(true)}>
          <Icon name="plus" /> {t("Añadir proveedor")}
        </button>
      )}

      {suppliers === undefined ? (
        <div className="card text-slate-600">…</div>
      ) : suppliers.length === 0 ? (
        <div className="card space-y-2 text-center text-slate-600">
          <Icon name="truck" className="mx-auto h-10 w-10 text-slate-300" />
          <p className="font-semibold">{t("Todavía no hay proveedores guardados.")}</p>
          <p className="text-sm">{t("Se guardan solos al importar su primer albarán.")}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {suppliers.map((s) => (
            <li key={s.id}>
              <Link to={`/proveedores/${encodeURIComponent(s.id)}`} className="card flex items-center gap-3 transition active:scale-[0.99]">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-blue-50 text-[var(--brand)]">
                  <Icon name="truck" className="h-6 w-6" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-bold">{s.name || t("Sin nombre")}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-sm text-slate-600">
                    {s.excel && <span className="chip bg-emerald-50 text-emerald-800">Excel</span>}
                    {s.doc && <span className="chip bg-violet-50 text-violet-800">{t("PDF / foto")}</span>}
                    <span>
                      {s.docCount} {s.docCount === 1 ? t("albarán") : t("albaranes")}
                    </span>
                    <span>· {new Date(s.updatedAt).toLocaleDateString()}</span>
                  </span>
                </span>
                <Icon name="chevron" className="text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
