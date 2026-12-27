/**
 * «Mis proveedores»: la lista sencilla de nombres de proveedor de la tienda, para que coincidan con
 * los que tiene en Bohao. Solo nombres: las columnas, el IVA y las plantillas están en administración.
 */
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { createSupplier, forgetSupplier, importBohaoSuppliers, listSuppliers, setBohaoLink, updateSupplier, type Supplier } from "../lib/suppliers";
import { loadBohaoSuppliers, suggestBohaoSuppliers, type BohaoSupplier } from "../lib/bohao";
import { supplierKey } from "../lib/excelMapping";
import { t } from "../lib/i18n";
import PageTitle from "../components/PageTitle";

export default function MySuppliersPage() {
  const suppliers = useLiveQuery(listSuppliers, []);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [bohao, setBohao] = useState<BohaoSupplier[]>([]);
  useEffect(() => {
    void loadBohaoSuppliers().then(setBohao).catch(() => {});
  }, []);

  const exists = (n: string, exceptId?: string) => (suppliers ?? []).some((s) => s.id !== exceptId && supplierKey(s.name) === supplierKey(n));

  async function add() {
    setError("");
    if (exists(name)) return setError(t("Ese proveedor ya está en la lista."));
    try {
      await createSupplier(name);
      setName("");
      setAdding(false);
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  async function importAll() {
    setError("");
    setNotice("");
    try {
      const r = await importBohaoSuppliers(bohao);
      setNotice(`${t("Listo")}: ${r.created} ${t("proveedores añadidos")}, ${r.linked} ${t("enlazados")}.`);
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  /** Crea un proveedor de la tienda a partir de uno de Bohao (mismo nombre) y los enlaza. */
  async function addFromBohao(id: number) {
    const p = bohao.find((x) => x.id === id);
    const name = (p?.name || p?.nameCn || "").trim();
    if (!p || !name) return;
    setError("");
    try {
      if (!exists(name)) await createSupplier(name);
      const s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(name));
      if (s) await setBohaoLink(s, { id: p.id, name });
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  async function rename(s: Supplier, value: string) {
    setError("");
    if (exists(value, s.id)) return setError(t("Ese proveedor ya está en la lista."));
    if (!window.confirm(`${t("¿Cambiar el nombre de este proveedor?")}\n${s.name} → ${value.trim()}`)) return;
    try {
      await updateSupplier(s, { name: value });
      setEditing(null);
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  async function remove(s: Supplier) {
    setError("");
    const msg = s.docCount > 0
      ? `${t("¿Quitar este proveedor de la lista?")}\n${s.name}\n${t("Sus albaranes no se borran: se quedan como están.")}`
      : `${t("¿Quitar este proveedor de la lista?")}\n${s.name}`;
    if (!window.confirm(msg)) return;
    try {
      await forgetSupplier(s);
      setEditing(null);
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  return (
    <div className="space-y-4">
      <PageTitle>{t("Mis proveedores")}</PageTitle>
      <p className="px-1 text-base text-slate-600">{bohao.length > 0 ? t("Escribe los proveedores con el mismo nombre que tienen en Bohao. Esta lista sale al elegir el proveedor de cada albarán.") : t("Esta lista sale al elegir el proveedor de cada albarán.")}</p>
      {error && <p className="card bg-red-50 text-base font-semibold text-red-700 ring-red-200">{error}</p>}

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
          <div className="flex gap-2">
            <button type="button" className="btn-secondary flex-1" onClick={() => setAdding(false)}>
              {t("Cancelar")}
            </button>
            <button type="submit" className="btn-primary flex-[2]" disabled={!name.trim()}>
              {t("Guardar")}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="btn-primary w-full py-4 text-lg" onClick={() => setAdding(true)}>
          {t("Añadir proveedor")}
        </button>
      )}

      {notice && <p className="card bg-green-50 text-base font-semibold text-green-800">{notice}</p>}
      {bohao.length > 0 && (suppliers ?? []).length < bohao.length && (
        <button type="button" className="btn-primary w-full py-4 text-lg" onClick={() => void importAll()}>
          ⇄ {t("Traer proveedores de Bohao")} ({bohao.length})
        </button>
      )}
      {bohao.length > 0 && (
        <div className="card space-y-1">
          <label className="label" htmlFor="desde-bohao">
            {t("Añadir desde Bohao")}
          </label>
          <select id="desde-bohao" className="input" value="" onChange={(e) => e.target.value && void addFromBohao(Number(e.target.value))}>
            <option value="">{t("Elige un proveedor de Bohao")}</option>
            {bohao
              .filter((p) => !(suppliers ?? []).some((s) => s.bohaoId === p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {(p.name || p.nameCn) + " · nº " + p.id}
                </option>
              ))}
          </select>
        </div>
      )}

      {suppliers === undefined ? (
        <div className="card text-slate-600">…</div>
      ) : suppliers.length === 0 ? (
        <p className="card text-center text-base text-slate-600">{t("Todavía no hay proveedores. Pulsa «Añadir proveedor».")}</p>
      ) : (
        <ul className="space-y-2">
          {suppliers.map((s) => (
            <li key={s.id} className="card space-y-2">
              {editing?.id === s.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename(s, editing.value);
                  }}
                >
                  <input className="input py-3 text-lg" aria-label={t("Nombre del proveedor")} value={editing.value} onChange={(e) => setEditing({ id: s.id, value: e.target.value })} autoFocus />
                  <div className="flex gap-2">
                    <button type="button" className="btn-secondary flex-1" onClick={() => setEditing(null)}>
                      {t("Cancelar")}
                    </button>
                    <button type="submit" className="btn-primary flex-[2]" disabled={!editing.value.trim() || editing.value.trim() === s.name}>
                      {t("Guardar")}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 flex-1 text-lg font-bold">{s.name || t("Sin nombre")}</span>
                  <button type="button" className="btn-secondary shrink-0" onClick={() => setEditing({ id: s.id, value: s.name })}>
                    {t("Cambiar nombre")}
                  </button>
                  <button type="button" className="btn-secondary shrink-0 text-red-700" onClick={() => void remove(s)}>
                    {t("Quitar")}
                  </button>
                </div>
              )}
              {bohao.length > 0 && (
                <div className="space-y-1">
                  <label className="label" htmlFor={`bohao-${s.id}`}>
                    {t("Proveedor en Bohao")}
                  </label>
                  <select
                    id={`bohao-${s.id}`}
                    className="input"
                    value={s.bohaoId ?? ""}
                    onChange={(e) => {
                      const p = bohao.find((x) => String(x.id) === e.target.value);
                      void setBohaoLink(s, p ? { id: p.id, name: p.name || p.nameCn } : null);
                    }}
                  >
                    <option value="">{t("Sin enlazar")}</option>
                    {(s.bohaoId != null && !bohao.some((x) => x.id === s.bohaoId) ? [{ id: s.bohaoId, name: s.bohaoName ?? "", nameCn: "", cif: "" }] : []).concat(bohao).map((p) => (
                      <option key={p.id} value={p.id}>
                        {(p.name || p.nameCn) + " · nº " + p.id}
                      </option>
                    ))}
                  </select>
                  {s.bohaoId == null && suggestBohaoSuppliers(s.name, bohao, 1)[0] && (
                    <button type="button" className="text-sm font-semibold text-sky-700 underline" onClick={() => {
                      const p = suggestBohaoSuppliers(s.name, bohao, 1)[0];
                      void setBohaoLink(s, { id: p.id, name: p.name || p.nameCn });
                    }}>
                      {t("Usar")} {suggestBohaoSuppliers(s.name, bohao, 1)[0].name || suggestBohaoSuppliers(s.name, bohao, 1)[0].nameCn} (nº {suggestBohaoSuppliers(s.name, bohao, 1)[0].id})
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
