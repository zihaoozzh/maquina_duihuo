import { useState } from "react";
import { Link } from "react-router-dom";
import { dismissShortages, type DeliveryDoc } from "../lib/db";
import { useHomeSummary, type PendingDoc, type ShortageDoc } from "../lib/home";
import { t } from "../lib/i18n";
import { formatQty } from "../lib/num";
import { useSyncState } from "../lib/sync";
import Icon, { type IconName } from "../components/Icon";
import PageTitle from "../components/PageTitle";
import Row, { Group } from "../components/Row";

const MAX_PENDING = 3;
const MAX_SHORTAGES = 2;

const nameOf = (d: DeliveryDoc) => d.supplier || d.fileName;

function pendingText({ total, left }: PendingDoc): string {
  if (total === 0) return t("Sin productos todavía");
  if (left === total) return `${t("Sin empezar")} · ${total === 1 ? t("1 producto") : t("{n} productos").replace("{n}", String(total))}`;
  return left === 1 ? t("Falta 1 producto por contar") : t("Faltan {n} productos por contar").replace("{n}", String(left));
}

function PendingCard({ item, detail }: { item: PendingDoc; detail: string }) {
  const { doc, total, left } = item;
  return (
    <Link to={total === 0 ? `/albaranes/${doc.id}` : `/albaranes/${doc.id}?comprobar=1`} className="card block active:bg-slate-50">
      <span className="line-clamp-3 break-words text-xl font-bold leading-snug text-slate-900">{nameOf(doc)}</span>
      {detail && <span className="block break-words text-base text-slate-600">{detail}</span>}
      {/* Con letra muy grande el botón baja a otra línea en vez de aplastar el texto */}
      <span className="mt-1 flex flex-wrap items-center gap-2">
        <span className="flex-[1_1_10rem] text-[1.06rem] leading-snug text-slate-700">{pendingText(item)}</span>
        <span className="shrink-0 rounded-2xl bg-blue-50 px-3.5 py-2.5 text-lg font-bold leading-snug text-blue-800">
          {total === 0 ? t("Abrir") : left === total ? t("Empezar") : t("Seguir")}
        </span>
      </span>
    </Link>
  );
}

function ShortageItem({ item, onDismiss }: { item: ShortageDoc; onDismiss: () => void }) {
  const { doc, missing } = item;
  return (
    <li className="space-y-3 py-3 last:pb-0">
      <div className="text-lg leading-snug text-amber-950">
        <span className="block break-words font-bold">{nameOf(doc)}</span>
        <span className="line-clamp-3 break-words">
          {missing.length === 1
            ? `${t("Faltan")} ${formatQty(missing[0].missing)} ${t("uds")} · ${missing[0].description || t("Sin nombre")}`
            : t("Faltan unidades de {n} productos").replace("{n}", String(missing.length))}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to={`/albaranes/${doc.id}?filtro=diferencias`} className="btn flex-1 whitespace-nowrap bg-amber-800 text-lg text-white">
          {t("Ver qué falta")}
        </Link>
        <button type="button" className="btn flex-1 whitespace-nowrap bg-white text-lg text-amber-950 ring-1 ring-amber-300" onClick={onDismiss}>
          {t("Quitar aviso")}
        </button>
      </div>
    </li>
  );
}

function BigButton({ to, icon, title, subtitle, primary }: { to: string; icon: IconName; title: string; subtitle: string; primary?: boolean }) {
  return (
    <Link
      to={to}
      className={`flex min-h-24 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 py-3 text-center transition active:scale-[0.98] ${primary ? "bg-blue-700 text-white" : "bg-white text-blue-900 ring-2 ring-inset ring-blue-200"}`}
    >
      <Icon name={icon} className="h-8 w-8" />
      <span className="max-w-full break-words text-[1.2rem] font-bold leading-tight">{title}</span>
      {/* Con letra muy grande se quita, para que los botones no tapen media pantalla */}
      <span className={`text-[0.95rem] leading-tight max-[20rem]:hidden ${primary ? "text-blue-50" : "text-slate-600"}`}>{subtitle}</span>
    </Link>
  );
}

