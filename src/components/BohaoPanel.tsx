import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type DeliveryDoc, type DocLine } from "../lib/db";
import { approve, costNoIva, enqueue, latestJob, loadAltaAlComprobar, loadBohaoSuppliers, loadMargin, saveAltaAlComprobar, saveMargin, suggestBohaoSuppliers, suggestedPvp, lineKey, type BohaoJob, type BohaoStatus, type BohaoSupplier } from "../lib/bohao";
import { createSupplier, listSuppliers, setBohaoLink } from "../lib/suppliers";
import { supplierKey } from "../lib/excelMapping";
import { pricingOf, rateOf, unitPrice } from "../lib/pricing";
import { useCloud } from "../lib/cloud";
import { formatEur, formatQty, parseNumber } from "../lib/num";
import { t } from "../lib/i18n";

const STATUS_TEXT: Record<BohaoStatus, string> = {
  pendiente: "Esperando al agente de la caja…",
  simulado: "Simulado: revisa lo que haría",
  aprobado: "Aprobado: esperando al agente",
  hecho: "Hecho en Bohao",
  error: "Error",
  cancelado: "Cancelado",
};

/** «Actualizar también en Bohao»: deja el albarán en la cola del agente de la caja y enseña lo que responde. */
export default function BohaoPanel({ doc, lines }: { doc: DeliveryDoc; lines: DocLine[] }) {
  const { session } = useCloud();
  const [open, setOpen] = useState(false);
  const [updatePrices, setUpdatePrices] = useState(true);
  const [altaAlComprobar, setAltaAlComprobar] = useState(loadAltaAlComprobar);
  const [margin, setMargin] = useState(loadMargin);
  const [pvps, setPvps] = useState<Record<string, string>>({});
  const [job, setJob] = useState<BohaoJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bohaoList, setBohaoList] = useState<BohaoSupplier[]>([]);
  const [chosen, setChosen] = useState<number | null | undefined>(undefined);
  const mine = useLiveQuery(listSuppliers, []);
  const mySupplier = (mine ?? []).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
  const supplierId = chosen !== undefined ? chosen : (mySupplier?.bohaoId ?? null);
  const suggestions = suggestBohaoSuppliers(doc.supplier, bohaoList);
  const catalog = useLiveQuery(() => db.catalog.toArray(), []);
  const byKey = new Map((catalog ?? []).map((p) => [p.key, p]));
  const pricing = pricingOf(doc);
  const withIva = !!pricing.pricesWithIva;
  const ivaRate = rateOf(pricing);
  const unitOf = (l: DocLine) => unitPrice(l, pricing);
  const marginPct = parseNumber(margin);

  useEffect(() => {
    void loadBohaoSuppliers().then(setBohaoList).catch(() => {});
  }, []);

  /** Elige el proveedor de Bohao y lo recuerda en «Mis proveedores» para los próximos albaranes. */
  async function chooseSupplier(id: number | null) {
    setChosen(id);
    const p = bohaoList.find((x) => x.id === id);
    try {
      if (!supplierKey(doc.supplier)) return;
      if (!mySupplier && id != null) await createSupplier(doc.supplier);
      const s = (await listSuppliers()).find((x) => supplierKey(x.name) === supplierKey(doc.supplier));
      if (s) await setBohaoLink(s, p ? { id: p.id, name: p.name || p.nameCn } : null);
    } catch (e) {
      console.error(e);
    }
  }

  // Estado del último trabajo (se refresca mientras el agente no ha terminado)
  useEffect(() => {
    if (!session) return;
    let stop = false;
    const load = () => latestJob(doc.id).then((j) => !stop && setJob(j)).catch(() => {});
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 8000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [doc.id, session]);

  if (!session) return null;

  async function send() {
    setBusy(true);
    setError("");
    try {
      if (bohaoList.length > 0 && supplierId == null) throw new Error(t("Elige primero el proveedor de Bohao."));
      saveMargin(margin);
      const pvp: Record<string, number> = {};
      for (const l of lines) {
        const n = pvps[l.id] !== undefined ? parseNumber(pvps[l.id]) : (l.salePrice ?? null);
        if (n != null && n > 0) pvp[l.id] = n;
      }
      const unit: Record<string, number> = {};
      for (const l of lines) {
        const u = unitOf(l);
        if (u != null) unit[l.id] = u;
      }
      await enqueue(doc.id, { update_prices: updatePrices, margin_pct: marginPct, prices_with_iva: withIva, iva_rate: ivaRate, unit, supplier_id: supplierId, pvp });
      setJob(await latestJob(doc.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const active = job && (job.status === "pendiente" || job.status === "simulado" || job.status === "aprobado");

  return (
    <div className="card space-y-3">
      <button type="button" className="flex w-full items-center justify-between text-left font-bold" onClick={() => setOpen(!open)}>
        <span>⇄ {t("Actualizar también en Bohao")}</span>
        <span className="text-slate-400">{open ? "▲" : "▼"}</span>
      </button>

      {job && (
        <div className={`rounded-2xl p-3 text-sm ${job.status === "error" ? "bg-red-50 text-red-700" : job.status === "hecho" ? "bg-green-50 text-green-800" : "bg-slate-50"}`}>
          <div className="font-semibold">{t(STATUS_TEXT[job.status])}</div>
          {job.result?.error && <div className="mt-1">{job.result.error}</div>}
          {job.result?.text && <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{job.result.text}</pre>}
          {job.status === "simulado" && (
            <button
              type="button"
              className="btn-primary mt-2 w-full"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await approve(job.id);
                  setJob(await latestJob(doc.id));
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              ✓ {t("Aprobar y escribir en Bohao")}
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="bohao-proveedor">
              {t("Proveedor en Bohao")}
            </label>
            <select id="bohao-proveedor" className="input" value={supplierId ?? ""} onChange={(e) => void chooseSupplier(e.target.value ? Number(e.target.value) : null)}>
              <option value="">{bohaoList.length ? t("Elige el proveedor") : t("Lista de Bohao aún no disponible")}</option>
              {bohaoList.map((p) => (
                <option key={p.id} value={p.id}>
                  {(p.name || p.nameCn) + " · nº " + p.id}
                </option>
              ))}
            </select>
            {supplierId == null && suggestions.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-2 text-sm">
                {suggestions.map((p) => (
                  <button key={p.id} type="button" className="font-semibold text-sky-700 underline" onClick={() => void chooseSupplier(p.id)}>
                    {t("Usar")} {p.name || p.nameCn} (nº {p.id})
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={altaAlComprobar} onChange={(e) => { setAltaAlComprobar(e.target.checked); saveAltaAlComprobar(e.target.checked); }} />
            <span>{t("Dar de alta en Bohao los productos nuevos según compruebo cada línea")}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={updatePrices} onChange={(e) => setUpdatePrices(e.target.checked)} />
            <span>{t("Actualizar también el coste y el PVP de los productos que ya existen en Bohao")} ({t("el PVP solo si escribiste precio de venta")})</span>
          </label>
          <div>
            <label className="label">{t("Margen para productos nuevos (% sobre el coste sin IVA)")}</label>
            <input className="input" inputMode="decimal" placeholder="100" value={margin} onChange={(e) => setMargin(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">{t("El PVP incluye IVA. Puedes escribir el PVP de cada línea; si lo dejas vacío se usa el margen.")}</p>
          </div>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-auto rounded-2xl border border-slate-100">
            {lines.map((l) => {
              const prod = l.ean ? byKey.get(lineKey(l.ean)) : undefined;
              const sug = suggestedPvp(unitOf(l), withIva, marginPct, ivaRate);
              return (
                <li key={l.id} className="space-y-1 p-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium">{l.description || l.ean || l.ref}</span>
                    <span className="shrink-0 text-slate-500">× {formatQty(l.qty)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>
                      {t("Coste")} {formatEur(costNoIva(unitOf(l), withIva, ivaRate))}
                    </span>
                    <span>{prod ? `· ${t("En Bohao")}: ${t("PVP")} ${formatEur(prod.pvp)}` : `· ${t("Nuevo en Bohao")}`}</span>
                    <input
                      className="input ml-auto !w-24 !py-1 text-right"
                      inputMode="decimal"
                      placeholder={sug != null ? String(sug) : t("PVP")}
                      value={pvps[l.id] ?? (l.salePrice != null ? String(l.salePrice) : "")}
                      onChange={(e) => setPvps({ ...pvps, [l.id]: e.target.value })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn-primary w-full" disabled={busy || !!active} onClick={send}>
            {active ? t("Ya hay un envío en curso") : `⇄ ${t("Enviar a Bohao (primero se simula)")}`}
          </button>
          {active && (
            <button type="button" className="btn-secondary w-full" disabled={busy} onClick={send}>
              {t("Cancelar el anterior y enviar de nuevo")}
            </button>
          )}
          {error && <p className="rounded-2xl bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}
