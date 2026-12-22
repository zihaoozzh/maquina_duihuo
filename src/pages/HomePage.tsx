import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import Icon from "../components/Icon";
import { friendlyDate } from "../lib/num";
import { t } from "../lib/i18n";
import { useDocProgress } from "../lib/progress";
import { useSyncState } from "../lib/sync";
import { useReviewDraft } from "../lib/reviewDraft";
import PageTitle from "../components/PageTitle";
import Row, { Group } from "../components/Row";

export default function HomePage() {
  const docs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
  const sync = useSyncState();
  // Albaranes sin terminar de comprobar (los más nuevos primero)
  const pending = (docs ?? []).filter((d) => {
    const p = progress?.get(d.id);
    return !p || p.total === 0 || p.done < p.total;
  });
  const shown = pending.slice(0, 4);
  const draft = useReviewDraft();
  const offline = sync.error === "Sin conexión";
  return (
    <div className="space-y-6">
      <PageTitle>{t("Inicio")}</PageTitle>
      {sync.status === "error" &&
        (offline ? (
          <p className="card bg-amber-50 text-base font-semibold text-amber-950 ring-amber-200">{t("No hay internet. Puedes seguir: se guarda en el móvil y se sube solo después.")}</p>
        ) : (
          <Link to="/ajustes" className="card block bg-amber-50 text-base font-semibold text-amber-950 ring-amber-200">
            {t("No se han podido guardar tus datos en la nube. Toca aquí para ver qué pasa.")}
          </Link>
        ))}
      <Link to="/subir" className="btn-primary min-h-20 w-full text-2xl">
        {t("Ha llegado mercancía")}
      </Link>

      {draft && (
        <Link to="/subir?seguir=1" className="flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 ring-2 ring-amber-300">
          <span className="min-w-0">
            <span className="block text-lg font-bold text-amber-950">{t("Albarán sin guardar")}</span>
            <span className="block truncate text-base text-amber-950">
              {[draft.supplier, `${draft.count} ${t("productos")}`].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className="shrink-0 text-lg font-bold text-blue-700">{t("Seguir")}</span>
        </Link>
      )}

      {docs !== undefined && progress !== undefined && (
        <section className="space-y-2">
          <h2 className="section-title">{t("Por comprobar")}</h2>
          {shown.length === 0 ? (
            <p className="card text-lg text-slate-700">{docs.length === 0 ? t("Cuando llegue mercancía, pulsa el botón azul y sube el albarán.") : t("Todo está comprobado.")}</p>
          ) : (
            <Group>
              {shown.map((d) => {
                const p = progress.get(d.id) ?? { done: 0, total: d.lineCount };
                const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
                return (
                  <Link key={d.id} to={`/albaranes/${d.id}`} className="block space-y-2 px-4 py-4 active:bg-slate-50">
                    <span className="flex items-center justify-between gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-bold text-slate-900">{d.supplier || d.fileName}</span>
                        <span className="block text-base text-slate-600">
                          {friendlyDate(d.date)} · {t("Quedan")} {p.total - p.done}
                        </span>
                      </span>
                      <span className="shrink-0 text-lg font-bold text-blue-700">{p.done === 0 ? t("Empezar") : t("Seguir")}</span>
                      <Icon name="chevron" className="h-5 w-5 text-slate-600" />
                    </span>
                    {p.done > 0 && (
                      <span className="block h-2 overflow-hidden rounded-full bg-slate-200">
                        <span className="block h-full rounded-full bg-blue-700" style={{ width: `${pct}%` }} />
                      </span>
                    )}
                  </Link>
                );
              })}
              {pending.length > shown.length && <Row title={`${t("Ver todos")} (${pending.length})`} to="/albaranes" />}
            </Group>
          )}
        </section>
      )}
    </div>
  );
}
