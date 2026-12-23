import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db, mergeDocuments } from "../lib/db";
import { formatEur, formatQty } from "../lib/num";
import { docMatches } from "../lib/lookups";
import { normalizeText } from "../lib/parse";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import PageTitle from "../components/PageTitle";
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
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const merge = async () => {
    if (!window.confirm(t("¿Juntar los albaranes elegidos en uno solo? Los demás se borrarán."))) return;
    const id = await mergeDocuments([...sel]);
    setSelecting(false);
    setSel(new Set());
    navigate(`/albaranes/${id}`);
  };
  const rawDocs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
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
  const byId = new Map(docs?.map((d) => [d.id, d]));
  const docHits = hits ? (docs ?? []).filter((d) => docMatches(d, query)) : [];

  return (
    <div className="space-y-3">
      <PageTitle>{t("Mis albaranes")}</PageTitle>
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-10" placeholder={t("Buscar proveedor, producto o código")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!hits && (docs?.length ?? 0) > 1 && (
        <div className="space-y-1">
        <div className="flex items-center gap-2">
          <button className="btn-secondary" onClick={() => { setSelecting(!selecting); setSel(new Set()); }}>
            {selecting ? t("Cancelar") : t("Juntar albaranes")}
          </button>
          {selecting && (
            <button className="btn-primary" disabled={sel.size < 2} onClick={merge}>
              {t("Juntar")} ({sel.size})
            </button>
          )}
        </div>
        <p className="px-1 text-sm text-slate-600">{selecting ? t("Elige los albaranes que quieres unir") : t("Une varios albaranes del mismo proveedor en uno")}</p>
        </div>
      )}
      {hits ? (
        <ul className="card divide-y divide-slate-100 p-0">
          {hits.length + docHits.length === 0 && <li className="p-4 text-center text-slate-500">{t("Nada")}</li>}
          {docHits.map((d) => (
            <li key={d.id}>
              <Link to={`/albaranes/${d.id}`} className="flex items-center gap-3 px-4 py-3">
                <Icon name="file" className="h-5 w-5 shrink-0 text-blue-700" />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{d.supplier || d.fileName}</span>
                  <span className="block text-[15px] text-slate-600">
                    {[d.number, d.date, `${d.lineCount} ${t("líneas")}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Icon name="chevron" className="h-4 w-4 text-slate-300" />
              </Link>
            </li>
          ))}
          {hits.map((l) => (
            <li key={l.id}>
              <Link to={`/albaranes/${l.docId}`} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{l.description}</span>
                  <span className="block text-[15px] text-slate-600">
                    {[l.ean || l.ref, `${formatQty(l.qty)} × ${formatEur(l.price)}`].filter(Boolean).join(" · ")}
                  </span>
                  <span className="block truncate text-[15px] text-slate-600">
                    {[byId.get(l.docId)?.supplier, byId.get(l.docId)?.date].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Icon name="chevron" className="h-4 w-4 text-slate-300" />
              </Link>
            </li>
          ))}
        </ul>
      ) : docs?.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-400">
            <Icon name="file" className="h-7 w-7" />
          </span>
          <p className="text-slate-500">{t("Sin albaranes todavía.")}</p>
          <Link to="/subir" className="btn-primary">
            <Icon name="upload" /> {t("Subir albarán")}
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {docs?.map((d) => {
            const p = progress?.get(d.id);
            const chosen = selecting && sel.has(d.id);
            return (
              <li key={d.id}>
                <Link
                  to={`/albaranes/${d.id}`}
                  className={`flex min-h-[68px] items-center gap-3 px-4 py-3 active:bg-slate-50 ${chosen ? "bg-blue-50" : ""}`}
                  onClick={(e) => { if (selecting) { e.preventDefault(); toggle(d.id); } }}
                >
                  {selecting && <Icon name="check" className={`h-6 w-6 ${chosen ? "text-blue-700" : "text-slate-300"}`} />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-3">
                      <span className="line-clamp-2 text-lg font-bold text-slate-900">{d.supplier || d.fileName}</span>
                      <span className="shrink-0 text-lg font-semibold text-slate-900">{formatEur(d.total)}</span>
                    </span>
                    <span className="block text-[15px] text-slate-600">
                      {[d.number, d.date].filter(Boolean).join(" · ")}
                      {(d.number || d.date) && " · "}
                      {d.lineCount} {t("líneas")}
                    </span>
                    {isFinished(p) ? (
                      <span className="block text-[15px] font-bold text-[#15803d]">{t("Terminado ✓")}</span>
                    ) : !p || p.done === 0 ? (
                      <span className="block text-[15px] font-semibold text-slate-600">{t("Sin empezar")}</span>
                    ) : (
                      <span className="block text-[15px] font-bold text-[#b45309]">
                        {p.done}/{p.total} {t("comprobadas")}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
