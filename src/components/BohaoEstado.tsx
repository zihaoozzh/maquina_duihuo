import { useEffect, useState } from "react";
import { type DeliveryDoc, type DocLine } from "../lib/db";
import { latestJob, loadBohaoSuppliers, type BohaoJob, type BohaoSupplier } from "../lib/bohao";
import { reintentarEnvio } from "../lib/bohaoAuto";
import { esAlbaranNuevo } from "../lib/bohaoAlta";
import { createSupplier, listSuppliers, setBohaoLink } from "../lib/suppliers";
import { supplierKey } from "../lib/excelMapping";
import { useCloud } from "../lib/cloud";
import { t } from "../lib/i18n";

/** Una línea con el estado del envío a Bohao. Todo es automático; solo pide ayuda si hay un problema. */
export default function BohaoEstado({ doc, lines }: { doc: DeliveryDoc; lines: DocLine[] }) {
  const { session } = useCloud();
  const [job, setJob] = useState<BohaoJob | null>(null);
  const [list, setList] = useState<BohaoSupplier[]>([]);
  const [busy, setBusy] = useState(false);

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

  if (!session) return null;
  if (!job) {
    const listo = esAlbaranNuevo(doc) && lines.length > 0 && lines.every((l) => l.checkedAt);
    return listo ? <div className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">{t("Actualizando Bohao…")}</div> : null;
  }
  const hecho = job.status === "hecho";
  const error = job.status === "error";
  const sinProveedor = error && job.options.supplier_id == null;

  async function elegir(id: number) {
    setBusy(true);
    try {
      const p = list.find((x) => x.id === id);
      if (p && supplierKey(doc.supplier)) {
        let s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
        if (!s) {
          await createSupplier(doc.supplier);
          s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
        }
        if (s) await setBohaoLink(s, { id: p.id, name: p.name || p.nameCn });
      }
      await reintentarEnvio(doc, lines, id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`rounded-2xl p-3 text-sm ${error ? "bg-red-50 text-red-700" : hecho ? "bg-green-50 text-green-800" : "bg-slate-50 text-slate-600"}`}>
      <div className="font-semibold">
        {hecho ? `✓ ${t("Actualizado en Bohao")}` : error ? `⚠ ${t("No se pudo actualizar Bohao")}` : t("Actualizando Bohao…")}
      </div>
      {error && (job.result?.error || job.result?.text) && <div className="mt-1">{job.result.error || job.result.text}</div>}
      {sinProveedor && list.length > 0 && (
        <select className="input mt-2" disabled={busy} defaultValue="" onChange={(e) => e.target.value && void elegir(Number(e.target.value))}>
          <option value="">{t("Elige el proveedor de Bohao")}</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>{p.id} · {p.name || p.nameCn}</option>
          ))}
        </select>
      )}
      {error && !sinProveedor && (
        <button type="button" className="btn-secondary mt-2" disabled={busy} onClick={() => { setBusy(true); void reintentarEnvio(doc, lines).finally(() => setBusy(false)); }}>
          {t("Reintentar")}
        </button>
      )}
    </div>
  );
}
