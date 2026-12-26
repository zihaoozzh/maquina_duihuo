import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db, mergeDocuments, type DeliveryDoc } from "../lib/db";
import { formatEur, friendlyDate } from "../lib/num";
import { normalizeText } from "../lib/parse";
import { supplierKey } from "../lib/excelMapping";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import { ask } from "../components/ConfirmDialog";
import PageTitle from "../components/PageTitle";
import MoreOptions from "../components/MoreOptions";
import { isFinished, useDocProgress } from "../lib/progress";

export default function DocsPage() {
  const [q, setQ] = useState("");
  // Se busca cuando se deja de escribir un momento, no con cada letra
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(q), 250);
    return () => clearTimeout(timer);
  }, [q]);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const rawDocs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
  // Solo se juntan albaranes del mismo proveedor y sin terminar: los terminados ya están en Bohao (se sumarían dos veces)
  const canMerge = (d: DeliveryDoc) => {
    if (isFinished(progress?.get(d.id))) return false;
    const first = rawDocs?.find((x) => sel.has(x.id));
    return !first || supplierKey(first.supplier) === supplierKey(d.supplier);
  };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const merge = async () => {
    if (!(await ask({ text: t("¿Juntar estos albaranes en uno solo?"), detail: t("Los productos de todos quedarán en un solo albarán. No se pueden volver a separar."), yes: t("Sí, juntar") }))) return;
    const id = await mergeDocuments([...sel]);
    setSelecting(false);
    setSel(new Set());
    navigate(`/albaranes/${id}`);
  };
  // Los que faltan por terminar, primero; luego por fecha (ya vienen de más nuevo a más viejo)
  const docs = rawDocs && [...rawDocs].sort((a, b) => Number(isFinished(progress?.get(a.id))) - Number(isFinished(progress?.get(b.id))));
  const hits = useLiveQuery(async () => {
    const n = normalizeText(query);
    if (n.length < 2) return null;
    // Recorre las líneas una a una y para en cuanto tiene 50, sin cargarlas todas en memoria
    return db.lines
      .filter((l) => l.ean.includes(n) || normalizeText(l.ref).includes(n) || normalizeText(l.description).includes(n))
      .limit(50)
      .toArray();
  }, [query]);

  /** Dos del mismo proveedor y el mismo día: solo entonces hace falta el número para distinguirlos */
  const twin = (d: DeliveryDoc) => !!rawDocs?.some((x) => x.id !== d.id && x.date === d.date && supplierKey(x.supplier) === supplierKey(d.supplier));
  const n = normalizeText(query);
  const docHits = hits ? (docs ?? []).filter((d) => normalizeText(d.supplier).includes(n) || normalizeText(d.number).includes(n)) : [];

  const section = (title: string, list: DeliveryDoc[] | undefined) =>
    !!list?.length && (
      <section className="space-y-2">
        <h2 className="section-title">{title}</h2>
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {list.map((d) => {
            const p = progress?.get(d.id);
            const chosen = selecting && sel.has(d.id);
            return (
              <li key={d.id}>
                <Link
                  to={`/albaranes/${d.id}`}
                  aria-disabled={selecting && !canMerge(d)}
                  className={`${selecting && !canMerge(d) ? "opacity-40" : ""} flex min-h-20 items-center gap-3 px-4 py-3 active:bg-slate-50 ${chosen ? "bg-blue-50" : ""}`}
                  onClick={(e) => { if (selecting) { e.preventDefault(); if (sel.has(d.id) || canMerge(d)) toggle(d.id); } }}
                >
                  {selecting && <Icon name="check" className={`h-6 w-6 ${chosen ? "text-blue-700" : "text-slate-300"}`} />}
                  {!selecting && isFinished(p) && (
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-700 text-white" aria-hidden="true">
                      <Icon name="check" className="h-6 w-6" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-lg font-bold leading-snug text-slate-900">{d.supplier || d.fileName}</span>
                    <span className="block text-base text-slate-600">
                      {isFinished(p) ? `${d.lineCount} ${t("productos")}` : `${t("Quedan")} ${p ? p.total - p.done : d.lineCount}`} · {friendlyDate(d.date)}
                    </span>
                    {twin(d) && d.number && <span className="block truncate text-base text-slate-600">{d.number}</span>}
                  </span>
                  {!selecting && <Icon name="chevron" className="h-5 w-5 text-slate-500" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <div className="space-y-3">
      <PageTitle>{t("Mis albaranes")}</PageTitle>
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-11" placeholder={t("Buscar proveedor o producto")} aria-label={t("Buscar proveedor o producto")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {selecting && (
        <div className="sticky top-15 z-10 -mx-4 space-y-2 bg-[var(--bg)] px-4 py-2">
          <p className="text-base font-semibold text-slate-700">{t("Toca los albaranes que quieres unir. Tienen que ser del mismo proveedor y estar sin terminar.")}</p>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary flex-1" onClick={() => { setSelecting(false); setSel(new Set()); }}>
              {t("Cancelar")}
            </button>
            <button type="button" className="btn-primary flex-1" disabled={sel.size < 2} onClick={merge}>
              {t("Juntar")} ({sel.size})
            </button>
          </div>
        </div>
      )}
      {hits ? (
        <>
        {section(t("Albaranes"), docHits)}
        {hits.length > 0 && <h2 className="section-title">{t("Productos")}</h2>}
        {hits.length === 0 && docHits.length === 0 && <p className="card text-center text-lg text-slate-600">{t("No se ha encontrado nada con ese texto")}</p>}
        <ul className={`divide-y divide-slate-200 overflow-hidden rounded-2xl bg-white ${hits.length ? "border border-slate-200" : ""}`}>
          {hits.map((l) => (
            <li key={l.id}>
              <Link to={`/albaranes/${l.docId}`} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{l.description}</span>
                  <span className="block text-base text-slate-600">
                    {l.ean || l.ref} · {l.qty} × {formatEur(l.price)}
                  </span>
                </span>
                <Icon name="chevron" className="h-4 w-4 text-slate-300" />
              </Link>
            </li>
          ))}
        </ul>
        </>
      ) : docs?.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-400">
            <Icon name="file" className="h-7 w-7" />
          </span>
          <p className="text-slate-600">{t("Sin albaranes todavía.")}</p>
          <Link to="/subir" className="btn-primary">
            <Icon name="upload" /> {t("Subir albarán")}
          </Link>
        </div>
      ) : (
        <>
          {section(t("Falta por comprobar"), docs?.filter((d) => !isFinished(progress?.get(d.id))))}
          {section(t("Terminados"), docs?.filter((d) => isFinished(progress?.get(d.id))))}
        </>
      )}
      {!hits && !selecting && (docs ?? []).filter((d) => !isFinished(progress?.get(d.id))).length > 1 && (
        <MoreOptions>
          <button type="button" className="btn-secondary w-full" onClick={() => setSelecting(true)}>
            {t("Juntar varios albaranes en uno")}
          </button>
        </MoreOptions>
      )}
    </div>
  );
}
