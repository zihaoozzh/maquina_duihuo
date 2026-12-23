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

/** Proveedor de Bohao del albarán (se puede cambiar) y una línea con el estado del envío automático. */
export default function BohaoEstado({ doc, lines }: { doc: DeliveryDoc; lines: DocLine[] }) {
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

  if (!session || list.length === 0) return null;

  const link = (mine ?? []).find((s) => supplierKey(s.name) === supplierKey(doc.supplier))?.bohaoId ?? null;
  const current = doc.bohaoId ?? link ?? bestBohaoSupplier(doc.supplier, list)?.id ?? null;
  const hecho = job?.status === "hecho";
  const error = job?.status === "error";

  async function elegir(id: number) {
    // Un albarán antiguo ya comprobado entraría entero, con su stock: que nadie lo haga sin saberlo
    if (!esAlbaranNuevo(doc) && !window.confirm(t("Este albarán es antiguo. Si eliges proveedor, al estar todo comprobado se mete en Bohao y su stock se suma. ¿Seguir?"))) return;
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
  return (
    <div className={`space-y-2 rounded-2xl p-3 text-sm ${error ? "bg-red-50 text-red-700" : hecho ? "bg-green-50 text-green-800" : "bg-slate-50 text-slate-600"}`}>
      <label className="block">
        <span className="font-semibold">{t("Proveedor en Bohao")}</span>
        <select className="input mt-1" disabled={busy} value={current ?? ""} onChange={(e) => e.target.value && void elegir(Number(e.target.value))}>
          <option value="">{t("Elige el proveedor de Bohao")}</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>{p.id} · {p.name || p.nameCn}</option>
          ))}
        </select>
      </label>
      {job ? (
        <div className={error ? "text-lg font-bold" : "font-semibold"}>{hecho ? `✓ ${t("Actualizado en Bohao")}` : error ? `⚠ ${t("No se pudo actualizar Bohao")}` : t("Actualizando Bohao…")}</div>
      ) : listo ? (
        <div className="font-semibold">{t("Actualizando Bohao…")}</div>
      ) : !esAlbaranNuevo(doc) ? (
        <div>{t("Este albarán es anterior al envío automático: a Bohao solo van los productos que confirmes con precio de venta. El stock no se suma.")}</div>
      ) : null}
      {error && (job?.result?.error || job?.result?.text) && <div className="font-semibold">{job.result.error || job.result.text}</div>}
      {error && current != null && (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setBusy(true); void reintentarEnvio(doc, lines).finally(() => setBusy(false)); }}>
          {t("Reintentar")}
        </button>
      )}
    </div>
  );
}
