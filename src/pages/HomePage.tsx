/** Inicio: arriba, siempre en el mismo sitio, las dos cosas que se hacen cada día; debajo, lo que queda por comprobar. */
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
import Row, { Group } from "../components/Row";

const door = "raised flex min-h-28 items-center gap-4 rounded-3xl px-5 py-4 text-left text-[1.625rem] font-bold leading-tight transition-[translate,box-shadow] duration-75 active:translate-y-[3px] active:shadow-none";

export default function HomePage() {
  const docs = useLiveQuery(() => db.docs.orderBy("createdAt").reverse().toArray(), []);
  const progress = useDocProgress();
  const sync = useSyncState();
  // Albaranes sin terminar de comprobar (los más nuevos primero)
  const pending = (docs ?? []).filter((d) => !isFinished(progress?.get(d.id)));
  const shown = pending.slice(0, 3);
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

      <div className="space-y-4">
        <Link to="/subir" className={`${door} bg-blue-700 text-white [--edge:#1e3a8a]`}>
          <Icon name="truck" className="h-13 w-13" />
          {t("Ha llegado mercancía")}
        </Link>
        <Link to="/escanear" className={`${door} border-2 border-slate-300 bg-white text-blue-900 [--edge:#c3cede]`}>
          <Icon name="scan" className="h-13 w-13 text-blue-700" />
          {t("Ver un precio")}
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
          {shown.length === 0 ? (
            docs.length > 0 && (
              <p className="flex items-center justify-center gap-2 text-lg font-semibold text-emerald-800">
                <Icon name="check" className="h-6 w-6" /> {t("Todo está comprobado")}
              </p>
            )
          ) : (
            <>
              <h2 className="px-1 text-xl font-bold text-slate-900">{t("Falta por comprobar")}</h2>
              <Group>
                {shown.map((d) => {
                  const p = progress.get(d.id) ?? { done: 0, total: d.lineCount };
                  return (
                    <Link key={d.id} to={`/albaranes/${d.id}`} className="flex min-h-22 items-center gap-3 px-4 py-3 active:bg-slate-50">
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-xl font-bold leading-snug text-slate-900">{d.supplier || d.fileName}</span>
                        <span className="block text-lg text-slate-600">
                          {t("Quedan")} {p.total - p.done} · {friendlyDate(d.date)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-0.5 text-lg font-bold text-blue-700">
                        {p.done > 0 ? t("Seguir") : t("Empezar")} <Icon name="chevron" className="h-6 w-6" />
                      </span>
                    </Link>
                  );
                })}
                {pending.length > shown.length && <Row title={`${t("Ver todos")} (${pending.length})`} to="/albaranes" />}
              </Group>
            </>
          )}
        </section>
      )}
    </div>
  );
}
