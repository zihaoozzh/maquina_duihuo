/** Inicio: arriba, siempre en el mismo sitio, las dos cosas que se hacen cada día; debajo, lo que queda a medias. */
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import Icon from "../components/Icon";
import { friendlyDate } from "../lib/num";
import { t } from "../lib/i18n";
import { isFinished, useDocProgress } from "../lib/progress";
import { useSyncState } from "../lib/sync";
import { useReviewDraft } from "../lib/reviewDraft";
import PageTitle from "../components/PageTitle";
import ProgressRing from "../components/ProgressRing";
import Row, { Group } from "../components/Row";

const door = "raised flex min-h-36 flex-col justify-between gap-3 rounded-3xl p-4 text-left text-[min(1.25rem,5.4vw)] font-bold leading-tight transition-[translate,box-shadow] duration-75 active:translate-y-[3px] active:shadow-none";

export default function HomePage() {
  const docs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
  const sync = useSyncState();
  // Albaranes sin terminar de comprobar (los más nuevos primero)
  const pending = (docs ?? []).filter((d) => !isFinished(progress?.get(d.id)));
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

      <div className="grid grid-cols-2 gap-3">
        <Link to="/subir" className={`${door} bg-blue-700 text-white [--edge:#1e3a8a]`}>
          <Icon name="truck" className="h-12 w-12" />
          {t("Ha llegado mercancía")}
        </Link>
        <Link to="/escanear" className={`${door} border-2 border-slate-300 bg-white text-blue-900 [--edge:#c3cede]`}>
          <Icon name="scan" className="h-12 w-12 text-blue-700" />
          {t("Ver o cambiar un precio")}
        </Link>
      </div>

      {draft && (
        <section className="card space-y-3 bg-amber-50 ring-2 ring-amber-300">
          <p className="text-lg text-amber-950">
            <b className="block text-xl">{t("Albarán sin guardar")}</b>
            {[draft.supplier, `${draft.count} ${t("productos")}`].filter(Boolean).join(" · ")}
          </p>
          <Link to="/subir?seguir=1" className="btn-primary w-full">
            {t("Seguir")}
          </Link>
        </section>
      )}

      {docs !== undefined && progress !== undefined && (
        <section className="space-y-2">
          <h2 className="section-title">{t("Por comprobar")}</h2>
          {shown.length === 0 ? (
            <div className="card flex items-center gap-4">
              {docs.length > 0 && <ProgressRing p={{ done: 1, total: 1 }} />}
              <p className="text-lg text-slate-700">{docs.length === 0 ? t("Cuando llegue mercancía, pulsa el botón azul y sube el albarán.") : t("Todo está comprobado.")}</p>
            </div>
          ) : (
            <Group>
              {shown.map((d) => {
                const p = progress.get(d.id) ?? { done: 0, total: d.lineCount };
                return (
                  <Link key={d.id} to={`/albaranes/${d.id}`} className="flex min-h-22 items-center gap-3 px-4 py-3 active:bg-slate-50">
                    <ProgressRing p={p} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-lg font-bold leading-snug text-slate-900">{d.supplier || d.fileName}</span>
                      <span className="block text-base text-slate-600">
                        {t("Quedan")} {p.total - p.done} · {friendlyDate(d.date)}
                      </span>
                    </span>
                    <Icon name="chevron" className="h-6 w-6 text-blue-700" />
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