export default function HomePage() {
  const summary = useHomeSummary();
  const sync = useSyncState();
  const [allShortages, setAllShortages] = useState(false);
  const [error, setError] = useState("");

  const pending = summary?.pending ?? [];
  const shown = pending.slice(0, MAX_PENDING);
  const shortages = summary?.shortages ?? [];
  const shownShortages = allShortages ? shortages : shortages.slice(0, MAX_SHORTAGES);

  /** Dos albaranes del mismo proveedor: se añade el número o la fecha para distinguirlos */
  const detailOf = (doc: DeliveryDoc) =>
    pending.filter((p) => nameOf(p.doc) === nameOf(doc)).length > 1 ? [doc.number, doc.date.split("-").reverse().join("/")].filter(Boolean).join(" · ") : "";

  async function dismiss(doc: DeliveryDoc) {
    if (!window.confirm(`${nameOf(doc)}\n\n${t("¿Quitar este aviso? Se quita en todos los móviles. El albarán no se borra.")}`)) return;
    setError("");
    try {
      await dismissShortages(doc.id);
    } catch (e) {
      console.error(e);
      setError(t("No se pudo guardar. Inténtalo de nuevo."));
    }
  }

  return (
    <div className="space-y-5">
      <PageTitle>{t("Inicio")}</PageTitle>
      {sync.status === "error" && (
        <Link to="/ajustes" className="card block bg-amber-50 text-base font-semibold text-amber-900 ring-amber-200">
          {t("No se han podido guardar tus datos en la nube. Toca aquí para ver qué pasa.")}
        </Link>
      )}

      {summary && pending.length === 0 && (
        <p className="card flex items-center justify-center gap-2 py-8 text-center text-2xl font-bold">
          {summary.docCount === 0 ? (
            <span className="text-slate-700">{t("Sin albaranes todavía.")}</span>
          ) : (
            <span className="text-emerald-800">{t("Todo comprobado ✓")}</span>
          )}
        </p>
      )}

      {pending.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">{t("Por comprobar")}</h2>
          {shown.map((p) => (
            <PendingCard key={p.doc.id} item={p} detail={detailOf(p.doc)} />
          ))}
          {pending.length > shown.length && (
            <Group>
              <Row title={t("Ver todos")} value={pending.length} to="/albaranes" />
            </Group>
          )}
        </section>
      )}

      {shortages.length > 0 && (
        <section className="card bg-amber-50 ring-amber-300">
          <h2 className="flex items-center gap-2 text-xl font-bold text-amber-950">
            <Icon name="alert" className="h-6 w-6" /> {t("No llegó todo")}
          </h2>
          {error && <p className="mt-2 text-base font-semibold text-red-700">{error}</p>}
          <ul className="divide-y divide-amber-200">
            {shownShortages.map((s) => (
              <ShortageItem key={s.doc.id} item={s} onDismiss={() => void dismiss(s.doc)} />
            ))}
          </ul>
          {shortages.length > shownShortages.length && (
            <button type="button" className="btn mt-3 w-full text-lg text-amber-950 underline" onClick={() => setAllShortages(true)}>
              {t("Ver todos")} ({shortages.length})
            </button>
          )}
        </section>
      )}

      {/* Siempre a la vista, encima de la barra de abajo, aunque haya muchos albaranes */}
      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 grid grid-cols-2 gap-3 bg-[var(--bg)] px-4 py-3">
        <BigButton primary to="/subir" icon="upload" title={t("Subir albarán")} subtitle={t("Excel, PDF o foto")} />
        <BigButton to="/escanear" icon="scan" title={t("Escanear")} subtitle={t("Ver un producto")} />
      </div>
    </div>
  );
}
