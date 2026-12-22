/**
 * «Mis proveedores»: la lista sencilla de nombres de proveedor de la tienda, para que coincidan con
 * los que tiene en Bohao. Solo nombres: las columnas, el IVA y las plantillas están en administración.
 */
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { forgetSupplier, listSuppliers, setBohaoLink, updateSupplier, type Supplier } from "../lib/suppliers";
import { loadBohaoSuppliers, type BohaoSupplier } from "../lib/bohao";
import { supplierKey } from "../lib/excelMapping";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import SupplierPicker from "../components/SupplierPicker";
import { ask } from "../components/ConfirmDialog";
import { normalizeText } from "../lib/parse";
import PageTitle from "../components/PageTitle";

export default function MySuppliersPage() {
  const suppliers = useLiveQuery(listSuppliers, []);
  const [q, setQ] = useState("");
  const [picking, setPicking] = useState(false);
  const [linking, setLinking] = useState<Supplier | null>(null);
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const shown = (suppliers ?? []).filter((s) => s.id === editing?.id || normalizeText(s.name).includes(normalizeText(q)));
  const [error, setError] = useState("");
  const [bohao, setBohao] = useState<BohaoSupplier[]>([]);
  useEffect(() => {
    void loadBohaoSuppliers().then(setBohao).catch(() => {});
  }, []);

  const exists = (n: string, exceptId?: string) => (suppliers ?? []).some((s) => s.id !== exceptId && supplierKey(s.name) === supplierKey(n));

  async function rename(s: Supplier, value: string) {
    setError("");
    if (exists(value, s.id)) return setError(t("Ese proveedor ya está en la lista."));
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
    const detail = [s.name, s.docCount > 0 && t("Sus albaranes no se borran: se quedan como están.")].filter(Boolean).join("\n");
    if (!(await ask({ text: t("¿Quitar este proveedor de la lista?"), detail, yes: t("Sí, quitar"), danger: true }))) return;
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
      <p className="px-1 text-base text-slate-600">{t("Toca un proveedor para cambiarlo.")}</p>
      {error && <p className="card bg-red-50 text-base font-semibold text-red-700 ring-red-200">{error}</p>}

      {linking && (
        <SupplierPicker
          onClose={() => setLinking(null)}
          onPick={() => setLinking(null)}
          onlyBohao={(p) => {
            void setBohaoLink(linking, { id: p.id, name: p.name || p.nameCn });
            setLinking(null);
          }}
        />
      )}
      {picking && <SupplierPicker onClose={() => setPicking(false)} onPick={() => setPicking(false)} />}
      <button type="button" className="btn-primary w-full" onClick={() => setPicking(true)}>
        {t("Añadir proveedor")}
      </button>

      {(suppliers?.length ?? 0) > 8 && <input className="input" placeholder={t("Buscar proveedor")} aria-label={t("Buscar proveedor")} value={q} onChange={(e) => setQ(e.target.value)} />}
      {suppliers === undefined ? (
        <div className="card text-slate-600">…</div>
      ) : suppliers.length === 0 ? (
        <p className="card text-center text-base text-slate-600">{t("Todavía no hay proveedores. Pulsa «Añadir proveedor».")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {shown.map((s) => (
            <li key={s.id}>
              {editing?.id === s.id ? (
                <form
                  className="space-y-3 bg-blue-50/50 p-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (editing.value.trim() === s.name) setEditing(null);
                    else void rename(s, editing.value);
                  }}
                >
                  <label className="block">
                    <span className="label">{t("Nombre del proveedor")}</span>
                    <input className="input" value={editing.value} onChange={(e) => setEditing({ id: s.id, value: e.target.value })} />
                  </label>
                  {bohao.length > 0 && (
                    <button type="button" className="input flex items-center justify-between gap-2 text-left" onClick={() => setLinking(s)}>
                      <span className="min-w-0">
                        <span className="block text-base text-slate-600">{t("Proveedor en Bohao")}</span>
                        <span className="block font-semibold">{s.bohaoId == null ? t("Falta elegirlo") : bohao.find((x) => x.id === s.bohaoId)?.name || s.bohaoName || `nº ${s.bohaoId}`}</span>
                      </span>
                      <span className="shrink-0 text-base font-semibold text-blue-700">{s.bohaoId == null ? t("Elegir") : t("Cambiar")}</span>
                    </button>
                  )}
                  <button type="submit" className="btn-primary w-full" disabled={!editing.value.trim()}>
                    {t("Guardar")}
                  </button>
                  <div className="flex gap-2">
                    <button type="button" className="btn-secondary flex-1" onClick={() => setEditing(null)}>
                      {t("Cancelar")}
                    </button>
                    <button type="button" className="btn-danger flex-1" onClick={() => void remove(s)}>
                      {t("Quitar")}
                    </button>
                  </div>
                </form>
              ) : (
                <button type="button" className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50" onClick={() => setEditing({ id: s.id, value: s.name })}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-bold text-slate-900">{s.name || t("Sin nombre")}</span>
                    {bohao.length > 0 && s.bohaoId == null && <span className="block text-base font-semibold text-amber-800">{t("Falta enlazarlo con Bohao")}</span>}
                  </span>
                  <Icon name="chevron" className="h-5 w-5 text-slate-600" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
