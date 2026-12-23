/**
 * Elegir el proveedor de un albarán en UNA sola lista: los de la tienda y los de Bohao juntos, con buscador.
 * Al tocar uno de Bohao se añade a «Mis proveedores» ya enlazado, así no hay que elegir proveedor dos veces.
 */
import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { loadBohaoSuppliers, type BohaoSupplier } from "../lib/bohao";
import { supplierKey } from "../lib/excelMapping";
import { normalizeText } from "../lib/parse";
import { createSupplier, listSuppliers, setBohaoLink } from "../lib/suppliers";
import { t } from "../lib/i18n";
import { useBackToClose } from "../lib/backToClose";
import Icon from "./Icon";

interface Props {
  onPick: (name: string) => void;
  onClose: () => void;
  /** Solo los de Bohao: para decir a cuál corresponde un proveedor ya puesto */
  onlyBohao?: (p: BohaoSupplier) => void;
}

export default function SupplierPicker({ onPick, onClose, onlyBohao }: Props) {
  useBackToClose(onClose);
  const mine = useLiveQuery(listSuppliers, []);
  const [bohao, setBohao] = useState<BohaoSupplier[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    void loadBohaoSuppliers().then(setBohao).catch(() => {});
  }, []);

  // Primero los de la tienda (los últimos usados arriba) y después los de Bohao que aún no están
  const options = useMemo(() => {
    if (onlyBohao) return bohao.filter((p) => p.name || p.nameCn).map((p) => ({ key: `b${p.id}`, name: p.name || p.nameCn, bohao: p as BohaoSupplier | undefined }));
    const own = (mine ?? []).filter((s) => s.name).map((s) => ({ key: s.id, name: s.name, bohao: undefined as BohaoSupplier | undefined }));
    const keys = new Set(own.map((o) => supplierKey(o.name)));
    const linked = new Set((mine ?? []).map((s) => s.bohaoId));
    const rest = bohao
      .filter((p) => (p.name || p.nameCn) && !linked.has(p.id) && !keys.has(supplierKey(p.name || p.nameCn)))
      .map((p) => ({ key: `b${p.id}`, name: p.name || p.nameCn, bohao: p }));
    return [...own, ...rest];
  }, [mine, bohao, onlyBohao]);
  const n = normalizeText(q);
  const shown = options.filter((o) => !n || normalizeText(o.name).includes(n) || (o.bohao && normalizeText(o.bohao.nameCn).includes(n)));
  const isNew = !onlyBohao && q.trim().length > 1 && !options.some((o) => supplierKey(o.name) === supplierKey(q));

  async function pick(name: string, p?: BohaoSupplier) {
    setError("");
    try {
      const find = async () => (await listSuppliers()).find((s) => supplierKey(s.name) === supplierKey(name));
      if (!(await find())) await createSupplier(name);
      const s = p && (await find());
      if (p && s) await setBohaoLink(s, { id: p.id, name });
      onPick(name.trim());
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={t("Elegir proveedor")} className="fixed inset-0 z-40 !m-0 flex flex-col bg-[var(--bg)]">
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-slate-200 bg-white px-4 pt-[env(safe-area-inset-top)]">
        <h2 className="py-3 text-xl font-bold text-slate-900">{onlyBohao ? t("¿Cuál es en Bohao?") : t("Elegir proveedor")}</h2>
        <button type="button" className="min-h-12 px-2 text-lg font-semibold text-blue-700" onClick={onClose}>
          {t("Cerrar")}
        </button>
      </div>
      <div className="mx-auto w-full max-w-3xl space-y-3 overflow-y-auto p-4 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <input className="input" placeholder={onlyBohao ? t("Buscar proveedor") : t("Buscar o escribir un nombre")} aria-label={t("Buscar proveedor")} value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <p role="alert" className="card bg-red-50 font-semibold text-red-700">{error}</p>}
        {isNew && (
          <button type="button" className="btn-secondary w-full" onClick={() => void pick(q)}>
            <Icon name="plus" /> {t("Añadir proveedor")}: {q.trim()}
          </button>
        )}
        {shown.length > 0 && (
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {shown.map((o) => (
              <li key={o.key}>
                <button type="button" className="flex min-h-14 w-full items-center px-4 py-3 text-left text-lg font-semibold text-slate-900 active:bg-slate-50" onClick={() => (onlyBohao && o.bohao ? onlyBohao(o.bohao) : void pick(o.name, o.bohao))}>
                  {o.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {options.length === 0 && !isNew && <p className="px-1 text-base text-slate-600">{t("Todavía no hay proveedores: escribe el nombre arriba.")}</p>}
      </div>
    </div>
  );
}
