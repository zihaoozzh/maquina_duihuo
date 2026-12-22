import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, notifyLocalChange, touched, type DeliveryDoc, type DocLine } from "../lib/db";
import { bestBohaoSupplier, enqueueSupplierChange, latestJob, loadBohaoSuppliers, type BohaoJob, type BohaoSupplier } from "../lib/bohao";
import { reintentarEnvio } from "../lib/bohaoAuto";
import { esAlbaranNuevo } from "../lib/bohaoAlta";
import { createSupplier, listSuppliers, setBohaoLink } from "../lib/suppliers";
import { supplierKey } from "../lib/excelMapping";
import { useCloud } from "../lib/cloud";
import { t } from "../lib/i18n";

/**
 * Envío automático a Bohao. En la pantalla del albarán solo sale una línea con cómo va; pide algo únicamente si
 * no se sabe qué proveedor es en la caja o si ha fallado. `full`: para «Más opciones», con el proveedor siempre a la vista.
 */
export default function BohaoEstado({ doc, lines, full }: { doc: DeliveryDoc; lines: DocLine[]; full?: boolean }) {
  const { session } = useCloud();
  const [job, setJob] = useState<BohaoJob | null>(null);
  const [list, setList] = useState<BohaoSupplier[]>([]);
  const [busy, setBusy] = useState(false);
  const mine = useLiveQuery(listSuppliers, []);

  useEffect(() => {
    if (!session) return;
    let stop = false;
    const load = () => latestJob(doc.id).then((j) => !stop && setJob(j)).catch(() => {});
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), 8000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [doc.id, session]);
  useEffect(() => {
    void loadBohaoSuppliers().then(setList).catch(() => {});
  }, []);

  if (!session || list.length === 0 || mine === undefined) return null;

  const link = mine.find((s) => supplierKey(s.name) === supplierKey(doc.supplier))?.bohaoId ?? null;
  const current = doc.bohaoId ?? link ?? bestBohaoSupplier(doc.supplier, list)?.id ?? null;
  const hecho = job?.status === "hecho";
  const error = job?.status === "error";

  async function elegir(id: number) {
    setBusy(true);
    try {
      const p = list.find((x) => x.id === id);
      await db.docs.update(doc.id, { bohaoId: id, ...touched() });
      notifyLocalChange();
      if (p && supplierKey(doc.supplier)) {
        let s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
        if (!s) {
          await createSupplier(doc.supplier);
          s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
        }
        if (s) await setBohaoLink(s, { id: p.id, name: p.name || p.nameCn });
      }
      if (hecho) await enqueueSupplierChange(doc.id, id); // ya estaba escrito en Bohao: se corrige allí
      else await reintentarEnvio({ ...doc, bohaoId: id }, lines, id);
      setJob(await latestJob(doc.id));
    } catch (e) {
      console.error(e);
    } finally {
      setBusy(false);
    }
  }

  const listo = esAlbaranNuevo(doc) && lines.length > 0 && lines.every((l) => l.checkedAt);
  const ask = full || current == null || error;
  if (!ask && !job && !listo) return null;
  return (
    <div className={`space-y-2 rounded-2xl p-4 text-base ${error ? "bg-red-50 text-red-800" : current == null ? "bg-amber-50 text-amber-900" : hecho ? "bg-emerald-50 text-emerald-900" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}>
      {error && (
        <div className="font-semibold">
          {t("No se pudo actualizar Bohao")}
          {(job?.result?.error || job?.result?.text) && <span className="block font-normal">{job.result.error || job.result.text}</span>}
        </div>
      )}
      {ask && (
        <label className="block">
          <span className="font-semibold">{current == null ? t("¿Qué proveedor es en Bohao?") : t("Proveedor en Bohao")}</span>
          <select className="input mt-1 text-slate-900" disabled={busy} value={current ?? ""} onChange={(e) => e.target.value && void elegir(Number(e.target.value))}>
            <option value="">{t("Elige el proveedor de Bohao")}</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>{p.id} · {p.name || p.nameCn}</option>
            ))}
          </select>
        </label>
      )}
      {!error && (job || listo) && <div className="font-semibold">{hecho ? `✓ ${t("Actualizado en Bohao")}` : t("Actualizando Bohao…")}</div>}
      {error && current != null && (
        <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => { setBusy(true); void reintentarEnvio(doc, lines).finally(() => setBusy(false)); }}>
          {t("Reintentar")}
        </button>
      )}
    </div>
  );
}
