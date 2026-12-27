/** Inicio: arriba, siempre en el mismo sitio, las dos cosas que se hacen cada día; debajo, lo que queda por comprobar. */
import { Link } from "react-router-dom";
import { useState } from "react";
import type { DeliveryDoc } from "../lib/db";
import { useHomeSummary, type ShortageDoc } from "../lib/home";
import { supplierKey } from "../lib/excelMapping";
import Icon from "../components/Icon";
import { formatQty, friendlyDate } from "../lib/num";
import { t } from "../lib/i18n";
import { useSyncState } from "../lib/sync";
import { useReviewDraft } from "../lib/reviewDraft";
import PageTitle from "../components/PageTitle";
import Row, { Group } from "../components/Row";

const door = "flex min-h-32 items-center gap-5 rounded-3xl px-6 py-5 text-left text-[min(1.75rem,7.4vw)] font-bold leading-tight active:opacity-75";

const missingText = ({ missing }: ShortageDoc) =>
  missing.length === 1
    ? `${missing[0].missing === 1 ? t("Falta") : t("Faltan")} ${formatQty(missing[0].missing)} · ${missing[0].description || t("Sin nombre")}`
    : t("Faltan unidades de {n} productos").replace("{n}", String(missing.length));

export default function HomePage() {
  const summary = useHomeSummary();
  const [allShortages, setAllShortages] = useState(false);
  const sync = useSyncState();
  // Albaranes sin terminar de comprobar (los más nuevos primero)
  const pending = summary?.pending ?? [];
  const shortages = summary?.shortages ?? [];
  const shownShortages = allShortages ? shortages : shortages.slice(0, 2);
  const shown = pending.slice(0, 3);
  /** Dos del mismo proveedor: solo entonces hace falta la fecha para distinguirlos */
  const twin = (d: DeliveryDoc) => pending.some((x) => x.doc.id !== d.id && supplierKey(x.doc.supplier) === supplierKey(d.supplier));
  const draft = useReviewDraft();
  const offline = sync.error === "Sin conexión";
  return (
    <div className="space-y-6">
      <PageTitle>{t("Inicio")}</PageTitle>
      {sync.status === "error" &&
        (offline ? (
          <p className="px-1 text-lg text-slate-700">{t("No hay internet. Puedes seguir: se guarda en el móvil y se sube solo después.")}</p>
        ) : (
          <Link to="/ajustes" className="card block bg-amber-50 text-base font-semibold text-amber-950 ring-amber-200">
            {t("No se han podido guardar tus datos en la nube. Toca aquí para ver qué pasa.")}
          </Link>
        ))}

      <div className="space-y-4">
        <Link to="/subir" className={`${door} bg-blue-700 text-white`}>
          <Icon name="truck" className="h-13 w-13" />
          {t("Ha llegado mercancía")}
        </Link>
        <Link to="/escanear" className={`${door} bg-white text-slate-900`}>
          <Icon name="scan" className="h-13 w-13 text-blue-700" />
          {t("Ver un precio")}
        </Link>
      </div>

      {draft && (
        <Group>
          <Row title={t("Albarán sin guardar")} subtitle={t("Toca para seguir")} to="/subir?seguir=1" />
        </Group>
      )}

      {summary && (
        <section className="space-y-2">
          {shown.length === 0 ? (
            summary.docCount > 0 && (
              <p className="text-center text-lg text-slate-600">{t("Todo está comprobado")}</p>
            )
          ) : (
            <>
              <h2 className="px-1 text-lg text-slate-600">{t("Falta por comprobar")}</h2>
              <Group>
                {shown.map(({ doc: d, total, left }) => {
                  return (
                    <Link key={d.id} to={`/albaranes/${d.id}`} className="flex min-h-22 items-center gap-3 px-4 py-3 active:bg-slate-50">
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-xl font-bold leading-snug text-slate-900">{d.supplier || d.fileName}</span>
                        <span className="block text-lg text-slate-600">
                          {total === 0 ? t("Sin productos todavía") : `${left === 1 ? t("Queda") : t("Quedan")} ${left}`}{twin(d) && ` · ${friendlyDate(d.date)}`}
                        </span>
                      </span>
                      <Icon name="chevron" className="h-6 w-6 text-slate-400" />
                    </Link>
                  );
                })}
                {pending.length > shown.length && <Row title={`${t("Ver todos")} (${pending.length})`} to="/albaranes" />}
              </Group>
            </>
          )}
        </section>
      )}

      {shortages.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-lg text-slate-600">{t("No llegó todo")}</h2>
          <Group>
            {shownShortages.map((s) => (
              <Link key={s.doc.id} to={`/albaranes/${s.doc.id}`} className="flex min-h-22 items-center gap-3 px-4 py-3 active:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-xl font-bold leading-snug text-slate-900">{s.doc.supplier || s.doc.fileName}</span>
                  <span className="line-clamp-2 text-lg leading-snug text-amber-800">{missingText(s)}</span>
                </span>
                <Icon name="chevron" className="h-6 w-6 text-slate-400" />
              </Link>
            ))}
            {shortages.length > shownShortages.length && <Row title={`${t("Ver todos")} (${shortages.length})`} onClick={() => setAllShortages(true)} />}
          </Group>
        </section>
      )}
    </div>
  );
}
