import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db, mergeDocuments } from "../lib/db";
import { formatEur } from "../lib/num";
import { normalizeText } from "../lib/parse";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";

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
  const docs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const hits = useLiveQuery(async () => {
    const n = normalizeText(query);
    if (n.length < 2) return null;
    // Recorre las líneas una a una y para en cuanto tiene 50, sin cargarlas todas en memoria
    return db.lines
      .filter((l) => l.ean.includes(n) || normalizeText(l.ref).includes(n) || normalizeText(l.description).includes(n))
      .limit(50)
      .toArray();
  }, [query]);

  return (
    <div className="space-y-3">
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-10" placeholder={t("Buscar por código, referencia o nombre")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!hits && (docs?.length ?? 0) > 1 && (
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
      )}
      {hits ? (
        <ul className="card divide-y divide-slate-100 p-0">
          {hits.length === 0 && <li className="p-4 text-center text-slate-500">{t("Nada")}</li>}
          {hits.map((l) => (
            <li key={l.id}>
              <Link to={`/albaranes/${l.docId}`} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{l.description}</span>
                  <span className="block font-mono text-xs text-slate-500">
                    {l.ean || l.ref} · {l.qty} × {formatEur(l.price)}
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
        <ul className="space-y-2">
          {docs?.map((d) => (
            <li key={d.id}>
              <Link
                to={`/albaranes/${d.id}`}
                className={`card flex items-center gap-3 transition active:scale-[0.99] ${selecting && sel.has(d.id) ? "ring-2 ring-blue-500" : ""}`}
                onClick={(e) => { if (selecting) { e.preventDefault(); toggle(d.id); } }}
              >
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${selecting && sel.has(d.id) ? "bg-blue-600 text-white" : "bg-blue-50 text-[var(--brand)]"}`}>
                  <Icon name={selecting && sel.has(d.id) ? "check" : "file"} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{d.supplier || d.fileName}</span>
                  <span className="block text-sm text-slate-500">
                    {[d.number, d.date].filter(Boolean).join(" · ")}
                    {(d.number || d.date) && " · "}
                    {d.lineCount} {t("líneas")}
                  </span>
                </span>
                <span className="shrink-0 text-right font-semibold">{formatEur(d.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
