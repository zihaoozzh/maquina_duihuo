import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, notifyLocalChange, touched, type DeliveryDoc, type DocLine } from "../lib/db";
import { isReturn } from "../lib/returns";
import { bestBohaoSupplier, enqueueSupplierChange, latestJob, loadBohaoSuppliers, type BohaoJob, type BohaoSupplier } from "../lib/bohao";
import { reintentarEnvio } from "../lib/bohaoAuto";
import { esAlbaranNuevo } from "../lib/bohaoAlta";
import { createSupplier, listSuppliers, setBohaoLink } from "../lib/suppliers";
import { supplierKey } from "../lib/excelMapping";
import { useCloud } from "../lib/cloud";
import { ask } from "./ConfirmDialog";
import SupplierPicker from "./SupplierPicker";
import { t } from "../lib/i18n";

/**
 * Envío automático a Bohao. En la pantalla del albarán solo sale una línea con cómo va; pide algo únicamente si
 * no se sabe qué proveedor es en la caja o si ha fallado. `full`: para «Más opciones», con el proveedor siempre a la vista.
 * `waiting`: falta algo y puede venir otra caja; se manda al salir de la pantalla.
 */
export default function BohaoEstado({ doc, lines, full, waiting }: { doc: DeliveryDoc; lines: DocLine[]; full?: boolean; waiting?: boolean }) {
  const { session } = useCloud();
  const [job, setJob] = useState<BohaoJob | null>(null);
  const [list, setList] = useState<BohaoSupplier[]>([]);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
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
    // Un albarán antiguo ya comprobado entraría entero, con su stock: que nadie lo haga sin saberlo
    const seguir = esAlbaranNuevo(doc) || (await ask({ text: t("Este albarán es antiguo. ¿Meterlo en Bohao?"), detail: t("Cuando esté todo comprobado, entrará entero y su stock se sumará."), yes: t("Sí, meterlo en Bohao"), preferNo: true }));
    // La lista se cierra después de contestar: al cerrarse da un paso atrás en el historial, y eso cerraría la pregunta
    setChoosing(false);
    if (!seguir) return;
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

  const listo = esAlbaranNuevo(doc) && lines.some((l) => !isReturn(l)) && lines.every((l) => l.checkedAt);
  const pideProveedor = full || current == null || error;
  if (!pideProveedor && !job && !listo) return null;
  return (
    <div className={`space-y-2 rounded-2xl p-4 text-base ${error ? "bg-red-50 text-red-800" : current == null ? "bg-white" : hecho ? "text-emerald-800" : "text-slate-600"}`}>
      {error && (
        <div className="font-semibold">
          <span className="block text-lg font-bold">{t("No se ha podido guardar en Bohao")}</span>
          {full && (job?.result?.error || job?.result?.text) && <span className="block">{job.result.error || job.result.text}</span>}
        </div>
      )}
      {choosing && (
        <SupplierPicker
          onPick={() => setChoosing(false)}
          onClose={() => setChoosing(false)}
          onlyBohao={(p) => void elegir(p.id)}
        />
      )}
      {pideProveedor && (
        <button type="button" disabled={busy} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-white text-left text-slate-900" onClick={() => setChoosing(true)}>
          <span className="min-w-0">
            {current == null ? (
              <span className="block text-lg">{t("¿Qué proveedor es en Bohao?")}</span>
            ) : (
              <>
                <span className="block text-base text-slate-600">{t("Proveedor en Bohao")}</span>
                <span className="block text-lg font-bold">{list.find((p) => p.id === current)?.name}</span>
              </>
            )}
          </span>
          <span className="shrink-0 text-lg font-semibold text-blue-700">{current == null ? t("Elegir") : t("Cambiar")}</span>
        </button>
      )}
      {!error && (job || listo) && <div className="text-center text-lg">{hecho ? `✓ ${t("Actualizado en Bohao")}` : waiting && !job ? t("Se mandará a Bohao al volver al inicio") : t("Actualizando Bohao…")}</div>}
      {full && !job && !esAlbaranNuevo(doc) && (
        <p>{t("Este albarán es anterior al envío automático: a Bohao solo van los productos que confirmes con precio de venta. El stock no se suma.")}</p>
      )}
      {error && current != null && (
        <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => { setBusy(true); void reintentarEnvio(doc, lines).finally(() => setBusy(false)); }}>
          {t("Reintentar")}
        </button>
      )}
    </div>
  );
}
